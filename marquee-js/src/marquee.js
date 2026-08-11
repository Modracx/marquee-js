/*!
 * marquee-js — the scrolling engine
 * Kenneth D'silva (Modracx), Copyright (c) 2026
 * Licensed under the MIT License – https://opensource.org/licenses/MIT
 */
import {
  MARQUEE_KEY,
  createElement,
  isHorizontal,
  isRTL,
  prefersReducedMotion,
  resolveDirection,
  teardown,
  watchReducedMotion,
  wrapOffset,
} from "./core.js";

export const marqueeDefaults = {
  /** "left" | "right" | "up" | "down" */
  direction: "left",
  /** Scroll rate in CSS pixels per second. Frame-rate independent. */
  speed: 60,
  /** Space between items, in px. Applied as flex `gap` on the track. */
  gap: 40,
  /** Start scrolling immediately. */
  autoplay: true,
  /** Hold still when the OS asks for reduced motion. */
  respectReducedMotion: true,
  /** Pause while the tab is hidden or the marquee is scrolled out of view. */
  pauseOnHidden: true,
  /** Re-measure automatically when the container or its content resizes. */
  observeResize: true,
  /**
   * How quickly a flick decays, in e-folds per second. Higher stops sooner.
   * Only used when the controls layer enables dragging.
   */
  dragDecay: 4,
};

/** Largest frame delta we integrate, so a backgrounded tab can't jump ahead. */
const MAX_FRAME_SECONDS = 0.05;

/** Below this px/second a flick has visually stopped; drop the momentum. */
const GLIDE_CUTOFF = 15;

/** How long a marquee must stay still before its compositor layer is released. */
const LAYER_DEMOTE_MS = 400;

/**
 * Turn `container`'s children into a seamless scrolling marquee.
 * Any marquee already on that container is torn down first.
 * Returns a controller; it is also reachable via `getMarquee(container)`.
 */
export function createMarquee(container, options = {}) {
  if (!container) throw new TypeError("createMarquee: container is required");
  clearMarquee(container);

  const settings = { ...marqueeDefaults, ...options };
  resolveDirection(settings.direction); // validate before touching the DOM

  const containerStyle = container.getAttribute("style");
  let originals = Array.prototype.slice.call(container.children);
  // Inline styles as they were before we touched them, so destroy() can undo
  // exactly what we did — keyed by element so the list can grow later.
  const savedStyles = new Map();
  originals.forEach((el) => savedStyles.set(el, el.getAttribute("style")));

  Object.assign(container.style, {
    overflow: "hidden",
    position: container.style.position || "relative",
  });

  const track = createElement("div", {
    display: "flex",
    // `will-change` is added by promoteLayer() only while the marquee moves.
    // The track must size to its content, never to the container, or the
    // clones wrap and the loop measurement is meaningless.
    ...(isHorizontal(settings.direction)
      ? { flexDirection: "row", width: "max-content", flexWrap: "nowrap" }
      : { flexDirection: "column", height: "max-content" }),
    gap: settings.gap + "px",
  });
  track.dataset.marqueeTrack = "";
  container.appendChild(track);

  originals.forEach((el) => {
    el.style.flex = "0 0 auto";
    track.appendChild(el);
  });

  /** Replaced with a real implementation when a ResizeObserver is in use. */
  let observeItem = function () {};

  let setSize = 0; // distance covered by one full copy of the content
  let offset = 0;
  let rafId = null;
  let lastFrame = 0;
  let measureQueued = false;
  let glideVelocity = 0; // px/second of leftover momentum after a flick
  let demoteTimer = null;

  // Multiple things can pause a marquee (hover, drag, offscreen, the API).
  // Tracking them by name stops a hover-out from resuming a stopped marquee.
  const pauseReasons = new Set();
  if (!settings.autoplay) pauseReasons.add("manual");

  /**
   * Cached because axisInfo() runs every frame and getComputedStyle does not
   * belong in a rAF loop. Refreshed by measure().
   */
  let rtl = false;

  function axisInfo() {
    const d = resolveDirection(settings.direction);
    // Direction names are visual, not logical: "left" scrolls left on an RTL
    // page too. Since the RTL track grows leftwards from the container's right
    // edge (see renderSign), reaching the same visual result means running the
    // offset the other way.
    if (d.axis === "x" && rtl) return { axis: "x", sign: -d.sign };
    return d;
  }

  function positionOf(el) {
    return axisInfo().axis === "x" ? el.offsetLeft : el.offsetTop;
  }

  /**
   * -1 normally: the track starts at the container's left edge and extends
   * right, so growing the offset must translate left to reveal what follows.
   *
   * +1 for a horizontal RTL marquee, where a max-content block overflows
   * *leftwards* from the container's right edge — the spare content sits to
   * the left, so a growing offset has to translate right to reach it. Getting
   * this backwards leaves the track sliding away from its own content.
   */
  function renderSign() {
    return axisInfo().axis === "x" && rtl ? 1 : -1;
  }

  function viewportSize() {
    return axisInfo().axis === "x"
      ? container.clientWidth
      : container.clientHeight;
  }

  /** Laid-out length of the whole track. Fractional, unlike scrollWidth. */
  function trackExtent() {
    const rect = track.getBoundingClientRect();
    return axisInfo().axis === "x" ? rect.width : rect.height;
  }

  function removeClones() {
    Array.prototype.slice
      .call(track.querySelectorAll("[data-marquee-clone]"))
      .forEach((el) => el.remove());
  }

  function cloneSet() {
    const frag = document.createDocumentFragment();
    originals.forEach((el) => {
      const copy = el.cloneNode(true);
      copy.dataset.marqueeClone = "";
      // Duplicated content must not be announced or tabbed into twice.
      copy.setAttribute("aria-hidden", "true");
      if ("inert" in copy) {
        copy.inert = true;
      } else {
        Array.prototype.slice
          .call(copy.querySelectorAll("a, button, input, select, textarea"))
          .forEach((f) => f.setAttribute("tabindex", "-1"));
      }
      frag.appendChild(copy);
    });
    track.appendChild(frag);
  }

  /**
   * Re-read the real (non-clone) items from the track, so items appended or
   * removed after create() are picked up by the next measure.
   */
  function syncItems() {
    originals = Array.prototype.slice
      .call(track.children)
      .filter((el) => !el.hasAttribute("data-marquee-clone"));
    originals.forEach((el) => {
      if (!savedStyles.has(el)) {
        savedStyles.set(el, el.getAttribute("style"));
        observeItem(el);
      }
      el.style.flex = "0 0 auto";
    });
  }

  /**
   * Re-measure one content set and tile enough clones to cover the viewport
   * plus a full set, which is what makes the modulo wrap invisible.
   */
  function measure() {
    rtl = isRTL(container);
    removeClones();
    syncItems();
    setSize = 0;
    if (!originals.length) {
      apply();
      return;
    }

    // Measure with one clone appended: the gap between the last original and
    // the first clone is exactly the flex `gap`, so the delta between the two
    // first children is the true repeat distance, gap included.
    cloneSet();
    // Absolute value: in RTL the first child sits to the right of the clone,
    // so the raw delta is negative even though the distance is the same.
    setSize = Math.abs(
      positionOf(track.children[originals.length]) - positionOf(track.children[0])
    );

    if (!(setSize > 0)) {
      // Zero-width content (images still loading, display:none) — nothing to
      // scroll yet. A ResizeObserver tick will bring us back.
      removeClones();
      offset = 0;
      apply();
      return;
    }

    // The track must span the viewport plus one whole set, so that wrapping
    // from setSize back to 0 lands on identical pixels.
    //
    // Note the track is NOT `sets * setSize` long: setSize includes one gap
    // (it is the distance between repeats), but the final set has no trailing
    // gap after its last item, so the track is one gap short of the naive
    // product. Guess once to avoid a reflow per clone, then top up by
    // measuring — item margins and sub-pixel layout can also eat into it.
    const target = viewportSize() + setSize;
    const guess = Math.max(2, Math.ceil((viewportSize() + settings.gap) / setSize) + 1);
    for (let i = 2; i < guess; i++) cloneSet();
    for (let guard = 0; trackExtent() < target && guard < 50; guard++) cloneSet();

    offset = wrapOffset(offset, setSize);
    apply();
  }

  function apply() {
    const shift = offset * renderSign();
    track.style.transform =
      axisInfo().axis === "x"
        ? `translate3d(${shift}px, 0, 0)`
        : `translate3d(0, ${shift}px, 0)`;
  }

  function frame(now) {
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, MAX_FRAME_SECONDS) : 0;
    lastFrame = now;

    if (glideVelocity !== 0) {
      // Coasting after a flick. Decay exponentially so the stop is smooth
      // regardless of frame rate, then hand back to the normal scroll.
      offset = wrapOffset(offset + glideVelocity * dt, setSize);
      glideVelocity *= Math.exp(-settings.dragDecay * dt);
      if (Math.abs(glideVelocity) < GLIDE_CUTOFF) {
        glideVelocity = 0;
        // The flick may have outlived whatever was holding the marquee still.
        if (pauseReasons.size) {
          apply();
          stopLoop();
          return;
        }
      }
    } else {
      offset = wrapOffset(offset + settings.speed * axisInfo().sign * dt, setSize);
    }

    apply();
    rafId = requestAnimationFrame(frame);
  }

  /**
   * A flick outruns a pause reason it was competing with (typically "hover",
   * which is still held when a touch drag ends), but never overrides an
   * explicit stop or the user's reduced-motion setting.
   */
  function canRun() {
    if (!(setSize > 0)) return false;
    if (glideVelocity !== 0) {
      return !pauseReasons.has("manual") && !pauseReasons.has("reduced-motion");
    }
    return pauseReasons.size === 0;
  }

  function startLoop() {
    if (rafId !== null || !canRun()) return;
    lastFrame = 0;
    promoteLayer();
    rafId = requestAnimationFrame(frame);
  }

  function stopLoop() {
    if (rafId === null) return;
    cancelAnimationFrame(rafId);
    rafId = null;
    demoteLayerSoon();
  }

  /**
   * `will-change` pins a compositor layer, which is waste for a marquee that
   * is paused or offscreen — but toggling it on every hover would thrash the
   * layer, so it is only dropped after the marquee stays still for a moment.
   */
  function promoteLayer() {
    if (demoteTimer !== null) {
      clearTimeout(demoteTimer);
      demoteTimer = null;
    }
    track.style.willChange = "transform";
  }

  function demoteLayerSoon() {
    if (demoteTimer !== null) clearTimeout(demoteTimer);
    demoteTimer = setTimeout(() => {
      demoteTimer = null;
      track.style.willChange = "";
    }, LAYER_DEMOTE_MS);
  }

  function pause(reason) {
    const name = reason || "manual";
    pauseReasons.add(name);
    // An explicit stop beats leftover momentum; a soft pause (hover, offscreen)
    // lets the flick finish, which is what canRun() allows for.
    if (name === "manual" || name === "reduced-motion") glideVelocity = 0;
    // Only halt the loop if the momentum exemption does not keep it alive.
    if (!canRun()) stopLoop();
  }

  function resume(reason) {
    pauseReasons.delete(reason || "manual");
    if (!pauseReasons.size) startLoop();
  }

  /** Coalesce bursts of resize notifications into one measure per frame. */
  function queueMeasure() {
    if (measureQueued) return;
    measureQueued = true;
    requestAnimationFrame(() => {
      measureQueued = false;
      measure();
      startLoop();
    });
  }

  const cleanups = [];

  if (settings.respectReducedMotion) {
    if (prefersReducedMotion()) pauseReasons.add("reduced-motion");
    cleanups.push(
      watchReducedMotion((reduced) => {
        if (reduced) {
          pause("reduced-motion");
          // Freezing mid-scroll leaves an item clipped at each edge. Snap back
          // to the start so the content reads as a normal, static row.
          glideVelocity = 0;
          offset = 0;
          apply();
        } else {
          resume("reduced-motion");
        }
      })
    );
  }

  if (settings.observeResize && typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(queueMeasure);
    observeItem = function (el) {
      ro.observe(el);
    };
    ro.observe(container);
    originals.forEach(observeItem);
    cleanups.push(() => ro.disconnect());
  }

  if (settings.pauseOnHidden) {
    const onVisibility = function () {
      if (document.hidden) pause("hidden");
      else resume("hidden");
    };
    document.addEventListener("visibilitychange", onVisibility);
    cleanups.push(() =>
      document.removeEventListener("visibilitychange", onVisibility)
    );

    if (typeof IntersectionObserver !== "undefined") {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) resume("offscreen");
          else pause("offscreen");
        });
      });
      io.observe(container);
      cleanups.push(() => io.disconnect());
    }
  }

  measure();
  startLoop();

  const controller = {
    /** The generated track element. Useful for extensions. */
    track,
    /** The container this marquee is bound to. */
    container,
    /** Live settings object; mutate through the setters, not directly. */
    settings,

    start() {
      resume("manual");
      return controller;
    },
    stop() {
      pause("manual");
      return controller;
    },
    toggle() {
      return pauseReasons.has("manual") ? controller.start() : controller.stop();
    },
    /** True when anything at all is holding the marquee still. */
    get paused() {
      return pauseReasons.size > 0;
    },
    /** Why it is paused, e.g. ["hover", "offscreen"]. */
    get pausedBy() {
      // A Set is not array-like, so Array.prototype.slice would yield [].
      return Array.from(pauseReasons);
    },

    setSpeed(px) {
      if (typeof px !== "number" || !isFinite(px)) {
        throw new TypeError("setSpeed: expected a finite number of px/second");
      }
      settings.speed = px;
      return controller;
    },
    setDirection(direction) {
      const next = resolveDirection(direction);
      const prev = axisInfo();
      settings.direction = direction;
      if (next.axis !== prev.axis) {
        // Switching axes re-lays out the track, so the old offset is meaningless.
        offset = 0;
        Object.assign(track.style, {
          flexDirection: next.axis === "x" ? "row" : "column",
          width: next.axis === "x" ? "max-content" : "",
          height: next.axis === "y" ? "max-content" : "",
          flexWrap: next.axis === "x" ? "nowrap" : "",
        });
        measure();
      }
      return controller;
    },

    /** Re-measure after you add, remove, or restyle items. */
    update() {
      measure();
      startLoop();
      return controller;
    },

    /**
     * Append an item and re-measure. Inserts ahead of the clones so the new
     * item joins the real content set rather than trailing a copy of it.
     */
    addItem(el) {
      if (!(el instanceof Element)) {
        throw new TypeError("addItem: expected an Element");
      }
      track.insertBefore(el, track.querySelector("[data-marquee-clone]"));
      return controller.update();
    },

    /** Remove an item and re-measure. Returns true if it was there. */
    removeItem(el) {
      if (originals.indexOf(el) === -1) return false;
      el.remove();
      savedStyles.delete(el);
      controller.update();
      return true;
    },

    /** Current scroll position within one content set, in px. */
    get offset() {
      return offset;
    },
    setOffset(px) {
      offset = wrapOffset(px, setSize);
      apply();
      return controller;
    },
    /** Repeat distance of one content set, in px. */
    get setSize() {
      return setSize;
    },

    /**
     * Coast from a flick at `velocity` px/second in offset space, decaying to
     * a stop and then handing back to the normal scroll. Used by the drag
     * handler; call it directly to script a throw.
     */
    glide(velocity) {
      if (typeof velocity !== "number" || !isFinite(velocity)) {
        throw new TypeError("glide: expected a finite velocity in px/second");
      }
      glideVelocity = Math.abs(velocity) < GLIDE_CUTOFF ? 0 : velocity;
      if (glideVelocity !== 0) {
        startLoop();
        // An explicit stop or reduced motion refuses the loop outright; drop
        // the momentum rather than report gliding forever without moving.
        if (rafId === null) glideVelocity = 0;
      }
      return controller;
    },
    /** True while momentum from a flick is still playing out. */
    get gliding() {
      return glideVelocity !== 0;
    },

    /** Internal: used by the controls layer to compose pause reasons. */
    pause,
    resume,
    /** Register a teardown to run with destroy(). Used by the add-on layers. */
    addCleanup(fn) {
      cleanups.push(fn);
      return controller;
    },

    destroy() {
      teardown(container, MARQUEE_KEY);
    },
  };

  const cleanup = function () {
    glideVelocity = 0;
    stopLoop();
    if (demoteTimer !== null) clearTimeout(demoteTimer);
    cleanups.forEach((fn) => fn());
    removeClones();
    // Put the user's DOM back exactly as we found it.
    originals.forEach((el) => {
      const style = savedStyles.get(el);
      if (style === null || style === undefined) el.removeAttribute("style");
      else el.setAttribute("style", style);
      container.appendChild(el);
    });
    track.remove();
    if (containerStyle === null) container.removeAttribute("style");
    else container.setAttribute("style", containerStyle);
  };

  cleanup.controller = controller;
  container[MARQUEE_KEY] = cleanup;
  return controller;
}

/** Get the controller for a container, or null if it has no marquee. */
export function getMarquee(container) {
  const handle = container && container[MARQUEE_KEY];
  return handle ? handle.controller : null;
}

/** Tear down the marquee on `container` and restore its original DOM. */
export function clearMarquee(container) {
  teardown(container, MARQUEE_KEY);
}

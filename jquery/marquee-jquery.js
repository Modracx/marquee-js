/*!
 * jQuery marquee — seamless scrolling marquee / ticker
 * Kenneth D'silva (Modracx), Copyright (c) 2026
 * Licensed under the MIT License – https://opensource.org/licenses/MIT
 *
 * Standalone script-tag build. Registers $.fn.Marquee.
 * GENERATED FROM marquee-js/src BY build.mjs — DO NOT EDIT BY HAND.
 */
(function ($) {
  /* ---------------------------------------------------------------- *
   * core.js
   * ---------------------------------------------------------------- */

  /** Teardown handle stashed on the container element. */
  const MARQUEE_KEY = Symbol.for("marquee-js.marquee");

  /** Scroll directions mapped to an axis and the sign the offset advances in. */
  const DIRECTIONS = {
    left: { axis: "x", sign: 1 },
    right: { axis: "x", sign: -1 },
    up: { axis: "y", sign: 1 },
    down: { axis: "y", sign: -1 },
  };

  function resolveDirection(direction) {
    const d = DIRECTIONS[direction];
    if (!d) {
      throw new TypeError(
        `marquee-js: direction must be one of ${Object.keys(DIRECTIONS).join(", ")}, got "${direction}"`
      );
    }
    return d;
  }

  function isHorizontal(direction) {
    return resolveDirection(direction).axis === "x";
  }

  function createElement(tag, style = {}) {
    const el = document.createElement(tag);
    Object.assign(el.style, style);
    return el;
  }

  /**
   * True when `el` renders right-to-left. In an RTL flex row the first child is
   * the rightmost one, which inverts both the measurement and the transform.
   */
  function isRTL(el) {
    if (typeof getComputedStyle !== "function") return false;
    return getComputedStyle(el).direction === "rtl";
  }

  /** Wrap `value` into [0, size). Handles negatives, unlike a bare `%`. */
  function wrapOffset(value, size) {
    if (!(size > 0)) return 0;
    return ((value % size) + size) % size;
  }

  function clamp(value, min, max) {
    return value < min ? min : value > max ? max : value;
  }

  const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

  function prefersReducedMotion() {
    // matchMedia is missing in jsdom and old embedded webviews; assume motion is
    // fine there rather than silently refusing to animate.
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return window.matchMedia(REDUCED_MOTION_QUERY).matches;
  }

  /** Subscribe to reduced-motion changes. Returns an unsubscribe function. */
  function watchReducedMotion(callback) {
    if (typeof window === "undefined" || !window.matchMedia) return function () {};
    const mq = window.matchMedia(REDUCED_MOTION_QUERY);
    const handler = function (e) {
      callback(e.matches);
    };
    // Safari < 14 only has the deprecated addListener form.
    if (mq.addEventListener) {
      mq.addEventListener("change", handler);
      return function () {
        mq.removeEventListener("change", handler);
      };
    }
    mq.addListener(handler);
    return function () {
      mq.removeListener(handler);
    };
  }

  /** Run and drop the teardown stored under `key`, if any. */
  function teardown(container, key) {
    if (container && container[key]) {
      container[key]();
      delete container[key];
    }
  }

  /* ---------------------------------------------------------------- *
   * marquee.js
   * ---------------------------------------------------------------- */

  const marqueeDefaults = {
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
  function createMarquee(container, options = {}) {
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
  function getMarquee(container) {
    const handle = container && container[MARQUEE_KEY];
    return handle ? handle.controller : null;
  }

  /** Tear down the marquee on `container` and restore its original DOM. */
  function clearMarquee(container) {
    teardown(container, MARQUEE_KEY);
  }

  /* ---------------------------------------------------------------- *
   * controls.js
   * ---------------------------------------------------------------- */

  const controlDefaults = {
    /** Hold still while the pointer is over the marquee. */
    pauseOnHover: true,
    /**
     * Slow to this px/second while hovered instead of stopping. Requires
     * `pauseOnHover: false` — stopping and slowing are mutually exclusive.
     */
    hoverSpeed: null,
    /** Hold still while something inside has keyboard focus. */
    pauseOnFocus: true,
    /** Drag the marquee with mouse, touch or pen. */
    draggable: false,
    /** Px of movement before a drag counts as a drag and not a click. */
    dragThreshold: 4,
    /** Let a flick coast to a stop after the pointer lifts. */
    momentum: true,
    /** Arrow keys nudge, space toggles. Adds the container to the tab order. */
    keyboard: false,
    /** Px moved per arrow-key press. */
    keyboardStep: 40,
    /** Render an accessible play/pause button over the marquee. */
    showPauseButton: false,
    /** Corner for that button. */
    pauseButtonPosition: "bottom-right",
    /** Accessible names for the two button states. */
    pauseButtonLabels: { pause: "Pause scrolling", play: "Resume scrolling" },
  };

  /** Velocity samples older than this are stale for the flick calculation. */
  const FLICK_WINDOW_MS = 120;

  const BUTTON_CORNERS = {
    "top-left": { top: "8px", left: "8px" },
    "top-right": { top: "8px", right: "8px" },
    "bottom-left": { bottom: "8px", left: "8px" },
    "bottom-right": { bottom: "8px", right: "8px" },
  };

  /**
   * Wire interaction onto an existing marquee `controller`.
   * Returns a cleanup function; it is also registered with the controller so
   * `destroy()` removes these listeners too.
   */
  function attachControls(controller, options = {}) {
    if (!controller) throw new TypeError("attachControls: controller is required");
    const settings = { ...controlDefaults, ...options };
    const container = controller.container;
    const listeners = [];
    const nodes = [];

    if (settings.hoverSpeed != null && settings.pauseOnHover) {
      throw new TypeError(
        "attachControls: hoverSpeed requires pauseOnHover: false — a marquee " +
          "cannot both stop and slow down on hover"
      );
    }
    if (
      settings.hoverSpeed != null &&
      (typeof settings.hoverSpeed !== "number" || !isFinite(settings.hoverSpeed))
    ) {
      throw new TypeError("attachControls: hoverSpeed must be a number of px/second");
    }
    if (!BUTTON_CORNERS[settings.pauseButtonPosition]) {
      throw new TypeError(
        `attachControls: pauseButtonPosition must be one of ${Object.keys(BUTTON_CORNERS).join(", ")}`
      );
    }

    function on(target, type, handler, opts) {
      target.addEventListener(type, handler, opts);
      listeners.push(() => target.removeEventListener(type, handler, opts));
    }

    const axisOf = () => resolveDirection(controller.settings.direction).axis;

    /* ---------------------------------------------------------------- *
     * Hover — either stop, or drop to hoverSpeed
     * ---------------------------------------------------------------- */

    if (settings.pauseOnHover) {
      on(container, "pointerenter", () => controller.pause("hover"));
      on(container, "pointerleave", () => controller.resume("hover"));
    } else if (settings.hoverSpeed != null) {
      let restoreSpeed = null;
      on(container, "pointerenter", () => {
        if (restoreSpeed === null) restoreSpeed = controller.settings.speed;
        controller.setSpeed(settings.hoverSpeed);
      });
      on(container, "pointerleave", () => {
        if (restoreSpeed !== null) {
          controller.setSpeed(restoreSpeed);
          restoreSpeed = null;
        }
      });
    }

    if (settings.pauseOnFocus) {
      // focusin/focusout bubble, so one pair covers every descendant.
      on(container, "focusin", () => controller.pause("focus"));
      on(container, "focusout", () => controller.resume("focus"));
    }

    /* ---------------------------------------------------------------- *
     * Pointer drag, with optional flick momentum
     * ---------------------------------------------------------------- */

    if (settings.draggable) {
      let drag = null;

      container.style.touchAction = axisOf() === "x" ? "pan-y" : "pan-x";
      container.style.cursor = "grab";

      const coord = (e) => (axisOf() === "x" ? e.clientX : e.clientY);

      on(container, "pointerdown", (e) => {
        // Ignore secondary buttons so right-click menus still work, and let the
        // pause button handle its own clicks.
        if (e.button !== 0 && e.pointerType === "mouse") return;
        if (e.target.closest("[data-marquee-chrome]")) return;
        controller.glide(0);
        drag = {
          id: e.pointerId,
          start: coord(e),
          from: controller.offset,
          moved: false,
          samples: [{ t: e.timeStamp, p: coord(e) }],
        };
        controller.pause("drag");
        container.setPointerCapture(e.pointerId);
        container.style.cursor = "grabbing";
      });

      on(container, "pointermove", (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const now = coord(e);
        const delta = now - drag.start;
        if (Math.abs(delta) >= settings.dragThreshold) drag.moved = true;
        // translate is driven by -offset, so dragging forward shrinks the offset.
        controller.setOffset(drag.from - delta);

        drag.samples.push({ t: e.timeStamp, p: now });
        while (
          drag.samples.length > 2 &&
          e.timeStamp - drag.samples[0].t > FLICK_WINDOW_MS
        ) {
          drag.samples.shift();
        }
      });

      /** Px/second in offset space over the tail of the gesture. */
      function flickVelocity(d, endTime) {
        if (!settings.momentum || d.samples.length < 2) return 0;
        const first = d.samples[0];
        const last = d.samples[d.samples.length - 1];
        const ms = (endTime || last.t) - first.t;
        if (ms <= 0) return 0;
        // Pointer moving forward decreases the offset, hence the negation.
        return (-(last.p - first.p) / ms) * 1000;
      }

      const endDrag = function (e) {
        if (!drag || e.pointerId !== drag.id) return;
        const moved = drag.moved;
        const velocity = flickVelocity(drag, e.timeStamp);
        drag = null;
        container.style.cursor = "grab";
        if (container.hasPointerCapture(e.pointerId)) {
          container.releasePointerCapture(e.pointerId);
        }
        controller.resume("drag");
        if (moved && velocity) controller.glide(velocity);

        // A drag that ends over a link must not also activate it.
        if (moved) {
          const swallow = function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
          };
          container.addEventListener("click", swallow, { capture: true, once: true });
          // If no click follows, drop the one-shot listener on the next frame.
          requestAnimationFrame(() =>
            container.removeEventListener("click", swallow, { capture: true })
          );
        }
      };

      on(container, "pointerup", endDrag);
      on(container, "pointercancel", endDrag);
      // Dragging text or images inside the marquee fights the pointer drag.
      on(container, "dragstart", (e) => e.preventDefault());
    }

    /* ---------------------------------------------------------------- *
     * Keyboard
     * ---------------------------------------------------------------- */

    if (settings.keyboard) {
      const hadTabIndex = container.hasAttribute("tabindex");
      if (!hadTabIndex) container.setAttribute("tabindex", "0");
      if (!container.hasAttribute("role")) container.setAttribute("role", "group");
      if (!container.hasAttribute("aria-label")) {
        container.setAttribute("aria-label", "Scrolling content");
      }
      listeners.push(() => {
        if (!hadTabIndex) container.removeAttribute("tabindex");
      });

      const NUDGE = {
        ArrowLeft: { axis: "x", by: -1 },
        ArrowRight: { axis: "x", by: 1 },
        ArrowUp: { axis: "y", by: -1 },
        ArrowDown: { axis: "y", by: 1 },
      };

      on(container, "keydown", (e) => {
        // Never hijack keys meant for a control the user has focused.
        if (e.target !== container && e.target.closest("a, button, input, select, textarea")) {
          return;
        }
        if (e.key === " " || e.key === "Spacebar") {
          e.preventDefault();
          controller.toggle();
          return;
        }
        const nudge = NUDGE[e.key];
        if (!nudge || nudge.axis !== axisOf()) return;
        e.preventDefault();
        controller.glide(0);
        controller.setOffset(controller.offset + nudge.by * settings.keyboardStep);
      });
    }

    /* ---------------------------------------------------------------- *
     * Pause button
     * ---------------------------------------------------------------- */

    if (settings.showPauseButton) {
      const button = createElement("button", {
        position: "absolute",
        zIndex: "20",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: "28px",
        height: "28px",
        padding: "0",
        borderRadius: "50%",
        border: "1px solid rgba(127, 127, 127, 0.45)",
        background: "rgba(20, 20, 20, 0.62)",
        color: "#fff",
        font: "inherit",
        fontSize: "11px",
        lineHeight: "1",
        cursor: "pointer",
        ...BUTTON_CORNERS[settings.pauseButtonPosition],
      });
      button.type = "button";
      // Excluded from measurement and from the drag handler.
      button.dataset.marqueeChrome = "";

      const sync = function () {
        // Track the explicit stop, not the aggregate: a marquee paused only
        // because it is hovered or offscreen is still "playing" as far as the
        // user's intent goes, and flipping the button under their cursor
        // mid-hover would be nonsense.
        const paused = controller.pausedBy.indexOf("manual") !== -1;
        button.textContent = paused ? "▶" : "❚❚";
        button.setAttribute(
          "aria-label",
          paused ? settings.pauseButtonLabels.play : settings.pauseButtonLabels.pause
        );
        button.setAttribute("aria-pressed", String(paused));
      };

      button.addEventListener("click", (e) => {
        e.stopPropagation();
        controller.toggle();
        sync();
      });
      // Hovering or focusing the button itself must not read as pausing.
      button.addEventListener("pointerenter", (e) => e.stopPropagation());
      button.addEventListener("pointerleave", (e) => e.stopPropagation());

      container.appendChild(button);
      nodes.push(button);
      sync();

      // The marquee can also be paused by hover, focus or the API, so keep the
      // label honest rather than tracking only our own clicks.
      const poll = setInterval(sync, 250);
      listeners.push(() => clearInterval(poll));
    }

    const cleanup = function () {
      listeners.forEach((off) => off());
      listeners.length = 0;
      nodes.forEach((el) => el.remove());
      nodes.length = 0;
    };

    controller.addCleanup(cleanup);
    return cleanup;
  }

  /* ---------------------------------------------------------------- *
   * effects.js
   * ---------------------------------------------------------------- */

  const effectDefaults = {
    /** Fade the marquee out at both ends. `true` uses `fadeSize`. */
    fadeEdges: false,
    /** Length of each fade, in px. */
    fadeSize: 48,
  };

  /**
   * Apply (or remove) the edge fade on a marquee `controller`.
   * Uses a CSS mask so the fade works over any background, unlike the usual
   * pair of gradient overlays that have to match the page colour.
   */
  function applyEdgeFade(controller, options = {}) {
    if (!controller) throw new TypeError("applyEdgeFade: controller is required");
    const settings = { ...effectDefaults, ...options };
    const el = controller.container;

    if (!settings.fadeEdges) {
      el.style.maskImage = "";
      el.style.webkitMaskImage = "";
      return;
    }

    const horizontal =
      resolveDirection(controller.settings.direction).axis === "x";
    const size = settings.fadeSize + "px";
    const gradient =
      `linear-gradient(to ${horizontal ? "right" : "bottom"}, ` +
      `transparent 0, #000 ${size}, ` +
      `#000 calc(100% - ${size}), transparent 100%)`;

    el.style.maskImage = gradient;
    el.style.webkitMaskImage = gradient; // Safari still wants the prefix
  }

  /* ---------------------------------------------------------------- *
   * autoinit.js
   * ---------------------------------------------------------------- */

  /** Elements carrying this attribute are picked up by autoInit(). */
  const AUTO_SELECTOR = "[data-marquee]";

  /** Our own markers, which must never be read back as options. */
  const RESERVED = ["marquee", "marqueeTrack", "marqueeClone", "marqueeChrome"];

  /** "60" -> 60, "false" -> false, "" -> true, anything else stays a string. */
  function coerce(raw) {
    if (raw === "") return true; // bare `data-marquee-draggable` reads as on
    if (raw === "true") return true;
    if (raw === "false") return false;
    if (raw === "null") return null;
    const n = Number(raw);
    return raw.trim() !== "" && !Number.isNaN(n) ? n : raw;
  }

  /** marqueePauseOnHover -> pauseOnHover */
  function optionName(datasetKey) {
    const rest = datasetKey.slice("marquee".length);
    return rest.charAt(0).toLowerCase() + rest.slice(1);
  }

  /**
   * Read options off an element's data attributes.
   *
   * `data-marquee` may hold a JSON object; individual `data-marquee-*`
   * attributes are merged over it, which is easier to produce from a CMS field
   * than embedded JSON:
   *
   *   <div data-marquee='{"speed":80}' data-marquee-direction="right">
   *   <div data-marquee data-marquee-speed="40" data-marquee-fade-edges>
   */
  function readMarqueeOptions(el) {
    const options = {};

    const json = el.getAttribute("data-marquee");
    if (json && json.trim() && json.trim() !== "true") {
      try {
        Object.assign(options, JSON.parse(json));
      } catch (e) {
        throw new SyntaxError(
          `marquee-js: data-marquee is not valid JSON on <${el.tagName.toLowerCase()}> — ` +
            `received ${json}`
        );
      }
    }

    Object.keys(el.dataset).forEach((key) => {
      if (!key.startsWith("marquee") || RESERVED.indexOf(key) !== -1) return;
      options[optionName(key)] = coerce(el.dataset[key]);
    });

    return options;
  }

  /** Elements under `root` that want a marquee and do not already have one. */
  function autoTargets(root, hasMarquee) {
    const scope = root || document;
    const found = [];
    if (scope.matches && scope.matches(AUTO_SELECTOR)) found.push(scope);
    if (scope.querySelectorAll) {
      Array.prototype.push.apply(
        found,
        Array.prototype.slice.call(scope.querySelectorAll(AUTO_SELECTOR))
      );
    }
    // Skip anything already initialised so autoInit is safe to call repeatedly.
    return found.filter((el) => !hasMarquee(el));
  }

  const defaults = Object.assign({}, marqueeDefaults, controlDefaults, effectDefaults);

  function create(container, options) {
    const opts = options || {};
    const settings = Object.assign({}, defaults, opts);

    // hoverSpeed and pauseOnHover are mutually exclusive, and pauseOnHover
    // defaults to true — so asking only for hoverSpeed would otherwise always
    // throw. Asking for one is taken as declining the other.
    if (opts.hoverSpeed != null && opts.pauseOnHover === undefined) {
      settings.pauseOnHover = false;
    }

    const controller = createMarquee(container, settings);
    attachControls(controller, settings);
    applyEdgeFade(controller, settings);
    return controller;
  }

  function clear(container) {
    clearMarquee(container);
  }

  function autoInit(root) {
    return autoTargets(root, getMarquee).map(function (el) {
      return create(el, readMarqueeOptions(el));
    });
  }

  // Declarative setup: anything with [data-marquee] starts on its own.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      autoInit(document);
    });
  } else {
    autoInit(document);
  }

  const READERS = {
    get: function (el) {
      return getMarquee(el);
    },
    paused: function (el) {
      const c = getMarquee(el);
      return c ? c.paused : false;
    },
    offset: function (el) {
      const c = getMarquee(el);
      return c ? c.offset : 0;
    },
  };

  const ACTIONS = {
    start: function (c) {
      c.start();
    },
    stop: function (c) {
      c.stop();
    },
    toggle: function (c) {
      c.toggle();
    },
    update: function (c) {
      c.update();
    },
    setSpeed: function (c, a) {
      c.setSpeed(a);
    },
    setDirection: function (c, a) {
      c.setDirection(a);
    },
    setOffset: function (c, a) {
      c.setOffset(a);
    },
  };

  $.fn.Marquee = function (method, a) {
    if (READERS[method]) {
      return this.length ? READERS[method](this[0]) : null;
    }

    return this.each(function () {
      if (method === "create" || method === undefined) {
        create(this, a);
        return;
      }
      if (method === "clear" || method === "destroy") {
        clear(this);
        return;
      }
      if (ACTIONS[method]) {
        const controller = getMarquee(this);
        if (!controller) {
          throw new Error(
            'marquee-js: no marquee on this element — call .Marquee("create") first'
          );
        }
        ACTIONS[method](controller, a);
        return;
      }
      throw new Error(
        'marquee-js: unknown method "' + method + '" — expected one of "create", ' +
          '"clear", ' +
          Object.keys(ACTIONS)
            .concat(Object.keys(READERS))
            .map(function (k) {
              return '"' + k + '"';
            })
            .join(", ")
      );
    });
  };

  // Also exposed as a plain object for callers that skip the plugin wrapper.
  $.Marquee = {
    create: create,
    clear: clear,
    get: getMarquee,
    autoInit: autoInit,
    defaults: defaults,
    createMarquee: createMarquee,
    clearMarquee: clearMarquee,
    attachControls: attachControls,
    applyEdgeFade: applyEdgeFade,
    prefersReducedMotion: prefersReducedMotion,
    readMarqueeOptions: readMarqueeOptions,
  };
})(jQuery);

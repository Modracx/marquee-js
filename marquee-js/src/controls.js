/*!
 * marquee-js/controls — hover, focus, pointer drag, keyboard and pause button
 * Kenneth D'silva (Modracx), Copyright (c) 2026
 * Licensed under the MIT License – https://opensource.org/licenses/MIT
 */
import { createElement, resolveDirection } from "./core.js";

export const controlDefaults = {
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
export function attachControls(controller, options = {}) {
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

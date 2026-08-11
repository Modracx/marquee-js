/*!
 * marquee-js/effects — edge fade masking
 * Kenneth D'silva (Modracx), Copyright (c) 2026
 * Licensed under the MIT License – https://opensource.org/licenses/MIT
 */
import { resolveDirection } from "./core.js";

export const effectDefaults = {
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
export function applyEdgeFade(controller, options = {}) {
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

/*!
 * marquee-js
 * Kenneth D'silva (Modracx), Copyright (c) 2026
 * Licensed under the MIT License – https://opensource.org/licenses/MIT
 */
import {
  createMarquee,
  clearMarquee,
  getMarquee,
  marqueeDefaults,
} from "./marquee.js";
import { attachControls, controlDefaults } from "./controls.js";
import { applyEdgeFade, effectDefaults } from "./effects.js";
import { AUTO_SELECTOR, autoTargets, readMarqueeOptions } from "./autoinit.js";
import { prefersReducedMotion } from "./core.js";

export {
  createMarquee,
  clearMarquee,
  getMarquee,
  attachControls,
  applyEdgeFade,
  prefersReducedMotion,
  readMarqueeOptions,
  AUTO_SELECTOR,
  marqueeDefaults,
  controlDefaults,
  effectDefaults,
};

export const defaults = {
  ...marqueeDefaults,
  ...controlDefaults,
  ...effectDefaults,
};

/**
 * Build a marquee inside `container`, with interaction and effects applied.
 * Any marquee already on that container is torn down first.
 * Returns the controller: `.start()`, `.stop()`, `.setSpeed()`, `.destroy()`.
 */
export function create(container, options = {}) {
  const settings = { ...defaults, ...options };

  // `hoverSpeed` and `pauseOnHover` are mutually exclusive, and pauseOnHover
  // defaults to true — so asking only for hoverSpeed would otherwise always
  // throw. Asking for one is taken as declining the other.
  if (options.hoverSpeed != null && options.pauseOnHover === undefined) {
    settings.pauseOnHover = false;
  }

  const controller = createMarquee(container, settings);
  attachControls(controller, settings);
  applyEdgeFade(controller, settings);
  return controller;
}

/** Tear down the marquee on `container` and restore its original DOM. */
export function clear(container) {
  clearMarquee(container);
}

/**
 * Build a marquee on every `[data-marquee]` element under `root`, reading its
 * options from data attributes. Already-initialised elements are skipped, so
 * this is safe to call again after inserting content.
 *
 *   <div data-marquee data-marquee-speed="40" data-marquee-fade-edges>
 *
 * Returns the controllers it created.
 */
export function autoInit(root) {
  return autoTargets(root, getMarquee).map((el) =>
    create(el, readMarqueeOptions(el))
  );
}

const Marquee = {
  create,
  clear,
  get: getMarquee,
  autoInit,
  defaults,
  // granular control
  createMarquee,
  clearMarquee,
  attachControls,
  applyEdgeFade,
  // helpers
  prefersReducedMotion,
  readMarqueeOptions,
};

export default Marquee;

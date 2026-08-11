/*!
 * marquee-js — shared internals
 * Kenneth D'silva (Modracx), Copyright (c) 2026
 * Licensed under the MIT License – https://opensource.org/licenses/MIT
 */

/** Teardown handle stashed on the container element. */
export const MARQUEE_KEY = Symbol.for("marquee-js.marquee");

/** Scroll directions mapped to an axis and the sign the offset advances in. */
export const DIRECTIONS = {
  left: { axis: "x", sign: 1 },
  right: { axis: "x", sign: -1 },
  up: { axis: "y", sign: 1 },
  down: { axis: "y", sign: -1 },
};

export function resolveDirection(direction) {
  const d = DIRECTIONS[direction];
  if (!d) {
    throw new TypeError(
      `marquee-js: direction must be one of ${Object.keys(DIRECTIONS).join(", ")}, got "${direction}"`
    );
  }
  return d;
}

export function isHorizontal(direction) {
  return resolveDirection(direction).axis === "x";
}

export function createElement(tag, style = {}) {
  const el = document.createElement(tag);
  Object.assign(el.style, style);
  return el;
}

/**
 * True when `el` renders right-to-left. In an RTL flex row the first child is
 * the rightmost one, which inverts both the measurement and the transform.
 */
export function isRTL(el) {
  if (typeof getComputedStyle !== "function") return false;
  return getComputedStyle(el).direction === "rtl";
}

/** Wrap `value` into [0, size). Handles negatives, unlike a bare `%`. */
export function wrapOffset(value, size) {
  if (!(size > 0)) return 0;
  return ((value % size) + size) % size;
}

export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion() {
  // matchMedia is missing in jsdom and old embedded webviews; assume motion is
  // fine there rather than silently refusing to animate.
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/** Subscribe to reduced-motion changes. Returns an unsubscribe function. */
export function watchReducedMotion(callback) {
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
export function teardown(container, key) {
  if (container && container[key]) {
    container[key]();
    delete container[key];
  }
}

/*!
 * marquee-js/jquery — jQuery plugin wrapper
 * Kenneth D'silva (Modracx), Copyright (c) 2026
 * Licensed under the MIT License – https://opensource.org/licenses/MIT
 */
import { create, clear } from "./index.js";
import { getMarquee } from "./marquee.js";

/** Methods that read from the first element instead of iterating the set. */
const READERS = {
  get: (el) => getMarquee(el),
  paused: (el) => {
    const c = getMarquee(el);
    return c ? c.paused : false;
  },
  offset: (el) => {
    const c = getMarquee(el);
    return c ? c.offset : 0;
  },
};

/** Methods forwarded to the controller on every matched element. */
const ACTIONS = {
  start: (c) => c.start(),
  stop: (c) => c.stop(),
  toggle: (c) => c.toggle(),
  update: (c) => c.update(),
  setSpeed: (c, a) => c.setSpeed(a),
  setDirection: (c, a) => c.setDirection(a),
  setOffset: (c, a) => c.setOffset(a),
};

/**
 * Register `$.fn.Marquee` on a jQuery instance.
 * Call this yourself when jQuery is loaded from a CDN as a global instead of
 * being installed as a dependency.
 */
export function registerMarqueePlugin($) {
  if (!$ || !$.fn) {
    throw new TypeError("marquee-js/jquery: a jQuery instance is required");
  }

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
        `marquee-js: unknown method "${method}" — expected one of "create", ` +
          `"clear", ${Object.keys(ACTIONS).concat(Object.keys(READERS)).map((k) => `"${k}"`).join(", ")}`
      );
    });
  };

  // Also exposed as a plain object for callers that skip the plugin wrapper.
  $.Marquee = {
    create,
    clear,
    get: getMarquee,
  };

  return $;
}

// Auto-register against a global jQuery when one is present (CDN / script tag).
const globalJQuery =
  typeof window !== "undefined" ? window.jQuery || window.$ : undefined;

if (globalJQuery && globalJQuery.fn) {
  registerMarqueePlugin(globalJQuery);
}

export default registerMarqueePlugin;

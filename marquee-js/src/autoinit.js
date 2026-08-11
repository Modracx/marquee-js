/*!
 * marquee-js/autoinit — declarative setup from data attributes
 * Kenneth D'silva (Modracx), Copyright (c) 2026
 * Licensed under the MIT License – https://opensource.org/licenses/MIT
 */

/** Elements carrying this attribute are picked up by autoInit(). */
export const AUTO_SELECTOR = "[data-marquee]";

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
export function readMarqueeOptions(el) {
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
export function autoTargets(root, hasMarquee) {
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

#!/usr/bin/env node
/*!
 * marquee-js build — generates the standalone script-tag builds from src/.
 *
 * The ES modules in marquee-js/src are written so they can be concatenated:
 * imports only ever appear at the top of a file, exports are only ever
 * `export function` / `export const` declarations, and every top-level name is
 * unique across the whole source tree. Stripping the module syntax and joining
 * the files in dependency order therefore produces valid script.
 *
 * Run: node build.mjs
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "marquee-js", "src");

/** Dependency order. core has no imports; index composes all the layers. */
const MODULES = [
  "core.js",
  "marquee.js",
  "controls.js",
  "effects.js",
  "autoinit.js",
];

/** Drop the module syntax, keep the declarations. */
function stripModuleSyntax(code) {
  return (
    code
      // `import { a, b } from "./x.js";`, including multi-line forms
      .replace(/^import\s[\s\S]*?from\s*["'][^"']+["'];?[ \t]*$/gm, "")
      // `export function f(` / `export const x =` -> keep the declaration
      .replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)/gm, "")
      // `export { a, b };` re-export lists
      .replace(/^export\s*\{[\s\S]*?\}\s*;?[ \t]*$/gm, "")
      // `export default X;`
      .replace(/^export\s+default\s[\s\S]*?;[ \t]*$/gm, "")
      .trim()
  );
}

/** Strip the `/*! ... *\/` banner; the bundle carries its own. */
function stripBanner(code) {
  return code.replace(/^\/\*![\s\S]*?\*\/\s*/, "");
}

async function loadBody() {
  const parts = [];
  for (const name of MODULES) {
    const raw = await readFile(join(src, name), "utf8");
    const body = stripModuleSyntax(stripBanner(raw));
    parts.push(
      `  /* ---------------------------------------------------------------- *\n` +
        `   * ${name}\n` +
        `   * ---------------------------------------------------------------- */\n\n` +
        body
          .split("\n")
          .map((line) => (line.trim() ? "  " + line : ""))
          .join("\n")
    );
  }
  return parts.join("\n\n");
}

const SHARED_COMPOSE = `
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
`;

const VANILLA_TAIL = `
  window.Marquee = {
    create: create,
    clear: clear,
    get: getMarquee,
    autoInit: autoInit,
    defaults: defaults,
    // granular control
    createMarquee: createMarquee,
    clearMarquee: clearMarquee,
    attachControls: attachControls,
    applyEdgeFade: applyEdgeFade,
    // helpers
    prefersReducedMotion: prefersReducedMotion,
    readMarqueeOptions: readMarqueeOptions,
  };
})();
`;

const JQUERY_TAIL = `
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
`;

function banner(title, note) {
  return (
    `/*!\n` +
    ` * ${title}\n` +
    ` * Kenneth D'silva (Modracx), Copyright (c) 2026\n` +
    ` * Licensed under the MIT License – https://opensource.org/licenses/MIT\n` +
    ` *\n` +
    ` * ${note}\n` +
    ` * GENERATED FROM marquee-js/src BY build.mjs — DO NOT EDIT BY HAND.\n` +
    ` */\n`
  );
}

const body = await loadBody();

await writeFile(
  join(root, "vanilla", "marquee-vanilla.js"),
  banner(
    "vanilla js marquee — seamless scrolling marquee / ticker",
    "Standalone script-tag build. Attaches window.Marquee."
  ) +
    "(function () {\n" +
    body +
    "\n" +
    SHARED_COMPOSE +
    VANILLA_TAIL,
  "utf8"
);

await writeFile(
  join(root, "jquery", "marquee-jquery.js"),
  banner(
    "jQuery marquee — seamless scrolling marquee / ticker",
    "Standalone script-tag build. Registers $.fn.Marquee."
  ) +
    "(function ($) {\n" +
    body +
    "\n" +
    SHARED_COMPOSE +
    JQUERY_TAIL,
  "utf8"
);

console.log("built vanilla/marquee-vanilla.js and jquery/marquee-jquery.js");

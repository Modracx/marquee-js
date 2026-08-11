# marquee-js

Seamless scrolling marquee / ticker for the web — any direction, drag to
scroll, pause on hover, edge fades, and reduced-motion aware. Zero
dependencies.

Not the deprecated `<marquee>` tag. This measures your content, tiles enough
copies to cover the viewport, and drives a `translate3d` on a single
`requestAnimationFrame` loop, so the loop point is invisible and the speed is
identical on a 60 Hz laptop and a 144 Hz monitor.

Three ways to use it, one engine behind all three.

---

## Repository layout

| Path | What it is |
| --- | --- |
| `marquee-js/` | The npm package — ES modules, TypeScript types, demos. The source of truth. |
| `vanilla/` | Standalone `<script>` build. Attaches `window.Marquee`. |
| `jquery/` | Standalone `<script>` build. Registers `$.fn.Marquee`. |
| `build.mjs` | Generates both standalone builds from `marquee-js/src`. |

The two standalone builds are **generated** — edit `marquee-js/src` and run
`node build.mjs`, never edit `vanilla/marquee-vanilla.js` or
`jquery/marquee-jquery.js` by hand.

---

## Install

### npm

```bash
npm install @modracx/marquee-js
```

```js
import Marquee from "@modracx/marquee-js";

Marquee.create(document.querySelector("#logos"), {
  speed: 60,
  gap: 40,
  fadeEdges: true,
});
```

### Vanilla, script tag

```html
<div id="logos">
  <div>Acme</div>
  <div>Globex</div>
  <div>Initech</div>
</div>

<script src="vanilla/marquee-vanilla.js"></script>
<script>
  Marquee.create(document.getElementById("logos"), {
    speed: 60,
    pauseOnHover: true,
  });
</script>
```

### No JavaScript at all

Both standalone builds run `autoInit(document)` on `DOMContentLoaded`, so a
marquee can be declared entirely in markup — which is what makes this usable
from a CMS or page builder:

```html
<div data-marquee data-marquee-speed="40" data-marquee-fade-edges>
  <div>Acme</div>
  <div>Globex</div>
</div>
<script src="vanilla/marquee-vanilla.js"></script>
```

Attribute names are option names in kebab-case; values are coerced, and a
valueless attribute reads as `true`. `data-marquee` may also hold JSON:
`data-marquee='{"speed":80}'`.

### jQuery, script tag

```html
<script src="https://code.jquery.com/jquery-3.7.1.min.js"></script>
<script src="jquery/marquee-jquery.js"></script>
<script>
  $("#logos").Marquee("create", { speed: 60, gap: 40 });
</script>
```

Every direct child of the container becomes one marquee item. There is no
wrapper markup to add and no stylesheet to copy in.

---

## Options

```js
Marquee.create(el, {
  // engine
  direction: "left",          // "left" | "right" | "up" | "down"
  speed: 60,                  // px per second, frame-rate independent
  gap: 40,                    // px between items
  autoplay: true,
  respectReducedMotion: true, // hold still under prefers-reduced-motion
  pauseOnHidden: true,        // pause when the tab or the marquee is not visible
  observeResize: true,        // re-measure on resize, coalesced per frame

  // interaction
  pauseOnHover: true,
  hoverSpeed: null,           // slow to N px/s instead of stopping
  pauseOnFocus: true,         // for keyboard users tabbing through it
  draggable: false,           // mouse, touch and pen
  dragThreshold: 4,           // px before a drag suppresses the click
  momentum: true,             // a flick coasts to a stop
  keyboard: false,            // arrows nudge, space toggles
  showPauseButton: false,     // a real, accessible <button>

  // effects
  fadeEdges: false,           // CSS mask, works over any background
  fadeSize: 48,
});
```

---

## Controlling it

`create()` returns a controller; `Marquee.get(el)` fetches it later.

```js
const m = Marquee.create(el);

m.stop();
m.start();
m.toggle();
m.setSpeed(120);
m.setDirection("up");
m.addItem(node);      // append and re-measure
m.removeItem(node);
m.update();           // re-measure after your own DOM edits
m.glide(600);         // coast from a flick
m.destroy();          // restores the original DOM exactly

m.paused;             // boolean
m.pausedBy;           // ["hover", "offscreen"]
m.offset;             // px within one content set
m.setSize;            // repeat distance in px
```

Pausing is tracked by **reason**, not a boolean, so hover, focus, drag, tab
visibility, offscreen and reduced-motion each hold their own. Hovering a
marquee you already stopped will not restart it on pointer-out.

The jQuery surface mirrors this:

```js
$(".ticker").Marquee("create", opts);
$(".ticker").Marquee("start");
$(".ticker").Marquee("setSpeed", 120);
$(".ticker").Marquee("destroy");

$(".ticker").Marquee("get");     // controller from the first element
$(".ticker").Marquee("paused");  // boolean
```

Full API, recipes and the accessibility notes are in
[`marquee-js/README.md`](marquee-js/README.md).

---

## Try it

The test runners exercise every feature and expose a live control panel.
Serve the directory over HTTP — the ES module demos will not run from
`file://`.

```bash
python3 -m http.server 8000
```

- `vanilla/index-vanilla-js-test.html` — standalone build
- `jquery/index-jquery-test.html` — standalone build
- `marquee-js/demo/vanilla.html` — ES modules, straight from `src/`
- `marquee-js/demo/jquery.html` — ES modules, plugin entry point

---

## Accessibility

Clones are `aria-hidden` and `inert`, so screen readers read the content once
and tab order visits it once. Reduced motion is respected by default, watched
rather than read once at startup, and snaps the marquee home instead of
freezing it mid-item. Focus pauses the scroll.

WCAG 2.2.2 asks for a way to pause motion lasting more than five seconds, and
`pauseOnHover` does not satisfy it — it is unreachable by keyboard, touch and
screen reader alike. Set `showPauseButton: true` for a real `<button>` with
`aria-label` and `aria-pressed`, and `keyboard: true` for space-to-toggle and
arrow-key nudging.

**RTL** is detected from the container's computed `direction`; `dir="rtl"` on
the element or any ancestor is enough. Direction names stay visual, so
`"left"` scrolls visually left either way.

**Item margins add to `gap`, they do not replace it.** If spacing looks
doubled after porting existing markup, set `gap: 0` or zero the margins —
see the [package README](marquee-js/README.md#item-margins-vs-gap).

---

## Building

```bash
node build.mjs
```

Reads `marquee-js/src`, strips the module syntax, concatenates the modules in
dependency order and wraps them for each target. No dependencies, no toolchain.

---

## Browser support

Chrome / Edge 88+, Firefox 78+, Safari 14+. Missing `ResizeObserver`,
`IntersectionObserver`, `matchMedia`, `inert` or CSS `mask-image` each degrade
to a smaller feature set rather than breaking the marquee.

---

## Developer

Built by **Kenneth D'silva** — [modracx.com](https://modracx.com/)

---

## License

MIT © Kenneth D'silva (Modracx)

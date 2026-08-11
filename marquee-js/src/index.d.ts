/*!
 * marquee-js — type definitions
 * Kenneth D'silva (Modracx), Copyright (c) 2026
 * Licensed under the MIT License – https://opensource.org/licenses/MIT
 */

export type Direction = "left" | "right" | "up" | "down";

export interface MarqueeOptions {
  /** Scroll direction. Default "left". */
  direction?: Direction;
  /** CSS pixels per second. Frame-rate independent. Default 60. */
  speed?: number;
  /** Space between items, in px. Default 40. */
  gap?: number;
  /** Start scrolling immediately. Default true. */
  autoplay?: boolean;
  /** Hold still when the OS asks for reduced motion. Default true. */
  respectReducedMotion?: boolean;
  /** Pause while the tab is hidden or the marquee is offscreen. Default true. */
  pauseOnHidden?: boolean;
  /** Re-measure when the container or its content resizes. Default true. */
  observeResize?: boolean;
  /** How fast a flick decays, in e-folds per second. Default 4. */
  dragDecay?: number;
}

export type PauseButtonPosition =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";

export interface ControlOptions {
  /** Hold still while the pointer is over the marquee. Default true. */
  pauseOnHover?: boolean;
  /**
   * Slow to this px/second while hovered instead of stopping. Requires
   * `pauseOnHover: false`; passing only `hoverSpeed` to `create()` sets that
   * for you. Default null.
   */
  hoverSpeed?: number | null;
  /** Hold still while something inside has keyboard focus. Default true. */
  pauseOnFocus?: boolean;
  /** Drag with mouse, touch or pen. Default false. */
  draggable?: boolean;
  /** Px of movement before a drag counts as a drag, not a click. Default 4. */
  dragThreshold?: number;
  /** Let a flick coast to a stop after the pointer lifts. Default true. */
  momentum?: boolean;
  /** Arrow keys nudge, space toggles. Adds a tabindex. Default false. */
  keyboard?: boolean;
  /** Px moved per arrow-key press. Default 40. */
  keyboardStep?: number;
  /** Render an accessible play/pause button. Default false. */
  showPauseButton?: boolean;
  /** Corner for that button. Default "bottom-right". */
  pauseButtonPosition?: PauseButtonPosition;
  /** Accessible names for the two button states. */
  pauseButtonLabels?: { pause: string; play: string };
}

export interface EffectOptions {
  /** Fade the marquee out at both ends. Default false. */
  fadeEdges?: boolean;
  /** Length of each fade, in px. Default 48. */
  fadeSize?: number;
}

export type Options = MarqueeOptions & ControlOptions & EffectOptions;

export interface MarqueeController {
  /** The generated track element holding the items and their clones. */
  readonly track: HTMLElement;
  /** The element this marquee is bound to. */
  readonly container: HTMLElement;
  /** Live settings. Change these through the setters, not directly. */
  readonly settings: Required<Options>;

  start(): MarqueeController;
  stop(): MarqueeController;
  toggle(): MarqueeController;
  /** True when anything at all is holding the marquee still. */
  readonly paused: boolean;
  /** Why it is paused, e.g. ["hover", "offscreen"]. */
  readonly pausedBy: string[];

  setSpeed(pxPerSecond: number): MarqueeController;
  setDirection(direction: Direction): MarqueeController;

  /** Re-measure after adding, removing or restyling items. */
  update(): MarqueeController;
  /** Append an item ahead of the clones and re-measure. */
  addItem(el: Element): MarqueeController;
  /** Remove an item and re-measure. True if it was there. */
  removeItem(el: Element): boolean;

  /**
   * Coast from a flick at `velocity` px/second in offset space, decaying to a
   * stop. Ignored while explicitly stopped or under reduced motion.
   */
  glide(velocity: number): MarqueeController;
  /** True while momentum from a flick is still playing out. */
  readonly gliding: boolean;

  /** Current scroll position within one content set, in px. */
  readonly offset: number;
  setOffset(px: number): MarqueeController;
  /** Repeat distance of one content set, in px. */
  readonly setSize: number;

  /** Pause under a named reason; resume only clears that reason. */
  pause(reason?: string): void;
  resume(reason?: string): void;
  /** Register a teardown to run with destroy(). */
  addCleanup(fn: () => void): MarqueeController;

  destroy(): void;
}

export declare const marqueeDefaults: Required<MarqueeOptions>;
export declare const controlDefaults: Required<ControlOptions>;
export declare const effectDefaults: Required<EffectOptions>;
export declare const defaults: Required<Options>;

export declare function create(
  container: HTMLElement,
  options?: Options
): MarqueeController;
export declare function clear(container: HTMLElement): void;

export declare function createMarquee(
  container: HTMLElement,
  options?: MarqueeOptions
): MarqueeController;
export declare function clearMarquee(container: HTMLElement): void;
export declare function getMarquee(
  container: HTMLElement
): MarqueeController | null;

export declare function attachControls(
  controller: MarqueeController,
  options?: ControlOptions
): () => void;
export declare function applyEdgeFade(
  controller: MarqueeController,
  options?: EffectOptions
): void;

export declare function prefersReducedMotion(): boolean;

/** Selector picked up by autoInit(). */
export declare const AUTO_SELECTOR: string;

/**
 * Read marquee options from an element's `data-marquee` JSON and its
 * individual `data-marquee-*` attributes, which override the JSON.
 */
export declare function readMarqueeOptions(el: Element): Options;

/**
 * Build a marquee on every `[data-marquee]` element under `root`, skipping any
 * that already have one. Returns the controllers it created.
 */
export declare function autoInit(root?: ParentNode): MarqueeController[];

declare const Marquee: {
  create: typeof create;
  clear: typeof clear;
  get: typeof getMarquee;
  autoInit: typeof autoInit;
  defaults: Required<Options>;
  createMarquee: typeof createMarquee;
  clearMarquee: typeof clearMarquee;
  attachControls: typeof attachControls;
  applyEdgeFade: typeof applyEdgeFade;
  prefersReducedMotion: typeof prefersReducedMotion;
  readMarqueeOptions: typeof readMarqueeOptions;
};

export default Marquee;

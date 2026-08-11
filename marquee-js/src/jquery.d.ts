/*!
 * marquee-js/jquery — type definitions
 * Kenneth D'silva (Modracx), Copyright (c) 2026
 * Licensed under the MIT License – https://opensource.org/licenses/MIT
 */
import type { Direction, MarqueeController, Options } from "./index.js";

declare global {
  interface JQuery {
    Marquee(method: "create", options?: Options): JQuery;
    Marquee(method: "clear" | "destroy"): JQuery;
    Marquee(method: "start" | "stop" | "toggle" | "update"): JQuery;
    Marquee(method: "setSpeed" | "setOffset", value: number): JQuery;
    Marquee(method: "setDirection", value: Direction): JQuery;
    Marquee(method: "get"): MarqueeController | null;
    Marquee(method: "paused"): boolean;
    Marquee(method: "offset"): number;
  }
}

export declare function registerMarqueePlugin<T>($: T): T;
export default registerMarqueePlugin;

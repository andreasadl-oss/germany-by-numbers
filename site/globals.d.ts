// The globals the chart script (site/assets/chart.ts) reads: the vendored d3 and
// Observable Plot, and what the site generator writes into each page before it.
import type * as D3 from "d3";
import type * as ObservablePlot from "@observablehq/plot";
import type { ChartSpec, Labels, Lang } from "./types.ts";

declare global {
  const d3: typeof D3;
  const Plot: typeof ObservablePlot;

  interface Window {
    /** The charts on this page. */
    __CHARTS__?: ChartSpec[];
    /** The page's language. */
    __LANG__: Lang;
    /** Relative path from the page to the site root, e.g. "../../". */
    __ROOT__: string;
    /** The page's labels. */
    __I18N__: Labels;
    /** The site's name in the page's language. */
    __SITE__: string;
  }
}

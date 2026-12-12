/* Renders every <figure data-chart="id"> on the page with Observable Plot.
 * Chart specs come from window.__CHARTS__ (written by build.ts); data from data/<id>.csv
 * in tidy form: year,geo,series,value. */
// TypeScript: the site generator strips the types and publishes assets/chart.js, one
// classic script that reads d3 and Plot as page globals (see docs/adr/0002). So it
// stays one function run in place, and its imports are type-only.
import type { ChartSpec, DataRow, LandCode, Lang, NoteSpec } from "../types.ts";

(function () {
  "use strict";
  // d3.autoType reads a series key that looks like a number ("2020") as a number.
  type LoadedRow = Omit<DataRow, "series"> & { series: string | number };
  /** A data row of a charted series, with its label. */
  type Row = DataRow & { label: string };
  type Prep = ReturnType<typeof prepare>;
  type Tokens = ReturnType<typeof tokens>;
  type PlotNode = ReturnType<typeof Plot.plot>;
  type BandSpec = NonNullable<ChartSpec["band"]>;
  // Plot's types, imported here: Node strips one type import whole, but leaves a ";" between two.
  type Markish = import("@observablehq/plot").Markish;
  type Scale = import("@observablehq/plot").Scale;
  const LANG = window.__LANG__;
  const ROOT = window.__ROOT__;
  const T = window.__I18N__;
  const SPECS: Record<string, ChartSpec> = Object.fromEntries((window.__CHARTS__ || []).map((s) => [s.id, s]));
  const LOCALE = LANG === "de" ? "de-DE" : "en-GB";

  // Every Land's name per language: [full, short]. Charts use the short form only
  // where the full one doesn't fit; tooltips and tables always show the full name.
  const LAENDER: Record<LandCode, Record<Lang, [string, string]>> = {
    DE1: { de: ["Baden-Württemberg", "Baden-Württ."], en: ["Baden-Württemberg", "Baden-Württ."] },
    DE2: { de: ["Bayern", "Bayern"], en: ["Bavaria", "Bavaria"] },
    DE3: { de: ["Berlin", "Berlin"], en: ["Berlin", "Berlin"] },
    DE4: { de: ["Brandenburg", "Brandenburg"], en: ["Brandenburg", "Brandenburg"] },
    DE5: { de: ["Bremen", "Bremen"], en: ["Bremen", "Bremen"] },
    DE6: { de: ["Hamburg", "Hamburg"], en: ["Hamburg", "Hamburg"] },
    DE7: { de: ["Hessen", "Hessen"], en: ["Hesse", "Hesse"] },
    DE8: { de: ["Mecklenburg-Vorpommern", "Meckl.-Vorpommern"], en: ["Mecklenburg-Western Pomerania", "Mecklenburg-W. Pom."] },
    DE9: { de: ["Niedersachsen", "Niedersachsen"], en: ["Lower Saxony", "Lower Saxony"] },
    DEA: { de: ["Nordrhein-Westfalen", "Nordrhein-Westf."], en: ["North Rhine-Westphalia", "N. Rhine-Westphalia"] },
    DEB: { de: ["Rheinland-Pfalz", "Rheinland-Pf."], en: ["Rhineland-Palatinate", "Rhineland-Pal."] },
    DEC: { de: ["Saarland", "Saarland"], en: ["Saarland", "Saarland"] },
    DED: { de: ["Sachsen", "Sachsen"], en: ["Saxony", "Saxony"] },
    DEE: { de: ["Sachsen-Anhalt", "Sachsen-Anhalt"], en: ["Saxony-Anhalt", "Saxony-Anhalt"] },
    DEF: { de: ["Schleswig-Holstein", "Schleswig-Holst."], en: ["Schleswig-Holstein", "Schleswig-Holst."] },
    DEG: { de: ["Thüringen", "Thüringen"], en: ["Thuringia", "Thuringia"] },
  };
  const isLand = (code: string): code is LandCode => code in LAENDER;
  const landName = (code: string) => (isLand(code) ? LAENDER[code][LANG][0] : code);
  const landShort = (code: string) => (isLand(code) ? LAENDER[code][LANG][1] : code);
  // The shortest name a chart row may show: a Land's short form, else the name itself.
  const shortestName = (name: string, geo: string) => (isLand(geo) ? landShort(geo) : name);

  // ------------------------------------------------------------ text fitting
  // Width in px of a line of chart text, measured as the browser draws SVG text
  // in the page's font (a hidden SVG text element, reused).
  let measureEl: SVGTextElement | undefined;
  function textWidth(text: string, size = 12, weight = 400) {
    if (!measureEl?.isConnected) {
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("aria-hidden", "true");
      svg.style.cssText = "position:absolute;left:-9999px;top:0;width:0;height:0;visibility:hidden";
      measureEl = document.createElementNS(ns, "text");
      svg.append(measureEl);
      document.body.append(svg);
    }
    measureEl.setAttribute("font-size", String(size));
    measureEl.setAttribute("font-weight", String(weight));
    measureEl.textContent = text;
    return Math.ceil(measureEl.getComputedTextLength());
  }

  // A series label may mark where a long word breaks with a soft hyphen (U+00AD),
  // between the parts of a compound: "Behandlungs\u00adkomplikationen". Readers
  // only ever see the plain name.
  const SHY = "\u00ad";
  const plain = (s: string) => s.replaceAll(SHY, "");

  // Break a word wider than `maxW` into pieces that fit, each but the last ending
  // in a hyphen. A word that fits comes back whole. It breaks at the last marked
  // break that fits; failing that, the last piece keeps at least five characters
  // where it can, so no lone "en)" ends up on a line of its own.
  function hyphenate(word: string, maxW: number, size: number) {
    const pieces: string[] = [];
    let rest = word;
    while (textWidth(plain(rest), size) > maxW && rest.length > 2) {
      const marked = [...rest.matchAll(new RegExp(SHY, "g"))].map((m) => m.index).reverse()
        .find((i) => textWidth(plain(rest.slice(0, i)) + "-", size) <= maxW);
      if (marked) { pieces.push(plain(rest.slice(0, marked)) + "-"); rest = rest.slice(marked + 1); continue; }
      rest = plain(rest);
      let n = rest.length > 7 ? rest.length - 5 : rest.length - 1;
      while (n > 1 && textWidth(rest.slice(0, n) + "-", size) > maxW) n--;
      pieces.push(rest.slice(0, n) + "-");
      rest = rest.slice(n);
    }
    return [...pieces, plain(rest)];
  }

  // Break text into lines no wider than `maxW`, at spaces and after hyphens; a
  // single word too wide for a line of its own is hyphenated.
  function wrapLines(text: string, maxW: number, size = 12) {
    const words = (text.match(/[^\s-]+-?|-/g) || [text]).flatMap((w) => hyphenate(w, maxW, size));
    const lines: string[] = [];
    let line = "";
    for (const w of words) {
      const glue = line && !line.endsWith("-") ? " " : "";
      if (line && textWidth(line + glue + w, size) > maxW) { lines.push(line); line = w; } else line += glue + w;
    }
    if (line) lines.push(line);
    return lines;
  }

  // The label of a bar or dot chart row that fits its label column: the full name
  // if it fits, else a Land's short form (or the name with its marked breaks),
  // wrapped if need be.
  function fitLabel(name: string, geo: string, maxW: number, marked: string | undefined) {
    if (textWidth(name) <= maxW) return name;
    return wrapLines(marked ?? shortestName(name, geo), maxW).join("\n");
  }

  // Build a plot whose y-axis tick labels fit its left margin: draw it with
  // `minLeft`, and draw it again with a wider margin if a label needs more room
  // (tick + padding + label + a little air).
  function fitLeft(make: (marginLeft: number) => PlotNode, minLeft: number) {
    const plot = make(minLeft);
    const labels = Array.from(plot.querySelectorAll("[aria-label='y-axis tick label'] text"), (t) => textWidth(t.textContent ?? ""));
    const need = labels.length ? Math.max(...labels) + 13 : 0;
    return need > minLeft ? make(need) : plot;
  }

  // ------------------------------------------------------------ helpers
  // A part of a chart card (".plot", ".legend", ".table-view"): build.ts writes
  // every card with all of them, so it is always there.
  const part = (fig: HTMLElement, selector: string) => (fig.querySelector(selector) as HTMLElement);

  function tokens() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n: string) => cs.getPropertyValue(n).trim();
    return {
      series: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => v(`--series-${i}`)),
      // Fixed colours with a meaning across charts: energy sources ("coal" ->
      // --energy-coal) and parties ("party-spd" -> --party-spd).
      fixed: (name: string) => v(`--energy-${name}`) || v(`--${name}`),
      surface: v("--surface-1"),
      ink: v("--text-primary"),
      ink2: v("--text-secondary"),
      muted: v("--text-muted"),
      grid: v("--grid"),
      axis: v("--axis"),
    };
  }

  // A number in the page's language with its unit. By default its precision follows
  // its size; `fixed` gives it exactly that many decimals instead, so numbers shown
  // side by side ("3.0%" next to "3.3%") read alike.
  function fmt(value: number, unit: string, fixed?: number) {
    const digits = fixed ?? decimalsFor(value);
    const s = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: fixed ?? 0, maximumFractionDigits: digits }).format(value);
    if (!unit) return s;
    if (unit === "%") return LANG === "de" ? `${s} %` : `${s}%`;
    if (unit === "€") return LANG === "de" ? `${s} €` : `€${s}`;
    return `${s} ${unit}`;
  }

  // The decimals a number's size calls for: none from 100, one from 10, else two.
  const decimalsFor = (value: number) => { const abs = Math.abs(value); return abs >= 100 ? 0 : abs >= 10 ? 1 : 2; };

  function axisFormat(unit: string) {
    return (d: number) => {
      const abs = Math.abs(d);
      if (abs >= 1e6) return new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 }).format(d / 1e6) + (LANG === "de" ? " Mio." : "M");
      return new Intl.NumberFormat(LOCALE, { maximumFractionDigits: abs < 10 ? 2 : 1 }).format(d);
    };
  }

  const cache: Record<string, Promise<LoadedRow[]>> = {};
  function load(id: string) {
    // d3's types don't follow what autoType makes of a row, so they are given here.
    if (!cache[id]) cache[id] = ((d3.csv(`${ROOT}data/${id}.csv`, d3.autoType) as unknown) as Promise<LoadedRow[]>);
    return cache[id];
  }

  // Turn tidy rows into what a chart needs, labelled in the page language.
  function prepare(spec: ChartSpec, rows: LoadedRow[]) {
    const keys = Object.keys(spec.series);
    const label = (k: string) => plain(spec.series[k]);
    const color = Object.fromEntries(keys.map((k, i) => [label(k), i]));
    const data: Row[] = rows
      .filter((r) => keys.includes(String(r.series)))
      .map((r) => ({ ...r, series: String(r.series), label: label(String(r.series)) }));
    // Each label as the definition writes it, with its marked breaks.
    const marked = Object.fromEntries(keys.map((k) => [label(k), spec.series[k]]));
    return { keys, labels: keys.map(label), marked, color, data, band: bandRows(spec, data) };
  }

  // The shaded gap between two series, one row per year that has both:
  // { year, lo, hi, gap } where gap is the "to" series minus the "from" series.
  function bandRows(spec: ChartSpec, data: Row[]) {
    const band = spec.band;
    if (!band) return [];
    const at = d3.rollup(data.filter((d) => d.geo === "DE"), (v) => Object.fromEntries(v.map((d) => [d.series, d.value])), (d) => d.year);
    return Array.from(at, ([year, v]) => ({ year, from: v[band.from], to: v[band.to] }))
      .filter((r) => r.from != null && r.to != null)
      .sort((a, b) => a.year - b.year)
      .map((r) => ({ year: r.year, lo: Math.min(r.from, r.to), hi: Math.max(r.from, r.to), gap: r.to - r.from }));
  }

  // The band's colour: its "to" series' colour, see-through. Only for a chart with a band.
  function bandColor(spec: ChartSpec, prep: Prep, tk: Tokens) {
    const band = (spec.band as BandSpec);
    const c = d3.color(seriesColors(spec, prep, tk)[prep.keys.indexOf(band.to)]);
    return c ? c.copy({ opacity: 0.28 }).formatRgb() : tk.muted;
  }

  // A colour swatch with its label: a tooltip row (with a value) and a legend item.
  const tipRow = (color: string, label: string, value: string) =>
    `<div class="tip-row"><span class="sw" style="background:${color}"></span><span>${label}</span><span class="tip-val">${value}</span></div>`;
  const legendItem = (color: string, label: string) => `<span class="item"><span class="sw" style="background:${color}"></span>${label}</span>`;

  // One colour per series, in series order. An indicator may name a fixed colour
  // per series ("colors": {"coal_co2": "coal", "spd": "party-spd"}); otherwise
  // the categorical order is used.
  function seriesColors(spec: ChartSpec, prep: Prep, tk: Tokens) {
    return prep.keys.map((k, i) => (spec.colors && spec.colors[k] && tk.fixed(spec.colors[k])) || tk.series[i % 8]);
  }

  // ------------------------------------------------------------ notes
  // A break is a dashed rule, a data note a dotted one, an event a lighter solid
  // rule. A note that spans years is a shaded band; a break's band also has a
  // dashed rule at each end. Each note gets a number above the plot area, where it
  // can't collide with the lines or the end-of-line labels; the notes list below
  // the chart uses the same numbers. Every mark carries the note as its tooltip.
  const TOP = 18; // top margin of a time chart
  const MIN_LEFT = 52; // narrowest left margin of a time chart (fitLeft may widen it)
  const NOTE_ROW = 18; // extra top margin that holds the note numbers

  // A note as one line of text, as the chart, tooltip, table and export all show it.
  const noteText = (n: NoteSpec) => `${n.when} · ${n.kind}: ${n.text}`;

  // Note numbers sit in rows above the plot. A number goes in the lowest row where it
  // keeps NOTE_GAP px clear of the number before it, so "6" and "7" never read as "67".
  // pxPerYear is the plot's horizontal scale. On a bar chart (bars: true) a band runs
  // half a year past its first and last year, so it covers those bars whole.
  const NOTE_GAP = 5;
  const BAR_NOTE_REACH = 0.5; // years a bar chart's note band reaches past its first and last year
  function noteMarks(notes: NoteSpec[], tk: Tokens, pxPerYear: number, bars: boolean): { under: Markish[], over: Markish[], rows: number } {
    if (!notes.length) return { under: [], over: [], rows: 0 };
    // `row` is set just below.
    const tagged = notes.map((n) => ({ ...n, label: String(n.number), title: `${n.number}. ${noteText(n)}`, at: n.to_year ? (n.year + n.to_year) / 2 : n.year, row: 0 }));
    const rowEnds: number[] = []; // right edge (px) of the last number in each row
    for (const n of [...tagged].sort((a, b) => a.at - b.at)) {
      const half = textWidth(n.label, 11, 600) / 2;
      const x = n.at * pxPerYear;
      let row = rowEnds.findIndex((end) => x - half >= end + NOTE_GAP);
      if (row === -1) row = rowEnds.push(-Infinity) - 1;
      rowEnds[row] = x + half;
      n.row = row;
    }
    const pad = bars ? BAR_NOTE_REACH : 0;
    const bands = tagged.flatMap((n) => (n.to_year ? [{ ...n, from: n.year - pad, to: n.to_year + pad }] : []));
    const breaks = tagged.filter((n) => n.style === "break").flatMap((n) => (n.to_year ? [{ ...n, year: n.year - pad }, { ...n, year: n.to_year + pad }] : [n]));
    const dataNotes = tagged.filter((n) => !n.to_year && n.style === "data");
    const events = tagged.filter((n) => !n.to_year && n.style === "event");
    return {
      under: [
        Plot.rect(bands, { x1: "from", x2: "to", fill: tk.muted, fillOpacity: 0.14, title: "title" }),
        Plot.ruleX(events, { x: "year", stroke: tk.muted, strokeOpacity: 0.6, strokeWidth: 1.5, title: "title" }),
      ],
      over: [
        Plot.ruleX(breaks, { x: "year", stroke: tk.ink2, strokeWidth: 1.25, strokeDasharray: "4,3", title: "title" }),
        Plot.ruleX(dataNotes, { x: "year", stroke: tk.ink2, strokeWidth: 1.5, strokeDasharray: "1.5,3", strokeLinecap: "round", title: "title" }),
        ...rowEnds.map((_, row) => Plot.text(tagged.filter((n) => n.row === row), {
          x: "at",
          frameAnchor: "top",
          dy: -(NOTE_ROW * (row + 1) - 2),
          text: "label",
          fill: tk.ink2,
          fontSize: 11,
          fontWeight: 600,
          title: "title",
        })),
      ],
      rows: rowEnds.length,
    };
  }

  // The notes that cover a year, with the number they carry on the chart and in the
  // notes list: [{ number, note }]. Used by the tooltip and the table view.
  function notesAt(spec: ChartSpec, year: number) {
    return (spec.notes || [])
      .map((note) => ({ number: note.number, note }))
      .filter(({ note }) => year >= note.year && year <= (note.to_year ?? note.year));
  }

  // Each series' rows, sorted by year, passed through `fn`; the results joined.
  function bySeries(data: Row[], fn: (sorted: Row[]) => Row[]) {
    return Array.from(d3.group(data, (d) => d.label).values()).flatMap((rows) => fn(rows.slice().sort((a, b) => a.year - b.year)));
  }

  // A line chart's rows with a gap marked in each series: where the series skips
  // further between two years than it usually steps (its most common step, the
  // shorter on a tie), a row with no value goes in between, and the line breaks
  // there instead of bridging years without data. So an annual series breaks at a
  // missing year, and one sampled every few years (elections) still joins up. A
  // series with one value has no step, so nothing to break.
  function withGaps(data: Row[]) {
    return bySeries(data, (sorted) => {
      const step = usualStep(sorted);
      return sorted.flatMap((d, i) => {
        const next = sorted[i + 1];
        return next && next.year - d.year > step ? [d, { ...d, year: d.year + step, value: NaN }] : [d];
      });
    });
  }

  // How many years a series, sorted by year, usually steps: its most common step, the
  // shorter on a tie. Infinity for a series with one value.
  function usualStep(sorted: Row[]) {
    const steps = d3.rollups(d3.pairs(sorted, (a, b) => b.year - a.year), (v) => v.length, (step) => step);
    return d3.greatest(steps, (a, b) => a[1] - b[1] || b[0] - a[0])?.[0] ?? Infinity;
  }

  // Whether a chart's series are sampled every few years (elections) rather than every
  // year: then a line between two values isn't yearly data, and each value gets a dot.
  function sampledEveryFewYears(data: Row[]) {
    return Array.from(d3.group(data, (d) => d.label).values())
      .some((rows) => { const step = usualStep(rows.slice().sort((a, b) => a.year - b.year)); return step > 1 && step < Infinity; });
  }

  // The points a line can't join to another: those whose series has no value in
  // the rows on either side (a line breaks at a missing value).
  function isolatedPoints(data: Row[]) {
    const has = (d: Row | undefined) => d != null && Number.isFinite(d.value);
    return bySeries(data, (sorted) => sorted.filter((d, i) => has(d) && !has(sorted[i - 1]) && !has(sorted[i + 1])));
  }

  // The time axis's domain: the data's first and last year, widened at an end where a
  // note sits on that year (its year or to_year), so the note's rule is drawn inside
  // the plot, not on its edge. On a bar chart (bars: true) a note's marks reach
  // BAR_NOTE_REACH past its years, so that end widens by that much more.
  function yearDomain(data: Row[], notes: NoteSpec[], bars: boolean): [number, number] {
    const [first, last] = (d3.extent(data, (d) => d.year) as [number, number]);
    const pad = 0.5 + (bars ? BAR_NOTE_REACH : 0);
    const hasNoteAt = (year: number) => notes.some((n) => n.year === year || n.to_year === year);
    return [hasNoteAt(first) ? first - pad : first, hasNoteAt(last) ? last + pad : last];
  }

  // The y domain of an axis from zero whose data dips only a sliver below it (corporate
  // income tax's −0.43 bn € against 1,000 bn €): left to nice rounding, the axis would
  // run a whole tick step down (to −100), suggesting something large is negative. Less
  // than a quarter of a step below zero, it stays a sliver: from twice the dip up to
  // the nice top, so 0 is the lowest tick. A quarter, not a half: net migration's
  // −53,556 is just over half its 100,000 step and is part of the story. Undefined for
  // data that doesn't dip below zero, or dips further, which the y scale's own nice
  // rounding handles.
  function barelyNegativeDomain(ymin: number, ymax: number): [number, number] | undefined {
    if (ymin >= 0 || ymax <= 0) return undefined;
    // The same rounding as the y scale's nice: true, which nices to d3's default of ten
    // ticks whatever the axis's ticks option draws.
    const step = d3.tickStep(...(d3.scaleLinear().domain([ymin, ymax]).nice().domain() as [number, number]), 10);
    if (-ymin >= step / 4) return undefined;
    return [2 * ymin, d3.scaleLinear().domain([0, ymax]).nice().domain()[1]];
  }

  // How far a stacked area reaches below and above zero: Plot stacks a year's negative
  // values down from zero and its positive values up from it.
  function stackExtent(data: Row[]): [number, number] {
    const years = Array.from(d3.group(data, (d) => d.year).values());
    const sum = (rows: Row[], keep: (v: number) => boolean) => d3.sum(rows, (d) => (keep(d.value) ? d.value : 0));
    return [d3.min(years, (rows) => sum(rows, (v) => v < 0)) as number, d3.max(years, (rows) => sum(rows, (v) => v > 0)) as number];
  }

  // The decimals every number of one chart is written with: one for a percentage,
  // else as many as its largest value calls for.
  function chartDecimals(values: number[], unit: string) {
    return unit === "%" ? 1 : decimalsFor(d3.max(values, (v) => Math.abs(v)) ?? 0);
  }

  // ------------------------------------------------------------ chart forms
  // The data is never empty (a chart is built only for an indicator with data), so
  // its minimum, maximum and extent are numbers.
  function timeChart(spec: ChartSpec, prep: Prep, width: number, tk: Tokens) {
    const { data, labels } = prep;
    const isArea = spec.chart === "area";
    const range = seriesColors(spec, prep, tk);
    const height = Math.round(Math.max(260, Math.min(420, width * 0.55)));
    const ymin = (d3.min(data, (d) => d.value) as number);
    const direct = !isArea && labels.length <= 4 && width >= 480;
    const last = direct
      ? labels.map((l) => {
          const pts = data.filter((d) => d.label === l);
          return pts[pts.length - 1];
        }).filter(Boolean)
      : [];
    // Room for the longest series name at the line ends (offset + label + air).
    const marginRight = direct ? (d3.max(labels, (l) => textWidth(l)) as number) + 12 : 16;
    // The plot's scale, estimated with the narrowest left margin.
    const bars = spec.chart === "bar-time";
    const xDomain = yearDomain(data, spec.notes || [], bars);
    const notes = noteMarks(spec.notes || [], tk, (width - MIN_LEFT - marginRight) / Math.max(1, xDomain[1] - xDomain[0]), bars);
    const marginTop = TOP + NOTE_ROW * notes.rows;
    const ymax = (d3.max(data, (d) => d.value) as number);
    // Start at zero unless the indicator opts out with baseline "data" (zoomed to
    // the data range). Area charts always start at zero.
    const zero = isArea || spec.baseline !== "data";
    const yTicks = Math.max(4, Math.floor(height / 50));
    // Stacked shares that add up to about 100 % keep a 0–100 axis; others end at
    // the first tick above the largest yearly total.
    let yDomain: number[] | undefined;
    if (isArea && spec.unit === "%") {
      const largestStack = (d3.max(d3.rollup(data, (v) => d3.sum(v, (d) => d.value), (d) => d.year).values()) as number);
      yDomain = largestStack >= 95 ? [0, 100] : d3.scaleLinear().domain([0, largestStack]).nice(yTicks).domain();
    } else if (zero) {
      // A stacked area reaches from the year's negative values summed to its
      // positive ones summed.
      const [reachLo, reachHi] = isArea ? stackExtent(data) : [ymin, ymax];
      yDomain = barelyNegativeDomain(reachLo, reachHi);
    }
    // Nudge end labels apart so they never overlap (min 14px between them).
    if (direct && last.length > 1) {
      const plotH = height - marginTop - 30;
      const lo = zero ? Math.min(0, ymin) : ymin;
      const perPx = (ymax - lo) / plotH;
      const sorted = last.map((d) => ({ ...d, ly: d.value })).sort((a, b) => a.ly - b.ly);
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].ly - sorted[i - 1].ly < 14 * perPx) sorted[i].ly = sorted[i - 1].ly + 14 * perPx;
      }
      last.splice(0, last.length, ...sorted);
    }
    const lineRows = spec.chart === "line" ? withGaps(data) : data;
    const marks: Markish[] = [
      Plot.gridY({ stroke: tk.grid, strokeOpacity: 1 }),
      ...notes.under,
      prep.band.length ? Plot.areaY(prep.band, { x: "year", y1: "lo", y2: "hi", fill: bandColor(spec, prep, tk), curve: "linear" }) : null,
      isArea
        ? Plot.areaY(data, { x: "year", y: "value", fill: "label", order: labels, stroke: tk.surface, strokeWidth: 1, curve: "linear" })
        : spec.chart === "bar-time"
        ? Plot.rectY(data, { x1: (d) => d.year - 0.42, x2: (d) => d.year + 0.42, y: "value", fill: "label", rx: 2 })
        : Plot.lineY(lineRows, { x: "year", y: "value", stroke: "label", strokeWidth: 2, curve: "linear" }),
      // A line draws nothing for a point with no neighbour to join to (a series with
      // one value, or one year between two gaps), so such a point is a dot in its
      // series' colour.
      spec.chart === "line" ? Plot.dot(isolatedPoints(lineRows), { x: "year", y: "value", fill: "label", r: 3.5 }) : null,
      // A line of results every few years (elections) has a dot on each, so it doesn't
      // read as a value for every year it crosses.
      spec.chart === "line" && sampledEveryFewYears(data) ? Plot.dot(data, { x: "year", y: "value", fill: "label", r: 3, stroke: tk.surface, strokeWidth: 1 }) : null,
      // Only draw (and so only include) zero when the axis starts there; an
      // invisible rule at 0 would still stretch a zoomed axis down to 0.
      zero ? Plot.ruleY([0], { stroke: ymin < 0 || isArea || spec.chart === "bar-time" ? tk.axis : "none" }) : null,
      ...notes.over,
    ];
    if (direct) {
      marks.push(Plot.text(last, { x: "year", y: "ly", text: "label", dx: 6, textAnchor: "start", fill: tk.ink2, fontSize: 12 }));
    }
    const plot = fitLeft((marginLeft) => Plot.plot({
      width,
      height,
      marginLeft,
      marginRight,
      marginTop,
      style: { background: "transparent", color: tk.muted, fontSize: "12px", fontFamily: "inherit" },
      // Ticks at whole years only, also when the domain ends at a half year.
      x: { label: null, tickFormat: (d) => String(d), ticks: d3.ticks(xDomain[0], xDomain[1], Math.max(3, Math.floor(width / 90))).filter(Number.isInteger), domain: xDomain },
      y: { label: null, tickFormat: axisFormat(spec.unit), ticks: yTicks, nice: !yDomain, zero, ...(yDomain ? { domain: yDomain } : {}) },
      color: { domain: labels, range },
      marks,
    }), MIN_LEFT);
    return { node: plot, height };
  }

  // Values for at most `most` ticks on a linear axis whose labels don't run into each
  // other (4 px apart at least). On a phone, the bars of a chart with long names can
  // be very short: with room for fewer than two labels there are none, as every bar
  // carries its own.
  function ticksThatFit(domain: number[], range: number[], most: number, format: (value: number) => string) {
    const x = d3.scaleLinear().domain(domain).range(range);
    for (let n = most; n >= 1; n--) {
      const values = x.ticks(n).filter((v) => v >= domain[0] && v <= domain[1]);
      const half = (v: number) => textWidth(format(v), 12) / 2;
      if (values.length >= 2 && values.every((v, i) => i === 0 || x(values[i - 1]) + half(values[i - 1]) + 4 <= x(v) - half(v))) return values;
    }
    return [];
  }

  // As timeChart, the data is never empty.
  function latestBars(spec: ChartSpec, prep: Prep, width: number, tk: Tokens) {
    let rows: (Row & { name: string, share?: number })[];
    let avg: number | null = null;
    let year: number | undefined;
    if (spec.geo === "laender") {
      const land = prep.data.filter((d) => d.geo !== "DE");
      year = d3.max(land, (d) => d.year);
      rows = land.filter((d) => d.year === year).map((d) => ({ ...d, name: landName(d.geo) }));
      const de = prep.data.find((d) => d.geo === "DE" && d.year === year);
      if (de) avg = de.value;
    } else {
      const de = prep.data.filter((d) => d.geo === "DE");
      year = d3.max(de, (d) => d.year);
      rows = de.filter((d) => d.year === year).map((d) => ({ ...d, name: d.label }));
    }
    // Largest first; the catch-all series ("other", such as "Other causes") goes last
    // whatever its size, as it isn't one thing to rank.
    const catchAll = (d: Row) => (d.series === "other" ? 1 : 0);
    rows.sort((a, b) => catchAll(a) - catchAll(b) || b.value - a.value);
    // Bars that are parts of one whole (the series add up to it) can show each
    // part's share of that whole beside its value.
    const parts = spec.barLength === "share";
    if (parts) {
      const whole = d3.sum(rows, (d) => d.value);
      rows = rows.map((d) => ({ ...d, share: (d.value / whole) * 100 }));
    }
    const x = parts ? "share" : "value"; // what a bar's length shows
    // One precision for the whole chart (the Germany figure included), and one for the shares.
    const digits = chartDecimals(rows.map((d) => d.value), spec.unit);
    const valueLabel = (d: Row & { share?: number }) => (parts ? `${fmt(d.value, spec.unit, digits)} · ${fmt((d.share as number), "%", 1)}` : fmt(d.value, spec.unit, digits));
    const narrow = width < 560;
    // Wide enough for the longest word of any label, up to 55 % of the chart (42 %
    // on a narrow one, where a longer word is hyphenated). Words break at spaces and
    // after hyphens, as wrapLines() breaks them: "Herz-Kreislauf-Erkrankungen" needs
    // room for "Erkrankungen" only. A Land counts with its whole short form, which a
    // narrow chart shows on one line.
    const units = (d: Row & { name: string }) => (isLand(d.geo) ? [landShort(d.geo)] : d.name.split(/\s+|(?<=-)/));
    const longestWord = (d3.max(rows, (d) => d3.max(units(d), (w) => textWidth(w))) as number);
    // A Land's short form is never hyphenated, so on a narrow chart the column
    // may still grow past 42 % (up to 55 %) to keep it on one line.
    const longestLand = d3.max(rows, (d) => (isLand(d.geo) ? textWidth(landShort(d.geo)) : 0)) ?? 0;
    const cap = narrow ? Math.max(Math.round(width * 0.42), Math.min(Math.round(width * 0.55), longestLand + 12)) : Math.round(width * 0.55);
    const marginLeft = Math.min(cap, Math.max(narrow ? Math.round(width * 0.42) : 230, longestWord + 12));
    // Each row's label fits the label column (the margin less the tick padding and
    // a little air): full name, a Land's short form, or wrapped onto more lines.
    const label = new Map(rows.map((d) => [d.name, fitLabel(d.name, d.geo, marginLeft - 12, prep.marked[d.name])]));
    // Rows grow with the most lines any label needs (12 px a line plus air), so
    // wrapped labels never run into their neighbours.
    const lines = (d3.max(rows, (d) => (label.get(d.name) ?? "").split("\n").length) as number);
    const rowH = Math.max(narrow ? 34 : 28, lines * 12 + 10);
    const height = rows.length * rowH + 40;
    const minV = (d3.min(rows, (d) => d[x]) as number);
    const maxV = (d3.max(rows, (d) => d[x]) as number);
    // When all values are close together (e.g. life expectancy), bars from zero
    // hide the differences: use dots on a zoomed axis instead.
    const dots = minV > 0 && minV > maxV * 0.6;
    // The Germany figure is drawn only where it falls on the axis: for a count
    // like population it is the total of all Länder, far past the longest bar.
    if (avg != null && (avg > maxV || avg < Math.min(0, minV))) avg = null;
    const marks: Markish[] = [
      Plot.gridX({ stroke: tk.grid, strokeOpacity: 1 }),
      dots
        ? Plot.dot(rows, { x, y: "name", fill: tk.series[0], r: 5 })
        : Plot.barX(rows, { x, y: "name", fill: tk.series[0], rx: 2, insetTop: 3, insetBottom: 3 }),
      avg != null ? Plot.ruleX([avg], { stroke: tk.ink, strokeDasharray: "3,3", strokeOpacity: 0.6 }) : null,
      Plot.text(rows, { x, y: "name", text: valueLabel, dx: dots ? 9 : 5, textAnchor: "start", fill: tk.ink2, fontSize: 11, stroke: tk.surface, strokeWidth: 4, paintOrder: "stroke" }),
      dots ? null : Plot.ruleX([0], { stroke: tk.axis }),
      Plot.axisY({ tickFormat: (d) => label.get(d), tickSize: 0, fill: tk.ink2, label: null }),
    ];
    if (avg != null) {
      const germany = avg; // a const, so the text callback below knows it isn't null
      marks.push(Plot.text([avg], { x: (d) => d, frameAnchor: "top", dy: -12, text: () => `${T.germanyAvg}: ${fmt(germany, spec.unit, digits)}`, fill: tk.ink, fontSize: 11 }));
    }
    // Room for the widest value label past the longest bar.
    const marginRight = Math.max(64, (d3.max(rows, (d) => textWidth(valueLabel(d), 11)) as number) + 14);
    const tickFormat = parts ? (d: number) => fmt(d, "%") : axisFormat(spec.unit);
    const xDomain = d3.scaleLinear().domain(dots ? [Math.min(minV, avg ?? minV) - (maxV - minV) * 0.15, maxV] : [Math.min(0, minV), maxV]).nice().domain();
    const ticks = ticksThatFit(xDomain, [marginLeft, width - marginRight], Math.max(2, Math.floor((width - marginLeft) / 90)), tickFormat);
    const plot = Plot.plot({
      width,
      height,
      marginLeft,
      marginRight,
      marginTop: avg != null ? 26 : 10,
      style: { background: "transparent", color: tk.muted, fontSize: "12px", fontFamily: "inherit" },
      x: { label: null, axis: "bottom", tickFormat, domain: xDomain, ticks },
      y: { label: null, domain: rows.map((d) => d.name), axis: null },
      marks,
    });
    return { node: plot, height, year, rows, valueLabel };
  }

  // ------------------------------------------------------------ tooltip (line / area / bar-time)
  /** How many screen pixels one unit of the chart's own coordinates takes up. A
   *  chart is drawn at least 280 px wide and shrunk to fit narrower screens, so
   *  a pointer's offset must be divided by this before it meets a scale. The
   *  chart shrinks by the same factor both ways (`height: auto` in the CSS), so
   *  one factor serves x and y. */
  function shownScale(svg: SVGSVGElement, box: DOMRect) {
    const drawn = svg.viewBox.baseVal?.width;
    return drawn ? box.width / drawn : 1;
  }

  function attachHover(fig: HTMLElement, spec: ChartSpec, prep: Prep, plotNode: PlotNode, tk: Tokens) {
    const wrap = part(fig, ".plot");
    const tip = document.createElement("div");
    tip.className = "tooltip";
    tip.setAttribute("role", "tooltip");
    tip.hidden = true;
    const rule = document.createElement("div");
    rule.className = "crosshair";
    rule.hidden = true;
    wrap.append(rule, tip);
    // A time chart has a continuous x scale, which can invert.
    const x = (plotNode.scale("x") as Required<Scale>);
    const years = Array.from(new Set(prep.data.map((d) => d.year))).sort((a, b) => a - b);
    const byYear = d3.group(prep.data, (d) => d.year);
    const bandAt = (year: number) => prep.band.filter((b) => b.year === year);
    // Plot draws a chart without a legend or caption as a bare <svg>.
    const svg = (plotNode as SVGSVGElement);
    /** @param ev  the pointer, or the touch */
    function move(ev: { clientX: number }) {
      const box = svg.getBoundingClientRect();
      const shownPerDrawn = shownScale(svg, box);
      const yr = x.invert((ev.clientX - box.left) / shownPerDrawn);
      const i = d3.bisectCenter(years, yr);
      const year = years[i];
      const drawnX = x.apply(year);
      if (drawnX == null || isNaN(drawnX)) return;
      const xpos = drawnX * shownPerDrawn;
      const rows = (byYear.get(year) || []).slice().sort((a, b) => prep.labels.indexOf(a.label) - prep.labels.indexOf(b.label));
      if (!rows.length) return;
      tip.innerHTML =
        `<strong>${year}</strong>` +
        rows
          .map((r) => tipRow(seriesColors(spec, prep, tk)[prep.labels.indexOf(r.label)], r.label, fmt(r.value, spec.unit)))
          .join("") +
        bandAt(year).map((b) => tipRow(bandColor(spec, prep, tk), (spec.band as BandSpec).label, fmt(b.gap, spec.unit))).join("") +
        notesAt(spec, year).map((n) => `<div class="tip-note">${n.number}. ${escapeXml(noteText(n.note))}</div>`).join("");
      tip.hidden = false;
      rule.hidden = false;
      rule.style.left = `${xpos}px`;
      const w = tip.offsetWidth;
      // Beside the pointer, on whichever side has room, and never outside the chart.
      const left = xpos + 12 + w > box.width ? xpos - 12 - w : xpos + 12;
      tip.style.left = `${Math.max(0, Math.min(left, box.width - w))}px`;
    }
    function hide() {
      tip.hidden = true;
      rule.hidden = true;
    }
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerleave", hide);
    svg.addEventListener("touchstart", (e) => move(e.touches[0]), { passive: true });
  }

  function attachBarHover(fig: HTMLElement, spec: ChartSpec, res: ReturnType<typeof latestBars>) {
    const wrap = part(fig, ".plot");
    const tip = document.createElement("div");
    tip.className = "tooltip";
    tip.hidden = true;
    wrap.append(tip);
    // A bar chart's y scale is a band scale: it has a bandwidth.
    const y = (res.node.scale("y") as Scale & { bandwidth: number });
    const step = y.bandwidth / (1 - (y.paddingInner ?? 0.1)) || 28;
    // Plot draws a chart without a legend or caption as a bare <svg>.
    const svg = (res.node as SVGSVGElement);
    svg.addEventListener("pointermove", (ev) => {
      const box = svg.getBoundingClientRect();
      const shownPerDrawn = shownScale(svg, box);
      const py = (ev.clientY - box.top) / shownPerDrawn;
      const row = res.rows.find((r) => {
        const top = y.apply(r.name);
        return py >= top - (step - y.bandwidth) / 2 && py < top + y.bandwidth + (step - y.bandwidth) / 2;
      });
      if (!row) return void (tip.hidden = true);
      tip.innerHTML = `<strong>${row.name}</strong><div class="tip-row"><span>${res.year}</span><span class="tip-val">${res.valueLabel(row)}</span></div>`;
      tip.hidden = false;
      tip.style.left = `${Math.min(ev.clientX - box.left + 12, box.width - tip.offsetWidth - 4)}px`;
      tip.style.top = `${(y.apply(row.name) + y.bandwidth) * shownPerDrawn + 4}px`;
    });
    svg.addEventListener("pointerleave", () => (tip.hidden = true));
  }

  // ------------------------------------------------------------ table view
  function renderTable(fig: HTMLElement, spec: ChartSpec, prep: Prep) {
    const el = part(fig, ".table-view");
    let cols: (string | number)[];
    // Each row: its first cell (a year or a Land), then a cell per column with its value, if any.
    let rows: [string | number, ...({ value: number } | undefined)[]][];
    if (spec.geo === "laender") {
      const years = Array.from(new Set(prep.data.map((d) => d.year))).sort((a, b) => b - a).slice(0, 6);
      cols = [spec.geo === "laender" ? "" : T.year, ...years];
      const geos = Array.from(new Set(prep.data.map((d) => d.geo)));
      rows = geos.map((g) => [g === "DE" ? T.germany : landName(g), ...years.map((y) => prep.data.find((d) => d.geo === g && d.year === y))]);
    } else {
      cols = [T.year, ...prep.labels, ...(spec.band ? [spec.band.label] : [])];
      const years = Array.from(new Set(prep.data.map((d) => d.year))).sort((a, b) => b - a);
      // The band's column: its gap that year, or an empty cell where it has none.
      const gap = (y: number) => {
        if (!spec.band) return [];
        const b = prep.band.find((r) => r.year === y);
        return [b ? { value: b.gap } : undefined];
      };
      rows = years.map((y) => [y, ...prep.labels.map((l) => prep.data.find((d) => d.year === y && d.label === l)), ...gap(y)]);
    }
    // A noted year carries the numbers of its notes; each note's text follows as a
    // full-width row under the first of its years in the table, so it's readable
    // without scrolling sideways. Länder tables (years as columns) have no notes.
    const hasNotes = spec.geo !== "laender" && spec.notes?.length > 0;
    const shown = new Set<number>();
    el.innerHTML =
      `<div class="table-scroll"><table class="data-table"><thead><tr>${cols.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>` +
      rows
        .map((r) => {
          const here = hasNotes ? notesAt(spec, Number(r[0])) : [];
          const fresh = here.filter((n) => !shown.has(n.number));
          fresh.forEach((n) => shown.add(n.number));
          const refs = here.map((n) => ` <span class="note-ref">${n.number}</span>`).join("");
          return (
            `<tr${here.length ? ' class="noted"' : ""}><td>${r[0]}${refs}</td>${r.slice(1).map((c) => `<td class="num">${c ? fmt((c as { value: number }).value, "") : "–"}</td>`).join("")}</tr>` +
            fresh.map((n) => `<tr class="note-row"><td colspan="${cols.length}"><span class="note-ref">${n.number}</span> ${escapeXml(noteText(n.note))}</td></tr>`).join("")
          );
        })
        .join("") +
      `</tbody></table></div>`;
  }

  // ------------------------------------------------------------ export
  function exportSvg(fig: HTMLElement, spec: ChartSpec) {
    const tk = tokens();
    const plotSvg = (fig.querySelector(".plot svg") as SVGSVGElement);
    const w = Number(plotSvg.getAttribute("width"));
    const h = Number(plotSvg.getAttribute("height"));
    const pad = 20;
    const legendItems = Array.from(fig.querySelectorAll(".legend .item"));
    const wrapText = (text: string, size: number, maxW: number) => {
      const words = text.split(" ");
      const lines: string[] = [];
      let line = "";
      const per = maxW / (size * 0.52);
      for (const wd of words) {
        if ((line + " " + wd).trim().length > per) { lines.push(line.trim()); line = wd; } else line += " " + wd;
      }
      if (line.trim()) lines.push(line.trim());
      return lines;
    };
    const titleLines = wrapText(spec.title, 20, w);
    const subLines = wrapText(spec.subtitle, 13, w);
    let y = pad + 20;
    const ns = "http://www.w3.org/2000/svg";
    const out = document.createElementNS(ns, "svg");
    const parts: string[] = [];
    titleLines.forEach((l) => { parts.push(`<text x="${pad}" y="${y}" font-size="20" font-weight="700" fill="${tk.ink}">${escapeXml(l)}</text>`); y += 25; });
    subLines.forEach((l) => { parts.push(`<text x="${pad}" y="${y}" font-size="13" fill="${tk.ink2}">${escapeXml(l)}</text>`); y += 18; });
    y += 6;
    if (legendItems.length) {
      let x = pad;
      legendItems.forEach((it) => {
        const label = (it.textContent ?? "").trim();
        const color = (it.querySelector(".sw") as HTMLElement).style.background;
        const lw = 22 + label.length * 6.8;
        if (x + lw > w + pad) { x = pad; y += 20; }
        parts.push(`<rect x="${x}" y="${y - 10}" width="12" height="12" rx="2" fill="${color}"/><text x="${x + 17}" y="${y}" font-size="12" fill="${tk.ink2}">${escapeXml(label)}</text>`);
        x += lw;
      });
      y += 14;
    }
    const plotY = y;
    y += h + 18;
    // The notes list, so a chart shared on its own keeps its context: one line per number.
    const notes = (spec.notes || []).filter((n, i, all) => all.findIndex((m) => m.number === n.number) === i);
    if (notes.length) {
      parts.push(`<text x="${pad}" y="${y}" font-size="12" font-weight="600" fill="${tk.ink}">${escapeXml(T.notes)}</text>`);
      y += 17;
      notes.forEach((note) => {
        wrapText(`${note.number}. ${noteText(note)}`, 12, w).forEach((l) => {
          parts.push(`<text x="${pad}" y="${y}" font-size="12" fill="${tk.ink2}">${escapeXml(l)}</text>`);
          y += 16;
        });
      });
      y += 6;
    }
    const src = `${T.source}: ${spec.source.name} · ${spec.source.license} · ${window.__SITE__}`;
    wrapText(src, 11, w).forEach((l) => { parts.push(`<text x="${pad}" y="${y}" font-size="11" fill="${tk.muted}">${escapeXml(l)}</text>`); y += 15; });
    const totalH = y + pad - 10;
    const totalW = w + pad * 2;
    const clone = (plotSvg.cloneNode(true) as SVGSVGElement);
    clone.setAttribute("x", String(pad));
    clone.setAttribute("y", String(plotY));
    out.setAttribute("xmlns", ns);
    out.setAttribute("width", String(totalW));
    out.setAttribute("height", String(totalH));
    out.setAttribute("viewBox", `0 0 ${totalW} ${totalH}`);
    out.setAttribute("font-family", "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif");
    out.innerHTML = `<rect width="100%" height="100%" fill="${tk.surface}"/>` + parts.join("");
    out.append(clone);
    return { svg: new XMLSerializer().serializeToString(out), width: totalW, height: totalH };
  }
  const XML_ESCAPES: Record<string, string> = { "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" };
  const escapeXml = (s: string) => s.replace(/[<>&"]/g, (c) => XML_ESCAPES[c]);

  function download(name: string, blob: Blob) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  function onAction(fig: HTMLElement, spec: ChartSpec, prep: Prep, action: string | undefined, btn: HTMLElement) {
    if (action === "table") {
      const tv = part(fig, ".table-view");
      const plot = part(fig, ".plot");
      const showTable = tv.hidden;
      tv.hidden = !showTable;
      plot.hidden = showTable;
      part(fig, ".legend").hidden = showTable;
      btn.textContent = showTable ? T.chart : T.table;
      if (showTable) renderTable(fig, spec, prep);
      return;
    }
    if (action === "embed") {
      const url = new URL(`${ROOT}${LANG}/chart/${spec.id}/`, location.href).href;
      const code = `<iframe src="${url}" width="100%" height="640" style="border:0" title="${spec.title.replace(/"/g, "&quot;")}"></iframe>`;
      navigator.clipboard?.writeText(code).then(() => {
        const old = btn.textContent;
        btn.textContent = T.copied;
        setTimeout(() => (btn.textContent = old), 1500);
      });
      return;
    }
    const { svg, width, height } = exportSvg(fig, spec);
    if (action === "svg") return download(`${spec.id}.svg`, new Blob([svg], { type: "image/svg+xml" }));
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const c = document.createElement("canvas");
      c.width = width * scale;
      c.height = height * scale;
      const ctx = (c.getContext("2d") as CanvasRenderingContext2D);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      c.toBlob((b) => download(`${spec.id}.png`, (b as Blob)), "image/png");
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  // ------------------------------------------------------------ render
  async function render(fig: HTMLElement) {
    const spec = SPECS[fig.dataset.chart ?? ""];
    if (!spec) return;
    const plotEl = part(fig, ".plot");
    let rows: LoadedRow[];
    try {
      rows = await load(spec.id);
    } catch (e) {
      plotEl.innerHTML = `<p class="muted">${T.noData}</p>`;
      return;
    }
    const prep = prepare(spec, rows);
    const tk = tokens();
    const width = Math.max(280, plotEl.clientWidth);

    // Legend: always for >= 2 series; never for one.
    const legend = part(fig, ".legend");
    const showLegend = spec.chart !== "bar-latest" && prep.labels.length >= 2;
    legend.innerHTML = showLegend
      ? prep.labels.map((l, i) => legendItem(seriesColors(spec, prep, tk)[i], l)).join("") +
        (spec.band ? legendItem(bandColor(spec, prep, tk), spec.band.label) : "")
      : "";
    legend.hidden = !showLegend || part(fig, ".table-view").hidden === false;

    const bars = spec.chart === "bar-latest" ? latestBars(spec, prep, width, tk) : null;
    const res = bars ?? timeChart(spec, prep, width, tk);
    if (bars?.year) {
      legend.hidden = false;
      legend.innerHTML = `<span class="year-chip">${bars.year}</span>`;
    }
    plotEl.replaceChildren(res.node);
    if (bars) attachBarHover(fig, spec, bars);
    else attachHover(fig, spec, prep, res.node, tk);

    if (!fig.dataset.bound) {
      fig.dataset.bound = "1";
      (fig.querySelectorAll("[data-action]") as NodeListOf<HTMLElement>).forEach((btn) =>
        btn.addEventListener("click", () => onAction(fig, spec, prep, btn.dataset.action, btn))
      );
    }
  }

  const figs = Array.from((document.querySelectorAll("figure[data-chart]") as NodeListOf<HTMLElement>));

  // Each "report a problem" link names the page the reader saw the chart on, and the chart on it.
  figs.forEach((fig) => fig.querySelectorAll<HTMLAnchorElement>("a.report").forEach((a) => {
    const url = new URL(a.href);
    url.searchParams.set("page", `${location.href.split("#")[0]}#${fig.id}`);
    a.href = url.href;
  }));
  const renderAll = () => figs.forEach((f) => render(f));

  // Render lazily as charts scroll into view.
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => {
        const fig = (e.target as HTMLElement);
        if (e.isIntersecting) { io.unobserve(fig); render(fig); fig.dataset.seen = "1"; }
      }),
      { rootMargin: "300px" }
    );
    figs.forEach((f) => io.observe(f));
  } else renderAll();

  let lastW = window.innerWidth;
  let timer: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener("resize", () => {
    if (window.innerWidth === lastW) return;
    lastW = window.innerWidth;
    clearTimeout(timer);
    timer = setTimeout(() => figs.filter((f) => f.dataset.seen).forEach(render), 200);
  });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => figs.filter((f) => f.dataset.seen).forEach(render));
})();

/* Renders every <figure data-chart="id"> on the page with Observable Plot.
 * Chart specs come from window.__CHARTS__ (written by build.mjs); data from data/<id>.csv
 * in tidy form: year,geo,series,value. */
(function () {
  "use strict";
  /** @import { Markish } from "@observablehq/plot" */
  /** @import { ChartSpec, DataRow, LandCode, Lang, NoteSpec } from "../types.ts" */
  // d3.autoType reads a series key that looks like a number ("2020") as a number.
  /** @typedef {Omit<DataRow, "series"> & { series: string | number }} LoadedRow */
  /** @typedef {DataRow & { label: string }} Row  a data row of a charted series, with its label */
  /** @typedef {ReturnType<typeof prepare>} Prep */
  /** @typedef {ReturnType<typeof tokens>} Tokens */
  /** @typedef {ReturnType<typeof Plot.plot>} PlotNode */
  /** @typedef {NonNullable<ChartSpec["band"]>} BandSpec */
  const LANG = window.__LANG__;
  const ROOT = window.__ROOT__;
  const T = window.__I18N__;
  /** @type {Record<string, ChartSpec>} */
  const SPECS = Object.fromEntries((window.__CHARTS__ || []).map((s) => [s.id, s]));
  const LOCALE = LANG === "de" ? "de-DE" : "en-GB";

  // Every Land's name per language: [full, short]. Charts use the short form only
  // where the full one doesn't fit; tooltips and tables always show the full name.
  /** @type {Record<LandCode, Record<Lang, [string, string]>>} */
  const LAENDER = {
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
  /** @type {(code: string) => code is LandCode} */
  const isLand = (code) => code in LAENDER;
  const landName = (/** @type {string} */ code) => (isLand(code) ? LAENDER[code][LANG][0] : code);
  const landShort = (/** @type {string} */ code) => (isLand(code) ? LAENDER[code][LANG][1] : code);
  // The shortest name a chart row may show: a Land's short form, else the name itself.
  const shortestName = (/** @type {string} */ name, /** @type {string} */ geo) => (isLand(geo) ? landShort(geo) : name);

  // ------------------------------------------------------------ text fitting
  // Width in px of a line of chart text, measured as the browser draws SVG text
  // in the page's font (a hidden SVG text element, reused).
  /** @type {SVGTextElement | undefined} */
  let measureEl;
  /** @param {string} text */
  function textWidth(text, size = 12, weight = 400) {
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
  const plain = (/** @type {string} */ s) => s.replaceAll(SHY, "");

  // Break a word wider than `maxW` into pieces that fit, each but the last ending
  // in a hyphen. A word that fits comes back whole. It breaks at the last marked
  // break that fits; failing that, the last piece keeps at least five characters
  // where it can, so no lone "en)" ends up on a line of its own.
  /** @param {string} word
   *  @param {number} maxW
   *  @param {number} size */
  function hyphenate(word, maxW, size) {
    /** @type {string[]} */
    const pieces = [];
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
  /** @param {string} text
   *  @param {number} maxW */
  function wrapLines(text, maxW, size = 12) {
    const words = (text.match(/[^\s-]+-?|-/g) || [text]).flatMap((w) => hyphenate(w, maxW, size));
    /** @type {string[]} */
    const lines = [];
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
  /** @param {string} name
   *  @param {string} geo
   *  @param {number} maxW
   *  @param {string | undefined} marked */
  function fitLabel(name, geo, maxW, marked) {
    if (textWidth(name) <= maxW) return name;
    return wrapLines(marked ?? shortestName(name, geo), maxW).join("\n");
  }

  // Build a plot whose y-axis tick labels fit its left margin: draw it with
  // `minLeft`, and draw it again with a wider margin if a label needs more room
  // (tick + padding + label + a little air).
  /** @param {(marginLeft: number) => PlotNode} make
   *  @param {number} minLeft */
  function fitLeft(make, minLeft) {
    const plot = make(minLeft);
    const labels = Array.from(plot.querySelectorAll("[aria-label='y-axis tick label'] text"), (t) => textWidth(t.textContent ?? ""));
    const need = labels.length ? Math.max(...labels) + 13 : 0;
    return need > minLeft ? make(need) : plot;
  }

  // ------------------------------------------------------------ helpers
  // A part of a chart card (".plot", ".legend", ".table-view"): build.mjs writes
  // every card with all of them, so it is always there.
  const part = (/** @type {HTMLElement} */ fig, /** @type {string} */ selector) => /** @type {HTMLElement} */ (fig.querySelector(selector));

  function tokens() {
    const cs = getComputedStyle(document.documentElement);
    const v = (/** @type {string} */ n) => cs.getPropertyValue(n).trim();
    return {
      series: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => v(`--series-${i}`)),
      // Fixed colours with a meaning across charts: energy sources ("coal" ->
      // --energy-coal) and parties ("party-spd" -> --party-spd).
      fixed: (/** @type {string} */ name) => v(`--energy-${name}`) || v(`--${name}`),
      surface: v("--surface-1"),
      ink: v("--text-primary"),
      ink2: v("--text-secondary"),
      muted: v("--text-muted"),
      grid: v("--grid"),
      axis: v("--axis"),
    };
  }

  /** @param {number} value
   *  @param {string} unit */
  function fmt(value, unit) {
    const abs = Math.abs(value);
    const digits = abs >= 1000 ? 0 : abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
    const s = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: digits }).format(value);
    if (!unit) return s;
    if (unit === "%") return LANG === "de" ? `${s} %` : `${s}%`;
    if (unit === "€") return LANG === "de" ? `${s} €` : `€${s}`;
    return `${s} ${unit}`;
  }

  /** @param {string} unit */
  function axisFormat(unit) {
    return (/** @type {number} */ d) => {
      const abs = Math.abs(d);
      if (abs >= 1e6) return new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 }).format(d / 1e6) + (LANG === "de" ? " Mio." : "M");
      return new Intl.NumberFormat(LOCALE, { maximumFractionDigits: abs < 10 ? 2 : 1 }).format(d);
    };
  }

  /** @type {Record<string, Promise<LoadedRow[]>>} */
  const cache = {};
  /** @param {string} id */
  function load(id) {
    // d3's types don't follow what autoType makes of a row, so they are given here.
    if (!cache[id]) cache[id] = /** @type {Promise<LoadedRow[]>} */ (/** @type {unknown} */ (d3.csv(`${ROOT}data/${id}.csv`, d3.autoType)));
    return cache[id];
  }

  // Turn tidy rows into what a chart needs, labelled in the page language.
  /** @param {ChartSpec} spec
   *  @param {LoadedRow[]} rows */
  function prepare(spec, rows) {
    const keys = Object.keys(spec.series);
    const label = (/** @type {string} */ k) => plain(spec.series[k]);
    const color = Object.fromEntries(keys.map((k, i) => [label(k), i]));
    /** @type {Row[]} */
    const data = rows
      .filter((r) => keys.includes(String(r.series)))
      .map((r) => ({ ...r, series: String(r.series), label: label(String(r.series)) }));
    // Each label as the definition writes it, with its marked breaks.
    const marked = Object.fromEntries(keys.map((k) => [label(k), spec.series[k]]));
    return { keys, labels: keys.map(label), marked, color, data, band: bandRows(spec, data) };
  }

  // The shaded gap between two series, one row per year that has both:
  // { year, lo, hi, gap } where gap is the "to" series minus the "from" series.
  /** @param {ChartSpec} spec
   *  @param {Row[]} data */
  function bandRows(spec, data) {
    const band = spec.band;
    if (!band) return [];
    const at = d3.rollup(data.filter((d) => d.geo === "DE"), (v) => Object.fromEntries(v.map((d) => [d.series, d.value])), (d) => d.year);
    return Array.from(at, ([year, v]) => ({ year, from: v[band.from], to: v[band.to] }))
      .filter((r) => r.from != null && r.to != null)
      .sort((a, b) => a.year - b.year)
      .map((r) => ({ year: r.year, lo: Math.min(r.from, r.to), hi: Math.max(r.from, r.to), gap: r.to - r.from }));
  }

  // The band's colour: its "to" series' colour, see-through. Only for a chart with a band.
  /** @param {ChartSpec} spec
   *  @param {Prep} prep
   *  @param {Tokens} tk */
  function bandColor(spec, prep, tk) {
    const band = /** @type {BandSpec} */ (spec.band);
    const c = d3.color(seriesColors(spec, prep, tk)[prep.keys.indexOf(band.to)]);
    return c ? c.copy({ opacity: 0.28 }).formatRgb() : tk.muted;
  }

  // A colour swatch with its label: a tooltip row (with a value) and a legend item.
  const tipRow = (/** @type {string} */ color, /** @type {string} */ label, /** @type {string} */ value) =>
    `<div class="tip-row"><span class="sw" style="background:${color}"></span><span>${label}</span><span class="tip-val">${value}</span></div>`;
  const legendItem = (/** @type {string} */ color, /** @type {string} */ label) => `<span class="item"><span class="sw" style="background:${color}"></span>${label}</span>`;

  // One colour per series, in series order. An indicator may name a fixed colour
  // per series ("colors": {"coal_co2": "coal", "spd": "party-spd"}); otherwise
  // the categorical order is used.
  /** @param {ChartSpec} spec
   *  @param {Prep} prep
   *  @param {Tokens} tk */
  function seriesColors(spec, prep, tk) {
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
  const noteText = (/** @type {NoteSpec} */ n) => `${n.when} · ${n.kind}: ${n.text}`;

  // Note numbers sit in rows above the plot. A number goes in the lowest row where it
  // keeps NOTE_GAP px clear of the number before it, so "6" and "7" never read as "67".
  // pxPerYear is the plot's horizontal scale. On a bar chart (bars: true) a band runs
  // half a year past its first and last year, so it covers those bars whole.
  const NOTE_GAP = 5;
  /** @param {NoteSpec[]} notes
   *  @param {Tokens} tk
   *  @param {number} pxPerYear
   *  @param {boolean} bars
   *  @returns {{ under: Markish[], over: Markish[], rows: number }} */
  function noteMarks(notes, tk, pxPerYear, bars) {
    if (!notes.length) return { under: [], over: [], rows: 0 };
    // `row` is set just below.
    const tagged = notes.map((n, i) => ({ ...n, label: String(i + 1), title: `${i + 1}. ${noteText(n)}`, at: n.to_year ? (n.year + n.to_year) / 2 : n.year, row: 0 }));
    /** @type {number[]} */
    const rowEnds = []; // right edge (px) of the last number in each row
    for (const n of [...tagged].sort((a, b) => a.at - b.at)) {
      const half = textWidth(n.label, 11, 600) / 2;
      const x = n.at * pxPerYear;
      let row = rowEnds.findIndex((end) => x - half >= end + NOTE_GAP);
      if (row === -1) row = rowEnds.push(-Infinity) - 1;
      rowEnds[row] = x + half;
      n.row = row;
    }
    const pad = bars ? 0.5 : 0;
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
  /** @param {ChartSpec} spec
   *  @param {number} year */
  function notesAt(spec, year) {
    return (spec.notes || [])
      .map((note, i) => ({ number: i + 1, note }))
      .filter(({ note }) => year >= note.year && year <= (note.to_year ?? note.year));
  }

  // ------------------------------------------------------------ chart forms
  // The data is never empty (a chart is built only for an indicator with data), so
  // its minimum, maximum and extent are numbers.
  /** @param {ChartSpec} spec
   *  @param {Prep} prep
   *  @param {number} width
   *  @param {Tokens} tk */
  function timeChart(spec, prep, width, tk) {
    const { data, labels } = prep;
    const isArea = spec.chart === "area";
    const range = seriesColors(spec, prep, tk);
    const height = Math.round(Math.max(260, Math.min(420, width * 0.55)));
    const ymin = /** @type {number} */ (d3.min(data, (d) => d.value));
    const direct = !isArea && labels.length <= 4 && width >= 480;
    const last = direct
      ? labels.map((l) => {
          const pts = data.filter((d) => d.label === l);
          return pts[pts.length - 1];
        }).filter(Boolean)
      : [];
    // Room for the longest series name at the line ends (offset + label + air).
    const marginRight = direct ? /** @type {number} */ (d3.max(labels, (l) => textWidth(l))) + 12 : 16;
    // The plot's scale, estimated with the narrowest left margin.
    const [firstYear, lastYear] = /** @type {[number, number]} */ (d3.extent(data, (d) => d.year));
    const notes = noteMarks(spec.notes || [], tk, (width - MIN_LEFT - marginRight) / Math.max(1, lastYear - firstYear), spec.chart === "bar-time");
    const marginTop = TOP + NOTE_ROW * notes.rows;
    const ymax = /** @type {number} */ (d3.max(data, (d) => d.value));
    // Start at zero unless the indicator opts out with baseline "data" (zoomed to
    // the data range). Area charts always start at zero.
    const zero = isArea || spec.baseline !== "data";
    const yTicks = Math.max(4, Math.floor(height / 50));
    // Stacked shares that add up to about 100 % keep a 0–100 axis; others end at
    // the first tick above the largest yearly total.
    /** @type {number[] | undefined} */
    let yDomain;
    if (isArea && spec.unit === "%") {
      const largestStack = /** @type {number} */ (d3.max(d3.rollup(data, (v) => d3.sum(v, (d) => d.value), (d) => d.year).values()));
      yDomain = largestStack >= 95 ? [0, 100] : d3.scaleLinear().domain([0, largestStack]).nice(yTicks).domain();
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
    /** @type {Markish[]} */
    const marks = [
      Plot.gridY({ stroke: tk.grid, strokeOpacity: 1 }),
      ...notes.under,
      prep.band.length ? Plot.areaY(prep.band, { x: "year", y1: "lo", y2: "hi", fill: bandColor(spec, prep, tk), curve: "linear" }) : null,
      isArea
        ? Plot.areaY(data, { x: "year", y: "value", fill: "label", order: labels, stroke: tk.surface, strokeWidth: 1, curve: "linear" })
        : spec.chart === "bar-time"
        ? Plot.rectY(data, { x1: (d) => d.year - 0.42, x2: (d) => d.year + 0.42, y: "value", fill: "label", rx: 2 })
        : Plot.lineY(data, { x: "year", y: "value", stroke: "label", strokeWidth: 2, curve: "linear" }),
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
      x: { label: null, tickFormat: (d) => String(d), ticks: Math.max(3, Math.floor(width / 90)), domain: d3.extent(data, (d) => d.year) },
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
  /** @param {number[]} domain
   *  @param {number[]} range
   *  @param {number} most
   *  @param {(value: number) => string} format */
  function ticksThatFit(domain, range, most, format) {
    const x = d3.scaleLinear().domain(domain).range(range);
    for (let n = most; n >= 1; n--) {
      const values = x.ticks(n).filter((v) => v >= domain[0] && v <= domain[1]);
      const half = (/** @type {number} */ v) => textWidth(format(v), 12) / 2;
      if (values.length >= 2 && values.every((v, i) => i === 0 || x(values[i - 1]) + half(values[i - 1]) + 4 <= x(v) - half(v))) return values;
    }
    return [];
  }

  // As timeChart, the data is never empty.
  /** @param {ChartSpec} spec
   *  @param {Prep} prep
   *  @param {number} width
   *  @param {Tokens} tk */
  function latestBars(spec, prep, width, tk) {
    /** @type {(Row & { name: string, share?: number })[]} */
    let rows;
    /** @type {number | null} */
    let avg = null;
    /** @type {number | undefined} */
    let year;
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
    rows.sort((a, b) => b.value - a.value);
    // Bars that are parts of one whole (the series add up to it) can show each
    // part's share of that whole beside its value.
    const parts = spec.barLength === "share";
    if (parts) {
      const whole = d3.sum(rows, (d) => d.value);
      rows = rows.map((d) => ({ ...d, share: (d.value / whole) * 100 }));
    }
    const x = parts ? "share" : "value"; // what a bar's length shows
    const valueLabel = (/** @type {Row & { share?: number }} */ d) => (parts ? `${fmt(d.value, spec.unit)} · ${fmt(/** @type {number} */ (d.share), "%")}` : fmt(d.value, spec.unit));
    const narrow = width < 560;
    // Wide enough for the longest word of any label, up to 55 % of the chart (42 %
    // on a narrow one, where a longer word is hyphenated). Words break at spaces and
    // after hyphens, as wrapLines() breaks them: "Herz-Kreislauf-Erkrankungen" needs
    // room for "Erkrankungen" only. A Land counts with its whole short form, which a
    // narrow chart shows on one line.
    const units = (/** @type {Row & { name: string }} */ d) => (isLand(d.geo) ? [landShort(d.geo)] : d.name.split(/\s+|(?<=-)/));
    const longestWord = /** @type {number} */ (d3.max(rows, (d) => d3.max(units(d), (w) => textWidth(w))));
    const marginLeft = Math.min(Math.round(width * (narrow ? 0.42 : 0.55)), Math.max(narrow ? Math.round(width * 0.42) : 230, longestWord + 12));
    // Each row's label fits the label column (the margin less the tick padding and
    // a little air): full name, a Land's short form, or wrapped onto more lines.
    const label = new Map(rows.map((d) => [d.name, fitLabel(d.name, d.geo, marginLeft - 12, prep.marked[d.name])]));
    // Rows grow with the most lines any label needs (12 px a line plus air), so
    // wrapped labels never run into their neighbours.
    const lines = /** @type {number} */ (d3.max(rows, (d) => (label.get(d.name) ?? "").split("\n").length));
    const rowH = Math.max(narrow ? 34 : 28, lines * 12 + 10);
    const height = rows.length * rowH + 40;
    const minV = /** @type {number} */ (d3.min(rows, (d) => d[x]));
    const maxV = /** @type {number} */ (d3.max(rows, (d) => d[x]));
    // When all values are close together (e.g. life expectancy), bars from zero
    // hide the differences: use dots on a zoomed axis instead.
    const dots = minV > 0 && minV > maxV * 0.6;
    // The Germany figure is drawn only where it falls on the axis: for a count
    // like population it is the total of all Länder, far past the longest bar.
    if (avg != null && (avg > maxV || avg < Math.min(0, minV))) avg = null;
    /** @type {Markish[]} */
    const marks = [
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
      marks.push(Plot.text([avg], { x: (d) => d, frameAnchor: "top", dy: -12, text: () => `${T.germanyAvg}: ${fmt(germany, spec.unit)}`, fill: tk.ink, fontSize: 11 }));
    }
    // Room for the widest value label past the longest bar.
    const marginRight = Math.max(64, /** @type {number} */ (d3.max(rows, (d) => textWidth(valueLabel(d), 11))) + 14);
    const tickFormat = parts ? (/** @type {number} */ d) => fmt(d, "%") : axisFormat(spec.unit);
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
  /** @param {HTMLElement} fig
   *  @param {ChartSpec} spec
   *  @param {Prep} prep
   *  @param {PlotNode} plotNode
   *  @param {Tokens} tk */
  function attachHover(fig, spec, prep, plotNode, tk) {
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
    const x = /** @type {Required<import("@observablehq/plot").Scale>} */ (plotNode.scale("x"));
    const years = Array.from(new Set(prep.data.map((d) => d.year))).sort((a, b) => a - b);
    const byYear = d3.group(prep.data, (d) => d.year);
    const bandAt = (/** @type {number} */ year) => prep.band.filter((b) => b.year === year);
    // Plot draws a chart without a legend or caption as a bare <svg>.
    const svg = /** @type {SVGSVGElement} */ (plotNode);
    /** @param {{ clientX: number }} ev  the pointer, or the touch */
    function move(ev) {
      const box = svg.getBoundingClientRect();
      const px = ev.clientX - box.left;
      const yr = x.invert(px);
      const i = d3.bisectCenter(years, yr);
      const year = years[i];
      const xpos = x.apply(year);
      if (xpos == null || isNaN(xpos)) return;
      const rows = (byYear.get(year) || []).slice().sort((a, b) => prep.labels.indexOf(a.label) - prep.labels.indexOf(b.label));
      if (!rows.length) return;
      tip.innerHTML =
        `<strong>${year}</strong>` +
        rows
          .map((r) => tipRow(seriesColors(spec, prep, tk)[prep.labels.indexOf(r.label)], r.label, fmt(r.value, spec.unit)))
          .join("") +
        bandAt(year).map((b) => tipRow(bandColor(spec, prep, tk), /** @type {BandSpec} */ (spec.band).label, fmt(b.gap, spec.unit))).join("") +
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

  /** @param {HTMLElement} fig
   *  @param {ChartSpec} spec
   *  @param {ReturnType<typeof latestBars>} res */
  function attachBarHover(fig, spec, res) {
    const wrap = part(fig, ".plot");
    const tip = document.createElement("div");
    tip.className = "tooltip";
    tip.hidden = true;
    wrap.append(tip);
    // A bar chart's y scale is a band scale: it has a bandwidth.
    const y = /** @type {import("@observablehq/plot").Scale & { bandwidth: number }} */ (res.node.scale("y"));
    const step = y.bandwidth / (1 - (y.paddingInner ?? 0.1)) || 28;
    // Plot draws a chart without a legend or caption as a bare <svg>.
    const svg = /** @type {SVGSVGElement} */ (res.node);
    svg.addEventListener("pointermove", (ev) => {
      const box = svg.getBoundingClientRect();
      const py = ev.clientY - box.top;
      const row = res.rows.find((r) => {
        const top = y.apply(r.name);
        return py >= top - (step - y.bandwidth) / 2 && py < top + y.bandwidth + (step - y.bandwidth) / 2;
      });
      if (!row) return void (tip.hidden = true);
      tip.innerHTML = `<strong>${row.name}</strong><div class="tip-row"><span>${res.year}</span><span class="tip-val">${res.valueLabel(row)}</span></div>`;
      tip.hidden = false;
      tip.style.left = `${Math.min(ev.clientX - box.left + 12, box.width - tip.offsetWidth - 4)}px`;
      tip.style.top = `${y.apply(row.name) + y.bandwidth + 4}px`;
    });
    svg.addEventListener("pointerleave", () => (tip.hidden = true));
  }

  // ------------------------------------------------------------ table view
  /** @param {HTMLElement} fig
   *  @param {ChartSpec} spec
   *  @param {Prep} prep */
  function renderTable(fig, spec, prep) {
    const el = part(fig, ".table-view");
    /** @type {(string | number)[]} */
    let cols;
    // Each row: its first cell (a year or a Land), then a cell per column with its value, if any.
    /** @type {[string | number, ...({ value: number } | undefined)[]][]} */
    let rows;
    if (spec.geo === "laender") {
      const years = Array.from(new Set(prep.data.map((d) => d.year))).sort((a, b) => b - a).slice(0, 6);
      cols = [spec.geo === "laender" ? "" : T.year, ...years];
      const geos = Array.from(new Set(prep.data.map((d) => d.geo)));
      rows = geos.map((g) => [g === "DE" ? T.germany : landName(g), ...years.map((y) => prep.data.find((d) => d.geo === g && d.year === y))]);
    } else {
      cols = [T.year, ...prep.labels, ...(spec.band ? [spec.band.label] : [])];
      const years = Array.from(new Set(prep.data.map((d) => d.year))).sort((a, b) => b - a);
      // The band's column: its gap that year, or an empty cell where it has none.
      const gap = (/** @type {number} */ y) => {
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
    /** @type {Set<number>} */
    const shown = new Set();
    el.innerHTML =
      `<div class="table-scroll"><table class="data-table"><thead><tr>${cols.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>` +
      rows
        .map((r) => {
          const here = hasNotes ? notesAt(spec, Number(r[0])) : [];
          const fresh = here.filter((n) => !shown.has(n.number));
          fresh.forEach((n) => shown.add(n.number));
          const refs = here.map((n) => ` <span class="note-ref">${n.number}</span>`).join("");
          return (
            `<tr${here.length ? ' class="noted"' : ""}><td>${r[0]}${refs}</td>${r.slice(1).map((c) => `<td class="num">${c ? fmt(/** @type {{ value: number }} */ (c).value, "") : "–"}</td>`).join("")}</tr>` +
            fresh.map((n) => `<tr class="note-row"><td colspan="${cols.length}"><span class="note-ref">${n.number}</span> ${escapeXml(noteText(n.note))}</td></tr>`).join("")
          );
        })
        .join("") +
      `</tbody></table></div>`;
  }

  // ------------------------------------------------------------ export
  /** @param {HTMLElement} fig
   *  @param {ChartSpec} spec */
  function exportSvg(fig, spec) {
    const tk = tokens();
    const plotSvg = /** @type {SVGSVGElement} */ (fig.querySelector(".plot svg"));
    const w = Number(plotSvg.getAttribute("width"));
    const h = Number(plotSvg.getAttribute("height"));
    const pad = 20;
    const legendItems = Array.from(fig.querySelectorAll(".legend .item"));
    const wrapText = (/** @type {string} */ text, /** @type {number} */ size, /** @type {number} */ maxW) => {
      const words = text.split(" ");
      /** @type {string[]} */
      const lines = [];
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
    /** @type {string[]} */
    const parts = [];
    titleLines.forEach((l) => { parts.push(`<text x="${pad}" y="${y}" font-size="20" font-weight="700" fill="${tk.ink}">${escapeXml(l)}</text>`); y += 25; });
    subLines.forEach((l) => { parts.push(`<text x="${pad}" y="${y}" font-size="13" fill="${tk.ink2}">${escapeXml(l)}</text>`); y += 18; });
    y += 6;
    if (legendItems.length) {
      let x = pad;
      legendItems.forEach((it) => {
        const label = (it.textContent ?? "").trim();
        const color = /** @type {HTMLElement} */ (it.querySelector(".sw")).style.background;
        const lw = 22 + label.length * 6.8;
        if (x + lw > w + pad) { x = pad; y += 20; }
        parts.push(`<rect x="${x}" y="${y - 10}" width="12" height="12" rx="2" fill="${color}"/><text x="${x + 17}" y="${y}" font-size="12" fill="${tk.ink2}">${escapeXml(label)}</text>`);
        x += lw;
      });
      y += 14;
    }
    const plotY = y;
    y += h + 18;
    // The notes list, so a chart shared on its own keeps its context.
    const notes = spec.notes || [];
    if (notes.length) {
      parts.push(`<text x="${pad}" y="${y}" font-size="12" font-weight="600" fill="${tk.ink}">${escapeXml(T.notes)}</text>`);
      y += 17;
      notes.forEach((note, i) => {
        wrapText(`${i + 1}. ${noteText(note)}`, 12, w).forEach((l) => {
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
    const clone = /** @type {SVGSVGElement} */ (plotSvg.cloneNode(true));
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
  /** @type {Record<string, string>} */
  const XML_ESCAPES = { "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" };
  const escapeXml = (/** @type {string} */ s) => s.replace(/[<>&"]/g, (c) => XML_ESCAPES[c]);

  /** @param {string} name
   *  @param {Blob} blob */
  function download(name, blob) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /** @param {HTMLElement} fig
   *  @param {ChartSpec} spec
   *  @param {Prep} prep
   *  @param {string | undefined} action
   *  @param {HTMLElement} btn */
  function onAction(fig, spec, prep, action, btn) {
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
      const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext("2d"));
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      c.toBlob((b) => download(`${spec.id}.png`, /** @type {Blob} */ (b)), "image/png");
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  // ------------------------------------------------------------ render
  /** @param {HTMLElement} fig */
  async function render(fig) {
    const spec = SPECS[fig.dataset.chart ?? ""];
    if (!spec) return;
    const plotEl = part(fig, ".plot");
    /** @type {LoadedRow[]} */
    let rows;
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
      /** @type {NodeListOf<HTMLElement>} */ (fig.querySelectorAll("[data-action]")).forEach((btn) =>
        btn.addEventListener("click", () => onAction(fig, spec, prep, btn.dataset.action, btn))
      );
    }
  }

  const figs = Array.from(/** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll("figure[data-chart]")));
  const renderAll = () => figs.forEach((f) => render(f));

  // Render lazily as charts scroll into view.
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => {
        const fig = /** @type {HTMLElement} */ (e.target);
        if (e.isIntersecting) { io.unobserve(fig); render(fig); fig.dataset.seen = "1"; }
      }),
      { rootMargin: "300px" }
    );
    figs.forEach((f) => io.observe(f));
  } else renderAll();

  let lastW = window.innerWidth;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  window.addEventListener("resize", () => {
    if (window.innerWidth === lastW) return;
    lastW = window.innerWidth;
    clearTimeout(timer);
    timer = setTimeout(() => figs.filter((f) => f.dataset.seen).forEach(render), 200);
  });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => figs.filter((f) => f.dataset.seen).forEach(render));
})();

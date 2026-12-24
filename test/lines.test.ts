import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { dataRows, definitions as allDefinitions, found, launch, pages, ROOT, servedSite, withPage } from "./harness.ts";
import type { Browser, Page } from "playwright";
import type { PlotSvg, Site } from "./harness.ts";

// Every line chart on the real site that has data.
const lineCharts = allDefinitions()
  .filter((ind) => ind.chart === "line" && fs.existsSync(path.join(ROOT, "data", `${ind.id}.csv`)));

const SECOND_VOTES = "bundestag-second-votes";
// Line charts of Bundestag elections: a value every few years, not every year.
const ELECTIONS = ["bundestag-turnout", SECOND_VOTES];
const chart = (page: Page) => page.locator("figure[data-chart]").first();

/** The series lines of the first chart on the page, each with its colour and drawn
 *  length, and its dots, each with its colour. Colours as the browser computes them. */
async function seriesMarks(page: Page) {
  return chart(page).locator(".plot svg").first().evaluate((svg) => ({
    lines: Array.from(svg.querySelectorAll<SVGPathElement>('[aria-label="line"] path'), (p) => ({ color: getComputedStyle(p).stroke, length: p.getTotalLength() })),
    dots: Array.from(svg.querySelectorAll('[aria-label="dot"] circle'), (c) => ({ color: getComputedStyle(c).fill })),
  }));
}

let browser: Browser;
let site: Site;
before(async () => { [browser, site] = await Promise.all([launch(), servedSite()]); });
after(async () => { await Promise.all([browser?.close(), site?.close()]); });

describe("every series on a line chart has a visible mark", () => {
  test("the line charts include one with a single-point series (BSW on the second votes)", () => {
    assert.ok(lineCharts.some((ind) => ind.id === SECOND_VOTES));
  });

  for (const ind of lineCharts) {
    pages(({ name, width, lang }) =>
      test(`${ind.id}: each series is a line or, with no neighbour to join to, a dot (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/${ind.id}/`, width, async (page) => {
          const { lines, dots } = await seriesMarks(page);
          assert.ok(lines.length > 0, "the chart draws lines");
          const dotColors = new Set(dots.map((d) => d.color));
          const lineless = new Set(lines.filter((l) => l.length === 0).map((l) => l.color));
          for (const color of lineless) assert.ok(dotColors.has(color), `the series in ${color} has no line, so it has a dot`);
          // A chart of election results has a dot on every election (see below).
          if (!ELECTIONS.includes(ind.id)) for (const dot of dots) assert.ok(lineless.has(dot.color), `a dot in ${dot.color} belongs to a series without a line`);
        })));
  }
});

describe("a line of results from elections, not years, has a dot on each election", () => {
  for (const id of ELECTIONS) {
    pages(({ name, width, lang }) =>
      test(`${id}: every value has a dot where the line passes (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/${id}/`, width, async (page) => {
          const rows = dataRows(id).filter((r) => (allDefinitions().find((d) => d.id === id)?.series ?? {})[r.series]);
          const { missing, size } = await chart(page).locator(".plot svg").first().evaluate((el, points) => {
            const plot = el as PlotSvg;
            const dots = Array.from(el.querySelectorAll('[aria-label="dot"] circle'), (c) => ({ x: Number(c.getAttribute("cx")), y: Number(c.getAttribute("cy")), r: Number(c.getAttribute("r")) }));
            const missing = points.filter((p) => !dots.some((d) => Math.abs(d.x - plot.scale("x").apply(p.year)) < 0.5 && Math.abs(d.y - plot.scale("y").apply(p.value)) < 0.5));
            return { missing: missing.map((p) => `${p.series} ${p.year}`), size: Math.min(...dots.map((d) => d.r)) };
          }, rows);
          assert.deepEqual(missing, [], "no election without a dot");
          assert.ok(size >= 2.5, `the dots are big enough to see (r ${size})`);
        })));
  }
});

describe("BSW's only second-votes result (2025, 4.98 %) is drawn", () => {
  /** The chart's dots: page position, and colour as the browser computes it, with the
   *  page position where the chart's scales put 2025 at 4.98 %, and BSW's legend colour. */
  async function dotsAndBswTarget(page: Page) {
    const svg = chart(page).locator(".plot svg").first();
    return svg.evaluate((el) => {
      const plot = el as PlotSvg;
      const box = el.getBoundingClientRect();
      const swatch = Array.from(el.closest("figure")?.querySelectorAll(".legend .item") ?? []).find((it) => it.textContent?.trim() === "BSW");
      return {
        at: { x: box.left + plot.scale("x").apply(2025), y: box.top + plot.scale("y").apply(4.98) },
        legend: swatch ? getComputedStyle(swatch.querySelector(".sw") as Element).backgroundColor : null,
        dots: Array.from(el.querySelectorAll('[aria-label="dot"] circle'), (c) => {
          const r = c.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2, size: r.width, color: getComputedStyle(c).fill };
        }),
      };
    });
  }

  pages(({ name, width, lang }) =>
    test(`a dot in BSW's colour at 2025, 4.98 % (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/${SECOND_VOTES}/`, width, async (page) => {
        const { at, legend, dots } = await dotsAndBswTarget(page);
        const color = found(legend, "BSW's legend item");
        const dot = found(dots.find((d) => d.color === color), "a dot in BSW's colour");
        assert.ok(Math.abs(dot.x - at.x) < 1 && Math.abs(dot.y - at.y) < 1, `the dot sits at 2025, 4.98 % (${dot.x},${dot.y} vs ${at.x},${at.y})`);
        assert.ok(dot.size >= 4, `the dot is big enough to see (${dot.size} px)`);
      })));

  test("the exported SVG draws the dot", () =>
    withPage(browser, `${site.url}en/chart/${SECOND_VOTES}/`, 1280, async (page) => {
      const [download] = await Promise.all([page.waitForEvent("download"), chart(page).getByRole("button", { name: "SVG" }).click()]);
      const svg = fs.readFileSync(await download.path(), "utf8");
      assert.match(svg, /aria-label="dot"[^]*?<circle/, "the export has the dot");
    }));
});

describe("a line breaks where its series misses a year, and still joins a series sampled less often", () => {
  /** Each stretch a line of the first chart draws without lifting the pen (each
   *  subpath of its path), as the years it starts and ends at: one list per series,
   *  [[first, last], …], empty for a series drawn as a dot. Years read off the
   *  chart's x scale. */
  async function runs(page: Page, years: number[]) {
    return chart(page).locator(".plot svg").first().evaluate((el, ys) => {
      const x = (el as PlotSvg).scale("x");
      const yearAt = (px: number) => ys.find((y) => Math.abs(x.apply(y) - px) < 1) ?? NaN;
      return Array.from(el.querySelectorAll('[aria-label="line"] path'), (p) =>
        (p.getAttribute("d") ?? "").split("M").filter(Boolean).map((part) => {
          const xs = part.split("L").map((pt) => Number(pt.split(",")[0]));
          return [yearAt(xs[0]), yearAt(xs[xs.length - 1])];
        }));
    }, years);
  }

  /** Whether every series of a chart is one stretch (or a lone dot). */
  const joined = (series: number[][][]) => series.every((r) => r.length <= 1);

  // The gaps in the data as of this change: a Refresh that fills one changes its case.
  const cases: Record<string, (first: number, last: number) => { what: string; check: (series: number[][][]) => void }> = {
    "poverty-risk": (first, last) => ({ what: "breaks over 2002–2004", check: (s) => assert.deepEqual(s, [[[first, 2001], [2005, last]]]) }),
    "early-school-leavers": (first, last) => ({ what: "breaks at 1998 for Germany, and the EU-27's runs unbroken from 2002", check: (s) => assert.deepEqual(s, [[[first, 1997], [1999, last]], [[2002, last]]]) }),
    "tertiary-attainment": (first, last) => ({ what: "breaks at 1998 for Germany, and the EU-27's runs unbroken from 2002", check: (s) => assert.deepEqual(s, [[[first, 1997], [1999, last]], [[2002, last]]]) }),
    "tertiary-attainment-by-sex": (first, last) => ({ what: "breaks at 1998 for women and for men", check: (s) => assert.deepEqual(s, [[[first, 1997], [1999, last]], [[first, 1997], [1999, last]]]) }),
    "bundestag-turnout": (first, last) => ({ what: "joins every election, in Germany, West and East", check: (s) => assert.deepEqual(s, [[[first, last]], [[first, last]], [[first, last]]]) }),
    [SECOND_VOTES]: () => ({ what: "joins every election, each party", check: (s) => assert.ok(s.length > 1 && joined(s), JSON.stringify(s)) }),
  };
  for (const [id, make] of Object.entries(cases)) {
    const years = Array.from(new Set(dataRows(id).map((r) => r.year))).sort((a, b) => a - b);
    const { what, check } = make(years[0], years[years.length - 1]);
    pages(({ name, width, lang }) =>
      test(`${id}: the line ${what} (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/${id}/`, width, async (page) => check(await runs(page, years)))));
  }
});

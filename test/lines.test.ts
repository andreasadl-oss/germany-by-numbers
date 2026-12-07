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
          for (const dot of dots) assert.ok(lineless.has(dot.color), `a dot in ${dot.color} belongs to a series without a line`);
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
  /** Each stretch the first chart's line draws without lifting the pen, as the years
   *  it starts and ends at: [[first, last], …]. Years read off the chart's x scale. */
  async function runs(page: Page, years: number[]) {
    return chart(page).locator(".plot svg").first().evaluate((el, ys) => {
      const x = (el as PlotSvg).scale("x");
      const yearAt = (px: number) => ys.find((y) => Math.abs(x.apply(y) - px) < 1) ?? NaN;
      const d = el.querySelector('[aria-label="line"] path')?.getAttribute("d") ?? "";
      return d.split("M").filter(Boolean).map((part) => {
        const xs = part.split("L").map((pt) => Number(pt.split(",")[0]));
        return [yearAt(xs[0]), yearAt(xs[xs.length - 1])];
      });
    }, years);
  }

  const expected: Record<string, (first: number, last: number) => number[][]> = {
    "poverty-risk": (first, last) => [[first, 2001], [2005, last]],
    "early-school-leavers": (first, last) => [[first, 1997], [1999, last]],
    "tertiary-attainment": (first, last) => [[first, 1997], [1999, last]],
    "bundestag-turnout": (first, last) => [[first, last]],
  };
  for (const [id, want] of Object.entries(expected)) {
    const years = dataRows(id).map((r) => r.year).sort((a, b) => a - b);
    pages(({ name, width, lang }) =>
      test(`${id}: the line runs ${JSON.stringify(want(years[0], years[years.length - 1]))} (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/${id}/`, width, async (page) => {
          assert.deepEqual(await runs(page, years), want(years[0], years[years.length - 1]));
        })));
  }
});

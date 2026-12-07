import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { buildSite, dataRows, definitions as allDefinitions, fixture, launch, pages, readNumber, ROOT, servedSite, withPage } from "./harness.ts";
import type { Browser, Page } from "playwright";
import type { PlotSvg, Site } from "./harness.ts";
import type { Indicator, Lang } from "../site/types.ts";

// Every indicator definition on the real site that has data.
const definitions = allDefinitions()
  .filter((ind) => fs.existsSync(path.join(ROOT, "data", `${ind.id}.csv`)));

/** The largest yearly total of an indicator's charted series, read from its data. */
function largestStackTotal(ind: Indicator) {
  const totals: Record<number, number> = {};
  for (const { year, series, value } of dataRows(ind.id)) {
    if (series in ind.series) totals[year] = (totals[year] ?? 0) + value;
  }
  return Math.max(...Object.values(totals));
}

/** The values on the chart's y-axis, bottom to top. */
async function yTicks(page: Page, lang: Lang) {
  const texts = await page.locator('figure[data-chart] .plot svg [aria-label="y-axis tick label"] text').allTextContents();
  assert.ok(texts.length >= 2, "the chart has a y-axis with ticks");
  return texts.map((t) => readNumber(t, lang)).sort((a, b) => a - b);
}

/** The chart's y scale domain, bottom to top. */
const yDomain = (page: Page) => page.locator("figure[data-chart] .plot svg").first().evaluate((svg) => (svg as PlotSvg).scale("y").domain);

/** The smallest value an indicator's data holds. */
const dataMin = (id: string) => Math.min(...dataRows(id).map((d) => d.value));

let browser: Browser;
let site: Site;
before(async () => { [browser, site] = await Promise.all([launch(), servedSite()]); });
after(async () => { await Promise.all([browser?.close(), site?.close()]); });

describe("the build checks every baseline", () => {
  test("a baseline other than zero or data stops the build, naming the indicator", async () => {
    await assert.rejects(buildSite(fixture("baseline-unknown")), /baseline-unknown.*zoomed/s);
  });
});

describe("line and bar charts start at zero unless the indicator opts out", () => {
  const timeCharts = definitions.filter((ind) => ["line", "bar-time"].includes(ind.chart));
  const zero = timeCharts.filter((ind) => ind.baseline !== "data");
  const zoomed = timeCharts.filter((ind) => ind.baseline === "data");

  test("most line and bar charts start at zero; opt-outs are the exception", () => {
    assert.ok(zero.length > zoomed.length, `${zero.length} start at zero, ${zoomed.length} opt out`);
  });

  for (const ind of zero) {
    pages(({ name, width, lang }) =>
      test(`${ind.id}: the y-axis has a 0 tick (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/${ind.id}/`, width, async (page) => {
          assert.ok((await yTicks(page, lang)).includes(0), "y-axis includes 0");
        })));
  }

  for (const ind of zoomed) {
    pages(({ name, width, lang }) =>
      test(`${ind.id} opts out: the y-axis is zoomed to the data, without a 0 tick (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/${ind.id}/`, width, async (page) => {
          const ticks = await yTicks(page, lang);
          assert.ok(!ticks.includes(0) && ticks[0] > 0, `lowest tick ${ticks[0]} is above 0`);
        })));
  }
});

describe("stacked shares fit the data", () => {
  const shares = definitions.filter((ind) => ind.chart === "area" && ind.unit === "%");
  const whole = shares.filter((ind) => largestStackTotal(ind) >= 95);
  const partial = shares.filter((ind) => largestStackTotal(ind) < 95);

  test("the tax-revenue-by-type chart is a stacked share that doesn't add up to 100 %", () => {
    assert.ok(partial.some((ind) => ind.id === "tax-revenue-by-type"));
  });

  test("at least one stacked share on the site adds up to about 100 %", () => {
    assert.ok(whole.length > 0);
  });

  for (const ind of partial) {
    pages(({ name, width, lang }) =>
      test(`${ind.id}: the top y tick is below 100 and above the largest stack (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/${ind.id}/`, width, async (page) => {
          const ticks = await yTicks(page, lang);
          const top = ticks[ticks.length - 1];
          assert.ok(top < 100, `top tick ${top} is below 100`);
          assert.ok(top >= largestStackTotal(ind), `top tick ${top} covers the largest stack ${largestStackTotal(ind)}`);
          assert.equal(ticks[0], 0, "starts at 0");
        })));
  }

  for (const ind of whole) {
    pages(({ name, width, lang }) =>
      test(`${ind.id}: adds up to about 100 %, so the y-axis runs 0–100 (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/${ind.id}/`, width, async (page) => {
          const ticks = await yTicks(page, lang);
          assert.equal(ticks[0], 0, "starts at 0");
          assert.equal(ticks.at(-1), 100, "ends at 100");
        })));
  }
});

describe("a value just below zero doesn't stretch the y-axis a whole tick step down", () => {
  // Corporate income tax in 2001: −0.43 bn €, against a top tick of 1,000 bn €.
  pages(({ name, width, lang }) =>
    test(`tax-revenue-by-tax: the lowest tick is 0, and the axis reaches just below the −0.43 bn € (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/tax-revenue-by-tax/`, width, async (page) => {
        const min = dataMin("tax-revenue-by-tax");
        assert.ok(min < 0 && min > -1, `the data dips just below zero (${min})`);
        assert.equal((await yTicks(page, lang))[0], 0, "the lowest tick is 0");
        const [lo] = await yDomain(page);
        assert.ok(lo > -100, `the axis stops above −100 (at ${lo})`);
        assert.ok(lo <= min, `the axis reaches ${min} (at ${lo})`);
      })));

  // Net migration's −53,556 (2008) and population change's deeper dips are a real
  // part of the story: the axis still runs down to a round number below them.
  for (const [id, lowest] of [["net-migration", -100_000], ["population-change", -400_000]] as const) {
    pages(({ name, width, lang }) =>
      test(`${id}: the axis still runs down to ${lowest} (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/${id}/`, width, async (page) => {
          assert.ok(dataMin(id) > lowest, `the data stays above ${lowest}`);
          assert.equal((await yDomain(page))[0], lowest);
        })));
  }
});

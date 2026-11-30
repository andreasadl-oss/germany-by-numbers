import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { buildSite, fixture, launch, LANGS, pages, readNumber, ROOT, servedSite, withPage } from "./harness.mjs";
/** @import { Browser, Page } from "playwright" */
/** @import { Lang } from "../site/types.ts" */
/** @import { Site } from "./harness.mjs" */

// Bar charts whose bars are the parts of one whole: a reader can check the
// title against the chart without doing arithmetic.

/** The value label drawn at the end of each bar, top to bottom.
 *  @param {Page} page */
async function barValueLabels(page) {
  return page.locator('figure[data-chart] .plot svg [aria-label="text"] text').allTextContents();
}

/** An indicator's values in its latest year, from its data file: { series: value }.
 *  @param {string} id */
function latestValues(id) {
  const rows = fs.readFileSync(path.join(ROOT, "data", `${id}.csv`), "utf8").trim().split("\n").slice(1).map((l) => l.split(","));
  const last = Math.max(...rows.map((r) => Number(r[0])));
  return Object.fromEntries(rows.filter((r) => Number(r[0]) === last).map((r) => [r[2], Number(r[3])]));
}

/** Where each bar ends, read off the chart's x-axis: the value under its right
 *  edge, top to bottom, interpolated between the first and last tick label;
 *  null when the axis has fewer than two tick labels.
 *  @param {Page} page
 *  @param {Lang} lang */
async function barEnds(page, lang) {
  const { ticks, bars } = await page.locator("figure[data-chart] .plot svg").first().evaluate((svg) => ({
    ticks: Array.from(svg.querySelectorAll('[aria-label="x-axis tick label"] text'), (t) => {
      const b = t.getBoundingClientRect();
      return { text: t.textContent ?? "", x: (b.left + b.right) / 2 };
    }),
    bars: Array.from(svg.querySelectorAll('[aria-label="bar"] rect'), (r) => r.getBoundingClientRect()).sort((a, b) => a.top - b.top).map((b) => b.right),
  }));
  if (ticks.length < 2) return null;
  const [a, b] = [ticks[0], ticks[ticks.length - 1]];
  const [va, vb] = [readNumber(a.text, lang), readNumber(b.text, lang)];
  return bars.map((x) => va + ((x - a.x) / (b.x - a.x)) * (vb - va));
}

/** @type {Browser} */
let browser;
/** @type {Site} */
let site;
before(async () => { [browser, site] = await Promise.all([launch(), servedSite()]); });
after(async () => { await Promise.all([browser?.close(), site?.close()]); });

describe("the build checks every bar length", () => {
  test("a bar length other than value or share stops the build, naming the indicator", async () => {
    await assert.rejects(buildSite(fixture("bar-length-unknown")), /bar-length-unknown.*percent/s);
  });

  test("a bar length on a chart other than bar-latest stops the build, naming the indicator", async () => {
    await assert.rejects(buildSite(fixture("share-on-line-chart")), /share-on-line-chart.*line.*bar_length/s);
  });

  test("share bars by Land stop the build, naming the indicator: the Länder are compared, not parts of one whole", async () => {
    await assert.rejects(buildSite(fixture("share-by-land")), /share-by-land.*Länder/s);
  });

  test("share bars whose latest year lacks a series stop the build, naming the indicator, year and series: the bars would no longer add up to the whole", async () => {
    await assert.rejects(buildSite(fixture("share-incomplete")), /share-incomplete.*2004.*\bB\b/s);
  });

  test("share bars build when only an earlier year lacks a series", async () => {
    fs.rmSync(await buildSite(fixture("share-gap-in-earlier-year")), { recursive: true, force: true });
  });

  test("value bars by Land build", async () => {
    fs.rmSync(await buildSite(fixture("value-by-land")), { recursive: true, force: true });
  });
});

describe("government spending by function shows parts of total spending", () => {
  pages(({ name, width, lang }) =>
    test(`the bars add up to about 100 % (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/government-spending-by-function/`, width, async (page) => {
        const values = (await barValueLabels(page)).map((t) => readNumber(t, lang));
        assert.equal(values.length, 10, "one bar per function");
        const sum = values.reduce((a, b) => a + b, 0);
        assert.ok(sum > 98 && sum < 102, `bars add up to ${sum}`);
      })));
});

describe("causes of death shows each cause's share of all deaths", () => {
  const counts = Object.values(latestValues("causes-of-death")).sort((a, b) => b - a);
  const deaths = counts.reduce((a, b) => a + b, 0);

  pages(({ name, width, lang }) =>
    test(`each bar is labelled with its count and its share of all deaths (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/causes-of-death/`, width, async (page) => {
        const labels = await barValueLabels(page);
        assert.equal(labels.length, counts.length, "one label per cause");
        labels.forEach((label, i) => {
          const [count, share] = label.split(" · ");
          assert.ok(share?.trim().endsWith("%"), `"${label}" shows a share in %`);
          assert.equal(readNumber(count, lang), counts[i], `"${label}" shows the exact count`);
          const expected = (counts[i] / deaths) * 100;
          assert.ok(Math.abs(readNumber(share, lang) - expected) <= 0.5, `"${label}": share ${expected.toFixed(2)} %`);
        });
      })));

  pages(({ name, width, lang }) =>
    test(`each bar's length is its share of all deaths, in % (${lang}, ${name})`, (t) =>
      withPage(browser, `${site.url}${lang}/chart/causes-of-death/`, width, async (page) => {
        const ends = await barEnds(page, lang);
        if (!ends && name !== "desktop") return t.skip("this phone leaves no room for tick labels to read the bars against");
        assert.ok(ends, "the x-axis has tick labels to read the bars against");
        assert.equal(ends.length, counts.length, "one bar per cause");
        ends.forEach((end, i) => {
          const expected = (counts[i] / deaths) * 100;
          assert.ok(Math.abs(end - expected) <= 0.5, `bar ${i + 1} ends at ${end.toFixed(2)}, its share is ${expected.toFixed(2)} %`);
        });
      })));

  pages(({ name, width, lang }) =>
    test(`the x-axis says its ticks are percentages (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/causes-of-death/`, width, async (page) => {
        const ticks = await page.locator('figure[data-chart] .plot svg [aria-label="x-axis tick label"] text').allTextContents();
        // A phone may leave room for no tick labels; the bars carry their own.
        if (name === "desktop") assert.ok(ticks.length >= 2, "the chart has an x-axis with ticks");
        for (const t of ticks) assert.match(t, lang === "de" ? /^\d+ %$/ : /^\d+%$/, `tick "${t}" reads as a percentage`);
      })));

  for (const lang of LANGS) {
    test(`the x-axis tick labels don't overlap on a small phone (${lang}, 320 px)`, () =>
      withPage(browser, `${site.url}${lang}/chart/causes-of-death/`, 320, async (page) => {
        const boxes = await page.locator('figure[data-chart] .plot svg [aria-label="x-axis tick label"] text').evaluateAll((ts) =>
          ts.map((t) => { const b = t.getBoundingClientRect(); return { text: t.textContent, left: b.left, right: b.right }; }).sort((a, b) => a.left - b.left));
        boxes.slice(1).forEach((b, i) => assert.ok(boxes[i].right + 2 <= b.left, `"${boxes[i].text}" and "${b.text}" overlap`));
      }));
  }

  pages(({ name, width, lang }) =>
    test(`the tooltip on a bar gives its exact count and its share (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/causes-of-death/`, width, async (page) => {
        const bar = page.locator('figure[data-chart] .plot svg [aria-label="bar"] rect').first();
        await bar.hover();
        const tip = page.locator("figure[data-chart] .tooltip").first();
        await tip.waitFor();
        const text = await tip.innerText();
        const shown = new Intl.NumberFormat(lang === "de" ? "de-DE" : "en-GB").format(counts[0]);
        assert.ok(text.includes(shown), `tooltip "${text}" shows ${shown}`);
        const share = text.match(/(\d+(?:[.,]\d+)?)\s?%/);
        assert.ok(share, `tooltip "${text}" shows a share in %`);
        assert.ok(Math.abs(readNumber(share[1], lang) - (counts[0] / deaths) * 100) <= 0.5, `tooltip "${text}" shows the top cause's share`);
      })));
});

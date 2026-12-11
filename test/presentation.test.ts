// Presentation that has to stay consistent across charts (#90): a colour keeps its
// meaning, a chart's numbers share one precision, catch-all bars come last, and the
// page header keeps its margins on a phone.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { definitions, found, latestValues, launch, pages, readNumber, ROOT, servedSite, withPage } from "./harness.ts";
import type { Browser } from "playwright";
import type { Site } from "./harness.ts";

let browser: Browser;
let site: Site;
before(async () => { [browser, site] = await Promise.all([launch(), servedSite()]); });
after(async () => { await Promise.all([browser?.close(), site?.close()]); });

describe("a fixed colour keeps its meaning across the energy charts (#30)", () => {
  pages(({ name, width, lang }) =>
    test(`Cement's colour is used by no other series on the Energy & climate page (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/energy/`, width, async (page) => {
        const items = await page.locator("figure[data-chart] .legend .item").evaluateAll((els) =>
          els.map((el) => ({ label: (el.textContent ?? "").trim(), color: getComputedStyle(el.querySelector(".sw") as Element).backgroundColor })));
        const cement = found(items.find((i) => i.label === (lang === "de" ? "Zement" : "Cement")), "Cement's legend item");
        const others = items.filter((i) => i !== cement && i.color === cement.color).map((i) => i.label);
        assert.deepEqual(others, [], `Cement's ${cement.color} also means ${others.join(", ")}`);
      })));
});

/** How many decimals a number as a reader of that language reads it has: "3,3 %" → 1. */
const decimals = (text: string, lang: "de" | "en") => text.trim().match(new RegExp(`\\${lang === "de" ? "," : "."}(\\d+)`))?.[1].length ?? 0;

describe("a latest-year bar chart writes its numbers with one precision", () => {
  const barCharts = definitions().filter((ind) => ind.chart === "bar-latest" && fs.existsSync(path.join(ROOT, "data", `${ind.id}.csv`)));
  // Percentages, shares and years of life expectancy: one decimal.
  const ONE_DECIMAL = new Set(["unemployment-laender", "government-spending-by-function", "life-expectancy-laender", "bundestag-turnout-laender"]);

  test("the bar charts include those the ticket names", () => {
    for (const id of [...ONE_DECIMAL, "causes-of-death"]) assert.ok(barCharts.some((ind) => ind.id === id), id);
  });

  for (const ind of barCharts) {
    pages(({ name, width, lang }) =>
      test(`${ind.id}: every value label, and every share, has the same number of decimals (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/${ind.id}/`, width, async (page) => {
          const labels = await page.locator('figure[data-chart] .plot svg [aria-label="text"] text').allTextContents();
          // A label is "value" or "value · share"; the Germany line's label is "Germany: value".
          const parts = labels.map((l) => l.replace(/^[^:]*:\s*/, "").split(" · "));
          for (const at of [0, 1]) {
            const shown = parts.filter((p) => p[at] != null).map((p) => p[at]);
            const counts = new Set(shown.map((s) => decimals(s, lang)));
            assert.ok(counts.size <= 1, `${shown.join(", ")} mix precisions`);
            if (at === 1 || ONE_DECIMAL.has(ind.id)) for (const s of shown) assert.equal(decimals(s, lang), 1, `"${s}" has one decimal`);
          }
        })));
  }
});

describe("a catch-all bar comes last", () => {
  pages(({ name, width, lang }) =>
    test(`causes of death ranks the causes by size and puts "Other causes" last (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/causes-of-death/`, width, async (page) => {
        // The bars top to bottom, each with its count (the label before " · ").
        const counts = (await page.locator('figure[data-chart] .plot svg [aria-label="text"] text').allTextContents()).map((l) => readNumber(l.split(" · ")[0], lang));
        const other = latestValues("causes-of-death").other;
        assert.equal(counts[counts.length - 1], other, "the last bar is Other causes");
        const causes = counts.slice(0, -1);
        assert.deepEqual(causes, [...causes].sort((a, b) => b - a), "the causes above it run from largest to smallest");
        assert.ok(Math.max(...causes) > other && Math.min(...causes) < other, "Other causes would sit among them by size");
      })));
});

describe("the page header keeps its margins", () => {
  pages(({ name, width, lang }) =>
    test(`the site name and the nav links keep clear of the screen's edges (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/`, width, async (page) => {
        for (const selector of [".site-header .brand", ".site-header .nav a"]) {
          for (const box of await page.locator(selector).evaluateAll((els) => els.map((el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, text: el.textContent }; }))) {
            assert.ok(box.left >= 12, `"${box.text}" starts ${box.left} px from the left edge`);
            assert.ok(box.right <= width - 12, `"${box.text}" ends ${width - box.right} px from the right edge`);
          }
        }
      })));
});

// A chart shows what its title claims: each test reads the chart the way a reader
// does (legend, lines, table view) and finds the claim there.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { launch, LANGS, servedSite, WIDTHS, withPage } from "./harness.mjs";

let browser;
let site;
before(async () => { [browser, site] = await Promise.all([launch(), servedSite()]); });
after(async () => { await Promise.all([browser?.close(), site?.close()]); });

/** The chart's table view as { columns, rows: { year: [numbers…] } }. */
async function table(page, lang) {
  await page.locator("figure [data-action=table]").click();
  const cells = await page.locator("figure .table-view tr").evaluateAll((trs) => trs.map((tr) => Array.from(tr.cells, (c) => c.textContent.trim())));
  const num = (s) => Number((lang === "de" ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "")).replace("−", "-"));
  const [columns, ...body] = cells;
  return { columns, rows: Object.fromEntries(body.map(([year, ...vals]) => [year, vals.map(num)])) };
}

const pages = (fn) => {
  for (const [name, width] of Object.entries(WIDTHS)) for (const lang of LANGS) fn({ name, width, lang });
};

describe("house prices: nominal and adjusted for inflation", () => {
  const LABELS = { de: ["Nominal", "Inflationsbereinigt"], en: ["Nominal", "Adjusted for inflation"] };
  pages(({ name, width, lang }) =>
    test(`the chart draws both lines with a legend, and the real index is lower once prices rose (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/house-prices/`, width, async (page) => {
        assert.deepEqual(await page.locator("figure .legend .item").allTextContents(), LABELS[lang]);
        assert.equal(await page.locator('figure .plot svg g[aria-label="line"] path').count(), 2, "two lines");
        const { columns, rows } = await table(page, lang);
        assert.deepEqual(columns.slice(1), LABELS[lang]);
        assert.deepEqual(rows["2015"], [100, 100], "both are 2015 = 100");
        const [nominal, real] = rows["2022"];
        assert.ok(real < nominal, `in 2022 the real index (${real}) is below the nominal one (${nominal})`);
        // The title: dearer than in 2010 even after inflation, but clearly down in real terms since 2022.
        const latest = rows[Object.keys(rows).sort().at(-1)][1];
        assert.ok(latest > rows["2010"][1], `real index now (${latest}) above 2010 (${rows["2010"][1]})`);
        assert.ok(latest < rows["2022"][1] * 0.95, `real index now (${latest}) at least 5 % below 2022 (${rows["2022"][1]})`);
      })));
});

describe("population: why it grows", () => {
  const CHANGE = { de: ["Natürliche Bevölkerungsbewegung", "Nettozuwanderung"], en: ["Natural change", "Net migration"] };
  pages(({ name, width, lang }) =>
    test(`the population chart links to the chart of its components of change (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/population/`, width, async (page) => {
        const link = page.locator("figure .see-also a");
        assert.equal(await link.count(), 1, "one link to a related chart");
        assert.match(await link.getAttribute("href"), /\/chart\/population-change\/$/, "it links to the population-change chart");
        await link.click();
        await page.waitForURL(/\/chart\/population-change\/$/);
        await page.locator("figure .legend .item").first().waitFor();
        assert.deepEqual(await page.locator("figure .legend .item").allTextContents(), CHANGE[lang]);
      })));

  pages(({ name, width, lang }) =>
    test(`natural change is below zero in every year, and the population grows only when net migration outweighs it (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/population-change/`, width, async (page) => {
        assert.ok(await page.locator('figure .plot svg g[aria-label="rect"] rect').count() > 0, "bars are drawn");
        const { columns, rows } = await table(page, lang);
        assert.deepEqual(columns.slice(1), CHANGE[lang]);
        for (const [year, [natural, migration]] of Object.entries(rows)) {
          assert.ok(natural < 0, `${year}: natural change ${natural} is below zero`);
          if (natural + migration > 0) assert.ok(migration > -natural, `${year}: growth comes from net migration`);
        }
      })));
});

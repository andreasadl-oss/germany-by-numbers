// A chart shows what its title claims: each test reads the chart the way a reader
// does (legend, lines, table view) and finds the claim there.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { launch, LANGS, servedSite, WIDTHS, withPage } from "./harness.mjs";
/** @import { Browser, Page } from "playwright" */
/** @import { PageKind, PlotSvg, Site } from "./harness.mjs" */
/** @import { Lang } from "../site/types.ts" */

/** @type {Browser} */
let browser;
/** @type {Site} */
let site;
before(async () => { [browser, site] = await Promise.all([launch(), servedSite()]); });
after(async () => { await Promise.all([browser?.close(), site?.close()]); });

/** The chart's table view as { columns, rows: { year: [numbers…] } }.
 *  @param {Page} page
 *  @param {Lang} lang */
async function table(page, lang) {
  await page.locator("figure [data-action=table]").click();
  const cells = await page.locator("figure .table-view tr").evaluateAll((trs) => trs.map((tr) => Array.from(/** @type {HTMLTableRowElement} */ (tr).cells, (c) => (c.textContent ?? "").trim())));
  const num = (/** @type {string} */ s) => Number((lang === "de" ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "")).replace("−", "-"));
  const [columns, ...body] = cells;
  return { columns, rows: Object.fromEntries(body.map(([year, ...vals]) => [year, vals.map(num)])) };
}

/** @param {(page: PageKind) => void} fn */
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
        const latest = rows[Object.keys(rows).sort().reverse()[0]][1];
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
        assert.match(await link.getAttribute("href") ?? "", /\/chart\/population-change\/$/, "it links to the population-change chart");
        await link.click();
        await page.waitForURL(/\/chart\/population-change\/$/);
        await page.locator("figure .legend .item").first().waitFor();
        assert.deepEqual(await page.locator("figure .legend .item").allTextContents(), CHANGE[lang]);
      })));

  pages(({ name, width, lang }) =>
    test(`natural change is below zero in every year, so the population grows only through net migration (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/population-change/`, width, async (page) => {
        assert.ok(await page.locator('figure .plot svg g[aria-label="rect"] rect').count() > 0, "bars are drawn");
        const { columns, rows } = await table(page, lang);
        assert.deepEqual(columns.slice(1), CHANGE[lang]);
        for (const [year, [natural, migration]] of Object.entries(rows)) {
          assert.ok(natural < 0, `${year}: natural change ${natural} is below zero`);
        }
      })));
});

describe("CO₂ per person: where the imports are", () => {
  const LINES = { de: ["Territorial", "Inkl. Importe (konsumbasiert)"], en: ["Territorial", "Including imports (consumption-based)"] };
  const BAND = { de: "Netto-Importe", en: "Net imported emissions" };
  pages(({ name, width, lang }) =>
    test(`the gap between the two lines is shaded and labelled as net imports (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/co2-per-capita/`, width, async (page) => {
        assert.deepEqual(await page.locator("figure .legend .item").allTextContents(), [...LINES[lang], BAND[lang]]);
        // Read 2010 off the table, then look at the chart there: between the lines is the band, outside it isn't.
        const { columns, rows } = await table(page, lang);
        assert.deepEqual(columns.slice(1), [...LINES[lang], BAND[lang]]);
        const [territorial, consumption, gap] = rows["2010"];
        assert.ok(Math.abs(consumption - territorial - gap) < 0.11, `2010 (table values rounded to 0.1): net imports ${gap} = ${consumption} − ${territorial}`);
        await page.locator("figure [data-action=table]").click(); // back to the chart
        const shaded = await page.locator("figure .plot svg").first().evaluate((el, [lo, hi]) => {
          const svg = /** @type {PlotSvg} */ (el);
          const x = svg.scale("x").apply(2010);
          const y = svg.scale("y");
          const box = svg.getBoundingClientRect();
          const bandAt = (/** @type {number} */ py) => document.elementsFromPoint(box.left + x, box.top + py).some((el) => el.closest('g[aria-label="area"]'));
          return { inside: bandAt((y.apply(lo) + y.apply(hi)) / 2), above: bandAt(y.apply(hi) - 4), below: bandAt(y.apply(lo) + 4) };
        }, [territorial, consumption]);
        assert.deepEqual(shaded, { inside: true, above: false, below: false });
      })));

  pages(({ name, width, lang }) =>
    test(`hovering a year shows its net imports in the tooltip, as in the table (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/co2-per-capita/`, width, async (page) => {
        const gap = (await table(page, lang)).rows["2010"][2];
        await page.locator("figure [data-action=table]").click(); // back to the chart
        const svg = page.locator("figure .plot svg").first();
        const x = await svg.evaluate((el) => /** @type {PlotSvg} */ (el).scale("x").apply(2010));
        await svg.hover({ position: { x, y: 60 } });
        const tip = await page.locator("figure .tooltip").innerText();
        assert.match(tip, /2010/);
        const row = page.locator("figure .tooltip .tip-row", { hasText: BAND[lang] });
        assert.equal(await row.count(), 1, `the tooltip has a ${BAND[lang]} row`);
        const shown = (await row.locator(".tip-val").innerText()).replace(/\s*t CO₂$/, "");
        assert.equal(Number(lang === "de" ? shown.replace(",", ".") : shown), gap, "the tooltip shows the table's 2010 value");
      })));
});

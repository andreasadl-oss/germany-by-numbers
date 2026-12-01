// A chart shows what its title claims: each test reads the chart the way a reader
// does (legend, lines, table view) and finds the claim there.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { dataRows, launch, LANGS, ROOT, servedSite, WIDTHS, withPage } from "./harness.ts";
import type { Browser, Page } from "playwright";
import type { PageKind, PlotSvg, Site } from "./harness.ts";
import type { Lang } from "../site/types.ts";

let browser: Browser;
let site: Site;
before(async () => { [browser, site] = await Promise.all([launch(), servedSite()]); });
after(async () => { await Promise.all([browser?.close(), site?.close()]); });

/** The chart's table view as { columns, rows: { year: [numbers…] } }. */
async function table(page: Page, lang: Lang) {
  await page.locator("figure [data-action=table]").click();
  const cells = await page.locator("figure .table-view tr").evaluateAll((trs) => trs.map((tr) => Array.from((tr as HTMLTableRowElement).cells, (c) => (c.textContent ?? "").trim())));
  const num = (s: string) => Number((lang === "de" ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "")).replace("−", "-"));
  const [columns, ...body] = cells;
  return { columns, rows: Object.fromEntries(body.map(([year, ...vals]) => [year, vals.map(num)])) };
}

const pages = (fn: (page: PageKind) => void) => {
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
          const svg = el as PlotSvg;
          const x = svg.scale("x").apply(2010);
          const y = svg.scale("y");
          const box = svg.getBoundingClientRect();
          const bandAt = (py: number) => document.elementsFromPoint(box.left + x, box.top + py).some((el) => el.closest('g[aria-label="area"]'));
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
        const x = await svg.evaluate((el) => (el as PlotSvg).scale("x").apply(2010));
        await svg.hover({ position: { x, y: 60 } });
        const tip = await page.locator("figure .tooltip").innerText();
        assert.match(tip, /2010/);
        const row = page.locator("figure .tooltip .tip-row", { hasText: BAND[lang] });
        assert.equal(await row.count(), 1, `the tooltip has a ${BAND[lang]} row`);
        const shown = (await row.locator(".tip-val").innerText()).replace(/\s*t CO₂$/, "");
        assert.equal(Number(lang === "de" ? shown.replace(",", ".") : shown), gap, "the tooltip shows the table's 2010 value");
      })));
});

describe("unemployment: the national and the Länder chart", () => {
  // une_rt_a (national) holds Eurostat's revised figures for Germany, which start in
  // 2009; lfst_r_lfu3rt (Länder) is computed from the unrevised survey microdata and
  // goes back further. Each page says so, and links to the other.
  const LINKS = { unemployment: "unemployment-laender", "unemployment-laender": "unemployment" };
  for (const [from, to] of Object.entries(LINKS)) {
    pages(({ name, width, lang }) =>
      test(`the ${from} chart links to the ${to} chart (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/${from}/`, width, async (page) => {
          const hrefs = await page.locator("figure .see-also a").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
          assert.ok(hrefs.some((h) => h.endsWith(`/chart/${to}/`)), `a link to ${to} among ${JSON.stringify(hrefs)}`);
        })));
  }

  // The unrevised series for Germany, from the Länder chart's data.
  const unrevised = fs.readFileSync(path.join(ROOT, "data", "unemployment-laender.csv"), "utf8").trim().split(/\r?\n/).slice(1)
    .map((line) => line.split(",")).filter(([, geo]) => geo === "DE").map(([year, , , value]) => ({ year: Number(year), value: Number(value) }));
  const peak = unrevised.reduce((a, b) => (b.value > a.value ? b : a));
  const revisedFrom = Math.min(...dataRows("unemployment").map((r) => r.year));
  const SAYS = {
    de: [`Reihe beginnt ${revisedFrom}`, `${String(peak.value).replace(".", ",")} % im Jahr ${peak.year}`],
    en: [`series starts in ${revisedFrom}`, `${peak.value} % in ${peak.year}`],
  };
  for (const lang of LANGS) {
    test(`the national chart says where its series starts and names the unrevised peak (${lang})`, () =>
      withPage(browser, `${site.url}${lang}/chart/unemployment/`, WIDTHS.desktop, async (page) => {
        const subtitle = await page.locator("figure .subtitle").innerText();
        for (const text of SAYS[lang]) assert.ok(subtitle.includes(text), `"${text}" in "${subtitle}"`);
      }));

    test(`the Länder chart says its Germany figures differ from the national chart for ${revisedFrom}–2020 (${lang})`, () =>
      withPage(browser, `${site.url}${lang}/chart/unemployment-laender/`, WIDTHS.desktop, async (page) => {
        assert.match(await page.locator("figure .subtitle").innerText(), new RegExp(`${revisedFrom}–2020`));
      }));
  }

  test("from 2021 on, both charts have the same rate for Germany", () => {
    const national = new Map(dataRows("unemployment").map((r) => [r.year, r.value]));
    for (const { year, value } of unrevised.filter((r) => r.year >= 2021)) assert.equal(value, national.get(year), `${year}`);
  });
});

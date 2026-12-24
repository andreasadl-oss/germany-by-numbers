// A chart shows what its title claims: each test reads the chart the way a reader
// does (legend, lines, table view) and finds the claim there.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { dataRows, definitions, found, launch, LANGS, ROOT, scaleDomain, servedSite, WIDTHS, withPage } from "./harness.ts";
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
  // Note rows and the note numbers after a year are left out: they aren't data.
  const cells = await page.locator("figure .table-view tr:not(.note-row)").evaluateAll((trs) => trs.map((tr) => Array.from((tr as HTMLTableRowElement).cells, (c) => {
    const copy = c.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(".note-ref").forEach((ref) => ref.remove());
    return (copy.textContent ?? "").trim();
  })));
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
  // une_rt_a holds Eurostat's revised figures for Germany, which start in 2009;
  // lfst_r_lfu3rt (Länder) is computed from the unrevised survey microdata and goes
  // back to 1999. The national chart draws both; each page links to the other.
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
  const revisedFrom = Math.min(...dataRows("unemployment").filter((r) => r.series === "T").map((r) => r.year));
  const LINES = { de: ["Revidiert", "Unrevidiert"], en: ["Revised", "Unrevised"] };

  pages(({ name, width, lang }) =>
    test(`the national chart draws revised and unrevised lines, and its table bears out the title (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/unemployment/`, width, async (page) => {
        assert.deepEqual(await page.locator("figure .legend .item").allTextContents(), LINES[lang]);
        assert.equal(await page.locator('figure .plot svg g[aria-label="line"] path').count(), 2, "two lines");
        const { columns, rows } = await table(page, lang);
        assert.deepEqual(columns.slice(1), LINES[lang]);
        // A year's rate: the revised one where there is one, else the unrevised one.
        const rate = (y: string) => { const [rev, unrev] = rows[y]; return Number.isNaN(rev) ? unrev : rev; };
        const years = Object.keys(rows).sort();
        const peak = years.reduce((a, b) => (rate(b) > rate(a) ? b : a));
        const latest = years[years.length - 1];
        // The title: "has more than halved since its 2005 peak, but has risen again since 2019".
        assert.equal(peak, "2005", "the peak year");
        assert.ok(rate(latest) < rate(peak) / 2, `${latest} (${rate(latest)}) is less than half of ${peak} (${rate(peak)})`);
        assert.ok(rate(latest) > rate("2019"), `${latest} (${rate(latest)}) is above 2019 (${rate("2019")})`);
        // The unrevised line carries on only while the two datasets differ.
        assert.ok(Number.isNaN(rows["2021"][1]), "no unrevised value from 2021 on");
      })));

  for (const lang of LANGS) {
    test(`the national chart says which years Eurostat revised (${lang})`, () =>
      withPage(browser, `${site.url}${lang}/chart/unemployment/`, WIDTHS.desktop, async (page) => {
        assert.match(await page.locator("figure .subtitle").innerText(), new RegExp(`${revisedFrom}–2020`));
      }));

    test(`the Länder chart says its Germany figures differ from the national chart for ${revisedFrom}–2020 (${lang})`, () =>
      withPage(browser, `${site.url}${lang}/chart/unemployment-laender/`, WIDTHS.desktop, async (page) => {
        assert.match(await page.locator("figure .subtitle").innerText(), new RegExp(`${revisedFrom}–2020`));
      }));
  }

  test("the national chart's unrevised line is the Länder chart's Germany series", () => {
    const national = new Map(dataRows("unemployment").filter((r) => r.series === "T_UNREVISED").map((r) => [r.year, r.value]));
    for (const { year, value } of unrevised.filter((r) => r.year <= 2020)) assert.equal(national.get(year), value, `${year}`);
  });

  test("from 2021 on, both charts have the same rate for Germany", () => {
    const national = new Map(dataRows("unemployment").filter((r) => r.series === "T").map((r) => [r.year, r.value]));
    for (const { year, value } of unrevised.filter((r) => r.year >= 2021)) assert.equal(value, national.get(year), `${year}`);
  });
});

// OWID's *_share_energy series use the substitution method, which counts electricity
// from renewables and nuclear as the fossil fuel it replaces. German energy balances
// give a lower renewables share, so the chart has to say which method it uses (#24).
describe("primary energy by source names its accounting method", () => {
  const METHOD = { de: /Substitutionsmethode/, en: /substitution method/ };
  for (const lang of LANGS) {
    for (const [where, pagePath] of [["chart page", `chart/primary-energy-mix/`], ["Energy & climate topic page", `energy/`]]) {
      test(`the subtitle on the ${where} names the substitution method (${lang})`, () =>
        withPage(browser, `${site.url}${lang}/${pagePath}`, WIDTHS.phone, async (page) => {
          assert.match(await page.locator("figure#primary-energy-mix .subtitle").innerText(), METHOD[lang]);
        }));
    }
  }
});

// Read from the definitions and data, without a browser (#89).
describe("recorded crime counts the same offences in every year", () => {
  const crime = () => found(definitions().find((ind) => ind.id === "recorded-crime"), "recorded-crime");

  // Eurostat's metadata (crim_sims) defines Germany's ICCS0502 as PKS key 3***00,
  // theft without aggravating circumstances: 1.31 million cases in 2009. Its 2008
  // figure, 2.05 million, doesn't fit that definition, and Eurostat gives no reason.
  test("the chart starts in 2009, the first year Eurostat's theft figure fits its definition", () => {
    assert.equal(Math.min(...dataRows("recorded-crime").map((r) => r.year)), 2009);
    assert.equal(crime().fetch?.from_year, 2009);
  });

  // ICCS0501 for Germany is all theft under aggravating circumstances from premises
  // (banks, offices, shops, cellars, dwellings…), not only home burglary.
  test("burglary is labelled as burglary of any premises in both languages, not home burglary", () => {
    assert.deepEqual(crime().series.ICCS0501, { de: "Einbruch", en: "Burglary" });
  });
});

// Read from the definitions and data, without a browser (#55).
describe("killed by a partner or family member: most are women", () => {
  const killed = () => found(definitions().find((ind) => ind.id === "homicide-partner-family"), "homicide-partner-family");

  test("the title's claim holds in every year from 2015 on: women are the majority", () => {
    assert.match(killed().title.en, /^Most people killed .* are women$/);
    assert.match(killed().title.de, /^Die meisten .* sind Frauen$/);
    const rows = dataRows("homicide-partner-family");
    const years = [...new Set(rows.map((r) => r.year))].sort();
    assert.equal(years[0], 2015);
    for (const year of years) {
      const count = (series: string) => found(rows.find((r) => r.year === year && r.series === series), `${series} ${year}`).value;
      assert.ok(count("F") > count("M"), `${year}: ${count("F")} women, ${count("M")} men`);
    }
  });

  // Eurostat's rates in crim_hom_vrel are the same for women and men in 2017-2019,
  // although the counts differ: 231 women and 105 men in 2017.
  test("the chart shows counts, not Eurostat's rates", () => {
    for (const r of dataRows("homicide-partner-family")) {
      assert.ok(Number.isInteger(r.value) && r.value > 0, `${r.year} ${r.series}: ${r.value} is not a number of people`);
    }
  });

  // Eurostat's metadata (crim_sims, 15.1) says it of Germany's intentional homicide
  // figures as a whole, not of this dataset, so the subtitle does too.
  test("the subtitle says that attempts aren't counted, and names Eurostat for it", () => {
    assert.match(killed().subtitle.en, /According to Eurostat, .*completed.*not attempts/);
    assert.match(killed().subtitle.de, /Laut Eurostat .*vollendete.*keine Versuche/);
  });
});

// Read from the definitions and data, without a browser (#89).
describe("greenhouse gases by sector: the fall since 1990", () => {
  const ghg = () => found(definitions().find((ind) => ind.id === "ghg-by-sector"), "ghg-by-sector");

  test("the data starts in 1990, the base year of the CO₂ charts and of Germany's climate targets", () => {
    assert.equal(Math.min(...dataRows("ghg-by-sector").map((r) => r.year)), 1990);
  });

  // The title says "more than N %": the fall from 1990 to the latest year is at least N % and under N + 5 %.
  test("the title's year and percentage match the data", () => {
    const rows = dataRows("ghg-by-sector");
    const total = (year: number) => rows.filter((r) => r.year === year).reduce((sum, r) => sum + r.value, 0);
    const latest = Math.max(...rows.map((r) => r.year));
    const fall = (1 - total(latest) / total(1990)) * 100;
    const { de, en } = ghg().title;
    const enMatch = found(en.match(/by more than (\d+)% since (\d{4})/), "the English title's claim");
    const deMatch = found(de.match(/seit (\d{4}) um mehr als (\d+) %/), "the German title's claim");
    assert.equal(enMatch[2], "1990");
    assert.equal(deMatch[1], "1990");
    assert.equal(enMatch[1], deMatch[2], "both titles give the same percentage");
    const claimed = Number(enMatch[1]);
    assert.ok(fall >= claimed && fall < claimed + 5, `emissions fell ${fall.toFixed(1)} % from 1990 to ${latest}; the title says more than ${claimed} %`);
  });
});

describe("early school leavers: Germany and the EU-27", () => {
  const ID = "early-school-leavers";
  const LINES = { de: ["Deutschland", "EU-27"], en: ["Germany", "EU-27"] };
  pages(({ name, width, lang }) =>
    test(`legend, lines, tooltip and table show Germany first and the EU-27 (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/${ID}/`, width, async (page) => {
        assert.deepEqual(await page.locator("figure .legend .item").allTextContents(), LINES[lang]);
        assert.equal(await page.locator('figure .plot svg g[aria-label="line"] path').count(), 2, "two lines");
        const { columns, rows } = await table(page, lang);
        assert.deepEqual(columns.slice(1), LINES[lang]);
        // The EU-27 starts in 2002, the first year Eurostat publishes; Germany keeps its earlier years.
        assert.ok(rows["2001"][0] > 0 && Number.isNaN(rows["2001"][1]), `2001 has only Germany (${rows["2001"]})`);
        assert.deepEqual(rows["2002"], [12.5, 16.9]);
        await page.locator("figure [data-action=table]").click(); // back to the chart
        const svg = page.locator("figure .plot svg").first();
        const x = await svg.evaluate((el) => (el as PlotSvg).scale("x").apply(2019));
        await svg.hover({ position: { x, y: 60 } });
        const tip = page.locator("figure .tooltip");
        assert.match(await tip.innerText(), /2019/);
        for (const [i, line] of LINES[lang].entries()) {
          const shown = await tip.locator(".tip-row", { hasText: line }).locator(".tip-val").innerText();
          assert.equal(Number(shown.replace(/\s*%$/, "").replace(",", ".")), rows["2019"][i], `${line} in the tooltip`);
        }
      })));

  test("the CSV download names the EU-27 in both its geo and its series", () =>
    withPage(browser, `${site.url}en/chart/${ID}/`, WIDTHS.desktop, async (page) => {
      const href = found(await page.locator("figure a[download]", { hasText: "CSV" }).getAttribute("href"), "the CSV link");
      const csv = await (await fetch(new URL(href, page.url()))).text();
      const kinds = new Set(csv.trim().split(/\r?\n/).slice(1).map((line) => line.split(",").slice(1, 3).join(" ")));
      assert.deepEqual([...kinds], ["DE T", "EU27_2020 EU27"]);
    }));

  // Title: above the EU average since 2019. Subtitle: below it from 2002 to 2018.
  test("the title and subtitle match the data in every year", () => {
    const { title, subtitle } = found(definitions().find((ind) => ind.id === ID), ID);
    assert.match(title.de, /^Seit 2019 .* über dem EU-Durchschnitt$/);
    assert.match(title.en, /^Since 2019, .* above the EU average$/);
    assert.match(subtitle.de, /Von 2002 bis 2018 lag Deutschland unter der EU-27, seither darüber/);
    assert.match(subtitle.en, /From 2002 to 2018 Germany was below the EU-27; since then it has been above/);
    const rows = dataRows(ID);
    const germany = new Map(rows.filter((r) => r.series === "T").map((r) => [r.year, r.value]));
    const eu = rows.filter((r) => r.series === "EU27");
    assert.equal(Math.min(...eu.map((r) => r.year)), 2002);
    for (const { year, value } of eu) {
      const de = found(germany.get(year), `Germany in ${year}`);
      assert.ok(year >= 2019 ? de > value : de < value, `${year}: Germany ${de}, EU-27 ${value}`);
    }
  });
});

describe("tertiary attainment: Germany and the EU-27, women and men", () => {
  const EU = "tertiary-attainment";
  const SEX = "tertiary-attainment-by-sex";
  const LINES: Record<string, Record<Lang, string[]>> = {
    [EU]: { de: ["Deutschland", "EU-27"], en: ["Germany", "EU-27"] },
    [SEX]: { de: ["Frauen", "Männer"], en: ["Women", "Men"] },
  };
  // Eurostat, edat_lfse_03, as given in the ticket (#53) and read from its API.
  const VALUES: Record<string, Record<string, number[]>> = {
    [EU]: { 2002: [21, 23.1], 2015: [29.6, 36.5], 2025: [40.9, 44.8] },
    [SEX]: { 2005: [22.1, 22.8], 2006: [22.3, 21.6], 2015: [30.6, 28.6], 2025: [44.1, 38] },
  };
  const definition = (id: string) => found(definitions().find((ind) => ind.id === id), id);
  /** Two series side by side, for every year that has both. */
  const pairs = (id: string, first: string, second: string) => {
    const rows = dataRows(id);
    const value = (year: number, series: string) => rows.find((r) => r.year === year && r.series === series)?.value;
    return Array.from(new Set(rows.map((r) => r.year))).sort((a, b) => a - b)
      .flatMap((year) => {
        const [a, b] = [value(year, first), value(year, second)];
        return a === undefined || b === undefined ? [] : [{ year, a, b }];
      });
  };

  for (const [id, other] of [[EU, SEX], [SEX, EU]]) {
    pages(({ name, width, lang }) =>
      test(`${id} shows both lines and links to ${other} (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/${id}/`, width, async (page) => {
          assert.deepEqual(await page.locator("figure .legend .item").allTextContents(), LINES[id][lang]);
          assert.equal(await page.locator('figure .plot svg g[aria-label="line"] path').count(), 2, "two lines");
          const links = await page.locator("figure .see-also a").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
          assert.equal(links.length, 1, "one link to a related chart");
          assert.ok(links[0].endsWith(`/chart/${other}/`), links[0]);
          const { columns, rows } = await table(page, lang);
          assert.deepEqual(columns.slice(1), LINES[id][lang]);
          for (const [year, values] of Object.entries(VALUES[id])) assert.deepEqual(rows[year], values, year);
        })));
  }

  test("the chart by sex comes directly after the chart with the EU-27", () => {
    const ids = definitions().map((ind) => ind.id);
    assert.equal(ids[ids.indexOf(EU) + 1], SEX);
  });

  test("the title: Germany has been below the EU average in every year since 2002", () => {
    const { de, en } = definition(EU).title;
    assert.match(de, /^Seit 2002 .* jedes Jahr unter dem EU-Durchschnitt$/);
    assert.match(en, /^Since 2002, .* below the EU average every year$/);
    const years = pairs(EU, "ED5-8", "EU27");
    const latest = Math.max(...dataRows(EU).map((r) => r.year));
    assert.deepEqual(years.map(({ year }) => year), Array.from({ length: latest - 2001 }, (_, i) => 2002 + i), "both lines in every year since 2002");
    for (const { year, a, b } of years) assert.ok(a < b, `${year}: Germany ${a}, EU-27 ${b}`);
  });

  // The UNESCO/OECD/Eurostat manual on education statistics counts dual-system
  // apprenticeships as upper secondary (ISCED 3); Eurostat's tertiary is ISCED 5-8.
  test("the subtitle says that dual vocational training isn't tertiary, so the gap doesn't mean less training", () => {
    const { de, en } = definition(EU).subtitle;
    assert.match(de, /duale Berufsausbildung zählt nicht als tertiär.*bedeutet .* nicht, .*weniger/);
    assert.match(en, /dual vocational training \(Ausbildung\) doesn't count as tertiary.*doesn't mean .*less/);
  });

  test("the title and subtitle by sex: women ahead in every year since 2006, men in every year before", () => {
    const { title, subtitle } = definition(SEX);
    assert.match(title.de, /^Seit 2006 haben junge Frauen .* häufiger .* als junge Männer$/);
    assert.match(title.en, /^Since 2006, young women .* more likely than young men/);
    assert.match(subtitle.de, /Bis 2005 lagen die Männer vorn/);
    assert.match(subtitle.en, /Until 2005, men were ahead/);
    const years = pairs(SEX, "F", "M");
    assert.equal(years.length, new Set(dataRows(SEX).map((r) => r.year)).size, "women and men in every year");
    assert.equal(years[0].year, 1992);
    for (const { year, a, b } of years) assert.ok(year >= 2006 ? a > b : a < b, `${year}: women ${a}, men ${b}`);
  });
});

describe("Bundestag turnout: East and West", () => {
  const LINES = { de: ["Deutschland", "West", "Ost"], en: ["Germany", "West", "East"] };
  const turnout = () => found(definitions().find((ind) => ind.id === "bundestag-turnout"), "bundestag-turnout");
  /** The gap between West and East at each election, in percentage points, oldest first. */
  const gaps = () => {
    const rows = dataRows("bundestag-turnout");
    const value = (year: number, series: string) => found(rows.find((r) => r.year === year && r.series === series), `${series} ${year}`).value;
    return Array.from(new Set(rows.map((r) => r.year))).sort((a, b) => a - b).map((year) => ({ year, gap: value(year, "west") - value(year, "east") }));
  };

  pages(({ name, width, lang }) =>
    test(`the chart shows Germany, West and East at every election, from zero, and says Berlin is in neither group (${lang}, ${name})`, () =>
      withPage(browser, `${site.url}${lang}/chart/bundestag-turnout/`, width, async (page) => {
        assert.deepEqual(await page.locator("figure .legend .item").allTextContents(), LINES[lang]);
        assert.equal((await scaleDomain(page, "y"))[0], 0, "the axis starts at zero");
        assert.match(await page.locator("figure .subtitle").innerText(), { de: /Berlin.*zu keiner der beiden Gruppen/, en: /Berlin.*in neither group/ }[lang]);
        const { columns, rows } = await table(page, lang);
        assert.deepEqual(columns.slice(1), LINES[lang]);
        for (const year of [1990, 1994, 1998, 2002, 2005, 2009, 2013, 2017, 2021, 2025]) {
          assert.ok(rows[year]?.length === 3 && rows[year].every((v) => v > 0), `three values in ${year}: ${rows[year]}`);
        }
        // Voters / electorate in the Bundeswahlleiterin's results, from the ticket (#51).
        const expected = { 1990: [77.8, 78.4, 74.4], 1994: [79.0, 80.6, 72.2], 2009: [70.8, 72.2, 64.3], 2017: [76.2, 76.9, 73.0], 2021: [76.4, 77.2, 73.8], 2025: [82.5, 83.1, 80.3] };
        for (const [year, values] of Object.entries(expected)) assert.deepEqual(rows[year], values, year);
      })));

  test("the title: turnout is lower in the East at every election, and the gap has shrunk at each one since 2009", () => {
    const { de, en } = turnout().title;
    assert.match(de, /bei jeder Bundestagswahl/);
    assert.match(en, /at every Bundestag election/);
    assert.match(de, /seit 2009/);
    assert.match(en, /since 2009/);
    for (const { year, gap } of gaps()) assert.ok(gap > 0, `${year}: the East is ${gap.toFixed(1)} points below the West`);
    const since = gaps().filter(({ year }) => year >= 2009);
    assert.equal(since[0].year, 2009);
    since.slice(1).forEach(({ year, gap }, i) => assert.ok(gap < since[i].gap, `${year}: ${gap.toFixed(1)} points, down from ${since[i].gap.toFixed(1)}`));
  });

  test("the subtitle gives the gap in 2009 and at the latest election", () => {
    const { de, en } = turnout().subtitle;
    const latest = gaps()[gaps().length - 1];
    const [first, last] = [found(gaps().find(({ year }) => year === 2009), "2009"), latest].map(({ gap }) => gap.toFixed(1));
    assert.ok(en.includes(`${first} percentage points in 2009 and ${last} in ${latest.year}`), en);
    assert.ok(de.includes(`2009 noch ${first.replace(".", ",")} Prozentpunkte, ${latest.year} waren es ${last.replace(".", ",")}.`), de);
  });
});

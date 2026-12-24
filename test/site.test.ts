import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { buildSite, definitions, fixture, found, hasData, latestYear, launch, LANGS, servedSite, WIDTHS, withPage } from "./harness.ts";
import type { Browser, Page } from "playwright";
import type { Site } from "./harness.ts";

// Literal reader-facing wording, so a test fails if the heading quietly returns.
const COMING_SOON = { de: "In Vorbereitung", en: "Coming soon" };
const PLANNED = { de: "Ein geplanter Testindikator", en: "A planned test indicator" };
const PLANNED_SOURCE = { de: "Planungsamt", en: "Planning Office" };
const LATEST_DATA = { de: "neueste Daten:", en: "latest data:" };
const RETRIEVED = { de: "Daten abgerufen", en: "Data retrieved" };
const LATEST_DATA_HEADING = { de: "Neueste Daten", en: "Latest data" };
const READY = { de: "Ein Testindikator mit Daten", en: "A test indicator with data" };

/** The Sources page's table as { header: cell text } per row. */
const sourcesTable = (page: Page) =>
  page.locator("main table").evaluate((table) => {
    const heads = [...table.querySelectorAll("thead th")].map((th) => (th as HTMLElement).innerText.trim());
    return [...table.querySelectorAll("tbody tr")].map((tr) =>
      Object.fromEntries([...tr.querySelectorAll("td")].map((td, i) => [heads[i], (td as HTMLElement).innerText.trim()])));
  });

let browser: Browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

describe("the build checks every max_lag_years", () => {
  test("anything but a whole number of at least 0 stops the build, naming each indicator and value", async () => {
    await assert.rejects(buildSite(fixture("max-lag-invalid")), (e: Error) => {
      assert.match(e.message, /"negative-lag".*-1/);
      assert.match(e.message, /"fractional-lag".*1\.5/);
      assert.match(e.message, /"text-lag".*"3"/);
      assert.doesNotMatch(e.message, /zero-lag/);
      return true;
    });
  });
});

describe("the build checks every max_jump_percent", () => {
  test("anything but a positive number stops the build, naming each indicator and value", async () => {
    await assert.rejects(buildSite(fixture("max-jump-invalid")), (e: Error) => {
      assert.match(e.message, /"negative-jump".*-50/);
      assert.match(e.message, /"zero-jump".*0/);
      assert.match(e.message, /"text-jump".*"80"/);
      assert.doesNotMatch(e.message, /fractional-jump/);
      return true;
    });
  });
});

describe("the build checks every link to a related chart", () => {
  test("a see_also naming an indicator that doesn't exist stops the build, naming both", async () => {
    await assert.rejects(buildSite(fixture("see-also-unknown")), /see-also-unknown.*no-such-indicator/s);
  });

  test("a see_also naming an indicator that has no data yet stops the build, naming both", async () => {
    await assert.rejects(buildSite(fixture("see-also-unknown")), /see-also-unknown.*"planned-without-data"/s);
  });
});

describe("the build checks every band", () => {
  test("a band between series the indicator doesn't have stops the build, naming the indicator and the series", async () => {
    await assert.rejects(buildSite(fixture("band-unknown-series")), /band-unknown-series.*"Z"/s);
  });

  test("a band on a chart other than a line, or without a label in each language, stops the build", async () => {
    await assert.rejects(buildSite(fixture("band-unknown-series")), /band-on-bars.*bar-time.*band-on-bars.*label\.en/s);
  });
});

describe("a site built from a fixture", () => {
  let site: Site;
  before(async () => { site = await servedSite(fixture("planned")); });
  after(async () => { await site?.close(); });

  for (const [name, width] of Object.entries(WIDTHS)) {
    test(`serves the fixture topic with its chart drawn (${name})`, () =>
      withPage(browser, `${site.url}en/fixture-topic/`, width, async (page) => {
        assert.equal(await page.locator("h1").innerText(), "Test topic");
        const chart = page.locator("figure", { hasText: "A test indicator with data" });
        assert.ok(await chart.locator("svg text", { hasText: "2002" }).count(), "x axis shows fixture years");
        assert.match(await chart.innerText(), /2001-02-03/, "shows the retrieval date from the fixture's status file");
      }));

    for (const lang of LANGS) {
      // fixture-ready's data runs from 2000 to 2004.
      for (const [what, url] of [["topic page", `${lang}/fixture-topic/`], ["single-indicator page", `${lang}/chart/fixture-ready/`]]) {
        test(`the ${what}'s card shows the newest year in the fixture's data next to "Data retrieved" (${lang}, ${name})`, () =>
          withPage(browser, `${site.url}${url}`, width, async (page) => {
            const source = await page.locator("figure[data-chart='fixture-ready'] .source").innerText();
            assert.ok(source.includes(`${LATEST_DATA[lang]} 2004`), `"${source}" says "${LATEST_DATA[lang]} 2004"`);
          }));
      }
    }

    for (const lang of LANGS) {
      test(`topic page shows only indicators with data, no "Coming soon" (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/fixture-topic/`, width, async (page) => {
          const text = await page.locator("main").innerText();
          assert.ok(!text.includes(COMING_SOON[lang]), `no "${COMING_SOON[lang]}" section`);
          assert.ok(!text.includes(PLANNED[lang]), "planned indicator is not listed");
        }));

      test(`Sources page lists the planned indicator with its source (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/sources/`, width, async (page) => {
          const row = page.locator("tr", { hasText: PLANNED[lang] });
          assert.equal(await row.count(), 1, "planned indicator has a row");
          assert.match(await row.innerText(), new RegExp(PLANNED_SOURCE[lang]));
          assert.match(await row.innerText(), new RegExp(COMING_SOON[lang]), "row shows its status");
        }));

      // fixture-ready's data runs from 2000 to 2004; the planned indicator has none.
      test(`Sources page shows each indicator's latest data year, and none for a planned one (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/sources/`, width, async (page) => {
          const rows = await sourcesTable(page);
          const row = (title: string) => found(rows.find((r) => Object.values(r).includes(title)), `row "${title}"`);
          assert.equal(row(READY[lang])[LATEST_DATA_HEADING[lang]], "2004");
          assert.equal(row(PLANNED[lang])[LATEST_DATA_HEADING[lang]], "");
        }));
    }
  }
});

describe("the real site", () => {
  let site: Site;
  before(async () => { site = await servedSite(); });
  after(async () => { await site?.close(); });

  for (const [name, width] of Object.entries(WIDTHS)) {
    for (const lang of LANGS) {
      test(`no topic page has a "Coming soon" section (${lang}, ${name})`, async () => {
        const topics = await withPage(browser, `${site.url}${lang}/`, width, (home) =>
          home.locator("#topics a").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href))
        );
        assert.ok(topics.length > 0, "home page links to the topics");
        for (const url of topics) {
          await withPage(browser, url, width, async (page) => {
            const text = await page.locator("main").innerText();
            assert.ok(!text.includes(COMING_SOON[lang]), `${url} has no "${COMING_SOON[lang]}" section`);
          });
        }
      });
    }
  }

  // Asserted against each indicator's data file, not a year written here, so it survives a refresh.
  const withData = definitions().filter((ind) => hasData(ind.id));

  for (const lang of LANGS) {
    // "Data retrieved 2026-01-02 · latest data: 2024": the year right after the retrieval date.
    const latest = new RegExp(`${RETRIEVED[lang]} \\S+ · ${LATEST_DATA[lang]} (\\d{4})`);
    const checkCards = async (page: Page, url: string) => {
      const cards = await page.locator("figure[data-chart]").evaluateAll((figures) =>
        figures.map((f) => [f.getAttribute("data-chart")!, f.querySelector<HTMLElement>(".source")?.innerText ?? ""]));
      assert.ok(cards.length > 0, `${url} has indicator cards`);
      for (const [id, source] of cards) {
        assert.equal(Number(source.match(latest)?.[1]), latestYear(id), `${url}: card "${id}" shows its newest data year after "${RETRIEVED[lang]}": "${source}"`);
      }
    };

    test(`every indicator card on the home and topic pages shows its latest data year (${lang})`, async () => {
      const topics = await withPage(browser, `${site.url}${lang}/`, WIDTHS.desktop, async (home) => {
        await checkCards(home, home.url());
        return home.locator("#topics a").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
      });
      for (const url of topics) await withPage(browser, url, WIDTHS.desktop, (page) => checkCards(page, url));
    });

    test(`the Sources page shows every indicator's latest data year (${lang})`, () =>
      withPage(browser, `${site.url}${lang}/sources/`, WIDTHS.desktop, async (page) => {
        const rows = await sourcesTable(page);
        for (const ind of withData) {
          const row = found(rows.find((r) => Object.values(r).includes(ind.title[lang])), `row "${ind.title[lang]}"`);
          assert.equal(Number(row[LATEST_DATA_HEADING[lang]]), latestYear(ind.id), `"${ind.id}" shows its newest data year`);
        }
      }));

    test(`every single-indicator page shows its latest data year (${lang})`, async () => {
      assert.ok(withData.length > 0, "the real site has indicators with data");
      for (const ind of withData) {
        const url = `${site.url}${lang}/chart/${ind.id}/`;
        await withPage(browser, url, WIDTHS.desktop, (page) => checkCards(page, url));
      }
    });
  }
});

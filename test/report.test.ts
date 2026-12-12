// "Report a problem" (#41): every indicator card and single-indicator page links to
// GitHub's new-issue page with the data-report form, the indicator, the page and the
// reader's language filled in.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fixture, found, launch, LANGS, ROOT, servedSite, WIDTHS, withPage } from "./harness.ts";
import type { Browser, Page } from "playwright";
import type { Site } from "./harness.ts";
import type { Lang } from "../site/types.ts";

// Literal reader-facing wording and the repository's new-issue page, so a test fails if either drifts.
const REPORT = { de: "Fehler melden", en: "Report a problem" };
const NEW_ISSUE = "https://github.com/andreasadl-oss/germany-by-numbers/issues/new";

let browser: Browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

/** Each chart on the page with its "report" link's URL, or null where the link is missing. */
const reportLinks = (page: Page, lang: Lang) =>
  page.locator("figure[data-chart]").evaluateAll((figs, text) =>
    figs.map((fig) => {
      const a = Array.from(fig.querySelectorAll("a")).find((el) => el.textContent?.trim() === text);
      return { id: fig.getAttribute("data-chart") ?? "", href: a ? a.href : null };
    }), REPORT[lang]);

describe("a report link on every chart of a fixture site", () => {
  let site: Site;
  before(async () => { site = await servedSite(fixture("planned")); });
  after(async () => { await site?.close(); });

  for (const lang of LANGS) {
    for (const where of ["fixture-topic/", "chart/fixture-ready/"]) {
      test(`${where} links to the data-report form for its indicator (${lang})`, () =>
        withPage(browser, `${site.url}${lang}/${where}`, WIDTHS.desktop, async (page) => {
          const links = await reportLinks(page, lang);
          assert.deepEqual(links.map((l) => l.id), ["fixture-ready"]);
          const url = new URL(found(links[0].href, `"${REPORT[lang]}" link`));
          assert.equal(`${url.origin}${url.pathname}`, NEW_ISSUE);
          assert.equal(url.searchParams.get("template"), "data-report.yml");
          assert.equal(url.searchParams.get("indicator"), "fixture-ready");
          assert.equal(url.searchParams.get("language"), lang === "de" ? "Deutsch" : "English");
          assert.equal(url.searchParams.get("page"), `${site.url}${lang}/${where}#fixture-ready`);
        }));
    }
  }
});

describe("the real site", () => {
  let site: Site;
  before(async () => { site = await servedSite(); });
  after(async () => { await site?.close(); });

  for (const lang of LANGS) {
    test(`every chart on the home, topic and single-indicator pages has a "${REPORT[lang]}" link (${lang})`, async () => {
      const urls = await withPage(browser, `${site.url}${lang}/sources/`, WIDTHS.desktop, (sources) =>
        sources.locator("main a[href*='/chart/']").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href)));
      const topics = await withPage(browser, `${site.url}${lang}/`, WIDTHS.desktop, (home) =>
        home.locator("#topics a").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href)));
      assert.ok(urls.length > 0 && topics.length > 0, "the site links to its topics and charts");
      for (const url of [`${site.url}${lang}/`, ...topics, ...urls]) {
        await withPage(browser, url, WIDTHS.desktop, async (page) => {
          const links = await reportLinks(page, lang);
          assert.ok(links.length > 0, `${url} shows charts`);
          for (const { id, href } of links) {
            assert.ok(href, `${url}: chart "${id}" has no "${REPORT[lang]}" link`);
            assert.equal(new URL(href).searchParams.get("indicator"), id, `${url}: chart "${id}" reports itself`);
          }
        });
      }
    });
  }
});

describe("the data-report issue form", () => {
  const form = fs.readFileSync(path.join(ROOT, ".github/ISSUE_TEMPLATE/data-report.yml"), "utf8");
  /** The form's fields: { id, required }, in order. */
  const fields = form.split(/\n  - type: /).slice(1).map((f) => ({
    id: f.match(/\n    id: (\S+)/)?.[1],
    required: /\n      required: true/.test(f),
  }));

  test("labels each report data-report and needs-triage", () => {
    assert.match(form, /^labels: \[data-report, needs-triage\]$/m);
  });

  test("has a field for each value the link fills in", () => {
    for (const id of ["indicator", "page", "language"]) assert.ok(fields.some((f) => f.id === id), id);
  });

  test("asks what looks wrong and where the correct figure was seen, and optionally for a screenshot", () => {
    assert.deepEqual(
      fields.filter((f) => ["what-is-wrong", "correct-figure", "screenshot"].includes(f.id ?? "")),
      [{ id: "what-is-wrong", required: true }, { id: "correct-figure", required: true }, { id: "screenshot", required: false }]);
  });
});

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { launch, LANGS, servedSite, WIDTHS, withPage } from "./harness.mjs";

// Bar charts whose bars are the parts of one whole: a reader can check the
// title against the chart without doing arithmetic.

/** A number as a reader of that language writes it ("334.065", "19,5 %", "19.5%"). */
function readNumber(text, lang) {
  let s = text.replace(/[\s%]/g, "");
  s = lang === "de" ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  return Number(s);
}

/** The value label drawn at the end of each bar, top to bottom. */
async function barValueLabels(page) {
  return page.locator('figure[data-chart] .plot svg [aria-label="text"] text').allTextContents();
}

const pages = (fn) => {
  for (const [name, width] of Object.entries(WIDTHS)) {
    for (const lang of LANGS) fn({ name, width, lang });
  }
};

let browser;
let site;
before(async () => { [browser, site] = await Promise.all([launch(), servedSite()]); });
after(async () => { await Promise.all([browser?.close(), site?.close()]); });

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

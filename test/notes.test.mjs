import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { buildSite, dataRows, fixture, found, launch, LANGS, ROOT, servedSite, WIDTHS, withPage } from "./harness.mjs";
/** @import { Browser, Page } from "playwright" */
/** @import { Site } from "./harness.mjs" */
/** @import { Indicator, Lang, Note } from "../site/types.ts" */

/** An element's box on the page.
 *  @typedef {{ left: number, right: number, top: number, bottom: number }} Box */

/** @param {string} id */
const readNotes = (id) => /** @type {Note[]} */ (JSON.parse(fs.readFileSync(path.join(fixture(id).indicators, "fixture.json"), "utf8")).indicators[0].notes);

const NOTES_HEADING = { de: "Hinweise", en: "Notes" };
const KIND_LABEL = { break: { de: "Bruch in der Reihe", en: "Break in series" }, event: { de: "Ereignis", en: "Event" },
  data: { de: "Datenhinweis", en: "Data note" } };
// The notes of the "notes" fixture, in year order (the order the page numbers them).
const FIXTURE_NOTES = readNotes("notes")
  .sort((a, b) => a.year - b.year);

describe("the build checks every note", () => {
  test("a note missing a language stops the build, naming the indicator", async () => {
    await assert.rejects(buildSite(fixture("note-missing-language")), /note-missing-language.*\ben\b/s);
  });

  test("a note with an unknown kind stops the build, naming the indicator", async () => {
    await assert.rejects(buildSite(fixture("note-unknown-kind")), /note-unknown-kind.*revision/s);
  });

  test("a note outside the indicator's data years stops the build, naming the indicator", async () => {
    await assert.rejects(buildSite(fixture("note-year-out-of-range")), /note-year-out-of-range.*2007/s);
  });

  test("a note on a chart without a time axis stops the build, naming the indicator", async () => {
    await assert.rejects(buildSite(fixture("note-on-bar-chart")), /note-on-bar-chart.*bar-latest/s);
  });
});

/** What the chart draws for its notes: every SVG mark whose tooltip (<title>) is a
 *  note, with its shape, whether its stroke is dashed, and its box. Plus every other
 *  text in the SVG, so tests can check that note labels don't overlap them.
 *  @param {Page} page */
async function chartNotes(page) {
  return page.locator("figure[data-chart] .plot svg").first().evaluate((svg) => {
    const box = (/** @type {Element} */ el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
    const marks = Array.from(svg.querySelectorAll("title"))
      .map((t) => ({ el: /** @type {Element} */ (t.parentElement), title: t.textContent ?? "" }))
      .filter(({ el }) => el !== svg)
      .map(({ el, title }) => {
        const dash = getComputedStyle(el).strokeDasharray;
        const first = dash === "none" ? 0 : parseFloat(dash);
        // A dashed rule has long dashes, a dotted one dots of at most 2 px.
        return { title, tag: el.tagName, dashed: first > 2, dotted: first > 0 && first <= 2, box: box(el) };
      });
    const texts = Array.from(svg.querySelectorAll("text")).filter((t) => !t.querySelector("title")).map((t) => ({ text: t.textContent ?? "", box: box(t) }));
    return { marks, texts, svg: box(svg) };
  });
}

const overlaps = (/** @type {Box} */ a, /** @type {Box} */ b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const inside = (/** @type {Box} */ a, /** @type {Box} */ b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;

/** Check one single-indicator page against the notes in its definition.
 *  @param {Page} page
 *  @param {Note[]} notes
 *  @param {Lang} lang */
async function assertNotesShown(page, notes, lang) {
  // The notes list repeats every note as page text, in year order.
  const list = page.locator("figure").getByRole("region", { name: NOTES_HEADING[lang] });
  const items = await list.getByRole("listitem").allInnerTexts();
  const sorted = [...notes].sort((a, b) => a.year - b.year);
  assert.equal(items.length, sorted.length, "one list item per note");
  sorted.forEach((n, i) => {
    assert.ok(items[i].includes(n.text[lang]), `item ${i + 1} shows "${n.text[lang]}"`);
    assert.ok(items[i].includes(n.to_year ? `${n.year}–${n.to_year}` : String(n.year)), `item ${i + 1} shows its year`);
    assert.ok(items[i].includes(KIND_LABEL[n.kind][lang]), `item ${i + 1} names its kind "${KIND_LABEL[n.kind][lang]}"`);
  });

  const { marks, texts, svg } = await chartNotes(page);
  // Note numbers never run together: "6" next to "7" must not read as "67".
  const labels = marks.filter((m) => m.tag === "text");
  const AIR = 2; // px of clear space around each number
  const padded = (/** @type {Box} */ b) => ({ left: b.left - AIR, right: b.right + AIR, top: b.top, bottom: b.bottom });
  labels.forEach((a, i) => labels.slice(i + 1).forEach((b) =>
    assert.ok(!overlaps(padded(a.box), padded(b.box)), `labels "${a.title.split(".")[0]}" and "${b.title.split(".")[0]}" stay apart`)));
  sorted.forEach((n, i) => {
    // A mark's tooltip starts with its note's number, so notes that share a text stay apart.
    const own = marks.filter((m) => m.title.startsWith(`${i + 1}. `) && m.title.includes(n.text[lang]));
    const rule = own.find((m) => m.tag === "line");
    const band = own.find((m) => m.tag === "rect");
    if (n.kind === "break" && n.to_year) {
      // A break over several years: a shaded band with a dashed rule at each end.
      assert.ok(band, `"${n.text[lang]}" is a shaded band`);
      const edges = own.filter((m) => m.tag === "line" && m.dashed).map((m) => m.box.left).sort((a, b) => a - b);
      assert.equal(edges.length, 2, `"${n.text[lang]}" has a dashed rule at each end`);
      assert.ok(Math.abs(edges[0] - band.box.left) < 1 && Math.abs(edges[1] - band.box.right) < 1, `"${n.text[lang]}" has its dashed rules on the band's edges`);
    } else if (n.kind === "break") assert.ok(rule?.dashed, `"${n.text[lang]}" is a dashed rule`);
    else if (n.kind === "data") assert.ok(rule?.dotted, `"${n.text[lang]}" is a dotted rule`);
    else if (n.to_year) assert.ok(band, `"${n.text[lang]}" is a shaded band`);
    else assert.ok(rule && !rule.dashed && !rule.dotted, `"${n.text[lang]}" is a solid rule`);

    const label = own.find((m) => m.tag === "text");
    assert.ok(label, `"${n.text[lang]}" has a label on the chart`);
    assert.ok(inside(label.box, svg), `label ${i + 1} is inside the chart`);
    for (const t of texts) assert.ok(!overlaps(label.box, t.box), `label ${i + 1} does not overlap "${t.text}"`);
  });
}

/** @type {Browser} */
let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

describe("notes on a chart", () => {
  /** @type {Site} */
  let site;
  const notes = FIXTURE_NOTES;
  before(async () => { site = await servedSite(fixture("notes")); });
  after(async () => { await site?.close(); });

  for (const [name, width] of Object.entries(WIDTHS)) {
    for (const lang of LANGS) {
      test(`breaks, events and data notes are drawn differently and listed below the chart (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/fixture-notes/`, width, (page) => assertNotesShown(page, notes, lang)));

      test(`a band on a line chart spans exactly its years (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/fixture-notes/`, width, async (page) => {
          const { marks } = await chartNotes(page);
          const ruleAt = (/** @type {number} */ year) => { const n = found(notes.find((n) => n.year === year && !n.to_year), `note at ${year}`); const m = found(marks.find((m) => m.tag === "line" && m.title.includes(n.text[lang])), `rule at ${year}`); return (m.box.left + m.box.right) / 2; };
          // The single-year rules at two years give the chart's scale.
          const [a, b] = notes.filter((n) => n.kind === "break" && !n.to_year).map((n) => n.year);
          const x = (/** @type {number} */ year) => ruleAt(a) + ((year - a) * (ruleAt(b) - ruleAt(a))) / (b - a);
          const range = found(notes.find((n) => n.to_year), "a note over several years");
          const toYear = found(range.to_year, "its end year");
          const band = found(marks.find((m) => m.tag === "rect" && m.title.includes(range.text[lang])), "its band").box;
          assert.ok(Math.abs(band.left - x(range.year)) < 1, `the band starts at ${range.year}`);
          assert.ok(Math.abs(band.right - x(toYear)) < 1, `the band ends at ${range.to_year}`);
        }));
    }
  }
});

describe("a break over several years", () => {
  /** @type {Site} */
  let site;
  const notes = readNotes("notes-break-range");
  const firstYear = Number(fs.readFileSync(path.join(fixture("notes-break-range").data, "fixture-break-range.csv"), "utf8").split("\n")[1].split(",")[0]);
  before(async () => { site = await servedSite(fixture("notes-break-range")); });
  after(async () => { await site?.close(); });

  for (const [name, width] of Object.entries(WIDTHS)) {
    for (const lang of LANGS) {
      test(`is drawn as a break over its years and listed below the chart (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/fixture-break-range/`, width, (page) => assertNotesShown(page, notes, lang)));

      test(`its band covers every bar of its years in full (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/fixture-break-range/`, width, async (page) => {
          const range = found(notes.find((n) => n.to_year), "a note over several years");
          const toYear = found(range.to_year, "its end year");
          const { marks } = await chartNotes(page);
          const band = found(marks.find((m) => m.tag === "rect" && m.title.includes(range.text[lang])), "its band").box;
          // The bars: rects without a note tooltip, one per year from the first year, left to right.
          const bars = await page.locator("figure[data-chart] .plot svg").first().evaluate((svg) =>
            Array.from(svg.querySelectorAll("rect"))
              .filter((r) => !r.querySelector("title") && r.getAttribute("height") && r.getBoundingClientRect().width < 50)
              .map((r) => { const b = r.getBoundingClientRect(); return { left: b.left, right: b.right }; })
              .sort((a, b) => a.left - b.left));
          const bar = (/** @type {number} */ year) => bars[year - firstYear];
          assert.ok(band.left <= bar(range.year).left + 0.5, `the band starts before the ${range.year} bar`);
          assert.ok(band.right >= bar(toYear).right - 0.5, `the band ends after the ${range.to_year} bar`);
        }));
    }
  }
});

describe("notes on the real site", () => {
  /** @type {Site} */
  let site;
  const definitions = /** @type {(Indicator & { notes: Note[] })[]} */ (fs.readdirSync(path.join(ROOT, "indicators"))
    .flatMap((f) => JSON.parse(fs.readFileSync(path.join(ROOT, "indicators", f), "utf8")).indicators)
    .filter((ind) => ind.notes?.length));
  before(async () => { site = await servedSite(); });
  after(async () => { await site?.close(); });

  test("population has a break note at 2011", () => {
    const population = definitions.find((ind) => ind.id === "population");
    assert.ok(population?.notes.some((n) => n.year === 2011 && n.kind === "break"));
  });

  test("population has a break note at 2023 (the first value on the Census 2022 basis)", () => {
    const population = definitions.find((ind) => ind.id === "population");
    assert.ok(population?.notes.some((n) => n.year === 2023 && n.kind === "break" && /Zensus 2022/.test(n.text.de) && /Census 2022/.test(n.text.en)));
  });

  // The years at which the source flags a break in the series (Eurostat's "b" flag,
  // or the source's own footnote), each of which needs a break note there.
  /** @type {Record<string, number[]>} */
  const FLAGGED_BREAKS = {
    "poverty-risk": [2005, 2020],
    "early-school-leavers": [2003, 2005, 2008, 2010, 2012, 2014, 2020, 2021, 2024],
    "tertiary-attainment": [1996, 2005, 2010, 2012, 2014, 2020, 2021],
  };
  for (const [id, years] of Object.entries(FLAGGED_BREAKS)) {
    test(`${id} has a break note at every year its source flags a break (${years.join(", ")})`, () => {
      const ind = definitions.find((d) => d.id === id);
      for (const year of years) assert.ok(ind?.notes.some((n) => n.kind === "break" && n.year === year), `break note at ${year}`);
    });
  }

  test("net migration has a break note over 2008–2010 (population registers cleaned up)", () => {
    const migration = definitions.find((ind) => ind.id === "net-migration");
    assert.ok(migration?.notes.some((n) => n.kind === "break" && n.year === 2008 && n.to_year === 2010));
  });

  test("net migration has a break note at 2022 that names the census and Destatis' 1.46 million", () => {
    const netMigration = definitions.find((ind) => ind.id === "net-migration");
    const note = netMigration?.notes.find((n) => n.year === 2022 && n.kind === "break");
    assert.ok(note, "a break note at 2022");
    assert.match(note.text.de, /Zensus 2022/);
    assert.match(note.text.en, /Census 2022/);
    assert.match(note.text.de, /1,46 Mio/);
    assert.match(note.text.en, /1\.46 million/);
    // It says which way, and by how much, the correction moves the bar (1,462,089 − 208,899).
    assert.match(note.text.de, /um rund 1,25 Mio\. nach unten/);
    assert.match(note.text.en, /down by about 1\.25 million/);
  });

  // The 2022 note says the census correction pulls the bar down from Destatis' 1,462,089
  // by "about 1.25 million". If a refresh revises 2022 so that no longer rounds right,
  // the note is wrong: stop here.
  test("net migration's 2022 value still carries the census correction its note explains", () => {
    const row = dataRows("net-migration").find((r) => r.year === 2022 && r.series === "CNMIGRAT");
    assert.ok(row, "the data has a 2022 value");
    const gap = 1_462_089 - row.value;
    assert.ok(gap >= 1_245_000 && gap < 1_255_000, `2022 is ${row.value}, ${gap} below Destatis; if the source has revised it, update or remove the 2022 note`);
  });

  test("government revenue and spending has an event note at 1995 (the Treuhand debt takeover)", () => {
    const revenueSpending = definitions.find((ind) => ind.id === "government-revenue-expenditure");
    assert.ok(revenueSpending?.notes.some((n) => n.year === 1995 && n.kind === "event" && /Treuhand/.test(n.text.de) && /Treuhand/.test(n.text.en)));
  });

  test("tax revenue by tax marks 2004 and 2006, where GENESIS differs from Destatis's tax revenue report (#18)", () => {
    const byTax = definitions.find((ind) => ind.id === "tax-revenue-by-tax");
    for (const year of [2004, 2006]) {
      assert.ok(byTax?.notes.some((n) => n.year === year && n.kind === "data" && /Destatis/.test(n.text.de) && /Destatis/.test(n.text.en)),
        `a data note at ${year} naming Destatis's report`);
    }
  });

  for (const ind of definitions) {
    for (const [name, width] of Object.entries(WIDTHS)) {
      for (const lang of LANGS) {
        test(`${ind.id} shows its notes on the chart and in the notes list (${lang}, ${name})`, () =>
          withPage(browser, `${site.url}${lang}/chart/${ind.id}/`, width, (page) => assertNotesShown(page, ind.notes, lang)));
      }
    }
  }
});

// ---------------------------------------------------------------- notes beyond the chart
// The same notes reach the reader in the table view, the tooltip and exported images.

/** The years a note covers: one year, or every year of a range. */
const noteYears = (/** @type {Note} */ n) => Array.from({ length: (n.to_year ?? n.year) - n.year + 1 }, (_, i) => n.year + i);
const chart = (/** @type {Page} */ page) => page.locator("figure[data-chart]").first();

/** Switch a chart to its table view. Returns the column headers and the rows: each
 *  with its cell texts and whether all of its text is visible without scrolling.
 *  @param {Page} page */
async function openTable(page) {
  await chart(page).getByRole("button", { name: /^(Tabelle|Table)$/ }).click();
  const table = chart(page).getByRole("table");
  const header = (await table.getByRole("columnheader").allInnerTexts()).map((h) => h.trim());
  const rows = await table.locator("tbody tr").evaluateAll((trs) => {
    const view = /** @type {Element} */ (trs[0].closest("figure")).getBoundingClientRect();
    return trs.map((el) => {
      const tr = /** @type {HTMLTableRowElement} */ (el);
      const range = document.createRange();
      range.selectNodeContents(tr);
      const box = range.getBoundingClientRect();
      return { cells: Array.from(tr.cells, (td) => td.innerText.trim()), visible: box.left >= view.left && box.right <= view.right };
    });
  });
  return { header, rows };
}

/** Download the chart as SVG and return the file's text.
 *  @param {Page} page */
async function exportedSvg(page) {
  const [download] = await Promise.all([page.waitForEvent("download"), chart(page).getByRole("button", { name: "SVG" }).click()]);
  return fs.readFileSync(await download.path(), "utf8");
}

/** Hover the chart at page position x (halfway down) and return the tooltip's text.
 *  Fails if the tooltip sticks out of the chart.
 *  @param {Page} page
 *  @param {number} x */
async function hoverTooltip(page, x) {
  const box = found(await chart(page).locator(".plot svg").first().boundingBox(), "the chart's box");
  await page.mouse.move(x, box.y + box.height / 2);
  const tip = chart(page).getByRole("tooltip");
  await tip.waitFor({ state: "visible" });
  const tipBox = found(await tip.boundingBox(), "the tooltip's box");
  assert.ok(tipBox.x >= box.x - 0.5 && tipBox.x + tipBox.width <= box.x + box.width + 0.5, "the tooltip stays inside the chart");
  return tip.innerText();
}

describe("notes beyond the chart", () => {
  /** @type {Site} */
  let site;
  const notes = FIXTURE_NOTES;
  before(async () => { site = await servedSite(fixture("notes")); });
  after(async () => { await site?.close(); });

  for (const [name, width] of Object.entries(WIDTHS)) {
    for (const lang of LANGS) {
      const url = () => `${site.url}${lang}/chart/fixture-notes/`;

      test(`the table view marks noted years and shows the note text (${lang}, ${name})`, () =>
        withPage(browser, url(), width, async (page) => {
          const { rows } = await openTable(page);
          // A year row starts with the year, followed by the numbers of its notes.
          const yearRows = rows.filter((r) => /^\d{4}\b/.test(r.cells[0])).map((r) => {
            const [year, ...marks] = r.cells[0].split(/\s+/);
            return { year: Number(year), marks };
          });
          const marks = (/** @type {number} */ year) => yearRows.find((r) => r.year === year)?.marks ?? [];
          /** @type {Set<number>} */
          const noted = new Set();
          notes.forEach((n, i) => {
            for (const year of noteYears(n)) {
              noted.add(year);
              assert.deepEqual(marks(year), [String(i + 1)], `${year} is marked with note ${i + 1}`);
            }
            const text = rows.filter((r) => r.cells.join(" ").includes(n.text[lang]));
            assert.equal(text.length, 1, `"${n.text[lang]}" is shown once`);
            assert.ok(text[0].visible, `"${n.text[lang]}" is readable without scrolling sideways`);
          });
          for (const r of yearRows) if (!noted.has(r.year)) assert.deepEqual(r.marks, [], `${r.year} is not marked`);
        }));

      test(`hovering a noted year shows the note in the tooltip (${lang}, ${name})`, () =>
        withPage(browser, url(), width, async (page) => {
          const { marks } = await chartNotes(page);
          const centre = (/** @type {Note} */ n) => { const m = found(marks.find((m) => m.title.includes(n.text[lang]) && m.tag !== "text"), `mark of "${n.text[lang]}"`); return (m.box.left + m.box.right) / 2; };
          for (const n of notes) {
            const tip = await hoverTooltip(page, centre(n));
            assert.ok(tip.includes(n.text[lang]), `tooltip at ${n.year} shows "${n.text[lang]}"`);
          }
          // Halfway between the middle of the crisis band (2002) and the 2005 break is
          // 2003.5; a little further right is 2004, which has no note.
          const [crisis, counting] = notes;
          const x2004 = centre(crisis) + (centre(counting) - centre(crisis)) * (2 / 3);
          const tip = await hoverTooltip(page, x2004);
          assert.ok(tip.startsWith("2004"), "the tooltip shows 2004");
          for (const n of notes) assert.ok(!tip.includes(n.text[lang]), `tooltip at 2004 doesn't mention "${n.text[lang]}"`);
        }));

      test(`the exported SVG lists the notes (${lang}, ${name})`, () =>
        withPage(browser, url(), width, async (page) => {
          const svg = await exportedSvg(page);
          assert.ok(svg.includes(`>${NOTES_HEADING[lang]}<`), "has a Notes heading");
          for (const n of notes) assert.ok(svg.includes(n.text[lang]), `contains "${n.text[lang]}"`);
        }));
    }
  }
});

describe("notes in a table wider than the screen", () => {
  /** @type {Site} */
  let site;
  const [note] = readNotes("notes-wide");
  before(async () => { site = await servedSite(fixture("notes-wide")); });
  after(async () => { await site?.close(); });

  for (const [name, width] of Object.entries(WIDTHS)) {
    for (const lang of LANGS) {
      test(`the note text is readable without scrolling sideways (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/fixture-notes-wide/`, width, async (page) => {
          const { rows } = await openTable(page);
          const text = rows.filter((r) => r.cells.join(" ").includes(note.text[lang]));
          assert.equal(text.length, 1, `"${note.text[lang]}" is shown once`);
          assert.ok(text[0].visible, `"${note.text[lang]}" is readable without scrolling sideways`);
        }));
    }
  }
});

describe("an indicator without notes", () => {
  /** @type {Site} */
  let site;
  before(async () => { site = await servedSite(fixture("planned")); });
  after(async () => { await site?.close(); });

  for (const [name, width] of Object.entries(WIDTHS)) {
    for (const lang of LANGS) {
      test(`tabulates and exports without notes (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/fixture-ready/`, width, async (page) => {
          const { header, rows } = await openTable(page);
          assert.deepEqual(header, [lang === "de" ? "Jahr" : "Year", lang === "de" ? "Reihe A" : "Series A"]);
          assert.ok(rows.every((r) => r.cells.length === 2 && /^\d{4}$/.test(r.cells[0])), "every row is a bare year and one value");
          const svg = await exportedSvg(page);
          assert.ok(!svg.includes(`>${NOTES_HEADING[lang]}<`), "has no Notes heading");
        }));
    }
  }
});

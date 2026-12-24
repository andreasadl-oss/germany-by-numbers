import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { buildSite, dataRows, definitions as allDefinitions, fixture, found, inside, launch, LANGS, NARROW, overlaps, scaleDomain, servedSite, WIDTHS, withPage } from "./harness.ts";
import type { Browser, Page } from "playwright";
import type { Box, Site } from "./harness.ts";
import type { Indicator, Lang, Note, TopicFile } from "../site/types.ts";

/** The notes of a fixture's indicator (its first, unless `index` says otherwise). */
const readNotes = (name: string, index = 0) => (JSON.parse(fs.readFileSync(path.join(fixture(name).indicators, "fixture.json"), "utf8")) as TopicFile).indicators[index].notes as Note[];

const NOTES_HEADING = { de: "Hinweise", en: "Notes" };
const KIND_LABEL = { break: { de: "Bruch in der Reihe", en: "Break in series" }, event: { de: "Ereignis", en: "Event" },
  data: { de: "Datenhinweis", en: "Data note" } };
/** Notes in year order: the order the page numbers them. */
const byYear = (notes: Note[]) => [...notes].sort((a, b) => a.year - b.year);
// The notes of the "notes" fixture, in year order.
const FIXTURE_NOTES = byYear(readNotes("notes"));

/** Notes as the page numbers them: notes of one kind with the same text share a
 *  number and a line in the notes list, numbered in year order of their first note. */
function numbered(notes: Note[]) {
  const groups: { number: number; notes: Note[] }[] = [];
  const same = (a: Note, b: Note) => a.kind === b.kind && a.text.de === b.text.de && a.text.en === b.text.en;
  for (const n of byYear(notes)) {
    const group = groups.find((g) => same(g.notes[0], n));
    if (group) group.notes.push(n);
    else groups.push({ number: groups.length + 1, notes: [n] });
  }
  return { groups, numberOf: (n: Note) => (groups.find((g) => g.notes.includes(n)) as { number: number }).number };
}

/** A note's years as the page writes them: "2005" or "2001–2003". */
const when = (n: Note) => (n.to_year ? `${n.year}–${n.to_year}` : String(n.year));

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

  test("a note on a latest-year bar chart builds", async () => {
    fs.rmSync(await buildSite(fixture("notes-on-bar-latest")), { recursive: true });
  });

  test("a broken note on a latest-year bar chart stops the build, naming each problem", async () => {
    await assert.rejects(buildSite(fixture("note-broken-on-bar-chart")), (err: Error) => {
      for (const problem of [/note 1 \(2000\): text\.en is missing/, /note 2 \(2001\): kind "revision"/, /note 3 \(2009\): year 2009 is outside/]) {
        assert.match(err.message, new RegExp(`note-broken-on-bar-chart.*${problem.source}`, "s"));
      }
      return true;
    });
  });
});

/** What the chart draws for its notes: every SVG mark whose tooltip (<title>) is a
 *  note, with its shape, whether its stroke is dashed, and its box. Plus every other
 *  text in the SVG, so tests can check that note labels don't overlap them. */
async function chartNotes(page: Page) {
  return page.locator("figure[data-chart] .plot svg").first().evaluate((svg) => {
    const box = (el: Element) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
    const marks = Array.from(svg.querySelectorAll("title"))
      .map((t) => ({ el: (t.parentElement as Element), title: t.textContent ?? "" }))
      .filter(({ el }) => el !== svg)
      .map(({ el, title }) => {
        const dash = getComputedStyle(el).strokeDasharray;
        const first = dash === "none" ? 0 : parseFloat(dash);
        // A dashed rule has long dashes, a dotted one dots of at most 2 px.
        return { title, tag: el.tagName, dashed: first > 2, dotted: first > 0 && first <= 2, box: box(el) };
      });
    const texts = Array.from(svg.querySelectorAll("text")).filter((t) => !t.querySelector("title")).map((t) => ({ text: t.textContent ?? "", box: box(t) }));
    // The plot area's left and right edges: where the horizontal grid lines run.
    const grid = Array.from(svg.querySelectorAll('[aria-label="y-grid"] line'), box);
    const plot = { left: Math.min(...grid.map((b) => b.left)), right: Math.max(...grid.map((b) => b.right)) };
    return { marks, texts, svg: box(svg), plot };
  });
}

/** The chart's x domain: [first, last], in years. */
const xDomain = (page: Page) => scaleDomain(page, "x");

/** Check that the notes list below the chart repeats every note as page text, in year order. */
async function assertNotesListed(page: Page, notes: Note[], lang: Lang) {
  const list = page.locator("figure").getByRole("region", { name: NOTES_HEADING[lang] });
  const items = await list.getByRole("listitem").allInnerTexts();
  const { groups } = numbered(notes);
  assert.equal(items.length, groups.length, "one list item per note, or per notes that share a text");
  groups.forEach(({ notes: [n, ...more] }, i) => {
    assert.ok(items[i].includes(n.text[lang]), `item ${i + 1} shows "${n.text[lang]}"`);
    for (const m of [n, ...more]) assert.ok(items[i].includes(when(m)), `item ${i + 1} shows ${when(m)}`);
    assert.ok(items[i].includes(KIND_LABEL[n.kind][lang]), `item ${i + 1} names its kind "${KIND_LABEL[n.kind][lang]}"`);
  });
}

/** Check one single-indicator page with a time chart against the notes in its definition. */
async function assertNotesShown(page: Page, notes: Note[], lang: Lang) {
  await assertNotesListed(page, notes, lang);
  const sorted = byYear(notes);
  const { groups, numberOf } = numbered(notes);
  const { marks, texts, svg, plot } = await chartNotes(page);
  // A note's rule is drawn inside the plot, clear of its edges (and so of the y-axis),
  // even at the first or last data year.
  const EDGE = 3; // px
  for (const m of marks.filter((m) => m.tag === "line")) {
    const x = (m.box.left + m.box.right) / 2;
    assert.ok(x >= plot.left + EDGE && x <= plot.right - EDGE, `the rule of "${m.title}" (x ${x.toFixed(1)}) is inside the plot (${plot.left.toFixed(1)}–${plot.right.toFixed(1)})`);
  }
  // Note numbers never run together: "6" next to "7" must not read as "67".
  const labels = marks.filter((m) => m.tag === "text");
  const AIR = 2; // px of clear space around each number
  const padded = (b: Box) => ({ left: b.left - AIR, right: b.right + AIR, top: b.top, bottom: b.bottom });
  labels.forEach((a, i) => labels.slice(i + 1).forEach((b) =>
    assert.ok(!overlaps(padded(a.box), padded(b.box)), `labels "${a.title.split(".")[0]}" and "${b.title.split(".")[0]}" stay apart`)));
  sorted.forEach((n) => {
    // A mark's tooltip starts with its note's number, so notes that share only a text
    // (of another kind) stay apart.
    const own = marks.filter((m) => m.title.startsWith(`${numberOf(n)}. `) && m.title.includes(n.text[lang]));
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
  });
  // Each note has its number on the chart, at its year: notes that share one have it once each.
  for (const { number, notes: shared } of groups) {
    const own = marks.filter((m) => m.tag === "text" && m.title.startsWith(`${number}. `));
    assert.equal(own.length, shared.length, `note ${number} ("${shared[0].text[lang]}") has a label at each of its ${shared.length} year(s)`);
    for (const label of own) {
      assert.ok(inside(label.box, svg), `label ${number} is inside the chart`);
      for (const t of texts) assert.ok(!overlaps(label.box, t.box), `label ${number} does not overlap "${t.text}"`);
    }
  }
}

let browser: Browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

describe("notes on a chart", () => {
  let site: Site;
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
          const ruleAt = (year: number) => { const n = found(notes.find((n) => n.year === year && !n.to_year), `note at ${year}`); const m = found(marks.find((m) => m.tag === "line" && m.title.includes(n.text[lang])), `rule at ${year}`); return (m.box.left + m.box.right) / 2; };
          // The single-year rules at two years give the chart's scale.
          const [a, b] = notes.filter((n) => n.kind === "break" && !n.to_year).map((n) => n.year);
          const x = (year: number) => ruleAt(a) + ((year - a) * (ruleAt(b) - ruleAt(a))) / (b - a);
          const range = found(notes.find((n) => n.to_year), "a note over several years");
          const toYear = found(range.to_year, "its end year");
          const band = found(marks.find((m) => m.tag === "rect" && m.title.includes(range.text[lang])), "its band").box;
          assert.ok(Math.abs(band.left - x(range.year)) < 1, `the band starts at ${range.year}`);
          assert.ok(Math.abs(band.right - x(toYear)) < 1, `the band ends at ${range.to_year}`);
        }));
    }
  }
});

describe("notes of one kind that share a text", () => {
  let site: Site;
  const notes = readNotes("notes-shared-text");
  const url = (lang: Lang) => `${site.url}${lang}/chart/fixture-notes-shared-text/`;
  before(async () => { site = await servedSite(fixture("notes-shared-text")); });
  after(async () => { await site?.close(); });

  for (const [name, width] of Object.entries(WIDTHS)) {
    for (const lang of LANGS) {
      test(`share one number on the chart and one line in the notes list (${lang}, ${name})`, async () => {
        await withPage(browser, url(lang), width, async (page) => {
          const items = await page.locator("figure").getByRole("region", { name: NOTES_HEADING[lang] }).getByRole("listitem").allInnerTexts();
          const flagged = { de: "Von der Quelle gekennzeichnet", en: "Flagged by the source" }[lang];
          // Three breaks share a text; the 2006 break and the 2009 event (same text, other kind) don't.
          assert.deepEqual(items.map((i) => i.trim()), [
            `2002, 2004, 2008 ${KIND_LABEL.break[lang]}: ${flagged}`,
            `2006 ${KIND_LABEL.break[lang]}: ${{ de: "Neue Zählweise", en: "New counting method" }[lang]}`,
            `2009 ${KIND_LABEL.event[lang]}: ${flagged}`,
          ]);
          const labels = (await chartNotes(page)).marks.filter((m) => m.tag === "text").sort((a, b) => a.box.left - b.box.left).map((m) => m.title.split(".")[0]);
          assert.deepEqual(labels, ["1", "1", "2", "1", "3"], "the chart numbers 2002, 2004, 2006, 2008 and 2009");
          await assertNotesShown(page, notes, lang);
        });
      });

      test(`the table view marks each shared year with the shared number and shows the text once (${lang}, ${name})`, () =>
        withPage(browser, url(lang), width, (page) => assertTableNotes(page, notes, lang)));
    }
  }
});

describe("notes at the first and last data year", () => {
  let site: Site;
  const notes = readNotes("notes-at-edges");
  const url = (lang: Lang) => `${site.url}${lang}/chart/fixture-notes-at-edges/`;
  before(async () => { site = await servedSite(fixture("notes-at-edges")); });
  after(async () => { await site?.close(); });

  for (const [name, width] of Object.entries(WIDTHS)) {
    for (const lang of LANGS) {
      test(`are drawn inside the plot and listed below the chart (${lang}, ${name})`, () =>
        withPage(browser, url(lang), width, (page) => assertNotesShown(page, notes, lang)));

      test(`widen the x-axis by half a year at each end, with ticks at whole years only (${lang}, ${name})`, () =>
        withPage(browser, url(lang), width, async (page) => {
          assert.deepEqual(await xDomain(page), [1999.5, 2010.5]);
          const ticks = await page.locator('figure[data-chart] .plot svg [aria-label="x-axis tick label"] text').allTextContents();
          assert.ok(ticks.length >= 2, "the x-axis has ticks");
          for (const t of ticks) assert.match(t, /^\d{4}$/, `tick "${t}" is a whole year`);
        }));

      // On a bar chart a break over several years has its dashed rules half a year
      // past its years, so the axis widens by a whole year there.
      test(`on a bar chart are drawn inside the plot too (${lang}, ${name})`, () =>
        withPage(browser, `${site.url}${lang}/chart/fixture-bar-notes-at-edges/`, width, async (page) => {
          assert.deepEqual(await xDomain(page), [1999, 2011]);
          await assertNotesShown(page, readNotes("notes-at-edges", 1), lang);
        }));
    }
  }

  // On a narrow phone the pointer's screen position and the chart's own coordinates differ.
  for (const [name, width] of Object.entries({ ...WIDTHS, narrow: NARROW })) {
    for (const lang of LANGS) {
      test(`the tooltip at the first and last year shows those years and their notes (${lang}, ${name})`, () =>
        withPage(browser, url(lang), width, async (page) => {
          const { marks, plot } = await chartNotes(page);
          // At each edge of the plot, and on each note's rule.
          const rule = (n: Note) => {
            const m = found(marks.find((m) => m.tag === "line" && m.title.includes(n.text[lang])), `rule of "${n.text[lang]}"`);
            return (m.box.left + m.box.right) / 2;
          };
          const [first, last] = notes;
          for (const [x, n] of [[plot.left + 1, first], [rule(first), first], [rule(last), last], [plot.right - 1, last]] as const) {
            const tip = await hoverTooltip(page, x);
            assert.ok(tip.startsWith(String(n.year)), `the tooltip at x ${x.toFixed(1)} shows ${n.year}`);
            assert.ok(tip.includes(n.text[lang]), `the tooltip at x ${x.toFixed(1)} shows "${n.text[lang]}"`);
            const cross = found(await chart(page).locator(".crosshair").boundingBox(), "the crosshair's box");
            const at = rule(n);
            assert.ok(Math.abs(cross.x + cross.width / 2 - at) < 1.5, `the crosshair stands on ${n.year} (at ${(cross.x + cross.width / 2).toFixed(1)}, not ${at.toFixed(1)})`);
          }
        }));
    }
  }
});

describe("a chart with no note at its first or last year", () => {
  let site: Site;
  before(async () => { site = await servedSite(fixture("planned")); });
  after(async () => { await site?.close(); });

  test("keeps its x-axis at its data years", () =>
    withPage(browser, `${site.url}en/chart/fixture-ready/`, WIDTHS.desktop, async (page) => {
      assert.deepEqual(await xDomain(page), [2000, 2004]);
    }));
});

describe("a break over several years", () => {
  let site: Site;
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
          const bar = (year: number) => bars[year - firstYear];
          assert.ok(band.left <= bar(range.year).left + 0.5, `the band starts before the ${range.year} bar`);
          assert.ok(band.right >= bar(toYear).right - 0.5, `the band ends after the ${range.to_year} bar`);
        }));
    }
  }
});

describe("notes on the real site", () => {
  let site: Site;
  const definitions = allDefinitions().filter((ind) => ind.notes?.length) as (Indicator & { notes: Note[] })[];
  before(async () => { site = await servedSite(); });
  after(async () => { await site?.close(); });

  // The population on 1 January of a year, as the chart shows it.
  const population = (year: number) => found(dataRows("population").find((r) => r.year === year && r.series === "JAN"), `population ${year}`).value;
  const populationNote = (year: number) => found(definitions.find((ind) => ind.id === "population")?.notes.find((n) => n.year === year && n.kind === "break"), `a population break note at ${year}`);

  test("population has a break note at 2011 that gives the size of the Census 2011 correction", () => {
    const note = populationNote(2011);
    assert.match(note.text.de, /Zensus 2011/);
    assert.match(note.text.en, /Census 2011/);
    // Destatis (WISTA 4/2015): 81.8 million before, 80.3 million after the census at end-2011.
    assert.match(note.text.de, /rund 1,5 Mio\./);
    assert.match(note.text.en, /about 1\.5 million/);
  });

  // The 2011 note says the census took about 1.5 million off the line. Of the
  // 2010→2011 drop, natural change and net migration over 2010 explain only a
  // little; the rest is the correction. If a refresh changes that so it no longer
  // rounds to 1.5 million, the note is wrong: stop here.
  test("population's 2010→2011 drop still carries the census correction its note gives", () => {
    const change = (series: string) => found(dataRows("population-change").find((r) => r.year === 2010 && r.series === series), `${series} 2010`).value;
    const correction = population(2010) + change("NATGROW") + change("CNMIGRAT") - population(2011);
    assert.ok(correction >= 1_450_000 && correction < 1_550_000, `the census correction in 2011 is ${correction}; if the source has revised it, update the 2011 note`);
  });

  test("population has a break note at 2023 (the first value on the Census 2022 basis) that gives Destatis' 1.4 million and why the line barely dips", () => {
    const note = populationNote(2023);
    assert.match(note.text.de, /Zensus 2022/);
    assert.match(note.text.en, /Census 2022/);
    // Destatis (press release 44, 2024): 82.7 million on 15 May 2022, about 1.4 million fewer than estimated.
    assert.match(note.text.de, /rund 1,4 Mio\./);
    assert.match(note.text.en, /about 1\.4 million/);
    // Record immigration in 2022 offsets the correction, and the line dips only about 0.1 million.
    assert.match(note.text.de, /Rekord-Zuwanderung/);
    assert.match(note.text.en, /record immigration/);
    assert.match(note.text.de, /rund 0,1 Mio\./);
    assert.match(note.text.en, /about 0\.1 million/);
    // And it points to the chart where the correction shows up.
    assert.match(note.text.de, /siehe Diagramm Nettozuwanderung/);
    assert.match(note.text.en, /see the net migration chart/);
  });

  test("no population note still gives the old 1.2 million", () => {
    for (const note of definitions.find((ind) => ind.id === "population")?.notes ?? []) {
      assert.doesNotMatch(note.text.de, /1,2 Mio/);
      assert.doesNotMatch(note.text.en, /1\.2 million/);
    }
  });

  // The 2023 note says the line dips only about 0.1 million there. If a refresh
  // changes the 2022→2023 step so it no longer rounds to that, the note is wrong.
  test("population's 2022→2023 step still rounds to the 0.1 million dip its note gives", () => {
    const dip = population(2022) - population(2023);
    assert.ok(dip >= 50_000 && dip < 150_000, `the line dips by ${dip} from 2022 to 2023; if the source has revised it, update the 2023 note`);
  });

  // The years at which the source flags a break in the series (Eurostat's "b" flag,
  // or the source's own footnote), each of which needs a break note there.
  const FLAGGED_BREAKS: Record<string, number[]> = {
    "poverty-risk": [2005, 2020],
    "early-school-leavers": [2003, 2005, 2006, 2008, 2010, 2012, 2014, 2020, 2021, 2024],
    "tertiary-attainment": [1996, 2005, 2010, 2012, 2014, 2020, 2021],
    "tertiary-attainment-by-sex": [1996, 2005, 2010, 2012, 2014, 2020, 2021],
  };
  for (const [id, years] of Object.entries(FLAGGED_BREAKS)) {
    test(`${id} has a break note at every year its source flags a break (${years.join(", ")})`, () => {
      const ind = definitions.find((d) => d.id === id);
      for (const year of years) assert.ok(ind?.notes.some((n) => n.kind === "break" && n.year === year), `break note at ${year}`);
    });
  }

  // Eurostat flags these breaks without saying what changed: one line names them all (#90).
  const UNEXPLAINED: Record<string, string> = { "early-school-leavers": "2005, 2008, 2010, 2012, 2024", "tertiary-attainment": "1996, 2005, 2010, 2012", "tertiary-attainment-by-sex": "1996, 2005, 2010, 2012" };
  for (const [id, years] of Object.entries(UNEXPLAINED)) {
    for (const lang of LANGS) {
      test(`${id} lists the breaks Eurostat doesn't explain on one line, saying so (${lang})`, () =>
        withPage(browser, `${site.url}${lang}/chart/${id}/`, WIDTHS.desktop, async (page) => {
          const items = await chart(page).getByRole("region", { name: NOTES_HEADING[lang] }).getByRole("listitem").allInnerTexts();
          const line = found(items.find((i) => i.startsWith(`${years} `)), `a line for ${years}`);
          assert.match(line, lang === "de" ? /ohne .*was sich geändert hat/ : /without saying what changed/);
          assert.ok(!items.some((i) => /Quelldaten gekennzeichnet|Flagged by Eurostat in the source data/.test(i)), "no note just says Eurostat flags it");
        }));
    }
  }

  // Eurostat's "b" flags in edat_lfse_14: Germany's line, the EU-27's or both.
  test("early-school-leavers says which line a break is in, unless it changes both", () => {
    const notes = found(definitions.find((d) => d.id === "early-school-leavers"), "early-school-leavers").notes;
    const text = (year: number) => found(notes.find((n) => n.year === year), `the ${year} note`).text;
    for (const year of [2005, 2008, 2010, 2012, 2020, 2024]) {
      assert.match(text(year).de, /Deutschland/, `${year}`);
      assert.match(text(year).en, /Germany/, `${year}`);
    }
    assert.match(text(2006).de, /Linie der EU-27/);
    assert.match(text(2006).en, /EU-27 line/);
    assert.match(text(2003).de, /beiden Linien/);
    assert.match(text(2003).en, /both lines/);
    for (const year of [2014, 2021]) assert.doesNotMatch(text(year).de + text(year).en, /Deutschland|Germany|EU-27/, `${year}`);
  });

  // Eurostat's "b" flags in edat_lfse_03: 2014 and 2021 in both lines, the rest in Germany's only.
  test("tertiary-attainment says which breaks are in Germany's line only", () => {
    const notes = found(definitions.find((d) => d.id === "tertiary-attainment"), "tertiary-attainment").notes;
    const text = (year: number) => found(notes.find((n) => n.year === year), `the ${year} note`).text;
    for (const year of [1996, 2005, 2010, 2012, 2020]) {
      assert.match(text(year).de, /Deutschland/, `${year}`);
      assert.match(text(year).en, /Germany/, `${year}`);
    }
    for (const year of [2014, 2021]) assert.doesNotMatch(text(year).de + text(year).en, /Deutschland|Germany|EU-27/, `${year}`);
  });

  // Eurostat says Germany's 2020 LFS figures are not direct survey estimates; the
  // rise from 2019 to 2020 on the unemployment chart is partly that.
  test("unemployment has a break note at 2020 (new household survey system)", () => {
    const unemployment = definitions.find((ind) => ind.id === "unemployment");
    assert.ok(unemployment?.notes.some((n) => n.year === 2020 && n.kind === "break"));
  });

  // The unrevised line peaks in 2005, the first year the Mikrozensus ran all year
  // round rather than in one reference week each spring (Destatis, WISTA 1/2007).
  test("unemployment has a break note at 2005 (survey all year round)", () => {
    const unemployment = definitions.find((ind) => ind.id === "unemployment");
    assert.ok(unemployment?.notes.some((n) => n.year === 2005 && n.kind === "break"));
  });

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

  // The bars show the latest year, so the 1995 note is not shown with them (#90).
  for (const lang of LANGS) {
    test(`government spending by function, a chart of the latest year, doesn't show its 1995 note (${lang})`, () =>
      withPage(browser, `${site.url}${lang}/chart/government-spending-by-function/`, WIDTHS.desktop, async (page) => {
        await openTable(page);
        assert.doesNotMatch(await chart(page).innerText(), /Treuhand/);
      }));
  }

  test("government spending by function carries the same 1995 Treuhand note as revenue and spending (#25)", () => {
    const note = (id: string) => found(definitions.find((ind) => ind.id === id)?.notes.find((n) => n.year === 1995), `${id}'s 1995 note`);
    assert.deepEqual(note("government-spending-by-function"), note("government-revenue-expenditure"));
  });

  test("tax revenue by tax marks 2004 as a data note, where GENESIS differs from Destatis's tax revenue report (#18)", () => {
    const byTax = definitions.find((ind) => ind.id === "tax-revenue-by-tax");
    assert.ok(byTax?.notes.some((n) => n.year === 2004 && n.kind === "data" && /Destatis/.test(n.text.de) && /Destatis/.test(n.text.en)),
      "a data note at 2004 naming Destatis's report");
  });

  // Only in 2006 does table 71211-0001 count wage tax before child benefit is paid
  // out of it, so the stack jumps there and falls back in 2007 (#89).
  test("tax revenue by tax marks 2006 as a data note that names child benefit and Destatis's €488 bn total (#89)", () => {
    const note = found(definitions.find((ind) => ind.id === "tax-revenue-by-tax")?.notes.find((n) => n.year === 2006), "a 2006 note");
    // Only that one year is counted differently, so it is a data note, not a break (CONTEXT.md).
    assert.equal(note.kind, "data");
    assert.match(note.text.de, /Kindergeld/);
    assert.match(note.text.de, /kein echter Anstieg/);
    assert.match(note.text.en, /not a real rise/);
    assert.match(note.text.en, /child benefit/);
    assert.match(note.text.de, /488 Mrd\. €/);
    assert.match(note.text.en, /€488 bn/);
  });

  // The 2006 note says wage tax there is about €35 bn too high. If a refresh
  // changes that (2006 against the mean of its neighbours), the note is wrong.
  test("tax revenue by tax's 2006 wage tax still stands about €35 bn above its neighbours", () => {
    const wage = (year: number) => found(dataRows("tax-revenue-by-tax").find((r) => r.year === year && r.series === "wage"), `wage tax ${year}`).value;
    const excess = wage(2006) - (wage(2005) + wage(2007)) / 2;
    assert.ok(excess >= 30 && excess < 40, `2006 wage tax is ${excess.toFixed(1)} bn above its neighbours; if the source has fixed it, update or remove the 2006 note`);
  });

  test("population change carries net migration's break notes, since it stacks the same figures (#89)", () => {
    const breaks = (id: string) => found(definitions.find((ind) => ind.id === id), id).notes.filter((n) => n.kind === "break");
    assert.deepEqual(breaks("population-change"), breaks("net-migration"));
  });

  for (const ind of definitions) {
    for (const [name, width] of Object.entries(WIDTHS)) {
      for (const lang of LANGS) {
        if (ind.chart === "bar-latest") {
          test(`${ind.id} shows the notes on its bars' year in the notes list and the table, not on the bars (${lang}, ${name})`, () =>
            withPage(browser, `${site.url}${lang}/chart/${ind.id}/`, width, (page) => assertBarNotesShown(page, ind.notes.filter((n) => coversYear(n, barsYear(ind))), lang)));
        } else {
          test(`${ind.id} shows its notes on the chart and in the notes list (${lang}, ${name})`, () =>
            withPage(browser, `${site.url}${lang}/chart/${ind.id}/`, width, (page) => assertNotesShown(page, ind.notes, lang)));
        }
      }
    }
  }
});

// ---------------------------------------------------------------- notes beyond the chart
// The same notes reach the reader in the table view, the tooltip and exported images.

/** Whether a note covers a year: its year, or a year of its range. */
const coversYear = (n: Note, year: number) => year >= n.year && year <= (n.to_year ?? n.year);

/** The year a latest-year bar chart's bars show: the latest year of its Länder, or of Germany. */
const barsYear = (ind: Indicator) => Math.max(...dataRows(ind.id).filter((r) => (r.geo === "DE") !== (ind.geo === "laender")).map((r) => r.year));

/** The years a note covers: one year, or every year of a range. */
const noteYears = (n: Note) => Array.from({ length: (n.to_year ?? n.year) - n.year + 1 }, (_, i) => n.year + i);
const chart = (page: Page) => page.locator("figure[data-chart]").first();

/** Switch a chart to its table view. Returns the column headers and the rows: each
 *  with its cell texts and whether all of its text is visible without scrolling. */
async function openTable(page: Page) {
  await chart(page).getByRole("button", { name: /^(Tabelle|Table)$/ }).click();
  const table = chart(page).getByRole("table");
  const header = (await table.getByRole("columnheader").allInnerTexts()).map((h) => h.trim());
  const rows = await table.locator("tbody tr").evaluateAll((trs) => {
    const view = (trs[0].closest("figure") as Element).getBoundingClientRect();
    return trs.map((el) => {
      const tr = el as HTMLTableRowElement;
      const range = document.createRange();
      range.selectNodeContents(tr);
      const box = range.getBoundingClientRect();
      return { cells: Array.from(tr.cells, (td) => td.innerText.trim()), visible: box.left >= view.left && box.right <= view.right };
    });
  });
  return { header, rows };
}

/** Check that the table view marks each noted year with its note's number, shows each
 *  note's text once and readable without scrolling sideways, and marks no other year. */
async function assertTableNotes(page: Page, notes: Note[], lang: Lang) {
  const { rows } = await openTable(page);
  // A year row starts with the year, followed by the numbers of its notes.
  const yearRows = rows.filter((r) => /^\d{4}\b/.test(r.cells[0])).map((r) => {
    const [year, ...marks] = r.cells[0].split(/\s+/);
    return { year: Number(year), marks };
  });
  const marks = (year: number) => yearRows.find((r) => r.year === year)?.marks ?? [];
  const noted = new Set<number>();
  const sorted = byYear(notes);
  const { numberOf } = numbered(notes);
  // The numbers of the notes that cover a year, as its row should show them.
  const numbersAt = (year: number) => sorted.flatMap((n) => (coversYear(n, year) ? [String(numberOf(n))] : []));
  sorted.forEach((n) => {
    for (const year of noteYears(n)) {
      noted.add(year);
      assert.deepEqual(marks(year), numbersAt(year), `${year} is marked with note ${numberOf(n)}`);
    }
    // A note row starts with its number: "1 2003, 2005 · Break in series: …".
    const text = rows.filter((r) => r.cells.join(" ").startsWith(`${numberOf(n)} `) && r.cells.join(" ").includes(n.text[lang]));
    assert.equal(text.length, 1, `"${n.text[lang]}" is shown once`);
    assert.ok(text[0].visible, `"${n.text[lang]}" is readable without scrolling sideways`);
  });
  for (const r of yearRows) if (!noted.has(r.year)) assert.deepEqual(r.marks, [], `${r.year} is not marked`);
}

/** Download the chart as SVG and return the file's text. */
async function exportedSvg(page: Page) {
  const [download] = await Promise.all([page.waitForEvent("download"), chart(page).getByRole("button", { name: "SVG" }).click()]);
  return fs.readFileSync(await download.path(), "utf8");
}

/** Hover the chart at page position x (halfway down) and return the tooltip's text.
 *  Fails if the tooltip sticks out of the chart. */
async function hoverTooltip(page: Page, x: number) {
  const box = found(await chart(page).locator(".plot svg").first().boundingBox(), "the chart's box");
  await page.mouse.move(x, box.y + box.height / 2);
  const tip = chart(page).getByRole("tooltip");
  await tip.waitFor({ state: "visible" });
  const tipBox = found(await tip.boundingBox(), "the tooltip's box");
  assert.ok(tipBox.x >= box.x - 0.5 && tipBox.x + tipBox.width <= box.x + box.width + 0.5, "the tooltip stays inside the chart");
  return tip.innerText();
}

describe("notes beyond the chart", () => {
  let site: Site;
  const notes = FIXTURE_NOTES;
  before(async () => { site = await servedSite(fixture("notes")); });
  after(async () => { await site?.close(); });

  for (const [name, width] of Object.entries(WIDTHS)) {
    for (const lang of LANGS) {
      const url = () => `${site.url}${lang}/chart/fixture-notes/`;

      test(`the table view marks noted years and shows the note text (${lang}, ${name})`, () =>
        withPage(browser, url(), width, (page) => assertTableNotes(page, notes, lang)));

      test(`hovering a noted year shows the note in the tooltip (${lang}, ${name})`, () =>
        withPage(browser, url(), width, async (page) => {
          const { marks } = await chartNotes(page);
          const centre = (n: Note) => { const m = found(marks.find((m) => m.title.includes(n.text[lang]) && m.tag !== "text"), `mark of "${n.text[lang]}"`); return (m.box.left + m.box.right) / 2; };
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

/** Check a latest-year bar chart's page against its notes: they are in the notes list
 *  and the table view, and nothing is drawn for them on the bars, which have no year axis. */
async function assertBarNotesShown(page: Page, notes: Note[], lang: Lang) {
  await assertNotesListed(page, notes, lang);
  const { marks } = await chartNotes(page);
  for (const n of notes) assert.ok(!marks.some((m) => m.title.includes(n.text[lang])), `nothing on the bars is marked "${n.text[lang]}"`);
  await assertTableNotes(page, notes, lang);
}

describe("notes on a latest-year bar chart", () => {
  let site: Site;
  // The bars show 2004. One note at 2004 and one over 2003–2004 cover it; one over
  // 2001–2002 is about years the bars don't show.
  const notes = readNotes("notes-on-bar-latest");
  const shown = notes.filter((n) => coversYear(n, 2004));
  const hidden = notes.filter((n) => !coversYear(n, 2004));
  before(async () => { site = await servedSite(fixture("notes-on-bar-latest")); });
  after(async () => { await site?.close(); });

  test("the fixture has notes on the bars' year and a note on earlier years only", () => {
    assert.equal(shown.length, 2);
    assert.equal(hidden.length, 1);
  });

  for (const [name, width] of Object.entries(WIDTHS)) {
    for (const lang of LANGS) {
      const url = () => `${site.url}${lang}/chart/fixture-bar-latest-notes/`;

      test(`the notes on the bars' year are listed below the chart and in the table view, not drawn on the bars (${lang}, ${name})`, () =>
        withPage(browser, url(), width, (page) => assertBarNotesShown(page, shown, lang)));

      test(`a note on years the bars don't show is left out (${lang}, ${name})`, () =>
        withPage(browser, url(), width, async (page) => {
          await openTable(page);
          const text = await chart(page).innerText();
          for (const n of hidden) assert.ok(!text.includes(n.text[lang]), `"${n.text[lang]}" is not on the chart card`);
        }));

      test(`the exported SVG has the notes on the bars' year only (${lang}, ${name})`, () =>
        withPage(browser, url(), width, async (page) => {
          const svg = await exportedSvg(page);
          assert.ok(svg.includes(`>${NOTES_HEADING[lang]}<`), "has a Notes heading");
          for (const n of shown) assert.ok(svg.includes(n.text[lang]), `contains "${n.text[lang]}"`);
          for (const n of hidden) assert.ok(!svg.includes(n.text[lang]), `leaves out "${n.text[lang]}"`);
        }));
    }
  }
});

describe("notes in a table wider than the screen", () => {
  let site: Site;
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
  let site: Site;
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

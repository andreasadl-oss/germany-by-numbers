// Static site generator: indicators/*.json + data/*.csv -> dist/
// No framework on purpose: one file, easy to read, nothing to keep upgrading.
//
// Usage: node site/build.ts [--indicators <dir>] [--data <dir>] [--out <dir>]
// Each location defaults to the repository's own (indicators/, data/, dist/).
import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { BarLength, Baseline, Bilingual, BuiltIndicator, BuiltTopicFile, ChartSpec, Lang, Labels, Note, NoteKind, NoteSpec, Status } from "./types.ts";

/** site/config.json: the site's name, tagline, licence and repository. */
type SiteConfig = { name: Bilingual; tagline: Bilingual; repo: string; license: string; licenseUrl: Bilingual };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { values: opts } = parseArgs({
  options: { indicators: { type: "string" }, data: { type: "string" }, out: { type: "string" } },
});
const INDICATORS = path.resolve(opts.indicators ?? path.join(ROOT, "indicators"));
const DATA = path.resolve(opts.data ?? path.join(ROOT, "data"));
const DIST = path.resolve(opts.out ?? path.join(ROOT, "dist"));
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const read = (p: string) => readJson(path.join(ROOT, p));

const config: SiteConfig = read("site/config.json");
const i18n: Record<Lang, Labels> = read("site/i18n.json");
const statusFile = path.join(DATA, "_status.json");
const status: Status = fs.existsSync(statusFile) ? readJson(statusFile) : {};
const LANGS: Lang[] = ["de", "en"];

// The indicators gain the fields of a BuiltIndicator just below.
const topics: BuiltTopicFile[] = fs
  .readdirSync(INDICATORS)
  .filter((f) => f.endsWith(".json"))
  .map((f) => readJson(path.join(INDICATORS, f)))
  .sort((a, b) => a.topic.order - b.topic.order);

for (const t of topics) {
  for (const ind of t.indicators) {
    ind.topic = t.topic.id;
    ind.hasData = fs.existsSync(path.join(DATA, `${ind.id}.csv`));
    ind.updated = status[ind.id]?.updated ?? null;
    ind.latestYear = dataYears(ind)?.[1] ?? null;
  }
}

// ---------------------------------------------------------------- notes
// A note marks a year (or year range) on an indicator: { year, to_year?, kind, text: { de, en } }.
// Every note is checked here so a broken one never reaches the site. A time chart draws
// its notes on the year axis; a latest-year bar chart has none, so the notes on the year
// its bars show appear only in the notes list and against that year in the table view.
const NOTE_KINDS: NoteKind[] = ["break", "event", "data"];

function dataYears(ind: BuiltIndicator): [number, number] | null {
  const file = path.join(DATA, `${ind.id}.csv`);
  if (!fs.existsSync(file)) return null;
  const years = fs.readFileSync(file, "utf8").trim().split("\n").slice(1).map((line) => Number(line.split(",")[0]));
  return [Math.min(...years), Math.max(...years)];
}

function noteErrors(ind: BuiltIndicator): string[] {
  const errors: string[] = [];
  const span = ind.notes?.length ? dataYears(ind) : null;
  (ind.notes ?? []).forEach((note, i) => {
    const where = `Indicator "${ind.id}", note ${i + 1}${note.year != null ? ` (${note.year})` : ""}`;
    const fail = (msg: string) => errors.push(`${where}: ${msg}`);
    for (const lang of LANGS) {
      if (typeof note.text?.[lang] !== "string" || !note.text[lang].trim()) fail(`text.${lang} is missing`);
    }
    if (!NOTE_KINDS.includes(note.kind)) fail(`kind "${note.kind}" is not one of ${NOTE_KINDS.join(", ")}`);
    if (!span) return fail("the indicator has no data, so the note's year can't be checked");
    const [first, last] = span;
    const checkYear = (key: "year" | "to_year") => {
      const y = note[key];
      if (y === undefined || !Number.isInteger(y)) fail(`${key} must be a whole year`);
      else if (y < first || y > last) fail(`${key} ${y} is outside the data years ${first}–${last}`);
    };
    checkYear("year");
    if (note.to_year !== undefined) checkYear("to_year");
    if (note.to_year !== undefined && Number.isInteger(note.to_year) && note.to_year <= note.year) fail(`to_year ${note.to_year} must be after year ${note.year}`);
  });
  return errors;
}

// The year a latest-year bar chart's bars show: the latest year of its Länder, or of Germany.
function barsYear(ind: BuiltIndicator) {
  const byLand = ind.geo === "laender";
  const years = fs.readFileSync(path.join(DATA, `${ind.id}.csv`), "utf8").trim().split("\n").slice(1)
    .map((line) => line.split(",")).filter(([, geo]) => (geo === "DE") !== byLand).map(([year]) => Number(year));
  return Math.max(...years);
}

// The notes a page shows, in year order; the chart's numbered labels and the notes list
// share this order. A latest-year bar chart shows one year, so it shows only the notes
// that cover that year.
function sortedNotes(ind: BuiltIndicator) {
  let notes = ind.notes ?? [];
  if (ind.chart === "bar-latest" && notes.length) {
    const year = barsYear(ind);
    notes = notes.filter((n) => year >= n.year && year <= (n.to_year ?? n.year));
  }
  return [...notes].sort((a, b) => a.year - b.year || (a.to_year ?? a.year) - (b.to_year ?? b.year));
}
// The page's notes as it shows them, in year order: { year, to_year, style, number,
// when, kind, text }. Notes of one kind with the same text (several years Eurostat flags
// without saying why) share a number, and `when` lists all their years: "2003, 2005".
const NOTE_LABELS: Record<Note["kind"], keyof Labels> = { break: "noteBreak", event: "noteEvent", data: "noteData" };
const noteYears = (n: Note) => (n.to_year ? `${n.year}–${n.to_year}` : String(n.year));
function notesForPage(ind: BuiltIndicator, lang: Lang): NoteSpec[] {
  const notes = sortedNotes(ind);
  const sameKindAndText = (a: Note, b: Note) => a.kind === b.kind && a.text.de === b.text.de && a.text.en === b.text.en;
  // The first note of each number, in year order.
  const firsts = notes.filter((n, i) => notes.findIndex((m) => sameKindAndText(m, n)) === i);
  return notes.map((n) => {
    const group = firsts.findIndex((m) => sameKindAndText(m, n));
    return {
      year: n.year,
      to_year: n.to_year,
      style: n.kind,
      number: group + 1,
      when: notes.filter((m) => sameKindAndText(m, n)).map(noteYears).join(", "),
      kind: i18n[lang][NOTE_LABELS[n.kind]],
      text: n.text[lang],
    };
  });
}

// Stop the build, listing every problem, if there are any.
function stopOn(problems: string[], what: string) {
  if (!problems.length) return;
  console.error(`Build stopped: ${problems.length} ${what}\n${problems.map((e) => `  - ${e}`).join("\n")}`);
  process.exit(1);
}

stopOn(topics.flatMap((t) => t.indicators.flatMap(noteErrors)), "broken note(s)");

// ---------------------------------------------------------------- baseline
// Where a line or bar-time chart's y-axis starts: at zero (the default) or zoomed to the data.
const BASELINES: Baseline[] = ["zero", "data"];
const baselineProblems = topics.flatMap((t) => t.indicators)
  .filter((ind) => ind.baseline !== undefined && !BASELINES.includes(ind.baseline))
  .map((ind) => `Indicator "${ind.id}": baseline "${ind.baseline}" is not one of ${BASELINES.join(", ")}`);
stopOn(baselineProblems, "unknown baseline(s)");

// ---------------------------------------------------------------- staleness limit
// How many years an indicator's newest year may lag; only the data check (pipeline/check.py) uses it.
const maxLagProblems = topics.flatMap((t) => t.indicators)
  .filter((ind) => ind.max_lag_years !== undefined && !(Number.isInteger(ind.max_lag_years) && ind.max_lag_years >= 0))
  .map((ind) => `Indicator "${ind.id}": max_lag_years ${JSON.stringify(ind.max_lag_years)} is not a whole number of at least 0`);
stopOn(maxLagProblems, "bad max_lag_years");

// ---------------------------------------------------------------- jump threshold
// The change between two neighbouring values, in percent, above which the data check warns; only it uses this.
const maxJumpProblems = topics.flatMap((t) => t.indicators)
  .filter((ind) => ind.max_jump_percent !== undefined && !(Number.isFinite(ind.max_jump_percent) && ind.max_jump_percent > 0))
  .map((ind) => `Indicator "${ind.id}": max_jump_percent ${JSON.stringify(ind.max_jump_percent)} is not a positive number`);
stopOn(maxJumpProblems, "bad max_jump_percent");

// ---------------------------------------------------------------- band
// A line chart may shade the gap between two of its series and name it:
// "band": { "from": "<series>", "to": "<series>", "label": { "de", "en" } }; the gap is to − from.
const bandProblems = topics.flatMap((t) => t.indicators).flatMap((ind) => {
  const band = ind.band;
  if (!band) return [];
  const fail = (msg: string) => `Indicator "${ind.id}": band ${msg}`;
  const out: string[] = [];
  if (ind.chart !== "line") out.push(fail(`needs a line chart, not ${ind.chart}`));
  for (const end of ["from", "to"] as const) if (!(band[end] in ind.series)) out.push(fail(`${end} "${band[end]}" is not one of its series`));
  for (const lang of LANGS) if (typeof band.label?.[lang] !== "string" || !band.label[lang].trim()) out.push(fail(`label.${lang} is missing`));
  return out;
});
stopOn(bandProblems, "broken band(s)");

// ---------------------------------------------------------------- see also
// An indicator may link to related charts on its card: "see_also": ["<indicator id>", …].
const byId = new Map(topics.flatMap((t) => t.indicators).map((ind) => [ind.id, ind]));
const seeAlsoProblems = topics.flatMap((t) => t.indicators).flatMap((ind) =>
  (ind.see_also ?? [])
    .filter((id) => !byId.get(id)?.hasData)
    .map((id) => `Indicator "${ind.id}": see_also "${id}" is not an indicator with data`));
stopOn(seeAlsoProblems, "broken see_also link(s)");

// ---------------------------------------------------------------- bar length
// What a bar-latest chart's bars show: each series' value (the default), or its
// share of the whole when the series are the parts of one whole (they add up to it).
const BAR_LENGTHS: BarLength[] = ["value", "share"];
function barLengthErrors(ind: BuiltIndicator): string[] {
  if (ind.bar_length === undefined) return [];
  const fail = (msg: string) => [`Indicator "${ind.id}": ${msg}`];
  if (!BAR_LENGTHS.includes(ind.bar_length)) return fail(`bar_length "${ind.bar_length}" is not one of ${BAR_LENGTHS.join(", ")}`);
  if (ind.chart !== "bar-latest") return fail(`a ${ind.chart} chart has no bars of the latest year, so it can't set bar_length`);
  if (ind.bar_length === "share" && ind.geo === "laender") return fail("bars by Land compare the Länder, they aren't parts of one whole, so they can't show shares");
  if (ind.bar_length === "share" && ind.hasData) {
    // Shares divide by the sum of the bars, which is the whole only when every series is there.
    const rows = fs.readFileSync(path.join(DATA, `${ind.id}.csv`), "utf8").trim().split("\n").slice(1).map((line) => line.split(","));
    const latest = Math.max(...rows.map((r) => Number(r[0])));
    const present = new Set(rows.filter((r) => Number(r[0]) === latest).map((r) => r[2]));
    const missing = Object.keys(ind.series).filter((k) => !present.has(k));
    if (missing.length) return fail(`its latest year ${latest} has no ${missing.join(", ")}, so the bars don't add up to the whole and can't show shares`);
  }
  return [];
}
stopOn(topics.flatMap((t) => t.indicators.flatMap(barLengthErrors)), "bad bar length(s)");

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);

// ---------------------------------------------------------------- layout

/** A whole page. `rel` is the path from the page to the site root; `altPath` the
 *  page's path in the other language; `chartsJson` the charts it draws, if any. */
function page({ lang, rel, title, description, body, altPath, chartsJson }: {
  lang: Lang; rel: string; title?: string; description?: string; body: string; altPath: string; chartsJson?: ChartSpec[];
}) {
  const t = i18n[lang];
  const name = config.name[lang];
  const fullTitle = title ? `${title} – ${name}` : name;
  return `<!doctype html>
<html lang="${t.htmlLang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(description ?? config.tagline[lang])}">
<link rel="alternate" hreflang="${t.other}" href="${rel}${t.other}/${altPath}">
<link rel="stylesheet" href="${rel}assets/style.css">
<link rel="icon" href="${rel}assets/favicon.svg" type="image/svg+xml">
</head>
<body>
<header class="site-header">
  <div class="wrap header-inner">
    <a class="brand" href="${rel}${lang}/"><span class="brand-mark" aria-hidden="true"></span>${esc(name)}</a>
    <nav class="nav">
      <a href="${rel}${lang}/#topics">${t.topics}</a>
      <a href="${rel}${lang}/sources/">${t.sources}</a>
      <a href="${rel}${lang}/about/">${t.about}</a>
      <a class="lang" href="${rel}${t.other}/${altPath}" hreflang="${t.other}" lang="${t.other}">${t.otherLabel}</a>
    </nav>
  </div>
</header>
<main class="wrap">
${body}
</main>
<footer class="site-footer">
  <div class="wrap">
    <p>${t.footer}</p>
    <p>${t.reuse} <a href="${config.licenseUrl[lang]}">${config.license}</a> · <a href="${config.repo}">GitHub</a></p>
  </div>
</footer>
${chartsJson ? `<script>window.__CHARTS__=${JSON.stringify(chartsJson).replace(/</g, "\\u003c")};window.__LANG__="${lang}";window.__ROOT__="${rel}";window.__I18N__=${JSON.stringify(t)};window.__SITE__=${JSON.stringify(name)};</script>
<script src="${rel}assets/vendor/d3.min.js"></script>
<script src="${rel}assets/vendor/plot.umd.min.js"></script>
<script src="${rel}assets/chart.js"></script>` : ""}
</body>
</html>
`;
}

// Data the browser needs to draw a chart (only the current language).
const srcName = (ind: BuiltIndicator, lang: Lang) => (typeof ind.source.name === "object" ? ind.source.name[lang] : ind.source.name);

function chartSpec(ind: BuiltIndicator, lang: Lang): ChartSpec {
  const series = Object.fromEntries(Object.entries(ind.series).map(([k, v]) => [k, v[lang]]));
  return {
    id: ind.id,
    title: ind.title[lang],
    subtitle: ind.subtitle[lang],
    unit: ind.unit,
    chart: ind.chart,
    baseline: ind.baseline ?? "zero",
    barLength: ind.bar_length ?? "value",
    geo: ind.geo ?? "national",
    series,
    colors: ind.colors,
    band: ind.band ? { from: ind.band.from, to: ind.band.to, label: ind.band.label[lang] } : null,
    source: { ...ind.source, name: srcName(ind, lang) },
    updated: ind.updated,
    notes: notesForPage(ind, lang),
  };
}

// The accessible version of the chart's note markers: plain page text, numbered like the
// labels, one line per number.
function notesList(ind: BuiltIndicator, lang: Lang) {
  const notes = notesForPage(ind, lang).filter((n, i, all) => all.findIndex((m) => m.number === n.number) === i);
  if (!notes.length) return "";
  const t = i18n[lang];
  const id = `${ind.id}-notes`;
  return `<section class="notes" aria-labelledby="${id}">
    <h4 id="${id}">${t.notes}</h4>
    <ol>${notes
      .map((n) => `<li><span class="note-when">${n.when}</span> <span class="note-kind">${n.kind}</span>: ${esc(n.text)}</li>`)
      .join("")}</ol>
  </section>`;
}

function seeAlso(ind: BuiltIndicator, lang: Lang, rel: string) {
  if (!ind.see_also?.length) return "";
  const links = ind.see_also.map((id) => `<a href="${rel}${lang}/chart/${id}/">${esc(byId.get(id)!.title[lang])}</a>`);
  return `<p class="see-also">${i18n[lang].seeAlso}: ${links.join(" · ")}</p>`;
}

// GitHub's new-issue page with the data-report form (.github/ISSUE_TEMPLATE/data-report.yml)
// and its fields filled in: the indicator, the reader's language and a title in it. The
// chart script adds the page the reader saw it on, which only the browser knows.
function reportUrl(ind: BuiltIndicator, lang: Lang) {
  const t = i18n[lang];
  const params = new URLSearchParams({
    template: "data-report.yml",
    title: `${t.reportTitlePrefix}: ${ind.title[lang]}`,
    indicator: ind.id,
    language: t.languageName,
  });
  return `${config.repo}/issues/new?${params}`;
}

function chartCard(ind: BuiltIndicator, lang: Lang, rel: string, { compact = false } = {}) {
  const t = i18n[lang];
  const href = `${rel}${lang}/chart/${ind.id}/`;
  return `<figure class="card chart-card${compact ? " compact" : ""}" id="${ind.id}" data-chart="${ind.id}">
  <figcaption>
    <h3><a href="${href}">${esc(ind.title[lang])}</a></h3>
    <p class="subtitle">${esc(ind.subtitle[lang])}</p>
    ${seeAlso(ind, lang, rel)}
  </figcaption>
  <div class="legend" aria-hidden="true"></div>
  <div class="plot" role="img" aria-label="${esc(ind.title[lang])}"><p class="muted">${t.loading}</p></div>
  <div class="table-view" hidden></div>
  ${notesList(ind, lang)}
  <div class="card-foot">
    <p class="source">${t.source}: <a href="${esc(ind.source.url)}">${esc(srcName(ind, lang))}</a> · ${esc(ind.source.license)}${ind.updated ? ` · ${t.updated} ${ind.updated}` : ""}${ind.latestYear ? ` · ${t.latestData} ${ind.latestYear}` : ""}</p>
    <div class="actions">
      <button type="button" data-action="table">${t.table}</button>
      <button type="button" data-action="png">PNG</button>
      <button type="button" data-action="svg">SVG</button>
      <a href="${rel}data/${ind.id}.csv" download>CSV</a>
      ${compact ? "" : `<button type="button" data-action="embed">${t.embed}</button>`}
      <a class="report" href="${esc(reportUrl(ind, lang))}">${t.report}</a>
    </div>
  </div>
</figure>`;
}

// ---------------------------------------------------------------- pages

function write(rel: string, html: string) {
  const file = path.join(DIST, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
}

function home(lang: Lang) {
  const rel = "../";
  const t = i18n[lang];
  const counts = topics.map((tp) => tp.indicators.filter((i) => i.hasData).length);
  const total = counts.reduce((a, b) => a + b, 0);
  const featured = topics.flatMap((tp) => tp.indicators.filter((i) => i.hasData).slice(0, 2));
  const body = `
<section class="hero">
  <h1>${esc(config.name[lang])}</h1>
  <p class="lede">${esc(config.tagline[lang])}</p>
  <p class="hero-meta">${total} ${t.charts} · ${topics.length} ${lang === "en" ? t.topics.toLowerCase() : t.topics} · ${t.reuse} <a href="${config.licenseUrl[lang]}">${config.license}</a></p>
</section>
<section id="topics" class="topic-grid">
${topics
  .map(
    (tp, i) => `  <a class="card topic-card" href="${rel}${lang}/${tp.topic.id}/">
    <h2>${esc(tp.topic.title[lang])}</h2>
    <p>${esc(tp.topic.intro[lang])}</p>
    <span class="count">${counts[i]} ${t.charts}</span>
  </a>`
  )
  .join("\n")}
</section>
<section class="featured">
${featured.map((ind) => chartCard(ind, lang, rel, { compact: true })).join("\n")}
</section>`;
  write(`${lang}/index.html`, page({ lang, rel, body, altPath: "", chartsJson: featured.map((i) => chartSpec(i, lang)) }));
}

function topicPage(tp: BuiltTopicFile, lang: Lang) {
  const rel = "../../";
  const ready = tp.indicators.filter((i) => i.hasData);
  const body = `
<section class="page-head">
  <h1>${esc(tp.topic.title[lang])}</h1>
  <p class="lede">${esc(tp.topic.intro[lang])}</p>
  ${ready.length ? `<nav class="toc">${ready.map((i) => `<a href="#${i.id}">${esc(i.title[lang])}</a>`).join("")}</nav>` : ""}
</section>
<section class="chart-list">
${ready.map((ind) => chartCard(ind, lang, rel)).join("\n")}
</section>`;
  write(
    `${lang}/${tp.topic.id}/index.html`,
    page({ lang, rel, title: tp.topic.title[lang], description: tp.topic.intro[lang], body, altPath: `${tp.topic.id}/`, chartsJson: ready.map((i) => chartSpec(i, lang)) })
  );
}

function singleChart(ind: BuiltIndicator, tp: BuiltTopicFile, lang: Lang) {
  const rel = "../../../";
  const body = `
<p class="crumb"><a href="${rel}${lang}/${tp.topic.id}/">← ${esc(tp.topic.title[lang])}</a></p>
<section class="chart-list single">
${chartCard(ind, lang, rel)}
</section>`;
  write(
    `${lang}/chart/${ind.id}/index.html`,
    page({ lang, rel, title: ind.title[lang], description: ind.subtitle[lang], body, altPath: `chart/${ind.id}/`, chartsJson: [chartSpec(ind, lang)] })
  );
}

function sourcesPage(lang: Lang) {
  const rel = "../../";
  const t = i18n[lang];
  const rows = topics.flatMap((tp) =>
    tp.indicators.map(
      (i) => `<tr><td>${esc(tp.topic.title[lang])}</td><td>${i.hasData ? `<a href="${rel}${lang}/chart/${i.id}/">${esc(i.title[lang])}</a>` : esc(i.title[lang])}</td><td><a href="${esc(i.source.url)}">${esc(srcName(i, lang))}</a></td><td>${i.updated ?? `<span class="muted">${t.comingSoon}</span>`}</td><td>${i.latestYear ?? ""}</td></tr>`
    )
  );
  const body = `
<section class="page-head">
  <h1>${t.sources}</h1>
  <p class="lede">${lang === "de"
    ? "Jedes Diagramm nennt seine Quelle. Wo möglich nutzen wir amtliche Statistik (Destatis, Eurostat, Bundesbehörden). Die Daten werden automatisch abgerufen; der Code dafür ist offen."
    : "Every chart names its source. Wherever possible we use official statistics (Destatis, Eurostat, federal agencies). The data is fetched automatically, and the code that does it is open."}</p>
</section>
<div class="table-scroll"><table class="data-table">
<thead><tr><th>${t.topics}</th><th>${t.chart}</th><th>${t.source}</th><th>${t.updated}</th><th>${t.latestDataHeading}</th></tr></thead>
<tbody>${rows.join("")}</tbody>
</table></div>`;
  write(`${lang}/sources/index.html`, page({ lang, rel, title: t.sources, body, altPath: "sources/" }));
}

function aboutPage(lang: Lang) {
  const rel = "../../";
  const t = i18n[lang];
  const body =
    lang === "de"
      ? `<section class="page-head prose">
  <h1>${t.about}</h1>
  <p class="lede">Gute Debatten brauchen gemeinsame Fakten. Diese Seite sammelt die wichtigsten Zahlen über Deutschland an einem Ort – verständlich aufbereitet, mit Quellen belegt und frei nutzbar.</p>
  <h2>Was ist das?</h2>
  <p>Eine Sammlung von Diagrammen zu Wirtschaft, Staatsfinanzen, Bevölkerung, Gesundheit, Energie, Klima, Wahlen, Kriminalität und Bildung – für Deutschland insgesamt und, wo möglich, für alle 16 Bundesländer.</p>
  <h2>Woher kommen die Daten?</h2>
  <p>Aus offenen, amtlichen Quellen: vor allem dem Statistischen Bundesamt (Destatis), Eurostat und Bundesbehörden, ergänzt um gepflegte offene Datensätze wie Our World in Data. Jedes Diagramm nennt seine Quelle. Eine vollständige Liste steht unter <a href="${rel}de/sources/">Datenquellen</a>.</p>
  <h2>Darf ich die Diagramme verwenden?</h2>
  <p>Ja. Unsere Diagramme und Texte stehen unter <a href="https://creativecommons.org/licenses/by/4.0/deed.de">CC BY 4.0</a>: Sie können sie herunterladen (PNG, SVG, CSV), einbetten und weiterverwenden – auch kommerziell –, solange Sie „Deutschland nach Zahlen“ und die Originalquelle nennen.</p>
  <p>Die Daten selbst gehören den Stellen, die sie veröffentlichen, und gelten unter deren Lizenzen – etwa CC BY 4.0 (Eurostat, Our World in Data) oder Datenlizenz Deutschland – Namensnennung 2.0 (Destatis). Einige Energiedaten, die Our World in Data aufbereitet, stammen von Dritten wie dem Energy Institute, mit eigenen Nutzungsbedingungen. Jedes Diagramm nennt und verlinkt seine Quelle; bitte nennen Sie diese bei jeder Weiterverwendung.</p>
  <h2>Dank</h2>
  <p>Die Idee stammt von Hannah Ritchie und ihrem Projekt <em>UK by Numbers</em>, das die wichtigsten Daten über das Vereinigte Königreich frei und verständlich zugänglich macht. Vielen Dank für die Inspiration! Dies ist ein unabhängiges Projekt für Deutschland und nicht mit ihr verbunden.</p>
  <p>Die Seite wurde mit Hilfe von Claude, einem KI-Assistenten von Anthropic, gebaut. Die Zahlen werden nicht von der KI erzeugt: Sie werden automatisch aus den genannten Quellen geladen.</p>
  <h2>Fehler gefunden?</h2>
  <p>Der gesamte Code und alle Daten liegen offen auf <a href="${config.repo}">GitHub</a>. Hinweise und Korrekturen sind willkommen.</p>
</section>`
      : `<section class="page-head prose">
  <h1>${t.about}</h1>
  <p class="lede">Good debates need shared facts. This site brings the most important numbers about Germany together in one place – clearly presented, sourced and free to use.</p>
  <h2>What is this?</h2>
  <p>A collection of charts on the economy, public finances, population, health, energy, climate, elections, crime and education – for Germany as a whole and, where possible, for all 16 federal states (Länder).</p>
  <h2>Where does the data come from?</h2>
  <p>From open, official sources: mainly the Federal Statistical Office (Destatis), Eurostat and federal agencies, complemented by well-maintained open datasets such as Our World in Data. Every chart names its source. The full list is on the <a href="${rel}en/sources/">data sources</a> page.</p>
  <h2>Can I use the charts?</h2>
  <p>Yes. Our charts and text are licensed <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>: you can download them (PNG, SVG, CSV), embed them and reuse them – commercially too – as long as you credit "Germany by Numbers" and the original source.</p>
  <p>The data itself belongs to the organisations that publish it and stays under their licences, such as CC BY 4.0 (Eurostat, Our World in Data) or the Data Licence Germany – Attribution 2.0 (Destatis). Some energy data processed by Our World in Data comes from third parties such as the Energy Institute, with their own terms. Every chart names and links its source; please credit it whenever you reuse the data.</p>
  <h2>Thanks</h2>
  <p>The idea comes from Hannah Ritchie and her project <em>UK by Numbers</em>, which makes the key data about the United Kingdom free and easy to understand. Thank you for the inspiration! This is an independent project for Germany and is not affiliated with her.</p>
  <p>The site was built with help from Claude, an AI assistant made by Anthropic. The numbers are not generated by AI: they are downloaded automatically from the sources named on each chart.</p>
  <h2>Found a mistake?</h2>
  <p>All code and data are open on <a href="${config.repo}">GitHub</a>. Suggestions and corrections are welcome.</p>
</section>`;
  write(`${lang}/about/index.html`, page({ lang, rel, title: t.about, body, altPath: "about/" }));
}

// ---------------------------------------------------------------- build

// TypeScript source as JavaScript, by Node's own type stripping: each type becomes
// whitespace, so the code keeps its lines. Node 22 marks it experimental and warns
// on first use; the build says nothing about it, as the ADR has made the choice.
function stripTypes(source: string) {
  const emitWarning = process.emitWarning;
  process.emitWarning = () => {};
  try {
    return stripTypeScriptTypes(source);
  } finally {
    process.emitWarning = emitWarning;
  }
}


fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
// The assets as they are, but the chart script: its TypeScript source is published as
// the plain classic script assets/chart.js, its types stripped (see docs/adr/0002).
fs.cpSync(path.join(ROOT, "site/assets"), path.join(DIST, "assets"), { recursive: true, filter: (src) => !src.endsWith(".ts") });
fs.writeFileSync(path.join(DIST, "assets/chart.js"), stripTypes(fs.readFileSync(path.join(ROOT, "site/assets/chart.ts"), "utf8")));
fs.mkdirSync(path.join(DIST, "assets/vendor"), { recursive: true });
fs.copyFileSync(path.join(ROOT, "node_modules/d3/dist/d3.min.js"), path.join(DIST, "assets/vendor/d3.min.js"));
fs.copyFileSync(path.join(ROOT, "node_modules/@observablehq/plot/dist/plot.umd.min.js"), path.join(DIST, "assets/vendor/plot.umd.min.js"));
fs.cpSync(DATA, path.join(DIST, "data"), { recursive: true });

for (const lang of LANGS) {
  home(lang);
  for (const tp of topics) {
    topicPage(tp, lang);
    for (const ind of tp.indicators.filter((i) => i.hasData)) singleChart(ind, tp, lang);
  }
  sourcesPage(lang);
  aboutPage(lang);
}

// Root: send visitors to their language.
write(
  "index.html",
  `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${esc(config.name.de)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<script>location.replace((navigator.language||"de").toLowerCase().startsWith("de")?"de/":"en/");</script>
<meta http-equiv="refresh" content="1; url=de/"></head>
<body><p><a href="de/">Deutsch</a> · <a href="en/">English</a></p></body></html>`
);
fs.writeFileSync(path.join(DIST, ".nojekyll"), "");

const n = topics.flatMap((t) => t.indicators);
console.log(`Built ${n.filter((i) => i.hasData).length}/${n.length} charts in ${LANGS.length} languages -> ${path.relative(ROOT, DIST)}/`);

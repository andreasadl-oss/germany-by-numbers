// The shapes the site passes around, written down once. The site generator and the
// chart script share them; imports from here are type-only, so nothing reaches the browser.
// They describe the indicator JSON files (indicators/*.json) and data files (data/*.csv)
// as they are; the formats don't change. See CONTEXT.md for the words.

/** The site's languages. */
export type Lang = "de" | "en";

/** Text in both languages, e.g. a title or a series name. */
export type Bilingual = { de: string; en: string };

/** A Land's NUTS 1 code, DE1–DEG. */
export type LandCode =
  | "DE1" | "DE2" | "DE3" | "DE4" | "DE5" | "DE6" | "DE7" | "DE8"
  | "DE9" | "DEA" | "DEB" | "DEC" | "DED" | "DEE" | "DEF" | "DEG";

/** Where a data row belongs: Germany as a whole, or one Land. */
export type Geo = "DE" | LandCode;

/** One row of a tidy data file: year,geo,series,value. */
export type DataRow = { year: number; geo: Geo; series: string; value: number };

/** How an indicator is drawn. */
export type ChartKind = "line" | "area" | "bar-time" | "bar-latest";

/** Why a note marks a year: the source changed method (break), something
 *  happened (event), or the year's figure is counted differently (data). */
export type NoteKind = "break" | "event" | "data";

/** A marker on an indicator at a year, or a year range up to `to_year`. */
export type Note = { year: number; to_year?: number; kind: NoteKind; text: Bilingual };

/** Where a line or bar-time chart's y-axis starts. */
export type Baseline = "zero" | "data";

/** What a bar-latest chart's bars show: each series' value, or its share of the whole. */
export type BarLength = "value" | "share";

/** An indicator's data covers Germany as a whole or each Land. */
export type GeoLevel = "national" | "laender";

/** The organisation an indicator's data comes from; a name in one language
 *  is used for both. */
export type Source = { name: string | Bilingual; url: string; license: string };

/** The shaded, named gap between two series of a line chart (to − from). */
export type Band = { from: string; to: string; label: Bilingual };

/** One indicator as defined in indicators/<topic>.json. */
export type Indicator = {
  id: string;
  title: Bilingual;
  subtitle: Bilingual;
  unit: string;
  chart: ChartKind;
  /** Series key (as in the data file) → its name. */
  series: Record<string, Bilingual>;
  /** Series key → colour name from the chart script's palette. */
  colors?: Record<string, string>;
  source: Source;
  /** How the data pipeline fetches the data; read only by pipeline/fetch.py. */
  fetch?: { type: string; [option: string]: unknown };
  /** How many years the newest year may lie behind the current one before the
   *  data check warns (default 2); read only by pipeline/check.py. */
  max_lag_years?: number;
  /** The largest change between two neighbouring values of a series, in percent of the
   *  earlier one, before the data check warns (default 50); read only by pipeline/check.py. */
  max_jump_percent?: number;
  geo?: GeoLevel;
  baseline?: Baseline;
  bar_length?: BarLength;
  band?: Band;
  notes?: Note[];
  /** Ids of related indicators linked from this one's card. */
  see_also?: string[];
};

/** A topic as defined at the head of indicators/<topic>.json. */
export type Topic = { id: string; order: number; title: Bilingual; intro: Bilingual };

/** One indicators/<topic>.json file. */
export type TopicFile = { topic: Topic; indicators: Indicator[] };

/** An indicator with the fields the site generator adds while building. */
export type BuiltIndicator = Indicator & {
  /** The topic's id. */
  topic: string;
  /** Whether data/<id>.csv exists. */
  hasData: boolean;
  /** When the data was last fetched (YYYY-MM-DD), from data/_status.json. */
  updated: string | null;
  /** The newest year in data/<id>.csv, or null without data. */
  latestYear: number | null;
};

/** A topic file once the generator has added its fields to the indicators. */
export type BuiltTopicFile = { topic: Topic; indicators: BuiltIndicator[] };

/** data/_status.json: what the last refresh fetched, per indicator id. */
export type Status = Record<string, { rows: number; updated: string; years: [number, number] }>;

/** A note as the chart script draws it. */
export type NoteSpec = {
  year: number;
  to_year: number | undefined;
  style: NoteKind;
  /** The number the chart and the notes list give it. Notes of one kind with the
   *  same text share a number. */
  number: number;
  /** The years of its number: "2005", "2001–2003" or, shared, "2003, 2005, 2008". */
  when: string;
  /** The kind's label in the page's language, e.g. "Break in series". */
  kind: string;
  text: string;
};

/** What the browser needs to draw one chart, in the page's language only.
 *  The generator writes these into each page as window.__CHARTS__. */
export type ChartSpec = {
  id: string;
  title: string;
  subtitle: string;
  unit: string;
  chart: ChartKind;
  baseline: Baseline;
  barLength: BarLength;
  geo: GeoLevel;
  series: Record<string, string>;
  colors: Record<string, string> | undefined;
  band: { from: string; to: string; label: string } | null;
  source: { name: string; url: string; license: string };
  updated: string | null;
  notes: NoteSpec[];
};

/** The page's labels in one language, from site/i18n.json. */
export type Labels = (typeof import("./i18n.json"))["de"];

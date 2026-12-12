// Browser test harness: build the site, serve it, open pages in headless Chromium.
// Tests assert only on what a reader sees (text, chart SVG, element boxes).
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import type { AddressInfo } from "node:net";
import type { Browser, Page } from "playwright";
import type { Indicator, Lang, TopicFile } from "../site/types.ts";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const WIDTHS = { phone: 390, desktop: 1280 };
/** A 320 px phone: narrower than a chart's 280 px minimum drawing width plus the
 *  page margins, so the chart is shown smaller than it is drawn. */
export const NARROW = 320;
export const LANGS: Lang[] = ["de", "en"];

const run = promisify(execFile);

/** An indicator's data file as rows: [{ year, geo, series, value }], value a number. */
export const dataRows = (id: string): { year: number; geo: string; series: string; value: number }[] =>
  fs.readFileSync(path.join(ROOT, "data", `${id}.csv`), "utf8").trim().split(/\r?\n/).slice(1)
    .map((line) => { const [year, geo, series, value] = line.split(","); return { year: Number(year), geo, series, value: Number(value) }; });

/** Whether an indicator has a data file, so the site shows it. */
export const hasData = (id: string): boolean => fs.existsSync(path.join(ROOT, "data", `${id}.csv`));

/** The newest year in an indicator's data file. */
export const latestYear = (id: string): number => Math.max(...dataRows(id).map((r) => r.year));

/** An indicator's values in its latest year, from its data file: { series: value }. */
export function latestValues(id: string): Record<string, number> {
  const rows = dataRows(id);
  const year = latestYear(id);
  return Object.fromEntries(rows.filter((r) => r.year === year).map((r) => [r.series, r.value]));
}

/** Every indicator definition on the real site, in indicators/*.json. */
export const definitions = (): Indicator[] =>
  fs.readdirSync(path.join(ROOT, "indicators"))
    .flatMap((f) => (JSON.parse(fs.readFileSync(path.join(ROOT, "indicators", f), "utf8")) as TopicFile).indicators);

/** An element's box on the page. */
export type Box = { left: number; right: number; top: number; bottom: number };

/** Whether boxes `a` and `b` overlap. */
export const overlaps = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Whether box `a` lies inside box `b`, give or take half a pixel. */
export const inside = (a: Box, b: Box): boolean => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;

/** Where a build reads its indicator definitions and data; each defaults to the real one. */
export type SiteSources = { indicators?: string; data?: string };

/** Build the site into a fresh temp folder and return its path. `indicators`/`data`
 *  default to the real ones. If the build fails, the error message is its stderr. */
export async function buildSite({ indicators, data }: SiteSources = {}): Promise<string> {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "gbn-site-"));
  const args = [path.join(ROOT, "site/build.ts"), "--out", out];
  if (indicators) args.push("--indicators", indicators);
  if (data) args.push("--data", data);
  try {
    await run(process.execPath, args, { cwd: ROOT });
  } catch (e) {
    fs.rmSync(out, { recursive: true, force: true });
    const err = e as Error & { stderr?: string };
    throw new Error(err.stderr || err.message);
  }
  return out;
}

/** A fixture's indicators and data folders, for buildSite or servedSite. */
export const fixture = (name: string): Required<SiteSources> => ({
  indicators: path.join(ROOT, "test/fixtures", name, "indicators"),
  data: path.join(ROOT, "test/fixtures", name, "data"),
});

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".csv": "text/csv", ".svg": "image/svg+xml", ".json": "application/json" };

/** Serve a folder on a free local port. Returns { url, close }. */
export async function serve(dir: string): Promise<Site> {
  const server = http.createServer((req, res) => {
    let file = path.join(dir, decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname));
    if (!file.startsWith(dir)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) return res.writeHead(404).end("Not found");
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/`, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

/** A chart's SVG as Observable Plot draws it. Tests read positions off its x and y scales. */
export type PlotSvg = SVGSVGElement & { scale(name: "x" | "y"): { apply(value: unknown): number; domain: number[] } };

/** The domain of a chart's x or y scale, as its plot draws it. */
export const scaleDomain = (page: Page, axis: "x" | "y"): Promise<number[]> =>
  page.locator("figure[data-chart] .plot svg").first().evaluate((svg, a) => (svg as PlotSvg).scale(a).domain, axis);

/** A built site being served; see servedSite. */
export type Site = { url: string; close: () => Promise<void> };

/** Build and serve a site. `close()` stops the server and deletes the build. */
export async function servedSite(opts?: SiteSources): Promise<Site> {
  const out = await buildSite(opts);
  const site = await serve(out);
  return { url: site.url, close: async () => { await site.close(); fs.rmSync(out, { recursive: true, force: true }); } };
}

/** Start Chromium. Uses the browser for this Playwright version, or a shared one
 *  at $PLAYWRIGHT_BROWSERS_PATH/chromium (cloud sessions) when that is all there is.
 *  Chromium puts a socket file in the temp folder and crashes ("Socket path too
 *  long") past ~108 bytes, so a long $TMPDIR (agent scratch folders) falls back to /tmp. */
export async function launch(): Promise<Browser> {
  let executablePath: string | undefined;
  const shared = process.env.PLAYWRIGHT_BROWSERS_PATH && path.join(process.env.PLAYWRIGHT_BROWSERS_PATH, "chromium");
  if (!fs.existsSync(chromium.executablePath()) && shared && fs.existsSync(shared)) executablePath = shared;
  const env = os.tmpdir().length > 60 ? { ...process.env, TMPDIR: "/tmp" } : undefined;
  return chromium.launch({ executablePath, env });
}

/** Open a page at a given width and scroll every chart into view so lazy charts
 *  draw. Fails if a chart doesn't draw. */
export async function open(browser: Browser, url: string, width: number): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  try {
    const res = await page.goto(url);
    if (!res?.ok()) throw new Error(`${url}: HTTP ${res?.status()}`);
    for (const fig of await page.locator("figure[data-chart]").all()) {
      await fig.scrollIntoViewIfNeeded();
      await fig.locator(".plot svg").first().waitFor({ timeout: 10_000 }).catch(async () => {
        throw new Error(`${url}: chart "${await fig.getAttribute("data-chart")}" did not draw`);
      });
    }
    return page;
  } catch (e) {
    await page.close();
    throw e;
  }
}

/** Open a page, run `fn(page)`, and always close the page afterwards. */
export async function withPage<T>(browser: Browser, url: string, width: number, fn: (page: Page) => Promise<T>): Promise<T> {
  const page = await open(browser, url, width);
  try {
    return await fn(page);
  } finally {
    await page.close();
  }
}

/** A page width and language to test at. */
export type PageKind = { name: string; width: number; lang: Lang };

/** Call `fn({ name, width, lang })` for every page width and language. */
export const pages = (fn: (page: PageKind) => void): void => {
  for (const [name, width] of Object.entries(WIDTHS)) {
    for (const lang of LANGS) fn({ name, width, lang });
  }
};

/** A number as a reader of that language reads it: "334.065", "19,5 %", "19.5%",
 *  "−2", "1,5 Mio." or "1.5M". */
export function readNumber(text: string, lang: Lang): number {
  let s = text.trim().replace(/%$/, "").trim();
  const millions = /(Mio\.|M)$/.test(s);
  s = s.replace(/\s*(Mio\.|M)$/, "").replace(/[\s−]/g, (c) => (c === "−" ? "-" : ""));
  s = lang === "de" ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  const n = Number(s);
  return millions ? n * 1e6 : n;
}

/** `value`, failing the test if it is missing (null or undefined); `what` names
 *  what is missing, for the failure message. */
export function found<T>(value: T | null | undefined, what: string): T {
  assert.ok(value != null, `${what} is missing`);
  return value;
}

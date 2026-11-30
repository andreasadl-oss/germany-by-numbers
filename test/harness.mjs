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
/** @import { Browser, Page } from "playwright" */
/** @import { Indicator, Lang } from "../site/types.ts" */

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const WIDTHS = { phone: 390, desktop: 1280 };
/** @type {Lang[]} */
export const LANGS = ["de", "en"];

const run = promisify(execFile);

/** An indicator's data file as rows: [{ year, series, value }], value a number.
 *  @param {string} id */
export const dataRows = (id) =>
  fs.readFileSync(path.join(ROOT, "data", `${id}.csv`), "utf8").trim().split(/\r?\n/).slice(1)
    .map((line) => { const [year, , series, value] = line.split(","); return { year: Number(year), series, value: Number(value) }; });

/** Every indicator definition on the real site, in indicators/*.json. */
export const definitions = () =>
  fs.readdirSync(path.join(ROOT, "indicators"))
    .flatMap((f) => /** @type {Indicator[]} */ (JSON.parse(fs.readFileSync(path.join(ROOT, "indicators", f), "utf8")).indicators));

/** An element's box on the page.
 *  @typedef {{ left: number, right: number, top: number, bottom: number }} Box */

/** Whether boxes `a` and `b` overlap.
 *  @param {Box} a
 *  @param {Box} b */
export const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Whether box `a` lies inside box `b`, give or take half a pixel.
 *  @param {Box} a
 *  @param {Box} b */
export const inside = (a, b) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;

/** Build the site into a fresh temp folder and return its path. `indicators`/`data`
 *  default to the real ones. If the build fails, the error message is its stderr.
 *  @param {{ indicators?: string, data?: string }} [opts] */
export async function buildSite({ indicators, data } = {}) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "gbn-site-"));
  const args = [path.join(ROOT, "site/build.mjs"), "--out", out];
  if (indicators) args.push("--indicators", indicators);
  if (data) args.push("--data", data);
  try {
    await run(process.execPath, args, { cwd: ROOT });
  } catch (e) {
    fs.rmSync(out, { recursive: true, force: true });
    const err = /** @type {Error & { stderr?: string }} */ (e);
    throw new Error(err.stderr || err.message);
  }
  return out;
}

/** A fixture's indicators and data folders, for buildSite or servedSite.
 *  @param {string} name */
export const fixture = (name) => ({
  indicators: path.join(ROOT, "test/fixtures", name, "indicators"),
  data: path.join(ROOT, "test/fixtures", name, "data"),
});

/** @type {Record<string, string>} */
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".csv": "text/csv", ".svg": "image/svg+xml", ".json": "application/json" };

/** Serve a folder on a free local port. Returns { url, close }.
 *  @param {string} dir
 *  @returns {Promise<Site>} */
export async function serve(dir) {
  const server = http.createServer((req, res) => {
    let file = path.join(dir, decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname));
    if (!file.startsWith(dir)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) return res.writeHead(404).end("Not found");
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await /** @type {Promise<void>} */ (new Promise((resolve) => server.listen(0, "127.0.0.1", resolve)));
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  return { url: `http://127.0.0.1:${port}/`, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

/** A chart's SVG as Observable Plot draws it. Tests read positions off its x and y scales.
 *  @typedef {SVGSVGElement & { scale(name: "x" | "y"): { apply(value: unknown): number, domain: number[] } }} PlotSvg */

/** A built site being served; see servedSite.
 *  @typedef {{ url: string, close: () => Promise<void> }} Site */

/** Build and serve a site. `close()` stops the server and deletes the build.
 *  @param {{ indicators?: string, data?: string }} [opts]
 *  @returns {Promise<Site>} */
export async function servedSite(opts) {
  const out = await buildSite(opts);
  const site = await serve(out);
  return { url: site.url, close: async () => { await site.close(); fs.rmSync(out, { recursive: true, force: true }); } };
}

/** Start Chromium. Uses the browser for this Playwright version, or a shared one
 *  at $PLAYWRIGHT_BROWSERS_PATH/chromium (cloud sessions) when that is all there is.
 *  Chromium puts a socket file in the temp folder and crashes ("Socket path too
 *  long") past ~108 bytes, so a long $TMPDIR (agent scratch folders) falls back to /tmp. */
export async function launch() {
  /** @type {string | undefined} */
  let executablePath;
  const shared = process.env.PLAYWRIGHT_BROWSERS_PATH && path.join(process.env.PLAYWRIGHT_BROWSERS_PATH, "chromium");
  if (!fs.existsSync(chromium.executablePath()) && shared && fs.existsSync(shared)) executablePath = shared;
  const env = os.tmpdir().length > 60 ? { ...process.env, TMPDIR: "/tmp" } : undefined;
  return chromium.launch({ executablePath, env });
}

/** Open a page at a given width and scroll every chart into view so lazy charts
 *  draw. Fails if a chart doesn't draw.
 *  @param {Browser} browser
 *  @param {string} url
 *  @param {number} width */
export async function open(browser, url, width) {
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

/** Open a page, run `fn(page)`, and always close the page afterwards.
 *  @template T
 *  @param {Browser} browser
 *  @param {string} url
 *  @param {number} width
 *  @param {(page: Page) => Promise<T>} fn
 *  @returns {Promise<T>} */
export async function withPage(browser, url, width, fn) {
  const page = await open(browser, url, width);
  try {
    return await fn(page);
  } finally {
    await page.close();
  }
}

/** A page width and language to test at.
 *  @typedef {{ name: string, width: number, lang: Lang }} PageKind */

/** Call `fn({ name, width, lang })` for every page width and language.
 *  @param {(page: PageKind) => void} fn */
export const pages = (fn) => {
  for (const [name, width] of Object.entries(WIDTHS)) {
    for (const lang of LANGS) fn({ name, width, lang });
  }
};

/** A number as a reader of that language reads it: "334.065", "19,5 %", "19.5%",
 *  "−2", "1,5 Mio." or "1.5M".
 *  @param {string} text
 *  @param {Lang} lang */
export function readNumber(text, lang) {
  let s = text.trim().replace(/%$/, "").trim();
  const millions = /(Mio\.|M)$/.test(s);
  s = s.replace(/\s*(Mio\.|M)$/, "").replace(/[\s−]/g, (c) => (c === "−" ? "-" : ""));
  s = lang === "de" ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  const n = Number(s);
  return millions ? n * 1e6 : n;
}

/** `value`, failing the test if it is missing (null or undefined).
 *  @template T
 *  @param {T | null | undefined} value
 *  @param {string} what  what is missing, for the failure message
 *  @returns {T} */
export function found(value, what) {
  assert.ok(value != null, `${what} is missing`);
  return value;
}

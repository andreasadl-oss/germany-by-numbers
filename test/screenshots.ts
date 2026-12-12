// Screenshots of every topic page and single-chart page, in both languages, at the
// phone and desktop widths, and a pixel comparison of two such sets. The pull
// request check (.github/workflows/pr.yml) shoots the base branch's site and the
// pull request's, compares them and writes the changed pages to the job summary.
//
//   node test/screenshots.ts shoot <built site> <out dir>
//   node test/screenshots.ts compare <base dir> <head dir> <diff dir>   (prints Markdown)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { launch, LANGS, open, serve, WIDTHS } from "./harness.ts";

/** How far a pixel's colour may move before it counts as changed (pixelmatch's
 *  threshold: 0 is exact, 1 anything goes). Anti-aliased edges are never counted. */
export const COLOUR_THRESHOLD = 0.1;

/** The topic pages and single-chart pages of a built site, as paths such as
 *  "de/economy/" and "en/chart/inflation/": the pages that list charts. The home
 *  page (a few featured charts), sources and about pages are left out. */
export function chartPages(site: string): string[] {
  return LANGS.flatMap((lang) =>
    (fs.readdirSync(path.join(site, lang), { recursive: true }) as string[])
      .filter((f) => path.basename(f) === "index.html")
      .filter((f) => fs.readFileSync(path.join(site, lang, f), "utf8").includes('class="chart-list'))
      .map((f) => `${lang}/${path.dirname(f).split(path.sep).join("/")}/`)
  ).sort();
}

/** A screenshot's file, relative to its set: "<page>/<width>.png". */
const shotFile = (page: string, width: number) => `${page}${width}.png`;

/** Full-page screenshots of every chart page of the built site in `site`, at each
 *  width, into `out`. Returns the files written, relative to `out`. */
export async function shoot(site: string, out: string): Promise<string[]> {
  const server = await serve(path.resolve(site));
  const browser = await launch();
  const files: string[] = [];
  try {
    for (const page of chartPages(site)) {
      for (const width of Object.values(WIDTHS)) {
        const tab = await open(browser, server.url + page, width);
        try {
          await tab.evaluate(() => document.fonts.ready);
          const file = shotFile(page, width);
          fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
          await tab.screenshot({ path: path.join(out, file), fullPage: true, animations: "disabled", caret: "hide" });
          files.push(file);
        } finally {
          await tab.close();
        }
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }
  return files;
}

/** How one screenshot differs between base and head: a share of its pixels, or a
 *  page that only one side has. */
export type Change = { page: string; width: number } & ({ kind: "changed"; share: number } | { kind: "added" } | { kind: "removed" });

/** Every PNG under `dir`, relative to it, with "/" separators. */
const pngs = (dir: string): string[] =>
  fs.existsSync(dir)
    ? (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".png")).map((f) => f.split(path.sep).join("/"))
    : [];

/** An image on a canvas of `width` × `height`, the rest transparent, so two
 *  screenshots of different sizes can be compared. */
function padded(img: PNG, width: number, height: number): PNG {
  if (img.width === width && img.height === height) return img;
  const out = new PNG({ width, height });
  PNG.bitblt(img, out, 0, 0, img.width, img.height, 0, 0);
  return out;
}

/** Compare the screenshot sets `base` and `head` (as `shoot` writes them). Writes an
 *  image of each changed screenshot's differences to `diffs`, at the same path.
 *  Returns the screenshots that differ, and how many were compared. */
export function compare(base: string, head: string, diffs: string): { changes: Change[]; total: number } {
  const before = new Set(pngs(base));
  const after = new Set(pngs(head));
  const all = [...new Set([...before, ...after])].sort();
  const changes: Change[] = [];
  for (const file of all) {
    const match = /^(.*\/)(\d+)\.png$/.exec(file);
    if (!match) continue;
    const page = match[1];
    const width = Number(match[2]);
    if (!before.has(file)) { changes.push({ page, width, kind: "added" }); continue; }
    if (!after.has(file)) { changes.push({ page, width, kind: "removed" }); continue; }
    const a = PNG.sync.read(fs.readFileSync(path.join(base, file)));
    const b = PNG.sync.read(fs.readFileSync(path.join(head, file)));
    const w = Math.max(a.width, b.width);
    const h = Math.max(a.height, b.height);
    const diff = new PNG({ width: w, height: h });
    const pixels = pixelmatch(padded(a, w, h).data, padded(b, w, h).data, diff.data, w, h, { threshold: COLOUR_THRESHOLD });
    if (pixels === 0) continue;
    changes.push({ page, width, kind: "changed", share: pixels / (w * h) });
    fs.mkdirSync(path.dirname(path.join(diffs, file)), { recursive: true });
    fs.writeFileSync(path.join(diffs, file), PNG.sync.write(diff));
  }
  return { changes, total: all.length };
}

/** A change as a table cell: "0.42 % of pixels", "new page", "page removed". */
function cell(change: Change | undefined): string {
  if (!change) return "–";
  if (change.kind === "added") return "new page";
  if (change.kind === "removed") return "page removed";
  const pct = change.share * 100;
  return `${pct < 0.01 ? "< 0.01" : pct.toFixed(2)} % of pixels`;
}

/** The job summary: a table of the pages with a changed screenshot, one column per width. */
export function summary({ changes, total }: { changes: Change[]; total: number }): string {
  const head = "### Screenshots\n\n";
  if (!changes.length) return `${head}No page changed visibly (${total} screenshots compared).\n`;
  const widths = Object.values(WIDTHS);
  const pages = [...new Set(changes.map((c) => c.page))].sort();
  const rows = pages.map((page) =>
    `| \`${page}\` | ${widths.map((w) => cell(changes.find((c) => c.page === page && c.width === w))).join(" | ")} |`
  );
  return [
    `${head}${pages.length} ${pages.length === 1 ? "page" : "pages"} changed visibly (${changes.length} of ${total} screenshots). The screenshots and the diffs are in the workflow run's \`screenshots\` artifact.`,
    "",
    `| Page | ${widths.map((w) => `${w} px`).join(" | ")} |`,
    `|---|${widths.map(() => "---").join("|")}|`,
    ...rows,
    "",
  ].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "shoot" && args.length === 2) {
    const files = await shoot(args[0], args[1]);
    console.error(`${files.length} screenshots in ${args[1]}`);
  } else if (command === "compare" && args.length === 3) {
    process.stdout.write(summary(compare(args[0], args[1], args[2])));
  } else {
    console.error("usage: node test/screenshots.ts shoot <built site> <out dir>\n       node test/screenshots.ts compare <base dir> <head dir> <diff dir>");
    process.exit(2);
  }
}

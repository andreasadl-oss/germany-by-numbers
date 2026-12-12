import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { PNG } from "pngjs";
import { buildSite, fixture } from "./harness.ts";
import { chartPages, compare, shoot, summary } from "./screenshots.ts";

const temp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), "gbn-shots-"));

/** A screenshot set's file: a plain image of one colour. */
function writePng(dir: string, file: string, { width = 20, height = 20, grey = 255 } = {}): void {
  const png = new PNG({ width, height });
  png.data.fill(grey);
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), PNG.sync.write(png));
}

describe("the screenshots of a pull request", () => {
  const dirs: string[] = [];
  let base: string, same: string, changed: string, site: string, changedSite: string;

  before(async () => {
    // The fixture site, and the same site with one value changed, so its chart
    // draws differently.
    const data = temp();
    fs.cpSync(fixture("planned").data, data, { recursive: true });
    const csv = path.join(data, "fixture-ready.csv");
    fs.writeFileSync(csv, fs.readFileSync(csv, "utf8").replace("2004,DE,A,14", "2004,DE,A,30"));
    site = await buildSite(fixture("planned"));
    changedSite = await buildSite({ indicators: fixture("planned").indicators, data });
    [base, same, changed] = [temp(), temp(), temp()];
    dirs.push(data, site, changedSite, base, same, changed);
    await shoot(site, base);
    await shoot(site, same);
    await shoot(changedSite, changed);
  });
  after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

  test("cover every topic page and single-chart page, in both languages, and nothing else", () => {
    assert.deepEqual(chartPages(site), ["de/chart/fixture-ready/", "de/fixture-topic/", "en/chart/fixture-ready/", "en/fixture-topic/"]);
  });

  test("are taken at the phone and the desktop width", () => {
    assert.ok(fs.existsSync(path.join(base, "de/fixture-topic/390.png")));
    assert.ok(fs.existsSync(path.join(base, "en/chart/fixture-ready/1280.png")));
    assert.equal(PNG.sync.read(fs.readFileSync(path.join(base, "en/chart/fixture-ready/1280.png"))).width, 1280);
  });

  test("of a site that looks the same report no changed pages", () => {
    const diffs = temp();
    dirs.push(diffs);
    const result = compare(base, same, diffs);
    assert.deepEqual(result, { changes: [], total: 8 });
    assert.match(summary(result), /No page changed visibly \(8 screenshots compared\)/);
  });

  test("of a site whose chart changed list every page that shows it, with a diff image of each", () => {
    const diffs = temp();
    dirs.push(diffs);
    const result = compare(base, changed, diffs);
    assert.deepEqual(result.changes.map((c) => `${c.page}${c.width} ${c.kind}`), [
      "de/chart/fixture-ready/1280 changed", "de/chart/fixture-ready/390 changed",
      "de/fixture-topic/1280 changed", "de/fixture-topic/390 changed",
      "en/chart/fixture-ready/1280 changed", "en/chart/fixture-ready/390 changed",
      "en/fixture-topic/1280 changed", "en/fixture-topic/390 changed",
    ]);
    assert.ok(fs.existsSync(path.join(diffs, "en/fixture-topic/390.png")));
    const text = summary(result);
    assert.match(text, /4 pages changed visibly \(8 of 8 screenshots\)/);
    assert.match(text, /\| `de\/fixture-topic\/` \| [\d.]+ % of pixels \| [\d.]+ % of pixels \|/);
  });
});

describe("comparing two screenshot sets", () => {
  test("names a page only the pull request has as new, and one only the base has as removed", () => {
    const [base, head, diffs] = [temp(), temp(), temp()];
    writePng(base, "en/kept/390.png");
    writePng(head, "en/kept/390.png");
    writePng(base, "en/gone/390.png");
    writePng(head, "en/new/1280.png");
    const result = compare(base, head, diffs);
    assert.deepEqual(result.changes, [
      { page: "en/gone/", width: 390, kind: "removed" },
      { page: "en/new/", width: 1280, kind: "added" },
    ]);
    assert.match(summary(result), /\| `en\/gone\/` \| page removed \| – \|/);
    assert.match(summary(result), /\| `en\/new\/` \| – \| new page \|/);
    for (const d of [base, head, diffs]) fs.rmSync(d, { recursive: true, force: true });
  });

  test("counts a page that grew longer as changed, by the share of pixels that differ", () => {
    const [base, head, diffs] = [temp(), temp(), temp()];
    writePng(base, "de/topic/390.png", { height: 30 });
    writePng(head, "de/topic/390.png", { height: 40 });
    const { changes } = compare(base, head, diffs);
    assert.equal(changes.length, 1);
    assert.equal(changes[0].kind === "changed" && changes[0].share, 0.25);
    for (const d of [base, head, diffs]) fs.rmSync(d, { recursive: true, force: true });
  });

  test("ignores a colour difference below the threshold", () => {
    const [base, head, diffs] = [temp(), temp(), temp()];
    writePng(base, "de/topic/390.png", { grey: 255 });
    writePng(head, "de/topic/390.png", { grey: 254 });
    assert.deepEqual(compare(base, head, diffs).changes, []);
    for (const d of [base, head, diffs]) fs.rmSync(d, { recursive: true, force: true });
  });
});

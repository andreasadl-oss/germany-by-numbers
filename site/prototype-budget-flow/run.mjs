// PROTOTYPE, throwaway (issue #106). Builds the site, puts the prototype card first on the
// Economy page and serves it:  npm run prototype:budget-flow
// With --single <file> it writes one shareable HTML file (page head and prototype only).
import fs from "node:fs";
import path from "node:path";
import { buildSite, serve, ROOT } from "../../test/harness.ts";
const read = (...p) => fs.readFileSync(path.join(...p), "utf8");
const here = import.meta.dirname, dist = await buildSite();
const sankey = read(ROOT, "node_modules/d3-sankey/dist/d3-sankey.min.js"), css = read(here, "card.css"), js = `window.__BUDGETS__=${read(here, "budgets.json")};\n${read(here, "card.js")}`;
const card = `<figure class="card chart-card" id="budget-flow-prototype"></figure>`;
const single = process.argv.indexOf("--single");
if (single > 0) {
  const page = read(dist, "de/economy/index.html");
  const head = page.match(/<div class="page-head">[\s\S]*?<\/h1>/)?.[0] ?? `<div class="page-head"><h1>Wirtschaft</h1>`;
  fs.writeFileSync(process.argv[single + 1], `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Budget flow prototype</title>
<meta name="claude:search" content="Prototype with four Sankey and alluvial chart designs of German government revenue and spending in 2024, from taxes and social contributions to pensions, health and education. A bar at the bottom switches between designs, German and English, and a phone-width view.">
<style>${read(dist, "assets/style.css")}${css}</style></head><body><main class="wrap">${head}</div>${card}</main>
<script>${read(dist, "assets/vendor/d3.min.js")}</script><script>${sankey}</script><script>${js}</script></body></html>`);
  fs.rmSync(dist, { recursive: true });
} else {
  for (const lang of ["de", "en"]) {
    const file = path.join(dist, lang, "economy/index.html"), html = fs.readFileSync(file, "utf8");
    const out = html.replace(/<section class="chart-list">/, (m) => m + card).replace("</head>", () => `<style>${css}</style></head>`)
      .replace("</body>", () => `<script>${sankey}</script><script>${js}</script></body>`);
    if (!out.includes(card)) throw new Error("no chart list on the Economy page");
    fs.writeFileSync(file, out);
  }
  const { url } = await serve(dist);
  console.log(`${url}de/economy/?variant=A  (B, C, D; &phone=1; &lang=en)`);
}

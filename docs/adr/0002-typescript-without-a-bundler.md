# TypeScript without a bundler: Node strips the types

The site's code (the site generator, the chart script and the browser tests) is
moving to strictly checked TypeScript, without giving up "no framework, nothing to
keep upgrading". So there is no bundler and no compile step for the Node code.
The first step (#67) only adds the strict type check over the code as it is, still
JavaScript; the points below describe where the migration ends up:

- **Node runs `.ts` directly.** Node 22 (used locally and in CI) strips the types
  and runs what is left. Nothing is compiled into an output folder.
- **Erasable syntax only.** Only TypeScript that can be deleted to leave valid
  JavaScript is allowed: no enums, namespaces, parameter properties or
  `import x = require()`. The compiler setting `erasableSyntaxOnly` enforces it.
  Relative imports name the file's `.ts` extension, as Node needs.
- **The compiler only checks.** `npm run typecheck` runs `tsc` with no emit, in
  strict mode. CI runs it after `npm ci` and before the build and browser tests.
- **The chart script stays one classic script.** The browser keeps loading
  `assets/chart.js` beside the vendored d3 and Plot files. The site generator will
  produce it from its TypeScript source with Node's built-in
  `stripTypeScriptTypes` (from `node:module`), so the build needs no runtime
  dependency. Because the script is stripped, not bundled, it may only use
  type-only imports. `stripTypeScriptTypes` is marked experimental in Node 22; if
  it misbehaves or changes, the fallback is the TypeScript package's single-file
  transpile (`ts.transpileModule`), already a dev dependency.
- **Shared types, written once.** `site/types.ts` holds the shapes the generator and
  the chart script share (topic, indicator, note, data row, chart spec, bilingual
  text, Land code). `site/globals.d.ts` declares what the chart script reads from
  the page: d3, Plot and the globals the generator writes before it. The types
  describe the indicator JSON files as they are; the JSON format doesn't change.

## Migration

The conversion goes file by file, each step leaving `main` green. Until the last
step, the compiler also checks JavaScript (`allowJs`, `checkJs`): the JavaScript
files are typed with JSDoc comments, so the type check is strict from the start.
The last step removes the JavaScript allowance.

## Considered

- **A bundler (esbuild, Vite) or `tsc` emitting JavaScript.** One more tool and
  output folder to keep, for a site with one browser script.
- **JSDoc-typed JavaScript for good.** No new syntax for Node, but long type
  annotations in comments are harder to read and write than TypeScript's own.
- **TypeScript 7 (the native compiler).** Pinned instead to TypeScript 6, which
  still ships the JavaScript API that the transpile fallback needs.

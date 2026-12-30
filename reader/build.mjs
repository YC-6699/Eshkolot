// Builds the reader page (ui/public/index.html) from reader/shell.html and reader/src/*, and puts PDF.js (the npm package) beside it.
// Runs before every UI build (`npm run build` in ui/). Usage: node reader/build.mjs [--check]
import { readFileSync, writeFileSync, readdirSync, mkdirSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as nodeModule from 'node:module';
import vm from 'node:vm';
import { guideActs, guideSizes } from '../scripts/guide-acts.mjs';
import { fillName } from '../scripts/apply-name.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const read = p => readFileSync(join(here, p), 'utf8').replace(/\r\n/g, '\n');

// The parts of the program, in the order of their numbers. A part that is TypeScript (`NN-name.ts`: the languages plan,
// stage 3) goes into the page with its types taken out and nothing else touched — every type becomes spaces, so each
// line and column stays where it was written. Node's own type stripping does it, and it takes only what can simply be
// taken out; the type check lets nothing else into such a file (`erasableSyntaxOnly`, ui/types/reader-ts.json).
const parts = readdirSync(join(here, 'src')).filter(f => /\.(js|ts)$/.test(f) && !f.endsWith('.d.ts')).sort();
{
  const stems = parts.map(f => f.replace(/\.(js|ts)$/, '')), both = stems.filter((s, i) => stems.indexOf(s) !== i);
  if (both.length) { console.error('The reader has a part written twice, as .js and as .ts: ' + both.join(', ')); process.exit(1); }
}
const code = new Map(parts.map(f => {
  const text = read(join('src', f));
  if (!f.endsWith('.ts')) return [f, text];
  if (!nodeModule.stripTypeScriptTypes) { console.error('the reader has TypeScript parts: its build needs Node 22.13 or newer (this is ' + process.version + ')'); process.exit(1); }
  try { return [f, nodeModule.stripTypeScriptTypes(text, { mode: 'strip' })]; }
  catch (e) { console.error(`reader/src/${f} holds TypeScript that is more than types:\n` + (e.message || e)); process.exit(1); }
}));
const app = parts.map(f => code.get(f)).join('');
try { new vm.Script(app, { filename: 'reader/src (joined)' }); }
catch (e) { console.error('The reader does not compile:\n' + (e.stack || e)); process.exit(1); }
// The parts are one script, so a function written twice under one name is legal and the later one silently wins,
// everywhere: a function has one body, in one file (a top-level function begins its line).
{
  const at = new Map(), twice = [];
  for (const f of parts) for (const m of code.get(f).matchAll(/^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/gm)) {
    if (at.has(m[1])) twice.push(`  ${m[1]}: ${at.get(m[1])} and ${f}`); else at.set(m[1], f);
  }
  if (twice.length) { console.error('The reader has a function written twice (the later one would replace the first everywhere):\n' + twice.join('\n')); process.exit(1); }
}

const fill = {
  APP: app,
  DESIGN_CSS: read('design.css'),
  FRAME_CSS: read('frame.css'),
  SETTINGS_CSS: read('settings.css'),
  MINE_CSS: read('mine.css'),
  WORK_CSS: read('work.css'),
};
let html = read('shell.html');
for (const [k, v] of Object.entries(fill)) {
  if (/<\/script/i.test(v)) { console.error(k + ' contains a closing script tag'); process.exit(1); }
  const mark = `/*@@${k}@@*/`;
  if (html.split(mark).length !== 2) { console.error('shell.html must contain ' + mark + ' exactly once'); process.exit(1); }
  html = html.split(mark).join(v);
}
// the user guide: its style here; its texts are files beside the page (written below), read when it is opened (88-guide-view.ts)
html = html.split('/*@@GUIDE_CSS@@*/').join(read('guide/guide.css'));
// what is new (whatsnew/whatsnew.json, the one source): the file of now goes into 90-whatsnew.ts, which also asks the
// repository for a newer one (app.json → whatsnewUrl); its pictures are copied beside the page below
const wnMark = '"@@WHATSNEW_JSON@@"';
if (html.split(wnMark).length !== 2) { console.error('the reader must contain ' + wnMark + ' exactly once'); process.exit(1); }
html = html.split(wnMark).join(JSON.stringify(JSON.parse(read('../whatsnew/whatsnew.json'))).replace(/<\//g, '<\\/'));
html = html.split('@@WHATSNEW_URL@@').join(JSON.parse(read('../app.json')).whatsnewUrl || '');
html = fillName(html); // the program's name comes from app.json
// the program's version (set by scripts/set-version.mjs before a release build)
const version = JSON.parse(read('../src-tauri/tauri.conf.json')).version;
html = html.split('@@APP_VERSION@@').join(version);
// links to a book (87-book-links.ts): their scheme, and the site's page that opens the program (app.json → linkScheme, linkWeb)
{ const a = JSON.parse(read('../app.json')); html = html.split('@@APP_LINK_SCHEME@@').join(String(a.linkScheme || 'eshkolot').toLowerCase()).split('@@APP_LINK_WEB@@').join(a.linkWeb || ''); }
// where the list of the book packs that can be downloaded is published (app.json → packsIndex; empty = none yet)
html = html.split('@@APP_PACKS_INDEX@@').join(JSON.parse(read('../app.json')).packsIndex || '');
// the extension of the library files the user sees (app.json → packExt; a whole library and an update alike)
html = html.split('@@PACK_EXT@@').join(JSON.parse(read('../app.json')).packExt || 'eshkolot');
if (!process.argv.includes('--check')) {
  writeFileSync(join(here, '..', 'ui', 'public', 'index.html'), html);
  // PDF.js is not part of the page: it is loaded only when a PDF is shown (ensurePdfJs in 05-word-pdf.js). There is ONE
  // PDF.js in the program, the npm package at the version ui/package-lock.json locks, for the reader and the files search
  // alike (ui/src/preview.ts loads this very copy): its `legacy` build, which brings along what an older WebView2 lacks,
  // and `wasm`, its decoders of scanned pages (JBIG2, JPEG 2000) and of colour profiles, without which such pages stay empty.
  const pkg = join(here, '..', 'ui', 'node_modules', 'pdfjs-dist');
  if (!existsSync(join(pkg, 'legacy', 'build', 'pdf.min.mjs'))) { console.error('PDF.js is not installed: run `npm ci` in ui/ first'); process.exit(1); }
  const wnTo = join(here, '..', 'ui', 'public', 'whatsnew', 'img'), wnFrom = join(here, '..', 'whatsnew', 'img');
  rmSync(join(here, '..', 'ui', 'public', 'whatsnew'), { recursive: true, force: true });
  mkdirSync(wnTo, { recursive: true });
  for (const f of readdirSync(wnFrom)) if (f.endsWith('.webp')) copyFileSync(join(wnFrom, f), join(wnTo, f));
  for (const [from, to] of [['guide', 'full'], ['short', 'short']])
    writeFileSync(join(here, '..', 'ui', 'public', 'guide', to + '.html'), fillName(guideSizes(guideActs(read(`guide/${from}.html`)).replace(/<!--[\s\S]*?-->/g, '').trim(), join(here, '..', 'ui', 'public', 'guide'))));
  const vend = join(here, '..', 'ui', 'public', 'vendor');
  rmSync(vend, { recursive: true, force: true }); // only what this build puts there (an older build left pdf.js of 2023)
  mkdirSync(join(vend, 'pdfjs', 'wasm'), { recursive: true });
  for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs']) copyFileSync(join(pkg, 'legacy', 'build', f), join(vend, 'pdfjs', f));
  copyFileSync(join(pkg, 'LICENSE'), join(vend, 'pdfjs', 'LICENSE'));
  for (const f of readdirSync(join(pkg, 'wasm'))) if (!/quickjs/i.test(f)) copyFileSync(join(pkg, 'wasm', f), join(vend, 'pdfjs', 'wasm', f)); // (QuickJS runs a form's scripts: never used here)
}
console.log(`reader: ${parts.length} parts, ${(html.length / 1048576).toFixed(1)} MB` + (process.argv.includes('--check') ? ' (checked only)' : ' -> ui/public/index.html'));

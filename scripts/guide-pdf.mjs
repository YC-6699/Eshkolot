// The user guide as a PDF, from the same text and pictures as the guide inside the program.
//
//   node scripts/guide-pdf.mjs [<out.pdf>] [--short] [--version 0.7.3]      (default: ./guide.pdf; the version: the last release tag)
//
// Text: reader/guide/guide.html (--short: short.html), and in place of `data-live` the chapters the program itself gives,
// kept in reader/guide/live.json by `guide-shots.mjs … --only live` (take them again before a PDF). Style: reader/guide/guide.css, pictures: ui/public/guide/*.webp
// (scripts/guide-shots.mjs). Uses the Playwright of ui/ (cd ui && npm ci).
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fillName } from './apply-name.mjs';
import { guideActs } from './guide-acts.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(join(repo, 'ui', 'package.json'))('playwright');
const argv = process.argv.slice(2);
const vi = argv.indexOf('--version'); const vArg = vi >= 0 ? argv.splice(vi, 2)[1] : null;
const si = argv.indexOf('--short'), short = si >= 0; if (short) argv.splice(si, 1);
const out = resolve(argv[0] || 'guide.pdf');
const read = p => readFileSync(join(repo, p), 'utf8').replace(/\r\n/g, '\n');
// the version the guide describes: given, or the last release (the version in tauri.conf.json is set only when a release is built)
let version = vArg;
if (!version) try { version = execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*'], { cwd: repo, encoding: 'utf8' }).trim().replace(/^v/, ''); } catch(e) {}
const pub = pathToFileURL(join(repo, 'ui', 'public') + '/').href;

let body = guideActs(read(`reader/guide/${short ? 'short' : 'guide'}.html`).replace(/<!--[\s\S]*?-->/g, ''));
const live = body.includes('data-live=') ? JSON.parse(read('reader/guide/live.json')) : {};
body = body.replace(/<div data-live="(\w+)"><\/div>/g, (m, id) => { if (!live[id]) throw new Error('reader/guide/live.json lacks ' + id); return live[id]; });
body = body.replace(/<figure([^>]*) data-shot="([^"]+)"([^>]*)>/g, (m, a, name, b) => {
  const f = join(repo, 'ui', 'public', 'guide', name + '.webp');
  if (!existsSync(f)) console.warn('no picture: ' + name);
  return `<figure${a}${b}><img src="${pub}guide/${name}.webp" alt="">`;
});
let part = '', n = 0;
const toc = [...body.matchAll(/<section id="([^"]+)"(?: data-part="([^"]*)")?>\s*<h2>([^<]+)<\/h2>/g)].map(([, id, p = '', t]) => {
  const head = p !== part && p ? `<li class="p">${p}</li>` : ''; part = p;
  return `${head}<li><span class="n">${++n}</span><a href="#${id}">${t}</a></li>`;
}).join('');
const title = short ? 'מדריך קצר לתוכנת @@APP_NAME@@' : 'מדריך לתוכנת @@APP_NAME@@';
// the fonts of the program (the menus' font)
const fonts = [400, 600, 700].map(w => ['hebrew', 'latin'].map(s => `@font-face{font-family:"Noto Sans Hebrew";font-weight:${w};src:url(${pub}fonts/noto-sans-hebrew-${s}-${w}-normal.woff2) format("woff2")}`).join('')).join('');
const logo = pathToFileURL(join(repo, 'ui', 'public', 'brand', 'eshkolot.webp')).href;

// the whole guide has a cover and a table of contents; the short one only a head, and its text begins on the first page
const front = short ? `<div class="shead"><img src="${logo}" alt=""><h1>${title}</h1>${version ? `<span>גרסה ${version}</span>` : ''}</div>`
  : `<div class="cover"><img src="${logo}" alt=""><h1>${title}</h1>${version ? `<div class="sub">גרסה ${version}</div>` : ''}<div class="sub">מבית @@APP_MAKER@@</div><div class="sub">@@APP_SITE_SHORT@@</div></div>
    <div class="ctoc"><h2>תוכן העניינים</h2><ol>${toc}</ol></div>`;

const html = fillName(`<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${title}</title>
<style>${fonts}
:root{--bg:#fff;--paper:#fff;--box:#f6f7f9;--ink:#1d2025;--muted:#5f646d;--line:#dcdfe5;--accent:#005873;--accent2:#8a6233;--ui:"Noto Sans Hebrew",Arial,sans-serif}
@page{size:A4;margin:16mm 15mm 18mm;@bottom-center{content:counter(page);font-family:var(--ui);font-size:8pt;color:#888}}
${short ? '' : '@page:first{@bottom-center{content:none}}'}
html,body{margin:0;background:#fff}
${read('reader/guide/guide.css')}
.guide{max-width:none;padding:0;font-size:11pt;line-height:1.7}
.guide section{border:0;border-radius:0;padding:0;margin:0 0 10mm}
.guide h2{font-size:19pt;border-bottom:2px solid var(--accent);padding-bottom:4px;margin:0 0 10px;break-after:avoid}
.guide h3{font-size:13pt;break-after:avoid}
.guide figure{break-inside:avoid}
.guide p:has(+ figure),.guide p:has(+ .grow2),.guide p:has(+ table),.guide p:has(+ ul){break-after:avoid}
.guide figure img{cursor:auto;box-shadow:none;max-height:150mm;width:auto}
.guide .grow2 figure img{max-height:110mm}
.guide figure.gsmall img{max-width:70mm}
.guide li,.guide dd,.guide tr{break-inside:avoid}
.guide h4{break-after:avoid;font-size:11pt}
.guide table.gkeys td{padding:4px 8px}
.guide .gset{font-size:10pt;line-height:1.55}
.guide a{color:var(--accent2);text-decoration:none}
.cover{height:250mm;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:10mm}
.cover img{width:70mm;height:auto}
.cover h1{font-size:30pt;color:var(--accent);margin:0;font-weight:700}
.cover .sub{font-size:14pt;color:var(--muted)}
.shead{display:flex;align-items:center;gap:6mm;margin-bottom:8mm}
.shead img{width:26mm;height:auto}
.shead h1{font-size:22pt;color:var(--accent);margin:0;font-weight:700}
.shead span{color:var(--muted);margin-inline-start:auto}
.ctoc{break-before:page}
.ctoc h2{font-size:19pt;color:var(--accent);border-bottom:2px solid var(--accent);padding-bottom:4px}
${short ? '.ctoc ol{font-size:13pt;line-height:2.1;list-style:none;padding:0}' : '.ctoc ol{font-size:11pt;line-height:1.75;list-style:none;padding:0;columns:2;column-gap:12mm}'}
.ctoc .p{color:var(--accent2);font-weight:600;margin-top:3mm;break-after:avoid}
.ctoc li{break-inside:avoid}
.ctoc .n{display:inline-block;width:10mm;color:var(--accent);font-weight:600}
.ctoc + section{break-before:page}
.ctoc a{color:var(--ink);text-decoration:none}
</style></head><body><div class="guide">
${front}
${body}</div></body></html>`);

const tmp = mkdtempSync(join(tmpdir(), 'ok-guide-'));
const page0 = join(tmp, 'guide.html'); writeFileSync(page0, html);
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(pathToFileURL(page0).href, { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);
await page.evaluate(() => Promise.all([...document.images].map(i => i.decode().catch(() => {}))));
await page.pdf({ path: out, format: 'A4', printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false, outline: true, tagged: true });
await browser.close();
rmSync(tmp, { recursive: true, force: true });
console.log('guide: ' + out);

/* Makes a training video of videos/<id>.{json,js}: node scripts/video.mjs <id> <work folder> [--at 3,8.5,…]
   The pictures are drawn by the page (render(t)), a frame at a time; the narration is videos/voice/<id>/<part id>.opus, when it is there
   (.github/workflows/video-voice.yml makes it), and then every part lasts as long as its words. --at: only pictures of those moments
   (or --at parts: one for every part), for looking at. */
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { cpus } from 'node:os';
import { execFileSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), [id, work] = process.argv.slice(2), FPS = 30;
const only = process.argv.includes('--at') ? process.argv[process.argv.indexOf('--at') + 1] : '';
const def = JSON.parse(readFileSync(join(root, 'videos', id + '.json'), 'utf8')); mkdirSync(work, { recursive: true });
const wav = p => join(root, 'videos', 'voice', id, p.id + '.opus');
let t = 0; const voiced = def.parts.every(p => existsSync(wav(p)));
const parts = def.parts.map(p => { const said = voiced ? +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav(p)]) : p.say.split(/\s+/).length / 2.15;
  const q = { id: p.id, cap: p.cap, start: t, dur: Math.max(3, said + .9) }; t += q.dur; return q; });
const I = {};   // the program's own icons (00-icons.ts and the files that add to it, in their order)
for (const f of ['00-icons.ts', '50-frame.js', '59-tabs-more.ts']) for (const m of readFileSync(join(root, 'reader/src', f), 'utf8').matchAll(/^\s*(\w+): '(<.*?)',?\s*(?:\/\/.*)?$/gm)) I[m[1]] = m[2];
const html = `<!doctype html><html lang="he"><meta charset="utf-8"><link rel="stylesheet" href="stage.css"><body><div id="stage"></div><div id="view"><div id="cam"><div id="win"></div></div></div><div id="cap"></div><div id="prog"><i></i></div>
<div id="title"><img src="../ui/public/brand/eshkolot.webp"><h1>${def.title}</h1><p>סרטוני הדרכה</p></div><div id="end"><img src="../ui/public/brand/eshkolot.webp"><h1>בהצלחה בלימוד</h1><p>בסרטון הבא: פתיחת ספרים</p></div>
<script>const ICONS=${JSON.stringify(I)}</script><script src="${id}.js"></script></body></html>`;
const page0 = join(root, 'videos', `.${id}.html`); writeFileSync(page0, html);
const b = await chromium.launch(); let T = 0;
const open = async () => { const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await p.goto(pathToFileURL(page0).href); T = await p.evaluate(x => window.start(x), parts); return p; };
const page = await open();
console.log(`${T.toFixed(1)} s, ${voiced ? 'with' : 'without'} narration`);
writeFileSync(join(work, 'parts.json'), JSON.stringify(parts, null, 1));
if (only) {
  const ts = only === 'parts' ? parts.flatMap(p => [p.start + p.dur * .8]) : only.split(',').map(Number);
  for (const [n, x] of ts.entries()) { await page.evaluate(x => window.render(x), x); await page.screenshot({ path: join(work, `at-${String(n + 1).padStart(2, '0')}.png`) }); }
} else {
  const dir = join(work, 'frames'), N = Math.floor(T * FPS), W = Math.max(1, Math.min(6, cpus().length)); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir);
  const pages = [page]; while (pages.length < W) pages.push(await open());
  let next = 0;                                                            // several pages draw at once, each the next moment not drawn yet
  await Promise.all(pages.map(async p => { for (let i; (i = next++) < N;) { await p.evaluate(x => window.render(x), i / FPS); await p.screenshot({ type: 'jpeg', quality: 95, path: join(dir, String(i).padStart(5, '0') + '.jpg') }); } }));
  const args = ['-y', '-v', 'error', '-framerate', String(FPS), '-i', join(dir, '%05d.jpg')];
  if (voiced) { parts.forEach(p => args.push('-i', wav(p))); args.push('-filter_complex', parts.map((p, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.round((p.start + .35) * 1000)}:all=1[a${i}]`).join(';') + ';' + parts.map((p, i) => `[a${i}]`).join('') + `amix=inputs=${parts.length}:normalize=0,loudnorm=I=-16:TP=-1.5,aresample=48000[a]`, '-map', '0:v', '-map', '[a]', '-c:a', 'aac', '-b:a', '128k'); }
  args.push('-c:v', 'libx264', '-crf', '19', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-t', String(T), join(work, id + '.mp4'));
  execFileSync('ffmpeg', args, { stdio: 'inherit' }); rmSync(dir, { recursive: true });
}
await b.close();

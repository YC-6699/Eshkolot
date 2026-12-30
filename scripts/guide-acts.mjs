// What the guide's text gets when it is built (reader/build.mjs, guide-pdf.mjs). `guideActs`: the list of everything the
// book editor can do, made from the editor's own list (ui/src/write/acts.ts), so
// it is never out of date. `<div data-acts></div>` of the guide's text becomes the tables.
// `guideSizes`: the size of every picture, so that its place is kept before it is loaded and a jump to a chapter lands on it.
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'src', 'write', 'acts.ts');
const GROUPS = [['עריכה', ['edit', 'style']], ['אותיות', ['letters']], ['פסקה ורשימות', ['par', 'list']], ['הערות וקישורים', ['notes']], ['הוספה', ['add', 'auto']], ['חלוניות', ['go']], ['שמירה', ['out']]];
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** @param {string} html */
export function guideActs(html) {
  if (!html.includes('<div data-acts></div>')) return html;
  const s = "'((?:[^'\\\\]|\\\\.)*)'";
  const acts = [...readFileSync(src, 'utf8').matchAll(new RegExp(`^  A\\(${s}, ${s}, ${s}, ${s}, ${s}(?:, ${s})?`, 'gm'))].map(m => ({ name: m[2], tip: m[3], g: m[5], key: m[6] || '' }));
  const told = GROUPS.flatMap(g => g[1]), lost = acts.filter(a => !told.includes(a.g));
  if (acts.length < 40 || lost.length) throw new Error('guide-acts: the list of ui/src/write/acts.ts was not read as expected: ' + acts.length + ' ' + lost.map(a => a.g).join());
  return html.replace('<div data-acts></div>', GROUPS.map(([name, gs]) => `<h4>${name}</h4><table class="gkeys gset">${acts.filter(a => gs.includes(a.g)).map(a =>
    `<tr><td>${esc(a.name)}</td><td>${esc(a.tip)}${a.key ? ` <kbd>${esc(a.key)}</kbd>` : ''}</td></tr>`).join('')}</table>`).join(''));
}

/** @param {string} html @param {string} dir the folder of the pictures */
export function guideSizes(html, dir) {
  return html.replace(/ data-shot="([^"]+)"/g, (m, name) => {
    const f = join(dir, name + '.webp');
    if (!existsSync(f)) throw new Error('the guide names a picture that is not there: ' + f);
    const b = readFileSync(f), kind = b.toString('latin1', 12, 16);
    const wh = kind === 'VP8 ' ? [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff] : kind === 'VP8X' ? [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)] : null;
    if (!wh) throw new Error('the size of ' + f + ' was not read (' + kind + ')');
    return `${m} data-w="${wh[0]}" data-h="${wh[1]}"`;
  });
}

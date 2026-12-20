// What's new: ONE source, whatsnew/whatsnew.json (newest version first), used by
//  - the GitHub release body and latest.json's `notes` (release.yml → `notes`),
//  - the program's "what's new" window and the site's /news page (both read the JSON).
// Shape: [{version, date: "YYYY-MM-DD", title?, sections: [{title, items: [string | {text, img}]}]}]
//   items: **bold** and `code` only (no HTML); img: path in the repository under whatsnew/img/, webp, ≤1600px wide.
//   section titles are fixed (SECTIONS), so the site can give each its icon and colour.
// Usage:
//   node scripts/whatsnew.mjs add <file.md>        merge the versions written in <file.md> into the JSON
//   node scripts/whatsnew.mjs notes <version>      write notes-gh.md (release body) and notes-plain.txt (latest.json)
//                                                  from env NOTES when given (old way), else from the JSON
//   node scripts/whatsnew.mjs check                validate the JSON
// The .md form (what a thread sends the release manager):
//   ## 5.10.1 · 2026-12-18
//   > a short title (optional)
//   ### שיפורים
//   - an item with **bold**
//   ![](whatsnew/img/name.webp)        (right under an item: its picture)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const JSON_PATH = join(root, 'whatsnew/whatsnew.json');
export const SECTIONS = ['פונקציות חדשות', 'ספריות', 'שיפורים', 'תיקונים'];
const INSTALL = [
  'להתקנה ראשונה: מורידים את קובץ ה-setup.exe שלמטה ומריצים (בלי הרשאות מנהל).',
  'מי שהתוכנה כבר מותקנת אצלו מקבל הודעה בתוך התוכנה ומתעדכן בלחיצה.',
];

// 0.X.Y stands where X.Y.0 would (the beta numbering after 5.12.0): 0.5.13 is later than 5.12.0
const verKey = v => { const n = v.split('.').map(Number); return n[0] === 0 ? n.slice(1).concat(0) : n; };
const cmpVer = (a, b) => { const x = verKey(a), y = verKey(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; };
const load = () => (existsSync(JSON_PATH) ? JSON.parse(readFileSync(JSON_PATH, 'utf8')) : []);
const save = list => writeFileSync(JSON_PATH, JSON.stringify(list, null, 2) + '\n');

export function parseMd(text) {
  const out = []; let v = null, sec = null, last = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    let m;
    if ((m = line.match(/^##\s+(\d+\.\d+\.\d+)\s*[·|,-]\s*(\d{4}-\d{2}-\d{2})\s*$/))) { v = { version: m[1], date: m[2], sections: [] }; out.push(v); sec = null; last = null; }
    else if (!v) throw new Error('A line before the first "## version · date": ' + line);
    else if (line.startsWith('> ')) v.title = line.slice(2).trim();
    else if ((m = line.match(/^###\s+(.+)$/))) { sec = { title: m[1].trim(), items: [] }; v.sections.push(sec); last = null; }
    else if ((m = line.match(/^!\[[^\]]*\]\(([^)]+)\)$/))) { if (!last) throw new Error('A picture with no item above it: ' + line); last.img = m[1]; }
    else if (line.startsWith('- ')) { if (!sec) throw new Error('An item with no section: ' + line); last = { text: line.slice(2).trim() }; sec.items.push(last); }
    else throw new Error('Cannot read the line: ' + line);
  }
  for (const v of out) {
    for (const s of v.sections) s.items = s.items.map(i => (i.img ? i : i.text));
    v.sections.sort((a, b) => SECTIONS.indexOf(a.title) - SECTIONS.indexOf(b.title));
  }
  // key order of the file: version, date, title, sections
  return out.map(v => ({ version: v.version, date: v.date, ...(v.title ? { title: v.title } : {}), sections: v.sections }));
}

export function check(list) {
  const seen = new Set();
  for (const v of list) {
    if (!/^\d+\.\d+\.\d+$/.test(v.version)) throw new Error('Bad version ' + v.version);
    if (seen.has(v.version)) throw new Error('Twice: ' + v.version); seen.add(v.version);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) throw new Error(v.version + ': bad date ' + v.date);
    if (!v.sections?.length) throw new Error(v.version + ': no sections');
    for (const s of v.sections) {
      if (!SECTIONS.includes(s.title)) throw new Error(`${v.version}: section "${s.title}" is not one of ${SECTIONS.join(', ')}`);
      if (!s.items?.length) throw new Error(`${v.version}: empty section ${s.title}`);
      for (const i of s.items) {
        const t = typeof i === 'string' ? i : i.text;
        if (!t || /<[a-z/]/i.test(t)) throw new Error(`${v.version}: bad item (empty or HTML): ${t}`);
        if (typeof i !== 'string' && !/^whatsnew\/img\/[\w.-]+\.webp$/.test(i.img || '')) throw new Error(`${v.version}: picture path must be whatsnew/img/<name>.webp: ${i.img}`);
        if (typeof i !== 'string' && !existsSync(join(root, i.img))) throw new Error(`${v.version}: no such picture ${i.img}`);
      }
    }
  }
  for (let i = 1; i < list.length; i++) if (cmpVer(list[i - 1].version, list[i].version) > 0) throw new Error('Not newest first at ' + list[i].version);
}

const text = i => (typeof i === 'string' ? i : i.text);
const strip = s => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`(.+?)`/g, '$1');

export function renderGithub(v) {
  const lines = [];
  if (v.title) lines.push(`**${v.title}**`, '');
  for (const s of v.sections) {
    lines.push(`### ${s.title}`, '');
    for (const i of s.items) {
      lines.push(`- ${text(i)}`);
      if (typeof i !== 'string') lines.push('', `![](https://raw.githubusercontent.com/YC-6699/Eshkolot/main/${i.img})`, '');
    }
    lines.push('');
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// latest.json's notes are read by installed versions as plain lines: no markup
export function renderPlain(v) {
  const lines = [];
  if (v.title) lines.push(v.title);
  for (const s of v.sections) { lines.push(s.title + ':'); for (const i of s.items) lines.push('• ' + strip(text(i))); }
  return lines.join('\n');
}

const [cmd, arg] = process.argv.slice(2);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (cmd === 'add') {
    const add = parseMd(readFileSync(arg, 'utf8'));
    const list = load().filter(v => !add.some(a => a.version === v.version)).concat(add).sort((a, b) => cmpVer(a.version, b.version));
    check(list); save(list); console.log('whatsnew.json:', list.length, 'versions; added/replaced', add.map(v => v.version).join(', '));
  } else if (cmd === 'check') {
    const list = load(); check(list); console.log('whatsnew.json is fine:', list.length, 'versions');
  } else if (cmd === 'notes') {
    const env = (process.env.NOTES || '').trim(); let gh, plain;
    if (env) { gh = env; plain = env; }
    else {
      const list = load(); check(list); const v = list.find(x => x.version === arg);
      if (!v) { console.error(`whatsnew/whatsnew.json has no version ${arg}: add it first (node scripts/whatsnew.mjs add <file.md>) or give the notes by hand`); process.exit(1); }
      gh = renderGithub(v); plain = renderPlain(v);
    }
    writeFileSync('notes-gh.md', gh + '\n\n' + INSTALL.join('\n') + '\n');
    writeFileSync('notes-plain.txt', plain + '\n');
    console.log('notes-gh.md and notes-plain.txt written for', arg);
  } else { console.error('Usage: node scripts/whatsnew.mjs add <file.md> | notes <version> | check'); process.exit(1); }
}

// The owner's rule (Dec 2026): everything the program shows writes gershayim and geresh with the plain marks " and ',
// never ״ and ׳. This check reads the texts written in the code (never its comments, nor a regular expression, which
// must know both) and fails when a Hebrew letter is followed there by one of the other marks. Runs with `npm run types`.
// The texts of the books themselves are not the program's: a text that is compared with them is in KNOWN.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
// the parser of the build itself (the types of a .ts file are taken out first; every place stays)
const { parseAst } = createRequire(join(root, 'ui', 'package.json'))('vite');
const BAD = /[א-ת][\u0591-\u05C7]*[״׳]/;

// what is not shown: a source's own words, looked for in it or kept in it
const KNOWN = {
  'reader/src/32-al-hatorah-order.js': ['שו״ת'],                       // a section's name as older versions kept it
  'reader/src/58-copy-format.js': ['ש״א ט׳'],                          // the copy's other form, by the user's choice
  'ui/public/yk/app.js': ['מתני׳', 'גמ׳'],                             // labels in the texts of the lesson tool
  'crates/okcore/src/ai/tools.rs': ['סי׳'],
  'crates/okcore/src/booktext.rs': ['<span class=\\"pg\\">[עמ׳ {n}]</span>'],
  'crates/okcore/src/library.rs': ['תנ״ך'],
  'crates/okcore/src/mam.rs': ['%:תנ״ך/%', 'תנ״ך'],
  'crates/okcore/src/mamintro.rs': null,                                // MAM's own templates, by their names
  'crates/okcore/src/mamplus.rs': null,
  'crates/okcore/src/okorder.rs': ['ר׳ '],
  'crates/okcore/src/yk.rs': ['מתני׳', 'גמ׳'],
  'crates/packtool/src/main.rs': ['תנ״ך'],
};

const files = execFileSync('git', ['ls-files', 'reader/src', 'ui/src', 'ui/public/yk', 'crates', 'src-tauri/src'], { cwd: root, encoding: 'utf8' })
  .split('\n').filter(f => /\.(js|ts|rs)$/.test(f));

/** the texts of a JavaScript or TypeScript file, each with its place */
function textsOfScript(name, src) {
  const out = [];
  const walk = n => {
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (!n || typeof n !== 'object') return;
    if (n.type === 'Literal' && typeof n.value === 'string') out.push([n.start, n.value]);
    else if (n.type === 'TemplateElement') out.push([n.start, n.value.cooked ?? n.value.raw]);
    for (const k in n) if (k !== 'value' || n.type !== 'TemplateElement') walk(n[k]);
  };
  walk(parseAst(name.endsWith('.ts') ? stripTypeScriptTypes(src) : src));
  return out;
}
/** the texts of a Rust file, without its tests */
function textsOfRust(src) {
  const out = [], code = src.split(/^\s*#\[cfg\(test\)\]\s*\n\s*mod /m)[0];
  const re = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\u\{[0-9a-fA-F]+\}|\\.|[^\\'])'|\br(#*)"([\s\S]*?)"\1|"((?:\\[\s\S]|[^"\\])*)"/g;
  for (const m of code.matchAll(re)) { if (m[3] != null) out.push([m.index, m[3]]); }
  return out;
}

let bad = 0;
for (const f of files) {
  if (/(^|\/)(tests|benches)(\/|\.rs$)/.test(f) || KNOWN[f] === null) continue;
  const src = readFileSync(join(root, f), 'utf8');
  if (!BAD.test(src)) continue;
  for (const [at, text] of f.endsWith('.rs') ? textsOfRust(src) : textsOfScript(f, src)) {
    if (!BAD.test(text) || (KNOWN[f] || []).includes(text)) continue;
    bad++;
    console.error(`${f}:${src.slice(0, at).split('\n').length}: ${text.trim().slice(0, 90)}`);
  }
}
if (bad) {
  console.error(`\n${bad} text(s) with ״ or ׳. What the program shows is written with the plain marks " and ' (scripts/marks-check.mjs).`);
  process.exit(1);
}
console.log('marks: plain " and \' everywhere');

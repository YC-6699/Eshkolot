// After `tauri build`: collects what a release publishes into ./release
//   <name>_<version>_x64-setup.exe        the installer (also what the in-app update downloads)
//   latest.json                            what the program reads to know that a new version exists
// Usage: node scripts/release-files.mjs <owner/repo> [notes | notes-file.txt]
import { readFileSync, writeFileSync, readdirSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appInfo } from './apply-name.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = process.argv[2];
const arg = process.argv[3] || '';
// the notes themselves, or the path of a file that holds them (scripts/whatsnew.mjs notes writes notes-plain.txt)
const notes = /\.txt$/.test(arg) && existsSync(arg) ? readFileSync(arg, 'utf8').trim() : arg;
if (!repo || !repo.includes('/')) { console.error('Usage: node scripts/release-files.mjs <owner/repo> [notes]'); process.exit(1); }
const version = JSON.parse(readFileSync(join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version;
const dir = join(root, 'target/release/bundle/nsis');
const files = readdirSync(dir);
const exe = files.find(f => f.endsWith('-setup.exe') && f.includes(`_${version}_`));
if (!exe) { console.error(`No installer of version ${version} in ${dir}: ${files.join(', ')}`); process.exit(1); }
if (!files.includes(exe + '.sig')) { console.error('The installer was not signed (no .sig file). Is the TAURI_SIGNING_PRIVATE_KEY secret set?'); process.exit(1); }
const out = join(root, 'release'); mkdirSync(out, { recursive: true });
// a name without spaces or Hebrew, so that the download address is exactly the file name
const name = `${appInfo().slug}_${version}_x64-setup.exe`;
copyFileSync(join(dir, exe), join(out, name));
// The updater reads `version`. From 5.12.0 on the program orders 0.X.Y as X.Y.0 (version_key in src-tauri/src/main.rs),
// but a copy older than 5.12.0 knows only "a higher number" and would never take 0.5.13 over 5.11.0: so the version is
// written here as the number it stands for (0.5.13 → 5.13.0), which both kinds of copies order the same way, and the
// version itself is `app_version`, which the program shows (shown_version). The release, its tag and its file keep 0.X.Y.
const updaterVersion = v => { const n = v.split('.').map(Number); return n[0] === 0 ? `${n[1]}.${n[2]}.0` : v; };
const latest = {
  version: updaterVersion(version),
  app_version: version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: { 'windows-x86_64': { signature: readFileSync(join(dir, exe + '.sig'), 'utf8').trim(), url: `https://github.com/${repo}/releases/download/v${version}/${name}` } },
};
writeFileSync(join(out, 'latest.json'), JSON.stringify(latest, null, 2));
console.log(`release/${name}\nrelease/latest.json (version ${version})`);

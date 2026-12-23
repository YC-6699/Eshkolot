// The newest release of the program on GitHub: its version, date and installer.
// Shared by /download and /api/version, so the page always names the very
// version that the button downloads. Kept for 5 minutes per server instance.
const REPO = 'YC-6699/Eshkolot';

// Is the program offered for download now? Open since Dec 23 2026 (the owner's
// word). While false, /download gives no installer and the page says a version
// will be released in the coming days.
export const DOWNLOAD_OPEN = true;
export const FALLBACK = `https://github.com/${REPO}/releases/latest`;

let cache = { rel: null, at: 0 };

export async function latest() {
  if (cache.rel && Date.now() - cache.at < 5 * 60 * 1000) return cache.rel;
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'eshkolot-site' },
      signal: AbortSignal.timeout(2500),
    });
    if (r.ok) {
      const j = await r.json();
      const a = (j.assets || []).find((x) => /-setup\.exe$/i.test(x.name));
      if (a) {
        cache = { rel: { version: String(j.tag_name || '').replace(/^v/, ''), date: j.published_at, url: a.browser_download_url }, at: Date.now() };
        return cache.rel;
      }
    }
  } catch {}
  return cache.rel;
}

// How many times the program's installer was downloaded, over all its versions
// (GitHub's own counters of every release's installer; an update from inside the
// program downloads it too). The nightly count kept in git (branch stats,
// daily.csv) is the floor, so a refused request to GitHub never shows less.
let dl = { n: 0, at: 0 };
export async function downloads() {
  if (dl.n && Date.now() - dl.at < 15 * 60 * 1000) return dl.n;
  let n = 0;
  try {
    for (let page = 1; page <= 3; page++) {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100&page=${page}`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'eshkolot-site' },
        signal: AbortSignal.timeout(3500),
      });
      if (!r.ok) break;
      const list = await r.json();
      for (const rel of list) {
        if (!/^v\d/.test(rel.tag_name || '')) continue;
        for (const a of rel.assets || []) if (/-setup\.exe$/i.test(a.name)) n += a.download_count || 0;
      }
      if (list.length < 100) break;
    }
  } catch {}
  try {
    const r = await fetch(`https://raw.githubusercontent.com/${REPO}/stats/daily.csv`, { signal: AbortSignal.timeout(2500) });
    if (r.ok) {
      const rows = (await r.text()).trim().split('\n');
      n = Math.max(n, Number(rows[rows.length - 1].split(',')[1]) || 0);
    }
  } catch {}
  if (n >= dl.n) dl = { n, at: Date.now() };
  return dl.n;
}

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

// How many times the program was downloaded from this site: every counted click
// on the download button since downloads opened (api/download.js counts them, a
// person's own click only). GitHub's counters are not used: our automatic
// installer test and every update from inside the program raise them too.
// Clicks marked ?src=test… are ours and are left out.
const OPENED = '2026-12-23';
// The owner's estimate of the copies people had before the count began, most of
// them passed from one to another (his decision, Dec 24 2026). To show only the
// site's own exact count, set it to 0.
const BEFORE = 112;
let dl = { n: BEFORE, at: 0 };
export async function downloads() {
  if (dl.at && Date.now() - dl.at < 60 * 1000) return dl.n;
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return dl.n;
  const call = async (cmds) => {
    const r = await fetch(`${url}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmds),
      signal: AbortSignal.timeout(2500),
    });
    if (!r.ok) throw new Error(`storage ${r.status}`);
    return (await r.json()).map((x) => x.result);
  };
  try {
    const [all] = await call([['SMEMBERS', 'dl:days']]);
    const days = (all || []).filter((d) => d >= OPENED);
    // by source, as a flat list: [source, clicks, source, clicks, …]
    const srcs = days.length ? await call(days.map((d) => ['HGETALL', `dl:${d}:src`])) : [];
    let n = BEFORE;
    for (const list of srcs) for (let i = 0; i + 1 < (list || []).length; i += 2) if (!/^test/i.test(list[i])) n += Number(list[i + 1]) || 0;
    dl = { n, at: Date.now() };
  } catch {}
  return dl.n;
}

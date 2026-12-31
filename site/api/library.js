// /api/library?f=index.json, /api/library?f=<id>/manifest.json: the open libraries' list and manifests,
// for a program whose web filter refuses raw.githubusercontent.com (crates/okcore/src/packget.rs, `mirrors`).
// The files live on the repository's branch "library" and are only passed on; the libraries themselves are
// never served from here.
const RAW = 'https://raw.githubusercontent.com/YC-6699/Eshkolot/library/';
const FILE = /^(index|[a-z0-9][a-z0-9-]{0,40}\/manifest)\.json$/;

export default async function handler(req, res) {
  const f = new URL(req.url, 'http://x').searchParams.get('f') || '';
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const fail = status => {
    res.statusCode = status;
    res.setHeader('Cache-Control', 'no-store');
    res.end('{"error":"unavailable"}');
  };
  if (!FILE.test(f)) return fail(404);
  try {
    const r = await fetch(RAW + f, { headers: { 'User-Agent': 'eshkolot-site' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return fail(r.status === 404 ? 404 : 502);
    const text = await r.text();
    JSON.parse(text); // a broken file is never passed on
    // Vercel's edge keeps it for five minutes
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600');
    res.end(text);
  } catch { fail(502); }
}

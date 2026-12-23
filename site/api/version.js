// /api/version: the version the download button gives now, for the page's
// version line. Never cached by the browser or a filter on the way.
import { latest, downloads, DOWNLOAD_OPEN } from './_latest.js';

export default async function handler(req, res) {
  if (!DOWNLOAD_OPEN) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ open: false }));
    return;
  }
  const [rel, count] = await Promise.all([latest(), downloads().catch(() => 0)]);
  res.setHeader('Cache-Control', 'no-store');
  if (!rel) { res.statusCode = 503; res.end('{}'); return; }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ open: true, version: rel.version, date: rel.date, downloads: count || undefined }));
}

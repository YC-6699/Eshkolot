// /api/feedback: "כתבו לנו" of the program. The program sends a report here, and only this
// server holds the key of the private feedback repository (the project's FEEDBACK_TOKEN), so no
// key is inside the program that users install (a key there can be taken out of the file, and
// would let anyone read every user's report and e-mail address).
//
//   GET                         → {ok, ready, works, github?}  (is the key set, and does GitHub
//                                 still take it? — open the address in a browser to check)
//   POST {op: "shot",  at, n, ext, data}                 → {ok, name}     one picture, base64
//   POST {op: "report", at, kind, text, email?, version?, info?, shots?: [[n, ext], …]} → {ok, number}
//
// A picture goes in a request of its own (a request here is at most 4.5 MB). Nothing can be read
// through this address, only added; sizes and the number of reports an hour are limited.
//
// A report is taken ONCE: the program tries again until it hears "taken", and an answer may be lost on its way
// (a filter that changes it, a connection cut) — one report once came in 19 times. So its issue carries a mark
// (`<!-- r:… -->`, made of the report's time and words), a report already here is answered with the number it
// has, and "taken" is said in a header too (`X-Feedback-Taken`), for a program whose answer's body was spoilt.
import { createHash } from 'node:crypto';

// a picture's way to GitHub may take longer than the 10 seconds a function gets by default
export const config = { maxDuration: 30 };

const REPO = process.env.FEEDBACK_REPO || 'YC-6699/Eshkolot-Feedback';
const API = process.env.FEEDBACK_API || 'https://api.github.com';
const MAX_TEXT = 60000, MAX_SHOT = 3.4e6 /* base64 letters */, PER_HOUR = 60, IP_HOUR = 12, IP_TRIES = 40, PAGES = 5;
const KINDS = { bug: 'תקלה', idea: 'בקשת פונקציה', typo: 'טעות בספר', book: 'טעות בספר' };

const gh = (method, path, body) => fetch(`${API}/repos/${REPO}${path ? `/${path}` : ''}`, {
  method,
  headers: {
    Accept: 'application/vnd.github+json', 'User-Agent': 'eshkolot-site', 'X-GitHub-Api-Version': '2022-11-28',
    Authorization: `Bearer ${process.env.FEEDBACK_TOKEN}`, ...(body ? { 'Content-Type': 'application/json' } : {}),
  },
  body: body ? JSON.stringify(body) : undefined,
  signal: AbortSignal.timeout(20000),
});

// how many requests this address made this hour (kept only as a short hash, for an hour; in the
// site's storage when there is one, else in this server instance's memory)
const mem = new Map();
async function count(key, ttl) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    try {
      const r = await fetch(`${url}/pipeline`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify([['INCR', key], ['EXPIRE', key, ttl]]), signal: AbortSignal.timeout(3000) });
      const n = Number((await r.json())[0].result);
      if (n > 0) return n;
    } catch {}
  }
  const now = Date.now();
  for (const [k, v] of mem) if (v.until < now) mem.delete(k);
  const v = mem.get(key) || { n: 0, until: now + ttl * 1000 };
  v.n++; mem.set(key, v);
  return v.n;
}

const str = (v, max) => (typeof v === 'string' ? v : '').trim().slice(0, max);
const okAt = (at) => Number.isSafeInteger(at) && at > 1.6e12 && at < Date.now() + 864e5;
const okN = (n) => Number.isInteger(n) && n >= 1 && n <= 5;
const okExt = (e) => e === 'png' || e === 'jpg';
const shotName = (at, n, ext) => `shots/${at}-${n}.${ext}`;
// a report's mark in its issue, and the issue it already has: among the newest ones, back to the time it was written
const markOf = (at, text) => `<!-- r:${createHash('sha256').update(`${at}|${text}`).digest('hex').slice(0, 24)} -->`;
const bare = (s) => String(s || '').replace(/\r/g, '').trim();
async function latest(mark, body, at) {
  const all = [];
  let page = 1;
  for (; page <= PAGES; page++) {
    const r = await gh('GET', `issues?state=all&sort=created&direction=desc&per_page=100&page=${page}`);
    if (!r.ok) break;
    const list = await r.json();
    all.push(...list.filter((i) => !i.pull_request));
    // an issue made before there were marks is known by the very same words and details
    const had = all.find((i) => bare(i.body).includes(mark) || (!/<!-- r:/.test(i.body || '') && bare(i.body) === bare(body)));
    if (had) return { had, all };
    // (an hour's grace: the user's clock may be a little ahead)
    if (list.length < 100 || Date.parse(list[list.length - 1].created_at) < at - 36e5) break;
  }
  return { had: null, all };
}
// the last answer of the check (GET), and the key it was asked with
const CHECK_KEEP = 60000;
let checked = { key: '', at: 0, ans: null };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const out = (st, o) => { res.status(st).json(o); };
  const ready = !!process.env.FEEDBACK_TOKEN;
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'none';
  const hour = Math.floor(Date.now() / 36e5);
  const who = createHash('sha256').update(`${ip}|${hour}`).digest('hex').slice(0, 16);
  if (req.method === 'GET') {
    // the key may be set and yet refused (revoked, expired, its repository no longer in it):
    // ask GitHub for the repository itself, which the key can read
    if (!ready) return out(200, { ok: true, ready, works: false });
    // GitHub gives a key a number of requests an hour, and this address is open to everyone: the answer is kept
    // for a minute and an address may ask a few times an hour, so checks in a loop never use up what the reports need
    const key = process.env.FEEDBACK_TOKEN;
    if (checked.key === key && Date.now() - checked.at < CHECK_KEEP) return out(200, checked.ans);
    if (await count(`fb:g:${who}`, 3600) > IP_HOUR) return out(429, { error: 'too many' });
    let ans;
    try {
      const r = await gh('GET', '');
      ans = { ok: true, ready, works: r.ok, ...(r.ok ? {} : { github: r.status }) };
    } catch {
      ans = { ok: true, ready, works: false, github: 'unreachable' };
    }
    checked = { key, at: Date.now(), ans };
    return out(200, ans);
  }
  if (req.method !== 'POST') return out(405, { error: 'method' });
  if (!ready) return out(503, { error: 'not ready' });
  const b = req.body;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return out(400, { error: 'body' });

  try {
    if (b.op === 'shot') {
      const data = typeof b.data === 'string' ? b.data : '';
      if (!okAt(b.at) || !okN(b.n) || !okExt(b.ext) || !data || data.length > MAX_SHOT || !/^[A-Za-z0-9+/]+=*$/.test(data)) return out(400, { error: 'shot' });
      // only a real picture: a PNG or a JPEG by its first bytes
      const head = Buffer.from(data.slice(0, 16), 'base64');
      const png = head.length >= 8 && head.readUInt32BE(0) === 0x89504e47, jpg = head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
      if (!(b.ext === 'png' ? png : jpg)) return out(400, { error: 'not a picture' });
      if (await count(`fb:s:${who}`, 3600) > IP_HOUR * 5) return out(429, { error: 'too many' });
      const name = shotName(b.at, b.n, b.ext);
      const r = await gh('PUT', `contents/${name}`, { message: `צילום למשוב ${b.at}`, content: data });
      // 422: this very picture was already kept by an earlier try of the same report
      if (!r.ok && r.status !== 422) return out(502, { error: `github ${r.status}` });
      res.setHeader('X-Feedback-Taken', '0');
      return out(200, { ok: true, name });
    }
    if (b.op === 'report') {
      const text = str(b.text, MAX_TEXT + 1);
      if (!okAt(b.at) || !text || text.length > MAX_TEXT) return out(400, { error: 'report' });
      const email = str(b.email, 200), version = str(b.version, 40), info = str(b.info, 400);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return out(400, { error: 'email' });
      const shots = Array.isArray(b.shots) ? b.shots.slice(0, 5) : [];
      for (const s of shots) if (!Array.isArray(s) || !okN(s[0]) || !okExt(s[1])) return out(400, { error: 'shots' });
      if (await count(`fb:a:${who}`, 3600) > IP_TRIES) return out(429, { error: 'too many' });
      const kind = KINDS[b.kind] || 'משוב';
      const first = [...(text.split('\n')[0] || '')].slice(0, 70).join('');
      let body = `${text}\n\n---\n`;
      if (email) body += `**מייל לבירור:** ${email}\n\n`;
      if (version) body += `**גרסה:** ${version}\n\n`;
      if (info) body += `**פרטי המחשב:** ${info}\n\n`;
      shots.forEach(([n, ext], i) => {
        body += `**צילום ${i + 1}:**\n\n![צילום ${i + 1}](https://github.com/${REPO}/blob/main/${shotName(b.at, n, ext)}?raw=true)\n\n`;
      });
      const taken = (number) => { res.setHeader('X-Feedback-Taken', String(number)); return out(200, { ok: true, number }); };
      const mark = markOf(b.at, text);
      const { had, all } = await latest(mark, body, b.at);
      if (had) return taken(had.number || 0);
      if (await count(`fb:r:${who}`, 3600) > IP_HOUR) return out(429, { error: 'too many' });
      // and a limit for everyone together, by the repository itself: the reports of the last hour
      if (all.filter((i) => Date.parse(i.created_at) > Date.now() - 36e5).length >= PER_HOUR) return out(429, { error: 'too many' });
      const r = await gh('POST', 'issues', { title: `[${kind}] ${first}`, body: `${body}${mark}\n` });
      if (!r.ok) return out(502, { error: `github ${r.status}` });
      return taken((await r.json().catch(() => ({}))).number || 0);
    }
    return out(400, { error: 'op' });
  } catch (e) {
    return out(502, { error: 'failed' });
  }
}

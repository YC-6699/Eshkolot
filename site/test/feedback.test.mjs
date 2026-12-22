// The feedback address (api/feedback.js) against a pretend GitHub: `node --test site/test/feedback.test.mjs`.
// `node site/test/feedback.test.mjs serve <port>` keeps it up, to send through it from the program
// (OK_FEEDBACK_TO=http://127.0.0.1:<port>/ cargo run -p okcore --example feedback_check).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const seen = [];   // what reached "GitHub"
let issues = [];
const github = http.createServer((req, res) => {
  let d = ''; req.on('data', (c) => d += c); req.on('end', () => {
    const body = d ? JSON.parse(d) : null;
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET' && req.url.includes('/issues')) return res.end(JSON.stringify(issues));
    if (req.method === 'GET' && req.url === '/repos/o/r') {
      if (req.headers.authorization !== 'Bearer secret-key') { res.statusCode = 401; return res.end('{}'); }
      return res.end(JSON.stringify({ full_name: 'o/r', private: true }));
    }
    if (req.method === 'PUT' && req.url.includes('/contents/shots/')) {
      if (seen.filter((s) => s.method === 'PUT' && s.url === req.url).length > 1) { res.statusCode = 422; return res.end('{}'); }
      res.statusCode = 201; return res.end('{}');
    }
    if (req.method === 'POST' && req.url.endsWith('/issues')) { issues.push({ created_at: new Date().toISOString() }); res.statusCode = 201; return res.end(JSON.stringify({ number: issues.length })); }
    res.statusCode = 404; res.end('{}');
  });
});
await new Promise((r) => github.listen(0, '127.0.0.1', r));
process.env.FEEDBACK_API = `http://127.0.0.1:${github.address().port}`;
process.env.FEEDBACK_REPO = 'o/r';
process.env.FEEDBACK_TOKEN = 'secret-key';
const { default: handler } = await import('../api/feedback.js');

// the handler behind a plain server, as Vercel calls it (parsed body, status().json())
const site = http.createServer((req, res) => {
  let d = ''; req.on('data', (c) => d += c); req.on('end', () => {
    try { req.body = d ? JSON.parse(d) : undefined; } catch { req.body = undefined; }
    res.status = (s) => { res.statusCode = s; return res; };
    res.json = (o) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
    handler(req, res);
  });
});
const serve = process.argv[2] === 'serve';
await new Promise((r) => site.listen(serve ? +process.argv[3] : 0, '127.0.0.1', r));
const URL_ = `http://127.0.0.1:${site.address().port}/`;
const call = async (body, ip = '1.1.1.1', method = 'POST') => {
  const r = await fetch(URL_, { method, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: body ? JSON.stringify(body) : undefined });
  return { st: r.status, j: await r.json(), text: undefined };
};
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const at = Date.now();

if (serve) { console.log('feedback test server on', URL_); setInterval(() => { if (seen.length) console.log(JSON.stringify(seen.splice(0).map((s) => [s.method, s.url, s.body && (s.body.title || s.body.message)]))); }, 500); }
else {
  test.after(() => { github.close(); site.close(); });

  test('GET says whether the key is set and GitHub takes it, and gives nothing else', async () => {
    let r = await call(null, '1.1.1.1', 'GET');
    assert.deepEqual(r.j, { ok: true, ready: true, works: true });
    assert.deepEqual(seen.map((s) => [s.method, s.url]), [['GET', '/repos/o/r']]);
    // a key GitHub no longer takes (revoked, expired): set, but not working
    process.env.FEEDBACK_TOKEN = 'revoked-key';
    r = await call(null, '1.1.1.1', 'GET');
    process.env.FEEDBACK_TOKEN = 'secret-key';
    assert.deepEqual(r.j, { ok: true, ready: true, works: false, github: 401 });
    seen.length = 0;
  });

  test('the check is open to everyone, so it never asks GitHub in a loop', async () => {
    // the same key within a minute: the kept answer, whoever asks
    let r = await call(null, '2.2.2.2', 'GET');
    assert.deepEqual(r.j, { ok: true, ready: true, works: true });
    const asked = seen.length;
    for (let i = 0; i < 5; i++) { r = await call(null, `2.2.2.${i}`, 'GET'); assert.deepEqual(r.j, { ok: true, ready: true, works: true }); }
    assert.equal(seen.length, asked);
    // and one address is answered by GitHub only a few times an hour (the key changes here, so nothing kept answers)
    let last = 200;
    for (let i = 0; i < 14 && last === 200; i++) {
      process.env.FEEDBACK_TOKEN = i % 2 ? 'secret-key' : 'revoked-key';
      last = (await call(null, '3.3.3.3', 'GET')).st;
    }
    process.env.FEEDBACK_TOKEN = 'secret-key';
    assert.equal(last, 429);
    assert.ok(seen.length - asked <= 12);
    seen.length = 0;
  });

  test('a picture, then the report: one issue with the picture in it, made with the server\'s key', async () => {
    let r = await call({ op: 'shot', at, n: 1, ext: 'png', data: PNG });
    assert.equal(r.st, 200); assert.equal(r.j.name, `shots/${at}-1.png`);
    // the same picture sent again by a second try is fine
    r = await call({ op: 'shot', at, n: 1, ext: 'png', data: PNG });
    assert.equal(r.st, 200);
    r = await call({ op: 'report', at, kind: 'idea', text: 'הצעה\nשורה שנייה', email: 'a@b.co', version: '9.9.9', info: 'מסך', shots: [[1, 'png']] });
    assert.equal(r.st, 200); assert.equal(r.j.number, 1);
    const is = seen.find((s) => s.method === 'POST');
    assert.equal(is.url, '/repos/o/r/issues');
    assert.equal(is.auth, 'Bearer secret-key');
    assert.equal(is.body.title, '[בקשת פונקציה] הצעה');
    assert.match(is.body.body, /\*\*מייל לבירור:\*\* a@b\.co/);
    assert.match(is.body.body, new RegExp(`o/r/blob/main/shots/${at}-1\\.png\\?raw=true`));
  });

  test('what is not a report is refused, and nothing reaches the repository', async () => {
    const n = seen.length;
    for (const b of [
      { op: 'report', at, text: '' }, { op: 'report', at: 5, text: 'x' }, { op: 'report', at, text: 'x', email: 'no' },
      { op: 'report', at, text: 'x'.repeat(60001) }, { op: 'report', at, text: 'x', shots: [[9, 'png']] },
      { op: 'shot', at, n: 1, ext: 'png', data: Buffer.from('<html>not a picture</html>').toString('base64') },
      { op: 'shot', at, n: 1, ext: 'exe', data: PNG }, { op: 'shot', at, n: 1, ext: 'png', data: '../x' },
      { op: 'read' }, [1], null,
    ]) assert.equal((await call(b, '2.2.2.2')).st, 400, JSON.stringify(b).slice(0, 60));
    assert.equal((await call(null, '2.2.2.2', 'DELETE')).st, 405);
    assert.equal(seen.length, n);
  });

  test('one address cannot flood: after 12 reports in an hour it waits', async () => {
    let st = 200, sent = 0;
    for (let i = 0; i < 14 && st === 200; i++) { st = (await call({ op: 'report', at, text: 'x' }, '3.3.3.3')).st; if (st === 200) sent++; }
    assert.equal(st, 429); assert.equal(sent, 12);
    // and everyone together: 60 reports in the repository's last hour
    issues = Array.from({ length: 60 }, () => ({ created_at: new Date().toISOString() }));
    assert.equal((await call({ op: 'report', at, text: 'x' }, '4.4.4.4')).st, 429);
  });
}

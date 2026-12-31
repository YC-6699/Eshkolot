// The address the program asks for the libraries' list when raw.githubusercontent.com is refused (api/library.js):
// `node --test site/test/library.test.mjs`.
import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/library.js';

const asked = [];
let answer = () => new Response('{"packs":[]}');
globalThis.fetch = async (u) => { asked.push(String(u)); return answer(); };
async function get(f) {
  const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k] = v; }, end(b) { this.body = b; } };
  await handler({ url: '/api/library?f=' + encodeURIComponent(f) }, res);
  return res;
}

test('passes on the list and the manifests, and nothing else', async () => {
  assert.equal((await get('index.json')).body, '{"packs":[]}');
  assert.equal((await get('otzaria/manifest.json')).statusCode, 200);
  assert.deepEqual(asked.map((u) => u.split('/library/')[1]), ['index.json', 'otzaria/manifest.json']);
  for (const f of ['', '../main/app.json', 'order/order.json', 'a/../manifest.json', 'https://x/index.json']) assert.equal((await get(f)).statusCode, 404);
  assert.equal(asked.length, 2);
});

test('what is no JSON is an error, and is not kept', async () => {
  answer = () => new Response('<html>');
  const r = await get('index.json');
  assert.equal(r.statusCode, 502);
  assert.equal(r.h['Cache-Control'], 'no-store');
});

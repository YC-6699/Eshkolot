/* The narration of a training video, by Google's speech model: GEMINI_API_KEY=… node scripts/video-voice.mjs <id> <out folder> <voice | voice,voice…>
   One voice: a WAV for every part of videos/<id>.json (<out>/<part>.wav). Several voices: one sample from each (<out>/sample-<voice>.wav), to choose by.
   Run by .github/workflows/video-voice.yml, where the key is a secret of the repository; it is sent only in the header, to Google only. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const [id, out, names] = process.argv.slice(2), key = process.env.GEMINI_API_KEY, model = process.env.TTS_MODEL || 'gemini-3.8-flash-tts';
if (!key) { console.error('The secret GEMINI_API_KEY is missing'); process.exit(1); }
if (!/^[\w-]+$/.test(id || '') || !/^\w+(,\w+)*$/.test(names || '')) { console.error('usage: video-voice.mjs <id> <out folder> <voice[,voice…]>'); process.exit(1); }
const def = JSON.parse(readFileSync(join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'videos', id + '.json'), 'utf8'));
mkdirSync(out, { recursive: true });
const wait = s => new Promise(r => setTimeout(r, s * 1000));
/** raw 16-bit mono sound as a WAV file (an older model answers without the heading) */
const wav = (pcm, rate) => { const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40); return Buffer.concat([h, pcm]); };
async function say(text, voice, file){
  const body = JSON.stringify({ contents: [{ role: 'user', parts: [{ text, speech_metadata: { style: def.voice } }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice } } } });
  for (let n = 1; ; n++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body });
    const j = await r.json().catch(() => ({})), d = j.candidates?.[0]?.content?.parts?.find(p => p.inlineData)?.inlineData;
    if (r.ok && d) { const b = Buffer.from(d.data, 'base64'); writeFileSync(join(out, file), b.subarray(0, 4).toString() === 'RIFF' ? b : wav(b, +(/rate=(\d+)/.exec(d.mimeType) || [0, 24000])[1])); console.log(file); return; }
    if (n >= 5 || (!r.ok && r.status !== 429 && r.status < 500)) throw new Error(`${file}: ${r.status} ${j.error?.message || 'no sound in the answer'}`);
    await wait(r.status === 429 ? 30 : 5);
  }
}
const voices = names.split(',');
if (voices.length === 1) for (const p of def.parts) await say(p.say, voices[0], p.id + '.wav');
else for (const v of voices) await say(def.parts.slice(0, 3).map(p => p.say).join(' '), v, `sample-${v}.wav`);

"""The narration of a training video, by an open speech model that runs here (Chatterbox Multilingual, MIT; its own built-in voice,
no real person's): python scripts/video-voice.py <id> <out folder> samples | full [variant] [takes]

samples: the first two parts said in several ways (VARIANTS), to choose by. full: a WAV for every part of videos/<id>.json.
Each part's words come from its `nik` (the narration with niqqud: the model reads by it). Every take is listened to by a Hebrew
recognition model (ivrit.ai's Whisper) and compared with the text, and the take nearest to it is kept; <out>/report.json tells what was heard."""
import difflib, json, re, sys
from pathlib import Path
import numpy as np, soundfile as sf, torch
from chatterbox.mtl_tts import ChatterboxMultilingualTTS
from faster_whisper import WhisperModel

VARIANTS = {  # name: (with niqqud, cfg_weight, exaggeration, temperature)
    "a": (True, .5, .5, .8), "b": (True, 0., .5, .8), "c": (True, .3, .35, .6), "d": (False, .5, .5, .8), "e": (False, 0., .4, .6)}
vid, out, what = sys.argv[1], Path(sys.argv[2]), sys.argv[3]
if not re.fullmatch(r"[\w-]+", vid): sys.exit("a video's id is letters, digits and -")
parts = json.loads((Path(__file__).parent.parent / "videos" / f"{vid}.json").read_text("utf8"))["parts"]
out.mkdir(parents=True, exist_ok=True)
tts = ChatterboxMultilingualTTS.from_pretrained("cpu")
ear = WhisperModel("ivrit-ai/whisper-large-v3-turbo-ct2", device="cpu", compute_type="int8")
letters = lambda s: " ".join(re.sub(r"[^א-ת ]", " ", re.sub("[\u0591-\u05c7]", "", s)).split())


def trim(x, sr):
    """the silence at both ends taken off, a little of it left"""
    loud = np.flatnonzero(np.abs(x) > .01)
    return x if not len(loud) else x[max(0, loud[0] - sr // 20):loud[-1] + sr // 6]


def say(part, variant, takes, seed0=1):
    nik, cfg, ex, temp = VARIANTS[variant]
    best = None
    for seed in range(seed0, seed0 + takes):
        torch.manual_seed(seed)
        x = trim(tts.generate(part["nik" if nik else "say"], language_id="he", cfg_weight=cfg, exaggeration=ex, temperature=temp).squeeze(0).numpy(), tts.sr)
        tmp = out / "_.wav"
        sf.write(tmp, x, tts.sr)
        heard = " ".join(s.text for s in ear.transcribe(str(tmp), language="he", beam_size=5)[0])
        tmp.unlink()
        like = difflib.SequenceMatcher(None, letters(part["say"]).replace(" ", ""), letters(heard).replace(" ", ""), autojunk=False).ratio()
        print(f"{part['id']} {variant} {seed}: {like:.3f} {len(x) / tts.sr:.1f}s {heard}", flush=True)
        if best is None or like > best[0]: best = (like, x, heard, seed)
        if like > .985: break
    return best


report = []
def keep(name, part, variant, takes):
    like, x, heard, seed = say(part, variant, takes)
    sf.write(out / f"{name}.wav", x, tts.sr)
    report.append({"file": name, "like": round(like, 3), "seconds": round(len(x) / tts.sr, 1), "seed": seed, "text": part["say"], "heard": heard})
    (out / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), "utf8")


if what == "samples":
    for v in VARIANTS:
        for p in parts[:2]: keep(f"sample-{v}-{p['id']}", p, v, 2)
else:
    for p in parts: keep(p["id"], p, sys.argv[4] if len(sys.argv) > 4 else "a", int(sys.argv[5]) if len(sys.argv) > 5 else 4)

"""The narration of a training video, by an open speech model that runs here (Chatterbox Multilingual, MIT). The
reader, videos/voice/reader.flac, was made from the model's own built-in voice, made lower: no real person's voice is copied: python scripts/video-voice.py <id> <out folder> samples <variant> | full <variant> <takes> <n>/<of>

samples: the first two parts said in one of the ways (VARIANTS), to choose by. full: a WAV for the parts of videos/<id>.json, every
<of>th of them from the <n>th: the workflow makes the shares side by side, each on a machine of its own.
Each part's words come from its `nik` (the narration with niqqud: the model reads by it). Every take is listened to by a Hebrew
recognition model (ivrit.ai's Whisper) and compared with the text, and the take nearest to it is kept; <out>/report-*.json tells what was heard."""
import difflib, json, re, sys
from pathlib import Path
import numpy as np, soundfile as sf, torch
from chatterbox.mtl_tts import ChatterboxMultilingualTTS
from faster_whisper import WhisperModel

VARIANTS = {  # name: (with niqqud, cfg_weight, exaggeration, temperature)
    "a": (True, .5, .5, .8), "b": (True, 0., .5, .8), "c": (True, .3, .35, .6), "d": (False, .5, .5, .8), "e": (False, 0., .4, .6)}
vid, out, what, way = sys.argv[1], Path(sys.argv[2]), sys.argv[3], sys.argv[4]
takes, share = (int(sys.argv[5]), sys.argv[6]) if what == "full" else (2, "1/1")
nth, of = map(int, share.split("/"))
if not re.fullmatch(r"[\w-]+", vid): sys.exit("a video's id is letters, digits and -")
parts = json.loads((Path(__file__).parent.parent / "videos" / f"{vid}.json").read_text("utf8"))["parts"]
out.mkdir(parents=True, exist_ok=True)
tts = ChatterboxMultilingualTTS.from_pretrained("cpu")
reader = Path(__file__).parent.parent / "videos" / "voice" / "reader.flac"  # the reader of all the videos: the model's own voice, made lower
if reader.exists(): tts.prepare_conditionals(str(reader))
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
        if like > .995: break
    return best


report = []
def keep(name, part, variant, takes):
    like, x, heard, seed = say(part, variant, takes)
    sf.write(out / f"{name}.wav", x, tts.sr)
    report.append({"file": name, "like": round(like, 3), "seconds": round(len(x) / tts.sr, 1), "seed": seed, "text": part["say"], "heard": heard})
    (out / f"report-{way}-{nth}.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), "utf8")


if what == "samples":
    for p in parts[:2]: keep(f"sample-{way}-{p['id']}", p, way, takes)
else:
    for p in parts[nth - 1::of]: keep(p["id"], p, way, takes)

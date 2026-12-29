# Training videos

Short videos, one subject each, drawn wholly in code (no recording of the screen), so a change in the program is a change of a few lines here.

- `<id>.json` – the parts: the words under the picture (`cap`) and the narration (`say`).
- `<id>.js` – `render(t)` draws the moment `t`; every moment is told by a part and a fraction of it (`at('desk', .3)`), so the picture follows the voice.
- `stage.css` – the look, shared.

Making one: Actions → video-voice (an open speech model that runs there, no key; it reads each part's `nik`, the narration with niqqud) commits the narration to `videos/voice/<id>/` on the branch it was started from (`report.json` there tells what a recognition model heard in each part); then
`node scripts/video.mjs <id> <work>` writes `<work>/<id>.mp4` (without a narration the parts last as long as reading them would). `--at parts` makes only pictures, for a look.
Needs Playwright and ffmpeg.

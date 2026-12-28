//! The work clock as a part of the program with no window and no engine sees it: the icon beside the system's
//! clock (`src-tauri/src/work_tray.rs`, the helper that also shows the Hebrew date) reads and moves the clock
//! through these functions, on the same `<data>/work.sqlite` the window uses. Besides: the stretch of time the
//! user was away from the computer while the clock ran (a *gap*), which is only NOTED here — the clock is never
//! stopped by itself, the user is asked — and the icon's picture.
use super::*;

/// What the icon shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Light {
    /// no clock runs
    Off,
    On,
    /// a break
    Paused,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Clock {
    pub light: Light,
    /// the job the clock runs on, or — while none runs — the job of the last record, which a click goes on with
    pub job: i64,
    /// "מכון התורה · שולחן ערוך" ("" = there is no job yet)
    pub name: String,
    /// worked in the running record so far (ms)
    pub ms: i64,
    /// when the running record began (0 = none runs)
    pub start: i64,
    /// a stretch the user was away in, waiting for his answer
    pub gap: Option<(i64, i64)>,
}

fn name_of(tree: &Tree, job: i64) -> String {
    let mut names: Vec<&str> = tree.chain(job).iter().map(|j| j.name.as_str()).collect();
    names.reverse();
    names.join(" · ")
}
fn clock_of(db: &Connection) -> Result<Clock> {
    let n = state(db)?;
    let tree = Tree::of(db)?;
    let live = |id: i64| db.query_row("SELECT 1 FROM job WHERE id=?1 AND gone IS NULL", [id], |_| Ok(())).optional().map(|x| x.is_some());
    Ok(match n.rec {
        Some(r) => Clock { light: if r.paused.is_some() { Light::Paused } else { Light::On }, job: r.job, name: name_of(&tree, r.job), ms: n.ms, start: r.start, gap: n.gap.map(|g| (g.from, g.to)) },
        None => {
            let job = if live(n.last_job)? { n.last_job } else { 0 };
            Clock { light: Light::Off, job, name: name_of(&tree, job), ms: 0, start: 0, gap: None }
        }
    })
}
pub fn clock(data: &Path) -> Result<Clock> {
    clock_of(&open(data)?)
}

/// One click: a running clock takes a break, a break ends, and with no clock running it starts on the job of the
/// last record ("one click goes on where you stopped"). `off` = the minutes the user's clock is ahead of UTC.
pub fn toggle(data: &Path, off: i64) -> Result<Clock> {
    let c = clock(data)?;
    match c.light {
        Light::On => {
            work_pause(data, PauseArgs { on: true, at: None })?;
        }
        Light::Paused => {
            work_pause(data, PauseArgs { on: false, at: None })?;
        }
        Light::Off if c.job != 0 => {
            work_start(data, StartArgs { job: c.job, note: None, at: None, off: Some(off), kind: None, task: None })?;
        }
        Light::Off => {}
    }
    clock(data)
}
/// The clock goes over to a job (or starts on it).
pub fn start(data: &Path, job: i64, off: i64) -> Result<Clock> {
    work_start(data, StartArgs { job, note: None, at: None, off: Some(off), kind: None, task: None })?;
    clock(data)
}
pub fn stop(data: &Path) -> Result<Clock> {
    work_stop(data, StopArgs { at: None, note: None, out: None })?;
    clock(data)
}
/// The jobs worked on last, the latest first (those the clock offers: not hidden, not deleted) → [(id, name)].
pub fn recent(data: &Path, n: usize) -> Result<Vec<(i64, String)>> {
    let db = open(data)?;
    let tree = Tree::of(&db)?;
    let mut q = db.prepare("SELECT r.job FROM rec r JOIN job j ON j.id = r.job WHERE r.gone IS NULL AND j.gone IS NULL AND j.hidden = 0 GROUP BY r.job ORDER BY max(r.start) DESC LIMIT ?1")?;
    let ids = q.query_map([n as i64], |r| r.get::<_, i64>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(ids.into_iter().map(|id| (id, name_of(&tree, id))).collect())
}
/// The computer is on and the clock is running (see `work_beat`).
pub fn beat(data: &Path) -> Result<bool> {
    work_beat(data, Nothing {})
}

/* ---------------- a gap ---------------- */

/// A stretch the user was away from the computer in while the clock ran (no key and no mouse for some minutes,
/// or the computer asleep or off), waiting for his answer: did the work go on?
#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkGap"))]
pub struct Gap {
    #[cfg_attr(test, ts(type = "number"))]
    pub from: i64,
    #[cfg_attr(test, ts(type = "number"))]
    pub to: i64,
}
/// The gap that waits, when it is of the record that runs now.
pub(super) fn gap_of(db: &Connection, rec: Option<&Rec>) -> Result<Option<Gap>> {
    let Some(r) = rec else { return Ok(None) };
    let (id, from, to) = (kv_get(db, "gap_rec")?, kv_get(db, "gap_from")?, kv_get(db, "gap_to")?);
    Ok((id == r.id && to > from && to > r.start).then_some(Gap { from: from.max(r.start), to }))
}
fn gap_clear(db: &Connection) -> Result<()> {
    db.execute("DELETE FROM kv WHERE k IN ('gap_rec', 'gap_from', 'gap_to')", [])?;
    Ok(())
}
/// A gap is noted, while a clock runs with no break on. One that waits already grows to hold the new one too.
pub fn gap_note(data: &Path, from: i64, to: i64) -> Result<bool> {
    let _g = writing();
    let db = open(data)?;
    let Some(r) = running(&db)? else { return Ok(false) };
    if r.paused.is_some() || to <= from || to <= r.start {
        return Ok(false);
    }
    let (from, to) = match gap_of(&db, Some(&r))? {
        Some(g) => (g.from.min(from), g.to.max(to)),
        None => (from, to),
    };
    kv_put(&db, "gap_rec", r.id)?;
    kv_put(&db, "gap_from", from.max(r.start))?;
    kv_put(&db, "gap_to", to)?;
    // the computer is on again
    kv_put(&db, "beat", now())?;
    Ok(true)
}
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkGapArgs"))]
pub(crate) struct GapArgs {
    #[cfg_attr(test, ts(type = "number"))]
    from: i64,
    #[cfg_attr(test, ts(type = "number"))]
    to: i64,
}
pub(crate) fn work_gap(data: &Path, a: GapArgs) -> Result<Now> {
    gap_note(data, a.from, a.to)?;
    state(&open(data)?)
}
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "WorkGapDone"))]
pub(crate) struct GapDone {
    /// "keep" = the work went on: nothing changes; "break" = it did not: the stretch becomes a break and the
    /// clock goes on; "stop" = it did not, and the record ends where the stretch began
    how: String,
    /// the moment the work really stopped, when it is not the gap's start (inside the gap)
    #[serde(default, deserialize_with = "lenient::int")]
    #[cfg_attr(test, ts(optional = nullable))]
    from: Option<i64>,
}
/// The user's answer about the gap that waits.
pub(crate) fn work_gap_done(data: &Path, a: GapDone) -> Result<Now> {
    let _g = writing();
    let db = open(data)?;
    let r = running(&db)?;
    if let (Some(r), Some(g)) = (r.as_ref(), gap_of(&db, r.as_ref())?) {
        let from = a.from.unwrap_or(g.from).clamp(r.start, g.to);
        match a.how.as_str() {
            "break" => {
                // a break that is on now began after the gap: it stays
                db.execute("UPDATE rec SET brk=brk+?2, mt=?3 WHERE id=?1", params![r.id, g.to - from, now()])?;
            }
            "stop" => super::stop(&db, r, from)?,
            _ => {}
        }
    }
    gap_clear(&db)?;
    kv_put(&db, "beat", now())?;
    state(&db)
}

/* ---------------- the icon ---------------- */

/// RGBA pixels of the icon, size×size: a red disc with a triangle while the clock runs, an amber one with two bars
/// in a break (or with an exclamation mark, `ask`: a gap waits for the user's answer), a grey clock face when none
/// runs. Shapes only, drawn here: sharp at every size, the same on a dark and a light taskbar.
pub fn icon(light: Light, ask: bool, size: usize) -> Vec<u8> {
    const N: usize = 4; // samples a side in a pixel
    let s = size as f32;
    let (cx, cy, rad) = (s / 2.0, s / 2.0, s * 0.47);
    let disc = |x: f32, y: f32| (x - cx).hypot(y - cy) <= rad;
    let rect = |x: f32, y: f32, x0: f32, y0: f32, x1: f32, y1: f32| x >= x0 * s && x <= x1 * s && y >= y0 * s && y <= y1 * s;
    // the colour of a point: None = nothing there
    let at = |x: f32, y: f32| -> Option<[u8; 3]> {
        const WHITE: [u8; 3] = [255, 255, 255];
        if !disc(x, y) {
            return None;
        }
        if ask {
            let mark = rect(x, y, 0.44, 0.22, 0.56, 0.60) || (x - cx).hypot(y - s * 0.74) <= s * 0.07;
            return Some(if mark { WHITE } else { [0xe0, 0x9a, 0x10] });
        }
        Some(match light {
            Light::On => {
                // a triangle pointing right: (0.38, 0.28) (0.38, 0.72) (0.74, 0.5)
                let (u, v) = (x / s, y / s);
                let inside = u >= 0.38 && (v - 0.5).abs() <= (0.74 - u) * (0.22 / 0.36);
                if inside {
                    WHITE
                } else {
                    [0xd6, 0x3f, 0x3f]
                }
            }
            Light::Paused => {
                if rect(x, y, 0.32, 0.29, 0.44, 0.71) || rect(x, y, 0.56, 0.29, 0.68, 0.71) {
                    WHITE
                } else {
                    [0xe0, 0x9a, 0x10]
                }
            }
            Light::Off => {
                // a ring, and the two hands of a clock at three o'clock
                let d = (x - cx).hypot(y - cy);
                let hands = rect(x, y, 0.46, 0.24, 0.54, 0.54) || rect(x, y, 0.46, 0.46, 0.72, 0.54);
                if d >= rad - s * 0.09 || hands {
                    [0x8b, 0x93, 0x9c]
                } else {
                    return None;
                }
            }
        })
    };
    let mut px = vec![0u8; size * size * 4];
    for yy in 0..size {
        for xx in 0..size {
            let (mut sum, mut n) = ([0u32; 3], 0u32);
            for sy in 0..N {
                for sx in 0..N {
                    if let Some(c) = at(xx as f32 + (sx as f32 + 0.5) / N as f32, yy as f32 + (sy as f32 + 0.5) / N as f32) {
                        for k in 0..3 {
                            sum[k] += c[k] as u32;
                        }
                        n += 1;
                    }
                }
            }
            if n == 0 {
                continue;
            }
            let i = (yy * size + xx) * 4;
            for k in 0..3 {
                px[i + k] = (sum[k] / n) as u8;
            }
            px[i + 3] = (n * 255 / (N * N) as u32) as u8;
        }
    }
    px
}

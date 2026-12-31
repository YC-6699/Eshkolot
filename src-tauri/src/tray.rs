// Today's Hebrew date in the taskbar's notification area (the tool "לוח שנה", reader/src/73-calendar.js), shown
// ALSO when the program is closed (the owner's choice, Dec 2026): the program's own file started with `--tray` is a
// small helper of its own — no window, no web view, no engine — that starts with Windows and keeps the picture of the
// day (okcore::hcal::icon: the day of the month), with the full date, the day's festival and the portion as its tip,
// and/or two lines of text beside the clock (taskbar_text.rs, Windows' own drawing; the setting `style`); a click opens
// the small calendar above the taskbar (cal_flyout.rs), whose "לוח השנה המלא" and the menu open the calendar in the
// program (`--calendar`, passed to a running copy by the single-instance plugin).
//
// The program and the helper share only files in `<data>/calendar`:
//   tray.json – the setting, written by the program (`cal_tray`, sent by the window's calTraySync): {on, israel,
//               turn: midnight|sunset|night, lat, lon, elev, style: icon|text|both, pos: clock|left|right, parts, size, secs, h12, day_plain, hide, walled …}; `off_by_user` when the helper's menu hid the date (the window then turns its
//               own setting off)
//   tray.lock – held by the running helper (one helper at a time; the program starts one when none holds it)
//   tray.pid  – the helper's process, closed by the installer before it installs (NSIS_HOOK_PREINSTALL, apply-name.mjs)
// The helper reads tray.json again when it changes (it looks every 20 s) and quits when the date was turned off.
// The same helper also keeps the work clock's icon (work_tray.rs) and the keys that open the program from any other
// (any_keys.rs), and lives while one of them is on.
// Starting with Windows is the value AUTORUN of HKCU\…\Run, set and removed by the program with the setting, and
// removed by the uninstaller.
use okcore::hcal;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

pub const ARG_TRAY: &str = "--tray";
pub const ARG_CAL: &str = "--calendar";
/// The value under HKCU\Software\Microsoft\Windows\CurrentVersion\Run (the uninstaller removes the same name)
#[cfg_attr(not(windows), allow(dead_code))]
pub const AUTORUN: &str = "EshkolotHebrewDate";
const ID: &str = "hebrew-date";

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Cfg {
    pub on: bool,
    pub israel: bool,
    /// when the Hebrew day turns: at midnight, at sunset or at the stars' coming out
    pub turn: hcal::barline::Turn,
    pub place: Option<(f64, f64, f64)>,
    /// how: "icon" (the day in a picture, in the notification area), "text" (two lines beside the clock) or "both"
    pub style: String,
    /// where the text stands: "clock" (beside the notification area), "left" or "right" (that side of the taskbar)
    pub pos: String,
    /// the text beside the clock: what stands in it (hcal::barline::PARTS), its size (small | normal | large)
    pub parts: Vec<String>,
    pub size: String,
    /// Windows' own clock is hidden (win_clock.rs); the window then adds the hour and the civil date to the text, and the user may take them out
    pub clock: bool,
    /// the text stands exactly where Windows' clock is, drawn over it (win_clock.rs `space_reserve`); never with `clock`
    pub over: bool,
    /// the hour with its seconds; the day of the month without its marks (יח), everywhere in the calendar
    pub secs: bool,
    /// the hour of twelve, with AM / PM
    pub h12: bool,
    pub day_plain: bool,
    /// the groups of days not told, and Purim as in the walled cities
    pub hide: Vec<String>,
    pub walled: bool,
    /// what the small calendar that comes up from the date shows (cal_flyout.rs), as the calendar tool's settings say:
    /// the minhag (Ashkenaz), the place's name, the times of the day wanted
    pub ashkenaz: bool,
    pub place_name: String,
    pub want: hcal::luach::Want,
    /// the user's own days (S.calEvents), marked in it, and the calendar it shows: "both", "hebrew" or "civil"
    pub events: Vec<Value>,
    pub fly: String,
    /// the reminders before times of the day (alert_win.rs); they come also while the date itself is hidden
    pub alerts: Vec<hcal::alerts::Alert>,
    /// days before one of the user's own days it is told (none = only the days that say so themselves)
    pub day_alert: Option<i64>,
}

impl Cfg {
    fn from_json(v: &Value) -> Cfg {
        let f = |k: &str| v.get(k).and_then(|x| x.as_f64());
        Cfg {
            on: v.get("on").and_then(|x| x.as_bool()).unwrap_or(false),
            israel: v.get("israel").and_then(|x| x.as_bool()).unwrap_or(true),
            // `sunset` alone: written by a version before the choice of three
            turn: match v.get("turn").and_then(|x| x.as_str()) {
                Some(t) => hcal::barline::Turn::of(t),
                None if v.get("sunset").and_then(|x| x.as_bool()) == Some(true) => hcal::barline::Turn::Sunset,
                None => Default::default(),
            },
            place: match (f("lat"), f("lon")) {
                (Some(a), Some(b)) => Some((a, b, f("elev").unwrap_or(0.0))),
                _ => None,
            },
            style: match v.get("style").and_then(|x| x.as_str()) {
                Some(s @ ("text" | "both")) => s.to_string(),
                _ => "icon".to_string(),
            },
            // the side of the taskbar; anything else (also "bar" / "above" of the first version) = the clock's side
            pos: match v.get("pos").and_then(|x| x.as_str()) {
                Some(s @ ("left" | "right")) => s.to_string(),
                _ => "clock".to_string(),
            },
            parts: texts(v.get("parts")).unwrap_or_else(|| hcal::barline::PARTS_DEF.map(String::from).to_vec()),
            clock: v.get("clock").and_then(|x| x.as_bool()).unwrap_or(false),
            over: v.get("over").and_then(|x| x.as_bool()).unwrap_or(false),
            size: one_of(v, "size", &["normal", "small", "large"]),
            secs: v.get("secs").and_then(|x| x.as_bool()).unwrap_or(false),
            h12: v.get("h12").and_then(|x| x.as_bool()).unwrap_or(false),
            day_plain: v.get("day_plain").and_then(|x| x.as_bool()).unwrap_or(false),
            hide: texts(v.get("hide")).unwrap_or_default(),
            walled: v.get("walled").and_then(|x| x.as_bool()).unwrap_or(false),
            ashkenaz: v.get("minhag").and_then(|x| x.as_str()) == Some("ash"),
            place_name: v.get("place_name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            want: want(v),
            events: v.get("events").and_then(|x| x.as_array()).cloned().unwrap_or_default(),
            fly: hcal::flyview::Show::of(v.get("fly").and_then(|x| x.as_str()).unwrap_or("")).name().to_string(),
            alerts: hcal::alerts::read(v.get("alerts")),
            day_alert: v.get("day_alert").and_then(|x| x.as_i64()).filter(|n| *n >= 0),
        }
    }
    /// The helper has something to do for the calendar
    fn live(&self) -> bool {
        self.on || !self.alerts.is_empty() || hcal::alerts::any_day(&self.events, self.day_alert)
    }
    /// The small calendar's settings
    fn flyout(&self) -> hcal::flyout::Cfg {
        hcal::flyout::Cfg {
            israel: self.israel,
            ashkenaz: self.ashkenaz,
            place: self.place,
            place_name: self.place_name.clone(),
            want: self.want.clone(),
            events: self.events.clone(),
            hide: self.hide.clone(),
            walled: self.walled,
            plain_day: self.day_plain,
        }
    }
    /// Does the text stand in place of Windows' clock
    #[cfg_attr(not(windows), allow(dead_code))]
    fn instead(&self) -> bool {
        self.on && self.clock && self.text()
    }
    /// Does the text stand over Windows' clock, exactly in its place
    #[cfg_attr(not(windows), allow(dead_code))]
    fn covers(&self) -> bool {
        self.on && self.over && !self.clock && self.text()
    }
    /// What stands in the text beside the Hebrew date
    #[cfg_attr(not(windows), allow(dead_code))]
    fn parts(&self) -> Vec<String> {
        let mut p = self.parts.clone();
        if self.secs {
            p.push(hcal::barline::WITH_SECONDS.to_string());
        }
        if self.h12 {
            p.push(hcal::barline::TWELVE.to_string());
        }
        p
    }
    #[cfg_attr(not(windows), allow(dead_code))]
    fn icon(&self) -> bool {
        self.style != "text"
    }
    #[cfg_attr(not(windows), allow(dead_code))]
    fn text(&self) -> bool {
        self.style != "icon"
    }
    fn to_json(&self) -> Value {
        let (lat, lon, elev) = match self.place {
            Some((a, b, c)) => (Some(a), Some(b), Some(c)),
            None => (None, None, None),
        };
        json!({ "on": self.on, "israel": self.israel, "turn": self.turn.name(), "lat": lat, "lon": lon, "elev": elev, "style": self.style, "pos": self.pos, "parts": self.parts, "size": self.size, "clock": self.clock, "over": self.over, "secs": self.secs, "h12": self.h12, "day_plain": self.day_plain, "hide": self.hide, "walled": self.walled,
            "minhag": if self.ashkenaz { "ash" } else { "sef" }, "place_name": self.place_name, "zm": self.want.zm, "shab_end": self.want.shab_end, "candles": self.want.candles,
            "luach": self.want.luach.name(), "luach_off": self.want.off, "round": self.want.round, "events": self.events, "fly": self.fly, "alerts": hcal::alerts::write(&self.alerts), "day_alert": self.day_alert })
    }
}

/// The times of the day the user wants shown (S.cal, as calWant of the window sends them)
fn want(v: &Value) -> hcal::luach::Want {
    let d = hcal::luach::Want::default();
    hcal::luach::Want {
        luach: hcal::luach::Luach::of(v.get("luach").and_then(|x| x.as_str()).unwrap_or("")),
        off: texts(v.get("luach_off")).unwrap_or_default(),
        zm: texts(v.get("zm")).unwrap_or(d.zm),
        shab_end: texts(v.get("shab_end")).unwrap_or(d.shab_end),
        candles: v.get("candles").and_then(|x| x.as_i64()).filter(|m| (0..=90).contains(m)),
        round: v.get("round").and_then(|x| x.as_bool()).unwrap_or(true),
    }
}

/// The text of a setting when it is one of those, else the first of them
fn one_of(v: &Value, k: &str, of: &[&str]) -> String {
    let x = v.get(k).and_then(|x| x.as_str()).unwrap_or("");
    of.iter().find(|o| **o == x).unwrap_or(&of[0]).to_string()
}

/// A list of texts, or nothing when it is not one
fn texts(v: Option<&Value>) -> Option<Vec<String>> {
    v.and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
}

fn dir(data: &Path) -> PathBuf {
    data.join("calendar")
}
fn cfg_path(data: &Path) -> PathBuf {
    dir(data).join("tray.json")
}
fn read_json(data: &Path) -> Value {
    // a file written by hand (Notepad, PowerShell) may begin with a byte-order mark
    std::fs::read(cfg_path(data)).ok().and_then(|b| serde_json::from_slice(b.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&b)).ok()).unwrap_or(Value::Null)
}
fn write_json(data: &Path, v: &Value) {
    let _ = std::fs::create_dir_all(dir(data));
    let tmp = dir(data).join("tray.json.tmp");
    if std::fs::write(&tmp, v.to_string()).is_ok() {
        let _ = std::fs::rename(&tmp, cfg_path(data));
    }
}

/// The computer's civil day now
fn civil_today() -> i64 {
    use chrono::Datelike;
    let d = chrono::Local::now().date_naive();
    hcal::fixed_from_greg(d.year() as i64, d.month() as i64, d.day() as i64)
}

/// The Hebrew day shown now (the day of the computer, or the next one once its evening came, by the setting), and
/// the ms until it turns next
fn today(cfg: &Cfg) -> (i64, Option<i64>) {
    let place = cfg.place.map(|(lat, lon, elev)| hcal::zmanim::Place { lat, lon, elev });
    cfg.turn.day(civil_today(), chrono::Local::now().timestamp_millis(), place)
}

fn picture(rd: i64) -> Option<tauri::image::Image<'static>> {
    let (_, _, d) = hcal::hebrew_from_fixed(rd);
    let size = 32;
    hcal::icon::day_icon(&hcal::day_label(d), size).map(|px| tauri::image::Image::new_owned(px, size as u32, size as u32))
}

/// The helper's sleep between two looks, which a changed setting ends at once (`wake`): an event of Windows' by a name
/// both know, so nothing is asked again and again
fn rest(ms: u64) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Threading::{CreateEventW, WaitForSingleObject};
        static EVENT: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
        // SAFETY: an event that wakes one waiter and falls back by itself, with a name that ends in a zero; its handle
        // is kept for the helper's whole life
        let ev = *EVENT.get_or_init(|| unsafe { CreateEventW(std::ptr::null(), 0, 0, WAKE.as_ptr()) } as usize);
        if ev != 0 {
            // SAFETY: the handle above, never closed
            unsafe { WaitForSingleObject(ev as _, ms.min(u32::MAX as u64 - 1) as u32) };
            return;
        }
    }
    std::thread::sleep(Duration::from_millis(ms));
}
/// The program changed a setting of the helper's: it looks now
pub(crate) fn wake() {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{OpenEventW, SetEvent, EVENT_MODIFY_STATE};
        // SAFETY: the helper's event by its name, opened, set and closed here; with no helper there is none
        unsafe {
            let ev = OpenEventW(EVENT_MODIFY_STATE, 0, WAKE.as_ptr());
            if !ev.is_null() {
                SetEvent(ev);
                CloseHandle(ev);
            }
        }
    }
}
#[cfg(windows)]
static WAKE: std::sync::LazyLock<Vec<u16>> = std::sync::LazyLock::new(|| "Local\\EshkolotHelperWake\0".encode_utf16().collect());

/// The program's own file, started apart (the helper, or the program to open the calendar)
pub(crate) fn spawn_self(arg: &str) -> bool {
    spawn_self_with(&[arg])
}
pub(crate) fn spawn_self_with(args: &[&str]) -> bool {
    let Ok(exe) = std::env::current_exe() else { return false };
    let mut c = std::process::Command::new(exe);
    c.args(args).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0000_0008 | 0x0000_0200); // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    }
    c.spawn().is_ok()
}

/// Start the helper with Windows, or not
fn autorun(on: bool) {
    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        let Ok((key, _)) = winreg::RegKey::predef(HKEY_CURRENT_USER).create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run") else { return };
        if on {
            if let Ok(exe) = std::env::current_exe() {
                let _ = key.set_value(AUTORUN, &format!("\"{}\" {}", exe.display(), ARG_TRAY));
            }
        } else {
            let _ = key.delete_value(AUTORUN);
        }
    }
    #[cfg(not(windows))]
    let _ = on;
}

/// The helper starts with Windows while the date or the work clock's icon (work_tray.rs) is on
pub(crate) fn autorun_now(data: &Path) {
    autorun(Cfg::from_json(&read_json(data)).live() || crate::work_tray::on(data) || crate::any_keys::on(data));
}

fn open_lock(data: &Path) -> std::io::Result<std::fs::File> {
    let _ = std::fs::create_dir_all(dir(data));
    std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(dir(data).join("tray.lock"))
}

/// Is a helper running now (it holds tray.lock)?
pub(crate) fn helper_running(data: &Path) -> bool {
    let Ok(f) = open_lock(data) else { return false };
    match f.try_lock() {
        Ok(()) => {
            let _ = f.unlock();
            false
        }
        Err(_) => true,
    }
}

/* ---------------- in the program ---------------- */

/// The program was started by a click on the date (`--calendar`): the window opens the calendar once it is up
#[derive(Default)]
pub struct OpenCal(pub AtomicBool);

/// `--calendar-day=YYYY-MM-DD`: the day the small calendar asked for ("לוח השנה המלא"), opened in the calendar tool;
/// `--calendar-day=settings`: its gear, the calendar's settings
pub const ARG_CAL_DAY: &str = "--calendar-day=";
const CAL_SETTINGS: &str = "settings";
static CAL_DAY: Mutex<Option<String>> = Mutex::new(None);

/// The day of the arguments, kept for the window (only a date of that very form)
pub fn note_day(argv: &[String]) -> Option<String> {
    let d = argv.iter().find_map(|a| a.strip_prefix(ARG_CAL_DAY))?;
    let ok = d == CAL_SETTINGS || d.len() == 10 && d.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() });
    if !ok {
        return None;
    }
    if let Ok(mut g) = CAL_DAY.lock() {
        *g = Some(d.to_string());
    }
    Some(d.to_string())
}

/// The window's setting changed, or the page started: {on, israel, turn, lat?, lon?, elev? …} (Cfg)
/// → {off: the user hid the date from the helper's menu (the window turns its setting off), open: open the calendar}
#[tauri::command]
pub fn cal_tray(app: AppHandle, args: Value) -> Value {
    let open = app.try_state::<OpenCal>().map(|o| o.0.swap(false, Ordering::SeqCst)).unwrap_or(false);
    let day = if open { CAL_DAY.lock().ok().and_then(|mut g| g.take()) } else { None };
    let Ok(data) = app.path().app_data_dir() else { return json!({ "open": open, "day": day }) };
    let old = read_json(&data);
    if old.get("off_by_user").and_then(|v| v.as_bool()) == Some(true) {
        // the helper's menu hid it: that wins over the window's older setting
        write_json(&data, &Cfg { on: false, ..Cfg::from_json(&args) }.to_json());
        autorun_now(&data);
        #[cfg(windows)]
        {
            crate::win_clock::apply(false);
            crate::win_clock::space_restore();
        }
        return json!({ "off": true, "open": open, "day": day });
    }
    let mut cfg = Cfg::from_json(&args);
    // the user turned Windows' clock on again: that wins over the window's older setting, once
    let clock_off = old.get("clock_off").and_then(|v| v.as_bool()) == Some(true);
    if clock_off {
        cfg.clock = false;
        write_json(&data, &cfg.to_json());
    }
    #[cfg(windows)]
    let clock = crate::win_clock::supported();
    #[cfg(not(windows))]
    let clock = false;
    if old.is_null() || Cfg::from_json(&old) != cfg {
        write_json(&data, &cfg.to_json());
        wake();
    }
    autorun_now(&data);
    if cfg.live() && !helper_running(&data) {
        spawn_self(ARG_TRAY);
    }
    // the helper does not run, or was closed by force: Windows' clock comes back from here
    #[cfg(windows)]
    if !cfg.instead() {
        crate::win_clock::apply(false);
    }
    #[cfg(windows)]
    if !cfg.covers() {
        crate::win_clock::space_restore();
    }
    json!({ "open": open, "day": day, "clock": clock, "clock_off": clock_off })
}

/// Another start of the program (a click on the date, or the user opened it again): the running copy comes forward
pub fn second_start(app: &AppHandle, argv: &[String]) {
    // a start by a link carries the link alone (`only_link`)
    let argv = crate::only_link(argv.to_vec());
    let argv = &argv[..];
    // the bridge of an AI program asked for a host while the program runs: it is the host, and nothing comes forward
    if argv.iter().any(|a| a == crate::ARG_AI_HOST) {
        return;
    }
    // the program runs with no window (it was started to answer an AI program's tools): now it gets one
    if app.get_webview_window("main").is_none() {
        if argv.iter().any(|a| a == ARG_CAL) {
            note_day(argv);
            if let Some(o) = app.try_state::<OpenCal>() {
                o.0.store(true, std::sync::atomic::Ordering::SeqCst);
            }
        }
        if let Some(p) = crate::pack_file_arg(argv) {
            if let Some(o) = app.try_state::<crate::OpenFile>() {
                if let Ok(mut g) = o.0.lock() {
                    *g = Some(p);
                }
            }
        }
        if let Some(l) = crate::link_arg(argv) {
            if let Some(o) = app.try_state::<crate::OpenLink>() {
                if let Ok(mut g) = o.0.lock() {
                    *g = Some(l);
                }
            }
        }
        let _ = crate::main_window(app);
        return;
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        if argv.iter().any(|a| a == ARG_CAL) {
            // the day is checked to be YYYY-MM-DD or "settings" (note_day), so it goes into the script as it is
            let _ = match note_day(argv) {
                Some(d) => {
                    let _ = CAL_DAY.lock().map(|mut g| g.take());
                    w.eval(format!("window.calOpen && window.calOpen('{d}')"))
                }
                None => w.eval("window.calOpen && window.calOpen()"),
            };
        }
        if argv.iter().any(|a| a == crate::work_tray::ARG_WORK) {
            let _ = w.eval("window.workFromTray && window.workFromTray()");
        }
        // a library file opened by a double click while the program runs: the window takes it (`open_file_arg`)
        if let Some(p) = crate::pack_file_arg(argv) {
            if let Some(o) = app.try_state::<crate::OpenFile>() {
                if let Ok(mut g) = o.0.lock() {
                    *g = Some(p);
                }
            }
            let _ = w.eval("window.packFileArg && window.packFileArg()");
        }
        // a link to a book clicked while the program runs: the window opens it (`open_link_arg`, 87-book-links.ts)
        if let Some(l) = crate::link_arg(argv) {
            if let Some(o) = app.try_state::<crate::OpenLink>() {
                if let Ok(mut g) = o.0.lock() {
                    *g = Some(l);
                }
            }
            let _ = w.eval("window.linkArg && window.linkArg()");
        }
    }
}

/* ---------------- the helper (`--tray`) ---------------- */

struct Helper {
    data: PathBuf,
    _lock: std::fs::File,
    cfg: Mutex<(Cfg, Option<SystemTime>)>,
}

/// The helper's menu hid the date: kept for the program, which turns its own setting off when its window next asks
fn hide_by_user(app: &AppHandle) {
    let h = app.state::<Helper>();
    let mut v = read_json(&h.data);
    if !v.is_object() {
        v = json!({});
    }
    v["on"] = json!(false);
    v["off_by_user"] = json!(true);
    write_json(&h.data, &v);
    autorun_now(&h.data);
    #[cfg(windows)]
    {
        crate::win_clock::apply(false);
        crate::win_clock::space_restore();
    }
    if crate::work_tray::on(&h.data) || crate::any_keys::on(&h.data) || Cfg::from_json(&v).live() {
        // the helper stays for the work clock's icon, the reminders or the keys (any_keys.rs); the date goes now
        hide_date(app);
    } else {
        app.exit(0);
    }
}
fn hide_date(app: &AppHandle) {
    #[cfg(windows)]
    crate::taskbar_text::hide();
    let _ = app.remove_tray_by_id(ID);
}

/// Windows 11 puts a new icon of the notification area in its hidden overflow (under the arrow); the user who turned
/// the date on wants to see it, so once Windows has listed our icon (`HKCU\Control Panel\NotifyIconSettings\<n>`,
/// a few seconds after it first appears) it is shown — unless the user already chose for it (`IsPromoted` is there:
/// moved into the overflow by hand, it stays there).
#[cfg(windows)]
pub(crate) fn promote_icon() {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE};
    // once for each icon of the helper (the date, the work clock): Windows lists each apart
    static TIMES: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    if TIMES.fetch_add(1, Ordering::SeqCst) >= 2 {
        return;
    }
    {
        let Some(name) = std::env::current_exe().ok().and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase())) else { return };
        std::thread::spawn(move || {
            for _ in 0..10 {
                std::thread::sleep(Duration::from_secs(3));
                let Ok(root) = winreg::RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Control Panel\NotifyIconSettings") else { continue };
                for sub in root.enum_keys().flatten() {
                    let Ok(k) = root.open_subkey_with_flags(&sub, KEY_READ | KEY_SET_VALUE) else { continue };
                    let path: String = k.get_value("ExecutablePath").unwrap_or_default();
                    let path = path.to_lowercase();
                    if path.ends_with(&format!("\\{name}")) && k.get_raw_value("IsPromoted").is_err() {
                        let _ = k.set_value("IsPromoted", &1u32);
                    }
                }
            }
        });
    }
}

/// The text beside the clock as it is this minute
#[cfg_attr(not(windows), allow(dead_code))]
fn text_now(rd: i64, cfg: &Cfg) -> hcal::barline::Lines {
    use chrono::Timelike;
    let n = chrono::Local::now();
    hcal::barline::lines(rd, civil_today(), (n.hour(), n.minute(), n.second()), &cfg.parts(), &cfg.flyout().opts())
}

/// The day as the setting wants it: the picture in the notification area, the text beside the clock, or both
fn show(app: &AppHandle, rd: i64, cfg: &Cfg) {
    #[cfg(windows)]
    {
        if cfg.text() {
            let pos = match cfg.pos.as_str() {
                "left" => crate::taskbar_text::Pos::Left,
                "right" => crate::taskbar_text::Pos::Right,
                _ => crate::taskbar_text::Pos::Clock,
            };
            crate::taskbar_text::show(crate::taskbar_text::Text { lines: text_now(rd, cfg), size: cfg.size.clone() }, pos, cfg.covers() && crate::win_clock::supported());
        } else {
            crate::taskbar_text::hide();
        }
        if !cfg.icon() {
            let _ = app.remove_tray_by_id(ID);
            return;
        }
    }
    let text = hcal::barline::tip(rd, &cfg.flyout().opts());
    if let Some(t) = app.tray_by_id(ID) {
        let _ = t.set_icon(picture(rd));
        let _ = t.set_tooltip(Some(&text));
        return;
    }
    let Some(img) = picture(rd) else { return };
    let open = MenuItem::with_id(app, "cal-open", "פתיחת לוח השנה", true, None::<&str>);
    let hide = MenuItem::with_id(app, "cal-hide", "הסתרת התאריך משורת המשימות", true, None::<&str>);
    let (Ok(open), Ok(hide)) = (open, hide) else { return };
    let Ok(menu) = Menu::with_items(app, &[&open, &hide]) else { return };
    let _ = TrayIconBuilder::with_id(ID)
        .icon(img)
        .tooltip(&text)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "cal-open" => {
                spawn_self(ARG_CAL);
            }
            "cal-hide" => hide_by_user(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                // the small calendar comes up from the date (cal_flyout.rs); elsewhere the program opens
                #[cfg(windows)]
                {
                    let a = tray.app_handle().clone();
                    let _ = tray.app_handle().run_on_main_thread(move || flyout(&a));
                }
                #[cfg(not(windows))]
                {
                    let _ = tray;
                    spawn_self(ARG_CAL);
                }
            }
        })
        .build(app);
    #[cfg(windows)]
    promote_icon();
}

/// The small calendar, opened (or closed) from the date's icon or text; on the helper's main thread
#[cfg(windows)]
fn flyout(app: &AppHandle) {
    let cfg = reload(&app.state::<Helper>());
    let (today, _) = self::today(&cfg);
    let civil = civil_today();
    crate::cal_flyout::toggle(crate::cal_flyout::Open { cfg: cfg.flyout(), show: hcal::flyview::Show::of(&cfg.fly), today, civil });
}

/// tray.json again, if it changed since it was last read
fn reload(h: &Helper) -> Cfg {
    let t = std::fs::metadata(cfg_path(&h.data)).and_then(|m| m.modified()).ok();
    let mut g = h.cfg.lock().unwrap();
    if t != g.1 {
        *g = (Cfg::from_json(&read_json(&h.data)), t);
    }
    g.0.clone()
}

/// The reminders the user asked to be told again, each with its moment
static AGAIN: Mutex<Vec<(i64, Vec<hcal::alerts::Note>)>> = Mutex::new(Vec::new());

/// The user's own days that left their card unread (alert_win.rs `on_gone`)
static GONE: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// The user's own days he was told of and read (`<data>/calendar/told.json`: "<event>@<day>"), so each is told once
static TOLD: Mutex<Option<(std::path::PathBuf, Vec<String>)>> = Mutex::new(None);
fn told_open(data: &Path) {
    let file = dir(data).join("told.json");
    let list = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Vec<String>>(&b).ok()).unwrap_or_default();
    if let Ok(mut g) = TOLD.lock() {
        *g = Some((file, list));
    }
}
fn told(key: &str) -> bool {
    TOLD.lock().ok().is_some_and(|g| g.as_ref().is_some_and(|(_, l)| l.iter().any(|k| k == key)))
}
/// Read: kept, without the days that are long over
fn told_add(keys: Vec<String>) {
    let Ok(mut g) = TOLD.lock() else { return };
    let Some((file, list)) = g.as_mut() else { return };
    let old = civil_today() - 3;
    list.retain(|k| k.rsplit('@').next().and_then(|d| d.parse::<i64>().ok()).is_some_and(|d| d >= old));
    list.extend(keys);
    list.sort();
    list.dedup();
    if let Ok(text) = serde_json::to_vec(list) {
        let _ = std::fs::write(file, text);
    }
}

/// The reminders before times of the day, looked at in the helper's loop
#[derive(Default)]
struct Reminders {
    /// the settings and the civil day the next one was found for, and that one
    of: Option<(Cfg, i64)>,
    next: Vec<hcal::alerts::Note>,
    /// everything up to this moment was told
    from: i64,
    /// the user's own days whose card came up in this run
    shown: Vec<String>,
}

impl Reminders {
    /// Tell what is due now; → the ms until the next one
    fn tick(&mut self, cfg: &Cfg, tell: impl Fn(Vec<hcal::alerts::Note>), rest: impl Fn()) -> u64 {
        let now = chrono::Local::now().timestamp_millis();
        let civil = civil_today();
        let fly = cfg.flyout();
        let find = |from: i64| hcal::alerts::next(&cfg.alerts, &fly, civil, from);
        if self.of.as_ref().is_none_or(|(c, d)| c != cfg || *d != civil) {
            // the first look, or other settings: from now on; a new day: from where it stood
            if self.of.as_ref().is_none_or(|(c, _)| c.alerts != cfg.alerts || c.place != cfg.place || c.want != cfg.want) {
                self.from = now;
            }
            self.next = find(self.from);
            self.of = Some((cfg.clone(), civil));
        }
        while let Some(ring) = self.next.first().map(|n| n.ring).filter(|r| *r <= now) {
            self.from = ring;
            let next = find(ring);
            let due: Vec<_> = std::mem::replace(&mut self.next, next).into_iter().filter(|n| hcal::alerts::worth(n, now)).collect();
            if !due.is_empty() && !hcal::alerts::silent(&fly, now) {
                tell(due);
            }
        }
        // those asked for again: never on Shabbat, and not once their time is over
        let again = AGAIN.lock().map(|mut g| {
            let (due, wait): (Vec<_>, Vec<_>) = std::mem::take(&mut *g).into_iter().partition(|(at, _)| *at <= now);
            *g = wait;
            (due, g.iter().map(|(at, _)| *at).min())
        });
        let (due, wait) = again.unwrap_or_default();
        for (_, notes) in due {
            let notes: Vec<_> = notes.into_iter().filter(|n| hcal::alerts::worth(n, now)).collect();
            if !notes.is_empty() && !cfg.alerts.is_empty() && !hcal::alerts::silent(&fly, now) {
                tell(notes);
            }
        }
        // the user's own days that are near: once each, and never on Shabbat or a festival
        if let Ok(mut g) = GONE.lock() {
            // days that left the card unread are told again
            self.shown.retain(|k| !g.contains(k));
            g.clear();
        }
        if !hcal::alerts::any_day(&cfg.events, cfg.day_alert) {
        } else if hcal::alerts::silent(&fly, now) {
            // a card still up when Shabbat or a festival comes in goes, and what was not read comes again after it
            if !self.shown.is_empty() {
                self.shown.clear();
                rest();
            }
        } else {
            let days: Vec<_> = hcal::alerts::days(&fly, cfg.day_alert, civil, now).into_iter().filter(|n| !self.shown.contains(&n.key) && !told(&n.key)).collect();
            if !days.is_empty() {
                self.shown.extend(days.iter().map(|n| n.key.clone()));
                tell(days);
            }
        }
        let next = self.next.first().map(|n| n.ring).into_iter().chain(wait).min();
        next.map_or(u64::MAX, |t| (t - now).max(1) as u64 + 5)
    }
}

/// The helper's whole life: `<program> --tray`
pub fn helper_main() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            let lock = open_lock(&data)?;
            if lock.try_lock().is_err() {
                // another helper shows the date already
                std::process::exit(0);
            }
            let _ = std::fs::write(dir(&data).join("tray.pid"), std::process::id().to_string());
            let work = crate::work_tray::on(&data) || crate::any_keys::on(&data);
            told_open(&data);
            let h = Helper { data, _lock: lock, cfg: Mutex::new((Cfg::default(), None)) };
            if !reload(&h).live() && !work {
                std::process::exit(0);
            }
            app.manage(h);
            let handle = app.handle().clone();
            #[cfg(windows)]
            {
                // the text's clicks come on the main thread (its window's messages)
                let a = handle.clone();
                let b = handle.clone();
                crate::taskbar_text::note_at(&dir(&handle.state::<Helper>().data));
                crate::taskbar_text::on_act(move |act| match act {
                    crate::taskbar_text::Act::Open => flyout(&b),
                    crate::taskbar_text::Act::Hide => hide_by_user(&a),
                });
                crate::alert_win::on_done(told_add);
                crate::alert_win::on_gone(|keys| {
                    if let Ok(mut g) = GONE.lock() {
                        g.extend(keys);
                    }
                });
                crate::alert_win::on_again(|notes, at| {
                    if let Ok(mut g) = AGAIN.lock() {
                        g.push((at, notes));
                    }
                });
                // "לוח השנה המלא" of the small calendar: the program, at that day
                crate::cal_flyout::on_ask(|a| {
                    let day = match a {
                        crate::cal_flyout::Ask::Full(rd) => {
                            let (y, m, d) = hcal::greg_from_fixed(rd);
                            format!("{ARG_CAL_DAY}{y:04}-{m:02}-{d:02}")
                        }
                        // its gear: the calendar's settings in the program
                        crate::cal_flyout::Ask::Settings => format!("{ARG_CAL_DAY}{CAL_SETTINGS}"),
                    };
                    spawn_self_with(&[ARG_CAL, &day]);
                });
            }
            // one thread, asleep almost always: it wakes when the day turns, and every 20 s to see whether the setting
            // changed; while the work clock's icon is on (work_tray.rs) it looks at that clock every two seconds
            std::thread::spawn(move || {
                let mut shown: Option<(i64, Cfg)> = None;
                let mut reminders = Reminders::default();
                #[cfg(windows)]
                let mut minute = String::new();
                loop {
                    let cfg = reload(&handle.state::<Helper>());
                    let work = crate::work_tray::tick(&handle);
                    let keys = crate::any_keys::tick(&handle.state::<Helper>().data);
                    // Windows' clock comes back before the text goes, and goes only once the text is there (below)
                    #[cfg(windows)]
                    if !cfg.instead() {
                        crate::win_clock::apply(false);
                    }
                    #[cfg(windows)]
                    if cfg.covers() {
                        crate::win_clock::space_want();
                    } else {
                        crate::win_clock::space_restore();
                    }
                    if !cfg.live() && !work && !keys {
                        handle.exit(0);
                        return;
                    }
                    let mut ms = 20_000u64;
                    if cfg.on {
                        let (rd, to_turn) = today(&cfg);
                        if shown.as_ref() != Some(&(rd, cfg.clone())) {
                            let a = handle.clone();
                            let c = cfg.clone();
                            let _ = handle.run_on_main_thread(move || show(&a, rd, &c));
                            shown = Some((rd, cfg.clone()));
                        }
                        let now = chrono::Local::now();
                        #[cfg(windows)]
                        if cfg.instead() && !crate::win_clock::apply(true) {
                            // the user turned it on again in Windows' settings: our setting goes off, here and in the window
                            let h = handle.state::<Helper>();
                            let mut v = read_json(&h.data);
                            if v.is_object() {
                                v["clock"] = json!(false);
                                v["clock_off"] = json!(true);
                                write_json(&h.data, &v);
                            }
                        }
                        // the hour in the text: written again as the minute turns, and nothing else of the date
                        #[cfg(windows)]
                        if cfg.text() && cfg.parts().iter().any(|p| p == "hour") {
                            use chrono::Timelike;
                            let l = text_now(rd, &cfg);
                            if l.clock[0] != minute {
                                minute = l.clock[0].clone();
                                let _ = handle.run_on_main_thread(move || crate::taskbar_text::lines(l));
                            }
                            // until the minute turns; with the seconds, until the second does
                            ms = ms.min(if cfg.secs { 1000 - (now.timestamp_subsec_millis() as u64).min(990) + 15 } else { 60_000 - (now.second() as u64 * 1000 + now.timestamp_subsec_millis() as u64).min(59_900) + 30 });
                        }
                        let midnight = (now.date_naive() + chrono::Days::new(1)).and_hms_opt(0, 0, 1).unwrap();
                        ms = ms.min((midnight - now.naive_local()).num_milliseconds().max(1000) as u64);
                        if let Some(s) = to_turn {
                            ms = ms.min(s.max(1000) as u64 + 1000);
                        }
                    } else if shown.take().is_some() {
                        // the date was turned off and the helper stays for the work clock
                        let a = handle.clone();
                        let _ = handle.run_on_main_thread(move || hide_date(&a));
                    }
                    let left = reminders.tick(
                        &cfg,
                        |notes| {
                            #[cfg(windows)]
                            let _ = handle.run_on_main_thread(move || crate::alert_win::show(notes));
                            #[cfg(not(windows))]
                            drop(notes);
                        },
                        || {
                            #[cfg(windows)]
                            let _ = handle.run_on_main_thread(crate::alert_win::rest);
                        },
                    );
                    ms = ms.min(left);
                    if work {
                        ms = ms.min(crate::work_tray::TICK.as_millis() as u64);
                    }
                    rest(ms);
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while starting the date helper");
    app.run(|_app, ev| {
        // no window ever opens here: the helper lives until the date is turned off
        if let tauri::RunEvent::ExitRequested { api, code: None, .. } = ev {
            api.prevent_exit();
        }
    });
}

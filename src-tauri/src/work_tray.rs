// The work clock beside the system's clock (the tool ניהול זמן עבודה, reader/src/87-work.ts), there ALSO when the
// program is closed — the owner called it one of the most important things in such a tool, and wanted it apart from
// the Hebrew date's icon, as one may want the one and not the other. It lives in the same small helper as the date
// (`<program> --tray`, tray.rs: no window, no web view, no engine), which reads and moves the clock straight in
// `<data>/work.sqlite` through `okcore::work::clock`.
//
//   the icon   – red with a triangle while the clock runs, amber with two bars in a break, a grey clock face when
//                none runs; its tip says the job and the time worked
//   a click    – a running clock takes a break, a break ends, and with no clock it starts on the job worked on last
//   two clicks – the program opens at the tool (`--work`)
//   the menu   – the same, the end of the record, another job of the last ones, and hiding the icon
//   a shortcut – one key combination that does the click from any program (`hotkey`, Windows' RegisterHotKey)
//   away       – with the clock running and no key or mouse for `idle` minutes (or the computer asleep), the stretch
//                is NOTED when the user is back (`gap_note`); the icon turns amber with a mark, and the program
//                asks whether the work went on. The clock is never stopped by itself.
//
// The program and the helper share `<data>/work/tray.json` — the setting, written by the program (`work_tray`):
// {on, idle, hotkey}, `off_by_user` when the icon's menu hid it, and `hotkey_failed` when Windows refused the
// combination (another program holds it), `hotkey_again` while the helper is asked to try it anew — and tray.rs's lock, process number and start with Windows.

use crate::tray::spawn_self;
use okcore::work::clock::{self, Clock, Light};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};
use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

pub const ARG_WORK: &str = "--work";
const ID: &str = "work-clock";
/// The helper looks at the clock this often while the icon is on (the files' times only, unless they changed)
pub const TICK: Duration = Duration::from_secs(2);
/// A tick that comes this long after the one before: the computer slept
const SLEPT_MS: i64 = 3 * 60_000;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Cfg {
    pub on: bool,
    /// minutes with no key and no mouse after which the user is asked (0 = never)
    pub idle: i64,
    /// "Ctrl+Alt+Space" (keys named as the program's shortcuts are), "" = none
    pub hotkey: String,
}
impl Cfg {
    fn from_json(v: &Value) -> Cfg {
        Cfg { on: v.get("on").and_then(|x| x.as_bool()).unwrap_or(false), idle: v.get("idle").and_then(|x| x.as_i64()).unwrap_or(10).clamp(0, 600), hotkey: v.get("hotkey").and_then(|x| x.as_str()).unwrap_or("").to_string() }
    }
    fn to_json(&self) -> Value {
        json!({ "on": self.on, "idle": self.idle, "hotkey": self.hotkey })
    }
}
fn dir(data: &Path) -> PathBuf {
    data.join("work")
}
fn cfg_path(data: &Path) -> PathBuf {
    dir(data).join("tray.json")
}
fn read_json(data: &Path) -> Value {
    std::fs::read(cfg_path(data)).ok().and_then(|b| serde_json::from_slice(b.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&b)).ok()).unwrap_or(Value::Null)
}
fn write_json(data: &Path, v: &Value) {
    let _ = std::fs::create_dir_all(dir(data));
    let tmp = dir(data).join("tray.json.tmp");
    if std::fs::write(&tmp, v.to_string()).is_ok() {
        let _ = std::fs::rename(&tmp, cfg_path(data));
    }
}
/// Is the icon turned on (asked by tray.rs: the helper lives while the date or this is on)?
pub fn on(data: &Path) -> bool {
    Cfg::from_json(&read_json(data)).on
}
fn now_ms() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}
/// The minutes the user's clock is ahead of UTC
fn offset() -> i64 {
    (chrono::Local::now().offset().local_minus_utc() / 60) as i64
}

/// How long ago the last key or mouse movement was, in any program (ms; 0 where it cannot be known)
pub fn idle_ms() -> i64 {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::SystemInformation::GetTickCount;
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
        let mut li = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        // SAFETY: `li` is a LASTINPUTINFO of the size it says, alive for the call
        if unsafe { GetLastInputInfo(&mut li) } != 0 {
            // SAFETY: no arguments
            return unsafe { GetTickCount() }.wrapping_sub(li.dwTime) as i64;
        }
    }
    0
}

/* ---------------- in the program ---------------- */

/// The program was started by two clicks on the icon (`--work`): the window opens the tool once it is up
#[derive(Default)]
pub struct OpenWork(pub AtomicBool);

/// The window's setting changed, or the page started: {on, idle, hotkey, again: a combination Windows refused is
/// tried anew (its answer is in the file at the helper's next tick)}
/// → {off: the icon's menu hid it (the window turns its setting off), open: open the tool,
///    hotkey_failed: Windows refused the combination}
#[tauri::command]
pub fn work_tray(app: AppHandle, args: Value) -> Value {
    let open = app.try_state::<OpenWork>().map(|o| o.0.swap(false, Ordering::SeqCst)).unwrap_or(false);
    let Ok(data) = app.path().app_data_dir() else { return json!({ "open": open }) };
    let old = read_json(&data);
    let cfg = Cfg::from_json(&args);
    if old.get("off_by_user").and_then(|v| v.as_bool()) == Some(true) {
        write_json(&data, &Cfg { on: false, ..cfg }.to_json());
        crate::tray::autorun_now(&data);
        return json!({ "off": true, "open": open });
    }
    let failed = old.get("hotkey_failed").and_then(|v| v.as_str()) == Some(cfg.hotkey.as_str()) && !cfg.hotkey.is_empty();
    let again = failed && args.get("again").and_then(|v| v.as_bool()) == Some(true);
    if again || old.is_null() || Cfg::from_json(&old) != cfg {
        let mut v = cfg.to_json();
        if failed {
            v["hotkey_failed"] = json!(cfg.hotkey);
        }
        if again {
            v["hotkey_again"] = json!(true);
        }
        write_json(&data, &v);
    }
    crate::tray::autorun_now(&data);
    if cfg.on && !crate::tray::helper_running(&data) {
        spawn_self(crate::tray::ARG_TRAY);
    }
    json!({ "open": open, "hotkey_failed": failed })
}

/// For the window, which watches for the user being away itself while no icon does: ms since the last key or
/// mouse movement in any program
#[tauri::command]
pub fn work_idle() -> i64 {
    idle_ms()
}

/* ---------------- in the helper ---------------- */

#[derive(Default)]
struct State {
    cfg: (Cfg, Option<SystemTime>),
    /// the times of the database's files when the clock was last read, and what was read
    sig: Option<(Option<SystemTime>, Option<SystemTime>)>,
    clock: Option<Clock>,
    /// what the icon shows now: the light, whether a gap waits, its tip, the jobs of its menu
    shown: Option<(Light, bool, String, Vec<(i64, String)>)>,
    /// the user went away then (ms), with the clock running
    away: Option<i64>,
    last_tick: i64,
    last_beat: i64,
    hotkey: String,
}
static STATE: Mutex<Option<State>> = Mutex::new(None);
/// Something moved the clock here: read it again at once
static FORCE: AtomicBool = AtomicBool::new(false);
/// A click waits to see whether a second one comes (its number), and when the last two clicks came (ms)
static CLICK: AtomicU64 = AtomicU64::new(0);
static DOUBLE_AT: AtomicU64 = AtomicU64::new(0);

fn data_of(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok()
}
fn hm(ms: i64) -> String {
    let m = ms / 60_000;
    format!("{}:{:02}", m / 60, m % 60)
}
fn hour_of(t: i64) -> String {
    use chrono::TimeZone;
    chrono::Local.timestamp_millis_opt(t).single().map(|d| d.format("%-H:%M").to_string()).unwrap_or_default()
}
fn tip(c: &Clock) -> String {
    if let Some((from, to)) = c.gap {
        return format!("ניהול זמן\nלא נגעת במחשב מ־{} עד {}\nלחיצה: האם העבודה נמשכה?", hour_of(from), hour_of(to));
    }
    match c.light {
        Light::On => format!("{}\nפועל · {}\nלחיצה: הפסקה", c.name, hm(c.ms)),
        Light::Paused => format!("{}\nבהפסקה · {}\nלחיצה: המשך", c.name, hm(c.ms)),
        Light::Off if c.job != 0 => format!("ניהול זמן\nהשעון עומד\nלחיצה: המשך ב\"{}\"", c.name),
        Light::Off => "ניהול זמן\nהשעון עומד".to_string(),
    }
}

/// What a click does: the question of a gap first (the program asks it), else the clock's own step
fn act_toggle(app: &AppHandle) {
    let Some(data) = data_of(app) else { return };
    match clock::clock(&data) {
        Ok(c) if c.gap.is_some() || (c.light == Light::Off && c.job == 0) => {
            spawn_self(ARG_WORK);
        }
        Ok(_) => {
            let _ = clock::toggle(&data, offset());
        }
        Err(_) => {}
    }
    refresh_now(app);
}
fn refresh_now(app: &AppHandle) {
    FORCE.store(true, Ordering::SeqCst);
    let a = app.clone();
    std::thread::spawn(move || tick(&a));
}

fn menu(app: &AppHandle, c: &Clock, jobs: &[(i64, String)]) -> Option<Menu<tauri::Wry>> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>).ok();
    let mut items: Vec<Box<dyn IsMenuItem<tauri::Wry>>> = Vec::new();
    match c.light {
        Light::On => items.push(Box::new(item("wk-toggle", "הפסקה")?)),
        Light::Paused => items.push(Box::new(item("wk-toggle", "המשך עבודה")?)),
        Light::Off if c.job != 0 => items.push(Box::new(item("wk-toggle", &format!("התחלת עבודה: {}", c.name))?)),
        Light::Off => {}
    }
    if c.light != Light::Off {
        items.push(Box::new(item("wk-stop", "סיום ושמירה")?));
    }
    let others: Vec<Box<dyn IsMenuItem<tauri::Wry>>> =
        jobs.iter().filter(|j| c.light == Light::Off || j.0 != c.job).filter_map(|(id, name)| item(&format!("wk-job-{id}"), name)).map(|i| Box::new(i) as Box<dyn IsMenuItem<tauri::Wry>>).collect();
    if !others.is_empty() {
        let refs: Vec<&dyn IsMenuItem<tauri::Wry>> = others.iter().map(|b| b.as_ref()).collect();
        items.push(Box::new(Submenu::with_items(app, if c.light == Light::Off { "התחלה בעבודה אחרת" } else { "מעבר לעבודה אחרת" }, true, &refs).ok()?));
    }
    items.push(Box::new(PredefinedMenuItem::separator(app).ok()?));
    items.push(Box::new(item("wk-open", "פתיחת ניהול זמן")?));
    items.push(Box::new(item("wk-hide", "הסתרת הסמל משורת המשימות")?));
    let refs: Vec<&dyn IsMenuItem<tauri::Wry>> = items.iter().map(|b| b.as_ref()).collect();
    Menu::with_items(app, &refs).ok()
}

fn on_menu(app: &AppHandle, id: &str) {
    let Some(data) = data_of(app) else { return };
    match id {
        "wk-toggle" => {
            let _ = clock::toggle(&data, offset());
        }
        "wk-stop" => {
            let _ = clock::stop(&data);
        }
        "wk-open" => {
            spawn_self(ARG_WORK);
        }
        "wk-hide" => {
            let mut v = read_json(&data);
            if !v.is_object() {
                v = json!({});
            }
            v["on"] = json!(false);
            v["off_by_user"] = json!(true);
            write_json(&data, &v);
            crate::tray::autorun_now(&data);
        }
        _ => {
            if let Some(job) = id.strip_prefix("wk-job-").and_then(|n| n.parse::<i64>().ok()) {
                let _ = clock::start(&data, job, offset());
            }
        }
    }
    refresh_now(app);
}

/// The picture, the tip and the menu, on the main thread
fn draw(app: &AppHandle, c: &Clock, text: &str, jobs: &[(i64, String)]) {
    let size = 32;
    let img = tauri::image::Image::new_owned(clock::icon(c.light, c.gap.is_some(), size), size as u32, size as u32);
    let m = menu(app, c, jobs);
    if let Some(t) = app.tray_by_id(ID) {
        let _ = t.set_icon(Some(img));
        let _ = t.set_tooltip(Some(text));
        let _ = t.set_menu(m);
        return;
    }
    let mut b = TrayIconBuilder::with_id(ID).icon(img).tooltip(text).show_menu_on_left_click(false);
    if let Some(m) = m {
        b = b.menu(&m);
    }
    let _ = b
        .on_menu_event(|app, ev| {
            let id = ev.id().as_ref().to_string();
            if id.starts_with("wk-") {
                let a = app.clone();
                std::thread::spawn(move || on_menu(&a, &id));
            }
        })
        .on_tray_icon_event(|tray, ev| match ev {
            TrayIconEvent::DoubleClick { button: MouseButton::Left, .. } => {
                // the click that waited is called off
                CLICK.fetch_add(1, Ordering::SeqCst);
                DOUBLE_AT.store(now_ms() as u64, Ordering::SeqCst);
                spawn_self(ARG_WORK);
            }
            TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } => {
                // the button let go after the second click of two is no click of its own
                if (now_ms() as u64).saturating_sub(DOUBLE_AT.load(Ordering::SeqCst)) < 700 {
                    return;
                }
                let n = CLICK.fetch_add(1, Ordering::SeqCst) + 1;
                let app = tray.app_handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(double_click_time());
                    if CLICK.load(Ordering::SeqCst) == n {
                        act_toggle(&app);
                    }
                });
            }
            _ => {}
        })
        .build(app);
    #[cfg(windows)]
    crate::tray::promote_icon();
}
/// How long Windows waits for the second click of two
fn double_click_time() -> Duration {
    #[cfg(windows)]
    // SAFETY: no arguments
    let ms = unsafe { windows_sys::Win32::UI::Input::KeyboardAndMouse::GetDoubleClickTime() } as u64;
    #[cfg(not(windows))]
    let ms = 400u64;
    Duration::from_millis(ms.clamp(200, 900) + 30)
}

fn file_time(p: PathBuf) -> Option<SystemTime> {
    std::fs::metadata(p).and_then(|m| m.modified()).ok()
}

/// One look at the setting and the clock (the helper's thread, every `TICK` while the icon is on; and right after
/// something here moved the clock) → is the icon on?
pub fn tick(app: &AppHandle) -> bool {
    let Some(data) = data_of(app) else { return false };
    let mut guard = STATE.lock().unwrap_or_else(|e| e.into_inner());
    let st = guard.get_or_insert_with(State::default);
    // the setting, when its file changed
    let t = file_time(cfg_path(&data));
    if t != st.cfg.1 || st.cfg.1.is_none() {
        let mut v = read_json(&data);
        st.cfg = (Cfg::from_json(&v), t);
        // the program asks to try the combination anew: whoever held it may be gone
        if v.as_object_mut().and_then(|o| o.remove("hotkey_again")).is_some() {
            write_json(&data, &v);
            st.hotkey.clear();
        }
    }
    let cfg = st.cfg.0.clone();
    if st.hotkey != cfg.hotkey || (!cfg.on && !st.hotkey.is_empty()) {
        st.hotkey = if cfg.on { cfg.hotkey.clone() } else { String::new() };
        hotkey::set(app, &data, &st.hotkey);
    }
    if !cfg.on {
        if st.shown.take().is_some() {
            let a = app.clone();
            let _ = app.run_on_main_thread(move || {
                let _ = a.remove_tray_by_id(ID);
            });
        }
        st.clock = None;
        st.sig = None;
        return false;
    }
    let now = now_ms();
    // the clock, when the database changed (the program or this icon moved it), and once a minute for the tip
    let sig = (file_time(data.join("work.sqlite")), file_time(data.join("work.sqlite-wal")));
    let stale = st.clock.as_ref().is_none_or(|c| c.light == Light::On && (now - c.start) / 60_000 != (st.last_tick - c.start) / 60_000);
    if FORCE.swap(false, Ordering::SeqCst) || st.sig != Some(sig) || stale {
        st.clock = clock::clock(&data).ok();
        st.sig = Some((file_time(data.join("work.sqlite")), file_time(data.join("work.sqlite-wal"))));
    }
    // away from the computer while the clock runs
    if st.clock.as_ref().is_some_and(|c| c.light == Light::On) {
        let mut noted = false;
        if st.last_tick > 0 && now - st.last_tick > SLEPT_MS {
            // the computer slept (or was off, and the helper started again with the clock still running)
            noted = clock::gap_note(&data, st.last_tick, now).unwrap_or(false);
            st.away = None;
        } else if cfg.idle > 0 {
            let idle = idle_ms();
            match st.away {
                None if idle >= cfg.idle * 60_000 => st.away = Some(now - idle),
                Some(from) if idle < 10_000 => {
                    noted = clock::gap_note(&data, from, now - idle).unwrap_or(false);
                    st.away = None;
                }
                _ => {}
            }
        }
        if now - st.last_beat >= 60_000 && st.away.is_none() {
            let _ = clock::beat(&data);
            st.last_beat = now;
        }
        if noted {
            st.clock = clock::clock(&data).ok();
            st.sig = None;
        }
    } else {
        st.away = None;
    }
    st.last_tick = now;
    let Some(c) = st.clock.clone() else { return true };
    let text = tip(&c);
    let jobs = if st.shown.as_ref().is_some_and(|s| s.0 == c.light && s.1 == c.gap.is_some() && s.2 == text) { None } else { Some(clock::recent(&data, 8).unwrap_or_default()) };
    if let Some(jobs) = jobs {
        st.shown = Some((c.light, c.gap.is_some(), text.clone(), jobs.clone()));
        let a = app.clone();
        let _ = app.run_on_main_thread(move || draw(&a, &c, &text, &jobs));
    }
    true
}

/* ---------------- the shortcut from any program ---------------- */

mod hotkey {
    use super::*;

    /// "Ctrl+Alt+Space" → Windows' modifiers and key (the names are those of the program's shortcuts: a key by its
    /// place on the keyboard, `KeyL`, `Digit1`, `F9`, `Space`)
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn parse(spec: &str) -> Option<(u32, u32)> {
        let (mut mods, mut key) = (0u32, None);
        for part in spec.split('+') {
            match part {
                "Alt" => mods |= 0x1,
                "Ctrl" => mods |= 0x2,
                "Shift" => mods |= 0x4,
                "Win" => mods |= 0x8,
                "Space" => key = Some(0x20),
                p if p.len() == 4 && p.starts_with("Key") => key = p.chars().nth(3).filter(|c| c.is_ascii_uppercase()).map(|c| c as u32),
                p if p.len() == 6 && p.starts_with("Digit") => key = p.chars().nth(5).filter(|c| c.is_ascii_digit()).map(|c| c as u32),
                p if p.starts_with('F') => key = p[1..].parse::<u32>().ok().filter(|n| (1..=24).contains(n)).map(|n| 0x6f + n),
                _ => return None,
            }
        }
        // a key alone would be taken from every program
        (mods & 0xb != 0).then_some(())?;
        key.map(|k| (mods, k))
    }

    #[cfg(windows)]
    static THREAD: Mutex<u32> = Mutex::new(0);

    /// The combination that does the click from any program is this one from now (`""` = none). Windows gives a
    /// registered combination to the thread that asked for it, so a thread of its own waits for it.
    pub fn set(app: &AppHandle, data: &Path, spec: &str) {
        #[cfg(windows)]
        {
            use windows_sys::Win32::System::Threading::GetCurrentThreadId;
            use windows_sys::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey};
            use windows_sys::Win32::UI::WindowsAndMessaging::{GetMessageW, PostThreadMessageW, MSG, WM_HOTKEY, WM_QUIT};
            let mut th = THREAD.lock().unwrap_or_else(|e| e.into_inner());
            if *th != 0 {
                // SAFETY: a message to a thread of ours by its number; when it is gone the call only fails
                unsafe { PostThreadMessageW(*th, WM_QUIT, 0, 0) };
                *th = 0;
            }
            let Some((mods, key)) = parse(spec) else { return };
            let (app, data, spec) = (app.clone(), data.to_path_buf(), spec.to_string());
            let (tx, rx) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                // SAFETY: plain calls of this thread: it registers the combination for itself (no window), reads its
                // own messages into a MSG it owns, and takes the registration back before it ends
                unsafe {
                    let ok = RegisterHotKey(std::ptr::null_mut(), 1, mods | 0x4000, key) != 0; // MOD_NOREPEAT
                    let _ = tx.send(if ok { GetCurrentThreadId() } else { 0 });
                    note_failed(&data, if ok { "" } else { &spec });
                    if !ok {
                        return;
                    }
                    let mut msg: MSG = std::mem::zeroed();
                    while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                        if msg.message == WM_HOTKEY {
                            act_toggle(&app);
                        }
                    }
                    UnregisterHotKey(std::ptr::null_mut(), 1);
                }
            });
            *th = rx.recv_timeout(Duration::from_secs(3)).unwrap_or(0);
        }
        #[cfg(not(windows))]
        let _ = (app, data, spec);
    }

    /// Kept for the program, which tells the user that Windows refused the combination ("" = it took it)
    #[cfg(windows)]
    fn note_failed(data: &Path, spec: &str) {
        let mut v = read_json(data);
        if !v.is_object() {
            return;
        }
        if spec.is_empty() {
            if v.get("hotkey_failed").is_none() {
                return;
            }
            v.as_object_mut().map(|o| o.remove("hotkey_failed"));
        } else {
            v["hotkey_failed"] = json!(spec);
        }
        write_json(data, &v);
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn a_combination_is_read_by_the_names_of_the_programs_shortcuts() {
            assert_eq!(super::parse("Ctrl+Alt+Space"), Some((0x3, 0x20)));
            assert_eq!(super::parse("Ctrl+Shift+KeyW"), Some((0x6, 0x57)));
            assert_eq!(super::parse("Alt+F9"), Some((0x1, 0x78)));
            assert_eq!(super::parse("Ctrl+Digit1"), Some((0x2, 0x31)));
            // no key alone, and nothing unknown
            assert_eq!(super::parse("KeyW"), None);
            assert_eq!(super::parse("Shift+KeyW"), None);
            assert_eq!(super::parse("Ctrl+Alt"), None);
            assert_eq!(super::parse("Ctrl+Banana"), None);
            assert_eq!(super::parse(""), None);
        }
    }
}

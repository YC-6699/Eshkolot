// The Windows desktop app (one window: the reader, with the file search in its side panel; and the updates).
// All the work is done by `okcore`; this file only connects it to the window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Arc;
use tauri::Manager;

#[cfg(windows)]
mod alert_win;
mod cal_flyout;
mod print;
#[cfg(windows)]
mod taskbar_text;
mod tray;
#[cfg(windows)]
mod win_clock;
mod work_tray;

struct AppState(Arc<okcore::Engine>);

/// A new version downloaded in the background (its signature already checked), installed when the program closes.
#[derive(Default)]
struct PendingUpdate(std::sync::Mutex<Option<(tauri_plugin_updater::Update, Vec<u8>)>>);

/// A library file opened by a double click (tauri.conf.json → bundle.fileAssociations, app.json → packExt): Windows
/// starts the program with its path, or a running copy gets it (`tray::second_start`); the window takes it once it
/// is up (`open_file_arg`) and imports it, or applies it when it is an update.
#[derive(Default)]
pub struct OpenFile(pub std::sync::Mutex<Option<String>>);

/// The library file among the program's arguments, if any: an existing file with the library files' extension
/// (or the older .okpack / .okdelta)
pub fn pack_file_arg(argv: &[String]) -> Option<String> {
    argv.iter()
        .skip(1)
        .filter(|a| !a.starts_with("--"))
        .find(|a| {
            let p = std::path::Path::new(a.as_str());
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
            (ext == env!("OK_PACK_EXT") || ext == "okpack" || ext == "okdelta") && p.is_file()
        })
        .cloned()
}

/// A link to a book or a place in it (`eshkolot://open?…`, app.json → linkScheme; 87-book-links.ts): Windows starts the
/// program with it (the scheme is registered for the user, `register_links`), or a running copy gets it
/// (`tray::second_start`); the window takes it once it is up (`open_link_arg`) and opens the place.
#[derive(Default)]
pub struct OpenLink(pub std::sync::Mutex<Option<String>>);

/// The link among the program's arguments, if any
pub fn link_arg(argv: &[String]) -> Option<String> {
    let pre = concat!(env!("OK_LINK_SCHEME"), ":");
    argv.iter().skip(1).find(|a| a.len() > pre.len() && a.get(..pre.len()).is_some_and(|h| h.eq_ignore_ascii_case(pre))).cloned()
}

/// A start by a link is a start with the link alone. Windows starts the program as `"<program>" "%1"` with the link's
/// text in place of `%1`, as it is: a browser writes a quote inside a link as %22, but not every program that opens a
/// link does, and a link whose text closes the quotes would add arguments of its own — a library file to import from
/// wherever it names, another mode of the program. So whatever else such a command line holds is left out.
pub fn only_link(argv: Vec<String>) -> Vec<String> {
    match link_arg(&argv) {
        Some(link) => argv.into_iter().take(1).chain(std::iter::once(link)).collect(),
        None => argv,
    }
}

#[tauri::command]
fn open_link_arg(app: tauri::AppHandle) -> Option<String> {
    app.try_state::<OpenLink>().and_then(|o| o.0.lock().ok().and_then(|mut g| g.take()))
}

/// Windows opens the links' scheme with this program: HKCU\Software\Classes\<scheme>, written at every start (the
/// program may have moved; the installer writes it too, and the uninstaller removes it)
fn register_links() {
    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        let Ok(exe) = std::env::current_exe() else { return };
        let Ok((key, _)) = winreg::RegKey::predef(HKEY_CURRENT_USER).create_subkey(concat!(r"Software\Classes\", env!("OK_LINK_SCHEME"))) else { return };
        let _ = key.set_value("", &concat!("URL:", env!("OK_APP_NAME_EN")));
        let _ = key.set_value("URL Protocol", &"");
        if let Ok((icon, _)) = key.create_subkey("DefaultIcon") {
            let _ = icon.set_value("", &format!("\"{}\",0", exe.display()));
        }
        if let Ok((cmd, _)) = key.create_subkey(r"shell\open\command") {
            let _ = cmd.set_value("", &format!("\"{}\" \"%1\"", exe.display()));
        }
    }
}

#[tauri::command]
fn open_file_arg(app: tauri::AppHandle) -> Option<String> {
    app.try_state::<OpenFile>().and_then(|o| o.0.lock().ok().and_then(|mut g| g.take()))
}

/// Let the preview read files inside the chosen folders (and nothing else).
fn allow_roots(app: &tauri::AppHandle, eng: &okcore::Engine) {
    let scope = app.asset_protocol_scope();
    for r in eng.settings().roots {
        let _ = scope.allow_directory(&r.path, true);
    }
    // the lesson tool's own pictures, videos and models (okcore `yk.rs`) are shown straight from its folder
    let media = okcore::yk::root(&eng.data_dir).join("user");
    let _ = std::fs::create_dir_all(&media);
    let _ = scope.allow_directory(&media, true);
    // the Temple model (okcore `mikdash.rs`), a page shown in its own tab
    let model = okcore::mikdash::root(&eng.data_dir);
    let _ = std::fs::create_dir_all(&model);
    let _ = scope.allow_directory(&model, true);
}

#[tauri::command(async)]
fn call(app: tauri::AppHandle, state: tauri::State<'_, AppState>, cmd: String, args: serde_json::Value) -> Result<serde_json::Value, String> {
    let eng = state.0.clone();
    let out = okcore::api::call(&eng, &cmd, &args).map_err(|e| format!("{e:#}"))?;
    if cmd == "save_settings" {
        allow_roots(&app, &eng);
    }
    Ok(out)
}

/// A command whose answer is bytes (a page of a PDF as a picture): they reach the window as they are, not as JSON.
#[tauri::command(async)]
fn call_bin(state: tauri::State<'_, AppState>, cmd: String, args: serde_json::Value) -> Result<tauri::ipc::Response, String> {
    okcore::api::call_bin(&state.0, &cmd, &args).map(tauri::ipc::Response::new).map_err(|e| format!("{e:#}"))
}

/// Part of a file, for the reader (large PDFs are read piece by piece, never whole).
#[tauri::command(async)]
fn read_bytes(state: tauri::State<'_, AppState>, path: String, start: u64, end: Option<u64>) -> Result<tauri::ipc::Response, String> {
    // only bytes are read here (no parsing, at most MAX_READ at a time), so this cannot close the program
    // and is not noted on the disk: the window reads many books in the background and every click waited for those notes
    let _ = &state;
    let end = end.filter(|&e| e > 0);
    okcore::fsx::read_range(&path, start, end).map(tauri::ipc::Response::new).map_err(|e| format!("{e:#}"))
}

/// The printers of this computer, the default first (print.rs).
#[tauri::command]
async fn print_printers() -> serde_json::Value {
    tauri::async_runtime::spawn_blocking(print::printers).await.unwrap_or_else(|_| serde_json::json!({ "printers": [] }))
}

/// What one printer can do: both sides, colour, its paper sizes.
#[tauri::command]
async fn print_caps(printer: String) -> serde_json::Value {
    tauri::async_runtime::spawn_blocking(move || print::caps(&printer)).await.unwrap_or_else(|_| serde_json::json!({}))
}

/// Prints the window's page (its print box) straight to the printer, with no dialog (print.rs).
#[tauri::command]
async fn print_now(window: tauri::WebviewWindow, opts: serde_json::Value) -> Result<serde_json::Value, String> {
    #[cfg(windows)]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        let tx2 = tx.clone();
        window
            .with_webview(move |wv| {
                if let Err(e) = print::start(wv.controller(), wv.environment(), &opts, tx2.clone()) {
                    let _ = tx2.send(Err(e));
                }
            })
            .map_err(|e| e.to_string())?;
        drop(tx);
        tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(900))).await.map_err(|e| e.to_string())?.map_err(|_| "ההדפסה לא הסתיימה".to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (window, opts);
        Err("הדפסה ישירה קיימת רק ב־Windows".to_string())
    }
}

/// Writes the window's page (its print box), as it is printed, into a PDF file the user chose (print.rs).
#[tauri::command]
async fn print_pdf(window: tauri::WebviewWindow, path: String, paper: Option<Vec<f64>>) -> Result<serde_json::Value, String> {
    #[cfg(windows)]
    {
        let opts = serde_json::json!({ "paper": paper });
        let (tx, rx) = std::sync::mpsc::channel();
        let tx2 = tx.clone();
        window
            .with_webview(move |wv| {
                if let Err(e) = print::pdf(wv.controller(), wv.environment(), &path, &opts, tx2.clone()) {
                    let _ = tx2.send(Err(e));
                }
            })
            .map_err(|e| e.to_string())?;
        drop(tx);
        tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(900))).await.map_err(|e| e.to_string())?.map_err(|_| "כתיבת הקובץ לא הסתיימה".to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (window, path, paper);
        Err("שמירה כ־PDF קיימת רק ב־Windows".to_string())
    }
}

/// Turns WebView2's own right-click menu off in this webview (a setting of the webview: once is enough, again is harmless).
fn no_browser_menu<R: tauri::Runtime>(wv: &tauri::Webview<R>) {
    #[cfg(windows)]
    let _ = wv.with_webview(|w| unsafe {
        if let Ok(s) = w.controller().CoreWebView2().and_then(|c| c.Settings()) {
            let _ = s.SetAreDefaultContextMenusEnabled(false);
        }
    });
    #[cfg(not(windows))]
    let _ = wv;
}

/// The versions' order (the owner's decision, Dec 2026): after 5.12.0 the program is numbered 0.5.13, 0.5.14 …
/// (a beta), so 0.X.Y stands where X.Y.0 would: 0.5.13 is later than 5.12.0, and 0.6.0 than 0.5.20.
/// The updater's own rule (a higher number) would never take 0.5.13 over 5.12.0.
fn version_key(major: u64, minor: u64, patch: u64) -> (u64, u64, u64) {
    if major == 0 {
        (minor, patch, 0)
    } else {
        (major, minor, patch)
    }
}

/// The version a release is called by (what the window shows and the what's new file names): latest.json says it in
/// `app_version`, as its `version` is written the way the updater orders it (`X.Y.0` for 0.X.Y, see release-files.mjs)
/// so that a copy older than 5.12.0, whose updater knows only "a higher number", still takes it.
fn shown_version(u: &tauri_plugin_updater::Update) -> String {
    u.raw_json.get("app_version").and_then(|v| v.as_str()).map(str::to_string).unwrap_or_else(|| u.version.clone())
}

/// The updater, with the versions' order above.
fn updater(app: &tauri::AppHandle) -> Result<tauri_plugin_updater::Updater, String> {
    use tauri_plugin_updater::UpdaterExt;
    app.updater_builder()
        .version_comparator(|cur, rel| {
            let v = &rel.version;
            version_key(v.major, v.minor, v.patch) > version_key(cur.major, cur.minor, cur.patch)
        })
        .build()
        .map_err(|e| e.to_string())
}

/// The version that is running, and whether a newer one was published.
/// (Only checks: nothing is downloaded until the user asks for it.)
#[tauri::command]
async fn update_check(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let current = app.package_info().version.to_string();
    let found = updater(&app)?.check().await.map_err(|e| e.to_string())?;
    Ok(match found {
        Some(u) => serde_json::json!({ "current": current, "version": shown_version(&u), "notes": u.body, "date": u.date.map(|d| d.to_string()) }),
        None => serde_json::json!({ "current": current, "version": null }),
    })
}

/// Downloads the new version in the background and keeps it, to be installed when the program closes
/// (the setting הגדרות ← עזרה ואודות ← עדכוני התוכנה). Answers the version that is ready, or null.
#[tauri::command]
async fn update_fetch(app: tauri::AppHandle, pending: tauri::State<'_, PendingUpdate>) -> Result<serde_json::Value, String> {
    let Some(update) = updater(&app)?.check().await.map_err(|e| e.to_string())? else {
        return Ok(serde_json::Value::Null);
    };
    if let Some((u, _)) = pending.0.lock().unwrap().as_ref() {
        if u.version == update.version {
            return Ok(serde_json::json!(shown_version(u)));
        }
    }
    // download() checks the signature before it answers
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    let version = shown_version(&update);
    *pending.0.lock().unwrap() = Some((update, bytes));
    Ok(serde_json::json!(version))
}

/// Forget a version downloaded by update_fetch (the user turned the setting off).
#[tauri::command]
fn update_drop(pending: tauri::State<'_, PendingUpdate>) {
    pending.0.lock().unwrap().take();
}

/// Downloads the new version (its signature is verified), installs it and starts the program again.
/// The reader window is told about the progress (window.__okUpdateProgress(done, total)).
#[tauri::command]
async fn update_install(app: tauri::AppHandle) -> Result<(), String> {
    // already downloaded in the background: install it at once
    let ready = app.try_state::<PendingUpdate>().and_then(|p| p.0.lock().unwrap().take());
    if let Some((update, bytes)) = ready {
        if let Some(s) = app.try_state::<AppState>() {
            s.0.shutdown();
        }
        update.install(bytes).map_err(|e| e.to_string())?;
        app.restart();
    }
    let update = updater(&app)?.check().await.map_err(|e| e.to_string())?.ok_or("אין גרסה חדשה")?;
    let mut done: u64 = 0;
    let a = app.clone();
    let b = app.clone();
    update
        .download_and_install(
            move |chunk, total| {
                done += chunk as u64;
                if let Some(w) = a.get_webview_window("main") {
                    let _ = w.eval(format!("window.__okUpdateProgress && window.__okUpdateProgress({done},{})", total.unwrap_or(0)));
                }
            },
            // on Windows the installer closes the program itself, so this is the last moment to
            // close the index properly (and to note that this is not a crash)
            move || {
                if let Some(s) = b.try_state::<AppState>() {
                    s.0.shutdown();
                }
            },
        )
        .await
        .map_err(|e| e.to_string())?;
    // the index is closed properly before the new version starts
    if let Some(s) = app.try_state::<AppState>() {
        s.0.shutdown();
    }
    app.restart();
}

/// The main window, made from the configuration ("create": false there, as the date helper and the host of an AI
/// program's tools have none). It starts hidden (and opens maximized) and the page shows it once the opening
/// screen is drawn (no white flash); if the page could not, it is shown anyway after a few seconds.
pub(crate) fn main_window(app: &tauri::AppHandle) -> tauri::Result<()> {
    if app.get_webview_window("main").is_some() {
        return Ok(());
    }
    let Some(cfg) = app.config().app.windows.iter().find(|w| w.label == "main") else { return Ok(()) };
    let w = tauri::WebviewWindowBuilder::from_config(app, cfg)?.build()?;
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(6));
        if !w.is_visible().unwrap_or(true) {
            let _ = w.maximize();
            let _ = w.show();
            let _ = w.set_focus();
        }
    });
    Ok(())
}

/* ---------------- the library as a source for the user's AI program (okcore's ai/mod.rs) ---------------- */

const ARG_MCP: &str = "--mcp";
/// The uninstaller's (apply-name.mjs): the program leaves the AI program's list before its file is removed.
const ARG_AI_REMOVE: &str = "--ai-remove";
pub(crate) const ARG_AI_HOST: &str = "--ai-host";

/// The program's name and its links' scheme, for the texts the AI reads.
fn ai_names() {
    let _ = okcore::ai::APP.set(env!("OK_APP_NAME").to_string());
    let _ = okcore::ai::LINKS.set(env!("OK_LINK_SCHEME").to_string());
}

/// `--mcp`: speaks the protocol with the AI program that started this process, and asks the running program for
/// each tool; when none runs, it starts one with no window.
fn ai_bridge() {
    ai_names();
    let Some(dir) = okcore::ai::data_dir_of(env!("OK_APP_ID")) else { return };
    let start = || {
        if let Ok(exe) = std::env::current_exe() {
            let _ = std::process::Command::new(exe).arg(ARG_AI_HOST).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn();
        }
    };
    let _ = okcore::ai::bridge(&dir, std::io::stdin().lock(), std::io::stdout().lock(), &start);
}

/// A program started only to answer the tools closes itself when it has no window and nobody asked for half an
/// hour; the bridge starts it again when a tool is asked for.
fn ai_host_watch(app: tauri::AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(60));
        if app.webview_windows().is_empty() && okcore::ai::idle_secs() > 30 * 60 {
            app.exit(0);
            return;
        }
    });
}

fn main() {
    let argv = only_link(std::env::args().collect());
    // `--tray`: only the Hebrew date in the taskbar and the work clock's icon, with no window (tray.rs, work_tray.rs)
    if argv.iter().any(|a| a == tray::ARG_TRAY) {
        tray::helper_main();
        return;
    }
    // `--mcp`: the bridge the user's AI program starts (okcore's ai/mod.rs): no window and no engine, only the
    // protocol on the standard streams; each tool is asked of the running program
    if argv.iter().any(|a| a == ARG_MCP) {
        ai_bridge();
        return;
    }
    if argv.iter().any(|a| a == ARG_AI_REMOVE) {
        if let (Some(dir), Ok(exe)) = (okcore::ai::data_dir_of(env!("OK_APP_ID")), std::env::current_exe()) {
            okcore::ai::install::removed(&dir, &exe);
        }
        return;
    }
    // `--ai-host`: started by the bridge to answer the tools, with no window until the user opens the program
    let ai_host = argv.iter().any(|a| a == ARG_AI_HOST);
    let open_cal = argv.iter().any(|a| a == tray::ARG_CAL);
    if open_cal {
        tray::note_day(&argv);
    }
    let open_work = argv.iter().any(|a| a == work_tray::ARG_WORK);
    let open_file = pack_file_arg(&argv);
    let open_link = link_arg(&argv);
    tauri::Builder::default()
        // one program: another start (a click on the taskbar's date, or opening the program again) brings this one forward
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| tray::second_start(app, &argv)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // the owner's rule (Dec 2026): everything in the program is its own, so WebView2's menu (Back, Refresh, Save as,
        // Print, Inspect) never shows, in no window and no frame — even a page of another origin, a Temple model;
        // the page's own menus answer the right click (91-ctx-plain.ts)
        .on_page_load(|wv, _| no_browser_menu(wv))
        .setup(move |app| {
            // the main window is made here, not by the configuration ("create": false), as the date helper has none
            let dir = app.path().app_data_dir()?;
            let _ = std::fs::create_dir_all(&dir);
            ai_names();
            if ai_host {
                // nothing to answer for: the user turned the connection off
                if !okcore::ai::is_on(&dir) {
                    std::process::exit(0);
                }
                ai_host_watch(app.handle().clone());
            } else {
                main_window(app.handle())?;
            }
            okcore::guard::install_panic_log(&dir);
            let _ = okcore::guard::APP_VERSION.set(app.package_info().version.to_string());
            let eng = okcore::Engine::open(&dir).map_err(|e| e.to_string())?;
            eng.restart_watcher();
            if !eng.settings().roots.is_empty() {
                // only new or changed files are read again
                eng.start_scan();
            }
            allow_roots(app.handle(), &eng);
            app.manage(AppState(eng));
            app.manage(PendingUpdate::default());
            app.manage(tray::OpenCal(std::sync::atomic::AtomicBool::new(open_cal)));
            app.manage(work_tray::OpenWork(std::sync::atomic::AtomicBool::new(open_work)));
            app.manage(OpenFile(std::sync::Mutex::new(open_file.clone())));
            app.manage(OpenLink(std::sync::Mutex::new(open_link.clone())));
            register_links();
            okcore::ai::install::back(&dir);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            call,
            call_bin,
            read_bytes,
            update_check,
            update_install,
            update_fetch,
            update_drop,
            print_printers,
            print_caps,
            print_now,
            print_pdf,
            tray::cal_tray,
            work_tray::work_tray,
            work_tray::work_idle,
            open_file_arg,
            open_link_arg
        ])
        .build(tauri::generate_context!())
        .expect("error while starting the app")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(s) = app.try_state::<AppState>() {
                    s.0.shutdown();
                }
                if let Ok(dir) = app.path().app_data_dir() {
                    okcore::ai::host_end(&dir);
                }
                // a new version that was downloaded while the program ran: installed now, quietly,
                // without opening the program again (the user closed it)
                let ready = app.try_state::<PendingUpdate>().and_then(|p| p.0.lock().ok().and_then(|mut g| g.take()));
                if let Some((update, bytes)) = ready {
                    let _ = update.restart_after_install(false).install(bytes);
                }
            }
        });
}

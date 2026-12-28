//! Connecting the user's AI program, at the user's click in the settings: the server is written into Claude's
//! desktop program's own list of local servers (`claude_desktop_config.json` → `mcpServers`), beside whatever the
//! file holds, which is never touched: the file as it was is kept beside it the first time, a file that does not
//! read as JSON is never written over, and the new file takes its place whole (through `.part`).

use super::mcp::SERVER;
use anyhow::{anyhow, bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

const FILE: &str = "claude_desktop_config.json";

/// The folders Claude's desktop program may keep its settings in on this computer (the ones that exist).
fn claude_dirs() -> Vec<PathBuf> {
    // for the tests, and for a program installed elsewhere
    if let Some(d) = std::env::var_os("OK_AI_CLAUDE_DIR") {
        let d = PathBuf::from(d);
        return if d.is_dir() { vec![d] } else { vec![] };
    }
    let mut out: Vec<PathBuf> = vec![];
    let env = |k: &str| std::env::var_os(k).map(PathBuf::from);
    if cfg!(windows) {
        if let Some(a) = env("APPDATA") {
            out.push(a.join("Claude"));
        }
        // the Store's build keeps its own copy of the roaming folder
        if let Some(l) = env("LOCALAPPDATA") {
            if let Ok(rd) = std::fs::read_dir(l.join("Packages")) {
                for e in rd.flatten() {
                    if e.file_name().to_string_lossy().to_lowercase().contains("claude") {
                        out.push(e.path().join("LocalCache").join("Roaming").join("Claude"));
                    }
                }
            }
        }
    } else if cfg!(target_os = "macos") {
        if let Some(h) = env("HOME") {
            out.push(h.join("Library/Application Support/Claude"));
        }
    } else if let Some(c) = env("XDG_CONFIG_HOME").or_else(|| env("HOME").map(|h| h.join(".config"))) {
        out.push(c.join("Claude"));
    }
    out.retain(|d| d.is_dir());
    out
}

/// The entry of the server: the bridge's file ([`server`]); the program itself, too, is the bridge with `--mcp`.
fn entry(exe: &Path) -> Value {
    json!({ "command": exe.to_string_lossy(), "args": ["--mcp"] })
}

fn read(file: &Path) -> Result<Map<String, Value>> {
    match std::fs::read(file) {
        Err(_) => Ok(Map::new()),
        Ok(bytes) => {
            let text = String::from_utf8_lossy(&bytes);
            let text = text.trim_start_matches('\u{feff}');
            if text.trim().is_empty() {
                return Ok(Map::new());
            }
            match serde_json::from_str::<Value>(text) {
                Ok(Value::Object(m)) => Ok(m),
                _ => bail!("קובץ ההגדרות של Claude ({}) אינו נקרא, ולכן לא נגענו בו. אפשר להוסיף את החיבור ביד, לפי ההוראות שבהגדרות.", file.display()),
            }
        }
    }
}

fn write(file: &Path, m: &Map<String, Value>) -> Result<()> {
    let why = |e: std::io::Error| anyhow!("קובץ ההגדרות של Claude ({}) לא נכתב: {e}", file.display());
    // the file as it was before we first touched it
    let kept = file.with_extension("json.before-eshkolot");
    if file.exists() && !kept.exists() {
        std::fs::copy(file, &kept).map_err(why)?;
    }
    let part = file.with_extension("json.part");
    std::fs::write(&part, serde_json::to_vec_pretty(&Value::Object(m.clone()))?).map_err(why)?;
    std::fs::rename(&part, file).map_err(|e| {
        let _ = std::fs::remove_file(&part);
        why(e)
    })
}

/// Is the server in the file, and does it name this program?
fn listed(file: &Path, exe: &Path) -> (bool, bool) {
    let Ok(m) = read(file) else { return (false, false) };
    match m.get("mcpServers").and_then(|s| s.get(SERVER)) {
        Some(e) => (true, e["command"].as_str() == Some(&*exe.to_string_lossy())),
        None => (false, false),
    }
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "AiStatus"))]
pub struct Status {
    /// the feature is on: the program answers an AI program's tools
    pub on: bool,
    /// Claude's desktop program was found on this computer
    pub claude: bool,
    /// the server is in Claude's list
    pub connected: bool,
    /// … but names a program elsewhere (the program was moved or installed anew): connecting again corrects it
    pub moved: bool,
    /// Claude's settings file(s)
    pub files: Vec<String>,
    /// the lines to add by hand to another AI program's list of local servers
    pub snippet: String,
    /// how many books the tools know (0: the library was not opened since the feature was turned on)
    pub books: u32,
}

pub fn status(data_dir: &Path, exe: &Path) -> Status {
    let files: Vec<PathBuf> = claude_dirs().into_iter().map(|d| d.join(FILE)).collect();
    let states: Vec<(bool, bool)> = files.iter().map(|f| listed(f, exe)).collect();
    let snippet = serde_json::to_string_pretty(&json!({ "mcpServers": { SERVER: entry(exe) } })).unwrap_or_default();
    Status {
        on: super::is_on(data_dir),
        claude: !files.is_empty(),
        connected: states.iter().any(|s| s.0),
        moved: states.iter().any(|s| s.0 && !s.1),
        files: files.iter().map(|f| f.to_string_lossy().into_owned()).collect(),
        snippet,
        books: super::books_count(data_dir) as u32,
    }
}

/// Writes the server into Claude's list (`on`), or takes it out. Nothing else in the file changes.
pub fn claude(exe: &Path, on: bool) -> Result<()> {
    let dirs = claude_dirs();
    if dirs.is_empty() {
        if on {
            bail!("תוכנת Claude למחשב לא נמצאה במחשב הזה. אחרי שמתקינים אותה ופותחים אותה פעם אחת, אפשר לחבר מכאן.");
        }
        return Ok(());
    }
    let mut first: Option<anyhow::Error> = None;
    let mut done = 0;
    for d in dirs {
        let file = d.join(FILE);
        let res = (|| -> Result<()> {
            let mut m = read(&file)?;
            if on {
                let servers = m.entry("mcpServers").or_insert_with(|| json!({}));
                let Some(servers) = servers.as_object_mut() else { bail!("קובץ ההגדרות של Claude ({}) בנוי אחרת מהצפוי, ולכן לא נגענו בו.", file.display()) };
                if servers.get(SERVER) == Some(&entry(exe)) {
                    return Ok(());
                }
                servers.insert(SERVER.into(), entry(exe));
            } else {
                let Some(servers) = m.get_mut("mcpServers").and_then(|s| s.as_object_mut()) else { return Ok(()) };
                if servers.remove(SERVER).is_none() {
                    return Ok(());
                }
            }
            write(&file, &m)
        })();
        match res {
            Ok(()) => done += 1,
            Err(e) => first = first.or(Some(e)),
        }
    }
    match first {
        Some(e) if done == 0 || !on => Err(e),
        _ => Ok(()),
    }
}

/// The program is being removed (`--ai-remove`, run by the uninstaller): its server leaves Claude's list, which
/// would name a file that is no longer there. Noted, as an installation over an older one may remove it first:
/// the program installed next connects again by itself ([`back`]).
pub fn removed(data_dir: &Path, exe: &Path) {
    if claude_dirs().iter().any(|d| listed(&d.join(FILE), exe).0) && claude(exe, false).is_ok() {
        let _ = std::fs::write(super::dir(data_dir).join(BACK), "1");
    }
}
const BACK: &str = "claude-back";
/// At the program's start: Claude's connection that only the uninstaller took out is put back.
pub fn back(data_dir: &Path) {
    let Ok(server) = server() else { return };
    let note = super::dir(data_dir).join(BACK);
    if note.exists() {
        let _ = std::fs::remove_file(note);
        if super::is_on(data_dir) {
            let _ = claude(&server, true);
        }
    }
    if let Ok(program) = std::env::current_exe() {
        renamed(&program, &server);
    }
}
/// A list written before the bridge had a file of its own names the program: it gets the bridge's file, which an
/// update does not close. An entry the user changed is his, and stays.
fn renamed(program: &Path, server: &Path) {
    if program == server {
        return;
    }
    for d in claude_dirs() {
        let file = d.join(FILE);
        let Ok(mut m) = read(&file) else { continue };
        let Some(e) = m.get_mut("mcpServers").and_then(|s| s.get_mut(SERVER)) else { continue };
        if *e == entry(program) {
            *e = entry(server);
            let _ = write(&file, &m);
        }
    }
}

// ---------------------------------------------------------------- the commands

/// The bridge's own file, beside the program's (src-tauri/src/bin/ai-bridge.rs).
const BRIDGE: &str = "ai-bridge";
/// The file the AI program is to start: the bridge's, or the program itself where it stands alone.
fn server() -> Result<PathBuf> {
    let program = std::env::current_exe().map_err(|e| anyhow!("מקום התוכנה במחשב לא נמצא: {e}"))?;
    let bridge = program.with_file_name(format!("{BRIDGE}{}", std::env::consts::EXE_SUFFIX));
    Ok(if bridge.is_file() { bridge } else { program })
}

/// `ai_status`
pub(crate) fn ai_status(data_dir: &Path, _: crate::contract::Nothing) -> Result<Status> {
    Ok(status(data_dir, &server()?))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AiSet {
    pub on: bool,
}
/// `ai_set`: turns the feature on or off. Off also takes the server out of Claude's list.
pub(crate) fn ai_set(data_dir: &Path, a: AiSet) -> Result<Status> {
    super::set_on(data_dir, a.on)?;
    if a.on {
        super::host_start(data_dir)?;
    } else {
        claude(&server()?, false)?;
    }
    Ok(status(data_dir, &server()?))
}
/// `ai_claude`: connects Claude's desktop program (the feature is turned on with it), or disconnects it.
pub(crate) fn ai_claude(data_dir: &Path, a: AiSet) -> Result<Status> {
    let exe = server()?;
    if a.on {
        claude(&exe, true)?;
        super::set_on(data_dir, true)?;
        super::host_start(data_dir)?;
    } else {
        claude(&exe, false)?;
    }
    Ok(status(data_dir, &exe))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claudes_list_is_added_to_and_never_spoiled() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join(FILE);
        let exe = Path::new("C:\\Program Files\\App\\app.exe");
        // what the user had stays, in its order
        std::fs::write(&file, "\u{feff}{\n  \"theme\": \"dark\",\n  \"mcpServers\": {\"other\": {\"command\": \"x\"}}\n}").unwrap();
        let mut m = read(&file).unwrap();
        m["mcpServers"].as_object_mut().unwrap().insert(SERVER.into(), entry(exe));
        write(&file, &m).unwrap();
        let v: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(v["theme"], "dark");
        assert_eq!(v["mcpServers"]["other"]["command"], "x");
        assert_eq!(v["mcpServers"][SERVER]["args"][0], "--mcp");
        assert_eq!(listed(&file, exe), (true, true));
        assert_eq!(listed(&file, Path::new("D:\\elsewhere.exe")), (true, false));
        // the file as it was is kept once, and no half file is left
        let kept = std::fs::read_to_string(file.with_extension("json.before-eshkolot")).unwrap();
        assert!(kept.contains("\"theme\"") && !kept.contains(SERVER));
        assert!(!file.with_extension("json.part").exists());
        // a file that does not read is never written over
        std::fs::write(&file, "{ broken").unwrap();
        assert!(read(&file).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{ broken");
    }

    /// The only test that lets the commands' own folder be found: no other one in this program reads it.
    #[test]
    fn the_uninstaller_takes_the_server_out_and_a_new_copy_puts_it_back() {
        let (claude_dir, data) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        std::env::set_var("OK_AI_CLAUDE_DIR", claude_dir.path());
        let (file, me) = (claude_dir.path().join(FILE), server().unwrap());
        std::fs::create_dir_all(super::super::dir(data.path())).unwrap();
        // never connected: nothing is written, and nothing comes back
        removed(data.path(), &me);
        back(data.path());
        assert!(!file.exists());
        std::fs::write(super::super::dir(data.path()).join("on"), "1").unwrap();
        claude(&me, true).unwrap();
        removed(data.path(), &me);
        assert_eq!(listed(&file, &me), (false, false));
        back(data.path());
        assert_eq!(listed(&file, &me), (true, true));
        // a list that names the program itself gets the bridge's file, and one the user changed stays as it is
        let bridge = claude_dir.path().join("ai-bridge.exe");
        renamed(&me, &bridge);
        assert_eq!(listed(&file, &bridge), (true, true));
        renamed(&me, Path::new("other.exe"));
        assert_eq!(listed(&file, &bridge), (true, true));
        claude(&me, true).unwrap();
        // once only: what the user takes out himself stays out
        claude(&me, false).unwrap();
        back(data.path());
        assert_eq!(listed(&file, &me), (false, false));
    }
}

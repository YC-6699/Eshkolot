// The combinations that open the program at a place of it from any program, also when it is closed (settings ← קיצורי
// מקשים ← מכל תוכנה; reader/src/87-outside.ts): the library's list and the search. None until the user chooses one.
// The helper (`--tray`, tray.rs) holds them (hotkey.rs) and lives while one is chosen; a press starts the program with
// the link of that place (`<scheme>://library`, `<scheme>://search`), which a running copy gets (`tray::second_start`)
// — the very links a macro of another program may open —,
// with the words marked in the program in front (selected.rs).
//
// The program and the helper share `<data>/keys/any.json`: {keys: {library, search}} written by the program
// (`any_keys`), `taken`: the places whose combination Windows refused, and `again` while the program asks to try anew.

use crate::hotkey::{self, Slot};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

const PLACES: [(&str, Slot, &str); 2] = [("library", Slot::Library, concat!(env!("OK_LINK_SCHEME"), "://library")), ("search", Slot::Search, concat!(env!("OK_LINK_SCHEME"), "://search"))];
type Keys = [String; 2];

/// Two threads of the helper write what Windows said
static FILE: Mutex<()> = Mutex::new(());

fn path(data: &Path) -> PathBuf {
    data.join("keys").join("any.json")
}
fn read(data: &Path) -> Value {
    std::fs::read(path(data)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null)
}
fn write(data: &Path, v: &Value) {
    let p = path(data);
    let _ = std::fs::create_dir_all(data.join("keys"));
    let tmp = p.with_extension("json.tmp");
    if std::fs::write(&tmp, v.to_string()).is_ok() {
        // Windows refuses to put a file in the place of one that is being read at that very moment (the program and the
        // helper read it in turn): what was to be told would be lost
        for _ in 0..40 {
            if std::fs::rename(&tmp, &p).is_ok() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
    }
}
/// The combinations of {library, search}; one that cannot be registered is none
fn keys_of(v: &Value) -> Keys {
    PLACES.map(|(id, _, _)| v.get(id).and_then(|x| x.as_str()).filter(|k| hotkey::parse(k).is_some()).unwrap_or("").to_string())
}
fn chosen(v: &Value) -> Keys {
    keys_of(v.get("keys").unwrap_or(&Value::Null))
}
fn taken(v: &Value) -> Vec<String> {
    v.get("taken").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}
/// Is one chosen (the helper lives for it)?
pub fn on(data: &Path) -> bool {
    chosen(&read(data)).iter().any(|k| !k.is_empty())
}

/// The window's choice: {library, search, again: those refused are tried anew} → {taken: [the refused]}
#[tauri::command]
pub fn any_keys(app: AppHandle, args: Value) -> Value {
    let Ok(data) = app.path().app_data_dir() else { return json!({ "taken": [] }) };
    let keys = keys_of(&args);
    let any = keys.iter().any(|k| !k.is_empty());
    let old = read(&data);
    let was = taken(&old);
    let again = !was.is_empty() && args.get("again").and_then(|v| v.as_bool()) == Some(true);
    if again || chosen(&old) != keys {
        let still: Vec<&String> = was.iter().filter(|t| PLACES.iter().position(|p| p.0 == t.as_str()).is_some_and(|i| chosen(&old)[i] == keys[i])).collect();
        write(&data, &json!({ "keys": { "library": keys[0], "search": keys[1] }, "taken": still, "again": again }));
        crate::tray::autorun_now(&data);
        crate::tray::wake();
    }
    if any && !crate::tray::helper_running(&data) {
        crate::tray::spawn_self(crate::tray::ARG_TRAY);
    }
    json!({ "taken": taken(&read(&data)) })
}

/// What the helper asked Windows for
static HELD: Mutex<Keys> = Mutex::new([String::new(), String::new()]);

/// One look at the choice, in the helper's loop → is one chosen?
pub fn tick(data: &Path) -> bool {
    let now = {
        let _g = FILE.lock().unwrap_or_else(|e| e.into_inner());
        let mut v = read(data);
        if v.get("again").and_then(|x| x.as_bool()) == Some(true) {
            v["again"] = json!(false);
            let refused = taken(&v);
            write(data, &v);
            let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
            for (i, p) in PLACES.iter().enumerate() {
                if refused.iter().any(|t| t == p.0) {
                    held[i].clear();
                }
            }
        }
        chosen(&v)
    };
    let mut held = HELD.lock().unwrap_or_else(|e| e.into_inner());
    // the old ones go first: the two may have changed places
    for (i, (_, slot, _)) in PLACES.iter().enumerate() {
        if held[i] != now[i] && !held[i].is_empty() {
            hotkey::set(*slot, "", || {}, |_| {});
        }
    }
    for (i, (id, slot, link)) in PLACES.iter().enumerate() {
        if held[i] == now[i] {
            continue;
        }
        held[i] = now[i].clone();
        let d = data.to_path_buf();
        hotkey::set(
            *slot,
            &now[i],
            move || {
                use crate::selected::{encode, marked, Marked};
                crate::tray::spawn_self(&match marked() {
                    Marked::Words(w) => format!("{link}?sel=1&q={}", encode(&w)),
                    Marked::Ours => format!("{link}?own=1"),
                    Marked::Nothing => link.to_string(),
                });
            },
            move |ok| note(&d, id, ok),
        );
    }
    now.iter().any(|k| !k.is_empty())
}
/// What Windows said of a combination, kept for the program
fn note(data: &Path, id: &str, ok: bool) {
    let _g = FILE.lock().unwrap_or_else(|e| e.into_inner());
    let mut v = read(data);
    if !v.is_object() {
        return;
    }
    let mut t = taken(&v);
    t.retain(|x| x != id);
    if !ok {
        t.push(id.to_string());
    }
    v["taken"] = json!(t);
    write(data, &v);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_combination_that_can_be_registered_is_kept() {
        assert_eq!(keys_of(&json!({ "library": "Ctrl+Alt+KeyL", "search": "KeyF" })), ["Ctrl+Alt+KeyL".to_string(), String::new()]);
        assert_eq!(keys_of(&Value::Null), [String::new(), String::new()]);
        let d = std::env::temp_dir().join(format!("ok-any-keys-{}", std::process::id()));
        assert!(!on(&d));
        write(&d, &json!({ "keys": { "library": "", "search": "Alt+F9" } }));
        assert!(on(&d));
        note(&d, "search", false);
        assert_eq!(taken(&read(&d)), ["search"]);
        note(&d, "search", true);
        assert!(taken(&read(&d)).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }
}

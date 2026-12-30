//! צ'אט עם AI inside the program (the owner's decision, Dec 28 2026): a conversation in the search's panel with a
//! model of Google's, by the user's OWN key (entered in the settings; the program carries none), which answers from
//! the library through the very tools of the connector (`tools.rs`: reading only).
//!
//! The parts: `gemini.rs` the service, `key.rs` where the key is kept, `reach.rs` which books it may read, `said.rs` the links and quotations of an
//! answer, `chat.md` the guidance; here the conversations (`<data>/ai/chats/<id>.json`, on this computer only) and
//! the turn: the model asks for tools, gets their texts, and so on until it answers in words. A turn runs in the
//! background; the window asks how it stands (`chat_live`) only while one runs.
//!
//! Every link of an answer is one a tool gave (the model knows them by signs), and every quotation of four words
//! and more is looked for in what the tools gave: one that is not there is told to the user beside the answer.

mod gemini;
mod key;
mod reach;
pub(super) mod said;

use crate::contract::Nothing;
use anyhow::{anyhow, Result};
use gemini::{Fail, Model};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

/// How many times in one turn the model may ask for tools; then it must answer from what it read.
const ROUNDS: usize = 16;
/// The letters of earlier turns' tool texts sent again with a new question (a free key is counted by the minute):
/// an older turn goes as its question and answer alone.
const KEEP: usize = 80_000;
/// How often an overloaded or rationed service is asked again before the user is told.
const TRIES: usize = 4;

/// The library's list is needed for the conversation too, whether or not an AI program is connected (`ai::note`).
pub fn ready(data_dir: &Path) -> bool {
    key::has(data_dir)
}

pub(super) fn rest() {
    reach::rest();
}

fn tools() -> Value {
    // the guidance is already in the conversation
    super::mcp::tools().as_array().into_iter().flatten().filter(|t| t["name"] != "eshkolot_guide").cloned().collect()
}
fn system() -> String {
    include_str!("chat.md").replace("@APP@", super::app_name())
}
/// Asked for with the answer itself, while the conversation has no title of the model's (the owner's request, Dec 30
/// 2026: the subject in a few words, not the question as it was asked); no request of its own is made for it.
const ASK_TITLE: &str = "\n\n## כותרת השיחה\n\nלשיחה הזאת עוד אין כותרת. פתח את התשובה הסופית בשורה אחת `<title>…</title>`, ומתחתיה התשובה עצמה. הכותרת: 2–6 מילים שאומרות בתמצית במה השיחה עוסקת, כמו שם של פרק בספר. היא אינה לשון השאלה, אינה משפט ואין בה סימן שאלה. לדוגמה, כששאלו \"מה המקור לכך שמדליקים נר חנוכה דווקא בפתח הבית?\": `<title>מקום הדלקת נר חנוכה</title>`. התוכנה מוציאה את השורה הזאת מן התשובה.\n";

// ---------------------------------------------------------------- what is kept

#[derive(Serialize, Deserialize)]
#[serde(default)]
struct Conf {
    model: String,
    /// every model of a conversation the key has, as Google told (`gemini::worth` = the ones offered), and when
    models: Vec<Model>,
    models_at: u64,
    /// the user agreed to the service's terms (his age, what it does with what is sent) before his key was kept
    agreed: bool,
    /// the user's own books are read too (`reach.rs`); so it is until he turns it off
    own: bool,
}
impl Default for Conf {
    fn default() -> Self {
        Conf { model: String::new(), models: vec![], models_at: 0, agreed: false, own: true }
    }
}
fn conf_file(data_dir: &Path) -> PathBuf {
    super::dir(data_dir).join("chat.json")
}
fn conf(data_dir: &Path) -> Conf {
    std::fs::read(conf_file(data_dir)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}
fn put(file: &Path, v: &impl Serialize) -> Result<()> {
    if let Some(d) = file.parent() {
        std::fs::create_dir_all(d)?;
    }
    let part = file.with_extension("part");
    std::fs::write(&part, serde_json::to_vec(v)?)?;
    std::fs::rename(part, file)?;
    Ok(())
}

/// A question and its answer.
#[derive(Serialize, Deserialize, Default, Clone)]
struct Turn {
    q: String,
    /// the answer, its links as signs
    a: String,
    steps: Vec<String>,
    /// why there is no answer
    err: String,
    unread: Vec<String>,
    /// what passed between the model and the tools, as the service wants it back; empty = only `q` and `a` are sent
    raw: Vec<Value>,
}
#[derive(Serialize, Deserialize, Default, Clone)]
struct Chat {
    id: String,
    title: String,
    /// milliseconds since 1970: the last question
    at: u64,
    turns: Vec<Turn>,
    links: Vec<String>,
    /// the title is the model's own; until then it is the first words of the question. (Last here: `head`)
    titled: bool,
}

const MODELS_FOR: u64 = 24 * 60 * 60 * 1000;
fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}
fn chats_dir(data_dir: &Path) -> PathBuf {
    super::dir(data_dir).join("chats")
}
/// A conversation's file; its id is digits alone, so never a path.
fn chat_file(data_dir: &Path, id: &str) -> Result<PathBuf> {
    if id.is_empty() || id.len() > 20 || !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err(anyhow!("השיחה לא נמצאה"));
    }
    Ok(chats_dir(data_dir).join(format!("{id}.json")))
}
fn load(data_dir: &Path, id: &str) -> Result<Chat> {
    let b = std::fs::read(chat_file(data_dir, id)?).map_err(|_| anyhow!("השיחה לא נמצאה"))?;
    serde_json::from_slice(&b).map_err(|_| anyhow!("השיחה לא נקראה"))
}

/// What the list shows of a conversation. It stands at the head of its file (`Chat`'s order), so the list never reads
/// what was said and what the tools gave.
#[derive(Deserialize)]
struct Head {
    id: String,
    title: String,
    at: u64,
}
fn head(file: &Path) -> Option<Head> {
    let mut b = Vec::with_capacity(4096);
    std::fs::File::open(file).ok()?.take(4096).read_to_end(&mut b).ok()?;
    // (a quotation mark inside the title is written \", so these letters are never the title's)
    const TURNS: &[u8] = b",\"turns\":";
    if let Some(n) = b.windows(TURNS.len()).position(|w| w == TURNS) {
        b.truncate(n);
        b.push(b'}');
        if let Ok(h) = serde_json::from_slice(&b) {
            return Some(h);
        }
    }
    serde_json::from_slice(&std::fs::read(file).ok()?).ok()
}

/// Everything said so far, as the service takes it. The turn being asked is the last one.
fn contents(turns: &[Turn]) -> Vec<Value> {
    let mut out = vec![];
    for (i, t) in turns.iter().enumerate() {
        out.push(json!({ "role": "user", "parts": [{ "text": t.q }] }));
        if !t.raw.is_empty() {
            out.extend(t.raw.iter().cloned());
        } else if i + 1 < turns.len() {
            out.push(json!({ "role": "model", "parts": [{ "text": if t.a.is_empty() { "(לא ניתנה תשובה)" } else { &t.a } }] }));
        }
    }
    out
}
/// The oldest turns are kept as their words alone once the texts of the tools are too many.
fn slim(turns: &mut [Turn]) {
    let mut left = KEEP;
    for t in turns.iter_mut().rev() {
        let n: usize = t.raw.iter().map(|v| v.to_string().chars().count()).sum();
        if n > left || t.a.is_empty() {
            t.raw.clear();
            // once a turn is left out, so is all before it
            if n > left {
                left = 0;
            }
        } else {
            left -= n;
        }
    }
}

// ---------------------------------------------------------------- a turn

#[derive(Default)]
struct Live {
    steps: Vec<String>,
    text: String,
    /// waiting for the service's ration: when it is asked again (ms since 1970)
    until: u64,
    links: Vec<String>,
}
/// A turn that runs.
#[derive(Default)]
struct Run {
    stop: AtomicBool,
    live: Mutex<Live>,
    /// held by whoever writes the conversation's file or ends the turn. Never `runs()`: every `chat_live` waits for
    /// that one. Taken before `runs()`, never while it is held.
    file: Mutex<()>,
}
impl Run {
    fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }
    fn say(&self, t: &str) {
        self.live.lock().text.push_str(t);
    }
    /// waits, and hears a stop meanwhile
    fn wait(&self, secs: u64) -> std::result::Result<(), Fail> {
        self.live.lock().until = now() + secs * 1000;
        for _ in 0..secs * 10 {
            if self.stopped() {
                return Err(Fail::Stopped);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        self.live.lock().until = 0;
        Ok(())
    }
}
type Runs = Mutex<HashMap<(PathBuf, String), Arc<Run>>>;
fn runs() -> &'static Runs {
    static R: OnceLock<Runs> = OnceLock::new();
    R.get_or_init(Default::default)
}
fn run_of(data_dir: &Path, id: &str) -> Option<Arc<Run>> {
    runs().lock().get(&(data_dir.to_path_buf(), id.to_string())).cloned()
}

/// Whether this very turn is still the conversation's; one that was stopped or deleted is not.
fn runs_still(at: &(PathBuf, String), run: &Arc<Run>) -> bool {
    runs().lock().get(at).is_some_and(|r| Arc::ptr_eq(r, run))
}

/// A call of a tool in a few words for the user: what the model is doing now.
fn step_of(tool: &str, a: &Value) -> String {
    let s = |k: &str| a[k].as_str().unwrap_or("").trim().to_string();
    let book = || s("book").rsplit('/').next().unwrap_or("").rsplit_once('.').map(|x| x.0.to_string()).unwrap_or_else(|| s("book"));
    match tool {
        "eshkolot_search" => format!("חיפוש: {}", s("query")),
        "eshkolot_read" => format!("קריאה: {}", book()),
        "eshkolot_reference" => format!("פתיחת המקום: {}", s("ref")),
        "eshkolot_links" => format!("המפרשים: {}", book()),
        "eshkolot_cited_by" => format!("מי מביא: {}", book()),
        "eshkolot_contents" => format!("תוכן העניינים: {}", book()),
        "eshkolot_find_book" if s("name").is_empty() => format!("ספרי המחבר: {}", s("author")),
        "eshkolot_find_book" => format!("איתור ספר: {}", s("name")),
        "eshkolot_check_refs" => format!("בדיקת מראי מקומות: {}", a["items"].as_array().map_or(0, |v| v.len())),
        _ => "מבט על הספרייה".into(),
    }
}

/// One tool → its text, or why it failed (the model reads it and tries otherwise).
fn use_tool(data_dir: &Path, own: bool, name: &str, args: &Value) -> std::result::Result<String, String> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| super::tools::call_in(data_dir, &*reach::library(data_dir, own)?, name, args))) {
        Ok(Ok(t)) => Ok(t),
        Ok(Err(e)) => Err(format!("{e:#}")),
        Err(_) => Err("הכלי נכשל בגלל תקלה פנימית".into()),
    }
}

/// The turn itself: `turns`' last one is filled, and `title` when there is none yet and the model gave one.
fn turn(data_dir: &Path, key: &str, model: &str, turns: &mut [Turn], links: &mut Vec<String>, title: &mut Option<String>, run: &Run) -> std::result::Result<(), Fail> {
    let (mut system, tools) = (system(), tools());
    if title.is_none() {
        system.push_str(ASK_TITLE);
    }
    let own = conf(data_dir).own;
    let mut said = contents(turns);
    let first = said.len();
    let read_before: String = turns.iter().map(|t| said::plain(&format!("{} {}", t.q, t.a))).collect::<Vec<_>>().join(" | ");
    for round in 0..=ROUNDS {
        // the last round has no tools: what was read must do
        let with = (round < ROUNDS).then_some(&tools);
        let mut tries = 0;
        let parts = loop {
            run.live.lock().text.clear();
            match gemini::ask(key, model, &system, &said, with, run) {
                Err(Fail::Wait(s)) if tries + 1 < TRIES => {
                    tries += 1;
                    run.wait(s)?;
                }
                Err(Fail::Wait(_)) => return Err(Fail::Told("השירות של Google עמוס, או שהמכסה לדקה נגמרה. אפשר לשאול שוב בעוד דקה, או לבחור מודל אחר בהגדרות.".into())),
                r => break r?,
            }
        };
        let calls: Vec<(String, Value, Value)> = parts.iter().map(|p| &p["functionCall"]).filter(|c| c.is_object()).map(|c| (c["name"].as_str().unwrap_or("").to_string(), c["args"].clone(), c["id"].clone())).collect();
        let text: String = parts.iter().filter(|p| p["thought"] != true).filter_map(|p| p["text"].as_str()).collect();
        said.push(json!({ "role": "model", "parts": parts }));
        let (named, text) = said::title_of(&text);
        if title.is_none() {
            *title = named;
        }
        if calls.is_empty() {
            let t = turns.last_mut().expect("the turn that is asked");
            t.a = text.trim().to_string();
            if t.a.is_empty() {
                break;
            }
            t.raw = said.split_off(first);
            let gave = t.raw.iter().filter_map(|c| c["parts"].as_array()).flatten().filter_map(|p| p["functionResponse"]["response"]["result"].as_str());
            let read = gave.map(said::gave).collect::<Vec<_>>().join(" | ") + " | " + &earlier(turns) + " | " + &read_before;
            let t = turns.last_mut().expect("the turn that is asked");
            t.unread = said::unread(&t.a, &read);
            return Ok(());
        }
        run.live.lock().steps.extend(calls.iter().map(|(n, a, _)| step_of(n, a)));
        // tools asked for together are used together
        let texts: Vec<std::result::Result<String, String>> = std::thread::scope(|s| {
            let all: Vec<_> = calls.iter().map(|(n, a, _)| s.spawn(move || use_tool(data_dir, own, n, a))).collect();
            all.into_iter().map(|h| h.join().unwrap_or_else(|_| Err("הכלי נכשל".into()))).collect()
        });
        if run.stopped() {
            return Err(Fail::Stopped);
        }
        let back: Vec<Value> = calls
            .iter()
            .zip(texts)
            .map(|((name, _, id), t)| {
                let response = match t {
                    Ok(t) => json!({ "result": said::to_signs(&t, links) }),
                    Err(e) => json!({ "error": e }),
                };
                let mut r = json!({ "name": name, "response": response });
                if id.is_string() {
                    r["id"] = id.clone();
                }
                json!({ "functionResponse": r })
            })
            .collect();
        run.live.lock().links.clone_from(links);
        said.push(json!({ "role": "user", "parts": back }));
    }
    Err(Fail::Told("לא התקבלה תשובה. אפשר לשאול שוב.".into()))
}
/// What the tools gave in the turns before this one, as far as it is kept.
fn earlier(turns: &[Turn]) -> String {
    let before = &turns[..turns.len().saturating_sub(1)];
    before.iter().flat_map(|t| &t.raw).filter_map(|c| c["parts"].as_array()).flatten().filter_map(|p| p["functionResponse"]["response"]["result"].as_str()).map(said::gave).collect::<Vec<_>>().join(" | ")
}

// ---------------------------------------------------------------- the commands

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatStatus {
    /// a key was entered: the conversation is offered in the search's panel
    key: bool,
    model: String,
    models: Vec<Model>,
    /// the user's own books are read too, not only the open libraries (on until he turns it off)
    own: bool,
}
fn status(data_dir: &Path) -> ChatStatus {
    let c = conf(data_dir);
    ChatStatus { key: key::has(data_dir), models: gemini::worth(&c.models, &c.model), model: c.model, own: c.own }
}
/// `chat_status`
pub(crate) fn chat_status(data_dir: &Path, _: Nothing) -> Result<ChatStatus> {
    Ok(status(data_dir))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatKey {
    /// '' = the key kept is taken out
    key: String,
    /// the user agreed to the service's terms; without it no key is kept
    #[serde(default)]
    agreed: bool,
}
/// The list of models is asked for again once a day, after an answer (only one who uses the conversation asks Google
/// anything): new ones come and old ones go. A model that is gone gives its place to the usual one.
fn models_again(data_dir: &Path, key: &str) {
    if now().saturating_sub(conf(data_dir).models_at) < MODELS_FOR {
        return;
    }
    let Ok(models) = gemini::models(key) else { return };
    // the key may have been taken out or replaced meanwhile
    if models.is_empty() || key::get(data_dir).as_deref() != Some(key) {
        return;
    }
    let mut c = conf(data_dir);
    if !models.iter().any(|m| m.id == c.model) {
        c.model = gemini::usual(&models);
    }
    c.models = models;
    c.models_at = now();
    let _ = put(&conf_file(data_dir), &c);
}

/// `chat_key`: a key is tried with the service (its list of models) before it is kept.
pub(crate) fn chat_key(data_dir: &Path, a: ChatKey) -> Result<ChatStatus> {
    if a.key.trim().is_empty() {
        key::set(data_dir, None)?;
        super::unnote(data_dir);
        // whoever enters a key next agrees and chooses for himself
        let c = Conf { agreed: false, own: true, ..conf(data_dir) };
        put(&conf_file(data_dir), &c)?;
        return Ok(status(data_dir));
    }
    if !a.agreed {
        return Err(anyhow!("לפני שמירת מפתח יש לאשר את התנאים."));
    }
    let k = key::clean(&a.key)?;
    let models = gemini::models(&k)?;
    if models.is_empty() {
        return Err(anyhow!("המפתח תקף, אבל אין לו מודל לשיחה."));
    }
    let mut c = conf(data_dir);
    if !models.iter().any(|m| m.id == c.model) {
        c.model = gemini::usual(&models);
    }
    c.models = models;
    c.models_at = now();
    c.agreed = true;
    put(&conf_file(data_dir), &c)?;
    key::set(data_dir, Some(&k))?;
    super::note_last(data_dir);
    Ok(status(data_dir))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatModelArgs {
    model: String,
}
/// `chat_model`: the model of the answers from now on.
pub(crate) fn chat_model(data_dir: &Path, a: ChatModelArgs) -> Result<ChatStatus> {
    let mut c = conf(data_dir);
    if !c.models.iter().any(|m| m.id == a.model) {
        return Err(anyhow!("המודל אינו ברשימה"));
    }
    c.model = a.model;
    put(&conf_file(data_dir), &c)?;
    Ok(status(data_dir))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatOwn {
    on: bool,
}
/// `chat_own`: whether the user's own books are read (and so sent) too.
pub(crate) fn chat_own(data_dir: &Path, a: ChatOwn) -> Result<ChatStatus> {
    let mut c = conf(data_dir);
    c.own = a.on;
    put(&conf_file(data_dir), &c)?;
    Ok(status(data_dir))
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatRow {
    id: String,
    title: String,
    at: f64,
    running: bool,
}
/// `chat_list`: the conversations kept, the last first.
pub(crate) fn chat_list(data_dir: &Path, _: Nothing) -> Result<Vec<ChatRow>> {
    let mut out: Vec<ChatRow> = std::fs::read_dir(chats_dir(data_dir))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|f| f.extension().is_some_and(|x| x == "json"))
        .filter_map(|f| head(&f))
        .map(|c| ChatRow { running: run_of(data_dir, &c.id).is_some(), id: c.id, title: c.title, at: c.at as f64 })
        .collect();
    out.sort_by(|a, b| b.at.total_cmp(&a.at));
    Ok(out)
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatId {
    id: String,
}
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatTurn {
    q: String,
    /// the answer, in light markdown; its links open places of the library
    a: String,
    /// what was searched and read for it
    steps: Vec<String>,
    /// why there is no answer
    err: String,
    /// quotations of the answer that are in nothing that was read
    unread: Vec<String>,
}
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatShown {
    id: String,
    title: String,
    turns: Vec<ChatTurn>,
    /// the last turn is being answered now (`chat_live`)
    running: bool,
}
/// `chat_open`
pub(crate) fn chat_open(data_dir: &Path, a: ChatId) -> Result<ChatShown> {
    // (asked before the file is read: a turn is taken off the list only after its answer was written)
    let running = run_of(data_dir, &a.id).is_some();
    let c = load(data_dir, &a.id)?;
    let turns = c.turns.iter().map(|t| ChatTurn { q: t.q.clone(), a: said::to_links(&t.a, &c.links), steps: t.steps.clone(), err: t.err.clone(), unread: t.unread.clone() }).collect();
    Ok(ChatShown { id: c.id, title: c.title, turns, running })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatAsk {
    /// '' = a new conversation
    id: String,
    text: String,
}
/// `chat_ask`: a question, answered in the background → the conversation's id.
pub(crate) fn chat_ask(data_dir: &Path, a: ChatAsk) -> Result<String> {
    let q = a.text.trim().to_string();
    if q.is_empty() {
        return Err(anyhow!("אין שאלה"));
    }
    let key = key::get(data_dir).ok_or_else(|| anyhow!("אין מפתח. מכניסים אותו בהגדרות ← חיפוש ← חיבור ל־AI."))?;
    let Conf { model, agreed, .. } = conf(data_dir);
    if !agreed {
        return Err(anyhow!("יש לאשר תחילה את התנאים: הגדרות ← חיפוש ← חיבור ל־AI, להסיר את המפתח ולהכניס אותו שוב."));
    }
    let mut c = if a.id.is_empty() { Chat { id: now().to_string(), title: q.split_whitespace().take(12).collect::<Vec<_>>().join(" "), ..Default::default() } } else { load(data_dir, &a.id)? };
    let run = Arc::new(Run::default());
    let at = (data_dir.to_path_buf(), c.id.clone());
    {
        let mut all = runs().lock();
        if all.contains_key(&at) {
            return Err(anyhow!("השאלה הקודמת עוד נענית"));
        }
        all.insert(at.clone(), run.clone());
    }
    c.at = now();
    slim(&mut c.turns);
    // until it is answered: a program closed in the middle leaves the question with this
    c.turns.push(Turn { q, err: "התוכנה נסגרה לפני שהגיעה תשובה.".into(), ..Default::default() });
    let id = c.id.clone();
    let file = chat_file(data_dir, &id)?;
    let first = {
        let _file = run.file.lock();
        put(&file, &c)
    };
    let begun = first.and_then(|_| {
        let at = at.clone();
        std::thread::Builder::new().name("ai-chat".into()).spawn(move || {
            crate::rest::used();
            let Chat { turns, links, title, titled, .. } = &mut c;
            let mut named = titled.then(|| title.clone());
            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| turn(&at.0, &key, &model, turns, links, &mut named, &run)));
            if let Some(t) = named {
                (*title, *titled) = (t, true);
            }
            let t = turns.last_mut().expect("the turn that was asked");
            t.steps = std::mem::take(&mut run.live.lock().steps);
            t.err = match r {
                Ok(Ok(())) => String::new(),
                Ok(Err(Fail::Told(e))) => e,
                Ok(Err(_)) | Err(_) => "התשובה נכשלה בגלל תקלה פנימית.".into(),
            };
            // stopped or deleted meanwhile (`chat_stop`): it is not on the list any more, and writes nothing
            let _file = run.file.lock();
            if runs_still(&at, &run) {
                let _ = put(&file, &c);
                runs().lock().remove(&at);
            }
            drop(_file);
            models_again(&at.0, &key);
        })?;
        Ok(())
    });
    if let Err(e) = begun {
        runs().lock().remove(&(data_dir.to_path_buf(), id));
        return Err(e);
    }
    Ok(id)
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatLive {
    /// false: the turn ended, and `chat_open` has its answer
    running: bool,
    steps: Vec<String>,
    /// the answer as far as it was written
    text: String,
    /// waiting for the service's ration: seconds until it is asked again
    wait: u32,
}
/// `chat_live`: how the turn that runs stands.
pub(crate) fn chat_live(data_dir: &Path, a: ChatId) -> Result<ChatLive> {
    let Some(run) = run_of(data_dir, &a.id) else { return Ok(ChatLive { running: false, steps: vec![], text: String::new(), wait: 0 }) };
    let l = run.live.lock();
    Ok(ChatLive { running: true, steps: l.steps.clone(), text: said::to_links(said::shown(&l.text), &l.links), wait: l.until.saturating_sub(now()).div_ceil(1000) as u32 })
}
/// `chat_stop`: the turn ends at once for the user; what it still waits for of the service is let go when it comes.
pub(crate) fn chat_stop(data_dir: &Path, a: ChatId) -> Result<bool> {
    let at = (data_dir.to_path_buf(), a.id.clone());
    let Some(run) = run_of(data_dir, &a.id) else { return Ok(false) };
    let _file = run.file.lock();
    if !runs_still(&at, &run) {
        return Ok(false); // it was answered (or stopped) at that very moment
    }
    // (told while the file is held: the turn, hearing it, waits for the file and finds that it is not on the list)
    run.stop.store(true, Ordering::Relaxed);
    let steps = std::mem::take(&mut run.live.lock().steps);
    let kept = stopped(data_dir, &a.id, steps);
    // only now: until its file says how it ended, the conversation is still being answered
    runs().lock().remove(&at);
    kept.map(|_| true)
}
fn stopped(data_dir: &Path, id: &str, steps: Vec<String>) -> Result<()> {
    let mut c = load(data_dir, id)?;
    if let Some(t) = c.turns.last_mut() {
        t.steps = steps;
        t.err = "נעצר.".into();
    }
    put(&chat_file(data_dir, id)?, &c)
}
/// `chat_del`: the conversation is deleted from this computer.
pub(crate) fn chat_del(data_dir: &Path, a: ChatId) -> Result<bool> {
    let file = chat_file(data_dir, &a.id)?;
    let run = run_of(data_dir, &a.id);
    let _file = run.as_ref().map(|r| {
        let held = r.file.lock();
        r.stop.store(true, Ordering::Relaxed);
        held
    });
    runs().lock().remove(&(data_dir.to_path_buf(), a.id));
    std::fs::remove_file(file)?;
    Ok(true)
}

#[cfg(test)]
mod tests;

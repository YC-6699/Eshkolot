//! A document written on a limited book (`limits.rs`; the owner's decision, Dec 31 2026): the book's text is no part of
//! what is kept. In the database, its versions and the backups such a document holds only what the user wrote and where
//! it stands — on which line of the book, on which letters of it — and the book's own text is read from the library
//! each time the document is opened ([`fill`]). Everything else (the editor, the Word file, the pages) meets a whole
//! document and knows nothing of this.
//!
//! The streams that are the book's (the main text, and the book's own footnotes) carry the attribute `src`: the book's work
//! id, a tab, and the pack it was read from. Kept ([`hollow`]), their content is a list of `kept` items, a line that has
//! something of the user's on it each: `{k: the line (or the footnote), h: what its letters were, attrs, x: [marks and
//! marks of notes, by their letters]}`. When the book's text changed since, a mark goes after its words, and a note
//! whose words are nowhere is never lost: it stays among the notes, with the words it was on.
//!
//! While the book cannot be read (its library was taken off, or a book that waits for Otzaria's library) the document opens
//! with the user's notes and the few words each is on, `away`; saved so, what was kept of the places stays as it was.
use super::docs::{attr, body_of, kids, kind, text_of};
use super::publish::{book_blocks, find_quote, mark_letters};
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;

/// the most letters kept of the words a mark is on, and of the words before it: only to find it again
const WORDS: usize = 60;
const BEFORE: usize = 24;
/// the marks a book's own text has; any other mark on it is the user's
const OWN: [&str; 7] = ["strong", "em", "underline", "strike", "sup", "sub", "small"];

fn streams(v: &Value) -> &[Value] {
    kids(super::docs::pm_doc(v))
}
fn streams_mut(v: &mut Value) -> Option<&mut Vec<Value>> {
    let d = if v.get("doc").is_some_and(|d| d.is_object()) { v.get_mut("doc")? } else { v };
    d.get_mut("content")?.as_array_mut()
}
/// The `src` of a limited book.
pub(crate) fn src_attr(work: &str, pack: &str) -> String {
    format!("{work}\t{pack}")
}
/// The book this document's main text is, when it is a limited one.
pub(crate) fn src(v: &Value) -> Option<&str> {
    streams(v).first().map(|s| attr(s, "src")).filter(|s| !s.is_empty())
}
/// Was it opened without its book?
pub(crate) fn away(v: &Value) -> bool {
    streams(v).first().is_some_and(|s| s.pointer("/attrs/away") == Some(&json!(true)))
}
/// The book in the library as it is now: its pack and its number there. None = it cannot be read now.
pub(crate) fn find(data: &Path, src: &str) -> Option<(String, i64)> {
    let (work, hint) = src.split_once('\t').unwrap_or((src, ""));
    let mut packs: Vec<String> = std::fs::read_dir(crate::packget::dir(data)).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "okpack")).map(|p| p.to_string_lossy().into_owned()).collect();
    packs.sort();
    if !hint.is_empty() {
        packs.retain(|p| p != hint);
        packs.insert(0, hint.to_string());
    }
    packs.into_iter().filter(|p| Path::new(p).is_file()).find_map(|p| {
        let row = crate::okpack::with_pack(&p, |k| Ok(k.conn.prepare("SELECT id, hash FROM book WHERE work = ?1")?.query_map([work], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<String>>(1)?)))?.next().transpose()?)).ok()??;
        (!crate::locks::is_locked(row.1.as_deref().unwrap_or(""))).then_some((p, row.0))
    })
}

/// A line's letters, as one number.
fn hash(plain: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in plain.bytes() {
        h = (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}")
}
/// The letters of a line (what is no letters takes no place among them, as `mark_letters` counts).
fn letters(block: &Value) -> String {
    kids(block).iter().filter_map(|n| n.get("text").and_then(|t| t.as_str())).collect()
}
fn cut(s: &[char], from: usize, to: usize) -> String {
    s[from.min(s.len())..to.min(s.len())].iter().collect()
}
/// What the user set of a line: the attributes that are not as they come.
fn set_attrs(n: &Value) -> serde_json::Map<String, Value> {
    let plain = |v: &Value| v.is_null() || v == &json!("") || v == &json!(0) || v == &json!(false);
    n.get("attrs").and_then(|a| a.as_object()).map(|a| a.iter().filter(|(k, v)| !matches!(k.as_str(), "ln" | "level" | "aid") && !plain(v)).map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default()
}

/// What is the user's on a line of the book. `own` = the texts that are the book's: a mark of a note that leads there is the book's.
fn item(block: &Value, key: &str, own: &HashSet<String>) -> Option<Value> {
    let plain = letters(block);
    let all: Vec<char> = plain.chars().collect();
    let mut x: Vec<Value> = Vec::new();
    let mut at = 0usize;
    for n in kids(block) {
        let Some(t) = n.get("text").and_then(|t| t.as_str()) else {
            if !(kind(n) == "hard_break" || kind(n) == "fnref" && own.contains(attr(n, "sid"))) {
                x.push(json!({"f": at, "p": cut(&all, at.saturating_sub(BEFORE), at), "n": n}));
            }
            continue;
        };
        let to = at + t.chars().count();
        for m in n.get("marks").and_then(|m| m.as_array()).into_iter().flatten().filter(|m| !OWN.contains(&kind(m))) {
            // the words of one mark may be in several pieces (a bold word in the middle)
            match x.iter_mut().rev().find(|o| o.get("m") == Some(m) && o["t"] == json!(at)) {
                Some(o) => o["t"] = json!(to),
                None => x.push(json!({"f": at, "t": to, "m": m})),
            }
        }
        at = to;
    }
    for o in x.iter_mut().filter(|o| o.get("m").is_some()) {
        let (f, t) = (o["f"].as_u64().unwrap_or(0) as usize, o["t"].as_u64().unwrap_or(0) as usize);
        o["q"] = json!(cut(&all, f, t.min(f + WORDS)));
        o["p"] = json!(cut(&all, f.saturating_sub(BEFORE), f));
    }
    let attrs = set_attrs(block);
    if x.is_empty() && attrs.is_empty() {
        return None;
    }
    Some(json!({"type": "kept", "k": key, "h": hash(&plain), "attrs": attrs, "x": x}))
}

/// The document as it is kept: the book's text taken out of it. Any other document is left as it is.
/// `old` = what is kept now: a document that was opened without its book keeps the places it had there.
pub(crate) fn hollow(v: &mut Value, old: Option<&Value>) {
    if src(v).is_none() {
        return;
    }
    let was: HashMap<String, Value> = old.map(|o| streams(o).iter().filter(|s| s.get("hollow").is_some()).map(|s| (attr(s, "id").to_string(), s.clone())).collect()).unwrap_or_default();
    let own: HashSet<String> = streams(v).iter().filter(|s| !attr(s, "src").is_empty()).map(|s| attr(s, "id").to_string()).collect();
    for s in streams_mut(v).into_iter().flatten() {
        if attr(s, "src").is_empty() || s.get("hollow").is_some() {
            continue;
        }
        if s.pointer("/attrs/away") == Some(&json!(true)) {
            if let Some(w) = was.get(attr(s, "id")) {
                *s = w.clone();
                continue;
            }
        }
        let mut out: Vec<Value> = Vec::new();
        let mut last = String::new();
        for b in kids(s) {
            let ln = b.pointer("/attrs/ln").and_then(|l| l.as_i64());
            if kind(b) == "note" && !attr(b, "aid").is_empty() {
                last = attr(b, "aid").to_string();
                out.extend(kids(b).first().and_then(|p| item(p, &last, &own)));
            } else if let Some(ln) = ln {
                last = ln.to_string();
                out.extend(item(b, &last, &own));
            } else if kind(b) != "paragraph" || !kids(b).is_empty() {
                // what the user put between the book's lines (a quote brought from another book): whole, after its line
                let mut b = b.clone();
                b["after"] = json!(last);
                out.push(b);
            }
        }
        s["content"] = json!(out);
        s["hollow"] = json!(1);
        if let Some(a) = s.get_mut("attrs").and_then(|a| a.as_object_mut()) {
            a.remove("away");
        }
    }
}
/// `hollow` of a text of the editor, as it was sent.
pub(crate) fn hollow_text(body: &str, old: Option<&str>) -> Option<String> {
    if !body.contains("\"src\":\"") {
        return None;
    }
    let mut v: Value = serde_json::from_str(body).ok()?;
    src(&v)?;
    let old: Option<Value> = old.and_then(|o| serde_json::from_str(o).ok());
    hollow(&mut v, old.as_ref());
    Some(v.to_string())
}

/// Puts a node that is no letters after the letter `at` of a line.
fn put_node(line: &mut Vec<Value>, at: usize, node: Value) {
    let mut pos = 0;
    for i in 0..line.len() {
        let Some(t) = line[i].get("text").and_then(|t| t.as_str()).map(|t| t.chars().collect::<Vec<_>>()) else { continue };
        if at == pos && i > 0 || at == 0 {
            line.insert(i, node);
            return;
        }
        if at < pos + t.len() {
            let (mut a, mut b) = (line[i].clone(), line[i].clone());
            a["text"] = json!(cut(&t, 0, at - pos));
            b["text"] = json!(cut(&t, at - pos, t.len()));
            line.splice(i..=i, [a, node, b]);
            return;
        }
        pos += t.len();
    }
    line.push(node);
}

/// The place of what was kept on a line whose letters are others now: (the line, from, to).
fn search(lines: &[String], near: Option<usize>, x: &Value) -> Option<(usize, usize, usize)> {
    let s = |k: &str| x.get(k).and_then(|v| v.as_str()).unwrap_or("");
    let n = |k: &str| x.get(k).and_then(|v| v.as_u64()).unwrap_or(0) as usize;
    let mark = x.get("m").is_some();
    let (q, p) = if mark { (s("q"), s("p")) } else { (s("p"), "") };
    let mut order: Vec<usize> = near.into_iter().flat_map(|i| [Some(i), i.checked_sub(1), Some(i + 1), i.checked_sub(2), Some(i + 2)]).flatten().filter(|i| *i < lines.len()).collect();
    if q.trim().is_empty() {
        // a note at the very head of its line
        return order.first().map(|i| (*i, 0, 0));
    }
    let first: HashSet<usize> = order.iter().copied().collect();
    order.extend((0..lines.len()).filter(|i| !first.contains(i)));
    order.into_iter().find_map(|i| {
        let (f, t) = find_quote(&lines[i], q, p)?;
        if !mark {
            return Some((i, t, t));
        }
        let len = n("t").saturating_sub(n("f"));
        Some((i, f, if len > WORDS { (f + len).min(lines[i].chars().count()).max(t) } else { t }))
    })
}

/// The user's own put back on the lines of the book → the notes whose words are nowhere now: (the note, the words).
fn lay(lines: &mut [(String, Value)], items: &[Value]) -> Vec<(String, String)> {
    let plain: Vec<String> = lines.iter().map(|l| letters(&l.1)).collect();
    let at: HashMap<&str, usize> = lines.iter().enumerate().map(|(i, l)| (l.0.as_str(), i)).collect();
    let mut by_hash: HashMap<String, Vec<usize>> = HashMap::new();
    for (i, p) in plain.iter().enumerate() {
        by_hash.entry(hash(p)).or_default().push(i);
    }
    let mut lost = Vec::new();
    let mut todo: Vec<(usize, Value, usize, usize)> = Vec::new();
    let mut sets: Vec<(usize, serde_json::Map<String, Value>)> = Vec::new();
    for it in items.iter().filter(|i| kind(i) == "kept") {
        let key = it["k"].as_str().unwrap_or("");
        let near = at.get(key).copied();
        let same = by_hash.get(it["h"].as_str().unwrap_or("")).and_then(|l| l.iter().copied().find(|i| Some(*i) == near).or(if l.len() == 1 { Some(l[0]) } else { None }));
        if let (Some(i), Some(a)) = (same.or(near), it["attrs"].as_object()) {
            sets.push((i, a.clone()));
        }
        for x in it["x"].as_array().into_iter().flatten() {
            let n = |k: &str| x.get(k).and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            let node = x.get("m").or(x.get("n")).cloned().unwrap_or(Value::Null);
            match same.map(|i| (i, n("f"), n("t"))).or_else(|| search(&plain, near, x)) {
                Some((i, f, t)) => todo.push((i, node, f, if x.get("m").is_some() { t } else { usize::MAX })),
                None => {
                    let aid = attr(&node, "aid");
                    if !aid.is_empty() {
                        lost.push((aid.to_string(), x["q"].as_str().or(x["p"].as_str()).unwrap_or("").to_string()));
                    }
                }
            }
        }
    }
    drop(at);
    for (i, a) in sets {
        if let Some(o) = lines[i].1.get_mut("attrs").and_then(|o| o.as_object_mut()) {
            o.extend(a);
        } else {
            lines[i].1["attrs"] = Value::Object(a);
        }
    }
    for (i, node, f, t) in todo {
        let Some(line) = lines[i].1.get_mut("content").and_then(|c| c.as_array_mut()) else { continue };
        if t == usize::MAX {
            put_node(line, f, node);
        } else {
            mark_letters(line, f, t, &node);
        }
    }
    lost
}

/// The few words each of the user's marks is on, as a line of its own.
fn few(it: &Value) -> Value {
    let mut line: Vec<Value> = Vec::new();
    let mut xs: Vec<&Value> = it["x"].as_array().into_iter().flatten().collect();
    xs.sort_by_key(|x| x["f"].as_u64());
    let text = |t: String, m: Vec<&Value>| if m.is_empty() { json!({"type": "text", "text": t}) } else { json!({"type": "text", "text": t, "marks": m}) };
    let mut done: HashSet<(u64, u64)> = HashSet::new();
    for x in &xs {
        let place = (x["f"].as_u64().unwrap_or(0), x["t"].as_u64().unwrap_or(0));
        if !line.is_empty() {
            line.push(text(" … ".into(), vec![]));
        }
        if let Some(n) = x.get("n") {
            // the whole words before a note's mark
            let p = x["p"].as_str().unwrap_or("");
            let p = if p.chars().count() >= BEFORE { p.split_once(char::is_whitespace).map_or(p, |s| s.1) } else { p };
            if !p.is_empty() {
                line.push(text(format!("…{p}"), vec![]));
            }
            line.push(n.clone());
        } else if done.insert(place) {
            let marks = xs.iter().filter(|o| (o["f"].as_u64(), o["t"].as_u64()) == (Some(place.0), Some(place.1))).filter_map(|o| o.get("m")).collect();
            let q = x["q"].as_str().unwrap_or("");
            line.push(text(if place.1 - place.0.min(place.1) > WORDS as u64 { format!("{q}…") } else { q.to_string() }, marks));
        } else {
            line.pop();
        }
    }
    let mut p = json!({"type": "paragraph", "attrs": it["attrs"]});
    if !line.is_empty() {
        p["content"] = json!(line);
    }
    p
}

/// The document whole again, with the book's text as it is in the library now.
pub(crate) fn fill(data: &Path, v: &mut Value) {
    if !streams(v).iter().any(|s| s.get("hollow").is_some()) {
        return;
    }
    let Some(of) = src(v).map(|s| s.to_string()) else { return };
    let read = find(data, &of).and_then(|(pack, id)| {
        let text = crate::booktext::text_of_pack_book(&pack, id).ok()?;
        let title: String = crate::okpack::with_pack(&pack, |k| Ok(k.conn.query_row("SELECT title FROM book WHERE id = ?1", [id], |r| r.get(0))?)).ok()?;
        Some(book_blocks(&text, &title))
    });
    let mut lost: Vec<(String, String)> = Vec::new();
    let Some(all) = streams_mut(v) else { return };
    for s in all.iter_mut().filter(|s| s.get("hollow").is_some()) {
        let items: Vec<Value> = kids(s).to_vec();
        let notes = attr(s, "kind") != "main";
        let mut out: Vec<Value> = Vec::new();
        if let Some(b) = &read {
            let mut lines: Vec<(String, Value)> = if notes {
                b.notes.iter().map(|n| (attr(n, "aid").to_string(), kids(n).first().cloned().unwrap_or(Value::Null))).collect()
            } else {
                b.blocks.iter().map(|b| (b.pointer("/attrs/ln").map(|l| l.to_string()).unwrap_or_default(), b.clone())).collect()
            };
            lost.extend(lay(&mut lines, &items));
            let mut between: Vec<&Value> = items.iter().filter(|i| kind(i) != "kept").collect();
            let mut put = |out: &mut Vec<Value>, after: Option<&str>| {
                between.retain(|b| {
                    let mine = after.is_none_or(|a| b.get("after").and_then(|x| x.as_str()) == Some(a));
                    if mine {
                        let mut b = (*b).clone();
                        if let Some(o) = b.as_object_mut() {
                            o.remove("after");
                        }
                        out.push(b);
                    }
                    !mine
                });
            };
            put(&mut out, Some(""));
            for (k, l) in lines {
                out.push(if notes { json!({"type": "note", "attrs": {"aid": k}, "content": [l]}) } else { l });
                put(&mut out, Some(&k));
            }
            put(&mut out, None);
        } else {
            let name = attr(s, "name").to_string();
            if !notes {
                out.push(super::docs::par(&format!("[הספר \"{name}\" אינו פתוח בספרייה עכשיו. מה שכתבתם שמור כולו, וטקסט הספר יחזור לכאן כשהספר יהיה זמין.]")));
            }
            for i in &items {
                let mut b = if kind(i) == "kept" { few(i) } else { i.clone() };
                if let Some(o) = b.as_object_mut() {
                    o.remove("after");
                }
                out.push(if notes { json!({"type": "note", "attrs": {"aid": i["k"]}, "content": [b]}) } else { b });
            }
            s["attrs"]["away"] = json!(true);
        }
        if out.is_empty() {
            out.push(super::docs::par(""));
        }
        s["content"] = json!(out);
        if let Some(o) = s.as_object_mut() {
            o.remove("hollow");
        }
    }
    // a note whose words are nowhere now is said so, and stays
    for (aid, words) in lost {
        for s in all.iter_mut().filter(|s| attr(s, "src").is_empty()) {
            for n in s.get_mut("content").and_then(|c| c.as_array_mut()).into_iter().flatten().filter(|n| kind(n) == "note" && attr(n, "aid") == aid) {
                if let Some(c) = n.get_mut("content").and_then(|c| c.as_array_mut()) {
                    c.insert(0, json!({"type": "paragraph", "content": [{"type": "text", "text": format!("[המקום לא נמצא: \"{}\"]", words.trim()), "marks": [{"type": "small"}]}]}));
                }
            }
        }
    }
}
/// `fill` of a kept text (the very same text when nothing was taken out of it).
pub(crate) fn fill_text(data: &Path, body: String) -> String {
    if !body.contains("\"hollow\":1") {
        return body;
    }
    let Ok(mut v) = serde_json::from_str::<Value>(&body) else { return body };
    fill(data, &mut v);
    v.to_string()
}

/// What the document holds of the book's own text, to be counted when it goes out.
pub(crate) fn book_text(v: &Value) -> String {
    let mut out = String::new();
    for b in streams(v).iter().filter(|s| !attr(s, "src").is_empty() && s.pointer("/attrs/away") != Some(&json!(true))).flat_map(kids) {
        text_of(b, &mut out);
        out.push('\n');
    }
    out
}

/// The document without the book's text: the book's headings, and under them only the few words each note is on.
pub(crate) fn bare(v: &mut Value) {
    if src(v).is_none() {
        return;
    }
    let own: HashSet<String> = streams(v).iter().filter(|s| !attr(s, "src").is_empty()).map(|s| attr(s, "id").to_string()).collect();
    // (a line that a text side by side stands against keeps its place)
    let against: HashSet<String> = streams(v).iter().filter(|s| attr(s, "kind") == "par").flat_map(kids).map(|b| attr(b, "of").to_string()).filter(|o| !o.is_empty()).collect();
    for s in streams_mut(v).into_iter().flatten().filter(|s| !attr(s, "src").is_empty()) {
        if s.pointer("/attrs/away") != Some(&json!(true)) {
            let mut out: Vec<Value> = Vec::new();
            for b in kids(s) {
                if kind(b) == "note" {
                    out.extend(kids(b).first().and_then(|p| item(p, "", &own)).filter(|i| i["x"].as_array().is_some_and(|x| !x.is_empty())).map(|i| json!({"type": "note", "attrs": {"aid": attr(b, "aid")}, "content": [few(&i)]})));
                } else if kind(b) == "heading" || b.pointer("/attrs/ln").and_then(|l| l.as_i64()).is_none() {
                    out.push(b.clone());
                } else {
                    out.extend(item(b, "", &own).filter(|i| i["x"].as_array().is_some_and(|x| !x.is_empty()) || against.contains(attr(i, "id"))).map(|i| few(&i)));
                }
            }
            if out.is_empty() {
                out.push(super::docs::par(""));
            }
            s["content"] = json!(out);
        }
    }
    if let Some(all) = streams_mut(v) {
        // the book's own notes have no place left in it
        all.retain(|s| attr(s, "src").is_empty() || attr(s, "kind") == "main" || kids(s).iter().any(|n| kind(n) == "note"));
    }
}

/// For the library: every note with a mark becomes a note by its opening words, the ones before its mark, as it will stand
/// beside the book itself. The words a note is on are few there too.
pub(crate) fn by_words(v: &mut Value) {
    let mine: HashSet<String> = streams(v).iter().filter(|s| attr(s, "src").is_empty() && attr(s, "kind") == "notes").map(|s| attr(s, "id").to_string()).collect();
    for s in streams_mut(v).into_iter().flatten() {
        if attr(s, "src").is_empty() {
            if mine.contains(attr(s, "id")) {
                s["attrs"]["kind"] = json!("dh");
            }
            continue;
        }
        for b in s.get_mut("content").and_then(|c| c.as_array_mut()).into_iter().flatten() {
            let b = if kind(b) == "note" { b.get_mut("content").and_then(|c| c.get_mut(0)) } else { Some(b) };
            let Some(b) = b else { continue };
            let all: Vec<char> = letters(b).chars().collect();
            let Some(line) = b.get_mut("content").and_then(|c| c.as_array_mut()) else { continue };
            let (mut at, mut refs) = (0usize, Vec::new());
            for n in line.iter() {
                if let Some(t) = n.get("text").and_then(|t| t.as_str()) {
                    at += t.chars().count();
                } else if kind(n) == "fnref" && mine.contains(attr(n, "sid")) {
                    refs.push((at, json!({"type": "dh", "attrs": {"aid": attr(n, "aid"), "sid": attr(n, "sid")}})));
                }
            }
            line.retain(|n| !(kind(n) == "fnref" && mine.contains(attr(n, "sid"))));
            for (at, m) in refs {
                // four words before it (at the head of a line: the four after it)
                let step = |r: &mut dyn Iterator<Item = usize>, edge: usize| {
                    let (mut n, mut last, mut inside) = (0, edge, false);
                    for i in r {
                        let space = all[i].is_whitespace();
                        if space && inside {
                            n += 1;
                            if n == 4 {
                                return last;
                            }
                        }
                        inside = !space;
                        if inside {
                            last = i;
                        }
                    }
                    last
                };
                let (f, t) = if at > 0 { (step(&mut (0..at).rev(), at - 1), at) } else { (0, if all.is_empty() { 0 } else { step(&mut (0..all.len()), 0) + 1 }) };
                mark_letters(line, f, t, &m);
            }
        }
    }
}

/* ---------- the commands ---------- */

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OfLimited {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
}
/// The limited book a document is written on.
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "MineDocSrc"))]
pub struct OnBook {
    pub pack: String,
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    /// what the user is told when the document with the whole of the book's text is more than may go out today; "" = it may
    pub over: String,
}
/// → null: the document is on no limited book, or the book is not in the library now.
pub(crate) fn mine_doc_src(data: &Path, a: OfLimited) -> Result<Option<OnBook>> {
    let (_, body) = body_of(&super::open(data)?, a.id)?;
    if !body.contains("\"src\":\"") {
        return Ok(None);
    }
    let v: Value = serde_json::from_str(&body)?;
    let Some((pack, id)) = src(&v).and_then(|s| find(data, s)) else { return Ok(None) };
    let over = crate::limits::take(data, &[(pack.clone(), id)], &book_text(&v), crate::limits::How::Copy, true)?;
    Ok(Some(OnBook { pack, id, over: crate::limits::say(&over, crate::limits::How::Copy) }))
}
/// A document's text without the limited book's own (`bare`), as the editor reads it: for its pages.
pub(crate) fn mine_doc_bare(data: &Path, a: OfLimited) -> Result<String> {
    let (_, body) = body_of(&super::open(data)?, a.id)?;
    let mut v: Value = serde_json::from_str(&body)?;
    bare(&mut v);
    Ok(v.to_string())
}

#[cfg(test)]
mod tests {
    use super::super::docs::{mine_doc_get, mine_doc_put, mine_doc_ver, mine_doc_vers, mine_docs, mine_docs_all, mine_docs_import, plain_of};
    use super::super::docx::mine_doc_docx;
    use super::super::publish::{mine_doc_from_book, mine_doc_publish};
    use super::*;
    use crate::contract::{args, run};
    use crate::okpack::{BookIn, PackMeta, Writer};

    const LINES: [&str; 6] = [
        "<h1>ספר מוגבל</h1>",
        "<h2>סימן א</h2>",
        "שורה ראשונה של <b>הספר</b> שיש בה מילים",
        "שורה שנייה<sup class=\"footnote-marker\">1</sup><i class=\"footnote\">הערת המחבר כאן</i> ועוד דברים אחרים",
        "<h2>סימן ב</h2>",
        "שורה שלישית וסוף הדברים",
    ];

    fn pack(dir: &Path, lines: &[&str]) -> String {
        let to = crate::packget::dir(dir).join("o.okpack");
        std::fs::create_dir_all(to.parent().unwrap()).unwrap();
        let new = dir.join("new.okpack");
        let _ = std::fs::remove_file(&new);
        let mut w = Writer::create(&new, PackMeta { id: "o".into(), version: lines.len().to_string(), ..Default::default() }).unwrap();
        w.add(BookIn { work: "o:ספר".into(), title: "ספר מוגבל".into(), meta: json!({"protection": 1}), lines: lines.iter().map(|l| l.to_string()).collect(), ..Default::default() }).unwrap();
        w.finish().unwrap();
        crate::okpack::swap_in(&to, &new).unwrap();
        to.to_string_lossy().into_owned()
    }
    fn body(d: &Path, id: i64) -> Value {
        serde_json::from_str(serde_json::to_value(mine_doc_get(d, args(json!({ "id": id }))).unwrap()).unwrap()["body"].as_str().unwrap()).unwrap()
    }
    fn put(d: &Path, id: i64, v: &Value) {
        run(mine_doc_put, d, &json!({"id": id, "body": v.to_string()})).unwrap();
    }
    fn raw(d: &Path, id: i64) -> String {
        super::super::docs::kept_of(&super::super::open(d).unwrap(), id).unwrap().1
    }
    /// the words that bear the mark of a note
    fn on(v: &Value, aid: &str) -> String {
        let mut s = String::new();
        for b in streams(v).iter().flat_map(kids) {
            let b = if kind(b) == "note" { &kids(b)[0] } else { b };
            for n in kids(b).iter().filter(|n| n["marks"].as_array().is_some_and(|m| m.iter().any(|m| attr(m, "aid") == aid))) {
                s.push_str(n["text"].as_str().unwrap());
            }
        }
        s
    }

    fn written(d: &Path, lines: &[&str]) -> (i64, Value) {
        let p = pack(d, lines);
        let made = mine_doc_from_book(d, args(json!({"pack": p, "id": 1, "title": "ספר מוגבל", "lib": "x/ספר מוגבל.txt"}))).unwrap();
        let mut v = body(d, made.id);
        // a commentary on "הספר שיש", across the end of a bold word, a note with a mark after "אחרים", an id and a bookmark
        let main = v["doc"]["content"][0]["content"].as_array_mut().unwrap();
        mark_letters(main[1]["content"].as_array_mut().unwrap(), 15, 24, &json!({"type": "dh", "attrs": {"aid": "d1", "sid": "c1"}}));
        main[1]["attrs"]["id"] = json!("b7");
        let line = main[2]["content"].as_array_mut().unwrap();
        line.push(json!({"type": "fnref", "attrs": {"aid": "a1", "sid": "n1"}}));
        put_node(line, 4, json!({"type": "bmark", "attrs": {"name": "כאן"}}));
        v["doc"]["content"][1]["content"] = json!([{"type": "note", "attrs": {"aid": "d1"}, "content": [super::super::docs::par("דברי הביאור שלי")]}]);
        v["doc"]["content"]
            .as_array_mut()
            .unwrap()
            .push(json!({"type": "stream", "attrs": {"id": "n1", "kind": "notes", "name": "הערות", "mark": "num"}, "content": [{"type": "note", "attrs": {"aid": "a1"}, "content": [super::super::docs::par("הערה שלי")]}]}));
        put(d, made.id, &v);
        (made.id, v)
    }

    #[test]
    fn a_document_on_a_limited_book_keeps_only_what_the_user_wrote() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let (id, v) = written(d, &LINES);
        let kept = raw(d, id);
        for w in ["מילים", "הערת המחבר", "שלישית", "סימן"] {
            assert!(!kept.contains(w), "the book's words are kept: {w}\n{kept}");
        }
        assert!(kept.contains("דברי הביאור שלי"));
        assert_eq!(serde_json::to_value(mine_docs(d, args(json!({}))).unwrap()).unwrap()[0]["words"], 5, "the user's own words only");
        // opened, it is whole again, and saved as it is nothing changes
        let again = body(d, id);
        assert_eq!(on(&again, "d1"), on(&v, "d1"));
        assert_eq!(on(&again, "d1"), "הספר שיש ");
        assert_eq!(plain_of(&again), plain_of(&v));
        assert_eq!(again["doc"]["content"][0]["content"][2], v["doc"]["content"][0]["content"][2]);
        assert_eq!(again["doc"]["content"][0]["content"][1]["attrs"]["id"], "b7");
        put(d, id, &again);
        assert_eq!(raw(d, id), kept);
        // its versions and its backups hold no more than that, and come back whole
        let mut other = again.clone();
        other["doc"]["content"][1]["content"][0]["content"][0]["content"][0]["text"] = json!("ביאור אחר");
        run(mine_doc_put, d, &json!({"id": id, "body": other.to_string(), "version": "שלי"})).unwrap();
        let vers = serde_json::to_value(mine_doc_vers(d, args(json!({ "id": id }))).unwrap()).unwrap();
        let ver = mine_doc_ver(d, args(json!({"id": vers[0]["id"]}))).unwrap();
        assert!(ver.contains("שורה שלישית") && ver.contains("ביאור אחר"));
        let all = serde_json::to_value(mine_docs_all(d, args(json!({}))).unwrap()).unwrap();
        assert!(!all.to_string().contains("שלישית"));
        let two = tempfile::tempdir().unwrap();
        pack(two.path(), &LINES);
        mine_docs_import(two.path(), args(json!({ "rows": all }))).unwrap();
        assert_eq!(on(&body(two.path(), 1), "d1"), "הספר שיש ");
    }

    #[test]
    fn a_book_that_changed_or_is_not_there_loses_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let (id, _) = written(d, &LINES);
        // a line more before it, and a word more in it
        let mut lines = LINES.to_vec();
        lines[2] = "שורה ראשונה מאוד של הספר שיש בה מילים";
        lines.insert(2, "שורה חדשה לגמרי");
        pack(d, &lines);
        let v = body(d, id);
        assert_eq!(on(&v, "d1").trim(), "הספר שיש");
        assert!(kids(&v["doc"]["content"][0]["content"][3]).iter().any(|n| attr(n, "aid") == "a1"), "the note went with its line");
        // the words are gone from the book: the note stays and says so
        lines[3] = "דברים שונים לחלוטין";
        pack(d, &lines);
        let v = body(d, id);
        assert_eq!(on(&v, "d1"), "");
        let c = v["doc"]["content"][1].to_string();
        assert!(c.contains("המקום לא נמצא") && c.contains("הספר שיש") && c.contains("דברי הביאור שלי"), "{c}");
        // no book: the few words, and a save then keeps the places
        let before = raw(d, id);
        let p = crate::packget::dir(d).join("o.okpack");
        crate::okpack::rest();
        std::fs::rename(&p, d.join("away")).unwrap();
        let mut v = body(d, id);
        assert!(away(&v) && on(&v, "d1").contains("הספר שיש") && !v.to_string().contains("ראשונה"));
        v["doc"]["content"][1]["content"][0]["content"][0]["content"][0]["text"] = json!("ביאור שנכתב בלי הספר");
        put(d, id, &v);
        assert!(mine_doc_publish(d, args(json!({ "id": id }))).is_err());
        let (a, b): (Value, Value) = (serde_json::from_str(&before).unwrap(), serde_json::from_str(&raw(d, id)).unwrap());
        assert_eq!(streams(&a)[0], streams(&b)[0]);
        std::fs::rename(d.join("away"), &p).unwrap();
        pack(d, &LINES);
        let v = body(d, id);
        assert_eq!(on(&v, "d1"), "הספר שיש ");
        assert!(v.to_string().contains("ביאור שנכתב בלי הספר"));
    }

    #[test]
    fn its_file_holds_the_users_own_and_opens_whole_beside_the_book() {
        use super::super::docfile::{mine_file_open, mine_file_save, mine_file_sync};
        let (one, two, usb) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let (id, v) = written(one.path(), &LINES);
        let path = usb.path().join("א.eshkolot").to_string_lossy().into_owned();
        mine_file_save(one.path(), args(json!({"id": id, "path": path}))).unwrap();
        let text = |p: &str| {
            let mut z = zip::ZipArchive::new(std::fs::File::open(p).unwrap()).unwrap();
            let mut s = String::new();
            std::io::Read::read_to_string(&mut z.by_name("text.json").unwrap(), &mut s).unwrap();
            s
        };
        assert_eq!(text(&path), raw(one.path(), id));
        assert!(!text(&path).contains("שלישית"));
        // at a computer that has the book: whole, and nothing of the book is kept there either
        pack(two.path(), &LINES);
        let o = mine_file_open(two.path(), args(json!({ "path": path }))).unwrap();
        assert_eq!(plain_of(&body(two.path(), o.id)), plain_of(&v));
        assert_eq!(on(&body(two.path(), o.id), "d1"), "הספר שיש ");
        assert_eq!(mine_file_sync(two.path(), args(json!({"id": o.id}))).unwrap().unwrap().state, "same");
        // a file that holds the book's text all the same is taken without it
        let full = usb.path().join("ב.eshkolot").to_string_lossy().into_owned();
        let mut z = zip::ZipWriter::new(std::fs::File::create(&full).unwrap());
        let o = zip::write::SimpleFileOptions::default();
        for (name, s) in [("book.json", json!({"form": 1, "kind": "book", "title": "ב", "t": 7, "mt": 8}).to_string()), ("text.json", v.to_string())] {
            z.start_file(name, o).unwrap();
            std::io::Write::write_all(&mut z, s.as_bytes()).unwrap();
        }
        z.finish().unwrap();
        let o = mine_file_open(two.path(), args(json!({ "path": full }))).unwrap();
        assert!(!raw(two.path(), o.id).contains("שלישית"));
        assert_eq!(plain_of(&body(two.path(), o.id)), plain_of(&v));
    }

    #[test]
    fn what_leaves_such_a_document_is_the_users_own_or_is_counted() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        // a book of 30,000 words: 1,501 a day
        let long: Vec<String> = (0..3_000).map(|i| format!("מילה{i} אחת{i} שתיים{i} שלוש{i} ארבע{i} חמש{i} שש{i} שבע{i} שמונה{i} תשע{i}")).collect();
        let mut lines = LINES.to_vec();
        lines.extend(long.iter().map(|l| l.as_str()));
        let (id, _) = written(d, &lines);
        let s = mine_doc_src(d, args(json!({ "id": id }))).unwrap().unwrap();
        assert!(s.over.contains("1,501 מילים ביום"), "{}", s.over);
        let out = d.join("x.docx").to_string_lossy().into_owned();
        let e = mine_doc_docx(d, args(json!({"id": id, "path": out}))).unwrap_err().to_string();
        assert!(e.contains("1,501"), "{e}");
        assert!(!Path::new(&out).exists());
        mine_doc_docx(d, args(json!({"id": id, "path": out, "bare": true}))).unwrap();
        let v: Value = serde_json::from_str(&mine_doc_bare(d, args(json!({ "id": id }))).unwrap()).unwrap();
        let p = plain_of(&v);
        assert!(p.contains("סימן א") && p.contains("הספר שיש") && p.contains("הערה שלי") && !p.contains("ראשונה") && !p.contains("שלוש7"), "{p}");
        // in the library: the notes beside the book itself, and no second copy of it
        let made = mine_doc_publish(d, args(json!({ "id": id }))).unwrap();
        assert_eq!((made.on.as_str(), made.texts.len()), ("x/ספר מוגבל.txt", 2));
        let read = |f: &str| std::fs::read_to_string(crate::added::dir(d).join(f)).unwrap();
        let c = read(&made.texts[0].file);
        assert!(c.contains("<h2>סימן א</h2>\n<b>הספר שיש.</b> דברי הביאור שלי"), "{c}");
        assert!(read(&made.texts[1].file).contains("<b>שנייה ועוד דברים אחרים.</b> הערה שלי"), "{}", read(&made.texts[1].file));
        assert!(!c.contains("שלוש7") && !c.contains("ראשונה"));
    }
}

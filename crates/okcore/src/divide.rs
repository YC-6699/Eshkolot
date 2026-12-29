//! A book whose unit is one long line — a siman of the Tur, up to 28,000 letters — divided into paragraphs at the marks
//! its own source put inside it, and the links on it brought from the whole siman to the very paragraph (the owner's
//! request, Dec 29 2026: "תסדר אותו באופן נוח ומופתי, מדובר בספר יסוד… שהמפרשים שלו מקושרים אליו באופן מדוייק").
//!
//! It is a kind of correction (`fixes.rs`), and a rule: it is worked out anew at every build, so a book that changes at
//! its source is divided as it is then. `{work, note, divide: {mark, commentaries: {"<work id>": ["Beit Yosef", …]}}}`:
//!
//! - `mark`: a new paragraph begins at every tag that has this in it (`<b data-otzaria-tur-seif="true">[סעיף ג]</b>`),
//!   with the commentaries' marks that stand before it. A paragraph still longer than `LONG` letters goes on in a new one
//!   at the end of a sentence near its middle. Not a letter of the text is changed, added or left out.
//! - `commentaries`: the books on it, and by what names their passages are marked in its text
//!   (`<i data-commentator="Bach" data-order="3.1"></i>`: here is the third passage of that siman). Every passage of
//!   theirs is linked to one paragraph of ITS siman: where the source's own link says at which letter it stands, else
//!   where its mark is; else where its mark is in another of these books, the passage that that one is on (דרכי משה,
//!   marked in the בית יוסף, whose marks are counted anew at each of his passages: so they are taken by their order, and
//!   only in a siman that has exactly as many of them as passages with no place yet); else where its opening words are
//!   (`glosslinks`), between the passages before and after it; else, still between those, where the text and what the
//!   other books say on it share the most of its words, the passages in their order (`alike`: measured on דרכי משה's
//!   passages whose place is known, half of them on the very paragraph and three of four there or beside it). A link to another siman (the source has some) is put right, and a passage with no
//!   link gets one.
//!
//! The books are divided alike by headings: a part (`<h2>`), a siman (`<h3>`), and in the commentaries a passage's number
//! (`<h4>סעיף קטן ג</h4>`; `סעיף ג` where they go by the paragraphs of the text itself, and the source's link then says
//! which). Everything else that counts the book's lines follows it (`okpack::rewrite_book`): what counts letters too is
//! put on the right paragraph, the rest on the first one of what was its line.

use crate::glosslinks::{opening_places, Paras};
use crate::hebnum::gem;
use crate::okpack::{heading_level, plain};
use anyhow::{anyhow, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

/// A paragraph longer than this (letters) is divided once more, at the end of a sentence.
const LONG: usize = 1200;
/// And no piece of it is shorter than this.
const LEAST: usize = 300;
/// A mark after fewer letters than this begins no new paragraph.
const FEW: usize = 20;

#[derive(Deserialize, Clone, Debug)]
pub struct Divide {
    pub mark: String,
    #[serde(default)]
    pub commentaries: BTreeMap<String, Vec<String>>,
}

/// Where a line is cut: the byte a piece begins at, and the letters of the line's text (its tags left out) before it.
type Cut = (usize, usize);

/// The tags of a line and the text between them: (from, to, is it a tag).
fn tokens(l: &str) -> Vec<(usize, usize, bool)> {
    let mut out = vec![];
    let mut at = 0;
    while at < l.len() {
        let tag = l.as_bytes()[at] == b'<';
        let end = if tag { l[at..].find('>').map(|e| at + e + 1) } else { l[at..].find('<').map(|e| at + e) };
        let end = end.unwrap_or(l.len());
        out.push((at, end, tag));
        at = end;
    }
    out
}

const PLACE: &str = "<i data-commentator=";

/// Where the paragraph of a mark at byte `m` begins: before the commentaries' marks that stand right before it, but one
/// that is written close to the end of a word belongs to that word.
fn before_places(l: &str, m: usize) -> usize {
    let mut best = m;
    let mut at = m;
    loop {
        let t = l[..at].trim_end();
        if t.len() < at {
            // a space here: whatever stands after it may begin the paragraph
            best = at;
        }
        let Some(s) = t.strip_suffix("</i>").and_then(|b| b.rfind(PLACE)).filter(|&s| l[s..t.len()].matches('<').count() == 2) else {
            return if t.is_empty() { 0 } else { best };
        };
        at = s;
    }
}

/// The cuts of one line, the first of them its beginning.
fn cuts(l: &str, mark: &str) -> Vec<Cut> {
    let toks = tokens(l);
    // for every byte where a cut may be asked for: the letters before it, and is it inside a tag's text
    let mut out: Vec<Cut> = vec![(0, 0)];
    let (mut depth, mut round) = (0i32, 0i32);
    let mut marks: Vec<usize> = vec![];
    // the ends of the sentences: after a colon or a full stop and a space, not in brackets
    let mut stops: Vec<usize> = vec![];
    for &(s, e, tag) in &toks {
        let t = &l[s..e];
        if tag {
            if t.starts_with("</") {
                depth -= 1;
            } else if !t.starts_with("<br") && !t.ends_with("/>") {
                if depth == 0 && t.contains(mark) {
                    marks.push(before_places(l, s));
                }
                depth += 1;
            }
            continue;
        }
        let mut end = false;
        for (i, c) in t.char_indices() {
            if end && c.is_whitespace() && depth == 0 && round <= 0 {
                stops.push(s + i);
            }
            match c {
                '(' | '[' => round += 1,
                ')' | ']' => round -= 1,
                _ => {}
            }
            end = matches!(c, ':' | '.');
        }
    }
    let letters = |a: usize, b: usize| -> usize { toks.iter().filter(|t| !t.2 && t.1 > a && t.0 < b).map(|t| l[t.0.max(a)..t.1.min(b)].chars().count()).sum() };
    let few = |a: usize, b: usize| -> bool { toks.iter().filter(|t| !t.2 && t.1 > a && t.0 < b).map(|t| l[t.0.max(a)..t.1.min(b)].chars().filter(|c| ('א'..='ת').contains(c)).count()).sum::<usize>() < FEW };
    let mut at = vec![0usize];
    for m in marks {
        if m > *at.last().unwrap() && !few(*at.last().unwrap(), m) && !few(m, l.len()) {
            at.push(m);
        }
    }
    at.push(l.len());
    // what is still long: halved at the end of a sentence
    let mut k = 0;
    while k + 1 < at.len() {
        let (a, b) = (at[k], at[k + 1]);
        let n = letters(a, b);
        let mid = (n > LONG).then(|| stops.iter().filter(|&&s| s > a && s < b).map(|&s| (letters(a, s), s)).filter(|x| x.0 >= LEAST && n - x.0 >= LEAST).min_by_key(|x| (x.0 * 2).abs_diff(n))).flatten();
        match mid {
            Some((_, s)) => at.insert(k + 1, s),
            None => k += 1,
        }
    }
    let mut from = 0;
    let mut sum = 0;
    for &a in &at[1..at.len() - 1] {
        // the spaces at the cut go
        let a = a + (l[a..].len() - l[a..].trim_start().len());
        sum += letters(from, a);
        out.push((a, sum));
        from = a;
    }
    out
}

/// The names of a siman: its part's and its own.
type Unit = (String, String);
/// A part's or a siman's name for comparing.
fn name(h: &str) -> String {
    crate::hebnum::norm(&plain(h))
}
/// Of each line: its siman, and the number of the passage (0: none).
fn units(lines: &[String]) -> Vec<(Unit, u32)> {
    let mut at = (Unit::default(), 0);
    lines
        .iter()
        .map(|l| {
            match heading_level(l) {
                2 => at = ((name(l), String::new()), 0),
                3 => at = ((at.0 .0.clone(), name(l)), 0),
                4 => at.1 = plain(l).split_whitespace().last().and_then(gem).unwrap_or(0),
                _ => {}
            }
            at.clone()
        })
        .collect()
}

/// The commentaries' marks of a line: (name, passage), in their order.
fn places_in(l: &str) -> Vec<(&str, u32)> {
    let mut out = vec![];
    for p in l.split(PLACE).skip(1) {
        let mut q = p.split('"');
        let (Some(who), Some(n)) = (q.nth(1), p.split("data-order=\"").nth(1).and_then(|o| o.split(['.', '"']).next()).and_then(|o| o.parse().ok())) else { continue };
        out.push((who, n));
    }
    out
}

/// How the place of a passage was found.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum By {
    Letter,
    Mark,
    Through,
    Words,
    Between,
    Alike,
    Near,
}
const HOW: [(By, &str); 7] = [(By::Letter, "letter"), (By::Mark, "mark"), (By::Through, "through"), (By::Words, "words"), (By::Between, "between"), (By::Alike, "alike"), (By::Near, "near")];

/// One passage of a commentary: its line, and the paragraphs of the text it stands on.
struct Passage {
    line: usize,
    on: Vec<usize>,
    by: Option<By>,
    /// the link of the source to its siman: the paragraphs of the line that one names, and what it says besides
    of: Option<(usize, usize)>,
    extra: Value,
}

struct Text {
    lines: Vec<String>,
    /// each siman's paragraphs, from – to
    simanim: HashMap<Unit, (usize, usize)>,
    /// (siman, name of a commentary, passage) → the first paragraph its mark is in
    marks: HashMap<(Unit, String, u32), usize>,
}

impl Text {
    fn new(lines: Vec<String>) -> Text {
        let units = units(&lines);
        let mut simanim: HashMap<Unit, (usize, usize)> = HashMap::new();
        let mut marks = HashMap::new();
        for (i, l) in lines.iter().enumerate() {
            let u = &units[i].0;
            if heading_level(l) > 0 || u.1.is_empty() {
                continue;
            }
            simanim.entry(u.clone()).or_insert((i, i + 1)).1 = i + 1;
            for (who, n) in places_in(l) {
                marks.entry((u.clone(), who.to_string(), n)).or_insert(i);
            }
        }
        Text { lines, simanim, marks }
    }
}

/// Divides the book of `work` in the pack, in place, and puts its commentaries' links on its paragraphs. None: no such
/// book. The answer tells what was done: the paragraphs made, and for each commentary how its passages were placed.
/// Call `refresh_books_hash` after the last one.
pub fn divide_book(pack: &Path, work: &str, d: &Divide) -> Result<Option<Value>> {
    let p = pack.to_string_lossy().to_string();
    let Some((id, _)) = crate::okpack::book_by_work(&p, work)? else { return Ok(None) };
    let old = crate::okpack::book_lines(&p, id)?;
    let old_units = units(&old);
    // the links of the commentaries as they are before the book is divided
    type Rows = Vec<Value>;
    let mut books: Vec<(String, i64, Vec<String>, Rows, Vec<String>)> = vec![];
    let mut missing = vec![];
    {
        let conn = Connection::open(pack)?;
        for (w, names) in &d.commentaries {
            let Some((cid, _)) = crate::okpack::book_by_work(&p, w)? else {
                missing.push(w.clone());
                continue;
            };
            let data: Option<Vec<u8>> = conn.query_row("SELECT p.data FROM link_pair p JOIN link_kind k ON k.id = p.kind WHERE p.from_book = ?1 AND p.to_book = ?2 AND k.name = 'commentary'", params![id, cid], |r| r.get(0)).optional()?;
            let rows = match data {
                Some(z) => crate::okpack::unzip_json(&z)?.as_array().cloned().unwrap_or_default(),
                None => vec![],
            };
            books.push((w.clone(), cid, crate::okpack::book_lines(&p, cid)?, rows, names.clone()));
        }
    }
    let mut new: Vec<String> = vec![];
    let mut map = vec![];
    let mut changed = HashSet::new();
    let mut pieces: HashMap<usize, Vec<(usize, usize)>> = HashMap::new();
    for (i, l) in old.iter().enumerate() {
        map.push(Some(new.len()));
        let c = if heading_level(l) > 0 { vec![(0, 0)] } else { cuts(l, &d.mark) };
        if c.len() == 1 {
            new.push(l.clone());
            continue;
        }
        for (k, &(a, letters)) in c.iter().enumerate() {
            pieces.entry(i).or_default().push((letters, new.len()));
            changed.insert(new.len());
            let b = c.get(k + 1).map_or(l.len(), |x| x.0);
            new.push(l[a..b].trim_end().to_string());
        }
    }
    let made = new.len() - old.len();
    let text = Text::new(new.clone());
    // (a commentary that others are marked in comes before them)
    let mut done: Vec<(i64, Vec<String>, HashMap<usize, usize>)> = vec![];
    let mut told = serde_json::Map::new();
    let mut out: Vec<(i64, Vec<Value>)> = vec![];
    let order: Vec<usize> = {
        let marked = |k: usize| books.iter().enumerate().filter(|(j, b)| *j != k && books[k].2.iter().any(|l| places_in(l).iter().any(|x| b.4.iter().any(|n| n == x.0)))).count();
        let mut v: Vec<usize> = (0..books.len()).collect();
        v.sort_by_key(|&k| std::cmp::Reverse(marked(k)));
        v
    };
    for k in order {
        let (w, cid, lines, rows, names) = &books[k];
        let at = |line: usize, off: Option<usize>| -> usize {
            let first = map[line].unwrap_or(0);
            match (pieces.get(&line), off) {
                (Some(ps), Some(o)) => ps.iter().take_while(|x| x.0 <= o).last().map_or(first, |x| x.1),
                _ => first,
            }
        };
        let cu = units(lines);
        // the source's links by the commentary's line; one to another siman is no link
        let mut links: HashMap<usize, &Value> = HashMap::new();
        let mut wrong = 0;
        for r in rows {
            let (Some(f), Some(t)) = (r[0].as_u64().map(|x| x as usize), r[2].as_u64().map(|x| x as usize)) else { continue };
            if f >= old.len() || t >= lines.len() {
                continue;
            }
            if old_units[f].0 != cu[t].0 {
                wrong += 1;
            } else {
                links.entry(t).or_insert(r);
            }
        }
        // the marks of this commentary in the others, and the paragraph those passages stand on
        let mut through: HashMap<Unit, Vec<usize>> = HashMap::new();
        // the words said on each paragraph, in it and by the others
        let mut said: Vec<HashSet<String>> = text.lines.iter().map(|l| if heading_level(l) > 0 { HashSet::new() } else { words(l) }).collect();
        for (oid, olines, placed) in &done {
            debug_assert_ne!(oid, cid);
            let ou = units(olines);
            for (i, l) in olines.iter().enumerate() {
                let Some(&para) = placed.get(&i) else { continue };
                said[para].extend(words(l));
                let n = places_in(l).iter().filter(|x| names.iter().any(|y| y == x.0)).count();
                if n > 0 {
                    through.entry(ou[i].0.clone()).or_default().extend(std::iter::repeat_n(para, n));
                }
            }
        }
        let said = Said::new(said);
        // the passages of each siman, in their order
        let mut by_siman: Vec<(Unit, Vec<Passage>)> = vec![];
        let mut lone = 0;
        for (i, l) in lines.iter().enumerate() {
            if heading_level(l) > 0 || plain(l).trim().is_empty() || cu[i].1 == 0 {
                continue;
            }
            let (u, n) = &cu[i];
            if !text.simanim.contains_key(u) {
                lone += 1;
                continue;
            }
            let mut x = Passage { line: i, on: vec![], by: None, of: None, extra: json!(0) };
            if let Some(r) = links.get(&i) {
                let f = r[0].as_u64().unwrap_or(0) as usize;
                let letters: Vec<(usize, &Value)> = r[4]["a"].as_array().into_iter().flatten().filter(|a| a[0] == json!(0)).filter_map(|a| Some((a[1].as_u64()? as usize, a))).collect();
                for (o, _) in &letters {
                    let para = at(f, Some(*o));
                    if !x.on.contains(&para) {
                        x.on.push(para);
                    }
                }
                if !x.on.is_empty() {
                    x.by = Some(By::Letter);
                }
                x.of = Some((at(f, None), map.get(f + 1).copied().flatten().unwrap_or(text.lines.len())));
                x.extra = r[4].clone();
                if let Some(e) = x.extra.as_object_mut() {
                    e.remove("a");
                }
            }
            if x.by.is_none() {
                if let Some(&para) = names.iter().filter_map(|who| text.marks.get(&(u.clone(), who.clone(), *n))).min() {
                    (x.on, x.by) = (vec![para], Some(By::Mark));
                }
            }
            match by_siman.last_mut() {
                Some((v, ps)) if v == u => ps.push(x),
                _ => by_siman.push((u.clone(), vec![x])),
            }
        }
        for (u, ps) in &mut by_siman {
            let (from, to) = text.simanim[u];
            let lone: Vec<usize> = (0..ps.len()).filter(|&i| ps[i].by.is_none()).collect();
            if let Some(t) = through.get(u).filter(|t| t.len() == lone.len()) {
                for (&i, &para) in lone.iter().zip(t) {
                    (ps[i].on, ps[i].by) = (vec![para], Some(By::Through));
                }
            }
            place_rest(&text, &said, lines, &cu, ps, from, to);
        }
        let mut how: HashMap<By, usize> = HashMap::new();
        let mut placed: HashMap<usize, usize> = HashMap::new();
        let mut rows_out: Vec<Value> = vec![];
        let mut added = 0;
        for x in by_siman.iter().flat_map(|s| &s.1) {
            *how.entry(x.by.unwrap_or(By::Near)).or_default() += 1;
            added += usize::from(x.of.is_none());
            if let Some(&f) = x.on.first() {
                placed.insert(x.line, f);
            }
            for (j, &para) in x.on.iter().enumerate() {
                rows_out.push(json!([para, null, x.line, null, if j == 0 { x.extra.clone() } else { json!(0) }]));
            }
        }
        rows_out.sort_by_key(|r| (r[0].as_u64(), r[2].as_u64()));
        let mut t = serde_json::Map::new();
        t.insert("links".into(), json!(rows_out.len()));
        t.insert("other_siman".into(), json!(wrong));
        t.insert("new".into(), json!(added));
        t.insert("no_siman".into(), json!(lone));
        for (b, n) in HOW {
            t.insert(n.into(), json!(how.get(&b).copied().unwrap_or(0)));
        }
        told.insert(w.clone(), Value::Object(t));
        out.push((*cid, rows_out));
        done.push((*cid, lines.clone(), placed));
    }
    crate::okpack::rewrite_book(pack, work, |_, _| Ok(Some(crate::fixes::Applied { lines: new, map: map.clone(), changed: changed.clone(), pieces: pieces.clone() })))?;
    let conn = Connection::open(pack)?;
    let kind: i64 = conn.query_row("SELECT id FROM link_kind WHERE name = 'commentary'", [], |r| r.get(0)).optional()?.ok_or_else(|| anyhow!("the pack has no commentary links"))?;
    let tx = conn.unchecked_transaction()?;
    for (cid, rows) in out {
        let (n, hash, data) = crate::okpack::zip_links(&Value::Array(rows))?;
        tx.execute("INSERT OR REPLACE INTO link_pair (from_book, to_book, kind, n, hash, data) VALUES (?1, ?2, ?3, ?4, ?5, ?6)", params![id, cid, kind, n, hash, data])?;
    }
    tx.commit()?;
    crate::okpack::forget(pack);
    Ok(Some(json!({ "paragraphs": made, "commentaries": told, "missing": missing })))
}

/// The words of a line, without its tags and marks: Hebrew ones of two letters and more.
fn words(l: &str) -> HashSet<String> {
    plain(l).split(|c: char| !(('א'..='ת').contains(&c) || c == '"' || c == '\'')).map(|w| w.trim_matches(['"', '\''])).filter(|w| w.chars().count() > 1).map(str::to_string).collect()
}

/// What is said on each paragraph, and in how many paragraphs each word is.
struct Said {
    on: Vec<HashSet<String>>,
    all: HashMap<String, usize>,
}

impl Said {
    fn new(on: Vec<HashSet<String>>) -> Said {
        let mut all: HashMap<String, usize> = HashMap::new();
        for w in on.iter().flatten() {
            *all.entry(w.clone()).or_default() += 1;
        }
        Said { on, all }
    }
    /// How much of these words is said there: a rare word counts more, and a paragraph with much said on it less.
    fn alike(&self, ws: &HashSet<String>, para: usize) -> f64 {
        let n = self.on.len() as f64;
        let sum: f64 = ws.iter().filter(|w| self.on[para].contains(*w)).map(|w| (n / (1 + self.all[w]) as f64).ln().max(0.0)).sum();
        sum / ((5 + self.on[para].len()) as f64).powf(0.4)
    }
}

/// The passages of one siman that nothing placed yet: by their opening words, between those before and after them, and
/// what is left by what is said there.
fn place_rest(text: &Text, said: &Said, lines: &[String], cu: &[(Unit, u32)], ps: &mut [Passage], from: usize, to: usize) {
    if ps.iter().all(|x| x.by.is_some()) {
        return;
    }
    // where passage k may stand: from the one before it to the one after it, and inside the line its link names where
    // the numbers go by the text's own paragraphs
    let room = |ps: &[Passage], k: usize| -> (usize, usize) {
        let first = |x: &Passage| x.on.first().copied();
        let (a, b) = (ps[..k].iter().rev().find_map(first).unwrap_or(from), ps[k + 1..].iter().find_map(first).unwrap_or(to - 1));
        match ps[k].of.filter(|o| (o.0, o.1) != (from, to) && !by_number(lines, cu, ps[k].line)) {
            Some((s, e)) => (s, e.min(to) - 1),
            None if a > b => (from, to - 1),
            None => (a, b),
        }
    };
    let paras = Paras::new(&text.lines[from..to]);
    for k in 0..ps.len() {
        if ps[k].by.is_some() {
            continue;
        }
        let (a, b) = room(ps, k);
        let x = &mut ps[k];
        if a == b {
            (x.on, x.by) = (vec![a], Some(By::Between));
        } else if let Some(i) = opening_places(&lines[x.line], &paras).into_iter().map(|i| from + i).find(|i| (a..=b).contains(i)) {
            (x.on, x.by) = (vec![i], Some(By::Words));
        }
    }
    let mut k = 0;
    while k < ps.len() {
        if ps[k].by.is_some() {
            k += 1;
            continue;
        }
        // the passages one after another with the same room, each no earlier than the one before it
        let (a, b) = room(ps, k);
        let end = (k + 1..ps.len()).find(|&j| ps[j].by.is_some() || room(ps, j) != (a, b)).unwrap_or(ps.len());
        let score: Vec<Vec<f64>> = ps[k..end].iter().map(|x| words(&lines[x.line])).map(|ws| (a..=b).map(|p| said.alike(&ws, p)).collect()).collect();
        let mut best = vec![0.0; b - a + 1];
        let mut back: Vec<Vec<usize>> = vec![];
        for s in &score {
            let mut top = 0;
            let mut from_here = vec![];
            let mut now = vec![];
            for (j, x) in s.iter().enumerate() {
                if best[j] > best[top] {
                    top = j;
                }
                now.push(best[top] + x);
                from_here.push(top);
            }
            best = now;
            back.push(from_here);
        }
        let mut j = (0..best.len()).fold(0, |t, j| if best[j] > best[t] { j } else { t });
        for i in (k..end).rev() {
            (ps[i].on, ps[i].by) = (vec![a + j], Some(if score[i - k][j] > 0.0 { By::Alike } else { By::Near }));
            j = back[i - k][j];
        }
        k = end;
    }
}

/// Is this passage one of a commentary's own count (סעיף קטן ג), and not the third paragraph of the text (סעיף ג)?
fn by_number(lines: &[String], cu: &[(Unit, u32)], line: usize) -> bool {
    (0..line).rev().take_while(|&i| cu[i].0 == cu[line].0).find(|&i| heading_level(&lines[i]) == 4).is_some_and(|i| plain(&lines[i]).contains("קטן"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pieces(l: &str) -> Vec<&str> {
        let c = cuts(l, "data-seif");
        (0..c.len()).map(|k| &l[c[k].0..c.get(k + 1).map_or(l.len(), |x| x.0)]).collect()
    }

    #[test]
    fn a_line_is_cut_at_its_marks_and_never_inside_a_tag() {
        let words = "מילים רבות של הדין הראשון ועוד";
        let m = "<b data-seif=\"true\">[סעיף ב]</b>";
        let i = "<i data-commentator=\"Bach\" data-order=\"2.1\"></i>";
        // the commentators' marks before a paragraph go with it; one close to the word before it stays with that word
        assert_eq!(pieces(&format!("{words}: {i}{m} {words}")), [format!("{words}: "), format!("{i}{m} {words}")]);
        assert_eq!(pieces(&format!("{words}{i} {m} {words}")), [format!("{words}{i} "), format!("{m} {words}")]);
        // too little before it, or after it, is no paragraph; nor is a mark inside another tag
        assert_eq!(pieces(&format!("(ב) {m} {words}")).len(), 1);
        assert_eq!(pieces(&format!("{words} <small>{words} {m} {words}</small>")).len(), 1);
    }

    #[test]
    fn a_long_paragraph_goes_on_in_another_at_the_end_of_a_sentence() {
        let s = "כמה מילים של משפט אחד ארוך מאוד (כדאיתא התם: ועוד) שנגמר כאן: ";
        let l = s.repeat(30);
        let p = pieces(&l);
        assert_eq!(p.concat(), l);
        assert!(p.len() > 1 && p.iter().all(|x| x.chars().count() <= LONG + s.len() && x.starts_with("כמה")), "{p:?}");
        // with no end of a sentence it stays whole
        assert_eq!(pieces(&"מילה ועוד מילה ".repeat(200)).len(), 1);
    }

    #[test]
    fn what_no_mark_places_goes_where_its_words_are_said_in_order() {
        let text = Text::new(["<h2>א</h2>", "<h3>סימן א</h3>", "שחיטה בסכין פגומה", "בדיקת הריאה והסירכות", "מליחה והדחת הבשר"].map(String::from).to_vec());
        let said = Said::new(text.lines.iter().map(|l| words(l)).collect());
        let lines: Vec<String> = ["שיטת רבינו על הריאה", "ועוד בענין והסירכות", "ומה שכתב על הבשר"].map(String::from).to_vec();
        let cu = vec![(Unit::default(), 1), (Unit::default(), 2), (Unit::default(), 3)];
        let mut ps: Vec<Passage> = (0..3).map(|line| Passage { line, on: vec![], by: None, of: None, extra: json!(0) }).collect();
        place_rest(&text, &said, &lines, &cu, &mut ps, 2, 5);
        assert_eq!(ps.iter().map(|x| x.on[0]).collect::<Vec<_>>(), [3, 3, 4]);
    }
}

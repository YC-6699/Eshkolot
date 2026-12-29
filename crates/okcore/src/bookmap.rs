//! Which lines of a commentary (or a translation, or another edition) go with which place of its base
//! book: the reader's mapOnto (reader/src/01-core.js) and its Otzaria version, which follows Otzaria's
//! line links (reader/src/26-otzaria-links.js). The engine keeps the books it opened, parsed, so the
//! window only asks and draws.

use crate::bookparse::{Addr, Entry, Parsed};
use crate::booktext::BookIn;
use crate::contract::{lenient, Untyped};
use crate::hebnum::{daf_label, gem, heb, Val};
use anyhow::Result;
use parking_lot::Mutex;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, OnceLock};

// ---------------------------------------------------------------- the books the engine opened

/// at most this many books, and this much text (UTF-16 units), are kept (the base text must stay while the
/// commentaries are mapped onto it). A parsed book costs some 2.6 bytes a letter, so 30M letters is ~80 MB. The
/// commentaries of a chapter of the Torah (Genesis: 114 books, 118M letters) never fit anyway — each chapter's
/// lines are read again, ahead of the user, by book_lines_many (~0.5 s for all of them, below normal priority) —
/// and keeping 80M of them cost ~200 MB for nothing (the owner saw the engine at 2 GB, Dec 2026).
const KEEP: usize = 160;
const KEEP_SIZE: usize = 30_000_000;

static OPENED: Mutex<Vec<(String, Arc<Parsed>)>> = Mutex::new(Vec::new());

fn key_of(src: &crate::booktext::Src, title: &str) -> String {
    format!("{}\u{1}{title}", src.key())
}

/// Nothing was asked of the books for a while (`rest.rs`): the parsed ones are given back. The next request
/// reads and parses what it needs again.
pub(crate) fn rest() {
    let old = std::mem::take(&mut *OPENED.lock());
    drop(old);
}

/// whether the parsed book of this file is kept (the tests)
#[cfg(test)]
pub(crate) fn keeps(path: &str) -> bool {
    OPENED.lock().iter().any(|(k, _)| k.split('\u{1}').next() == Some(path))
}

/// A book the reader opened (book_open): kept for mapOnto.
pub fn remember(src: &crate::booktext::Src, title: &str, p: Arc<Parsed>) {
    crate::rest::used();
    let k = key_of(src, title);
    let mut o = OPENED.lock();
    o.retain(|(x, _)| *x != k);
    o.push((k, p));
    while o.len() > KEEP || (o.len() > 1 && o.iter().map(|(_, p)| p.size).sum::<usize>() > KEEP_SIZE) {
        o.remove(0);
    }
}

/// The parsed book: the one the reader opened last, or read and parsed now.
fn book(data_dir: &Path, a: &BookIn) -> Result<Arc<Parsed>> {
    let src = a.src.src()?;
    book_of(data_dir, &src, a.title())
}
/// The same, by the book's source itself.
pub(crate) fn book_of(data_dir: &Path, src: &crate::booktext::Src, title: &str) -> Result<Arc<Parsed>> {
    let k = key_of(src, title);
    crate::rest::used();
    {
        // the one used last goes to the end: the base text, used for every commentary, is never the first thrown away
        let mut o = OPENED.lock();
        if let Some(i) = o.iter().position(|(x, _)| *x == k) {
            let it = o.remove(i);
            let p = it.1.clone();
            o.push(it);
            return Ok(p);
        }
    }
    let bt = crate::booktext::get(data_dir, src)?;
    let p = Arc::new(crate::bookparse::parse_book(&bt.text, title));
    remember(src, title, p.clone());
    Ok(p)
}

// ---------------------------------------------------------------- the reader's small helpers

fn val_str(v: &Val) -> String {
    match v {
        Val::N(n) => n.to_string(),
        Val::S(s) => s.clone(),
    }
}
fn join(a: &[Val]) -> String {
    a.iter().map(val_str).collect::<Vec<_>>().join(".")
}
fn addr(e: &Entry) -> Option<&[Val]> {
    match &e.addr {
        Addr::List(v) => Some(v),
        _ => None,
    }
}
fn ord_str(o: Option<i64>) -> String {
    o.map(|x| x.to_string()).unwrap_or_else(|| "undefined".into())
}
/// lineKey: "chapter.verse#n" of a line, or nothing
fn line_key(b: &Parsed, e: &Entry) -> Option<String> {
    let a = addr(e)?;
    if e.h.is_some() || a.len() < b.depth() || b.depth() == 0 {
        return None;
    }
    Some(format!("{}#{}", join(&a[..b.depth()]), ord_str(e.ord)))
}
fn unit_label(kind: Option<&str>, v: &Val) -> String {
    match (kind, v) {
        (Some("daf"), Val::N(n)) => daf_label(*n),
        (Some("name"), _) | (_, Val::S(_)) => val_str(v),
        (_, Val::N(n)) => heb(*n),
    }
}
fn ud(b: &Parsed) -> usize {
    if b.ud == 0 {
        1
    } else {
        b.ud
    }
}
fn is_n(v: Option<&Val>, n: i64) -> bool {
    matches!(v, Some(Val::N(x)) if *x == n)
}

/// One block of lines of the commentary on one place of the base text.
struct Block {
    key: String,
    label: String,
    idx: Vec<usize>,
    v1: Option<i64>,
}

/// unit value of the base text → its blocks, in the order they were met
#[derive(Default)]
struct Res {
    order: Vec<String>,
    by: HashMap<String, Vec<Block>>,
}
impl Res {
    fn arr(&mut self, uv: &str) -> &mut Vec<Block> {
        if !self.by.contains_key(uv) {
            self.order.push(uv.to_string());
        }
        self.by.entry(uv.to_string()).or_default()
    }
    fn to_json(&self) -> Value {
        json!(self.order.iter().map(|uv| json!([uv, self.by[uv].iter().map(|b| json!([b.key, b.label, b.idx, b.v1])).collect::<Vec<_>>()])).collect::<Vec<_>>())
    }
}

// ---------------------------------------------------------------- mapOnto

/// The reader's mapOnto: by the addresses of the lines.
fn by_addresses(c: &Parsed, b: &Parsed, role: &str) -> Res {
    let mut res = Res::default();
    let (db, dc) = (b.depth(), c.depth());
    let align = (role == "version" || role == "trans") && dc == db;
    // the last block: its unit and its place there
    let mut last: Option<(String, usize)> = None;
    if db == 0 {
        return res;
    }
    for (i, e) in c.e.iter().enumerate() {
        if e.h.is_some() {
            last = None;
            continue;
        }
        let Some(a) = addr(e) else { continue };
        if a.is_empty() {
            continue;
        }
        let (key, label);
        if align {
            if a.len() < db {
                continue;
            }
            key = format!("{}#{}", join(&a[..db]), ord_str(e.ord));
            label = e.ord.map(heb).unwrap_or_else(|| "undefined".into());
        } else if dc > db && a.len() > db {
            key = format!("{}#{}", join(&a[..db]), val_str(&a[db]));
            let mut l = unit_label(c.dom[c.addr_levels[db]], &a[db]);
            if let Some(r) = e.rend.filter(|&r| r != 0) {
                if a.len() == db + 1 {
                    l.push('-');
                    l.push_str(&heb(r).replace(['\'', '"'], ""));
                }
            }
            label = l;
        } else {
            key = join(&a[..db.min(a.len())]);
            label = String::new();
        }
        if a.len() < ud(b) {
            continue;
        }
        let uv = join(&a[..ud(b)]);
        let arr = res.arr(&uv);
        if let Some((luv, li)) = &last {
            if *luv == uv && *li + 1 == arr.len() && arr[*li].key == key {
                arr[*li].idx.push(i);
                continue;
            }
        }
        let v1 = if !align && a.len() == db + 1 { e.rend.filter(|&r| r != 0) } else { None };
        arr.push(Block { key, label, idx: vec![i], v1 });
        last = Some((uv, arr.len() - 1));
    }
    res
}

// ---------------------------------------------------------------- by Otzaria's line links

fn js_s() -> &'static str {
    r"[[\s\x{FEFF}]--\x{85}]"
}
fn daf_he() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(&format!(r"{s}([א-ת]{{1,3}})([.:])(?:{s}|,|$)", s = js_s())).unwrap())
}
fn place_he() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(&format!(r"{s}([א-ת]{{1,4}})([.:])?,{s}*([א-ת]{{1,4}}){s}*$", s = js_s())).unwrap())
}

/// rawToIdx: line of the file → entry (the last entry of that line)
fn raw_to_idx(b: &Parsed) -> HashMap<i64, usize> {
    b.e.iter().enumerate().map(|(i, e)| (e.raw as i64, i)).collect()
}

/// otzIsTitleLine: a short "פרק …" / "הדרן …" line
fn is_title_line(e: &Entry) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    let re = R.get_or_init(|| Regex::new(&format!(r"(?:^|{s})(?:פרק|הדרן){s}", s = js_s())).unwrap());
    let p = crate::hebnum::plain_of_html(&e.html);
    let t = crate::hebnum::js_trim(&p);
    t.encode_utf16().count() < 40 && re.is_match(t)
}

struct Target<'a> {
    b: &'a Parsed,
    r2i: HashMap<i64, usize>,
    he_cache: HashMap<String, Option<usize>>,
}

impl<'a> Target<'a> {
    /// otzHeIdx: the line a heRef such as "ביצה ב., א" or "בראשית א, ג" points to
    fn he_idx(&mut self, he: &str) -> Option<usize> {
        if let Some(r) = self.he_cache.get(he) {
            return *r;
        }
        let r = self.he_idx0(he);
        self.he_cache.insert(he.to_string(), r);
        r
    }
    fn he_idx0(&self, he: &str) -> Option<usize> {
        let b = self.b;
        let m = place_he().captures(he)?;
        let a = gem(&m[1]).filter(|&x| x > 0)? as i64;
        let n = gem(&m[3]).filter(|&x| x > 0)? as i64;
        if b.kind0 == "daf" {
            let side = i64::from(m.get(2).map(|x| x.as_str()) == Some(":"));
            let u = b.unit_of_val(&(a * 2 + side).to_string())?;
            let un = &b.units[u];
            let mut c = 0;
            for i in un.start..un.end {
                let e = &b.e[i];
                if e.h.is_none() && line_key(b, e).is_some() && !is_title_line(e) {
                    c += 1;
                    if c == n {
                        return Some(i);
                    }
                }
            }
            None
        } else {
            b.e.iter().position(|e| e.h.is_none() && is_n(addr(e).and_then(|x| x.first()), a) && e.ord == Some(n) && line_key(b, e).is_some())
        }
    }
    /// otzValid: do the line numbers fit this edition of the base text?
    fn valid(&self, l2: &[i32], he: &[String]) -> bool {
        let b = self.b;
        let (mut ok, mut n) = (0usize, 0usize);
        let step = (l2.len() / 40).max(1);
        for j in (0..l2.len()).step_by(step) {
            n += 1;
            let Some(&i) = self.r2i.get(&(l2[j] as i64 - 1)) else { continue };
            let e = &b.e[i];
            if e.h.is_some() {
                continue;
            }
            if let Some(m) = he.get(j).and_then(|h| daf_he().captures(h)) {
                if b.kind0 == "daf" {
                    if let Addr::List(a) = &e.addr {
                        let v = gem(&m[1]).map(|g| g as i64 * 2 + i64::from(&m[2] == ":"));
                        if v.is_none() || !is_n(a.first(), v.unwrap()) {
                            continue;
                        }
                    }
                }
            }
            ok += 1;
        }
        n > 0 && ok as f64 / n as f64 >= 0.75
    }
    /// otzMode: by line numbers, by the heRefs, or not at all
    fn mode(&mut self, l2: &[i32], he: &[String]) -> Option<&'static str> {
        if self.valid(l2, he) {
            return Some("line");
        }
        let (mut ok, mut n) = (0usize, 0usize);
        let step = (he.len() / 30).max(1);
        for j in (0..he.len()).step_by(step) {
            n += 1;
            if self.he_idx(&he[j]).is_some() {
                ok += 1;
            }
        }
        (n > 0 && ok as f64 / n as f64 >= 0.7).then_some("he")
    }
    fn tgt_idx(&mut self, mode: &str, l2: i32, he: &str) -> Option<usize> {
        if mode == "line" {
            let i = *self.r2i.get(&(l2 as i64 - 1))?;
            return self.b.e[i].h.is_none().then_some(i);
        }
        self.he_idx(he)
    }
}

/// As many links of a commentary are its own (it comments on the line, or translates it): the others of the
/// pair — the references of one book to the other, wherever they stand in it — do not place its lines.
const OWN_LINKS: usize = 10;

/// The Otzaria version of mapOnto: the commentary's lines go where Otzaria's links put them.
fn by_otzaria(c: &Parsed, b: &Parsed, l: &crate::otzlinks::PairLists) -> Option<Res> {
    let (l1, l2, ty, he) = l;
    let own = ty.iter().filter(|t| **t <= 1).count() >= OWN_LINKS;
    let mut t = Target { b, r2i: raw_to_idx(b), he_cache: HashMap::new() };
    let mode = t.mode(l2, he)?;
    let cr = raw_to_idx(c);
    let mut at: HashMap<usize, (String, String)> = HashMap::new();
    for j in 0..l1.len() {
        if own && ty.get(j).is_some_and(|t| *t > 1) {
            continue;
        }
        let Some(&ci) = cr.get(&(l1[j] as i64 - 1)) else { continue };
        if c.e[ci].h.is_some() {
            continue;
        }
        let Some(bi) = t.tgt_idx(mode, l2[j], he.get(j).map(|s| s.as_str()).unwrap_or("")) else { continue };
        let be = &b.e[bi];
        let (Some(k), Some(a)) = (line_key(b, be), addr(be)) else { continue };
        at.entry(ci).or_insert_with(|| (k, join(&a[..ud(b).min(a.len())])));
    }
    if at.is_empty() {
        return None;
    }
    Some(assemble(c, &at))
}

/// The blocks of a commentary whose lines were placed (`at`: line → (base line key, unit)): every placed
/// line starts a block there, the lines after it follow it, and lines before a heading wait for the next one.
fn assemble(c: &Parsed, at: &HashMap<usize, (String, String)>) -> Res {
    let mut res = Res::default();
    let mut cur: Option<&(String, String)> = None;
    let mut last: Option<(String, usize)> = None;
    let mut pend: Vec<usize> = vec![];
    for (i, e) in c.e.iter().enumerate() {
        if let Some(h) = e.h {
            if h <= 2 {
                pend.clear();
            } else {
                pend.push(i);
            }
            cur = None;
            last = None;
            continue;
        }
        if let Some(hit) = at.get(&i) {
            cur = Some(hit);
        }
        let Some((key, uv)) = cur else { continue };
        let arr = res.arr(uv);
        if let Some((luv, li)) = &last {
            if luv == uv && *li + 1 == arr.len() && arr[*li].key == *key {
                arr[*li].idx.push(i);
                pend.clear();
                continue;
            }
        }
        let mut idx = std::mem::take(&mut pend);
        idx.push(i);
        arr.push(Block { key: key.clone(), label: String::new(), idx, v1: None });
        last = Some((uv.clone(), arr.len() - 1));
    }
    res
}

// ---------------------------------------------------------------- by the opening words (דיבור המתחיל)

/// Hebrew letters only, as words: no vowels, cantillation, quotes or punctuation.
fn words(s: &str) -> Vec<String> {
    let mut out = vec![];
    let mut w = String::new();
    for ch in s.chars() {
        if ('א'..='ת').contains(&ch) {
            w.push(ch);
        } else if matches!(ch, '"' | '\'' | '״' | '׳') || ('\u{0591}'..='\u{05C7}').contains(&ch) && ch != '\u{05BE}' {
            // inside a word: an abbreviation's quote, a vowel
        } else if !w.is_empty() {
            out.push(std::mem::take(&mut w));
        }
    }
    if !w.is_empty() {
        out.push(w);
    }
    out
}

/// A commentary line's opening words: its bold beginning, or the words before " - " / the first full stop,
/// without the usual lead-ins (ד"ה, בא"ד, גמ', מתני', שם…); at most four.
fn opening(html: &str) -> Vec<String> {
    static EMPTY: OnceLock<Regex> = OnceLock::new();
    static BOLD: OnceLock<Regex> = OnceLock::new();
    let empty = EMPTY.get_or_init(|| Regex::new(r"<(\w+)[^>]*>\s*</(\w+)>").unwrap());
    let bold = BOLD.get_or_init(|| Regex::new(r"^\s*(?:<[^>]+>\s*)*<(?:b|strong)[^>]*>([^<]*(?:<(?:i|em|span|small|big)[^>]*>[^<]*</(?:i|em|span|small|big)>[^<]*)*)</(?:b|strong)>").unwrap());
    // empty tags (Otzaria's "<b></b><i></i>") first, as often as they nest
    let mut h = html.to_string();
    while empty.is_match(&h) {
        let n = empty.replace_all(&h, "").into_owned();
        if n == h {
            break;
        }
        h = n;
    }
    let p = crate::hebnum::plain_of_html(&h);
    let head = match bold.captures(&h) {
        Some(m) if words(&m[1]).len() >= 2 => crate::hebnum::plain_of_html(&m[1]),
        _ => {
            let cut = ["-", "–", ".", ":", " וכו"].iter().filter_map(|s| p.find(s)).min().unwrap_or(p.len());
            p[..cut].to_string()
        }
    };
    const LEAD: [&str; 14] = ["דה", "בדה", "באד", "גמ", "בגמ", "גמרא", "מתני", "במתני", "משנה", "שם", "תוס", "בתוס", "רשי", "ברשי"];
    let mut w = words(&head);
    while w.first().is_some_and(|x| LEAD.contains(&x.as_str())) {
        w.remove(0);
    }
    w.truncate(4);
    w
}

/// Does `line` hold the words of `dh` one after the other (a base word may carry a one-letter prefix)?
fn holds(line: &[String], dh: &[String]) -> bool {
    let same = |b: &str, d: &str| b == d || (b.len() > d.len() && b.ends_with(d) && "והבלמשכ".contains(b.chars().next().unwrap()) && b.chars().count() == d.chars().count() + 1);
    line.windows(dh.len()).any(|w| w.iter().zip(dh).all(|(b, d)| same(b, d)))
}

/// mapOnto for a commentary divided only as its base text's units (a daf, a siman): each of its lines goes
/// to the line of the unit that holds its opening words, in order. None when under half of the lines that
/// have opening words find them (then the addresses serve, as before).
fn by_opening_words(c: &Parsed, b: &Parsed) -> Option<Res> {
    let u = ud(b);
    let mut units: HashMap<String, Vec<usize>> = HashMap::new();
    for (i, e) in b.e.iter().enumerate() {
        if e.h.is_some() || line_key(b, e).is_none() {
            continue;
        }
        if let Some(a) = addr(e).filter(|a| a.len() >= u) {
            units.entry(join(&a[..u])).or_default().push(i);
        }
    }
    let mut wcache: HashMap<usize, Vec<String>> = HashMap::new();
    let mut at: HashMap<usize, (String, String)> = HashMap::new();
    let (mut tried, mut found) = (0usize, 0usize);
    let mut pos: HashMap<String, usize> = HashMap::new();
    let mut last_uv: Option<String> = None;
    for (ci, e) in c.e.iter().enumerate() {
        if e.h.is_some() {
            continue;
        }
        let Some(a) = addr(e).filter(|a| a.len() >= u) else { continue };
        let uv = join(&a[..u]);
        let Some(lines) = units.get(&uv) else { continue };
        tried += 1;
        let dh = opening(&e.html);
        let from = *pos.get(&uv).unwrap_or(&0);
        let mut hit = None;
        'k: for k in [dh.len().min(3), 2].into_iter().filter(|&k| k >= 2 && dh.len() >= 2) {
            for j in (from..lines.len()).chain(0..from) {
                let bi = lines[j];
                let w = wcache.entry(bi).or_insert_with(|| words(&crate::hebnum::plain_of_html(&b.e[bi].html)));
                if holds(w, &dh[..k]) {
                    hit = Some(j);
                    break 'k;
                }
            }
        }
        if let Some(j) = hit {
            found += 1;
            pos.insert(uv.clone(), j);
            let be = &b.e[lines[j]];
            if let (Some(key), Some(ba)) = (line_key(b, be), addr(be)) {
                at.insert(ci, (key, join(&ba[..u.min(ba.len())])));
            }
            last_uv = Some(uv);
        } else if last_uv.as_deref() != Some(uv.as_str()) {
            // the first lines of a unit before any is found: at the unit's first line
            if let Some(key) = line_key(b, &b.e[lines[0]]) {
                at.insert(ci, (key, uv.clone()));
                last_uv = Some(uv);
            }
        }
    }
    (tried >= 3 && found * 2 >= tried).then(|| assemble(c, &at))
}

/// `book_map`: { c: commentary (a book source + title), b: base text, role, cn: [name, title], bn: [name, title],
/// otz: the Otzaria links folder (only when its links are on) } → { res: [[unit, [[key, label, idx, v1], …]], …], otz }
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "BookMapArgs"))]
pub(crate) struct MapArgs {
    /// the commentary, and the base text
    c: BookIn,
    b: BookIn,
    /// `comm` for a commentary (so it may go by its opening words)
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    role: Option<String>,
    /// each book's [name, title], for the Otzaria links
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    cn: Option<Vec<String>>,
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    bn: Option<Vec<String>>,
    /// the Otzaria links folder (only when its links are on)
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    otz: Option<String>,
}

pub(crate) fn book_map(data_dir: &Path, a: MapArgs) -> Result<Untyped> {
    map(data_dir, &a).map(Untyped)
}

fn map(data_dir: &Path, a: &MapArgs) -> Result<Value> {
    let c = book(data_dir, &a.c)?;
    let b = book(data_dir, &a.b)?;
    let role = a.role.as_deref().unwrap_or("");
    if let Some(dir) = a.otz.as_deref() {
        let cn: Vec<&str> = a.cn.iter().flatten().map(|s| s.as_str()).collect();
        let bn: Vec<&str> = a.bn.iter().flatten().map(|s| s.as_str()).collect();
        if let Some(l) = crate::otzlinks::pair_for(dir, &data_dir.join("otzlinks.sqlite"), &cn, &bn, a.c.src.own(), a.b.src.own())? {
            if let Some(r) = by_otzaria(&c, &b, &l) {
                return Ok(json!({ "res": r.to_json(), "otz": true }));
            }
        }
    }
    let r = by_addresses(&c, &b, role);
    // a commentary that the addresses put only on whole units (a daf, a siman) goes line by line by its opening words
    if role == "comm" && !r.by.is_empty() && r.by.values().flatten().all(|bl| !bl.key.contains('#')) {
        if let Some(d) = by_opening_words(&c, &b) {
            return Ok(json!({ "res": d.to_json(), "otz": false, "dh": true }));
        }
    }
    Ok(json!({ "res": r.to_json(), "otz": false }))
}

/// `book_around`: the lines of a book around one line of its text (a search's result shown with what is before and
/// after it, the search's preview), and the headings it stands under.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "BookAroundArgs"))]
pub(crate) struct AroundArgs {
    c: BookIn,
    /// the line of the book's text (a search result's `l`)
    line: u64,
    /// how many entries before and after it (2)
    #[serde(default, deserialize_with = "lenient::uint")]
    #[cfg_attr(test, ts(optional = nullable))]
    n: Option<u64>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct AroundLine {
    /// the line of the text it begins at
    raw: usize,
    /// as book_open gives it
    html: String,
    /// the line asked for
    hit: bool,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct BookAround {
    lines: Vec<AroundLine>,
    /// the headings over the line, from the book's top level down
    heads: Vec<String>,
}

pub(crate) fn book_around(data_dir: &Path, a: AroundArgs) -> Result<BookAround> {
    let c = book(data_dir, &a.c)?;
    let line = a.line as usize;
    let n = a.n.unwrap_or(2).min(20) as usize;
    if c.e.is_empty() {
        return Ok(BookAround { lines: vec![], heads: vec![] });
    }
    // the entry that holds the line: the last one beginning at it or before
    let at = c.e.iter().rposition(|e| e.raw <= line).unwrap_or(0);
    let mut heads: Vec<(u8, String)> = vec![];
    for e in &c.e[..=at] {
        if let Some(h) = e.h {
            heads.retain(|(l, _)| *l < h);
            heads.push((h, e.text.clone().unwrap_or_else(|| e.html.clone())));
        }
    }
    // lines of text around it, never past a heading
    let mut start = at;
    let mut k = 0;
    while start > 0 && k < n && c.e[start - 1].h.is_none() {
        start -= 1;
        k += 1;
    }
    let mut lines = vec![];
    let mut after = 0;
    for (i, e) in c.e.iter().enumerate().skip(start) {
        if i > at {
            if e.h.is_some() || after >= n {
                break;
            }
            after += 1;
        }
        if e.h.is_none() {
            lines.push(AroundLine { raw: e.raw, html: e.html.clone(), hit: i == at });
        }
    }
    Ok(BookAround { lines, heads: heads.into_iter().map(|(_, t)| t).collect() })
}

/// `text_locate`: where a passage stands in a book (the tool השוואת נוסחים: words chosen or pasted against a book of
/// the library, and a chapter against a book whose chapters have other names).
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "TextLocateArgs"))]
pub(crate) struct LocateArgs {
    c: BookIn,
    /// the passage's words
    text: String,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct TextLocate {
    /// the first and the last entry of the book that hold the passage; none when the book does not hold it
    from: Option<usize>,
    to: Option<usize>,
    /// how much of the passage was found there, 0–1
    part: f32,
}

pub(crate) fn text_locate(data_dir: &Path, a: LocateArgs) -> Result<TextLocate> {
    let c = book(data_dir, &a.c)?;
    let pars: Vec<Option<String>> = c.e.iter().map(|e| if e.h.is_some() { None } else { Some(crate::rsearch::plain_of(&e.html, false)) }).collect();
    Ok(match crate::synopsis::locate(&a.text, &pars) {
        Some((from, to, part)) => TextLocate { from: Some(from), to: Some(to), part },
        None => TextLocate { from: None, to: None, part: 0.0 },
    })
}

/// `book_lines`: { c: a book (source + title), idx: [entry, …] } → { n: its number of entries, lines: [[entry, the
/// entry as book_open gives it], …], biling } — only the lines a commentary says on the chapter at hand, so the
/// window need not receive the whole book to show it beside another (תצוגת טקסטים מרובים); `biling` = the book
/// keeps a source line and a translation line `<small>תרגום:</small>` (the window's mgBiling); `refs` = the references
/// written in these lines.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "BookLinesArgs"))]
pub(crate) struct LinesArgs {
    c: BookIn,
    /// the entries wanted, by their numbers in the book
    #[serde(default, deserialize_with = "lenient::uints")]
    #[cfg_attr(test, ts(optional = nullable))]
    idx: Option<Vec<u64>>,
}

pub(crate) fn book_lines(data_dir: &Path, a: LinesArgs) -> Result<Untyped> {
    lines(data_dir, &a).map(Untyped)
}

fn lines(data_dir: &Path, a: &LinesArgs) -> Result<Value> {
    let c = book(data_dir, &a.c)?;
    let mut out = Vec::new();
    let mut text = String::new();
    for &i in a.idx.iter().flatten() {
        if let Some(e) = c.e.get(i as usize) {
            out.push(json!([i, e]));
            text.push_str(&e.html);
            text.push('\n');
        }
    }
    static TR: OnceLock<Regex> = OnceLock::new();
    let tr = TR.get_or_init(|| Regex::new(r"^\s*(?:<[^>]+>\s*)?<small>\s*תרגום[^<]{0,12}</small>").unwrap());
    let (mut n, mut t) = (0usize, 0usize);
    for e in c.e.iter().filter(|e| e.h.is_none()) {
        n += 1;
        if n > 400 {
            n -= 1;
            break;
        }
        if tr.is_match(&e.html) {
            t += 1;
        }
    }
    // the references written in these lines, as book_open gives them for the whole book (the window links only these)
    Ok(json!({ "n": c.e.len(), "lines": out, "biling": n > 0 && t * 5 >= n, "refs": crate::refs::of_book(&text) }))
}

/// `book_lines_many`: { items: [{c, idx}, …] } → [the answer of `book_lines` | {error}, …] in the same order: the
/// books read and parsed side by side, on threads below normal priority, as this serves work done ahead of the
/// user (the view of many texts makes the next chapter ready while the user reads this one).
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "BookLinesManyArgs"))]
pub(crate) struct ManyArgs {
    /// (an item that is no such request gets an error in its place, the others their answers)
    #[serde(default, deserialize_with = "lenient::each")]
    items: Vec<Option<LinesArgs>>,
}

pub(crate) fn book_lines_many(data_dir: &Path, a: ManyArgs) -> Result<Untyped> {
    let items = a.items.as_slice();
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2).clamp(1, 4).min(items.len().max(1));
    let next = std::sync::atomic::AtomicUsize::new(0);
    let out: Vec<Mutex<Value>> = items.iter().map(|_| Mutex::new(Value::Null)).collect();
    std::thread::scope(|s| {
        for _ in 0..threads {
            s.spawn(|| {
                crate::platform::background_thread();
                loop {
                    let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    let Some(it) = items.get(i) else { break };
                    *out[i].lock() = match it {
                        Some(it) => lines(data_dir, it).unwrap_or_else(|e| json!({ "error": format!("{e:#}") })),
                        None => json!({ "error": "חסר הפרמטר path" }),
                    };
                }
            });
        }
    });
    Ok(Untyped(Value::Array(out.into_iter().map(|m| m.into_inner()).collect())))
}

/// `otz_lines`: { b: a book (source + title), names: [name, title], otz: the links folder } → the reader's
/// otzLinksFor for every line of the book at once: { n: [names], by: { entry: the JSON text of [["t", commentary,
/// its line, type] | ["s", commentary, base text, line there, type, heRef], …] } } — books as their numbers in `n`,
/// and each line's links as text the window reads when it needs that line: a book like בראשית has some 300,000
/// links, which as a tree of values were ~200 MB here for a moment (memory the system does not take back on
/// Windows) and a quarter of a million small arrays kept in the window; as text they are a few MB in both.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "OtzLinesArgs"))]
pub(crate) struct OtzLinesArgs {
    b: BookIn,
    /// the book's [name, title]
    #[serde(default, deserialize_with = "lenient::texts")]
    #[cfg_attr(test, ts(optional = nullable))]
    names: Option<Vec<String>>,
    /// the links folder
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    otz: Option<String>,
}

/// `otz_lines`' answer.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OtzLines {
    /// the books the links name, each once
    n: Vec<String>,
    /// by the entry's number in the book: the JSON text of its links
    by: std::collections::BTreeMap<String, String>,
}

pub(crate) fn otz_lines(data_dir: &Path, a: OtzLinesArgs) -> Result<OtzLines> {
    use std::fmt::Write;
    let b = book(data_dir, &a.b)?;
    let dir = a.otz.as_deref().unwrap_or("");
    let names: Vec<&str> = a.names.iter().flatten().map(|s| s.as_str()).collect();
    let (as_tgt, as_src) = crate::otzlinks::pairs_touching(dir, &data_dir.join("otzlinks.sqlite"), &names, a.b.src.own())?;
    let mut of_raw: HashMap<i64, Vec<usize>> = HashMap::new();
    for (i, e) in b.e.iter().enumerate() {
        of_raw.entry(e.raw as i64).or_default().push(i);
    }
    // each entry's links, written as they come: "[…],[…]" (the brackets around them are added at the end)
    let mut out: std::collections::BTreeMap<usize, String> = Default::default();
    let add = |out: &mut std::collections::BTreeMap<usize, String>, i: usize, item: &str| {
        let s = out.entry(i).or_default();
        if !s.is_empty() {
            s.push(',');
        }
        s.push_str(item);
    };
    let mut names_of: HashMap<String, usize> = HashMap::new();
    let mut nlist: Vec<String> = vec![];
    let mut nid = |s: &str| -> usize {
        if let Some(&i) = names_of.get(s) {
            return i;
        }
        names_of.insert(s.to_string(), nlist.len());
        nlist.push(s.to_string());
        nlist.len() - 1
    };
    let mut t = Target { b: &b, r2i: raw_to_idx(&b), he_cache: HashMap::new() };
    let mut item = String::new();
    for (src, _, (l1, l2, ty, he)) in &as_tgt {
        let Some(mode) = t.mode(l2, he) else { continue };
        let si = nid(src);
        for j in 0..l2.len() {
            item.clear();
            let _ = write!(item, "[\"t\",{si},{},{}]", l1[j] - 1, ty.get(j).copied().unwrap_or(5));
            if mode == "line" {
                for &i in of_raw.get(&(l2[j] as i64 - 1)).into_iter().flatten() {
                    add(&mut out, i, &item);
                }
            } else if let Some(i) = t.he_idx(he.get(j).map(|s| s.as_str()).unwrap_or("")) {
                add(&mut out, i, &item);
            }
        }
    }
    for (src, tgt, (l1, l2, ty, he)) in &as_src {
        let (si, ti) = (nid(src), nid(tgt));
        for j in 0..l1.len() {
            let Some(at) = of_raw.get(&(l1[j] as i64 - 1)) else { continue };
            item.clear();
            let he = serde_json::to_string(he.get(j).map(|s| s.as_str()).unwrap_or("")).unwrap_or_else(|_| "\"\"".into());
            let _ = write!(item, "[\"s\",{si},{ti},{},{},{he}]", l2[j] - 1, ty.get(j).copied().unwrap_or(5));
            for &i in at {
                add(&mut out, i, &item);
            }
        }
    }
    let by = out.into_iter().map(|(k, v)| (k.to_string(), format!("[{v}]"))).collect();
    Ok(OtzLines { n: nlist, by })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::{args, run};

    #[test]
    fn many_books_lines_at_once_are_each_book_s_own_answer() {
        let dir = std::env::temp_dir().join(format!("ok-lines-many-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut items = vec![];
        for k in 0..7 {
            let p = dir.join(format!("ספר {k}.txt"));
            std::fs::write(&p, format!("<h1>ספר {k}</h1>\n<h2>פרק א</h2>\nשורה ראשונה {k}\nשורה שנייה {k}\n<h2>פרק ב</h2>\nשורה שלישית {k}\n")).unwrap();
            items.push(json!({ "c": { "path": p.to_string_lossy(), "title": format!("ספר {k}") }, "idx": [2, 5] }));
        }
        items.push(json!({ "c": { "path": dir.join("אין.txt").to_string_lossy() }, "idx": [0] }));
        let all = run(book_lines_many, dir.as_path(), &json!({ "items": items })).unwrap();
        let all = all.as_array().unwrap();
        assert_eq!(all.len(), 8);
        for (k, it) in items.iter().take(7).enumerate() {
            assert_eq!(all[k], lines(&dir, &args(it.clone())).unwrap());
            assert!(all[k]["lines"][1][1]["html"].as_str().unwrap().contains(&format!("שלישית {k}")));
        }
        assert!(all[7]["error"].is_string());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_commentary_s_lines_stand_by_its_own_links_not_by_its_references() {
        let text = |t: &str| crate::bookparse::parse_book(&format!("<h1>{t}</h1>\n<h2>פרק א</h2>\n{}", (1..=12).map(|n| format!("({}) שורה של {t}", crate::hebnum::heb(n))).collect::<Vec<_>>().join("\n")), t);
        let (b, c) = (text("ספר"), text("פירוש"));
        // every line comments on the line of its number; the first line of the commentary also cites the base's last
        let mut l: crate::otzlinks::PairLists = (vec![3], vec![14], vec![5], vec![String::new()]);
        for n in 3..=14 {
            l.0.push(n);
            l.1.push(n);
            l.2.push(0);
            l.3.push(String::new());
        }
        let keys = |l: &crate::otzlinks::PairLists| by_otzaria(&c, &b, l).unwrap().by.values().flatten().map(|x| (x.idx[0], x.key.clone())).collect::<Vec<_>>();
        let (with, mut plain) = (keys(&l), l.clone());
        for v in [&mut plain.0, &mut plain.1] {
            v.remove(0);
        }
        plain.2.remove(0);
        plain.3.remove(0);
        assert_eq!(with, keys(&plain));
        // a pair of nothing but references is placed by them, as before
        l.2.iter_mut().for_each(|t| *t = 4);
        assert_ne!(keys(&l), with);
    }

    #[test]
    fn a_commentary_on_a_daf_goes_line_by_line_by_its_opening_words() {
        let b = crate::bookparse::parse_book("<h1>ביצה</h1>\n<h2>דף ב.</h2>\nבֵּיצָה שֶׁנּוֹלְדָה בְּיוֹם טוֹב\nהַשּׁוֹחֵט חַיָּה וָעוֹף בְּיוֹם טוֹב\nגְּמָ׳ בְּמַאי עָסְקִינַן\n<h2>דף ב:</h2>\nאָמַר רַב נַחְמָן לְעוֹלָם\n", "ביצה");
        let c = crate::bookparse::parse_book(
            "<h1>רש\"י על ביצה</h1>\n<h2>דף ב.</h2>\n<b><b></b><i></i>ביצה שנולדה</b> - בתרנגולת\nעוד דבור בלי מילים מתאימות\n<b>השוחט חיה</b> - ועוף\nבמאי עסקינן- בגמרא\n<h2>דף ב:</h2>\nאמר רב נחמן. לעולם\n",
            "רש\"י על ביצה",
        );
        let r = by_opening_words(&c, &b).expect("found");
        let mut at: Vec<(String, Vec<usize>)> = r.order.iter().flat_map(|uv| r.by[uv].iter().map(|bl| (bl.key.clone(), bl.idx.clone()))).collect();
        at.sort();
        // the line without matching words follows the line before it
        let keys: Vec<&str> = at.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(keys.len(), 4);
        assert_eq!(at[0].1.len() + at[1].1.len() + at[2].1.len() + at[3].1.len(), 5);
        assert_eq!(opening("<b><b></b><i></i>ולא שרי ליה (מר) עד</b> - כי"), vec!["ולא", "שרי", "ליה", "מר"]);
        assert_eq!(opening("בדאורייתא- כגון תרומה"), vec!["בדאורייתא"]);
        assert_eq!(opening("ד\"ה אמר רב. וכו'"), vec!["אמר", "רב"]);
        assert!(holds(&words("וְאָמַר רַב נַחְמָן"), &words("אמר רב")));
    }
}

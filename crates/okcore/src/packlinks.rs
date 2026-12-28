//! The line links that the installed book packs carry (Otzaria's ~7 million, the extra books' own), served
//! in the very form of Otzaria's links folder (`otzlinks`), so the library, the commentaries on their base
//! texts and "מצוטט ב…" use them exactly as they use an Otzaria folder.
//!
//! The window names this source `@packs` followed by the packs' paths, one a line, where it would name the
//! Otzaria folder (`DESK.otzDir`, `33-desktop.js`). A pair is (commentary, base text) by the books' titles,
//! as Otzaria's files are: a pack built from Otzaria's database keeps its commentary links from the base text
//! to the commentary (the database's own direction), so those are turned round — by the pack's relations
//! where it has them, else by its direction — and every other pack keeps the direction of its source's files.
//! Pairs of the same titles in two packs are not joined (their lines would not fit each other): the one with
//! more links serves.
//!
//! A link counts the lines of ONE book, so it serves only that book (or the same work in another pack, as the
//! library אשכולות keeps Otzaria's): several books may bear one title — the editions of a book, a private pool's
//! copy — and another edition's lines are divided otherwise. A caller that knows which book it asks for says so
//! (`Own`), and gets the links of that book only.

use crate::otzlinks::PairLists;
use anyhow::Result;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

pub const PREFIX: &str = "@packs";

pub fn is_packs(dir: &str) -> bool {
    dir.starts_with(PREFIX)
}

fn paths(dir: &str) -> Vec<String> {
    dir.lines().skip(1).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect()
}

/// A kind of link as the reader's OTZ_TYPES: commentary, targum, source, footnotes, reference, other, and the Talmud's
/// עין משפט (to the codes) and מסורת התלמוד (to the parallel passages), which the reader offers apart.
pub fn class(kind: &str) -> u8 {
    match kind {
        "ein_mishpat" => 6,
        "mesorat_hashas" => 7,
        "commentary" | "super_commentary" | "explication" => 0,
        "targum" | "translation" => 1,
        "source" | "quotation" | "midrash" | "mishnah_in_talmud" | "law" | "sifrei_mitzvot" | "liturgy" => 2,
        "footnotes" => 3,
        "reference" | "linker" => 4,
        _ => 5,
    }
}

/// Half a million of these stay in memory for Otzaria's pack: small (32 bytes), with no allocation of their own.
struct Pair {
    /// titles, by their number in `Index::titles`
    src: u32,
    tgt: u32,
    pack: u16,
    /// another pack has a pair of the same titles with more links: it serves only the books it was made for
    alt: bool,
    /// its parts in `Index::parts`: (start, count)
    parts: (u32, u32),
    /// its links, and how many of them are a commentary's and a translation's
    n: u32,
    comm: u32,
    targ: u32,
}

struct Index {
    key: String,
    paths: Vec<String>,
    /// every title once, and its normalised form's number in `norms`
    titles: Vec<(String, u32)>,
    norms: HashMap<String, u32>,
    pairs: Vec<Pair>,
    /// the pairs' parts, in the order of the pairs: (from_book, to_book, turned round: the commentary is to_book)
    parts: Vec<(u32, u32, bool)>,
    /// links to another pack's book, by pair: (from_book, the title its source gave the other book, "in":
    /// the other book is the commentary of from_book, so its lines are the pair's first)
    outs: HashMap<u32, Vec<Out>>,
    /// the books whose title another work bears too, (pack, book) → the work's number
    twins: HashMap<(usize, i64), u32>,
    by_src: HashMap<u32, Vec<(u32, u32)>>,
    by_tgt: HashMap<u32, Vec<u32>>,
    links: i64,
    built: u64,
    /// the commentaries on commentaries (`otzlinks::over`), also on a text that another pack's more exact one replaces
    over: Vec<(String, String)>,
}

/// A pair's links kept with a book of a pack (`links_out`): (from_book, the other book's title, "in", the
/// other book: its pack and number).
type Out = (i64, String, bool, (usize, i64));

/// The very book asked about, when it is a pack's: the pack's path and its number there.
pub type Own<'a> = Option<(&'a str, i64)>;

static INDEX: Mutex<Option<Arc<Index>>> = Mutex::new(None);

fn sig(paths: &[String]) -> String {
    paths
        .iter()
        .map(|p| {
            let m = std::fs::metadata(p).ok();
            let t = m.as_ref().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
            format!("{p}|{}|{t}", m.map(|m| m.len()).unwrap_or(0))
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn index(dir: &str) -> Result<Arc<Index>> {
    let paths = paths(dir);
    let exact = crate::libscan::exact();
    let key = format!("{}\n{exact}", sig(&paths));
    if let Some(ix) = &*INDEX.lock() {
        if ix.key == key {
            return Ok(ix.clone());
        }
    }
    let mut titles: Vec<(String, u32)> = vec![];
    let mut tid: HashMap<String, u32> = HashMap::new();
    let mut norms: HashMap<String, u32> = HashMap::new();
    let mut intern = |s: &str| -> u32 {
        if let Some(&i) = tid.get(s) {
            return i;
        }
        let nn = norms.len() as u32;
        let n = *norms.entry(crate::hebnum::norm(s)).or_insert(nn);
        titles.push((s.to_string(), n));
        tid.insert(s.to_string(), titles.len() as u32 - 1);
        titles.len() as u32 - 1
    };
    let mut all: Vec<Pair> = vec![];
    // (pair, from_book, to_book, turned) of every row, and the pairs' links to other packs' books
    let mut part_rows: Vec<(u32, u32, u32, bool)> = vec![];
    let mut out_rows: HashMap<usize, Vec<Out>> = HashMap::new();
    let mut on: HashMap<(u32, u32), i64> = HashMap::new();
    // a title as a book of a pack is called now, also by its source's old title (okorder's aliases): (pack, title)
    let mut called: HashMap<String, (usize, u32, i64)> = HashMap::new();
    let mut works_of: HashMap<u32, Vec<(usize, i64, &str)>> = HashMap::new();
    let mut outs: Vec<(usize, i64, u32, Value)> = vec![];
    // with the setting "more exact texts" (`libscan::EXACT`), a book another pack's book replaces is shown
    // with that book's text: its own line links count other lines, so they are left out
    let cats: Vec<Option<Value>> = paths.iter().map(|p| crate::okpack::open(p).ok()).collect();
    let replaced: HashSet<&str> = if exact {
        let works: HashSet<&str> = cats.iter().flatten().flat_map(|c| c["books"].as_array().into_iter().flatten()).filter_map(|b| b["work"].as_str()).collect();
        cats.iter().flatten().flat_map(|c| c["books"].as_array().into_iter().flatten()).flat_map(crate::libscan::replaced_by).filter(|w| works.contains(w)).collect()
    } else {
        HashSet::new()
    };
    // the open libraries first: a link to another pack's book is to theirs, whatever a private pool calls its own
    let mut order: Vec<usize> = (0..paths.len()).collect();
    order.sort_by_key(|&i| !cats[i].as_ref().is_some_and(|c| matches!(c["meta"]["id"].as_str(), Some("otzaria" | "eshkolot"))));
    for pi in order {
        let path = &paths[pi];
        let Some(cat) = &cats[pi] else { continue };
        let gone: HashSet<i64> = cat["books"].as_array().into_iter().flatten().filter(|b| b["work"].as_str().is_some_and(|w| replaced.contains(w))).filter_map(|b| b["id"].as_i64()).collect();
        let ids: HashMap<i64, u32> = cat["books"].as_array().into_iter().flatten().filter_map(|b| Some((b["id"].as_i64()?, intern(b["title"].as_str()?)))).collect();
        for b in cat["books"].as_array().into_iter().flatten() {
            let (Some(id), Some(tt)) = (b["id"].as_i64(), b["title"].as_str()) else { continue };
            let ti = ids[&id];
            called.entry(crate::hebnum::norm(tt)).or_insert((pi, ti, id));
            works_of.entry(ti).or_default().push((pi, id, b["work"].as_str().unwrap_or("")));
            for a in b["aliases"].as_array().into_iter().flatten().filter_map(|a| a.as_str()) {
                called.entry(crate::hebnum::norm(a)).or_insert((pi, ti, id));
            }
        }
        for (from, v) in crate::okpack::links_out(path).unwrap_or_default() {
            if gone.contains(&from) {
                continue;
            }
            if let Some(&src) = ids.get(&from) {
                outs.push((pi, from, src, v));
            }
        }
        let rels: HashSet<(i64, i64)> = crate::okpack::relations(path)?.as_array().into_iter().flatten().filter(|r| matches!(r[1].as_str(), Some("base" | "targum"))).filter_map(|r| Some((r[0].as_i64()?, r[2].as_i64()?))).collect();
        let db_order = !rels.is_empty();
        let mut here: HashMap<(u32, u32), usize> = HashMap::new();
        let (kinds, rows) = crate::okpack::link_pair_rows(path)?;
        let classes: Vec<u8> = kinds.iter().map(|k| class(k)).collect();
        for (from, to, kind, n) in rows {
            let (Some(&tf), Some(&tt)) = (ids.get(&from), ids.get(&to)) else { continue };
            let c = classes[kind as usize];
            let turn = c <= 1
                && if rels.contains(&(to, from)) {
                    true
                } else if rels.contains(&(from, to)) {
                    false
                } else {
                    db_order
                };
            let (src, tgt) = if turn { (tt, tf) } else { (tf, tt) };
            if src == tgt {
                continue;
            }
            if c <= 1 {
                *on.entry((src, tgt)).or_default() += n;
            }
            if gone.contains(&from) || gone.contains(&to) {
                continue;
            }
            let i = *here.entry((src, tgt)).or_insert_with(|| {
                all.push(Pair { src, tgt, pack: pi as u16, alt: false, parts: (0, 0), n: 0, comm: 0, targ: 0 });
                all.len() - 1
            });
            let p = &mut all[i];
            // a pair's links are counted in 32 bits (all of Otzaria's are 7 million)
            let n = n.clamp(0, u32::MAX as i64) as u32;
            p.n = p.n.saturating_add(n);
            if c == 0 {
                p.comm = p.comm.saturating_add(n);
            } else if c == 1 {
                p.targ = p.targ.saturating_add(n);
            }
            part_rows.push((i as u32, from as u32, to as u32, turn));
        }
    }
    // links to another pack's books, by the title they bear there now
    let mut here: HashMap<(usize, u32, u32), usize> = HashMap::new();
    for (pi, from, src, v) in outs {
        for x in v.as_array().into_iter().flatten() {
            let (Some(name), Some(kind)) = (x[0].as_str(), x[1].as_str()) else { continue };
            let Some(&(tp, tgt, tid)) = called.get(&crate::hebnum::norm(name)) else { continue };
            if tp == pi || tgt == src {
                continue;
            }
            let n = (x[2].as_array().map(|a| a.len()).unwrap_or(0) / 2) as i64;
            let c = class(kind);
            // "in": the other book comments on this one (our corrections place a commentary of another
            // pack on our text so, `fixes.rs`), so the pair is (that book, this one)
            let inward = x.get(3).and_then(|d| d.as_str()) == Some("in");
            let (src, tgt) = if inward { (tgt, src) } else { (src, tgt) };
            let i = *here.entry((pi, src, tgt)).or_insert_with(|| {
                all.push(Pair { src, tgt, pack: pi as u16, alt: false, parts: (0, 0), n: 0, comm: 0, targ: 0 });
                all.len() - 1
            });
            let p = &mut all[i];
            // a pair's links are counted in 32 bits (all of Otzaria's are 7 million)
            let n = n.clamp(0, u32::MAX as i64) as u32;
            p.n = p.n.saturating_add(n);
            if c == 0 {
                p.comm = p.comm.saturating_add(n);
            } else if c == 1 {
                p.targ = p.targ.saturating_add(n);
            }
            let out = out_rows.entry(i).or_default();
            if !out.iter().any(|(f, t, d, _)| *f == from && t == name && *d == inward) {
                out.push((from, name.to_string(), inward, (tp, tid)));
            }
        }
    }
    // the same titles in two packs: the pair with more links serves, and the other only its own books
    let mut best: HashMap<(u32, u32), usize> = HashMap::new();
    for i in 0..all.len() {
        let k = (titles[all[i].src as usize].1, titles[all[i].tgt as usize].1);
        match best.get(&k) {
            Some(&j) if all[j].n >= all[i].n => all[i].alt = true,
            Some(&j) => {
                all[j].alt = true;
                best.insert(k, i);
            }
            None => {
                best.insert(k, i);
            }
        }
    }
    drop(best);
    let mut pairs = all;
    // each pair's parts once, in the order of the pack's rows (by from_book, to_book)
    let mut parts: Vec<(u32, u32, u32, bool)> = part_rows;
    parts.sort_unstable();
    parts.dedup();
    let mut at = 0usize;
    while at < parts.len() {
        let i = parts[at].0;
        let n = parts[at..].iter().take_while(|r| r.0 == i).count();
        pairs[i as usize].parts = (at as u32, n as u32);
        at += n;
    }
    let mut parts: Vec<(u32, u32, bool)> = parts.into_iter().map(|(_, f, t, turn)| (f, t, turn)).collect();
    // these stay for as long as the program runs: no room left from the lists they were made from
    parts.shrink_to_fit();
    pairs.shrink_to_fit();
    let outs: HashMap<u32, Vec<Out>> = out_rows.into_iter().map(|(i, v)| (i as u32, v)).collect();
    // a title that two works bear: which work each of its books is
    let mut by_norm: HashMap<u32, Vec<(usize, i64, &str)>> = HashMap::new();
    for (t, v) in works_of {
        by_norm.entry(titles[t as usize].1).or_default().extend(v);
    }
    let mut twins: HashMap<(usize, i64), u32> = HashMap::new();
    for v in by_norm.into_values() {
        let mut names: Vec<&str> = vec![];
        for x in &v {
            if !names.contains(&x.2) {
                names.push(x.2);
            }
        }
        if names.len() > 1 {
            twins.extend(v.iter().map(|x| ((x.0, x.1), names.iter().position(|n| *n == x.2).unwrap_or(0) as u32)));
        }
    }
    let mut by_src: HashMap<u32, Vec<(u32, u32)>> = HashMap::new();
    let mut by_tgt: HashMap<u32, Vec<u32>> = HashMap::new();
    for (i, p) in pairs.iter().enumerate() {
        let (ns, nt) = (titles[p.src as usize].1, titles[p.tgt as usize].1);
        by_src.entry(ns).or_default().push((nt, i as u32));
        by_tgt.entry(nt).or_default().push(i as u32);
    }
    // the pair that serves every book of its titles before the others
    by_src.values_mut().for_each(|v| v.sort_by_key(|(_, i)| pairs[*i as usize].alt));
    by_tgt.values_mut().for_each(|v| v.sort_by_key(|i| pairs[*i as usize].alt));
    let links = pairs.iter().filter(|p| !p.alt).map(|p| p.n as i64).sum();
    let built = {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        key.hash(&mut h);
        h.finish() >> 12
    };
    let over = crate::otzlinks::over(on.iter().map(|(&(s, t), &n)| (titles[s as usize].0.as_str(), titles[t as usize].0.as_str(), n)));
    let ix = Arc::new(Index { over, key, paths, titles, norms, pairs, parts, outs, twins, by_src, by_tgt, links, built });
    *INDEX.lock() = Some(ix.clone());
    Ok(ix)
}

impl Index {
    fn t(&self, i: u32) -> &str {
        &self.titles[i as usize].0
    }
    fn n(&self, name: &str) -> Option<u32> {
        self.norms.get(&crate::hebnum::norm(name)).copied()
    }
    /// a pair's parts: (from_book, to_book, turned round)
    fn parts(&self, p: &Pair) -> impl Iterator<Item = (i64, i64, bool)> + '_ {
        self.parts[p.parts.0 as usize..(p.parts.0 + p.parts.1) as usize].iter().map(|&(f, t, turn)| (f as i64, t as i64, turn))
    }
    /// the book asked about, by its pack's place among the packs
    fn own(&self, own: Own) -> Option<(usize, i64)> {
        own.and_then(|(p, id)| Some((self.paths.iter().position(|x| x == p)?, id)))
    }
    /// are this book's lines those of the book asked about: it, or the same work in another pack
    fn fits(&self, own: Option<(usize, i64)>, book: (usize, i64)) -> bool {
        let Some(k) = own else { return true };
        k == book || self.twins.get(&k).is_none_or(|w| self.twins.get(&book) == Some(w))
    }
    /// a pair's parts and links out that serve the books asked about (the commentary's side, the base's side)
    fn serve(&self, i: usize, src: Option<(usize, i64)>, tgt: Option<(usize, i64)>) -> Served {
        let p = &self.pairs[i];
        let pk = p.pack as usize;
        let parts = self.parts(p).filter(|&(f, t, turn)| {
            let (s, b) = if turn { (t, f) } else { (f, t) };
            self.fits(src, (pk, s)) && self.fits(tgt, (pk, b))
        });
        let outs = self.outs.get(&(i as u32)).into_iter().flatten().filter(|(from, _, inward, to)| {
            let (s, b) = if *inward { (*to, (pk, *from)) } else { ((pk, *from), *to) };
            self.fits(src, s) && self.fits(tgt, b)
        });
        (parts.collect(), outs.cloned().collect())
    }
}

/// What a pair gives the books asked about: its parts and its links out.
type Served = (Vec<(i64, i64, bool)>, Vec<Out>);

fn lists(ix: &Index, i: usize, (parts, outs): &Served) -> Result<PairLists> {
    let (mut l1, mut l2, mut ty, mut he) = (vec![], vec![], vec![], vec![]);
    let p = &ix.pairs[i];
    let path = &ix.paths[p.pack as usize];
    for &(from, to, turn) in parts {
        for (kind, rows) in crate::okpack::pair_lines(path, from, to)? {
            let c = class(&kind);
            for (a, b) in rows {
                let (x, y) = if turn { (b, a) } else { (a, b) };
                l1.push(x as i32 + 1);
                l2.push(y as i32 + 1);
                ty.push(c);
                he.push(String::new());
            }
        }
    }
    out_lists(path, outs, &mut l1, &mut l2, &mut ty, &mut he)?;
    Ok((l1, l2, ty, he))
}

/// A pair's links to another pack's book, kept with the commentary (`links_out`), added to its lists.
fn out_lists(path: &str, out: &[Out], l1: &mut Vec<i32>, l2: &mut Vec<i32>, ty: &mut Vec<u8>, he: &mut Vec<String>) -> Result<()> {
    for (from, name, inward, _) in out {
        let v = crate::okpack::book_extra(path, *from, "links_out")?;
        for x in v.as_array().into_iter().flatten().filter(|x| x[0].as_str() == Some(name.as_str()) && (x.get(3).and_then(|d| d.as_str()) == Some("in")) == *inward) {
            let c = class(x[1].as_str().unwrap_or(""));
            let l: Vec<i64> = x[2].as_array().into_iter().flatten().filter_map(|n| n.as_i64()).collect();
            for w in l.chunks(2).filter(|w| w.len() == 2) {
                let (a, b) = if *inward { (w[1], w[0]) } else { (w[0], w[1]) };
                l1.push(a as i32 + 1);
                l2.push(b as i32 + 1);
                ty.push(c);
                he.push(String::new());
            }
        }
    }
    Ok(())
}

/// As `otzlinks::summary`: one row per pair of books, [src, tgt, links, commentary-like, targum, daf].
pub fn summary(dir: &str) -> Result<Value> {
    let ix = index(dir)?;
    let rows: Vec<Value> = ix.pairs.iter().filter(|p| !p.alt).map(|p| json!([ix.t(p.src), ix.t(p.tgt), p.n, p.comm, p.targ, false])).collect();
    Ok(json!({ "pairs": rows, "files": ix.paths.len(), "links": ix.links, "built": ix.built }))
}

/// The summary the window keeps (OTZ.pairs): only pairs that are mostly commentary or translation (as
/// `library::otz_candidates` counts them), with the number of links of all the pairs.
pub fn summary_for_window(dir: &str) -> Result<Value> {
    let ix = index(dir)?;
    let rows: Vec<Value> = ix.pairs.iter().filter(|p| !p.alt && p.n >= 3 && (p.comm + p.targ) as f64 / p.n as f64 >= 0.6).map(|p| json!([ix.t(p.src), ix.t(p.tgt), p.n, p.comm, p.targ, false])).collect();
    Ok(json!({ "pairs": rows, "files": ix.paths.len(), "links": ix.links, "built": ix.built, "over": ix.over }))
}

/// As `otzlinks::pair_for`, for the very books `src` and `tgt` where they are said.
pub fn pair_for(dir: &str, src_names: &[&str], tgt_names: &[&str], src: Own, tgt: Own) -> Result<Option<PairLists>> {
    let ix = index(dir)?;
    let Some(by) = src_names.iter().find_map(|n| ix.n(n).and_then(|k| ix.by_src.get(&k))) else { return Ok(None) };
    let (src, tgt) = (ix.own(src), ix.own(tgt));
    for n in tgt_names {
        let Some(k) = ix.n(n) else { continue };
        for &(_, i) in by.iter().filter(|(t, _)| *t == k) {
            let served = ix.serve(i as usize, src, tgt);
            if !served.0.is_empty() || !served.1.is_empty() {
                return Ok(Some(lists(&ix, i as usize, &served)?));
            }
        }
    }
    Ok(None)
}

/// As `otzlinks::pairs_touching`: every pair's links read at once, by the book's numbers in its packs; for the very book
/// `own` where it is said.
pub fn pairs_touching(dir: &str, book_names: &[&str], own: Own) -> Result<(Vec<(String, String, PairLists)>, Vec<(String, String, PairLists)>)> {
    let ix = index(dir)?;
    let norms: Vec<u32> = book_names.iter().filter_map(|n| ix.n(n)).collect();
    let own = ix.own(own);
    // of the pairs with one other title, the first that has something for this book
    let pick = |all: Vec<(u32, u32)>, base: bool| -> Vec<(usize, Served)> {
        let mut had: HashSet<u32> = HashSet::new();
        let mut out = vec![];
        for (other, i) in all {
            if had.contains(&other) {
                continue;
            }
            let served = if base { ix.serve(i as usize, None, own) } else { ix.serve(i as usize, own, None) };
            if !served.0.is_empty() || !served.1.is_empty() {
                had.insert(other);
                out.push((i as usize, served));
            }
        }
        out.sort_by_key(|x| x.0);
        out
    };
    let tgt = norms.iter().find_map(|n| ix.by_tgt.get(n)).map(|v| v.iter().map(|&i| (ix.titles[ix.pairs[i as usize].src as usize].1, i)).collect()).unwrap_or_default();
    let src = norms.iter().find_map(|n| ix.by_src.get(n)).cloned().unwrap_or_default();
    let (tgt, src) = (pick(tgt, true), pick(src, false));
    // the book's own numbers in each pack: the base side of the pairs on it, the commentary side of its own
    let mut centre: HashMap<usize, HashSet<i64>> = HashMap::new();
    for (i, (parts, _)) in &tgt {
        for &(f, t, turn) in parts {
            centre.entry(ix.pairs[*i].pack as usize).or_default().insert(if turn { f } else { t });
        }
    }
    for (i, (parts, _)) in &src {
        for &(f, t, turn) in parts {
            centre.entry(ix.pairs[*i].pack as usize).or_default().insert(if turn { t } else { f });
        }
    }
    let mut rows: HashMap<(usize, i64, i64), Vec<(u8, Vec<(i64, i64)>)>> = HashMap::new();
    for (pack, ids) in &centre {
        let ids: Vec<i64> = ids.iter().copied().collect();
        for (f, t, kind, l) in crate::okpack::lines_touching(&ix.paths[*pack], &ids)? {
            rows.entry((*pack, f, t)).or_default().push((class(&kind), l));
        }
    }
    let lists_of = |i: usize, (parts, outs): &Served| -> PairLists {
        let p = &ix.pairs[i];
        let (mut l1, mut l2, mut ty, mut he) = (vec![], vec![], vec![], vec![]);
        for &(f, t, turn) in parts {
            for (c, l) in rows.get(&(p.pack as usize, f, t)).into_iter().flatten() {
                for &(a, b) in l {
                    let (x, y) = if turn { (b, a) } else { (a, b) };
                    l1.push(x as i32 + 1);
                    l2.push(y as i32 + 1);
                    ty.push(*c);
                    he.push(String::new());
                }
            }
        }
        let _ = out_lists(&ix.paths[p.pack as usize], outs, &mut l1, &mut l2, &mut ty, &mut he);
        (l1, l2, ty, he)
    };
    let named = |(i, served): &(usize, Served)| (ix.t(ix.pairs[*i].src).to_string(), ix.t(ix.pairs[*i].tgt).to_string(), lists_of(*i, served));
    let as_tgt = tgt.iter().map(named).collect();
    let as_src = src.iter().map(named).collect();
    Ok((as_tgt, as_src))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_packs_links_serve_as_otzarias() {
        let dir = tempfile::tempdir().unwrap();
        let books = dir.path().join("ספרים");
        let f = books.join("תנך");
        std::fs::create_dir_all(&f).unwrap();
        std::fs::write(f.join("ספר.txt"), "<h1>ספר</h1>\n<h2>פרק א</h2>\nא\nב\nג\n").unwrap();
        std::fs::write(f.join("פירוש.txt"), "<h1>פירוש</h1>\nעל א\nעל ג\n").unwrap();
        std::fs::write(f.join("פירוש_links.json"), r#"[{"line_index_1":2,"line_index_2":3,"path_2":"ספר.txt","Conection Type":"commentary"},{"line_index_1":3,"line_index_2":5,"path_2":"ספר.txt","Conection Type":"commentary"}]"#).unwrap();
        let out = dir.path().join("o.okpack");
        crate::okpack::build_from_otzaria(&crate::okpack::OtzariaSource { books, metadata: None, work_prefix: "x".into(), source: "t".into(), license: "t".into() }, &out, crate::okpack::PackMeta { id: "o".into(), ..Default::default() })
            .unwrap();
        let d = format!("{PREFIX}\n{}", out.to_string_lossy());
        let s = summary(&d).unwrap();
        assert_eq!(s["pairs"], json!([["פירוש", "ספר", 2, 2, 0, false]]));
        assert_eq!(summary_for_window(&d).unwrap()["pairs"].as_array().unwrap().len(), 0); // under 3 links
        let (l1, l2, ty, _) = pair_for(&d, &["פירוש"], &["ספר"], None, None).unwrap().unwrap();
        assert_eq!((l1, l2, ty), (vec![2, 3], vec![3, 5], vec![0, 0]));
        let (as_tgt, as_src) = pairs_touching(&d, &["ספר"], None).unwrap();
        assert_eq!((as_tgt.len(), as_src.len()), (1, 0));
        assert_eq!(as_tgt[0].2 .1, vec![3, 5]);
        // the same answers through otzlinks, as the window asks
        let (l1, ..) = crate::otzlinks::pair_for(&d, dir.path(), &["פירוש"], &["ספר"], None, None).unwrap().unwrap();
        assert_eq!(l1, vec![2, 3]);

        // a second pack whose book links to the first pack's book (kept with it as links_out)
        let books2 = dir.path().join("ספרים2");
        let g = books2.join("מפרשים");
        std::fs::create_dir_all(&g).unwrap();
        std::fs::write(g.join("ביאור.txt"), "<h1>ביאור</h1>\nלפסוק ב\n").unwrap();
        std::fs::write(g.join("ביאור_links.json"), r#"[{"line_index_1":2,"line_index_2":4,"path_2":"ספר.txt","Conection Type":"commentary"},{"line_index_1":2,"line_index_2":1,"path_2":"הערות על ביאור.txt","Conection Type":"footnotes"}]"#)
            .unwrap();
        let out2 = dir.path().join("e.okpack");
        crate::okpack::build_from_otzaria(
            &crate::okpack::OtzariaSource { books: books2, metadata: None, work_prefix: "e".into(), source: "t".into(), license: "t".into() },
            &out2,
            crate::okpack::PackMeta { id: "e".into(), ..Default::default() },
        )
        .unwrap();
        let d2 = format!("{d}\n{}", out2.to_string_lossy());
        let (l1, l2, _, _) = pair_for(&d2, &["ביאור"], &["ספר"], None, None).unwrap().unwrap();
        assert_eq!((l1, l2), (vec![2], vec![4]));
        let (as_tgt, _) = pairs_touching(&d2, &["ספר"], None).unwrap();
        assert_eq!(as_tgt.iter().map(|x| x.0.as_str()).collect::<Vec<_>>(), vec!["פירוש", "ביאור"]);
        let lo = crate::okpack::links_out(&out2.to_string_lossy()).unwrap();
        assert_eq!(lo[0].1, json!([["ספר", "commentary", [1, 3]]]));

        // a correction places the first pack's commentary on the second pack's book, links pointing in
        let cat = crate::okpack::open(&out2.to_string_lossy()).unwrap();
        let work = cat["books"].as_array().unwrap().iter().find(|b| b["title"] == "ביאור").unwrap()["work"].as_str().unwrap().to_string();
        let fx = dir.path().join("fx");
        std::fs::create_dir_all(&fx).unwrap();
        std::fs::write(fx.join("b.json"), json!({ "work": work, "links_out": [["פירוש", "commentary", [1, 2], "in"]] }).to_string()).unwrap();
        let r = crate::fixes::apply_dir(&out2, &fx).unwrap();
        assert_eq!(r["linked"], 1);
        *INDEX.lock() = None; // the pack changed within the same second: its size and time may not tell
        let (l1, l2, ty, _) = pair_for(&d2, &["פירוש"], &["ביאור"], None, None).unwrap().unwrap();
        assert_eq!((l1, l2, ty), (vec![3], vec![2], vec![0]));
        let (as_tgt, _) = pairs_touching(&d2, &["ביאור"], None).unwrap();
        assert_eq!(as_tgt.iter().map(|x| (x.0.as_str(), x.2 .0.clone())).collect::<Vec<_>>(), vec![("פירוש", vec![3])]);
        // its own links out stay, in their direction
        let (l1, l2, _, _) = pair_for(&d2, &["ביאור"], &["ספר"], None, None).unwrap().unwrap();
        assert_eq!((l1, l2), (vec![2], vec![4]));
    }

    #[test]
    fn a_link_serves_only_the_book_whose_lines_it_counts() {
        let dir = tempfile::tempdir().unwrap();
        // two packs with a book of the same title, divided otherwise, each with its own commentary of one name
        let pack = |id: &str, text: &str, comm: &str, links: &str| {
            let books = dir.path().join(id);
            std::fs::create_dir_all(&books).unwrap();
            std::fs::write(books.join("ספר.txt"), text).unwrap();
            std::fs::write(books.join("פירוש.txt"), comm).unwrap();
            std::fs::write(books.join("פירוש_links.json"), links).unwrap();
            let out = dir.path().join(format!("{id}.okpack"));
            crate::okpack::build_from_otzaria(&crate::okpack::OtzariaSource { books, metadata: None, work_prefix: id.into(), source: "t".into(), license: "t".into() }, &out, crate::okpack::PackMeta { id: id.into(), ..Default::default() })
                .unwrap();
            out.to_string_lossy().to_string()
        };
        let one = pack(
            "one",
            "<h1>ספר</h1>\nא\nב\nג\n",
            "<h1>פירוש</h1>\nעל א\nעל ג\n",
            r#"[{"line_index_1":2,"line_index_2":2,"path_2":"ספר.txt","Conection Type":"commentary"},{"line_index_1":3,"line_index_2":4,"path_2":"ספר.txt","Conection Type":"commentary"}]"#,
        );
        let two = pack("two", "<h1>ספר</h1>\nא ב\nג\n", "<h1>פירוש</h1>\nעל ג\n", r#"[{"line_index_1":2,"line_index_2":3,"path_2":"ספר.txt","Conection Type":"commentary"}]"#);
        let id = |p: &str, t: &str| crate::okpack::open(p).unwrap()["books"].as_array().unwrap().iter().find(|b| b["title"] == t).unwrap()["id"].as_i64().unwrap();
        let d = format!("{PREFIX}\n{one}\n{two}");
        // the list of pairs has the two titles once, and with no book said the pair with more links serves
        assert_eq!(summary(&d).unwrap()["pairs"], json!([["פירוש", "ספר", 2, 2, 0, false]]));
        assert_eq!(pair_for(&d, &["פירוש"], &["ספר"], None, None).unwrap().unwrap().1, vec![2, 4]);
        for (p, lines) in [(&one, vec![2, 4]), (&two, vec![3])] {
            let own = Some((p.as_str(), id(p, "ספר")));
            let (as_tgt, _) = pairs_touching(&d, &["ספר"], own).unwrap();
            assert_eq!(as_tgt.iter().map(|x| x.2 .1.clone()).collect::<Vec<_>>(), vec![lines.clone()]);
            assert_eq!(pair_for(&d, &["פירוש"], &["ספר"], Some((p, id(p, "פירוש"))), own).unwrap().unwrap().1, lines);
        }
        // one pack's commentary on the other's text: no lines of it are known
        assert!(pair_for(&d, &["פירוש"], &["ספר"], Some((&one, id(&one, "פירוש"))), Some((&two, id(&two, "ספר")))).unwrap().is_none());
    }
}

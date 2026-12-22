//! The search the index answers by itself (corpus.rs, the index's format since version 5).
//!
//! The index keeps every word of a line as the search reads it, at its place in the line. So a search is answered
//! in three steps, none of which opens a book:
//! 1. each word of the search becomes the words of the index's dictionary that it takes (`forms`): a pattern finds
//!    the few that may (the prefixes, the spellings and the endings are a regular expression over the dictionary),
//!    and the search's own matcher (`rsearch::Term::test`) decides each — so the index and the matcher that reads a
//!    line can never disagree about a word;
//! 2. the lines that have a form of every word, and none of the words that must not be there, are the candidates
//!    (sets of documents, `Bits`);
//! 3. for a search of several words, the places of the words in each candidate decide by the search's own rule
//!    (`rsearch::Search::place`: distance, order, gaps, one sentence), several parts of the index side by side.
//!
//! What comes out is every line found (`SegFound`: the document and how well it answers), and for each word the
//! forms it was found in with their counts. The lines' text is read only for the results shown (corpus.rs, `rows`).

use crate::corpus::{F, T_HEAD, T_NOTES, T_SENT};
use crate::rsearch::{Search, Term as STerm};
use anyhow::Result;
use parking_lot::Mutex;
use rayon::prelude::*;
use std::collections::HashMap;
use std::sync::Arc;
use tantivy::postings::{Postings, TermInfo};
use tantivy::schema::IndexRecordOption;
use tantivy::{DocSet, InvertedIndexReader, SegmentReader, TERMINATED};

/// A set of a segment's documents.
#[derive(Clone)]
pub(crate) struct Bits {
    w: Vec<u64>,
    n: u32,
}
impl Bits {
    pub fn new(n: u32) -> Bits {
        Bits { w: vec![0; (n as usize).div_ceil(64)], n }
    }
    pub fn full(n: u32) -> Bits {
        let mut b = Bits { w: vec![!0; (n as usize).div_ceil(64)], n };
        b.trim();
        b
    }
    fn trim(&mut self) {
        let r = self.n as usize % 64;
        if r > 0 {
            if let Some(l) = self.w.last_mut() {
                *l &= (1u64 << r) - 1;
            }
        }
    }
    #[inline]
    pub fn set(&mut self, d: u32) {
        self.w[(d >> 6) as usize] |= 1 << (d & 63);
    }
    #[inline]
    pub fn get(&self, d: u32) -> bool {
        self.w[(d >> 6) as usize] >> (d & 63) & 1 == 1
    }
    /// the documents from `a` up to `b`
    pub fn set_range(&mut self, a: u32, b: u32) {
        let mut d = a;
        while d < b && d & 63 != 0 {
            self.set(d);
            d += 1;
        }
        while d + 64 <= b {
            self.w[(d >> 6) as usize] = !0;
            d += 64;
        }
        while d < b {
            self.set(d);
            d += 1;
        }
    }
    pub fn and(&mut self, o: &Bits) {
        for (a, b) in self.w.iter_mut().zip(&o.w) {
            *a &= b;
        }
    }
    pub fn and_not(&mut self, o: &Bits) {
        for (a, b) in self.w.iter_mut().zip(&o.w) {
            *a &= !b;
        }
    }
    pub fn count(&self) -> u64 {
        self.w.iter().map(|x| x.count_ones() as u64).sum()
    }
    pub fn is_empty(&self) -> bool {
        self.w.iter().all(|x| *x == 0)
    }
    /// the first document of the set from `from` on
    pub fn next(&self, from: u32) -> Option<u32> {
        if from >= self.n {
            return None;
        }
        let mut i = (from >> 6) as usize;
        let mut x = self.w[i] & (!0u64 << (from & 63));
        loop {
            if x != 0 {
                return Some((i as u32) << 6 | x.trailing_zeros());
            }
            i += 1;
            if i >= self.w.len() {
                return None;
            }
            x = self.w[i];
        }
    }
    pub fn iter(&self) -> impl Iterator<Item = u32> + '_ {
        self.w.iter().enumerate().flat_map(|(i, &x)| {
            let mut x = x;
            std::iter::from_fn(move || {
                if x == 0 {
                    return None;
                }
                let t = x.trailing_zeros();
                x &= x - 1;
                Some((i as u32) << 6 | t)
            })
        })
    }
}

/// A word of the index's dictionary that a word of the search takes.
pub(crate) struct Form {
    pub word: String,
    info: TermInfo,
    /// the word as it was typed
    pub exact: bool,
}
impl Form {
    pub fn docs(&self) -> u32 {
        self.info.doc_freq
    }
}

/// The forms of the last words searched, by the part of the index and the word with its additions: the pages of
/// one search, and the next search of the same words, ask again.
#[derive(Default)]
struct FormsKept {
    by: HashMap<String, Arc<Vec<Form>>>,
    /// how many forms `by` holds in all
    forms: usize,
}
/// How many forms are kept at most (a form is ~100 bytes: its word and where the index has its lines). A word
/// with its additions has tens to thousands of them, a pattern like `*ות` hundreds of thousands — and a search
/// typed letter by letter asks for the forms of every word on the way, in every part of the index.
const KEEP_FORMS: usize = 300_000;

impl FormsKept {
    /// Keeps the forms of one word, within `max` forms in all: when they do not fit beside what is kept, what
    /// was kept goes; forms that are more than `max` by themselves are not kept at all (the search that asked has
    /// them).
    fn put(&mut self, key: String, forms: &Arc<Vec<Form>>, max: usize) {
        if forms.len() > max {
            return;
        }
        if let Some(was) = self.by.remove(&key) {
            self.forms -= was.len();
        }
        if self.forms + forms.len() > max {
            *self = Default::default();
        }
        self.forms += forms.len();
        self.by.insert(key, forms.clone());
    }
}

fn kept() -> &'static Mutex<FormsKept> {
    static K: std::sync::OnceLock<Mutex<FormsKept>> = std::sync::OnceLock::new();
    K.get_or_init(Default::default)
}

/// Nothing was searched for a while (`rest.rs`): the forms kept are given back.
pub(crate) fn rest() {
    *kept().lock() = Default::default();
}

/// The words of the dictionary that `t` takes, most lines first.
pub(crate) fn forms(seg: &SegmentReader, inv: &InvertedIndexReader, field: u32, t: &STerm, sig: &str) -> Result<Arc<Vec<Form>>> {
    let key = format!("{}|{field}|{sig}", seg.segment_id().uuid_string());
    if let Some(f) = kept().lock().by.get(&key) {
        return Ok(f.clone());
    }
    let dict = inv.terms();
    let mut out: Vec<Form> = vec![];
    match t.dict_patterns() {
        Some(pats) => {
            // (a word two of the patterns find is taken once)
            let mut seen: std::collections::HashSet<Vec<u8>> = Default::default();
            let many = pats.len() > 1;
            for p in pats {
                // a pattern the dictionary cannot read finds nothing (the matcher's own would have found nothing either)
                let Ok(re) = tantivy_fst::Regex::new(&p) else { continue };
                let mut st = dict.search(re).into_stream()?;
                while st.advance() {
                    let k = st.key();
                    // (the index's own marks begin with a character no word has)
                    if k.first() == Some(&1) || (many && !seen.insert(k.to_vec())) {
                        continue;
                    }
                    let Ok(w) = std::str::from_utf8(k) else { continue };
                    if t.test(w) {
                        out.push(Form { word: w.to_string(), info: st.value().clone(), exact: t.typed(w) });
                    }
                }
            }
        }
        // a word sought approximately: every word of the dictionary is tested, the dictionary in parts side by side
        None => {
            let cuts = dict_cuts();
            let spec = t.spec();
            let parts: Vec<Result<Vec<Form>>> = crate::corpus::search_pool().install(|| {
                (0..cuts.len() + 1)
                    .into_par_iter()
                    .map(|i| {
                        let t = STerm::new(&spec);
                        let mut b = dict.range();
                        if i > 0 {
                            b = b.ge(cuts[i - 1].as_bytes());
                        }
                        if i < cuts.len() {
                            b = b.lt(cuts[i].as_bytes());
                        }
                        let mut st = b.into_stream()?;
                        let mut v = vec![];
                        while st.advance() {
                            let k = st.key();
                            if k.first() == Some(&1) {
                                continue;
                            }
                            let Ok(w) = std::str::from_utf8(k) else { continue };
                            if t.test(w) {
                                v.push(Form { word: w.to_string(), info: st.value().clone(), exact: t.typed(w) });
                            }
                        }
                        Ok(v)
                    })
                    .collect()
            });
            for p in parts {
                out.extend(p?);
            }
        }
    }
    out.sort_by(|a, b| b.info.doc_freq.cmp(&a.info.doc_freq).then_with(|| a.word.cmp(&b.word)));
    let out = Arc::new(out);
    kept().lock().put(key, &out, KEEP_FORMS);
    crate::rest::used();
    Ok(out)
}

/// Where the dictionary is cut for reading it in parts: before each second letter of the alphabet.
fn dict_cuts() -> Vec<String> {
    ('א'..='ת').step_by(2).map(|c| c.to_string()).collect()
}

/// The documents that hold one of the forms.
fn docs_of(inv: &InvertedIndexReader, forms: &[Form], max_doc: u32) -> Result<Bits> {
    let mut b = Bits::new(max_doc);
    for f in forms {
        let mut p = inv.read_block_postings_from_terminfo(&f.info, IndexRecordOption::Basic)?;
        loop {
            let d = p.docs();
            if d.is_empty() {
                break;
            }
            for &x in d {
                b.set(x);
            }
            p.advance();
        }
    }
    Ok(b)
}
/// The documents that hold one of the index's own marks (`T_HEAD`, `T_NOTES`).
fn mark_docs(inv: &InvertedIndexReader, mark: &str, max_doc: u32) -> Result<Bits> {
    let mut b = Bits::new(max_doc);
    if let Some(info) = inv.terms().get(mark.as_bytes())? {
        let mut p = inv.read_block_postings_from_terminfo(&info, IndexRecordOption::Basic)?;
        loop {
            let d = p.docs();
            if d.is_empty() {
                break;
            }
            for &x in d {
                b.set(x);
            }
            p.advance();
        }
    }
    Ok(b)
}

/// The lines of one part of the index that answer a search.
#[derive(Default)]
pub(crate) struct SegFound {
    /// the documents, in their order
    pub docs: Vec<u32>,
    /// how well each answers (`Search::relevance`)
    pub rel: Vec<u8>,
    /// for each word of the search, the forms it was found in and in how many of the lines found
    pub found: Vec<HashMap<String, u32>>,
}

/// a form's place in a document: (document, place, the form's number among its word's)
type At = (u32, u32, u32);

/// Every place of the forms in the candidate documents from `lo` up to `hi`, by document and place.
fn places(inv: &InvertedIndexReader, forms: &[Form], which: &[usize], cand: &Bits, lo: u32, hi: u32, out: &mut Vec<At>) -> Result<()> {
    let mut buf: Vec<u32> = vec![];
    for &fi in which {
        let mut p = inv.read_postings_from_terminfo(&forms[fi].info, IndexRecordOption::WithFreqsAndPositions)?;
        let mut d = if p.doc() < lo { p.seek(lo) } else { p.doc() };
        while d < hi && d != TERMINATED {
            if cand.get(d) {
                p.positions(&mut buf);
                out.extend(buf.iter().map(|&x| (d, x, fi as u32)));
                d = p.advance();
            } else {
                match cand.next(d + 1) {
                    Some(nd) if nd < hi => d = p.seek(nd),
                    _ => break,
                }
            }
        }
    }
    Ok(())
}

/// A form found in few lines is read once for the whole part of the index (its places are few); one found in many
/// is read again by each of the parts searched side by side, from where that part begins.
const SMALL_FORM: u32 = 4096;

/// The lines of one field (`inv`: the lines' words, or the words of the lines that have notes with the notes')
/// that answer the search, among `universe`.
fn field_found(seg: &SegmentReader, inv: &InvertedIndexReader, field: u32, s: &Search, universe: &Bits, pool: &rayon::ThreadPool) -> Result<SegFound> {
    let max_doc = seg.max_doc();
    let nt = s.terms.len();
    let mut out = SegFound { found: vec![HashMap::new(); nt], ..Default::default() };
    // 1. the dictionary's words for each word of the search
    let mut fs: Vec<Arc<Vec<Form>>> = Vec::with_capacity(nt);
    for (i, t) in s.terms.iter().enumerate() {
        let f = forms(seg, inv, field, t, &s.term_sig(i))?;
        if f.is_empty() {
            return Ok(out);
        }
        fs.push(f);
    }
    // 2. the lines that have them all: the rarest word first, so a word nobody wrote ends the search at once
    let mut order: Vec<usize> = (0..nt).collect();
    order.sort_by_key(|&i| fs[i].iter().map(|f| f.docs() as u64).sum::<u64>());
    let mut cand = universe.clone();
    let mut first_bits: Option<Bits> = None;
    for &i in &order {
        let b = docs_of(inv, &fs[i], max_doc)?;
        cand.and(&b);
        if nt == 1 {
            first_bits = Some(b);
        }
        if cand.is_empty() {
            return Ok(out);
        }
    }
    for (i, t) in s.nots().iter().enumerate() {
        let f = forms(seg, inv, field, t, &s.not_sig(i))?;
        if !f.is_empty() {
            cand.and_not(&docs_of(inv, &f, max_doc)?);
        }
    }
    if cand.is_empty() {
        return Ok(out);
    }
    // one word: every such line is found; it answers best where the word stands as it was typed
    if nt == 1 {
        let exact: Vec<&Form> = fs[0].iter().filter(|f| f.exact).collect();
        let mut eb = Bits::new(max_doc);
        for f in &exact {
            let mut p = inv.read_block_postings_from_terminfo(&f.info, IndexRecordOption::Basic)?;
            loop {
                let d = p.docs();
                if d.is_empty() {
                    break;
                }
                for &x in d {
                    eb.set(x);
                }
                p.advance();
            }
        }
        let (r_exact, r_other) = (Search::relevance(&[0], 1) as u8, Search::relevance(&[0], 0) as u8);
        out.docs = cand.iter().collect();
        out.rel = out.docs.iter().map(|&d| if eb.get(d) { r_exact } else { r_other }).collect();
        // the forms' counts: as the dictionary says when nothing narrowed the lines, else counted
        let whole = first_bits.map(|b| b.count() == out.docs.len() as u64).unwrap_or(false);
        for f in fs[0].iter() {
            let n = if whole {
                f.docs()
            } else {
                let mut n = 0;
                let mut p = inv.read_block_postings_from_terminfo(&f.info, IndexRecordOption::Basic)?;
                loop {
                    let d = p.docs();
                    if d.is_empty() {
                        break;
                    }
                    n += d.iter().filter(|&&x| cand.get(x)).count() as u32;
                    p.advance();
                }
                n
            };
            if n > 0 {
                out.found[0].insert(f.word.clone(), n);
            }
        }
        return Ok(out);
    }
    // 3. several words: their places in each candidate line decide
    let want_sent = s.q.range == "sent";
    let sent_info = if want_sent { inv.terms().get(T_SENT.as_bytes())? } else { None };
    // the forms found in few lines, read once: all their places in the candidates
    let mut small: Vec<Vec<At>> = vec![vec![]; nt];
    let mut big: Vec<Vec<usize>> = vec![vec![]; nt];
    for i in 0..nt {
        let (sm, bg): (Vec<usize>, Vec<usize>) = (0..fs[i].len()).partition(|&k| fs[i][k].docs() <= SMALL_FORM);
        places(inv, &fs[i], &sm, &cand, 0, max_doc, &mut small[i])?;
        small[i].sort_unstable();
        big[i] = bg;
    }
    // parts of about the same number of candidates, searched side by side
    let total = cand.count();
    let parts_n = ((total / 3000) as usize).clamp(1, pool.current_num_threads() * 4);
    let mut bounds: Vec<u32> = vec![0];
    if parts_n > 1 {
        let per = total.div_ceil(parts_n as u64);
        let mut acc = 0u64;
        for (wi, w) in cand.w.iter().enumerate() {
            acc += w.count_ones() as u64;
            if acc >= per {
                bounds.push(((wi + 1) as u32) << 6);
                acc = 0;
            }
        }
    }
    if *bounds.last().unwrap() < max_doc {
        bounds.push(max_doc);
    }
    let ranges: Vec<(u32, u32)> = bounds.windows(2).map(|b| (b[0], b[1].min(max_doc))).filter(|r| r.0 < r.1).collect();
    type Part = (Vec<u32>, Vec<u8>, Vec<HashMap<u32, u32>>);
    let rule = s.placer();
    let eval = |&(lo, hi): &(u32, u32)| -> Result<Part> {
        let mut at: Vec<Vec<At>> = Vec::with_capacity(nt);
        for i in 0..nt {
            let a = small[i].partition_point(|x| x.0 < lo);
            let b = small[i].partition_point(|x| x.0 < hi);
            let mut v: Vec<At> = small[i][a..b].to_vec();
            if !big[i].is_empty() {
                places(inv, &fs[i], &big[i], &cand, lo, hi, &mut v)?;
                v.sort_unstable();
            }
            at.push(v);
        }
        // where sentences begin in each candidate line
        let mut sents: Vec<(u32, u32)> = vec![];
        if let Some(info) = &sent_info {
            let mut p = inv.read_postings_from_terminfo(info, IndexRecordOption::WithFreqsAndPositions)?;
            let mut buf = vec![];
            let mut d = if p.doc() < lo { p.seek(lo) } else { p.doc() };
            while d < hi && d != TERMINATED {
                if cand.get(d) {
                    p.positions(&mut buf);
                    sents.extend(buf.iter().map(|&x| (d, x)));
                    d = p.advance();
                } else {
                    match cand.next(d + 1) {
                        Some(nd) if nd < hi => d = p.seek(nd),
                        _ => break,
                    }
                }
            }
        }
        let mut docs = vec![];
        let mut rel = vec![];
        let mut found: Vec<HashMap<u32, u32>> = vec![HashMap::new(); nt];
        let mut cur = vec![0usize; nt];
        let mut sc = 0usize;
        let mut pos: Vec<Vec<usize>> = vec![vec![]; nt];
        let mut d = match cand.next(lo) {
            Some(d) if d < hi => d,
            _ => return Ok((docs, rel, found)),
        };
        loop {
            let mut ends = vec![0usize; nt];
            for i in 0..nt {
                while cur[i] < at[i].len() && at[i][cur[i]].0 < d {
                    cur[i] += 1;
                }
                let mut e = cur[i];
                pos[i].clear();
                while e < at[i].len() && at[i][e].0 == d {
                    // (two forms of one word never stand at one place; were they to, the place counts once)
                    if pos[i].last() != Some(&(at[i][e].1 as usize)) {
                        pos[i].push(at[i][e].1 as usize);
                    }
                    e += 1;
                }
                ends[i] = e;
            }
            while sc < sents.len() && sents[sc].0 < d {
                sc += 1;
            }
            let mut se = sc;
            while se < sents.len() && sents[se].0 == d {
                se += 1;
            }
            let marks = &sents[sc..se];
            if pos.iter().all(|p| !p.is_empty()) {
                // the sentence of a place: how many sentences began up to it
                let sent_of = |p: usize| marks.partition_point(|m| m.1 as usize <= p);
                if let Some(hit) = rule.place(&pos, &sent_of) {
                    let mut exact = 0;
                    for (i, &k) in hit.iter().enumerate() {
                        if let Some(x) = at[i][cur[i]..ends[i]].iter().find(|x| x.1 as usize == k) {
                            *found[i].entry(x.2).or_insert(0) += 1;
                            if fs[i][x.2 as usize].exact {
                                exact += 1;
                            }
                        }
                    }
                    docs.push(d);
                    rel.push(Search::relevance(&hit, exact).min(255) as u8);
                }
            }
            cur.copy_from_slice(&ends);
            match cand.next(d + 1) {
                Some(nd) if nd < hi => d = nd,
                _ => break,
            }
        }
        Ok((docs, rel, found))
    };
    let parts: Vec<Result<Part>> = if ranges.len() > 1 { pool.install(|| ranges.par_iter().map(eval).collect()) } else { ranges.iter().map(eval).collect() };
    for p in parts {
        let (docs, rel, found) = p?;
        out.docs.extend(docs);
        out.rel.extend(rel);
        for (i, m) in found.into_iter().enumerate() {
            for (k, n) in m {
                *out.found[i].entry(fs[i][k as usize].word.clone()).or_insert(0) += n;
            }
        }
    }
    Ok(out)
}

/// The lines of one part of the index that answer the search, among the documents `allowed` (None = all of them).
pub(crate) fn seg_found(seg: &SegmentReader, f: &F, s: &Search, allowed: Option<&Bits>, pool: &rayon::ThreadPool) -> Result<SegFound> {
    let max_doc = seg.max_doc();
    if max_doc == 0 {
        return Ok(SegFound::default());
    }
    let inv = seg.inverted_index(f.w)?;
    let mut universe = match allowed {
        Some(b) => b.clone(),
        None => Bits::full(max_doc),
    };
    if let Some(alive) = seg.alive_bitset() {
        for d in 0..max_doc {
            if universe.get(d) && !alive.is_alive(d) {
                universe.w[(d >> 6) as usize] &= !(1 << (d & 63));
            }
        }
    }
    if !s.q.heads {
        universe.and_not(&mark_docs(&inv, T_HEAD, max_doc)?);
    }
    if !s.q.notes {
        return field_found(seg, &inv, f.w.field_id(), s, &universe, pool);
    }
    // with the notes: a line that has notes is read with them (the field `n`), every other line as it is
    let inv_n = seg.inverted_index(f.n)?;
    let noted = mark_docs(&inv_n, T_NOTES, max_doc)?;
    let mut plain = universe.clone();
    plain.and_not(&noted);
    let mut with = universe;
    with.and(&noted);
    let a = field_found(seg, &inv, f.w.field_id(), s, &plain, pool)?;
    if with.is_empty() {
        return Ok(a);
    }
    let b = field_found(seg, &inv_n, f.n.field_id(), s, &with, pool)?;
    // the two in the documents' order
    let mut out = SegFound { found: a.found, ..Default::default() };
    for (i, m) in b.found.into_iter().enumerate() {
        for (k, n) in m {
            *out.found[i].entry(k).or_insert(0) += n;
        }
    }
    let (mut i, mut j) = (0, 0);
    while i < a.docs.len() || j < b.docs.len() {
        if j >= b.docs.len() || (i < a.docs.len() && a.docs[i] < b.docs[j]) {
            out.docs.push(a.docs[i]);
            out.rel.push(a.rel[i]);
            i += 1;
        } else {
            out.docs.push(b.docs[j]);
            out.rel.push(b.rel[j]);
            j += 1;
        }
    }
    Ok(out)
}

/// The documents in which the words stand one right after the other, each word one of its forms (`runs`: for each
/// word of the run, the words of the dictionary it may be) — for the parallels' seeds. At most `max` are told
/// (None = all), and how many there are up to that.
pub(crate) fn phrase_docs(seg: &SegmentReader, f: &F, run: &[Vec<String>], max: Option<usize>) -> Result<Vec<u32>> {
    let max_doc = seg.max_doc();
    let inv = seg.inverted_index(f.w)?;
    let dict = inv.terms();
    let mut fs: Vec<Vec<Form>> = vec![];
    for words in run {
        let mut v = vec![];
        for w in words {
            if let Some(info) = dict.get(w.as_bytes())? {
                v.push(Form { word: w.clone(), info, exact: true });
            }
        }
        if v.is_empty() {
            return Ok(vec![]);
        }
        fs.push(v);
    }
    let mut cand = Bits::full(max_doc);
    if let Some(alive) = seg.alive_bitset() {
        for d in 0..max_doc {
            if !alive.is_alive(d) {
                cand.w[(d >> 6) as usize] &= !(1 << (d & 63));
            }
        }
    }
    let mut order: Vec<usize> = (0..fs.len()).collect();
    order.sort_by_key(|&i| fs[i].iter().map(|f| f.docs() as u64).sum::<u64>());
    for &i in &order {
        cand.and(&docs_of(&inv, &fs[i], max_doc)?);
        if cand.is_empty() {
            return Ok(vec![]);
        }
    }
    let mut at: Vec<Vec<At>> = vec![];
    for v in &fs {
        let mut a = vec![];
        let all: Vec<usize> = (0..v.len()).collect();
        places(&inv, v, &all, &cand, 0, max_doc, &mut a)?;
        a.sort_unstable();
        at.push(a);
    }
    let mut out = vec![];
    let mut cur = vec![0usize; fs.len()];
    for d in cand.iter() {
        let mut sl: Vec<&[At]> = vec![];
        for i in 0..fs.len() {
            while cur[i] < at[i].len() && at[i][cur[i]].0 < d {
                cur[i] += 1;
            }
            let mut e = cur[i];
            while e < at[i].len() && at[i][e].0 == d {
                e += 1;
            }
            sl.push(&at[i][cur[i]..e]);
            cur[i] = e;
        }
        let ok = sl[0].iter().any(|x| (1..sl.len()).all(|k| sl[k].binary_search_by_key(&(x.1 + k as u32), |y| y.1).is_ok()));
        if ok {
            out.push(d);
            if max.is_some_and(|m| out.len() > m) {
                break;
            }
        }
    }
    Ok(out)
}

/// The words of the dictionary that a regular expression (over a whole word) takes and `keep` keeps.
pub(crate) fn dict_words(seg: &SegmentReader, f: &F, pattern: &str, keep: &dyn Fn(&str) -> bool) -> Result<Vec<String>> {
    let inv = seg.inverted_index(f.w)?;
    let Ok(re) = tantivy_fst::Regex::new(pattern) else { return Ok(vec![]) };
    let mut st = inv.terms().search(re).into_stream()?;
    let mut out = vec![];
    while st.advance() {
        if let Ok(w) = std::str::from_utf8(st.key()) {
            if keep(w) {
                out.push(w.to_string());
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn some(n: usize) -> Arc<Vec<Form>> {
        Arc::new((0..n).map(|i| Form { word: format!("מילה{i}"), info: TermInfo { doc_freq: 1, postings_range: 0..0, positions_range: 0..0 }, exact: false }).collect())
    }

    #[test]
    fn the_forms_kept_are_bounded_by_how_many_they_are() {
        let mut k = FormsKept::default();
        k.put("א".into(), &some(40), 100);
        k.put("ב".into(), &some(50), 100);
        assert_eq!((k.by.len(), k.forms), (2, 90));
        // the same word again is counted once
        k.put("ב".into(), &some(50), 100);
        assert_eq!((k.by.len(), k.forms), (2, 90));
        // what does not fit beside the rest takes its place
        k.put("ג".into(), &some(30), 100);
        assert_eq!((k.by.len(), k.forms), (1, 30));
        // and a word with more forms than may be kept at all leaves what is kept as it was
        k.put("ד".into(), &some(101), 100);
        assert_eq!((k.by.len(), k.forms), (1, 30));
        assert!(k.by.contains_key("ג"));
    }
}

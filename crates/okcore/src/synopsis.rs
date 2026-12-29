//! Comparing texts word by word and paragraph by paragraph (reader/src/07-excel-synopsis.js,
//! 15-alignment.js): the Excel files of the Friedberg synopsis, aligning the words of every witness to
//! the first one, and aligning the paragraphs of a source and its translation.

use crate::booktext::{zip_entry, Tree};
use crate::contract::{lenient, Untyped};
use crate::hebnum::{js_space, strip_all_marks};
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;

fn ulen(s: &str) -> usize {
    s.encode_utf16().count()
}
fn final_plain(c: char) -> char {
    match c {
        'ך' => 'כ',
        'ם' => 'מ',
        'ן' => 'נ',
        'ף' => 'פ',
        'ץ' => 'צ',
        c => c,
    }
}
fn loose(s: String) -> String {
    if ulen(&s) <= 2 {
        return s;
    }
    let mut it = s.chars();
    let f = it.next().unwrap();
    std::iter::once(f).chain(it.filter(|c| *c != 'ו' && *c != 'י')).collect()
}
/// the reader's synN: Hebrew letters only, no final forms
fn syn_n(w: &str) -> String {
    strip_all_marks(w).chars().filter(|c| ('א'..='ת').contains(c)).map(final_plain).collect()
}

// ---------------------------------------------------------------- Excel

/// The sheets of an xlsx file: [{ name, rows: [[cell, …], …] }] (empty places are null).
pub fn read_xlsx(path: &str) -> Result<Value> {
    let buf = std::fs::read(path)?;
    let wb = Tree::parse(&zip_entry(&buf, "xl/workbook.xml")?.ok_or_else(|| anyhow!("לא קובץ Excel"))?)?;
    let rels = Tree::parse(&zip_entry(&buf, "xl/_rels/workbook.xml.rels")?.unwrap_or_else(|| "<r/>".into()))?;
    let by = |t: &Tree, name: &str| {
        let mut v = vec![];
        t.desc(0, &|n| n.local == name, &mut v);
        v
    };
    let mut rel: HashMap<String, String> = HashMap::new();
    for r in by(&rels, "Relationship") {
        if let (Some(id), Some(t)) = (rels.attr(r, "Id"), rels.attr(r, "Target")) {
            rel.insert(id.to_string(), t.to_string());
        }
    }
    let text_of = |t: &Tree, n: usize| {
        let mut s = String::new();
        t.text_content(n, &mut s);
        s
    };
    let shared: Vec<String> = match zip_entry(&buf, "xl/sharedStrings.xml")? {
        Some(x) => {
            let t = Tree::parse(&x)?;
            by(&t, "si")
                .into_iter()
                .map(|si| {
                    let mut ts = vec![];
                    t.desc(si, &|n| n.local == "t", &mut ts);
                    ts.into_iter().map(|x| text_of(&t, x)).collect::<String>()
                })
                .collect()
        }
        None => vec![],
    };
    let col_idx = |r: &str| -> i64 {
        let mut n: i64 = 0;
        for c in r.chars().filter(|c| !c.is_ascii_digit()) {
            n = n * 26 + c as i64 - 64;
        }
        n - 1
    };
    let mut sheets = vec![];
    for sh in by(&wb, "sheet") {
        let rid = wb.attr(sh, "r:id").or_else(|| wb.nodes[sh].attrs.iter().find(|(k, _)| k.ends_with(":id")).map(|(_, v)| v.as_str())).unwrap_or("");
        let mut target = rel.get(rid).cloned().unwrap_or_default();
        target = target.trim_start_matches('/').to_string();
        if !target.starts_with("xl/") {
            target = format!("xl/{target}");
        }
        let Some(sx) = zip_entry(&buf, &target)? else { continue };
        let d = Tree::parse(&sx)?;
        let mut rows: Vec<Vec<Value>> = vec![];
        for r in by(&d, "row") {
            let Some(ri) = d.attr(r, "r").and_then(|v| v.trim().parse::<usize>().ok()).filter(|&v| v > 0) else { continue };
            let ri = ri - 1;
            if rows.len() <= ri {
                rows.resize(ri + 1, vec![]);
            }
            let mut row: Vec<Value> = vec![];
            let mut cells = vec![];
            d.desc(r, &|n| n.local == "c", &mut cells);
            for c in cells {
                let t = d.attr(c, "t");
                let v = d.first(c, &|n| n.local == "v");
                let val = match t {
                    Some("s") => v.and_then(|v| text_of(&d, v).trim().parse::<usize>().ok()).and_then(|i| shared.get(i).cloned()).unwrap_or_default(),
                    Some("inlineStr") => {
                        let mut ts = vec![];
                        d.desc(c, &|n| n.local == "t", &mut ts);
                        ts.into_iter().map(|x| text_of(&d, x)).collect()
                    }
                    _ => v.map(|v| text_of(&d, v)).unwrap_or_default(),
                };
                let ci = col_idx(d.attr(c, "r").unwrap_or(""));
                if ci < 0 {
                    continue;
                }
                let ci = ci as usize;
                if row.len() <= ci {
                    row.resize(ci + 1, Value::Null);
                }
                row[ci] = json!(val);
            }
            rows[ri] = row;
        }
        sheets.push(json!({ "name": wb.attr(sh, "name").unwrap_or(""), "rows": rows }));
    }
    Ok(json!(sheets))
}

// ---------------------------------------------------------------- words of the witnesses

fn ws_words(t: &str) -> Vec<&str> {
    t.split(js_space).filter(|w| !w.is_empty()).collect()
}

/// The reader's alignRows: the words of every witness under the words of the first one.
pub fn align_rows(texts: &[String]) -> Value {
    let Some(base_idx) = texts.iter().position(|t| !t.is_empty()) else { return Value::Null };
    let base = ws_words(&texts[base_idx]);
    let nb: Vec<String> = base.iter().map(|w| loose(syn_n(w))).collect();
    let n = nb.len();
    let mut cols: Vec<Vec<String>> = vec![vec![String::new(); texts.len()]; n];
    let mut extra: Vec<Vec<Vec<String>>> = vec![vec![vec![]; texts.len()]; n];
    if n == 0 {
        return json!({ "cols": cols, "extra": extra, "baseIdx": base_idx });
    }
    for (j, t) in texts.iter().enumerate() {
        let w = ws_words(t);
        if w.is_empty() {
            continue;
        }
        let nw: Vec<String> = w.iter().map(|x| loose(syn_n(x))).collect();
        let m = nw.len();
        if n * m > 600000 {
            for (i, x) in w.iter().enumerate() {
                if i < n {
                    cols[i][j] = x.to_string();
                }
            }
            continue;
        }
        let mut dp = vec![vec![0u16; m + 1]; n + 1];
        for i in (0..n).rev() {
            for k in (0..m).rev() {
                dp[i][k] = if nb[i] == nw[k] { dp[i + 1][k + 1] + 1 } else { dp[i + 1][k].max(dp[i][k + 1]) };
            }
        }
        let (mut i, mut k) = (0, 0);
        while i < n && k < m {
            if nb[i] == nw[k] {
                cols[i][j] = w[k].to_string();
                i += 1;
                k += 1;
            } else if dp[i + 1][k] > dp[i][k + 1] {
                i += 1;
            } else if dp[i][k + 1] > dp[i + 1][k] {
                extra[i.saturating_sub(1)][j].push(w[k].to_string());
                k += 1;
            } else {
                cols[i][j] = w[k].to_string();
                i += 1;
                k += 1;
            }
        }
        while k < m {
            extra[n - 1][j].push(w[k].to_string());
            k += 1;
        }
    }
    json!({ "cols": cols, "extra": extra, "baseIdx": base_idx })
}

// ---------------------------------------------------------------- paragraphs

/// A paragraph of a text to align.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "AlignPar"))]
pub struct Par {
    pub text: String,
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<bool>"))]
    pub mtext: bool,
}

/// the reader's idxWords → looseW(normW(…)): the words of a paragraph, for comparing
fn par_words(s: &str) -> HashSet<String> {
    let t: String = strip_all_marks(s).chars().filter(|c| !matches!(c, '"' | '\'' | '׳' | '״' | '`')).collect();
    t.split(|c: char| !('א'..='ת').contains(&c)).filter(|w| ulen(w) >= 2).map(|w| loose(w.chars().map(final_plain).collect())).filter(|w| ulen(w) > 1).collect()
}

/// The reader's alignParagraphs: rows of [paragraphs of A, paragraphs of B], as [[from, to), [from, to)] index ranges.
pub fn align_pars(a: &[Par], b: &[Par]) -> Vec<[[usize; 2]; 2]> {
    let ta: Vec<HashSet<String>> = a.iter().map(|x| par_words(&x.text)).collect();
    let tb: Vec<HashSet<String>> = b.iter().map(|x| par_words(&x.text)).collect();
    let la: Vec<f64> = a.iter().map(|x| (ulen(&x.text) + 1) as f64).collect();
    let lb: Vec<f64> = b.iter().map(|x| (ulen(&x.text) + 1) as f64).collect();
    let sum_nm = |l: &[f64], p: &[Par]| l.iter().zip(p).fold(0.0, |s, (v, x)| s + if x.mtext { 0.0 } else { *v });
    let r_all = (sum_nm(&la, a) + 1.0) / (sum_nm(&lb, b) + 1.0);
    fn union(t: &[HashSet<String>], i: usize, n: usize) -> HashSet<&String> {
        t[i..i + n].iter().flatten().collect()
    }
    let sum = |l: &[f64], i: usize, n: usize| l[i..i + n].iter().fold(0.0, |s, v| s + v);
    let score = |i: usize, n: usize, j: usize, m: usize| -> f64 {
        let (ua, ub) = (union(&ta, i, n), union(&tb, j, m));
        let inter = ua.iter().filter(|w| ub.contains(*w)).count() as f64;
        let lex = inter / (ua.len().min(ub.len()).max(1) as f64).sqrt();
        let r = (sum(&la, i, n) / sum(&lb, j, m)) / r_all;
        let lp = -(r.ln().abs());
        let mut mt: i64 = 0;
        for k in i..i + n {
            if a[k].mtext {
                mt += 1;
            }
        }
        for k in j..j + m {
            if b[k].mtext {
                mt -= 1;
            }
        }
        lex * 2.0 + lp * 1.5 - (mt.abs() as f64) * 1.5 - ((n + m - 2) as f64) * 0.08 + 0.5
    };
    const GAP: f64 = -0.9;
    let (n, m) = (a.len(), b.len());
    let mut dp = vec![vec![f64::NEG_INFINITY; m + 1]; n + 1];
    let mut bk = vec![vec![(0usize, 0usize); m + 1]; n + 1];
    dp[0][0] = 0.0;
    let mut moves: Vec<(usize, usize)> = vec![(1, 0), (0, 1), (1, 1), (2, 2), (2, 3), (3, 2)];
    for k in 2..=7 {
        moves.push((k, 1));
        moves.push((1, k));
    }
    for i in 0..=n {
        for j in 0..=m {
            if dp[i][j] == f64::NEG_INFINITY {
                continue;
            }
            for &(x, y) in &moves {
                let (i2, j2) = (i + x, j + y);
                if i2 > n || j2 > m {
                    continue;
                }
                let s = dp[i][j]
                    + if x == 0 || y == 0 {
                        GAP * (x + y) as f64
                            + if x > 0 {
                                if a[i].mtext {
                                    0.6
                                } else {
                                    0.0
                                }
                            } else if b[j].mtext {
                                0.6
                            } else {
                                0.0
                            }
                    } else {
                        score(i, x, j, y)
                    };
                if s > dp[i2][j2] {
                    dp[i2][j2] = s;
                    bk[i2][j2] = (x, y);
                }
            }
        }
    }
    let mut rows = vec![];
    let (mut i, mut j) = (n, m);
    while i > 0 || j > 0 {
        let (x, y) = bk[i][j];
        rows.push([[i - x, i], [j - y, j]]);
        i -= x;
        j -= y;
    }
    rows.reverse();
    rows
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AlignRowsArgs {
    /// Sets of witnesses: in each, the text of every witness of one passage.
    sets: Vec<Vec<String>>,
}

/// `align_rows`: the words of each set's witnesses, a row a word of the first witness that has text (null for
/// a set with none).
pub(crate) fn align_rows_many(_: &Path, a: AlignRowsArgs) -> Result<Untyped> {
    Ok(Untyped(Value::Array(a.sets.iter().map(|t| align_rows(t)).collect())))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AlignParsArgs {
    /// Pairs of texts, each [the paragraphs of a source, the paragraphs of its translation].
    pairs: Vec<(Vec<Par>, Vec<Par>)>,
}

/// `align_pars`: for each pair, the groups of paragraphs that stand against one another, each
/// [[first, count] in the source, [first, count] in the translation].
pub(crate) fn align_pars_many(_: &Path, a: AlignParsArgs) -> Result<Vec<Vec<[[usize; 2]; 2]>>> {
    Ok(a.pairs.iter().map(|(x, y)| align_pars(x, y)).collect())
}

// ---------------------------------------------------------------- comparing texts word by word

/// the reader's cmpNorm: Hebrew letters and digits only, no final forms; full spelling loosened when asked
pub(crate) fn cmp_norm(w: &str, plene: bool) -> String {
    let s: String = strip_all_marks(w).chars().filter(|c| ('א'..='ת').contains(c) || c.is_ascii_digit()).map(final_plain).collect();
    if plene {
        loose(s)
    } else {
        s
    }
}

/// What is no difference in a comparison.
#[derive(Clone, Copy, Default)]
pub struct CmpOpts {
    /// niqqud, cantillation and punctuation
    pub ignore: bool,
    /// full and defective spelling
    pub plene: bool,
    /// a word written short (ר' / רבי, אומ' / אומר) and an acronym against its words (א"ל / אמר ליה)
    pub abbr: bool,
}

/// The kinds of a word of a text against the word of the first text at its place.
pub const SAME: u8 = 0;
/// the same word written otherwise: niqqud or punctuation, spelling, written short
pub const MINOR: u8 = 1;
pub const OTHER: u8 = 2;
pub const LACKS: u8 = 3;
pub const ADDED: u8 = 4;

/// One place of the comparison: a word of the first text and what every other text has against it, or (the
/// first text's word empty) words the other texts have between two of its words.
#[derive(Serialize, Clone, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct CmpCol {
    /// The words of every text at this place, the first text's first; a text may have several, or none.
    pub w: Vec<String>,
    /// The kind of each: 0 the same, 1 the same word written otherwise, 2 another word, 3 lacking, 4 added.
    pub k: Vec<u8>,
    /// The texts (by number) that begin a new paragraph at this place, inside the row.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub p: Option<Vec<usize>>,
}

/// A row of the comparison: a paragraph of the first text.
#[derive(Serialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct CmpRow {
    /// No text differs here.
    pub same: bool,
    pub cols: Vec<CmpCol>,
}

/// Several texts compared word by word.
#[derive(Serialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct TextsCompare {
    /// The places that differ, words side by side counted once.
    pub changes: usize,
    /// Of every text, how many of the first text's words it has as they are, in thousandths (the first: 1000).
    pub alike: Vec<u32>,
    pub rows: Vec<CmpRow>,
}

/// one word against another that the diff did not find equal: the same word written otherwise, or another
fn pair_kind(base: &str, wit: &str, o: CmpOpts) -> u8 {
    use crate::garsinan::{has_geresh, has_gershayim, letters, spelling_only};
    let (a, b) = (letters(base), letters(wit));
    if a.is_empty() || b.is_empty() {
        return if cmp_norm(base, false) == cmp_norm(wit, false) && !cmp_norm(base, false).is_empty() { MINOR } else { OTHER };
    }
    if a == b {
        // the digits of both are the same too, or they are two numbers
        return if cmp_norm(base, false) == cmp_norm(wit, false) { MINOR } else { OTHER };
    }
    let (sa, sb) = (has_geresh(base) && !has_gershayim(base), has_geresh(wit) && !has_gershayim(wit));
    if (sa && b.starts_with(&a)) || (sb && a.starts_with(&b)) {
        return if o.abbr { SAME } else { MINOR };
    }
    if spelling_only(&a, &b) {
        return MINOR;
    }
    OTHER
}

/// Several texts compared word by word (the tool השוואת נוסחים): `texts` are the paragraphs of each, and every text
/// is laid against the FIRST one (Myers' diff of the whole of it at once, so a long chapter with few changes is
/// quick; `aligned[t]` = text `t` already stands row against row with the first, and each row is compared alone).
/// The rows are the first text's paragraphs; a word of another text stands at the place of the first text's word
/// it was laid against, and words it has between two of them at a place of their own after the first.
pub fn texts_compare(texts: &[Vec<String>], aligned: &[bool], o: CmpOpts) -> TextsCompare {
    use crate::garsinan::{acronym_of, has_gershayim};
    use similar::{capture_diff_deadline, Algorithm, DiffOp};
    let nt = texts.len();
    let Some(base) = texts.first() else { return TextsCompare::default() };
    let is_aligned = |t: usize| aligned.get(t).copied().unwrap_or(false);
    let rows_n = (0..nt).filter(|&t| t == 0 || is_aligned(t)).map(|t| texts[t].len()).max().unwrap_or(0).max(1);
    let norm = |w: &str| {
        if o.ignore {
            let n = cmp_norm(w, o.plene);
            if n.is_empty() {
                w.to_string()
            } else {
                n
            }
        } else {
            w.to_string()
        }
    };
    // the first text's words: (row, place in the row, word)
    let wa: Vec<(usize, usize, &str)> = base.iter().enumerate().flat_map(|(r, p)| ws_words(p).into_iter().enumerate().map(move |(j, w)| (r, j, w))).collect();
    let na: Vec<String> = wa.iter().map(|x| norm(x.2)).collect();
    let mut in_row = vec![0usize; rows_n];
    for x in &wa {
        in_row[x.0] += 1;
    }
    // a row's slots: a gap, then for every word of the first text the word and the gap after it
    let empty = || CmpCol { w: vec![String::new(); nt], k: vec![SAME; nt], p: None };
    let mut rows: Vec<Vec<CmpCol>> = in_row.iter().map(|&n| vec![empty(); 2 * n + 1]).collect();
    for x in &wa {
        rows[x.0][2 * x.1 + 1].w[0] = x.2.to_string();
    }
    let mut alike = vec![1000u32; nt];
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
    for t in 1..nt {
        // the parts compared: (the first text's words, this text's words with their paragraphs, the row of a part
        // that has none of the first text's words)
        let mut parts: Vec<(std::ops::Range<usize>, Vec<(usize, &str)>, usize)> = vec![];
        if is_aligned(t) {
            let mut at = 0;
            for (r, &n) in in_row.iter().enumerate() {
                let ws = texts[t].get(r).map(|p| ws_words(p).into_iter().map(|w| (r, w)).collect()).unwrap_or_default();
                parts.push((at..at + n, ws, r));
                at += n;
            }
        } else {
            let ws = texts[t].iter().enumerate().flat_map(|(i, p)| ws_words(p).into_iter().map(move |w| (i, w))).collect();
            parts.push((0..wa.len(), ws, 0));
        }
        let mut same_words = 0usize;
        for (range, wb, lone) in parts {
            let nb: Vec<String> = wb.iter().map(|x| norm(x.1)).collect();
            let start = range.start;
            let mut last_par: Option<usize> = None;
            // a word of this text into a slot
            let mut put = |rows: &mut Vec<Vec<CmpCol>>, r: usize, slot: usize, j: usize, kind: u8| {
                let c = &mut rows[r][slot];
                if last_par.is_some_and(|p| p != wb[j].0) && !is_aligned(t) && !c.p.as_ref().is_some_and(|p| p.contains(&t)) {
                    c.p.get_or_insert_with(Vec::new).push(t);
                }
                last_par = Some(wb[j].0);
                if !c.w[t].is_empty() {
                    c.w[t].push(' ');
                }
                c.w[t].push_str(wb[j].1);
                c.k[t] = c.k[t].max(kind);
            };
            // the gap before the first text's word `i` of this part, or the part's own row when it has none
            let gap_at = |i: usize| -> (usize, usize) {
                if i > start {
                    (wa[i - 1].0, 2 * wa[i - 1].1 + 2)
                } else if i < range.end {
                    (wa[i].0, 2 * wa[i].1)
                } else {
                    (lone, 0)
                }
            };
            let word_at = |i: usize| (wa[i].0, 2 * wa[i].1 + 1);
            for op in capture_diff_deadline(Algorithm::Myers, &na[range.clone()], 0..range.len(), &nb, 0..nb.len(), Some(deadline)) {
                match op {
                    DiffOp::Equal { old_index, new_index, len } => {
                        for k in 0..len {
                            let (r, s) = word_at(start + old_index + k);
                            put(&mut rows, r, s, new_index + k, SAME);
                        }
                        same_words += len;
                    }
                    DiffOp::Delete { old_index, old_len, .. } => {
                        for i in start + old_index..start + old_index + old_len {
                            let (r, s) = word_at(i);
                            rows[r][s].k[t] = LACKS;
                        }
                    }
                    DiffOp::Insert { old_index, new_index, new_len } => {
                        let (r, s) = gap_at(start + old_index);
                        for j in new_index..new_index + new_len {
                            put(&mut rows, r, s, j, ADDED);
                        }
                    }
                    DiffOp::Replace { old_index, old_len, new_index, new_len } => {
                        let (mut i, mut j) = (start + old_index, new_index);
                        let (ie, je) = (i + old_len, new_index + new_len);
                        let short = if o.abbr { SAME } else { MINOR };
                        'pairs: while i < ie && j < je {
                            // an acronym against the words it stands for, on either side
                            if has_gershayim(wb[j].1) {
                                for n in (2..=(ie - i).min(5)).rev() {
                                    let words: Vec<String> = wa[i..i + n].iter().map(|x| x.2.to_string()).collect();
                                    if acronym_of(wb[j].1, &words) {
                                        let (r, s) = word_at(i);
                                        put(&mut rows, r, s, j, short);
                                        for x in i + 1..i + n {
                                            let (r, s) = word_at(x);
                                            rows[r][s].k[t] = short;
                                        }
                                        i += n;
                                        j += 1;
                                        continue 'pairs;
                                    }
                                }
                            }
                            if has_gershayim(wa[i].2) {
                                for n in (2..=(je - j).min(5)).rev() {
                                    let words: Vec<String> = wb[j..j + n].iter().map(|x| x.1.to_string()).collect();
                                    if acronym_of(wa[i].2, &words) {
                                        let (r, s) = word_at(i);
                                        for x in j..j + n {
                                            put(&mut rows, r, s, x, short);
                                        }
                                        i += 1;
                                        j += n;
                                        continue 'pairs;
                                    }
                                }
                            }
                            let (r, s) = word_at(i);
                            put(&mut rows, r, s, j, pair_kind(wa[i].2, wb[j].1, o));
                            i += 1;
                            j += 1;
                        }
                        if i < ie {
                            for x in i..ie {
                                let (r, s) = word_at(x);
                                rows[r][s].k[t] = LACKS;
                            }
                        } else if j < je {
                            // more words than the first text has here: after the last of its words replaced
                            let (r, s) = gap_at(ie);
                            let (r, s) = if ie > start { (wa[ie - 1].0, 2 * wa[ie - 1].1 + 2) } else { (r, s) };
                            for x in j..je {
                                put(&mut rows, r, s, x, ADDED);
                            }
                        }
                    }
                }
            }
        }
        alike[t] = if wa.is_empty() { 0 } else { (same_words * 1000 / wa.len()) as u32 };
    }
    // the places that have something: every word of the first text, and a gap only where a text has words
    let mut changes = 0;
    let out: Vec<CmpRow> = rows
        .into_iter()
        .map(|slots| {
            let cols: Vec<CmpCol> = slots.into_iter().enumerate().filter(|(s, c)| s % 2 == 1 || c.w.iter().any(|w| !w.is_empty())).map(|(_, c)| c).collect();
            let differs = |c: &CmpCol| c.k.iter().any(|&k| k != SAME);
            let mut run = false;
            for c in &cols {
                let d = differs(c);
                if d && !run {
                    changes += 1;
                }
                run = d;
            }
            CmpRow { same: !cols.iter().any(differs), cols }
        })
        .collect();
    TextsCompare { changes, alike, rows: out }
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct TextsCompareArgs {
    /// The paragraphs of every text; all are compared with the first.
    #[serde(default)]
    texts: Vec<Vec<String>>,
    /// The texts (by number) that already stand row against row with the first (a book whose lines are linked to
    /// its lines): each row is compared alone.
    #[serde(default, deserialize_with = "lenient::uints")]
    #[cfg_attr(test, ts(optional = nullable))]
    aligned: Option<Vec<u64>>,
    /// Niqqud, cantillation and punctuation are no difference.
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    ignore: Option<bool>,
    /// Full and defective spelling are no difference.
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    plene: Option<bool>,
    /// A word written short and an acronym against its words are no difference.
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    abbr: Option<bool>,
}

impl TextsCompareArgs {
    fn run(&self) -> TextsCompare {
        let al = self.aligned.clone().unwrap_or_default();
        let aligned: Vec<bool> = (0..self.texts.len()).map(|t| al.contains(&(t as u64))).collect();
        texts_compare(&self.texts, &aligned, CmpOpts { ignore: self.ignore.unwrap_or(false), plene: self.plene.unwrap_or(false), abbr: self.abbr.unwrap_or(false) })
    }
}

/// `texts_compare`: several texts word by word against the first (see [`texts_compare`]).
pub(crate) fn texts_compare_cmd(_: &Path, a: TextsCompareArgs) -> Result<TextsCompare> {
    Ok(a.run())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct TextsExportArgs {
    #[serde(flatten)]
    cmp: TextsCompareArgs,
    /// The file to write.
    path: String,
    /// The texts' names, in their order.
    #[serde(default)]
    names: Vec<String>,
}

/// `texts_compare_xlsx`: the comparison as an Excel file — a sheet of the texts row against row, and a sheet of
/// their words place by place, a colour for each kind of difference.
pub(crate) fn texts_compare_xlsx(_: &Path, a: TextsExportArgs) -> Result<()> {
    use rust_xlsxwriter::{Color, Format, FormatBorder, Workbook};
    if a.path.is_empty() {
        return Err(anyhow!("חסר שם קובץ"));
    }
    let r = a.cmp.run();
    let nt = a.cmp.texts.len();
    let name = |t: usize| a.names.get(t).cloned().filter(|n| !n.is_empty()).unwrap_or_else(|| format!("נוסח {}", t + 1));
    let mut wb = Workbook::new();
    let bold = Format::new().set_bold().set_text_wrap();
    let wrap = Format::new().set_text_wrap().set_align(rust_xlsxwriter::FormatAlign::Top);
    let fill = |c: u32| Format::new().set_background_color(Color::RGB(c)).set_border(FormatBorder::Thin).set_border_color(Color::RGB(0xdddddd));
    let kinds = [fill(0xffffff), fill(0xfff4c2), fill(0xf8c9c4), fill(0xe2e2e2), fill(0xcdebd3)];
    let kind_names = ["", "כתיב, ניקוד או קיצור", "נוסח אחר", "חסר", "נוסף"];

    let ws = wb.add_worksheet();
    ws.set_name("הנוסחים")?;
    ws.set_right_to_left(true);
    ws.write_string_with_format(0, 0, "שורה", &bold)?;
    ws.set_column_width(0, 7)?;
    for t in 0..nt {
        ws.write_string_with_format(0, t as u16 + 1, name(t), &bold)?;
        ws.set_column_width(t as u16 + 1, 60)?;
    }
    for (i, row) in r.rows.iter().enumerate() {
        ws.write_number(i as u32 + 1, 0, i as f64 + 1.0)?;
        for t in 0..nt {
            let text = row.cols.iter().map(|c| c.w[t].as_str()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
            ws.write_string_with_format(i as u32 + 1, t as u16 + 1, text, &wrap)?;
        }
    }

    let ws = wb.add_worksheet();
    ws.set_name("מילה מול מילה")?;
    ws.set_right_to_left(true);
    ws.write_string_with_format(0, 0, "שורה", &bold)?;
    ws.set_column_width(0, 7)?;
    for t in 0..nt {
        ws.write_string_with_format(0, t as u16 + 1, name(t), &bold)?;
        ws.set_column_width(t as u16 + 1, 22)?;
    }
    let mut at = 1u32;
    for (i, row) in r.rows.iter().enumerate() {
        for c in &row.cols {
            ws.write_number(at, 0, i as f64 + 1.0)?;
            for t in 0..nt {
                ws.write_string_with_format(at, t as u16 + 1, &c.w[t], &kinds[(c.k[t] as usize).min(4)])?;
            }
            at += 1;
        }
    }
    at += 1;
    for k in 1..5 {
        ws.write_string_with_format(at, 1, kind_names[k], &kinds[k])?;
        at += 1;
    }
    let part = format!("{}.part", a.path);
    wb.save(&part)?;
    std::fs::rename(&part, &a.path).map_err(|e| {
        let _ = std::fs::remove_file(&part);
        anyhow!("אי אפשר לכתוב את הקובץ (אולי הוא פתוח בתוכנה אחרת): {e}")
    })?;
    Ok(())
}

// ---------------------------------------------------------------- where a passage stands in a book

/// Where the words of `text` stand in a book whose paragraphs' plain words are `pars` (`None` = a heading, which
/// holds none of them): the run of paragraphs, first and last, that holds the
/// most of the passage's pairs of words side by side, about as long as the passage. Words are compared without
/// niqqud, punctuation and the difference of full and defective spelling. `None` when under a sixth of the pairs is
/// found anywhere: the book does not hold the passage.
pub(crate) fn locate(text: &str, pars: &[Option<String>]) -> Option<(usize, usize, f32)> {
    use std::collections::HashMap;
    let norm = |t: &str| -> Vec<String> { ws_words(t).into_iter().map(|w| cmp_norm(w, true)).filter(|w| !w.is_empty()).collect() };
    let q = norm(text);
    if q.len() < 2 {
        return None;
    }
    // the passage's pairs, each once
    let mut ids: HashMap<(&str, &str), usize> = HashMap::new();
    for w in q.windows(2) {
        let n = ids.len();
        ids.entry((w[0].as_str(), w[1].as_str())).or_insert(n);
    }
    // of every paragraph: how many words, and which of the pairs it holds
    let mut len = Vec::with_capacity(pars.len());
    let mut has: Vec<Vec<usize>> = Vec::with_capacity(pars.len());
    for p in pars {
        let w = p.as_deref().map(norm).unwrap_or_default();
        let mut h: Vec<usize> = w.windows(2).filter_map(|x| ids.get(&(x[0].as_str(), x[1].as_str())).copied()).collect();
        h.sort_unstable();
        h.dedup();
        len.push(w.len());
        has.push(h);
    }
    // a window over the paragraphs, at most about the passage's length (and always one paragraph at least)
    let room = q.len() + q.len() / 2 + 12;
    let mut count = vec![0u32; ids.len()];
    let (mut found, mut words, mut start) = (0usize, 0usize, 0usize);
    let mut best: Option<(usize, usize, usize, usize)> = None; // found, -words, start, end
    for end in 0..pars.len() {
        for &i in &has[end] {
            count[i] += 1;
            if count[i] == 1 {
                found += 1;
            }
        }
        words += len[end];
        while start < end && words > room {
            for &i in &has[start] {
                count[i] -= 1;
                if count[i] == 0 {
                    found -= 1;
                }
            }
            words -= len[start];
            start += 1;
        }
        if found > 0 && best.is_none_or(|(f, w, _, _)| found > f || (found == f && words < w)) {
            best = Some((found, words, start, end));
        }
    }
    let (found, _, mut from, mut to) = best?;
    if found * 6 < ids.len() {
        return None;
    }
    // the paragraphs at its ends that hold nothing of the passage are not part of it
    while from < to && has[from].is_empty() {
        from += 1;
    }
    while to > from && has[to].is_empty() {
        to -= 1;
    }
    Some((from, to, found as f32 / ids.len() as f32))
}

#[cfg(test)]
mod locate_tests {
    use super::locate;
    fn pars(x: &[&str]) -> Vec<Option<String>> {
        x.iter().map(|s| if s.is_empty() { None } else { Some(s.to_string()) }).collect()
    }
    #[test]
    fn a_passage_is_found_where_its_words_stand() {
        let book = pars(&["", "מאימתי קורין את שמע בערבית", "משעה שהכהנים נכנסים לאכול בתרומתן", "עד סוף האשמורה הראשונה דברי רבי אליעזר", "", "וחכמים אומרים עד חצות", "רבן גמליאל אומר עד שיעלה עמוד השחר"]);
        // other spelling, niqqud, a word more: still the same two paragraphs
        let r = locate("משעה שהכהנים נכנסין לאכול בתרומתן עד סוף הָאַשְׁמוּרָה הראשונה דברי ר' אליעזר", &book).unwrap();
        assert_eq!((r.0, r.1), (2, 3));
        assert!(r.2 > 0.5);
        // across a heading
        let r = locate("דברי רבי אליעזר וחכמים אומרים עד חצות", &book).unwrap();
        assert_eq!((r.0, r.1), (3, 5));
        // a passage the book does not hold
        assert!(locate("בראשית ברא אלהים את השמים ואת הארץ", &book).is_none());
        assert!(locate("שמע", &book).is_none());
    }
}

#[cfg(test)]
mod compare_tests {
    use super::{texts_compare, CmpOpts, TextsCompare, ADDED, LACKS, MINOR, OTHER, SAME};
    fn v(x: &[&str]) -> Vec<String> {
        x.iter().map(|s| s.to_string()).collect()
    }
    fn two(a: &[&str], b: &[&str], o: CmpOpts) -> TextsCompare {
        texts_compare(&[v(a), v(b)], &[], o)
    }
    /// a row as text: every place "first|second", the kind of the second after a colon when it is not the same
    fn row(r: &TextsCompare, i: usize, t: usize) -> String {
        r.rows[i].cols.iter().map(|c| if c.k[t] == SAME { c.w[t].clone() } else { format!("{}:{}", c.w[t], c.k[t]) }).collect::<Vec<_>>().join(" ")
    }
    #[test]
    fn rows_follow_the_first_text() {
        let r = two(&["בראשית ברא אלהים", "והארץ היתה תהו"], &["בראשית ברא אלקים והארץ", "היתה בהו"], CmpOpts::default());
        assert_eq!(r.rows.len(), 2);
        assert_eq!(row(&r, 0, 0), "בראשית ברא אלהים");
        assert_eq!(row(&r, 0, 1), format!("בראשית ברא אלקים:{OTHER}"));
        assert_eq!(row(&r, 1, 1), format!("והארץ היתה בהו:{OTHER}"));
        // the second text begins a new paragraph inside the second row
        assert_eq!(r.rows[1].cols[1].p, Some(vec![1]));
        assert_eq!(r.changes, 2);
        assert_eq!(r.alike, vec![1000, 666]);
    }
    #[test]
    fn niqqud_and_full_spelling_can_be_ignored() {
        let (a, b) = (["וַיֹּאמֶר אֱלֹהִים, יְהִי אוֹר"], ["ויאמר אלהים יהי אור"]);
        let r = two(&a, &b, CmpOpts::default());
        assert!(!r.rows[0].same);
        // not ignored, they are still known as the same words written otherwise
        assert!(r.rows[0].cols.iter().all(|c| c.k[1] == MINOR));
        assert!(two(&a, &b, CmpOpts { ignore: true, ..Default::default() }).rows[0].same);
        assert!(two(&["כל הנביאים"], &["כול הנבאים"], CmpOpts { ignore: true, plene: true, abbr: false }).rows[0].same);
    }
    #[test]
    fn words_lacking_and_added() {
        let r = two(&["אמר רבא הלכה כרבי"], &["אמר הלכה כרבי מאיר"], CmpOpts::default());
        assert_eq!(row(&r, 0, 1), format!("אמר :{LACKS} הלכה כרבי מאיר:{ADDED}"));
        assert_eq!(r.rows[0].cols.last().map(|c| c.w[0].as_str()), Some(""));
        assert_eq!(r.changes, 2);
    }
    #[test]
    fn words_written_short() {
        let (a, b) = (["אמר ליה רבי יוחנן אומר וכולי"], ["א\"ל ר' יוחנן אומ' וכו'"]);
        let r = two(&a, &b, CmpOpts { ignore: true, ..Default::default() });
        assert_eq!(row(&r, 0, 1), format!("א\"ל:{MINOR} :{MINOR} ר':{MINOR} יוחנן אומ':{MINOR} וכו':{MINOR}"));
        assert!(two(&a, &b, CmpOpts { ignore: true, plene: false, abbr: true }).rows[0].same);
        // and the other way round: the acronym in the first text
        let r = two(&b, &a, CmpOpts { ignore: true, plene: false, abbr: true });
        assert!(r.rows[0].same);
        assert_eq!(r.rows[0].cols[0].w[1], "אמר ליה");
    }
    #[test]
    fn several_texts_against_the_first() {
        let r = texts_compare(&[v(&["שמע ישראל", "ברוך שם"]), v(&["שמע בני ישראל ברוך שם"]), v(&["שמע ישראל", "ברוך"])], &[false, false, true], CmpOpts::default());
        assert_eq!(r.rows.len(), 2);
        assert_eq!(row(&r, 0, 1), format!("שמע בני:{ADDED} ישראל"));
        assert_eq!(row(&r, 0, 2), "שמע  ישראל");
        assert_eq!(row(&r, 1, 2), format!("ברוך :{LACKS}"));
        assert_eq!(r.changes, 2);
    }
    #[test]
    fn aligned_rows_stay_in_place() {
        let r = crate::contract::run(super::texts_compare_cmd, std::path::Path::new(""), &serde_json::json!({ "texts": [["א ב", "ג ד"], ["א ב ג"]], "aligned": [1] })).unwrap();
        assert_eq!(r["rows"][0]["cols"][2]["w"][1], "ג");
        assert_eq!(r["rows"][0]["cols"][2]["k"][1], ADDED);
        assert_eq!(r["rows"][1]["cols"][0]["k"][1], LACKS);
        assert_eq!(r["rows"][1]["same"], false);
    }
    #[test]
    fn an_excel_file_of_the_comparison() {
        let dir = std::env::temp_dir().join(format!("ok-cmp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.xlsx");
        crate::contract::run(super::texts_compare_xlsx, std::path::Path::new(""), &serde_json::json!({ "texts": [["א ב"], ["א ג"]], "names": ["ראשון", "שני"], "path": path.to_string_lossy() })).unwrap();
        let sheets = super::read_xlsx(&path.to_string_lossy()).unwrap();
        assert!(sheets.to_string().contains("ראשון"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}

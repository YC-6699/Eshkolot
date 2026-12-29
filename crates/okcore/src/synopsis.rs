//! Comparing texts word by word and paragraph by paragraph (reader/src/07-excel-synopsis.js,
//! 15-alignment.js): the Excel files of the Friedberg synopsis, aligning the words of every witness to
//! the first one, and aligning the paragraphs of a source and its translation.

use crate::booktext::{zip_entry, Tree};
use crate::contract::{lenient, Untyped};
use crate::hebnum::{js_space, strip_all_marks};
use anyhow::{anyhow, Result};
use serde::Deserialize;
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

// ---------------------------------------------------------------- comparing two texts word by word

/// the reader's cmpNorm: Hebrew letters and digits only, no final forms; full spelling loosened when asked
pub(crate) fn cmp_norm(w: &str, plene: bool) -> String {
    let s: String = strip_all_marks(w).chars().filter(|c| ('א'..='ת').contains(c) || c.is_ascii_digit()).map(final_plain).collect();
    if plene {
        loose(s)
    } else {
        s
    }
}

/// Two texts compared word by word, the whole of them at once (Myers' diff, so a long chapter with few changes is
/// quick): `a` and `b` are their paragraphs. The answer keeps `a`'s paragraphs as rows; each word of `b` goes into
/// the row of the word of `a` it stands against (a word only in `b`, the row of the word before it), and a new
/// paragraph of `b` inside a row starts a new line there. Every row: `a` and `b` with the words only in `a` in
/// <del>, only in `b` in <ins>; `u` = one text, `a`'s words with `b`'s differences inside it; `same`.
pub fn text_compare(pa: &[String], pb: &[String], ignore: bool, plene: bool) -> Value {
    use crate::rsearch::esc;
    use similar::{capture_diff_deadline, Algorithm, DiffOp};
    let words = |ps: &[String]| -> Vec<(usize, String)> { ps.iter().enumerate().flat_map(|(i, p)| ws_words(p).into_iter().map(move |w| (i, w.to_string()))).collect() };
    let (wa, wb) = (words(pa), words(pb));
    let norm = |w: &String| {
        if ignore {
            let n = cmp_norm(w, plene);
            if n.is_empty() {
                w.clone()
            } else {
                n
            }
        } else {
            w.clone()
        }
    };
    let na: Vec<String> = wa.iter().map(|x| norm(&x.1)).collect();
    let nb: Vec<String> = wb.iter().map(|x| norm(&x.1)).collect();
    let rows_n = pa.len().max(1);
    #[derive(Default, Clone)]
    struct Row {
        a: Vec<String>,
        b: Vec<String>,
        u: Vec<String>,
        bp: Option<usize>,
        diff: usize,
    }
    let mut rows = vec![Row::default(); rows_n];
    let row_at = |i: usize| -> usize {
        if wa.is_empty() {
            0
        } else {
            wa[i.min(wa.len() - 1)].0
        }
    };
    let put_b = |rows: &mut Vec<Row>, r: usize, j: usize, html: String| {
        let row = &mut rows[r];
        if row.bp.is_some_and(|p| p != wb[j].0) {
            row.b.push("<br>".into());
        }
        row.bp = Some(wb[j].0);
        row.b.push(html);
    };
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
    let mut changes = 0;
    for op in capture_diff_deadline(Algorithm::Myers, &na, 0..na.len(), &nb, 0..nb.len(), Some(deadline)) {
        let (oi, ol, ni, nl) = match op {
            DiffOp::Equal { old_index, new_index, len } => {
                for k in 0..len {
                    let (i, j) = (old_index + k, new_index + k);
                    let r = wa[i].0;
                    let (x, y) = (esc(&wa[i].1), esc(&wb[j].1));
                    rows[r].a.push(x.clone());
                    rows[r].u.push(x);
                    put_b(&mut rows, r, j, y);
                }
                continue;
            }
            DiffOp::Delete { old_index, old_len, new_index } => (old_index, old_len, new_index, 0),
            DiffOp::Insert { old_index, new_index, new_len } => (old_index, 0, new_index, new_len),
            DiffOp::Replace { old_index, old_len, new_index, new_len } => (old_index, old_len, new_index, new_len),
        };
        changes += 1;
        // the words only in b: in the row of a's word before them (or of the first of a's words replaced)
        let r = if ol > 0 {
            row_at(oi)
        } else if oi > 0 {
            row_at(oi - 1)
        } else {
            0
        };
        for i in oi..oi + ol {
            let w = format!("<del>{}</del>", esc(&wa[i].1));
            let ri = wa[i].0;
            rows[ri].a.push(w.clone());
            rows[ri].u.push(w);
            rows[ri].diff += 1;
        }
        for j in ni..ni + nl {
            let w = format!("<ins>{}</ins>", esc(&wb[j].1));
            rows[r].u.push(w.clone());
            rows[r].diff += 1;
            put_b(&mut rows, r, j, w);
        }
    }
    let join = |v: &[String]| v.join(" ").replace(" <br> ", "<br>");
    json!({
        "changes": changes,
        "rows": rows.iter().map(|r| json!({ "a": join(&r.a), "b": join(&r.b), "u": join(&r.u), "same": r.diff == 0 })).collect::<Vec<_>>(),
    })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "TextCompareArgs"))]
pub struct CompareArgs {
    /// The paragraphs of the two texts.
    #[serde(default)]
    a: Vec<String>,
    #[serde(default)]
    b: Vec<String>,
    /// Niqqud, cantillation and punctuation are no difference.
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    ignore: Option<bool>,
    /// Full and defective spelling are no difference.
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    plene: Option<bool>,
    /// `b` is already row against row with `a` (a book whose lines are linked to these): each row alone.
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    aligned: Option<bool>,
}

/// `text_compare`: two texts word by word → { changes, rows: [{a, b, u, same}] } (see [`text_compare`]).
pub(crate) fn text_compare_cmd(_: &Path, a: CompareArgs) -> Result<Untyped> {
    let (ignore, plene) = (a.ignore.unwrap_or(false), a.plene.unwrap_or(false));
    let (pa, pb) = (a.a, a.b);
    if !a.aligned.unwrap_or(false) {
        return Ok(Untyped(text_compare(&pa, &pb, ignore, plene)));
    }
    let mut changes = 0;
    let mut rows = Vec::with_capacity(pa.len().max(pb.len()));
    for i in 0..pa.len().max(pb.len()) {
        let x = pa.get(i).cloned().unwrap_or_default();
        let y = pb.get(i).cloned().unwrap_or_default();
        let mut r = text_compare(&[x], &[y], ignore, plene);
        changes += r["changes"].as_u64().unwrap_or(0);
        rows.push(r["rows"][0].take());
    }
    Ok(Untyped(json!({ "changes": changes, "rows": rows })))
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
    use super::text_compare;
    fn v(x: &[&str]) -> Vec<String> {
        x.iter().map(|s| s.to_string()).collect()
    }
    #[test]
    fn rows_follow_the_first_text() {
        let r = text_compare(&v(&["בראשית ברא אלהים", "והארץ היתה תהו"]), &v(&["בראשית ברא אלקים והארץ", "היתה בהו"]), false, false);
        let rows = r["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["a"], "בראשית ברא <del>אלהים</del>");
        assert_eq!(rows[0]["b"], "בראשית ברא <ins>אלקים</ins>");
        assert_eq!(rows[1]["a"], "והארץ היתה <del>תהו</del>");
        assert_eq!(rows[1]["b"], "והארץ<br>היתה <ins>בהו</ins>");
        assert_eq!(rows[1]["u"], "והארץ היתה <del>תהו</del> <ins>בהו</ins>");
        assert_eq!(r["changes"], 2);
    }
    #[test]
    fn niqqud_and_full_spelling_can_be_ignored() {
        let a = v(&["וַיֹּאמֶר אֱלֹהִים, יְהִי אוֹר"]);
        let b = v(&["ויאמר אלהים יהי אור"]);
        assert_eq!(text_compare(&a, &b, false, false)["rows"][0]["same"], false);
        assert_eq!(text_compare(&a, &b, true, false)["rows"][0]["same"], true);
        assert_eq!(text_compare(&v(&["כל הנביאים"]), &v(&["כול הנבאים"]), true, true)["rows"][0]["same"], true);
    }
    #[test]
    fn aligned_rows_stay_in_place() {
        let r = crate::contract::run(super::text_compare_cmd, std::path::Path::new(""), &serde_json::json!({ "a": ["א ב", "ג ד"], "b": ["א ב ג"], "aligned": true })).unwrap();
        assert_eq!(r["rows"][0]["b"], "א ב <ins>ג</ins>");
        assert_eq!(r["rows"][1]["a"], "<del>ג</del> <del>ד</del>");
        assert_eq!(r["rows"][1]["b"], "");
    }
}

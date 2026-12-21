//! Our own corrections to the books of a pack whose text comes from a source we do not keep (Otzaria, the
//! extra books). A pack is rebuilt from its source at every update, so a correction is kept beside it, as
//! a rule, and applied after every build (`packtool fixes <pack> <dir>`), like the library's order:
//!
//! one JSON file per book (or a list of them), `{work, note?, source_hash?, edits: [{at, old: [lines],
//! new: [lines]}]}` — `at` the line (from 0) where `old` stood in the text that was corrected, `old` the
//! lines replaced there (at least one: a line added before line X is `old: [X], new: [added, X]`).
//!
//! An edit finds its lines where they were, or anywhere else in the book where those exact lines stand
//! once (the source may have added or removed lines before them). When an edit finds nothing (the source
//! changed those very lines), the whole correction of that book is left out and reported, and the file
//! stays as it is, to be looked at: a correction is never lost, and never applied by half. Everything
//! that counts the book's lines (links, references, other divisions, notes, other editions) follows the
//! corrected lines (`okpack::rewrite_book`).
//!
//! `{work, note, source_hash, remove: true}` takes a book out of the pack altogether (an exact copy of
//! another book, at the owner's word), with its links, relations and extras (`okpack::remove_book`). It
//! needs `source_hash` (`packtool fix-remove` writes it): when the source changed the book since, it is
//! not removed but reported, to be compared again. `always: true` removes it whatever the source did
//! since (the owner's decision about the book itself, not a comparison: e.g. the extra books' second
//! text of the Bible, as the program keeps one text of it, MAM's).
//!
//! `{work, note, replaces: "<another pack's work id>"}` says that this book is a more exact text of that
//! book (the owner's setting "שימוש בטקסטים מדוייקים יותר היכן שקיים", `libscan`): the book is never
//! listed itself, and with the setting on the program serves its text under the other book's name and
//! place. Kept as the book's extra `replaces`.
//!
//! `{work, note, split: {level?: 2, titles?: {heading: title}}}` says that the book is several works one
//! after another (the extra books' "מרדכי על תלמוד בבלי": all the tractates in one book): each heading of
//! that level becomes a book of its own, in the same place, its work id the book's folder + "/" + its
//! title (`okpack::split_book`). Splits are applied before every other correction, so a correction, an
//! order rule or a `replaces` may name the parts by their work ids.
//!
//! `links_out: [[title, kind, [line, line there, …], "in"?], …]` (with or without edits) adds line links
//! from the book to a book of another pack, by that book's title, after the edits (so the lines are the
//! corrected text's): the book's extra `links_out`, read by `packlinks`. "in" turns them round: the other
//! book comments on this one — the library אשכולות places Otzaria's הגהות הב"ח on its own Berakhot so, by
//! the Bach's opening words, where Otzaria's book carries one link. A correction that fails adds none.

use anyhow::{anyhow, bail, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::Path;

#[derive(Deserialize, Clone, Debug)]
pub struct Edit {
    pub at: usize,
    pub old: Vec<String>,
    #[serde(default)]
    pub new: Vec<String>,
}

#[derive(Deserialize, Clone, Debug)]
pub struct Fix {
    pub work: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub source_hash: Option<String>,
    #[serde(default)]
    pub edits: Vec<Edit>,
    #[serde(default)]
    pub remove: bool,
    #[serde(default)]
    pub always: bool,
    #[serde(default)]
    pub replaces: Option<String>,
    #[serde(default)]
    pub split: Option<Split>,
    /// links to a book of another pack, `[[title, kind, [line, line there, …], "in"?], …]`, lines from 0
    /// in the corrected text: kept as the book's extra `links_out`, in place of its links to that title
    #[serde(default)]
    pub links_out: Vec<Value>,
}

/// `split: {level?: 2, titles?: {heading: title}}`: the book is several works one after another, one
/// per heading of `level`; each becomes a book of its own (`okpack::split_book`).
#[derive(Deserialize, Clone, Debug)]
pub struct Split {
    #[serde(default = "two")]
    pub level: i64,
    #[serde(default)]
    pub titles: std::collections::HashMap<String, String>,
}

fn two() -> i64 {
    2
}

/// The corrected lines, where each old line went (None: taken out), and which new lines are not the old
/// text (for the data that counts letters inside a line).
pub struct Applied {
    pub lines: Vec<String>,
    pub map: Vec<Option<usize>>,
    pub changed: HashSet<usize>,
}

fn find(lines: &[String], e: &Edit) -> Option<usize> {
    let n = e.old.len();
    if n == 0 || n > lines.len() {
        return None;
    }
    if e.at + n <= lines.len() && lines[e.at..e.at + n] == e.old[..] {
        return Some(e.at);
    }
    let mut hits = (0..=lines.len() - n).filter(|&i| lines[i..i + n] == e.old[..]);
    match (hits.next(), hits.next()) {
        (Some(i), None) => Some(i),
        _ => None,
    }
}

/// Applies the edits to the lines, all of them or none (Err names the first edit that found nothing).
pub fn apply(lines: &[String], edits: &[Edit]) -> Result<Applied> {
    let mut places: Vec<(usize, &Edit)> = vec![];
    for (k, e) in edits.iter().enumerate() {
        let i = find(lines, e).ok_or_else(|| anyhow!("edit {} (line {}): the lines it corrects are not in the book any more", k + 1, e.at))?;
        places.push((i, e));
    }
    places.sort_by_key(|p| p.0);
    for w in places.windows(2) {
        if w[0].0 + w[0].1.old.len() > w[1].0 {
            bail!("two edits correct the same lines (line {})", w[1].0);
        }
    }
    let mut out: Vec<String> = Vec::with_capacity(lines.len());
    let mut map: Vec<Option<usize>> = vec![None; lines.len()];
    let mut changed = HashSet::new();
    let mut i = 0;
    for (at, e) in places {
        while i < at {
            map[i] = Some(out.len());
            out.push(lines[i].clone());
            i += 1;
        }
        let start = out.len();
        // an old line that stays in the hunk unchanged keeps its place; the rest go to the hunk's start
        let mut used = vec![false; e.new.len()];
        for (k, old) in e.old.iter().enumerate() {
            let same = e.new.iter().enumerate().position(|(j, n)| !used[j] && n.trim_end() == old.trim_end());
            map[at + k] = match same {
                Some(j) => {
                    used[j] = true;
                    Some(start + j)
                }
                None if e.new.is_empty() => None,
                None => Some(start + k.min(e.new.len() - 1)),
            };
        }
        for (j, n) in e.new.iter().enumerate() {
            if !used[j] {
                changed.insert(start + j);
            }
            out.push(n.clone());
        }
        i = at + e.old.len();
    }
    while i < lines.len() {
        map[i] = Some(out.len());
        out.push(lines[i].clone());
        i += 1;
    }
    Ok(Applied { lines: out, map, changed })
}

/// The edits that turn `old` into `new` (a corrected copy of the whole book), for a correction file. An
/// added line takes the line after it (or before it, at the end) as its anchor, since an edit always
/// names old lines.
pub fn make(old: &[String], new: &[String]) -> Vec<Edit> {
    use similar::{capture_diff_slices, Algorithm, DiffOp};
    let mut out: Vec<Edit> = vec![];
    for op in capture_diff_slices(Algorithm::Myers, old, new) {
        let (o, ol, n, nl) = match op {
            DiffOp::Equal { .. } => continue,
            DiffOp::Delete { old_index, old_len, new_index } => (old_index, old_len, new_index, 0),
            DiffOp::Insert { old_index, new_index, new_len } => (old_index, 0, new_index, new_len),
            DiffOp::Replace { old_index, old_len, new_index, new_len } => (old_index, old_len, new_index, new_len),
        };
        let mut e = Edit { at: o, old: old[o..o + ol].to_vec(), new: new[n..n + nl].to_vec() };
        if e.old.is_empty() {
            if o < old.len() {
                e.old.push(old[o].clone());
                e.new.push(old[o].clone());
            } else if o > 0 {
                e.at = o - 1;
                e.old.insert(0, old[o - 1].clone());
                e.new.insert(0, old[o - 1].clone());
            } else {
                continue;
            }
        }
        // an anchor may run into the next edit: join them
        if let Some(last) = out.last_mut() {
            if last.at + last.old.len() > e.at {
                let skip = last.at + last.old.len() - e.at;
                last.old.extend(e.old.into_iter().skip(skip));
                last.new.truncate(last.new.len() - skip.min(last.new.len()));
                last.new.extend(e.new);
                continue;
            }
        }
        out.push(e);
    }
    out
}

/// A correction file for one book of a pack, from a corrected copy of its whole text.
pub fn make_for(pack: &str, work: &str, corrected: &str, note: &str) -> Result<Value> {
    let (id, hash) = crate::okpack::book_by_work(pack, work)?.ok_or_else(|| anyhow!("no book {work} in the pack"))?;
    let old = crate::okpack::book_lines(pack, id)?;
    let new: Vec<String> = corrected.trim_start_matches('\u{feff}').lines().map(|l| l.trim_end().to_string()).collect();
    // compared without trailing spaces (many source books have them, the corrected copy may not), but the
    // edits name the book's own lines exactly, so `find` still finds them
    let old_t: Vec<String> = old.iter().map(|l| l.trim_end().to_string()).collect();
    let mut list = make(&old_t, &new);
    for e in &mut list {
        e.old = old[e.at..e.at + e.old.len()].to_vec();
    }
    let edits: Vec<Value> = list.into_iter().map(|e| json!({ "at": e.at, "old": e.old, "new": e.new })).collect();
    Ok(json!({ "work": work, "note": note, "source_hash": hash, "edits": edits }))
}

/// A removal of a book, by its work id, with the hash of the book as the pack has it now.
pub fn remove_for(pack: &str, work: &str, note: &str) -> Result<Value> {
    let (_, hash) = crate::okpack::book_by_work(pack, work)?.ok_or_else(|| anyhow!("no book {work} in the pack"))?;
    Ok(json!({ "work": work, "note": note, "source_hash": hash, "remove": true }))
}

/// The corrections in a folder: every *.json file, one correction or a list of them.
pub fn read_dir(dir: &Path) -> Result<Vec<(String, Fix)>> {
    let mut out = vec![];
    let mut files: Vec<_> = walkdir::WalkDir::new(dir).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file() && e.path().extension().is_some_and(|x| x == "json")).collect();
    files.sort_by(|a, b| a.path().cmp(b.path()));
    for f in files {
        let name = f.path().strip_prefix(dir).unwrap_or(f.path()).to_string_lossy().to_string();
        let text = std::fs::read_to_string(f.path())?;
        let v: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| anyhow!("{name}: {e}"))?;
        let list = if v.is_array() { v } else { json!([v]) };
        for x in list.as_array().unwrap() {
            out.push((name.clone(), serde_json::from_value(x.clone()).map_err(|e| anyhow!("{name}: {e}"))?));
        }
    }
    Ok(out)
}

/// Applies the folder's corrections to the pack, in place, and answers what happened to each:
/// `{applied, moved (the source changed elsewhere in the book), failed: [{file, work, reason}], missing}`.
pub fn apply_dir(pack: &Path, dir: &Path) -> Result<Value> {
    let fixes = read_dir(dir)?;
    let (mut applied, mut moved, mut failed, mut missing, mut removed, mut replacing, mut linked) = (0, 0, vec![], vec![], 0, 0, 0);
    let mut split = vec![];
    for (file, fix) in &fixes {
        let Some(sp) = &fix.split else { continue };
        match crate::okpack::split_book(pack, &fix.work, sp.level, &sp.titles)? {
            None => missing.push(json!({ "file": file, "work": fix.work })),
            Some(parts) if parts.is_empty() => failed.push(json!({ "file": file, "work": fix.work, "reason": format!("the book has no <h{}> headings to split by", sp.level) })),
            Some(parts) => split.push(json!({ "work": fix.work, "parts": parts.iter().map(|p| json!([p.0, p.1])).collect::<Vec<_>>() })),
        }
    }
    for (file, fix) in fixes {
        if fix.split.is_some() && fix.edits.is_empty() && !fix.remove && fix.replaces.is_none() && fix.links_out.is_empty() {
            continue;
        }
        if let Some(r) = &fix.replaces {
            if crate::okpack::set_extra(pack, &fix.work, "replaces", &json!(r))? {
                replacing += 1;
            } else {
                missing.push(json!({ "file": file, "work": fix.work }));
            }
            if fix.edits.is_empty() && !fix.remove && fix.links_out.is_empty() {
                continue;
            }
        }
        if fix.remove {
            let p = pack.to_string_lossy().to_string();
            match crate::okpack::book_by_work(&p, &fix.work)? {
                None => missing.push(json!({ "file": file, "work": fix.work })),
                Some((_, h)) if !fix.always && fix.source_hash.as_deref() != Some(h.as_str()) => {
                    failed.push(json!({ "file": file, "work": fix.work, "reason": "the book changed in the source since it was marked for removal: compare it again" }))
                }
                Some(_) => {
                    crate::okpack::remove_book(pack, &fix.work)?;
                    removed += 1;
                }
            }
            continue;
        }
        if fix.edits.is_empty() {
            if !fix.links_out.is_empty() {
                if add_links_out(pack, &fix.work, &fix.links_out)? {
                    linked += 1;
                } else {
                    missing.push(json!({ "file": file, "work": fix.work }));
                }
            }
            continue;
        }
        let mut why = None;
        let r = crate::okpack::rewrite_book(pack, &fix.work, |lines, hash| match apply(lines, &fix.edits) {
            Ok(a) => {
                if fix.source_hash.as_deref().is_some_and(|h| h != hash) {
                    moved += 1;
                }
                Ok(Some(a))
            }
            Err(e) => {
                why = Some(e.to_string());
                Ok(None)
            }
        })?;
        match (r, why) {
            (false, None) => missing.push(json!({ "file": file, "work": fix.work })),
            (_, Some(w)) => failed.push(json!({ "file": file, "work": fix.work, "reason": w })),
            (true, None) => {
                applied += 1;
                if !fix.links_out.is_empty() && add_links_out(pack, &fix.work, &fix.links_out)? {
                    linked += 1;
                }
            }
        }
    }
    if applied + removed + replacing + linked + split.len() > 0 {
        crate::okpack::refresh_books_hash(pack)?;
    }
    Ok(json!({ "applied": applied, "removed": removed, "replacing": replacing, "linked": linked, "split": split, "moved": moved, "failed": failed, "missing": missing }))
}

/// Puts a correction's links to other packs' books into the book's `links_out`, in place of those it had to
/// the same titles in the same direction. False: no such book.
fn add_links_out(pack: &Path, work: &str, add: &[Value]) -> Result<bool> {
    let p = pack.to_string_lossy().to_string();
    let Some((id, _)) = crate::okpack::book_by_work(&p, work)? else { return Ok(false) };
    let key = |x: &Value| (x[0].as_str().map(crate::hebnum::norm), x.get(3).and_then(|d| d.as_str()) == Some("in"));
    let new: HashSet<_> = add.iter().map(key).collect();
    let mut all: Vec<Value> = crate::okpack::book_extra(&p, id, "links_out")?.as_array().cloned().unwrap_or_default();
    all.retain(|x| !new.contains(&key(x)));
    all.extend(add.iter().cloned());
    crate::okpack::set_extra(pack, work, "links_out", &Value::Array(all))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(s: &[&str]) -> Vec<String> {
        s.iter().map(|x| x.to_string()).collect()
    }
    fn e(at: usize, old: &[&str], new: &[&str]) -> Edit {
        Edit { at, old: v(old), new: v(new) }
    }

    #[test]
    fn a_heading_is_added_and_lines_follow() {
        let a = apply(&v(&["<h1>ס</h1>", "א", "ב", "ג"]), &[e(2, &["ב"], &["<h2>פרק ב</h2>", "ב"])]).unwrap();
        assert_eq!(a.lines, v(&["<h1>ס</h1>", "א", "<h2>פרק ב</h2>", "ב", "ג"]));
        assert_eq!(a.map, vec![Some(0), Some(1), Some(3), Some(4)]);
        assert_eq!(a.changed, HashSet::from([2]));
    }

    #[test]
    fn an_edit_follows_its_lines_when_the_source_moved_them() {
        // the source added a line at the top since the correction was made
        let a = apply(&v(&["חדש", "<h1>ס</h1>", "א", "ב"]), &[e(2, &["ב"], &["ב מתוקן"])]).unwrap();
        assert_eq!(a.lines[3], "ב מתוקן");
        assert!(apply(&v(&["א", "ב שונה"]), &[e(1, &["ב"], &["x"])]).is_err());
        // lines that stand twice cannot be told apart once they moved
        assert!(apply(&v(&["x", "ב", "ב"]), &[e(0, &["ב"], &["y"])]).is_err());
    }

    #[test]
    fn edits_made_from_a_corrected_copy_give_it_back() {
        let old = v(&["<h1>ס</h1>", "א", "ב", "ג", "ד"]);
        for new in [v(&["<h1>ס</h1>", "<h2>א</h2>", "א", "ב", "ג מתוקן", "ד", "ה"]), v(&["<h1>ס</h1>", "ד"]), v(&["x", "<h1>ס</h1>", "א", "ב", "ג", "ד"])] {
            let e = make(&old, &new);
            assert_eq!(apply(&old, &e).unwrap().lines, new);
        }
    }

    #[test]
    fn lines_taken_out_have_no_place() {
        let a = apply(&v(&["א", "ב", "ג"]), &[e(1, &["ב"], &[])]).unwrap();
        assert_eq!(a.lines, v(&["א", "ג"]));
        assert_eq!(a.map, vec![Some(0), None, Some(1)]);
    }
}

#[cfg(test)]
mod trim_tests {
    use super::*;
    #[test]
    fn trailing_spaces_are_not_a_change() {
        let old: Vec<String> = ["א ", "ב ", "ג "].iter().map(|s| s.to_string()).collect();
        let new: Vec<String> = ["א", "<h2>כותרת</h2>", "ב", "ג"].iter().map(|s| s.to_string()).collect();
        let old_t: Vec<String> = old.iter().map(|l| l.trim_end().to_string()).collect();
        let mut list = make(&old_t, &new);
        for e in &mut list {
            e.old = old[e.at..e.at + e.old.len()].to_vec();
        }
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].old.len(), 1);
        let a = apply(&old, &list).unwrap();
        assert_eq!(a.map, vec![Some(0), Some(2), Some(3)]);
        assert_eq!(a.changed.len(), 1);
    }
}

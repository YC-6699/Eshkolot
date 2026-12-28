//! A Word file becomes a document of the user's (`mine_docx_read`): its text is the main text, with its headings,
//! lists, tables and pictures, and it LOOKS as it does in Word (the owner's rule, Dec 24 2026: the fonts, the sizes
//! and the rest of what was set in the file are kept whole) — how each kind of paragraph of the file looks becomes a
//! style of the document, and what a word has of its own (bold, another font or size, a colour …) a mark on it
//! (`docx_look.rs`); its footnotes become a text of notes tied to their places, and its endnotes another. The file
//! is only read.
use super::docs::{create, file_put, replace_body};
use super::docx_look::{rebase, Eff, Looks, RunLook};
use super::{open, writing};
use crate::booktext::{zip_entry, Kid, Tree};
use crate::contract::lenient;
use anyhow::{anyhow, Context, Result};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;

fn zip_bytes(buf: &[u8], name: &str) -> Option<Vec<u8>> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(buf)).ok()?;
    let mut f = z.by_name(name).ok()?;
    let mut b = Vec::new();
    f.read_to_end(&mut b).ok()?;
    Some(b)
}

struct In<'a> {
    buf: &'a [u8],
    db: &'a Connection,
    doc: i64,
    rels: HashMap<String, String>,
    looks: Looks,
    /// the file's own styles that became styles of the document: (Word's id, the name shown)
    own: Vec<(String, String)>,
    /// a list's number → "bullet" | "num" | "heb"
    nums: HashMap<String, &'static str>,
    foot: Option<Tree>,
    end: Option<Tree>,
    notes_fn: Vec<Value>,
    notes_en: Vec<Value>,
    seq: usize,
    pics: HashMap<String, String>,
}

/// Is this element `w:<name>`?
fn is(t: &Tree, n: usize, name: &str) -> bool {
    t.nodes[n].w && t.nodes[n].local == name
}
fn child(t: &Tree, n: usize, name: &str) -> Option<usize> {
    t.nodes[n].kids.iter().find_map(|k| match k {
        Kid::El(c) if is(t, *c, name) => Some(*c),
        _ => None,
    })
}
fn els(t: &Tree, n: usize) -> impl Iterator<Item = usize> + '_ {
    t.nodes[n].kids.iter().filter_map(|k| match k {
        Kid::El(c) => Some(*c),
        _ => None,
    })
}
fn val(t: &Tree, n: usize) -> &str {
    t.attr(n, "w:val").unwrap_or("")
}
fn text_node(text: &str, marks: &[Value]) -> Option<Value> {
    if text.is_empty() {
        return None;
    }
    Some(if marks.is_empty() { json!({"type": "text", "text": text}) } else { json!({"type": "text", "text": text, "marks": marks}) })
}

impl In<'_> {
    /// The marks of a run's words: all that its letters come to. `rebase` then takes away what is their paragraph's
    /// style anyway.
    fn marks(&self, e: &Eff, link: Option<&str>) -> Vec<Value> {
        let mut m = Vec::new();
        if e.bold {
            m.push(json!({"type": "strong"}));
        }
        if e.italic {
            m.push(json!({"type": "em"}));
        }
        // a link is shown as one by the editor itself
        if e.underline && link.is_none() {
            m.push(json!({"type": "underline"}));
        }
        if e.strike {
            m.push(json!({"type": "strike"}));
        }
        match e.vert {
            1 => m.push(json!({"type": "sup"})),
            2 => m.push(json!({"type": "sub"})),
            _ => {}
        }
        if !e.neutral {
            m.push(json!({"type": "font", "attrs": {"f": e.font}}));
            if (4.0..=96.0).contains(&e.size) {
                m.push(json!({"type": "size", "attrs": {"s": e.size}}));
            }
        }
        if !e.color.is_empty() && link.is_none() {
            m.push(json!({"type": "color", "attrs": {"c": e.color}}));
        }
        if !e.bg.is_empty() {
            m.push(json!({"type": "bg", "attrs": {"c": e.bg}}));
        }
        if let Some(href) = link {
            m.push(json!({"type": "link", "attrs": {"href": href}}));
        }
        m
    }

    /// a picture of the file, kept with the document → its node
    fn picture(&mut self, t: &Tree, n: usize) -> Option<Value> {
        let blip = t.first(n, &|x| x.local == "blip" || x.local == "imagedata")?;
        let rid = t.attr(blip, "r:embed").or_else(|| t.attr(blip, "r:id"))?;
        let target = self.rels.get(rid)?.clone();
        let name = match self.pics.get(&target) {
            Some(n) => n.clone(),
            None => {
                let path = if let Some(p) = target.strip_prefix('/') { p.to_string() } else { format!("word/{target}") };
                let bytes = zip_bytes(self.buf, &path)?;
                let kept = file_put(self.db, self.doc, target.rsplit('/').next().unwrap_or("picture.png"), None, &bytes).ok()?;
                self.pics.insert(target, kept.clone());
                kept
            }
        };
        // its width on the page, in pixels of the screen (914400 EMU an inch, 96 pixels an inch)
        let w = t.first(n, &|x| x.local == "extent").and_then(|e| t.attr(e, "cx")).and_then(|c| c.parse::<f64>().ok()).map(|c| (c / 9525.0).round()).unwrap_or(0.0);
        Some(json!({"type": "image", "attrs": {"src": name, "w": w, "align": "", "alt": ""}}))
    }

    /// a note of the file, by its number → the mark that stands for it in the text
    fn note_ref(&mut self, id: &str, end: bool) -> Option<Value> {
        let tree = if end { self.end.take() } else { self.foot.take() }?;
        let found = tree.first(0, &|x| x.w && (x.local == "footnote" || x.local == "endnote") && x.attrs.iter().any(|(k, v)| k == "w:id" && v == id));
        let out = found.map(|n| {
            self.seq += 1;
            let aid = format!("w{}{}", if end { "e" } else { "f" }, self.seq);
            let mut blocks: Vec<Value> = self.blocks(&tree, n).into_iter().filter_map(for_note).collect();
            if blocks.is_empty() {
                blocks.push(json!({"type": "paragraph"}));
            }
            trim_lead(&mut blocks);
            let note = json!({"type": "note", "attrs": {"aid": aid}, "content": blocks});
            if end {
                self.notes_en.push(note);
            } else {
                self.notes_fn.push(note);
            }
            json!({"type": "fnref", "attrs": {"aid": aid, "sid": if end { "en" } else { "fn" }}})
        });
        if end {
            self.end = Some(tree);
        } else {
            self.foot = Some(tree);
        }
        out
    }

    /// The words of a paragraph (or of what holds runs inside it) → `line`; pictures and page breaks, which the
    /// editor keeps as blocks of their own, → `after`.
    fn runs(&mut self, t: &Tree, n: usize, base: &RunLook, link: Option<&str>, line: &mut Vec<Value>, after: &mut Vec<Value>) {
        for c in els(t, n).collect::<Vec<_>>() {
            if !t.nodes[c].w {
                continue;
            }
            match t.nodes[c].local.as_str() {
                "r" => {
                    let mut words = String::new();
                    for x in els(t, c).filter(|x| is(t, *x, "t")) {
                        t.text_content(x, &mut words);
                    }
                    // what stands around a note's mark — a bracket, a dot, written in the mark's own style — is the
                    // mark's look and no word of the text (our own Word files write it so, mine/docx.rs)
                    let of_mark = els(t, c).filter(|x| is(t, *x, "rPr")).flat_map(|p| els(t, p).collect::<Vec<_>>()).any(|x| is(t, x, "rStyle") && matches!(t.attr(x, "w:val"), Some("FootnoteReference" | "EndnoteReference")));
                    if of_mark && !words.is_empty() && words.chars().all(|ch| "()[].".contains(ch)) {
                        continue;
                    }
                    let marks = self.marks(&self.looks.run(base, t, c, &words), link);
                    for x in els(t, c).collect::<Vec<_>>() {
                        let name = t.nodes[x].local.as_str();
                        match name {
                            "t" if t.nodes[x].w => {
                                let mut s = String::new();
                                t.text_content(x, &mut s);
                                line.extend(text_node(&s, &marks));
                            }
                            "tab" if t.nodes[x].w => line.extend(text_node("\t", &marks)),
                            "noBreakHyphen" => line.extend(text_node("\u{2011}", &marks)),
                            "br" | "cr" if t.nodes[x].w => {
                                if t.attr(x, "w:type") == Some("page") {
                                    after.push(json!({"type": "page_break"}));
                                } else {
                                    line.push(json!({"type": "hard_break"}));
                                }
                            }
                            "footnoteReference" => line.extend(t.attr(x, "w:id").map(|s| s.to_string()).and_then(|id| self.note_ref(&id, false))),
                            "endnoteReference" => line.extend(t.attr(x, "w:id").map(|s| s.to_string()).and_then(|id| self.note_ref(&id, true))),
                            "drawing" | "pict" | "object" => after.extend(self.picture(t, x)),
                            _ => {}
                        }
                    }
                }
                "hyperlink" => {
                    let href = t.attr(c, "r:id").and_then(|id| self.rels.get(id)).filter(|h| h.starts_with("http")).cloned();
                    self.runs(t, c, base, href.as_deref().or(link), line, after);
                }
                "ins" | "smartTag" | "fldSimple" | "sdt" | "sdtContent" | "customXml" | "moveTo" => self.runs(t, c, base, link, line, after),
                _ => {}
            }
        }
    }

    /// One paragraph of the file → (its list, when it is an item of one; the paragraph; what follows it).
    fn para(&mut self, t: &Tree, p: usize) -> (Option<(String, &'static str, usize)>, Value, Vec<Value>) {
        let pr = child(t, p, "pPr");
        let of = self.looks.para(t, p, &mut self.own);
        let level = of.level;
        let num = pr.and_then(|x| child(t, x, "numPr"));
        let depth = num.and_then(|n| child(t, n, "ilvl")).and_then(|l| val(t, l).parse::<usize>().ok()).unwrap_or(0).min(8);
        let list = num.and_then(|n| child(t, n, "numId")).map(|n| val(t, n).to_string()).filter(|id| id != "0" && level == 0).map(|id| {
            let kind = self.nums.get(&id).copied().unwrap_or("num");
            (id, kind, depth)
        });
        let (mut line, mut after) = (Vec::new(), Vec::new());
        self.runs(t, p, &of.run, None, &mut line, &mut after);
        let written: String = line.iter().filter_map(|x| x.get("text").and_then(|t| t.as_str())).collect();
        // a paragraph with nothing written in it keeps to the side its kind keeps to
        let align = if written.chars().any(|c| c.is_alphanumeric()) { of.align(written.chars().any(|c| matches!(c, '\u{0590}'..='\u{08FF}'))) } else { "" };
        let indent = if list.is_some() { 0 } else { ((of.par.start.unwrap_or(0.0) / 567.0).round() as i64).clamp(0, 8) };
        let mut attrs = json!({"align": "", "style": if level > 0 { "" } else { of.key.as_str() }, "indent": indent, "_w": of.note(align)});
        let node = if level > 0 {
            attrs["level"] = json!(level);
            json!({"type": "heading", "attrs": attrs, "content": line})
        } else {
            json!({"type": "paragraph", "attrs": attrs, "content": line})
        };
        (list, node, after)
    }

    fn table(&mut self, t: &Tree, tbl: usize) -> Option<Value> {
        // every row: its cells as (column, width in columns, merged with the cell above, header, content)
        struct CellIn {
            col: usize,
            span: usize,
            cont: bool,
            start: bool,
            content: Vec<Value>,
            bg: String,
        }
        let mut rows: Vec<Vec<CellIn>> = Vec::new();
        for tr in els(t, tbl).filter(|x| is(t, *x, "tr")).collect::<Vec<_>>() {
            let mut col = 0;
            let mut row = Vec::new();
            for tc in els(t, tr).filter(|x| is(t, *x, "tc")).collect::<Vec<_>>() {
                let pr = child(t, tc, "tcPr");
                let span = pr.and_then(|p| child(t, p, "gridSpan")).and_then(|g| val(t, g).parse::<usize>().ok()).unwrap_or(1).max(1);
                let vm = pr.and_then(|p| child(t, p, "vMerge")).map(|v| val(t, v) == "restart");
                let bg =
                    pr.and_then(|p| child(t, p, "shd")).and_then(|s| t.attr(s, "w:fill")).filter(|f| f.len() == 6 && *f != "FFFFFF" && f.chars().all(|x| x.is_ascii_hexdigit())).map(|f| format!("#{}", f.to_lowercase())).unwrap_or_default();
                let mut content: Vec<Value> = if vm == Some(false) { Vec::new() } else { self.blocks(t, tc).into_iter().flat_map(for_cell).collect() };
                if content.is_empty() {
                    content.push(json!({"type": "paragraph"}));
                }
                row.push(CellIn { col, span, cont: vm == Some(false), start: vm == Some(true), content, bg });
                col += span;
            }
            rows.push(row);
        }
        if rows.is_empty() {
            return None;
        }
        let mut out = Vec::new();
        for r in 0..rows.len() {
            let mut cells = Vec::new();
            for c in 0..rows[r].len() {
                if rows[r][c].cont {
                    continue;
                }
                let mut rowspan = 1;
                if rows[r][c].start {
                    let col = rows[r][c].col;
                    while rows.get(r + rowspan).is_some_and(|next| next.iter().any(|x| x.col == col && x.cont)) {
                        rowspan += 1;
                    }
                }
                let cell = &mut rows[r][c];
                cells.push(json!({"type": "table_cell", "attrs": {"colspan": cell.span, "rowspan": rowspan, "colwidth": null, "bg": cell.bg}, "content": std::mem::take(&mut cell.content)}));
            }
            out.push(json!({"type": "table_row", "content": cells}));
        }
        Some(json!({"type": "table", "content": out}))
    }

    /// The blocks under an element of the file (the body, a cell, a note).
    fn blocks(&mut self, t: &Tree, parent: usize) -> Vec<Value> {
        let mut out: Vec<Value> = Vec::new();
        // the list the last block belongs to: its number in the file
        let mut cur: Option<String> = None;
        // a large opening word, which Word keeps as a paragraph of its own before the one it opens, and its lines
        let mut drop: Option<(Value, u64)> = None;
        for c in els(t, parent).collect::<Vec<_>>() {
            if !t.nodes[c].w {
                continue;
            }
            match t.nodes[c].local.as_str() {
                "p" => {
                    let (list, mut node, after) = self.para(t, c);
                    if let Some(n) = drop_lines(t, c).filter(|_| list.is_none() && after.is_empty() && kids_len(&node) > 0) {
                        out.extend(drop.replace((node, n)).map(|d| d.0));
                        continue;
                    }
                    if let Some((word, n)) = drop.take() {
                        if list.is_none() && kids_len(&node) > 0 && node["type"] == "paragraph" {
                            open_with(&mut node, word, n);
                        } else {
                            out.push(word);
                        }
                    }
                    match list {
                        Some((id, kind, depth)) => {
                            let item = json!({"type": "list_item", "content": [node]});
                            // a deeper item goes into the item before it, whatever its list's number; an item of the
                            // first level goes on with its own list
                            let goes_on = cur.is_some() && (depth > 0 || cur.as_deref() == Some(id.as_str()));
                            match out.last_mut().filter(|_| goes_on) {
                                Some(list) => push_item(list, depth, kind, item),
                                None => {
                                    out.push(new_list(kind, item));
                                    cur = Some(id);
                                }
                            }
                            if !after.is_empty() {
                                cur = None;
                            }
                        }
                        None => {
                            cur = None;
                            // a paragraph that only holds a picture or begins a page is that block alone
                            let empty = node.get("content").and_then(|c| c.as_array()).is_none_or(|c| c.is_empty());
                            if !(empty && !after.is_empty()) {
                                out.push(node);
                            }
                        }
                    }
                    out.extend(after);
                }
                "tbl" => {
                    cur = None;
                    out.extend(drop.take().map(|d| d.0));
                    out.extend(self.table(t, c));
                }
                "sdt" | "sdtContent" | "customXml" | "ins" => {
                    cur = None;
                    out.extend(drop.take().map(|d| d.0));
                    out.extend(self.blocks(t, c));
                }
                _ => {}
            }
        }
        out.extend(drop.map(|d| d.0));
        out
    }
}

/// The lines a paragraph of the file takes as the large opening word of the next one (Word's "drop cap").
fn drop_lines(t: &Tree, p: usize) -> Option<u64> {
    let f = child(t, p, "pPr").and_then(|x| child(t, x, "framePr"))?;
    t.attr(f, "w:dropCap").filter(|d| *d != "none")?;
    Some(t.attr(f, "w:lines").and_then(|l| l.parse::<u64>().ok()).unwrap_or(3).clamp(2, 6))
}
fn kids_len(n: &Value) -> usize {
    n.get("content").and_then(|c| c.as_array()).map(|c| c.len()).unwrap_or(0)
}
/// The opening word goes back to the head of its paragraph; its size is no longer its own, but its lines' height.
fn open_with(node: &mut Value, mut word: Value, lines: u64) {
    let Some(mut all) = word.get_mut("content").and_then(|c| c.as_array_mut()).map(std::mem::take) else { return };
    for x in &mut all {
        if let Some(marks) = x.get_mut("marks").and_then(|m| m.as_array_mut()) {
            marks.retain(|m| m["type"] != "size");
        }
    }
    if let Some(c) = node.get_mut("content").and_then(|c| c.as_array_mut()) {
        all.append(c);
        *c = all;
    }
    node["attrs"]["open"] = json!(lines);
}

fn new_list(kind: &str, item: Value) -> Value {
    if kind == "bullet" {
        json!({"type": "bullet_list", "content": [item]})
    } else {
        json!({"type": "ordered_list", "attrs": {"kind": kind}, "content": [item]})
    }
}
/// An item into a list, `depth` levels inside its last item.
fn push_item(list: &mut Value, depth: usize, kind: &str, item: Value) {
    let Some(items) = list.get_mut("content").and_then(|c| c.as_array_mut()) else { return };
    if depth == 0 || items.is_empty() {
        items.push(item);
        return;
    }
    let Some(inside) = items.last_mut().and_then(|i| i.get_mut("content")).and_then(|c| c.as_array_mut()) else { return };
    match inside.last_mut().filter(|l| matches!(l.get("type").and_then(|t| t.as_str()), Some("bullet_list" | "ordered_list"))) {
        Some(deeper) => push_item(deeper, depth - 1, kind, item),
        None => inside.push(new_list(kind, item)),
    }
}

/// a block as a note may hold it
fn for_note(mut b: Value) -> Option<Value> {
    match b.get("type").and_then(|t| t.as_str()) {
        Some("heading") => {
            b["type"] = json!("paragraph");
            if let Some(a) = b.get_mut("attrs").and_then(|a| a.as_object_mut()) {
                a.remove("level");
            }
            Some(b)
        }
        Some("paragraph" | "bullet_list" | "ordered_list" | "table" | "image") => Some(b),
        _ => None,
    }
}
/// a block as a cell of a table may hold it (a table inside a table becomes its paragraphs)
fn for_cell(b: Value) -> Vec<Value> {
    match b.get("type").and_then(|t| t.as_str()) {
        Some("paragraph" | "bullet_list" | "ordered_list") => vec![b],
        Some("heading") => for_note(b).into_iter().collect(),
        Some("table") => {
            let mut out = Vec::new();
            fn pars(n: &Value, out: &mut Vec<Value>) {
                if n.get("type").and_then(|t| t.as_str()) == Some("paragraph") {
                    out.push(n.clone());
                    return;
                }
                for k in n.get("content").and_then(|c| c.as_array()).map(|v| v.as_slice()).unwrap_or(&[]) {
                    pars(k, out);
                }
            }
            pars(&b, &mut out);
            out
        }
        _ => Vec::new(),
    }
}
/// A note of Word opens with its own mark and a space: the space is not part of what was written.
fn trim_lead(blocks: &mut [Value]) {
    let Some(first) = blocks.first_mut().and_then(|b| b.get_mut("content")).and_then(|c| c.as_array_mut()) else { return };
    let Some(text) = first.first().and_then(|n| n.get("text")).and_then(|t| t.as_str()) else { return };
    let cut = text.trim_start().to_string();
    if cut.is_empty() {
        first.remove(0);
    } else if cut.len() != text.len() {
        first[0]["text"] = json!(cut);
    }
}

/// The relations of a part of the file: id → target.
fn rels_of(buf: &[u8], part: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    if let Ok(Some(x)) = zip_entry(buf, part) {
        if let Ok(t) = Tree::parse(&x) {
            let mut all = Vec::new();
            t.desc(0, &|n| n.local == "Relationship", &mut all);
            for r in all {
                if let (Some(id), Some(target)) = (t.attr(r, "Id"), t.attr(r, "Target")) {
                    out.insert(id.to_string(), target.to_string());
                }
            }
        }
    }
    out
}

/// The editor's text of a Word file. The pictures are kept with the document `doc`.
pub(crate) fn read(db: &Connection, doc: i64, buf: &[u8]) -> Result<Value> {
    let xml = zip_entry(buf, "word/document.xml")?.ok_or_else(|| anyhow!("לא נמצא תוכן במסמך"))?;
    let t = Tree::parse(&xml)?;
    let mut nums = HashMap::new();
    if let Ok(Some(nx)) = zip_entry(buf, "word/numbering.xml") {
        if let Ok(nt) = Tree::parse(&nx) {
            let mut abs: HashMap<String, &'static str> = HashMap::new();
            let mut all = Vec::new();
            nt.desc(0, &|n| n.w && n.local == "abstractNum", &mut all);
            for a in all {
                let fmt = nt.first(a, &|n| n.w && n.local == "numFmt").map(|f| val(&nt, f)).unwrap_or("decimal");
                abs.insert(
                    nt.attr(a, "w:abstractNumId").unwrap_or("").to_string(),
                    if fmt == "bullet" {
                        "bullet"
                    } else if fmt.starts_with("hebrew") {
                        "heb"
                    } else {
                        "num"
                    },
                );
            }
            let mut all = Vec::new();
            nt.desc(0, &|n| n.w && n.local == "num", &mut all);
            for n in all {
                let a = child(&nt, n, "abstractNumId").map(|x| val(&nt, x)).unwrap_or("");
                nums.insert(nt.attr(n, "w:numId").unwrap_or("").to_string(), abs.get(a).copied().unwrap_or("num"));
            }
        }
    }
    let parse = |name: &str| zip_entry(buf, name).ok().flatten().and_then(|x| Tree::parse(&x).ok());
    let mut r = In {
        buf,
        db,
        doc,
        rels: rels_of(buf, "word/_rels/document.xml.rels"),
        looks: Looks::read(buf),
        own: Vec::new(),
        nums,
        foot: parse("word/footnotes.xml"),
        end: parse("word/endnotes.xml"),
        notes_fn: Vec::new(),
        notes_en: Vec::new(),
        seq: 0,
        pics: HashMap::new(),
    };
    let body = t.first(0, &|n| n.w && n.local == "body").context("לא נמצא תוכן במסמך")?;
    let mut main = r.blocks(&t, body);
    if main.is_empty() {
        main.push(json!({"type": "paragraph"}));
    }
    let heb = t.first(0, &|n| n.w && n.local == "footnotePr").and_then(|f| child(&t, f, "numFmt")).is_some_and(|f| val(&t, f).starts_with("hebrew"));
    let mut content = vec![json!({"type": "stream", "attrs": {"id": "main", "kind": "main", "name": "הטקסט הראשי"}, "content": main})];
    if !r.notes_fn.is_empty() {
        content.push(json!({"type": "stream", "attrs": {"id": "fn", "kind": "notes", "name": "הערות", "mark": if heb { "let" } else { "num" }, "place": "foot", "at": "side"}, "content": r.notes_fn}));
    }
    if !r.notes_en.is_empty() {
        content.push(json!({"type": "stream", "attrs": {"id": "en", "kind": "notes", "name": "הערות סוף", "mark": "num", "place": "end", "at": "below"}, "content": r.notes_en}));
    }
    let mut doc = json!({"type": "doc", "content": content});
    let styles = rebase(&mut doc, &r.own);
    Ok(json!({"v": 1, "doc": doc, "styles": styles}))
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocxReadArgs {
    /// the Word file, which is only read
    path: String,
    /// "book" (when not said) or "notebook"
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    kind: Option<String>,
}

/// A Word file becomes a new document, named as the file is → its number.
pub(crate) fn mine_docx_read(data: &Path, a: DocxReadArgs) -> Result<i64> {
    let p = Path::new(&a.path);
    if !p.extension().is_some_and(|e| e.eq_ignore_ascii_case("docx")) {
        anyhow::bail!("אפשר לייבא קובץ Word מסוג docx. קובץ doc ישן יש לשמור קודם ב־Word כ־docx.");
    }
    let buf = std::fs::read(p).with_context(|| format!("הקובץ לא נקרא: {}", a.path))?;
    let title = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let db = open(data)?;
    let kind = if a.kind.as_deref() == Some("notebook") { "notebook" } else { "book" };
    // The lock of the writes is held only to make the document and to put its text in: a long Word file is read for
    // seconds, and a save of the editor must not wait for it. The pictures kept meanwhile are rows of this document alone.
    let id = {
        let _g = writing();
        create(&db, kind, &title, "", "", &json!({}))?
    };
    match read(&db, id, &buf) {
        Ok(body) => {
            let _g = writing();
            replace_body(&db, id, &body)?;
            Ok(id)
        }
        Err(e) => {
            // nothing of a file that did not read stays
            let _g = writing();
            db.execute("DELETE FROM doc_file WHERE doc = ?1", [id])?;
            db.execute("DELETE FROM doc WHERE id = ?1", [id])?;
            Err(e)
        }
    }
}

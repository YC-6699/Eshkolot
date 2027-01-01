//! Word files of what the user writes: a document goes out as a .docx (`mine_doc_docx`), and a .docx comes in as a
//! new document (`mine_docx_read`, in `docx_in.rs`).
//!
//! Out: Word has one text with footnotes and endnotes, so the document's texts go into it so — the main text is the
//! file's text; the first text of notes with a mark is its footnotes (or its endnotes, when the text says the notes
//! stand at the end), the second its endnotes; a parallel text stands beside the main one in a table without lines,
//! a row a paragraph; and what Word has no form for — a commentary by its opening words, a third text of notes, a
//! text that is tied to nothing — follows the main text under its own name, each note opened by its words in bold
//! or by its mark. A book of several texts may go out otherwise (`Way`): every text whole, one after another, or each
//! in a file of its own; then what every other text says is listed under the headings of the places they are on.
//! Everything is written right to left. The paper, the margins, the head, the foot and the pages'
//! numbers are the document's own (`docx_page.rs`).
use super::docs::{attr, body_of, file_of, kids, kind, text_of};
use super::docx_page;
use super::hollow;
use super::open;
use super::opening;
use super::publish::file_name;
use crate::contract::lenient;
use anyhow::{Context, Result};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fmt::Write as _;
use std::io::Write as _;
use std::path::Path;

pub(crate) fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            '\t' | '\n' => o.push(c),
            c if (c as u32) < 0x20 || c == '\u{fffe}' || c == '\u{ffff}' => {}
            c => o.push(c),
        }
    }
    o
}

fn num_attr(n: &Value, k: &str) -> f64 {
    n.get("attrs").and_then(|a| a.get(k)).and_then(|v| v.as_f64()).unwrap_or(0.0)
}

/// The letters of a Hebrew count: א ב … י יא … (as the editor's own marks).
pub(crate) fn heb_mark(n: usize) -> String {
    crate::hebnum::heb(n as i64).replace(['׳', '״', '\'', '"'], "")
}

/// A colour as Word writes it: six hex digits.
fn hex(c: &str) -> Option<String> {
    let c = c.trim();
    if let Some(h) = c.strip_prefix('#') {
        if h.len() == 6 && h.chars().all(|x| x.is_ascii_hexdigit()) {
            return Some(h.to_uppercase());
        }
        if h.len() == 3 && h.chars().all(|x| x.is_ascii_hexdigit()) {
            return Some(h.chars().flat_map(|x| [x, x]).collect::<String>().to_uppercase());
        }
    }
    if let Some(r) = c.strip_prefix("rgb(").or_else(|| c.strip_prefix("rgba(")) {
        let p: Vec<u8> = r.trim_end_matches(')').split(',').take(3).filter_map(|x| x.trim().parse::<f64>().ok()).map(|x| x.clamp(0.0, 255.0) as u8).collect();
        if p.len() == 3 {
            return Some(format!("{:02X}{:02X}{:02X}", p[0], p[1], p[2]));
        }
    }
    None
}

/// The size of a picture, in pixels, from its first bytes (PNG, JPEG, GIF, BMP).
pub(crate) fn picture_size(b: &[u8]) -> Option<(u32, u32)> {
    if b.len() > 24 && b.starts_with(b"\x89PNG") {
        return Some((u32::from_be_bytes([b[16], b[17], b[18], b[19]]), u32::from_be_bytes([b[20], b[21], b[22], b[23]])));
    }
    if b.len() > 10 && (b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a")) {
        return Some((u16::from_le_bytes([b[6], b[7]]) as u32, u16::from_le_bytes([b[8], b[9]]) as u32));
    }
    if b.len() > 26 && b.starts_with(b"BM") {
        return Some((i32::from_le_bytes([b[18], b[19], b[20], b[21]]).unsigned_abs(), i32::from_le_bytes([b[22], b[23], b[24], b[25]]).unsigned_abs()));
    }
    if b.starts_with(&[0xff, 0xd8]) {
        let mut i = 2;
        while i + 9 < b.len() {
            if b[i] != 0xff {
                i += 1;
                continue;
            }
            let m = b[i + 1];
            if (0xc0..=0xcf).contains(&m) && m != 0xc4 && m != 0xc8 && m != 0xcc {
                return Some((u16::from_be_bytes([b[i + 7], b[i + 8]]) as u32, u16::from_be_bytes([b[i + 5], b[i + 6]]) as u32));
            }
            if m == 0xd8 || m == 0x01 || (0xd0..=0xd7).contains(&m) {
                i += 2;
                continue;
            }
            i += 2 + u16::from_be_bytes([b[i + 2], b[i + 3]]) as usize;
        }
    }
    None
}

/// where a text of notes goes in the Word file
#[derive(Clone, Copy, PartialEq)]
enum Slot {
    Foot,
    End,
    /// after the main text, each note opened by its mark
    Listed,
}

/// How a book of several texts goes into Word's one.
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Way {
    /// as Word can: footnotes, endnotes, a parallel text in a table
    Word,
    /// one file, every text whole after the one before it
    Row,
    /// only this text, by its place among them
    Only(usize),
}

/// The headings of the main text, and under which of them each note, and each paragraph of a translation, stands (how
/// many of them come before it). A text with headings of its own gets none.
#[derive(Default)]
struct Heads<'a> {
    all: Vec<&'a Value>,
    under: HashMap<&'a str, usize>,
}
impl<'a> Heads<'a> {
    fn walk(&mut self, n: &'a Value, notes: &HashMap<&'a str, &'a Value>, inside: bool) {
        if kind(n) == "heading" && !inside {
            self.all.push(n);
        } else if !inside && !attr(n, "id").is_empty() {
            // (what a translation's paragraph stands against)
            self.under.entry(attr(n, "id")).or_insert(self.all.len());
        }
        let marks = n.get("marks").and_then(|m| m.as_array()).map(|v| v.as_slice()).unwrap_or(&[]);
        for a in marks.iter().filter(|m| kind(m) == "dh").chain((kind(n) == "fnref").then_some(n)) {
            let aid = attr(a, "aid");
            if self.under.contains_key(aid) {
                continue;
            }
            self.under.insert(aid, self.all.len());
            // the notes written on this note stand where it does
            for k in notes.get(aid).map(|x| kids(x)).unwrap_or(&[]) {
                self.walk(k, notes, true);
            }
        }
        for k in kids(n) {
            self.walk(k, notes, inside);
        }
    }
    /// the headings to write before a note, when those of the first `done` of them were written or passed
    fn before(&self, aid: &str, done: &mut usize) -> Vec<&'a Value> {
        let Some(&to) = self.under.get(aid) else { return Vec::new() };
        if to <= *done {
            return Vec::new();
        }
        let mut open: Vec<(usize, &Value)> = Vec::new();
        for (i, h) in self.all[..to].iter().enumerate() {
            let l = num_attr(h, "level") as i64;
            open.retain(|(_, x)| (num_attr(x, "level") as i64) < l);
            open.push((i, h));
        }
        let from = std::mem::replace(done, to);
        open.into_iter().filter(|(i, _)| *i >= from).map(|(_, h)| h).collect()
    }
}

struct StreamInfo<'a> {
    node: &'a Value,
    kind: &'a str,
    slot: Slot,
}

/// How the paragraphs of one run of blocks are written.
#[derive(Default, Clone)]
struct Ctx {
    /// runs put at the head of the first paragraph (a footnote's own mark, a note's opening words)
    lead: Option<String>,
    /// the style of a plain paragraph here
    pstyle: Option<&'static str>,
    /// inside a list: its number in numbering.xml and the level
    list: Option<(usize, usize)>,
    /// the first paragraph of a list item carries the number, the others only stand under it
    item_first: bool,
}

struct Out<'a> {
    db: &'a Connection,
    doc: i64,
    streams: Vec<StreamInfo<'a>>,
    /// a note's blocks by its anchor
    notes: HashMap<&'a str, &'a Value>,
    /// an anchor's opening words (a commentary by its opening words), and its mark where the notes are listed
    lemma: HashMap<&'a str, String>,
    label: HashMap<&'a str, String>,
    foot: String,
    end: String,
    n_foot: usize,
    n_end: usize,
    /// rId → (target, type, external)
    rels: Vec<(String, &'static str, bool)>,
    media: Vec<(String, Vec<u8>)>,
    /// the lists of the file, each its kind: "bullet", "num", "heb"
    lists: Vec<&'static str>,
    pic: usize,
    /// the notes begin again at every heading of the first level
    by_chapter: bool,
    /// the document's styles, and the size (points) of the text where they name none
    styles: &'a Value,
    size: f64,
    /// the size of the opening word being written, and how far it stands under its line (half points)
    drop: (i64, i64),
    /// the width a picture may take, in Word's units (EMU): what is between the page's margins
    wide: i64,
}

const REL_LINK: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink";
const REL_IMAGE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";

impl<'a> Out<'a> {
    fn rel(&mut self, target: String, kind: &'static str, external: bool) -> String {
        self.rels.push((target, kind, external));
        format!("rId{}", self.rels.len() + 10)
    }

    /// A note's mark as the user set its look (`rm` in the text, `nm` at the note's head, the editor's marks.ts):
    /// the run `inner` with its style, and what was chosen over it — raised or on the line, bold, a colour — and
    /// what stands around it as text of its own.
    fn mark_run(&self, sid: &str, field: &str, rstyle: Option<&str>, inner: &str) -> String {
        let look = self.streams.iter().find(|s| attr(s.node, "id") == sid).and_then(|s| s.node.get("attrs")).and_then(|a| a.get(field));
        let get = |k: &str| look.and_then(|l| l.get(k));
        let mut rpr = String::new();
        if let Some(st) = rstyle {
            let _ = write!(rpr, "<w:rStyle w:val=\"{st}\"/>");
        }
        match get("b").and_then(Value::as_bool) {
            Some(true) => rpr.push_str("<w:b/><w:bCs/>"),
            Some(false) => rpr.push_str("<w:b w:val=\"0\"/><w:bCs w:val=\"0\"/>"),
            None => {}
        }
        if let Some(c) = get("color").and_then(Value::as_str).filter(|c| c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|x| x.is_ascii_hexdigit())) {
            let _ = write!(rpr, "<w:color w:val=\"{}\"/>", &c[1..]);
        }
        match get("up").and_then(Value::as_bool) {
            Some(true) => rpr.push_str("<w:vertAlign w:val=\"superscript\"/>"),
            Some(false) => rpr.push_str("<w:vertAlign w:val=\"baseline\"/>"),
            None if rstyle.is_none() => rpr.push_str("<w:vertAlign w:val=\"superscript\"/>"),
            None => {}
        }
        let (before, after) = match get("wrap").and_then(Value::as_str) {
            Some("()") => ("(", ")"),
            Some("[]") => ("[", "]"),
            Some(".") => ("", "."),
            Some(")") => ("", ")"),
            _ => ("", ""),
        };
        let side = |t: &str| if t.is_empty() { String::new() } else { format!("<w:r><w:rPr>{rpr}</w:rPr><w:t>{t}</w:t></w:r>") };
        format!("{}<w:r><w:rPr>{rpr}<w:rtl/></w:rPr>{inner}</w:r>{}", side(before), side(after))
    }

    fn slot_of(&self, sid: &str) -> Option<Slot> {
        self.streams.iter().find(|s| attr(s.node, "id") == sid).map(|s| s.slot)
    }

    /// the properties of a run, from the marks of a text node
    fn rpr(&mut self, n: &Value, extra: &str) -> (String, Option<String>) {
        let mut p = String::new();
        let mut link = None;
        let mut size = None;
        for m in n.get("marks").and_then(|m| m.as_array()).map(|v| v.as_slice()).unwrap_or(&[]) {
            match kind(m) {
                "strong" => p.push_str("<w:b/><w:bCs/>"),
                "em" => p.push_str("<w:i/><w:iCs/>"),
                "underline" => p.push_str("<w:u w:val=\"single\"/>"),
                "strike" => p.push_str("<w:strike/>"),
                "sup" => p.push_str("<w:vertAlign w:val=\"superscript\"/>"),
                "sub" => p.push_str("<w:vertAlign w:val=\"subscript\"/>"),
                "small" => size = size.or(Some(18.0)),
                "size" => {
                    let s = num_attr(m, "s");
                    if s >= 4.0 {
                        size = Some(s * 2.0);
                    }
                }
                "font" => {
                    let f = esc(attr(m, "f"));
                    if !f.is_empty() {
                        let _ = write!(p, "<w:rFonts w:ascii=\"{f}\" w:hAnsi=\"{f}\" w:cs=\"{f}\"/>");
                    }
                }
                "color" => {
                    if let Some(h) = hex(attr(m, "c")) {
                        let _ = write!(p, "<w:color w:val=\"{h}\"/>");
                    }
                }
                "bg" => {
                    if let Some(h) = hex(attr(m, "c")) {
                        let _ = write!(p, "<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{h}\"/>");
                    }
                }
                "link" => {
                    let href = attr(m, "href");
                    if href.starts_with("http") {
                        link = Some(self.rel(href.to_string(), REL_LINK, true));
                        p.push_str("<w:rStyle w:val=\"Hyperlink\"/>");
                    }
                }
                _ => {}
            }
        }
        if opening::lines(n) > 0 {
            size = Some(self.drop.0 as f64);
            if self.drop.1 > 0 {
                let _ = write!(p, "<w:position w:val=\"-{}\"/>", self.drop.1);
            }
        }
        if let Some(s) = size {
            let s = s.round() as i64;
            let _ = write!(p, "<w:sz w:val=\"{s}\"/><w:szCs w:val=\"{s}\"/>");
        }
        p.push_str(extra);
        p.push_str("<w:rtl/>");
        (order_rpr(&p), link)
    }

    fn inline(&mut self, n: &'a Value, out: &mut String) {
        if let Some(t) = n.get("text").and_then(|t| t.as_str()) {
            let (rpr, link) = self.rpr(n, "");
            let mut run = format!("<w:r><w:rPr>{rpr}</w:rPr>");
            for (i, part) in t.split('\t').enumerate() {
                if i > 0 {
                    run.push_str("<w:tab/>");
                }
                if !part.is_empty() {
                    let _ = write!(run, "<w:t xml:space=\"preserve\">{}</w:t>", esc(part));
                }
            }
            run.push_str("</w:r>");
            match link {
                Some(id) => {
                    let _ = write!(out, "<w:hyperlink r:id=\"{id}\">{run}</w:hyperlink>");
                }
                None => out.push_str(&run),
            }
            return;
        }
        match kind(n) {
            "hard_break" => out.push_str("<w:r><w:br/></w:r>"),
            // a side heading has no margin of its own in a Word file: its words stand in the text, bold
            "sideh" => {
                let t = attr(n, "text").trim();
                if !t.is_empty() {
                    let _ = write!(out, "<w:r><w:rPr><w:b/><w:bCs/></w:rPr><w:t xml:space=\"preserve\">{}. </w:t></w:r>", esc(t));
                }
            }
            "fnref" => {
                let aid = attr(n, "aid");
                let Some(note) = self.notes.get(aid).copied() else { return };
                match self.slot_of(attr(n, "sid")) {
                    Some(Slot::Foot) => {
                        self.n_foot += 1;
                        let id = self.n_foot;
                        let lead = format!("{}<w:r><w:t xml:space=\"preserve\"> </w:t></w:r>", self.mark_run(attr(n, "sid"), "nm", Some("FootnoteReference"), "<w:footnoteRef/>"));
                        let mut body = String::new();
                        self.blocks(kids(note), &mut body, &Ctx { lead: Some(lead), pstyle: Some("FootnoteText"), ..Ctx::default() });
                        let _ = write!(self.foot, "<w:footnote w:id=\"{id}\">{body}</w:footnote>");
                        out.push_str(&self.mark_run(attr(n, "sid"), "rm", Some("FootnoteReference"), &format!("<w:footnoteReference w:id=\"{id}\"/>")));
                    }
                    Some(Slot::End) => {
                        self.n_end += 1;
                        let id = self.n_end;
                        let lead = format!("{}<w:r><w:t xml:space=\"preserve\"> </w:t></w:r>", self.mark_run(attr(n, "sid"), "nm", Some("EndnoteReference"), "<w:endnoteRef/>"));
                        let mut body = String::new();
                        self.blocks(kids(note), &mut body, &Ctx { lead: Some(lead), pstyle: Some("EndnoteText"), ..Ctx::default() });
                        let _ = write!(self.end, "<w:endnote w:id=\"{id}\">{body}</w:endnote>");
                        out.push_str(&self.mark_run(attr(n, "sid"), "rm", Some("EndnoteReference"), &format!("<w:endnoteReference w:id=\"{id}\"/>")));
                    }
                    _ => {
                        let l = self.label.get(aid).cloned().unwrap_or_default();
                        out.push_str(&self.mark_run(attr(n, "sid"), "rm", None, &format!("<w:t xml:space=\"preserve\">{}</w:t>", esc(&l))));
                    }
                }
            }
            _ => {}
        }
    }

    /// the id of the Word style of a block
    fn pstyle(&self, n: &Value, ctx: &Ctx) -> Option<String> {
        if kind(n) == "heading" {
            return Some(format!("Heading{}", (num_attr(n, "level") as i64).clamp(1, 4)));
        }
        match attr(n, "style") {
            "" => ctx.pstyle.map(|s| s.to_string()),
            s => Some(style_id(s)),
        }
    }

    fn para(&mut self, n: &'a Value, out: &mut String, ctx: &Ctx, lead: Option<&str>, sect: Option<&str>) {
        let mut ppr = String::new();
        if let Some(s) = self.pstyle(n, ctx) {
            let _ = write!(ppr, "<w:pStyle w:val=\"{s}\"/>");
        }
        if let Some((num, lvl)) = ctx.list {
            if ctx.item_first {
                let _ = write!(ppr, "<w:numPr><w:ilvl w:val=\"{lvl}\"/><w:numId w:val=\"{num}\"/></w:numPr>");
            }
        }
        ppr.push_str("<w:bidi/>");
        // what the paragraph has of its own over its style (`fmt`): its spaces, its lines' height, its first line
        let fmt = n.get("attrs").and_then(|a| a.get("fmt")).filter(|f| f.is_object());
        let own = |k: &str| fmt.and_then(|f| f.get(k)).and_then(|v| v.as_f64()).filter(|v| (0.0..=6.0).contains(v));
        let key = if kind(n) == "heading" { format!("h{}", (num_attr(n, "level") as i64).clamp(1, 4)) } else { Some(attr(n, "style")).filter(|s| !s.is_empty()).unwrap_or("normal").to_string() };
        let pt = self.styles.get(&key).and_then(|s| s.get("size")).and_then(|v| v.as_f64()).filter(|s| *s >= 4.0).unwrap_or(self.size);
        if own("b").is_some() || own("a").is_some() || own("l").is_some() {
            ppr.push_str("<w:spacing");
            if let Some(b) = own("b") {
                let _ = write!(ppr, " w:before=\"{}\"", (b * pt * 20.0).round() as i64);
            }
            if let Some(a) = own("a") {
                let _ = write!(ppr, " w:after=\"{}\"", (a * pt * 20.0).round() as i64);
            }
            if let Some(l) = own("l").filter(|l| *l >= 0.8) {
                let _ = write!(ppr, " w:line=\"{}\" w:lineRule=\"auto\"", (l * 200.0).round() as i64);
            }
            ppr.push_str("/>");
        }
        let indent = num_attr(n, "indent") as i64;
        let list_in = match ctx.list {
            Some((_, lvl)) if !ctx.item_first => 720 * (lvl as i64 + 1),
            _ => 0,
        };
        if indent > 0 || list_in > 0 || own("f").is_some() {
            ppr.push_str("<w:ind");
            if indent > 0 || list_in > 0 {
                let _ = write!(ppr, " w:left=\"{}\"", indent * 567 + list_in);
            }
            if let Some(f) = own("f") {
                let _ = write!(ppr, " w:firstLine=\"{}\"", (f * pt * 20.0).round() as i64);
            }
            ppr.push_str("/>");
        }
        // in a paragraph written right to left Word's "left" is the side the line begins at
        match attr(n, "align") {
            "left" => ppr.push_str("<w:jc w:val=\"right\"/>"),
            "center" => ppr.push_str("<w:jc w:val=\"center\"/>"),
            // (Word has no paragraph whose last line alone stands in the middle)
            "justify" | "last" => ppr.push_str("<w:jc w:val=\"both\"/>"),
            // Word's own name for lines that reach both margins, the last one too
            "full" => ppr.push_str("<w:jc w:val=\"distribute\"/>"),
            "right" => ppr.push_str("<w:jc w:val=\"left\"/>"),
            _ => {}
        }
        if let Some(s) = sect {
            ppr.push_str(s);
        }
        // a large opening word is, in Word, a paragraph of its own in a frame, before the paragraph it opens
        let open = kids(n).iter().map(opening::lines).max().unwrap_or(0);
        if open == 1 {
            self.drop = ((pt * 2.0 * 1.7).round() as i64, 0);
        } else if open > 1 {
            let line = own("l").or_else(|| self.styles.get(&key).and_then(|s| s.get("line")).and_then(|v| v.as_f64())).filter(|l| *l >= 0.8).unwrap_or(1.5) * pt;
            // as high as from the top of the first line's letters to the foot of the last line's (a Hebrew letter is
            // about six tenths of its size), and lowered from where Word puts it to the last line
            let more = (open - 1) as f64 * line;
            self.drop = (((pt + more / 0.6) * 2.0).round() as i64, (0.2 * more * 2.0).round() as i64);
            let style = self.pstyle(n, ctx).map(|s| format!("<w:pStyle w:val=\"{s}\"/>")).unwrap_or_default();
            let _ = write!(
                out,
                "<w:p><w:pPr>{style}<w:keepNext/><w:framePr w:dropCap=\"drop\" w:lines=\"{open}\" w:wrap=\"around\" w:vAnchor=\"text\" w:hAnchor=\"text\" w:xAlign=\"right\"/><w:bidi/><w:spacing w:before=\"0\" w:after=\"0\" w:line=\"{}\" w:lineRule=\"exact\"/><w:ind w:firstLine=\"0\"/><w:textAlignment w:val=\"baseline\"/></w:pPr>",
                (open as f64 * line * 20.0).round() as i64
            );
            for k in kids(n).iter().filter(|k| opening::lines(k) > 0) {
                self.inline(k, out);
            }
            out.push_str("</w:p>");
        }
        let _ = write!(out, "<w:p><w:pPr>{ppr}</w:pPr>");
        if let Some(l) = lead {
            out.push_str(l);
        }
        for k in kids(n).iter().filter(|k| open < 2 || opening::lines(k) == 0) {
            self.inline(k, out);
        }
        out.push_str("</w:p>");
    }

    fn list(&mut self, n: &'a Value, out: &mut String, ctx: &Ctx) {
        let what = if kind(n) == "bullet_list" {
            "bullet"
        } else if attr(n, "kind") == "heb" {
            "heb"
        } else {
            "num"
        };
        self.lists.push(what);
        let num = self.lists.len();
        let lvl = ctx.list.map(|(_, l)| l + 1).unwrap_or(0).min(8);
        for item in kids(n) {
            let mut first = true;
            for b in kids(item) {
                let c = Ctx { list: Some((num, lvl)), item_first: first, lead: None, pstyle: ctx.pstyle };
                match kind(b) {
                    "bullet_list" | "ordered_list" => self.list(b, out, &c),
                    _ => self.para(b, out, &c, None, None),
                }
                first = false;
            }
        }
    }

    fn table(&mut self, n: &'a Value, out: &mut String, ctx: &Ctx) {
        let rows = kids(n);
        let cols: usize = rows.first().map(|r| kids(r).iter().map(|c| (num_attr(c, "colspan") as usize).max(1)).sum()).unwrap_or(1).max(1);
        out.push_str("<w:tbl><w:tblPr><w:bidiVisual/><w:tblW w:w=\"5000\" w:type=\"pct\"/><w:tblBorders>");
        for side in ["top", "left", "bottom", "right", "insideH", "insideV"] {
            let _ = write!(out, "<w:{side} w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"808080\"/>");
        }
        out.push_str("</w:tblBorders><w:tblLayout w:type=\"fixed\"/><w:tblCellMar><w:left w:w=\"100\" w:type=\"dxa\"/><w:right w:w=\"100\" w:type=\"dxa\"/></w:tblCellMar></w:tblPr><w:tblGrid>");
        let w = 9000 / cols;
        for _ in 0..cols {
            let _ = write!(out, "<w:gridCol w:w=\"{w}\"/>");
        }
        out.push_str("</w:tblGrid>");
        // a cell that goes down over rows: how many rows are left of it, and its width in columns
        let mut down: Vec<(usize, usize)> = vec![(0, 1); cols];
        for row in rows {
            out.push_str("<w:tr>");
            let mut cells = kids(row).iter();
            let mut col = 0;
            while col < cols {
                if down[col].0 > 0 {
                    let span = down[col].1.max(1);
                    down[col].0 -= 1;
                    let _ = write!(out, "<w:tc><w:tcPr><w:tcW w:w=\"{}\" w:type=\"dxa\"/><w:gridSpan w:val=\"{span}\"/><w:vMerge/></w:tcPr><w:p><w:pPr><w:bidi/></w:pPr></w:p></w:tc>", w * span);
                    col += span;
                    continue;
                }
                let Some(cell) = cells.next() else {
                    let _ = write!(out, "<w:tc><w:tcPr><w:tcW w:w=\"{w}\" w:type=\"dxa\"/></w:tcPr><w:p><w:pPr><w:bidi/></w:pPr></w:p></w:tc>");
                    col += 1;
                    continue;
                };
                let span = (num_attr(cell, "colspan") as usize).clamp(1, cols - col);
                let rowspan = (num_attr(cell, "rowspan") as usize).max(1);
                let mut pr = format!("<w:tcW w:w=\"{}\" w:type=\"dxa\"/>", w * span);
                if span > 1 {
                    let _ = write!(pr, "<w:gridSpan w:val=\"{span}\"/>");
                }
                if rowspan > 1 {
                    pr.push_str("<w:vMerge w:val=\"restart\"/>");
                    down[col] = (rowspan - 1, span);
                }
                let head = kind(cell) == "table_header";
                if let Some(h) = hex(attr(cell, "bg")) {
                    let _ = write!(pr, "<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{h}\"/>");
                } else if head {
                    pr.push_str("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"EDEDED\"/>");
                }
                let _ = write!(out, "<w:tc><w:tcPr>{pr}</w:tcPr>");
                let before = out.len();
                self.blocks(kids(cell), out, &Ctx { pstyle: if head { Some("TableHead") } else { ctx.pstyle }, ..Ctx::default() });
                if out.len() == before || out.ends_with("</w:tbl>") {
                    out.push_str("<w:p><w:pPr><w:bidi/></w:pPr></w:p>");
                }
                out.push_str("</w:tc>");
                col += span;
            }
            out.push_str("</w:tr>");
        }
        out.push_str("</w:tbl>");
    }

    fn image(&mut self, n: &Value, out: &mut String) {
        let name = attr(n, "src");
        let Ok(Some((mime, bytes))) = file_of(self.db, self.doc, name) else { return };
        let ext = match mime.as_str() {
            "image/png" => "png",
            "image/jpeg" => "jpeg",
            "image/gif" => "gif",
            "image/bmp" => "bmp",
            _ => "",
        };
        let Some((pw, ph)) = picture_size(&bytes).filter(|(w, h)| *w > 0 && *h > 0 && !ext.is_empty()) else {
            let _ = write!(out, "<w:p><w:pPr><w:bidi/><w:jc w:val=\"center\"/></w:pPr><w:r><w:rPr><w:rtl/></w:rPr><w:t>[תמונה: {}]</w:t></w:r></w:p>", esc(name));
            return;
        };
        self.pic += 1;
        let file = format!("image{}.{ext}", self.pic);
        let id = self.rel(format!("media/{file}"), REL_IMAGE, false);
        self.media.push((file, bytes));
        // 6.1 inches of text at most; a pixel of the screen is 9525 EMU
        let want = num_attr(n, "w");
        let wpx = if want >= 8.0 { want } else { pw as f64 };
        let cx = ((wpx * 9525.0) as i64).min(self.wide);
        let cy = (cx as f64 * ph as f64 / pw as f64) as i64;
        let jc = match attr(n, "align") {
            "right" => "left",
            "left" => "right",
            _ => "center",
        };
        let n = self.pic;
        let _ = write!(
            out,
            "<w:p><w:pPr><w:bidi/><w:jc w:val=\"{jc}\"/></w:pPr><w:r><w:drawing><wp:inline distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\"><wp:extent cx=\"{cx}\" cy=\"{cy}\"/><wp:docPr id=\"{n}\" name=\"Picture {n}\"/>\
             <a:graphic xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\"><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/picture\"><pic:pic xmlns:pic=\"http://schemas.openxmlformats.org/drawingml/2006/picture\">\
             <pic:nvPicPr><pic:cNvPr id=\"{n}\" name=\"Picture {n}\"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed=\"{id}\"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>\
             <pic:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"
        );
    }

    fn plain_par(&self, out: &mut String, style: &str, text: &str, extra_ppr: &str) {
        let _ = write!(out, "<w:p><w:pPr><w:pStyle w:val=\"{style}\"/>{extra_ppr}<w:bidi/></w:pPr><w:r><w:rPr><w:rtl/></w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>", esc(text));
    }

    /// the contents: a field Word fills again when asked, holding the headings as they are now
    fn toc(&self, out: &mut String) {
        let mut heads: Vec<(i64, String)> = Vec::new();
        if let Some(main) = self.streams.first() {
            for b in kids(main.node) {
                if kind(b) == "heading" {
                    let mut t = String::new();
                    text_of(b, &mut t);
                    if !t.trim().is_empty() {
                        heads.push(((num_attr(b, "level") as i64).clamp(1, 4), t.trim().to_string()));
                    }
                }
            }
        }
        self.plain_par(out, "TOCHeading", "תוכן העניינים", "");
        let begin = "<w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText xml:space=\"preserve\"> TOC \\o \"1-4\" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r>";
        let end = "<w:r><w:fldChar w:fldCharType=\"end\"/></w:r>";
        if heads.is_empty() {
            let _ = write!(out, "<w:p><w:pPr><w:bidi/></w:pPr>{begin}{end}</w:p>");
            return;
        }
        let last = heads.len() - 1;
        for (i, (lvl, t)) in heads.iter().enumerate() {
            let _ = write!(
                out,
                "<w:p><w:pPr><w:pStyle w:val=\"TOC{lvl}\"/><w:bidi/></w:pPr>{}<w:r><w:rPr><w:rtl/></w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r>{}</w:p>",
                if i == 0 { begin } else { "" },
                esc(t),
                if i == last { end } else { "" }
            );
        }
    }

    /// the index of the sources brought: every source once, in the order of the alphabet
    fn sources(&self, out: &mut String) {
        let mut all: Vec<String> = Vec::new();
        fn walk(n: &Value, all: &mut Vec<String>) {
            if kind(n) == "quote" && !attr(n, "label").is_empty() {
                all.push(attr(n, "label").to_string());
            }
            for m in n.get("marks").and_then(|m| m.as_array()).map(|v| v.as_slice()).unwrap_or(&[]) {
                if kind(m) == "cite" && !attr(m, "label").is_empty() {
                    all.push(attr(m, "label").to_string());
                }
            }
            for k in kids(n) {
                walk(k, all);
            }
        }
        for s in &self.streams {
            walk(s.node, &mut all);
        }
        all.sort();
        all.dedup();
        self.plain_par(out, "TOCHeading", "מפתח המקורות", "");
        for s in all {
            self.plain_par(out, "TOC1", &s, "");
        }
    }

    fn blocks(&mut self, list: &'a [Value], out: &mut String, ctx: &Ctx) {
        let mut lead = ctx.lead.clone();
        for b in list {
            match kind(b) {
                "paragraph" | "heading" => {
                    let l = lead.take();
                    self.para(b, out, ctx, l.as_deref(), None);
                }
                "bullet_list" | "ordered_list" => self.list(b, out, ctx),
                "table" => self.table(b, out, ctx),
                "image" => self.image(b, out),
                "quote" => {
                    self.blocks(kids(b), out, &Ctx { pstyle: Some("Quote"), ..Ctx::default() });
                    let label = attr(b, "label");
                    if !label.is_empty() {
                        self.plain_par(out, "Source", &format!("({label})"), "");
                    }
                }
                "horizontal_rule" => out.push_str("<w:p><w:pPr><w:pBdr><w:bottom w:val=\"single\" w:sz=\"6\" w:space=\"1\" w:color=\"808080\"/></w:pBdr><w:bidi/></w:pPr></w:p>"),
                "divider" => self.plain_par(out, "Divider", attr(b, "label"), ""),
                "page_break" => out.push_str("<w:p><w:pPr><w:bidi/></w:pPr><w:r><w:br w:type=\"page\"/></w:r></w:p>"),
                "toc" => self.toc(out),
                "srcindex" => self.sources(out),
                "note" => {
                    let aid = attr(b, "aid");
                    let l = match (self.lemma.get(aid), self.label.get(aid)) {
                        (Some(w), _) => format!("<w:r><w:rPr><w:b/><w:bCs/><w:rtl/></w:rPr><w:t xml:space=\"preserve\">{}. </w:t></w:r>", esc(w)),
                        (None, Some(m)) => format!("<w:r><w:rPr><w:b/><w:bCs/><w:rtl/></w:rPr><w:t xml:space=\"preserve\">{} </w:t></w:r>", esc(m)),
                        _ => String::new(),
                    };
                    self.blocks(kids(b), out, &Ctx { lead: Some(l), ..Ctx::default() });
                }
                _ => {}
            }
        }
        // a lead with no paragraph to carry it (a note that is only a table)
        if let Some(l) = lead.filter(|l| !l.is_empty()) {
            if ctx.lead.is_some() && !list.iter().any(|b| matches!(kind(b), "paragraph" | "heading")) {
                let _ = write!(out, "<w:p><w:pPr><w:bidi/></w:pPr>{l}</w:p>");
            }
        }
    }
}

/// Word reads a run's properties only in its own order.
fn order_rpr(p: &str) -> String {
    const ORDER: [&str; 15] = ["<w:rStyle", "<w:rFonts", "<w:b/>", "<w:bCs", "<w:i/>", "<w:iCs", "<w:strike", "<w:color", "<w:position", "<w:sz ", "<w:szCs", "<w:u ", "<w:shd", "<w:vertAlign", "<w:rtl"];
    let parts: Vec<&str> = p.split_inclusive("/>").collect();
    let mut out = String::with_capacity(p.len());
    for o in ORDER {
        if let Some(x) = parts.iter().find(|x| x.starts_with(o)) {
            out.push_str(x);
        }
    }
    out
}

/// A style's id in the Word file: the editor's own, when Word can take it.
fn style_id(s: &str) -> String {
    match s {
        "quote" => "Quote".into(),
        "small" => "SmallText".into(),
        "title" => "Title".into(),
        "center" => "Centered".into(),
        s if s.chars().all(|c| c.is_ascii_alphanumeric()) => format!("U{s}"),
        s => format!("U{:x}", s.bytes().fold(0u64, |h, b| h.wrapping_mul(31).wrapping_add(b as u64))),
    }
}

/// styles.xml: Word's own names for the headings and the notes, and the document's own styles.
fn styles_xml(styles: &Value, font: &str, size: f64) -> String {
    let f = esc(font);
    let half = (size * 2.0).round() as i64;
    let mut s = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:styles xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:docDefaults><w:rPrDefault><w:rPr>\
         <w:rFonts w:ascii=\"{f}\" w:hAnsi=\"{f}\" w:cs=\"{f}\"/><w:sz w:val=\"{half}\"/><w:szCs w:val=\"{half}\"/><w:lang w:val=\"en-US\" w:bidi=\"he-IL\"/></w:rPr></w:rPrDefault>\
         <w:pPrDefault><w:pPr><w:spacing w:after=\"120\" w:line=\"300\" w:lineRule=\"auto\"/></w:pPr></w:pPrDefault></w:docDefaults>"
    );
    // (id, name, based on, paragraph properties, run properties, the editor's id of the style)
    let small = half * 85 / 100;
    let table: Vec<(&str, &str, &str, String, String, &str)> = vec![
        ("Normal", "Normal", "", "<w:bidi/>".into(), String::new(), "normal"),
        (
            "Heading1",
            "heading 1",
            "Normal",
            "<w:keepNext/><w:spacing w:before=\"360\" w:after=\"160\"/><w:jc w:val=\"center\"/><w:outlineLvl w:val=\"0\"/>".into(),
            format!("<w:b/><w:bCs/><w:sz w:val=\"{0}\"/><w:szCs w:val=\"{0}\"/>", half * 175 / 100),
            "h1",
        ),
        ("Heading2", "heading 2", "Normal", "<w:keepNext/><w:spacing w:before=\"280\" w:after=\"120\"/><w:outlineLvl w:val=\"1\"/>".into(), format!("<w:b/><w:bCs/><w:sz w:val=\"{0}\"/><w:szCs w:val=\"{0}\"/>", half * 140 / 100), "h2"),
        ("Heading3", "heading 3", "Normal", "<w:keepNext/><w:spacing w:before=\"220\" w:after=\"100\"/><w:outlineLvl w:val=\"2\"/>".into(), format!("<w:b/><w:bCs/><w:sz w:val=\"{0}\"/><w:szCs w:val=\"{0}\"/>", half * 118 / 100), "h3"),
        ("Heading4", "heading 4", "Normal", "<w:keepNext/><w:spacing w:before=\"180\" w:after=\"80\"/><w:outlineLvl w:val=\"3\"/>".into(), "<w:b/><w:bCs/>".into(), "h4"),
        ("Title", "Title", "Normal", "<w:spacing w:before=\"240\" w:after=\"300\"/><w:jc w:val=\"center\"/>".into(), format!("<w:b/><w:bCs/><w:sz w:val=\"{0}\"/><w:szCs w:val=\"{0}\"/>", half * 210 / 100), "title"),
        ("Quote", "Quote", "Normal", "<w:ind w:left=\"720\" w:right=\"720\"/>".into(), format!("<w:sz w:val=\"{0}\"/><w:szCs w:val=\"{0}\"/>", half * 94 / 100), "quote"),
        ("SmallText", "Small Text", "Normal", String::new(), format!("<w:sz w:val=\"{small}\"/><w:szCs w:val=\"{small}\"/>"), "small"),
        ("Centered", "Centered", "Normal", "<w:jc w:val=\"center\"/>".into(), String::new(), "center"),
        ("Source", "Source", "Normal", "<w:ind w:left=\"720\"/>".into(), format!("<w:b/><w:bCs/><w:color w:val=\"005873\"/><w:sz w:val=\"{small}\"/><w:szCs w:val=\"{small}\"/>"), ""),
        (
            "Divider",
            "Divider",
            "Normal",
            "<w:pBdr><w:bottom w:val=\"single\" w:sz=\"8\" w:space=\"2\" w:color=\"005873\"/></w:pBdr><w:spacing w:before=\"360\" w:after=\"200\"/><w:jc w:val=\"center\"/>".into(),
            "<w:b/><w:bCs/><w:color w:val=\"005873\"/>".into(),
            "",
        ),
        ("TableHead", "Table Head", "Normal", String::new(), "<w:b/><w:bCs/>".into(), ""),
        ("FootnoteText", "footnote text", "Normal", "<w:spacing w:after=\"40\" w:line=\"240\" w:lineRule=\"auto\"/>".into(), format!("<w:sz w:val=\"{small}\"/><w:szCs w:val=\"{small}\"/>"), ""),
        ("EndnoteText", "endnote text", "Normal", "<w:spacing w:after=\"40\" w:line=\"240\" w:lineRule=\"auto\"/>".into(), format!("<w:sz w:val=\"{small}\"/><w:szCs w:val=\"{small}\"/>"), ""),
        ("TOCHeading", "TOC Heading", "Normal", "<w:spacing w:before=\"240\" w:after=\"120\"/>".into(), "<w:b/><w:bCs/>".into(), ""),
        ("TOC1", "toc 1", "Normal", "<w:spacing w:after=\"60\"/>".into(), String::new(), ""),
        ("TOC2", "toc 2", "Normal", "<w:spacing w:after=\"60\"/><w:ind w:left=\"360\"/>".into(), String::new(), ""),
        ("TOC3", "toc 3", "Normal", "<w:spacing w:after=\"60\"/><w:ind w:left=\"720\"/>".into(), String::new(), ""),
        ("TOC4", "toc 4", "Normal", "<w:spacing w:after=\"60\"/><w:ind w:left=\"1080\"/>".into(), String::new(), ""),
    ];
    // what the user set of a style comes after the style's own, so it wins
    let own = |id: &str| -> (String, String) {
        let Some(d) = styles.get(id).filter(|d| d.is_object()) else { return (String::new(), String::new()) };
        let (mut p, mut r) = (String::new(), String::new());
        let pt = d.get("size").and_then(|v| v.as_f64()).filter(|s| *s >= 4.0).unwrap_or(size);
        let (b, a) = (d.get("before").and_then(|v| v.as_f64()), d.get("after").and_then(|v| v.as_f64()));
        let line = d.get("line").and_then(|v| v.as_f64()).filter(|l| *l >= 0.8);
        if b.is_some() || a.is_some() || line.is_some() {
            p.push_str("<w:spacing");
            if let Some(b) = b {
                let _ = write!(p, " w:before=\"{}\"", (b * pt * 20.0).round() as i64);
            }
            if let Some(a) = a {
                let _ = write!(p, " w:after=\"{}\"", (a * pt * 20.0).round() as i64);
            }
            if let Some(l) = line {
                let _ = write!(p, " w:line=\"{}\" w:lineRule=\"auto\"", (l * 200.0).round() as i64);
            }
            p.push_str("/>");
        }
        if let Some(fi) = d.get("first").and_then(|v| v.as_f64()).filter(|f| *f > 0.0) {
            let _ = write!(p, "<w:ind w:firstLine=\"{}\"/>", (fi * pt * 20.0).round() as i64);
        }
        match d.get("align").and_then(|v| v.as_str()).unwrap_or("") {
            "left" => p.push_str("<w:jc w:val=\"right\"/>"),
            "center" => p.push_str("<w:jc w:val=\"center\"/>"),
            "justify" | "last" => p.push_str("<w:jc w:val=\"both\"/>"),
            "full" => p.push_str("<w:jc w:val=\"distribute\"/>"),
            "right" => p.push_str("<w:jc w:val=\"left\"/>"),
            _ => {}
        }
        if let Some(f) = d.get("font").and_then(|v| v.as_str()).filter(|f| !f.is_empty()) {
            let f = esc(f);
            let _ = write!(r, "<w:rFonts w:ascii=\"{f}\" w:hAnsi=\"{f}\" w:cs=\"{f}\"/>");
        }
        match d.get("bold").and_then(|v| v.as_bool()) {
            Some(true) => r.push_str("<w:b/><w:bCs/>"),
            Some(false) => r.push_str("<w:b w:val=\"0\"/><w:bCs w:val=\"0\"/>"),
            None => {}
        }
        match d.get("italic").and_then(|v| v.as_bool()) {
            Some(true) => r.push_str("<w:i/><w:iCs/>"),
            Some(false) => r.push_str("<w:i w:val=\"0\"/><w:iCs w:val=\"0\"/>"),
            None => {}
        }
        if let Some(h) = d.get("color").and_then(|v| v.as_str()).and_then(hex) {
            let _ = write!(r, "<w:color w:val=\"{h}\"/>");
        }
        if d.get("size").and_then(|v| v.as_f64()).is_some_and(|s| s >= 4.0) {
            let h = (pt * 2.0).round() as i64;
            let _ = write!(r, "<w:sz w:val=\"{h}\"/><w:szCs w:val=\"{h}\"/>");
        }
        (p, r)
    };
    let one = |s: &mut String, id: &str, name: &str, based: &str, ppr: &str, rpr: &str, def: bool| {
        let _ = write!(s, "<w:style w:type=\"paragraph\"{} w:styleId=\"{id}\"><w:name w:val=\"{}\"/>", if def { " w:default=\"1\"" } else { "" }, esc(name));
        if !based.is_empty() {
            let _ = write!(s, "<w:basedOn w:val=\"{based}\"/>");
        }
        let _ = write!(s, "<w:qFormat/><w:pPr>{}</w:pPr><w:rPr>{}</w:rPr></w:style>", merge_props(ppr), merge_props(rpr));
    };
    for (id, name, based, ppr, rpr, mine) in &table {
        let (p2, r2) = if mine.is_empty() { (String::new(), String::new()) } else { own(mine) };
        one(&mut s, id, name, based, &format!("{ppr}{p2}"), &format!("{rpr}{r2}"), *id == "Normal");
    }
    if let Some(map) = styles.as_object() {
        for (id, d) in map {
            if matches!(id.as_str(), "normal" | "h1" | "h2" | "h3" | "h4" | "quote" | "small" | "title" | "center") {
                continue;
            }
            let (p, r) = own(id);
            one(&mut s, &style_id(id), d.get("name").and_then(|v| v.as_str()).unwrap_or(id), "Normal", &p, &r, false);
        }
    }
    s.push_str(
        "<w:style w:type=\"character\" w:styleId=\"FootnoteReference\"><w:name w:val=\"footnote reference\"/><w:rPr><w:vertAlign w:val=\"superscript\"/></w:rPr></w:style>\
         <w:style w:type=\"character\" w:styleId=\"EndnoteReference\"><w:name w:val=\"endnote reference\"/><w:rPr><w:vertAlign w:val=\"superscript\"/></w:rPr></w:style>\
         <w:style w:type=\"character\" w:styleId=\"Hyperlink\"><w:name w:val=\"Hyperlink\"/><w:rPr><w:color w:val=\"005873\"/><w:u w:val=\"single\"/></w:rPr></w:style></w:styles>",
    );
    s
}

/// Of properties written twice the later one stays (the user's over the style's own), each kind once, in the order
/// Word reads them in.
fn merge_props(p: &str) -> String {
    // a border holds elements of its own: it is taken whole
    let (mut rest, mut border) = (p.to_string(), String::new());
    if let (Some(a), Some(b)) = (rest.find("<w:pBdr>"), rest.find("</w:pBdr>")) {
        border = rest[a..b + 9].to_string();
        rest.replace_range(a..b + 9, "");
    }
    let name = |x: &str| x.split([' ', '/']).next().unwrap_or("").to_string();
    let mut out: Vec<&str> = Vec::new();
    for x in rest.split_inclusive("/>").filter(|x| !x.trim().is_empty()) {
        let n = name(x);
        match out.iter().position(|y| name(y) == n) {
            Some(i) => out[i] = x,
            None => out.push(x),
        }
    }
    if !border.is_empty() {
        out.push(&border);
    }
    const ORDER: [&str; 17] = ["<w:keepNext", "<w:pageBreakBefore", "<w:pBdr>", "<w:bidi", "<w:spacing", "<w:ind", "<w:jc", "<w:outlineLvl", "<w:rFonts", "<w:b", "<w:bCs", "<w:i", "<w:iCs", "<w:color", "<w:sz", "<w:szCs", "<w:u"];
    let rank = |x: &str| {
        let n = if x.starts_with("<w:pBdr>") { "<w:pBdr>".to_string() } else { name(x) };
        ORDER.iter().position(|o| *o == n).unwrap_or(ORDER.len())
    };
    let mut ranked: Vec<(usize, usize, &str)> = out.iter().enumerate().map(|(i, x)| (rank(x), i, *x)).collect();
    ranked.sort();
    ranked.iter().map(|x| x.2).collect()
}

fn numbering_xml(lists: &[&str]) -> String {
    let mut s = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:numbering xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">");
    for (id, fmt) in [(0, "bullet"), (1, "decimal"), (2, "hebrew1")] {
        let _ = write!(s, "<w:abstractNum w:abstractNumId=\"{id}\"><w:multiLevelType w:val=\"hybridMultilevel\"/>");
        for lvl in 0..9 {
            let text = if fmt == "bullet" { "•".to_string() } else { format!("%{}.", lvl + 1) };
            let _ =
                write!(s, "<w:lvl w:ilvl=\"{lvl}\"><w:start w:val=\"1\"/><w:numFmt w:val=\"{fmt}\"/><w:lvlText w:val=\"{text}\"/><w:lvlJc w:val=\"left\"/><w:pPr><w:ind w:left=\"{}\" w:hanging=\"360\"/></w:pPr></w:lvl>", 720 * (lvl + 1));
        }
        s.push_str("</w:abstractNum>");
    }
    for (i, what) in lists.iter().enumerate() {
        let a = match *what {
            "bullet" => 0,
            "heb" => 2,
            _ => 1,
        };
        let _ = write!(s, "<w:num w:numId=\"{}\"><w:abstractNumId w:val=\"{a}\"/><w:lvlOverride w:ilvl=\"0\"><w:startOverride w:val=\"1\"/></w:lvlOverride></w:num>", i + 1);
    }
    s.push_str("</w:numbering>");
    s
}

const NS: &str = "xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:wp=\"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing\"";

/// Is anything written in a text?
fn says(s: &Value) -> bool {
    kids(s).iter().any(|b| {
        let mut t = String::new();
        text_of(b, &mut t);
        !t.trim().is_empty() || matches!(kind(b), "table" | "image") || kids(b).iter().any(|k| matches!(kind(k), "table" | "image"))
    })
}

/// The whole .docx of a document's kept text.
pub(crate) fn make(db: &Connection, doc: i64, named: (&str, &str), body: &Value, look: (&str, f64), way: Way) -> Result<Vec<u8>> {
    let (font, size) = look;
    let pm = &opening::mark_words(body);
    let null = Value::Null;
    let styles = body.get("styles").unwrap_or(&null);
    // which text goes where
    let mut streams: Vec<StreamInfo> = Vec::new();
    let (mut foot_taken, mut end_taken) = (false, false);
    // Word has no note on a note: a text of notes that a note of another text leads to is listed after the text,
    // its marks written as they are
    let mut on_notes: Vec<&str> = Vec::new();
    fn refs_in<'a>(n: &'a Value, out: &mut Vec<&'a str>) {
        if kind(n) == "fnref" {
            out.push(attr(n, "sid"));
        }
        for k in kids(n) {
            refs_in(k, out);
        }
    }
    for s in kids(pm).iter().skip(1).filter(|s| attr(s, "kind") == "notes") {
        refs_in(s, &mut on_notes);
    }
    for s in kids(pm) {
        let k = attr(s, "kind");
        let slot = if way != Way::Word || k != "notes" || on_notes.contains(&attr(s, "id")) {
            Slot::Listed
        } else {
            let want_end = matches!(attr(s, "place"), "end" | "endbook");
            if !want_end && !foot_taken {
                foot_taken = true;
                Slot::Foot
            } else if !end_taken {
                end_taken = true;
                Slot::End
            } else if !foot_taken {
                foot_taken = true;
                Slot::Foot
            } else {
                Slot::Listed
            }
        };
        streams.push(StreamInfo { node: s, kind: if streams.is_empty() { "main" } else { k }, slot });
    }
    let main = streams.first().context("אין עדיין טקסט בספר הזה")?.node;
    let mut notes: HashMap<&str, &Value> = HashMap::new();
    for s in &streams {
        for n in kids(s.node) {
            if kind(n) == "note" {
                notes.insert(attr(n, "aid"), n);
            }
        }
    }
    // the opening words of every commentary's note, and the marks of the notes that are listed
    let mut lemma: HashMap<&str, String> = HashMap::new();
    let mut label: HashMap<&str, String> = HashMap::new();
    let mut count: HashMap<&str, usize> = HashMap::new();
    fn walk<'a>(n: &'a Value, streams: &[StreamInfo<'a>], notes: &HashMap<&'a str, &'a Value>, lemma: &mut HashMap<&'a str, String>, label: &mut HashMap<&'a str, String>, count: &mut HashMap<&'a str, usize>, seen: &mut Vec<&'a str>) {
        if kind(n) == "heading" && n.get("attrs").and_then(|a| a.get("level")).and_then(|l| l.as_i64()) == Some(1) {
            for s in streams.iter().filter(|s| s.slot == Slot::Listed && attr(s.node, "restart") == "chapter") {
                count.insert(attr(s.node, "id"), 0);
            }
        }
        if kind(n) == "fnref" {
            let sid = attr(n, "sid");
            if let Some(s) = streams.iter().find(|s| attr(s.node, "id") == sid && s.slot == Slot::Listed) {
                let c = count.entry(sid).or_insert(0);
                *c += 1;
                label.insert(attr(n, "aid"), if attr(s.node, "mark") == "let" { heb_mark(*c) } else { c.to_string() });
            }
            // the notes written on this note are counted here, where it stands in the main text
            if let Some(note) = notes.get(attr(n, "aid")).filter(|_| !seen.contains(&attr(n, "aid"))) {
                seen.push(attr(n, "aid"));
                for k in kids(note) {
                    walk(k, streams, notes, lemma, label, count, seen);
                }
            }
        }
        if let Some(t) = n.get("text").and_then(|t| t.as_str()) {
            for m in n.get("marks").and_then(|m| m.as_array()).map(|v| v.as_slice()).unwrap_or(&[]) {
                if kind(m) == "dh" {
                    lemma.entry(attr(m, "aid")).or_default().push_str(t);
                }
            }
        }
        for k in kids(n) {
            walk(k, streams, notes, lemma, label, count, seen);
        }
    }
    walk(main, &streams, &notes, &mut lemma, &mut label, &mut count, &mut Vec::new());
    for l in lemma.values_mut() {
        *l = l.split_whitespace().collect::<Vec<_>>().join(" ").trim_end_matches([',', '.', ';', ':', '!', '?', '-', '–']).to_string();
    }
    let by_chapter = streams.iter().any(|s| s.slot != Slot::Listed && attr(s.node, "restart") == "chapter");
    let fmt_of = |slot: Slot| streams.iter().find(|s| s.slot == slot).map(|s| if attr(s.node, "mark") == "let" { "hebrew1" } else { "decimal" }).unwrap_or("decimal");
    let (foot_fmt, end_fmt) = (fmt_of(Slot::Foot), fmt_of(Slot::End));
    let pars: Vec<&Value> = streams.iter().filter(|s| s.kind == "par" && way == Way::Word).map(|s| s.node).collect();
    let after: Vec<&Value> = (streams.iter().enumerate().skip(1))
        .filter(|(i, s)| match way {
            Way::Word => s.slot == Slot::Listed && s.kind != "par",
            Way::Row => true,
            Way::Only(n) => *i == n,
        })
        .map(|(_, s)| s.node)
        .collect();
    let mut heads = Heads::default();
    if way != Way::Word {
        heads.walk(main, &notes, false);
    }
    let mut o =
        Out { db, doc, streams, notes, lemma, label, foot: String::new(), end: String::new(), n_foot: 0, n_end: 0, rels: Vec::new(), media: Vec::new(), lists: Vec::new(), pic: 0, by_chapter, styles, size, drop: (0, 0), wide: 5_580_000 };

    let note_pr = |restart: bool| {
        format!("<w:footnotePr><w:numFmt w:val=\"{foot_fmt}\"/>{0}</w:footnotePr><w:endnotePr><w:numFmt w:val=\"{end_fmt}\"/>{0}</w:endnotePr>", if restart { "<w:numStart w:val=\"1\"/><w:numRestart w:val=\"eachSect\"/>" } else { "" })
    };
    let page = docx_page::of(body, main, named.0, named.1, NS);
    o.wide = page.wide;
    let mut sections = 0;
    let mut section = |notes: String| {
        sections += 1;
        page.section(sections == 1, &notes)
    };
    let mut body_xml = String::new();
    let ctx = Ctx::default();
    if !matches!(way, Way::Word | Way::Row | Way::Only(0)) {
        // (the main text is in a file of its own)
    } else if pars.is_empty() {
        // the notes begin again at a chapter: a chapter is a section of the Word file, ended by its last paragraph
        let list = kids(main);
        if o.by_chapter {
            let is_h1 = |b: &Value| kind(b) == "heading" && num_attr(b, "level") as i64 == 1;
            for (i, b) in list.iter().enumerate() {
                let ends = list.get(i + 1).is_some_and(is_h1) && i > 0;
                let sect = if ends { section(format!("{}<w:type w:val=\"continuous\"/>", note_pr(true))) } else { String::new() };
                if ends && matches!(kind(b), "paragraph" | "heading") {
                    o.para(b, &mut body_xml, &ctx, None, Some(&sect));
                } else {
                    o.blocks(std::slice::from_ref(b), &mut body_xml, &ctx);
                    if ends {
                        let _ = write!(body_xml, "<w:p><w:pPr><w:bidi/>{sect}</w:pPr></w:p>");
                    }
                }
            }
        } else {
            o.blocks(list, &mut body_xml, &ctx);
        }
    } else {
        // a row a block of the main text, and beside it the paragraphs of each parallel text that stand against it
        let cols = pars.len() + 1;
        let w = 9000 / cols;
        body_xml.push_str(
            "<w:tbl><w:tblPr><w:bidiVisual/><w:tblW w:w=\"5000\" w:type=\"pct\"/><w:tblLayout w:type=\"fixed\"/><w:tblCellMar><w:left w:w=\"140\" w:type=\"dxa\"/><w:right w:w=\"140\" w:type=\"dxa\"/></w:tblCellMar></w:tblPr><w:tblGrid>",
        );
        for _ in 0..cols {
            let _ = write!(body_xml, "<w:gridCol w:w=\"{w}\"/>");
        }
        body_xml.push_str("</w:tblGrid>");
        let blocks = kids(main);
        let known: Vec<&str> = blocks.iter().map(|b| attr(b, "id")).filter(|i| !i.is_empty()).collect();
        for (bi, b) in blocks.iter().enumerate() {
            let _ = write!(body_xml, "<w:tr><w:tc><w:tcPr><w:tcW w:w=\"{w}\" w:type=\"dxa\"/></w:tcPr>");
            let at = body_xml.len();
            o.blocks(std::slice::from_ref(b), &mut body_xml, &ctx);
            if body_xml.len() == at || body_xml.ends_with("</w:tbl>") {
                body_xml.push_str("<w:p><w:pPr><w:bidi/></w:pPr></w:p>");
            }
            body_xml.push_str("</w:tc>");
            let id = attr(b, "id");
            for p in &pars {
                let _ = write!(body_xml, "<w:tc><w:tcPr><w:tcW w:w=\"{w}\" w:type=\"dxa\"/></w:tcPr>");
                let at = body_xml.len();
                for pb in kids(p) {
                    let of = attr(pb, "of");
                    // what stands against nothing goes beside the last block
                    let here = if !id.is_empty() && of == id { true } else { bi + 1 == blocks.len() && !known.contains(&of) };
                    if here {
                        o.blocks(std::slice::from_ref(pb), &mut body_xml, &ctx);
                    }
                }
                if body_xml.len() == at || body_xml.ends_with("</w:tbl>") {
                    body_xml.push_str("<w:p><w:pPr><w:bidi/></w:pPr></w:p>");
                }
                body_xml.push_str("</w:tc>");
            }
            body_xml.push_str("</w:tr>");
        }
        body_xml.push_str("</w:tbl>");
    }
    for s in after {
        if !says(s) {
            continue;
        }
        let apart = if body_xml.is_empty() { "" } else { "<w:pageBreakBefore/>" };
        o.plain_par(&mut body_xml, "Heading1", attr(s, "name"), apart);
        if way == Way::Word {
            o.blocks(kids(s), &mut body_xml, &ctx);
            continue;
        }
        // under the headings of the places the notes are on, a level below the text's own name
        let mut done = if kids(s).iter().any(|b| kind(b) == "heading") { usize::MAX } else { 0 };
        for b in kids(s) {
            for h in heads.before(if attr(s, "kind") == "par" { attr(b, "of") } else { attr(b, "aid") }, &mut done) {
                let mut t = String::new();
                text_of(h, &mut t);
                let level = (num_attr(h, "level") as i64 + 1).clamp(2, 4);
                o.plain_par(&mut body_xml, &format!("Heading{level}"), t.trim(), "");
            }
            o.blocks(std::slice::from_ref(b), &mut body_xml, &ctx);
        }
    }
    body_xml.push_str(&section(format!("{}{}", note_pr(o.by_chapter), if o.by_chapter { "<w:type w:val=\"continuous\"/>" } else { "" })));

    let document = format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:document {NS}><w:body>{body_xml}</w:body></w:document>");
    let sep = |tag: &str, text: &str| {
        format!(
            "<w:{tag} w:type=\"separator\" w:id=\"-1\"><w:p><w:pPr><w:bidi/><w:spacing w:after=\"0\" w:line=\"240\" w:lineRule=\"auto\"/></w:pPr><w:r><w:separator/></w:r></w:p></w:{tag}>\
             <w:{tag} w:type=\"continuationSeparator\" w:id=\"0\"><w:p><w:pPr><w:bidi/><w:spacing w:after=\"0\" w:line=\"240\" w:lineRule=\"auto\"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:{tag}>{text}"
        )
    };
    let footnotes = format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:footnotes {NS}>{}</w:footnotes>", sep("footnote", &o.foot));
    let endnotes = format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:endnotes {NS}>{}</w:endnotes>", sep("endnote", &o.end));
    let settings = format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:settings xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">{}<w:footnotePr><w:footnote w:id=\"-1\"/><w:footnote w:id=\"0\"/></w:footnotePr><w:endnotePr><w:endnote w:id=\"-1\"/><w:endnote w:id=\"0\"/></w:endnotePr><w:themeFontLang w:val=\"en-US\" w:bidi=\"he-IL\"/></w:settings>", page.settings);
    let mut rels = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
         <Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>\
         <Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering\" Target=\"numbering.xml\"/>\
         <Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes\" Target=\"footnotes.xml\"/>\
         <Relationship Id=\"rId4\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/endnotes\" Target=\"endnotes.xml\"/>\
         <Relationship Id=\"rId5\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings\" Target=\"settings.xml\"/>",
    );
    let mut part_rels = String::new();
    for (i, (target, kind, external)) in o.rels.iter().enumerate() {
        let _ = write!(part_rels, "<Relationship Id=\"rId{}\" Type=\"{kind}\" Target=\"{}\"{}/>", i + 11, esc(target), if *external { " TargetMode=\"External\"" } else { "" });
    }
    rels.push_str(&part_rels);
    for (name, id, tag, _) in &page.parts {
        let _ = write!(rels, "<Relationship Id=\"{id}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/{tag}\" Target=\"{name}\"/>");
    }
    rels.push_str("</Relationships>");
    // a note may hold a link or a picture too: the notes' parts know the same relations
    let notes_rels = format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{part_rels}</Relationships>");
    let mut types = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\
        <Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>\
        <Default Extension=\"png\" ContentType=\"image/png\"/><Default Extension=\"jpeg\" ContentType=\"image/jpeg\"/><Default Extension=\"gif\" ContentType=\"image/gif\"/><Default Extension=\"bmp\" ContentType=\"image/bmp\"/>\
        <Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>\
        <Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/>\
        <Override PartName=\"/word/numbering.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml\"/>\
        <Override PartName=\"/word/footnotes.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml\"/>\
        <Override PartName=\"/word/endnotes.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml\"/>\
        <Override PartName=\"/word/settings.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml\"/>",
    );
    for (name, _, tag, _) in &page.parts {
        let _ = write!(types, "<Override PartName=\"/word/{name}\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.{tag}+xml\"/>");
    }
    types.push_str("</Types>");
    let top = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>";

    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opt = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let styles_text = styles_xml(styles, font, size);
    let numbering = numbering_xml(&o.lists);
    for (name, text) in [
        ("[Content_Types].xml", types.as_str()),
        ("_rels/.rels", top),
        ("word/document.xml", document.as_str()),
        ("word/styles.xml", styles_text.as_str()),
        ("word/numbering.xml", numbering.as_str()),
        ("word/footnotes.xml", footnotes.as_str()),
        ("word/endnotes.xml", endnotes.as_str()),
        ("word/settings.xml", settings.as_str()),
        ("word/_rels/document.xml.rels", rels.as_str()),
        ("word/_rels/footnotes.xml.rels", notes_rels.as_str()),
        ("word/_rels/endnotes.xml.rels", notes_rels.as_str()),
    ] {
        z.start_file(name, opt)?;
        z.write_all(text.as_bytes())?;
    }
    for (name, _, _, text) in &page.parts {
        z.start_file(format!("word/{name}"), opt)?;
        z.write_all(text.as_bytes())?;
    }
    for (name, bytes) in &o.media {
        z.start_file(format!("word/media/{name}"), stored)?;
        z.write_all(bytes)?;
    }
    Ok(z.finish()?.into_inner())
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocDocxArgs {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
    /// where the file is written; of files apart (`way` "files"): the folder a new folder is made in, for them
    path: String,
    /// a book of several texts: "one" = one file, every text whole after the one before it; "files" = a file for each
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable, type = "'word' | 'one' | 'files' | null"))]
    way: Option<String>,
    /// the font and the size (points) of the text where the document's styles name none
    #[serde(default, deserialize_with = "lenient::text")]
    #[cfg_attr(test, ts(optional = nullable))]
    font: Option<String>,
    #[serde(default, deserialize_with = "lenient::float")]
    #[cfg_attr(test, ts(optional = nullable))]
    size: Option<f64>,
    /// a document written on a limited book: without the book's text, only the words each note is on
    #[serde(default, deserialize_with = "lenient::flag")]
    #[cfg_attr(test, ts(optional = nullable))]
    bare: Option<bool>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocDocx {
    /// the file, or the folder that was made for the files
    path: String,
    files: usize,
    #[cfg_attr(test, ts(type = "number"))]
    size: u64,
}

/// A text of a document: what its export may ask about.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct DocText {
    name: String,
    /// main | notes | dh | par | text
    kind: String,
}
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub(crate) struct OfDocTexts {
    #[cfg_attr(test, ts(type = "number"))]
    id: i64,
}
/// The texts of a document that say something (the main one always): with more than one, a Word file may be made in three ways.
pub(crate) fn mine_doc_texts(data: &Path, a: OfDocTexts) -> Result<Vec<DocText>> {
    let v: Value = serde_json::from_str(&body_of(&open(data)?, a.id)?.1)?;
    let all = v.get("doc").map(kids).unwrap_or(&[]);
    Ok(all.iter().enumerate().filter(|(i, s)| *i == 0 || says(s)).map(|(_, s)| DocText { name: attr(s, "name").to_string(), kind: attr(s, "kind").to_string() }).collect())
}

fn put(path: &Path, bytes: &[u8]) -> Result<()> {
    let part = std::path::PathBuf::from(format!("{}.part", path.display()));
    if let Err(e) = std::fs::write(&part, bytes) {
        let _ = std::fs::remove_file(&part);
        return Err(e).with_context(|| format!("לא ניתן לכתוב את הקובץ: {}", path.display()));
    }
    super::put_file(&part, path)
}

/// The files in a new folder, all of them or none: when one cannot be written (a full disk), those written before it are
/// taken out, and the folder with them, only if nothing else came into it meanwhile.
fn put_all(dir: &Path, files: &[(String, Vec<u8>)]) -> Result<()> {
    std::fs::create_dir(dir).with_context(|| format!("לא ניתן ליצור את התיקייה: {}", dir.display()))?;
    let at = |name: &str| dir.join(format!("{name}.docx"));
    for (i, (name, bytes)) in files.iter().enumerate() {
        if let Err(e) = put(&at(name), bytes) {
            for (done, _) in &files[..i] {
                let _ = std::fs::remove_file(at(done));
            }
            let _ = std::fs::remove_dir(dir);
            return Err(e);
        }
    }
    Ok(())
}

/// A document as a Word file, written at the place the user chose; or as several, in a new folder there.
pub(crate) fn mine_doc_docx(data: &Path, a: DocDocxArgs) -> Result<DocDocx> {
    let db = open(data)?;
    let (info, body) = body_of(&db, a.id)?;
    let mut v: Value = serde_json::from_str(&body).context("the document's text is not JSON")?;
    if a.bare == Some(true) {
        hollow::bare(&mut v);
    } else if let Some(book) = hollow::src(&v).and_then(|s| hollow::find(data, s)) {
        crate::limits::must(data, &[book], &hollow::book_text(&v))?;
    }
    let look = (a.font.as_deref().filter(|f| !f.is_empty()).unwrap_or("Frank Ruehl CLM"), a.size.filter(|s| *s >= 6.0 && *s <= 72.0).unwrap_or(13.0));
    let one = |way: Way| make(&db, a.id, (&info.title, &info.author), &v, look, way);
    if a.way.as_deref() != Some("files") {
        let bytes = one(if a.way.as_deref() == Some("one") { Way::Row } else { Way::Word })?;
        put(Path::new(&a.path), &bytes)?;
        return Ok(DocDocx { path: a.path, files: 1, size: bytes.len() as u64 });
    }
    // everything is made before anything is written; the folder is always a new one, so no file of the user's is replaced
    let book = file_name(&info.title);
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    for (i, s) in v.get("doc").map(kids).unwrap_or(&[]).iter().enumerate() {
        if i > 0 && !says(s) {
            continue;
        }
        let base = format!("{book} - {}", file_name(if i == 0 { Some(attr(s, "name")).filter(|n| !n.is_empty()).unwrap_or("הטקסט הראשי") } else { attr(s, "name") }));
        let name = (1..).map(|n| if n == 1 { base.clone() } else { format!("{base} ({n})") }).find(|n| !files.iter().any(|(f, _)| f == n)).unwrap_or_default();
        files.push((name, one(Way::Only(i))?));
    }
    let root = Path::new(&a.path);
    let dir = (1..1000).map(|n| root.join(if n == 1 { book.clone() } else { format!("{book} ({n})") })).find(|d| !d.exists()).context("לא נמצא שם פנוי לתיקייה")?;
    put_all(&dir, &files)?;
    Ok(DocDocx { path: dir.to_string_lossy().into_owned(), files: files.len(), size: files.iter().map(|(_, b)| b.len() as u64).sum() })
}

#[cfg(test)]
mod tests {
    use super::super::docs::{file_put, mine_doc_get, mine_doc_put, pm_doc};
    use super::super::docx_in::{mine_docx_read, read};
    use super::*;
    use crate::contract::{args, run};
    use serde_json::json;

    fn t(s: &str) -> Value {
        json!({"type": "text", "text": s})
    }
    fn p(kids: Vec<Value>) -> Value {
        json!({"type": "paragraph", "attrs": {"align": "", "style": "", "indent": 0}, "content": kids})
    }
    /// a one-pixel PNG
    fn png() -> Vec<u8> {
        let mut b = Vec::new();
        {
            let mut e = png::Encoder::new(&mut b, 40, 20);
            e.set_color(png::ColorType::Grayscale);
            e.set_depth(png::BitDepth::Eight);
            e.write_header().unwrap().write_image_data(&[200u8; 800]).unwrap();
        }
        b
    }

    fn rich() -> Value {
        let main = vec![
            json!({"type": "heading", "attrs": {"level": 1, "align": "", "style": "", "indent": 0, "id": "b1"}, "content": [t("פרק ראשון")]}),
            p(vec![
                t("פסקה מספר אחת, עם "),
                json!({"type": "text", "text": "מילים מודגשות", "marks": [{"type": "strong"}]}),
                t(" ועם הערה"),
                json!({"type": "fnref", "attrs": {"aid": "a1", "sid": "n1"}}),
                t(" וגם "),
                json!({"type": "text", "text": "דיבור המתחיל,", "marks": [{"type": "dh", "attrs": {"aid": "d1", "sid": "c1"}}]}),
                t(" והערת סוף"),
                json!({"type": "fnref", "attrs": {"aid": "e1", "sid": "n2"}}),
                t(" ועוד הערה שלישית"),
                json!({"type": "fnref", "attrs": {"aid": "x1", "sid": "n3"}}),
                t("."),
            ]),
            json!({"type": "paragraph", "attrs": {"align": "center", "style": "", "indent": 0}, "content": [
                json!({"type": "text", "text": "שורה במרכז", "marks": [{"type": "size", "attrs": {"s": 18}}, {"type": "color", "attrs": {"c": "#005873"}}]}),
                json!({"type": "text", "text": " עם קישור", "marks": [{"type": "link", "attrs": {"href": "https://example.org/a?b=1&c=2"}}]}),
            ]}),
            json!({"type": "ordered_list", "attrs": {"kind": "heb"}, "content": [
                {"type": "list_item", "content": [p(vec![t("פריט ראשון")])]},
                {"type": "list_item", "content": [p(vec![t("פריט שני")]), {"type": "bullet_list", "content": [{"type": "list_item", "content": [p(vec![t("תת פריט")])]}]}]},
            ]}),
            json!({"type": "table", "content": [
                {"type": "table_row", "content": [
                    {"type": "table_header", "attrs": {"colspan": 2, "rowspan": 1, "colwidth": null, "bg": ""}, "content": [p(vec![t("כותרת רחבה")])]},
                    {"type": "table_header", "attrs": {"colspan": 1, "rowspan": 2, "colwidth": null, "bg": "#fff3a3"}, "content": [p(vec![t("תא גבוה")])]},
                ]},
                {"type": "table_row", "content": [
                    {"type": "table_cell", "attrs": {"colspan": 1, "rowspan": 1, "colwidth": null, "bg": ""}, "content": [p(vec![t("תא א")])]},
                    {"type": "table_cell", "attrs": {"colspan": 1, "rowspan": 1, "colwidth": null, "bg": ""}, "content": [p(vec![t("תא ב")])]},
                ]},
            ]}),
            json!({"type": "image", "attrs": {"src": "pic.png", "w": 200, "align": "", "alt": ""}}),
            json!({"type": "quote", "attrs": {"path": "x", "label": "מקור לדוגמה, פרק א", "i": 3, "k": ""}, "content": [p(vec![t("שורה מצוטטת")])]}),
            json!({"type": "divider", "attrs": {"label": "חוצץ"}}),
            json!({"type": "heading", "attrs": {"level": 1, "align": "", "style": "", "indent": 0, "id": "b2"}, "content": [t("פרק שני")]}),
            p(vec![t("פסקה מספר שתיים"), json!({"type": "fnref", "attrs": {"aid": "a2", "sid": "n1"}})]),
            json!({"type": "page_break"}),
            json!({"type": "toc"}),
            json!({"type": "srcindex"}),
        ];
        let note = |aid: &str, text: &str| json!({"type": "note", "attrs": {"aid": aid}, "content": [p(vec![t(text)])]});
        json!({"v": 1, "styles": {"normal": {"name": "רגיל", "line": 1.6}, "mine1": {"name": "שלי", "bold": true, "size": 15}}, "doc": {"type": "doc", "content": [
            {"type": "stream", "attrs": {"id": "main", "kind": "main", "name": "הטקסט הראשי"}, "content": main},
            {"type": "stream", "attrs": {"id": "n1", "kind": "notes", "name": "הערות", "mark": "let", "restart": "chapter", "place": "foot", "rm": {"wrap": "()", "b": true, "color": "#c0392b"}, "nm": {"up": false, "wrap": "."}}, "content": [note("a1", "הערה ראשונה"), note("a2", "הערה שנייה")]},
            {"type": "stream", "attrs": {"id": "n2", "kind": "notes", "name": "הערות סוף", "mark": "num", "place": "end"}, "content": [note("e1", "הערת סוף ראשונה")]},
            {"type": "stream", "attrs": {"id": "n3", "kind": "notes", "name": "מקורות", "mark": "num", "place": "foot"}, "content": [note("x1", "הערה מן הטקסט השלישי")]},
            {"type": "stream", "attrs": {"id": "c1", "kind": "dh", "name": "ביאור"}, "content": [note("d1", "דברי הביאור")]},
        ]}})
    }

    fn entry(buf: &[u8], name: &str) -> String {
        crate::booktext::zip_entry(buf, name).unwrap().unwrap()
    }

    #[test]
    fn a_word_file_that_cannot_take_its_place_leaves_nothing_beside_it() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let id = run(mine_doc_put, d, &json!({"kind": "book", "title": "חיבור", "body": super::super::docs::empty_body().to_string()})).unwrap()["id"].as_i64().unwrap();
        // a file of that name that cannot be replaced (here a folder that holds something; on Windows, a file open in Word)
        let out = d.join("חיבור.docx");
        std::fs::create_dir_all(out.join("תפוס")).unwrap();
        let no = mine_doc_docx(d, args(json!({"id": id, "path": out.to_string_lossy()}))).unwrap_err().to_string();
        assert!(no.contains("אין אפשרות לשמור את הקובץ \"חיבור.docx\""), "{no}");
        assert!(!d.join("חיבור.docx.part").exists());
        assert!(out.join("תפוס").exists());
    }

    #[test]
    fn a_large_opening_word_is_words_own_and_comes_back() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let t = |s: &str| json!({"type": "text", "text": s});
        let p = |open: Value, align: &str, content: Vec<Value>| json!({"type": "paragraph", "attrs": {"align": align, "style": "", "indent": 0, "open": open}, "content": content});
        let long = "שורות של טקסט לדוגמה שנמשכות והולכות עד שהפסקה תופסת כמה שורות בעמוד. ".repeat(6);
        let body = json!({"v": 1, "styles": {"normal": {"name": "רגיל", "line": 1.5, "size": 13, "open": 3}}, "doc": {"type": "doc", "content": [{"type": "stream", "attrs": {"id": "main", "kind": "main"}, "content": [
            {"type": "heading", "attrs": {"level": 1, "align": "", "style": "", "indent": 0}, "content": [t("פרק ראשון")]},
            p(Value::Null, "last", vec![json!({"type": "text", "text": "פתי", "marks": [{"type": "strong"}]}), t(&format!("חה של {long}"))]),
            p(Value::Null, "", vec![t("פסקה שאין לה מילת פתיחה")]),
            p(json!(1), "", vec![t(&format!("מוגדלת בתוך השורה {long}"))]),
        ]}]}});
        let id = run(mine_doc_put, d, &json!({"kind": "book", "title": "ספר", "body": body.to_string()})).unwrap()["id"].as_i64().unwrap();
        let out = d.join("ספר.docx");
        mine_doc_docx(d, args(json!({"id": id, "path": out.to_string_lossy()}))).unwrap();
        let buf = std::fs::read(&out).unwrap();
        if let Ok(keep) = std::env::var("OK_DOCX_OUT") {
            std::fs::write(format!("{keep}-open.docx"), &buf).unwrap();
        }
        let doc = entry(&buf, "word/document.xml");
        crate::booktext::Tree::parse(&doc).unwrap();
        assert_eq!(doc.matches("<w:framePr w:dropCap=\"drop\" w:lines=\"3\"").count(), 1);
        assert!(doc.contains("<w:jc w:val=\"both\"/>") && doc.contains("<w:sz w:val=\"44\"/>"));
        let back = mine_docx_read(d, args(json!({"path": out.to_string_lossy()}))).unwrap();
        let v: Value = serde_json::from_str(&mine_doc_get(d, args(json!({"id": back}))).unwrap().body).unwrap();
        let main = kids(&kids(pm_doc(&v))[0]);
        assert_eq!(main.len(), 4, "{main:?}");
        assert_eq!(main[1]["attrs"]["open"], 3);
        let mut s = String::new();
        text_of(&main[1], &mut s);
        assert!(s.starts_with("פתיחה של שורות"), "{s}");
        assert!(main[2]["attrs"].get("open").is_none());
    }

    /// The page as it was set for the program's own pages: the paper, the margins, the head and the foot of a right
    /// page and of a left one, and the numbers.
    #[test]
    fn the_word_file_has_the_page_the_head_and_the_numbers_of_the_document() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let t = |s: &str| json!({"type": "text", "text": s});
        let p = |style: &str, s: String| json!({"type": "paragraph", "attrs": {"align": "", "style": style, "indent": 0}, "content": [t(&s)]});
        let h = |level: i64, s: &str| json!({"type": "heading", "attrs": {"level": level, "align": "", "style": "", "indent": 0}, "content": [t(s), {"type": "fnref", "attrs": {"aid": "a1", "sid": "n1"}}]});
        let long = "שורות של טקסט לדוגמה שנמשכות והולכות עד סוף העמוד. ".repeat(60);
        let make = |page: Value| {
            let mut body = json!({"v": 1, "doc": {"type": "doc", "content": [
                {"type": "stream", "attrs": {"id": "main", "kind": "main"}, "content": [p("title", "ספר לדוגמה".into()), h(1, "פרק א"), p("", long.clone()), h(2, "סעיף א"), p("", long.clone()), h(1, "פרק ב"), p("", long.clone()), h(2, "סעיף ב"), p("", long.clone())]},
                {"type": "stream", "attrs": {"id": "n1", "kind": "notes", "name": "הערות", "mark": "num"}, "content": [{"type": "note", "attrs": {"aid": "a1"}, "content": [p("", "הערה".into())]}]},
            ]}});
            if !page.is_null() {
                body["page"] = page;
            }
            let id = run(mine_doc_put, d, &json!({"kind": "book", "title": "ספר & דוגמה", "author": "המחבר", "body": body.to_string()})).unwrap()["id"].as_i64().unwrap();
            let out = d.join("ספר.docx");
            mine_doc_docx(d, args(json!({"id": id, "path": out.to_string_lossy()}))).unwrap();
            std::fs::read(&out).unwrap()
        };
        let part = |b: &[u8], n: &str| {
            let x = entry(b, n);
            crate::booktext::Tree::parse(&x).unwrap();
            x
        };
        // a document whose pages were never opened: the usual head and the number at the foot
        let buf = make(Value::Null);
        let doc = part(&buf, "word/document.xml");
        assert!(doc.contains("<w:pgSz w:w=\"11906\" w:h=\"16838\"/>") && doc.contains("w:fmt=\"hebrew1\"") && doc.contains("<w:titlePg/>"), "{doc}");
        let head = part(&buf, "word/header1.xml");
        assert!(head.contains("ספר &amp; דוגמה") && head.contains(" STYLEREF 1 ") && head.contains(">פרק א<"), "{head}");
        // the left page has them the other way round, and the page of the book's name has none
        let even = part(&buf, "word/header2.xml");
        assert!(even.find("STYLEREF").unwrap() < even.find("ספר &amp;").unwrap());
        assert!(!part(&buf, "word/header3.xml").contains("<w:t"));
        assert!(part(&buf, "word/settings.xml").contains("<w:evenAndOddHeaders/>") && !part(&buf, "word/settings.xml").contains("mirrorMargins"));
        assert!(part(&buf, "word/footer4.xml").contains(" PAGE "));
        for n in 1..=5 {
            let name = if n <= 3 { format!("header{n}.xml") } else { format!("footer{n}.xml") };
            assert!(part(&buf, "[Content_Types].xml").contains(&name) && part(&buf, "word/_rels/document.xml.rels").contains(&name) && doc.contains(&format!("r:id=\"rIdP{n}\"")), "{name}");
        }
        // as the user set it
        let buf = make(
            json!({"paper": "s17", "side": 20, "top": 18, "bind": 8, "nums": "num", "size": 12, "hf": {"head": [{"k": "num"}, {"k": "text", "t": "לעילוי נשמת"}, {"k": "range"}], "foot": [{"k": ""}, {"k": "author"}, {"k": ""}], "font": "David", "bold": true, "size": 100, "line": "double", "onTitle": true, "start": 5, "from": 3}}),
        );
        if let Ok(keep) = std::env::var("OK_DOCX_OUT") {
            std::fs::write(format!("{keep}-page.docx"), &buf).unwrap();
        }
        let doc = part(&buf, "word/document.xml");
        assert!(doc.contains("<w:pgSz w:w=\"9638\" w:h=\"13606\"/>") && doc.contains("w:right=\"1134\"") && doc.contains("w:gutter=\"454\"") && doc.contains("w:fmt=\"decimal\" w:start=\"5\"") && !doc.contains("titlePg"), "{doc}");
        let head = part(&buf, "word/header1.xml");
        assert!(
            head.contains(" STYLEREF 2 ")
                && head.contains("STYLEREF 2 \\l")
                && head.contains(" &lt; 7 ")
                && head.contains("לעילוי נשמת")
                && head.contains("w:cs=\"David\"")
                && head.contains("w:val=\"double\"")
                && head.contains("<w:sz w:val=\"24\"/>"),
            "{head}"
        );
        assert!(part(&buf, "word/settings.xml").contains("<w:mirrorMargins/><w:evenAndOddHeaders/>"));
        // none at all
        let buf = make(json!({"head": false, "nums": "none"}));
        assert!(!part(&buf, "word/document.xml").contains("Reference w:type="));
    }

    /// Word has no note on a note: the text of notes that a note leads to is listed after the text, and its mark
    /// stands in the footnote as it is written.
    #[test]
    fn a_note_on_a_note_is_listed_after_the_text() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let body = json!({"v": 1, "doc": {"type": "doc", "content": [
            {"type": "stream", "attrs": {"id": "main", "kind": "main"}, "content": [{"type": "paragraph", "content": [{"type": "text", "text": "מילים"}, {"type": "fnref", "attrs": {"aid": "a1", "sid": "n1"}}]}]},
            {"type": "stream", "attrs": {"id": "n1", "kind": "notes", "name": "הערות", "mark": "num"}, "content": [{"type": "note", "attrs": {"aid": "a1"}, "content": [{"type": "paragraph", "content": [{"type": "text", "text": "הערה ראשונה"}, {"type": "fnref", "attrs": {"aid": "b1", "sid": "n2"}}]}]}]},
            {"type": "stream", "attrs": {"id": "n2", "kind": "notes", "name": "הערות על ההערות", "mark": "let"}, "content": [{"type": "note", "attrs": {"aid": "b1"}, "content": [{"type": "paragraph", "content": [{"type": "text", "text": "הערה על ההערה"}]}]}]},
        ]}});
        let id = run(mine_doc_put, d, &json!({"kind": "book", "title": "ספר", "body": body.to_string()})).unwrap()["id"].as_i64().unwrap();
        let out = d.join("ספר.docx");
        mine_doc_docx(d, args(json!({"id": id, "path": out.to_string_lossy(), "font": "David", "size": 14}))).unwrap();
        let buf = std::fs::read(&out).unwrap();
        let doc = entry(&buf, "word/document.xml");
        let foot = entry(&buf, "word/footnotes.xml");
        assert_eq!(doc.matches("<w:footnoteReference ").count(), 1);
        assert!(!doc.contains("<w:endnoteReference ") && !foot.contains("Reference w:id"), "{foot}");
        // its mark in the footnote, raised, and the note itself after the text under its text's name
        assert!(foot.contains("<w:vertAlign w:val=\"superscript\"/><w:rtl/></w:rPr><w:t xml:space=\"preserve\">א</w:t>"), "{foot}");
        let at = doc.find("הערות על ההערות").expect("the text of the notes on notes is listed");
        assert!(doc[at..].contains("הערה על ההערה"), "{doc}");
    }

    #[test]
    fn a_document_goes_out_as_a_word_file_and_comes_back() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let id = run(mine_doc_put, d, &json!({"kind": "book", "title": "ספר", "body": rich().to_string()})).unwrap()["id"].as_i64().unwrap();
        let db = open(d).unwrap();
        assert_eq!(file_put(&db, id, "pic.png", None, &png()).unwrap(), "pic.png");
        drop(db);
        let out = d.join("ספר.docx");
        let size = mine_doc_docx(d, args(json!({"id": id, "path": out.to_string_lossy(), "font": "David", "size": 14}))).unwrap().size;
        let buf = std::fs::read(&out).unwrap();
        assert_eq!(size as usize, buf.len());
        if let Ok(keep) = std::env::var("OK_DOCX_OUT") {
            std::fs::write(keep, &buf).unwrap();
        }
        // every part is XML that reads
        for part in ["[Content_Types].xml", "word/document.xml", "word/styles.xml", "word/numbering.xml", "word/footnotes.xml", "word/endnotes.xml", "word/settings.xml", "word/_rels/document.xml.rels"] {
            crate::booktext::Tree::parse(&entry(&buf, part)).unwrap_or_else(|e| panic!("{part}: {e}"));
        }
        let doc = entry(&buf, "word/document.xml");
        // the first text of notes is Word's footnotes, in letters, beginning again at a chapter; the second its endnotes
        assert_eq!(doc.matches("<w:footnoteReference ").count(), 2);
        assert_eq!(doc.matches("<w:endnoteReference ").count(), 1);
        assert!(doc.contains("<w:footnotePr><w:numFmt w:val=\"hebrew1\"/><w:numStart w:val=\"1\"/><w:numRestart w:val=\"eachSect\"/>"));
        assert_eq!(doc.matches("<w:sectPr>").count(), 2);
        let foot = entry(&buf, "word/footnotes.xml");
        assert!(foot.contains("הערה ראשונה") && foot.contains("הערה שנייה") && foot.contains("<w:footnoteRef/>"));
        // the look the user gave the marks of this text of notes: in the text bold, coloured and in brackets, at the note's head on the line with a dot
        assert!(doc.contains("<w:r><w:rPr><w:rStyle w:val=\"FootnoteReference\"/><w:b/><w:bCs/><w:color w:val=\"c0392b\"/></w:rPr><w:t>(</w:t></w:r>"), "{doc}");
        assert!(foot.contains("<w:vertAlign w:val=\"baseline\"/><w:rtl/></w:rPr><w:footnoteRef/></w:r><w:r><w:rPr><w:rStyle w:val=\"FootnoteReference\"/><w:vertAlign w:val=\"baseline\"/></w:rPr><w:t>.</w:t></w:r>"), "{foot}");
        assert!(entry(&buf, "word/endnotes.xml").contains("הערת סוף ראשונה"));
        // what Word has no form for follows the text: the third text of notes by its marks, the commentary by its opening words
        assert!(doc.contains("<w:t xml:space=\"preserve\">1</w:t>") && doc.contains("הערה מן הטקסט השלישי"));
        assert!(doc.contains("<w:t xml:space=\"preserve\">דיבור המתחיל. </w:t>") && doc.contains("דברי הביאור"));
        assert!(doc.contains("<w:t xml:space=\"preserve\">ביאור</w:t>") && doc.contains("<w:t xml:space=\"preserve\">מקורות</w:t>"));
        // the rest
        assert!(doc.contains("<w:gridSpan w:val=\"2\"/>") && doc.contains("<w:vMerge w:val=\"restart\"/>") && doc.contains("<w:vMerge/>") && doc.contains("w:fill=\"FFF3A3\""));
        assert!(doc.contains("r:embed=\"rId") && doc.contains("cx=\"1905000\" cy=\"952500\""));
        assert!(doc.contains("(מקור לדוגמה, פרק א)") && doc.contains("תוכן העניינים") && doc.contains("מפתח המקורות"));
        assert!(doc.contains("<w:pStyle w:val=\"Heading1\"/>") && doc.contains("<w:jc w:val=\"center\"/>") && doc.contains("<w:br w:type=\"page\"/>"));
        assert!(entry(&buf, "word/_rels/document.xml.rels").contains("Target=\"https://example.org/a?b=1&amp;c=2\" TargetMode=\"External\""));
        let styles = entry(&buf, "word/styles.xml");
        assert!(styles.contains("w:cs=\"David\"") && styles.contains("<w:sz w:val=\"28\"/>") && styles.contains("w:line=\"320\"") && styles.contains("w:styleId=\"Umine1\""));
        assert!(zip::ZipArchive::new(std::io::Cursor::new(&buf[..])).unwrap().by_name("word/media/image1.png").is_ok());

        // and back: a new document of the file
        let back = mine_docx_read(d, args(json!({"path": out.to_string_lossy()}))).unwrap();
        let got = mine_doc_get(d, args(json!({"id": back}))).unwrap();
        assert_eq!((got.info.title.as_str(), got.info.kind.as_str()), ("ספר", "book"));
        let v: Value = serde_json::from_str(&got.body).unwrap();
        let streams = kids(pm_doc(&v));
        assert_eq!(streams.iter().map(|s| (attr(s, "id"), attr(s, "kind"), attr(s, "mark"), attr(s, "place"))).collect::<Vec<_>>(), vec![("main", "main", "", ""), ("fn", "notes", "let", "foot"), ("en", "notes", "num", "end")]);
        let main = kids(&streams[0]);
        let kinds: Vec<&str> = main.iter().map(kind).collect();
        assert_eq!(&kinds[..6], ["heading", "paragraph", "paragraph", "ordered_list", "table", "image"]);
        assert!(kinds.contains(&"page_break"));
        // the notes are tied to their places, each with its own text
        let refs: Vec<&str> = kids(&main[1]).iter().filter(|n| kind(n) == "fnref").map(|n| attr(n, "sid")).collect();
        assert_eq!(refs, ["fn", "en"]);
        let mut s = String::new();
        text_of(&kids(&streams[1])[0], &mut s);
        assert_eq!(s.trim(), "הערה ראשונה");
        assert_eq!(kids(&streams[1]).len(), 2);
        let aid = kids(&main[1]).iter().find(|n| kind(n) == "fnref").map(|n| attr(n, "aid")).unwrap();
        assert_eq!(attr(&kids(&streams[1])[0], "aid"), aid);
        // marks, alignment, the list and the table
        assert!(kids(&main[1]).iter().any(|n| n["text"] == "מילים מודגשות" && n["marks"][0]["type"] == "strong"));
        assert_eq!(attr(&main[2], "align"), "center");
        let line = kids(&main[2]);
        assert!(line[0]["marks"].as_array().unwrap().iter().any(|m| m["type"] == "size" && m["attrs"]["s"] == 18.0));
        assert!(line[0]["marks"].as_array().unwrap().iter().any(|m| m["type"] == "color" && m["attrs"]["c"] == "#005873"));
        assert!(line[1]["marks"].as_array().unwrap().iter().any(|m| m["type"] == "link" && m["attrs"]["href"] == "https://example.org/a?b=1&c=2"));
        assert_eq!(attr(&main[3], "kind"), "heb");
        let rows = kids(&main[4]);
        assert_eq!(rows.len(), 2);
        assert_eq!((kids(&rows[0])[0]["attrs"]["colspan"].as_i64(), kids(&rows[0])[1]["attrs"]["rowspan"].as_i64(), kids(&rows[1]).len()), (Some(2), Some(2), 2));
        assert_eq!(attr(&main[5], "src"), "image1.png");
        let db = open(d).unwrap();
        assert_eq!(file_of(&db, back, "image1.png").unwrap().map(|f| f.1), Some(png()));
        // a file that is no Word file is refused and leaves nothing
        let before = super::super::docs::mine_docs(d, args(json!({}))).unwrap().len();
        let bad = d.join("לא.docx");
        std::fs::write(&bad, b"not a zip").unwrap();
        assert!(mine_docx_read(d, args(json!({"path": bad.to_string_lossy()}))).is_err());
        assert!(mine_docx_read(d, args(json!({"path": d.join("ישן.doc").to_string_lossy()}))).is_err());
        assert_eq!(super::super::docs::mine_docs(d, args(json!({}))).unwrap().len(), before);
        let _ = read;
    }

    #[test]
    fn a_parallel_text_stands_beside_the_main_one_row_by_row() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let par = |id: &str, of: &str, text: &str| json!({"type": "paragraph", "attrs": {"align": "", "style": "", "indent": 0, "id": id, "of": of}, "content": [t(text)]});
        let body = json!({"v": 1, "doc": {"type": "doc", "content": [
            {"type": "stream", "attrs": {"id": "main", "kind": "main", "name": "מקור"}, "content": [par("m1", "", "פסקה מספר אחת"), par("m2", "", "פסקה מספר שתיים")]},
            {"type": "stream", "attrs": {"id": "p1", "kind": "par", "name": "תרגום"}, "content": [par("q1", "m1", "מקבילה אחת"), par("q2", "m2", "מקבילה שתיים"), par("q3", "m2", "ועוד שורה")]},
        ]}});
        let id = run(mine_doc_put, d, &json!({"kind": "book", "title": "מקביל", "body": body.to_string()})).unwrap()["id"].as_i64().unwrap();
        let db = open(d).unwrap();
        let buf = make(&db, id, ("חיבור", ""), &body, ("David", 12.0), Way::Word).unwrap();
        let doc = entry(&buf, "word/document.xml");
        assert_eq!(doc.matches("<w:tr>").count(), 2);
        let second = doc.split("<w:tr>").nth(2).unwrap();
        assert!(second.contains("פסקה מספר שתיים") && second.contains("מקבילה שתיים") && second.contains("ועוד שורה") && !second.contains("מקבילה אחת"));
    }

    #[test]
    fn a_book_of_several_texts_goes_out_whole_in_one_file_or_in_a_file_for_each() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let h = |id: &str, text: &str| json!({"type": "heading", "attrs": {"level": 1, "align": "", "style": "", "id": id}, "content": [t(text)]});
        let fnref = |aid: &str| json!({"type": "fnref", "attrs": {"aid": aid, "sid": "n1"}});
        let par = |id: &str, of: &str, c: Value| json!({"type": "paragraph", "attrs": {"align": "", "style": "", "indent": 0, "id": id, "of": of}, "content": c});
        let note = |aid: &str, text: &str| json!({"type": "note", "attrs": {"aid": aid}, "content": [par("", "", json!([t(text)]))]});
        let body = json!({"v": 1, "doc": {"type": "doc", "content": [
            {"type": "stream", "attrs": {"id": "main", "kind": "main", "name": "הטקסט הראשי"}, "content": [
                h("h1", "פרק ראשון"), par("m1", "", json!([t("תחילת הדברים"), fnref("a1"), t(" והמשכם")])),
                h("h2", "פרק שני"), par("m2", "", json!([t("עניין אחר"), fnref("a2")])),
            ]},
            {"type": "stream", "attrs": {"id": "n1", "kind": "notes", "name": "הערות", "mark": "num", "restart": "book", "place": "foot"}, "content": [note("a1", "הערה בפרק הראשון"), note("a2", "הערה בפרק השני")]},
            {"type": "stream", "attrs": {"id": "p1", "kind": "par", "name": "תרגום"}, "content": [par("q1", "m1", json!([t("מקבילה אחת")])), par("q2", "m2", json!([t("מקבילה שתיים")]))]},
            {"type": "stream", "attrs": {"id": "n2", "kind": "notes", "name": "ריק"}, "content": [par("", "", json!([]))]},
        ]}});
        let id = run(mine_doc_put, d, &json!({"kind": "book", "title": "ספר: דוגמה", "body": body.to_string()})).unwrap()["id"].as_i64().unwrap();
        let text = |p: &Path| entry(&std::fs::read(p).unwrap(), "word/document.xml");
        let order = |doc: &str, words: &[&str]| {
            let mut at = 0;
            for w in words {
                at += doc[at..].find(w).unwrap_or_else(|| panic!("{w} is not there, in its order: {doc}")) + w.len();
            }
        };

        let names: Vec<String> = mine_doc_texts(d, args(json!({ "id": id }))).unwrap().into_iter().map(|t| t.name).collect();
        assert_eq!(names, ["הטקסט הראשי", "הערות", "תרגום"]);
        let out = d.join("הכול.docx");
        let r = mine_doc_docx(d, args(json!({"id": id, "path": out.to_string_lossy(), "way": "one"}))).unwrap();
        assert_eq!(r.files, 1);
        let doc = text(&out);
        order(&doc, &["פרק ראשון", "תחילת הדברים", "והמשכם", "פרק שני", "עניין אחר", "הערות", "פרק ראשון", "הערה בפרק הראשון", "פרק שני", "הערה בפרק השני", "תרגום", "פרק ראשון", "מקבילה אחת", "פרק שני", "מקבילה שתיים"]);
        assert!(!doc.contains("<w:tbl>") && !doc.contains("footnoteReference") && !doc.contains("ריק"));

        // a folder of their own, a new one each time
        for name in ["ספר דוגמה", "ספר דוגמה (2)"] {
            let r = mine_doc_docx(d, args(json!({"id": id, "path": d.to_string_lossy(), "way": "files"}))).unwrap();
            assert_eq!((r.files, Path::new(&r.path)), (3, d.join(name).as_path()));
        }
        let f = |n: &str| text(&d.join("ספר דוגמה").join(format!("ספר דוגמה - {n}.docx")));
        let main = f("הטקסט הראשי");
        order(&main, &["פרק ראשון", "תחילת הדברים", "פרק שני", "עניין אחר"]);
        assert!(!main.contains("הערה בפרק") && !main.contains("מקבילה"));
        let notes = f("הערות");
        order(&notes, &["הערות", "פרק ראשון", "הערה בפרק הראשון", "פרק שני", "הערה בפרק השני"]);
        assert!(!notes.contains("תחילת הדברים") && !notes.contains("pageBreakBefore"));
        assert!(f("תרגום").contains("מקבילה אחת"));
        assert_eq!(std::fs::read_dir(d.join("ספר דוגמה")).unwrap().count(), 3);
    }

    #[test]
    fn files_apart_are_written_all_or_none() {
        let tmp = tempfile::tempdir().unwrap();
        let file = |n: &str| (n.to_string(), b"x".to_vec());
        // the second one cannot be written: its folder is not there
        let bad = tmp.path().join("א");
        assert!(put_all(&bad, &[file("אחד"), file("אין/שניים"), file("שלושה")]).is_err());
        assert!(!bad.exists());
        // a folder that is there is never written into, nor taken away
        std::fs::create_dir(&bad).unwrap();
        std::fs::write(bad.join("של המשתמש.docx"), "y").unwrap();
        assert!(put_all(&bad, &[file("אחד")]).is_err());
        assert_eq!(std::fs::read_dir(&bad).unwrap().count(), 1);
        let good = tmp.path().join("ב");
        put_all(&good, &[file("אחד"), file("שניים")]).unwrap();
        assert_eq!(std::fs::read_dir(&good).unwrap().count(), 2);
    }

    #[test]
    fn the_small_things() {
        assert_eq!(hex("#abc").as_deref(), Some("AABBCC"));
        assert_eq!(hex("rgb(0, 88, 115)").as_deref(), Some("005873"));
        assert_eq!(hex("red"), None);
        assert_eq!((heb_mark(1), heb_mark(11), heb_mark(15)), ("א".to_string(), "יא".to_string(), "טו".to_string()));
        assert_eq!(picture_size(&png()), Some((40, 20)));
        assert_eq!(esc("a<b & \"c\"\u{1}"), "a&lt;b &amp; &quot;c&quot;");
        assert_eq!(order_rpr("<w:rtl/><w:sz w:val=\"20\"/><w:b/><w:rFonts w:cs=\"x\"/>"), "<w:rFonts w:cs=\"x\"/><w:b/><w:sz w:val=\"20\"/><w:rtl/>");
        assert_eq!(merge_props("<w:jc w:val=\"center\"/><w:bidi/><w:jc w:val=\"both\"/>"), "<w:bidi/><w:jc w:val=\"both\"/>");
    }
}

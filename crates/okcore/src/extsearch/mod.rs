//! A search of ours sent into ANOTHER program the user has (the owner's idea, Dec 24 2026): the Responsa Project
//! (Bar-Ilan) and Otzar HaChochma. Nothing of theirs is read: the search runs in their program, which the user
//! holds by his own license, and we only do what his hands would — bring its window to the front, put the words
//! in its search box and press Enter. What is ours is the wording: the search as it is set in our form, written
//! in the other program's own syntax (`line`), so "with prefixes, up to 3 words apart" is asked there too.
//!
//! `ext_search_status` → which of the programs are on this computer; `ext_search_line {prog, q}` → the line for
//! that program and what of our search it could not say; `ext_search_send {prog, q}` → the line is put on the
//! clipboard (always: when anything fails the user is one Ctrl+V away) and typed into the program (`win.rs`,
//! Windows only).

use crate::contract::Nothing;
use crate::rsearch::{QueryIn, TermIn};
use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[cfg(windows)]
mod win;

/// The programs a search can be sent to.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ExtSearchProg"))]
#[serde(rename_all = "lowercase")]
pub enum Prog {
    /// The Responsa Project (Bar-Ilan), the program on the computer.
    Responsa,
    /// Otzar HaChochma, the program on the computer.
    Otzar,
}

/// The line for a program, and what it does not say.
#[derive(Serialize, Debug, Default, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ExtSearchLine"))]
pub struct Line {
    /// The search, in the program's own syntax.
    pub text: String,
    /// What of our search the program cannot be asked (told to the user in a line).
    pub notes: Vec<String>,
    /// Otzar HaChochma's two switches beside its box: the words right after one another, and letters before a word.
    pub adjacent: bool,
    pub prefixes: bool,
}

/// One word in Bar-Ilan's syntax: `#` before = with prefixes, `#` after = with endings, `!` = full or defective
/// spelling, `(a/b)` = one of them. Our own additions (approximately, the root's other forms) have no sign there.
fn responsa_word(t: &TermIn, neg: bool, notes: &mut Vec<String>) -> String {
    let mut s = String::new();
    if neg {
        s.push('-');
    }
    // the smart search looks for other forms of the word: there, prefixes and endings are the nearest thing
    let (pre, suf) = (t.pre || t.stem, t.suf || t.stem);
    if pre {
        s.push('#');
    }
    if t.plene {
        s.push('!');
    }
    if t.approx {
        note(notes, "חיפוש בקירוב אינו קיים בפרויקט השו\"ת, והמילה נשלחה כפי שהיא.");
    }
    let alts: Vec<&str> = t.text.split('|').map(str::trim).filter(|a| !a.is_empty()).collect();
    if alts.len() > 1 {
        s.push('(');
        s.push_str(&alts.join("/"));
        s.push(')');
    } else {
        s.push_str(alts.first().copied().unwrap_or(""));
    }
    if suf {
        s.push('#');
    }
    s
}

fn note(notes: &mut Vec<String>, n: &str) {
    if !notes.iter().any(|x| x == n) {
        notes.push(n.to_string());
    }
}

/// The words of a search that say something (a word of nothing but signs is left out).
fn terms_of(q: &QueryIn) -> Vec<&TermIn> {
    q.terms.iter().filter(|t| t.text.chars().any(char::is_alphanumeric)).collect()
}

/// The search in the Responsa Project's syntax (its guide, chapters 5 and 9; ours is the same but for our own
/// additions, see `ssyntax.rs`).
fn responsa(q: &QueryIn) -> Line {
    let mut notes = vec![];
    let terms = terms_of(q);
    let mut parts: Vec<String> = vec![];
    let by_gaps = q.gaps.len() + 1 == terms.len() && !q.gaps.is_empty();
    match q.range.as_str() {
        "sent" => parts.push("משפט:".into()),
        "line" => parts.push("פסקה:".into()),
        _ => {}
    }
    let ranged = !parts.is_empty();
    // between the words: our distance counts the words BETWEEN two found words, theirs the place of the next word
    let d = if q.smart { crate::rsearch::SMART_GAP as i32 } else { q.dist as i32 } + 1;
    let d = d.min(127);
    for (i, t) in terms.iter().enumerate() {
        parts.push(responsa_word(t, false, &mut notes));
        if i + 1 == terms.len() || ranged {
            continue;
        }
        if by_gaps {
            let g = q.gaps[i];
            if (g.lo, g.hi) != (1, 1) {
                parts.push(format!("[{}:{}]", g.lo, g.hi));
            }
        } else if q.order && !q.smart {
            if d > 1 {
                parts.push(format!("[1:{d}]"));
            }
        } else {
            parts.push(format!("[-{d}:{d}]"));
        }
    }
    for t in q.nots.iter().filter(|t| t.text.chars().any(char::is_alphanumeric)) {
        parts.push(responsa_word(t, true, &mut notes));
    }
    for w in q.not.split_whitespace().filter(|w| w.chars().any(char::is_alphanumeric)) {
        parts.push(format!("-{w}"));
    }
    if q.smart {
        note(&mut notes, "החיפוש החכם שלנו נשלח כמילים עם קידומות וסיומות, עד 30 מילים זו מזו.");
    }
    Line { text: parts.join(" "), notes, adjacent: false, prefixes: false }
}

/// The search for Otzar HaChochma: its box takes plain words, and two switches beside it say the rest — the words
/// right after one another, and letters before a word.
fn otzar(q: &QueryIn) -> Line {
    let mut notes = vec![];
    let terms = terms_of(q);
    let mut words: Vec<String> = vec![];
    for t in &terms {
        let alts: Vec<&str> = t.text.split('|').map(str::trim).filter(|a| !a.is_empty()).collect();
        if alts.len() > 1 {
            note(&mut notes, "מילים חלופיות: לאוצר החכמה נשלחה הראשונה שבהן.");
        }
        let w: String = alts.first().copied().unwrap_or("").chars().filter(|c| !matches!(c, '*' | '?' | '~' | '@' | '(' | ')')).collect();
        if w != alts.first().copied().unwrap_or("") {
            note(&mut notes, "תבניות של אותיות (* ? ~) לא נשלחו לאוצר החכמה.");
        }
        if !w.is_empty() {
            words.push(w);
        }
    }
    if !q.nots.is_empty() || !q.not.trim().is_empty() {
        note(&mut notes, "מילים שלא יופיעו בשורה לא נשלחו לאוצר החכמה.");
    }
    let adjacent = !q.smart && q.gaps.is_empty() && q.range.is_empty() && q.dist == 0 && terms.len() > 1;
    if !adjacent && terms.len() > 1 && (q.dist > 0 || !q.gaps.is_empty()) {
        note(&mut notes, "המרחק בין המילים נקבע באוצר החכמה לפי ההגדרות שלו.");
    }
    Line { text: words.join(" "), notes, adjacent, prefixes: terms.iter().any(|t| t.pre || t.stem) }
}

/// The version of the Responsa Project, by its folder's name (`ResponsaCD31`).
fn responsa_version(exe: &Path) -> u32 {
    let dir = exe.parent().and_then(|d| d.file_name()).map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    dir.strip_prefix("responsacd").map(|r| r.chars().take_while(char::is_ascii_digit).collect::<String>()).and_then(|d| d.parse().ok()).unwrap_or(0)
}
/// The line as this version reads it: version 31 takes a distance with its larger end first, `[3:1]`, and refuses
/// the other way round.
fn for_version(text: &str, version: u32) -> String {
    if version != 31 {
        return text.to_string();
    }
    text.split(' ')
        .map(|w| match w.strip_prefix('[').and_then(|r| r.strip_suffix(']')).and_then(|r| r.split_once(':')) {
            Some((a, b)) => format!("[{b}:{a}]"),
            None => w.to_string(),
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// The search as `prog` is asked it.
pub fn line(prog: Prog, q: &QueryIn) -> Line {
    match prog {
        Prog::Responsa => responsa(q),
        Prog::Otzar => otzar(q),
    }
}

/// A program on this computer.
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ExtSearchProgram"))]
pub struct Program {
    pub prog: Prog,
    /// Its name, as the user knows it.
    pub name: String,
    /// The program's file; none = it is not on this computer.
    pub exe: Option<String>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ExtSearchStatus"))]
pub struct Status {
    /// A search can be typed into another program on this computer (Windows).
    pub can: bool,
    pub programs: Vec<Program>,
}

fn name_of(prog: Prog) -> &'static str {
    match prog {
        Prog::Responsa => "פרויקט השו\"ת",
        Prog::Otzar => "אוצר החכמה",
    }
}

/// Where the program's file is. `OK_EXT_RESPONSA` / `OK_EXT_OTZAR` name another place (the tests).
fn find(prog: Prog) -> Option<PathBuf> {
    let var = match prog {
        Prog::Responsa => "OK_EXT_RESPONSA",
        Prog::Otzar => "OK_EXT_OTZAR",
    };
    if let Some(p) = std::env::var_os(var) {
        let p = PathBuf::from(p);
        return p.is_file().then_some(p);
    }
    #[cfg(windows)]
    {
        win::find(prog)
    }
    #[cfg(not(windows))]
    {
        None
    }
}

/// `ext_search_status`: the programs a search can be sent to, and whether each is here.
pub(crate) fn ext_search_status(_: &Path, _: Nothing) -> Result<Status> {
    let programs = [Prog::Responsa, Prog::Otzar].into_iter().map(|p| Program { prog: p, name: name_of(p).into(), exe: find(p).map(|e| e.to_string_lossy().into_owned()) }).collect();
    Ok(Status { can: cfg!(windows), programs })
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ExtSearchArgs {
    pub prog: Prog,
    pub q: QueryIn,
}

/// `ext_search_line`: the search as the program is asked it (shown to the user before it is sent, and tested).
pub(crate) fn ext_search_line(_: &Path, a: ExtSearchArgs) -> Result<Line> {
    Ok(line(a.prog, &a.q))
}

/// What became of a search that was sent.
#[derive(Serialize, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ExtSearchSent"))]
pub struct Sent {
    /// The search ran in the program. Not so = the program is open and the line is on the clipboard.
    pub ok: bool,
    /// The line that was sent (and is on the clipboard).
    pub text: String,
    pub notes: Vec<String>,
    /// Why it did not run, in words for the user.
    pub why: Option<String>,
}

/// `ext_search_send`: the search typed into the program. The line is put on the clipboard first, so whatever
/// happens the user has it.
pub(crate) fn ext_search_send(_: &Path, a: ExtSearchArgs) -> Result<Sent> {
    let mut l = line(a.prog, &a.q);
    if l.text.trim().is_empty() {
        bail!("אין מילים לחיפוש");
    }
    let Some(exe) = find(a.prog) else {
        bail!("{} אינה מותקנת במחשב הזה", name_of(a.prog));
    };
    if a.prog == Prog::Responsa {
        l.text = for_version(&l.text, responsa_version(&exe));
    }
    #[cfg(windows)]
    {
        let why = win::send(a.prog, &exe, &l).err().map(|e| e.to_string());
        Ok(Sent { ok: why.is_none(), text: l.text, notes: l.notes, why })
    }
    #[cfg(not(windows))]
    {
        let _ = exe;
        Ok(Sent { ok: false, text: l.text, notes: l.notes, why: Some("שליחת חיפוש לתוכנה אחרת אפשרית רק ב־Windows".into()) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rsearch::Gap;

    #[test]
    fn a_distance_as_the_installed_version_reads_it() {
        let v = |d: &str| responsa_version(&Path::new("x").join(d).join("responsa.exe"));
        assert_eq!((v("ResponsaCD31"), v("ResponsaCD25"), v("ResponsaCD29Plus"), v("Other")), (31, 25, 29, 0));
        assert_eq!(for_version("#נר [-3:3] (עץ/אילן) [1:4] פרי -#רע", 31), "#נר [3:-3] (עץ/אילן) [4:1] פרי -#רע");
        assert_eq!(for_version("#נר [1:4] פרי", 34), "#נר [1:4] פרי");
    }

    fn t(text: &str) -> TermIn {
        TermIn { text: text.into(), pre: false, plene: false, suf: false, approx: false, stem: false, less: vec![] }
    }
    fn q(terms: Vec<TermIn>) -> QueryIn {
        QueryIn { mode: "basic".into(), terms, ..Default::default() }
    }

    #[test]
    fn the_responsa_line_says_what_our_form_says() {
        // exact words, right after one another, in order
        let mut a = q(vec![t("נר"), t("חנוכה")]);
        a.order = true;
        assert_eq!(line(Prog::Responsa, &a).text, "נר חנוכה");
        // with additions, up to 2 words between them, in any order
        let mut b = q(vec![TermIn { pre: true, ..t("נר") }, TermIn { pre: true, suf: true, plene: true, ..t("חנוכה") }]);
        b.dist = 2;
        assert_eq!(line(Prog::Responsa, &b).text, "#נר [-3:3] #!חנוכה#");
        b.order = true;
        assert_eq!(line(Prog::Responsa, &b).text, "#נר [1:3] #!חנוכה#");
        // the syntax's own distances, alternatives and a word that must not be there
        let mut c = q(vec![t("עץ|אילן"), t("פרי"), t("טוב")]);
        c.gaps = vec![Gap { lo: 1, hi: 4 }, Gap { lo: 1, hi: 1 }];
        c.nots = vec![TermIn { pre: true, ..t("רע") }];
        assert_eq!(line(Prog::Responsa, &c).text, "(עץ/אילן) [1:4] פרי טוב -#רע");
        // one sentence
        let mut d = q(vec![t("שמע"), t("ישראל")]);
        d.range = "sent".into();
        assert_eq!(line(Prog::Responsa, &d).text, "משפט: שמע ישראל");
        // the smart search and "approximately" have no sign there, and the user is told
        let mut e = q(vec![TermIn { stem: true, ..t("הדלקה") }, TermIn { stem: true, approx: true, ..t("נרות") }]);
        e.smart = true;
        let l = line(Prog::Responsa, &e);
        assert_eq!(l.text, "#הדלקה# [-31:31] #נרות#");
        assert_eq!(l.notes.len(), 2);
    }

    #[test]
    fn the_otzar_line_is_plain_words_and_two_switches() {
        let mut a = q(vec![t("נר"), t("חנוכה")]);
        a.order = true;
        let l = line(Prog::Otzar, &a);
        assert_eq!((l.text.as_str(), l.adjacent, l.prefixes), ("נר חנוכה", true, false));
        assert!(l.notes.is_empty());
        let mut b = q(vec![TermIn { pre: true, ..t("נר*") }, t("חנוכה|חנוכת")]);
        b.dist = 5;
        b.not = "שבת".into();
        let l = line(Prog::Otzar, &b);
        assert_eq!((l.text.as_str(), l.adjacent, l.prefixes), ("נר חנוכה", false, true));
        assert_eq!(l.notes.len(), 4);
    }

    #[test]
    fn a_program_that_is_not_here_is_said_so() {
        std::env::set_var("OK_EXT_OTZAR", "/no/such/file");
        let s = ext_search_status(Path::new("."), Nothing {}).unwrap();
        assert!(s.programs.iter().any(|p| p.prog == Prog::Otzar && p.exe.is_none()));
        let e = ext_search_send(Path::new("."), ExtSearchArgs { prog: Prog::Otzar, q: q(vec![t("נר")]) }).unwrap_err();
        assert!(e.to_string().contains("אינה מותקנת"));
    }
}

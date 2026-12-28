//! Which books the conversation may read. What it reads is sent to the service, and by a free key the service may
//! use it and let people read it. It reads the whole library, every book of it (the owner's decision, Dec 28 2026),
//! and the user is told so before a key is kept; whoever turns `own` off in the settings leaves it the open
//! libraries alone (those that anyone downloads), without his folders, what he imported and wrote, a private library
//! sent to him as a file, and the books whose own notice keeps them for personal use or forbids copying them.

use crate::ai::{Book, Library};
use crate::corpus::Source;
use anyhow::Result;
use parking_lot::Mutex;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Arc, OnceLock, Weak};

/// A notice of a book that keeps it out while `own` is off: for personal use alone, or not to be copied. "כל הזכויות
/// שמורות" by itself says neither (it stands also over books given under a free license), nor "לא מסחרי בלבד".
fn restricts(notice: &str) -> bool {
    const SAYS: [&str; 11] = ["אישי בלבד", "אוצריא בלבד", "מלבד הלימוד", "שימוש אחר", "אין להעתיק", "אסור להעתיק", "אסור להדפיס", "אין לעשות", "זכויות העתקה", "זכויות ההעתקה", "זכות העתקה"];
    SAYS.iter().any(|s| notice.contains(s))
}

/// What is asked of a pack once: whether it is an open library, and its books that a notice restricts.
struct Pack {
    open: bool,
    kept: HashSet<i64>,
}
/// A pack that cannot be read is told by its error: nothing of it is sent.
fn pack_of(path: &str) -> Result<Pack> {
    let info = crate::okpack::version_info(Path::new(path))?;
    let is = |s: &Option<String>| s.as_deref().is_some_and(|s| !s.trim().is_empty());
    let kept = crate::okpack::with_pack(path, |p| {
        let mut st = p.conn.prepare("SELECT id, meta FROM book WHERE meta LIKE '%\"banners\"%' OR meta LIKE '%\"protection\"%'")?;
        let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
        let mut kept = HashSet::new();
        for row in rows {
            let (id, meta) = row?;
            let m: serde_json::Value = serde_json::from_str(&meta).unwrap_or_default();
            // (`protection`: the source itself marks the book as one that is not copied)
            if m["protection"].as_i64().unwrap_or(0) > 0 || m["banners"].as_array().into_iter().flatten().filter_map(|b| b.as_str()).any(restricts) {
                kept.insert(id);
            }
        }
        Ok(kept)
    })?;
    // an open library is downloaded by its address, with no key; a private one is a file with neither
    Ok(Pack { open: is(&info.update_url) && !is(&info.update_token), kept })
}

/// Whether a book is read while `own` is off.
fn open_to_all(b: &Book, packs: &mut HashMap<String, Option<Pack>>) -> bool {
    match &b.src {
        Source::Pack { pack, id, .. } => {
            if !packs.contains_key(pack) {
                packs.insert(pack.clone(), pack_of(pack).ok());
            }
            packs.get(pack).and_then(|p| p.as_ref()).is_some_and(|p| p.open && !p.kept.contains(id))
        }
        _ => false,
    }
}

/// The last library made so, and what it was made of.
type Last = Mutex<Option<(Weak<Library>, Arc<Library>)>>;
fn last() -> &'static Last {
    static L: OnceLock<Last> = OnceLock::new();
    L.get_or_init(Default::default)
}
pub fn rest() {
    *last().lock() = None;
}

/// The library as the conversation knows it.
pub fn library(data_dir: &Path, own: bool) -> Result<Arc<Library>> {
    let all = crate::ai::library(data_dir)?;
    if own {
        return Ok(all);
    }
    if let Some((of, l)) = &*last().lock() {
        if Weak::ptr_eq(of, &Arc::downgrade(&all)) {
            return Ok(l.clone());
        }
    }
    let mut packs = HashMap::new();
    let mut l = Library::of(all.books.iter().filter(|b| open_to_all(b, &mut packs)).cloned().collect());
    l.part = l.books.len() < all.books.len();
    let l = Arc::new(l);
    *last().lock() = Some((Arc::downgrade(&all), l.clone()));
    Ok(l)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_notice_that_keeps_a_book() {
        for s in [
            "המהדורה הדיגיטלית נועדה ללימוד אישי בלבד וכל שימוש אחר אסור בלי אישור בכתב.",
            "ובתוכנת אוצריא בלבד. אין לעשות שום שימוש אחר",
            "זכות כל שימוש מלבד הלימוד בספר, כולל העתקה בכל צורה שהיא, שמורה",
            "אסור להדפיס, להעתיק או להפיץ ספר זה",
            "כל הזכויות, כולל זכויות העתקה בכל דרך שהיא, שמורות",
        ] {
            assert!(restricts(s), "{s}");
        }
        for s in ["כל הזכויות שמורות ל\"פנינים\". הספרים מתפרסמים תחת הרישיון החופשי GNU Free Documentation License", "ניתן להשתמש שימוש לא מסחרי בלבד", "באדיבות \"וויקי-טקסט\", בשימוש בהתאם לרישיון CC BY-SA 3.0."]
        {
            assert!(!restricts(s), "{s}");
        }
    }
}

/* Links of MAM's Bible and of its introduction opened inside the program (the owner's wish, Dec 2026): MAM's
   notes, and the introduction itself (a book of the library אשכולות, okcore mamintro.rs), point to the pages of
   Hebrew Wikisource. A link to a page of the introduction opens that book at the heading or the anchor it
   names, and a link to a verse of the Bible ("בראשית א/טעמים#א ג") opens the Bible at that verse; every other
   link goes to the browser as before (34-clean-look.js asks here first). */

/** The work id of the introduction in the library אשכולות (mamintro.rs WORK). */
const MAM_INTRO_WORK = 'eshkolot:מבוא למקרא על פי המסורה';

/** What this part reads of a parsed book. */
interface MiEntry { h?: unknown; html?: string; raw: number; ord?: number; addr?: number[] }
interface MiBook { E: MiEntry[]; units: { start: number; end: number }[]; unitOfVal: Map<string, number>; depth: number }

/** The page and the anchor of a Wikisource address, in words (underscores are spaces), or null for another site. */
function wsParts(href: string): { page: string; anchor: string } | null {
  const m = /^https?:\/\/he\.(?:m\.)?wikisource\.org\/wiki\/([^#?]+)(?:#(.*))?$/.exec(href);
  if (!m) return null;
  const dec = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };
  const words = (s: string): string => dec(s).replace(/_/g, ' ').trim();
  return { page: words(m[1] ?? ''), anchor: words(m[2] ?? '') };
}

/** Heading text compared as Wikisource compares an anchor: without tags, quotes alike, spaces single. */
function miNorm(s: string): string {
  return s.replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/[״]/g, '"').replace(/[׳]/g, "'").replace(/\s+/g, ' ').trim();
}

/** The introduction's place for a page under it and an anchor: the line to open at, or null. */
function miLine(b: MiBook, sub: string, anchor: string): number | null {
  // the page: its <h2>, "פרק ב" → "פרק ב. …"
  let from = 0; let to = b.E.length;
  if (sub) {
    const i = b.E.findIndex(e => e.h === 2 && e.html != null && (miNorm(e.html) === sub || miNorm(e.html).startsWith(sub + '.')));
    if (i < 0) return null;
    from = i;
    const j = b.E.findIndex((e, k) => k > i && e.h === 2);
    to = j < 0 ? b.E.length : j;
  }
  if (!anchor) return b.E[from]?.raw ?? null;
  const want = miNorm(anchor);
  const attr = 'data-a="' + anchor.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '"';
  for (let k = from; k < to; k++) {
    const e = b.E[k]; if (!e || e.html == null) continue;
    if (e.h && miNorm(e.html) === want) return e.raw;
    if (e.html.includes(attr)) return e.raw;
  }
  return b.E[from]?.raw ?? null;
}

/** The book of the Bible a Wikisource page names ("דברי הימים א ט/טעמים"): its title and chapter. */
function miVerseBook(page: string): { title: string; ch: string } | null {
  const m = /^(.+) ([א-ת]{1,3})\/טעמים$/.exec(page);
  if (!m || !m[1] || !m[2]) return null;
  return { title: m[1], ch: m[2] };
}

/** The library's book of that title, the library אשכולות's first. */
function miTanakhBook(title: string): Reader.Book | null {
  const names = [title, title === 'תהלים' ? 'תהילים' : title, title === 'עבדיה' ? 'עובדיה' : title];
  const all = LIB.files.filter(f => names.includes(f.title));
  return all.find(f => eshBook(f)) ?? all.find(f => f.pack && /תנ.?ך/.test(f.pack.work)) ?? all[0] ?? null;
}

/** Opens a link of these inside the program; false = not one of them (the browser opens it). */
function mamIntroLink(href: string, newTab: boolean): boolean {
  const w = wsParts(href); if (!w) return false;
  const open = (p: Reader.Place): void => { ST.hl = null; if (newTab) openInNewTab(p); else go(p); };
  const intro = /^(?:ויקיטקסט:)?מבוא למקרא על פי המסורה(?:\/(.*))?$/.exec(w.page);
  if (intro) {
    const sub = (intro[1] ?? '').trim();
    const f = LIB.files.find(x => x.pack && x.pack.work === MAM_INTRO_WORK); if (!f) return false;
    if (sub && !/^(תקציר|פרק [א-ה]|נספחים)$/.test(sub)) return false;
    void (async () => {
      const b: MiBook = await loadBook(f.id);
      const l = miLine(b, sub, w.anchor);
      open(l != null ? { p: f.path, l } : { p: f.path });
    })();
    return true;
  }
  const v = miVerseBook(w.page);
  if (v) {
    const f = miTanakhBook(v.title); if (!f) return false;
    void (async () => {
      const b: MiBook = await loadBook(f.id);
      const ch = gem(v.ch);
      const u = b.unitOfVal.get(String(ch)) ?? 0;
      // "#ט ד" = chapter ט, verse ד
      const vs = /^[א-ת]{1,3} ([א-ת]{1,3})$/.exec(w.anchor);
      const unit = b.units[u];
      const e = vs && vs[1] && unit ? b.E.slice(unit.start, unit.end).find(x => !x.h && x.ord === gem(vs[1] ?? '')) : null;
      open({ p: f.path, u, k: e ? lineKey(b, e) : null });
    })();
    return true;
  }
  return false;
}

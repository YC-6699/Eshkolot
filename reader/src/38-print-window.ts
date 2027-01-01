/* =====================================================================
   The ONE print window of the program (the owner's decision, Dec 28 2026: "one window for all the places, a single
   window only", in the program's own look and small). Every place that prints gives it a job (`PrintJob`): what is
   printed, the place's own few choices (`rows`), and how its pages come:
   - `flow`: blocks of text and the notes on them, laid out on pages here by the program's one setter
     (ui/src/write/setter.ts, loaded as `assets/setter.js`), with the choices of the page: paper, letters, columns,
     margins, the head and the numbers;
   - `sheets`: pages that are ready (a calendar, a report, a document that was laid out in the editor);
   - `doc`: a PDF, whose pages the PDF viewer draws and sends by itself (37-pdf-print.js).
   All the rest is the window's, the same everywhere: a preview of the very pages, which of them to print, the printer,
   copies, both sides, colour, two pages a sheet, saving as a PDF. The choices of the printer are kept in S.pdfPrint
   (its name is older than the window), those of the page in S.print. It is styled at the end of reader/frame.css.
   ===================================================================== */

/** a choice of the window: a list, a tick, a number, a text, or a part the place draws by itself */
interface PrintRow {
  id: string;
  name: string;
  kind: 'select' | 'check' | 'num' | 'part';
  val?: string | number | boolean;
  opts?: [string, string][];
  min?: number;
  max?: number;
  step?: number;
  tip?: string;
  /** a new value: the pages are made again after it */
  set?: (v: string) => void;
  /** `part`: drawn by the place into its own box; `again` = the pages are made again */
  draw?: (box: HTMLElement, again: () => void) => void;
}
/** a block of the text: an element of its own; `fresh` begins a page */
type PrintAtom = import('../../ui/src/write/setter.ts').Atom;
type PrintArea = import('../../ui/src/write/setter.ts').Area;
type PrintConf = import('../../ui/src/write/setter.ts').PageConf;
type PrintSetter = typeof import('../../ui/src/write/setter.ts');
interface PrintFlow {
  /** the name at the head of every page */
  title: string;
  css?: string;
  font?: string;
  areas?: PrintArea[];
  /** the notes under the text, by their places in it (`data-aid`); a part that comes later adds its own */
  notes?: Map<string, { sid: string; el: HTMLElement }>;
  /** how the texts stand on the page (ui/src/write/pagelay.ts); without it one under another */
  lay?: { id: PrintConf['lay']; conf?: import('../../ui/src/write/setter.ts').LayConf };
  /** the next blocks, or null when there are no more */
  next: () => Promise<PrintAtom[] | null>;
}
interface PrintSheets { css: string; html: string; w: number; h: number }
/** a PDF: its pages are drawn and sent by the viewer */
interface PrintDoc {
  n: number;
  cur: number;
  vis: number[];
  size: (n: number) => { w: number; h: number };
  thumb: (n: number) => Promise<string>;
  /** the first pages may be made ready while the window is open */
  ready?: (list: number[]) => void;
  /** → '' sent, a text = stopped or failed (said to the user) */
  send: (o: PrintOut, say: (t: string, part: number) => void, stopped: () => boolean) => Promise<string>;
  rtl: boolean;
}
/** what goes to the printer: the pages, sheet by sheet, and the printer's choices */
interface PrintOut { list: number[]; sheets: number[][]; per: number; printer: string; copies: number; duplex: string; color: boolean | null; paper: [number, number] | null; land: boolean }
interface PrintJob {
  /** what is printed, in the window's head, and the name of the PDF file */
  title: string;
  /** the place's own choices, asked again after each change */
  rows?: () => PrintRow[];
  flow?: () => Promise<PrintFlow | null>;
  sheets?: () => Promise<PrintSheets | null>;
  doc?: PrintDoc;
  /** the pages may not be saved as a file (a book that may only be printed); asked again after each choice */
  noPdf?: boolean | (() => boolean);
  /** the books whose words may be on the pages (41-limits.ts: a limited one gives so much a day); without it, those the pages name */
  limited?: () => (Reader.Book | undefined)[];
  /** what the page's choices are at first in this place (kept apart for it under this name) */
  page?: { key: string; def: Partial<PrintConf> };
  /** the choices of the page that this place has */
  two?: boolean;
  /** more buttons at the window's foot */
  more?: { t: string; ic: string; tip?: string; run: () => void }[];
  /** a page numbered in the book: said when nothing is chosen */
  empty?: string;
}

/** `last` = what went out last, `busy` = the pages are being made (the tests read both) */
const PRINTW: { set: PrintSetter | null; close: ((sent: boolean) => void) | null; busy: boolean; last: { how: string; title: string; pages: number; sheets: number; w: number; h: number } | null } = { set: null, close: null, busy: false, last: null };

async function printSetter(): Promise<PrintSetter> {
  // built beside the page (ui/vite.config.js); the address is made at run time, as no module is part of this script
  if (!PRINTW.set) { const at = new URL('assets/setter.js', location.href).href; PRINTW.set = await import(at) as PrintSetter; }
  return PRINTW.set;
}
/** the choices of the page, as they were left in this place */
function printConf(set: PrintSetter, job: PrintJob): PrintConf {
  const def = { ...set.pageDefaults(), top: 16, bottom: 14, side: 18, size: 13, nsize: 10, nums: 'heb', ...job.page?.def };
  const kept = S.print?.page?.[job.page?.key ?? 'all'];
  const c = set.pageConf({ ...def, ...kept });
  const land = kept && 'land' in kept ? kept.land : def.land;
  return { ...c, land: land === true };
}
/** HTML as blocks of a text to be printed: its elements one after another */
function printAtoms(html: string): PrintAtom[] {
  const box = document.createElement('div');
  box.innerHTML = html;
  const out: PrintAtom[] = [];
  let fresh = false;
  for (const el of Array.from(box.childNodes)) {
    let e: HTMLElement | null = null;
    if (el instanceof HTMLElement) e = el;
    else if (el.textContent?.trim()) { e = document.createElement('p'); e.textContent = el.textContent; }
    if (!e) continue;
    if (e.classList.contains('newpage')) { fresh = true; if (!e.textContent) continue; }
    const head = /^H[1-4]$/.test(e.tagName);
    out.push({ el: e, ...(head ? { heading: true, whole: true } : {}), ...(e.classList.contains('whole') ? { whole: true } : {}), ...(fresh ? { fresh: true } : {}) });
    fresh = false;
  }
  return out;
}
/** the rules of a style sheet, each under `root`: a page printed by itself once, now a part of the window */
function printCss(css: string, root: string): string {
  return css.replace(/(^|\})\s*([^{}@]+)\{/g, (_m, a: string, sel: string) => a + '\n' + sel.split(',').map(s => /^\s*body\b/.test(s) ? root + s.replace(/^\s*body\b/, '') : root + ' ' + s.trim()).join(',') + '{');
}
/** a text that is ready, printed: its blocks and its styles */
function printText(o: { title: string; html: string | (() => Promise<string> | string); css?: string; font?: string; key?: string; def?: Partial<PrintConf>; rows?: () => PrintRow[]; noPdf?: boolean; limited?: () => (Reader.Book | undefined)[]; more?: PrintJob['more'] }): Promise<boolean> {
  return printOpen({
    title: o.title, noPdf: o.noPdf === true, page: { key: o.key ?? 'all', def: { nums: 'num', ...o.def } },
    ...(o.rows ? { rows: o.rows } : {}), ...(o.more ? { more: o.more } : {}), ...(o.limited ? { limited: o.limited } : {}),
    flow: async () => {
      let parts: PrintAtom[] | null = printAtoms(typeof o.html === 'string' ? o.html : await o.html());
      if (!parts.length) return null;
      return { title: o.title, css: o.css ?? '', ...(o.font ? { font: o.font } : {}), next: async () => { const p = parts; parts = null; return p; } };
    },
  });
}

const PRINT_MM = 96 / 25.4;
/** more sheets than this are asked about before they are sent */
const PRINT_MANY = 200;
const printNum = (n: number): string => n.toLocaleString('en-US');
/** a page put on a sheet, or into the preview: as it was laid out, only drawn smaller (never laid out again) */
function printScaled(page: Element, k: number, w: number, h: number): HTMLElement {
  const box = document.createElement('div');
  box.className = 'prscale';
  box.style.cssText = `width:${w * k}mm;height:${h * k}mm`;
  const p = page.cloneNode(true);
  if (p instanceof HTMLElement) { p.style.transform = `scale(${k})`; p.style.transformOrigin = '100% 0'; }
  box.appendChild(p);
  return box;
}

/** Opens the window → true when the pages went out, to the printer or into a file; false when the user gave up. */
function printOpen(job: PrintJob): Promise<boolean> {
  PRINTW.close?.(false);
  return new Promise(done => {
    const bg = document.createElement('div');
    bg.className = 'okdlg-bg'; bg.id = 'printWin';
    const doc = job.doc ?? null;
    bg.innerHTML = `<div class="prw" role="dialog" aria-modal="true" aria-labelledby="prTitle">
      <header><h3 id="prTitle">הדפסה<small></small></h3><button class="prx" id="prClose" title="סגירה (Esc)" aria-label="סגירה">${ICON('close')}</button></header>
      <div class="prbody">
        <div class="propts"><div id="prRows"></div><div id="prPrn"></div><details id="prPage" hidden><summary>עיצוב הדף</summary><div></div></details><details id="prMore"><summary>עוד אפשרויות הדפסה</summary><div></div></details></div>
        <div class="prview"><div class="prstage" id="prSheet" tabindex="0" title="לחיצה מגדילה את הדף"></div>
          <div class="prnav"><button id="prPrevS" title="הדף הקודם" aria-label="הדף הקודם">${ICON('prev')}</button><span id="prSheetN"></span><button id="prNextS" title="הדף הבא" aria-label="הדף הבא">${ICON('next')}</button></div></div>
      </div>
      <footer><button class="prb pri" id="prGo">${ICON('printer')}<span>הדפסה</span></button><button class="prb" id="prPdf">${ICON('file')}<span>שמירה כ־PDF</span></button><button class="prb" id="prStop" hidden>עצירה</button><span id="prMoreB"></span><span class="prsum" id="prSum"></span><i class="prbar" id="prBar"><b></b></i></footer>
      <style id="prCss"></style><div id="prHost" aria-hidden="true"></div>
    </div>`;
    const q = <E extends HTMLElement = HTMLElement>(s: string): E => need($<E>(s, bg), s);
    need($('small', q('#prTitle')), 'title').textContent = job.title;
    // where the keyboard was, also inside a page of ours (the editor): it goes back there
    const back = document.activeElement;
    const inner = back instanceof HTMLIFrameElement ? back.contentDocument?.activeElement ?? null : null;
    let answered = false, run = 0, tm = 0, sh = 0, zoom = false, printing = false, stop = false;
    /** the pages of now: laid out here, or ready; their size and style */
    let pages: Element[] = [], size = { w: 210, h: 297 }, css = '', making = false, fault = '';
    let conf: PrintConf | null = null, set: PrintSetter | null = null;
    const keepP = S.pdfPrint ?? {};
    const o = { printer: keepP.printer ?? '', duplex: keepP.duplex ?? 'one', color: keepP.color !== false, per: keepP.per === 2 ? 2 : 1, parity: keepP.parity ?? 'all', paper: { ...keepP.paper }, copies: 1, which: 'all', range: '' };
    let printers: string[] = [], def = '', caps: { duplex: boolean; color: boolean; papers: [string, number, number][] } | null = null;
    const total = (): number => doc ? doc.n : pages.length;
    const end = (sent: boolean): void => {
      if (answered) return;
      answered = true; run++; stop = true;
      clearTimeout(tm);
      window.removeEventListener('keydown', key, true); window.removeEventListener('resize', draw);
      bg.remove(); PRINTW.close = null; PRINTW.busy = false;
      if (back instanceof HTMLElement && back.isConnected) back.focus();
      if (inner?.isConnected && 'focus' in inner && typeof inner.focus === 'function') inner.focus();
      done(sent);
    };
    PRINTW.close = end;
    const noPdf = (): boolean => (typeof job.noPdf === 'function' ? job.noPdf() : job.noPdf === true);
    /** a dialog of the program that stands over this window has the keys */
    const covered = (): boolean => { const all = $$('.okdlg-bg'); return all[all.length - 1] !== bg; };
    const key = (e: KeyboardEvent): void => {
      if (covered()) return;
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopImmediatePropagation();
        if (printing) q('#prStop').click(); else if (zoom) { zoom = false; draw(); } else end(false);
      } else if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); e.stopImmediatePropagation(); step(e.key === 'PageDown' ? 1 : -1); }
      else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement) && bg.contains(document.activeElement)) {
        e.preventDefault();
        // in a box one types in, Enter ends the typing: it never sends paper to the printer by itself
        const box = e.target instanceof HTMLInputElement && !/^(checkbox|radio)$/.test(e.target.type) ? e.target : null;
        if (!box) q('#prGo').click();
        else if (box.type !== 'search') { box.blur(); q('#prSheet').focus(); }
      }
    };
    window.addEventListener('keydown', key, true);

    /* ---------- which pages, and on what sheets ---------- */
    const chosen = (): { list: number[]; sheets: number[][]; bad: boolean } => {
      const n = total();
      let list: number[] = [], bad = false;
      if (o.which === 'cur' && doc) list = [doc.cur];
      else if (o.which === 'vis' && doc) list = doc.vis.slice();
      else if (o.which === 'rng') { const r: { list: number[]; bad: boolean } = pdfParsePages(o.range, n); list = r.list; bad = r.bad; }
      else list = Array.from({ length: n }, (_, k) => k + 1);
      if (o.parity !== 'all') list = list.filter(p => (p % 2 === 1) === (o.parity === 'odd'));
      const sheets: number[][] = [];
      for (let k = 0; k < list.length; k += o.per) sheets.push(list.slice(k, k + o.per));
      return { list, sheets, bad };
    };
    const paperNow = (): [number, number] | null => {
      const v = (o.paper[o.printer] ?? '').split('x').map(Number);
      const [w = 0, h = 0] = v;
      return w > 0 && h > 0 && caps?.papers.some(p => p[1] === w && p[2] === h) ? [w, h] : null;
    };
    /** the size of a sheet, mm */
    const sheetSize = (list: number[]): { w: number; h: number } => {
      if (!doc) return o.per === 2 ? { w: 297, h: 210 } : size;
      const [pw, ph] = paperNow() ?? [210, 297];
      const s = list[0] ? doc.size(list[0]) : null;
      const wide = o.per === 2 || (!!s && s.w > s.h);
      return wide ? { w: Math.max(pw, ph), h: Math.min(pw, ph) } : { w: Math.min(pw, ph), h: Math.max(pw, ph) };
    };
    /** a sheet of our own pages: one page as it is, or two beside each other, the first on the right */
    const sheetEl = (list: number[]): HTMLElement => {
      const s = document.createElement('div');
      s.className = 'prs'; s.dir = 'rtl';
      const z = sheetSize(list);
      s.style.cssText = `width:${z.w}mm;height:${z.h}mm`;
      const k = o.per === 2 ? Math.min(z.w / 2 / size.w, z.h / size.h) : 1;
      for (const n of list) { const p = pages[n - 1]; if (p) s.appendChild(printScaled(p, k, size.w, size.h)); }
      return s;
    };

    /* ---------- the preview ---------- */
    let went = false;
    const step = (d: number): void => { went = true; sh += d; draw(); };
    let drawn = 0;
    const draw = (): void => {
      if (answered) return;
      const c = chosen(), n = c.sheets.length, box = q('#prSheet');
      sh = Math.max(0, Math.min(sh, n - 1));
      // pages that face each other begin with an empty one (the left page of the first pair is an even one): the preview begins after it
      if (!sh && !went && n > 1 && c.sheets[0]?.every(x => pages[x - 1]?.classList.contains('empty'))) sh = 1;
      const list = c.sheets[sh] ?? [];
      const z = sheetSize(list), mine = ++drawn;
      const fit = Math.min((box.clientWidth - 20) / (z.w * PRINT_MM), (box.clientHeight - 20) / (z.h * PRINT_MM));
      const k = zoom ? Math.max(1, fit * 1.6) : fit;
      box.classList.toggle('zoom', zoom);
      const paper = document.createElement('div');
      paper.className = 'prpaper' + (list.length > 1 ? ' two' : '');
      paper.style.cssText = `width:${z.w * PRINT_MM * k}px;height:${z.h * PRINT_MM * k}px`;
      if (doc) {
        paper.classList.add('pics'); paper.dir = doc.rtl ? 'rtl' : 'ltr';
        paper.innerHTML = list.map(() => '<i></i>').join('');
        void Promise.all(list.map(doc.thumb)).then(urls => { if (mine === drawn && !answered) paper.innerHTML = urls.map(u => u ? `<img src="${u}" alt="">` : '<i></i>').join(''); });
      } else if (list.length) {
        const s = sheetEl(list);
        s.classList.add('wpg');
        s.style.transform = `scale(${k})`; s.style.transformOrigin = '100% 0';
        paper.appendChild(s);
      }
      const at = zoom ? { x: box.scrollLeft, y: box.scrollTop } : null;
      const old = box.firstElementChild?.classList.contains('prpaper') ?? false;
      if (list.length) { box.replaceChildren(paper); if (at && old) { box.scrollLeft = at.x; box.scrollTop = at.y; } }
      else box.innerHTML = `<p class="prnone">${esc(making ? 'מסדר את הדפים…' : fault || (c.bad ? 'מספרי העמודים אינם ברורים' : job.empty || 'אין מה להדפיס'))}</p>`;
      q('#prSheetN').textContent = n ? `${printNum(sh + 1)} מתוך ${printNum(n)}${making ? '…' : ''}` : '';
      q<HTMLButtonElement>('#prPrevS').disabled = sh <= 0; q<HTMLButtonElement>('#prNextS').disabled = sh >= n - 1;
      const np = c.list.length, one = np === 1 ? 'עמוד אחד' : `${printNum(np)} עמודים`, sheets = n === 1 ? 'דף אחד' : `${printNum(n)} דפים`;
      if (!printing) q('#prSum').textContent = making ? (total() ? `מסדר… עמוד ${printNum(total())}` : 'מסדר את הדפים…') : c.bad ? 'מספרי העמודים אינם ברורים' : !np ? '' : (o.per === 2 || doc ? `${one} · ${sheets}` : one) + (o.copies > 1 ? ` · ${o.copies} עותקים` : '');
      const off = printing || making || c.bad || !np;
      q<HTMLButtonElement>('#prGo').disabled = off;
      q<HTMLButtonElement>('#prPdf').disabled = off;
      q('#prPdf').hidden = !!doc || noPdf();
      $('#prRange', bg)?.classList.toggle('bad', o.which === 'rng' && c.bad && !making);
      PRINTW.busy = making;
    };
    window.addEventListener('resize', draw);
    q('#prPrevS').onclick = () => step(-1);
    q('#prNextS').onclick = () => step(1);
    q('#prSheet').onclick = () => { zoom = !zoom; draw(); };
    q('#prSheet').addEventListener('wheel', e => { if (!zoom) { e.preventDefault(); if (Math.abs(e.deltaY) > 2) step(e.deltaY > 0 ? 1 : -1); } }, { passive: false });

    /* ---------- the pages are made ---------- */
    const make = async (): Promise<void> => {
      const n = ++run;
      if (doc) { draw(); doc.ready?.(chosen().list); return; }
      making = true; fault = ''; went = false; q('#printWin .prw').classList.add('busy');
      draw();
      const gone = (): boolean => n !== run;
      try {
        if (job.sheets) {
          const s = await job.sheets();
          if (gone()) return;
          const box = document.createElement('div');
          box.innerHTML = s?.html ?? '';
          pages = Array.from(box.querySelectorAll('.wpg-page'));
          if (s) { size = { w: s.w, h: s.h }; css = s.css; }
          q('#prCss').textContent = css;
        } else if (job.flow) {
          set = await printSetter();
          conf = conf ?? printConf(set, job);
          const f = await job.flow();
          if (gone()) return;
          if (!f) pages = [];
          else {
            const use: PrintConf = f.lay ? { ...conf, lay: f.lay.id, lays: f.lay.conf ? { [f.lay.id]: f.lay.conf } : {} } : { ...conf, lay: 'notes', lays: {} };
            size = set.pageSize(use);
            css = set.pagesCss(use, f.font ?? S.font ?? '', '') + (f.css ?? '');
            q('#prCss').textContent = css;
            await document.fonts.ready;
            // each run measures in a box of its own: one that was stopped may still be on its way out when the next begins
            const host = document.createElement('div');
            q('#prHost').appendChild(host).className = 'wpg prmeasure';
            const maker = new set.Setter(host, { title: f.title, atoms: [], areas: f.areas ?? [], notes: f.notes ?? new Map(), pars: false, more: async () => {
              const a = await f.next();
              // the pictures' heights are known only when they are read
              if (a) await Promise.all(a.flatMap(x => $$<HTMLImageElement>('img', x.el)).map(i => i.decode().catch(() => undefined)));
              return a;
            } }, use);
            // the first pages are shown as soon as they are there
            let shown = 0;
            try {
              await maker.run(k => { if (gone()) return; pages = maker.pages; if (!shown || k - shown > 7) { shown = k; draw(); } }, gone);
            } finally { host.remove(); }
            if (gone()) return;
            pages = maker.pages;
          }
        }
      } catch (e) {
        if (gone()) return;
        console.error('print', e);
        pages = []; fault = 'הכנת הדפים נכשלה: ' + (e instanceof Error ? e.message : String(e));
      }
      making = false; q('#printWin .prw').classList.remove('busy');
      draw();
    };
    // the run under way ends here: its pages are of the choices before, and must never be offered for printing
    const again = (): void => { clearTimeout(tm); run++; making = !doc; draw(); tm = window.setTimeout(() => { void make(); }, 160); };

    /* ---------- the choices ---------- */
    const rowHtml = (r: PrintRow): string => {
      const id = 'prR-' + r.id, tip = r.tip ? ` title="${esc(r.tip)}"` : '';
      if (r.kind === 'part') return `<div class="prpart" id="${id}"></div>`;
      if (r.kind === 'check') return `<label class="prcheck"${tip}><input type="checkbox" id="${id}"${r.val === true ? ' checked' : ''}><span>${esc(r.name)}</span></label>`;
      const inner = r.kind === 'select' ? `<select id="${id}">${(r.opts ?? []).map(([v, t]) => `<option value="${esc(v)}"${String(r.val) === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`
        : `<input type="number" id="${id}" value="${esc(String(r.val ?? ''))}" min="${r.min ?? 0}" max="${r.max ?? 999}" step="${r.step ?? 1}">`;
      return `<label class="prrow"${tip}><span>${esc(r.name)}</span>${inner}</label>`;
    };
    const wire = (box: HTMLElement, rows: PrintRow[], changed: () => void): void => {
      for (const r of rows) {
        const el = $('#prR-' + r.id, box);
        if (!el) continue;
        if (r.kind === 'part') r.draw?.(el, () => { changed(); });
        else el.addEventListener('change', () => {
          r.set?.(el instanceof HTMLInputElement && el.type === 'checkbox' ? (el.checked ? '1' : '') : el instanceof HTMLInputElement || el instanceof HTMLSelectElement ? el.value : '');
          changed();
        });
      }
    };
    /** ticks stand side by side, the rest one under another */
    const rowsHtml = (rows: PrintRow[]): string => {
      let h = '', open = false;
      for (const r of rows) {
        const c = r.kind === 'check';
        if (c !== open) { h += c ? '<div class="prchecks">' : '</div>'; open = c; }
        h += rowHtml(r);
      }
      return h + (open ? '</div>' : '');
    };
    const drawRows = (): void => {
      const box = q('#prRows'), rows = job.rows?.() ?? [];
      const at = document.activeElement instanceof HTMLElement && box.contains(document.activeElement) ? document.activeElement.id : '';
      box.innerHTML = rowsHtml(rows);
      box.hidden = !rows.length;
      wire(box, rows, () => { sh = 0; drawRows(); again(); });
      if (at) document.getElementById(at)?.focus();
    };
    const drawPage = (): void => {
      if (!job.flow || !conf || !set) return;
      const c = conf, box = q('#prPage > div');
      const put = (k: keyof PrintConf) => (v: string): void => {
        const now = conf ?? c;   // as it is at this moment: another choice may have changed it since the rows were drawn
        const next = need(set, 'the setter').pageConf({ ...now, [k]: k === 'paper' || k === 'nums' ? v : Number(v) });
        conf = { ...next, land: k === 'land' ? v === '1' : now.land === true };
        const name = job.page?.key ?? 'all';
        S.print = { ...S.print, page: { ...S.print?.page, [name]: conf } }; save();
      };
      /** the head and the foot, one of the arrangements that are ready (ui/src/write/pagehead.ts) */
      const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
      const list = set.HEAD_READY;
      const ready = (): string => c.head ? list.find(r => same(r.c.head, c.hf.head) && same(r.c.foot, c.hf.foot) && r.c.line === c.hf.line)?.id ?? 'plain' : '';
      const putHead = (v: string): void => {
        const now = conf ?? c, r = list.find(x => x.id === v), set0 = need(set, 'the setter');
        conf = { ...now, head: !!r, ...(r ? { hf: { ...set0.headDefaults(), ...r.c } } : {}) };
        const name = job.page?.key ?? 'all';
        S.print = { ...S.print, page: { ...S.print?.page, [name]: conf } }; save();
      };
      const rows: PrintRow[] = [
        { id: 'paper', name: 'גודל הדף', kind: 'select', val: c.paper, opts: Object.entries(set.PAPERS).map(([k, p]): [string, string] => [k, p.name]), set: put('paper') },
        { id: 'land', name: 'כיוון', kind: 'select', val: c.land ? '1' : '', opts: [['', 'לאורך'], ['1', 'לרוחב']], set: put('land') },
        { id: 'size', name: 'גודל האותיות', kind: 'num', val: c.size, min: 7, max: 30, step: 0.5, set: put('size') },
        ...(job.two ? [
          { id: 'nsize', name: 'אותיות המפרשים וההערות', kind: 'num', val: c.nsize, min: 6, max: 24, step: 0.5, set: put('nsize') } as const,
          { id: 'cols', name: 'טורי המפרשים וההערות', kind: 'select', val: String(c.cols), opts: [['1', 'אחד'], ['2', 'שניים'], ['3', 'שלושה']], set: put('cols') } satisfies PrintRow,
        ] : []),
        { id: 'mcols', name: 'טורי הטקסט', kind: 'select', val: String(c.mcols), opts: [['1', 'אחד'], ['2', 'שניים'], ['3', 'שלושה']], set: put('mcols') },
        { id: 'side', name: 'שוליים (מ"מ)', kind: 'num', val: c.side, min: 5, max: 60, set: put('side') },
        { id: 'bind', name: 'תוספת לכריכה (מ"מ)', kind: 'num', val: c.bind, min: 0, max: 40, set: put('bind') },
        { id: 'nums', name: 'מספרי עמודים', kind: 'select', val: c.nums, opts: [['heb', 'באותיות'], ['num', 'בספרות'], ['none', 'בלי']], set: put('nums') },
        { id: 'hready', name: 'כותרת העמוד', kind: 'select', val: ready(), opts: [...set.HEAD_READY.map((r): [string, string] => [r.id, r.name]), ['', 'בלי כותרת']], tip: 'מה כתוב בראש העמוד ובתחתיתו', set: putHead },
      ];
      q('#prPage').hidden = false;
      box.innerHTML = rowsHtml(rows);
      wire(box, rows, again);
    };
    const keep = (): void => {
      S.pdfPrint = { ...S.pdfPrint, duplex: o.duplex, color: o.color, per: o.per, parity: o.parity, paper: o.paper, ...(o.printer ? { printer: o.printer } : {}) };
      delete S.pdfPrint.q; delete S.pdfPrint.how;   // (an older version's choice of the pictures' sharpness)
      save();
    };
    const drawPrinter = (): void => {
      const n = doc ? doc.n : 0;
      const visT: string = doc ? pdfRangeText(doc.vis) : '';
      const which: [string, string][] = [['all', doc ? `כל הספר (${printNum(n)})` : 'הכול']];
      if (doc) { which.push(['cur', `העמוד הזה (${doc.cur})`]); if (visT !== String(doc.cur)) which.push(['vis', `העמודים שעל המסך (${visT})`]); }
      which.push(['rng', 'עמודים שאבחר']);
      const box = q('#prPrn');
      const nat = printers.length > 0;
      box.innerHTML = `<label class="prrow"><span>עמודים</span><select id="prWhich">${which.map(([v, t]) => `<option value="${v}"${o.which === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
        ${o.which === 'rng' ? `<label class="prrow"><span></span><input type="text" id="prRange" dir="ltr" autocomplete="off" spellcheck="false" placeholder="1-5, 8, 11-13" value="${esc(o.range)}"></label>` : ''}
        ${nat ? `<label class="prrow"><span>מדפסת</span><select id="prPrinter">${printers.map(p => `<option value="${esc(p)}"${p === o.printer ? ' selected' : ''}>${esc(p)}${p === def ? ' (ברירת המחדל)' : ''}</option>`).join('')}</select></label>
        <label class="prrow"><span>עותקים</span><input type="number" id="prCopies" min="1" max="999" value="${o.copies}"></label>` : ''}`;
      const w = q<HTMLSelectElement>('#prWhich');
      w.onchange = () => {
        o.which = w.value; sh = 0;
        if (o.which === 'rng' && !o.range) { const a = doc ? doc.cur : 1; o.range = `${a}-${Math.min(total() || a, a + 9)}`; }
        drawPrinter(); draw(); doc?.ready?.(chosen().list);
        const r = $<HTMLInputElement>('#prRange', bg); if (r) { r.focus(); r.select(); }
      };
      const r = $<HTMLInputElement>('#prRange', bg);
      if (r) r.oninput = () => { o.range = r.value; sh = 0; draw(); };
      const p = $<HTMLSelectElement>('#prPrinter', bg);
      if (p) p.onchange = () => { o.printer = p.value; keep(); void askCaps(); };
      const c = $<HTMLInputElement>('#prCopies', bg);
      if (c) c.oninput = () => { o.copies = Math.max(1, Math.min(999, Math.round(Number(c.value)) || 1)); draw(); };
      // under "more": what only a printer that can do it is asked for
      const rows: PrintRow[] = [];
      if (nat && caps?.duplex) rows.push({ id: 'duplex', name: 'צדי הדף', kind: 'select', val: o.duplex, opts: [['one', 'צד אחד'], ['long', 'שני הצדדים (כמו ספר)'], ['short', 'שני הצדדים (היפוך למעלה)']], set: v => { o.duplex = v; } });
      if (nat && caps?.color) rows.push({ id: 'color', name: 'צבע', kind: 'select', val: o.color ? '1' : '', opts: [['1', 'צבע'], ['', 'שחור־לבן']], set: v => { o.color = v === '1'; } });
      if (nat && doc && caps?.papers.length) rows.push({ id: 'ppaper', name: 'נייר', kind: 'select', val: o.paper[o.printer] ?? '', opts: [['', 'כברירת המחדל של המדפסת'], ...caps.papers.map(([nm, a, b]): [string, string] => [`${a}x${b}`, nm])], set: v => { o.paper[o.printer] = v; } });
      rows.push({ id: 'per', name: 'עמודים בכל דף', kind: 'select', val: String(o.per), opts: [['1', 'עמוד אחד'], ['2', 'שניים, זה ליד זה']], set: v => { o.per = v === '2' ? 2 : 1; sh = 0; } });
      rows.push({ id: 'parity', name: 'אילו מהם', kind: 'select', val: o.parity, opts: [['all', 'כולם'], ['odd', 'האי־זוגיים בלבד'], ['even', 'הזוגיים בלבד']], set: v => { o.parity = v; sh = 0; } });
      const more = q('#prMore > div');
      more.innerHTML = rowsHtml(rows);
      wire(more, rows, () => { keep(); draw(); });
    };
    const askCaps = async (): Promise<void> => {
      const name = o.printer;
      const c: unknown = await ppCaps(name);
      if (answered || o.printer !== name) return;
      caps = null;
      if (c && typeof c === 'object') {
        const papers: [string, number, number][] = [];
        if ('papers' in c && Array.isArray(c.papers)) for (const p of c.papers) if (Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'number' && typeof p[2] === 'number') papers.push([p[0], p[1], p[2]]);
        caps = { duplex: 'duplex' in c && c.duplex === true, color: 'color' in c && c.color === true, papers };
      }
      drawPrinter(); draw();
    };

    /* ---------- out ---------- */
    const bar = (part: number): void => { q('#prBar').classList.toggle('on', part >= 0); need($('#prBar > b', bg), 'bar').style.width = Math.round(Math.max(0, part) * 100) + '%'; };
    const send = async (how: 'print' | 'pdf'): Promise<void> => {
      const c = chosen();
      if (printing || making || c.bad || !c.list.length) return;
      const T = DESK.T;
      if (how === 'print' && T && !printers.length) { toast(doc || noPdf() ? 'לא נמצאה מדפסת במחשב' : 'לא נמצאה מדפסת במחשב. אפשר לשמור את העמודים כקובץ PDF.', 6000); return; }
      if (how === 'pdf' && noPdf()) return;
      // a whole book with its commentaries is easily a thousand pages: not by one click
      const papers = c.sheets.length * o.copies;
      if (how === 'print' && papers > PRINT_MANY && !await okConfirm(`למדפסת יישלחו ${printNum(papers)} דפים. להדפיס?`, { ok: 'הדפסה' })) return;
      if (answered || printing) return;
      // paper only when the printer is known to be one: a printer that writes a file is a copy
      const words = doc ? await limitPdfText(job.limited?.() ?? [], c.list) : limitHtml(c.list.map(n => pages[n - 1]?.innerHTML ?? '').join(' '));
      const books = job.limited ? job.limited() : await limitNamed(words);
      if (books.some(limitOn)) {
        const printer = o.printer, can: unknown = how === 'print' ? await ppCaps(printer) : null;
        const by = can && typeof can === 'object' && 'onPaper' in can && can.onPaper === true ? 'print' : 'copy';
        if (!await limitTake(books, words, by) || answered || printing || o.printer !== printer) return;
      }
      let path = '';
      if (how === 'pdf' && T) {
        const p: unknown = await DESK.saveAs(printFileName(job.title) + '.pdf');
        if (typeof p !== 'string' || !p) return;
        path = /\.pdf$/i.test(p) ? p : p + '.pdf';
      }
      keep();
      printing = true; stop = false;
      q('#prStop').hidden = !doc; bg.classList.add('sending');
      const z = sheetSize(c.sheets[0] ?? []);
      const out: PrintOut = { ...c, per: o.per, printer: o.printer, copies: o.copies, duplex: caps?.duplex ? o.duplex : '', color: caps?.color ? o.color : null, paper: doc ? paperNow() : [z.w, z.h], land: z.w > z.h };
      const say = (t: string, part: number): void => { q('#prSum').textContent = t; bar(part); };
      say(how === 'pdf' ? 'שומר את הקובץ…' : 'שולח למדפסת…', 0);
      draw();
      let bad: string;
      if (doc) bad = await doc.send(out, say, () => stop);
      else bad = await printPut(how, path, out, { css, w: z.w, h: z.h, sheets: c.sheets.map(sheetEl) });
      printing = false; bg.classList.remove('sending');
      if (answered) return;
      q('#prStop').hidden = true; bar(-1);
      if (bad) { toast(bad, 7000); draw(); return; }
      PRINTW.last = { how, title: job.title, pages: c.list.length, sheets: c.sheets.length, w: z.w, h: z.h };
      if (T) toast(how === 'pdf' ? 'קובץ ה־PDF נשמר: ' + path : `נשלח להדפסה: ${o.printer}`, 4500);
      end(true);
    };
    q('#prGo').onclick = () => { void send('print'); };
    q('#prPdf').onclick = () => { void send('pdf'); };
    q('#prStop').onclick = () => { stop = true; };
    q('#prClose').onclick = () => { if (printing) stop = true; end(false); };
    for (const m of job.more ?? []) {
      const b = document.createElement('button');
      b.className = 'prb'; b.innerHTML = ICON(m.ic) + `<span>${esc(m.t)}</span>`; if (m.tip) b.title = m.tip;
      b.onclick = () => { end(false); m.run(); };
      q('#prMoreB').appendChild(b);
    }
    document.body.appendChild(bg);
    if (o.per !== 1 || o.parity !== 'all') q<HTMLDetailsElement>('#prMore').open = true;
    drawRows(); drawPrinter();
    if (job.flow) void printSetter().then(s => { if (answered) return; set = s; conf = conf ?? printConf(s, job); drawPage(); }).catch(() => undefined);
    void make();
    q('#prGo').focus();
    void ppPrinters().then((P: { native?: boolean; printers?: unknown; default?: unknown }) => {
      if (answered) return;
      printers = P.native && Array.isArray(P.printers) ? P.printers.filter((x): x is string => typeof x === 'string') : [];
      def = typeof P.default === 'string' ? P.default : '';
      if (!printers.length) { draw(); return; }
      if (!printers.includes(o.printer)) o.printer = printers.includes(def) ? def : printers[0] ?? '';
      drawPrinter(); draw();
      void askCaps();
    });
  });
}
const printFileName = (t: string): string => t.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'הדפסה';

/** Our own pages go out: they are put into a box that only printing shows (reader/mine.css), and this window's page is
    printed by the program's own printing (src-tauri/src/print.rs), with no dialog of Windows → '' or what went wrong. */
async function printPut(how: 'print' | 'pdf', path: string, o: PrintOut, p: { css: string; w: number; h: number; sheets: HTMLElement[] }): Promise<string> {
  const T = DESK.T;
  $('#wrPrintBox')?.remove();
  const box = document.createElement('div');
  box.id = 'wrPrintBox'; box.className = 'wpg';
  const st = document.createElement('style');
  st.textContent = `${p.css}\n@page{size:${p.w}mm ${p.h}mm;margin:0}`;
  box.append(st, ...p.sheets);
  document.body.appendChild(box);
  document.body.classList.add('wrprinting');
  try {
    await Promise.all($$<HTMLImageElement>('img', box).map(i => i.decode().catch(() => undefined)));
    if (!T) window.print();
    else if (how === 'pdf') await T.invoke('print_pdf', { path, paper: [p.w, p.h] });
    else await T.invoke('print_now', { opts: { printer: o.printer, copies: o.copies, paper: [p.w, p.h], ...(o.duplex ? { duplex: o.duplex } : {}), color: o.color !== false } });
    return '';
  } catch (e) {
    return (how === 'pdf' ? 'שמירת ה־PDF נכשלה: ' : 'ההדפסה נכשלה: ') + (e instanceof Error ? e.message : String(e));
  } finally {
    box.remove();
    document.body.classList.remove('wrprinting');
  }
}
/** Pages that are ready (a document of the editor, a report): the print window over them, or straight into a file. */
async function printPages(how: 'print' | 'pdf', o: { title: string; w: number; h: number; css: string; html: string }, books: (Reader.Book | undefined)[] = []): Promise<boolean> {
  if (how === 'print') return printOpen({ title: o.title, sheets: async () => o, limited: () => books });
  if (!await limitTake(books, limitHtml(o.html))) return false;
  let path = '';
  if (DESK.T) {
    const p: unknown = await DESK.saveAs(printFileName(o.title) + '.pdf');
    if (typeof p !== 'string' || !p) return false;
    path = /\.pdf$/i.test(p) ? p : p + '.pdf';
  }
  const tmp = document.createElement('div');
  tmp.innerHTML = o.html;
  const pages = $$('.wpg-page', tmp);
  const bad = await printPut('pdf', path, { list: [], sheets: [], per: 1, printer: '', copies: 1, duplex: '', color: null, paper: null, land: o.w > o.h }, { css: o.css, w: o.w, h: o.h, sheets: pages });
  if (bad) { toast(bad, 7000); return false; }
  PRINTW.last = { how, title: o.title, pages: pages.length, sheets: pages.length, w: o.w, h: o.h };
  if (path) toast('קובץ ה־PDF נשמר: ' + path, 5000);
  return true;
}

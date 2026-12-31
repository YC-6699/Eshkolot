/* =====================================================================
   האשכול שלי – printing a notebook: all of it, or the items chosen, in the program's print window (38-print-window.ts).
   Its list has a tick for each item (what a kind or a search shows now is what is ticked at first), and says how they
   are laid out: as they stand in the notebook, or as a numbered sheet of sources for a lesson; with the sources'
   places or without; with ruled lines to write on after each. What was chosen becomes a document in the editor's own
   form (`nbDocOf`): drawn here as blocks for the pages, or opened as a book that is being written, to change it or
   send it out as a Word file. Nothing of the notebook changes.
   ===================================================================== */
interface NbNode { type: string; attrs?: Record<string, unknown>; content?: NbNode[]; text?: string; marks?: NbNode[] }
interface NbPrintHow { form: 'cards' | 'sheet'; src: boolean; lines: number }

function nbPrintHow(): NbPrintHow {
  const k = S.nbPrint;
  return { form: k?.form === 'sheet' ? 'sheet' : 'cards', src: k?.src !== false, lines: wrNum(k?.lines, 0, 0, 12) };
}
/** what an item is called in the list, and on the paper when it has no words of its own */
function nbItemName(it: NbItem, d: Engine.MineNb): string {
  const book = it.path ? LIB.byPath.get(it.path)?.title ?? '' : '';
  switch (it.kind) {
    case 'link': return it.label || book || 'ספר';
    case 'doc': return d.docs.find(x => x.t === it.of)?.title || 'ללא שם';
    case 'mark': return d.marks.find(x => x.t === it.of)?.quote || '';
    case 'file': return it.text || nbBase(it.path);
    case 'url': return it.text || it.path;
    case 'image': return it.text || 'תמונה';
    case 'search': return it.text || it.label || 'חיפוש';
    default: return it.text || it.label || book;
  }
}
/** an item with something to print: not a note left empty, nor one whose document or mark was deleted */
function nbPrints(it: NbItem, d: Engine.MineNb): boolean {
  if (it.kind === 'doc') return d.docs.some(x => x.t === it.of);
  if (it.kind === 'mark') return d.marks.some(x => x.t === it.of);
  return !!nbItemName(it, d).trim() || it.kind === 'div';
}

/* ---------- the document that is printed ---------- */
const nbWord = (text: string, ...marks: string[]): NbNode => (marks.length ? { type: 'text', text, marks: marks.map(type => ({ type })) } : { type: 'text', text });
const nbPar = (content: NbNode[], attrs: Record<string, unknown> = {}): NbNode => ({ type: 'paragraph', attrs, content });
/** the words of an item, a paragraph a line; `head` = what opens the first */
function nbPars(text: string, head: NbNode[] = []): NbNode[] {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return head.length ? [nbPar(head)] : [];
  return lines.map((l, i) => nbPar([...(i ? [] : head), nbWord(l)]));
}
/** The items as a document of the editor; `widths` = the pictures' widths, by their names. */
function nbDocOf(d: Engine.MineNb, items: NbItem[], how: NbPrintHow, widths: Map<string, number>, ruled: boolean): NbNode {
  const out: NbNode[] = [nbPar([nbWord(d.info.title || 'מחברת')], { style: 'title' })];
  let n = 0;
  for (const it of items) {
    if (it.kind === 'div') { out.push({ type: 'heading', attrs: { level: 2 }, content: [nbWord(it.text || 'חוצץ')] }); continue; }
    if (!nbPrints(it, d)) continue;
    const m = it.kind === 'mark' ? d.marks.find(x => x.t === it.of) : undefined;
    const name = nbItemName(it, d);
    const place = m ? m.place || m.title : it.kind === 'note' && it.path ? it.label || LIB.byPath.get(it.path)?.title || '' : '';
    const num = how.form === 'sheet' ? heb(++n).replace(/['"]/g, '') + '. ' : '';
    const head = num ? [nbWord(num, 'strong')] : [];
    const words = m ? m.quote : it.text;
    // a source: in the sheet its place stands over it, with its number; else under it, as the editor's quotes have it
    if (place) {
      if (num) {
        out.push(nbPar(how.src ? [nbWord(num + place, 'strong')] : head));
        out.push(...nbPars(words));
      } else {
        const body = nbPars(words);
        if (body.length) out.push({ type: 'quote', attrs: { path: m ? m.book : it.path, label: how.src ? place : '', i: m ? m.i : it.i, k: m ? m.k : it.k }, content: body });
        else out.push(nbPar([nbWord(place)]));
      }
      if (m?.note) out.push(...nbPars(m.note));
    } else {
      switch (it.kind) {
        case 'image':
          if (num) out.push(nbPar(it.text ? [...head, nbWord(it.text)] : head));
          out.push({ type: 'image', attrs: { src: it.path, w: widths.get(it.path) ?? 0, align: 'center', alt: it.text } });
          if (!num && it.text) out.push(nbPar([nbWord(it.text)], { style: 'center' }));
          break;
        // ☐ / ☑ drawn as letters are, never as a coloured picture
        case 'task': out.push(...nbPars(it.text, [...head, nbWord((it.done ? '\u2611' : '\u2610') + '\uFE0E ')])); break;
        case 'link': out.push(nbPar([...head, nbWord(name, 'strong')]), ...nbPars(it.text)); break;
        case 'url': case 'file': out.push(nbPar(name === it.path ? [...head, nbWord(name)] : [...head, nbWord(name, 'strong'), nbWord('  ' + it.path, 'small')])); break;
        case 'note': out.push(...nbPars(it.text, head)); break;
        default: out.push(nbPar([...head, nbWord(name, 'strong')]));
      }
    }
    for (let i = 0; i < how.lines; i++) out.push({ type: 'paragraph', attrs: ruled ? { style: 'line' } : {} });
  }
  return { type: 'doc', content: [{ type: 'stream', attrs: { id: 'main', kind: 'main' }, content: out }] };
}
/** The document as blocks for the pages, in the words of the setter's style sheet. */
function nbBlocks(n: NbNode, pics: Map<string, NbPic>): HTMLElement[] {
  const inline = (x: NbNode): string => (x.content ?? []).map(t => (t.marks ?? []).reduce((h, m) => m.type === 'strong' ? `<b>${h}</b>` : `<small>${h}</small>`, esc(t.text ?? ''))).join('');
  const make = (tag: string, cls: string, html: string): HTMLElement => { const e = document.createElement(tag); if (cls) e.className = cls; e.innerHTML = html; return e; };
  const str = (v: unknown): string => typeof v === 'string' ? v : '';
  switch (n.type) {
    case 'doc': case 'stream': return (n.content ?? []).flatMap(x => nbBlocks(x, pics));
    case 'heading': return [make('h2', '', inline(n))];
    case 'image': {
      const p = pics.get(str(n.attrs?.['src']));
      return p ? [make('div', 'pimg whole', `<img src="${esc(p.url)}" style="width:${Math.round(p.w * 0.75)}pt" alt="">`)] : [];
    }
    case 'quote': {
      const label = str(n.attrs?.['label']), q = make('div', '', '');
      const bq = make('blockquote', '', '');
      bq.append(...(n.content ?? []).flatMap(x => nbBlocks(x, pics)));
      q.append(bq);
      if (label) q.append(make('p', 'psrc', esc(`(${label})`)));
      return [q];
    }
    default: { const st = str(n.attrs?.['style']); return [make('p', st ? 'st-' + st : '', inline(n))]; }
  }
}
interface NbPic { w: number; url: string }
/** the pictures of the items, and their widths on the paper in the editor's pixels: their own, up to most of a page's */
async function nbPicsOf(nb: number, items: NbItem[]): Promise<Map<string, NbPic>> {
  const out = new Map<string, NbPic>();
  for (const it of items) {
    if (it.kind !== 'image') continue;
    try {
      const f = await DESK.call('mine_doc_file', { doc: nb, name: it.path });
      const img = new Image(), url = `data:${f.mime};base64,${f.b64}`;
      img.src = url;
      await img.decode();
      out.set(it.path, { url, w: Math.min(460, img.naturalWidth || 460) });
    } catch { /* a picture that is not there is left out by the pages */ }
  }
  return out;
}
const nbWidths = (pics: Map<string, NbPic>): Map<string, number> => new Map([...pics].map(([k, p]) => [k, p.w]));

/** The books of the marks among these items: their words were not counted when they came here, as a quote's were (41-limits.ts). */
function nbMarkBooks(d: Engine.MineNb, items: NbItem[]): Reader.Book[] {
  const at = new Set(items.filter(it => it.kind === 'mark').map(it => it.of));
  return d.marks.filter(m => at.has(m.t)).flatMap(m => LIB.byPath.get(m.book) ?? []);
}

/* ---------- the window where it is chosen ---------- */
async function nbPrint(id: number): Promise<void> {
  let d: Engine.MineNb;
  try { d = await DESK.call('mine_nb', { id }); } catch (e) { toast(mineErr(e), 5000); return; }
  const items = d.items.filter(it => nbPrints(it, d));
  if (!items.some(it => it.kind !== 'div')) { toast('אין במחברת הזאת עדיין מה להדפיס'); return; }
  // a kind or a search shows only some of the cards now: those are what is ticked at first
  const here = NB.id === id && !!$('#nbGrid') && (NB.kind !== '' || NB.q.trim() !== '');
  const shown = new Set(here ? nbShown().map(it => it.id) : []);
  const ticked = new Set(items.filter(it => !here || shown.has(it.id)).map(it => it.id));
  const how = nbPrintHow(), title = d.info.title || 'מחברת';
  const chosen = (): NbItem[] => items.filter(it => ticked.has(it.id));
  const keep = (): void => { S.nbPrint = { ...how }; save(); };
  const row = (it: NbItem): string => `<label class="nbprow${it.kind === 'div' ? ' div' : ''}"><input type="checkbox" data-id="${it.id}"${ticked.has(it.id) ? ' checked' : ''}>${ICON(it.kind === 'div' ? 'nbdiv' : nbKind(it.kind)?.ic ?? 'note')}<span>${esc(nbItemName(it, d).slice(0, 140) || 'חוצץ')}</span></label>`;
  let top = 0;
  const list = (box: HTMLElement, again: () => void): void => {
    const n = items.filter(it => it.kind !== 'div' && ticked.has(it.id)).length;
    box.innerHTML = `<div class="nbpq"><button data-q="all">הכול</button>${here ? '<button data-q="here">מה שמוצג עכשיו</button>' : ''}<button data-q="none">ניקוי</button><small id="nbpN">${n === 1 ? 'נבחר פריט אחד' : `נבחרו ${n} פריטים`}</small></div><div class="nbplist">${items.map(row).join('')}</div>`;
    const l = need($('.nbplist', box), 'the list');
    l.scrollTop = top;
    l.onscroll = () => { top = l.scrollTop; };
    for (const b of $$<HTMLInputElement>('[data-id]', l)) b.onchange = () => {
      const at = items.findIndex(it => it.id === +need(b.dataset['id'], 'id'));
      const it = need(items[at], 'an item');
      const set = (x: NbItem): void => { if (b.checked) ticked.add(x.id); else ticked.delete(x.id); };
      set(it);
      // a divider's tick is that of all that stands under it
      if (it.kind === 'div') for (const x of items.slice(at + 1)) { if (x.kind === 'div') break; set(x); }
      again();
    };
    for (const b of $$('[data-q]', box)) b.onclick = () => {
      ticked.clear();
      for (const it of items) if (b.dataset['q'] === 'all' || (b.dataset['q'] === 'here' && shown.has(it.id))) ticked.add(it.id);
      again();
    };
  };
  let pics: Map<string, NbPic> | null = null;
  await printOpen({
    title, limited: () => nbMarkBooks(d, chosen()), page: { key: 'nb', def: { nums: 'num', head: false } }, empty: 'לא נבחר מה להדפיס',
    rows: () => [
      { id: 'items', name: '', kind: 'part', draw: list },
      { id: 'form', name: 'הסידור', kind: 'select', val: how.form, opts: [['cards', 'כמו במחברת'], ['sheet', 'דף מקורות ממוספר']], set: v => { how.form = v === 'sheet' ? 'sheet' : 'cards'; keep(); } },
      { id: 'lines', name: 'שורות לכתיבה', tip: 'שורות ריקות לכתיבה אחרי כל פריט', kind: 'num', val: how.lines, min: 0, max: 12, set: v => { how.lines = Math.round(wrNum(Number(v), 0, 0, 12)); keep(); } },
      { id: 'src', name: 'מראי המקומות', kind: 'check', val: how.src, set: v => { how.src = v === '1'; keep(); } },
    ],
    flow: async () => {
      const l = chosen();
      if (!l.some(it => it.kind !== 'div')) return null;
      pics = pics ?? await nbPicsOf(id, items);
      const at = pics;
      let parts: PrintAtom[] | null = nbBlocks(nbDocOf(d, l, how, nbWidths(at), true), at).map(el => ({ el, ...(/^H/.test(el.tagName) ? { heading: true, whole: true } : {}), ...(el.classList.contains('whole') ? { whole: true } : {}) }));
      return { title, next: async () => { const p = parts; parts = null; return p; } };
    },
    more: [{ t: 'פתיחה כחיבור', ic: 'pen', tip: 'חיבור חדש ובו מה שנבחר: אפשר לערוך אותו, ולשמור אותו כקובץ Word. המחברת לא משתנה.', run: () => { if (chosen().length) void nbPrintAsDoc(d, chosen(), how); } }],
  });
}
/** What was chosen as a new book that is being written, its pictures copied into it. */
async function nbPrintAsDoc(d: Engine.MineNb, items: NbItem[], how: NbPrintHow): Promise<void> {
  // (the words a mark of the notebook stands on are the book's own)
  const at = new Set(items.filter(it => it.kind === 'mark').map(it => it.of));
  if (!await limitTake(nbMarkBooks(d, items), d.marks.filter(m => at.has(m.t)).map(m => m.quote).join('\n'))) return;
  try {
    const widths = nbWidths(await nbPicsOf(d.info.id, items));
    const title = d.info.title || 'מחברת';
    const doc = await DESK.call('mine_doc_put', { kind: 'book', title });
    const own: NbItem[] = [];
    for (const it of items) {
      if (it.kind !== 'image') { own.push(it); continue; }
      const w = widths.get(it.path);
      if (w == null) continue;   // the picture itself is gone
      const f = await DESK.call('mine_doc_file', { doc: d.info.id, name: it.path });
      const kept = await DESK.call('mine_doc_file_put', { doc: doc.id, name: it.path, mime: f.mime, b64: f.b64 });
      widths.set(kept, w);
      own.push({ ...it, path: kept });
    }
    await DESK.call('mine_doc_put', { id: doc.id, body: JSON.stringify({ v: 1, doc: nbDocOf(d, own, how, widths, false) }) });
    await writeTitles();
    writeOpen(doc.id, title);
    toast('נוצר חיבור חדש ממה שנבחר. המחברת עצמה לא השתנתה.', 5000);
  } catch (e) { toast(mineErr(e), 6000); }
}

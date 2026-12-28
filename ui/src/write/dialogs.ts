// The editor's windows: the texts of the document, its details, its styles and its earlier versions.
import { DOMSerializer } from 'prosemirror-model';
import { BUILTIN, styleIds, styleName, stylesCss } from './app.ts';
import type { App, StyleDef } from './app.ts';
import { OPEN_ROWS } from './bar.ts';
import { addStream, removeStream, setStreamAttrs, styleOf } from './commands.ts';
import { DOC_ID, HOST, call, errText, esc, icon } from './host.ts';
import { newId, schema, streams } from './schema.ts';
import type { StreamKind } from './schema.ts';
import { dialog } from './ui.ts';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const KIND: Record<StreamKind, string> = { main: 'הטקסט הראשי', notes: 'הערות עם סימן', dh: 'פירוש בדיבור המתחיל', par: 'טקסט מקביל', free: 'טקסט שאינו מקושר' };
const sel = (name: string, cur: string, opts: [string, string][]): string => `<select data-f="${name}">${opts.map(([v, t]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;

/* ---------- the texts ---------- */
const ADD: { kind: StreamKind; name: string; t: string; d: string }[] = [
  { kind: 'notes', name: 'הערות', t: 'הערות עם סימן', d: 'מספר או אות בטקסט הראשי ובראש ההערה. הסימנים נספרים מעצמם.' },
  { kind: 'dh', name: 'פירוש', t: 'פירוש בדיבור המתחיל', d: 'בלי סימן: מסמנים מילים בטקסט הראשי, והן פותחות את הפירוש ומקושרות אליו.' },
  { kind: 'par', name: 'טקסט מקביל', t: 'טקסט מקביל', d: 'פסקה מול פסקה לצד הטקסט הראשי (תרגום, נוסח אחר), עם קישור בין מילים.' },
  { kind: 'free', name: 'טקסט נוסף', t: 'טקסט שאינו מקושר', d: 'חלונית כתיבה נפרדת: טיוטה, רשימות, מקורות לעיון.' },
];

export function textsDialog(app: App): void {
  const draw = (box: HTMLElement): void => {
    const body = box.querySelector<HTMLElement>('.wdlgbody');
    if (!body) return;
    const ss = streams(app.view.state.doc);
    body.innerHTML = `<div class="wtexts">${ss
      .map((s) => {
        const a = s.node.attrs;
        const opts =
          (s.kind === 'notes'
            ? sel('mark', str(a['mark']), [
                ['num', 'סימון: 1, 2, 3'],
                ['let', 'סימון: א, ב, ג'],
              ]) +
              sel('restart', str(a['restart']), [
                ['book', 'רצוף בכל החיבור'],
                ['chapter', 'מתחיל מחדש בכל פרק'],
              ]) +
              sel('place', str(a['place']), [
                ['foot', 'בהדפסה: בתחתית העמוד'],
                ['end', 'בהדפסה: בסוף הפרק'],
                ['endbook', 'בהדפסה: בסוף החיבור'],
              ])
            : '') +
          (s.kind === 'notes' || s.kind === 'dh' || s.kind === 'free'
            ? sel('at', str(a['at']) === 'below' ? 'below' : 'side', [
                ['side', 'על המסך: לצד הטקסט'],
                ['below', 'על המסך: מתחת לטקסט'],
              ])
            : '') +
          `<label class="wtsize" title="גודל האותיות של הטקסט הזה, באחוזים מהגודל הרגיל">גודל <input type="number" data-f="size" min="50" max="200" step="5" value="${Number(a['size']) || 100}">%</label>`;
        return `<div class="wtrow" data-id="${esc(s.id)}"><div class="wth"><input data-f="name" value="${esc(str(a['name']))}" aria-label="שם הטקסט"${s.kind === 'main' ? ' disabled' : ''}><span>${KIND[s.kind]}</span>${s.kind === 'main' ? '' : `<button type="button" data-del title="הסרת הטקסט מהחיבור">${icon('close')}</button>`}</div><div class="wto">${opts}</div></div>`;
      })
      .join('')}</div>
      <h4>הוספת טקסט</h4><div class="wtadd">${ADD.map((k) => `<button type="button" data-add="${k.kind}"><b>${k.t}</b><span>${k.d}</span></button>`).join('')}</div>`;
  };
  const box = dialog('הטקסטים של החיבור', '', {
    wide: true,
    ready: draw,
  });
  box.addEventListener('change', (ev) => {
    const el = ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement ? ev.target : null;
    const row = el?.closest<HTMLElement>('.wtrow');
    const f = el?.dataset['f'];
    if (!el || !row || !f) return;
    const v: string | number = f === 'size' ? (Number(el.value) === 100 ? 0 : Math.max(50, Math.min(200, Number(el.value) || 100))) : el.value.trim();
    if (f === 'name' && !v) return;
    setStreamAttrs(app.view, str(row.dataset['id']), { [f]: v });
    app.layout.update(true);
  });
  box.addEventListener('click', (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    const add = t?.closest<HTMLElement>('[data-add]');
    const del = t?.closest<HTMLElement>('[data-del]');
    if (add) {
      const k = ADD.find((x) => x.kind === add.dataset['add']);
      if (!k) return;
      const names = streams(app.view.state.doc).map((s) => str(s.node.attrs['name']));
      let name = k.name;
      for (let n = 2; names.includes(name); n++) name = k.name + ' ' + n;
      addStream(app.view, { kind: k.kind, name });
      app.layout.update(true);
      draw(box);
      box.querySelector<HTMLInputElement>('.wtrow:last-child input[data-f="name"]')?.select();
    } else if (del) {
      const id = str(del.closest<HTMLElement>('.wtrow')?.dataset['id']);
      const s = streams(app.view.state.doc).find((x) => x.id === id);
      if (!s) return;
      const empty = s.node.textContent.trim() === '';
      void (empty ? Promise.resolve(true) : HOST.confirm(`להסיר את הטקסט "${str(s.node.attrs['name'])}" מהחיבור, עם כל מה שכתוב בו? אפשר לבטל את ההסרה ב־Ctrl+Z.`, { ok: 'הסרה', danger: true })).then((yes) => {
        if (!yes) return;
        removeStream(app.view, id);
        app.layout.update(true);
        draw(box);
      });
    }
  });
}

/* ---------- the document's details ---------- */
export function detailsDialog(app: App): void {
  const i = app.info;
  dialog(
    i.kind === 'notebook' ? 'פרטי המחברת' : 'פרטי החיבור',
    `<label class="wfld"><span>שם</span><input id="wdTitle" value="${esc(i.title)}"></label><label class="wfld"><span>${i.kind === 'notebook' ? 'בעל המחברת' : 'שם המחבר'}</span><input id="wdAuthor" value="${esc(i.author)}"></label><p class="wsay">${i.words.toLocaleString('he-IL')} מילים. החיבור נשמר מעצמו בזמן הכתיבה.</p>`,
    {
      ok: 'שמירה',
      done: async (box) => {
        const title = box.querySelector<HTMLInputElement>('#wdTitle')?.value.trim() ?? '';
        const author = box.querySelector<HTMLInputElement>('#wdAuthor')?.value.trim() ?? '';
        if (!title) return false;
        try {
          await call('mine_doc_put', { id: DOC_ID, title, author });
        } catch (e) {
          HOST.toast('השמירה נכשלה: ' + errText(e));
          return false;
        }
        i.title = title;
        i.author = author;
        HOST.changed(DOC_ID, title);
        app.redraw();
        return true;
      },
    },
  );
}

/* ---------- the styles ---------- */
export function stylesDialog(app: App): void {
  // it opens at the style of the paragraph the cursor is in
  let cur = styleOf(app.view.state) || 'normal';
  const num = (id: string, t: string, v: number | undefined, min: number, max: number, step: number): string => `<label class="wfld sm"><span>${t}</span><input type="number" data-s="${id}" min="${min}" max="${max}" step="${step}" value="${v ?? ''}" placeholder="רגיל"></label>`;
  const draw = (box: HTMLElement): void => {
    const body = box.querySelector<HTMLElement>('.wdlgbody');
    if (!body) return;
    const s: StyleDef = app.styles[cur] ?? { name: styleName(app.styles, cur) };
    const own = !(cur in BUILTIN);
    // a font the style has from a Word file, which this computer may lack, is still the style's font
    const fonts = s.font && !app.fonts.includes(s.font) ? [s.font, ...app.fonts] : app.fonts;
    body.innerHTML = `<div class="wstyles"><div class="wslist">${styleIds(app.styles)
      .map((id) => `<button type="button" data-id="${esc(id)}" class="${id === cur ? 'on' : ''}">${esc(styleName(app.styles, id))}</button>`)
      .join('')}<button type="button" class="wsnew" data-new>${icon('plus')}<span>סגנון חדש</span></button></div>
      <div class="wsedit">
        <label class="wfld"><span>שם הסגנון</span><input data-s="name" value="${esc(s.name)}"${own ? '' : ' disabled'}></label>
        <label class="wfld"><span>גופן</span><select data-s="font"><option value="">הגופן הרגיל</option>${fonts.map((f) => `<option${f === s.font ? ' selected' : ''}>${esc(f)}</option>`).join('')}</select></label>
        <div class="wsrow">${num('size', 'גודל (נק\')', s.size, 6, 96, 0.5)}${num('line', 'גובה שורה', s.line, 1, 3, 0.05)}${num('before', 'רווח לפני', s.before, 0, 6, 0.1)}${num('after', 'רווח אחרי', s.after, 0, 6, 0.1)}${num('first', 'כניסת שורה ראשונה', s.first, 0, 6, 0.5)}</div>
        <div class="wsrow"><label class="wchk"><input type="checkbox" data-s="bold"${s.bold ? ' checked' : ''}> מודגש</label><label class="wchk"><input type="checkbox" data-s="italic"${s.italic ? ' checked' : ''}> נטוי</label>
          <label class="wfld sm"><span>יישור</span><select data-s="align">${[
            ['', 'רגיל'],
            ['right', 'לימין'],
            ['center', 'למרכז'],
            ['left', 'לשמאל'],
            ['justify', 'לשני הצדדים'],
            ['last', 'לשני הצדדים, שורה אחרונה באמצע'],
          ]
            .map(([v, t]) => `<option value="${v}"${v === (s.align ?? '') ? ' selected' : ''}>${t}</option>`)
            .join('')}</select></label>
          <label class="wfld sm"><span>צבע</span><input type="color" data-s="color" value="${s.color && /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#000000'}"></label><button type="button" data-nocolor>צבע רגיל</button></div>
        ${
          /^h[1-4]$/.test(cur)
            ? ''
            : `<div class="wsrow"><label class="wfld sm"><span>מילת פתיחה גדולה</span><select data-s="open">${OPEN_ROWS.map(([n, t]) => `<option value="${n}"${n === (s.open ?? 0) ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
          <label class="wfld sm"><span>באילו פסקאות</span><select data-s="openAt"><option value="">הראשונה אחרי כל כותרת</option><option value="all"${s.openAt === 'all' ? ' selected' : ''}>כל הפסקאות</option></select></label></div>`
        }
        <div class="wsprev"><p class="wsp">כך נראית פסקה בסגנון הזה, שורה אחר שורה, כדי שיהיה אפשר לראות את הגופן, הגודל והרווחים.</p></div>
        <div class="wsrow"><button type="button" data-reset>חזרה לסגנון הרגיל של התוכנה</button>${own ? '<button type="button" data-kill>מחיקת הסגנון</button>' : ''}</div>
      </div></div>`;
    const prev = body.querySelector<HTMLElement>('.wsp');
    if (prev) prev.style.cssText = stylesCss({ normal: s }, 'x').replace(/^x p\{|\}$/g, '');
  };
  const box = dialog('סגנונות', '', { wide: true, ready: draw });
  const change = (ev: Event): void => {
    const el = ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement ? ev.target : null;
    const f = el?.dataset['s'];
    if (!el || !f) return;
    const s: StyleDef = { ...(app.styles[cur] ?? { name: styleName(app.styles, cur) }) };
    const n = Number(el.value);
    if (f === 'name') {
      if (el.value.trim()) s.name = el.value.trim();
    } else if (f === 'font') {
      if (el.value) s.font = el.value;
      else delete s.font;
    } else if (f === 'align') {
      if (el.value) s.align = el.value;
      else delete s.align;
    } else if (f === 'open') {
      if (n > 0) s.open = n;
      else delete s.open;
    } else if (f === 'openAt') {
      if (el.value) s.openAt = el.value;
      else delete s.openAt;
    } else if (f === 'color') s.color = el.value;
    else if (f === 'bold' || f === 'italic') s[f] = el instanceof HTMLInputElement && el.checked;
    else if (f === 'size' || f === 'line' || f === 'before' || f === 'after' || f === 'first') {
      if (el.value === '' || !Number.isFinite(n)) delete s[f];
      else s[f] = n;
    }
    app.styles[cur] = s;
    app.restyle();
    app.touch();
    const prev = box.querySelector<HTMLElement>('.wsp');
    if (prev) prev.style.cssText = stylesCss({ normal: s }, 'x').replace(/^x p\{|\}$/g, '');
    if (f === 'name') box.querySelectorAll<HTMLElement>('.wslist [data-id]').forEach((b) => b.dataset['id'] === cur && (b.textContent = s.name));
  };
  box.addEventListener('input', change);
  box.addEventListener('click', (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    const pick = t?.closest<HTMLElement>('.wslist [data-id]');
    if (pick) {
      cur = str(pick.dataset['id']);
      draw(box);
    } else if (t?.closest('[data-new]')) {
      cur = newId('c-');
      app.styles[cur] = { name: 'סגנון חדש' };
      app.touch();
      draw(box);
      box.querySelector<HTMLInputElement>('[data-s="name"]')?.select();
    } else if (t?.closest('[data-reset]')) {
      const name = app.styles[cur]?.name;
      if (cur in BUILTIN) delete app.styles[cur];
      else app.styles[cur] = { name: name ?? 'סגנון' };
      app.restyle();
      app.touch();
      draw(box);
    } else if (t?.closest('[data-kill]')) {
      delete app.styles[cur];
      cur = 'normal';
      app.restyle();
      app.touch();
      draw(box);
    } else if (t?.closest('[data-nocolor]')) {
      const s = app.styles[cur];
      if (s) delete s.color;
      app.restyle();
      app.touch();
      draw(box);
    }
  });
}

/* ---------- earlier versions ---------- */
const when = (t: number): string => new Date(t).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit', hour: '2-digit', minute: '2-digit' });
export function versionsDialog(app: App, restore: (body: string) => void): void {
  let shown = 0;
  const box = dialog('גרסאות קודמות', '<div class="wvers"><div class="wvlist" id="wvList"><small>טוען…</small></div><div class="wvprev" id="wvPrev"><p class="wsay">התוכנה שומרת מעצמה גרסה של החיבור מדי כמה דקות של כתיבה, וגרסה שנתתם לה שם נשמרת תמיד. בחרו גרסה כדי לראות אותה.</p></div></div>', { wide: true });
  const list = async (): Promise<void> => {
    const el = box.querySelector<HTMLElement>('#wvList');
    if (!el) return;
    try {
      const vs = await call('mine_doc_vers', { id: DOC_ID });
      el.innerHTML = `<button type="button" class="wvnew" data-keep>${icon('plus')}<span>שמירת הגרסה של עכשיו בשם…</span></button>` + (vs.length ? vs.map((v) => `<button type="button" data-v="${v.id}" class="${v.id === shown ? 'on' : ''}"><b>${esc(v.label || 'נשמרה מעצמה')}</b><span>${when(v.t)}</span></button>`).join('') : '<small>עוד אין גרסאות קודמות</small>');
    } catch (e) {
      el.textContent = errText(e);
    }
  };
  void list();
  box.addEventListener('click', (ev) => {
    const t = ev.target instanceof Element ? ev.target : null;
    const v = t?.closest<HTMLElement>('[data-v]');
    const prev = box.querySelector<HTMLElement>('#wvPrev');
    if (t?.closest('[data-keep]')) {
      void HOST.prompt('שם לגרסה (למשל: לפני העריכה, נשלח להגהה)', '', { title: 'שמירת גרסה' }).then(async (name) => {
        if (!name?.trim()) return;
        await app.flush();
        const d = await call('mine_doc_get', { id: DOC_ID });
        await call('mine_doc_put', { id: DOC_ID, body: d.body, version: name.trim() });
        HOST.toast('הגרסה נשמרה');
        void list();
      });
    } else if (v && prev) {
      shown = Number(v.dataset['v']);
      void list();
      void call('mine_doc_ver', { id: shown }).then((body) => {
        let html = '';
        try {
          const j: unknown = JSON.parse(body);
          const d = j && typeof j === 'object' && 'doc' in j ? j.doc : j;
          const node = schema.nodeFromJSON(d);
          const holder = document.createElement('div');
          holder.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(node.content));
          html = holder.innerHTML;
        } catch (e) {
          html = `<p class="wsay">אי אפשר להציג את הגרסה: ${esc(errText(e))}</p>`;
        }
        prev.innerHTML = `<div class="wvbar"><button type="button" class="pri" data-back>שחזור הגרסה הזאת</button><button type="button" data-vdel>מחיקת הגרסה</button></div><div class="wvtext">${html}</div>`;
        prev.querySelector<HTMLElement>('[data-back]')?.addEventListener('click', () => {
          void HOST.confirm('להחזיר את החיבור לגרסה הזאת? מה שכתוב עכשיו יישמר כגרסה, ואפשר יהיה לחזור אליו.', { ok: 'שחזור' }).then((yes) => {
            if (!yes) return;
            restore(body);
            box.remove();
          });
        });
        prev.querySelector<HTMLElement>('[data-vdel]')?.addEventListener('click', () => {
          void HOST.confirm('למחוק את הגרסה הזאת?', { ok: 'מחיקה', danger: true }).then(async (yes) => {
            if (!yes) return;
            await call('mine_doc_ver', { id: shown, del: true });
            shown = 0;
            prev.innerHTML = '';
            void list();
          });
        });
      });
    }
  });
}

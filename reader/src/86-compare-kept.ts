/* The comparisons the user kept, each with a name (the owner's decision, Dec 29 2026), and a passage chosen in a book
   added as one more text of a comparison that is open (the right click's row).

   A comparison with a name (`CmpJob.name`) is a kept one: it is never forgotten with the old ones (`cmptKeep`), its tab
   is called by its name, and the list — the button beside "עוד", and under the chooser of an empty comparison — opens
   it, gives it another name or takes it off the list (with its undo; the comparison itself then stays among the last
   ones as any other). */

/** the kept comparisons, the newest first */
function cmptKept(): Reader.CmpJob[] { return cmptJobs().filter(j => !!j && typeof j.name === 'string' && j.name !== ''); }
/** what a comparison is of, in a line */
function cmptAbout(j: Reader.CmpJob): string { return cmptSides(j).filter(Boolean).map(s => cmptSideName(s)).join(' · '); }

/** the list, and above it the way to keep the comparison shown */
function cmptKeptHtml(job: Reader.CmpJob | null): string {
  const rows = cmptKept();
  const top = job && job.a && job.b ? `<button class="pbtn cmpksave">${job.name ? 'שינוי השם של ההשוואה הזאת' : 'שמירת ההשוואה הזאת בשם…'}</button>` : '';
  const list = rows.map(j => `<div class="cmpkr${job && j.id === job.id ? ' on' : ''}" data-id="${esc(j.id)}"><button class="cmpko" title="פתיחת ההשוואה"><b>${esc(j.name || '')}</b><small>${esc(cmptAbout(j))}</small></button><button class="cmpkb" data-ren title="שינוי השם">${ICON('pen')}</button><button class="cmpkb" data-del title="הסרה מהרשימה">${ICON('close')}</button></div>`).join('');
  return `<div class="cmpk">${top}${list || '<div class="cmpknone">אין עדיין השוואות שמורות. השוואה שנשמרה בשם נשארת כאן עד שמסירים אותה.</div>'}</div>`;
}
async function cmptName(j: Reader.CmpJob): Promise<void> {
  const name = await okPrompt('שם להשוואה', j.name || cmptAbout(j).slice(0, 60), { title: 'השוואה שמורה', ok: 'שמירה' });
  if (name == null) return;
  const n = name.trim().slice(0, 80);
  if (!n) return;
  j.name = n; cmptKeep(j); cmptRedraw();
}
/** off the list: the comparison loses its name and stays among the last ones */
function cmptUnname(j: Reader.CmpJob): void {
  const was = j.name ?? '';
  Reflect.deleteProperty(j, 'name'); save(); cmptRedraw();
  keptUndo(`"${was}" הוסרה מההשוואות השמורות`, () => { if (was) j.name = was; if (!cmptJob(j.id)) cmptJobs().unshift(j); save(); cmptRedraw(); });
}
function cmptKeptWire(el: Element, job: Reader.CmpJob | null): void {
  const save1 = $('.cmpksave', el);
  if (save1 && job) save1.addEventListener('click', () => { closePops(); void cmptName(job); });
  $$('.cmpkr', el).forEach(r => {
    const j = cmptJob(r.getAttribute('data-id') ?? undefined); if (!j) return;
    need($('.cmpko', r), 'open').addEventListener('click', () => { closePops(); cmptGo(j.id); });
    need($('[data-ren]', r), 'rename').addEventListener('click', () => { closePops(); void cmptName(j); });
    need($('[data-del]', r), 'remove').addEventListener('click', () => { closePops(); cmptUnname(j); });
  });
}

/** the comparison a chosen passage would be added to: the one shown in a tab used last, whole and with room */
function cmptOpenJob(): Reader.CmpJob | null {
  return cmptJobs().find(j => !!j && !!j.a && !!j.b && cmptSides(j).length < CMPT_MAX && cmptTabOf(j.id) >= 0) ?? null;
}
function cmptAddName(): string { const j = cmptOpenJob(); return 'הוספה כנוסח להשוואה' + (j ? ': ' + (j.name || cmptAbout(j)).slice(0, 40) : ''); }
/** the words chosen become one more text of that comparison, and its tab is shown */
function cmptSelAdd(si: { text: string }): void {
  const s = cmptSelSide(si), j = cmptOpenJob(); if (!s || !j) return;
  const sides = cmptSides(j); sides.push(s);
  cmptPut(j, sides); cmptKeep(j); cmptGo(j.id); cmptRedraw();
}

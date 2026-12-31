// A new book (the owner's design, Dec 28 2026): ONE window with the four ways a book begins, each a tile with a
// small drawing of what it will look like — an empty book, a book with notes, a commentary on a book of the
// library, a Word file. The name is asked in the same window, and only of the two that begin empty.

/** the small drawing of a tile: lines of text, and what stands beside or under them */
function newBookArt(kind: 'blank' | 'notes' | 'onbook' | 'word'): string {
  const line = (x: number, y: number, w: number, c = 'var(--muted)', h = 2): string => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1" fill="${c}"/>`;
  const page = '<rect x="13" y="4" width="46" height="56" rx="4" fill="var(--bg)" stroke="var(--line)" stroke-width="1.5"/>';
  let inner = '';
  if (kind === 'blank') inner = line(27, 13, 18, 'var(--brand)', 3) + [22, 28, 34, 40, 46].map((y, i) => line(i === 4 ? 33 : 20, y, i === 4 ? 19 : 32)).join('');
  else if (kind === 'notes')
    inner = [13, 19, 25, 31].map((y, i) => line(i === 3 ? 30 : 20, y, i === 3 ? 22 : 32)).join('') + '<circle cx="50" cy="18" r="2" fill="var(--brand2)"/>' + line(20, 39, 32, 'var(--line)', 1) + '<circle cx="51" cy="45" r="1.6" fill="var(--brand2)"/>' + line(20, 44, 27, 'var(--brand)') + line(24, 50, 23, 'var(--brand)');
  else if (kind === 'onbook')
    inner = [12, 18, 24].map((y) => line(20, y, 32)).join('') + line(38, 18, 14, 'var(--brand2)', 2.6) + line(20, 32, 32, 'var(--line)', 1) + line(40, 37, 12, 'var(--brand)', 2.6) + line(20, 37, 17, 'var(--brand)') + [43, 49].map((y, i) => line(i ? 28 : 20, y, i ? 24 : 32, 'var(--brand)')).join('');
  else inner = '<path d="M24 20l4 20 4-14 4 14 4-20" fill="none" stroke="var(--brand)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' + line(20, 47, 32) + line(28, 53, 24);
  return `<svg class="nwart" viewBox="0 0 72 64" aria-hidden="true">${page}${inner}</svg>`;
}

/** The window of a new book: the four ways it begins. */
function docNewBook(): void {
  const tile = (id: string, kind: 'blank' | 'notes' | 'onbook' | 'word', t: string, d: string): string => `<button class="nwtile" id="${id}">${newBookArt(kind)}<b>${t}</b><small>${d}</small></button>`;
  const body = need(openPanel('ספר חדש', `<div class="mnform nwform">
      <label>שם הספר<input id="nwName" placeholder="אפשר לתת שם גם אחר כך" autocomplete="off"></label>
      <div class="nwtiles">
        ${tile('nwBlank', 'blank', 'ספר ריק', 'דף נקי, ומתחילים לכתוב.')}
        ${tile('nwNotes', 'notes', 'ספר עם הערות', 'טקסט, ולצידו הערות עם מספרים שנספרים מעצמם.')}
        ${tile('dcOnBook', 'onbook', 'פירוש על ספר מהספרייה', 'הטקסט של הספר נשאר כמות שהוא, ואתם כותבים עליו.')}
        ${tile('dcWord', 'word', 'קובץ Word', 'ממשיכים ספר שהתחלתם ב־Word. הקובץ עצמו לא משתנה.')}
      </div>
      <button class="mnlink" id="nwAi">הכנת ספר מ־Word בעזרת AI…</button>
    </div>`, 'mnpanel'), 'the window');
  const name = need($<HTMLInputElement>('#nwName', body), '#nwName');
  const make = async (notes: boolean): Promise<void> => {
    const title = name.value.trim() || 'ספר חדש';
    try {
      const r = await DESK.call('mine_doc_put', { kind: 'book', title });
      if (notes) {
        const par = { type: 'paragraph' };
        const doc = { type: 'doc', content: [
          { type: 'stream', attrs: { id: 'main', kind: 'main', name: 'הטקסט הראשי' }, content: [par] },
          { type: 'stream', attrs: { id: 'n1', kind: 'notes', name: 'הערות', mark: 'num', restart: 'book', place: 'foot', at: 'side' }, content: [par] },
        ] };
        await DESK.call('mine_doc_put', { id: r.id, body: JSON.stringify({ v: 1, doc }) });
      }
      closePanel();
      writeOpen(r.id, title);
    } catch (e) { toast(mineErr(e), 5000); }
  };
  need($('#nwBlank', body), '#nwBlank').onclick = () => { void make(false); };
  need($('#nwNotes', body), '#nwNotes').onclick = () => { void make(true); };
  need($('#dcOnBook', body), '#dcOnBook').onclick = () => { closePanel(); writeOnBook(null, false); };
  need($('#dcWord', body), '#dcWord').onclick = () => { closePanel(); void writeFromWord('book'); };
  need($('#nwAi', body), '#nwAi').onclick = aiGuideWindow;
  name.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); void make(false); } };
  setTimeout(() => name.focus(), 0);
}

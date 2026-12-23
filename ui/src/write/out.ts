// What leaves the editor: the rows of the bar's last menu — the document's details and versions, and the ways out
// of the program: the pages (printing, PDF), a Word file, a book of the library. The reader's window does the last
// two for the lists too, so they are asked of it (`HOST`), after what was not saved is saved.
import type { App } from './app.ts';
import { DOC_ID, HOST } from './host.ts';
import type { MenuRow } from './ui.ts';

export function moreRows(app: App, cmd: (name: string, from: HTMLElement | { x: number; y: number }) => void): (MenuRow | '-')[] {
  const at = { x: 0, y: 0 };
  const nb = app.info.kind === 'notebook';
  const rows: (MenuRow | '-')[] = [
    { t: nb ? 'פרטי המחברת…' : 'פרטי החיבור…', ic: 'pen', run: () => cmd('details', at) },
    { t: 'סגנונות…', ic: 'wstyle', run: () => cmd('styles', at) },
    { t: 'גרסאות קודמות…', ic: 'clock', run: () => cmd('versions', at) },
    '-',
    { t: nb ? 'דף מקורות: עמודים, הדפסה ו־PDF…' : 'תצוגת עמודים, הדפסה ו־PDF…', ic: 'wpages', run: () => cmd('pages', at) },
    { t: 'ייצוא ל־Word…', ic: 'wword', run: () => void app.flush().then(() => HOST.word(DOC_ID, app.info.title)) },
  ];
  if (!nb) rows.push(
    { t: HOST.shown(DOC_ID) ? 'עדכון הספר שבספרייה' : 'הצגה בספרייה כספר', ic: 'book', run: () => void app.flush().then(() => HOST.publish(DOC_ID)) },
    { t: 'ייצוא כקובץ ספרייה…', ic: 'wpack', run: () => void app.flush().then(() => HOST.pack(DOC_ID, app.info.title)) });
  return rows;
}

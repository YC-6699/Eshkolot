// What leaves the editor: the rows of the bar's last menu (the document's details, its versions, and — in the
// files that follow — Word, the pages for printing, the book in the library).
import type { App } from './app.ts';
import type { MenuRow } from './ui.ts';

export function moreRows(app: App, cmd: (name: string, from: HTMLElement | { x: number; y: number }) => void): (MenuRow | '-')[] {
  const at = { x: 0, y: 0 };
  const nb = app.info.kind === 'notebook';
  return [
    { t: nb ? 'פרטי המחברת…' : 'פרטי החיבור…', ic: 'pen', run: () => cmd('details', at) },
    { t: 'סגנונות…', ic: 'wstyle', run: () => cmd('styles', at) },
    { t: 'גרסאות קודמות…', ic: 'clock', run: () => cmd('versions', at) },
  ];
}

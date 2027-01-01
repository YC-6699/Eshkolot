// What the user should look at on the pages of a source and its translation (pairs.ts): a line that came out strange
// because its translation has to stand against it, and paragraphs whose words were not linked, which cannot stand line
// against line or be cut at the very word where a page ends. Each is told with its page and its words; what is decided
// of it is of that place alone, and is kept with the document (`PageConf.spots`).
import { el } from './cut.ts';
import { esc } from './host.ts';
import { type PageConf, type SpotSay, pageLabel } from './setter.ts';

type Why = 'short' | 'long' | 'cross' | 'none' | 'free';
export interface OddAt {
  why: Why;
  /** the paragraph, and the word its line begins at ('' = the whole paragraph) */
  pid: string;
  key: string;
  page: number;
  text: string;
  el: HTMLElement;
}
/** what is said of one such line, and of several */
const WHY: [Why, string, string][] = [
  ['short', 'שורה אחת קצרה מאוד, כדי שהתרגום שלה יעמוד מולה בשורה אחת:', 'שורות קצרות מאוד, כדי שהתרגום שלהן יעמוד מולן בשורה אחת:'],
  ['long', 'לשורה אחת יש תרגום ארוך משורה:', 'שורות שהתרגום שלהן ארוך משורה:'],
  ['cross', 'בשורה אחת יש מילה שהמקבילה שלה עומדת מול שורה אחרת, כי סדר המילים בתרגום שונה:', 'שורות שיש בהן מילה שהמקבילה שלה עומדת מול שורה אחרת, כי סדר המילים בתרגום שונה:'],
];
/** how many lines of each kind are listed at first */
const FEW = 3;

/** What is strange on the pages that were made; what the user said to leave as it is, is not marked any more. */
export function oddOf(pages: HTMLElement[], conf: PageConf): OddAt[] {
  const out: OddAt[] = [];
  pages.forEach((p, page) =>
    p.querySelectorAll<HTMLElement>('[data-odd]').forEach((e) => {
      const why = e.dataset['odd'] as Why;
      const pid = e.dataset['pid'] ?? '';
      const key = why === 'none' || why === 'free' ? pid : `${pid}:${e.dataset['w'] ?? ''}`;
      if (!pid || conf.spots[key] === 'ok') return e.removeAttribute('data-odd');
      // a paragraph that goes on in the next page is one
      if (out.some((o) => o.key === key)) return;
      // (the words alone, with no marks of notes among them)
      const words = e.cloneNode(true) as HTMLElement;
      words.querySelectorAll('.pfn').forEach((x) => x.remove());
      out.push({ why, pid, key, page, text: words.textContent.trim().split(/\s+/).slice(0, 5).join(' ').replace(/[.,:;]+$/, ''), el: e });
    }),
  );
  return out;
}

export interface OddOf {
  conf: PageConf;
  change(edit: (c: PageConf) => void): void;
  /** brings a place of the pages to the middle */
  show(e: HTMLElement): void;
  /** back to the writing, at this paragraph, to link its words */
  link(pid: string): void;
}
/** The box of these places, at the head of the pane; `set` after every time the pages are made. */
export function oddBox(o: OddOf): { el: HTMLElement; set(l: OddAt[]): void } {
  const box = el('div', 'wodd');
  let list: OddAt[] = [];
  let all = false;
  let at = -1;
  const say = (keys: string[], s: SpotSay): void =>
    o.change((c) => {
      c.spots = { ...c.spots, ...Object.fromEntries(keys.map((k) => [k, s])) };
    });
  const row = (n: number, x: OddAt): string => {
    return `<div class="woddrow"><button type="button" class="wgo" data-show="${n}" title="הצגה בעמוד\nמביא את העמוד למקום הזה."><b>עמוד ${esc(pageLabel(o.conf, x.page, true))}:</b> ${esc(x.text)}…</button><div class="wprow"><button type="button" class="wb" data-say="ok:${n}" title="להשאיר כך\nהשורה נשארת כמו שהיא, ולא תופיע כאן יותר.">להשאיר</button>${x.why === 'long' ? '' : `<button type="button" class="wb" data-say="join:${n}" title="לחבר לשורה הבאה\nשתי השורות עומדות יחד מול התרגום של שתיהן.">לחבר לבאה</button>`}<button type="button" class="wb" data-say="par:${n}" title="פסקה מול פסקה\nרק בפסקה הזאת השורות רצות כרגיל, והתרגום כולו עומד מולה.">פסקה מול פסקה</button></div></div>`;
  };
  const draw = (): void => {
    const lines = list.flatMap((x, n) => (x.why === 'none' || x.why === 'free' ? [] : [{ n, x }]));
    const bare = list.filter((x) => x.why === 'none' || x.why === 'free');
    const said = Object.keys(o.conf.spots).length;
    box.hidden = !list.length && !said;
    const many = bare.length === 1 ? 'בפסקה אחת' : `ב־${bare.length} פסקאות`;
    const cut = bare.every((x) => x.why === 'free');
    box.innerHTML =
      (list.length ? '<h5>שימו לב</h5>' : '') +
      (bare.length
        ? `<div class="woddrow"><p>${many} המילים אינן מקושרות, ולכן ${cut ? 'במעבר מעמוד לעמוד מקום החיתוך של התרגום משוער.' : 'התרגום עומד שם פסקה מול פסקה, ולא שורה מול שורה.'}</p><div class="wprow"><button type="button" class="wb" data-link title="קישור המילים\nחוזר לכתיבה, לפסקה הזאת, ושם קושרים מילים ביד או בהצעה אוטומטית.">קישור המילים…</button><button type="button" class="wb" data-next title="הצגה בעמוד\nכל לחיצה מראה את הפסקה הבאה.">הצגה</button><button type="button" class="wb" data-bare title="להשאיר כך\nהפסקאות האלה נשארות כמו שהן, ולא יופיעו כאן יותר.">להשאיר</button></div></div>`
        : '') +
      WHY.map(([why, one, many]) => {
        const l = lines.filter((y) => y.x.why === why);
        return l.length ? `<p class="woddn">${l.length === 1 ? one : `${l.length} ${many}`}</p>${(all ? l : l.slice(0, FEW)).map(({ n, x }) => row(n, x)).join('')}` : '';
      }).join('') +
      (!all && WHY.some(([why]) => lines.filter((y) => y.x.why === why).length > FEW) ? `<button type="button" class="wlink" data-all>הצגת כולן</button>` : '') +
      (said ? `<button type="button" class="wlink" data-forget title="ביטול מה שנקבע ביד\nכל מה שקבעתם כאן בשורות ובפסקאות מסוימות מתבטל.">ביטול מה שנקבע ביד (${said})</button>` : '');
  };
  box.addEventListener('click', (ev) => {
    const b = ev.target instanceof Element ? ev.target.closest<HTMLElement>('button') : null;
    if (!b) return;
    const d = b.dataset;
    const bare = list.filter((x) => x.why === 'none' || x.why === 'free');
    const go = (x: OddAt | undefined): void => {
      if (x) o.show(x.el);
    };
    if (d['show']) go(list[Number(d['show'])]);
    else if (d['say']) {
      const [s, n] = d['say'].split(':');
      const x = list[Number(n)];
      if (x) say([s === 'par' ? x.pid : x.key], s === 'par' ? 'par' : s === 'join' ? 'join' : 'ok');
    } else if ('next' in d) go(bare[(at = (at + 1) % bare.length)]);
    else if ('link' in d) o.link((bare[Math.max(0, at)] ?? bare[0])?.pid ?? '');
    else if ('bare' in d) say(bare.map((x) => x.key), 'ok');
    else if ('all' in d) {
      all = true;
      draw();
    } else if ('forget' in d) o.change((c) => (c.spots = {}));
  });
  draw();
  return {
    el: box,
    set(l) {
      list = l;
      at = -1;
      draw();
    },
  };
}

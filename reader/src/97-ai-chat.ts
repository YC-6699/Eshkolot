/* =====================================================================
   צ'אט עם AI בחלונית החיפוש (the owner's decision, Dec 28 2026): a tab "AI" beside the kinds of search. It works
   with a key of the user's own, entered in the settings (חיפוש ← חיבור ל־AI); without one the tab leads there,
   where it is told how to get it (the owner's decision, Dec 29 2026: always there, or nobody knows of it). The answers come from the library.
   The conversation itself is the engine's (crates/okcore/src/ai/chat): the key, the service, the tools, the
   conversations kept. Here: the tab, the conversation as it is shown, and the key's rows in the settings.
   The window asks how an answer stands (`chat_live`) only while one is being written and the conversation is shown.
   The conversation may stand in a tab of its own too (the owner's wish, Dec 30 2026: as the search's results may):
   `#aichat=<its number>`, or `new`. There is ONE conversation in the window's hand (AICH.chat) and one place it is
   drawn in (#aiPane): the tab while it is the one shown, else the panel. So a source opened from the tab, in a tab of
   its own, has the conversation beside it when the panel is opened.
   ===================================================================== */
type AiShown = Engine.Commands['chat_open']['answer'];
const AICH: {
  st: Engine.Commands['chat_status']['answer'] | null;
  /** the tab AI is the one chosen in the panel (shown once there is a key) */
  on: boolean;
  /** the conversation shown; null = a new one */
  chat: AiShown | null;
  /** the question's box as it was left */
  draft: string;
  /** where the words were scrolled to, in the panel and in the tab, and in which conversation (aiAtKey) */
  at: Record<'side' | 'tab', { key: string; top: number } | null>;
  /** the last conversation asked for: a slower answer about another one is not shown */
  want: number;
  timer: number;
  /** a key is being tried */
  busy: boolean;
} = { st: null, on: false, chat: null, draft: '', at: { side: null, tab: null }, want: 0, timer: 0, busy: false };

/** where Google gives a key */
const AIKEYS = 'https://aistudio.google.com/apikey';
const aiErr = (e: unknown): string => String(e instanceof Error ? e.message : e);
/** the tab AI is shown now */
function aiOn(): boolean { return AICH.on && !!AICH.st?.key; }
/** its button, the last of the kinds of search (spFormHtml, 57-search-pane.js) */
function aiTabHtml(): string {
  return `<button data-ai="1" class="${aiOn() ? 'on' : ''}" title="שאלה חופשית: AI מחפש וקורא בספרייה, ועונה עם המקורות">AI</button>`;
}
/** the form was drawn (renderSearchPage): the tab's button, and the conversation in place of the search */
function aiPlace(focus = true): void {
  const pane = $('#srchPane'); if (!pane) return;
  const b = pane.querySelector<HTMLElement>('[data-ai]');
  if (b) b.onclick = () => { void aiChoose(); };
  pane.classList.toggle('ai', aiOn());
  let box = pane.querySelector<HTMLElement>('#aiPane'), away = pane.querySelector<HTMLElement>('#aiAway');
  const here = !!aiPlaceId();
  if (!aiOn() || here) { box?.remove(); if (!here) aiWatch(false); }
  if (!aiOn() || !here) { away?.remove(); away = null; }
  if (!aiOn()) return;
  if (here) {
    // the conversation is in the tab that is shown
    if (away) return;
    away = document.createElement('div'); away.id = 'aiAway'; away.className = 'aiaway';
    away.innerHTML = `${ICON('tab')}<span>השיחה מוצגת בלשונית משלה.</span> <a>להציג כאן</a>`;
    need(away.querySelector('a'), 'the link').onclick = () => aiToSide();
    pane.appendChild(away);
    return;
  }
  if (!box) { box = document.createElement('div'); box.id = 'aiPane'; pane.appendChild(box); }
  aiDraw(focus);
}
/** the tab was chosen: the conversation, or with no key its place in the settings; once a key is kept there the
    conversation is what the panel shows */
async function aiChoose(): Promise<void> {
  if (aiOn()) return;
  if (!AICH.st) await aiStatus();
  AICH.on = true;
  if (AICH.st?.key) { readSearchFormSafe(); renderSearchPage(); return; }
  aiToSettings();
}
function aiToSettings(): void {
  openSettings(['search', 'ai']);
  // to its explanation: only the settings' own part is scrolled, as they are still on their way down
  const body = document.querySelector('#okSet .setbody'), lead = document.getElementById('aiKeyIn')?.closest('.setcard')?.previousElementSibling, name = lead?.previousElementSibling;
  if (body && name) body.scrollTop += name.getBoundingClientRect().top - body.getBoundingClientRect().top - 12;
}
/** another kind of search was chosen, or a search was asked for */
function aiOff(): void { AICH.on = false; }

/** the engine's answer about the key, at the start and after a change */
async function aiStatus(st?: Engine.Commands['chat_status']['answer']): Promise<void> {
  const was = !!AICH.st?.key, first = !AICH.st;
  try { AICH.st = st ?? await DESK.call('chat_status', {}); } catch { return; }
  if (was !== !!AICH.st.key && SP.drawn && S.side === 'search') renderSearchPage();
  if ((first || was !== !!AICH.st.key) && aiPlaceId()) aiTabShow();
}

/* ---- the conversation in a tab of its own (TABVIEWS, 10-navigation.js) ---- */
const AI_NAME = "צ'אט עם AI";
/** the conversation of the place shown: its number, 'new', or '' when the place is another's */
function aiPlaceId(): string { return String(parseHash()['aichat'] ?? ''); }
function aiTabOf(id: string): Reader.Tab | undefined { return (S.tabs ?? []).find(t => t?.params?.['aichat'] === id); }
/** the panel's conversation, or a new one, goes to a tab: the one that shows it already, or another */
function aiToTab(): void {
  const id = AICH.chat?.id ?? 'new', old = aiTabOf(id);
  // the panel would only say that the conversation is in the tab
  if (S.side === 'search') sideToggle('search');
  if (old && S.tabs) { S.tabIdx = S.tabs.indexOf(old); save(); go({ aichat: id }); }
  else openInNewTab({ aichat: id });
}
/** back to the panel: the tab is closed, and its conversation goes on there */
function aiToSide(): void {
  AICH.on = true;
  tabClose(S.tabIdx ?? 0);
  if (S.side !== 'search') sideToggle('search');
  renderSearchPage();
}
function aiTabTitle(): string {
  const id = aiPlaceId();
  return AICH.chat && AICH.chat.id === id ? AICH.chat.title : id !== 'new' && aiTabOf(id)?.title || AI_NAME;
}
function aiTabShow(): void {
  ST.bookId = null; markTree();
  document.body.classList.remove('fpv');
  document.body.classList.add('srtabon');   // it fills the tab, and its parts are scrolled each by itself (frame.css)
  const v = need($('#view'), '#view'), id = aiPlaceId();
  v.innerHTML = '';   // (the panel's may be the one drawn now: never two)
  if (SP.drawn) aiPlace();
  setTimeout(syncTab, 0);
  if (!AICH.st) return;   // drawn when the engine says whether there is a key (aiStatus)
  if (!AICH.st.key) {
    v.innerHTML = `<div class="aitab"><div class="pvempty">${ICON('settings')}<div>כדי לשאול צריך מפתח אישי. ההסבר, והמקום להכניס אותו, בהגדרות.</div><button class="spsmall" id="aiGoSet">להגדרות</button></div></div>`;
    need($('#aiGoSet'), '#aiGoSet').onclick = aiToSettings;
    return;
  }
  v.innerHTML = '<div class="aitab"><div class="ailist"><button class="spsmall" id="aiNew2">' + ICON('plus') + 'שיחה חדשה</button><div id="aiRows"></div></div><div id="aiPane"></div></div>';
  need($('#aiNew2'), '#aiNew2').onclick = () => aiPick('');
  void aiRows();
  if (id === 'new') { AICH.want++; AICH.chat = null; aiDraw(); }
  else if (AICH.chat?.id === id && !AICH.chat.running) aiDraw();
  else void aiShow(id);
}
/** another place is shown: the conversation goes back to the panel, when its tab AI is the one chosen there */
function aiTabLeave(): void {
  document.body.classList.remove('srtabon');
  if (!document.querySelector('.aitab')) return;
  document.querySelector('.aitab')?.remove(); aiWatch(false);
  if (SP.drawn) aiPlace(false);
}
TABVIEWS.push({ key: 'aichat', show: aiTabShow, leave: aiTabLeave, title: aiTabTitle, crumb: () => AI_NAME });
/** a conversation chosen ('' = a new one): in the tab it is the tab's place, so the tab's way back leads to the one before */
function aiPick(id: string): void {
  if (aiPlaceId()) { go({ aichat: id || 'new' }); return; }
  if (id) void aiShow(id); else { AICH.want++; AICH.chat = null; aiDraw(); }
}

/* ---- an answer's words: light markdown, everything escaped, and only links of the program ---- */
function aiInline(s: string): string {
  const words = (t: string) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\*\*/g, '').replace(/`([^`]+)`/g, '$1');
  let out = '', at = 0;
  for (const m of s.matchAll(/\[([^\]\n]+)\]\(([^)\s]+)\)/g)) {
    const [all, name = '', url = ''] = m;
    out += words(s.slice(at, m.index));
    out += linkParse(url) ? `<a class="ailink" data-u="${esc(url)}" title="פתיחה בספר">${words(name)}</a>` : words(name);
    at = m.index + all.length;
  }
  return out + words(s.slice(at));
}
function aiHtml(text: string): string {
  let out = '', list = '';
  const close = () => { if (list) { out += `</${list}>`; list = ''; } };
  const item = (kind: string, t: string) => { if (list !== kind) { close(); out += `<${kind}>`; list = kind; } out += `<li>${aiInline(t)}</li>`; };
  for (const raw of text.split('\n')) {
    const l = raw.trim();
    const [, li] = /^[-*•]\s+(.*)$/.exec(l) ?? [], [, num] = /^\d+[.)]\s+(.*)$/.exec(l) ?? [];
    if (li != null) { item('ul', li); continue; }
    if (num != null) { item('ol', num); continue; }
    // a line that belongs to the item above it, or an empty line between two items
    if (list && (!l || /^\s{2,}/.test(raw))) { if (l) out = out.replace(/<\/li>$/, `<br>${aiInline(l)}</li>`); continue; }
    close();
    const [, head] = /^#{1,6}\s+(.*)$/.exec(l) ?? [], [, quote] = /^>\s?(.*)$/.exec(l) ?? [];
    if (!l || /^[-*_]{3,}$/.test(l)) continue;
    if (head != null) out += `<h4>${aiInline(head)}</h4>`;
    else if (quote != null) out += quote ? `<blockquote>${aiInline(quote)}</blockquote>` : '';
    else out += `<p>${aiInline(l)}</p>`;
  }
  close();
  return out;
}
/** an answer as words alone, for a copy */
function aiPlain(text: string): string {
  return text.replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1').replace(/\*\*/g, '').replace(/^#{1,6}\s+/gm, '').replace(/^>\s?/gm, '');
}

/* ---- the conversation ---- */
function aiStepsHtml(steps: string[], open: boolean): string {
  if (!steps.length) return '';
  const all = steps.map(s => `<div>${esc(s)}</div>`).join('');
  return open ? `<div class="aisteps">${all}</div>` : `<details class="aisteps"><summary>${steps.length === 1 ? 'פעולה אחת בספרייה' : steps.length + ' פעולות בספרייה'}</summary>${all}</details>`;
}
function aiTurnHtml(t: AiShown['turns'][number], i: number): string {
  const bad = t.unread.length ? `<div class="aibad"><b>${t.unread.length === 1 ? 'ציטוט אחד לא נמצא' : t.unread.length + ' ציטוטים לא נמצאו'} במה שנקרא בספרייה. יש לבדוק במקור:</b>${t.unread.map(q => `<div>"${esc(q)}"</div>`).join('')}</div>` : '';
  return `<div class="aiq">${esc(t.q)}</div>${aiStepsHtml(t.steps, false)}`
    + (t.a ? `<div class="aia">${aiHtml(t.a)}</div>${bad}<div class="aitools"><button class="spsmall" data-aicopy="${i}">העתקה</button></div>` : '')
    + (t.err ? `<div class="aierr">${esc(t.err)} <button class="spsmall" data-aiagain="${i}">לשאול שוב</button></div>` : '');
}
/** the conversation as it is now, where it is shown: its words stay where they were scrolled to while this is the same */
const aiAtKey = (): string => [AICH.chat?.id, AICH.chat?.turns.length, AICH.chat?.running].join('|');
function aiDraw(focus = true): void {
  const box = document.getElementById('aiPane'); if (!box) return;
  const c = AICH.chat, run = !!c?.running, tab = !!aiPlaceId();
  const turns = c ? c.turns.map((t, i) => run && i === c.turns.length - 1 ? `<div class="aiq">${esc(t.q)}</div><div id="aiLive"></div>` : aiTurnHtml(t, i)).join('') : '';
  box.innerHTML = `<div class="aihead"><span class="grow" title="${esc(c?.title ?? '')}">${esc(c?.title ?? 'שיחה חדשה')}</span><button class="spsmall" id="aiOld" title="השיחות הקודמות">${ICON('clock')}</button><button class="spsmall" id="aiNew" title="שיחה חדשה">${ICON('plus')}</button><button class="spsmall" id="aiMove" title="${tab ? 'להציג בחלונית הצד' : 'לפתוח בלשונית'}">${ICON(tab ? 'sidebar' : 'tab')}</button></div>
    <div class="aimsgs" id="aiMsgs">${turns || '<div class="aiempty">שאלו בלשון חופשית. ה־AI יחפש ויקרא בספרים, ויענה עם קישור לכל מקור.</div>'}</div>
    <div class="aifoot"><textarea id="aiQ" rows="3" placeholder="מה תרצו לשאול?">${esc(AICH.draft)}</textarea><button class="spgo" id="aiGo" title="${run ? 'עצירה' : 'שליחה (Enter)'}">${ICON(run ? 'stop' : 'send')}</button></div>
    <div class="ainote">AI עלול לטעות. יש לבדוק במקור, והלכה למעשה שואלים רב.</div>`;
  const q = need(box.querySelector<HTMLTextAreaElement>('#aiQ'), '#aiQ');
  q.oninput = () => { AICH.draft = q.value; };
  q.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!AICH.chat?.running) void aiAsk(q.value); } };
  need(box.querySelector<HTMLElement>('#aiGo'), '#aiGo').onclick = () => { if (AICH.chat?.running) void aiStop(); else void aiAsk(q.value); };
  need(box.querySelector<HTMLElement>('#aiNew'), '#aiNew').onclick = () => aiPick('');
  need(box.querySelector<HTMLElement>('#aiMove'), '#aiMove').onclick = () => { if (tab) aiToSide(); else aiToTab(); };
  need(box.querySelector<HTMLElement>('#aiOld'), '#aiOld').onclick = () => { void aiList(); };
  need(box.querySelector<HTMLElement>('#aiMsgs'), '#aiMsgs').onclick = ev => {
    const el = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-u],[data-aicopy],[data-aiagain]') : null; if (!el) return;
    const t = AICH.chat?.turns[Number(el.dataset.aicopy ?? el.dataset.aiagain)];
    if (el.dataset.u) void linkOpen(el.dataset.u);
    else if (el.dataset.aicopy != null && t) void clipWrite(aiPlain(t.a), 'התשובה הועתקה');
    else if (t) void aiAsk(t.q);
  };
  // a question just asked, or an answer that came: its beginning is seen
  const msgs = need(box.querySelector<HTMLElement>('#aiMsgs'), '#aiMsgs'), last = [...msgs.querySelectorAll<HTMLElement>('.aiq')].pop();
  const key = aiAtKey(), side = tab ? 'tab' : 'side', at = AICH.at[side];
  if (at?.key === key) msgs.scrollTop = at.top;
  else if (last) msgs.scrollTop = last.offsetTop - msgs.offsetTop - 6;
  msgs.onscroll = () => { AICH.at[side] = { key, top: msgs.scrollTop }; };
  if (focus) q.focus({ preventScroll: true });
  aiWatch(run);
}
async function aiShow(id: string): Promise<void> {
  const n = ++AICH.want;
  let c: AiShown | null = null;
  try { c = await DESK.call('chat_open', { id }); } catch(e) { if (n === AICH.want) toast(aiErr(e), 5000); }
  if (n !== AICH.want) return;
  AICH.chat = c;
  // the tab's place and name are the conversation's; one that is no more leaves the tab a new one
  const at = aiPlaceId(), now = c?.id ?? 'new';
  if (at && at !== now) { placeKeep('#aichat=' + now); const t = S.tabs?.[S.tabIdx ?? 0]; if (t) t.params = parseHash(); }
  if (at) { syncTab(); void aiRows(); }
  aiDraw();
}
async function aiAsk(text: string): Promise<void> {
  if (!text.trim() || AICH.chat?.running) return;
  const at = aiPlaceId(), tab = at ? S.tabs?.[S.tabIdx ?? 0] : undefined;
  try {
    const id = await DESK.call('chat_ask', { id: AICH.chat?.id ?? '', text });
    AICH.draft = '';
    // the user went to another place meanwhile: the tab he asked in keeps the conversation
    if (at !== aiPlaceId()) { if (tab && at === 'new') { tab.params = { aichat: id }; save(); } if (at) return; }
    await aiShow(id);
  } catch(e) { toast(aiErr(e), 7000); }
}
async function aiStop(): Promise<void> {
  const id = AICH.chat?.id; if (!id) return;
  try { await DESK.call('chat_stop', { id }); } catch { /* it had ended */ }
  await aiShow(id);
}
/** the answer being written: asked for only while it is */
function aiWatch(on: boolean): void {
  clearTimeout(AICH.timer); AICH.timer = 0;
  if (on) AICH.timer = window.setTimeout(() => { void aiTick(); }, 300);
}
async function aiTick(): Promise<void> {
  const id = AICH.chat?.id; if (!id || !document.getElementById('aiPane')) return;
  let l: Engine.Commands['chat_live']['answer'];
  try { l = await DESK.call('chat_live', { id }); } catch { aiWatch(true); return; }
  if (AICH.chat?.id !== id || !document.getElementById('aiPane')) return;
  if (!l.running) { await aiShow(id); return; }
  const box = document.getElementById('aiLive'), msgs = document.getElementById('aiMsgs');
  if (box && msgs) {
    // the reader who scrolled up stays where he is
    const low = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 40;
    const state = l.wait ? `השירות ביקש להמתין. ממשיך בעוד ${l.wait} שניות` : l.text ? '' : l.steps.length ? 'קורא וחושב…' : 'חושב…';
    const html = aiStepsHtml(l.steps, !l.text) + (l.text ? `<div class="aia">${aiHtml(l.text)}</div>` : '') + (state ? `<div class="aiwait">${state}</div>` : '');
    if (box.innerHTML !== html) { box.innerHTML = html; if (low) msgs.scrollTop = msgs.scrollHeight; }
  }
  aiWatch(true);
}
/** the conversations kept on this computer, as rows of `box` */
async function aiRowsIn(box: HTMLElement): Promise<void> {
  let rows: Engine.Commands['chat_list']['answer'];
  try { rows = await DESK.call('chat_list', {}); } catch(e) { toast(aiErr(e), 5000); return; }
  box.innerHTML = rows.map(r => `<div class="aiold${r.id === AICH.chat?.id ? ' on' : ''}" data-id="${esc(r.id)}"><span title="${esc(r.title)}">${esc(r.title)}</span><small>${new Date(r.at).toLocaleDateString('he-IL')}</small><button data-del="1" title="מחיקת השיחה">${ICON('close')}</button></div>`).join('') || '<div class="aiempty">אין שיחות קודמות</div>';
  box.onclick = ev => {
    const el = ev.target instanceof Element ? ev.target : null, row = el?.closest<HTMLElement>('[data-id]'), id = row?.dataset.id; if (!row || !id) return;
    if (!el?.closest('[data-del]')) { aiPick(id); return; }
    void okConfirm('למחוק את השיחה הזאת? אי אפשר לשחזר אותה.', { ok: 'מחיקה', danger: true }).then(async yes => {
      if (!yes) return;
      try { await DESK.call('chat_del', { id }); } catch(e) { toast(aiErr(e), 5000); return; }
      row.remove();
      if (AICH.chat?.id === id) aiPick('');
    });
  };
}
/** beside the conversation, in its tab */
async function aiRows(): Promise<void> { const box = document.getElementById('aiRows'); if (box) await aiRowsIn(box); }
/** over the conversation, in the panel and in a narrow tab */
async function aiList(): Promise<void> {
  const box = document.getElementById('aiPane'); if (!box) return;
  const was = document.getElementById('aiListPop'); if (was) { was.remove(); return; }
  const pop = document.createElement('div'); pop.id = 'aiListPop'; pop.tabIndex = -1;
  await aiRowsIn(pop); if (!pop.innerHTML || !box.isConnected) return;
  box.appendChild(pop); pop.focus();
  pop.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); pop.remove(); } };
}

/* ---- the settings: חיפוש ← חיבור ל־AI ---- */
function aiKeyHtml(): string {
  if (AICH.busy) return '<span class="setmuted">בודק את המפתח…</span>';
  if (AICH.st?.key) return '<span class="setmuted">המפתח שמור</span> <button class="setbtn" data-aikey="off">הסרה</button>';
  return '<input type="password" class="settxt" id="aiKeyIn" dir="ltr" autocomplete="off" spellcheck="false" aria-label="מפתח API"> <button class="setbtn pri" data-aikey="on">שמירה</button>';
}
/** Before a key is kept: what the service does with what is sent, and its terms (its age limit is a condition of use). */
const aiAgree = (): Promise<boolean> => okConfirm(
  'השאלות, וקטעים מהספרים שנמצאו להן, נשלחים ל־Google לפי תנאיה. הם נלקחים מכל הספרייה, גם מהמאגרים הפרטיים, מהתיקיות שלך ומספרים שבעליהם הגבילו את השימוש בהם, ואפשר לכבות זאת בהגדרות.\nבמפתח חינמי Google רשאית להשתמש בהם לשיפור מוצריה, ועובדיה עשויים לקרוא אותם. אין לכתוב פרטים אישיים או סודיים.\nבאירופה, בבריטניה ובשווייץ נדרש מפתח בתשלום.',
  { title: 'לפני שמתחילים', ok: 'המשך', link: ['תנאי השימוש של Google', 'https://ai.google.dev/gemini-api/terms'], tick: 'אני בן 18 ומעלה, וקראתי את תנאי Google' });
async function aiKeySet(key: string): Promise<void> {
  if (key && !await aiAgree()) return;
  AICH.busy = true; setRedraw();
  try { await aiStatus(await DESK.call('chat_key', { key, agreed: !!key })); toast(key ? 'המפתח נשמר. אפשר לשאול בלשונית AI שבחלונית החיפוש.' : 'המפתח הוסר מהמחשב', 6000); }
  catch(e) { toast(aiErr(e), 9000); }
  AICH.busy = false; setRedraw();
}
/** The switch of the private books shows the user's choice at once (a second click must turn over what he sees, not
    what the engine last said); the engine is told one choice at a time, in their order, and the last one counts. */
const AIOWN: { n: number; sent: Promise<void> } = { n: 0, sent: Promise.resolve() };
function aiOwnSet(on: boolean): Promise<void> {
  const n = ++AIOWN.n;
  if (AICH.st) AICH.st.own = on;
  return AIOWN.sent = AIOWN.sent.then(async () => {
    if (n !== AIOWN.n) return;
    let st: Engine.Commands['chat_status']['answer'] | undefined;
    try { st = await DESK.call('chat_own', { on }); } catch(e) { toast(aiErr(e), 5000); }
    if (n !== AIOWN.n) return;
    await aiStatus(st); setRedraw();
  });
}
/** Another model: one that only a paying key may use is told of first (the owner's wish, Dec 29 2026). */
async function aiModelSet(id: string): Promise<void> {
  const m = AICH.st?.models.find(x => x.id === id);
  const yes = !m?.paid || await okConfirm(`${m.name} הוא מודל בתשלום.\nבמפתח חינמי הוא לא יענה. במפתח שהוגדר בו תשלום, Google תחייב אותך על כל שאלה לפי המחירון שלה.`,
    { title: 'מודל בתשלום', ok: 'לבחור בו', cancel: 'להשאיר את הקודם', link: ['המחירון של Google', 'https://aistudio.google.com/docs/pricing'] });
  if (yes) try { await aiStatus(await DESK.call('chat_model', { model: id })); } catch(e) { toast(aiErr(e), 5000); }
  setRedraw();
}
SET_MORE.push(secs => {
  const rows = setAt(secs, "search/ai/צ'אט בתוך התוכנה");
  const part = secs.find(s => s.id === 'search')?.subs.find(p => p.id === 'ai'), g = part?.groups.find(x => x.rows === rows);
  const how = 'שואלים בלשון חופשית בלשונית AI שבחלונית החיפוש. ה־AI מחפש וקורא בספרים, ועונה עם קישור לכל מקור.<br>'
    + 'לשם כך צריך מפתח אישי של Google. יש מכסה חינמית, והיא נקבעת בידי Google.<br>'
    + '1. לוחצים "פתיחת האתר" ונכנסים עם חשבון Google.<br>2. לוחצים שם על <bdi>Create API key</bdi> ומעתיקים את המפתח.<br>3. מדביקים אותו כאן ולוחצים "שמירה".<br>';
  if (g) g.lead = (AICH.st?.key ? '' : how) + 'השאלות וקטעים מהספרים נשלחים ל־Google. במפתח חינמי היא רשאית להשתמש בהם, ועובדיה עשויים לקרוא אותם. מגיל 18.';
  rows.push(
    act('קבלת מפתח', 'נכנסים עם חשבון Google, לוחצים Create API key, ומעתיקים. יש מכסה חינמית, והיא נקבעת בידי Google.', 'פתיחת האתר', () => okOpenUrl(AIKEYS)),
    { kind: 'html', t: 'מפתח API של Google', kw: 'AI צאט שיחה Gemini ג\'מיני גוגל AI Studio מפתח בינה מלאכותית שאל את הספרים', d: 'עם מפתח אפשר לשאול בלשונית AI שבחלונית החיפוש. הוא נשמר רק במחשב הזה, ונשלח רק ל־Google.', html: aiKeyHtml,
      wire: (box: HTMLElement) => {
        const i = box.querySelector<HTMLInputElement>('#aiKeyIn'), b = box.querySelector<HTMLElement>('[data-aikey]');
        if (b) b.onclick = () => { if (b.dataset.aikey === 'off') void aiKeySet(''); else if (i?.value.trim()) void aiKeySet(i.value); };
        if (i) i.onkeydown = e => { if (e.key === 'Enter' && i.value.trim()) void aiKeySet(i.value); };
      } },
  );
  const st = AICH.st;
  if (st?.key) rows.push({ kind: 'select', k: 'aiModel', t: 'מודל', d: 'מודל שמסומן "בתשלום" עונה רק למפתח שהוגדר בו תשלום אצל Google. האחרים פתוחים גם למפתח חינמי.', opts: st.models.map(m => [m.id, m.paid ? m.name + ' (בתשלום)' : m.name]), get: () => AICH.st?.model,
    set: (v: string) => { void aiModelSet(v); } }, {
    kind: 'toggle', k: 'aiOwn', t: 'גם מהספרים הפרטיים שלי', kw: 'AI מאגרים פרטיים תיקיות פרטיות',
    d: 'נשלחים גם קטעים מהמאגרים הפרטיים, מהתיקיות שלך ומספרים שבעליהם הגבילו. בכיבוי: מהמאגרים הפתוחים בלבד.',
    get: () => !!AICH.st?.own, on: () => !!AICH.st?.own,
    set: (v: boolean) => { void aiOwnSet(!!v); } });
});
setTimeout(() => { void aiStatus(); }, 0);

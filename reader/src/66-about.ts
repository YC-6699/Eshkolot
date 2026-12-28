/* the About card (settings ← אודות, the last category): "תוכנת אשכולות מבית מכון אהלי קדם" with the institute's
   logo, and the credit of a library whose makers asked for one (the Otzaria library: shown only when
   such a pack is installed; its full credits, the pack meta `credits`, open in the central window). The dictionary of
   abbreviations is the program's own (the engine's abbr.tsv), so its line always shows. */
// in one row, as the owner drew it: "תוכנת" the program's full logo "מבית" the institute's logo (the words in
// EFT Pnina, as in the opening screen: fonts/eft-pnina-mibeit.woff2 holds only their letters); then
// one line that says what the program is, the version, and the way to the institute's site
function aboutCard() {
  setTimeout(aboutCredits, 0);
  return `<div class="abcard">
    <div class="abrow">
      <span class="abword">תוכנת</span>
      <img class="abmain" src="brand/eshkolot.webp" alt="@@APP_NAME@@">
      <span class="abword">מבית</span>
      <img class="aborg" src="brand/aholei-kedem.webp" alt="@@APP_MAKER@@">
    </div>
    <p class="abline">ספרייה שהכל בה: לומדים, מעיינים ומחפשים בכל אוצר הספרים, במקום אחד.</p>
    <div class="abver">גרסה @@APP_VERSION@@</div>
    <button class="setbtn" data-absite>למעבר לאתר "@@APP_MAKER@@"</button>
    <div id="aboutCredits"></div>
    <p class="aboutcredit">מילון ראשי התיבות נבנה בעזרת נתונים של ספריא.</p>
  </div>`;
}
document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('[data-absite]')) okOpenUrl(SITE); });
{
  const st = document.createElement('style');
  st.textContent = `.setabout.setrow{align-items:center!important;padding:30px 24px 26px}
.abcard{display:flex;flex-direction:column;align-items:center;text-align:center;max-width:720px;margin:0 auto}
.abrow{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:6px 36px}
.abword{font-family:"EFT Pnina Splash","Frank Ruehl CLM",serif;font-size:26px;line-height:1;color:var(--brand2,#b2834b)}
.abmain{width:200px;height:auto;position:relative;top:-12px}
.aborg{width:78px;height:auto}
.abline{margin:22px 0 0;font-size:16px;line-height:1.6;color:var(--ink)}
.abver{margin-top:6px;font-size:13px;color:var(--muted)}
.abcard [data-absite]{margin-top:16px}
.abcard .aboutcredit{margin:18px 0 0;font-size:13px;color:var(--muted);line-height:1.55}`;
  document.head.appendChild(st);
}

async function aboutCredits() {
  const host = document.getElementById('aboutCredits');
  if (!host) return;
  // each library that names its sources: Otzaria's, and the program's own אשכולות (its Bible is MAM's, CC BY-SA)
  const TEXT: Record<string, string> = {
    otzaria: 'ספריית אוצריא – באדיבות פרויקט אוצריא (otzaria.org), שהתיר את הפצתה בתוכנה. הטקסטים שבה נשמרים ברישיונות של מקורותיהם.',
    eshkolot: 'ספריית אשכולות – התנ"ך בנוסח "מקרא על פי המסורה" (MAM) של ויקיטקסט העברית, ברישיון CC BY-SA 4.0.',
  };
  const rows: { id: string; text: string; h: Reader.PackHandle; v: Engine.PackInfo }[] = [];
  for (const i of packOrder(PACKS.list || [], (h: Reader.PackHandle) => (PKS.info.get(h.path) || {}).id || DESK.baseName(h.path))) {
    const h = PACKS.list[i]; if (!h) continue;
    let v: Engine.PackInfo | null = PKS.info.get(h.path) || null;
    if (!v) { try { v = await DESK.call('pack_version', { path: h.path }); } catch(e) { continue; } }
    const id = String((v && v.id) || '').replace(/^otzaria.*/i, 'otzaria'), text = TEXT[id];
    if (!text || rows.some(r => r.id === id)) continue;
    rows.push({ id, text, h, v });
  }
  host.innerHTML = rows.map((r, n) => `<p class="aboutcredit">${r.text}${r.v.has_credits ? ` <a href="#" class="aboutcreditsmore" data-n="${n}">פרטי הקרדיטים המלאים</a>` : ''}</p>`).join('');
  host.querySelectorAll<HTMLElement>('.aboutcreditsmore').forEach(a => a.onclick = async ev => {
    ev.preventDefault();
    const r = rows[Number(a.dataset.n)]; if (!r) return;
    try { const c = await DESK.call('pack_credits', { path: r.h.path }); openPanel('קרדיטים – ' + (c.name || r.v.name || ''), `<div class="credits">${mdLite(c.credits || '')}</div>`); }
    catch(e) { toast('לא ניתן לקרוא את הקרדיטים'); }
  });
}

/* a little Markdown (headings, lists, bold, links, paragraphs), enough for a credits file */
function mdLite(md: string): string {
  const inl = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_all, t, u) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`);
  const out: string[] = []; let list: string[] | null = null, para: string[] = [];
  const flush = () => { if (para.length) { out.push(`<p>${inl(para.join(' '))}</p>`); para = []; } if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; } };
  for (const line of String(md).split(/\r?\n/)) {
    const t = line.trim(), hm = t.match(/^(#{1,4})\s+(.*)$/), lm = t.match(/^[-*]\s+(.*)$/);
    if (!t) flush();
    else if (hm) { flush(); const n = Math.min(4, (hm[1] ?? '').length + 2); out.push(`<h${n}>${inl(hm[2] ?? '')}</h${n}>`); }
    else if (lm) { if (para.length) flush(); (list = list || []).push(`<li>${inl(lm[1] ?? '')}</li>`); }
    else { if (list) flush(); para.push(t); }
  }
  flush();
  return out.join('');
}

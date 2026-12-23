/* =====================================================================
   קונקורדנציה (KWIC) לתוצאות החיפוש
   ===================================================================== */
/** the results as lines, the words found in a column of their own: the first 3,000 (the lines the index found come
    from the engine for it, 93-search-rows.ts) */
async function drawKwic(){
  const main = $('#sMain'); if (!main) return;
  const run = SRCH.run;
  const all = await srAllHits(3000);
  if (SRCH.run !== run || !main.isConnected) return;
  const rows = []; for (const x of all) for (const r of x.hits) { const f = x.f; const d = dateInfo(f); const plain = r.snip.replace(/<mark[^>]*>|<\/mark>/g, '\u0001').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'"); const parts = plain.split('\u0001'); if (parts.length < 3) continue; rows.push({ f, r, d, L: parts[0], K: parts[1], R: parts.slice(2).join(' ').replace(/\u0001/g, ''), W: parts.filter((_, i) => i % 2 === 1) }); }
  if (!rows.length) { main.innerHTML = SRCH.running || !SRCH.stat ? '' : '<div class="empty">לא נמצאו תוצאות</div>'; return; }
  const sort = S.kwicSort || 'date';
  rows.sort((a, b) => sort === 'date' ? chronoKey(a.f) - chronoKey(b.f) : sort === 'left' ? a.R.localeCompare(b.R, 'he') : sort === 'right' ? a.L.split(' ').reverse().join(' ').localeCompare(b.L.split(' ').reverse().join(' '), 'he') : a.f.title.localeCompare(b.f.title, 'he'));
  main.innerHTML = `<div class="row"><b>מיון:</b>${[['date','לפי סדר הדורות'],['book','לפי ספר'],['right','לפי ההקשר הקודם'],['left','לפי ההקשר הבא']].map(([k, t]) => `<button class="pbtn ${sort === k ? 'pri' : ''}" data-ks="${k}">${t}</button>`).join('')}</div><table class="kwic">${rows.slice(0, 3000).map(x => `<tr data-p="${esc(x.f.path)}" data-l="${x.r.i}" data-w="${esc(x.W.join('|'))}"><td class="kb">${esc(x.f.title)}${srLacks(x.r, true)}${x.d ? `<br><small class="dbadge">${esc(x.d.text)}</small>` : ''}</td><td class="kl">${esc(x.L.slice(-70))}</td><td class="kk">${esc(x.K)}</td><td class="kr">${esc(x.R.slice(0, 70))}</td></tr>`).join('')}</table>`;
  $$('[data-ks]', main).forEach(b => b.onclick = () => { S.kwicSort = b.dataset.ks; save(); void drawKwic(); });
  // a line opens as a result of the list does, its found words marked (never the whole paragraph painted)
  $$('.kwic tr', main).forEach(tr => tr.onclick = ev => srOpenLine(tr, ev));
}


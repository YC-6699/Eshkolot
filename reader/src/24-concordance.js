/* =====================================================================
   קונקורדנציה (KWIC) לתוצאות החיפוש
   ===================================================================== */
/** the lines' drawing of now, by its number */
const KWIC = { n: 0 };
/** the results as lines, the words found in a column of their own: the first 3,000 (the lines the index found come
    from the engine for it, 93-search-rows.ts) */
async function drawKwic(){
  const main = $('#sMain'); if (!main) return;
  const run = SRCH.run, my = ++KWIC.n;
  // every line is read from its book: when that takes a moment, what stands here meanwhile is no other view's results
  const slow = setTimeout(() => { if (KWIC.n === my && SRCH.run === run && main.isConnected && !$('.kwic', main)) main.innerHTML = '<div class="empty">השורות נטענות…</div>'; }, 400);
  const all = await srAllHits(3000);
  clearTimeout(slow);
  // (another order chosen meanwhile draws by itself, and this drawing may be the later to come)
  if (KWIC.n !== my || SRCH.run !== run || !main.isConnected) return;
  const rows = []; for (const x of all) for (const r of x.hits) { const f = x.f; const d = dateInfo(f); const plain = r.snip.replace(/<mark[^>]*>|<\/mark>/g, '\u0001').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'"); const parts = plain.split('\u0001'); if (parts.length < 3) continue; rows.push({ f, r, d, L: parts[0], K: parts[1], R: parts.slice(2).join(' ').replace(/\u0001/g, ''), W: parts.filter((_, i) => i % 2 === 1) }); }
  if (!rows.length) { main.innerHTML = SRCH.running || !SRCH.stat ? '' : '<div class="empty">לא נמצאו תוצאות</div>'; return; }
  // the lines stand in the order chosen over the results (the owner's rule, Dec 30 2026: one order in every view), or, for
  // this view alone, by the words before or after the ones found. The generations are one list here, not section by section
  const sort = S.kwicSort === 'left' || S.kwicSort === 'right' ? S.kwicSort : '', by = S.srchSort || 'rel';
  if (sort === 'left') rows.sort((a, b) => a.R.localeCompare(b.R, 'he'));
  else if (sort === 'right') { const back = x => x.L.split(' ').reverse().join(' '); rows.sort((a, b) => back(a).localeCompare(back(b), 'he')); }
  else if (by === 'date') { const at = new Map(rows.map(x => [x.f, chronoKey(x.f)])); rows.sort((a, b) => at.get(a.f) - at.get(b.f)); }
  const name = (SR_SORTS.find(([k]) => k === by) || SR_SORTS[0])[1];
  main.innerHTML = `<div class="row"><b>מיון:</b>${[['', name],['right','לפי ההקשר הקודם'],['left','לפי ההקשר הבא']].map(([k, t]) => `<button class="pbtn ${sort === k ? 'pri' : ''}" data-ks="${k}">${esc(t)}</button>`).join('')}</div><table class="kwic">${rows.slice(0, 3000).map(x => `<tr data-p="${esc(x.f.path)}" data-l="${x.r.i}" data-w="${esc(x.W.join('|'))}"><td class="kb">${esc(x.f.title)}${srLacks(x.r, true)}${x.d ? `<br><small class="dbadge">${esc(x.d.text)}</small>` : ''}</td><td class="kl">${esc(x.L.slice(-70))}</td><td class="kk">${esc(x.K)}</td><td class="kr">${esc(x.R.slice(0, 70))}</td></tr>`).join('')}</table>`;
  $$('[data-ks]', main).forEach(b => b.onclick = () => { S.kwicSort = b.dataset.ks; save(); void drawKwic(); });
  // a line opens as a result of the list does, its found words marked (never the whole paragraph painted)
  $$('.kwic tr', main).forEach(tr => tr.onclick = ev => srOpenLine(tr, ev));
}


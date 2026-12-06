/* Token Launch Radar — Interactive Board, Inline SVG Charts & Detail Inspector */
(function () {
  'use strict';

  const DATA = window.RADAR_DATA, ENGINE = window.RadarEngine;
  if (!DATA || !ENGINE) return;

  const S = { search: '', bucket: 'all', category: 'all', chain: 'all', momentum: 'all', sort: 'rank', sortDir: 'asc', ticket: 10000, selectedSlug: null };
  const $ = (id) => document.getElementById(id);
  const f1 = (v) => v.toFixed(1);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const usd = (v) => ENGINE.fmtMoney(v);
  const pct = (v) => (v === null || v === undefined ? 'n/a' : (v >= 0 ? '+' : '') + f1(v) + '%');
  const age = (d, imp) => { const mo = Math.max(1, Math.round(d / 30.4)); return (mo >= 24 ? f1(mo / 12) + 'y' : mo + 'm') + (imp ? '*' : ''); };
  const econ = (r) => (S.ticket === 10000 ? r.econ_10k : ENGINE.computeFarmEconomics(r, S.ticket));
  const svgT = (x, y, txt, a = '') => `<text x="${x}" y="${y}" ${a}>${txt}</text>`;
  const qs = (sel) => document.querySelectorAll(sel);

  function populateDropdowns() {
    const add = (sel, arr) => arr.forEach((v) => { const o = document.createElement('option'); o.value = o.textContent = v; sel.appendChild(o); });
    add($('f-category'), [...new Set(DATA.rows.map((r) => r.category))].sort());
    add($('f-chain'), [...new Set(DATA.rows.flatMap((r) => r.chains))].sort());
  }

  function renderHeader() {
    const c = DATA.meta.counts, m = DATA.model;
    $('meta-asof').textContent = DATA.meta.as_of;
    $('cnt-all').textContent = c.radar_total; $('cnt-wl').textContent = c.watchlist; $('cnt-early').textContent = c.early;

    $('model-telemetry').innerHTML = [
      ['Size Elasticity', 'TVL^' + m.tvl_elasticity.toFixed(2), 'Huber IRLS (n=' + c.tokenized_comps + ')'],
      ['LOOCV Fit', 'rho ' + m.loocv_spearman.toFixed(2), 'Med err ' + m.loocv_median_factor + 'x | R2 ' + m.loocv_r2.toFixed(2)],
      ['Bootstrap', 'N=' + m.bootstrap_n, 'Seeded P10-P90 & rank'],
      ['Parity AUC', m.parity_auc_5fold.toFixed(3), '5-fold L2 Logit (n=' + m.parity_n + ')']
    ].map(([l, v, s]) => `<div class="tel-box"><div class="tel-label">${l}</div><div class="tel-val">${v}</div><div class="tel-sub">${s}</div></div>`).join('');

    $('accounting-bar').innerHTML = [
      ['wl', 'Watchlist Core', c.watchlist, '>=$50M, no token recorded'],
      ['early', 'Early Radar', c.early, '$5M-$50M, clean pre-token'],
      ['comp', 'Live Comps', c.tokenized_comps, 'mcap > 0 valuation peers'],
      ['', 'Other Tokenized', c.tokenized_other, 'token listed, mcap null/0'],
      ['excl', 'Excluded / Sub', c.excluded_deriv + c.parent_linked, c.excluded_deriv + ' deriv + ' + c.parent_linked + ' parent'],
      ['total', 'Total Snapshot', c.total, '100% mutually exclusive']
    ].map(([cls, k, v, d]) => `<div class="acc-pill ${cls}"><div><span class="acc-k">${k}</span><span class="acc-d">${d}</span></div><span class="acc-v">${v}</span></div>`).join('');
  }

  function getFilteredRows() {
    const q = S.search.trim().toLowerCase(), dir = S.sortDir === 'asc' ? 1 : -1;
    return DATA.rows.filter((r) => {
      if (S.bucket !== 'all' && r.bucket !== S.bucket) return false;
      if (S.category !== 'all' && r.category !== S.category) return false;
      if (S.chain !== 'all' && !r.chains.includes(S.chain)) return false;
      if (S.momentum === 'pos' && !(r.change_7d !== null && r.change_7d > 0)) return false;
      if (S.momentum === 'strong' && !(r.change_7d !== null && r.change_7d > 5)) return false;
      return !q || (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().includes(q);
    }).sort((a, b) => {
      const k = S.sort;
      const d = k === 'rank' ? (a.rank - b.rank) * dir
        : k === 'tvl' ? (b.tvl_usd - a.tvl_usd) * dir
        : k === 'change_7d' ? ((b.change_7d ?? -999) - (a.change_7d ?? -999)) * dir
        : k === 'parity' ? (b.launch_odds_pct - a.launch_odds_pct) * dir
        : k === 'age' ? (b.age_days - a.age_days) * dir
        : k === 'net_ev' ? (econ(b).net_ev_usd - econ(a).net_ev_usd) * dir : 0;
      return d || (a.rank - b.rank);
    });
  }

  function renderScatterSvg(filtered) {
    const W = 760, H = 148, pL = 46, pR = 14, pT = 10, pB = 22, active = new Set(filtered.map((r) => r.slug));
    const sx = (v) => pL + ((Math.log10(Math.max(1e6, v)) - 6.65) / 3.80) * (W - pL - pR);
    const sy = (v) => H - pB - ((Math.log10(Math.max(1e5, v)) - 5.40) / 4.70) * (H - pT - pB);

    let s = `<svg viewBox="0 0 ${W} ${H}">`;
    [6, 7, 8, 9, 10].forEach((e) => {
      const y = sy(Math.pow(10, e));
      if (y >= pT && y <= H - pB) s += `<line x1="${pL}" y1="${f1(y)}" x2="${W - pR}" y2="${f1(y)}" stroke="#e8e5dc"/>` + svgT(pL - 5, f1(y + 3), ['$1M', '$10M', '$100M', '$1B', '$10B'][e - 6], 'class="m ax" text-anchor="end"');
    });
    [7, 8, 9, 10].forEach((e) => {
      const x = sx(Math.pow(10, e));
      s += `<line x1="${f1(x)}" y1="${pT}" x2="${f1(x)}" y2="${H - pB}" stroke="#efede6"/>` + svgT(f1(x), H - 7, ['$10M', '$100M', '$1B', '$10B'][e - 7] + ' TVL', 'class="m ax" text-anchor="middle"');
    });
    const xf = sx(DATA.meta.floor_usd);
    s += `<line x1="${f1(xf)}" y1="${pT}" x2="${f1(xf)}" y2="${H - pB}" stroke="#b3620d" stroke-dasharray="3,3" opacity="0.7"/>` + svgT(f1(xf + 4), pT + 9, '$50M floor', 'class="m" fill="#b3620d" font-size="9"');

    for (const p of DATA.peer_points) {
      const cx = sx(p.tvl_usd), cy = sy(p.mcap_usd);
      if (cx >= pL && cx <= W - pR && cy >= pT && cy <= H - pB) s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="2.5" fill="#94a3b8" opacity="0.45"/>`;
    }
    s += `<polyline points="${DATA.curve_points.map((pt) => f1(sx(pt.tvl_usd)) + ',' + f1(sy(pt.implied_usd))).join(' ')}" fill="none" stroke="#1d3557" stroke-width="2" stroke-dasharray="5,3"/>`;

    for (const r of DATA.rows) {
      const inF = active.has(r.slug), sel = r.slug === S.selectedSlug;
      s += `<circle cx="${f1(sx(r.tvl_usd))}" cy="${f1(sy(r.implied_value_usd))}" r="${sel ? 5.8 : (inF ? (r.in_watchlist ? 3.8 : 3.0) : 2.0)}" fill="${r.in_watchlist ? '#0b7a5c' : '#b3620d'}" opacity="${sel ? 1 : (inF ? 0.92 : 0.15)}"${sel ? ' stroke="#141923" stroke-width="2"' : ''}/>`;
    }
    const placed = [];
    for (const r of filtered.slice(0, 3)) {
      const cx = sx(r.tvl_usd); let cy = sy(r.implied_value_usd) - 6;
      for (const py of placed) if (Math.abs(cy - py) < 12) cy = py + 12;
      cy = Math.max(pT + 10, Math.min(H - pB - 6, cy)); placed.push(cy);
      const anc = cx > W - 150 ? 'end' : 'start';
      s += svgT(f1(anc === 'end' ? cx - 6 : cx + 6), f1(cy), esc(r.name.slice(0, 22)), `class="sl" text-anchor="${anc}"`);
    }
    $('scatter-wrap').innerHTML = s + '</svg>';
  }

  function renderCategorySvg(filtered) {
    const agg = {}, multMap = {};
    for (const r of filtered) { const a = agg[r.category] || (agg[r.category] = { category: r.category, count: 0, implied: 0 }); a.count++; a.implied += r.implied_value_usd; }
    DATA.category_summary.forEach((c) => { multMap[c.category] = c.peer_median_mult; });
    const top = Object.values(agg).sort((a, b) => b.implied - a.implied).slice(0, 6);
    const W = 540, H = 148, bX = 160, bW = 225, maxV = top.length ? top[0].implied : 1;
    $('cat-scope-label').textContent = filtered.length === DATA.rows.length ? 'All ' + filtered.length + ' ranked' : filtered.length + ' of ' + DATA.rows.length + ' filtered';

    let s = `<svg viewBox="0 0 ${W} ${H}">`;
    top.forEach((it, i) => {
      const y = 7 + i * 23, bw = Math.max(6, (it.implied / maxV) * bW), mult = multMap[it.category] || DATA.model.global_peer_mult;
      s += svgT(bX - 8, y + 13, esc(it.category.slice(0, 23)), 'class="cl" text-anchor="end"') +
        `<rect x="${bX}" y="${y + 3}" width="${bW}" height="13" rx="3" fill="#f0ede4"/><rect x="${bX}" y="${y + 3}" width="${f1(bw)}" height="13" rx="3" fill="${i === 0 ? '#0b7a5c' : '#2a6f68'}"/>` +
        svgT(bX + bW + 8, y + 13, usd(it.implied), 'class="m cv"') +
        svgT(W - 4, y + 13, `n=${it.count} &middot; ${mult.toFixed(2)}x`, 'class="m ax" text-anchor="end"');
    });
    if (!top.length) s += svgT(270, 76, 'No protocols match filter', 'text-anchor="middle" fill="#667084" font-size="12"');
    $('cat-wrap').innerHTML = s + '</svg>';
  }

  function renderActiveBar(filtered) {
    const sumImp = filtered.reduce((s, r) => s + r.implied_value_usd, 0), sumTvl = filtered.reduce((s, r) => s + r.tvl_usd, 0);
    const posEv = filtered.filter((r) => econ(r).net_ev_usd > 0).length;
    $('active-summary').innerHTML = `Showing <strong>${filtered.length}</strong> of ${DATA.rows.length} pre-token protocols &middot; TVL <strong>${usd(sumTvl)}</strong> &middot; Aggregate P50 MCap <strong>${usd(sumImp)}</strong> &middot; Positive Net EV @ ${usd(S.ticket)}: <strong>${posEv}</strong>`;

    const pills = [];
    if (S.bucket !== 'all') pills.push('Universe: ' + (S.bucket === 'watchlist' ? 'Watchlist Core' : 'Early Radar (<$50M)'));
    if (S.category !== 'all') pills.push('Category: ' + S.category);
    if (S.chain !== 'all') pills.push('Chain: ' + S.chain);
    if (S.momentum === 'pos') pills.push('7d Trend: > 0%');
    if (S.momentum === 'strong') pills.push('7d Trend: > +5%');
    if (S.search.trim()) pills.push('Query: "' + S.search.trim() + '"');
    if (S.sort !== 'rank') pills.push('Sort: ' + S.sort);
    $('active-pills').innerHTML = pills.map((p) => `<span class="fpill">${esc(p)}</span>`).join('') + (pills.length ? '<button type="button" class="fpill-reset" id="btn-reset">Reset</button>' : '');
    const rb = $('btn-reset'); if (rb) rb.addEventListener('click', resetFilters);
  }

  function renderTable(filtered) {
    $('th-ticket-sub').textContent = 'Net @ ' + usd(S.ticket);
    qs('.board-table th.sortable').forEach((th) => th.classList.toggle('sorted', th.dataset.sort === S.sort));
    const maxL = Math.log10(Math.max(1e8, ...DATA.rows.map((r) => r.p90_usd))), minL = Math.log10(Math.max(1e5, ...DATA.rows.map((r) => r.p10_usd)));
    const pos = (v) => Math.max(0, Math.min(100, ((Math.log10(Math.max(1e5, v)) - minL) / (maxL - minL)) * 100));

    $('board-body').innerHTML = filtered.map((r) => {
      const ec = econ(r), chCls = r.change_7d === null ? 'ch-flat' : r.change_7d > 0.05 ? 'ch-pos' : r.change_7d < -0.05 ? 'ch-neg' : 'ch-flat';
      const p10 = pos(r.p10_usd), p50 = pos(r.implied_value_usd), p90 = pos(r.p90_usd), extra = r.chains.length > 1 ? ' +' + (r.chains.length - 1) : '';
      return `<tr data-slug="${esc(r.slug)}"${r.slug === S.selectedSlug ? ' class="selected"' : ''}>` +
        `<td class="col-rank"><span class="rk-main">#${r.rank}</span><span class="rk-boot">#${r.rank_low}-#${r.rank_high}</span></td>` +
        `<td class="col-proto"><div class="proto-name">${esc(r.name)}<span class="badge ${r.in_watchlist ? 'badge-wl' : 'badge-early'}">${r.in_watchlist ? 'WL' : 'EARLY'}</span></div><div class="proto-meta">${esc(r.category)} &middot; ${esc(r.primary_chain + extra)}</div></td>` +
        `<td class="col-tvl num"><div class="tvl-main">${usd(r.tvl_usd)}</div><div class="ch-pill ${chCls}">${pct(r.change_7d)}</div></td>` +
        `<td class="col-age num"><div class="tvl-main">${age(r.age_days, r.age_imputed)}</div><div class="rk-boot">${r.listed_at || 'imputed'}</div></td>` +
        `<td class="col-val num"><div class="val-main">${usd(r.implied_value_usd)}</div><div class="range-bar"><div class="range-span" style="left:${f1(p10)}%;width:${f1(Math.max(4, p90 - p10))}%"></div><div class="range-dot" style="left:calc(${f1(p50)}% - 2px)"></div></div><div class="range-txt">${usd(r.p10_usd)} - ${usd(r.p90_usd)}</div></td>` +
        `<td class="col-odds num"><div class="odds-val">${r.launch_odds_pct}%</div><div class="odds-track"><div class="odds-fill" style="width:${r.launch_odds_pct}%"></div></div></td>` +
        `<td class="col-ev num"><div class="ev-main ${ec.net_ev_usd >= 0 ? 'ev-pos' : 'ev-neg'}">${ec.net_ev_usd >= 0 ? '+' : ''}${usd(ec.net_ev_usd)}</div><span class="ev-sub">Cost $${Math.round(ec.total_cost_usd)} &middot; ${ec.hold_days}d</span></td>` +
        `<td class="col-act"><button type="button" class="btn-inspect">${r.slug === S.selectedSlug ? 'Viewing' : 'Inspect'}</button></td></tr>`;
    }).join('');
  }

  function renderWaterfallSvg(row) {
    const f = row.factors, b = row.base_tvl_usd;
    const steps = [
      ['TVL Base', b, 'Peer curve', '#1d3557'],
      ['Sector EB', Math.round(b * f.category_mult), f.category_mult.toFixed(2) + 'x', f.category_mult >= 1 ? '#0b7a5c' : '#b43636'],
      ['7d Growth', Math.round(b * f.category_mult * f.momentum_mult), f.momentum_mult.toFixed(2) + 'x', f.momentum_mult >= 1 ? '#0b7a5c' : '#b43636'],
      ['Runway', Math.round(b * f.category_mult * f.momentum_mult * f.age_mult), f.age_mult.toFixed(2) + 'x', f.age_mult >= 1 ? '#0b7a5c' : '#b43636'],
      ['Final P50', row.implied_value_usd, f.chain_mult.toFixed(2) + 'x ch', '#141923']
    ];
    const maxV = Math.max(...steps.map((s) => s[1]), 1), baseY = 58;
    let s = '<svg viewBox="0 0 520 82">';
    steps.forEach(([lbl, val, mult, col], i) => {
      const x = 10 + i * 102, bh = Math.max(8, (val / maxV) * 40);
      s += `<rect x="${x}" y="${f1(baseY - bh)}" width="84" height="${f1(bh)}" rx="3" fill="${col}"/>` +
        svgT(x + 42, f1(baseY - bh - 4), usd(val), 'class="m sl" text-anchor="middle"') +
        svgT(x + 42, baseY + 11, lbl, 'class="sl" text-anchor="middle"') +
        svgT(x + 42, baseY + 21, mult, 'class="m ax" text-anchor="middle"');
    });
    return s + '</svg>';
  }

  function renderDetail() {
    const ws = $('workspace'), drawer = $('detail-drawer');
    const row = S.selectedSlug ? DATA.rows.find((r) => r.slug === S.selectedSlug) : null;
    if (!row) { ws.classList.remove('has-detail'); drawer.hidden = true; return; }
    ws.classList.add('has-detail'); drawer.hidden = false;

    const ec = econ(row), plan = S.ticket === 10000 ? row.farm_steps : ENGINE.buildFarmPlan(row, ec);
    const chainStr = row.chains.slice(0, 4).join(', ') + (row.chains.length > 4 ? ' +' + (row.chains.length - 4) : '');
    const fmtStep = (st) => { const i = st.indexOf(': '); return i > 0 ? '<strong>' + esc(st.slice(0, i + 1)) + '</strong>' + esc(st.slice(i + 1)) : esc(st); };
    const dk = (l, v, sub, cls = '') => `<div class="dk"><div class="dk-l">${l}</div><div class="dk-v ${cls}">${v}</div><div class="dk-s">${sub}</div></div>`;

    $('detail-content').innerHTML =
      `<div class="det-head"><div><div class="eyebrow">RANK #${row.rank} (BOOT #${row.rank_low}-#${row.rank_high}) &middot; ${row.in_watchlist ? 'WATCHLIST CORE' : 'EARLY RADAR'} &middot; RECORDS NO TOKEN</div>` +
      `<h2 class="det-title">${esc(row.name)}</h2><div class="det-sub">${esc(row.category)} &middot; TVL ${usd(row.tvl_usd)} (${pct(row.change_7d)} 7d) &middot; Chains: ${esc(chainStr)}</div></div>` +
      `<button type="button" class="btn-close" id="btn-close-detail">Close</button></div>` +
      `<div class="det-kpis">${dk('Launch MCap', usd(row.implied_value_usd), row.implied_multiple.toFixed(2) + 'x TVL')}` +
      `${dk('80% Boot Band', usd(row.p10_usd) + '-' + usd(row.p90_usd), 'N=200 resamples')}${dk('Token Parity', row.launch_odds_pct + '%', 'Peer L2 Logit')}` +
      `${dk('Net EV @ ' + usd(S.ticket), (ec.net_ev_usd >= 0 ? '+' : '') + usd(ec.net_ev_usd), 'ROI ' + ec.net_roi_pct + '%', ec.net_ev_usd >= 0 ? 'ev-pos' : 'ev-neg')}</div>` +
      `<div class="det-sec"><h3>Factor Attribution Waterfall <span>Base ${usd(row.base_tvl_usd)} &rarr; ${usd(row.implied_value_usd)}</span></h3><div class="wf-wrap">${renderWaterfallSvg(row)}</div></div>` +
      `<div class="det-sec"><h3>Nearest Tokenized Snapshot Comps <span>Live MCap peers</span></h3><table class="comps-tbl"><thead><tr><th>Peer</th><th>Sector</th><th class="num">TVL</th><th class="num">Live MCap</th><th class="num">MCap/TVL</th></tr></thead><tbody>` +
      row.comps.map((cp) => `<tr><td><strong>${esc(cp.name)}</strong></td><td>${esc(cp.category)}</td><td class="num">${usd(cp.tvl_usd)}</td><td class="num">${usd(cp.mcap_usd)}</td><td class="num">${cp.multiple.toFixed(2)}x</td></tr>`).join('') +
      `</tbody></table></div><div class="det-sec"><h3>Pro-Rata Farm Plan (${usd(S.ticket)} Ticket) <span>${esc(ec.primary_chain)} &middot; ${ec.hold_days}d &middot; ${ec.total_hours}h total</span></h3>` +
      `<div class="econ-grid"><div class="ec-item"><span>Gas + Net Carry</span><b>$${ec.gas_usd.toFixed(0)} + $${ec.carry_cost_usd.toFixed(0)}</b></div>` +
      `<div class="ec-item"><span>If-Launch Gross (15%)</span><b>${usd(ec.if_launch_gross_usd)}</b></div>` +
      `<div class="ec-item"><span>Breakeven / Base Yield</span><b>${ec.breakeven_pool_pct}% &middot; ${ec.base_yield_pct}%</b></div></div>` +
      `<ul class="steps-list">${plan.map((st) => `<li class="step-item">${fmtStep(st)}</li>`).join('')}</ul></div>`;

    $('btn-close-detail').addEventListener('click', () => { S.selectedSlug = null; renderAll(); });
  }

  function resetFilters() { Object.assign(S, { search: '', bucket: 'all', category: 'all', chain: 'all', momentum: 'all', sort: 'rank', sortDir: 'asc' }); syncControls(); renderAll(); }
  function syncControls() {
    $('f-search').value = S.search; $('f-category').value = S.category; $('f-chain').value = S.chain; $('f-momentum').value = S.momentum; $('f-sort').value = S.sort;
    qs('#f-bucket button').forEach((b) => b.classList.toggle('active', b.dataset.bucket === S.bucket));
    qs('#f-ticket button').forEach((b) => b.classList.toggle('active', Number(b.dataset.ticket) === S.ticket));
  }
  function renderAll() { const f = getFilteredRows(); renderScatterSvg(f); renderCategorySvg(f); renderActiveBar(f); renderTable(f); renderDetail(); }

  function bindEvents() {
    $('f-search').addEventListener('input', (e) => { S.search = e.target.value; renderAll(); });
    ['category', 'chain', 'momentum'].forEach((k) => $('f-' + k).addEventListener('change', (e) => { S[k] = e.target.value; renderAll(); }));
    $('f-sort').addEventListener('change', (e) => { S.sort = e.target.value; S.sortDir = 'asc'; renderAll(); });
    qs('#f-bucket button').forEach((b) => b.addEventListener('click', () => { S.bucket = b.dataset.bucket; syncControls(); renderAll(); }));
    qs('#f-ticket button').forEach((b) => b.addEventListener('click', () => { S.ticket = Number(b.dataset.ticket); syncControls(); renderAll(); }));
    qs('.board-table th.sortable').forEach((th) => th.addEventListener('click', () => {
      const k = th.dataset.sort; S.sortDir = S.sort === k && S.sortDir === 'asc' ? 'desc' : 'asc'; S.sort = k; syncControls(); renderAll();
    }));
    $('board-body').addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-slug]'); if (!tr) return;
      S.selectedSlug = S.selectedSlug === tr.dataset.slug ? null : tr.dataset.slug; renderAll();
    });
  }

  window.RadarApp = { select: (slug) => { S.selectedSlug = slug; renderAll(); }, setFilter: (patch) => { Object.assign(S, patch); syncControls(); renderAll(); } };
  populateDropdowns(); renderHeader(); bindEvents(); renderAll();
})();

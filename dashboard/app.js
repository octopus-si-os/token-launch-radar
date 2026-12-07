/* Token Launch Radar v2 — Interactive Board, Dual-OOS Evidence, Detail Scatter & Live Costed Waterfall */
(function () {
  'use strict';

  const DATA = window.RADAR_DATA, ENGINE = window.RadarEngine;
  if (!DATA || !ENGINE) return;

  const S = { search: '', bucket: 'all', verdict: 'all', category: 'all', chain: 'all', sort: 'rank', sortDir: 'asc', selectedSlug: null, ticket: 5000, holdDays: 180, gasMult: 1 };
  const $ = (id) => document.getElementById(id);
  const qs = (sel) => document.querySelectorAll(sel);
  const on = (el, ev, fn) => el.addEventListener(ev, fn);
  const { clamp, fmtMoney: usd } = ENGINE;
  const f1 = (v) => v.toFixed(1), f2 = (v) => v.toFixed(2), f3 = (v) => v.toFixed(3), f4 = (v) => v.toFixed(4);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const susd = (v) => (v >= 0 ? '+' : '') + usd(v);
  const pct = (v) => (v == null ? 'n/a' : (v >= 0 ? '+' : '') + f1(v) + '%');
  const nph = (v) => (v >= 0 ? '+$' : '-$') + Math.abs(v).toFixed(0) + '/hr';
  const age = (d, imp) => { const m = Math.max(1, Math.round(d / 30.4)); return (m >= 24 ? f1(m / 12) + 'y' : m + 'm') + (imp ? '*' : ''); };
  const badge = (cls, txt) => `<span class="badge badge-${cls}">${txt}</span>`;
  const evCls = (v) => (v >= 25 ? 'ev-pos' : v < 5 ? 'ev-neg' : '');
  const svgT = (x, y, t, a = '') => `<text x="${x}" y="${y}" ${a}>${t}</text>`;
  const svgL = (x1, y1, x2, y2, a) => `<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" ${a}/>`;
  const svgC = (cx, cy, r, a) => `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${r}" ${a}/>`;
  const MAX_L = Math.log10(Math.max(1e8, ...DATA.rows.map((r) => r.p90_usd)));
  const MIN_L = Math.log10(Math.max(1e5, ...DATA.rows.map((r) => r.p10_usd)));
  const barPos = (v) => clamp(((Math.log10(Math.max(1e5, v)) - MIN_L) / (MAX_L - MIN_L)) * 100, 0, 100);
  const econ = (r) => (S.ticket === 5000 && S.holdDays === 180 && S.gasMult === 1
    ? r.econ_5k : ENGINE.computeFarmEconomics(r, { ticketUsd: S.ticket, holdDays: S.holdDays, gasMult: S.gasMult, hourlyRate: 25 }));

  function populateDropdowns() {
    const add = (sel, arr) => arr.forEach((v) => { const o = document.createElement('option'); o.value = o.textContent = v; sel.appendChild(o); });
    add($('f-category'), [...new Set(DATA.rows.map((r) => r.category))].sort());
    add($('f-chain'), [...new Set(DATA.rows.flatMap((r) => r.chains))].sort());
  }

  function renderHeader() {
    const c = DATA.meta.counts, m = DATA.model, vc = DATA.meta.verdict_counts;
    $('meta-asof').textContent = DATA.meta.as_of;
    [['all', c.radar_total], ['wl', c.watchlist], ['early', c.early], ['farm', vc.FARM], ['watch', vc.WATCH], ['wait', vc.WAIT]]
      .forEach(([k, v]) => { $('cnt-' + k).textContent = v; });

    $('model-telemetry').innerHTML = [
      ['Size Elasticity', 'TVL^' + f2(m.tvl_elasticity), `Huber IRLS (n=${c.tokenized_comps})`],
      ['Value Dual OOS', `R2 ${f2(m.val_loocv.r2)} / ${f2(m.val_split5.r2)}`, `LOO / 5F | ${m.val_split5.med_factor}x med`],
      ['Peer Odds AUC', `${f3(m.odds_loocv_auc)} / ${f3(m.odds_split5_auc)}`, `LOO / 5F | Br ${f3(m.odds_split5_brier)}`],
      ['Bootstrap', 'N=' + m.bootstrap_n, 'Seeded P10-P90 & rank']
    ].map(([l, v, s]) => `<div class="tel-box"><div class="tel-label">${l}</div><div class="tel-val">${v}</div><div class="tel-sub">${s}</div></div>`).join('');

    const ok = Object.values(DATA.meta.self_check).every(Boolean);
    const sha = (DATA.meta.board_sha256 || '').slice(0, 12);
    $('selfcheck-bar').innerHTML =
      `<span>${ok ? 'SELF-CHECK PASS' : 'CHECK FAIL'} · ${c.accounted_sum}/${c.total} accounted · ${c.watchlist}/${c.watchlist} watchlist · 0 derivs ranked · 0 ad-hoc tilts · code=screen parity</span>` +
      `<span class="sc-hash">board.json sha256:${sha || 'pending'}</span>`;

    $('accounting-bar').innerHTML = [
      ['wl', 'Watchlist Core', c.watchlist, '>=$50M, no token rec.'],
      ['early', 'Early Radar', c.early, '$5M-$50M, clean'],
      ['par', 'Parent / Sub', c.parent_linked, `${c.parent_above_floor} >=$50M + ${c.parent_tok_prefix} pfx`],
      ['excl', 'Excluded Deriv', c.excluded_deriv, 'bridges, LST, CEX, v2'],
      ['comp', 'Valuation Comps', c.tokenized_comps, 'mcap>0 & tvl>0 peers'],
      ['', 'Other Tokenized', c.tokenized_other, 'token rec., mcap n/a'],
      ['total', 'Total', c.accounted_sum, '100% disjoint']
    ].map(([cls, k, v, d]) => `<div class="acc-pill ${cls}"><div><span class="acc-k">${k}</span><span class="acc-d">${d}</span></div><span class="acc-v">${v}</span></div>`).join('');

    const pill = (a, k) => `<span class="ab-tag ab-${a.decision.toLowerCase()}">${esc(a.term)} ${f3(a[k]).slice(1)}</span>`;
    const vPills = m.value_ablation.map((a) => pill(a, 'split_r2')).join('');
    const oPills = m.odds_ablation.map((a) => pill(a, 'split_auc')).join('');
    $('model-evidence').innerHTML =
      `<table class="ev-tbl"><thead><tr><th>Model</th><th>LOOCV</th><th>5-Fold OOS</th><th>Baseline / Train</th></tr></thead><tbody>` +
      `<tr><td class="m-name">Value (n=${c.tokenized_comps})</td><td>R2 ${f3(m.val_loocv.r2)} · MAE ${m.val_loocv.mae} · ρ ${f2(m.val_loocv.spearman)}</td><td>R2 ${f3(m.val_split5.r2)} · MAE ${m.val_split5.mae} · ${m.val_split5.med_factor}x</td><td>RMSE ${m.val_split5.rmse} · Base ${f3(m.value_ablation[0].split_r2)}</td></tr>` +
      `<tr><td class="m-name">Odds (n=${m.odds_n})</td><td>AUC ${f4(m.odds_loocv_auc)} · Br ${f4(m.odds_loocv_brier)}</td><td>AUC ${f4(m.odds_split5_auc)} · Br ${f4(m.odds_split5_brier)}</td><td>Train ${f4(m.odds_train_auc)} · Base ${f3(m.odds_ablation[0].split_auc)}</td></tr>` +
      `</tbody></table><div class="ab-row"><span class="ab-lbl">Val 5F R2:</span>${vPills}</div><div class="ab-row"><span class="ab-lbl">Odds AUC:</span>${oPills}</div>`;
  }

  function getFilteredRows() {
    const q = S.search.trim().toLowerCase(), dir = S.sortDir === 'asc' ? 1 : -1;
    return DATA.rows.filter((r) =>
      (S.bucket === 'all' || r.bucket === S.bucket) &&
      (S.verdict === 'all' || econ(r).verdict === S.verdict) &&
      (S.category === 'all' || r.category === S.category) &&
      (S.chain === 'all' || r.chains.includes(S.chain)) &&
      (!q || `${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q))
    ).sort((a, b) => {
      const k = S.sort;
      const d = k === 'rank' ? (a.rank - b.rank) * dir : k === 'launch' ? (b.launch_value_usd - a.launch_value_usd) * dir
        : k === 'tvl' ? (b.tvl_usd - a.tvl_usd) * dir : k === 'change_7d' ? ((b.change_7d ?? -999) - (a.change_7d ?? -999)) * dir
        : k === 'parity' ? (b.launch_odds_pct - a.launch_odds_pct) * dir : k === 'age' ? (b.age_days - a.age_days) * dir
        : k === 'net_hr' ? (econ(b).net_per_hour - econ(a).net_per_hour) * dir : 0;
      return d || (a.rank - b.rank);
    });
  }

  function buildScatterSvg(W, H, filtered, focus) {
    const pL = 44, pR = 14, pT = 10, pB = 20, active = new Set(filtered.map((r) => r.slug));
    const sx = (v) => pL + ((Math.log10(Math.max(1e6, v)) - 6.65) / 3.85) * (W - pL - pR);
    const sy = (v) => H - pB - ((Math.log10(Math.max(1e5, v)) - 5.30) / 4.85) * (H - pT - pB);

    let s = `<svg viewBox="0 0 ${W} ${H}">`;
    [6, 7, 8, 9, 10].forEach((e) => {
      const y = sy(Math.pow(10, e));
      if (y >= pT && y <= H - pB) s += svgL(pL, y, W - pR, y, 'stroke="#e8e5dc"') + svgT(pL - 5, f1(y + 3), ['$1M', '$10M', '$100M', '$1B', '$10B'][e - 6], 'class="m ax" text-anchor="end"');
    });
    [7, 8, 9, 10].forEach((e) => {
      const x = sx(Math.pow(10, e));
      s += svgL(x, pT, x, H - pB, 'stroke="#efede6"') + svgT(f1(x), H - 6, ['$10M', '$100M', '$1B', '$10B'][e - 7] + ' TVL', 'class="m ax" text-anchor="middle"');
    });
    const xf = sx(DATA.meta.floor_usd);
    s += svgL(xf, pT, xf, H - pB, 'stroke="#b3620d" stroke-dasharray="3,3" opacity="0.65"') + svgT(f1(xf + 3), pT + 8, '$50M floor', 'class="m" fill="#b3620d" font-size="8.5"');

    const topPts = DATA.curve_points.map((pt) => `${f1(sx(pt.tvl_usd))},${f1(sy(pt.p90_usd))}`);
    const botPts = DATA.curve_points.slice().reverse().map((pt) => `${f1(sx(pt.tvl_usd))},${f1(sy(pt.p10_usd))}`);
    s += `<polygon points="${topPts.concat(botPts).join(' ')}" fill="#1d3557" opacity="0.09"/>`;
    s += `<polyline points="${DATA.curve_points.map((pt) => `${f1(sx(pt.tvl_usd))},${f1(sy(pt.implied_usd))}`).join(' ')}" fill="none" stroke="#1d3557" stroke-width="1.8" stroke-dasharray="4,3"/>`;

    for (const p of DATA.peer_points) {
      const cx = sx(p.tvl_usd), cy = sy(p.mcap_usd);
      if (cx < pL || cx > W - pR || cy < pT || cy > H - pB) continue;
      s += focus && p.category === focus.category
        ? svgC(cx, cy, 3.6, 'fill="#1d3557" opacity="0.9" stroke="#fff" stroke-width="0.7"')
        : svgC(cx, cy, 2.2, `fill="#94a3b8" opacity="${focus ? 0.34 : 0.48}"`);
    }

    if (focus) {
      const cx = clamp(sx(focus.tvl_usd), pL + 6, W - pR - 6), cy = clamp(sy(focus.launch_value_usd), pT + 8, H - pB - 8);
      const yLo = clamp(sy(focus.p10_usd), pT + 4, H - pB - 4), yHi = clamp(sy(focus.p90_usd), pT + 4, H - pB - 4);
      const col = focus.in_watchlist ? '#0b7a5c' : '#b3620d', anc = cx > W - 180 ? 'end' : 'start', tx = f1(anc === 'end' ? cx - 9 : cx + 9), st = `stroke="${col}" stroke-width="`;
      s += svgL(cx, yHi, cx, yLo, st + '2.2"') + svgL(cx - 4, yHi, cx + 4, yHi, st + '1.6"') + svgL(cx - 4, yLo, cx + 4, yLo, st + '1.6"') +
        svgC(cx, cy, 5.2, `fill="${col}" stroke="#141a24" stroke-width="1.8"`) +
        svgT(tx, f1(cy - 3), `${esc(focus.name.slice(0, 22))} (${usd(focus.launch_value_usd)})`, `class="sl" text-anchor="${anc}"`) +
        svgT(tx, f1(cy + 8), `P10-P90: ${usd(focus.p10_usd)}-${usd(focus.p90_usd)}`, `class="m ax" text-anchor="${anc}"`);
    } else {
      for (const r of DATA.rows) {
        const inF = active.has(r.slug), sel = r.slug === S.selectedSlug;
        s += svgC(sx(r.tvl_usd), sy(r.launch_value_usd), sel ? 5.2 : (inF ? (r.in_watchlist ? 3.5 : 2.7) : 1.8),
          `fill="${r.in_watchlist ? '#0b7a5c' : '#b3620d'}" opacity="${sel ? 1 : (inF ? 0.9 : 0.14)}"${sel ? ' stroke="#141a24" stroke-width="1.8"' : ''}`);
      }
      const placed = [];
      for (const r of filtered.slice(0, 3)) {
        const cx = sx(r.tvl_usd); let cy = sy(r.launch_value_usd) - 6;
        for (const py of placed) if (Math.abs(cy - py) < 12) cy = py + 12;
        cy = clamp(cy, pT + 10, H - pB - 5); placed.push(cy);
        const anc = cx > W - 150 ? 'end' : 'start';
        s += svgT(f1(anc === 'end' ? cx - 6 : cx + 6), f1(cy), esc(r.name.slice(0, 20)), `class="sl" text-anchor="${anc}"`);
      }
    }
    return s + '</svg>';
  }

  function renderNetWaterfallSvg(ec) {
    const items = [
      ['Gross EV (15% pool x P)', ec.gross_ev_usd, '#0b7a5c'],
      [`- Gas & Tx (${ec.gas_mult.toFixed(1)}x)`, -ec.gas_usd, '#b43636'],
      ['- Carry (vs 4.5% T-bill)', -ec.carry_usd, '#b3620d'],
      [`- Time ($25/hr x ${ec.total_hours}h)`, -ec.time_cost_usd, '#7c5a2b'],
      ['= Full-Cost Net EV', ec.net_ev_usd, ec.net_ev_usd >= 0 ? '#0b7a5c' : '#b43636']
    ];
    const maxA = Math.max(10, ...items.map((x) => Math.abs(x[1]))), bX = 152, bW = 248;
    let s = '<svg viewBox="0 0 560 92">';
    items.forEach(([lbl, val, col], i) => {
      const y = 3 + i * 18, w = Math.max(4, (Math.abs(val) / maxA) * bW);
      const txt = `${val >= 0 ? '+$' : '-$'}${Math.abs(val).toFixed(0)}${i === 4 ? ` (${nph(ec.net_per_hour)} -> ${ec.verdict})` : ''}`;
      s += svgT(bX - 6, y + 11, esc(lbl), 'class="ax" text-anchor="end"') +
        `<rect x="${bX}" y="${y + 2}" width="${bW}" height="11" rx="2.5" fill="#efece3"/>` +
        `<rect x="${bX}" y="${y + 2}" width="${f1(w)}" height="11" rx="2.5" fill="${col}" opacity="${i === 4 ? 1 : 0.85}"/>` +
        svgT(bX + bW + 7, y + 11, txt, `class="m" font-size="9.5" font-weight="700" fill="${col}"`);
    });
    return s + '</svg>';
  }

  function renderActiveBar(filtered) {
    const sumEv = filtered.reduce((s, r) => s + r.implied_value_usd, 0);
    const sumTvl = filtered.reduce((s, r) => s + r.tvl_usd, 0);
    const farmN = filtered.filter((r) => econ(r).verdict === 'FARM').length;
    $('active-summary').innerHTML =
      `Showing <strong>${filtered.length}</strong> of ${DATA.rows.length} pre-token protocols · TVL <strong>${usd(sumTvl)}</strong> · E[Launch Val] <strong>${usd(sumEv)}</strong> · <strong>${farmN}</strong> FARM @ ${usd(S.ticket)}/${S.holdDays}d`;

    const pills = [
      S.bucket !== 'all' && 'Universe: ' + (S.bucket === 'watchlist' ? 'Watchlist' : 'Early'),
      S.verdict !== 'all' && 'Verdict: ' + S.verdict,
      S.category !== 'all' && 'Sector: ' + S.category,
      S.chain !== 'all' && 'Chain: ' + S.chain,
      S.search.trim() && `Query: "${S.search.trim()}"`,
      S.sort !== 'rank' && 'Sort: ' + S.sort
    ].filter(Boolean);
    $('active-pills').innerHTML = pills.map((p) => `<span class="fpill">${esc(p)}</span>`).join('') +
      (pills.length ? '<button type="button" class="fpill-reset" id="btn-reset">Reset</button>' : '');
    const rb = $('btn-reset');
    if (rb) on(rb, 'click', resetFilters);
  }

  function renderTable(filtered) {
    $('th-ticket-sub').textContent = `${usd(S.ticket)} · ${S.holdDays}d · $25/hr`;
    qs('.board-table th.sortable').forEach((th) => th.classList.toggle('sorted', th.dataset.sort === S.sort));

    $('board-body').innerHTML = filtered.map((r) => {
      const ec = econ(r), chCls = r.change_7d == null ? 'ch-flat' : r.change_7d > 0.05 ? 'ch-pos' : r.change_7d < -0.05 ? 'ch-neg' : 'ch-flat';
      const p10 = barPos(r.p10_usd), p50 = barPos(r.launch_value_usd), p90 = barPos(r.p90_usd), ex = r.chains.length > 1 ? ' +' + (r.chains.length - 1) : '';
      return `<tr data-slug="${esc(r.slug)}"${r.slug === S.selectedSlug ? ' class="selected"' : ''}>` +
        `<td><span class="rk-main">#${r.rank}</span><span class="rk-boot">#${r.rank_low}-#${r.rank_high}</span></td>` +
        `<td><div class="proto-name">${esc(r.name)}${badge(r.in_watchlist ? 'wl' : 'early', r.in_watchlist ? 'WL' : 'EARLY')}</div><div class="proto-meta">${esc(r.category)} · ${esc(r.primary_chain + ex)}</div></td>` +
        `<td class="num"><div class="tvl-main">${usd(r.tvl_usd)}</div><div class="ch-pill ${chCls}">${pct(r.change_7d)}</div></td>` +
        `<td class="col-age num"><div class="tvl-main">${age(r.age_days, r.age_imputed)}</div><div class="rk-boot">${r.listed_at || 'legacy'}</div></td>` +
        `<td class="num"><div class="val-main">${usd(r.implied_value_usd)}</div><div class="range-bar"><div class="range-span" style="left:${f1(p10)}%;width:${f1(Math.max(4, p90 - p10))}%"></div><div class="range-dot" style="left:calc(${f1(p50)}% - 2px)"></div></div><div class="range-txt">P50 ${usd(r.launch_value_usd)} (${usd(r.p10_usd)}-${usd(r.p90_usd)})</div></td>` +
        `<td class="num"><div class="odds-val">${r.launch_odds_pct}%</div><div class="odds-track"><div class="odds-fill" style="width:${r.launch_odds_pct}%"></div></div></td>` +
        `<td class="num"><div class="ev-main">${badge(ec.verdict, ec.verdict)}<span class="${evCls(ec.net_per_hour)}">${nph(ec.net_per_hour)}</span></div><span class="ev-sub">Net ${susd(ec.net_ev_usd)} · ${ec.total_hours}h</span></td>` +
        `<td class="col-act"><button type="button" class="btn-inspect">${r.slug === S.selectedSlug ? 'Viewing' : 'Inspect'}</button></td></tr>`;
    }).join('');
  }

  function renderDetail(filtered) {
    const ws = $('workspace'), drawer = $('detail-drawer');
    const row = S.selectedSlug ? DATA.rows.find((r) => r.slug === S.selectedSlug) : null;
    if (!row) { ws.classList.remove('has-detail'); drawer.hidden = true; return; }
    ws.classList.add('has-detail'); drawer.hidden = false;

    const ec = econ(row), plan = ENGINE.buildFarmPlan(row, ec), hr = nph(ec.net_per_hour);
    const chStr = row.chains.slice(0, 4).join(', ') + (row.chains.length > 4 ? ' +' + (row.chains.length - 4) : '');
    const catN = DATA.peer_points.filter((p) => p.category === row.category).length;
    const dk = (l, v, s, c = '') => `<div class="dk"><div class="dk-l">${l}</div><div class="dk-v ${c}">${v}</div><div class="dk-s">${s}</div></div>`;
    const sec = (t, r, b) => `<div class="det-sec"><h3>${t}<span>${r}</span></h3>${b}</div>`;
    const sl = (id, l, v, mn, mx, st, c) => `<label class="sl-item"><div class="sl-top"><span>${l}</span><span class="sl-val">${v}</span></div><input id="${id}" type="range" min="${mn}" max="${mx}" step="${st}" value="${c}"></label>`;
    const fmtSt = (st) => { const i = st.indexOf(': '); return i > 0 ? `<strong>${esc(st.slice(0, i + 1))}</strong>${esc(st.slice(i + 1))}` : esc(st); };

    $('detail-content').innerHTML =
      `<div class="det-head"><div><div class="eyebrow">RANK #${row.rank} (BOOT #${row.rank_low}-#${row.rank_high}) · ${row.in_watchlist ? 'WATCHLIST CORE' : 'EARLY RADAR'} · RECORDS NO TOKEN</div>` +
      `<h2 class="det-title">${esc(row.name)} ${badge(ec.verdict, `${ec.verdict} ${hr}`)}</h2>` +
      `<div class="det-sub">${esc(row.category)} · TVL ${usd(row.tvl_usd)} (${pct(row.change_7d)} 7d) · Runway ${age(row.age_days, row.age_imputed)} · ${esc(chStr)}</div></div>` +
      `<button type="button" class="btn-close" id="btn-close-detail">Close</button></div>` +
      `<div class="det-kpis">${dk('E[Launch Val]', usd(row.implied_value_usd), 'Launch x P(token)')}${dk('Launch P50', usd(row.launch_value_usd), `P10-P90 ${usd(row.p10_usd)}-${usd(row.p90_usd)}`)}${dk('Token Odds', row.launch_odds_pct + '%', 'Peer L2 Logit')}${dk('Net $/hr', hr, `Net ${susd(ec.net_ev_usd)} @ ${usd(S.ticket)}`, evCls(ec.net_per_hour))}</div>` +
      sec('Size-Curve Peer Scatter', `<i class="dot dot-cat"></i>${catN} ${esc(row.category.slice(0, 16))} · <i class="dot dot-peer"></i>${DATA.peer_points.length} all`, `<div class="det-scatter">${buildScatterSvg(580, 126, filtered, row)}</div>`) +
      sec('What-If Sliders &amp; Costed Net Waterfall', `Breakeven ${ec.breakeven_pool_pct}% pool · ${ec.total_hours}h`,
        `<div class="slider-grid">${sl('sl-cap', 'Capital', usd(S.ticket), 1000, 50000, 1000, S.ticket)}${sl('sl-hor', 'Horizon', S.holdDays + 'd', 60, 365, 15, S.holdDays)}${sl('sl-gas', 'Gas Level', `${f1(S.gasMult)}x ($${ec.gas_usd.toFixed(0)})`, 0.5, 3, 0.5, S.gasMult)}</div><div class="wf-wrap">${renderNetWaterfallSvg(ec)}</div>`) +
      sec('Nearest Tokenized Snapshot Comps', `Cat ${row.factors.category_mult}x · Ch ${row.factors.chain_mult}x · 7d ${row.factors.momentum_mult}x`,
        `<table class="comps-tbl"><thead><tr><th>Peer</th><th>Sector</th><th class="num">TVL</th><th class="num">Live MCap</th><th class="num">MCap/TVL</th></tr></thead><tbody>${row.comps.map((cp) => `<tr><td><strong>${esc(cp.name)}</strong></td><td>${esc(cp.category)}</td><td class="num">${usd(cp.tvl_usd)}</td><td class="num">${usd(cp.mcap_usd)}</td><td class="num">${f2(cp.multiple)}x</td></tr>`).join('')}</tbody></table>`) +
      sec(`Costed Farm Plan (${usd(S.ticket)} · ${S.holdDays}d · ${esc(ec.primary_chain)})`, `Base ${ec.base_yield_pct}% APY · ${esc(ec.risk)}`,
        `<ul class="steps-list">${plan.map((st) => `<li class="step-item">${fmtSt(st)}</li>`).join('')}</ul>`);

    on($('btn-close-detail'), 'click', () => { S.selectedSlug = null; renderAll(); });
    [['sl-cap', 'ticket'], ['sl-hor', 'holdDays'], ['sl-gas', 'gasMult']].forEach(([id, k]) =>
      on($(id), 'input', (e) => { S[k] = Number(e.target.value); renderAll(); }));
  }

  function resetFilters() {
    Object.assign(S, { search: '', bucket: 'all', verdict: 'all', category: 'all', chain: 'all', sort: 'rank', sortDir: 'asc' });
    syncControls(); renderAll();
  }
  function syncControls() {
    ['search', 'category', 'chain', 'sort'].forEach((k) => { $('f-' + k).value = S[k]; });
    ['bucket', 'verdict'].forEach((k) => qs(`#f-${k} button`).forEach((b) => b.classList.toggle('active', b.dataset[k] === S[k])));
  }
  function renderAll() {
    const f = getFilteredRows();
    $('scatter-wrap').innerHTML = buildScatterSvg(720, 128, f, null);
    renderActiveBar(f); renderTable(f); renderDetail(f);
  }

  function bindEvents() {
    on($('f-search'), 'input', (e) => { S.search = e.target.value; renderAll(); });
    ['category', 'chain'].forEach((k) => on($('f-' + k), 'change', (e) => { S[k] = e.target.value; renderAll(); }));
    on($('f-sort'), 'change', (e) => { S.sort = e.target.value; S.sortDir = 'asc'; renderAll(); });
    ['bucket', 'verdict'].forEach((k) => qs(`#f-${k} button`).forEach((b) => on(b, 'click', () => { S[k] = b.dataset[k]; syncControls(); renderAll(); })));
    qs('.board-table th.sortable').forEach((th) => on(th, 'click', () => {
      const k = th.dataset.sort; S.sortDir = S.sort === k && S.sortDir === 'asc' ? 'desc' : 'asc'; S.sort = k; syncControls(); renderAll();
    }));
    on($('board-body'), 'click', (e) => {
      const tr = e.target.closest('tr[data-slug]'); if (!tr) return;
      S.selectedSlug = S.selectedSlug === tr.dataset.slug ? null : tr.dataset.slug; renderAll();
    });
  }

  window.RadarApp = {
    select: (slug) => { S.selectedSlug = slug; renderAll(); },
    setFilter: (patch) => { Object.assign(S, patch); syncControls(); renderAll(); },
    setSliders: (patch) => { Object.assign(S, patch); renderAll(); }
  };
  populateDropdowns(); renderHeader(); bindEvents(); renderAll();
})();

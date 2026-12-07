/* Token Launch Radar v3 — 4-Lane Board, What-If, Detail SVGs & Model Audit */
(function () {
  'use strict';

  const DATA = window.RADAR_DATA, ENGINE = window.RadarEngine;
  if (!DATA || !ENGINE) return;

  const { meta, model: M, rows: ROWS, comps_lane: COMPS, quarantined_lane: QUAR, other_tok_lane: OTHER } = DATA;
  const C = meta.counts, D = meta.default_opts || { ticketUsd: 10000, holdDays: 180, gasMult: 1, hourlyRate: 25 };
  const COL = { e: '#0a6c52', a: '#a85a08', n: '#1b365d', r: '#b43232', m: '#94a3b8' };
  const S = {
    lane: 'pre_token', search: '', bucket: 'all', verdict: 'all', category: 'all', chain: 'all',
    sort: 'rank', sortDir: 'asc', selectedSlug: null,
    ticket: D.ticketUsd, holdDays: D.holdDays, gasMult: D.gasMult, hourlyRate: D.hourlyRate
  };

  const $ = (id) => document.getElementById(id), qs = (s) => document.querySelectorAll(s);
  const on = (el, ev, fn) => el && el.addEventListener(ev, fn), { clamp, fmtMoney: usd } = ENGINE;
  const f1 = (v) => v.toFixed(1), f2 = (v) => v.toFixed(2), f3 = (v) => v.toFixed(3);
  const EM = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => EM[c]), dot = (c) => `<i class="dot ${c}"></i>`;
  const susd = (v) => (v > 0 ? '+' : '') + usd(v);
  const pct = (v) => (v == null ? 'n/a' : (v >= 0 ? '+' : '') + f1(v) + '%');
  const nph = (v) => { const r = Math.round(v); return (r > 0 ? '+$' : r < 0 ? '-$' : '$') + Math.abs(r) + '/hr'; };
  const ageT = (d, imp) => { const m = Math.max(1, Math.round(d / 30.4)); return (m >= 24 ? f1(m / 12) + 'y' : m + 'm') + (imp ? '*' : ''); };
  const setTxt = (pfx, pairs) => pairs.forEach(([k, v]) => { $(pfx + k).textContent = v; });

  const el = (t, c, h) => `<${t}${c ? ` class="${c}"` : ''}>${h}</${t}>`;
  const dv = (c, h) => el('div', c, h), sp = (c, h) => el('span', c, h);
  const bdg = (c, t) => `<span class="bdg b-${c}">${esc(t)}</span>`;
  const td = (h, c = '') => `<td${c ? ` class="${c}"` : ''}>${h}</td>`;
  const nTd = (h, c = '') => td(h, c ? 'num ' + c : 'num'), mTd = (v, c = '') => nTd(usd(v), c);
  const bTd = (v) => td(`<b>${esc(v)}</b>`), tr = (cs, c = '') => `<tr${c ? ` class="${c}"` : ''}>${cs.join('')}</tr>`;
  const ths = (cols) => cols.map((c) => (c[0] === '>' ? `<th class="num">${c.slice(1)}</th>` : `<th>${c}</th>`)).join('');
  const tbl = (cols, rows) => `<table class="atbl"><thead><tr>${ths(cols)}</tr></thead><tbody>${rows}</tbody></table>`;
  const card = (h2, sub, body) => `<article class="card ac"><h2>${h2}</h2><p class="asub">${sub}</p>${body}</article>`;
  const flgB = (f, d) => (f === 'EXIT_RULE' ? bdg('STOP', d ? 'EXIT <=-25%' : 'STOP')
    : f === 'DILUTION_ALERT' ? bdg('DILUTE', d ? '7D >+100%' : 'DILUTE') : '');
  const evC = (v) => (v >= S.hourlyRate ? 'pos' : v < 5 ? 'neg' : '');
  const chC = (v) => (v == null ? 'flt' : v > 0.05 ? 'pos' : v < -0.05 ? 'neg' : 'flt');
  const tvlTd = (r) => nTd(dv('tvm', usd(r.tvl_usd)) + dv('cp ' + chC(r.change_7d), pct(r.change_7d)));
  const sT = (x, y, t, cl = 'ax', an = '', ex = '') => `<text x="${x}" y="${y}" class="${cl}"${an ? ` text-anchor="${an}"` : ''}${ex}>${t}</text>`;
  const sL = (x1, y1, x2, y2, c, ex = '') => `<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="${c}"${ex}/>`;
  const sC = (x, y, r, f, ex = '') => `<circle cx="${f1(x)}" cy="${f1(y)}" r="${r}" fill="${f}"${ex}/>`;
  const sR = (x, y, w, h, f, op = 1) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2.5" fill="${f}"${op < 1 ? ` opacity="${op}"` : ''}/>`;
  const compRow = (c, last) => tr([bTd(c.name), td(esc(c.category)), mTd(c.tvl_usd), mTd(c.mcap_usd), last]);

  const WI = [['wi-cap', 'ticket', usd], ['wi-hor', 'holdDays', (v) => v + 'd'], ['wi-gas', 'gasMult', (v) => f1(v) + 'x'], ['wi-rate', 'hourlyRate', (v) => '$' + v + '/hr']];
  const isWi = () => S.ticket !== D.ticketUsd || S.holdDays !== D.holdDays || S.gasMult !== D.gasMult || S.hourlyRate !== D.hourlyRate;
  const MAX_L = Math.log10(Math.max(1e8, ...ROWS.map((r) => r.p90_usd)));
  const MIN_L = Math.log10(Math.max(1e5, ...ROWS.map((r) => r.p10_usd)));
  const barPos = (v) => clamp(((Math.log10(Math.max(1e5, v)) - MIN_L) / (MAX_L - MIN_L)) * 100, 0, 100);
  const econ = (r) => (isWi() ? ENGINE.computeFarmEconomics(r, { ticketUsd: S.ticket, holdDays: S.holdDays, gasMult: S.gasMult, hourlyRate: S.hourlyRate }) : r.econ_default);
  const apply = (p) => { Object.assign(S, p); syncControls(); renderAll(); };
  const setLane = (lane) => apply(lane === 'pre_token' ? { lane } : { lane, selectedSlug: null });

  function populateDropdowns() {
    const all = ROWS.concat(COMPS, QUAR, OTHER);
    const fill = (id, vals) => { $(id).innerHTML = '<option value="all">All</option>' + vals.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join(''); };
    fill('f-category', [...new Set(all.map((r) => r.category))].sort());
    fill('f-chain', [...new Set(all.flatMap((r) => r.chains))].sort());
  }

  function renderHeader() {
    $('meta-asof').textContent = meta.as_of;
    $('parity-pill').textContent = Object.values(meta.self_check).every(Boolean)
      ? `PASS · ${C.accounted_sum}/${C.total} · ${C.watchlist}/${C.watchlist} WL · 0 Leaked` : 'AUDIT FAIL';

    const tiles = [
      ['5-Fold OOS Val', `R² ${f3(M.val_split5.r2)} · ${f2(M.val_split5.med_factor)}x`, `vs Starter ${f3(M.starter_5f.r2)} (${f2(M.starter_5f.med_factor)}x)`],
      ['Walk-Forward', `${f2(M.val_wf.med_factor)}x · R² ${f3(M.val_wf.r2)}`, `vs Starter ${f2(M.starter_wf.med_factor)}x (n=${M.val_wf.n_test})`],
      ['Token Odds', `AUC ${f3(M.odds.split5_auc)}`, `Brier ${f3(M.odds.split5_brier)} vs Base ${f3(M.odds.base_brier)}`],
      ['P10-P90 & Boot', `${f1(M.val_split5.p10_p90_cov)}% OOS Cov`, `TVL^${f2(M.tvl_elasticity)} · ${M.bootstrap_n}x Boot`]
    ];
    $('model-telemetry').innerHTML = tiles.map(([l, v, s]) => dv('tb', dv('tl', l) + dv('tv', v) + dv('ts', s))).join('');
    setTxt('lcnt-', [['pre', C.radar_total], ['comps', C.tokenized_comps], ['quar', C.quarantined], ['other', C.tokenized_other]]);
    $('reconcile-strip').textContent = `${C.total} = ${C.radar_total} Pre-Token (${C.watchlist} WL + ${C.early} Early) + ${C.tokenized_comps} Comps + ${C.quarantined} Quar + ${C.tokenized_other} Other`;
    $('foot-hash').textContent = `board.json sha256:${(meta.board_sha256 || '').slice(0, 12)} · Node 22 Offline`;
  }

  function updateVerdictCounts() {
    const vc = { FARM: 0, WATCH: 0, WAIT: 0 };
    for (const r of ROWS) vc[econ(r).verdict]++;
    setTxt('cnt-', [['all', C.radar_total], ['wl', C.watchlist], ['early', C.early], ['farm', vc.FARM], ['watch', vc.WATCH], ['wait', vc.WAIT]]);
  }

  function getFilteredPreToken() {
    const q = S.search.trim().toLowerCase(), dir = S.sortDir === 'asc' ? 1 : -1;
    const km = { launch: 'launch_value_usd', tvl: 'tvl_usd', parity: 'launch_odds_pct', age: 'age_days' };
    const kv = (r) => (km[S.sort] ? r[km[S.sort]] : S.sort === 'change_7d' ? (r.change_7d ?? -999) : econ(r).net_per_hour);
    return ROWS.filter((r) =>
      (S.bucket === 'all' || r.bucket === S.bucket) && (S.verdict === 'all' || econ(r).verdict === S.verdict) &&
      (S.category === 'all' || r.category === S.category) && (S.chain === 'all' || r.chains.includes(S.chain)) &&
      (!q || `${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q))
    ).sort((a, b) => (S.sort === 'rank' ? (a.rank - b.rank) * dir : (kv(b) - kv(a)) * dir) || (a.rank - b.rank));
  }

  function buildScatterSvg(W, H, foc) {
    const pL = 42, pR = 12, pT = 10, pB = 20;
    const sx = (v) => pL + ((Math.log10(Math.max(1e6, v)) - 6.65) / 3.85) * (W - pL - pR);
    const sy = (v) => H - pB - ((Math.log10(Math.max(1e5, v)) - 5.20) / 5.00) * (H - pT - pB);
    const powL = (e) => '$' + (e >= 9 ? 10 ** (e - 9) + 'B' : 10 ** (e - 6) + 'M');
    let s = `<svg viewBox="0 0 ${W} ${H}" aria-label="Size curve scatter">`;
    for (const e of [6, 7, 8, 9, 10]) {
      const y = sy(10 ** e);
      if (y >= pT && y <= H - pB) s += sL(pL, y, W - pR, y, '#e8e5dc') + sT(pL - 5, f1(y + 3), powL(e), 'm ax', 'end');
    }
    for (const e of [7, 8, 9, 10]) { const x = sx(10 ** e); s += sL(x, pT, x, H - pB, '#efede6') + sT(f1(x), H - 5, powL(e), 'm ax', 'middle'); }

    const xf = sx(meta.floor_usd), pts = DATA.curve_points;
    const pStr = (a, k) => a.map((p) => `${f1(sx(p.tvl_usd))},${f1(sy(p[k]))}`);
    s += sL(xf, pT, xf, H - pB, COL.a, ' stroke-dasharray="3,3" opacity=".65"') +
      sT(f1(xf + 3), pT + 8, '$50M WL', 'm', '', ` fill="${COL.a}" font-size="8"`) +
      `<polygon points="${pStr(pts, 'p90_usd').concat(pStr(pts.slice().reverse(), 'p10_usd')).join(' ')}" fill="${COL.n}" opacity=".11"/>` +
      `<polyline points="${pStr(pts, 'implied_usd').join(' ')}" fill="none" stroke="${COL.n}" stroke-width="1.8" stroke-dasharray="4,2"/>`;

    for (const p of COMPS) {
      const cx = sx(p.tvl_usd), cy = sy(p.mcap_usd);
      if (cx >= pL && cx <= W - pR && cy >= pT && cy <= H - pB) {
        s += foc && p.category === foc.category
          ? sC(cx, cy, 3.6, COL.n, ' opacity=".9" stroke="#fff" stroke-width=".7"')
          : sC(cx, cy, 2.2, COL.m, ` opacity="${foc ? .35 : .52}"`);
      }
    }

    if (foc) {
      const cx = clamp(sx(foc.tvl_usd), pL + 6, W - pR - 6), cy = clamp(sy(foc.launch_value_usd), pT + 8, H - pB - 8);
      const yLo = clamp(sy(foc.p10_usd), pT + 4, H - pB - 4), yHi = clamp(sy(foc.p90_usd), pT + 4, H - pB - 4);
      const col = foc.in_watchlist ? COL.e : COL.a, anc = cx > W - 150 ? 'end' : 'start', tx = f1(anc === 'end' ? cx - 8 : cx + 8);
      s += sL(cx, yHi, cx, yLo, col, ' stroke-width="2.2"') + sL(cx - 4, yHi, cx + 4, yHi, col, ' stroke-width="1.5"') +
        sL(cx - 4, yLo, cx + 4, yLo, col, ' stroke-width="1.5"') + sC(cx, cy, 4.8, col, ' stroke="#111827" stroke-width="1.6"') +
        sT(tx, f1(cy - 3), `${esc(foc.name.slice(0, 18))} (${usd(foc.launch_value_usd)})`, 'sl', anc) +
        sT(tx, f1(cy + 8), `P10-90: ${usd(foc.p10_usd)}-${usd(foc.p90_usd)}`, 'm ax', anc);
    } else {
      for (const r of ROWS) s += sC(sx(r.tvl_usd), sy(r.launch_value_usd), r.in_watchlist ? 3.2 : 2.3, r.in_watchlist ? COL.e : COL.a, ' opacity=".86"');
      ROWS.slice(0, 3).forEach((r, i) => {
        const cx = sx(r.tvl_usd), cy = clamp(sy(r.launch_value_usd) - 6 + i * 11, pT + 10, H - pB - 6), anc = cx > W - 130 ? 'end' : 'start';
        s += sT(f1(anc === 'end' ? cx - 5 : cx + 5), f1(cy), esc(r.name.slice(0, 18)), 'sl', anc);
      });
    }
    return s + '</svg>';
  }

  function renderNetWaterfallSvg(ec) {
    const it = [
      ['Gross EV', ec.gross_ev_usd, COL.e], [`- Gas (${f1(ec.gas_mult)}x)`, -ec.gas_usd, COL.r],
      ['- Bridge/Slip', -ec.bridge_slip_usd, '#c25934'], ['- Carry', -ec.carry_usd, COL.a],
      [`- Time (${ec.total_hours}h)`, -ec.time_cost_usd, '#7c5a2b'], ['= Net EV', ec.net_ev_usd, ec.net_ev_usd >= 0 ? COL.e : COL.r]
    ];
    const maxA = Math.max(15, ...it.map((x) => Math.abs(x[1]))), bX = 92, bW = 154;
    let s = '<svg viewBox="0 0 360 138" aria-label="Net EV waterfall">';
    it.forEach(([l, v, c], i) => {
      const y = 5 + i * 22, w = Math.max(4, (Math.abs(v) / maxA) * bW);
      const vt = `${v >= 0 ? '+$' : '-$'}${Math.abs(v).toFixed(0)}${i === 5 ? ` (${nph(ec.net_per_hour)})` : ''}`;
      s += sT(bX - 5, y + 12, esc(l), 'ax', 'end') + sR(bX, y + 2, bW, 12, '#efece3') +
        sR(bX, y + 2, f1(w), 12, c, i === 5 ? 1 : .86) +
        sT(bX + bW + 6, y + 12, vt, 'm', '', ` font-size="9.2" font-weight="700" fill="${c}"`);
    });
    return s + '</svg>';
  }

  function renderPreTokenTable(list) {
    const sumEv = list.reduce((s, r) => s + r.implied_value_usd, 0);
    const farmN = list.filter((r) => econ(r).verdict === 'FARM').length;
    $('active-summary').innerHTML = `<b>${list.length}</b>/${ROWS.length} rows · E[Val] <b>${usd(sumEv)}</b> · <b>${farmN}</b> FARM`;

    const pills = [
      S.bucket !== 'all' && (S.bucket === 'watchlist' ? 'WL' : 'Early'), S.verdict !== 'all' && S.verdict,
      S.category !== 'all' && S.category, S.chain !== 'all' && S.chain, S.search.trim() && `"${S.search.trim()}"`,
      isWi() && `What-If ${usd(S.ticket)}/${S.holdDays}d/${f1(S.gasMult)}x/$${S.hourlyRate}h`
    ].filter(Boolean);
    $('active-pills').innerHTML = pills.map((p) => sp('fp', esc(p))).join('') + (pills.length ? '<button class="fpr" id="btn-reset">Reset</button>' : '');
    on($('btn-reset'), 'click', resetFilters);

    const cols = [
      ['rank', 'Rank', 'Boot 80%', ''], [null, 'Protocol', 'Sector · Chain', ''], ['tvl', 'TVL &amp; 7d', 'Snapshot USD', 'num'],
      ['age', 'Runway', 'No-Token Age', 'cage num'], ['launch', 'E[Launch Val]', 'P50 · P10-P90', 'num'],
      ['parity', 'P(token)', 'L2 Logit', 'num'], ['net_hr', 'Farm Verdict', `${usd(S.ticket)} · ${S.holdDays}d · $${S.hourlyRate}/hr`, 'num'], [null, 'Detail', '', 'cact']
    ];
    $('board-head').innerHTML = tr(cols.map(([k, l, sub, c]) =>
      `<th class="${c}${k ? ' srt' : ''}${k && S.sort === k ? ' sd' : ''}"${k ? ` data-sort="${k}"` : ''}>${l}${sub ? sp('ths', sub) : ''}</th>`
    ));
    qs('#board-head th.srt').forEach((th) => on(th, 'click', () => {
      const k = th.dataset.sort;
      apply({ sort: k, sortDir: S.sort === k && S.sortDir === 'asc' ? 'desc' : 'asc' });
    }));

    $('board-body').innerHTML = list.map((r) => {
      const ec = econ(r), ex = r.chains.length > 1 ? ' +' + (r.chains.length - 1) : '', sel = r.slug === S.selectedSlug;
      const p10 = barPos(r.p10_usd), p50 = barPos(r.launch_value_usd), p90 = barPos(r.p90_usd);
      const bar = `<div class="rs" style="left:${f1(p10)}%;width:${f1(Math.max(4, p90 - p10))}%"></div><div class="rd" style="left:calc(${f1(p50)}% - 2px)"></div>`;
      return `<tr class="clk${sel ? ' sel' : ''}" data-slug="${esc(r.slug)}">` + [
        td(sp('rkm', '#' + r.rank) + sp('rks', `#${r.rank_low}-#${r.rank_high}`)),
        td(dv('pn', esc(r.name) + bdg(r.in_watchlist ? 'wl' : 'early', r.in_watchlist ? 'WL' : 'EARLY') + flgB(ec.momentum_flag)) + dv('pm', `${esc(r.category)} · ${esc(r.primary_chain + ex)}`)),
        tvlTd(r),
        nTd(dv('tvm', ageT(r.age_days, r.age_imputed)) + dv('rks', r.listed_at || 'legacy'), 'cage'),
        nTd(dv('vm', usd(r.implied_value_usd)) + dv('rb', bar) + dv('rt', `P50 ${usd(r.launch_value_usd)} (${usd(r.p10_usd)}-${usd(r.p90_usd)})`)),
        nTd(dv('ov', r.launch_odds_pct + '%') + dv('ot', `<div class="of" style="width:${r.launch_odds_pct}%"></div>`)),
        nTd(dv('em', bdg(ec.verdict, ec.verdict) + sp(evC(ec.net_per_hour), nph(ec.net_per_hour))) + sp('es', `Net ${susd(ec.net_ev_usd)} · ${ec.total_hours}h`)),
        td(`<button class="bins">${sel ? 'Viewing' : 'Inspect'}</button>`, 'cact')
      ].join('') + '</tr>';
    }).join('');
  }

  function renderSecondaryLane() {
    const q = S.search.trim().toLowerCase(), isC = S.lane === 'comps', isQ = S.lane === 'quarantined';
    const src = isC ? COMPS : isQ ? QUAR : OTHER;
    const rows = src.filter((r) => (S.category === 'all' || r.category === S.category) && (S.chain === 'all' || r.chains.includes(S.chain)) &&
      (!q || `${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')} ${r.quarantine_reason || ''} ${r.symbol || ''}`.toLowerCase().includes(q)));
    const hdr = isC ? `Live Comps (${rows.length}/${src.length}) — Tokenized peers (MCap & TVL)`
      : isQ ? `Quarantined (${rows.length}/${src.length}) — CEX, bridge, LST/LRT, deriv & parent-linked (0 ranked)`
      : `Other Tokenized (${rows.length}/${src.length}) — Token recorded, no live MCap`;
    $('lane-summary-row').innerHTML = `<span><b>${esc(hdr)}</b></span>${sp('mono', 'TVL: ' + usd(rows.reduce((s, r) => s + r.tvl_usd, 0)))}`;

    const tailH = isC ? ['>Live MCap', '>MCap/TVL', '>5F OOS Pred'] : isQ ? ['Exact Quarantine Reason'] : ['CoinGecko ID'];
    $('board-head').innerHTML = `<tr>${ths(['#', 'Protocol', 'Sector · Chain', '>TVL &amp; 7d', '>Listed', ...tailH])}</tr>`;
    $('board-body').innerHTML = rows.map((r, i) => {
      const tag = isC ? (r.symbol ? bdg('comp', r.symbol) : '') : isQ ? bdg('quar', r.bucket === 'parent_linked' ? 'PARENT' : 'EXCL') : (r.symbol ? bdg('tok', r.symbol) : '');
      const tail = isC ? [mTd(r.mcap_usd, 'vm'), nTd(f2(r.multiple) + 'x', 'mono'), mTd(r.oos_pred_usd, 'mono')]
        : isQ ? [bTd(r.quarantine_reason)] : [td(esc(r.gecko_id || 'symbol-only'), 'mono')];
      return tr([td(i + 1, 'mono'), td(dv('pn', `${esc(r.name)} ${tag}`) + dv('pm', esc(r.slug))),
        td(`${esc(r.category)} · ${esc(r.chains[0] || '')}`, 'pm'), tvlTd(r), nTd(r.listed_at || 'legacy', 'mono')].concat(tail));
    }).join('');
  }

  function renderDetail() {
    const ws = $('workspace'), dr = $('detail-drawer');
    const row = S.lane === 'pre_token' && S.selectedSlug ? ROWS.find((r) => r.slug === S.selectedSlug) : null;
    if (!row) { ws.classList.remove('hd'); dr.hidden = true; return; }
    ws.classList.add('hd'); dr.hidden = false;

    const ec = econ(row), plan = ENGINE.buildFarmPlan(row, ec), hr = nph(ec.net_per_hour), f = row.factors;
    const chStr = row.chains.slice(0, 4).join(', ') + (row.chains.length > 4 ? ' +' + (row.chains.length - 4) : '');
    const catN = COMPS.filter((p) => p.category === row.category).length;
    const dk = (l, v, s, c = '') => dv('dk', dv('dkl', l) + dv('dkv ' + c, v) + dv('dks', s)), sec = (h, b) => dv('ds', `<h3>${h}</h3>` + b);
    const fmtSt = (st) => { const i = st.indexOf(': '); return i > 0 ? `<b>${esc(st.slice(0, i + 1))}</b>${esc(st.slice(i + 1))}` : esc(st); };

    $('detail-content').innerHTML =
      dv('dh', `<div>${dv('ey', `RANK #${row.rank} (BOOT #${row.rank_low}-#${row.rank_high}) · ${row.in_watchlist ? 'WATCHLIST' : 'EARLY RADAR'} · NO TOKEN RECORDED`)}` +
        `<h2 class="dt">${esc(row.name)} ${bdg(ec.verdict, `${ec.verdict} ${hr}`)} ${flgB(ec.momentum_flag, 1)}</h2>` +
        dv('dsub', `${esc(row.category)} · TVL ${usd(row.tvl_usd)} (${pct(row.change_7d)} 7d) · Runway ${ageT(row.age_days, row.age_imputed)} · ${esc(chStr)}`) +
        '</div><button class="bcls" id="btn-close-detail">Close</button>') +
      dv('dkg', dk('E[Launch Val]', usd(row.implied_value_usd), 'Launch P50 x P(token)') +
        dk('Launch P50', usd(row.launch_value_usd), `P10-90 ${usd(row.p10_usd)}-${usd(row.p90_usd)}`) +
        dk('Token Odds', row.launch_odds_pct + '%', 'Peer L2-Logit') +
        dk('Net $/hr', hr, `Net ${susd(ec.net_ev_usd)} @ ${usd(S.ticket)}`, evC(ec.net_per_hour))) +
      dv('dsvgs',
        dv('sbox', dv('sh', `Peer Scatter <span>${dot('dct')}${catN} sector · ${COMPS.length} comps</span>`) + dv('dsvg', buildScatterSvg(360, 138, row))) +
        dv('sbox', dv('sh', `Net-EV Waterfall <span>BE ${ec.breakeven_pool_pct}% · ${ec.total_hours}h</span>`) + dv('dsvg', renderNetWaterfallSvg(ec)))) +
      sec(`Nearest Live Comps <span>Cat ${f.category_mult}x · Ch ${f.chain_mult}x · 7d ${f.momentum_mult}x · Age ${f.age_mult}x</span>`,
        tbl(['Peer', 'Sector', '>TVL', '>Live MCap', '>MCap/TVL'], row.comps.map((cp) => compRow(cp, nTd(f2(cp.multiple) + 'x'))).join(''))) +
      sec(`6-Step Costed Farm Plan (${usd(S.ticket)} · ${S.holdDays}d · ${esc(ec.primary_chain)}) <span>${ec.tvl_tier} · ${ec.share_bps} bps · ${esc(ec.risk)}</span>`,
        `<ul class="slist">${plan.map((st, i) => `<li class="si${i === 5 && ec.momentum_flag === 'EXIT_RULE' ? ' sw' : ''}">${fmtSt(st)}</li>`).join('')}</ul>`);
    on($('btn-close-detail'), 'click', () => { S.selectedSlug = null; renderAll(); });
  }

  function renderAuditView() {
    const qTop = QUAR.slice(0, 6), auditQ = qTop.concat(QUAR.filter((x) => x.bucket === 'parent_linked' && !qTop.includes(x)).slice(0, 3));
    const aCls = (d) => (d === 'FULL' ? 'hi' : d === 'DROP' ? 'drp' : '');
    const valTbl = tbl(['Model / Ablation Step', '>5F R²', '>5F MedF', '>WF R²', '>WF MedF', 'Status'],
      M.value_ablation.map((a) => tr([td(esc(a.term)), nTd(f3(a.split5_r2)), nTd(f2(a.split5_medf) + 'x'),
        nTd(f3(a.wf_r2)), nTd(f2(a.wf_medf) + 'x'), td(bdg(a.decision, a.decision))], aCls(a.decision))).join(''));
    const oddsTbl = tbl(['P(token) L2-Logit Ablation', '>5F AUC', '>5F Brier', 'Status'],
      M.odds.ablation.map((a) => tr([td(esc(a.term)), nTd(f3(a.split5_auc)), nTd(f3(a.split5_brier)),
        td(bdg(a.decision, a.decision))], aCls(a.decision))).join(''));
    const quarTbl = tbl(['Protocol', 'Sector', '>TVL', 'Exact Quarantine Reason'],
      auditQ.map((q) => tr([bTd(q.name), td(esc(q.category)), mTd(q.tvl_usd), td(esc(q.quarantine_reason))])).join(''));
    const compTbl = tbl(['Comp', 'Sector', '>TVL', '>Live MCap', '>5F OOS Pred'],
      COMPS.slice(0, 9).map((cp) => compRow(cp, mTd(cp.oos_pred_usd))).join(''));

    $('audit-view').innerHTML =
      dv('agrid',
        card(`Dual Held-Out Validation &amp; Placebo ${bdg('FULL', `P10-90 Cov ${f1(M.val_split5.p10_p90_cov)}%`)}`,
          `${C.tokenized_comps} comps (TVL, 7d, age + EB Cat/Ch). Walk-Forward: ${M.val_wf.n_train} early -> ${M.val_wf.n_test} newer (${M.val_wf.cutoff_date}+).`, valTbl) +
        card(`Size Curve &amp; Token-Odds ${bdg('comp', `AUC ${f3(M.odds.split5_auc)}`)}`,
          `${dot('dwl')}WL (${C.watchlist}) · ${dot('dea')}Early (${C.early}) · ${dot('dpr')}Comps (${C.tokenized_comps}) · Brier ${f3(M.odds.split5_brier)} vs ${f3(M.odds.base_brier)} (n=${M.odds.n_samples}).`,
          dv('asc', buildScatterSvg(580, 160, null)) + `<div style="margin-top:5px">${oddsTbl}</div>`)) +
      dv('agrid',
        card(`Quarantined Giants (${C.quarantined} · 0 Ranked) ${bdg('quar', `${C.excluded_deriv} Deriv + ${C.parent_linked} Parent`)}`,
          'CEXs, bridges, LST/LRT, wrapped/staked, versioned & parent-linked kept off radar.', quarTbl) +
        card(`Live Comps Calibration (${C.tokenized_comps} Peers) ${bdg('comp', `Med ${f2(M.global_peer_mult)}x`)}`,
          'Top live-token peers: actual MCap vs strictly out-of-sample 5-Fold predictions.', compTbl));
  }

  function syncControls() {
    ['search', 'category', 'chain', 'sort'].forEach((k) => { $('f-' + k).value = S[k]; });
    ['bucket', 'verdict'].forEach((k) => qs(`#f-${k} button`).forEach((b) => b.classList.toggle('active', b.dataset[k] === S[k])));
    qs('#lane-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.lane === S.lane));
    WI.forEach(([id, k, fmt]) => { $(id).value = S[k]; $(id + '-val').textContent = fmt(S[k]); });
  }

  function resetFilters() {
    apply({
      search: '', bucket: 'all', verdict: 'all', category: 'all', chain: 'all', sort: 'rank', sortDir: 'asc',
      ticket: D.ticketUsd, holdDays: D.holdDays, gasMult: D.gasMult, hourlyRate: D.hourlyRate
    });
  }

  function renderAll() {
    const isAudit = S.lane === 'audit', isPre = S.lane === 'pre_token';
    $('controls-bar').hidden = isAudit; $('workspace').hidden = isAudit; $('audit-view').hidden = !isAudit;
    qs('.pre-only').forEach((el) => { el.hidden = !isPre; });
    $('lane-summary-row').hidden = isPre || isAudit;
    updateVerdictCounts();
    if (isAudit) renderAuditView();
    else if (isPre) { renderPreTokenTable(getFilteredPreToken()); renderDetail(); }
    else { $('workspace').classList.remove('hd'); $('detail-drawer').hidden = true; renderSecondaryLane(); }
  }

  function bindEvents() {
    qs('#lane-tabs button').forEach((b) => on(b, 'click', () => setLane(b.dataset.lane)));
    on($('f-search'), 'input', (e) => { S.search = e.target.value; renderAll(); });
    ['category', 'chain'].forEach((k) => on($('f-' + k), 'change', (e) => { S[k] = e.target.value; renderAll(); }));
    on($('f-sort'), 'change', (e) => { S.sort = e.target.value; S.sortDir = 'asc'; renderAll(); });
    ['bucket', 'verdict'].forEach((k) => qs(`#f-${k} button`).forEach((b) => on(b, 'click', () => apply({ [k]: b.dataset[k] }))));
    WI.forEach(([id, k]) => on($(id), 'input', (e) => apply({ [k]: Number(e.target.value) })));
    on($('board-body'), 'click', (e) => {
      const trEl = S.lane === 'pre_token' && e.target.closest('tr[data-slug]');
      if (!trEl) return;
      S.selectedSlug = S.selectedSlug === trEl.dataset.slug ? null : trEl.dataset.slug;
      renderAll();
    });
  }

  window.RadarApp = { setLane, select: (slug) => apply({ lane: 'pre_token', selectedSlug: slug }), setFilter: apply, setSliders: apply };

  populateDropdowns(); renderHeader(); bindEvents(); syncControls(); renderAll();
})();

/* Token Launch Radar v2 — Accounting, Dual-OOS Huber/Logit Engine & Costed Farm Economics */
(function (root) {
  'use strict';

  const EXCL_CATS = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
  const EXCH_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
  const VER_RE = /\s+(?:v\d+(?:\.\d+)?|\d+\.\d+)$/i;
  const DERIV_RE = /\b(wrapped|staked|staking)\b/i;

  // [gasUsdPer4Tx, tier, setupMin]; default L2/Alt L1 = [1.5, 'L2/Alt L1', 15]
  const CHAINS = {
    Ethereum: [28, 'L1 Mainnet', 25], Bitcoin: [18, 'BTC Native', 30], Bittensor: [10, 'Subnet L1', 25],
    Solana: [1.4, 'Fast L1', 15], Arbitrum: [2.0, 'ETH L2', 15], Base: [1.3, 'ETH L2', 15],
    Optimism: [1.7, 'ETH L2', 15], Polygon: [1.2, 'Sidechain', 15], Avalanche: [2.2, 'EVM L1', 15],
    'Hyperliquid L1': [1.8, 'Perps L1', 20], Starknet: [2.4, 'ZK L2', 20],
    Algorand: [0.8, 'PoS L1', 15], Stellar: [0.8, 'Pay L1', 15], Tron: [2.5, 'EVM L1', 15]
  };

  // [baseYield, txCount, weeklyMin, risk, action, execution]
  const PLAYBOOKS = {
    'Risk Curators': [.042, 4, 8, 'Low-Med (timelock)', 'curated vault deposit', 'Check timelock, caps, and fee split; favor active-epoch vaults.'],
    'Onchain Capital Allocator': [.040, 4, 10, 'Med (multi-vault)', 'vault share mint', 'Mint vault shares; check if collateral posting compounds points.'],
    'Dexs': [.028, 8, 16, 'Med-High (IL/fee)', 'tight LP + swaps', 'Keep 70% in a tight correlated LP range and run 2-3 weekly swaps.'],
    'Lending': [.036, 5, 12, 'Med (borrow/LTV)', 'supply + <=45% LTV', 'Supply core stable/ETH, borrow <=45% LTV, keep health >1.7.'],
    'RWA': [.043, 3, 6, 'Low (T+1/T+2)', 'primary RWA mint', 'Verify T+1/T+2 redemption terms and mint directly for issuance.'],
    'Yield': [.038, 5, 10, 'Med (maturity)', 'PT/YT tranche', 'Enter deepest maturity pool, roll before cutoffs, skip thin pools.'],
    'Yield Aggregator': [.037, 4, 8, 'Med (composability)', 'auto-compound vault', 'Pick audited >$2M vaults and hold across consecutive epochs.'],
    'Derivatives': [.022, 10, 20, 'High (funding)', 'hedged margin + maker', 'Post vault margin and run hedged 1x-2x maker volume weekly.'],
    'Basis Trading': [.044, 4, 10, 'Med (cooldown)', 'synth dollar + stake', 'Mint synth dollar, stake in cooldown vault, watch 7d funding.'],
    'CDP': [.028, 5, 12, 'Med (peg/CR)', 'CDP >=220% + pool', 'Open >=220% CDP, mint stablecoin, route debt into core pools.'],
    'Restaking': [.033, 4, 8, 'Med (7-14d unbond)', 'restake + delegate', 'Deposit collateral, delegate to unsaturated operator, plan exit.'],
    'Collateral Markets': [.032, 4, 8, 'Med (slash/queue)', 'two-vault split', 'Split deposits across two audited vaults for network credits.'],
    'Chain': [.016, 12, 16, 'Med (bridge/gas)', 'canonical bridge + apps', 'Bridge canonically, hold gas, transact weekly across 3+ apps.'],
    'Payments': [.012, 6, 12, 'Low-Med (channel)', 'channel LP + transfers', 'Commit balanced channel liquidity and run periodic transfers.'],
    'Staking Pool': [.035, 4, 8, 'Low-Med (epoch)', 'validator delegation', 'Delegate to an active non-custodial pool and compound epochs.'],
    'Stablecoin Wrapper': [.041, 3, 6, 'Low (peg/issuer)', 'primary wrapper mint', 'Mint wrapped yield stable from reserve and hold in core pool.']
  };

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lpos = (v) => Math.log(Math.max(1, v));
  const isTok = (p) => p.gecko_id !== null || p.symbol !== null;
  const tokY = (p) => (isTok(p) ? 1 : 0);
  const sig = (z) => 1 / (1 + Math.exp(-clamp(z, -20, 20)));
  const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
  const std = (a) => { const m = mean(a); return a.length < 2 ? 1 : Math.sqrt(mean(a.map((v) => (v - m) ** 2))) || 1; };
  const quantile = (s, q) => {
    if (!s.length) return 0;
    const p = clamp(q, 0, 1) * (s.length - 1), lo = Math.floor(p), hi = Math.ceil(p);
    return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (p - lo);
  };
  const median = (a) => (a.length ? quantile(a.slice().sort((x, y) => x - y), 0.5) : 0);
  const arr = (n, fn) => Array.from({ length: n }, fn);
  const zeros = (n) => new Array(n).fill(0);
  const matZ = (d) => arr(d, () => zeros(d));
  const rd = (v, d) => +v.toFixed(d);

  function standardize(raw) {
    const nf = raw[0].length;
    const mu = arr(nf, (_, j) => mean(raw.map((r) => r[j])));
    const sd = arr(nf, (_, j) => std(raw.map((r) => r[j])));
    return { mu, sd, X: raw.map((r) => [1, ...r.map((v, j) => (v - mu[j]) / sd[j])]) };
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function solveLinear(A, b) {
    const n = b.length, M = A.map((r, i) => r.concat(b[i]));
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      [M[c], M[piv]] = [M[piv], M[c]];
      const d = Math.abs(M[c][c]) > 1e-12 ? M[c][c] : 1e-12;
      for (let j = c; j <= n; j++) M[c][j] /= d;
      for (let r = 0; r < n; r++) if (r !== c) {
        const f = M[r][c];
        for (let j = c; j <= n; j++) M[r][j] -= f * M[c][j];
      }
    }
    return M.map((r) => r[n]);
  }

  function spearman(xs, ys) {
    const n = xs.length;
    if (n < 3) return 0;
    const rk = (a) => { const o = new Array(n); a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]).forEach((p, i) => { o[p[1]] = i + 1; }); return o; };
    const rx = rk(xs), ry = rk(ys), mx = mean(rx), my = mean(ry);
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - my; num += a * b; dx += a * a; dy += b * b; }
    return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
  }

  function calcAuc(preds) {
    const pos = preds.filter((x) => x.y === 1), neg = preds.filter((x) => x.y === 0);
    if (!pos.length || !neg.length) return 0.5;
    let w = 0;
    for (const a of pos) for (const b of neg) w += a.p > b.p ? 1 : a.p === b.p ? 0.5 : 0;
    return w / (pos.length * neg.length);
  }
  const calcBrier = (preds) => mean(preds.map((x) => (x.p - x.y) ** 2));

  function isDeriv(p) {
    if (p.category && EXCL_CATS.has(p.category)) return 'category:' + p.category;
    if (EXCH_RE.test(p.name || '')) return 'exchange_prefix';
    if (VER_RE.test(p.name || '')) return 'version_suffix';
    return DERIV_RE.test(p.name || '') ? 'wrapped_or_staked' : null;
  }

  function classifyUniverse(snap) {
    const asOfMs = Date.parse(snap.as_of + 'T00:00:00Z'), floor = snap.floor_usd || 5e7;
    const wlSet = new Set(snap.watchlist || []), obsAges = [], tokPfx = new Set();
    const ageOf = (iso, fb) => (iso ? Math.max(1, Math.round((asOfMs - Date.parse(iso + 'T00:00:00Z')) / 864e5)) : fb);

    for (const pr of snap.protocols) {
      if (pr.listed_at) obsAges.push(ageOf(pr.listed_at, 0));
      if (isTok(pr) && pr.slug.includes('-')) { const f = pr.slug.split('-')[0]; if (f.length >= 4) tokPfx.add(f); }
    }
    const medAge = Math.round(median(obsAges)) || 677;
    const b = { watchlist: [], early: [], parent_linked: [], excluded_deriv: [], tokenized_comps: [], tokenized_other: [] };
    let parAbove = 0, parPfx = 0;

    for (const raw of snap.protocols) {
      const rec = {
        ...raw, category: raw.category || 'Uncategorized',
        chains: raw.chains && raw.chains.length ? raw.chains.slice() : ['Multi-Chain'],
        age_days: ageOf(raw.listed_at, medAge), age_imputed: !raw.listed_at,
        ch7_norm: clamp(raw.change_7d == null ? 0 : raw.change_7d, -35, 55) / 100, in_watchlist: wlSet.has(raw.slug)
      };
      if (isTok(rec)) {
        const comp = rec.mcap_usd !== null && rec.mcap_usd > 0 && rec.tvl_usd > 0;
        rec.bucket = comp ? 'tokenized_comp' : 'tokenized_other';
        (comp ? b.tokenized_comps : b.tokenized_other).push(rec);
      } else if (rec.in_watchlist) { rec.bucket = 'watchlist'; b.watchlist.push(rec); }
      else if (isDeriv(rec)) { rec.bucket = 'excluded_derivative'; b.excluded_deriv.push(rec); }
      else if (rec.tvl_usd >= floor) { rec.bucket = 'parent_linked'; parAbove++; b.parent_linked.push(rec); }
      else if (rec.slug.includes('-') && tokPfx.has(rec.slug.split('-')[0])) { rec.bucket = 'parent_linked'; parPfx++; b.parent_linked.push(rec); }
      else { rec.bucket = 'early'; b.early.push(rec); }
    }
    return {
      as_of: snap.as_of, source: snap.source, floor_usd: floor, buckets: b,
      counts: {
        total: snap.protocols.length, accounted_sum: Object.values(b).reduce((s, a) => s + a.length, 0),
        watchlist: b.watchlist.length, early: b.early.length, radar_total: b.watchlist.length + b.early.length,
        parent_linked: b.parent_linked.length, parent_above_floor: parAbove, parent_tok_prefix: parPfx,
        excluded_deriv: b.excluded_deriv.length, tokenized_comps: b.tokenized_comps.length, tokenized_other: b.tokenized_other.length
      }
    };
  }

  function ebShrink(groups, k, cap) {
    const out = {};
    for (const key of Object.keys(groups).sort()) {
      const a = groups[key];
      out[key] = clamp((a.length / (a.length + k)) * median(a), -cap, cap);
    }
    return out;
  }

  // Value Model: Huber IRLS Ridge + Empirical-Bayes Category & Chain Shrinkage (Zero ad-hoc tilts)
  function fitHuberVal(peers, cfg) {
    const fns = cfg.fns, nf = fns.length, dim = nf + 1, n = peers.length;
    const { mu, sd, X } = standardize(peers.map((p) => fns.map((fn) => fn(p))));
    const zVec = (p) => [1, ...fns.map((fn, j) => (fn(p) - mu[j]) / sd[j])];
    const y = peers.map((p) => Math.log(p.mcap_usd));

    let w = new Array(n).fill(1), beta = zeros(dim);
    for (let it = 0; it < 20; it++) {
      const A = matZ(dim), rhs = zeros(dim);
      for (let i = 0; i < n; i++) {
        const wi = w[i], xi = X[i], yi = y[i];
        for (let a = 0; a < dim; a++) { rhs[a] += wi * xi[a] * yi; for (let c = 0; c < dim; c++) A[a][c] += wi * xi[a] * xi[c]; }
      }
      for (let d = 1; d < dim; d++) A[d][d] += Array.isArray(cfg.ridge) ? cfg.ridge[d - 1] : cfg.ridge;
      beta = solveLinear(A, rhs);
      const absR = y.map((yi, i) => Math.abs(yi - dot(beta, X[i]))), mad = (median(absR) / 0.6745) || 1;
      w = absR.map((r) => (r / mad <= 1.345 ? 1 : 1.345 / (r / mad)));
    }

    const byCat = {}, byCh = {};
    for (let i = 0; i < n; i++) (byCat[peers[i].category] ||= []).push(y[i] - dot(beta, X[i]));
    const catOff = cfg.catEb ? ebShrink(byCat, cfg.kCat || 8, 0.85) : {};
    if (cfg.chainEb) for (let i = 0; i < n; i++) {
      const res = y[i] - dot(beta, X[i]) - (catOff[peers[i].category] || 0);
      for (const ch of peers[i].chains) (byCh[ch] ||= []).push(res);
    }
    const chMap = cfg.chainEb ? ebShrink(byCh, cfg.kChain || 10, 0.55) : {};
    const chainOff = (p) => (cfg.chainEb ? mean(p.chains.map((ch) => chMap[ch] || 0)) : 0);

    return {
      tvl_elasticity: rd(beta[1] / sd[0], 4),
      globalMedianMult: rd(median(peers.map((p) => p.mcap_usd / p.tvl_usd)), 3),
      predictLog: (p) => dot(beta, zVec(p)) + (catOff[p.category] || 0) + chainOff(p),
      curveAt: (tvl) => Math.round(Math.exp(beta[0] + beta[1] * ((Math.log(tvl) - mu[0]) / sd[0]))),
      predictDetail: (p) => {
        const z = zVec(p), lb = beta[0] + beta[1] * z[1], lm = nf >= 2 ? beta[2] * z[2] : 0;
        const co = catOff[p.category] || 0, cho = chainOff(p);
        return {
          launch_usd: Math.max(1e5, Math.round(Math.exp(lb + lm + co + cho))),
          factors: { category_mult: rd(Math.exp(co), 3), chain_mult: rd(Math.exp(cho), 3), momentum_mult: rd(Math.exp(lm), 3) }
        };
      }
    };
  }
  const MODEL_SPEC = {
    value: { features: ['log(tvl)', 'winsor(ch7)'], ridge: [1.5, 25], cat_eb_k: 8, chain_eb_k: 10 },
    odds: { features: ['log(tvl)', 'age_yrs', 'legacy_flag', 'eb_cat', 'winsor(ch7)', 'eb_chain'], l2_lambda: 10, cat_eb_k: 10, chain_eb_k: 14 },
    bootstrap_n: 200, seed: 0x5EED2026, ranking_ev: 'max(1e5, round(launch_value_usd * clamp(p_token, 0.04, 0.96)))'
  };

  function evalValOos(peers, cfg) {
    const n = peers.length, yT = peers.map((p) => Math.log(p.mcap_usd)), foldOf = new Array(n);
    peers.map((p, i) => [p.mcap_usd, p.slug, i]).sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1))
      .forEach(([, , idx], pos) => { foldOf[idx] = pos % 5; });
    const yLoo = peers.map((p, i) => fitHuberVal(peers.filter((_, j) => j !== i), cfg).predictLog(p)), y5 = new Array(n);
    for (let f = 0; f < 5; f++) {
      const m = fitHuberVal(peers.filter((_, i) => foldOf[i] !== f), cfg);
      peers.forEach((p, i) => { if (foldOf[i] === f) y5[i] = m.predictLog(p); });
    }
    const sc = (yP) => {
      const ym = mean(yT), ssT = yT.reduce((s, v) => s + (v - ym) ** 2, 0), ssR = yT.reduce((s, v, i) => s + (v - yP[i]) ** 2, 0);
      const e = yT.map((v, i) => Math.abs(v - yP[i]));
      return { r2: rd(1 - ssR / ssT, 4), mae: rd(mean(e), 3), rmse: rd(Math.sqrt(ssR / n), 3), med_factor: rd(Math.exp(median(e)), 2), spearman: rd(spearman(yT, yP), 4) };
    };
    return { full: fitHuberVal(peers, cfg), loocv: sc(yLoo), split5: sc(y5) };
  }

  // Peer-Odds Model: L2-Regularized Logistic Regression with In-Fold EB Category & Chain Logits
  function fitOddsLogit(rows, cfg, warmW) {
    let totPos = 0;
    const catSt = {}, chSt = {};
    for (const r of rows) {
      const y = tokY(r); totPos += y;
      const cs = catSt[r.category] || (catSt[r.category] = { n: 0, pos: 0 }); cs.n++; cs.pos += y;
      for (const ch of r.chains) { const hs = chSt[ch] || (chSt[ch] = { n: 0, pos: 0 }); hs.n++; hs.pos += y; }
    }
    const base = clamp(totPos / Math.max(1, rows.length), 0.05, 0.95), kCat = cfg.kCat || 10, kCh = cfg.kCh || 14;
    const eb = (st, y, ls, k) => {
      const pr = clamp((Math.max(0, st.pos - (ls ? y : 0)) + k * base) / (Math.max(0, st.n - (ls ? 1 : 0)) + k), 0.03, 0.97);
      return Math.log(pr / (1 - pr));
    };
    const mkF = (p, ls) => {
      const y = tokY(p), v = [];
      if (cfg.tvl) v.push(lpos(p.tvl_usd));
      if (cfg.age) v.push(p.age_days / 365);
      if (cfg.legacy) v.push(p.age_imputed ? 1 : 0);
      if (cfg.cat) v.push(eb(catSt[p.category] || { n: 0, pos: 0 }, y, ls, kCat));
      if (cfg.ch7) v.push(p.ch7_norm);
      if (cfg.chainEb) v.push(mean(p.chains.map((ch) => eb(chSt[ch] || { n: 0, pos: 0 }, y, ls, kCh))));
      if (cfg.chainCnt) v.push(lpos(p.chains.length));
      return v;
    };

    const { mu, sd, X } = standardize(rows.map((r) => mkF(r, true)));
    const dim = X[0].length, yV = rows.map(tokY), lam = cfg.lam || 10;
    const w = warmW ? warmW.slice() : zeros(dim), maxIt = warmW ? 5 : 18;
    for (let it = 0; it < maxIt; it++) {
      const g = zeros(dim), H = matZ(dim);
      for (let i = 0; i < rows.length; i++) {
        const xi = X[i], pr = sig(dot(xi, w)), wt = Math.max(1e-6, pr * (1 - pr)), df = yV[i] - pr;
        for (let a = 0; a < dim; a++) { g[a] += df * xi[a]; for (let c = 0; c < dim; c++) H[a][c] += wt * xi[a] * xi[c]; }
      }
      for (let a = 1; a < dim; a++) { g[a] -= lam * w[a]; H[a][a] += lam; }
      const step = solveLinear(H, g);
      let maxS = 0;
      for (let a = 0; a < dim; a++) { w[a] += step[a]; if (Math.abs(step[a]) > maxS) maxS = Math.abs(step[a]); }
      if (maxS < 1e-6) break;
    }
    return { weights: w, predictProb: (p) => sig(dot(w, [1, ...mkF(p, false).map((v, j) => (v - mu[j]) / sd[j])])) };
  }

  function evalOddsOos(cohort, cfg, runLoo) {
    const n = cohort.length, pos = [], neg = [], foldOf = new Array(n);
    cohort.forEach((r, i) => (isTok(r) ? pos : neg).push(i));
    const cmp = (a, b) => cohort[a].tvl_usd - cohort[b].tvl_usd || (cohort[a].slug < cohort[b].slug ? -1 : 1);
    pos.sort(cmp).forEach((idx, k) => { foldOf[idx] = k % 5; });
    neg.sort(cmp).forEach((idx, k) => { foldOf[idx] = k % 5; });

    const full = fitOddsLogit(cohort, cfg, null), trP = cohort.map((r) => ({ y: tokY(r), p: full.predictProb(r) })), f5P = new Array(n);
    for (let f = 0; f < 5; f++) {
      const m = fitOddsLogit(cohort.filter((_, i) => foldOf[i] !== f), cfg, full.weights);
      cohort.forEach((r, i) => { if (foldOf[i] === f) f5P[i] = { y: tokY(r), p: m.predictProb(r) }; });
    }
    let looAuc = null, looBrier = null;
    if (runLoo) {
      const looP = cohort.map((r, i) => ({ y: tokY(r), p: fitOddsLogit(cohort.filter((_, j) => j !== i), cfg, full.weights).predictProb(r) }));
      looAuc = rd(calcAuc(looP), 4); looBrier = rd(calcBrier(looP), 4);
    }
    return { model: full, n_samples: n, train_auc: rd(calcAuc(trP), 4), loocv_auc: looAuc, loocv_brier: looBrier, split5_auc: rd(calcAuc(f5P), 4), split5_brier: rd(calcBrier(f5P), 4) };
  }

  function bootVal(peers, targets, probs, valCfg, curveTvls, nBoot, seed) {
    const rng = mulberry32(seed), nP = peers.length, nT = targets.length, nC = curveTvls.length;
    const dL = arr(nT, () => new Array(nBoot)), dRk = arr(nT, () => new Array(nBoot)), dCv = arr(nC, () => new Array(nBoot));
    for (let b = 0; b < nBoot; b++) {
      const m = fitHuberVal(arr(nP, () => peers[Math.floor(rng() * nP)]), valCfg);
      const vals = targets.map((t, i) => { const lv = m.predictDetail(t).launch_usd; dL[i][b] = lv; return [Math.max(1e5, Math.round(lv * probs[i])), i]; })
        .sort((a, c) => c[0] - a[0] || a[1] - c[1]);
      for (let r = 0; r < nT; r++) dRk[vals[r][1]][b] = r + 1;
      for (let c = 0; c < nC; c++) dCv[c][b] = m.curveAt(curveTvls[c]);
    }
    const q2 = (arr, lo) => { const s = arr.slice().sort((a, c) => a - c); return [Math.max(lo, Math.round(quantile(s, 0.1))), Math.max(lo, Math.round(quantile(s, 0.9)))]; };
    return {
      rowBoot: targets.map((_, k) => { const [p10, p90] = q2(dL[k], 1e5), [rl, rh] = q2(dRk[k], 1); return { p10, p90, rank_low: rl, rank_high: Math.min(nT, rh) }; }),
      curveBand: curveTvls.map((_, c) => { const [p10_usd, p90_usd] = q2(dCv[c], 1e5); return { p10_usd, p90_usd }; })
    };
  }

  function nearComps(t, peers) {
    const lt = lpos(t.tvl_usd), la = Math.log(1 + t.age_days);
    return peers.map((p) => ({ p, d: Math.abs(lpos(p.tvl_usd) - lt) + 0.25 * Math.abs(Math.log(1 + p.age_days) - la) + (p.category === t.category ? 0 : 1.15) }))
      .sort((a, b) => a.d - b.d || (a.p.slug < b.p.slug ? -1 : 1)).slice(0, 3)
      .map(({ p }) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, multiple: +(p.mcap_usd / p.tvl_usd).toFixed(2) }));
  }

  function chainInfo(chains) {
    let ch = chains && chains.length ? chains[0] : 'Ethereum';
    if (chains && chains.length > 1) ch = chains.find((c) => CHAINS[c] && c !== 'Ethereum') || ch;
    const [gasUsd, tier, setupMin] = CHAINS[ch] || [1.5, 'L2/Alt L1', 15];
    return { chain: ch, gasUsd, tier, setupMin };
  }

  function catPlan(cat) {
    const [baseYield, txCount, weeklyMin, risk, action, extra] = PLAYBOOKS[cat] || [.028, 5, 12, 'Med (protocol)', 'core vault deposit', 'Use audited contracts, stay above dust, log monthly snapshots.'];
    return { baseYield, txCount, weeklyMin, risk, action, extra };
  }

  function fmtMoney(v) {
    const a = Math.abs(v), s = v < 0 ? '-' : '';
    return a >= 1e9 ? s + '$' + (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? s + '$' + (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? s + '$' + (a / 1e3).toFixed(1) + 'k' : s + '$' + Math.round(a);
  }

  function computeFarmEconomics(row, opts) {
    const o = opts || {}, ticket = Math.max(500, Number(o.ticketUsd) || 5000), holdDays = clamp(Number(o.holdDays) || 180, 30, 365);
    const gasMult = clamp(Number(o.gasMult) || 1, 0.25, 4), rate = Number(o.hourlyRate) || 25;
    const ch = chainInfo(row.chains), pb = catPlan(row.category);

    const gasUsd = rd(ch.gasUsd * (pb.txCount / 4) * gasMult * Math.max(0.7, holdDays / 180), 2);
    const carryUsd = rd(ticket * Math.max(0.002, 0.045 - pb.baseYield) * (holdDays / 365), 2);
    const totalHours = rd((ch.setupMin + pb.weeklyMin * (holdDays / 7)) / 60, 1), timeUsd = rd(totalHours * rate, 2);
    const share = ticket / Math.max(5e5, row.tvl_usd * 1.15), hScale = Math.min(1.25, Math.pow(holdDays / 180, 0.7));
    const launchVal = row.launch_value_usd || row.implied_value_usd, prob = clamp((row.launch_odds_pct || 50) / 100, 0.05, 0.96);
    const grossEv = rd(row.implied_value_usd * 0.15 * share * hScale, 2), netCap = rd(grossEv - gasUsd - carryUsd, 2);
    const netEv = rd(netCap - timeUsd, 2), netHr = rd(netCap / Math.max(0.5, totalHours), 1), beDen = launchVal * share * prob * hScale;

    return {
      ticket_usd: ticket, hold_days: holdDays, gas_mult: gasMult, primary_chain: ch.chain, setup_min: ch.setupMin,
      weekly_min: pb.weeklyMin, total_hours: totalHours, gas_usd: gasUsd, carry_usd: carryUsd, time_cost_usd: timeUsd,
      base_yield_pct: rd(pb.baseYield * 100, 1), gross_ev_usd: grossEv, net_ev_usd: netEv, net_per_hour: netHr,
      verdict: netHr >= rate ? 'FARM' : netHr >= 5 ? 'WATCH' : 'WAIT',
      breakeven_pool_pct: beDen > 0 ? Math.min(99.9, rd(((gasUsd + carryUsd + timeUsd) / beDen) * 100, 1)) : 99.9, risk: pb.risk
    };
  }

  function buildFarmPlan(row, ec) {
    const pb = catPlan(row.category), ch = chainInfo(row.chains), alts = row.chains.filter((c) => c !== ch.chain).slice(0, 2);
    const testT = Math.max(250, Math.round(ec.ticket_usd * 0.1)), coreT = ec.ticket_usd - testT;
    const nph = (ec.net_per_hour >= 0 ? '+$' : '-$') + Math.abs(ec.net_per_hour).toFixed(0) + '/hr';
    return [
      `1. Scope & Setup (${ec.setup_min}m, ~$${Math.max(1, Math.round(ec.gas_usd * 0.25))} gas): Fund a clean wallet on ${ch.chain} (${ch.tier})${alts.length ? ' (also ' + alts.join(', ') + ')' : ''} and verify ${row.name} audits.`,
      `2. Probe Entry (15m, $${testT.toLocaleString('en-US')} test): Execute a small ${pb.action} on ${row.name} and test partial exit to confirm slippage and lockup (${pb.risk}).`,
      `3. Core Sizing (15m, $${coreT.toLocaleString('en-US')} core): Scale to $${ec.ticket_usd.toLocaleString('en-US')} (${((ec.ticket_usd / row.tvl_usd) * 1e4).toFixed(2)} bps of ${fmtMoney(row.tvl_usd)} TVL); budget $${ec.gas_usd.toFixed(0)} gas + $${ec.carry_usd.toFixed(0)} carry over ${ec.hold_days}d.`,
      `4. Category Execution (${ec.weekly_min}m/wk, ${ec.total_hours}h total): ${pb.extra}`,
      `5. Costed Waterfall (${ec.verdict} @ ${nph}): ${fmtMoney(row.launch_value_usd)} Launch P50 x ${row.launch_odds_pct}% odds = ${fmtMoney(ec.gross_ev_usd)} gross minus $${ec.gas_usd.toFixed(0)} gas, $${ec.carry_usd.toFixed(0)} carry, $${ec.time_cost_usd.toFixed(0)} time = ${fmtMoney(ec.net_ev_usd)} net.`,
      `6. Exit Discipline (15m close): Re-check if 7d TVL drops >25% or doubles without boosts (breakeven ${ec.breakeven_pool_pct}% pool); unwind on ${ch.chain} at claim window.`
    ];
  }

  root.RadarEngine = {
    MODEL_SPEC, clamp, lpos, isDeriv, classifyUniverse, fitHuberVal, evalValOos,
    fitOddsLogit, evalOddsOos, bootVal, nearComps, chainInfo,
    computeFarmEconomics, buildFarmPlan, fmtMoney
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);

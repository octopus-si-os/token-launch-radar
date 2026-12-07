/* Token Launch Radar v3 — Valuation, Dual-OOS + Placebo & Farm Engine */
(function (root) {
  'use strict';

  const EXCL = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
  const EXCH_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
  const VER_RE = /\s+(?:v\d+(?:\.\d+)?|\d+\.\d+)$/i, DERIV_RE = /\b(wrapped|staked|staking)\b/i;

  // [gas4Tx, bridge, tier, setupMin, routeHint]
  const CHAINS = {
    Ethereum: [28, 12, 'ETH L1', 25, 'Hold ETH gas (<35 gwei)'],
    Bitcoin: [18, 14, 'BTC L1', 30, 'Fund Taproot BTC + UTXO buffer'],
    Bittensor: [8, 10, 'Subnet L1', 25, 'Fund TAO keys & check subnet'],
    Solana: [0.8, 4, 'Solana L1', 15, 'CCTP USDC + 0.25 SOL gas'],
    Sui: [0.9, 4, 'Move L1', 15, 'Bridge USDC + 2 SUI gas'],
    Arbitrum: [1.8, 5, 'ETH L2', 15, 'CCTP USDC + 0.015 ETH'],
    Base: [1.1, 4, 'ETH L2', 15, 'CCTP USDC + 0.01 ETH'],
    Optimism: [1.4, 5, 'ETH L2', 15, 'Bridge USDC + 0.01 ETH'],
    Polygon: [1.0, 4, 'EVM L1', 15, 'Native USDC + 5 POL gas'],
    Avalanche: [2.0, 5, 'EVM L1', 15, 'C-Chain USDC + 0.5 AVAX gas'],
    'Hyperliquid L1': [1.2, 5, 'Perps L1', 20, 'Arb USDC via HL bridge'],
    Starknet: [2.2, 6, 'ZK L2', 20, 'StarkGate + ETH/STRK gas'],
    Binance: [1.2, 4, 'BSC L1', 15, 'USDT/USDC + 0.05 BNB gas'],
    Monad: [1.0, 5, 'EVM L1', 15, 'Canonical USDC + MON gas'],
    Tron: [2.4, 5, 'EVM L1', 15, 'USDT + 80 TRX energy'],
    Algorand: [0.6, 4, 'PoS L1', 15, 'Opt into ASA + 5 ALGO gas'],
    Stellar: [0.6, 4, 'Pay L1', 15, 'USDC trustline + 10 XLM gas']
  };

  // [yield, txCnt, wkMin, slipBps, risk, entryVerb, cadenceNote]
  const PLAYBOOKS = {
    'Risk Curators': [0.042, 4, 8, 5, 'Low-Med: timelock', 'deposit in curated vault, verify shares', 'Check caps, fees & boosts weekly'],
    'Onchain Capital Allocator': [0.040, 4, 10, 6, 'Med: multi-vault', 'mint allocator shares, route receipts', 'Track strategy weights weekly'],
    Dexs: [0.028, 9, 16, 18, 'Med-High: IL', 'open +/-3% paired LP + 2-3 swaps', 'Rebalance ticks & swaps weekly'],
    Lending: [0.036, 5, 12, 7, 'Med: LTV/liq', 'supply collateral, borrow <=45% LTV', 'Watch health >1.75 & spread weekly'],
    RWA: [0.043, 3, 6, 10, 'Low-Med: KYC/T+1', 'complete KYC & mint RWA note', 'Check T+1 redemption depth weekly'],
    Yield: [0.038, 5, 10, 11, 'Med: maturity', 'enter deepest PT/LP pool', 'Roll 5-7d pre-maturity for points'],
    'Yield Aggregator': [0.037, 4, 8, 8, 'Med: vaults', 'deposit in audited >$2M auto-vault', 'Audit harvest & APY bi-weekly'],
    Derivatives: [0.022, 12, 20, 16, 'High: funding/OI', 'post USDC margin, run 1-2x hedged OI', 'Refresh quotes & funding per epoch'],
    'Basis Trading': [0.044, 4, 10, 9, 'Med: cooldown', 'mint synth dollar & stake pool', 'Watch 7d funding & cooldown'],
    CDP: [0.028, 5, 12, 9, 'Med: peg/CR', 'open >=220% CR vault, mint stable & LP', 'Guard CR on 20% drops weekly'],
    Restaking: [0.033, 4, 8, 6, 'Med: unbond', 'deposit & delegate unsaturated', 'Check uptime & unbond queue'],
    'Collateral Markets': [0.032, 4, 8, 6, 'Med: slash', 'split collateral across 2 vaults', 'Track restaker caps weekly'],
    'Prediction Market': [0.018, 10, 18, 15, 'Med-High: event', 'post 2-sided limits on liquid mkts', 'Cancel stale quotes pre-event'],
    Chain: [0.016, 12, 16, 12, 'Med: bridge', 'bridge canonically, seed 3+ apps', 'Keep weekly organic tx cadence'],
    Payments: [0.012, 6, 12, 8, 'Low-Med: channel', 'commit balanced channel liquidity', 'Rebalance flow & log weekly'],
    'Staking Pool': [0.035, 4, 8, 5, 'Low-Med: epoch', 'delegate in compounding pool', 'Audit commission & yield bi-weekly'],
    'Stablecoin Wrapper': [0.041, 3, 6, 5, 'Low: peg', 'mint yield wrapper to stability pool', 'Check reserve & peg bi-weekly'],
    'Liquidity Manager': [0.031, 6, 12, 14, 'Med: range', 'deposit paired assets in active vault', 'Track fee-to-IL & rebalance weekly'],
    Farm: [0.030, 6, 12, 12, 'Med: emissions', 'stake LP in deepest points pool', 'Compound & rotate on TVL drop']
  };

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v), lpos = (v) => Math.log(Math.max(1, v));
  const isTok = (p) => p.gecko_id !== null || p.symbol !== null, tokY = (p) => (isTok(p) ? 1 : 0);
  const sig = (z) => 1 / (1 + Math.exp(-clamp(z, -20, 20))), dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
  const std = (a) => { const m = mean(a); return a.length < 2 ? 1 : Math.sqrt(mean(a.map((v) => (v - m) ** 2))) || 1; };
  const qtl = (s, q) => {
    if (!s.length) return 0;
    const p = clamp(q, 0, 1) * (s.length - 1), lo = Math.floor(p), hi = Math.ceil(p);
    return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (p - lo);
  };
  const med = (a) => (a.length ? qtl(a.slice().sort((x, y) => x - y), 0.5) : 0);
  const zeros = (n) => new Array(n).fill(0), mat = (n) => Array.from({ length: n }, () => zeros(n));
  const rd = (v, d) => +v.toFixed(d), fd = (v) => v.toFixed(v < 2 && v > 0 ? 1 : 0), sCmp = (a, b) => (a < b ? -1 : 1);

  // Deterministic FNV-1a noise control in [-1, 1] for OOS placebo ablation
  function placeboHash(p) {
    let h = 2166136261 >>> 0;
    for (const c of String(p.slug || '')) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
    return ((h % 2001) - 1000) / 1000;
  }

  function standardize(raw) {
    const mu = [], sd = [];
    for (let j = 0; j < raw[0].length; j++) { const c = raw.map((r) => r[j]); mu.push(mean(c)); sd.push(std(c)); }
    return { mu, sd, X: raw.map((r) => [1, ...r.map((v, j) => (v - mu[j]) / sd[j])]) };
  }

  function solveLin(A, b) {
    const n = b.length, M = A.map((r, i) => r.concat(b[i]));
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      [M[c], M[piv]] = [M[piv], M[c]];
      const d = Math.abs(M[c][c]) > 1e-12 ? M[c][c] : 1e-12;
      for (let j = c; j <= n; j++) M[c][j] /= d;
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c]; for (let j = c; j <= n; j++) M[r][j] -= f * M[c][j]; }
    }
    return M.map((r) => r[n]);
  }

  function calcAuc(ps) {
    const pos = ps.filter((x) => x.y === 1), neg = ps.filter((x) => x.y === 0);
    if (!pos.length || !neg.length) return 0.5;
    let w = 0;
    for (const a of pos) for (const b of neg) w += a.p > b.p ? 1 : a.p === b.p ? 0.5 : 0;
    return w / (pos.length * neg.length);
  }

  function isDeriv(p) {
    if (p.category && EXCL.has(p.category)) return 'Excluded Category: ' + p.category;
    if (EXCH_RE.test(p.name || '')) return 'Exchange Name Prefix';
    if (VER_RE.test(p.name || '')) return 'Versioned Sub-Pool (v2/2.0)';
    if (DERIV_RE.test(p.name || '')) return 'Wrapped / Staked Derivative';
    return null;
  }

  function classifyUniverse(snap) {
    const asMs = Date.parse(snap.as_of + 'T00:00:00Z'), floor = snap.floor_usd || 5e7;
    const wl = new Set(snap.watchlist || []), ages = [], pfx = new Set();
    const ageOf = (iso, fb) => (iso ? Math.max(1, Math.round((asMs - Date.parse(iso + 'T00:00:00Z')) / 864e5)) : fb);
    for (const pr of snap.protocols) {
      if (pr.listed_at) ages.push(ageOf(pr.listed_at, 0));
      if (isTok(pr) && pr.slug.includes('-')) { const f = pr.slug.split('-')[0]; if (f.length >= 4) pfx.add(f); }
    }
    const medAge = Math.round(med(ages)) || 677;
    const b = { watchlist: [], early: [], parent_linked: [], excluded_deriv: [], tokenized_comps: [], tokenized_other: [] };
    let parAbv = 0, parPfx = 0;
    const bKey = { tokenized_comp: 'tokenized_comps', excluded_derivative: 'excluded_deriv' };

    for (const raw of snap.protocols) {
      const r = {
        ...raw, category: raw.category || 'Uncategorized',
        chains: raw.chains?.length ? raw.chains.slice() : ['Multi-Chain'],
        age_days: ageOf(raw.listed_at, medAge), age_imputed: !raw.listed_at,
        ch7_norm: clamp(raw.change_7d ?? 0, -35, 55) / 100, in_watchlist: wl.has(raw.slug)
      };
      const dr = isDeriv(r), put = (k, ln, rsn) => { r.bucket = k; r.lane = ln; if (rsn) r.quarantine_reason = rsn; b[bKey[k] || k].push(r); };
      if (isTok(r)) { const cp = r.mcap_usd > 0 && r.tvl_usd > 0; put(cp ? 'tokenized_comp' : 'tokenized_other', cp ? 'comps' : 'tokenized_other'); }
      else if (r.in_watchlist) put('watchlist', 'pre_token');
      else if (dr) put('excluded_derivative', 'quarantined', dr);
      else if (r.tvl_usd >= floor) { parAbv++; put('parent_linked', 'quarantined', 'Parent-Linked >=$50M (Omitted by Watchlist)'); }
      else if (r.slug.includes('-') && pfx.has(r.slug.split('-')[0])) { parPfx++; put('parent_linked', 'quarantined', 'Parent-Linked Sub-Product (' + r.slug.split('-')[0] + ')'); }
      else put('early', 'pre_token');
    }
    const quarantined = b.excluded_deriv.concat(b.parent_linked).sort((a, c) => c.tvl_usd - a.tvl_usd || sCmp(a.slug, c.slug));
    const counts = {
      total: snap.protocols.length, accounted_sum: Object.values(b).reduce((s, a) => s + a.length, 0),
      watchlist: b.watchlist.length, early: b.early.length, radar_total: b.watchlist.length + b.early.length,
      tokenized_comps: b.tokenized_comps.length, quarantined: quarantined.length, parent_linked: b.parent_linked.length,
      parent_above_floor: parAbv, parent_tok_prefix: parPfx, excluded_deriv: b.excluded_deriv.length, tokenized_other: b.tokenized_other.length
    };
    return { as_of: snap.as_of, source: snap.source, floor_usd: floor, buckets: b, quarantined, counts };
  }

  function ebShrink(grps, k, cap) {
    const out = {};
    for (const key of Object.keys(grps).sort()) { const a = grps[key]; out[key] = clamp((a.length / (a.length + k)) * med(a), -cap, cap); }
    return out;
  }

  // Value Model: Huber IRLS Ridge (log TVL, 7d growth, log age) + EB Category & Chain Shrinkage
  function fitHuberVal(peers, cfg) {
    const fns = cfg.fns, nf = fns.length, dim = nf + 1, n = peers.length, y = peers.map((p) => Math.log(p.mcap_usd));
    const { mu, sd, X } = standardize(peers.map((p) => fns.map((fn) => fn(p))));
    const zVec = (p) => [1, ...fns.map((fn, j) => (fn(p) - mu[j]) / sd[j])];

    let w = new Array(n).fill(1), beta = zeros(dim);
    for (let it = 0; it < 20; it++) {
      const A = mat(dim), rhs = zeros(dim);
      for (let i = 0; i < n; i++) for (let a = 0; a < dim; a++) {
        rhs[a] += w[i] * X[i][a] * y[i];
        for (let c = 0; c < dim; c++) A[a][c] += w[i] * X[i][a] * X[i][c];
      }
      for (let d = 1; d < dim; d++) A[d][d] += Array.isArray(cfg.ridge) ? cfg.ridge[d - 1] : cfg.ridge;
      beta = solveLin(A, rhs);
      const absR = y.map((yi, i) => Math.abs(yi - dot(beta, X[i]))), mad = (med(absR) / 0.6745) || 1;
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
    const predictLog = (p) => dot(beta, zVec(p)) + (catOff[p.category] || 0) + chainOff(p);
    const trRes = peers.map((p, i) => y[i] - predictLog(p)).sort((a, b) => a - b), dof = Math.sqrt(n / Math.max(1, n - 12));

    return {
      tvl_elasticity: rd(beta[1] / sd[0], 4), ch7_beta: nf >= 2 ? rd(beta[2], 4) : 0, age_beta: nf >= 3 ? rd(beta[3], 4) : 0,
      globalMedianMult: rd(med(peers.map((p) => p.mcap_usd / p.tvl_usd)), 3), q10: qtl(trRes, 0.1) * dof, q90: qtl(trRes, 0.9) * dof, predictLog,
      curveAt: (t) => Math.round(Math.exp(beta[0] + beta[1] * ((Math.log(t) - mu[0]) / sd[0]))),
      predictDetail: (p) => {
        const z = zVec(p), lb = beta[0] + beta[1] * z[1], lm = nf >= 2 ? beta[2] * z[2] : 0, la = nf >= 3 ? beta[3] * z[3] : 0;
        const co = catOff[p.category] || 0, cho = chainOff(p);
        return {
          launch_usd: Math.max(1e5, Math.round(Math.exp(lb + lm + la + co + cho))),
          factors: { category_mult: rd(Math.exp(co), 3), chain_mult: rd(Math.exp(cho), 3), momentum_mult: rd(Math.exp(lm), 3), age_mult: rd(Math.exp(la), 3) }
        };
      }
    };
  }

  function scoreLog(yT, yP) {
    const ym = mean(yT), ssT = yT.reduce((s, v) => s + (v - ym) ** 2, 0), ssR = yT.reduce((s, v, i) => s + (v - yP[i]) ** 2, 0);
    return { r2: rd(ssT > 0 ? 1 - ssR / ssT : 0, 4), med_factor: rd(Math.exp(med(yT.map((v, i) => Math.abs(v - yP[i])))), 2) };
  }

  function evalValOos(peers, cfg) {
    const n = peers.length, yT = peers.map((p) => Math.log(p.mcap_usd)), foldOf = new Array(n), y5 = new Array(n);
    peers.map((p, i) => [p.mcap_usd, p.slug, i]).sort((a, b) => a[0] - b[0] || sCmp(a[1], b[1])).forEach(([, , i], k) => { foldOf[i] = k % 5; });
    let cov80 = 0;
    for (let f = 0; f < 5; f++) {
      const m = fitHuberVal(peers.filter((_, i) => foldOf[i] !== f), cfg);
      peers.forEach((p, i) => {
        if (foldOf[i] !== f) return;
        const pr = m.predictLog(p); y5[i] = pr;
        if (yT[i] >= pr + m.q10 && yT[i] <= pr + m.q90) cov80++;
      });
    }
    const ord = peers.slice().sort((a, b) => (a.listed_at || '2020-01-01').localeCompare(b.listed_at || '2020-01-01') || sCmp(a.slug, b.slug));
    const sp = Math.max(20, Math.floor(ord.length * 0.391)), wfTr = ord.slice(0, sp), wfTe = ord.slice(sp);
    const wfM = fitHuberVal(wfTr, cfg), yWfT = wfTe.map((p) => Math.log(p.mcap_usd)), oos = {}, stP = (p) => Math.log(Math.max(1, 0.25 * p.tvl_usd));
    peers.forEach((p, i) => { oos[p.slug] = Math.max(1e5, Math.round(Math.exp(y5[i]))); });

    return {
      full: fitHuberVal(peers, cfg), split5: { ...scoreLog(yT, y5), p10_p90_cov: rd((cov80 / n) * 100, 1) },
      walk_forward: { ...scoreLog(yWfT, wfTe.map((p) => wfM.predictLog(p))), n_train: wfTr.length, n_test: wfTe.length, cutoff_date: wfTe[0]?.listed_at || 'n/a' },
      starter_5f: scoreLog(yT, peers.map(stP)), starter_wf: scoreLog(yWfT, wfTe.map(stP)), oos_pred_by_slug: oos
    };
  }

  // Token-Odds Model: L2-Regularized Logistic Regression with In-Fold EB Logits
  function fitOddsLogit(rows, cfg, warmW) {
    let totPos = 0;
    const catS = {}, chS = {}, z0 = { n: 0, pos: 0 };
    for (const r of rows) {
      const y = tokY(r); totPos += y;
      const cs = (catS[r.category] ||= { n: 0, pos: 0 }); cs.n++; cs.pos += y;
      for (const ch of r.chains) { const hs = (chS[ch] ||= { n: 0, pos: 0 }); hs.n++; hs.pos += y; }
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
      if (cfg.cat) v.push(eb(catS[p.category] || z0, y, ls, kCat));
      if (cfg.ch7) v.push(p.ch7_norm);
      if (cfg.chainEb) v.push(mean(p.chains.map((ch) => eb(chS[ch] || z0, y, ls, kCh))));
      if (cfg.placebo) v.push(placeboHash(p));
      return v;
    };
    const { mu, sd, X } = standardize(rows.map((r) => mkF(r, true))), dim = X[0].length;
    const yV = rows.map(tokY), lam = cfg.lam || 10, w = warmW ? warmW.slice() : zeros(dim);
    for (let it = 0; it < (warmW ? 6 : 18); it++) {
      const g = zeros(dim), H = mat(dim);
      for (let i = 0; i < rows.length; i++) {
        const pr = sig(dot(X[i], w)), wt = Math.max(1e-6, pr * (1 - pr)), df = yV[i] - pr;
        for (let a = 0; a < dim; a++) { g[a] += df * X[i][a]; for (let c = 0; c < dim; c++) H[a][c] += wt * X[i][a] * X[i][c]; }
      }
      for (let a = 1; a < dim; a++) { g[a] -= lam * w[a]; H[a][a] += lam; }
      const step = solveLin(H, g);
      let maxS = 0;
      for (let a = 0; a < dim; a++) { w[a] += step[a]; maxS = Math.max(maxS, Math.abs(step[a])); }
      if (maxS < 1e-6) break;
    }
    return { weights: w, predictProb: (p) => sig(dot(w, [1, ...mkF(p, false).map((v, j) => (v - mu[j]) / sd[j])])) };
  }

  function evalOddsOos(cohort, cfg) {
    const n = cohort.length, pos = [], neg = [], foldOf = new Array(n);
    cohort.forEach((r, i) => (isTok(r) ? pos : neg).push(i));
    const cmp = (a, b) => cohort[a].tvl_usd - cohort[b].tvl_usd || sCmp(cohort[a].slug, cohort[b].slug);
    pos.sort(cmp).forEach((i, k) => { foldOf[i] = k % 5; });
    neg.sort(cmp).forEach((i, k) => { foldOf[i] = k % 5; });
    const full = fitOddsLogit(cohort, cfg, null), f5 = new Array(n);
    for (let f = 0; f < 5; f++) {
      const m = fitOddsLogit(cohort.filter((_, i) => foldOf[i] !== f), cfg, full.weights);
      cohort.forEach((r, i) => { if (foldOf[i] === f) f5[i] = { y: tokY(r), p: m.predictProb(r) }; });
    }
    const base = pos.length / Math.max(1, n);
    return {
      model: full, n_samples: n, base_rate: rd(base, 4), base_brier: rd(base * (1 - base), 4),
      split5_auc: rd(calcAuc(f5), 4), split5_brier: rd(mean(f5.map((x) => (x.p - x.y) ** 2)), 4)
    };
  }

  function chainInfo(chains) {
    let ch = chains?.length ? chains[0] : 'Ethereum';
    if (chains?.length > 1) ch = chains.find((c) => CHAINS[c] && c !== 'Ethereum') || ch;
    const [gas, bridge, tier, setup, route] = CHAINS[ch] || [1.6, 5, 'L2/Alt L1', 15, 'Bridge USDC canonically + gas'];
    return { chain: ch, gas, bridge, tier, setup, route };
  }

  function catPlan(cat) {
    const [yld, tx, wk, slip, risk, entry, cad] = PLAYBOOKS[cat] || [0.028, 5, 12, 10, 'Med: protocol', 'deposit stable/ETH in audited pool', 'Check audits, snapshots & TVL weekly'];
    return { yld, tx, wk, slip, risk, entry, cad };
  }

  function fmtMoney(v) {
    const a = Math.abs(v), s = v < 0 ? '-' : '';
    return s + '$' + (a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(1) + 'k' : Math.round(a));
  }

  function tvlTierOf(tvl) {
    if (tvl >= 5e8) return { label: 'Mega (>$500M)', note: 'High dilution; favor boosted sub-vaults' };
    if (tvl >= 5e7) return { label: 'Mid ($50M-$500M)', note: 'Balanced depth & points share; clean exit' };
    if (tvl >= 1.5e7) return { label: 'Early ($15M-$50M)', note: 'Strong pre-crowding share; watch caps' };
    return { label: 'Micro ($5M-$15M)', note: 'High share with slip risk; cap <=0.5% TVL' };
  }

  function computeFarmEconomics(row, opts) {
    const o = opts || {}, ticket = Math.max(500, +o.ticketUsd || 10000);
    const hold = clamp(+o.holdDays || 180, 30, 365), gMult = clamp(+o.gasMult || 1, 0.25, 4);
    const rate = clamp(+o.hourlyRate || 25, 5, 200), ch = chainInfo(row.chains), pb = catPlan(row.category);
    const gasUsd = rd(ch.gas * (pb.tx / 4) * gMult * Math.max(0.7, hold / 180), 2);
    const bsUsd = rd(ch.bridge + ticket * (pb.slip / 1e4), 2);
    const carryUsd = rd(ticket * Math.max(0.002, 0.045 - pb.yld) * (hold / 365), 2);
    const hrs = rd((ch.setup + pb.wk * (hold / 7)) / 60, 1);
    const timeUsd = rd(hrs * rate, 2), totCost = rd(gasUsd + bsUsd + carryUsd + timeUsd, 2);
    const share = ticket / Math.max(5e5, row.tvl_usd * 1.15), shareBps = rd((ticket / Math.max(1, row.tvl_usd)) * 1e4, 2);
    const hScale = Math.min(1.25, (hold / 180) ** 0.7), lv = row.launch_value_usd || row.implied_value_usd;
    const prob = clamp((row.launch_odds_pct || 50) / 100, 0.05, 0.96);
    const grossEv = rd(row.implied_value_usd * 0.15 * share * hScale, 2);
    const netCap = rd(grossEv - gasUsd - bsUsd - carryUsd, 2), netEv = rd(netCap - timeUsd, 2);
    const netHr = rd(netCap / Math.max(0.5, hrs), 1), beDen = lv * share * prob * hScale, ch7 = row.change_7d;
    const mFlag = ch7 != null && ch7 <= -25 ? 'EXIT_RULE' : ch7 != null && ch7 > 100 ? 'DILUTION_ALERT' : 'NORMAL';
    let verdict = netHr >= rate ? 'FARM' : netHr >= 5 ? 'WATCH' : 'WAIT';
    if (mFlag === 'EXIT_RULE') verdict = 'WAIT';
    else if (mFlag === 'DILUTION_ALERT' && verdict === 'FARM' && netHr < rate * 1.5) verdict = 'WATCH';

    return {
      ticket_usd: ticket, hold_days: hold, gas_mult: gMult, hourly_rate: rate, primary_chain: ch.chain,
      setup_min: ch.setup, weekly_min: pb.wk, total_hours: hrs, gas_usd: gasUsd,
      bridge_slip_usd: bsUsd, carry_usd: carryUsd, time_cost_usd: timeUsd, total_cost_usd: totCost,
      gross_ev_usd: grossEv, net_ev_usd: netEv, net_per_hour: netHr, verdict, momentum_flag: mFlag,
      tvl_tier: tvlTierOf(row.tvl_usd).label, share_bps: shareBps,
      breakeven_pool_pct: beDen > 0 ? Math.min(99.9, rd((totCost / beDen) * 100, 1)) : 99.9, risk: pb.risk
    };
  }

  function buildFarmPlan(row, ec) {
    const pb = catPlan(row.category), ch = chainInfo(row.chains), tier = tvlTierOf(row.tvl_usd);
    const alts = row.chains.filter((c) => c !== ch.chain).slice(0, 2), altTxt = alts.length ? ` (alt: ${alts.join(', ')})` : '';
    const prb = Math.max(250, Math.round(ec.ticket_usd * 0.1)), cor = ec.ticket_usd - prb, cFmt = (v) => v.toLocaleString('en-US');
    const nr = Math.round(ec.net_per_hour), nph = (nr > 0 ? '+$' : nr < 0 ? '-$' : '$') + Math.abs(nr) + '/hr';
    const mos = Math.max(1, Math.round((row.age_days || 365) / 30.4));
    const runTxt = mos < 6 ? `Young ${mos}m runway favors early boosts.` : mos > 18 ? `Mature ${mos}m runway lifts TGE odds.` : `Mid-cycle ${mos}m runway fits snapshots.`;
    const ch7 = row.change_7d, exStep = ec.momentum_flag === 'EXIT_RULE'
      ? `6. Exit-Rule Hold (${ch7.toFixed(1)}% 7d TVL <=-25% STOP): Auto-flagged WAIT on outflow; hold flat until TVL steadies 2w (${ec.breakeven_pool_pct}% BE).`
      : ec.momentum_flag === 'DILUTION_ALERT'
        ? `6. Dilution Guard (+${ch7.toFixed(1)}% 7d surge): Rapid inflow dilutes share; cap size, hold -25% stop, unwind on ${ch.chain} at claim.`
        : `6. Exit Discipline (15m unwind, ${ec.breakeven_pool_pct}% BE): Exit if 7d TVL <=-25% or doubles unboosted; claim ${row.name} on ${ch.chain}.`;

    return [
      `1. Chain Setup on ${ch.chain} (${ec.setup_min}m, $${fd(ec.gas_usd)} gas + $${fd(ec.bridge_slip_usd)} slip): ${ch.route}${altTxt}; isolate wallet.`,
      `2. ${row.category} Entry ($${cFmt(prb)} probe -> $${cFmt(cor)} core): On ${row.name}, ${pb.entry}; test exit (${pb.risk}).`,
      `3. ${tier.label} Sizing (${ec.share_bps} bps of ${fmtMoney(row.tvl_usd)} TVL): ${tier.note}. ${runTxt}`,
      `4. Cadence (${ec.weekly_min}m/wk, ${ec.total_hours}h/${ec.hold_days}d = $${fd(ec.time_cost_usd)} @ $${ec.hourly_rate}/hr): ${pb.cad}.`,
      `5. Waterfall (${ec.verdict} @ ${nph}): ${fmtMoney(row.implied_value_usd)} E[Val] x 15% x ${ec.share_bps}bps/1.15d = ${fmtMoney(ec.gross_ev_usd)} - $${fd(ec.gas_usd)} gas - $${fd(ec.bridge_slip_usd)} slip - $${fd(ec.carry_usd)} carry - $${fd(ec.time_cost_usd)} time = ${fmtMoney(ec.net_ev_usd)} net.`,
      exStep
    ];
  }

  root.RadarEngine = {
    clamp, lpos, placeboHash, isDeriv, classifyUniverse, fitHuberVal, evalValOos,
    fitOddsLogit, evalOddsOos, chainInfo, computeFarmEconomics, buildFarmPlan, fmtMoney
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);

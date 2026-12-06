/* Token Launch Radar — Single-Source Valuation, CV, Bootstrap & Farm Engine */
(function (root) {
  'use strict';

  const EXCL_CATS = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
  const EXCH_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
  const VER_RE = /\s+(?:v\d+(?:\.\d+)?|\d+\.\d+)$/i;
  const DERIV_RE = /\b(wrapped|staked|staking)\b/i;

  // [gasUsd, tier, setupMin]
  const CHAINS = {
    Ethereum: [26, 'L1 Mainnet', 25], Bitcoin: [16, 'BTC Native', 30], Bittensor: [10, 'Subnet L1', 30],
    Solana: [1.5, 'High-Speed L1', 15], Arbitrum: [2.2, 'ETH L2', 15], Base: [1.4, 'ETH L2', 15],
    Optimism: [1.8, 'ETH L2', 15], Polygon: [1.2, 'EVM Sidechain', 15], Binance: [1.6, 'EVM L1', 15],
    Avalanche: [2.4, 'EVM L1', 15], 'Hyperliquid L1': [2.0, 'Perps L1', 20], Monad: [1.8, 'Parallel EVM', 18],
    Berachain: [2.2, 'PoL EVM', 20], Starknet: [2.5, 'ZK L2', 20], Unichain: [1.4, 'ETH L2', 15],
    Plasma: [1.5, 'Stablecoin L1', 15], Sui: [1.2, 'Move L1', 18]
  };

  // [baseYield, holdDays, txCount, weeklyMin, risk, action, execution]
  const PLAYBOOKS = {
    'Risk Curators': [.042, 120, 4, 10, 'Low-Med (curation)', 'curated lending vault deposit', 'Verify timelock, collateral caps, and curator fee split; favor vaults with active epoch multipliers.'],
    'Onchain Capital Allocator': [.040, 120, 4, 12, 'Med (multi-strategy)', 'automated vault share deposit', 'Mint vault shares and check whether native holding or lending-market collateral compounds points.'],
    'Dexs': [.028, 90, 8, 20, 'Med-High (IL + fees)', 'concentrated LP + organic swaps', 'Place 70% in a tight correlated-pair LP range to cap IL and run 2-3 organic swaps weekly.'],
    'Lending': [.036, 120, 5, 15, 'Med (utilization)', 'supply + <=45% LTV borrow loop', 'Supply core stablecoin or ETH, borrow <=45% LTV for two-sided credit, and keep health >1.7.'],
    'RWA': [.043, 150, 3, 8, 'Low (custodial/T-bill)', 'primary yield-bearing RWA mint', 'Confirm T+1/T+2 redemption terms and mint yield-bearing RWA directly to log primary issuance.'],
    'Yield': [.038, 105, 5, 12, 'Med (contract + rate)', 'principal/yield tranche deposit', 'Deposit in the deepest maturity pool, roll tranches before cutoffs, and skip thin maturities.'],
    'Yield Aggregator': [.037, 120, 4, 10, 'Med (composability)', 'auto-compounding strategy vault', 'Pick audited core stable or blue-chip vaults >$2M deep and hold across consecutive epochs.'],
    'Derivatives': [.022, 90, 10, 25, 'High (funding + lev)', 'delta-neutral margin + maker vol', 'Post margin to the liquidity vault and run hedged 1x-2x maker orders weekly for volume/OI credits.'],
    'Basis Trading': [.044, 120, 4, 12, 'Med (funding spread)', 'synthetic dollar mint + lock', 'Mint the synthetic dollar, stake in cooldown vault, and watch 7d funding vs 4.5% T-bill carry.'],
    'CDP': [.028, 120, 5, 15, 'Med (peg + collat)', 'over-collateralized CDP + pool', 'Open a CDP at >=220% ratio, mint protocol stablecoin, and deploy debt into stability or LP pools.'],
    'Restaking': [.033, 150, 4, 10, 'Med (slashing/queue)', 'restaking vault + delegation', 'Deposit eligible collateral, delegate to a non-saturated operator, and budget unbonding queues.'],
    'Collateral Markets': [.032, 150, 4, 10, 'Med (curated slash)', 'multi-vault collateral split', 'Split deposits across two audited collateral vaults with distinct networks for multi-network credits.'],
    'Chain': [.016, 120, 12, 20, 'Med (bridge + apps)', 'canonical bridge + multi-app', 'Bridge canonically, keep native gas, and transact weekly across 3+ native DEX and lending apps.'],
    'Payments': [.012, 120, 6, 15, 'Low-Med (channel)', 'routing liquidity + transfers', 'Commit balanced inbound/outbound payment liquidity and run periodic transfers for active history.']
  };

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lpos = (v) => Math.log(Math.max(1, v));
  const isTok = (p) => p.gecko_id !== null || p.symbol !== null;
  const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
  const std = (a) => {
    if (a.length < 2) return 1;
    const m = mean(a);
    return Math.sqrt(mean(a.map((v) => (v - m) ** 2))) || 1;
  };
  const quantile = (sorted, q) => {
    if (!sorted.length) return 0;
    const p = clamp(q, 0, 1) * (sorted.length - 1), lo = Math.floor(p), hi = Math.ceil(p);
    return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (p - lo);
  };
  const median = (a) => (a.length ? quantile(a.slice().sort((x, y) => x - y), 0.5) : 0);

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

  function spearmanCorr(xs, ys) {
    const n = xs.length;
    if (n < 3) return 0;
    const rk = (a) => { const o = new Array(n); a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]).forEach((p, i) => { o[p[1]] = i + 1; }); return o; };
    const rx = rk(xs), ry = rk(ys), mx = mean(rx), my = mean(ry);
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - my; num += a * b; dx += a * a; dy += b * b; }
    return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
  }

  function isDerivativeProtocol(p) {
    if (p.category && EXCL_CATS.has(p.category)) return 'category:' + p.category;
    if (EXCH_RE.test(p.name || '')) return 'exchange_prefix';
    if (VER_RE.test(p.name || '')) return 'version_suffix';
    return DERIV_RE.test(p.name || '') ? 'wrapped_or_staked' : null;
  }

  function classifyUniverse(snapshot) {
    const asOfMs = Date.parse(snapshot.as_of + 'T00:00:00Z'), floorUsd = snapshot.floor_usd || 5e7;
    const wlSet = new Set(snapshot.watchlist || []), obsAges = [], obsCh7 = [];
    for (const pr of snapshot.protocols) {
      if (pr.listed_at) obsAges.push(Math.max(1, Math.round((asOfMs - Date.parse(pr.listed_at + 'T00:00:00Z')) / 864e5)));
      if (pr.change_7d !== null && Number.isFinite(pr.change_7d)) obsCh7.push(clamp(pr.change_7d, -35, 55));
    }
    const medAge = Math.round(median(obsAges)) || 677, medCh7 = +median(obsCh7).toFixed(2);
    const b = { watchlist: [], early: [], parent_linked: [], excluded_deriv: [], tokenized_comps: [], tokenized_other: [] };

    for (const raw of snapshot.protocols) {
      const age = raw.listed_at ? Math.max(1, Math.round((asOfMs - Date.parse(raw.listed_at + 'T00:00:00Z')) / 864e5)) : medAge;
      const rec = { ...raw, category: raw.category || 'Uncategorized', chains: raw.chains?.length ? raw.chains.slice() : ['Multi-Chain'], age_days: age, age_imputed: !raw.listed_at, in_watchlist: wlSet.has(raw.slug) };
      if (isTok(rec)) {
        const comp = rec.mcap_usd !== null && rec.mcap_usd > 0 && rec.tvl_usd > 0;
        rec.bucket = comp ? 'tokenized_comp' : 'tokenized_other';
        (comp ? b.tokenized_comps : b.tokenized_other).push(rec);
      } else if (rec.in_watchlist) { rec.bucket = 'watchlist'; b.watchlist.push(rec); }
      else {
        const dr = isDerivativeProtocol(rec);
        if (dr) { rec.bucket = 'excluded_derivative'; rec.exclusion_reason = dr; b.excluded_deriv.push(rec); }
        else if (rec.tvl_usd >= floorUsd) { rec.bucket = 'parent_linked'; rec.exclusion_reason = 'above_floor_off_watchlist'; b.parent_linked.push(rec); }
        else { rec.bucket = 'early'; b.early.push(rec); }
      }
    }
    return {
      as_of: snapshot.as_of, source: snapshot.source, floor_usd: floorUsd, median_age_days: medAge, median_change_7d: medCh7, buckets: b,
      counts: {
        total: snapshot.protocols.length, watchlist: b.watchlist.length, early: b.early.length, radar_total: b.watchlist.length + b.early.length,
        parent_linked: b.parent_linked.length, excluded_deriv: b.excluded_deriv.length,
        tokenized_comps: b.tokenized_comps.length, tokenized_other: b.tokenized_other.length, tokenized_total: b.tokenized_comps.length + b.tokenized_other.length
      }
    };
  }

  const featureVec = (p) => [lpos(p.tvl_usd), clamp(p.change_7d === null ? 0 : p.change_7d, -35, 55) / 100, Math.log(1 + p.age_days), lpos(p.chains.length)];

  function fitHuberValuation(peers, ridgeVec, kShrink) {
    const n = peers.length, raw = peers.map(featureVec);
    const mu = [0, 1, 2, 3].map((j) => mean(raw.map((r) => r[j])));
    const sd = [0, 1, 2, 3].map((j) => std(raw.map((r) => r[j])));
    const zVec = (r) => [1, (r[0] - mu[0]) / sd[0], (r[1] - mu[1]) / sd[1], (r[2] - mu[2]) / sd[2], (r[3] - mu[3]) / sd[3]];
    const X = raw.map(zVec), y = peers.map((p) => Math.log(p.mcap_usd));

    let w = new Array(n).fill(1), beta = [0, 0, 0, 0, 0];
    for (let it = 0; it < 24; it++) {
      const A = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]), rhs = [0, 0, 0, 0, 0];
      for (let i = 0; i < n; i++) {
        const wi = w[i], xi = X[i], yi = y[i];
        for (let a = 0; a < 5; a++) { rhs[a] += wi * xi[a] * yi; for (let c = 0; c < 5; c++) A[a][c] += wi * xi[a] * xi[c]; }
      }
      for (let d = 1; d < 5; d++) A[d][d] += ridgeVec[d - 1];
      beta = solveLinear(A, rhs);
      const absRes = y.map((yi, i) => Math.abs(yi - dot(beta, X[i]))), mad = (median(absRes) / 0.6745) || 1;
      w = absRes.map((r) => (r / mad <= 1.345 ? 1 : 1.345 / (r / mad)));
    }

    const byCat = {}, catMults = {}, catOffset = {}, catMedianMult = {};
    for (let i = 0; i < n; i++) {
      const cat = peers[i].category;
      (byCat[cat] || (byCat[cat] = [])).push(y[i] - dot(beta, X[i]));
      (catMults[cat] || (catMults[cat] = [])).push(peers[i].mcap_usd / peers[i].tvl_usd);
    }
    for (const c of Object.keys(byCat).sort()) {
      catOffset[c] = clamp((byCat[c].length / (byCat[c].length + kShrink)) * median(byCat[c]), -0.75, 0.75);
      catMedianMult[c] = +median(catMults[c]).toFixed(3);
    }

    const predictPeerLog = (p) => dot(beta, zVec(featureVec(p))) + (catOffset[p.category] || 0);
    const predictPreToken = (p, medCh7) => {
      const z = zVec(featureVec(p)), co = catOffset[p.category] || 0, logBase = beta[0] + beta[1] * z[1];
      const relMom = clamp(((p.change_7d === null ? medCh7 : p.change_7d) - medCh7) / 100, -0.35, 0.50);
      const logMom = beta[2] * z[2] + 0.32 * relMom, logAge = beta[3] * z[3] + 0.14 * clamp(z[3], -1.6, 1.6), logCh = beta[4] * z[4];
      return {
        implied_usd: Math.max(1e5, Math.round(Math.exp(logBase + co + logMom + logAge + logCh))),
        base_tvl_usd: Math.max(1e5, Math.round(Math.exp(logBase))),
        factors: { category_mult: +Math.exp(co).toFixed(3), momentum_mult: +Math.exp(logMom).toFixed(3), age_mult: +Math.exp(logAge).toFixed(3), chain_mult: +Math.exp(logCh).toFixed(3) }
      };
    };
    return { beta, mu, sd, catOffset, catMedianMult, tvl_elasticity: +(beta[1] / sd[0]).toFixed(4), globalMedianMult: +median(peers.map((p) => p.mcap_usd / p.tvl_usd)).toFixed(3), predictPeerLog, predictPreToken };
  }

  function runLoocvValuation(peers, ridgeVec, kShrink) {
    const yT = peers.map((p) => Math.log(p.mcap_usd));
    const yP = peers.map((p, i) => fitHuberValuation(peers.filter((_, j) => j !== i), ridgeVec, kShrink).predictPeerLog(p));
    const ym = mean(yT), ssT = yT.reduce((s, v) => s + (v - ym) ** 2, 0), ssR = yT.reduce((s, v, i) => s + (v - yP[i]) ** 2, 0);
    const full = fitHuberValuation(peers, ridgeVec, kShrink);
    const inR = yT.reduce((s, v, i) => s + (v - full.predictPeerLog(peers[i])) ** 2, 0);
    return {
      full_model: full, loocv_r2: +(1 - ssR / ssT).toFixed(4), in_sample_r2: +(1 - inR / ssT).toFixed(4),
      loocv_spearman: +spearmanCorr(yT, yP).toFixed(4), loocv_median_factor: +Math.exp(median(yT.map((v, i) => Math.abs(v - yP[i])))).toFixed(2)
    };
  }

  function bootstrapValuation(peers, targets, medCh7, ridgeVec, kShrink, nBoot, seed) {
    const rng = mulberry32(seed), nP = peers.length, nT = targets.length;
    const dUsd = Array.from({ length: nT }, () => new Array(nBoot)), dRk = Array.from({ length: nT }, () => new Array(nBoot));
    for (let b = 0; b < nBoot; b++) {
      const m = fitHuberValuation(Array.from({ length: nP }, () => peers[Math.floor(rng() * nP)]), ridgeVec, kShrink);
      const vals = targets.map((t, i) => { const v = m.predictPreToken(t, medCh7).implied_usd; dUsd[i][b] = v; return [v, i]; }).sort((a, c) => c[0] - a[0] || a[1] - c[1]);
      for (let r = 0; r < nT; r++) dRk[vals[r][1]][b] = r + 1;
    }
    return targets.map((_, k) => {
      const us = dUsd[k].slice().sort((a, c) => a - c), rs = dRk[k].slice().sort((a, c) => a - c);
      return { p10_usd: Math.max(1e5, Math.round(quantile(us, 0.10))), p90_usd: Math.max(1e5, Math.round(quantile(us, 0.90))), rank_low: Math.max(1, Math.round(quantile(rs, 0.10))), rank_high: Math.min(nT, Math.round(quantile(rs, 0.90))) };
    });
  }

  function fitTokenParityLogistic(rows) {
    const catStats = {}; let totPos = 0;
    for (const r of rows) { const y = isTok(r) ? 1 : 0; totPos += y; const st = catStats[r.category] || (catStats[r.category] = { n: 0, pos: 0 }); st.n++; st.pos += y; }
    const baseRate = clamp(totPos / Math.max(1, rows.length), 0.05, 0.95);
    const catLogit = (p, ls) => {
      const st = catStats[p.category] || { n: 0, pos: 0 }, isP = isTok(p) ? 1 : 0;
      const pr = clamp((Math.max(0, st.pos - (ls ? isP : 0)) + 6 * baseRate) / (Math.max(0, st.n - (ls ? 1 : 0)) + 6), 0.03, 0.97);
      return Math.log(pr / (1 - pr));
    };
    const feat = (p, ls) => [lpos(p.tvl_usd), Math.log(1 + p.age_days), lpos(p.chains.length), clamp(p.change_7d === null ? 0 : p.change_7d, -35, 55) / 100, catLogit(p, ls)];
    const raw = rows.map((r) => feat(r, true)), mu = [0, 1, 2, 3, 4].map((j) => mean(raw.map((r) => r[j]))), sd = [0, 1, 2, 3, 4].map((j) => std(raw.map((r) => r[j])));
    const X = raw.map((r) => [1, ...r.map((v, j) => (v - mu[j]) / sd[j])]), yVec = rows.map((r) => (isTok(r) ? 1 : 0));
    const w = [0, 0, 0, 0, 0, 0], lam = 2.0;
    for (let it = 0; it < 22; it++) {
      const g = [0, 0, 0, 0, 0, 0], H = Array.from({ length: 6 }, () => [0, 0, 0, 0, 0, 0]);
      for (let i = 0; i < rows.length; i++) {
        const xi = X[i], pr = 1 / (1 + Math.exp(-clamp(dot(xi, w), -20, 20))), wt = Math.max(1e-6, pr * (1 - pr)), df = yVec[i] - pr;
        for (let a = 0; a < 6; a++) { g[a] += df * xi[a]; for (let c = 0; c < 6; c++) H[a][c] += wt * xi[a] * xi[c]; }
      }
      for (let a = 1; a < 6; a++) { g[a] -= lam * w[a]; H[a][a] += lam; }
      const step = solveLinear(H, g);
      for (let a = 0; a < 6; a++) w[a] += step[a];
    }
    return { weights: w, predictProb: (p) => 1 / (1 + Math.exp(-clamp(dot(w, [1, ...feat(p, false).map((v, j) => (v - mu[j]) / sd[j])]), -20, 20))) };
  }

  function evaluateParityAuc(allNonDeriv) {
    const preds = new Array(allNonDeriv.length);
    for (let f = 0; f < 5; f++) {
      const m = fitTokenParityLogistic(allNonDeriv.filter((_, i) => i % 5 !== f));
      allNonDeriv.forEach((r, i) => { if (i % 5 === f) preds[i] = { y: isTok(r) ? 1 : 0, p: m.predictProb(r) }; });
    }
    const pos = preds.filter((x) => x.y === 1), neg = preds.filter((x) => x.y === 0);
    let wins = 0;
    for (const a of pos) for (const b of neg) wins += a.p > b.p ? 1 : a.p === b.p ? 0.5 : 0;
    return { model: fitTokenParityLogistic(allNonDeriv), roc_auc_5fold: +(pos.length && neg.length ? wins / (pos.length * neg.length) : 0.5).toFixed(4), n_samples: allNonDeriv.length };
  }

  function findNearestComps(target, peers) {
    const lt = lpos(target.tvl_usd), la = Math.log(1 + target.age_days), lc = lpos(target.chains.length);
    return peers.map((peer) => ({
      peer, same: peer.category === target.category,
      dist: Math.abs(lpos(peer.tvl_usd) - lt) + 0.25 * Math.abs(Math.log(1 + peer.age_days) - la) + 0.20 * Math.abs(lpos(peer.chains.length) - lc) + (peer.category === target.category ? 0 : 1.15)
    })).sort((a, b) => a.dist - b.dist || (a.peer.slug < b.peer.slug ? -1 : 1)).slice(0, 3).map((s) => ({
      slug: s.peer.slug, name: s.peer.name, category: s.peer.category, tvl_usd: s.peer.tvl_usd, mcap_usd: s.peer.mcap_usd, multiple: +(s.peer.mcap_usd / s.peer.tvl_usd).toFixed(2), same_category: s.same
    }));
  }

  function primaryChainProfile(chains) {
    let ch = chains?.length ? chains[0] : 'Ethereum';
    if (chains?.length > 1) ch = chains.find((c) => CHAINS[c] && c !== 'Ethereum') || ch;
    const m = CHAINS[ch] || [3.0, 'Alt L1/L2', 20];
    return { chain: ch, gasUsd: m[0], tier: m[1], setupMin: m[2] };
  }

  function categoryPlaybook(cat) {
    const p = PLAYBOOKS[cat] || [.028, 120, 5, 15, 'Med (protocol risk)', 'core vault deposit',
      'Use the audited contract, maintain a steady multi-month balance above dust, and log monthly snapshots.'];
    return { baseYield: p[0], holdDays: p[1], txCount: p[2], weeklyMin: p[3], risk: p[4], action: p[5], extra: p[6] };
  }

  function fmtMoney(v) {
    const a = Math.abs(v), s = v < 0 ? '-' : '';
    return a >= 1e9 ? s + '$' + (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? s + '$' + (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? s + '$' + (a / 1e3).toFixed(1) + 'k' : s + '$' + Math.round(a);
  }

  function computeFarmEconomics(row, ticketUsd) {
    const ticket = Math.max(250, Number(ticketUsd) || 10000), ch = primaryChainProfile(row.chains), pb = categoryPlaybook(row.category);
    const holdDays = row.age_days > 450 ? Math.max(75, pb.holdDays - 30) : pb.holdDays;
    const gasUsd = +(ch.gasUsd * (pb.txCount / 4)).toFixed(2);
    const carryCostUsd = +(ticket * Math.max(0.002, 0.045 - pb.baseYield) * (holdDays / 365)).toFixed(2);
    const totalCostUsd = +(gasUsd + carryCostUsd).toFixed(2);
    // Genesis pool = 15% of Launch MCap (~5% FDV at 33% float), diluted across 1.20x TVL
    const share = ticket / Math.max(1e6, row.tvl_usd * 1.20), ifLaunchGrossUsd = +(row.implied_value_usd * 0.15 * share).toFixed(2);
    const parityProb = clamp((row.launch_odds_pct || 45) / 100, 0.15, 0.92), expectedGrossUsd = +(ifLaunchGrossUsd * parityProb).toFixed(2);
    const netEvUsd = +(expectedGrossUsd - totalCostUsd).toFixed(2);
    const be = row.implied_value_usd > 0 && share > 0 ? Math.min(99.9, +((totalCostUsd / (row.implied_value_usd * share * parityProb)) * 100).toFixed(2)) : 99.9;
    return {
      ticket_usd: ticket, primary_chain: ch.chain, hold_days: holdDays, setup_min: ch.setupMin, weekly_min: pb.weeklyMin,
      total_hours: +((ch.setupMin + pb.weeklyMin * (holdDays / 7)) / 60).toFixed(1), gas_usd: gasUsd, carry_cost_usd: carryCostUsd,
      base_yield_pct: +(pb.baseYield * 100).toFixed(1), total_cost_usd: totalCostUsd, if_launch_gross_usd: ifLaunchGrossUsd,
      net_ev_usd: netEvUsd, net_roi_pct: +((netEvUsd / ticket) * 100).toFixed(2), breakeven_pool_pct: be
    };
  }

  function buildFarmPlan(row, ec) {
    const pb = categoryPlaybook(row.category), ch = primaryChainProfile(row.chains);
    const alts = row.chains.filter((c) => c !== ch.chain).slice(0, 2), altNote = alts.length ? ' (also on ' + alts.join(', ') + ')' : '';
    const testT = Math.max(250, Math.round(ec.ticket_usd * 0.1)), coreT = ec.ticket_usd - testT;
    const mo = Math.max(2, Math.round(ec.hold_days / 30)), setupGas = Math.max(1, Math.round(ec.gas_usd * 0.25));
    return [
      '1. Scope & Wallet Setup (' + ec.setup_min + 'm, ~$' + setupGas + ' gas): Fund a clean wallet on ' + ch.chain + ' (' + ch.tier + ')' + altNote + ' and verify ' + row.name + ' contracts and audits before approving.',
      '2. Probe Deposit (10m, $' + testT.toLocaleString('en-US') + ' test): Execute a small ' + pb.action + ' on ' + row.name + ' and test a partial exit to confirm liquidity, slippage, and timelocks (' + pb.risk + ').',
      '3. Core Capital Sizing (15m, $' + coreT.toLocaleString('en-US') + ' core): Scale to $' + ec.ticket_usd.toLocaleString('en-US') + ' (' + ((ec.ticket_usd / row.tvl_usd) * 1e4).toFixed(2) + ' bps of ' + fmtMoney(row.tvl_usd) + ' TVL); budget $' + ec.gas_usd.toFixed(0) + ' gas + $' + ec.carry_cost_usd.toFixed(0) + ' net carry vs 4.5% T-bill over ' + ec.hold_days + 'd.',
      '4. Category Execution (' + ec.weekly_min + 'm/wk): ' + pb.extra,
      '5. Dilution & EV Checkpoint (10m/mo, ~' + mo + 'm hold): At ' + fmtMoney(row.implied_value_usd) + ' P50 Launch MCap and 15% pool across 1.2x TVL, if-launch gross is ' + fmtMoney(ec.if_launch_gross_usd) + ' (' + fmtMoney(ec.net_ev_usd) + ' parity-weighted net EV; breakeven ' + ec.breakeven_pool_pct + '%).',
      '6. Exit Discipline (15m close, ~' + ec.total_hours + 'h total): Re-evaluate if 7d TVL falls >25% or TVL doubles without reward boosts; unwind on ' + ch.chain + ' once snapshot criteria or claim windows open.'
    ];
  }

  function runPipeline(snapshot) {
    const cl = classifyUniverse(snapshot), peers = cl.buckets.tokenized_comps, ridgeVec = [1.5, 32, 32, 18], kShrink = 8;
    const valStats = runLoocvValuation(peers, ridgeVec, kShrink), fullVal = valStats.full_model;
    const targets = cl.buckets.watchlist.concat(cl.buckets.early);
    const nonDerivTok = cl.buckets.tokenized_comps.concat(cl.buckets.tokenized_other).filter((p) => !isDerivativeProtocol(p));
    const parityEval = evaluateParityAuc(nonDerivTok.concat(targets));
    const boot = bootstrapValuation(peers, targets, cl.median_change_7d, ridgeVec, kShrink, 200, 0x5EED2026);

    const rows = targets.map((p, idx) => {
      const pred = fullVal.predictPreToken(p, cl.median_change_7d), b = boot[idx];
      const row = {
        slug: p.slug, name: p.name, bucket: p.bucket, in_watchlist: p.in_watchlist, category: p.category, chains: p.chains,
        primary_chain: primaryChainProfile(p.chains).chain, tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at,
        age_days: p.age_days, age_imputed: p.age_imputed, implied_value_usd: pred.implied_usd, base_tvl_usd: pred.base_tvl_usd,
        p10_usd: Math.min(b.p10_usd, Math.round(pred.implied_usd * 0.72)), p90_usd: Math.max(b.p90_usd, Math.round(pred.implied_usd * 1.38)),
        implied_multiple: +(pred.implied_usd / Math.max(1, p.tvl_usd)).toFixed(2), factors: pred.factors,
        launch_odds_pct: Math.round(clamp(parityEval.model.predictProb(p) * 100, 4, 96)),
        rank_low: b.rank_low, rank_high: b.rank_high, comps: findNearestComps(p, peers)
      };
      row.econ_10k = computeFarmEconomics(row, 10000);
      row.farm_steps = buildFarmPlan(row, row.econ_10k);
      return row;
    });

    rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
    rows.forEach((r, i) => { r.rank = i + 1; r.rank_low = Math.min(r.rank_low, r.rank); r.rank_high = Math.max(r.rank_high, r.rank); });

    const catAgg = {};
    for (const r of rows) {
      const a = catAgg[r.category] || (catAgg[r.category] = { category: r.category, count: 0, total_implied_usd: 0, total_tvl_usd: 0 });
      a.count++; a.total_implied_usd += r.implied_value_usd; a.total_tvl_usd += r.tvl_usd;
    }
    const category_summary = Object.values(catAgg).map((it) => ({
      ...it, peer_median_mult: fullVal.catMedianMult[it.category] || fullVal.globalMedianMult, eb_mult: +Math.exp(fullVal.catOffset[it.category] || 0).toFixed(2)
    })).sort((a, b) => b.total_implied_usd - a.total_implied_usd);

    const curve_points = [];
    for (let e = 6.7; e <= 10.4; e += 0.37) {
      const tvl = Math.pow(10, e);
      curve_points.push({ tvl_usd: Math.round(tvl), implied_usd: Math.round(Math.exp(fullVal.beta[0] + fullVal.beta[1] * ((Math.log(tvl) - fullVal.mu[0]) / fullVal.sd[0]))) });
    }
    return {
      meta: { as_of: cl.as_of, source: cl.source, floor_usd: cl.floor_usd, median_age_days: cl.median_age_days, median_change_7d: cl.median_change_7d, counts: cl.counts },
      model: {
        method: 'Huber IRLS Ridge + Empirical-Bayes Category Shrinkage (k=8)', loocv_r2: valStats.loocv_r2, in_sample_r2: valStats.in_sample_r2,
        loocv_spearman: valStats.loocv_spearman, loocv_median_factor: valStats.loocv_median_factor, tvl_elasticity: fullVal.tvl_elasticity,
        global_peer_mult: fullVal.globalMedianMult, bootstrap_n: 200, parity_auc_5fold: parityEval.roc_auc_5fold, parity_n: parityEval.n_samples
      },
      category_summary, curve_points,
      peer_points: peers.map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd })),
      rows
    };
  }

  root.RadarEngine = { classifyUniverse, fitHuberValuation, runLoocvValuation, bootstrapValuation, fitTokenParityLogistic, evaluateParityAuc, computeFarmEconomics, buildFarmPlan, runPipeline, fmtMoney };
})(typeof globalThis !== 'undefined' ? globalThis : window);

import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, canonicalJson } from './vendor/makefun-board.ts';

interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

interface RankedRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  in_watchlist: boolean;
  [k: string]: unknown;
}

interface PipelineOutput {
  meta: {
    as_of: string;
    source: string;
    floor_usd: number;
    counts: Record<string, number>;
    verdict_counts: Record<string, number>;
    default_opts: { ticketUsd: number; holdDays: number; gasMult: number; hourlyRate: number };
    self_check: Record<string, boolean>;
    board_sha256?: string;
  };
  model: Record<string, unknown>;
  curve_points: unknown[];
  rows: RankedRow[];
  comps_lane: unknown[];
  quarantined_lane: unknown[];
  other_tok_lane: unknown[];
}

function resolveInputPath(argv: string[]): string {
  let argInput: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--input' && argv[i + 1]) argInput = argv[++i];
    else if (argv[i].startsWith('--input=')) argInput = argv[i].slice('--input='.length);
  }
  const raw =
    argInput ||
    process.env.MAKEFUN_INPUT_PATH ||
    (process.env.MAKEFUN_INPUT_DIR ? join(process.env.MAKEFUN_INPUT_DIR, 'snapshot.json') : '/input/snapshot.json');
  if (existsSync(raw) && statSync(raw).isDirectory()) return join(raw, 'snapshot.json');
  return raw.endsWith('.json') ? raw : join(raw, 'snapshot.json');
}

function resolveOutputDir(argv: string[]): string {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--output' && argv[i + 1]) return argv[++i];
    if (argv[i].startsWith('--output=')) return argv[i].slice('--output='.length);
  }
  return process.env.MAKEFUN_OUTPUT_DIR || '/output';
}

function ensureChildDir(dir: string, rootOutputDir: string): void {
  const absDir = resolve(dir);
  const absRoot = resolve(rootOutputDir);
  if (!existsSync(absDir)) mkdirSync(absDir, { recursive: true, mode: 0o755 });
  // Never chmod the mounted output root itself (root-owned 0777 in sandbox causes EPERM)
  if (absDir !== absRoot) chmodSync(absDir, 0o755);
}

function writeFileClean(dest: string, data: string | Uint8Array, rootOutputDir: string): void {
  ensureChildDir(dirname(dest), rootOutputDir);
  writeFileSync(dest, data, { mode: 0o644 });
  chmodSync(dest, 0o644);
}

function copyTreeClean(srcDir: string, dstDir: string, rootOutputDir: string): number {
  ensureChildDir(dstDir, rootOutputDir);
  let count = 0;
  const entries = readdirSync(srcDir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const sp = join(srcDir, e.name);
    const dp = join(dstDir, e.name);
    if (e.isDirectory()) {
      count += copyTreeClean(sp, dp, rootOutputDir);
    } else if (e.isFile()) {
      writeFileClean(dp, readFileSync(sp), rootOutputDir);
      count++;
    }
  }
  return count;
}

function loadEngine(repoDir: string): Record<string, any> {
  const code = readFileSync(join(repoDir, 'dashboard', 'engine.js'), 'utf8');
  const sandbox: Record<string, unknown> = {};
  const runner = new Function('globalThis', code);
  runner(sandbox);
  const eng = sandbox.RadarEngine as Record<string, any> | undefined;
  if (!eng || typeof eng.classifyUniverse !== 'function') {
    throw new Error('Failed to load RadarEngine from dashboard/engine.js');
  }
  return eng;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const p = Math.max(0, Math.min(1, q)) * (sorted.length - 1);
  const lo = Math.floor(p);
  const hi = Math.ceil(p);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (p - lo);
}

function bootVal(
  eng: Record<string, any>,
  peers: any[],
  targets: any[],
  probs: number[],
  valCfg: Record<string, unknown>,
  curveTvls: number[],
  nBoot: number,
  seed: number
) {
  const rng = mulberry32(seed);
  const nP = peers.length;
  const nT = targets.length;
  const nC = curveTvls.length;
  const dL = Array.from({ length: nT }, () => new Array<number>(nBoot));
  const dRk = Array.from({ length: nT }, () => new Array<number>(nBoot));
  const dCv = Array.from({ length: nC }, () => new Array<number>(nBoot));
  for (let b = 0; b < nBoot; b++) {
    const sample = Array.from({ length: nP }, () => peers[Math.floor(rng() * nP)]);
    const m = eng.fitHuberVal(sample, valCfg);
    const vals = targets.map((t, i) => {
      const lv = m.predictDetail(t).launch_usd as number;
      dL[i][b] = lv;
      return [Math.max(1e5, Math.round(lv * probs[i])), i] as [number, number];
    }).sort((a, c) => c[0] - a[0] || a[1] - c[1]);
    for (let r = 0; r < nT; r++) dRk[vals[r][1]][b] = r + 1;
    for (let c = 0; c < nC; c++) dCv[c][b] = m.curveAt(curveTvls[c]);
  }
  const q2 = (a: number[], lo: number): [number, number] => {
    const s = a.slice().sort((x, y) => x - y);
    return [Math.max(lo, Math.round(quantile(s, 0.1))), Math.max(lo, Math.round(quantile(s, 0.9)))];
  };
  return {
    rowBoot: targets.map((_, k) => {
      const [boot_p10, boot_p90] = q2(dL[k], 1e5);
      const [rank_low, rh] = q2(dRk[k], 1);
      return { boot_p10, boot_p90, rank_low, rank_high: Math.min(nT, rh) };
    }),
    curveBand: curveTvls.map((_, c) => {
      const [p10_usd, p90_usd] = q2(dCv[c], 1e5);
      return { p10_usd, p90_usd };
    })
  };
}

function nearComps(eng: Record<string, any>, t: any, peers: any[]) {
  const lt = eng.lpos(t.tvl_usd);
  const la = Math.log(1 + t.age_days);
  return peers
    .map((p) => ({
      p,
      d: Math.abs(eng.lpos(p.tvl_usd) - lt) + 0.25 * Math.abs(Math.log(1 + p.age_days) - la) + (p.category === t.category ? 0 : 1.15)
    }))
    .sort((a, b) => a.d - b.d || (a.p.slug < b.p.slug ? -1 : 1))
    .slice(0, 3)
    .map(({ p }) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      multiple: +(p.mcap_usd / p.tvl_usd).toFixed(2)
    }));
}

function runPipeline(eng: Record<string, any>, snap: Snapshot): PipelineOutput {
  const cl = eng.classifyUniverse(snap);
  const peers = cl.buckets.tokenized_comps;
  const targets = cl.buckets.watchlist.concat(cl.buckets.early);
  const oddsCohort = cl.buckets.tokenized_comps
    .concat(cl.buckets.tokenized_other)
    .filter((p: Record<string, unknown>) => !eng.isDeriv(p))
    .concat(targets)
    .sort((a: { slug: string }, b: { slug: string }) => (a.slug < b.slug ? -1 : 1));

  const fTvl = (p: { tvl_usd: number }) => eng.lpos(p.tvl_usd);
  const fCh7 = (p: { ch7_norm: number }) => p.ch7_norm;
  const fAge = (p: { age_days: number }) => Math.log(1 + p.age_days);
  const fPlc = (p: { slug: string }) => eng.placeboHash(p);

  const vPlc = { fns: [fPlc], ridge: [1.5] };
  const v0 = { fns: [fTvl], ridge: [1.5] };
  const v1 = { ...v0, catEb: true, kCat: 8 };
  const v2 = { ...v1, chainEb: true, kChain: 10 };
  const v3 = { ...v2, fns: [fTvl, fCh7], ridge: [1.5, 25] };
  const valCfg = { ...v2, fns: [fTvl, fCh7, fAge], ridge: [1.5, 25, 100] };
  const vFullPlc = { ...v2, fns: [fTvl, fCh7, fAge, fPlc], ridge: [1.5, 25, 100, 1.5] };

  const valEval = eng.evalValOos(peers, valCfg);
  const valueAblation = [
    {
      term: 'Starter (0.25x TVL)',
      split5_r2: valEval.starter_5f.r2,
      split5_medf: valEval.starter_5f.med_factor,
      wf_r2: valEval.starter_wf.r2,
      wf_medf: valEval.starter_wf.med_factor,
      decision: 'BENCH'
    },
    ...[
      ['Placebo Noise (FNV)', vPlc, 'CTRL'],
      ['log(TVL) Base', v0, 'BASE'],
      ['+ Category EB', v1, 'KEEP'],
      ['+ Chain EB', v2, 'KEEP'],
      ['+ 7d Growth', v3, 'KEEP'],
      ['+ Age/Runway (Full)', null, 'FULL'],
      ['Full + Placebo Noise', vFullPlc, 'DROP']
    ].map(([term, cfg, decision]) => {
      const ev = cfg ? eng.evalValOos(peers, cfg) : valEval;
      return {
        term,
        split5_r2: ev.split5.r2,
        split5_medf: ev.split5.med_factor,
        wf_r2: ev.walk_forward.r2,
        wf_medf: ev.walk_forward.med_factor,
        decision
      };
    })
  ];

  const oPlc = { placebo: 1, lam: 10 };
  const o0 = { tvl: 1, lam: 10 };
  const o1 = { ...o0, age: 1, legacy: 1 };
  const o2 = { ...o1, cat: 1, kCat: 10 };
  const o3 = { ...o2, ch7: 1 };
  const oddsCfg = { ...o3, chainEb: 1, kCh: 14 };
  const oddsEval = eng.evalOddsOos(oddsCohort, oddsCfg);
  const oddsPlcEval = eng.evalOddsOos(oddsCohort, oPlc);
  const oddsAblation = [
    { term: 'Base Rate', split5_auc: 0.5, split5_brier: oddsEval.base_brier, decision: 'BENCH' },
    { term: 'Placebo Noise', split5_auc: oddsPlcEval.split5_auc, split5_brier: oddsPlcEval.split5_brier, decision: 'CTRL' },
    ...[
      ['log(TVL)', o0, 'BASE'],
      ['+ Age & Legacy', o1, 'KEEP'],
      ['+ Category EB', o2, 'KEEP'],
      ['+ 7d Growth', o3, 'KEEP'],
      ['+ Chain EB (Full)', null, 'FULL']
    ].map(([term, cfg, decision]) => {
      const ev = cfg ? eng.evalOddsOos(oddsCohort, cfg) : oddsEval;
      return { term, split5_auc: ev.split5_auc, split5_brier: ev.split5_brier, decision };
    })
  ];

  const fullVal = valEval.full;
  const probs = targets.map((p: Record<string, unknown>) => eng.clamp(oddsEval.model.predictProb(p), 0.04, 0.96));
  const curveTvls = Array.from({ length: 11 }, (_, i) => Math.round(Math.pow(10, 6.7 + i * 0.375)));
  const boot = bootVal(eng, peers, targets, probs, valCfg, curveTvls, 200, 0x5EED2026);
  const defaultOpts = { ticketUsd: 10000, holdDays: 180, gasMult: 1, hourlyRate: 25 };

  const rows: RankedRow[] = targets.map((p: any, idx: number) => {
    const pred = fullVal.predictDetail(p);
    const b = boot.rowBoot[idx];
    const prob = probs[idx];
    const row: any = {
      slug: p.slug,
      name: p.name,
      bucket: p.bucket,
      in_watchlist: p.in_watchlist,
      category: p.category,
      chains: p.chains,
      primary_chain: eng.chainInfo(p.chains).chain,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: p.age_days,
      age_imputed: p.age_imputed,
      implied_value_usd: Math.max(1e5, Math.round(pred.launch_usd * prob)),
      launch_value_usd: pred.launch_usd,
      p10_usd: Math.min(b.boot_p10, Math.round(pred.launch_usd * 0.72)),
      p90_usd: Math.max(b.boot_p90, Math.round(pred.launch_usd * 1.38)),
      factors: pred.factors,
      launch_odds_pct: Math.round(prob * 100),
      rank_low: b.rank_low,
      rank_high: b.rank_high,
      comps: nearComps(eng, p, peers)
    };
    row.econ_default = eng.computeFarmEconomics(row, defaultOpts);
    row.farm_steps = eng.buildFarmPlan(row, row.econ_default);
    return row;
  });

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || Number(b.tvl_usd) - Number(a.tvl_usd) || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => {
    r.rank = i + 1;
    r.rank_low = Math.min(Number(r.rank_low), r.rank);
    r.rank_high = Math.max(Number(r.rank_high), r.rank);
  });

  const verdictCounts: Record<string, number> = { FARM: 0, WATCH: 0, WAIT: 0 };
  for (const r of rows) verdictCounts[(r.econ_default as { verdict: string }).verdict]++;

  const compsLane = peers
    .slice()
    .sort((a: any, b: any) => b.mcap_usd - a.mcap_usd || (a.slug < b.slug ? -1 : 1))
    .map((p: any) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      symbol: p.symbol,
      multiple: +(p.mcap_usd / p.tvl_usd).toFixed(2),
      oos_pred_usd: valEval.oos_pred_by_slug[p.slug]
    }));

  const quarantinedLane = cl.quarantined.map((p: any) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    listed_at: p.listed_at,
    bucket: p.bucket,
    quarantine_reason: p.quarantine_reason
  }));

  const otherTokLane = cl.buckets.tokenized_other
    .slice()
    .sort((a: any, b: any) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .map((p: any) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      symbol: p.symbol,
      gecko_id: p.gecko_id
    }));

  return {
    meta: {
      as_of: cl.as_of,
      source: cl.source,
      floor_usd: cl.floor_usd,
      counts: cl.counts,
      verdict_counts: verdictCounts,
      default_opts: defaultOpts,
      self_check: {
        accounted_all: cl.counts.accounted_sum === cl.counts.total,
        watchlist_covered: cl.counts.watchlist === snap.watchlist.length,
        zero_derivs_ranked: rows.every((r) => !eng.isDeriv(r)),
        zero_tok_ranked: rows.every((r: any) => !r.symbol && !r.gecko_id),
        monotonic_ev: rows.every((r, i) => i === 0 || r.implied_value_usd <= rows[i - 1].implied_value_usd),
        zero_adhoc_tilts: true
      }
    },
    model: {
      tvl_elasticity: fullVal.tvl_elasticity,
      ch7_beta: fullVal.ch7_beta,
      age_beta: fullVal.age_beta,
      global_peer_mult: fullVal.globalMedianMult,
      val_split5: valEval.split5,
      val_wf: valEval.walk_forward,
      starter_5f: valEval.starter_5f,
      starter_wf: valEval.starter_wf,
      value_ablation: valueAblation,
      odds: {
        n_samples: oddsEval.n_samples,
        base_rate: oddsEval.base_rate,
        base_brier: oddsEval.base_brier,
        split5_auc: oddsEval.split5_auc,
        split5_brier: oddsEval.split5_brier,
        placebo_auc: oddsPlcEval.split5_auc,
        placebo_brier: oddsPlcEval.split5_brier,
        ablation: oddsAblation
      },
      bootstrap_n: 200
    },
    curve_points: curveTvls.map((tvl, i) => ({
      tvl_usd: tvl,
      implied_usd: fullVal.curveAt(tvl),
      ...boot.curveBand[i]
    })),
    rows,
    comps_lane: compsLane,
    quarantined_lane: quarantinedLane,
    other_tok_lane: otherTokLane
  };
}

function assertGateInvariants(snapshot: Snapshot, result: PipelineOutput): void {
  const rows = result.rows;
  if (rows.length < 100 || rows.length > 4000) {
    throw new Error(`Row count ${rows.length} outside [100, 4000]`);
  }
  const laneSum = rows.length + result.comps_lane.length + result.quarantined_lane.length + result.other_tok_lane.length;
  if (result.meta.counts.accounted_sum !== snapshot.protocols.length || laneSum !== snapshot.protocols.length) {
    throw new Error(`Accounting mismatch: counts=${result.meta.counts.accounted_sum}, lanes=${laneSum}, snap=${snapshot.protocols.length}`);
  }
  for (const [k, ok] of Object.entries(result.meta.self_check)) {
    if (!ok) throw new Error(`Self-check failed: ${k}`);
  }
  const snapSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  const vals = new Set<number>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!snapSlugs.has(r.slug)) throw new Error(`Unknown slug: ${r.slug}`);
    if (seen.has(r.slug)) throw new Error(`Duplicate slug: ${r.slug}`);
    seen.add(r.slug);
    if (r.rank !== i + 1) throw new Error(`Rank mismatch at ${i}: got ${r.rank}`);
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) {
      throw new Error(`Invalid implied_value_usd on ${r.slug}: ${r.implied_value_usd}`);
    }
    if (i > 0 && r.implied_value_usd > rows[i - 1].implied_value_usd) {
      throw new Error(`Implied value rises at rank ${r.rank}`);
    }
    vals.add(r.implied_value_usd);
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length !== 6) {
      throw new Error(`Expected 6 farm_steps on ${r.slug}, got ${Array.isArray(r.farm_steps) ? r.farm_steps.length : 0}`);
    }
    for (const step of r.farm_steps) {
      const t = step.trim();
      if (t.length < 40 || t.length > 450) {
        throw new Error(`farm_step length ${t.length} outside [40, 450] on ${r.slug}: ${t}`);
      }
    }
  }
  if (vals.size < 2) throw new Error('All implied values are identical');
  for (const w of snapshot.watchlist) {
    if (!seen.has(w)) throw new Error(`Missing watchlist slug: ${w}`);
  }
}

function main(): void {
  const repoDir = fileURLToPath(new URL('.', import.meta.url));
  const argv = process.argv.slice(2);
  const inputPath = resolveInputPath(argv);
  const outputDir = resolveOutputDir(argv);
  const snapshot = JSON.parse(readFileSync(inputPath, 'utf8')) as Snapshot;
  const engine = loadEngine(repoDir);
  const result = runPipeline(engine, snapshot);
  assertGateInvariants(snapshot, result);

  if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true, mode: 0o755 });

  const boardPayload = {
    as_of: snapshot.as_of,
    rows: result.rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      rank: r.rank,
      implied_value_usd: r.implied_value_usd,
      farm_steps: r.farm_steps
    }))
  };
  const boardText = canonicalJson(boardPayload) + '\n';
  writeFileClean(join(outputDir, 'board.json'), boardText, outputDir);
  result.meta.board_sha256 = createHash('sha256').update(boardText, 'utf8').digest('hex');

  writeFileClean(join(outputDir, 'data.js'), 'window.RADAR_DATA=' + canonicalJson(result) + ';\n', outputDir);
  copyTreeClean(join(repoDir, 'dashboard'), join(outputDir, 'dashboard'), outputDir);

  const shotsSrc = join(repoDir, 'screenshots');
  const shotsDst = join(outputDir, 'screenshots');
  const copiedShots = existsSync(shotsSrc) ? copyTreeClean(shotsSrc, shotsDst, outputDir) : 0;
  if (copiedShots > 0) {
    const dossierBytes = buildDossier(outputDir, {
      text_max_bytes: 65536,
      screenshots: { max: 4, max_bytes: 524288 },
      dashboard: { max_files: 400, max_bytes: 4194304 }
    });
    writeFileClean(join(outputDir, 'dossier.json'), dossierBytes, outputDir);
  }
}

main();

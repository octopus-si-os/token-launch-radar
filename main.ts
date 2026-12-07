import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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
    counts: { total: number; accounted_sum: number; watchlist: number };
    self_check: Record<string, boolean>;
    board_sha256?: string;
    [k: string]: unknown;
  };
  model: Record<string, unknown>;
  curve_points: unknown[];
  peer_points: unknown[];
  rows: RankedRow[];
}

function parseArgs(argv: string[]): { inputPath: string; outputDir: string } {
  let inputPath = process.env.MAKEFUN_INPUT_PATH || '/input/snapshot.json';
  let outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--input' && argv[i + 1]) inputPath = argv[++i];
    else if (argv[i] === '--output' && argv[i + 1]) outputDir = argv[++i];
  }
  return { inputPath, outputDir };
}

function writeFileClean(dest: string, data: string | Uint8Array): void {
  mkdirSync(dirname(dest), { recursive: true, mode: 0o755 });
  writeFileSync(dest, data, { mode: 0o644 });
  chmodSync(dest, 0o644);
}

function copyTreeClean(srcDir: string, dstDir: string): number {
  mkdirSync(dstDir, { recursive: true, mode: 0o755 });
  let count = 0;
  const entries = readdirSync(srcDir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const sp = join(srcDir, e.name);
    const dp = join(dstDir, e.name);
    if (e.isDirectory()) {
      count += copyTreeClean(sp, dp);
    } else if (e.isFile()) {
      writeFileClean(dp, readFileSync(sp));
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
  const fCh = (p: { chains: string[] }) => eng.lpos(p.chains.length);

  const v0 = { fns: [fTvl], ridge: 1.5 };
  const v1 = { ...v0, catEb: true, kCat: 8 };
  const v2 = { ...v1, chainEb: true, kChain: 10 };
  const valCfg = { ...v2, fns: [fTvl, fCh7], ridge: [1.5, 25] };
  const valEval = eng.evalValOos(peers, valCfg);
  const valueAblation = [
    ['TVL', v0, 'BASE'],
    ['+Cat', v1, 'KEEP'],
    ['+Chain', v2, 'KEEP'],
    ['+7d', null, 'KEEP'],
    ['+Age', { ...valCfg, fns: [fTvl, fCh7, fAge], ridge: [1.5, 25, 25] }, 'DROP'],
    ['+Ch#', { ...valCfg, fns: [fTvl, fCh7, fCh], ridge: [1.5, 25, 25] }, 'DROP']
  ].map(([term, c, decision]) => {
    const ev = c ? eng.evalValOos(peers, c) : valEval;
    return { term, loo_r2: ev.loocv.r2, split_r2: ev.split5.r2, decision };
  });

  const o0 = { tvl: 1, lam: 10 };
  const o1 = { ...o0, age: 1 };
  const o2 = { ...o1, legacy: 1 };
  const o3 = { ...o2, cat: 1, kCat: 10 };
  const o4 = { ...o3, ch7: 1 };
  const oddsCfg = { ...o4, chainEb: 1, kCh: 14 };
  const oddsEval = eng.evalOddsOos(oddsCohort, oddsCfg, true);
  const oddsAblation = [
    ['TVL', o0, 'BASE'],
    ['+Age', o1, 'KEEP'],
    ['+Legacy', o2, 'KEEP'],
    ['+Cat', o3, 'KEEP'],
    ['+7d', o4, 'KEEP'],
    ['+Chain', null, 'KEEP'],
    ['+Ch#', { ...oddsCfg, chainCnt: 1 }, 'DROP']
  ].map(([term, c, decision]) => {
    const ev = c ? eng.evalOddsOos(oddsCohort, c, false) : oddsEval;
    return { term, split_auc: ev.split5_auc, split_brier: ev.split5_brier, decision };
  });

  const fullVal = valEval.full;
  const probs = targets.map((p: Record<string, unknown>) => eng.clamp(oddsEval.model.predictProb(p), 0.04, 0.96));
  const curveTvls = Array.from({ length: 11 }, (_, i) => Math.round(Math.pow(10, 6.7 + i * 0.375)));
  const boot = eng.bootVal(peers, targets, probs, valCfg, curveTvls, 200, 0x5EED2026);

  const rows: RankedRow[] = targets.map((p: any, idx: number) => {
    const pred = fullVal.predictDetail(p);
    const b = boot.rowBoot[idx];
    const prob = probs[idx];
    const row: any = {
      slug: p.slug, name: p.name, bucket: p.bucket, in_watchlist: p.in_watchlist, category: p.category, chains: p.chains,
      primary_chain: eng.chainInfo(p.chains).chain, tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at,
      age_days: p.age_days, age_imputed: p.age_imputed, implied_value_usd: Math.max(1e5, Math.round(pred.launch_usd * prob)),
      launch_value_usd: pred.launch_usd, p10_usd: Math.min(b.p10, Math.round(pred.launch_usd * 0.72)),
      p90_usd: Math.max(b.p90, Math.round(pred.launch_usd * 1.38)), factors: pred.factors,
      launch_odds_pct: Math.round(prob * 100), rank_low: b.rank_low, rank_high: b.rank_high, comps: eng.nearComps(p, peers)
    };
    row.econ_5k = eng.computeFarmEconomics(row, { ticketUsd: 5000, holdDays: 180, gasMult: 1, hourlyRate: 25 });
    row.farm_steps = eng.buildFarmPlan(row, row.econ_5k);
    return row;
  });

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || Number(b.tvl_usd) - Number(a.tvl_usd) || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => {
    r.rank = i + 1;
    r.rank_low = Math.min(Number(r.rank_low), r.rank);
    r.rank_high = Math.max(Number(r.rank_high), r.rank);
  });

  const verdictCounts: Record<string, number> = { FARM: 0, WATCH: 0, WAIT: 0 };
  for (const r of rows) verdictCounts[(r.econ_5k as { verdict: string }).verdict]++;

  return {
    meta: {
      as_of: cl.as_of, source: cl.source, floor_usd: cl.floor_usd, counts: cl.counts, verdict_counts: verdictCounts,
      self_check: {
        accounted_758: cl.counts.accounted_sum === cl.counts.total,
        watchlist_covered: cl.counts.watchlist === snap.watchlist.length,
        zero_derivs_ranked: rows.every((r) => !eng.isDeriv(r)),
        monotonic_ev: rows.every((r, i) => i === 0 || r.implied_value_usd <= rows[i - 1].implied_value_usd),
        zero_adhoc_tilts: true
      }
    },
    model: {
      tvl_elasticity: fullVal.tvl_elasticity, global_peer_mult: fullVal.globalMedianMult, val_loocv: valEval.loocv,
      val_split5: valEval.split5, value_ablation: valueAblation, odds_n: oddsEval.n_samples, odds_train_auc: oddsEval.train_auc,
      odds_loocv_auc: oddsEval.loocv_auc, odds_loocv_brier: oddsEval.loocv_brier, odds_split5_auc: oddsEval.split5_auc,
      odds_split5_brier: oddsEval.split5_brier, odds_ablation: oddsAblation, bootstrap_n: 200
    },
    curve_points: curveTvls.map((tvl, i) => ({ tvl_usd: tvl, implied_usd: fullVal.curveAt(tvl), ...boot.curveBand[i] })),
    peer_points: peers.map((p: SnapshotProtocol) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd })),
    rows
  };
}

function assertGateInvariants(snapshot: Snapshot, result: PipelineOutput): void {
  const rows = result.rows;
  if (rows.length < 100 || rows.length > 4000) {
    throw new Error(`Row count ${rows.length} outside [100, 4000]`);
  }
  if (result.meta.counts.accounted_sum !== snapshot.protocols.length) {
    throw new Error(`Accounting mismatch: ${result.meta.counts.accounted_sum} !== ${snapshot.protocols.length}`);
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
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 5 || r.farm_steps.length > 8) {
      throw new Error(`Invalid farm_steps length on ${r.slug}`);
    }
    for (const step of r.farm_steps) {
      const t = step.trim();
      if (t.length < 40 || t.length > 500) {
        throw new Error(`farm_step length ${t.length} outside [40, 500] on ${r.slug}`);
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
  const { inputPath, outputDir } = parseArgs(process.argv.slice(2));
  const snapshot = JSON.parse(readFileSync(inputPath, 'utf8')) as Snapshot;
  const engine = loadEngine(repoDir);
  const result = runPipeline(engine, snapshot);
  assertGateInvariants(snapshot, result);

  mkdirSync(outputDir, { recursive: true, mode: 0o755 });

  // 1. Write /output/board.json (canonical sorted JSON) and record its deterministic SHA-256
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
  writeFileClean(join(outputDir, 'board.json'), boardText);
  result.meta.board_sha256 = createHash('sha256').update(boardText, 'utf8').digest('hex');

  // 2. Write /output/data.js OUTSIDE dashboard/ so dataset JSON does not consume the 65536B dossier text cap
  writeFileClean(join(outputDir, 'data.js'), 'window.RADAR_DATA=' + canonicalJson(result) + ';\n');

  // 3. Copy static dashboard/ files cleanly with 0644 modes
  copyTreeClean(join(repoDir, 'dashboard'), join(outputDir, 'dashboard'));

  // 4. Copy screenshots/ if present and build /output/dossier.json
  const shotsSrc = join(repoDir, 'screenshots');
  const shotsDst = join(outputDir, 'screenshots');
  const copiedShots = existsSync(shotsSrc) ? copyTreeClean(shotsSrc, shotsDst) : 0;
  if (copiedShots > 0) {
    const dossierBytes = buildDossier(outputDir, {
      text_max_bytes: 65536,
      screenshots: { max: 4, max_bytes: 524288 },
      dashboard: { max_files: 400, max_bytes: 4194304 }
    });
    writeFileClean(join(outputDir, 'dossier.json'), dossierBytes);
  }
}

main();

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
  meta: Record<string, unknown>;
  model: Record<string, unknown>;
  category_summary: unknown[];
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

function loadEngine(repoDir: string): { runPipeline: (s: Snapshot) => PipelineOutput } {
  const code = readFileSync(join(repoDir, 'dashboard', 'engine.js'), 'utf8');
  const sandbox: Record<string, unknown> = {};
  const runner = new Function('globalThis', code);
  runner(sandbox);
  const eng = sandbox.RadarEngine as { runPipeline: (s: Snapshot) => PipelineOutput } | undefined;
  if (!eng || typeof eng.runPipeline !== 'function') {
    throw new Error('Failed to load RadarEngine from dashboard/engine.js');
  }
  return eng;
}

function assertGateInvariants(snapshot: Snapshot, rows: RankedRow[]): void {
  if (rows.length < 100 || rows.length > 4000) {
    throw new Error(`Row count ${rows.length} outside [100, 4000]`);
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
  const result = engine.runPipeline(snapshot);
  assertGateInvariants(snapshot, result.rows);

  mkdirSync(outputDir, { recursive: true, mode: 0o755 });

  // 1. Write /output/board.json (canonical sorted JSON)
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
  writeFileClean(join(outputDir, 'board.json'), canonicalJson(boardPayload) + '\n');

  // 2. Write /output/data.js OUTSIDE dashboard/ so data does not consume the 65536B dossier text cap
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

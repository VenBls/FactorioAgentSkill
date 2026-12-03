import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runHeadlessScenario } from '../../native/run-headless-scenario.mjs';

const directory = process.argv[2] ?? fileURLToPath(new URL('../../out/nuclear-power/', import.meta.url));
const layouts = {};
for (const mw of [480, 800, 2400]) {
  const path = join(directory, `${mw}MW`);
  const manifest = JSON.parse(await readFile(`${path}.json`, 'utf8'));
  const blueprint = (await readFile(`${path}.txt`, 'utf8')).trim();
  if (createHash('sha256').update(blueprint).digest('hex') !== manifest.sha256) {
    throw new Error(`The ${mw} MW blueprint does not match its interface manifest.`);
  }
  layouts[mw] = { ...manifest, blueprint };
}
const reportFile = 'nuclear-power-native.json';
const warmup = 20 * 3600;
const measure = 10 * 3600;
const control = await readFile(new URL('verify.lua', import.meta.url), 'utf8');
const report = runHeadlessScenario({ control, fixture: { layouts, warmup, measure },
  report: reportFile, ticks: warmup + measure + 120 });
await writeFile(join(directory, reportFile), `${JSON.stringify(report, null, 2)}\n`);
for (const row of report.plants ?? []) {
  console.log(`${row.name}: ${row.averageMW.toFixed(3)} MW, ${row.spentDelivered} spent cells, ${row.pass ? 'PASS' : 'FAIL'}`);
}
if (report.error) console.error(report.error);
if (!report.pass || report.scenarioExit !== 0) process.exitCode = 1;

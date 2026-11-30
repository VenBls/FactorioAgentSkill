import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { patchArchive, withNativeWorkspace, writeFixture } from '../../commission/commission-save.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  output: { type: 'string' }, ticks: { type: 'string', default: '36000' }, factorio: { type: 'string' },
} });
if (positionals.length !== 2 || !values.output) {
  throw new Error('Usage: node verify-sources.mjs STAGED-SAVE.zip SOURCE-PLAN.json --output REPORT.json');
}
const [save, plan] = positionals.map((file) => resolve(file));
const sources = JSON.parse(readFileSync(plan, 'utf8'));
const ticks = Number(values.ticks);
if (!Array.isArray(sources) || !sources.length || !Number.isInteger(ticks) || ticks < 60 || ticks > 216000) {
  throw new Error('Expected a source manifest and 60–216,000 simulation ticks.');
}
const output = resolve(values.output);
if (output === save || output === plan) throw new Error('Report path must not overwrite the source save or manifest.');
withNativeWorkspace({ factorio: values.factorio }, ({ scratch, saves, proofs, run }) => {
  const archive = join(saves, 'sources-native-proof.zip');
  const report = join(proofs, 'source-load.json');
  copyFileSync(save, archive);
  copyFileSync(new URL('verify-sources.lua', import.meta.url), join(scratch, 'bootstrap.lua'));
  patchArchive(archive, 'Attach', join(scratch, 'original-control.lua'), scratch,
    writeFixture(scratch, 'sources-proof', { sources, ticks }));
  try {
    run(['--test-save', archive, '--test-ticks', String(ticks + 180)], 'Native source-to-wagon simulation');
  } catch (error) {
    if (existsSync(report)) console.error(readFileSync(report, 'utf8'));
    throw error;
  }
  const result = JSON.parse(readFileSync(report, 'utf8'));
  if (!result.pass || result.sources.length !== sources.length) throw new Error('Native source report did not verify each planned site.');
  mkdirSync(dirname(output), { recursive: true });
  copyFileSync(report, output);
  console.log(JSON.stringify(result));
});

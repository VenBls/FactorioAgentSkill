import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { patchArchive, withNativeWorkspace, writeFixture } from '../../commission/commission-save.mjs';

const outputDefault = 'out/robot-rail-start/terrain-start/nauvis-terrain.json';
const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  seed: { type: 'string', default: '2662405899' },
  area: { type: 'string', default: '-1088,-768,1088,960' },
  output: { type: 'string', default: outputDefault },
  factorio: { type: 'string' },
} });
if (positionals.length > 1) throw new Error('Usage: node survey.mjs [SOURCE.zip] [--seed N] [--area=L,T,R,B] [--output FILE]');
const [left, top, right, bottom, ...rest] = values.area.split(',').map(Number);
const width = right - left;
const height = bottom - top;
if (rest.length || ![left, top, right, bottom].every(Number.isInteger) || width <= 0 || height <= 0 || width * height > 12_000_000) {
  throw new Error('Survey area must have four integer edges and cover no more than 12 million tiles.');
}
const seed = Number(values.seed);
if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Expected a uint32 map seed.');
const output = resolve(values.output);
const source = positionals.length ? resolve(positionals[0]) : null;
if (source === output) throw new Error('Survey output must differ from its source save.');
withNativeWorkspace({ factorio: values.factorio }, ({ scratch, saves, proofs, run }) => {
  const archive = join(saves, 'nauvis-terrain-survey.zip');
  if (source) {
    copyFileSync(source, archive);
  } else {
    const settings = join(scratch, 'map-gen.json');
    writeFileSync(settings, JSON.stringify({ peaceful_mode: true }));
    run(['--create', archive, '--map-gen-settings', settings, '--map-gen-seed', String(seed)], 'Generate untouched terrain');
  }
  copyFileSync(new URL('survey.lua', import.meta.url), join(scratch, 'bootstrap.lua'));
  patchArchive(archive, 'Attach', join(scratch, 'original-control.lua'), scratch,
    writeFixture(scratch, 'survey', { surface: 'nauvis', played: Boolean(source), bounds: { left, top, right, bottom } }));
  const report = join(proofs, 'terrain-survey.json');
  try {
    run(['--test-save', archive, '--test-ticks', '60'], 'Native terrain survey');
  } catch (error) {
    if (existsSync(report)) throw new Error(JSON.parse(readFileSync(report, 'utf8')).error ?? error.message, { cause: error });
    throw error;
  }
  const summary = JSON.parse(readFileSync(report, 'utf8'));
  if (!summary.pass || (!source && summary.seed !== seed) || summary.waterRows.length !== height ||
    summary.waterRows.some((row) => row.length !== width)) {
    throw new Error('Native survey does not match the requested map bounds or seed.');
  }
  mkdirSync(dirname(output), { recursive: true });
  copyFileSync(report, output);
  console.log(JSON.stringify({ output, seed: summary.seed, version: summary.version,
    rawResources: Object.fromEntries(Object.entries(summary.ores).map(([id, points]) => [id, points.length])),
    shores: summary.shores.length, cliffs: summary.cliffs.length }));
});

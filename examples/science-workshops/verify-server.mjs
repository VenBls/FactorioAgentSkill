import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runHeadlessScenario } from '../../native/run-headless-scenario.mjs';

const workers = {
  workshops: { control: '../robot-rail-start/industries/verify.lua', report: 'industry-throughput.json', warmup: 32, minutes: 12 },
  research: { control: 'research/verify-mixed.lua', report: 'research-mixed-native.json', warmup: 20, minutes: 12 },
};
const pages = { red: 'red-green/red', green: 'red-green/green', gray: 'gray/gray' };
const fluidSupply = {
  blue: { 'crude-oil': 24_600, water: 3_600 },
  purple: { 'crude-oil': 14_400 },
};
const [profile, ...requested] = process.argv.slice(2);
const job = workers[profile];
if (!job) throw new Error('Use verify-server.mjs workshops [red green gray blue purple] or verify-server.mjs research');
const output = fileURLToPath(new URL('../../out/science-workshops-compact/', import.meta.url));
function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function loadBlueprint(file, expected) {
  const bytes = await readFile(file);
  if (sha256(bytes) !== expected) throw new Error(`Blueprint hash does not match manifest: ${file}`);
  return bytes.toString('utf8').trim();
}

async function loadWorkshop(name, index) {
  if (!Object.hasOwn(pages, name) && !Object.hasOwn(fluidSupply, name)) throw new Error(`Unknown workshop ${name}`);
  let spec;
  if (Object.hasOwn(pages, name)) {
    const stem = join(output, pages[name]);
    const manifest = JSON.parse(await readFile(stem + '.json', 'utf8'));
    spec = {
      name, exchange: await loadBlueprint(stem + '.txt', manifest.blueprintSha256), entities: manifest.entityCount,
      bounds: { minX: 0, minY: 0, maxX: manifest.width, maxY: manifest.height },
      ports: manifest.cells[0].ports.map(({ role, item, position, direction, itemsPerMinute }) => (
        { role, item, position, direction, medium: 'belt', rate: itemsPerMinute }
      )),
    };
  } else {
    const directory = join(output, name);
    const { entries: [entry] } = JSON.parse(await readFile(join(directory, 'interfaces.json'), 'utf8'));
    spec = {
      ...entry, name, exchange: await loadBlueprint(join(directory, entry.file), entry.sha256),
      ports: entry.ports.map((port) => port.fluid && port.role === 'input'
        ? { ...port, supplyPerMinute: fluidSupply[name][port.fluid] }
        : port),
    };
  }
  return {
    ...spec, sha256: sha256(spec.exchange), extendBeltPorts: true, anchor: { x: index * 240, y: 0 },
  };
}

const warmup = job.warmup * 3600;
const duration = job.minutes * 3600;
let fixture, reportFile;
if (profile === 'workshops') {
  const names = requested.length ? [...new Set(requested)] : [...Object.keys(pages), ...Object.keys(fluidSupply)];
  const fixtures = await Promise.all(names.map(loadWorkshop));
  fixture = { warmup, duration, fixtures };
  reportFile = join(output, `workshops-server-${names.join('-')}.json`);
} else {
  if (requested.length) throw new Error('The research profile tests the center and both copies.');
  const directory = join(output, 'research');
  const manifest = JSON.parse(await readFile(join(directory, 'research-mixed.json'), 'utf8'));
  const exchange = await loadBlueprint(join(directory, 'research-mixed.txt'), manifest.blueprintSha256);
  fixture = { ...manifest, hash: sha256(exchange), exchange, warmup, duration };
  reportFile = join(directory, job.report);
}

const control = await readFile(new URL(job.control, import.meta.url), 'utf8');
const report = runHeadlessScenario({ control, fixture, report: job.report, ticks: warmup + duration + 120 });
await writeFile(reportFile, JSON.stringify(report, null, 2) + '\n');
console.log(resolve(reportFile));
for (const entry of report.entries ?? report.centers ?? []) {
  const rates = entry.outputs?.map(({ name, actualPerMinute }) => `${name}=${actualPerMinute.toFixed(2)}/min`).join(', ');
  console.log(entry.name, entry.error ?? rates ?? `${entry.researchUnitsPerMinute?.toFixed(2)}/min`, entry.pass ? 'PASS' : 'FAIL');
}
if (!report.pass || report.scenarioExit !== 0) {
  if (report.error) console.error(report.error);
  process.exitCode = 1;
}

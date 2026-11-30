import { createHash } from 'node:crypto';
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { patchArchive, withNativeWorkspace, writeFixture } from '../../commission/commission-save.mjs';
import { translatePoint } from '../../site-plan.mjs';
import { fullCargoRoute } from '../freight.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  output: { type: 'string' }, report: { type: 'string' }, factorio: { type: 'string' },
  'observe-only': { type: 'boolean' }, 'prepare-only': { type: 'boolean' }, 'refresh-interrupts': { type: 'boolean' },
  'full-cargo': { type: 'boolean' }, 'previous-demand': { type: 'string' },
  'keep-workdir': { type: 'boolean' },
  'warmup-minutes': { type: 'string', default: '10' }, 'measured-minutes': { type: 'string', default: '30' },
  'settle-minutes': { type: 'string' },
} });
const usage = 'Usage: node commission.mjs SOURCE.zip WORLD-DIR M03-hybrid-mall.json --output SAVE.zip --report REPORT.json [--observe-only|--prepare-only] [--refresh-interrupts] [--full-cargo] [--previous-demand PATH] [--settle-minutes MINUTES]';
if (positionals.length !== 3 || !values.report || (!values['observe-only'] && !values.output) ||
    (values['previous-demand'] && !(values['full-cargo'] && values['refresh-interrupts'])) ||
    (values['observe-only'] && (values.output || values['prepare-only'] || values['settle-minutes'] || values['refresh-interrupts']))) throw new Error(usage);
const [source, directory, mallManifest] = positionals.map((path) => resolve(path));
const output = values.output ? resolve(values.output) : null;
const reportPath = resolve(values.report);
if (source === output || source === reportPath || output === reportPath ||
    (output && (!output.endsWith('.zip') || existsSync(output))) || existsSync(reportPath)) {
  throw new Error('Choose distinct, nonexistent output save and report paths.');
}
const warmupMinutes = Number(values['warmup-minutes']);
const measuredMinutes = Number(values['measured-minutes']);
const settleMinutes = Number(values['settle-minutes'] ?? 0);
if (![warmupMinutes, measuredMinutes].every(Number.isSafeInteger) || warmupMinutes < 0 || measuredMinutes < 1 ||
    warmupMinutes + measuredMinutes > 90) throw new Error('Use a whole-minute test window of between 1 and 90 game minutes.');
if (!Number.isSafeInteger(settleMinutes) || settleMinutes < 0 || settleMinutes > 45) {
  throw new Error('Use a whole-minute commissioning window of between 0 and 45 game minutes.');
}

const read = (file) => readFileSync(file, 'utf8');
const json = (file) => JSON.parse(read(file));
const here = (path) => new URL(path, import.meta.url);
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const world = json(join(directory, 'world-plan.json'));
const fixture = json(join(directory, 'fixture.json'));
const sourceDemand = json(join(directory, 'demand-chain.json'));
const demand = values['full-cargo'] ? { ...sourceDemand, trains: sourceDemand.trains.map(fullCargoRoute) } : sourceDemand;
const previousDemand = values['full-cargo'] && values['refresh-interrupts']
  ? (values['previous-demand'] ? json(resolve(values['previous-demand'])) : sourceDemand)
  : undefined;
const bulk = json(mallManifest);
const low = json(here('../../mall/M02-robot-mall.json'));
const bulkSite = world.areas.find(({ id }) => id === 'mall-bulk');
const lowSite = world.areas.find(({ id }) => id === 'mall-catalog');
if (!bulkSite || !lowSite || !demand.trains.length || !world.stations.length ||
    new Set(demand.trains.map(({ group }) => group)).size !== demand.trains.length) {
  throw new Error('Expected both shop areas, native docks, and uniquely named freight groups.');
}
const whole = (value, min, max) => value === undefined || (Number.isSafeInteger(value) && value >= min && value <= max);
if (demand.fuelMinimumCoal === undefined || !whole(demand.fuelMinimumCoal, 1, demand.startingCoal)) {
  throw new Error('Expected one fleet-wide fuel reserve within the starting inventory.');
}
for (const route of (previousDemand ?? sourceDemand).trains) {
  if (!whole(route.maxLoadTicks, 1, 0xffffffff) || !whole(route.unloadDwellTicks, 1, 0xffffffff) ||
      !whole(route.departurePriority, 0, 255) || !whole(route.minTimedLoad, 1, route.batch) ||
      (route.minTimedLoad !== undefined && !route.maxLoadTicks)) {
    throw new Error('Invalid dispatch timing or priority for ' + route.group);
  }
}
const fullCargo = demand.trains[0].loading.type === 'full';
for (const route of demand.trains) {
  if ((route.loading.type === 'full') !== fullCargo) throw new Error('Mixed dispatch modes in one fleet.');
  if (!fullCargo) continue;
  const slots = route.cargoSlots;
  const validCapacity = [route.capacity, route.batch].every(Number.isSafeInteger) &&
    route.batch > 0 && route.batch <= route.capacity;
  const validWagon = route.wagon === 'fluid-wagon' ? route.batch === route.capacity :
    route.wagon === 'cargo-wagon' && Array.isArray(slots) && slots.length === route.wagonCount &&
      slots.every((slot) => Number.isSafeInteger(slot) && slot >= 0 && slot <= 40) && slots.some((slot) => slot > 0);
  if (!validCapacity || !validWagon) {
    throw new Error('Invalid cargo capacity for ' + route.group);
  }
}
if (previousDemand) {
  const targets = new Map(demand.trains.map((route) => [route.destination, route]));
  const ports = new Set(previousDemand.trains.map((route) => route.destination));
  if (targets.size !== demand.trains.length || ports.size !== previousDemand.trains.length || ports.size !== targets.size ||
      previousDemand.trains.some((route) => {
        const target = targets.get(route.destination);
        return !target || target.source !== route.source || target.wagon !== route.wagon || target.wagonCount !== route.wagonCount;
      })) {
    throw new Error('The previous demand plan must have the same regular rail routes.');
  }
}
const highThroughput = {
  rail: 90, 'fast-transport-belt': 24, 'transport-belt': 60, 'underground-belt': 6, 'fast-underground-belt': 4,
  splitter: 5, 'fast-splitter': 3, 'rail-signal': 8, 'rail-chain-signal': 6, inserter: 8,
  'long-handed-inserter': 6, 'fast-inserter': 8, 'bulk-inserter': 3, 'assembling-machine-1': 4,
  'assembling-machine-2': 4, 'electric-mining-drill': 5, 'steel-furnace': 15, 'stone-furnace': 10,
  'steel-chest': 15, pipe: 20, 'pipe-to-ground': 6, 'medium-electric-pole': 10, 'big-electric-pole': 6, 'stone-wall': 20,
};
const map = (site, position) => translatePoint(position, site.factoryOrigin, site.turns);
const bulkItems = new Set(bulk.outputs.filter(({ pickup, internalOnly }) => pickup || internalOnly).map(({ item }) => item));
const privateBelts = bulk.outputs.some(({ item, internalOnly }) => item === 'transport-belt' && internalOnly);
const catalogMeasured = new Set(['engine-unit', 'electric-engine-unit', 'lab', 'locomotive']);
if (privateBelts) catalogMeasured.add('transport-belt');
const mall = {
  internal: bulk.outputs.filter(({ internalOnly }) => internalOnly).map(({ item, key, stock, machineCount }) => ({
    item, key, position: map(bulkSite, stock), machineCount,
  })),
  products: [
    ...bulk.outputs.filter(({ pickup }) => pickup).map(({ item, stock, maxCount, pickupFloor }) => ({
      item, zone: 'bulk', position: map(bulkSite, stock), quota: maxCount, floor: pickupFloor, requested: highThroughput[item] ?? 5,
    })),
    ...low.outputs.filter(({ pickup, item }) => pickup && !bulkItems.has(item)).map(({ item, position, stackSize, defaultStacks }) => ({
      item, zone: 'catalog', position: map(lowSite, position), quota: stackSize * defaultStacks, floor: 0, requested: 2,
    })),
  ],
  bulkPower: { name: 'substation', position: map(bulkSite, bulk.power) },
  buses: bulk.busLanes.map(({ items, sample }) => ({ items, position: map(bulkSite, sample) })),
  machines: [
    ...bulk.machines.map(({ key, name, recipe, position }) => ({ key, name, recipe, position: map(bulkSite, position) })),
    ...low.machineAnchors.filter(({ item }) => catalogMeasured.has(item)).map(({ item, machine, recipe, position }) => ({
      key: 'catalog-' + item, name: machine, recipe, position: map(lowSite, position),
    })),
  ],
  bulkRoboports: [...bulk.roboports.map((position) => map(bulkSite, position)), ...(world.fuelRoboports ?? [])],
  catalogRoboports: low.roboports.map((position) => map(lowSite, position)),
};
const inputSha256 = hash(source);
const median = world.medianPower ?? { positions: world.poleTaps.map(({ position }) => position), connections: [] };
const belts = new Map();
for (const { source: from, destination: to } of world.materialLinks) {
  for (const { medium, item, position } of [from, to]) {
    if (medium !== 'belt') continue;
    const key = [position.x, position.y].join(',');
    const previous = belts.get(key);
    if (previous && previous.item !== item) throw new Error('Conflicting single-material belt port at ' + key);
    belts.set(key, { item, position });
  }
}
const native = {
  stationSpecs: world.stations, oreSites: world.oreSites, median, networkAnchor: world.sourcePole,
  seed: world.seed, mapBlueprintSha256: world.blueprintSha256, mallBlueprintSha256: bulk.blueprintSha256,
  armor: fixture.armor, research: fixture.researched, spawn: fixture.spawn,
  demand, previousDemand,
  mall, transferBelts: [...belts.values()], batchSize: 4, batchSpacing: 180, quietTicks: 180,
  warmupTicks: warmupMinutes * 3600, sampleTicks: measuredMinutes * 3600,
};

function module(name, path) {
  return 'local ' + name + ' = (function()\n' + read(here(path)) + '\nend)()\n';
}

function readProof(run, args, path, label) {
  try {
    run(args, label);
  } catch (error) {
    if (existsSync(path)) {
      const result = json(path);
      if (result.pass === false) return result;
    }
    throw error;
  }
  return json(path);
}

withNativeWorkspace({ factorio: values.factorio, keepWorkdir: values['keep-workdir'] }, ({ scratch, saves, proofs, run }) => {
  const original = join(scratch, 'original-control.lua');
  const archive = join(saves, output ? basename(output) : 'terrain-replay.zip');
  const proof = (name) => join(proofs, name + '.json');
  const moduleBase = module('construction', '../../native/build-world.lua') +
    module('fleet', '../../commission/fleet-launch.lua') + module('dispatch', './dispatch.lua') + module('audit', './audit.lua');
  const refreshing = values['refresh-interrupts'];
  const activation = moduleBase + (refreshing ? read(here('./refresh-interrupts.lua')) :
    module('loading', '../../commission/fleet-loading.lua') + read(here('./commission.lua')));
  const observation = moduleBase + read(here('./observe.lua'));
  copyFileSync(source, archive);
  if (hash(archive) !== inputSha256 || hash(source) !== inputSha256) throw new Error('The source save changed during copying.');
  let build;
  if (!values['observe-only']) {
    writeFileSync(join(scratch, 'bootstrap.lua'), activation);
    patchArchive(archive, 'Attach', original, scratch, writeFixture(scratch, 'build', native));
    const initial = readProof(run, ['--test-save', archive, '--test-arg', 'inspect', '--test-ticks', '60'],
      proof('terrain-activation-inspect'), 'Native world before activation');
    if (!initial.pass) throw new Error(initial.error ?? 'Native world is not ready for activation.');
    const endTick = refreshing ? initial.tick :
      initial.tick + (Math.ceil(demand.trains.length / native.batchSize) - 1) * native.batchSpacing + native.quietTicks;
    const saveTick = endTick + settleMinutes * 3600 + 1;
    build = readProof(run, ['--load-game', archive, '--until-tick', String(saveTick)], proof('terrain-activation'),
      'Native grouped freight activation');
    if (!build.pass || build.savedTick !== endTick) throw new Error(build.error ?? 'Native save ended before the full fleet was activated.');
    build.settledGameMinutes = settleMinutes;
    build.saveTick = saveTick;
    patchArchive(archive, 'Restore', original, scratch);
    run(['--benchmark', archive, '--benchmark-ticks', '1'], 'Stock scenario reopen');
  }
  const saveSha256 = hash(archive);
  const replay = join(saves, 'terrain-observe.zip');
  copyFileSync(archive, replay);
  writeFileSync(join(scratch, 'bootstrap.lua'), observation);
  patchArchive(replay, 'Attach', original, scratch, writeFixture(scratch, 'observe', native));
  const ticks = values['prepare-only'] ? 60 : native.warmupTicks + native.sampleTicks + 120;
  const testArgs = ['--test-save', replay, '--test-ticks', String(ticks)];
  if (values['prepare-only']) testArgs.push('--test-arg', 'inspect');
  const observationResult = readProof(run, testArgs, proof('terrain-observation'), 'Native saved-rail and supermarket replay');
  const pass = observationResult.pass && (!build || observationResult.initialTick > build.savedTick);
  const report = { pass, inputSha256, saveSha256, nativeFreeplay: true, build,
    observedUnmodifiedSave: !values['prepare-only'], observation: observationResult };
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  if (output && pass) {
    mkdirSync(dirname(output), { recursive: true });
    copyFileSync(archive, output, constants.COPYFILE_EXCL);
  }
  console.log(JSON.stringify({ pass, output: pass ? output : null, reportPath, sha256: saveSha256, summary: observationResult.summary,
    gates: observationResult.gates, errors: observationResult.error }));
  if (!pass) process.exitCode = 1;
});

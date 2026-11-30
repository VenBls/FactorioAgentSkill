import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { decodeBlueprint, designBlueprint } from '../../lib/index.mjs';

const directory = resolve(process.argv[2] ?? 'out/robot-rail-start/world');
const source = await readFile(join(directory, 'world-geometry.txt'), 'utf8');
const { blueprint } = decodeBlueprint(source);
const fixture = JSON.parse(await readFile(join(directory, 'fixture.json'), 'utf8'));
const material = JSON.parse(await readFile(join(directory, 'material-links.json'), 'utf8'));
if (material.failures.length) throw new Error('The world plan still has unconnected material links.');

const directPrototypes = new Set([
  'offshore-pump', 'pumpjack', 'electric-mining-drill', 'train-stop', 'rail-chain-signal', 'rail-signal',
]);
const railPrototypes = new Set(['straight-rail', 'curved-rail-a', 'curved-rail-b', 'half-diagonal-rail']);
const chunkSize = 192;
const tiles = new Map();
const locations = new Map();
const direct = [];
for (const entity of blueprint.entities) {
  const { entity_number, name, position, direction } = entity;
  if (directPrototypes.has(name)) {
    direct.push({ id: 'entity-' + entity_number, name, position, direction,
      ...(entity.station ? { station: entity.station, trainLimit: entity.manual_trains_limit } : {}),
    });
    locations.set(entity_number, { name, position });
    continue;
  }
  const x = Math.floor(position.x / chunkSize) * chunkSize;
  const y = Math.floor(position.y / chunkSize) * chunkSize;
  const tier = railPrototypes.has(name) ? 0 : 1;
  const key = tier + '_' + x + '_' + y;
  if (!tiles.has(key)) tiles.set(key, { key, origin: { x, y }, tier, entities: [], wires: [] });
  const partition = tiles.get(key);
  const local = partition.entities.length + 1;
  locations.set(entity_number, { name, position, partition, local });
  partition.entities.push({ ...entity, entity_number: local,
    position: { x: position.x - x, y: position.y - y },
  });
}
const worldWires = [];
for (const [fromNumber, fromConnector, toNumber, toConnector] of blueprint.wires ?? []) {
  const from = locations.get(fromNumber);
  const to = locations.get(toNumber);
  if (fromConnector !== 5 && toConnector !== 5 && from.partition && from.partition === to.partition) {
    from.partition.wires.push([from.local, fromConnector, to.local, toConnector]);
  } else {
    worldWires.push({
      from: { name: from.name, position: from.position },
      to: { name: to.name, position: to.position },
      fromConnector,
      toConnector,
    });
  }
}

const partitionDirectory = join(directory, 'native-parts');
await mkdir(partitionDirectory, { recursive: true });
const parts = [...tiles.values()].sort((a, b) => a.tier - b.tier || a.key.localeCompare(b.key));
fixture.blueprints = [];
for (const { key, origin, entities, wires } of parts) {
  const output = designBlueprint({ label: '开局场地 ' + key, entities, wires });
  const filename = key + '.txt';
  await writeFile(join(partitionDirectory, filename), output.blueprint + '\n');
  fixture.blueprints.push({
    id: key,
    path: 'native-parts/' + filename,
    position: origin,
    origin: { x: 0, y: 0 },
    ...(fixture.preserveTerrain ? {} : { foundation: 'landfill' }),
    clearCollisions: fixture.preserveTerrain ? { natural: true, naturalPadding: 0.5, hostile: true }
      : { natural: true, cliffs: true, hostile: true },
  });
}
fixture.entities = [...(fixture.entities ?? []), ...direct];
fixture.worldWires = worldWires;
fixture.replaceWorldCopper = true;
fixture.collectPlacementErrors = true;
fixture.materialAudit = material.passages.map(({ title, source, destination }) => ({ title, source, destination }));
const xs = blueprint.entities.map(({ position }) => position.x);
const ys = blueprint.entities.map(({ position }) => position.y);
fixture.reveal = [{
  left_top: { x: Math.floor(Math.min(...xs)) - 16, y: Math.floor(Math.min(...ys)) - 16 },
  right_bottom: { x: Math.ceil(Math.max(...xs)) + 16, y: Math.ceil(Math.max(...ys)) + 16 },
}];
await writeFile(join(directory, 'fixture-native.json'), JSON.stringify(fixture, null, 2) + '\n');
console.log(`${parts.length} native placements, ${direct.length} direct rail/terrain entities, ${worldWires.length} world wires.`);

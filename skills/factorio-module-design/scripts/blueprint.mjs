#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';

const rootTypes = ['blueprint', 'blueprint_book', 'deconstruction_planner', 'upgrade_planner'];
const usage = 'Usage: node blueprint.mjs encode|decode|inspect <file or -> [output file]';

function identify(document) {
  const types = rootTypes.filter((type) => Object.hasOwn(document ?? {}, type));
  if (types.length !== 1 || !document[types[0]] || typeof document[types[0]] !== 'object' || Array.isArray(document[types[0]])) {
    throw new Error('Expected one Factorio blueprint, book, or planner object');
  }
  return [types[0], document[types[0]]];
}

function parseExchange(input) {
  if (input.startsWith('{')) return JSON.parse(input);
  const version = input.charAt(0);
  if (version !== '0') throw new Error('Expected JSON or a Factorio exchange string with format prefix 0');
  const encoded = input.slice(1).replace(/\s/g, '');
  const compressed = Buffer.from(encoded, 'base64');
  if (!encoded || compressed.toString('base64') !== encoded) throw new Error('Invalid exchange string base64');
  return JSON.parse(inflateSync(compressed).toString('utf8'));
}

function increment(counts, key) {
  counts[key] = (counts[key] ?? 0) + 1;
}

function inspect(document) {
  const [type, item] = identify(document);
  const summary = { type, label: item.label, prototypeVersion: item.version };
  if (type === 'blueprint_book') {
    return { ...summary, entries: (item.blueprints ?? []).map(({ index, ...entry }) => ({ index, ...inspect(entry) })) };
  }
  if (type !== 'blueprint') return summary;

  const prototypes = Object.create(null);
  const recipes = Object.create(null);
  const stations = [];
  let entityCenterBounds;
  for (const entity of item.entities ?? []) {
    increment(prototypes, entity.name);
    if (entity.recipe) increment(recipes, entity.recipe);
    if (entity.name === 'train-stop') {
      stations.push({ name: entity.station, position: entity.position, manualTrainLimit: entity.manual_trains_limit });
    }
    const { x, y } = entity.position ?? {};
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    entityCenterBounds ??= { minX: x, minY: y, maxX: x, maxY: y };
    entityCenterBounds.minX = Math.min(entityCenterBounds.minX, x);
    entityCenterBounds.minY = Math.min(entityCenterBounds.minY, y);
    entityCenterBounds.maxX = Math.max(entityCenterBounds.maxX, x);
    entityCenterBounds.maxY = Math.max(entityCenterBounds.maxY, y);
  }
  return { ...summary, entityCount: item.entities?.length ?? 0, tileCount: item.tiles?.length ?? 0,
    entityCenterBounds, prototypes, recipes, stations };
}

try {
  const [verb, source, destination, ...extra] = process.argv.slice(2);
  if (!['encode', 'decode', 'inspect'].includes(verb) || !source || extra.length) throw new Error(usage);
  const input = readFileSync(source === '-' ? 0 : source, 'utf8').trim();
  const document = verb === 'encode' ? JSON.parse(input) : parseExchange(input);
  identify(document);
  let result;
  if (verb === 'encode') result = `0${deflateSync(JSON.stringify(document), { level: 9 }).toString('base64')}`;
  else result = JSON.stringify(verb === 'inspect' ? inspect(document) : document, null, 2);
  if (destination && destination !== '-') writeFileSync(destination, `${result}\n`, 'utf8');
  else process.stdout.write(`${result}\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}

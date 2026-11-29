import { createSmelting } from '../../f21-iron/smelting.mjs';
import { createProduction } from '../../f23-smelting/production.mjs';
import { readFileSync } from 'node:fs';
import { decodeBlueprint } from '../../../lib/blueprint.mjs';
import { createChemistry, createOilRefining, createPlastic } from './chemistry.mjs';
import { createBlueCircuits, createRedCircuits } from './circuits.mjs';
import { createCrudeOil, createMining, createSteam, createWater } from './sources.mjs';

function standardizeBeltPorts(component, materials) {
  return {
    ...component,
    ports: component.ports.map(({ role: key, ...port }) => {
      if (key === 'power') return { ...port, role: key, key };
      const [role, item, rate] = materials[key];
      return { ...port, role, key, medium: 'belt', item, rate };
    }),
  };
}

function smelting(profile) {
  const component = createProduction({ profile });
  const { rawPerMinute, fuelPerMinute, productPerMinute } = component.ratings;
  return standardizeBeltPorts(component, {
    raw: ['input', profile === 'copper' ? 'copper-ore' : 'iron-ore', rawPerMinute],
    fuel: ['input', 'coal', fuelPerMinute],
    product: ['output', `${profile}-plate`, productPerMinute],
  });
}

function bricks() {
  const component = createSmelting({ lines: 1, furnacesPerRow: 12 });
  const { furnaces, coalPerMinute } = component.ratings;
  const result = standardizeBeltPorts(component, {
    ore: ['input', 'stone', 1800],
    fuel: ['input', 'coal', coalPerMinute],
    plate: ['output', 'stone-brick', 900],
  });
  return { ...result, ratings: { furnaces, rawPerMinute: 1800, fuelPerMinute: coalPerMinute, productPerMinute: 900 } };
}

function greenCircuits() {
  const source = '../../green-redline/G02-green';
  const { blueprint } = decodeBlueprint(readFileSync(new URL(`${source}.txt`, import.meta.url)));
  const design = JSON.parse(readFileSync(new URL(`${source}.json`, import.meta.url), 'utf8'));
  const ports = design.cells[0].ports.map(({ position, itemsPerMinute, item, role, direction }) => {
    if (role !== 'power') return { position, rate: itemsPerMinute, role, direction, item, key: item, medium: 'belt' };
    const pole = blueprint.entities.find((entity) => entity.name === 'medium-electric-pole'
      && entity.position.x === position.x && entity.position.y === position.y);
    return { role, key: role, position, entityNumber: pole.entity_number };
  });
  return { entities: blueprint.entities, wires: blueprint.wires, ports,
    bounds: { minX: 0, minY: 0, maxX: design.width, maxY: design.height },
    ratings: { productPerMinute: 1200, copperPlatePerMinute: 1800, ironPlatePerMinute: 1200 } };
}

const industryBuilders = {
  'mine-iron': (options) => createMining('iron-ore', options),
  'mine-copper': (options) => createMining('copper-ore', options),
  'mine-coal': (options) => createMining('coal', options),
  'mine-stone': (options) => createMining('stone', options),
  'water': createWater,
  'crude-oil': createCrudeOil,
  'steam-power': createSteam,
  'iron-plate': () => smelting('iron'),
  'copper-plate': () => smelting('copper'),
  'steel-plate': () => smelting('steel'),
  'stone-brick': bricks,
  'electronic-circuit': greenCircuits,
  'advanced-circuit': createRedCircuits,
  'processing-unit': createBlueCircuits,
  'oil-refining': createOilRefining,
  'plastic-bar': createPlastic,
  'sulfur': (options) => createChemistry('sulfur', options),
  'sulfuric-acid': (options) => createChemistry('sulfuric-acid', options),
  'battery': (options) => createChemistry('battery', options),
  'lubricant': (options) => createChemistry('lubricant', options),
  'heavy-oil-cracking': (options) => createChemistry('heavy-oil-cracking', options),
  'light-oil-cracking': (options) => createChemistry('light-oil-cracking', options),
};

export const industryNames = Object.freeze(Object.keys(industryBuilders));

export function createIndustry(name, options) {
  if (!Object.hasOwn(industryBuilders, name)) throw new RangeError(`Unknown industry ${name}.`);
  return { name, ...industryBuilders[name](options) };
}

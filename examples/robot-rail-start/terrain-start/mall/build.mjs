import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { designBlueprint } from '../../../../lib/index.mjs';
import { buildHybridMall } from './layout.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  'intermittent-supply': { type: 'boolean' }, 'split-upgrades': { type: 'boolean' },
  'tier2-logistics': { type: 'boolean' }, 'steady-logistics': { type: 'boolean' },
} });
if (positionals.length > 1) throw new Error('Usage: node build.mjs [DIRECTORY] [--intermittent-supply [--split-upgrades] | --tier2-logistics | --steady-logistics]');
const steadyLogistics = values['steady-logistics'] ?? false;
const tier2Logistics = values['tier2-logistics'] ?? steadyLogistics;
const intermittentSupply = values['intermittent-supply'] ?? tier2Logistics;
const splitUpgrades = values['split-upgrades'] ?? tier2Logistics;
const defaultDirectory = steadyLogistics ? 'mall-steady-logistics' : tier2Logistics ? 'mall-tier2-logistics'
  : splitUpgrades ? 'mall-split-upgrades' : intermittentSupply ? 'mall-intermittent' : 'mall';
const destination = resolve(positionals[0] ?? join('out/robot-rail-start/terrain-start', defaultDirectory));
const { entities, wires, ...layout } = buildHybridMall({ intermittentSupply, splitUpgrades, tier2Logistics, steadyLogistics });
const blueprint = designBlueprint({
  label: 'M03 · 总线与机器人超市',
  description: '铁路原料先并入半带总线，常用成品通过实体皮带从基础件生产到供货箱。物流机器人负责取货与低频分发。',
  entities, wires,
}).blueprint + '\n';
const blueprintSha256 = createHash('sha256').update(blueprint).digest('hex');
const supplyProfile = steadyLogistics ? 'steady-logistics' : tier2Logistics ? 'tier2-logistics'
  : splitUpgrades ? 'intermittent-handoff' : intermittentSupply ? 'intermittent' : undefined;
mkdirSync(destination, { recursive: true });
writeFileSync(join(destination, 'M03-hybrid-mall.txt'), blueprint);
writeFileSync(join(destination, 'M03-hybrid-mall.json'), JSON.stringify({ ...layout, blueprintSha256,
  entityCount: entities.length, wireCount: wires.length,
  ...(supplyProfile && { supplyProfile }) }, null, 2) + '\n');
console.log(JSON.stringify({ destination, ratings: layout.ratings, bounds: layout.bounds,
  ports: layout.solidInputs, power: layout.power, roboports: layout.roboports, entityCount: entities.length }));

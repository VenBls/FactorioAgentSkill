import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { designBlueprint } from '../../../../lib/index.mjs';
import { buildHybridMall } from './layout.mjs';

const destination = resolve(process.argv[2] ?? 'out/robot-rail-start/terrain-start/mall');
const { entities, wires, ...layout } = buildHybridMall();
const blueprint = designBlueprint({
  label: 'M03 · 总线与机器人超市',
  description: '铁路原料先并入半带总线，常用成品通过实体皮带从基础件生产到供货箱。物流机器人负责取货与低频分发。',
  entities, wires,
}).blueprint + '\n';
const blueprintSha256 = createHash('sha256').update(blueprint).digest('hex');
mkdirSync(destination, { recursive: true });
writeFileSync(join(destination, 'M03-hybrid-mall.txt'), blueprint);
writeFileSync(join(destination, 'M03-hybrid-mall.json'), JSON.stringify({ ...layout, blueprintSha256,
  entityCount: entities.length, wireCount: wires.length }, null, 2) + '\n');
console.log(JSON.stringify({ destination, ratings: layout.ratings, bounds: layout.bounds,
  ports: layout.solidInputs, power: layout.power, roboports: layout.roboports, entityCount: entities.length }));

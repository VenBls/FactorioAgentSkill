import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { designBlueprint } from '../../../lib/designer.mjs';
import { buildRobotMall } from './layout.mjs';

export function buildRobotMallBlueprint() {
  const { entities, wires, ...metadata } = buildRobotMall();
  const result = designBlueprint({
    label: 'M02 机器人铁路超市｜厂内模块',
    description: '物流系统研究后运行。西侧接 12 路固体传送带、4 路独立液管和供电，先向任一机器人指令平台投放物流机器人。中央信号器按堆设置补货数量。',
    icons: [
      { index: 1, signal: { name: 'logistic-robot' } },
      { index: 2, signal: { name: 'requester-chest' } },
    ],
    entities, wires,
  });
  const blueprintText = `${result.blueprint}\n`;
  const manifest = { blueprintSha256: createHash('sha256').update(blueprintText).digest('hex'),
    entityCount: result.inspection.entityCount, wireCount: result.inspection.wireCount, ...metadata };
  return { ...result, blueprintText, manifest };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { blueprintText, manifest } = buildRobotMallBlueprint();
  writeFileSync(new URL('./M02-robot-mall.txt', import.meta.url), blueprintText);
  writeFileSync(new URL('./M02-robot-mall.json', import.meta.url), `${JSON.stringify(manifest, null, 2)}\n`);
}

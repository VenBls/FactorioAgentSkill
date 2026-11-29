import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeBlueprint } from '../../../lib/blueprint.mjs';
import { createIndustry, industryNames } from './index.mjs';
import { describeExtension } from './extension.mjs';
import { extensionReadme } from './extension-readme.mjs';

const destination = process.argv[2] ?? fileURLToPath(new URL('../../../out/robot-rail-start/industries/', import.meta.url));
const prototypeVersion = 2 * 2 ** 48 + 2 ** 32 + 25 * 2 ** 16;
const titles = {
  'mine-iron': '铁矿采掘', 'mine-copper': '铜矿采掘', 'mine-coal': '煤矿采掘', 'mine-stone': '石矿采掘',
  water: '岸边取水', 'crude-oil': '油井采掘', 'steam-power': '燃煤蒸汽发电',
  'iron-plate': '铁板冶炼', 'copper-plate': '铜板冶炼', 'steel-plate': '铁矿直出钢', 'stone-brick': '石砖烧制',
  'electronic-circuit': '绿板工场', 'advanced-circuit': '红板工场', 'processing-unit': '蓝板工场',
  'oil-refining': '高级石油加工', 'plastic-bar': '塑料工场', sulfur: '硫磺工场', 'sulfuric-acid': '硫酸工场',
  battery: '电池工场', lubricant: '润滑油工场', 'heavy-oil-cracking': '重油裂解', 'light-oil-cracking': '轻油裂解',
};

function blueprintFor(industry) {
  const output = industry.ports.find(({ role }) => role === 'output');
  const icon = output?.item ? { name: output.item }
    : output?.fluid ? { type: 'fluid', name: output.fluid }
    : { name: 'steam-engine' };
  const description = industry.ports
    .filter(({ role }) => role !== 'power')
    .map(({ role, item, fluid, position, rate }) => `${role === 'input' ? '进' : '出'} ${item ?? fluid} (${position.x}, ${position.y})${rate == null ? '' : ` ${rate}/分钟`}`)
    .join('\n');
  return { blueprint: { item: 'blueprint', version: prototypeVersion, label: titles[industry.name], description,
    icons: [{ index: 1, signal: icon }], entities: industry.entities, wires: industry.wires } };
}

async function readIfPresent(path) {
  try { return await readFile(path, 'utf8'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

async function writeBlueprint(file, exchange) {
  const path = join(destination, file);
  if (await readIfPresent(path) !== exchange) await writeFile(path, exchange);
}

await mkdir(destination, { recursive: true });
const pages = [];
const entries = [];
const reportFile = 'industry-throughput-space-age.json';
const report = JSON.parse(await readIfPresent(join(destination, reportFile)) ?? 'null');
for (const name of industryNames) {
  const industry = createIndustry(name);
  const document = blueprintFor(industry);
  const file = `${name}.txt`;
  const exchange = encodeBlueprint(document) + '\n';
  await writeBlueprint(file, exchange);
  const { entities, wires, ...entry } = industry;
  const sha256 = createHash('sha256').update(exchange).digest('hex');
  const tested = report?.entries.find((result) => result.name === name && result.pass && result.blueprintSha256 === sha256);
  const extension = describeExtension(industry, tested ? report : undefined);
  entries.push({ ...entry, ...extension, label: titles[name], file, entities: entities.length, sha256 });
  pages.push({ index: pages.length, ...document });
}
const book = { blueprint_book: { item: 'blueprint-book', version: prototypeVersion, label: '铁路城市 · 专精生产单元',
  description: '实物带料与管道接口。矿机和取水泵需摆在对应的矿区、油井和岸边。', active_index: 0, blueprints: pages } };
await writeBlueprint('industry-book.txt', encodeBlueprint(book) + '\n');
const laneEvidence = report?.pass ? { file: reportFile, engineVersion: report.engineVersion,
  warmupGameMinutes: report.warmupGameMinutes, measuredGameMinutes: report.measuredGameMinutes } : undefined;
await writeFile(join(destination, 'interfaces.json'), JSON.stringify({ units: 'per-minute', blueprintVersion: '2.1.25', laneEvidence, entries }, null, 2) + '\n');
await writeFile(join(destination, 'README.md'), extensionReadme(entries, laneEvidence));

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeBlueprint, encodeBlueprint } from '../../lib/blueprint.mjs';

const requestedRoot = process.argv[2];
const mixed = requestedRoot === '--mixed';
const compact = mixed || requestedRoot === '--compact';
const defaultDirectory = compact ? '../../out/science-workshops-compact/' : '../../out/science-workshops/';
const root = requestedRoot && !compact ? requestedRoot : fileURLToPath(new URL(defaultDirectory, import.meta.url));
const files = [
  'red-green/red.txt',
  'red-green/green.txt',
  'gray/gray.txt',
  'blue/blue-science.txt',
  'purple/purple-science.txt',
  mixed ? 'research/research-mixed.txt' : 'research/research.txt',
];
const pages = await Promise.all(files.map(async (file, index) => {
  const { blueprint } = decodeBlueprint(await readFile(join(root, file), 'utf8'));
  if (!blueprint) throw new Error(`${file} must be a single blueprint`);
  return { index, blueprint };
}));
const book = {
  blueprint_book: {
    item: 'blueprint-book',
    label: mixed ? '红带科研工场 · 五色生产与八瓶科研'
      : compact ? '红带科研工场 · 六页紧凑版' : '红带科研工场 · 五色瓶与七色科研中心',
    description: '五个瓶种各一座工场。每种固体原料用独立红带。蓝瓶和紫瓶用仅接原油的基础石油加工。' +
      (mixed ? '科研中心用四条双料红带接红/绿、灰/蓝、紫/黄、白/农业。'
        : '科研中心分别接红、绿、灰、蓝、紫、黄、白七种科技包。'),
    active_index: 0,
    version: Math.max(...pages.map(({ blueprint }) => blueprint.version)),
    icons: ['automation-science-pack', 'logistic-science-pack', 'chemical-science-pack', 'production-science-pack']
      .map((name, index) => ({ index: index + 1, signal: { name } })),
    blueprints: pages,
  },
};
await writeFile(join(root, mixed ? 'science-workshops-mixed-book.txt' : 'science-workshops-book.txt'), encodeBlueprint(book) + '\n');

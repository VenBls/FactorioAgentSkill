import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { decodeBlueprint, encodeBlueprint } from '../../lib/blueprint.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  'input-full': { type: 'boolean' }, unit: { type: 'boolean' },
} });
const fullInput = values['input-full'];
const unit = values.unit;
assert.ok(!(fullInput && unit), 'Select either --input-full or --unit');
const folder = fullInput ? '../../out/fuel-chemistry/input-full/' : '../../out/fuel-chemistry/';
const root = resolve(positionals[0] ?? fileURLToPath(new URL(folder, import.meta.url)));
const destination = unit ? join(root, 'unit') : root;
const sourcePages = [
  { directory: 'rocket', file: unit ? 'rocket-fuel-cell.txt' : 'rocket-fuel.txt', product: 'rocket-fuel', title: '火箭燃料' },
  { directory: 'solid', file: 'solid-fuel.txt', product: 'solid-fuel', title: '固体燃料' },
  { directory: 'acid-lube', file: 'acid.txt', product: 'sulfuric-acid', title: '硫酸' },
  { directory: 'acid-lube', file: 'lubricant.txt', product: 'lubricant', title: '润滑油' },
  { directory: 'explosives', file: 'explosives.txt', product: 'explosives', title: '炸药' },
];
const arrayShare = {
  'rocket-fuel': { oil: 300, water: 206.25, waterTest: 215, output: 300 * 73 / 8800 },
  'solid-fuel': { oil: 300, water: 206.25, waterTest: 215, output: 300 * 0.09125 },
};

function unitManifest(entry, name, file, share) {
  if (!share) return { ...entry, name, file };
  const ports = entry.ports.map((port) => {
    if (port.key === 'crude-oil') return { ...port, rate: share.oil * 60, supplyPerMinute: share.oil * 60 };
    if (port.key === 'water') return { ...port, rate: share.water * 60, supplyPerMinute: share.waterTest * 60 };
    if (port.role === 'output') return { ...port, rate: share.output * 60 };
    return port;
  });
  return { ...entry, name, file, ports };
}
const snapFields = ['snap-to-grid', 'absolute-snapping', 'position-relative-to-grid'];
const sources = await Promise.all(sourcePages.map(async ({ directory, file, product, title }) => {
  const [bytes, manifest] = await Promise.all([
    readFile(join(root, directory, file)),
    readFile(join(root, directory, 'interfaces.json'), 'utf8'),
  ]);
  const entry = JSON.parse(manifest).entries.find((candidate) => candidate.file === file);
  assert.ok(entry, `Missing interface metadata for ${file}`);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256, `Source changed for ${file}`);
  const { blueprint } = decodeBlueprint(bytes);
  assert.ok(blueprint, `Expected a single blueprint page in ${file}`);
  assert.equal(blueprint.entities.length, entry.entities, `Entity count differs for ${file}`);
  assert.ok(blueprint.label.includes(title), `Expected “${title}” in the ${file} label`);
  assert.equal(blueprint.icons[0]?.signal.name, product, `Unexpected product icon for ${file}`);
  for (const key of snapFields) assert.ok(!Object.hasOwn(blueprint, key), `Unexpected ${key} in ${file}`);
  return { directory, product, entry, bytes, blueprint };
}));
const pages = sources.map(({ blueprint }, index) => ({ index, blueprint }));

const version = pages[0].blueprint.version;
for (const { blueprint } of pages) assert.equal(blueprint.version, version, 'Source versions must match');
const book = {
  blueprint_book: {
    item: 'blueprint-book',
    label: unit ? '燃料与化工 · 独立子单元' : fullInput ? '燃料与化工工场 · 满输入横向扩展' : '燃料与化工工场',
    description: '五页依次为火箭燃料、固体燃料、硫酸、润滑油、炸药。各工场独立接料、出料和接电。'
      + (unit ? '每页只包含上一版阵列中的一个可独立运行单元。' : fullInput ? '按主原料满输入配置。向东西并排复制。' : ''),
    version,
    active_index: 0,
    icons: [0, 1, 2, 4].map((page, index) => ({ index: index + 1, signal: pages[page].blueprint.icons[0].signal })),
    blueprints: pages,
  },
};
const exchange = encodeBlueprint(book) + '\n';
assert.deepEqual(decodeBlueprint(exchange), book, 'Book must preserve every source page payload');
if (unit) {
  const unitsByDirectory = new Map();
  for (const { directory, product, entry, bytes } of sources) {
    const outputDir = join(destination, directory);
    const name = product === 'sulfuric-acid' ? 'acid' : product;
    const file = `${name}.txt`;
    if (!unitsByDirectory.has(outputDir)) unitsByDirectory.set(outputDir, []);
    unitsByDirectory.get(outputDir).push(unitManifest(entry, name, file, arrayShare[product]));
    await mkdir(outputDir, { recursive: true });
    await writeFile(join(outputDir, file), bytes);
  }
  for (const [directory, entries] of unitsByDirectory) {
    await writeFile(join(directory, 'interfaces.json'), JSON.stringify({ entries }, null, 2) + '\n');
  }
}
const output = join(destination, 'fuel-chemistry-book.txt');
await writeFile(output, exchange);
assert.deepEqual(decodeBlueprint(await readFile(output)), book, 'Book readback differs');
console.log(output);
for (const { index, blueprint } of pages) console.log(index + 1, blueprint.label, blueprint.entities.length);

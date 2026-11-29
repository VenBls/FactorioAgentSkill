import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designBlueprint } from '../../lib/index.mjs';
import { buildMallLayout } from './layout.mjs';
import { analyzeRecipeClosure, createMallPlan, rawInputs, recipeProvenance } from './recipes.mjs';

const destination = process.argv[2] ?? fileURLToPath(new URL('.', import.meta.url));
const localRestrictions = [{ item: 'lightning-rod', requiredSurfaceProperty: { name: 'magnetic-field', min: 99, max: 99 } }];
const plan = createMallPlan({ omit: localRestrictions.map(({ item }) => item) });
const shotgun = analyzeRecipeClosure(['shotgun'], { rawInputs: [...rawInputs, 'wood'] }).reachable.shotgun;
const deliveries = [...plan.deliveries, { ...shotgun, section: 'guns', manual: { item: 'wood', perCraft: 5 } }];
const shoppingList = [...deliveries, ...plan.intermediates];
const intermediates = plan.intermediates.map((entry) => {
  const largestBatch = Math.max(0, ...shoppingList.flatMap(({ ingredients }) =>
    ingredients.filter(({ name }) => name === entry.item).map(({ amount }) => amount)));
  return { ...entry, maxOnBelt: Math.max(18, largestBatch * 2 + 12) };
});
const layout = buildMallLayout(deliveries, intermediates);
const deck = designBlueprint({
  label: 'M01 五料超市｜多排钢箱 · 集中补货',
  description: '西边从北到南接石矿、煤、钢、铜板、铁板。钢箱库存由南侧常量运算器按整组设置。霰弹枪的木材手放专用钢箱。需接电和相应科技。',
  icons: [
    { index: 1, signal: { name: 'steel-chest' } },
    { index: 2, signal: { name: 'assembling-machine-2' } },
  ],
  entities: layout.entities,
  wires: layout.wires,
});
const blueprint = deck.blueprint + '\n';
const { minX, minY, maxX, maxY } = deck.inspection.entityCenterBounds;
const manifest = {
  name: deck.document.blueprint.label,
  blueprintSha256: createHash('sha256').update(blueprint).digest('hex'),
  planet: 'nauvis',
  entityCount: deck.inspection.entityCount,
  bounds: { minX: Math.floor(minX), minY: Math.floor(minY), maxX: Math.ceil(maxX), maxY: Math.ceil(maxY) },
  sources: recipeProvenance,
  ports: layout.ports,
  outputs: layout.outputs,
  controls: layout.controls,
  manualInputs: layout.manualInputs,
  reader: layout.reader,
  intermediates,
  localRestrictions,
  unavailable: plan.unavailable,
};

await mkdir(destination, { recursive: true });
await writeFile(join(destination, 'M01-mall.txt'), blueprint);
await writeFile(join(destination, 'M01-mall.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`${manifest.entityCount} entities, ${manifest.outputs.length} delivery chests, SHA-256 ${manifest.blueprintSha256}`);

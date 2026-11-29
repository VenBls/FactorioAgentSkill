import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { items } from '../../m01-mall/recipes.mjs';

const manifest = JSON.parse(readFileSync(new URL('../mall/M02-robot-mall.json', import.meta.url), 'utf8'));

// Each row contains the native item name, warehouse stacks, personal minimum and personal maximum.
export const defaultQuotaCategories = [
  { name: '常驻｜运输与铁路', enabled: true, rows: [
    ['fast-transport-belt', 20, 400, 600],
    ['fast-underground-belt', 20, 40, 80],
    ['fast-splitter', 20, 30, 50],
    ['transport-belt', 20, 0, 100],
    ['underground-belt', 20, 0, 25],
    ['splitter', 20, 0, 20],
    ['rail', 20, 400, 600],
    ['rail-signal', 20, 50, 100],
    ['rail-chain-signal', 20, 50, 100],
    ['train-stop', 5, 6, 10],
  ] },
  { name: '常驻｜采掘与冶炼', enabled: true, rows: [
    ['electric-mining-drill', 10, 40, 80],
    ['burner-mining-drill', 10, 0, 20],
    ['electric-furnace', 10, 40, 80],
    ['steel-furnace', 10, 30, 50],
    ['stone-furnace', 10, 0, 25],
    ['pumpjack', 10, 10, 20],
  ] },
  { name: '常驻｜组装与机械臂', enabled: true, rows: [
    ['assembling-machine-2', 10, 40, 60],
    ['assembling-machine-1', 4, 0, 20],
    ['inserter', 6, 30, 50],
    ['burner-inserter', 4, 0, 25],
    ['long-handed-inserter', 8, 30, 50],
    ['fast-inserter', 10, 100, 150],
    ['bulk-inserter', 10, 80, 120],
  ] },
  { name: '常驻｜仓储与机器人', enabled: true, rows: [
    ['wooden-chest', 2, 0, 20],
    ['iron-chest', 4, 0, 25],
    ['steel-chest', 10, 40, 60],
    ['passive-provider-chest', 8, 30, 50],
    ['active-provider-chest', 4, 0, 20],
    ['requester-chest', 8, 30, 50],
    ['buffer-chest', 4, 10, 25],
    ['storage-chest', 8, 20, 40],
    ['roboport', 4, 8, 16],
    ['logistic-robot', 4, 25, 50],
    ['construction-robot', 4, 0, 50],
  ] },
  { name: '常驻｜电网与管路', enabled: true, rows: [
    ['small-electric-pole', 4, 0, 25],
    ['medium-electric-pole', 12, 80, 120],
    ['big-electric-pole', 10, 30, 50],
    ['substation', 8, 30, 50],
    ['small-lamp', 6, 20, 40],
    ['radar', 4, 8, 16],
    ['pipe', 12, 180, 300],
    ['pipe-to-ground', 10, 50, 100],
    ['pump', 8, 25, 50],
    ['offshore-pump', 10, 10, 20],
    ['storage-tank', 6, 16, 30],
  ] },
  { name: '常驻｜铺地与修理', enabled: true, rows: [
    ['concrete', 10, 100, 200],
    ['refined-concrete', 12, 200, 400],
    ['hazard-concrete', 3, 0, 100],
    ['refined-hazard-concrete', 2, 0, 100],
    ['landfill', 12, 300, 500],
    ['stone-wall', 10, 100, 200],
    ['gate', 4, 10, 20],
    ['repair-pack', 8, 50, 100],
  ] },
  { name: '按需｜机车与车辆', enabled: false, rows: [
    ['locomotive', 2, 1, 2],
    ['cargo-wagon', 3, 4, 8],
    ['fluid-wagon', 2, 4, 8],
    ['car', 1, 1, 1],
    ['tank', 1, 1, 1],
  ] },
  { name: '按需｜动力与化工', enabled: false, rows: [
    ['accumulator', 8, 50, 100],
    ['solar-panel', 8, 50, 100],
    ['steam-engine', 5, 20, 40],
    ['steam-turbine', 4, 12, 20],
    ['boiler', 6, 20, 40],
    ['heat-pipe', 6, 30, 50],
    ['heat-exchanger', 4, 8, 16],
    ['nuclear-reactor', 1, 1, 2],
    ['oil-refinery', 3, 4, 8],
    ['chemical-plant', 5, 10, 20],
    ['centrifuge', 2, 1, 3],
    ['lab', 3, 6, 10],
    ['solid-fuel', 8, 50, 100],
  ] },
  { name: '按需｜电路与显示', enabled: false, rows: [
    ['arithmetic-combinator', 4, 10, 20],
    ['decider-combinator', 4, 10, 20],
    ['constant-combinator', 4, 10, 20],
    ['selector-combinator', 2, 4, 8],
    ['display-panel', 2, 4, 8],
    ['power-switch', 2, 2, 4],
    ['programmable-speaker', 2, 2, 4],
  ] },
  { name: '按需｜防御与弹药', enabled: false, rows: [
    ['gun-turret', 4, 20, 40],
    ['laser-turret', 4, 20, 40],
    ['flamethrower-turret', 3, 8, 16],
    ['firearm-magazine', 3, 100, 200],
    ['piercing-rounds-magazine', 4, 200, 400],
    ['land-mine', 3, 50, 100],
  ] },
  { name: '按需｜液桶与配件', enabled: false, rows: [
    ['water-barrel', 2, 4, 8],
    ['petroleum-gas-barrel', 2, 4, 8],
    ['heavy-oil-barrel', 2, 4, 8],
    ['light-oil-barrel', 2, 4, 8],
    ['sulfuric-acid-barrel', 2, 4, 8],
    ['lubricant-barrel', 2, 4, 8],
    ['battery', 4, 50, 100],
    ['sulfur', 4, 25, 50],
    ['electric-engine-unit', 4, 15, 30],
    ['flying-robot-frame', 4, 15, 30],
  ] },
];

export function buildCommissionQuotaPlan(source = manifest, categories = defaultQuotaCategories) {
  const byItem = new Map();
  const groupNames = new Set();
  for (const { name, enabled, rows } of categories) {
    if (typeof name !== 'string' || !name.trim() || /[\r\n]/.test(name) || groupNames.has(name) || typeof enabled !== 'boolean' || !Array.isArray(rows)) {
      throw new TypeError(`Invalid personal logistics group ${name}`);
    }
    groupNames.add(name);
    for (const [item, stacks, min, max] of rows) {
      if (byItem.has(item)) throw new Error(`Duplicate personal logistics filter ${item}`);
      byItem.set(item, { name, stacks, min, max });
    }
  }

  const controlByItem = new Map();
  for (const control of source.controls) {
    for (const item of control.items) {
      if (controlByItem.has(item)) throw new Error(`Multiple quota signals for ${item}`);
      controlByItem.set(item, control);
    }
  }
  const warehouse = new Map();
  for (const { item, stackSize, defaultStacks, pickup, position } of source.outputs) {
    if (warehouse.has(item)) throw new Error(`Duplicate Mall M02 provider for ${item}`);
    const control = controlByItem.get(item);
    const profile = byItem.get(item);
    if (pickup !== Boolean(profile) || control?.stackSize !== stackSize) throw new Error(`Quota plan does not match M02 manifest for ${item}`);
    const warehouseStacks = profile?.stacks ?? defaultStacks;
    const warehouseCount = warehouseStacks * stackSize;
    if (!Number.isSafeInteger(warehouseStacks) || warehouseStacks < 1 || warehouseStacks > 48) {
      throw new RangeError(`Quota exceeds the normal passive provider chest capacity for ${item}`);
    }
    if (profile && (![profile.min, profile.max].every(Number.isSafeInteger) || profile.min < 0 || profile.min > profile.max || profile.max > warehouseCount)) {
      throw new RangeError(`Invalid personal minimum/maximum for ${item}`);
    }
    warehouse.set(item, { item, warehouseStacks, warehouseCount, stackSize, position,
      controlPosition: control.position, pickup, category: profile?.name });
  }
  for (const item of byItem.keys()) {
    if (!warehouse.has(item)) throw new Error(`No M02 item named ${item}`);
  }
  if (warehouse.size !== controlByItem.size) throw new Error('M02 controller and provider sets differ');

  const sections = categories.map(({ name, enabled, rows }) => ({ name, enabled,
    filters: rows.map(([item, , min, max]) => ({ item, quality: 'normal', min, max })),
  }));
  const slotsUsed = (groups, role) => groups.flatMap(({ filters }) => filters)
    .reduce((total, filter) => total + Math.ceil(filter[role] / warehouse.get(filter.item).stackSize), 0);
  const active = sections.filter(({ enabled }) => enabled);
  const products = [...warehouse.values()];
  const controls = source.controls.map(({ position, stackSize, items }) => ({ position, stackSize,
    filters: items.map((item) => ({ item, stacks: warehouse.get(item).warehouseStacks })),
  }));
  const legendaryRobotSlots = Math.ceil(248 / warehouse.get('construction-robot').stackSize);
  const researchInventoryBonus = 10;
  const characterInventorySlots = 80;
  const legendaryArmorBonus = 125;
  const legendaryToolbeltBonus = 4 * 25;
  const armorOnlySlots = characterInventorySlots + researchInventoryBonus + legendaryArmorBonus;
  const equippedInventorySlots = armorOnlySlots + legendaryToolbeltBonus;
  const allGroupsMaximumSlots = slotsUsed(sections, 'max');
  const rawBuffers = source.solidInputs.map(({ item, buffer: position, slots }) => ({
    item, position, slots, stackSize: items[item].stackSize, capacity: slots * items[item].stackSize,
  }));
  return {
    mall: { blueprintSha256: source.blueprintSha256, bufferSlotsPerRawItem: 20, outputSlotsPerItem: 48,
      pickupCount: byItem.size, products, controls, rawBuffers,
      warehouseTotalUnits: products.reduce((total, { warehouseCount }) => total + warehouseCount, 0),
      warehouseTotalStacks: products.reduce((total, { warehouseStacks }) => total + warehouseStacks, 0),
    },
    sections,
    carryBudget: { characterInventorySlots, researchInventoryBonus, legendaryArmorBonus, legendaryToolbeltBonus,
      equippedInventorySlots, armorOnlySlots, legendaryRobotSlots, activeMinimumSlots: slotsUsed(active, 'min'),
      activeMaximumSlots: slotsUsed(active, 'max'), allGroupsMaximumSlots,
      armorOnlyReserveAtAllMaximums: armorOnlySlots - allGroupsMaximumSlots - legendaryRobotSlots,
      equippedReserveAtAllMaximums: equippedInventorySlots - allGroupsMaximumSlots - legendaryRobotSlots,
    },
  };
}

function factorioNames(dataDirectory) {
  const names = new Map();
  if (!dataDirectory) return names;
  for (const mod of ['base', 'elevated-rails', 'space-age']) {
    const file = join(dataDirectory, mod, 'locale', 'zh-CN', `${mod}.cfg`);
    if (!existsSync(file)) continue;
    let section;
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      if (line.startsWith('[')) section = line.slice(1, -1);
      const match = /^(?<item>[a-z0-9-]+)=(?<name>[^|]+)$/.exec(line);
      if (!match || !['item-name', 'entity-name', 'recipe-name', 'equipment-name'].includes(section)) continue;
      if (section === 'item-name' || !names.has(match.groups.item)) names.set(match.groups.item, match.groups.name);
    }
  }
  return names;
}

export function renderCommissionQuotaPlan(plan, names = new Map()) {
  const { mall, sections, carryBudget: budget } = plan;
  const quantities = new Map(mall.products.map((row) => [row.item, row]));
  const display = (item) => names.get(item) ?? `\`${item}\``;
  const examples = ['fast-transport-belt', 'rail', 'fast-underground-belt', 'rail-signal',
    'electric-furnace', 'electric-mining-drill', 'pumpjack']
    .map((item) => {
      const { warehouseStacks, stackSize, warehouseCount } = quantities.get(item);
      return `${display(item)} ${warehouseStacks} 堆 × ${stackSize} = ${warehouseCount.toLocaleString('zh-CN')} 件`;
    });
  const active = sections.filter(({ enabled }) => enabled).length;
  const lines = [
    '# M02 超市库存与个人物流', '',
    `超市有 ${mall.pickupCount} 项成品，另有 ${mall.products.length - mall.pickupCount} 项共享中间品维持原有库存。全部 ${mall.products.length} 个供货箱的目标合计 ${mall.warehouseTotalStacks} 堆、${mall.warehouseTotalUnits.toLocaleString('zh-CN')} 件。`, '',
    `堆数按游戏实际堆叠换算。${examples.join('，')}。每项独立使用一个 ${mall.outputSlotsPerItem} 槽普通供货箱，厂内原料供货箱各保留 ${mall.bufferSlotsPerRawItem} 槽。`, '',
    '原开局在六座指令平台各投放 60 个普通物流机器人。原料先由列车卸入站台缓冲，再送往超市独立的带端或液管端。库存目标只调整出货机械臂的补货量，原料和机器人配送能力仍按现有设施运行。', '',
    `个人物流默认开启 ${active} 组常用物料。达到最小量占 ${budget.activeMinimumSlots} 槽，将这些组全部携带到最大量占 ${budget.activeMaximumSlots} 槽。全部分组启用且携带到最大量时占 ${budget.allGroupsMaximumSlots} 槽，另留 ${budget.legendaryRobotSlots} 槽给 248 个传奇建设机器人。该开局角色穿戴已有传奇机甲时实测 ${budget.equippedInventorySlots} 槽，按上述最大量核算仍留 ${budget.equippedReserveAtAllMaximums} 槽。`, '',
    '最低量是自动请求的目标，超过最高量的部分会进回收栏。0 最低量用于保留用过的低等级设备，机器人不会主动补货。仓库与随身清单均按普通品质，传奇机器人及机甲继续单独管理。', '',
  ];
  for (const { name, enabled, filters } of sections) {
    lines.push(`## ${name}`, '', enabled ? '开局启用。' : '开局关闭，按需启用。', '',
      '| 物料 | 仓库堆数 | 仓库件数 | 随身最低 | 随身最高 |', '| --- | ---: | ---: | ---: | ---: |');
    for (const { item, min, max } of filters) {
      const { warehouseStacks, warehouseCount } = quantities.get(item);
      lines.push(`| ${display(item)} | ${warehouseStacks} | ${warehouseCount} | ${min} | ${max} |`);
    }
    lines.push('');
  }
  lines.push('配额与坐标以此模块的 [JSON 配置](quota-plan.json) 为准。可将自定义分组以 JSON 数组传给 `--categories`，格式和默认分组见 [生成器](quota-plan.mjs)。', '');
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: {
    categories: { type: 'string' }, output: { type: 'string' }, markdown: { type: 'string' }, 'factorio-data': { type: 'string' },
  } });
  const categories = values.categories ? JSON.parse(readFileSync(resolve(values.categories), 'utf8')) : defaultQuotaCategories;
  const plan = buildCommissionQuotaPlan(manifest, categories);
  const output = values.output ? resolve(values.output) : new URL('./quota-plan.json', import.meta.url);
  writeFileSync(output, `${JSON.stringify(plan, null, 2)}\n`);
  if (values.markdown) writeFileSync(resolve(values.markdown), renderCommissionQuotaPlan(plan, factorioNames(values['factorio-data'])));
}

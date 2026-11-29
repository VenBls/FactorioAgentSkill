import { readFileSync } from 'node:fs';

const data = JSON.parse(readFileSync(new URL('./recipe-data.json', import.meta.url), 'utf8'));

export const recipeProvenance = Object.freeze(data.provenance);
export const recipes = Object.freeze(data.recipes);
export const items = Object.freeze(data.items);
export const technologies = Object.freeze(data.technologies);
export const machineCategories = Object.freeze(data.machineCategories);
export const rawInputs = Object.freeze(['iron-plate', 'copper-plate', 'steel-plate', 'coal', 'stone']);

const standardMachines = ['assembling-machine-2', 'steel-furnace'];
const rollingStock = new Set(['locomotive', 'cargo-wagon', 'fluid-wagon', 'artillery-wagon']);
const upgradeFamilies = [
  ['assembling-machine-1', 'assembling-machine-2', 'assembling-machine-3'],
  ['stone-furnace', 'steel-furnace', 'electric-furnace'],
  ['burner-mining-drill', 'electric-mining-drill', 'big-mining-drill'],
  ['wooden-chest', 'iron-chest', 'steel-chest'],
  ['burner-inserter', 'inserter', 'fast-inserter', 'bulk-inserter', 'stack-inserter'],
  ['transport-belt', 'fast-transport-belt', 'express-transport-belt', 'turbo-transport-belt'],
  ['underground-belt', 'fast-underground-belt', 'express-underground-belt', 'turbo-underground-belt'],
  ['splitter', 'fast-splitter', 'express-splitter', 'turbo-splitter'],
  ['firearm-magazine', 'piercing-rounds-magazine', 'uranium-rounds-magazine'],
  ['shotgun-shell', 'piercing-shotgun-shell'],
];

function deterministicItem(recipe) {
  if (recipe.products.length !== 1) return null;
  const [product] = recipe.products;
  if (product.type !== 'item' || !Number.isFinite(product.amount) || product.amount <= 0) return null;
  if (product.probability !== undefined && product.probability !== 1) return null;
  return product;
}

export function analyzeRecipeClosure(targets = [], options = {}) {
  const sources = new Set(options.rawInputs ?? rawInputs);
  const researched = options.researched === undefined ? null : new Set(options.researched);
  const machines = options.machines ?? standardMachines;
  for (const machine of machines) {
    if (!Object.hasOwn(machineCategories, machine)) throw new RangeError(`Unknown crafting machine ${machine}.`);
  }
  const permitted = new Set(machines.flatMap((machine) => machineCategories[machine]));
  const overrides = options.overrides ?? {};
  const possible = [];
  for (const recipe of Object.values(recipes)) {
    const product = deterministicItem(recipe);
    if (!product || recipe.hidden || !recipe.ingredients.length) continue;
    if (!recipe.categories.some((category) => permitted.has(category))) continue;
    if (overrides[product.name] !== undefined && overrides[product.name] !== recipe.id) continue;
    const unlocks = recipe.technologies.filter((technology) => technologies[technology]?.enabled);
    if (!recipe.initiallyEnabled && !unlocks.some((technology) => !researched || researched.has(technology))) continue;
    possible.push({ recipe, product });
  }
  // Try the normal recipe IDs before alternate recipes when both are available.
  possible.sort((a, b) => Number(b.recipe.id === b.product.name) - Number(a.recipe.id === a.product.name)
    || a.recipe.id.localeCompare(b.recipe.id));

  const byItem = new Map([...sources].map((name) => [name, null]));
  for (let oldSize = -1; byItem.size !== oldSize;) {
    oldSize = byItem.size;
    for (const { recipe, product } of possible) {
      if (!byItem.has(product.name) && recipe.ingredients.every(({ type, name }) => type === 'item' && byItem.has(name))) {
        byItem.set(product.name, recipe);
      }
    }
  }

  const reachable = {};
  for (const [name, recipe] of byItem) {
    if (!recipe) continue;
    const [product] = recipe.products;
    const machine = machines.find((entry) => recipe.categories.some((category) => machineCategories[entry].includes(category)));
    reachable[name] = { item: name, recipe: recipe.id, machine, seconds: recipe.seconds, outputCount: product.amount,
      ingredients: recipe.ingredients, stackSize: items[name]?.stackSize, technologies: recipe.technologies,
      initiallyEnabled: recipe.initiallyEnabled };
  }

  function missing(name, seen = new Set()) {
    if (byItem.has(name)) return [];
    if (seen.has(name)) return [name];
    const next = new Set(seen).add(name);
    const recipe = possible.find(({ product }) => product.name === name)?.recipe;
    if (!recipe) return [name];
    return [...new Set(recipe.ingredients.flatMap((ingredient) => ingredient.type === 'item'
      ? missing(ingredient.name, next) : [ingredient.name]))];
  }

  const unavailable = targets.filter((name) => !byItem.has(name))
    .map((item) => ({ item, missing: missing(item) }));
  return { reachable, unavailable, feasible: unavailable.length === 0 };
}

function outputSection(item, extras) {
  if (item.type === 'gun') return 'guns';
  if (item.placeType === 'car' || item.placeType === 'spider-vehicle' || rollingStock.has(item.placeType)) return 'vehicles';
  if (item.placed || item.tile || item.type === 'rail-planner') return 'buildings';
  if (extras.has(item.id)) return 'extras';
  return null;
}

export function createMallPlan({ extras = ['repair-pack', 'piercing-rounds-magazine', 'shotgun-shell', 'piercing-shotgun-shell'],
  omit = [], researched, machines, keepLowerTiers = [] } = {}) {
  const extraItems = new Set(extras);
  const omissions = new Set(omit);
  const keep = new Set(keepLowerTiers);
  const { reachable, unavailable } = analyzeRecipeClosure(extras, { researched, machines });
  const selected = new Map();
  for (const [name, recipe] of Object.entries(reachable)) {
    const item = items[name];
    const section = item && !item.hidden && outputSection(item, extraItems);
    if (section && !omissions.has(name)) selected.set(name, { ...recipe, section });
  }

  for (const family of upgradeFamilies) {
    const highest = family.findLastIndex((name) => selected.has(name));
    for (const name of family.slice(0, Math.max(0, highest))) if (!keep.has(name)) selected.delete(name);
  }

  const intermediateItems = new Set();
  function visit(recipe) {
    for (const { name } of recipe.ingredients) {
      if (!reachable[name] || intermediateItems.has(name)) continue;
      visit(reachable[name]);
      intermediateItems.add(name);
    }
  }
  for (const recipe of selected.values()) visit(recipe);

  const deliveries = [...selected.values()].sort((a, b) => a.section.localeCompare(b.section) || a.item.localeCompare(b.item));
  const intermediates = [...intermediateItems].map((name) => ({ ...reachable[name], maxOnBelt: Math.min(100, items[name].stackSize) }));
  return { deliveries, intermediates, unavailable, reachable };
}

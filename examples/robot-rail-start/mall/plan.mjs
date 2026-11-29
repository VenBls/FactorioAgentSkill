import { items, machineCategories, recipeProvenance, recipes, technologies } from '../../m01-mall/recipes.mjs';

export const solidMaterials = Object.freeze([
  'iron-plate', 'copper-plate', 'steel-plate', 'stone-brick', 'plastic-bar', 'stone', 'coal',
  'electronic-circuit', 'advanced-circuit', 'processing-unit', 'wood', 'iron-ore',
]);
export const fluidMaterials = Object.freeze(['water', 'petroleum-gas', 'heavy-oil', 'light-oil']);
const ordinaryScience = new Set(['automation', 'logistic', 'military', 'chemical', 'utility'].map((type) => `${type}-science-pack`));
const machines = ['assembling-machine-2', 'chemical-plant'];
const excludedSpacePlaceables = new Set([
  'asteroid-collector', 'cargo-bay', 'cargo-landing-pad', 'crusher', 'rocket-silo', 'space-platform-foundation',
]);
const extraOutputs = [
  'repair-pack', 'firearm-magazine', 'piercing-rounds-magazine',
  'battery', 'solid-fuel', 'sulfur', 'electric-engine-unit', 'flying-robot-frame',
  'water-barrel', 'petroleum-gas-barrel', 'heavy-oil-barrel', 'light-oil-barrel',
  'sulfuric-acid-barrel', 'lubricant-barrel',
];
const alternatives = new Map([['solid-fuel', 'solid-fuel-from-light-oil']]);

function researchStage() {
  const mandatory = new Set();
  function prerequisites(name) {
    if (mandatory.has(name)) return;
    const technology = technologies[name];
    if (!technology?.enabled) throw new Error(`Required technology ${name} is not enabled in the prototype dataset`);
    mandatory.add(name);
    for (const prerequisite of technology.prerequisites) prerequisites(prerequisite);
  }
  prerequisites('logistic-system');
  prerequisites('utility-science-pack');

  const researched = new Set(mandatory);
  for (let prior = -1; prior !== researched.size;) {
    prior = researched.size;
    for (const [name, technology] of Object.entries(technologies)) {
      if (!technology.enabled || !technology.prerequisites.every((prerequisite) => researched.has(prerequisite))) continue;
      if (technology.sciencePacks.every(({ name }) => ordinaryScience.has(name))) researched.add(name);
    }
  }
  return { mandatory, researched };
}

function knownRecipes(researched) {
  const candidates = new Map();
  for (const recipe of Object.values(recipes)) {
    if (recipe.hidden || recipe.products.length !== 1 || !recipe.ingredients.length) continue;
    if (!recipe.initiallyEnabled && !recipe.technologies.some((technology) => researched.has(technology))) continue;
    const [product] = recipe.products;
    if (!Number.isFinite(product.amount) || product.amount <= 0 || product.probability !== 1) continue;
    if (alternatives.has(product.name) && alternatives.get(product.name) !== recipe.id) continue;
    const machine = machines.find((name) => recipe.categories.some((category) => machineCategories[name].includes(category)));
    if (!machine) continue;
    const entry = { product, recipe, machine };
    if (recipe.id === product.name || !candidates.has(product.name)) candidates.set(product.name, entry);
  }
  return candidates;
}

function recipeClosure(candidates, imported) {
  const reachable = new Set(imported);
  const processable = new Map();
  for (let prior = -1; prior !== reachable.size;) {
    prior = reachable.size;
    for (const [product, row] of candidates) {
      if (reachable.has(product) || !row.recipe.ingredients.every(({ name }) => reachable.has(name))) continue;
      processable.set(product, row);
      reachable.add(product);
    }
  }
  return processable;
}

function findMissing(item, candidates, reachable, imported, seen = new Set()) {
  if (reachable.has(item) || imported.has(item)) return [];
  if (seen.has(item) || !candidates.has(item)) return [item];
  const next = new Set(seen).add(item);
  return candidates.get(item).recipe.ingredients.flatMap(({ name }) => findMissing(name, candidates, reachable, imported, next));
}

export function buildMallPlan() {
  const { mandatory, researched } = researchStage();
  const imported = new Set([...solidMaterials, ...fluidMaterials]);
  const candidates = knownRecipes(researched);
  const reachable = recipeClosure(candidates, imported);
  const intended = new Set(extraOutputs);
  for (const [item, data] of Object.entries(items)) {
    if (data.hidden || (!candidates.has(item) && !imported.has(item)) || excludedSpacePlaceables.has(item)) continue;
    if (data.placed || data.tile || data.type === 'rail-planner') intended.add(item);
  }

  const externalStock = [];
  const unavailable = [];
  const selected = new Map();
  function select(item, pickup) {
    const previous = selected.get(item);
    if (previous) {
      if (pickup) previous.pickup = true;
      return;
    }
    const { product, recipe, machine } = reachable.get(item);
    selected.set(item, { item, recipe: recipe.id, machine, seconds: recipe.seconds,
      outputCount: product.amount, outputType: product.type, ingredients: recipe.ingredients,
      stackSize: items[item]?.stackSize, pickup });
    for (const ingredient of recipe.ingredients) {
      if (reachable.has(ingredient.name)) select(ingredient.name, false);
    }
  }

  for (const item of intended) {
    if (imported.has(item)) {
      externalStock.push(item);
    } else if (reachable.has(item)) {
      select(item, true);
    } else {
      unavailable.push({ item, missing: [...new Set(findMissing(item, candidates, reachable, imported))] });
    }
  }
  const processes = [...selected.values()].sort((a, b) => Number(b.pickup) - Number(a.pickup) || a.item.localeCompare(b.item));
  return {
    provenance: recipeProvenance, progressesThrough: ['logistic-system', 'utility-science-pack'],
    prerequisites: [...mandatory].sort(), researched: [...researched].sort(),
    warehouse: { solids: [...solidMaterials], fluids: [...fluidMaterials] },
    pickup: processes.filter(({ pickup }) => pickup).map(({ item }) => item), processes,
    externalStock: externalStock.sort(), unavailable,
    excludedSpacePlaceables: [...excludedSpacePlaceables],
  };
}

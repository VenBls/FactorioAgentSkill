import { createIndustry } from "../industries/index.mjs";
import { mallLayout, transformLayout, translatePoint } from "../site-plan.mjs";
import { dockFor } from "./freight.mjs";
import { createNuclearBlock } from "../commission/nuclear/block.mjs";
import { createUraniumModule } from "../commission/uranium/design.mjs";
import { buildRailBay } from "../rails.mjs";
import { addCatalogIronTap, prepareHybridCatalog } from "./mall/bridge.mjs";

export function combineLayouts(entries) {
  const entities = [], wires = [];
  for (const entry of entries) {
    const mapping = new Map();
    for (const entity of entry.entities) {
      const index = entities.length + 1;
      if (entity.entity_number !== undefined) mapping.set(entity.entity_number, index);
      entities.push({ ...entity, entity_number: index });
    }
    for (const [a, ac, b, bc] of entry.wires ?? []) {
      if (!mapping.has(a) || !mapping.has(b)) throw new Error("Missing wire endpoint");
      wires.push([mapping.get(a), ac, mapping.get(b), bc]);
    }
  }
  return { entities, wires };
}

function moduleAt(id, x, y, options, turns = 0) {
  return { id, ...transformLayout(createIndustry(id, options), { x, y }, turns) };
}

function itemFor(link) {
  return link.item ?? link.fluid;
}

function district(id, label, components, { exports = [], imports = [], extraPorts = [] } = {}) {
  const ports = [...components.flatMap((module) => module.ports.map((row) => ({ ...row, module: module.id }))), ...extraPorts];
  const materials = new Map();
  for (const row of ports) {
    if (row.role === "power") continue;
    const item = itemFor(row);
    if (!materials.has(item)) materials.set(item, { input: [], output: [] });
    materials.get(item)[row.role].push(row);
  }
  for (const item of [...exports, ...imports]) {
    if (!materials.has(item)) throw new Error("Requested unavailable interface " + item + " in " + label);
  }
  const docks = [];
  for (const [item, legs] of materials) {
    const [source] = legs.output;
    const [sink] = legs.input;
    if (legs.output.length > 1) throw new Error("District " + label + " has duplicate output " + item);
    if (sink && (!source || imports.includes(item))) docks.push(dockFor({
      ...sink, rate: legs.input.reduce((sum, row) => sum + (row.rate ?? 0), 0),
    }, label));
    if (source && exports.includes(item)) docks.push(dockFor(source, label));
  }
  const { entities, wires } = combineLayouts(components);
  const xs = entities.map(({ position }) => position.x), ys = entities.map(({ position }) => position.y);
  const bounds = { left: Math.floor(Math.min(...xs)) - 2, right: Math.ceil(Math.max(...xs)) + 2,
    top: Math.floor(Math.min(...ys)) - 2, bottom: Math.ceil(Math.max(...ys)) + 2 };
  return { id, label, components, docks, ports, materials, entities, wires, bounds };
}

function hybridShop(layout) {
  const inputs = layout.solidInputs.filter(({ item }) => item !== "wood").map((row) => ({
    ...row, role: "input", medium: "belt", rate: row.capacityPerSecond * 60,
  }));
  const items = new Set(inputs.map(itemFor));
  const fallback = prepareHybridCatalog(mallLayout(), layout.outputs);
  const filtered = fallback.ports.filter((entry) => itemFor(entry) !== "wood" && !items.has(itemFor(entry)));
  const supply = addCatalogIronTap(layout, { gear: true });
  const body = { id: "hybrid", ...transformLayout({ ...supply, ports: [...inputs, ...layout.ports] }, { x: 0, y: 0 }) };
  const low = { id: "mall-catalog", ...transformLayout({ ...fallback, ports: filtered }, { x: 0, y: 0 }) };
  return { body, low, fallback };
}

export function workshopDistricts(hybrid) {
  const shop = hybridShop(hybrid);
  const fuelCell = { id: "uranium-processing", ...transformLayout(createUraniumModule(), { x: 12, y: 32 }) };
  const nuke = { id: "nuclear-power", ...transformLayout(createNuclearBlock(), { x: 71, y: 32 }) };
  const steam = moduleAt("steam-power", 48, 2);
  return {
    shop,
    zones: [
      district("smelters", "精炼区", [
        moduleAt("iron-plate", 14, 0), moduleAt("copper-plate", 118, 0),
        moduleAt("steel-plate", 14, 27), moduleAt("stone-brick", 118, 27),
      ], { exports: ["iron-plate", "copper-plate", "steel-plate", "stone-brick"] }),
      district("circuits", "电路区", [
        moduleAt("electronic-circuit", 12, 0),
        moduleAt("advanced-circuit", 84, 2, { groups: 3 }),
        moduleAt("processing-unit", 84, 30, { machines: 6 }),
      ], { exports: ["electronic-circuit", "advanced-circuit", "processing-unit"] }),
      district("chemistry", "化工区", [
        moduleAt("oil-refining", 12, 0, { refineries: 8 }),
        moduleAt("plastic-bar", 104, 0, { machines: 5 }),
        moduleAt("sulfur", 12, 34, { machines: 3 }),
        moduleAt("sulfuric-acid", 84, 34, { machines: 2 }),
      ], { exports: ["plastic-bar", "sulfuric-acid", "petroleum-gas", "heavy-oil", "light-oil"] }),
      district("power", "供电区", [steam, fuelCell, nuke]),
      district("mall-bulk", "超市", [shop.body]),
      district("mall-catalog", "超市补货", [shop.low]),
    ],
  };
}

export function logisticsStock(zone, profile) {
  if (zone.id !== "mall-catalog") return [];
  const { origin, turns, outputs, roboports } = zone.components[0];
  const amount = new Map(profile.mall.products.map(({ item, warehouseCount }) => [item, warehouseCount]));
  const startup = outputs.filter(({ pickup }) => pickup).map((row) => ({
    name: "passive-provider-chest", position: translatePoint(row.position, origin, turns), item: row.item,
    count: Math.min(amount.get(row.item) ?? 0, row.stackSize * 2),
  }));
  for (const position of roboports) {
    startup.push({ name: "roboport", position, item: "logistic-robot", count: 60, inventory: "roboport_robot" });
    startup.push({ name: "roboport", position, item: "construction-robot", count: 12, inventory: "roboport_robot" });
  }
  return startup;
}

export function localSupply(zone, stops) {
  const routes = new Map();
  for (const [item, legs] of zone.materials) {
    const inlet = stops.find(({ mode, item: solid, fluid }) => mode === "unload" && (solid ?? fluid) === item)?.port;
    const outlet = stops.find(({ mode, item: solid, fluid }) => mode === "load" && (solid ?? fluid) === item)?.port;
    const source = legs.output[0] ?? inlet;
    const destinations = [...legs.input];
    if (outlet) destinations.push(outlet);
    if (destinations.length && !source) throw new Error("Missing local supply " + item + " in " + zone.id);
    if (source && destinations.length) routes.set(item, { source, destinations });
  }
  return routes;
}

export function placeDistrict(zone, placement) {
  const { origin, turns, trackPitch, factoryOrigin } = placement;
  const dock = buildRailBay({ origin, turns, id: zone.id, stops: zone.docks, trainLimit: 1, trackPitch });
  const factory = transformLayout(zone, factoryOrigin, turns);
  const stationPorts = new Set(dock.stations.map(({ port }) => port));
  const placedPort = (port) => stationPorts.has(port) ? port : {
    ...port, position: translatePoint(port.position, factoryOrigin, turns), direction: (port.direction + 4 * turns) % 16,
  };
  const dispatch = [...localSupply(zone, dock.stations).values()].map(({ source, destinations }) => ({
    source: placedPort(source), destinations: destinations.map(placedPort),
  }));
  return { zone, placement, factory, dock, dispatch };
}

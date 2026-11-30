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

function district(id, label, components, {
  exports = [], imports = [], extraPorts = [], favoredBranches = {}, dedicatedSupply = [],
} = {}) {
  const ports = [...components.flatMap((module) => module.ports.map((row) => ({ ...row, module: module.id }))), ...extraPorts];
  const dedicatedLinks = dedicatedSupply.map(({ fluid, from, to }) => {
    const source = ports.find((row) => row.role === "output" && row.fluid === fluid && row.module === from);
    const destination = ports.find((row) => row.role === "input" && row.fluid === fluid && row.module === to);
    if (!source || !destination) throw new Error("Missing dedicated fluid ports for " + fluid + " in " + label);
    return { source, destinations: [destination] };
  });
  const dedicatedPorts = new Set(dedicatedLinks.flatMap(({ source, destinations }) => [source, ...destinations]));
  const materials = new Map();
  for (const row of ports) {
    if (row.role === "power" || dedicatedPorts.has(row)) continue;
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
  return { id, label, components, docks, ports, materials, entities, wires, bounds, favoredBranches, dedicatedLinks };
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
      ], { exports: ["iron-plate", "copper-plate", "steel-plate", "stone-brick"], favoredBranches: { "iron-ore": "iron-plate" } }),
      district("circuits", "电路区", [
        moduleAt("electronic-circuit", 12, 0),
        moduleAt("advanced-circuit", 84, 2, { groups: 1 }),
        moduleAt("processing-unit", 84, 30, { machines: 2 }),
      ], { exports: ["electronic-circuit", "advanced-circuit", "processing-unit"],
        favoredBranches: { "electronic-circuit": "export", "advanced-circuit": "export" } }),
      district("chemistry", "化工区", [
        moduleAt("oil-refining", 12, 0, { refineries: 8 }),
        { ...moduleAt("oil-refining", 82, 0, { refineries: 2, advanced: false }), id: "plastic-feed-refineries" },
        moduleAt("plastic-bar", 104, 0, { machines: 5 }),
        moduleAt("sulfur", 12, 34, { machines: 3 }),
        moduleAt("sulfuric-acid", 84, 34, { machines: 2 }),
      ], { exports: ["plastic-bar", "sulfuric-acid", "petroleum-gas", "heavy-oil", "light-oil"],
        dedicatedSupply: [{ fluid: "petroleum-gas", from: "plastic-feed-refineries", to: "plastic-bar" }] }),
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
    const favoredBranch = zone.favoredBranches[item];
    const favored = favoredBranch === "export" ? outlet : legs.input.find(({ module }) => module === favoredBranch);
    if (favoredBranch && !favored) throw new Error("Missing favored input for " + item + " in " + zone.id);
    if (source && destinations.length) routes.set(item, { source, destinations, favored });
  }
  return routes;
}

const mallFuelReceivers = new Set(["iron-plate", "steel-plate"]);
const mallLogisticFuelReceivers = new Set(["coal", "stone-brick", "electronic-circuit", "advanced-circuit", "processing-unit"]);

function dockFuelFeed(stop, turns, logistic = false) {
  const positionAt = (x, y) => translatePoint({ x, y }, stop.station.position, turns);
  const direction = (4 + 4 * turns) % 16;
  const belt = positionAt(-3.5, 0.5);
  const supply = logistic ? {
    name: "requester-chest", position: belt,
    request_filters: { sections: [{ index: 1, filters: [{ index: 1, name: "coal", quality: "normal", comparator: "=", count: 100 }] }] },
  } : { name: "fast-transport-belt", position: belt, direction };
  return {
    entities: [
      supply,
      { name: "fast-inserter", position: positionAt(-3.5, -0.5), direction: (direction + 4) % 16,
        use_filters: true, filters: [{ index: 1, name: "coal", quality: "normal", comparator: "=" }] },
    ],
    inlet: { medium: "belt", item: "coal", position: belt, direction },
  };
}

export function placeDistrict(zone, placement) {
  const { origin, turns, trackPitch, factoryOrigin } = placement;
  const dock = buildRailBay({ origin, turns, id: zone.id, stops: zone.docks, trainLimit: 1, trackPitch });
  const factory = transformLayout(zone, factoryOrigin, turns);
  const stationPorts = new Set(dock.stations.map(({ port }) => port));
  const placedPort = (port) => stationPorts.has(port) ? port : {
    ...port, position: translatePoint(port.position, factoryOrigin, turns), direction: (port.direction + 4 * turns) % 16,
  };
  const dispatch = [...localSupply(zone, dock.stations).values(), ...zone.dedicatedLinks].map(({ source, destinations, favored }) => {
    const endpoints = destinations.map(placedPort);
    return { source: placedPort(source), destinations: endpoints, favored: endpoints[destinations.indexOf(favored)] };
  });
  if (zone.id !== "mall-bulk") return { zone, placement, factory, dock, dispatch };
  const fuel = dock.stations.filter((stop) => stop.mode === "unload" && mallFuelReceivers.has(stop.item))
    .map((stop) => dockFuelFeed(stop, turns));
  const localFuel = placement.fuelRelay ? dock.stations
    .filter((stop) => stop.mode === "unload" && mallLogisticFuelReceivers.has(stop.item))
    .map((stop) => dockFuelFeed(stop, turns, true)) : [];
  const coal = dispatch.find(({ source }) => source.item === "coal");
  if (!coal) throw new Error("Missing coal supply for locomotive fuel at " + zone.label);
  coal.destinations.push(...fuel.map(({ inlet }) => inlet));
  return { zone, placement, factory: { ...factory, ...combineLayouts([factory, ...fuel, ...localFuel]) }, dock, dispatch };
}

import { items } from "../../m01-mall/recipes.mjs";
import { materials } from "../site-plan.mjs";
import { serviceStationNames } from "../train-services.mjs";

const nativeNames = Object.freeze({
  ...materials,
  "uranium-ore": "铀矿",
  "uranium-fuel-cell": "铀燃料棒",
  "depleted-uranium-fuel-cell": "贫铀燃料棒",
});
const startupBatches = Object.freeze({
  smelters: { "iron-ore": 7800, "copper-ore": 3200, coal: 1500, stone: 1800 },
  power: { coal: 1600, "uranium-ore": 1200 },
  circuits: { "sulfuric-acid": 600, "iron-plate": 1100, "plastic-bar": 100 },
  chemistry: { "crude-oil": 6500 },
  services: { coal: 600 },
  "mall-bulk": { "iron-ore": 120, "iron-plate": 6000, "copper-plate": 1000, "steel-plate": 500,
    "electronic-circuit": 450, "advanced-circuit": 24, "processing-unit": 20, "plastic-bar": 120,
    stone: 600, "stone-brick": 600, coal: 520 },
});

export function dockFor(port, district) {
  const material = port.fluid ?? port.item;
  const name = nativeNames[material];
  if (!name || !["input", "output"].includes(port.role)) throw new Error("Unknown freight port " + material);
  const output = port.role === "output";
  const cargo = port.fluid ? { fluid: material } : { item: material };
  return {
    ...cargo, mode: output ? "load" : "unload",
    label: output ? name + "|输出" : district + "|" + name + "|输入",
    rate: port.rate ?? null,
  };
}

function batchFor(stop, capacity, share) {
  const starter = startupBatches[stop.district]?.[stop.fluid ?? stop.item];
  if (starter) return Math.min(capacity, starter);
  const demand = stop.dispatchPerMinute ?? stop.rate ?? share;
  const target = share ? Math.min(demand, share) : demand;
  if (stop.fluid) {
    const floor = stop.fluid === "water" ? 8_000 : 2_000;
    return Math.min(25_000, Math.floor(capacity / 4), Math.max(floor, Math.ceil((target || floor) * 1.4)));
  }
  const stack = items[stop.item].stackSize;
  const minimum = Math.max(1, Math.min(target < 180 ? 30 : 150, stack * 2));
  return Math.min(Math.floor(capacity / 2), Math.max(minimum, Math.ceil((target || minimum) * 1.5)));
}

function dispatchCondition(stop, batch) {
  const isFluid = Boolean(stop.fluid);
  const signal = isFluid ? { type: "fluid", name: stop.fluid } : { type: "item", name: stop.item, quality: "normal" };
  return { type: isFluid ? "fluid_count" : "item_count",
    condition: { first_signal: signal, comparator: "≥", constant: batch } };
}

function servicePolicy(stop, material, contested, batch) {
  const { district } = stop;
  const minTimedLoad = Math.ceil(batch * (stop.fluid ? 0.5 : 0.35));
  if (district === "smelters" && material === "iron-ore") {
    return { maxLoadTicks: 14400, minTimedLoad: 3200, unloadDwellTicks: 900, departurePriority: 65 };
  }
  if (district === "smelters" && material === "coal") {
    return { maxLoadTicks: 10800, minTimedLoad: 700, unloadDwellTicks: 3600, departurePriority: 65 };
  }
  if (district === "mall-bulk" && (material === "iron-plate" || material === "steel-plate")) {
    const iron = material === "iron-plate";
    return { maxLoadTicks: iron ? 10800 : 12600, minTimedLoad: iron ? 1200 : 160,
      unloadDwellTicks: 2700, departurePriority: 70 };
  }
  if (district === "mall-bulk" && material === "electronic-circuit") {
    return { maxLoadTicks: 7200, minTimedLoad: 120, unloadDwellTicks: 2400, departurePriority: 80 };
  }
  if (district === "mall-bulk" && material === "stone-brick") {
    return { maxLoadTicks: 7200, minTimedLoad, unloadDwellTicks: 2400, departurePriority: 80 };
  }
  if (district === "mall-bulk" && (material === "advanced-circuit" || material === "processing-unit")) {
    return { maxLoadTicks: 5400, minTimedLoad, unloadDwellTicks: 1800 };
  }
  if (district === "mall-bulk" && material === "iron-ore") {
    return { maxLoadTicks: 7200, minTimedLoad, unloadDwellTicks: 3600, departurePriority: 45 };
  }
  if (district === "mall-bulk" && material === "plastic-bar") {
    return { maxLoadTicks: 5400, minTimedLoad: 24, unloadDwellTicks: 21600, departurePriority: 45 };
  }
  if (district === "circuits" && material === "plastic-bar") {
    return { maxLoadTicks: 5400, minTimedLoad: 20, unloadDwellTicks: 7200, departurePriority: 80 };
  }
  if (district === "chemistry" && material === "crude-oil") {
    return { maxLoadTicks: 10800, minTimedLoad: 2600 };
  }
  const maxLoadTicks = district === "smelters" || district === "power" || district === "services" ? 7200 : 5400;
  if (!contested) return { maxLoadTicks, minTimedLoad };
  if (district === "mall-bulk" || district === "circuits" || district === "smelters" || district === "services") {
    return { maxLoadTicks, minTimedLoad, unloadDwellTicks: 3600, departurePriority: 65 };
  }
  const slowConsumer = (district === "power" && material !== "coal") || district === "mall-catalog";
  return { maxLoadTicks, minTimedLoad, unloadDwellTicks: slowConsumer ? 14400 : 5400,
    departurePriority: slowConsumer ? 35 : 50 };
}

export function planFreight(stops, { startingCoal = 150 } = {}) {
  const inputs = new Map();
  const outputs = new Map();
  for (const stop of stops) {
    if (stop.mode !== "load" && stop.mode !== "unload") continue;
    const material = stop.fluid ?? stop.item;
    if (!material || !nativeNames[material]) throw new Error("Unknown stop material " + material);
    const table = stop.mode === "load" ? outputs : inputs;
    const old = table.get(material) ?? [];
    old.push(stop);
    table.set(material, old);
  }
  const trains = [];
  const supply = [];
  for (const [material, destinations] of inputs) {
    const sources = outputs.get(material) ?? [];
    if (sources.length === 0) throw new Error("No upstream source for " + material);
    const source = sources[0].label;
    if (sources.some(({ label }) => label !== source)) throw new Error("Source names differ for " + material);
    const quotas = new Map();
    const ratedSupplyPerMinute = sources.reduce((sum, row) => sum + (row.rate ?? 0), 0);
    const averageShare = ratedSupplyPerMinute / destinations.length;
    for (const stop of destinations) {
      if (quotas.has(stop.label)) throw new Error("Destination labels must be distinct by dispatch queue: " + stop.label);
      quotas.set(stop.label, stop);
    }
    for (const stop of quotas.values()) {
      const wagonCount = stop.wagons ?? 4;
      if (![2, 4, 6, 8].includes(wagonCount) || sources.some(({ wagons }) => wagons !== wagonCount)) {
        throw new Error("Inconsistent wagon geometry for " + stop.label);
      }
      const slots = items[material]?.stackSize;
      const capacity = wagonCount * (stop.fluid ? 50_000 : 40 * slots);
      if (!Number.isSafeInteger(capacity)) throw new Error("Unknown wagon capacity for " + material);
      const batch = batchFor(stop, capacity, averageShare);
      if (batch <= 0) throw new Error("Bad freight quantity for " + stop.label);
      const area = stop.district === "mall-bulk" ? "大宗" : stop.district === "mall-catalog" ? "补货" : null;
      trains.push({
        group: area ? `超市专供 · ${area} · ${nativeNames[material]}` : nativeNames[material] + " · " + (stop.districtLabel ?? stop.district),
        material, source, destination: stop.label,
        wagon: stop.fluid ? "fluid-wagon" : "cargo-wagon", wagonCount, capacity, batch,
        ...servicePolicy(stop, material, destinations.length > 1, batch),
        loading: dispatchCondition(stop, batch), berth: stop,
      });
    }
    const ratedDemandPerMinute = destinations.reduce((sum, row) => sum + (row.rate ?? 0), 0);
    supply.push({ material, sourceCount: sources.length, destinationCount: destinations.length,
      ratedSupplyPerMinute, ratedDemandPerMinute,
      simultaneousRatedShortfall: Math.max(0, ratedDemandPerMinute - ratedSupplyPerMinute) });
  }
  return { trains, supply, startingCoal, fuelMinimumCoal: 70,
    waitingLabel: serviceStationNames.waiting, fuelLabel: serviceStationNames.fueling };
}

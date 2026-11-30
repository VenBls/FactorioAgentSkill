import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { decodeBlueprint } from "../../../lib/blueprint.mjs";
import { bayLength, buildRailBay } from "../rails.mjs";
import { createRouter } from "../routing.mjs";
import { translatePoint } from "../site-plan.mjs";
import { placeDistrict, workshopDistricts } from "./workshops.mjs";
import { routeMaterialNetwork } from "./material-links.mjs";

const vector = ({ left, top, right, bottom }) => [
  { x: left, y: top }, { x: right, y: top }, { x: left, y: bottom }, { x: right, y: bottom },
];

export function rotatedBox(rect, origin, turns) {
  const corners = vector(rect).map((p) => translatePoint(p, origin, turns));
  return {
    left: Math.min(...corners.map(({ x }) => x)), right: Math.max(...corners.map(({ x }) => x)),
    top: Math.min(...corners.map(({ y }) => y)), bottom: Math.max(...corners.map(({ y }) => y)),
  };
}

export function terrainMask(survey, { protectOre = true } = {}) {
  const { left, top, right, bottom } = survey.bounds;
  const width = right - left, height = bottom - top;
  const tiles = new Uint8Array(width * height);
  const mark = (x, y) => {
    x = Math.floor(x) - left;
    y = Math.floor(y) - top;
    if (x >= 0 && x < width && y >= 0 && y < height) tiles[y * width + x] = 1;
  };
  for (let y = 0; y < height; y++) {
    const row = survey.waterRows[y];
    if (row?.length !== width) throw new Error("Unrecognized native terrain width");
    for (let x = 0; x < width; x++) if (row[x] !== ".") tiles[y * width + x] = 1;
  }
  for (const [x, y, , l, t, r, b] of survey.cliffs) {
    for (let dy = Math.floor(t ?? y) - 1; dy <= Math.ceil(b ?? y) + 1; dy++) {
      for (let dx = Math.floor(l ?? x) - 1; dx <= Math.ceil(r ?? x) + 1; dx++) mark(dx, dy);
    }
  }
  if (protectOre) for (const cluster of Object.values(survey.ores)) for (const [x, y] of cluster) mark(x, y);
  const stride = width + 1;
  const area = new Uint32Array(stride * (height + 1));
  for (let y = 1; y <= height; y++) {
    let horizontal = 0;
    for (let x = 1; x <= width; x++) {
      horizontal += tiles[(y - 1) * width + x - 1];
      area[y * stride + x] = area[(y - 1) * stride + x] + horizontal;
    }
  }
  function blocked(rect) {
    const x1 = Math.floor(rect.left) - left, x2 = Math.ceil(rect.right) - left;
    const y1 = Math.floor(rect.top) - top, y2 = Math.ceil(rect.bottom) - top;
    if (x1 < 0 || y1 < 0 || x2 > width || y2 > height) return Infinity;
    return area[y2 * stride + x2] - area[y1 * stride + x2] - area[y2 * stride + x1] + area[y1 * stride + x1];
  }
  function isAvailable({ x, y }) {
    const xx = Math.floor(x) - left, yy = Math.floor(y) - top;
    return xx >= 0 && xx < width && yy >= 0 && yy < height && tiles[yy * width + xx] === 0;
  }
  return { blocked, isAvailable };
}

const preferredArea = Object.freeze({
  smelters: { x: -445, y: 35 }, circuits: { x: -120, y: -104 }, chemistry: { x: -320, y: 310 },
  power: { x: -335, y: 385 }, "mall-bulk": { x: -80, y: 180 }, "mall-catalog": { x: -80, y: 180 },
});

export function workshopSites(zones, survey, { trackPitch = 8, perZone = 90 } = {}) {
  const mask = terrainMask(survey);
  const buildable = terrainMask(survey, { protectOre: false });
  const { left, top, right, bottom } = survey.bounds;
  return zones.map(({ id, bounds, docks }) => {
    const need = preferredArea[id];
    const candidates = [];
    const length = bayLength(docks, trackPitch);
    const depth = 30 + (docks.length - 1) * trackPitch;
    const hull = { left: -6, right: length + 8, top: -2, bottom: depth };
    const median = { left: -40, right: length + 40, top: -16, bottom: 3 };
    const width = bounds.right - bounds.left;
    const height = bounds.bottom - bounds.top;
    const positions = [
      { x: Math.round((length - width) / 2) - bounds.left, y: depth + 8 - bounds.top },
      { x: 24 - bounds.left, y: depth + 8 - bounds.top },
      { x: length + 14 - bounds.left, y: 24 - bounds.top },
      { x: -width - 16 - bounds.left, y: 24 - bounds.top },
    ];
    const steps = Array.from({ length: 4 }, (_, turns) => {
      const form = buildRailBay({ origin: { x: 0, y: 0 }, turns, id, stops: docks, trainLimit: 1, trackPitch });
      return [...createRouter(form.entities).occupied].map((key) => {
        const [x, y] = key.split(",").map(Number);
        return { x, y };
      });
    });
    for (let turns = 0; turns < 4; turns++) {
      for (let y = top + 49; y < bottom - 48; y += 8) {
        for (let x = left + 49; x < right - 48; x += 8) {
          const origin = { x, y };
          const yards = rotatedBox(hull, origin, turns);
          const main = rotatedBox(median, origin, turns);
          if (mask.blocked(main)) continue;
          const yardCollisions = mask.blocked(yards);
          if (yardCollisions > 1500) continue;
          let available;
          for (const [positionIndex, offset] of positions.entries()) {
            const body = translatePoint(offset, origin, turns);
            const pad = rotatedBox(bounds, body, turns);
            const affectedOre = mask.blocked(pad);
            if (affectedOre > 0 && (id !== "mall-bulk" || affectedOre > 200 || buildable.blocked(pad))) continue;
            available ??= yardCollisions === 0 || steps[turns].every(({ x: dx, y: dy }) => mask.isAvailable({ x: x + dx, y: y + dy }));
            if (!available) break;
            const center = { x: (pad.left + pad.right) / 2, y: (pad.top + pad.bottom) / 2 };
            const anticipatedBelt = positionIndex < 2 ? depth / 2 + 8 : (length + width) / 2 + 12;
            const score = Math.hypot(center.x - need.x, center.y - need.y) + anticipatedBelt * 0.85 + affectedOre * 3;
            candidates.push({ id, origin, turns, trackPitch, length, factoryOrigin: body, yards, main, pad, score });
          }
        }
      }
    }
    candidates.sort((a, b) => a.score - b.score);
    const chosen = [];
    for (const row of candidates) {
      if (chosen.some(({ pad, turns }) => turns === row.turns
        && Math.hypot(pad.left - row.pad.left, pad.top - row.pad.top) < 56)) continue;
      chosen.push(row);
      if (chosen.length === perZone) break;
    }
    return { id, bayLength: length, depth, factoryBounds: bounds, candidates: chosen };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [surveyFile, mallBlueprint, mallManifest, output, check] = process.argv.slice(2);
  if (!output || (check && check !== "--check-links")) {
    throw new Error("Usage: node workshop-sites.mjs TERRAIN.json HYBRID.txt HYBRID.json OUTPUT.json [--check-links]");
  }
  const read = (path) => readFileSync(path, "utf8");
  const { blueprint } = decodeBlueprint(read(mallBlueprint));
  const plan = JSON.parse(read(mallManifest));
  const hybrid = { ...plan, entities: blueprint.entities, wires: blueprint.wires ?? [] };
  const survey = JSON.parse(read(surveyFile));
  const { zones } = workshopDistricts(hybrid);
  const options = workshopSites(zones, survey);
  if (check) {
    const mask = terrainMask(survey);
    for (const entry of options) {
      const zone = zones.find(({ id }) => id === entry.id);
      const passed = [];
      const failures = [];
      for (const candidate of entry.candidates) {
        const { dock, factory, dispatch } = placeDistrict(zone, candidate);
        try {
          const material = routeMaterialNetwork([...dock.entities, ...factory.entities], dispatch, { mask });
          passed.push({ ...candidate, materialDistance: material.measurements.reduce((sum, row) => sum + row.distance, 0) });
          if (passed.length >= 48) break;
        } catch (error) {
          failures.push(error.message);
        }
      }
      console.log(JSON.stringify({ id: entry.id, suitable: passed.length, rejected: failures.length, example: failures[0] }));
      entry.candidates = passed;
    }
  }
  writeFileSync(output, JSON.stringify(options, null, 2) + "\n");
  console.log(JSON.stringify(options.map(({ id, candidates }) => ({ id, count: candidates.length, first: candidates[0] }))));
}

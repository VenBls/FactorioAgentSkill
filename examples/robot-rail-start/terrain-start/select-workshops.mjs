import { readFileSync, writeFileSync } from "node:fs";
import { createTrainServices } from "../train-services.mjs";
import { rotatedBox, terrainMask } from "./workshop-sites.mjs";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const intersects = (first, second) => first.left < second.right && first.right > second.left
  && first.top < second.bottom && first.bottom > second.top;
const rectangle = (b) => ({
  left: b.left ?? b.minX, right: b.right ?? b.maxX, top: b.top ?? b.minY, bottom: b.bottom ?? b.maxY,
});
function gap(a, b) {
  return Math.hypot(Math.max(a.left - b.right, b.left - a.right, 0), Math.max(a.top - b.bottom, b.top - a.bottom, 0));
}

function serviceSites(survey) {
  const mask = terrainMask(survey);
  const windows = [];
  const { left, top, right, bottom } = survey.bounds;
  const metro = { x: -340, y: -115 };
  const parking = 6, groupSize = 6, fuelBerths = 1;
  const { bounds, entry, exit } = createTrainServices({ parking, groupSize, fuelBerths });
  const length = exit.position.x - entry.position.x;
  const hull = { left: bounds.minX - entry.position.x - 3, top: -3, right: length + 6, bottom: bounds.maxY + 2 };
  const main = { left: -40, right: length + 40, top: -16, bottom: 3 };
  for (let turns = 0; turns < 4; turns++) {
    for (let y = top + 49; y < bottom - 48; y += 16) {
      for (let x = left + 49; x < right - 48; x += 16) {
        const origin = { x, y };
        const yards = rotatedBox(hull, origin, turns);
        const trunk = rotatedBox(main, origin, turns);
        if (mask.blocked(yards) || mask.blocked(trunk)) continue;
        const center = { x: (yards.left + yards.right) / 2, y: (yards.top + yards.bottom) / 2 };
        windows.push({ service: { origin, turns, parking, groupSize, fuelBerths }, yards, main: trunk,
          score: Math.hypot(center.x - metro.x, center.y - metro.y) * 0.3 });
      }
    }
  }
  windows.sort((a, b) => a.score - b.score);
  const sites = [];
  for (const row of windows) {
    if (sites.some((other) => other.service.turns === row.service.turns
      && Math.hypot(other.yards.left - row.yards.left, other.yards.top - row.yards.top) < 70)) continue;
    sites.push(row);
    if (sites.length === 55) break;
  }
  return sites;
}

const [surveyFile, workshopFile, sourceFile, output] = process.argv.slice(2);
if (!output) throw new Error("Usage: node select-workshops.mjs TERRAIN.json WORKSHOPS.json SOURCE-PLAN.json OUTPUT.json");
const survey = read(surveyFile);
const minerals = read(sourceFile).map(({ bounds }) => rectangle(bounds));
const rooms = read(workshopFile).map(({ id, candidates }) => ({ id, candidates: candidates.filter((row) =>
  !minerals.some((site) => [row.pad, row.yards, row.main].some((area) => intersects(area, site)))) }));
rooms.push({ id: "services", candidates: serviceSites(survey).filter(({ yards, main }) =>
  !minerals.some((site) => intersects(yards, site) || intersects(main, site))) });
rooms.sort((a, b) => a.candidates.length - b.candidates.length);
const solution = [];
function visit(index, chosen, score, occupied) {
  if (solution.length >= 40 && score > solution.at(-1).score) return;
  if (index === rooms.length) {
    const workshops = chosen.filter(({ service }) => !service);
    const primary = workshops.find(({ id }) => id === "mall-bulk").pad;
    const catalog = workshops.find(({ id }) => id === "mall-catalog").pad;
    score += 2.5 * gap(primary, catalog);
    solution.push({ score, workshops, service: chosen.find(({ service }) => service).service });
    solution.sort((a, b) => a.score - b.score);
    solution.length = Math.min(solution.length, 40);
    return;
  }
  for (const row of rooms[index].candidates) {
    const reservations = [row.yards, row.main, row.pad].filter(Boolean);
    if (reservations.some((rect) => occupied.some((other) => intersects(rect, other)))) continue;
    visit(index + 1, [...chosen, row], score + row.score, [...occupied, ...reservations]);
  }
}
visit(0, [], 0, []);
if (!solution.length) throw new Error("No disjoint terrain survey combination: " + rooms.map((row) => [row.id, row.candidates.length].join(" ")).join(", "));
writeFileSync(output, JSON.stringify(solution, null, 2) + "\n");
console.log(JSON.stringify({ combinations: solution.length, first: solution[0], counts: rooms.map((row) => [row.id, row.candidates.length]) }));

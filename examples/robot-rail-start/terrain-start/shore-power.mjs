import { createWater } from "../industries/sources.mjs";
import { createRouter } from "../routing.mjs";
import { transformLayout } from "../site-plan.mjs";

const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const tile = ({ x, y }) => Math.floor(x) + "," + Math.floor(y);

export function connectPowerWater(survey, entities, destinations, mask) {
  const additions = [];
  const connections = [];
  for (const destination of destinations) {
    const nearby = survey.shores.filter((candidate) => distance(destination.position, candidate) <= 110)
      .toSorted((a, b) => distance(destination.position, a) - distance(destination.position, b));
    const occupied = createRouter([...entities, ...additions]).occupied;
    let connected = false;
    for (const shore of nearby.slice(0, 140)) {
      const water = createWater({ direction: shore.direction });
      const layout = transformLayout(water,
        { x: shore.x - water.terrain.shore.x, y: shore.y - water.terrain.shore.y });
      const source = layout.ports[0];
      if (layout.entities.some(({ name, position }) => occupied.has(tile(position))
        || (name === "pipe" && !mask.isAvailable(position)))) continue;
      const router = createRouter([...entities, ...additions, ...layout.entities], { isAvailable: mask.isAvailable });
      try {
        const route = router.route(source, destination);
        additions.push(...layout.entities, ...router.entities);
        connections.push({ source, destination, ...route, pump: { x: shore.x, y: shore.y } });
        connected = true;
        break;
      } catch (error) {
        if (!error.message.startsWith("No pipe link")) throw error;
      }
    }
    if (!connected) throw new Error("No short native shoreline supply for power water at " + tile(destination.position));
  }
  return { entities: additions, measurements: connections };
}

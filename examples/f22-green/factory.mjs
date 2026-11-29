import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { designBlueprint } from '../../lib/index.mjs';
import { buildLogistics } from './logistics.mjs';
import { buildCompactRails } from './compact-rails.mjs';

export async function writeFactory({
  destination, filename, interfacesFile, production, stationNames, label, description, productIcon,
  beltRoles, beltRows = [0.5, 8.5, 16.5], firstCargoFeedsNorth,
}) {
  const stationDeck = buildCompactRails(stationNames);
  const freight = buildLogistics(stationDeck.stations, { beltRows, firstCargoFeedsNorth });
  const ports = new Map(production.ports.map((port) => [port.role, port]));
  for (const [index, role] of beltRoles.entries()) {
    const y = beltRows[index];
    const direction = index === 2 ? 12 : 4;
    const port = ports.get(role);
    if (port?.position.x !== 0.5 || port?.position.y !== y || port.direction !== direction) {
      throw new Error(`Production belt port changed for ${role}`);
    }
  }

  const position = ({ x, y }) => ({ x: x + freight.productionOffset.x, y: y + freight.productionOffset.y });
  const power = position(ports.get('power').position);
  const feed = freight.productionFeedPole.position;
  if (Math.hypot(power.x - feed.x, power.y - feed.y) > 9) throw new Error('Production power port is out of reach');
  const fragment = ({ entities, wires }) => ({ blueprint: { entities, ...(wires ? { wires } : {}) } });
  const railGridAlignment = { x: 0, y: 1 };
  const alignedProductionOffset = {
    x: freight.productionOffset.x + railGridAlignment.x,
    y: freight.productionOffset.y + railGridAlignment.y,
  };
  const design = designBlueprint({
    label,
    description,
    icons: [
      { signal: { name: productIcon }, index: 1 },
      { signal: { name: 'cargo-wagon' }, index: 2 },
    ],
    blocks: [
      { id: 'rails', source: fragment(stationDeck), offset: railGridAlignment },
      { id: 'logistics', source: fragment(freight), offset: railGridAlignment },
      { id: 'production', source: fragment(production), offset: alignedProductionOffset },
    ],
    links: [{
      from: { block: 'logistics', entity: freight.productionFeedPole.entity_number, connector: 5 },
      to: { block: 'production', entity: ports.get('power').entityNumber, connector: 5 },
    }],
  });
  const blueprint = design.blueprint + '\n';
  const manifest = {
    blueprintSha256: createHash('sha256').update(blueprint).digest('hex'),
    entityCount: design.inspection.entityCount,
    entityCenterBounds: design.inspection.entityCenterBounds,
    layoutToBlueprintOffset: railGridAlignment,
    prototypes: design.inspection.prototypes,
    railPorts: stationDeck.railPorts,
    stationDeck: stationDeck.stations,
    queueLengths: stationDeck.queueLengths,
    cargoInterfaces: freight.platforms,
    powerPort: freight.powerPort,
    production: {
      offset: freight.productionOffset,
      ports: production.ports.map(({ entityNumber, ...port }) => ({ ...port, position: position(port.position) })),
      ratings: production.ratings,
    },
  };

  await mkdir(destination, { recursive: true });
  await writeFile(join(destination, filename), blueprint);
  await writeFile(join(destination, interfacesFile), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Generated ${filename} (${manifest.entityCount} entities) with SHA-256 ${manifest.blueprintSha256}`);
}

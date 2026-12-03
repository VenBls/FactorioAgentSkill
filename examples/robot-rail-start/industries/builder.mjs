export const north = 0;
export const east = 4;
export const south = 8;
export const west = 12;

const mediumPole = 'medium-electric-pole';

export class Builder {
  entities = [];
  wires = [];
  ports = [];
  occupied = new Map();

  add(name, x, y, attributes = {}, width = 1, height = 1) {
    for (let dy = 0; dy < height; dy++) {
      for (let dx = 0; dx < width; dx++) {
        const tx = x - width / 2 + dx;
        const ty = y - height / 2 + dy;
        const key = `${tx},${ty}`;
        if (this.occupied.has(key)) throw new Error(`${name} overlaps ${this.occupied.get(key)} at (${tx}, ${ty}).`);
        this.occupied.set(key, name);
      }
    }
    const entity = { entity_number: this.entities.length + 1, name, position: { x, y }, ...attributes };
    this.entities.push(entity);
    return entity;
  }

  tile(name, x, y, attributes = {}) {
    return this.add(name, x + 0.5, y + 0.5, attributes);
  }

  belt(x, y, direction) {
    return this.tile('fast-transport-belt', x, y, { direction });
  }

  line(fromX, fromY, toX, toY, add) {
    const dx = Math.sign(toX - fromX);
    const dy = Math.sign(toY - fromY);
    if (dx && dy) throw new Error('Line endpoints must align.');
    const length = Math.abs(toX - fromX) + Math.abs(toY - fromY);
    for (let offset = 0; offset <= length; offset++) add(fromX + dx * offset, fromY + dy * offset, offset === length);
  }

  belts(fromX, fromY, toX, toY, direction, endDirection = direction) {
    this.line(fromX, fromY, toX, toY, (x, y, last) => this.belt(x, y, last ? endDirection : direction));
  }

  beltTunnel(x, startY, endY) {
    if (endY - startY > 8 || endY <= startY) throw new Error('Red underground belt exceeds its range.');
    this.tile('fast-underground-belt', x, startY, { direction: south, type: 'input' });
    this.tile('fast-underground-belt', x, endY, { direction: south, type: 'output' });
  }

  beltTunnelEast(startX, endX, y) {
    if (endX - startX > 8 || endX <= startX) throw new Error('Red underground belt exceeds its range.');
    this.tile('fast-underground-belt', startX, y, { direction: east, type: 'input' });
    this.tile('fast-underground-belt', endX, y, { direction: east, type: 'output' });
  }

  pipe(x, y) {
    return this.tile('pipe', x, y);
  }

  pipes(fromX, fromY, toX, toY) {
    this.line(fromX, fromY, toX, toY, (x, y) => this.pipe(x, y));
  }

  pipeTunnel(x, startY, endY) {
    if (endY - startY > 10 || endY <= startY) throw new Error('Underground pipe exceeds its range.');
    this.tile('pipe-to-ground', x, startY, { direction: north });
    this.tile('pipe-to-ground', x, endY, { direction: south });
  }

  pole(x, y) {
    return this.tile(mediumPole, x, y);
  }

  wire(first, second) {
    const distance = Math.hypot(first.position.x - second.position.x, first.position.y - second.position.y);
    if (distance > 9) throw new Error(`Medium electric poles are ${distance.toFixed(2)} tiles apart.`);
    this.wires.push([first.entity_number, 5, second.entity_number, 5]);
  }

  power(port) {
    this.ports.push({ role: 'power', key: 'power', position: port.position, entityNumber: port.entity_number });
  }

  port(role, medium, material, x, y, direction, rate) {
    this.ports.push({ role, key: material, medium, [medium === 'belt' ? 'item' : 'fluid']: material,
      position: { x: x + 0.5, y: y + 0.5 }, direction, rate });
  }

  append(component, dx, dy) {
    const remapped = new Map();
    for (const { entity_number, name, position, ...attributes } of component.entities) {
      const dimension = dimensions[name] ?? [1,1];
      let [width, height] = dimension;
      if (attributes.direction === east || attributes.direction === west) [width, height] = [height, width];
      const copy = this.add(name, position.x + dx, position.y + dy, attributes, width, height);
      remapped.set(entity_number, copy);
    }
    for (const [first, connectorA, second, connectorB] of component.wires) {
      this.wires.push([remapped.get(first).entity_number, connectorA, remapped.get(second).entity_number, connectorB]);
    }
    return { remapped, ports: component.ports.map((port) => ({ ...port,
      position: { x: port.position.x + dx, y: port.position.y + dy },
      ...(port.entityNumber && { entityNumber: remapped.get(port.entityNumber).entity_number }),
    })) };
  }

  finish(ratings, extra = {}) {
    const positions = [...this.occupied].map(([key]) => key.split(',').map(Number));
    const x = positions.map(([x]) => x);
    const y = positions.map(([, y]) => y);
    const bounds = { minX: Math.min(...x), minY: Math.min(...y), maxX: Math.max(...x) + 1, maxY: Math.max(...y) + 1 };
    return { entities: this.entities, wires: this.wires, ports: this.ports, bounds, ratings, ...extra };
  }
}

const dimensions = {
  'assembling-machine-2': [3,3], 'assembling-machine-3': [3,3], 'chemical-plant': [3,3], 'electric-mining-drill': [3,3],
  'fast-splitter': [2,1], 'steel-furnace': [2,2], 'oil-refinery': [5,5],
  boiler: [3,2], pump: [1,2], 'steam-engine': [3,5],
};

export function checksCount(value, label, maximum) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new RangeError(`${label} must be an integer from 1 to ${maximum}.`);
  }
  return value;
}

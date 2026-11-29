// One red belt through two banks of iron chests. Input and output stay on y=0.5.
export function createBuffer() {
  const entities = [];
  const wires = [];
  const east = 4, north = 0, south = 8;
  const add = (name, x, y, config = {}) => {
    const id = entities.length + 1;
    entities.push({ entity_number: id, name, position: { x, y }, ...config });
    return id;
  };
  const belt = (x, y, direction = east) => add('fast-transport-belt', x, y, { direction });
  const wire = (a, b) => wires.push([a, 5, b, 5]);

  belt(0.5, 0.5);
  belt(1.5, 0.5);
  add('fast-splitter', 2.5, 0, { direction: east });

  let northBankPower;
  for (const side of [-1, 1]) {
    const firstY = side === -1 ? -0.5 : 0.5;
    const feedY = 0.5 + side * 4;
    for (const x of [3.5, 4.5]) belt(x, firstY);
    for (let y = firstY; y !== feedY; y += side) belt(5.5, y, side === -1 ? north : south);
    belt(5.5, feedY);
    for (let x = 6.5; x <= 16.5; x++) belt(x, feedY);
    for (const x of [8.5, 9.5, 10.5, 11.5, 13.5, 14.5, 15.5, 16.5]) {
      const direction = side === -1 ? north : south;
      add('fast-inserter', x, 0.5 + side * 3, { direction });
      add('iron-chest', x, 0.5 + side * 2);
      add('fast-inserter', x, 0.5 + side, { direction });
    }
    const poles = [7.5, 12.5, 17.5].map((x) => add('medium-electric-pole', x, 0.5 + side * 2));
    wire(poles[0], poles[1]);
    wire(poles[1], poles[2]);
    if (side === -1) northBankPower = poles[0];
    else wire(northBankPower, poles[0]);
  }
  for (let x = 7.5; x <= 18.5; x++) belt(x, 0.5);
  return { entities, wires };
}

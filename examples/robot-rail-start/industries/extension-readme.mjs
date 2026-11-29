const materialNames = {
  'iron-ore': '铁矿', 'copper-ore': '铜矿', coal: '煤', stone: '石矿', water: '水', 'crude-oil': '原油',
  'iron-plate': '铁板', 'copper-plate': '铜板', 'steel-plate': '钢', 'stone-brick': '石砖',
  'electronic-circuit': '绿板', 'advanced-circuit': '红板', 'processing-unit': '蓝板',
  'plastic-bar': '塑料', sulfur: '硫磺', 'sulfuric-acid': '硫酸', battery: '电池', lubricant: '润滑油',
  'heavy-oil': '重油', 'light-oil': '轻油', 'petroleum-gas': '石油气',
};
const sides = { north: '北', east: '东', south: '南', west: '西' };
const units = (rate) => rate == null ? '看油井' : Number(rate.toFixed(2)).toString();

function portSummary(ports) {
  return ports.map((port) => {
    const material = materialNames[port.item ?? port.fluid];
    const lanes = port.bandwidth.measuredPerLanePerMinute;
    const measured = lanes ? `（实测两侧 ${lanes.map(units).join(' / ')}）` : '';
    return `${sides[port.access.side]} ${material} ${units(port.rate)}${measured}`;
  }).join('<br>') || '—';
}

export function extensionReadme(entries, evidence) {
  const copyRows = entries.map(({ label, file, bounds, repeat, ports }) => {
    const width = bounds.maxX - bounds.minX;
    const height = bounds.maxY - bounds.minY;
    const power = ports.find(({ role }) => role === 'power');
    const drops = power?.access.externalDropOptions.map(({ side }) => sides[side]).join('、') ?? '—';
    return `| [${label}](./${file}) | ${width}×${height} | ${repeat.pitch.x} | ${repeat.pitch.y} | ${drops} |`;
  });
  const flowRows = entries.map(({ label, ports, ratings }) => {
    const powerOutput = ports.some(({ role }) => role === 'output') ? '' : `${ratings.powerMW} MW`;
    return `| ${label} | ${portSummary(ports.filter(({ role }) => role === 'input'))} | ${powerOutput || portSummary(ports.filter(({ role }) => role === 'output'))} |`;
  });
  const observed = evidence
    ? `实测两侧的数字来自同一份蓝图在 Factorio ${evidence.engineVersion} Space Age 的出带测量，预热 ${evidence.warmupGameMinutes} 分钟、采样 ${evidence.measuredGameMinutes} 分钟。 [原生报告](./${evidence.file})`
    : '表中列出接口额定流量。';
  return [
    '# 铁路城市专精工场复制指南',
    '',
    '[蓝图册](./industry-book.txt) · [接口坐标与接线清单](./interfaces.json)',
    '',
    '同朝向复制时，使用蓝图的同一个定位点来量中心之间的相对位移。向东、向南分别加表中的步距，向西、向北取负值。每方向留 8 格共享通道，进出料接口各留至少 3 格直线空位。清单中的 `firstConnectTile` 是传送带或管道应延伸到的第一格，`side` 是可接入的一边。',
    '',
    '每种蓝图按步距静态拼成 3×3，核对实体、接口通道和推荐外置中电线杆位置。接电列列出可选边，任选一边，按清单在 `addMediumPoleAt` 放置中电线杆，再连到 `connectTo` 标注的原有电杆。需要额外公共主干时，按其实际宽度加大步距。',
    '',
    '| 模块 | 本体宽×高 | 东西步距 | 南北步距 | 可接电边 |',
    '| --- | ---: | ---: | ---: | --- |',
    ...copyRows,
    '',
    '## 进出料带宽',
    '',
    '进料和出料按游戏分钟计。带宽为普通红带双侧 1800 件/min，每侧 900 件/min。两份工场共用一条带时，分别核算左右两侧，也要核算每条带的总量。满红带矿、铁板、铜板、塑料的每份出料各接一条红带；红板输出两侧分别约 540 和 360，两份各维持原侧会超过其中一侧，需要重新分配到两侧。原生出带测试给每种固体接入连续的双侧料流。',
    '',
    observed,
    '',
    '| 模块 | 接入边与进料 | 接出边与出料 |',
    '| --- | --- | --- |',
    ...flowRows,
    '',
    '## 自然资源与公共设施',
    '',
    '- 固体矿场复制前，用 `terrain.positions` 检查 60 台矿机覆盖对应矿种。可旋转到合适矿脉，或者在源文件中按矿脉长度缩小矿机数量，再重新核算产量。',
    '- 取水泵按 `terrain.shore` 对准岸线的陆地格，`terrain.intake` 指向水面。复制沿实地岸线选点，每个泵各有一个朝陆地的出水口。油井模块按 `terrain.position` 把抽油机中心落到井位，再依实地油量、衰减、泵和管网测算合流带宽。表中的步距可用于避让设备。',
    '- 蒸汽站每个满配模块按 1200 水/秒、至少 540 煤/min 加燃料机械臂消耗准备，单个取水泵供应一组。给每组持续补煤并接通电网。每复制一组，在水源、燃煤和负载充足时可增加 36 MW。',
    '- 流体分别使用有容量余量的管段、泵和仓储，同一流体干线核对所有副本的合计流量。高级炼油三种油品都需有去处，其中一路满仓会拖停同组炼油，接入裂解时按料量配比。',
    '',
  ].join('\n');
}

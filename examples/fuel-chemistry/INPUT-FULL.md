# 满输入横向扩展 · 燃料与化工工场

五张单页均可自由放置。把同类工场沿东西方向并排，按表中的步距移动蓝图左上角。所有主原料从北侧接入，成品向南输出。每份接电，并给所有成品和副产物留出口。多份共用输送干线时，按份数核算总原料和成品的输送能力。

有主要固体原料的工场以一条红带 30 件/秒定产量。火箭燃料、固体燃料和润滑油以一个原油口持续接收 1,200 单位/秒定产量，水按配方配比。固体成品按这一份能够支持的整条红带和余量安排出口，液体成品通过管道接出。

| 工场 | 占地 | 东西步距 | 满输入原料/秒 | 理论产出/秒 |
| --- | ---: | ---: | --- | --- |
| [火箭燃料](../../out/fuel-chemistry/input-full/rocket/rocket-fuel.txt) | 65 × 256 | 69 格 | 原油 1,200、水 825 | 火箭燃料 9.95 |
| [固体燃料](../../out/fuel-chemistry/input-full/solid/solid-fuel.txt) | 240 × 66 | 244 格 | 原油 1,200、水 825 | 固体燃料 109.5，3 条红带和一个余量口 |
| [硫酸](../../out/fuel-chemistry/input-full/acid-lube/acid.txt) | 411 × 72 | 415 格 | 铁板 30、原油 5 × 1,000、水 5 × 1,050 | 硫酸两路 900、600 |
| [润滑油](../../out/fuel-chemistry/input-full/acid-lube/lubricant.txt) | 275 × 67 | 279 格 | 原油 1,200、水 600 | 润滑油 300，副产固体燃料 87 共五路 |
| [炸药](../../out/fuel-chemistry/input-full/explosives/explosives.txt) | 132 × 93 | 137 格 | 煤 30、原油约 461.54、水 2 × 680.77 | 炸药两条满红带，共 60 |

## 火箭燃料接口

坐标相对蓝图左上角。北侧原油 `(0.5, 0.5)`、水 `(3.5, 0.5)` 和接电 `(2.5, 1.5)`。两路流体入口各含一个普通泵。南侧红带口在 `(62.5, 255.5)`，成品分布在两侧。满产需要安装 432 个普通品质速度插件 3。

在 Factorio 2.1.25 太空时代的隔离场景实测。单份预热 48 游戏分钟后计量 12 分钟，持续接收原油 72,000/分钟，成品平均 594.5/分钟。东西双联的两份各接收原油 72,000/分钟，各交付火箭燃料 594.25/分钟。理论无产能加成为 597.27/分钟。 [单份报告](../../out/fuel-chemistry/input-full/rocket/industry-throughput-space-age-rocket-fuel.json) · [双联报告](../../out/fuel-chemistry/input-full/rocket/industry-throughput-space-age-rocket-fuel-east-west.json)

## 其他工场接口

- [固体燃料的接口和原生实测](solid/INPUT-FULL.md)
- [硫酸、润滑油的接口和原生实测](acid-lube/INPUT-FULL.md)
- [炸药的接口和原生实测](explosives/INPUT-FULL.md)

[五厂蓝图书](../../out/fuel-chemistry/input-full/fuel-chemistry-book.txt)

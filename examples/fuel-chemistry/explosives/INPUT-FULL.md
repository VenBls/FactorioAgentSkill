# 满煤红带炸药工场

单份占地 132 × 93 格，共 12,276 格，自由放置。沿东西以 137 格为步距复制。所有原料口在北侧，成品从南侧两条红带分别输出。两处中型电杆都接进外部电网。

| 接口 | 相对外接矩形左上角 | 设计用量或交付 |
| --- | --- | ---: |
| 北侧煤 | (0.5, 0.5)，向南 | 1,800 个/分钟 |
| 北侧原油 | (2.5, 0.5)，从北接管 | 27,692.31 单位/分钟 |
| 北侧水一 | (5.5, 0.5)，从北接管 | 40,846.15 单位/分钟 |
| 北侧水二 | (72.5, 0.5)，从北接管 | 40,846.15 单位/分钟 |
| 北侧电杆 | (3.5, 0.5) 与 (70.5, 0.5) | 各接电 |
| 南侧炸药 | (64.5, 92.5) 与 (131.5, 92.5)，均向南 | 各 1,800 个/分钟 |

采用普通品质设备，高级炼油后在厂内裂解重油和轻油，再由石油气制硫。全份有 24 座炼油厂、8 座重油裂解厂、24 座轻油裂解厂、18 座硫磺厂和 128 座炸药厂。炸药的稳定满带配方需求是每秒约 461.54 原油、每路 680.77 水和 30 煤。两处水口各自服务一半设备。

## 原生验收

Factorio 2.1.25 太空时代从每份真实接口供给每秒 480 原油、每路 725 水和 30 煤。预热 20 游戏分钟，接着连续测量 6 分钟。单份及东西双联的每份煤口均实际接收 10,800 煤，两条成品红带各交付 10,800 炸药，且每个测量分钟均为 1,800。这两条成品红带各有两个车道，每车道 6 分钟交付 5,400 件。

## 生成和复测

```powershell
node examples/fuel-chemistry/explosives/input-full.mjs
node examples/robot-rail-start/industries/verify.mjs --dir out/fuel-chemistry/input-full/explosives --game space-age --warmup 20 --minutes 6 explosives
node examples/robot-rail-start/industries/verify.mjs --dir out/fuel-chemistry/input-full/explosives --game space-age --warmup 20 --minutes 6 explosives-east-west
```

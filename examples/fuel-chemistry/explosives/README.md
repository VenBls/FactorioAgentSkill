# 原油、煤和水制炸药

单份占地 **62 × 85 格**，共 5,270 格。使用普通品质设备和红带，自由放置。手动复制间距为东西 66 格、南北 90 格，各份分别接入原油、水、煤和电网。

| 接口 | 相对外接矩形左上角 | 满产稳态用量或交付 |
| --- | --- | ---: |
| 原油 | 北边 (0.5, 0.5) | 13,846.15 单位/分钟 |
| 水 | 北边 (3.5, 0.5) | 40,846.15 单位/分钟 |
| 煤 | 西边 (0.5, 56.5)，向东 | 900 个/分钟 |
| 炸药 | 东边 (61.5, 71.5)，向东 | 1,800 个/分钟 |
| 中型电杆 | 西北侧 (1.5, 3.5) | 接电网 |

12 座炼油厂、4 座重油裂解厂和 12 座轻油裂解厂把高级炼油全部馏分转换成石油气。9 座硫磺厂为 64 座炸药厂供料。两对相向布置的炸药厂各为成品红带的一侧供货。连续生产的配方需求为每秒 230.77 原油、680.77 水和 15 煤。

## 原生验收

Factorio 2.1.25 太空时代以每份每秒 240 原油、725 水和 16 煤尝试供料。预热 15 个游戏分钟，连续测量 6 分钟。单份以及东西、南北双联的每份都实收 10,800 炸药，每分钟均为 1,800，两个车道各送达 5,400 个。两种双联都在各份的独立料口供料。

```powershell
node examples/fuel-chemistry/explosives/build.mjs
node examples/robot-rail-start/industries/verify.mjs --dir out/fuel-chemistry/explosives --game space-age --warmup 15 --minutes 6 explosives
node examples/robot-rail-start/industries/verify.mjs --dir out/fuel-chemistry/explosives --game space-age --warmup 15 --minutes 6 explosives-east-west
node examples/robot-rail-start/industries/verify.mjs --dir out/fuel-chemistry/explosives --game space-age --warmup 15 --minutes 6 explosives-north-south
```

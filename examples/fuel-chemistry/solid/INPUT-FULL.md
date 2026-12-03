# 满原油输入固体燃料工场

单份占地 **240 × 66 格**，自由放置。东西并排时，向东或向西偏移 **244 格**即可复制。每份在北侧独立接原油、水和电，南侧独立取料。

| 接口 | 中心坐标 | 理论流量 |
| --- | --- | ---: |
| 北侧原油 | (94.5, 0.5) | 1,200 单位/秒 |
| 北侧水 | (98.5, 0.5) | 825 单位/秒 |
| 北侧中型电杆 | (95.5, 1.5) | 接外部电网 |
| 南侧余量红带 | (57.5, 65.5) | 19.5 个/秒 |
| 南侧满载红带 × 3 | (60.5, 65.5)、(120.5, 65.5)、(180.5, 65.5) | 各 30 个/秒 |

坐标以蓝图外接矩形左上角为原点。北侧原油管接入一台普通品质管道泵。68 座炼油厂的重油全部由 20 座化工厂裂解为轻油，随后由 88 座轻油化工厂和 40 座石油气化工厂制作固体燃料。每 100 原油耗水 68.75 单位，产 9.125 固体燃料。三条成品带优先供料，余料继续汇向最西端。优先出料用 3 个蓝色分流器和 12 格蓝带缓冲，需要物流 3，四个对外带口均为红带。

## 原生实测

在 Factorio 2.1.25 太空时代的隔离场景，单份和东西双联的每份均持续接收 72,000 原油/分钟。单份预热 35 游戏分钟后采样 12 分钟，东西双联预热 24 游戏分钟后采样 6 分钟。每份的三条优先红带在每个采样分钟都各交付 1,800，两侧各 900。余量带单份实测 1,151.17/分钟，东西双联每份 1,153.33/分钟。 [单份报告](../../../out/fuel-chemistry/input-full/solid/industry-throughput-space-age-solid-fuel.json) · [双联报告](../../../out/fuel-chemistry/input-full/solid/industry-throughput-space-age-solid-fuel-east-west.json)

```powershell
node examples/fuel-chemistry/input-full/solid/build.mjs
node examples/robot-rail-start/industries/verify.mjs solid-fuel --dir out/fuel-chemistry/input-full/solid --game space-age --warmup 35 --minutes 12
node examples/robot-rail-start/industries/verify.mjs solid-fuel-east-west --dir out/fuel-chemistry/input-full/solid --game space-age --warmup 24 --minutes 6
```

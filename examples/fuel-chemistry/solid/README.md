# 高级炼油固体燃料工场

单份占地 **59 × 50 格**。普通品质设备，不使用产能插件。蓝图自由放置，手动并排复制可用东西 63 格、南北 55 格的步距。每份独立接原油、水、电网和成品带。

| 接口 | 中心坐标与方向 | 满带理论流量 |
| --- | --- | ---: |
| 原油 | 北侧 (0.5, 0.5)，向南接入 | 328.77 单位/秒 |
| 水 | 北侧 (3.5, 0.5)，向南接入 | 226.03 单位/秒 |
| 供电 | 西侧中型电杆 (1.5, 3.5) | 接外部电网 |
| 固体燃料 | 东侧 (58.5, 42.5)，向东出料 | 30 个/秒 |

坐标以蓝图外接矩形左上角为原点。17 座炼油厂提供重油、轻油和石油气。5 座化工厂把重油全裂解为轻油，其余 22 座轻油化工厂和 10 座石油气化工厂分别制作固体燃料。两排出料各主送一侧，末端每排两台同时补给另一侧，各车道都能接收两排的产物。

每 100 原油耗水 68.75 单位，得到 63.75 轻油和 55 石油气，合计制得 9.125 固体燃料。16 座普通炼油厂最多支持 29.2 固体燃料/秒，17 座可支持 31.025 固体燃料/秒。接管后先让原油、水和各级工艺流体填充管路。

## 原生实测

Factorio 2.1.25 太空时代隔离场景，在实际接口以每秒 340 原油和 240 水供料。单份、东西双联和南北双联均预热 15 游戏分钟，再连续测量 6 分钟。每份每分钟均交付 1,800 固体燃料，两侧各 900 个/分钟。

```powershell
node examples/fuel-chemistry/solid/build.mjs
node examples/robot-rail-start/industries/verify.mjs solid-fuel --dir out/fuel-chemistry/solid --game space-age --warmup 15 --minutes 6
node examples/robot-rail-start/industries/verify.mjs solid-fuel-east-west --dir out/fuel-chemistry/solid --game space-age --warmup 15 --minutes 6
node examples/robot-rail-start/industries/verify.mjs solid-fuel-north-south --dir out/fuel-chemistry/solid --game space-age --warmup 15 --minutes 6
```

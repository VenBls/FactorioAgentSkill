# 原油制塑料 · 满红带

单份占地 63 × 43 格，使用 34 座普通品质炼油厂与 16 座普通品质化工厂。四排炼油厂共用管路，两个化工排分别输出到红带的两侧。蓝图以自由放置方式交付，需要并排复制时可手动偏移东西 67 格或南北 48 格。每份独立接油、煤、电和出料带。

| 接口 | 位置 | 理论满产流量 |
| --- | --- | ---: |
| 原油 | 西北角 (0.5, 0.5)，从北侧接管 | 40,000 单位/分钟 |
| 煤 | 西侧 (0.5, 28.5)，输送方向向东 | 900 个/分钟 |
| 塑料 | 东侧 (62.5, 35.5)，输送方向向东 | 1,800 个/分钟 |
| 电网 | 西侧中型电杆 (1.5, 4.5) | 接外部供电 |

坐标以外接矩形左上角为原点。基础石油加工用 100 原油产 45 石油气，每 20 石油气与 1 煤制成 2 塑料。内部仅有原油和石油气两种流体，正常品质设备不用插件。理想稳态每秒需要约 666.7 原油和 15 煤。

## 原生实测

在 Factorio 2.1.25 太空时代的隔离场景中，从真实带口和管口按每秒 700 原油、16 煤尝试供料。单份和两个方向的双联都实测连续六分钟每分钟交付 1,800 塑料，每侧各 900 个/分钟。双联每份独立供料。

```powershell
node examples/red-belt-plastic/build.mjs
node examples/robot-rail-start/industries/verify.mjs red-belt-plastic --dir out/red-belt-plastic --game space-age --warmup 10 --minutes 6
node examples/robot-rail-start/industries/verify.mjs red-belt-plastic-east-west --dir out/red-belt-plastic --game space-age --warmup 10 --minutes 6
node examples/robot-rail-start/industries/verify.mjs red-belt-plastic-north-south --dir out/red-belt-plastic --game space-age --warmup 10 --minutes 6
```

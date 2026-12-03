# 高级炼油全裂解塑料厂 · 紧凑版

完整单份占地 **54 × 56 格**，共 **3,024 格**。上一版为 72 × 82 格、5,904 格，缩小 2,880 格，约 48.8%。两排炼油厂共用重油、轻油、石油气管路，重油裂解贴着两排轻油裂解，石油气沿短管直接供应相对排列的两排塑料化工厂。

使用普通品质的 16 座炼油厂、5 座重油裂解化工厂、14 座轻油裂解化工厂和 16 座塑料化工厂。蓝图自由放置。两轴手动复制步距为东西 58 格、南北 61 格。

| 接口 | 坐标与方向 | 满带理论流量 |
| --- | --- | ---: |
| 原油 | 北侧 (0.5, 0.5)，向南接管 | 307.69 单位/秒 |
| 水 | 北侧 (3.5, 0.5)，向南接管 | 407.69 单位/秒 |
| 煤 | 西侧 (0.5, 43.5)，向东进料 | 15 个/秒 |
| 电网 | 西北中型电杆 (1.5, 3.5) | 接外部电网 |
| 塑料 | 东侧 (53.5, 49.5)，向东出料 | 30 个/秒 |

坐标以完整外接矩形的左上角为原点。重油在厂内全部转成轻油，轻油全部裂解为石油气。每份独立接原料、电网和成品带。

## 原生实测

Factorio 2.1.25 太空时代隔离场景，每份从外部物理接口按每秒 320 原油、440 水和 16 煤供料。单份预热 15 游戏分钟，两个方向的双联预热 10 游戏分钟。所有样本都连续 6 分钟每分钟交付 1,800 塑料，两侧各 900。每份六分钟共交付 10,800 件。

```powershell
node examples/red-belt-plastic/build-advanced-compact.mjs
node examples/robot-rail-start/industries/verify.mjs advanced-red-belt-plastic-compact --dir out/red-belt-plastic-advanced-compact --game space-age --warmup 15 --minutes 6
node examples/robot-rail-start/industries/verify.mjs advanced-red-belt-plastic-compact-east-west --dir out/red-belt-plastic-advanced-compact --game space-age --warmup 10 --minutes 6
node examples/robot-rail-start/industries/verify.mjs advanced-red-belt-plastic-compact-north-south --dir out/red-belt-plastic-advanced-compact --game space-age --warmup 10 --minutes 6
```

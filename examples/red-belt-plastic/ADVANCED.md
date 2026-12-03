# 高级炼油全裂解塑料工场

单份外接尺寸 72 × 82 格。蓝图自由放置，手动并排复制可用东西 76 格、南北 87 格的步距。每份各接原油、水、煤、电网和成品带。

| 接口 | 坐标与方向 | 满带理论流量 |
| --- | --- | ---: |
| 原油 | 北侧 (0.5, 0.5)，向南接入 | 307.69 单位/秒 |
| 水 | 北侧 (4.5, 0.5)，向南接入 | 407.69 单位/秒 |
| 煤 | 西侧 (0.5, 67.5)，向东进料 | 15 个/秒 |
| 电网 | 西北侧中型电杆 (2.5, 2.5) | 接外部电网 |
| 塑料 | 东侧 (71.5, 74.5)，向东出料 | 30 个/秒 |

坐标以外接矩形左上角为原点。工场包含 16 座炼油厂、5 座重油裂解化工厂、14 座轻油裂解化工厂和 16 座塑料化工厂。采用普通品质设备，产量按无产能加成核算。重油全部转成轻油，两路轻油汇合后全转成石油气，供两排塑料机分别装满成品红带的两侧。

每 100 原油用水 132.5 单位，产 97.5 石油气。在 30 塑料/秒的目标下，原油需求比基础炼油版减少约 54%。实际开机还需要填充管内缓冲。

## 原生实测

Factorio 2.1.25 太空时代的隔离场景按每秒 320 原油、440 水、16 煤向物理接口供料。单份预热 15 游戏分钟，连续 6 分钟每分钟交付 1,800 塑料，两侧各 900。两个方向的双联均独立接料，预热 10 游戏分钟后，各份也连续 6 分钟满载。

```powershell
node examples/red-belt-plastic/build-advanced.mjs
node examples/robot-rail-start/industries/verify.mjs advanced-red-belt-plastic --dir out/red-belt-plastic-advanced --game space-age --warmup 15 --minutes 6
node examples/robot-rail-start/industries/verify.mjs advanced-red-belt-plastic-east-west --dir out/red-belt-plastic-advanced --game space-age --warmup 10 --minutes 6
node examples/robot-rail-start/industries/verify.mjs advanced-red-belt-plastic-north-south --dir out/red-belt-plastic-advanced --game space-age --warmup 10 --minutes 6
```

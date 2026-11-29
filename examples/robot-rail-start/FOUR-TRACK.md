# 机器人铁路开局 · 四轨环岛版

如果要直接开玩，可加载 [启用自动列车和个人物流的成品](commission/README.md)。本页的手动列车是施工母版的初始状态。

主街道采用右侧行车，每个方向各两股轨道。九个圆形路口组成棋盘格，厂区用站场支线接在外侧行车股道。环岛内列车沿同一方向循环，链式信号保护进路，每次放行一列。外缘路口保留后续接轨口。

## 在游戏里查看

从「加载游戏」打开 `RobotRailStart-FourTrack`。超市处在棋盘格内部，地图上的「候车场」标记指向南侧车场。传说装备箱仍在出生点旁。

- **54 个候车泊位、2 个加油泊位。** 全部站点列车上限为 1。45 列车各有一台机车和四节货厢或罐车，开局停在 45 个候车位，另留 9 个空位。
- **32 个时刻表组。** 例如普通工业线为 `铁板|输出 → 铁板|输入`，超市线为 `铁板|输出 → 超市|铁板|输入`。同用途的普通输入站用同名站。每组固定两个工作站，装满出发、卸空离站。所有列车保持手动、速度为零，车厢为空。
- **补煤中断。** 任一机车的煤低于 50 时，临时前往 `煤炭|加油`，燃料装满再恢复原时刻表。煤由 `加油场|煤炭|输入` 卸车后输往两个加油泊位。
- **候车中断。** 目的地已满或无路径时，临时前往同名的 `候车|等待`，停 5 秒后继续原时刻表。

## 蓝图与验证

[四轨环岛蓝图书与网页预览](commission/中期开局.md) · [64 种车道组合原生验证](reference/roundabout-native.json) · [自动开行实测](commission/fleet-replay.json)

Factorio 2.1.25 原生重开核对了 122 个限额为 1 的站点和 14,762 条有向站间路径。推进一个游戏分钟后，45 列车的位置、手动模式和空车厢状态一致。独立试车覆盖了煤低于 50 的补给、目的地已满和无路径时的 5 秒候车，以及货厢和液罐车厢的装满、卸空行为。下方的重建命令会生成 `out/robot-rail-start/four-track-final/build-audit.json`。

开局仍在和平模式的新地星，14 个厂区通过 72 条物料线接入铁路，超市开局可取 94 种成品，天然取水发电实测 36 MW。润滑油输出站可供后续需求接入。超市、冶炼、化工等模块的接口说明见 [开局介绍](README.md)。

从仓库根目录重新生成四轨版。

```powershell
node examples/robot-rail-start/reference/survey.mjs
node examples/robot-rail-start/build.mjs --four-track --output out/robot-rail-start/four-track-final
node examples/robot-rail-start/stage-native.mjs out/robot-rail-start/four-track-final
node examples/robot-rail-start/native/build-save.mjs out/robot-rail-start/four-track-final/fixture-native.json --output out/robot-rail-start/RobotRailStart-FourTrack.zip --report out/robot-rail-start/four-track-final/build-audit.json --timeout 600
```

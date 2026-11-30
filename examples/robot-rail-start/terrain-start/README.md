# 沿矿双轨开局与混合超市

本例使用 Factorio 2.1.25、太空时代和新地星种子 `1846241027`。先勘测矿面、岸线、悬崖和空地，再确定车站、工场与主线走向。站场保留独立卸货和装车缓冲，工场按原料、成品和接电接口接入。

[超市扩产开局](RobotRailStart-SteadyMall.zip) · [满载货运版开局](RobotRailStart-SteadyMall-FullCargo.zip) · [38 页蓝图书](RobotRailStart-SteadyMall.blueprints.txt) · [超市原生预览](mall/steady-native.png)

两个 ZIP 都可作为官方太空时代自由模式载入。超市扩产开局在上一版副本中改造 M03，沿用原有批次运输，运行 7 个游戏分钟后保存。满载货运版在同一布局上切换到原生满载出站、卸空返程。两个版本每个实体车站都限 1 列，超市专供车组保留原有分工，全车队共用补煤和候车中断。满载流体列车一趟是 200,000，现有低流量源站和卸货罐会让等车时间变长。原传送带和改造实体中的物料收入地图标记「超市改造 · 回收箱」。 [超市改造回执](runtime/steady-mall-upgrade-native.json) · [满载版读回](runtime/steady-full-cargo-native.json) · [上一版开局](RobotRailStart-TerrainBus.zip)

M03 原生持续供料的 45 分钟并发试验中，20 项常用品均达到每游戏分钟至少 6 件。红分流器 6.20、红地下带 6.00、红带 27.00、铁轨 59.91。 [逐项产量与供料条件](mall/README.md#常用品持续供料版) · [独立模块](mall/M03-steady-logistics.txt)

用整档供料重放时，批次运输版的 20 项都有补货，最低 1.18 件/分钟，红带 10.89、铁轨 23.60，有一列铁矿车等信号约 131 秒后恢复。满载版重放的铁轨为 3.80 件/分钟，绿臂该窗口没有净补货，铀矿车尚未完成交货。两次重放都未达到全部整档验收门槛。 [批次版 45 分钟回放](runtime/steady-batch-replay-native.json) · [满载版 30 分钟回放](runtime/steady-full-cargo-replay-native.json)

## 布局与物料

- 两处铁矿共用 `铁矿|输出`，铜、煤、石和铀各有专用原矿输出，另设原油与取水站。铀矿有硫酸输入，采掘物用矿边短线集料。冶炼、制板、化工、供电和超市通过用途明确的站名衔接。枢纽有双补煤泊位和一条候车股道。超市的铁板和钢材泊位用本地煤带补煤，小批量线路在仓库旁用机器人补煤。 [原矿站与编组清单](layout/sources/source-plan.json)
- 常规列车按物料出站、对应入站循环。超市大宗与目录补货有 15 个按材料命名的专供组。铁板、绿板的目标装车量分别为 6,000、450。所有列车共用补煤和候车中断。 [共享中断与原生测试](runtime/README.md)
- 主干右侧行车，每方向一股。远距离输电塔沿轨间接续，站台电网接就近塔。预选路线和实体占地按原生地形逐格排查，记录弯轨、岔路、交叉口和矿面避让。 [铁路设计说明](rail/README.md) · [已选场地](layout/selection.json)
- 超市有 12 路固体入料，主带两侧各跑一种物料。20 种公开高频品每种一台组装机，用实体带路进供货箱。黄带、黄地下带、黄分流器、普通机械臂进内部钢箱，供给红带系列、蓝臂、绿臂和长臂。齿轮按运输件和设备分两组，保留七台组装机。实验室有本地黄带供给，普通引擎用独立限量的小型炼钢支路。 [M03 混合布局、接口与逐项产量](mall/README.md)

## 原生验收

以下记录为上一版开局的原生测量。新布局的连续满供试验见 M03 说明。

| 范围 | 已验证结果 |
| --- | --- |
| 已玩的旧超市 | 10 个游戏分钟的取货期间，红带每分钟 0.5、红地下带 0.4、红分流器 0.5、铁轨 0、钢炉 0。360 台物流机器人最少仍有 142 台可用。 [旧档抽样](previous-mall-native.json) |
| 高低频超市联测 | 持续边界供料，10 个游戏分钟并发取货。24 项均补产至少每分钟 1 件，红带 14.4、红地下带 3.6、红分流器 4.0、铁轨 170.6、采矿机 8.7、钢炉 15。由空箱启动后，低频区完成了机车与车站生产。 [单区吞吐](mall/M03-hybrid-mall-native.json) · [双区联测](mall/M03-catalog-bridge-native.json) |
| 已选主线 | 56 站之间的 3,080 条有向路径在原生引擎校验通过，317 座轨间大电杆形成一个电网。两处旱地折返将南铁矿的原生列车往返路径缩短约 57%。 [线路方案](layout/rail-plan.json) · [原生寻路与电网](layout/rail-native.json) · [折返实车](layout/iron-turnback-native.json) |
| 分区与装卸 | 分区原生落位校验 32,020 个实体、50 道传送带、22 道管线，填海量为零。八格站台间距的独立实车试验覆盖四节固体和四节液体车厢。 [分区落位](district-placement-native.json) · [逐厢装卸](8-tile-station-native.json) |

原矿样例另测了六类天然资源逐厢装入，以及铀矿站的硫酸卸料。表中各项使用各自的测试窗口和供料条件。 [原矿样例与逐厢报告](sites/README.md)

交付 ZIP 重放先预热 10 个游戏分钟，再并发取货 45 分钟。20 种公开高频品最低净补产每分钟 1.24 件。33 列自动列车中 31 列实际卸货，24 列实际补煤，六类原矿都实货到站。最长等信号 93.8 秒，未出现断油搁浅。 [45 分钟整档报告](runtime/world-native.json) · [30 分钟整档报告](runtime/world-native-30.json) · [判定方法](runtime/README.md)

| 超市成品 | 旧档每游戏分钟 | 改造后每游戏分钟 |
| --- | ---: | ---: |
| 红带 | 13.44 | 14.11 |
| 红地下带 | 1.16 | 1.69 |
| 红分流器 | 1.07 | 1.33 |
| 蓝臂 | 1.24 | 1.64 |
| 绿臂 | 1.22 | 1.42 |
| 铁轨 | 40.22 | 37.07 |
| 普通引擎机内制作 | 0.18 | 1.42 |

表中按相同需求强度比较共有商品。新档停止模拟领取四种基础物流件，把产量送回升级线。铁板等待三分钟后达到 1,200 件仍可发车。南铁矿汇线的通过列车与矿车共用出侧信号保护，西侧留出两段各 36 格的整列净空。 [原生引擎旧档诊断](mall/engine-baseline-native.json) · [铁路信号布置](rail/README.md)

制造端将原矿更多分给铁板炉，保留钢炉的实际供料。石油加工有专供塑料的石油气支路，原生带路逐秒抽样检查单物料接口。对照试跑证实，串料修复后煤炭留在化工带上，塑料、红板和蓝板均已实货发运。起始状态带固定数量的矿料、煤、水、硫酸与核燃料种料，整档产量回放期间仅模拟取货。 [串料前后实测](runtime/belt-isolation-native.json) · [升级件缺料读回](runtime/parts-shortage-native.json)

## 用仓库内的布局重建

在仓库根目录运行。需要 Node.js 22 或以上和 Factorio 2.1.25 太空时代。为所有输出选新的目录。设置 `FACTORIO_EXE` 可指定本机引擎。`$previous` 指向本目录的上一版开局 ZIP。

```powershell
$start = 'examples/robot-rail-start/terrain-start'
$work = 'out/terrain-start-rebuild'
$previous = "$start/RobotRailStart-TerrainBus.zip"
node "$start/sites/survey.mjs" --seed 1846241027 --area=-1280,-960,1280,1088 --output "$work/nauvis.json"
node "$start/mall/build.mjs" "$work/old-mall" --tier2-logistics
node "$start/assemble-world.mjs" "$work/nauvis.json" "$start/layout/sources" "$work/old-mall" "$start/layout/selection.json" "$work/old-world" "$start/layout/rail-plan.json"
node "$start/mall/build.mjs" "$work/mall" --steady-logistics
node "$start/mall/verify.mjs" --dir "$work/mall" --steady
node "$start/assemble-world.mjs" "$work/nauvis.json" "$start/layout/sources" "$work/mall" "$start/layout/selection.json" "$work/world" "$start/layout/rail-plan.json"
node "$start/runtime/upgrade-mall.mjs" $previous "$work/old-world" "$work/world" --layout-only --settle-minutes 7 --output "$work/RobotRailStart-SteadyMall.zip" --report "$work/upgrade.json"
node "$start/runtime/commission.mjs" "$work/RobotRailStart-SteadyMall.zip" "$work/world" "$work/mall/M03-hybrid-mall.json" --refresh-interrupts --full-cargo --previous-demand "$start/runtime/batch-demand.json" --prepare-only --output "$work/RobotRailStart-SteadyMall-FullCargo.zip" --report "$work/full-cargo.json"
```

`--layout-only` 在开局副本里重做超市差异并回收旧带路中的物料。满载迁移另跑一份副本，使用历史需求清单验证原车组。整档回放默认预热 10 个游戏分钟，读回实际吞吐、运行状态、供料和库存。要复测批次版本，在临时世界目录使用新世界的 `fixture.json`、`world-plan.json` 和 [历史需求清单](runtime/batch-demand.json)，将历史清单命名为 `demand-chain.json`，再执行 `--observe-only`。 [开行和原生回放说明](runtime/README.md)

本例蓝图书包含当前的世界布局、独立超市、矿站和可复用生产单元。铀循环与核电各带单份、东西双份和南北双份。38 页均已通过原生导入读回。 [蓝图书](RobotRailStart-SteadyMall.blueprints.txt) · [导入报告](runtime/steady-blueprint-book-native.json) · [铀增殖与后处理](../commission/uranium/README.md) · [核电与乏燃料接口](../commission/nuclear/README.md)

蓝图书可从同一次构建的世界布局、独立超市和矿站重新导出。

```powershell
$sources = @(Get-ChildItem -LiteralPath "$start/layout/sources" -Filter '*.txt' | Sort-Object Name | ForEach-Object FullName)
$modules = 'examples/robot-rail-start/commission'
$energy = @("$modules/uranium/U01-uranium.txt", "$modules/uranium/U01-uranium-wide.txt",
    "$modules/uranium/U01-uranium-tall.txt", "$modules/nuclear/nuclear-book.txt")
node "$modules/make-blueprint-book.mjs" --terrain "$work/mall/M03-hybrid-mall.txt" "$work/world/world-geometry.txt" @sources @energy --output "$work/blueprints.txt" --audit "$work/blueprints-native.json"
```

改选地形时，按需运行 [资源扫描与原矿候选](sites/README.md)、[工场选址](workshop-sites.mjs)、[整体站场选择](select-workshops.mjs)和[取料站匹配](select-sources.mjs)。保留原矿和既有地形为边界，再重算路线和车组，避免把旧布局硬套到新地形。

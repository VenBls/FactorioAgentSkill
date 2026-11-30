# 沿矿双轨开局与混合超市

本例使用 Factorio 2.1.25、太空时代和新地星种子 `1846241027`。先勘测矿面、岸线、悬崖和空地，再确定车站、工场与主线走向。站场保留独立卸货和装车缓冲，工场按原料、成品和接电接口接入。

[开局存档](RobotRailStart-TerrainBus.zip) · [38 页蓝图书](RobotRailStart-TerrainBus.blueprints.txt) · [超市原生预览](mall/terrain-native.png)

开局 ZIP 是官方太空时代的自由模式。在已开行 40 个游戏分钟的上一版基础上，更新 33 列车的中断并再运行 3 个游戏分钟。直接将 ZIP 放入 Factorio 的存档目录即可加载。蓝图书可导入游戏，也可在仓库工作台选取其中一页预览。 [原生重开报告](runtime/save-reopen-native.json) · [调度更新记录](runtime/dispatch-refresh-native.json)

## 布局与物料

- 两处铁矿共用 `铁矿|输出`，铜、煤、石和铀各有专用原矿输出，另设原油与取水站。铀矿有硫酸输入，采掘物用矿边短线集料。冶炼、制板、化工、供电和超市通过用途明确的站名衔接。枢纽有双补煤泊位和一条候车股道。超市的铁板和钢材泊位用本地煤带补煤，小批量线路在仓库旁用机器人补煤。 [原矿站与编组清单](layout/sources/source-plan.json)
- 所有列车共用补煤和候车中断。缺煤时去同名加油站，补满后继续原运输。下一站满额或无路时，有候车位便驶入并停满 5 游戏秒再尝试。 [共享中断与原生测试](runtime/README.md)
- 主干右侧行车，每方向一股。远距离输电塔沿轨间接续，站台电网接就近塔。预选路线和实体占地按原生地形逐格排查，记录弯轨、岔路、交叉口和矿面避让。 [铁路设计说明](rail/README.md) · [已选场地](layout/selection.json)
- 超市接纳 12 路固体入料，每条主带两侧分别跑独立物料。铁板用两路半带供给运输件与设备，齿轮分为七台组装机的两组。24 种高频品通过实体带路进入供货箱。黄带取货箱首次补足 200 件后开启升级支路，后续产出物理分给取货与升级。低频货架用同一机器人网络补料和取货，发动机沿短带送到机车生产点。 [M03 混合布局与接口](mall/README.md)

## 原生验收

| 范围 | 已验证结果 |
| --- | --- |
| 已玩的旧超市 | 10 个游戏分钟的取货期间，红带每分钟 0.5、红地下带 0.4、红分流器 0.5、铁轨 0、钢炉 0。360 台物流机器人最少仍有 142 台可用。 [旧档抽样](previous-mall-native.json) |
| 高低频超市联测 | 持续边界供料，10 个游戏分钟并发取货。24 项均补产至少每分钟 1 件，红带 14.4、红地下带 3.6、红分流器 4.0、铁轨 170.6、采矿机 8.7、钢炉 15。由空箱启动后，低频区完成了机车与车站生产。 [单区吞吐](mall/M03-hybrid-mall-native.json) · [双区联测](mall/M03-catalog-bridge-native.json) |
| 已选主线 | 56 站之间的 3,080 条有向路径在原生引擎校验通过，317 座轨间大电杆形成一个电网。两处旱地折返将南铁矿的原生列车往返路径缩短约 57%。 [线路方案](layout/rail-plan.json) · [原生寻路与电网](layout/rail-native.json) · [折返实车](layout/iron-turnback-native.json) |
| 分区与装卸 | 分区原生落位校验 32,020 个实体、50 道传送带、22 道管线，填海量为零。八格站台间距的独立实车试验覆盖四节固体和四节液体车厢。 [分区落位](district-placement-native.json) · [逐厢装卸](8-tile-station-native.json) |

原矿样例另测了六类天然资源逐厢装入，以及铀矿站的硫酸卸料。表中各项使用各自的测试窗口和供料条件。 [原矿样例与逐厢报告](sites/README.md)

交付 ZIP 重放时先预热 10 个游戏分钟，随后持续并发取货 45 分钟。24 项高频品的净补产均达到每分钟 1 件。33 列自动列车中有 31 列实际卸货，23 列实际补煤，六类原矿都有实货到站。轨间电网持续供电，最长等信号 112.5 秒，无断油搁浅。原生发电峰值 29.76 MW，核电单独峰值 15.80 MW。 [45 分钟整档报告](runtime/world-native.json) · [30 分钟整档报告](runtime/world-native-30.json) · [判定方法](runtime/README.md)

| 超市成品 | 45 分钟净补产 | 每游戏分钟 |
| --- | ---: | ---: |
| 黄带 | 1,510 | 33.56 |
| 红带 | 605 | 13.44 |
| 铁轨 | 1,810 | 40.22 |
| 普通、高速地下带 | 77 / 52 | 1.71 / 1.16 |
| 普通、高速分流器 | 48 / 48 | 1.07 / 1.07 |
| Ⅰ 型、Ⅱ 型组装机 | 81 / 79 | 1.80 / 1.76 |
| 电力采矿机 | 63 | 1.40 |
| 钢炉 | 52 | 1.16 |

旧配置的逐秒检查定位了黄带、齿轮和绿板三处断料。新版本用实体分流保留黄带补产、向组装机分配更多设备齿轮，并把采矿机与两种信号的绿板按 4∶3 分配。铁板装车以 5,250 件为目标，等待三分钟后达到 1,200 件即可发车。南铁矿汇线的通过列车与矿车共用出侧信号保护，西侧留出两段各 36 格的整列净空。 [旧配置缺料读回](runtime/remaining-inputs-native.json) · [铁路信号布置](rail/README.md)

制造端将原矿更多分给铁板炉，保留钢炉的实际供料。石油加工有专供塑料的石油气支路，原生带路逐秒抽样检查单物料接口。对照试跑证实，串料修复后煤炭留在化工带上，塑料、红板和蓝板均已实货发运。起始状态带固定数量的矿料、煤、水、硫酸与核燃料种料，整档产量回放期间仅模拟取货。 [串料前后实测](runtime/belt-isolation-native.json) · [升级件缺料读回](runtime/parts-shortage-native.json)

## 用仓库内的布局重建

在仓库根目录运行。需要 Node.js 22 或以上和 Factorio 2.1.25 太空时代。为所有输出选新的目录。设置 `FACTORIO_EXE` 可指定本机引擎。`$previous` 指向提交 `8fcbfd7` 中的上一版开局 ZIP。

```powershell
$start = 'examples/robot-rail-start/terrain-start'
$work = 'out/terrain-start-rebuild'
$previous = 'PreviousStart.zip'
node "$start/sites/survey.mjs" --seed 1846241027 --area=-1280,-960,1280,1088 --output "$work/nauvis.json"
node "$start/mall/build.mjs" "$work/mall" --intermittent-supply --split-upgrades
node "$start/assemble-world.mjs" "$work/nauvis.json" "$start/layout/sources" "$work/mall" "$start/layout/selection.json" "$work/world" "$start/layout/rail-plan.json"
node "$start/runtime/commission.mjs" $previous "$work/world" "$work/mall/M03-hybrid-mall.json" --refresh-interrupts --settle-minutes 3 --measured-minutes 45 --output "$work/RobotRailStart-TerrainBus.zip" --report "$work/replay.json"
```

前三条命令从原生地形、已选站场和铁路方案构建布局及需求清单。最后一步在上一版开局的副本中更新中断，再从第二份副本采集运输和供货箱补产。默认预热 10 个游戏分钟，示例计量 45 分钟。通过运行门槛才输出开局 ZIP。`--prepare-only` 可单独验证调度和重开，`--observe-only` 可用生成的世界目录与超市清单重放任意对应版开局。 [从空白世界构建与启动说明](runtime/README.md)

本例蓝图书包含当前的世界布局、独立超市、矿站和可复用生产单元。铀循环与核电各带单份、东西双份和南北双份。38 页均已通过原生导入读回。 [蓝图书](RobotRailStart-TerrainBus.blueprints.txt) · [导入报告](runtime/blueprint-book-native.json) · [铀增殖与后处理](../commission/uranium/README.md) · [核电与乏燃料接口](../commission/nuclear/README.md)

蓝图书可从同一次构建的世界布局、独立超市和矿站重新导出。

```powershell
$sources = @(Get-ChildItem -LiteralPath "$start/layout/sources" -Filter '*.txt' | Sort-Object Name | ForEach-Object FullName)
$modules = 'examples/robot-rail-start/commission'
$energy = @("$modules/uranium/U01-uranium.txt", "$modules/uranium/U01-uranium-wide.txt",
    "$modules/uranium/U01-uranium-tall.txt", "$modules/nuclear/nuclear-book.txt")
node "$modules/make-blueprint-book.mjs" --terrain "$work/mall/M03-hybrid-mall.txt" "$work/world/world-geometry.txt" @sources @energy --output "$work/blueprints.txt" --audit "$work/blueprints-native.json"
```

改选地形时，按需运行 [资源扫描与原矿候选](sites/README.md)、[工场选址](workshop-sites.mjs)、[整体站场选择](select-workshops.mjs)和[取料站匹配](select-sources.mjs)。保留原矿和既有地形为边界，再重算路线和车组，避免把旧布局硬套到新地形。

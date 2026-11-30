# 原生开行与仓库实测

先用 `native/build-save.mjs` 从世界规划生成无列车存档。开行脚本复制该存档，按需求链给每个专用收货泊位分配一列 1+4。原生引擎分批发车后写回副本，再恢复原来的自由模式控制脚本。验收在第二份副本运行。

已有这套铁路开局存档时，用 `--refresh-interrupts` 更新调度。工具先核对 33 列车的常规站、编组和装卸规则，再在验证副本中更新中断定义、清除旧版补煤中断遗留的空车回程。更新时核对车厢实货和机车燃料量。已有开局可保留已经建立的站台库存和在途车流。全新车队同时启动时仍需验证冷启动条件，尤其是共享候车位和供煤的先后关系。

二级物流超市的升级工具同时接受旧、新两份已编译的同地形世界布局。它按实体位置比较厂区变化，把旧带路上的物料收入回收箱，复制旧存档后重建差异并更新 15 个超市专供组。专供组使用常规的物料出站和目标入站，装车量只对超市铁板和绿板调整。 [存档升级及验收命令](../README.md) · [改造回执](mall-upgrade-native.json)

装车达到批量后发车。设置 `maxLoadTicks` 的路线可以在超时后按 `minTimedLoad` 发出实货小批次。收货列车卸空并满足 `unloadDwellTicks` 后，可按所在泊位的 `departurePriority` 等候装料站。所有货车与液罐车共用以下两条原生中断。

- `煤炭不足｜补给` 在离站时检测机车燃料。煤炭少于统一门槛 `fuelMinimumCoal`（开局档为 70）就临时去 `煤炭|加油`，补满后继续原时刻表。载货时也可补煤，货物留在原车厢。两个同名补煤泊位各有一个预约名额，由实体卸煤站供给。泊位全满时，缺煤列车在离站前等待燃料泊位可用。 [双泊位同时补煤实测](refuel-two-bays-native.json)
- `目的地满载或无法到达｜候车` 在离站时检查下一站。站限已满或无路时，驶入有空位的 `候车|等待`。每轮停满 300 刻再尝试原目的地，失败后重新插入临时站会花额外刻数。候车位满时保留原目标。物理断轨时，原生引擎可能在首次尝试后将列车切到 `无路径`，列车停在候车股道，轨道接通时原生重新寻路。途中红灯仍由链式信号和原生寻路处理。 [原生中断触发时机](https://factorio.com/blog/post/fff-389) · [站限与无路径](https://factorio.com/blog/post/fff-395)

```powershell
$run = 'examples/robot-rail-start/terrain-start/runtime/commission.mjs'
node $run Base.zip out/world out/mall/M03-hybrid-mall.json --output Start.zip --report replay.json
node $run PreviousStart.zip out/world out/mall/M03-hybrid-mall.json --refresh-interrupts --settle-minutes 3 --measured-minutes 45 --output DispatchStart.zip --report dispatch-replay.json
node examples/robot-rail-start/terrain-start/runtime/verify-interrupts.mjs --report out/dispatch-native.json
```

隔离场景覆盖目的站满额、目标轨道断开并原位重接、候车位满、两处加油位同时满，以及载煤、石矿和原油时的补满与原货交付。场景使用与开局相同的中断生成器。 [原生中断回归报告](dispatch-interrupts-native.json) · [交付版 33 列车读回](dispatch-schedules-native.json)

世界目录含 `fixture.json`、`world-plan.json`、`demand-chain.json`。世界清单记录两轨间的大电杆坐标与实际连线、厂区位置、仓库和各原矿位置。读回检查包含地形保护、直连电杆、分组、车厢、护甲与研究。

重放默认预热 10 游戏分钟，随后计量 30 游戏分钟。期间使用存档已有物料、原生电力和列车发运。测试脚本只从供货箱模拟取货，每分钟以「取走量 + 期末库存 − 期初库存」统计新交付。同时记录每组列车的真实到站、装卸量、补煤和各分钟电力。基础超市和长尾目录分别计量。重放每半秒读取列车状态。一旦列车连续等待信号或找不到路径超过两个游戏分钟，会记录该段的起止时间和位置，途中恢复的等待也纳入验收。报告列出失败项，以及重放终点每组车的实物载量、燃料、当前位置和调度目标。

分阶段诊断时先使用 `--prepare-only` 激活铁路和验证重开。`--settle-minutes` 让列车和工厂在存档写入前实际运行，玩家加载时可以接续已经开机的工厂。已有自动运行的候选存档可直接以 `--observe-only` 重放。可以通过 `--warmup-minutes` 和 `--measured-minutes` 选择不同窗口。

车厢过滤之外，原生回放也逐秒读取声明为单物料的跨工序带口。例行布局时避开其它生产带的自由末端，避免新带接走原路线上的物料。一轮修正前有 415 煤炭进入塑料装车箱。修正后原生线路检查证实煤炭与塑料间的串料路径已断开，留在化工区的煤炭继续用于制造塑料。 [带路及库存实测](belt-isolation-native.json)

### 工场供料诊断

在无人取货的存档副本中读取工场机器的状态、完成的配方批次、车站缓冲库存，以及声明接口的传送带和流体数据。报告保留原存档的 SHA-256。流体管网记录区段容量、存量和机器接头的实际位置与邻接关系。启用 `--track-traffic` 后逐刻统计进入接口带格的实物，单位每游戏分钟，同时累加泵的原生流量。指定 `--inspect-stock coal` 可查看选中厂区与车站内每处煤炭位置，包括传送带、机械臂和仓储箱，用于定位串料。

```powershell
$probe = 'examples/robot-rail-start/terrain-start/runtime/diagnose-factories.mjs'
node $probe Start.zip out/world/world-plan.json --output chemistry.json --districts chemistry --minutes 0,5,10,20 --track-traffic --inspect-stock coal
```

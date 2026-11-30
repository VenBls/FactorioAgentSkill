# 原生开行与仓库实测

先用 `native/build-save.mjs` 从世界规划生成无列车存档。开行脚本复制该存档，按需求链给每个专用收货泊位分配一列 1+4。原生引擎分批发车后写回副本，再恢复原来的自由模式控制脚本。验收在第二份副本运行。

装车达到批量后发车。设置 `maxLoadTicks` 的路线可以在超时后按 `minTimedLoad` 发出实货小批次。收货列车卸空并满足 `unloadDwellTicks` 后，可按所在泊位的 `departurePriority` 等候装料站。缺煤列车卸空后驶入统一加油场，装满燃料后回本组收货泊位，再等到装料站有空位。候车股道可供玩家后续编组复用，有专门需要的路线可开启 `useHoldingInterrupt`。 [六次补煤往返的原生读回](refuel-native.json)

两个同名补煤泊位由实体卸煤站持续供给，各有一个独立预约名额。预留时间包含列车从远端行驶到泊位的时间。原生重放同时读取站台占用、余煤和燃烧余量，能发现占住信号区段的断油列车。按线路往返和去补煤站的实耗设置 `fuelMinimumCoal`。 [单泊位预留读回](fuel-reservation-native.json) · [双泊位同时补煤实测](refuel-two-bays-native.json)

```powershell
$run = 'examples/robot-rail-start/terrain-start/runtime/commission.mjs'
node $run Base.zip out/world examples/robot-rail-start/terrain-start/mall/M03-hybrid-mall.json --output Start.zip --report replay.json
```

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

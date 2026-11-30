# 原生开行与仓库实测

先用 `native/build-save.mjs` 从世界规划生成无列车存档。开行脚本复制该存档，按需求链给每个专用收货泊位分配一列 1+4。原生引擎分批发车后写回副本，再恢复原来的自由模式控制脚本。验收在第二份副本运行。

装车达到批量后发车。配置了等待时限的路线可以在超时后发出实货小批次。共享装料站的专用接收泊位设有停留时间和发车优先级，给同一物料的其他收货列车留出进站机会。收货列车在自身泊位等候装料站，统一的加油场和两条候车股道可供后续编组复用。

```powershell
$run = 'examples/robot-rail-start/terrain-start/runtime/commission.mjs'
node $run Base.zip out/world out/mall/M03-hybrid-mall.json --output Start.zip --report replay.json
```

世界目录含 `fixture.json`、`world-plan.json`、`demand-chain.json`。世界清单记录两轨间的大电杆坐标与实际连线、厂区位置、仓库和各原矿位置。读回检查包含地形保护、直连电杆、分组、车厢、护甲与研究。

重放默认预热 10 游戏分钟，随后计量 30 游戏分钟。期间使用存档已有物料、原生电力和列车发运。测试脚本只从供货箱模拟取货，每分钟以「取走量 + 期末库存 − 期初库存」统计新交付。同时记录每节铁路线路的真实到站、装卸量、补煤和各分钟电力。基础超市和长尾目录分别计量。报告会列出失败的验收项。

分阶段诊断时先使用 `--prepare-only` 激活铁路和验证重开。已有自动运行的候选存档可直接以 `--observe-only` 重放。可以通过 `--warmup-minutes` 和 `--measured-minutes` 选择不同窗口。

# 红带红瓶与绿瓶工场

每份接两条独立的原料红带和西侧电杆。普通品质组装机 II、蓝机械臂与长臂，无插件和信标。每条原料红带可供 1,800 件/分钟，由铁板决定两座工场的最大产量。

| 工场 | 每瓶配平 | 稳定理论产量 | 占地 | 东西／南北复制步距 |
| --- | --- | ---: | --- | --- |
| 红瓶 | 2 铁板、1 铜板 | 900 瓶/分钟 | 109 × 113 格 | 113／118 格 |
| 绿瓶 | 5.5 铁板、1.5 铜板 | 327.27 瓶/分钟 | 76 × 125 格 | 80／130 格 |

坐标以外接矩形左上角为原点，x 向东、y 向南。两份布局均在北侧 `(2.5, 0.5)` 接铁板，`(7.5, 0.5)` 接铜板。红瓶从南侧 `(106.5, 112.5)` 取料，接电点是 `(0.5, 12.5)`。绿瓶从南侧 `(73.5, 124.5)` 取料，接电点是 `(0.5, 10.5)`。复制后每份分别接原料和出料。

红瓶用两台齿轮机供一排科研包组装机。绿瓶用齿轮、铜线、电路、传送带和机械臂五道工序供一排科研包组装机。两座工场各放六排，所有中间件在厂内流转。

Factorio 2.1.25 太空时代从实际带口供料。红瓶预热 25 游戏分钟，连续 8 分钟每分钟交付 900 瓶，铁、铜分别消耗 1,800、900 件/分钟。绿瓶预热 12 游戏分钟，连续 8 分钟平均交付 327.38 瓶/分钟，铁、铜分别消耗 1,799.88、490.75 件/分钟。两处成品口只检测到该工场的科研包。

把同一蓝图按步距同时向东、向南各复制一份后，三座红瓶工场每份连续 8 分钟都交付 900 瓶/分钟。三座绿瓶工场连续 11 分钟分别平均交付 327.55、327.18、327.27 瓶/分钟。

```powershell
node examples/science-workshops/red-green/build.mjs
node examples/processing-cells/verify-cells.mjs out/science-workshops/red-green/red.txt --warmup 25 --minutes 8 --exclusive-output --report out/science-workshops/red-green/red-native.json
node examples/processing-cells/verify-cells.mjs out/science-workshops/red-green/green.txt --warmup 12 --minutes 8 --exclusive-output --report out/science-workshops/red-green/green-native.json
```

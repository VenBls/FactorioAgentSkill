# 紧凑红瓶与绿瓶工场

普通品质组装机 II。北侧从左到右各接一条满载铁板、铜板红带，南侧收瓶，西侧接电。铁板是两种配方的限速原料。

| 工场 | 占地 | 面积较初版减少 | 东西／南北复制步距 | 理论额定 | 原生实测 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 红瓶 | 88 × 62 格 | 55.7% | 92／67 格 | 900 瓶/分钟 | 连续 8 分钟各 900 瓶 |
| 绿瓶 | 83 × 51 格 | 55.4% | 87／56 格 | 327.27 瓶/分钟 | 11 分钟平均 327.36 瓶/分钟 |

以外接矩形左上角为原点，x 向东、y 向南。两个蓝图的铁板口均在 `(2.5, 0.5)`，铜板口在 `(7.5, 0.5)`。红瓶输出口在 `(85.5, 61.5)`，电杆在 `(0.5, 9.5)`。绿瓶输出口在 `(80.5, 50.5)`，电杆在 `(0.5, 10.5)`。

组装机排成对，公用中间进料带。红瓶从两侧取铜板和厂内制造的齿轮。绿瓶在厂内制作基础传送带与机械臂，铜线、电路和机械臂之间使用直插。Factorio 2.1.25 太空时代从实际带口供料，预热 22 游戏分钟后收样，出料口只有对应的科研包。

同时向东、向南各复制一份并单独接足原料。三份红瓶均为 900 瓶/分钟。三份绿瓶在 11 分钟内平均为 327.64、327.64、327.00 瓶/分钟。两种蓝图的每份铁板口都实收 1,800 件/分钟。

```powershell
node examples/science-workshops/red-green/compact.mjs
node examples/processing-cells/verify-cells.mjs out/science-workshops-compact/red-green/red.txt --warmup 22 --minutes 8 --exclusive-output --report out/science-workshops-compact/red-green/red-native.json
node examples/processing-cells/verify-cells.mjs out/science-workshops-compact/red-green/green.txt --warmup 22 --minutes 11 --exclusive-output --report out/science-workshops-compact/red-green/green-native.json
```

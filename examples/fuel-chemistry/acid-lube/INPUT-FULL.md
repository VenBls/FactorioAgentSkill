# 满料硫酸与润滑油工场

五个普通品质生产单元在厂内并联，普通化工厂和炼油厂，无插件和信标。蓝图自由放置。横向增建后，每份接自己的入口、出口和电。坐标以蓝图左上角为原点，x 向东、y 向南。

## 满红带铁板硫酸

占地 **411 × 72 格**，横向复制步距 **415 格**。北侧一条铁板红带向五组各供料 6 铁板/秒，同时每组单独接原油和水。各组厂内制硫，不需要外供硫磺。满产时共取 **30 铁板、5,000 原油、5,250 水/秒**，交付 **1,500 硫酸/秒**。

| 接口 | 中心坐标 | 每处设计流量 |
| --- | --- | ---: |
| 北侧铁板红带 | (0.5, 0.5) | 30 件/秒 |
| 北侧水 | y = 0.5，x = 38.5、120.5、202.5、284.5、366.5 | 1,050 单位/秒 |
| 北侧原油 | y = 0.5，x = 82.5、164.5、246.5、328.5、410.5 | 1,000 单位/秒 |
| 西侧电杆 | (0.5, 7.5) | 接电 |
| 南侧硫酸 | (167.5, 71.5) 和 (331.5, 71.5) | 900 和 600 单位/秒 |

## 满流量原油润滑油

占地 **275 × 67 格**，横向复制步距 **279 格**。进一管 **1,200 原油/秒** 和一管 **600 水/秒**。重油做润滑油，轻油和石油气分别做固体燃料。额定交付 **300 润滑油/秒** 和 **87 固体燃料/秒**。五条固体燃料红带各收约 17.4 件/秒。保持润滑油及固体燃料同时取货，防止副产物积满后炼油停机。

| 接口 | 中心坐标 | 每处设计流量 |
| --- | --- | ---: |
| 北侧原油 | (0.5, 0.5) | 1,200 单位/秒 |
| 北侧水 | (2.5, 0.5) | 600 单位/秒 |
| 西侧电杆 | (0.5, 4.5) | 接电 |
| 南侧润滑油 | (241.5, 66.5) | 300 单位/秒 |
| 南侧固体燃料红带 | y = 66.5，x = 8.5、63.5、118.5、173.5、228.5 | 17.4 件/秒 |

## 原生实测

使用 Factorio 2.1.25 太空时代隔离场景，从各入口限速供料，持续从所有出口收货。

- 硫酸预热 12 游戏分钟、测量 6 分钟。单份和横向双联的每一份均实际接收 1,800 铁板/分钟，两条硫酸出口实收 54,000 和 36,000 单位/分钟。
- 润滑油单份预热 26 游戏分钟、测量 10 分钟。实际接收 72,000 原油/分钟，实收 17,986.09 润滑油/分钟和 5,216.40 固体燃料/分钟。换算每秒约 299.77 润滑油与 86.94 固体燃料。横向双联预热 24 分钟、测量 6 分钟，各份同样接收 72,000 原油/分钟，分别实收 17,981.03 润滑油/分钟和 5,214.83 固体燃料/分钟。

硫酸测试给每组提供最高 1,050 原油和 1,080 水/秒。润滑油测试提供 610 水/秒。表中流量为按配方计算的稳态设计值。

## 生成与复跑

```powershell
node examples/fuel-chemistry/acid-lube/build.mjs
node examples/fuel-chemistry/acid-lube/build-input-full.mjs
node examples/robot-rail-start/industries/verify.mjs acid --dir out/fuel-chemistry/input-full/acid-lube --game space-age --warmup 12 --minutes 6
node examples/robot-rail-start/industries/verify.mjs acid-east-west --dir out/fuel-chemistry/input-full/acid-lube --game space-age --warmup 12 --minutes 6
node examples/robot-rail-start/industries/verify.mjs lubricant --dir out/fuel-chemistry/input-full/acid-lube --game space-age --warmup 26 --minutes 10
node examples/robot-rail-start/industries/verify.mjs lubricant-east-west --dir out/fuel-chemistry/input-full/acid-lube --game space-age --warmup 24 --minutes 6
```

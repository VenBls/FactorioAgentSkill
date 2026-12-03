# 紧凑蓝瓶工场

占地 159 × 371 格，面积较初版减少 58.3%。东西、南北复制步距为 166、376 格。四组生产线共用北侧进料和南侧出料，普通组装机 II 排成两行，共用中间进料带。电路、内燃机和蓝瓶工段相邻，硫磺、塑料和基础炼油仍在每组内完成。

| 带口 | 蓝图坐标 | 设计耗量或交付，单位/分钟 |
| --- | --- | ---: |
| 北侧铁板 | (2.5, 0.5) | 1,680 |
| 北侧铜板 | (7.5, 0.5) | 1,800 |
| 北侧钢材 | (12.5, 0.5) | 240 |
| 北侧煤炭 | (17.5, 0.5) | 360 |
| 北侧原油 | (22.5, 0.5) | 20,000 |
| 北侧硫磺用水 | (26.5, 0.5) | 1,800 |
| 北侧电杆 | (28.5, 0.5) | |
| 南侧蓝瓶 | (160.5, 370.5) | 240 |

坐标使用蓝图内的坐标原点，所有物流口朝南。北侧原油进基础炼油厂，水只进硫磺化工厂。四条铜板支线每条限定 450 件/分钟，共接一条满红带。每次复制都独立接原料、接电和出料。

Factorio 2.1.25 太空时代原生测试，预热 24 游戏分钟后连续收集 8 分钟。蓝瓶出料口交付 1,920 瓶，平均 240 瓶/分钟。外部铜板口同期实收 14,400 件，平均 1,800 件/分钟。

向东、向南各复制一次并分别接上完整的进料和出料。三份在同样的测量窗口均交付 1,920 瓶。

```powershell
node examples/science-workshops/blue/compact.mjs
node examples/robot-rail-start/industries/verify.mjs --game space-age --dir out/science-workshops-compact/blue --warmup 24 --minutes 8 blue-science
node examples/robot-rail-start/industries/verify.mjs --game space-age --dir out/science-workshops-compact/blue --warmup 24 --minutes 8 blue-science blue-science-east-copy blue-science-south-copy
```

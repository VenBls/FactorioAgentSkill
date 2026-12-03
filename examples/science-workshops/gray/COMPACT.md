# 紧凑灰瓶工场

占地 91 × 54 格，共 4,914 格。相比上一版 146 × 56 格节省 39.9%。两排组装机分别生产手雷，两排组装机合成灰瓶，最后汇成一条东向成品带。使用普通组装机 II、红带和供电机械臂。东西／南北复制步距为 96／58 格，每份独立接料、出料和供电。

| 西侧从北到南 | 带口中心坐标 | 达到 360 瓶/分钟时用量 |
| --- | --- | ---: |
| 石砖 | (0.5, 1.5) | 1,800／分 |
| 钢材 | (0.5, 9.5) | 90／分 |
| 铜板 | (0.5, 10.5) | 180／分 |
| 铁板 | (0.5, 18.5) | 1,620／分 |
| 煤 | (0.5, 19.5) | 1,800／分 |

西侧电杆在 (0.5, 4.5)，东南侧灰瓶出料口在 (90.5, 53.5)。坐标以蓝图外接矩形左上角为原点。煤与石砖各用满一条红带。

Factorio 2.1.25 太空时代从五个实际带口各供一条满红带，机械臂容量科技为零。预热 30 个游戏分钟后，连续 6 分钟从单份成品带实收 2,160 瓶，东西和南北双联各份达到相同产量。将测量窗延长至 10 分钟，单份和双联每份均实收 3,599 瓶。单份引擎同期生产 3,602 瓶，厂内成品存量变化使出口计数相差 3 瓶。

```powershell
node examples/science-workshops/gray/compact.mjs
node examples/processing-cells/verify-cells.mjs out/science-workshops-compact/gray/gray.txt --report out/science-workshops-compact/gray/gray-native.json --exclusive-output --warmup 30 --minutes 6 --stock-item military-science-pack
```

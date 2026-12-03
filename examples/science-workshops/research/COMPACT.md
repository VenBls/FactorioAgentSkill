# 紧凑七瓶科研中心

占地 104 × 16 格，共 1,664 格。相比上一版 125 × 45 格节省 70.4%。保持 48 台普通实验室，两排各 24 台，共用中间两条科研包传送带。东西／南北复制步距为 109／20 格。

七条独立供料红带从西侧向东进入。以下坐标以蓝图外接矩形左上角为原点。

| 入口 | 带口中心坐标 |
| --- | --- |
| 红瓶 | (0.5, 0.5) |
| 绿瓶 | (0.5, 2.5) |
| 灰瓶 | (0.5, 4.5) |
| 蓝瓶 | (0.5, 6.5) |
| 紫瓶 | (0.5, 8.5) |
| 黄瓶 | (0.5, 10.5) |
| 白瓶 | (0.5, 12.5) |
| 电杆 | (0.5, 14.5) |

在 Factorio 2.1.25 太空时代用原生科技 `follower-robot-count-5`，实验室速度加成为 0，预热 4 个游戏分钟，再连续测量 6 分钟。共完成 576 研究单位，每种科研包均消耗 576 瓶，合每种 96 瓶/分钟。

```powershell
node examples/science-workshops/research/compact.mjs
node examples/science-workshops/research/verify.mjs out/science-workshops-compact/research
```

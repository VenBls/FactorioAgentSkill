# 灰瓶工场

组装机 II、普通品质红带和机械臂。每份占地 146 × 56 格，东西复制步距 151 格，南北复制步距 61 格。每份分别接输入、成品和电源。

## 原料与产量

每种基础原料按一条满红带供料。工作目标为每分钟 360 瓶，煤和石砖各用满一条红带。基础弹匣加工为穿甲弹匣，煤和铁板加工为手雷，石砖加工为墙壁，三路汇合组装灰瓶。

| 方向 | 接口 | 蓝图局部坐标 | 每分钟用量 |
| --- | --- | --- | ---: |
| 西侧输入 | 铁板 | (0.5, 1.5) | 1,620 |
| 西侧输入 | 煤 | (0.5, 13.5) | 1,800 |
| 西侧输入 | 钢材 | (0.5, 24.5) | 90 |
| 西侧输入 | 铜板 | (0.5, 25.5) | 180 |
| 西侧输入 | 石砖 | (0.5, 37.5) | 1,800 |
| 东侧输出 | 灰瓶 | (145.5, 56.5) | 360 |
| 西侧接电 | 中型电杆 | (1.5, 4.5) | — |

蓝图的西侧最上方是铁板入料。灰瓶配方每批产出 2 瓶，共消耗 9 铁板、10 煤、10 石砖、1 铜板和 0.5 钢材。石砖直接接纯精炼模块的石砖成品带。

## 原生实测

Factorio 2.1.25 太空时代隔离场景，原料五个入口各按每分钟 1,800 件供料，机械臂容量科技为零。预热 30 游戏分钟后测量 10 分钟，单份实际交付 3,604 瓶，机器和带上的库存结转造成短时起伏。引擎记录煤耗 18,000 件、石砖消耗 17,995 件及灰瓶产量 3,602 件。东西、南北双联同条件每份都交付 3,604 瓶，成品口均只检测到灰瓶。

## 生成和复测

```powershell
node examples/science-workshops/gray/build.mjs
node examples/processing-cells/verify-cells.mjs out/science-workshops/gray/gray.txt --report out/science-workshops/gray/gray-native.json --exclusive-output --warmup 30 --minutes 10 --stock-item coal --stock-item stone-brick --stock-item grenade --stock-item stone-wall --stock-item military-science-pack
```

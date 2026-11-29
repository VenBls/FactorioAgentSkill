# 异星工场 40 MW 核电单元

一座反应堆、四台热交换器和七台汽轮机，占用 22×21 格。每份的反应堆、进水、燃料输送和乏燃料出口独立布置。向东或向西复制 30 格，向南或向北复制 29 格，两轴都留有 8 格的通道。向共用电网接入每份的中电杆。

[三页蓝图册](./nuclear-book.txt)含[单座 40 MW](./40MW-nuclear.txt)、[东西双联 80 MW](./nuclear-wide.txt)及[南北双联 80 MW](./nuclear-tall.txt)。两张双联图的机组接入同一个电网。东西双联占用 52×21 格，南北双联占用 22×50 格。每座仍分别接入供水、燃料和乏燃料出带。

| 接口 | 相对实体中心 | 接入方式 |
| --- | --- | --- |
| 水 | `(0.5,12.5)` | 从西侧接普通管道，满载约 412.37 水/秒 |
| 核燃料棒 | `(0.5,17.5)` | 西侧红带向东进料，平均每 200 秒消耗一棒 |
| 乏燃料棒 | `(0.5,19.5)` | 西侧红带向西出料，接回收工场或有余量的缓冲箱 |
| 接电 | `(0.5,13.5)` | 接到原有电网，并为开机用的两只机械臂供电 |

也可手动放入首棒来启动未接电的电站。要让反应堆连续运行，保持供水和乏燃料出口畅通。一个标准岸边泵额定 1200 水/秒，可支持两座同样的电站满载。三座合计约 1237.11 水/秒，需要增加独立取水量，并核对管段和接泵的实际输送能力。

```powershell
node examples/robot-rail-start/commission/nuclear/build.mjs
node examples/robot-rail-start/commission/nuclear/verify.mjs
node examples/robot-rail-start/commission/nuclear/verify.mjs --variant wide
node examples/robot-rail-start/commission/nuclear/verify.mjs --variant tall
```

默认导出到 `out/robot-rail-start/commission-test/nuclear/`。在 Factorio 2.1.25 Space Age 中，同一蓝图摆成 2×2，每座稳定输出 40 MW。预热 9 个游戏分钟后计量 10 分钟，每座从指定红带口取到 3 根乏燃料棒。两张双联蓝图各有一个电网，分别实测 80 MW，并从两个出口共回收 6 根乏燃料棒。测试电源只在开机前 10 秒为机械臂供电，随后用负载测量产电。供水接到每座指定的管口。 [单座报告](./nuclear-throughput.json) · [东西双联报告](./nuclear-wide-throughput.json) · [南北双联报告](./nuclear-tall-throughput.json)

实地接入时，可按岸线选取水泵并检查旱地、电杆和铁路接驳。城市存档的已选岸线和原有电网节点经过独立的原生只读检查。 [岸线报告](./nuclear-shore-native.json)

园区蓝图用选址区域的地形快照重建。从仓库根目录运行下列命令可复现园区布局及接口坐标。 [园区蓝图](campus.txt) · [地形快照](campus-terrain.json)

```powershell
node examples/robot-rail-start/commission/nuclear/prepare-campus.mjs examples/robot-rail-start/commission/nuclear/campus-terrain.json out/campus
```

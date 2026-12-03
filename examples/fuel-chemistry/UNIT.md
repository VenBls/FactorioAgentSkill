# 燃料与化工独立子单元

每张蓝图取自上一版阵列中的一份重复单元，沿用原始设备、配方、管带和接线。所有单元可自由放置且独立接料、取货和接电。按下表的原料份额自行复制，步距为独立单元并排时的参考值。

| 单元 | 原阵列份数 | 占地 | 东西步距 | 每份配料/秒 | 实测产出/秒 |
| --- | ---: | ---: | ---: | --- | --- |
| [火箭燃料](../../out/fuel-chemistry/unit/rocket/rocket-fuel.txt) | 4 | 51 × 62 | 建议 55 格 | 原油 300、水 206.25 | 火箭燃料约 2.49 |
| [固体燃料](../../out/fuel-chemistry/unit/solid/solid-fuel.txt) | 4 | 59 × 50 | 63 格 | 原油 300、水 206.25 | 固体燃料约 27.36 |
| [硫酸](../../out/fuel-chemistry/unit/acid-lube/acid.txt) | 5 | 58 × 80 | 62 格 | 原油 1,000、水 1,050、铁板 6 | 硫酸 300 |
| [润滑油](../../out/fuel-chemistry/unit/acid-lube/lubricant.txt) | 5 | 55 × 51 | 59 格 | 原油 240、水 120 | 润滑油约 60、副产固体燃料约 17.4 |
| [炸药](../../out/fuel-chemistry/unit/explosives/explosives.txt) | 2 | 62 × 85 | 66 格 | 原油约 230.77、水约 680.77、煤 15 | 炸药 30，红带两侧各 15 |

## 火箭燃料接口

左上角为相对坐标原点。西侧水口 `(0.5, 13.5)`、原油口 `(0.5, 15.5)`，东侧成品口 `(50.5, 53.5)`，电杆 `(1.5, 0.5)`。安装蓝图请求的 108 个普通品质速度插件 3。对照上一版阵列，四份内各有 925 个相同实体和 48 条相同内部连线。

## 其他接口和原生实测

- 火箭燃料和固体燃料单独以原油 300/s 供料，水入口按 215/s 提供余量。预热 12 游戏分钟，计量 6 分钟，分别交付 149.5 和 1,641.5 件/分钟。 [火箭燃料报告](../../out/fuel-chemistry/unit/rocket/industry-throughput-space-age-rocket-fuel.json) · [固体燃料报告](../../out/fuel-chemistry/unit/solid/industry-throughput-space-age-solid-fuel.json)
- [固体燃料接料坐标与原单元实测](solid/README.md)
- [硫酸、润滑油接料坐标与原单元实测](acid-lube/README.md)
- [炸药接料坐标与原单元实测](explosives/README.md)

[五种独立子单元蓝图书](../../out/fuel-chemistry/unit/fuel-chemistry-book.txt)

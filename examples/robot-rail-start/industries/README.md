# 铁路城市的专精生产单元

`createIndustry(name, options)` 输出蓝图实体、电线、接口、边界和额定产量。`position` 是实体中心，按包含最小值、排除最大值的格网边界移动整套 `entities`、`ports` 和 `terrain`。`direction` 是物料的流向，沿用 Factorio 的北 `0`、东 `4`、南 `8`、西 `12`。`rate` 以每游戏分钟计。矿井的原油产出取决于地图上的油井，缺少勘测数据时为 `null`。

```powershell
node examples/robot-rail-start/industries/build.mjs
node examples/robot-rail-start/industries/verify.mjs --game space-age --warmup 24 --minutes 8
node examples/robot-rail-start/industries/build.mjs
```

产物写入 `out/robot-rail-start/industries/`，包括蓝图册、各模块交换字符串、复制指南、`interfaces.json` 和原生抽样结果。试验完成后再运行 `build`，生成的指南会写入与当前蓝图校验值匹配的实测出带数据。测试支持选定模块名，也支持 `--game base`。红板厂的长输入带需要预热填实。

每页的东西、南北复制步距、接口接入边、带宽与自然资源要求见生成的 `out/robot-rail-start/industries/README.md`。构建器按步距为每页摆成独立的静态 3×3 网格，检查蓝图实体、接口前方空格和外置电杆候选点互不占用。`interfaces.json` 记录可直接用于工具放置的相对坐标和验证覆盖范围。

生成 `createIndustry` 的工艺参数时，整数机器数等配置可影响本体范围、带口和额定产量。矿场 `terrain` 记录钻机位置，水泵记录岸线与取水侧，抽油站记录井位锚点。蒸汽的 `startup` 记录首次开机可预装的煤。整图接车、公共供电和管带主干共用的产量需按实际场地另行核算。

# 按原矿与地形布置的取料站

用 Factorio 原生引擎从未施工的地星取样，逐格区分陆地和水，记录悬崖实际占地、原矿坐标和可放置的取水点。本案例沿用种子 `2662405899`。指定现有存档时，工具在副本上只读勘测。

先以原矿储量、短集料线和干燥区间筛选站场，再按车辆行驶方向接入干线。每个集料站提供独立库存和 1+4 分厢装车。铀矿增加硫酸卸货与独立管线。原油在井边合流，水泵按原生岸线落位。生成器检查站台和弯轨覆盖的实际规划格，高压输电由主线接入附近站台电杆。

```powershell
$sites = 'examples/robot-rail-start/terrain-start/sites'
$out = 'out/robot-rail-start/terrain-start'
node "$sites/survey.mjs" --output "$out/nauvis-terrain.json"
node "$sites/build-sites.mjs" "$out/nauvis-terrain.json" --output "$out/site-choices"
node "$sites/build-sites.mjs" "$out/nauvis-terrain.json" --choices "$out/site-choices/candidates.json" --selection "$sites/example-selection.json" --output "$out/sites"
```

选择文件含 `sites` 数组，每项填写 `material`、`id` 与从零起算的 `option`。明确站场方向时可填写 `origin` 和 `turns`，依次为东、南、西、北。可传入 `reservations` 保留厂区。构建结果包括每个站的蓝图和 `source-plan.json`，记录接轨点、供电点、逐厢缓冲、预计产量和设备坐标。每个模块的蓝图已包含站场支线。

实测时安装对应蓝图，先启用铀矿开采。需要移除树石时，`sourceClearance` 只生成矿机和抽油机的占地矩形，其他实体由原生放置检查。独立试验使用本地供电源和装有硫酸的测试列车，读取每节实际车厢收到的自然产物。全网列车运行和共用电网另在成品存档中验证。

示例的六类资源均实测装入四节车厢。运行 10 游戏分钟，实得铁矿 8,000、铜矿 7,525、煤炭 7,982、石矿 8,000、铀矿 4,267、原油约 58,101 单位。铀矿硫酸入料站卸下 40,000 单位。每厢装料值和结束时尚有矿可采的设备数见[原生试验记录](example-native-source-load.json)。

```powershell
node "$sites/verify-sources.mjs" Probe.zip "$out/sites/source-plan.json" --output "$out/sites/native-source-load.json"
```

# 机器人铁路开局

已有自动列车、随身物流、就近矿场和核电回收线的成品见 [可玩的中期开局](commission/中期开局.md)。最初的 [四轨铁路开局](commission/README.md) 也可单独加载。

这是一个新地星 Freeplay 开局。使用 Factorio 2.1.25 太空时代、默认资源生成和和平模式。地形从旧档的种子重新生成，旧档提供站场布局参考。施工时对轨道和厂区占用的水面填海，并清除了与实体冲突的悬崖、虫巢和蠕虫炮塔。

运行本页的生成命令后，可在游戏的「加载游戏」里选择 `RobotRailStart`。生成的独立存档位于 `out/robot-rail-start/RobotRailStart.zip`。

## 进入后的操作

- 出生点在超市。地图标记「传说机械装甲与建设机器人」指向装备箱，箱内是按原配装填满 255 格的传说机械装甲和 248 台传说建设机器人。
- 超市成品从被动供货箱拿取。集中常量运算器的物品信号按组设置，`1` 补一组，`2` 补两组，`0` 停止补货。取走后由机器人自动补产。开局已准备基础成品、站内原料缓冲和物流机器人。
- 车站按 `物料|输出`、`工厂|物料|输入` 命名，例如 `铁板|输出` 与 `超市|铁板|输入`。每站按一台机车、四节货车厢或液罐车厢布置，并带缓冲和一列候车区。开局的机车和车厢由你选择配置与调度。

## 物料和科技

太空时代的请求箱依赖「物流系统」，开局研究了它和实际前置，玩家出生在新地星。超市包含当阶段可用的建厂设施及物流和建设机器人。原料通过铁路卸货缓冲到达超市，木材从独立装车站补给。旧档中的油品按原型命名为原油、重油、轻油和石油气。核电设备可领取，核燃料周期留待后续扩建。

专精模块的独立额定值按当前带型和工艺计算。绿板每分钟 1,200，红板 900，蓝板 90，铁板和铜板各 1,800，钢材 360，石砖 900，塑料 1,800。蒸汽模块额定 36 MW，通过天然岸边取水，煤炭有站内初始库存。线路同时满载时的可供量由上游、列车、油井实际产量和电力共同决定。

[超市蓝图及取货说明](mall/README.md) · [本地专精蓝图库](http://127.0.0.1:8787/?revision=ca8a2ea31b348e1e3325f6e7ea90e950ef468d6f4cb9cb128236897f552b3719) · [超市网页预览](http://127.0.0.1:8787/?revision=49bac60c042f1b4331d632a537e92edb202bb880a14b4f0219cdedb329e49b65)

## 原生验收

- 存档原生重开并逐一核对 37,083 个实体。65 个四车厢站点通过 4,160 条有向寻路，44 条料带和 28 条管线的两端均通过连通检查。持久存档的列车数量为 0。重新生成时，报告写入 `out/robot-rail-start/world/build-audit.json`。
- 独立场景的实车装卸验证覆盖一列四节货厢和一列四节液罐车厢，逐节读取装入与卸出物料。 [逐车厢报告](reference/rail-transfer.json)
- 超市是唯一的物流网络，配有六座指令平台、360 台普通物流机器人和 72 台普通建设机器人。重开时可领取 94 种成品。混凝土同时供给其他配方，开机一分钟抽检时它正在补货。超市蓝图也做了空箱启动和补货调额验证。 [超市运行报告](mall/M02-native-operation.json)
- 开机一分钟时，两个自然取水口都在供水，电网原生读数为 36 MW。 [专精模块实测和双向复制](industries/README.md)

## 重新生成

以 `reference/survey.lua` 导出的同种子地形调查为输入。在仓库根目录构建装配图和游戏可读档。生成的站台、车站与每个厂的接口可在 `out/robot-rail-start/world/site-manifest.json` 对照。

```powershell
node examples/robot-rail-start/reference/survey.mjs
node examples/robot-rail-start/build.mjs --survey out/robot-rail-start/survey/script-output/nauvis-survey.json
node examples/robot-rail-start/stage-native.mjs
node examples/robot-rail-start/native/build-save.mjs out/robot-rail-start/world/fixture-native.json --output out/robot-rail-start/RobotRailStart.zip --report out/robot-rail-start/world/build-audit.json --timeout 420
```

原生构建在隔离目录中运行，放置后恢复标准 Freeplay 脚本，再在一份独立副本重开核验。

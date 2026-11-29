# 四轨档的自然矿点扩建

从开局档实际调查的未开发矿床定位矿机和站台。矿区之间使用原有四轨路网，两个新站场均从最近外侧同向主轨分出和并回。矿区保留天然矿量，只在计划碰撞处处理阻挡施工的树石。蓝图位置与矿点调查共用同一存档坐标。

| 扩建 | 游戏站名 | 矿机 | 集料带 | 上游接口 |
| --- | --- | ---: | ---: | --- |
| 东部石矿 | `石矿\|输出` | 48 | 35 格 | 现有电网，沿用 `石矿\|输入` 的派车线路 |
| 东北铀矿 | `铀矿\|输出`、`铀矿\|硫酸\|输入` | 28 | 38 格 | 架 19 根远程输电塔接东部石矿的新增供电线，硫酸经液罐列车从 `硫酸\|输出` 运入 |

装卸车位均使用 1 台机车加 4 节对应货厢。在每个站场内部为等车保留 36 格净长，单站车限为 2。石矿装车采用 24 个钢箱，铀矿分别设 24 个矿石装车钢箱和 4 个独立硫酸缓冲罐。铀矿硫酸从卸车端走 37 格管路进入矿机阵列，支持电矿机侧口直连。

两个蓝图都按当前主线交点设计。放置时需要对准 `mine.json` 的 `blueprintOrigin`，从 `attachment.mainline` 核对新弯轨两端的原有主轨，并按 `powerConnection` 接一条现存电网跨边界的铜线。铀矿的接电锚点由石矿施工先建成。站场的装卸、缓冲和矿机到站的内部线路随蓝图交付。

- 石矿 [蓝图](stone/mine.txt) · [接口和坐标](stone/mine.json)
- 铀矿 [蓝图](uranium/mine.txt) · [接口和坐标](uranium/mine.json)

从仓库根目录运行以下命令重建同一现场的蓝图。

```powershell
$mineRoot = 'examples/robot-rail-start/commission/mines'
node "$mineRoot/prepare-mine.mjs" "$mineRoot/stone/survey.json" --terrain "$mineRoot/stone/terrain.json" --output "$mineRoot/stone" --label '石矿|输出'
node "$mineRoot/prepare-mine.mjs" "$mineRoot/uranium/survey.json" --id 'uranium-ore-1524_-397' --terrain "$mineRoot/uranium/terrain.json" --output "$mineRoot/uranium" --label '铀矿|输出'
```

换存档时重新调查目标矿格、其他矿种、地表阻挡和四轨接驳坐标，优先选保持短集料带的放置。储运容量和配方额定参数记录于清单，游戏运行中的产量还受矿床消耗、研究、电力、装卸及派车调度影响。铀矿的 28 台矿机阵列在 Factorio 2.1.25 隔离场景下有外部供电、连续硫酸供应且无生产力加成，预热 1 分钟后连续 2 分钟交付 840 个铀矿。[原生阵列实测](uranium/wet-drill-native.json)

# 设计接口

## 输入从哪里来

先将玩家意图记录为目标物料和每分钟数量、可用进料、水电、版本、星球和模组、每站的编组、建设范围和锁定的铁路接口。配方数据取自目标版本的游戏或已核对的数据源。站场可以按车站和车厢约定交付，具体全网调度按本次范围处理。

设计工具接受 JSON 结构。Codex 决定设备、位置和已有组件，计算器核算结果并编出游戏导入字符串。自动排布的范围由模板或生成器决定。蓝图库展示远程渲染的缩略图，详细格网供检查连接和布局。

## 调用方式

```powershell
npm start
Invoke-RestMethod -Uri 'http://127.0.0.1:8787/api/v1/designs' -Method Post -ContentType 'application/json' -InFile 'examples/compact-assembly.json'
```

HTTP 错误包含 `error.code` 和 `error.message`。POST 接收 UTF-8 JSON 对象，单请求上限 4 MiB。默认只在本机 `127.0.0.1` 监听。访问 [OpenAPI JSON](../api/openapi.json) 查看字段及类型，运行时可读 `GET /openapi.json`。

| HTTP 接口 | 功能 |
| --- | --- |
| `GET /api/v1/examples` | 获取示例及相对路径 |
| `POST /api/v1/designs` | 接收设计规格，返回 `document`、`blueprint`、`inspection` 及请求中的量化报告 |
| `POST /api/v1/production/analyze` | 接收配方工序和目标或显式工序速率，返回产量和物料收支 |
| `POST /api/v1/logistics/analyze` | 接收站场、逐车厢物料分配与库存配置 |
| `POST /api/v1/blueprints/encode` | 接收 `{ "document": ... }`，返回 `{ "blueprint": ... }` |
| `POST /api/v1/blueprints/decode` | 接收 `{ "blueprint": ... }`，返回原生 JSON |
| `POST /api/v1/blueprints/inspect` | 接收 `{ "blueprint": ... }`，返回原生 JSON 和实体、车站、地砖、配方等概览 |
| `GET /api/v1/library?q=查询词&key=模块键` | 查询蓝图修订，两参数均可省略 |
| `POST /api/v1/library` | 从蓝图字符串及模板资料创建修订 |
| `GET /api/v1/library/{id}` | 获取一项修订以及可导入字符串 |
| `PATCH /api/v1/library/{id}` | 从指定修订更新资料或蓝图，保留其历史 |
| `DELETE /api/v1/library/{id}` | 删除指定修订 |
| `POST /api/v1/library/{id}/thumbnail` | 通过配置的 FBSR 接口生成并保存该修订的 PNG |
| `GET /api/v1/library/{id}/thumbnail` | 返回与该蓝图哈希配对的 PNG |
| `POST /api/v1/prototypes/lookup` | 查询 Factorio 原型的简体中文名称和本地图标 URL |
| `POST /api/v1/blueprints/validate` | 使用部署者选定的官方 Headless 服务端核验单页 |
| `GET /api/v1/health` | 检查验证与渲染接口是否配置 |

CLI 支持相同本地计算。用 `-` 读取标准输入，`--output` 保存结果；`design --exchange` 输出可导入字符串。Node 调用者可从 `lib/index.mjs` 导入 `designBlueprint`、`analyzeProduction`、`analyzeLogistics`、蓝图编解码/检查函数和 `createBlueprintLibrary`。

## 设计规格

- `entities`、`tiles`、`wires`、`schedules` 和 `stock_connections` 采用 Factorio 2.x 蓝图字段。实体至少给出 `name` 和格网中心 `position`。实体编号可显式设置，组件合成时会重排编号、更新导线及相关车辆和时刻表引用。原生实体字段可用于配方、站名、限额和请求箱设置。
- `blocks` 可引用单张蓝图，例如 `{ "id": "station", "source": "...exchange string...", "offset": { "x": 0, "y": 100 } }`。偏移量用整格，以保留半格对齐。跨组件接线用 `links` 的 `from`、`to`，每端给出 `block`、原组件 `entity` 编号和 `connector`。根布局可省略 `block`。旋转、镜像、轨道网格对齐和设备覆盖需要按目标模块核实。
- `metadata` 用于整张蓝图的附加字段，如 `snap-to-grid`。`version` 默认对应 Factorio 2.1.25，组件的版本更高时会提高推断版本。适用旧版时应传入目标版本，并运行对应版本的引擎验证。
- `production` 可计算机器数和物料收支。`logistics` 可检查车站合同，并从输出蓝图核对计划站名是否存在。静态检查主要覆盖结构和引用。碰撞、铁路细部连接、物流与水电需要引擎验证。 [示例设计](../examples/compact-assembly.json) · [原生接线结构](https://lua-api.factorio.com/latest/concepts/BlueprintWire.html)

## 产量与物料

每道工序包含 `recipe`、单次配方时间 `seconds`、设备速度 `speed`、每次消耗 `ingredients` 与每次产出 `products`。可以指定 `count`。在设计请求中，若指定 `machine` 而省略 `count`，会按输出蓝图里该原型加配方的组合计数。熔炉等运行时根据原料决定配方的设备，可以显式指定数量。

`targets` 用每游戏分钟的物料数量表示。只有单一生产工序供给的无环配方链可以自动推算。将允许外购且不在模块内生产的物料填到 `external`。对有环、同一物料有多种供给方式或需特定混合比例的方案，给全部工序设置 `runsPerMinute` 来核算平衡。结果给出 `feasible`、缺口、设备负载、进口和副产物。没有内部生产工序的原料会出现在 `imports`，核对它们是否包含在玩家允许的站口中。期望副产率、插件、品质和信标需用所选版本的有效参数显式建模。

R12 示例以每分钟 12 个物流机器人和石油气直供计算。若希望只用轻油裂解，将 `petroleum-gas` 从示例的 `external` 删去，再检查轻油和水的输入。报告是配方与容量的理论值。游戏实测应记录供料、电、水、科技、预热和采样时间，并以成品仓或出站车厢的增量为准。 [R12 计算规格](../examples/r12-production.json) · [官方配方 API](https://lua-api.factorio.com/latest/classes/LuaRecipe.html)

## 车站、候车和独立仓储

在 `logistics` 中定义 `module` 及各站的固定 `sequence`。新站以 `模块-两位编号 用途｜物料或股道` 生成中文名，既有站名可用 `name` 保留。入料和出料的编组各自配置，逐节填写车厢类型、容量和物料分区。货厢用格数与堆叠大小，液罐按单一流体的数量。分配的车厢容量和实际送货批量可分别指定。

队列站用 `serves` 指向工作站编号，报告会按所有服务编组计算最大车数和所需股道长度。股道长度来自该设计的测量或约定，单位为格。按各物料的处理速率、出入料批量和留存分钟数计算可接受送货时的库存上界、可出车的库存下界、独立仓储容量和续产时间。站场报告中的缺口、蓝图站名匹配情况和 stock 阈值均可供 agent 使用，泵和机械臂与指定车厢对位另用游戏验证。 [不同编组示例](../examples/rail-logistics.json)

## 蓝图库

同一个 `key` 可保存多个修订。`key` 为小写英文字母、数字和连字符，标题和标签可用中文。每项记录有 `id`、交换字符串的 `blueprintSha256`、写入时间和分类。相同键、蓝图及元信息重复提交得到同一修订。编辑产生新修订，删除以单个修订为单位。支持单张蓝图或蓝图书。备份整个 `out/library` 或 `FACTORIO_LIBRARY_DIR`，包含图像缓存。

| 字段 | 填写方式 |
| --- | --- |
| `designReasoning` | 说明选择该工艺、排布、带宽和扩建方式的依据 |
| `notes` | 写接口、依赖、进出料、使用或部署限制及实测摘要 |
| `sourcePath` | 生成脚本或规格的仓库相对路径，便于追溯设计 |
| `materials` | 明确记录建筑、地砖和插件。自动统计的来源标为 `blueprint-counts`，有原型映射或实扣清单时可提供复核过的 `materials` |
| `dimensions` | 长宽格数。精确占地可由设计者提供，自动坐标范围会注明来源 |
| `thumbnail` | 由渲染接口生成。保存 PNG 并按蓝图哈希关联，改图后生成对应新图片 |
| `flows` | 单份单元的额定流量。`inputs` 和 `outputs` 各是 `{ name, kind, perMinute, label? }` 列表。`kind` 为 `item`、`fluid` 或产出侧的 `research`、`power`。电量填 MJ/游戏分钟，网页换算为 MW。输入可另填 `supplyPerMinute`（配给），产出可另填 `measuredPerMinute`（实测）；实测条件写在 `notes` |

记录的 `completeness` 显示正式模板还缺哪些材料。旧修订仍可查阅和复制，补填思路与备注时可对应源文件和证据。AI 设计交付时保留脚本、设计说明和修订 ID。

```powershell
node cli.mjs library add r12 examples/r12/robot-district-book.txt --label 'R12 蓝图书' --tag 铁路 --source-path examples/rebuild-r12.mjs --design-reasoning '铁路接驳和生产区模块分别维护' --notes '使用前核对站名、接轨和原料供给'
node cli.mjs library list --key r12
$revisionId = (node cli.mjs library list --key r12 | ConvertFrom-Json)[0].id
node cli.mjs library get $revisionId --exchange --output out/revision.txt
```

内置 R12 例子的调试数据和原生验证按文件哈希关联。历史原生报告计算输入文件的完整字节哈希；蓝图库计算去掉首尾空白后的交换字符串哈希。写入输出文件时，CLI 附加换行符。

## 用服务端验证和生成缩略图

在工作台选一张单页，选择原版或太空时代并点击服务器验证。AI 可以直接提交最终交换字符串。

```powershell
$validation = @{ blueprint = (Get-Content out/assembly.txt -Raw); game = 'space-age' } | ConvertTo-Json
Invoke-RestMethod 'http://127.0.0.1:8787/api/v1/blueprints/validate' -Method Post -ContentType 'application/json' -Body $validation
```

服务端用官方 Linux Headless 的一次性配置、模组和场景，返回 `pass`、`execution: "server-headless"`、`engineVersion`、`blueprintSha256` 和建造读回。蓝图兼容性失败的验收报告也可返回 `pass: false`。服务未配置、不可达和超时按 HTTP 错误报告。专用原型、地形、吞吐、列车调度和特定星球规则需在匹配的服务端场景实测。 [下载和部署](../README.md#下载-factorio-服务端)

生成缩略图时，工作台发送蓝图库中该修订的字符串到部署者配置的 HTTP 渲染接口，并按蓝图哈希保存 PNG。图片由渲染器绘制，服务器验收结果单独记录。 [缩略图部署和限制](thumbnails.md)

图标和材料译名从 `FACTORIO_GAME_DATA` 指向的正版客户端 `data` 目录读取；可用 `FACTORIO_PROTOTYPE_DUMP` 指定同版本的 `data-raw-dump.json` 查找原型资源的别名与路径。网站只提供图标查询和图片读取，素材留在本机安装中。Windows 启动脚本会识别本机现有的客户端与原型导出。

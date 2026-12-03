# Factorio Agent

Factorio Agent 是《异星工厂》的蓝图库和 AI 设计工作台。玩家决定目标、接口和扩产方式。AI 维护设计源码和蓝图修订，调用 Factorio 服务端验证，再把可导入字符串、占地、用料、设计思路、说明和缩略图整理到网站。

仓库维护源码、设计文档、示例和网站。Factorio 服务端由部署者从 Wube 官方下载。运行时、活动存档、凭据、渲染素材和本地蓝图库数据放在部署环境中。

## 启动蓝图库

需要 Node.js 22 或以上，无 npm 运行依赖。

在本机 Windows 双击桌面的「Factorio 蓝图库」，或运行启动脚本：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File E:\FactorioAgent\Start-BlueprintLibrary.ps1
```

脚本打开默认浏览器，重复启动时复用已运行的网站。它默认用 `192.168.5.110` 上的实验服验证蓝图，并启动本机已准备好的 FBSR 渲染服务（`out/thumbnail-smoke`）。已有的 `FACTORIO_VALIDATION_*` 和 `FACTORIO_THUMBNAIL_URL` 配置优先。启动日志在 `out/website`；加 `-NoBrowser` 可只启动服务。

其他环境也可手动启动：

```powershell
Set-Location E:\FactorioAgent
npm start
```

打开 [蓝图库](http://127.0.0.1:8787/)。首页可按名称、说明、标签和类型检索，点击卡片上的标签可立即筛选。每张卡片可直接复制游戏导入字符串，点击封面或「详情」可查看说明、用料、布局、生成封面和验证。默认按蓝图编号展示最新修订；勾选「包含历史修订」可查看旧版。每份正式模板填写设计思路、设计说明、占地和耗材，并为当前蓝图生成封面。蓝图书用活动页生成封面，服务器验证时选择单页。

CLI 和网站共用 `out/library`。使用 `FACTORIO_LIBRARY_DIR` 可把库移到备份目录。生成脚本、规格和设计说明应留在仓库，并把对应路径记录到该修订。 [接口与资料字段](docs/designer.md) · [玩家设计原则](web/design-principles.html)

## 下载 Factorio 服务端

Wube 提供免费的 **Linux Headless** 专用服务器包，包含太空时代，无需购买客户端或启动 Steam 即可下载并运行这一服务端。玩家客户端、公开服务器列表及其账号验证按游戏的规则另行配置。工作台使用 Factorio 2.1.24 引入的隔离场景测试命令。需要匹配已有存档和模组时使用对应固定版本。

- [Wube 官方下载页](https://factorio.com/download-headless)
- [Linux x64 当前稳定版](https://factorio.com/get-download/stable/headless/linux64)
- [Linux x64 2.1.25 固定版](https://factorio.com/get-download/2.1.25/headless/linux64)
- [官方发行包校验和](https://factorio.com/download/sha256sums/)
- [Wube 服务端 FAQ](https://factorio.com/support/faq)

### 本机网页连接现有实验服

本环境的实验服地址是 `192.168.5.110`，此前部署为 Windows 主机上的 Linux Docker 容器，容器名为 `factorio-codex-lab`。本机网页用 SSH 让容器里的官方 Headless 运行隔离场景。SSH 用户须已配置密钥登录和受信任的主机指纹，并能在远程执行 `docker exec`。

```powershell
ssh -o BatchMode=yes venblsserver@192.168.5.110 'docker exec factorio-codex-lab /runtime/bin/x64/factorio --version'
$env:FACTORIO_VALIDATION_SSH = 'venblsserver@192.168.5.110'
$env:FACTORIO_VALIDATION_CONTAINER = 'factorio-codex-lab'
$env:FACTORIO_VALIDATION_RUNTIME = '/runtime'
$env:FACTORIO_VALIDATION_TIMEOUT_SECONDS = '90'
npm start
```

换一台可用服务端时填写自己的 SSH 账号与容器名。如果远程主机直接运行 Linux Headless，设置 `FACTORIO_VALIDATION_RUNTIME` 为解包目录并省略容器名。验证场景默认限时 30 秒，服务器冷启动较慢时可将 `FACTORIO_VALIDATION_TIMEOUT_SECONDS` 设为 5–180 秒内的整数。多人游戏连接和正式存档施工，按 [内网拓扑](docs/architecture.md) 与 [世界操作](docs/world.md) 执行。

### 自行部署 Linux 或 Docker

Linux x64 直接部署的最小步骤如下。可以把 `stable` 换成所需版本。服务端用于验收时会按请求自行启动隔离进程。

```bash
mkdir -p "$HOME/factorio-headless"
curl -fL https://factorio.com/get-download/stable/headless/linux64 -o /tmp/factorio-headless.tar.xz
tar -xJf /tmp/factorio-headless.tar.xz --strip-components=1 -C "$HOME/factorio-headless"
"$HOME/factorio-headless/bin/x64/factorio" --version
unset FACTORIO_VALIDATION_SSH FACTORIO_VALIDATION_CONTAINER
export FACTORIO_VALIDATION_RUNTIME="$HOME/factorio-headless"
npm start
```

Windows 或 Linux 也可通过 Docker 跑 Linux Headless。以下是在 Windows 上把官方 2.1.25 包解到用户数据目录，并以只读方式挂载的示例。

```powershell
$runtime = Join-Path $env:LOCALAPPDATA 'FactorioAgent\headless-2.1.25'
New-Item -ItemType Directory -Force $runtime | Out-Null
$archive = Join-Path $env:TEMP 'factorio-headless-2.1.25.tar.xz'
curl.exe -fL https://factorio.com/get-download/2.1.25/headless/linux64 -o $archive
tar.exe -xJf $archive --strip-components 1 -C $runtime
docker run --detach --name factorio-validation --mount "type=bind,source=$runtime,target=/runtime,readonly" debian:bookworm-slim sleep infinity
docker exec factorio-validation /runtime/bin/x64/factorio --version
Remove-Item Env:FACTORIO_VALIDATION_SSH -ErrorAction SilentlyContinue
$env:FACTORIO_VALIDATION_CONTAINER = 'factorio-validation'
$env:FACTORIO_VALIDATION_RUNTIME = '/runtime'
npm start
```

主机上保留服务端目录和运行数据即可。现有多人实验服的 Compose 和配置样例在 [deployment/factorio-lab](deployment/factorio-lab)。验证通过表示游戏引擎完成了该蓝图的导入、建造和几何核对。生产吞吐、列车调度需要匹配供料和地形的专用场景，也应放在 Headless 服务端实测。

## AI 入口与缩略图

AI 可直接读取 [OpenAPI](api/openapi.json)，或从运行本机的 `GET /openapi.json` 获取接口定义。`GET /api/v1/health` 返回当前服务是否已配置。常用流程是编译设计、验证单页、保存库内修订，再生成该修订的缩略图。

| 操作 | 入口 |
| --- | --- |
| 编译蓝图 | `POST /api/v1/designs` |
| Headless 验证 | `POST /api/v1/blueprints/validate`，传入 `{ "blueprint": "0…", "game": "space-age" }` |
| 查询和整理蓝图库 | `GET` 或 `POST /api/v1/library`，`GET`、`PATCH` 或 `DELETE /api/v1/library/{id}` |
| 生成和读取缩略图 | `POST` 或 `GET /api/v1/library/{id}/thumbnail` |

缩略图服务独立部署。用 `FACTORIO_THUMBNAIL_URL` 配置一个可用的 FBSR PNG 接口，例如自托管的 `https://renderer.example.org/blueprint`。编译后的蓝图字符串通过 HTTP 送给渲染器，网站保存返回的 PNG，并按蓝图哈希关联到修订。使用第三方服务时，由部署者确认其允许接收相应蓝图。 [FBSR 部署、接口和素材说明](docs/thumbnails.md)

## 生成脚本与历史设计

```powershell
New-Item -ItemType Directory -Force out | Out-Null
node cli.mjs design examples/compact-assembly.json --exchange --output out/assembly.txt
node cli.mjs production examples/r12-production.json
node cli.mjs logistics examples/rail-logistics.json
```

此前定下的紧凑占地、每页一个可独立运行的重复单元、按主料决定产量和按需横向扩展，记录在 [仓库技能](.agents/skills/factorio-agent/SKILL.md) 和 [模块设计技能](skills/factorio-module-design/SKILL.md)。用户明确要求阵列、站场或特定摆放位置时，再按该次要求组合和部署。

历史设计保留可复建的源文件和验收记录。 [R12 接驳说明](examples/r12/module-notes.txt) · [四轨中期开局](examples/robot-rail-start/commission/中期开局.md) · [沿矿双轨与混合超市](examples/robot-rail-start/terrain-start/README.md)

`npm test` 检查计算、库记录与接口。服务端验收以返回的版本、蓝图哈希和放置结果为准。

# 蓝图缩略图服务

蓝图库可以把蓝图导入字符串交给独立的 [Factorio Blueprint String Renderer（FBSR）](https://github.com/demodude4u/Factorio-FBSR)。FBSR 用游戏素材按蓝图坐标绘制 PNG。蓝图库使用这张图作封面，服务器验收仍在 Factorio 无头实例上完成。

网站进程读取 `FACTORIO_THUMBNAIL_URL`。将其设为运营者信任的 FBSR `POST /blueprint` 完整地址。服务与网站部署在同一主机时可用 `http://127.0.0.1:8080/blueprint`，跨主机优先使用有有效证书的 HTTPS。需要 Bearer 鉴权时，在网站进程环境中设置 `FACTORIO_THUMBNAIL_TOKEN`。生成封面时，`POST /api/v1/library/{id}/thumbnail` 会向渲染服务发送蓝图字符串，成功后可从同一路径用 `GET` 读取 PNG。数据库、生产存档、RCON 凭据和设计备注均留在原有服务范围内。

蓝图书的封面选取当前页。当前页没有实际蓝图时，使用书中第一张可渲染的蓝图。网站请求 `return-single-image: true`，接受直接返回的 PNG，要求宽、高均在 960 像素以内。这项契约见 [FBSR 的 Web API 源码](https://github.com/demodude4u/Factorio-FBSR/blob/2f0c698a9b92d02192e9e54c0c66c2ae59fcddad/FactorioBlueprintStringRenderer/src/com/demod/fbsr/app/WebAPIService.java)。

## 私有部署

在渲染主机上按 [独立 Docker 服务的上游说明](https://github.com/factorio-builds/factorio-builds-tech/tree/main/fbsr)准备 FBSR。使用覆盖目标游戏版本与模组的合法素材或预先构建好的对应配置。该项目首次生成配置会读取挂载的 Factorio 安装，并可能根据配置从官方模组门户下载扩展数据。既有配置可通过持久化的 `/data` 卷复用。素材、凭据和构建输出由部署方持有。

以下示例把 Docker 端口留在部署主机的回环地址。`FACTORIO_RENDER_INSTALL` 指向包含 `bin` 和 `data` 的授权 Factorio 安装目录。若首次构建所选配置需要下载扩展模组，按上游说明在当前进程环境中提供对应的 `MODPORTAL_USERNAME` 与 `MODPORTAL_PASSWORD`。

```sh
git clone https://github.com/factorio-builds/factorio-builds-tech.git
docker build -t factorio-agent-fbsr ./factorio-builds-tech/fbsr
docker volume create factorio-agent-fbsr-data
docker run -di --name factorio-agent-fbsr \
  --publish 127.0.0.1:8080:8080 \
  --mount "type=bind,src=${FACTORIO_RENDER_INSTALL},dst=/mnt/factorio" \
  --mount type=volume,src=factorio-agent-fbsr-data,dst=/data \
  --env FACTORIO_INSTALL=/mnt/factorio \
  --env MODPORTAL_USERNAME --env MODPORTAL_PASSWORD factorio-agent-fbsr
```

已有运行中的 FBSR 服务时，可直接配置其地址。保护渲染接口的访问权限，因为请求会携带原始蓝图。用于公开展示的第三方站点可能缓存、发布或保留图纸，私人图纸适合使用自托管的渲染服务。

### 缩放兼容

FBSR `2f0c698` 的 HTTP 入口创建绘制请求时尚未传入尺寸。用仓库的 [FBSR 尺寸补丁](../deployment/factorio-thumbnail/fbsr-max-size.patch) 给专用渲染服务设置输出边长。补丁由 FBSR 在绘制前等比缩放并保留蓝图全图，接受 `max_width`、`max_height` 及较旧的连字符写法。已支持这些参数的渲染服务可以直接使用。

```sh
repo=$(pwd)
git clone https://github.com/demodude4u/Factorio-FBSR.git
git -C Factorio-FBSR checkout --detach 2f0c698a9b92d02192e9e54c0c66c2ae59fcddad
git -C Factorio-FBSR apply "$repo/deployment/factorio-thumbnail/fbsr-max-size.patch"
```

随后按 [上游 Dockerfile](https://github.com/factorio-builds/factorio-builds-tech/blob/main/fbsr/Dockerfile) 中的 Maven 顺序构建，使用下面的 Java 启动命令。若用上方 Docker 构建，在其编译 FBSR 之前应用同一补丁，并把这个专用镜像的 `/blueprint` 地址配置给网站。

### Factorio 2.1 素材配置

一次性准备渲染素材时，使用相同游戏版本、模组和图像素材。上游 FBSR 版本 `2f0c698` 构建 Factorio 2.1.25 配置时，须把新增的内置模组 `recycler` 加入 `profiles/vanilla/profile.json` 的 `mods`，并在 `build/vanilla/manifest.json` 的 `mods` 中加上 `{"name":"recycler","title":"Recycler","builtin":true}`。保留从相同安装导出的 `build/vanilla/data/script-output/data-raw-dump.json` 和 `version.txt`，再运行 `build-assets -f vanilla`。

如果构建环境的 Maven 类加载器未载入 WebP ImageIO，可把运行依赖放入 Java 进程的 classpath。下面的命令从包含 FBSR `config.json` 的工作目录运行，`fbsr_project` 指向已编译的 `FactorioBlueprintStringRenderer` 项目，依赖安装步骤见上游 Dockerfile。Windows 用分号分隔 classpath。素材打包完成后，渲染进程只需相同配置和生成的素材文件，可将配置中的 `factorio.install` 和 `factorio.executable` 设为 `null`。`bot-run vanilla` 会读取标准输入，后台服务应保持标准输入打开。 [上游依赖构建](https://github.com/factorio-builds/factorio-builds-tech/blob/main/fbsr/Dockerfile)

```sh
mvn -f "$fbsr_project/pom.xml" dependency:build-classpath "-Dmdep.outputFile=$PWD/classpath.txt"
java -Djava.awt.headless=true -cp "$fbsr_project/target/classes:$(cat classpath.txt)" \
  com.demod.fbsr.FBSRMain build-assets -f vanilla
java -Djava.awt.headless=true -cp "$fbsr_project/target/classes:$(cat classpath.txt)" \
  com.demod.fbsr.FBSRMain bot-run vanilla
```

## 验证

回到本仓库，配置 `FACTORIO_THUMBNAIL_URL`，用临时创建的一条传送带验证连接和 PNG 输出。命令会把图写在当前目录的 `test-thumbnail.png`。

```sh
node --input-type=module -e '
  import { writeFile } from "node:fs/promises";
  import { createThumbnailRenderer } from "./lib/thumbnail.mjs";
  const render = createThumbnailRenderer();
  if (!render) throw Error("先配置 FACTORIO_THUMBNAIL_URL");
  const version = 2 * 2**48 + 1 * 2**32 + 25 * 2**16;
  const result = await render({blueprint:{item:"blueprint",version,
    entities:[{entity_number:1,name:"transport-belt",position:{x:0.5,y:0.5}}]}});
  await writeFile("test-thumbnail.png", result.bytes);
  console.log(result.width, result.height);
'
```

`node --test test/thumbnail.test.mjs` 使用隔离 HTTP 服务覆盖远程调用、蓝图书封面选择及错误响应。Factorio Whiteboard 中历史使用的公开地址 `https://fbsr.petal.org/blueprint` 在本次核验时返回域名不匹配的 TLS 证书，且源码使用公开缓存路径。因此本仓库以可配置的 FBSR 直返 PNG 接口为准。 [Whiteboard 调用源码](https://github.com/combe15/factorio-whiteboard/blob/main/docs/assets/factorio.js#L52)

实际 FBSR 接口已用独立进程和 Factorio 2.1.25 素材验证。两个人工放置的实体生成 `226 × 155` PNG，移动传送带后宽度变为 `354` 像素。应用缩放补丁后，火箭燃料单元生成 `762 × 960` PNG（827,800 字节）。通过蓝图库创建条目、调用缩略图生成接口、再读回 PNG，保存的图像与渲染服务结果逐字节一致。渲染进程的两项 Factorio 安装配置均为 `null`。

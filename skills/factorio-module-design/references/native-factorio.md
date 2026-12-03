# Factorio 服务端验证与缩略图

官方 Linux Headless 包可免费下载，包含太空时代。部署者在 Linux 解包、在 Docker 里挂载，或连接已有可用服务器。项目内网环境可用 `192.168.5.110` 上的实验服。保持服务端版本和模组与目标设计匹配。 [Wube 下载页](https://factorio.com/download-headless) · [项目部署说明](../../../README.md#下载-factorio-服务端)

工作台通过 `POST /api/v1/blueprints/validate` 提交单页字符串与 `game: "base"` 或 `"space-age"`，用官方 Headless 运行一次性场景。核对 `pass`、最终字符串 SHA-256、引擎版本、建成实体和地砖、位置、朝向和车站接轨。吞吐和列车装卸在同版本 Headless 另用匹配供料与地形的专用场景验证。

缩略图通过 `POST /api/v1/library/{id}/thumbnail` 向部署者设置的 FBSR HTTP 服务发送该修订的蓝图，保存返回的 PNG。说明图像来源和对应蓝图哈希。 [缩略图接口与部署](../../../docs/thumbnails.md)

# Factorio Agent 仓库说明

涉及蓝图设计、蓝图库、缩略图、服务端验证或局域网施工时，先读 [.agents/skills/factorio-agent/SKILL.md](.agents/skills/factorio-agent/SKILL.md)。下载与部署见 [README](README.md)，接口见 [设计说明](docs/designer.md)，世界操作见 [服务器架构](docs/architecture.md) 与 [世界操作](docs/world.md)。

仓库使用 Node.js 22+ 和标准库。修改后按覆盖范围运行 `npm test`。游戏实体和生产行为在官方 Linux Headless 服务端的隔离场景验证，缩略图通过部署者配置的网页渲染接口生成。每次施工以玩家所指的服务器、地图表面、阵营、锚点及蓝图修订为准。涉及现有存档时，先读在线状态与目标区域，从操作回执或世界读回核验结果。

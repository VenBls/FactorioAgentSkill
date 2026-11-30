# 使用本机 Factorio

已有游戏时，优先复用同版本安装。原生工具使用单张蓝图，输入可为编码字符串文件或原始 JSON。蓝图书可先用 `blueprint.mjs decode` 解码，再把所选条目保存为含 `blueprint` 顶层字段的 JSON。以下命令可从本技能目录执行，也可以使用脚本的完整路径。

```powershell
node scripts/native-factorio.mjs validate "蓝图.txt" --game base --output-dir "验证结果"
node scripts/native-factorio.mjs render "蓝图.txt" --game base --output-dir "原生预览"
```

- `--game base` 用原版配置。涉及 Space Age 的蓝图使用 `--game space-age` 和含扩展内容的安装。该工具预设只覆盖这两种配置。需要第三方模组或特定星球规则时，在确切版本和场景另做引擎测试，说明已测覆盖范围。
- 设置 `--factorio` 为 `factorio.exe` 的完整路径，或者设置 `FACTORIO_EXE`。都未设置时检查 Windows Steam 常见安装路径及 `PATH` 中可用的程序。分离安装可用 `--data-dir` 明确指定游戏数据目录。`--timeout` 的单位为秒。已存在同名结果时，可用新的输出目录，或在确认需要替换时加 `--overwrite`。
- `validate` 使用 Factorio 2.1.24 及以上版本的无界面测试，在一次性实验格网场景中导入和建造。结果输出为 JSON，传 `--output-dir` 时写入 `native-validation.json`。检查 `pass`、预期与建成的实体和地砖数、`geometryDifferences`、`directionDifferences` 和 `stations`。吞吐和列车调度需要结合对应的供电、供料、出料和铁路条件做独立实测。 [无界面测试选项](https://wiki.factorio.com/Command_line_parameters) · [2.1.24 测试功能](https://wiki.factorio.com/Version_history/2.1.0#2.1.24)
- `render` 生成 `native-blueprint.png` 和 `native-blueprint.json`，需要 Windows 上可正常初始化图形的本机游戏及 `--output-dir`。图像取自场景建成后的 `game.take_screenshot`。可用 `--pixels-per-tile` 和 `--padding` 调整比例和留白。Direct3D 无法初始化时，使用 `--force-opengl`。将原生图像用于网页时，核对 JSON 的 `blueprintSha256` 和下载文件匹配，可用其中的 `bounds` 和像素尺寸对齐站点标签。如果没有可用图形环境，仍可做无界面验证，网页可展示按最终数据绘制的逐格布局，同时标明画面来源。 [游戏截图 API](https://lua-api.factorio.com/latest/classes/LuaGameScript.html#take_screenshot)
- 验证和渲染使用临时配置、模组目录和场景，有独立的写入目录。玩家的存档、配置、蓝图库和模组安装保持原样。公开展示时按 Wube 条款处理截图及游戏素材。 [Wube 条款](https://www.factorio.com/terms-of-service)

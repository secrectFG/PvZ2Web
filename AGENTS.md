# 本地网页版的修改与发布规则

- 唯一修改入口是本仓库 `/Users/fgmac/games/pvz2web-code/PvZ2Web`。网页运行代码在 `wasm/portable/`，引擎源代码在 `src/`。不要直接修改 `/Users/fgmac/games/pvz-portable`、`pvz-portable-preview` 等游戏运行目录。
- 网页结构发生变化时，同步更新 `wasm/shell.html`；iPad 输入桥接还涉及 `src/SexyAppFramework/platform/default/Input.cpp`。JS/WASM 必须成对发布，当前可玩版本使用仓库内的 0.2.7 配套文件。
- 所有发布及回滚必须使用 `scripts/release_web.py`。每次先完整备份目标游戏目录并校验，再发布。备份失败必须停止；不能绕过备份，也不能自动删除旧备份。
- 先停止待发布目录的游戏服务器。常用游戏目录端口为 8081，独立验证目录端口为 8082。验证版保留独立服务器存档和浏览器存档。
- 发布后实际打开浏览器验证资源加载、创建玩家、冒险模式进入关卡及存档。仅 HTTP 200 或 WASM 文件存在不能证明游戏可玩。未经实际验证的新引擎不能替换已知可玩的运行文件。
- 详细操作、备份目录、回滚与验收要求见 `docs/发布与回滚.md`。

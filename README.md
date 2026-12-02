# PvZ2Web：植物大战僵尸网页启动器

**PvZ2Web** 是基于 [PvZ-Portable](https://github.com/wszqkzqk/PvZ-Portable) 的网页启动器，方便在电脑和 iPad 浏览器中加载游戏、管理存档，并通过局域网接续进度。本仓库的主要改进集中在启动页面、触摸设备适配和存档服务；游戏本体沿用上游引擎。

[GitHub 仓库](https://github.com/secrectFG/PvZ2Web) · [问题反馈](https://github.com/secrectFG/PvZ2Web/issues) · [发布页](https://github.com/secrectFG/PvZ2Web/releases) · [上游项目](https://github.com/wszqkzqk/PvZ-Portable)

## 现有功能

| 功能 | 说明 |
| --- | --- |
| 浏览器启动 | 加载配套 WebAssembly 游戏运行文件，无需安装原生客户端；点击「开始游戏」后进入游戏。 |
| 资源加载 | 可选择或拖入包含 `main.pak` 和 `properties/` 的 ZIP / 文件夹；首页也会尝试自动加载服务器同目录中的资源。 |
| 启动前准备 | 资源就绪后，可先选择或导入存档，再开始游戏。 |
| 本机自动存档 | 存档保存在浏览器 IndexedDB，每 5 秒同步一次游戏已经写入的进度；切到后台、离开页面和退出游戏时也会尝试同步。 |
| 存档导入与导出 | 支持从 ZIP 或文件夹导入存档、导出本机存档 ZIP，以及清空浏览器存档。首页导出无需先加载游戏资源。 |
| 服务器存档列表 | 首页可选择本机存档或服务器存档，在不同设备上接续进度。 |
| 自动和手动同步 | 默认开启「同步存档到服务器」，也可手动保存；关闭同步后仍保留本机自动存档。 |
| 存档命名 | 自动按最近使用的玩家名命名；重名时依次追加设备名、创建日期和序号，设备名可在首页修改。 |
| 切换前备份 | 载入服务器存档前备份当前本机存档，支持「恢复切换前的本机存档」。 |
| 冲突保护 | 多设备同时修改同一存档时，通过版本号检测冲突并暂停旧版本上传，可将本机进度另存为新存档。 |
| 断线重试与历史版本 | 连接失败时保留本机进度，恢复连接后自动重试；服务器为每个存档保留当前版本和之前 5 个版本。 |
| iPad 输入适配 | 提供原生名字输入框和「弹出键盘」按钮，处理软键盘遮挡和全屏状态下的输入；当前名字输入支持英文字母、数字和空格。 |
| 画面与工具栏适配 | 按 4:3 比例缩放游戏画面，随窗口和屏幕旋转调整；横屏游戏时隐藏工具栏，竖屏可使用全屏、导出和服务器保存按钮。 |
| 添加到主屏幕 | 提供 Web App 清单和图标，iPad Safari 可「添加到主屏幕」，以独立窗口启动。 |
| 本地与局域网服务 | Python 标准库服务器支持电脑和同一 Wi-Fi 下的 iPad 访问，启动时显示本机及局域网地址。 |
| 备份发布与回滚 | 发布脚本先完整备份、校验文件，再更新运行目录；支持失败恢复和保留最新服务器存档的回滚。 |

## 快速开始

需要 **Python 3.9+** 和支持 WebAssembly / WebGL 的现代浏览器。网页服务器只使用 Python 标准库，无需额外安装 Python 包。

```sh
git clone https://github.com/secrectFG/PvZ2Web.git
cd PvZ2Web
python3 wasm/portable/serve.py --no-open
```

电脑打开 [http://127.0.0.1:8081/](http://127.0.0.1:8081/)。macOS 也可以双击 `wasm/portable/启动游戏服务器.command`，默认自动打开本机浏览器。

1. 准备合法购买的《植物大战僵尸：年度版》中的 `main.pak` 和 `properties/` 文件夹。可放入 `wasm/portable/` 供首页自动加载，也可在页面中导入 ZIP / 文件夹。
2. 选择本机存档或服务器存档；已有存档可先导入，首次使用本机存档即可。
3. 按需修改设备名和服务器同步选项，点击「开始游戏」。
4. iPad 与电脑连接同一 Wi-Fi，打开终端显示的局域网地址，例如 `http://192.168.1.100:8081/`。
5. 需要从 iPad 主屏幕启动时，在 Safari 分享菜单中选择「添加到主屏幕」。

保持服务器终端打开，按 `Control + C` 停止。自定义端口或服务器存档目录：

```sh
python3 wasm/portable/serve.py --port 8082 --save-dir /path/to/server-saves --no-open
```

页面需要通过 HTTP 加载，不能直接双击 HTML 以 `file://` 打开。添加到主屏幕后，仍需要访问游戏服务器加载页面和资源。

## 存档与多设备接续

- **本机存档**保存在当前浏览器中，不同设备、浏览器或网站地址（包括不同端口）各自独立。迁移时使用存档 ZIP 或服务器存档；清理浏览器网站数据前先导出备份。
- **服务器同步**默认开启，每 5 秒检查并上传游戏已写入且发生变化的存档，本机也保留一份。首页点击「将本机存档保存到服务器」，或在竖屏游戏工具栏点击「☁ 保存到服务器」，可手动上传。
- **接续进度**时，让两台设备访问同一服务器，在首页选择相应服务器存档。同步的是游戏已经写入的文件，结束游玩时先在游戏内保存退出，再等待同步完成。
- **发生冲突**时，旧版本设备会暂停上传，以免覆盖另一台设备的新进度。可点击「另存为新存档」，或刷新页面重新选择服务器最新存档。
- **切换后恢复**可通过首页的「恢复切换前的本机存档」找回切换前的进度。
- **服务器备份**可复制整个 `server-saves/` 文件夹。每个存档保留当前版本及之前 5 个版本；服务器需保持运行，其他设备才能读取、同步。

手动导入的游戏资源在浏览器本地处理；开启同步后，存档会上传到当前游戏服务器。GitHub Pages 等静态托管支持资源导入和本机存档，服务器同步需要运行随附的 Python 服务。

## iPad 使用提示

建议横屏游玩，横屏时工具栏完全隐藏。需要全屏、导出或手动保存按钮时，可将设备转为竖屏；无法判断方向时工具栏默认隐藏。

创建玩家时点击原生输入框，输入英文或数字名字后确认。键盘未出现时可点击「⌨ 弹出键盘」；全屏状态可能影响系统键盘，启动器会尝试先退出全屏。通过主屏幕启动时已经是独立窗口，会隐藏额外的全屏按钮。

## 目录与维护

| 位置 | 用途 |
| --- | --- |
| `wasm/portable/` | 可直接启动和发布的网页文件、配套 JS / WASM、图标及 Python 存档服务。 |
| `wasm/shell.html` | 重新构建 WASM 时使用的页面模板，启动页修改需同步到此处。 |
| `scripts/release_web.py` | 备份、发布、校验和回滚工具。 |
| `docs/发布与回滚.md` | 本地运行目录、端口和发布流程。 |
| `src/` | 随 fork 保留的上游 C++ 引擎源码。 |

日常修改在源码仓库进行，通过发布脚本更新运行目录。先保存退出并停止目标服务器，再发布到已有游戏目录：

```sh
python3 scripts/release_web.py publish --target /path/to/game --port 8081
```

每次发布先完整备份和校验，备份失败则停止。常用目录使用 8081，独立验证目录使用 8082；发布生成的 `server-config.json` 保存默认端口。首次建立验证目录及回滚命令见 [发布与回滚](docs/发布与回滚.md)，运行目录的使用说明见 [网页版说明](wasm/portable/README.md)。

当前附带 **0.2.7 配套 JS / WASM**，包含键盘桥接和 IDBFS 支持。更新引擎时应将 JS 与 WASM 成对更换，并单独验证兼容性。引擎构建和原生平台说明可参考 [上游项目](https://github.com/wszqkzqk/PvZ-Portable)。

启动器和服务器相关检查：

```sh
python3 -B -m unittest discover -s scripts -p 'test_release_web.py' -v
(cd wasm/portable && python3 -B -m unittest -v test_server_saves.py)
git diff --check
```

## 游戏资源与许可证

本仓库不包含 PopCap Games / Electronic Arts 的原版图片、音乐、字体等资源。请从合法购买的《植物大战僵尸：年度版》（[Steam](https://store.steampowered.com/app/3590/Plants_vs_Zombies_GOTY_Edition/) / [EA](https://www.ea.com/games/plants-vs-zombies/plants-vs-zombies)）中提供 `main.pak` 和 `properties/`。游戏内语言取决于使用的资源。

上游主要针对 GOTY 1.2.0.1073 英文版设计和测试。其他官方 GOTY 资源若出现文本兼容问题，可使用随仓库保留的工具生成覆盖文件：

```sh
python3 scripts/make-compat-overrides.py "/path/to/main.pak"
```

**上游版权：Copyright (C) 2026 Zhou Qiankang `<wszqkzqk@qq.com>`**

代码使用 **LGPL-3.0-or-later**，许可证全文见 [LICENSE](LICENSE) 和 [COPYING](COPYING)，代码按现状提供，不附带任何担保。《植物大战僵尸》及原版游戏资源的权利属于 PopCap Games 和 Electronic Arts；本项目与其无隶属、授权或背书关系。

`src/SexyAppFramework` 部分源自 [PopCap Games Framework](src/SexyAppFramework/LICENSE)，保留原始声明：

> This product includes portions of the PopCap Games Framework, © 2005-2009 PopCap Games, Inc. All rights reserved. (http://popcapframework.sourceforge.net/).

感谢 PvZ-Portable 上游作者和社区贡献者，以及 PopCap Games、SDL 和 OpenMPT 团队。

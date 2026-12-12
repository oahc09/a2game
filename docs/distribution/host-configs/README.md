# 本地候选包快速开始

适用版本为 MCP/CLI 1.0.0、GameSpec 0.1.0 和工具合同 1。仅有本地文件，没有公开安装承诺。建议 Linux x64、Node 24。从空目录开始计时，先核实随附 tarball SHA-256，执行以下命令。目录中应只有计划安装的候选文件。只用 MCP 时可省略 CLI。

```sh
npm install --ignore-scripts --no-audit --no-fund ./a2game-mcp-1.0.0.tgz ./a2game-cli-1.0.0.tgz
export A2GAME_STATE_DIR="$HOME/.a2game/state"
./node_modules/.bin/a2game doctor --json
./node_modules/.bin/a2game capabilities --json
```

一次性执行可用 `npm exec --yes --ignore-scripts --package=./a2game-cli-1.0.0.tgz -- a2game capabilities --json`。同理，MCP 的本地入口为 `npx --yes --ignore-scripts --package=./a2game-mcp-1.0.0.tgz a2game-mcp --max-calls 0`。常驻宿主推荐直接配置已安装包的绝对路径，避开重复下载。

把片段中的 /opt/a2game/1.0.0 改为本次安装目录的绝对路径，/absolute/writable/a2game-state 改为独立可写目录。各参数独立成项。仅合并 a2game 条目，保留其他配置和默认模型。勿在项目配置中放密钥。启用前检查目录与来源，按宿主提示授权，重新打开会话。

| 宿主 | 使用片段 | 项目 Skill 目录 |
|---|---|---|
| [Codex](https://developers.openai.com/codex/mcp) | codex/config.toml，合并到专用 CODEX_HOME/config.toml，测试用 0.172.0-alpha.2 app-server | .agents/skills/a2game |
| [Claude Code](https://code.claude.com/docs/en/mcp) | claude-code/.mcp.json，项目根目录，批准项目 MCP | .claude/skills/a2game |
| [WorkBuddy](https://open.workbuddy.cn/docs/connector) | workbuddy/mcp.json，按自定义连接器的 stdio 配置导入 | .codebuddy/skills/a2game |
| [TRAE](https://docs.trae.cn/ide_add-mcp-servers) | trae/.trae/mcp.json，项目配置，启用项目 MCP，command 本身不能含空格 | .trae/skills/a2game |
| [Qoder](https://docs.qoder.com/user-guide/chat/model-context-protocol) | qoder/connection.json，在 MCP 设置打开 JSON，添加并启用该服务 | .agents/skills/a2game |

检查 tools/list 的 9 项，再通过宿主调用 a2game.list_capabilities，收到 PASS_REFERENCE 时停止计时。Skill 另行解压并核对文件清单，仅在目标不存在时复制 a2game 目录。新会话分别记录发现、显式触发和自然语言触发。其余四宿主具体版本和 Windows/macOS 均未实测。未支持图片的宿主不得记为可视验收。无 Resources 时由控制端提供核验过的公开合同。

升级用另一版本目录并保留本次包与 SHA，重跑 doctor 和首次调用后再切换路径。回退到此前已验证的精确版本。若没有前版，禁用条目并保留状态。卸载先停服务并只移除 a2game 的配置及自行安装的 Skill，随后在原目录执行 `npm uninstall @a2game/mcp @a2game/cli`。不要删除历史回执。

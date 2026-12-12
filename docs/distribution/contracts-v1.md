# 分发合同 v1

工具的既有输入、顶层输出及状态见 integrations/mcp/contract.mjs。工具数为 9。能力查询 data 新增版本和本机信息。MCP stdio 的 stdout 仅允许逐行 JSON-RPC，启动失败写 stderr。会话 ID 不跨重启。路径相对 A2GAME_STATE_DIR，包括 artifact、export、lifecycle。无授权时生成预算保持 0。

CLI 保留旧命令平铺结构和纯文本 --version。--json 输出单一 JSON，version 或 --version --json 返回版本字段。--envelope 在 result 外增加版本、系统和 status。doctor 不登录、不读凭据、不请求外部网络。它检查当前 Node、写入根、依赖、已安装的同版 MCP 入口及本地握手。纯 CLI 时 MCP 未安装可用。网络和下载由安装探针单独记录。渲染缺依赖不影响 headless。授权和宿主配置无法自动判定时标明 UNKNOWN。调用成本不可观测时为 UNKNOWN。

| 退出码或诊断 | 说明 |
|---|---|
| 0 | PASS_REFERENCE 或 READY，另含帮助与版本 |
| 1 | 校验或调用失败，如 A2G_E_SCHEMA、A2G_E_STATE_PATH |
| 2 | 参数或执行异常，如 A2G_GEN_ARGUMENT |
| 3 | BLOCKED，如 A2G_DOCTOR_FAILED、A2G_GEN_SDK_REQUIRED |
| 130 | 取消 |
| A2G_MCP_BUDGET | 缺显式路由或额度 |
| A2G_MCP_TIMEOUT / A2G_MCP_CANCELLED | 超时或取消，查本次回执 |
| A2G_E_INTEGRITY / A2G_MCP_INTEGRITY | 依赖或产物内容不匹配，拒绝继续 |
| A2G_E_VALIDATOR_UNAVAILABLE | 完整校验依赖不全，禁止降级 |
| A2G_STATE_PATH | 选择安装目录以外的绝对可写路径 |

最小复现见 scripts/distribution/。先在干净源码执行 npm ci、npm ci --prefix integrations/mcp、npm run build。运行 node scripts/distribution/pack.mjs output/candidate，使用全新目标目录。开发对照为 node scripts/distribution/parity.mjs output/parity。Linux 的 clean.mjs 接受包目录和 cli、stdio、exec、codex 之一，需要 bwrap 和 Node 配套 npm，Codex 模式要求 A2GAME_CODEX_BIN。每次使用新的空缓存、HOME、状态和安装目录。该隔离夹具针对本轮 Linux 环境。

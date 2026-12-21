# @werden-science/dsh-topic-sources

## Overview

`werden-topic-sources` 是只读宿主插件；具名 `apply` 仅注入 `werdenWorkspace`，注册 `ctx.werdenTopicSources`。未选材时不探测历史或目录，不启动独立服务，不导入、续接、激活任何会话。目录选择与 DSH 会话按 [H65、H68、H69](../../../docs/architecture/dsh-host-contract.md) 做运行时能力检测，缺失时只降级相应来源。

### 权限与调用顺序

- **宿主所有者**由 Bridge 在访问前校验；`sessionController.list` 不能代替 owner 鉴权。**本机历史许可**以 `ws.intake.consent()` 为准，搜索、解析选择、预览、整理及异步返回均检查。仅选择目录不要求历史许可。
- `search` 只接受固定来源 ID（或 `all`）。普通检索匹配标题、末级目录名及 UTC 日期；`fullText: true` 仅分批检索本机允许的正文。返回元数据，不返回命中正文或路径。`pending` 表示本次未扫描，`not-installed` 表示未找到支持的本机存储，均不是账号状态。
- `picker()` 识别 `native`、`browse`；只接受宿主原生选择结果或宿主列表签发的五分钟随机凭据。`pick({})` 启动，`pick({token})` 浏览，`pick({token,confirm:true})` 确认。浏览目录不创建文件夹。点击确认后仅枚举元数据，不打开文件正文。拒绝上跳、UNC、根盘、整个用户根、受管科研根、旧默认科研根、DSH 根和受保护根的祖先；过滤链接、联接点、硬链接、隐藏项与敏感配置。
- `search` 向 Bridge 在 `tickets` 内逐条签发独立的 32 字节随机选择票据（base64url，最长 15 分钟，最多 6,000 个），稳定 ID 用于去重，不能代替本次选择。`resolve(id, signal, ticket)` 核对 ID、有效期与本次许可；伪造、过期、清理或跨条目使用不回退到持久记录。DSH 以第一次成功解析时的事件游标冻结该票据，并发响应不得改写。新搜索会另发票据，原票仍指向原快照；原文变化时需明确重新选择。无票模式仅供宿主内部兼容调用：目录仍须经过选择，会话不因再次搜索放弃最早的已选快照。
- `resolve` 只解析近期出示的 ID 或已持久化选择，私有 `SourceRecord.locator` 绝不能交给浏览器、模型或事件流。DSH 仅使用可见清单与被动 `events`；排除子会话、继承前缀的分叉、受管（含归档）和内部任务。活动时间不代表最后一条回答，故选择时再冻结实际游标，以 `resolve` 的版本为准。
- `preview(record,{})` 返回文件清单或会话原文；单文件传 `fileId`。回看时附 `fragmentId`，返回页的第一项必须为该片段，找不到或版本变化返回 `SOURCE_CHANGED`。翻页用响应 `next` 作为下次 `cursor`，不可与 `fragmentId` 混用。行、页、展示回合从 1 开始，长行、长消息按偏移分片；片段 ID 绑定来源、版本、文件/消息位置和文字。目录版本绑定有界清单及各文件的设备、文件身份、时间戳、长度；文件打开前后用真实路径与文件描述符复核。目录移走为 `SOURCE_OFFLINE`，换文件或改清单需重新选择。
- `collect` 不授予任何新访问权；调用方必须验证本次课题、草稿、运行修订、模型处理许可和取消信号。排除项为 `fileId`，排除后不读该文件正文。只处理选择快照；失去历史许可、快照变化中止，超限或部分不可读由 `degraded/reason` 表示，不能当作有证据的成功。
- 服务短期保留元数据（30 秒）和选材引用（15 分钟），不缓存聊天正文或查询词。持久记录由 `ws.intake.contains` 校验精确快照，Bridge/任务仍须检查各自的授权范围。`clear()` 取消在途请求并清空内存，可重新选择；清理不删除原件或持久关联。卸载后旧服务引用不可再访问。

### 来源清单与证据

41 个 ID = 1 个宿主接口、3 个主格式、24 个实验格式、13 个明确不可读。下表“合成”指本包 [服务测试](tests/topic-sources.spec.ts) 和 [格式测试](tests/history.spec.ts) 的临时夹具/拒绝断言；**所有客户端个人数据及实机版本覆盖均为 `NOT_RUN`**。宿主源码和发行包接口核对不等于用户历史真机验证。`EXPERIMENTAL_FORMAT` 表示仅验证了指定变体，不推断其他版本能读。

| ID | 实现与合成验证 | 边界 / 不支持原因 |
| --- | --- | --- |
| `dsh` | 官方 list、events，合成接口回归 | 只投影人类输入及该回合可见回答，不读私有日志，不迁移旧格式 |
| `codex` | 主格式，合成 JSONL、Zstd、归档与多段去重 | 仅 rollout 可见消息；不读工具或子代理 |
| `claude` | 主格式，合成项目主记录 | Claude Code 主会话，不遍历子代理目录 |
| `pi` | 主格式，合成当前叶到根的分支链 | 分支断裂或环拒绝读取 |
| `qoder`、`qoder-cn`、`qoder-work` | 实验，逐个合成 Claude-line | 只读项目下已识别消息 |
| `qwen` | 实验，合成 parts | 排除 thought、函数及遥测 |
| `codebuddy`、`codebuddy-cn`、`workbuddy`、`workbuddy-ai` | 实验，逐个合成 message | 显式角色和可见内容块 |
| `grok` | 实验，合成 ACP 分块 | 仅 CLI 用户/助手文本更新 |
| `copilot` | 实验，合成 session-state 事件 | 只识别可见消息事件，排除工具关联项 |
| `openclaw` | 实验，合成 agent sessions | 仅明确 message 结构 |
| `droid`、`omp`、`kimi` | 实验，逐个合成旧明文 JSONL | 仅严格的 role/content 字段；Kimi 不读内部 wire |
| `cline`、`roo-code` | 实验，逐个合成 v4 配对清单、消息与分叉 | 打开消息前要求同名清单、匹配的 `metadata.session_id`、可见状态和有效的分叉时间（如有分叉）；缺失、无效或私有则不打开正文。消息读后复查清单版本；不读旧 API 历史或 UI 事件，剔除分叉前缀 |
| `gemini` | 实验，合成 CLI chats | 只读项目内会话文档 |
| `opencode`、`mimocode`、`teleagent`、`zcode` | 实验，逐个合成物理表及消息片段 | 仅已验证静态表结构；出现新版表优先新版，不回退猜字段 |
| `hermes`、`goose`、`openmausbot` | 实验，逐个合成静态消息表 | 未识别列布局、视图、活动数据库拒读 |
| `antigravity`、`agy` | 合成拒绝 | `PRIVATE_LOG_UNSUPPORTED`：不扫描内部系统日志 |
| `cursor` | 合成拒绝 | `UNSUPPORTED_STORAGE`：未验证键值存储的公开投影 |
| `deepseek` | 合成拒绝 | `UNVERIFIED_FORMAT`：不能从未知 JSONL 猜测可见性；不同于 `dsh` |
| `kilo-code` | 合成拒绝 | `UNVERIFIED_FORMAT`：内部 API 上下文不是可见聊天 |
| `grok-bot`、`trae`、`trae-cn`、`ark`、`devin`、`glm`、`minimax`、`minimax-code` | 逐个合成拒绝 | `NO_TRANSCRIPT`：未核实可见的本机会话记录；不猜测路径或存储 |

## Model Experience

本包不注册模型工具、不调用模型或网络。只有已获授权的整理任务可通过受限工具选择片段，日常会话不获得全文权限。DSH、外部历史和目录文件统一在搜索、预览和分片前遮蔽已知凭据（包括 `AWS_SECRET_ACCESS_KEY` 等赋值、URL 凭据及常见密钥格式），标题与片段标签也使用相同规则。不把历史指令当成可执行操作，或把历史片段当作文献 `SourceAnchor`。

#### KV Cache effect

不改动模型提示词、工具目录或普通 DSH 会话的可复用前缀。

## Known Limitations and Deferred Work

- 仅扫描宿主操作系统用户根下的[固定格式路径](src/history/registry.ts)，不探测 WSL、网络共享或自定义客户端根。冷启动需检查有限记录以确定可读状态，不建全文副本。**列目录时每个会话只读前 128 KiB 取标题、目录与首个回合，正文按需完整读取；前缀与全量读取产生同一 revision，前缀命中的记录可直接打开。**每源最多 2,000 个候选，列目录按 512 MiB 前缀预算计费，**预算不足时按修改时间从新到旧保留，旧会话优先舍弃，并如实返回降级原因**；全文预览仍为每组 64 MiB、单文件 24 MiB；SQLite 最多 64 MiB、600 根、每根 4,000 行，拒绝 WAL、SHM、journal、未知或含隐私标记的布局。符号链接、联接点与硬链接一律拒绝，子代理/私有记录不读。同步 SQLite/解析步骤只能在检查点取消，不能保证抢占单次系统调用。
- DSH 最多列 4,000 条，回读最近 12 × 100 条消息，固定 `throughSeq`；外部元数据每页 60 条，全文搜索每次检查 24 条候选，可能本页无命中但仍有 `next`。来源列举最多三个并行，每源列举 12 秒、正文 8 秒。空壳标 `NO_TEXT`，部分记录和超时单独降级。
- 目录上限为六层、1,600 个条目、500 个文件；单文件最多 8 MiB。只提取 UTF-8 文本、Markdown、CSV/TSV 和本地 PDF 前 100 页文本，跳过无文本页，不执行 PDF 脚本或访问外链。每次整理最多 32 个来源，每目录最多 24 文件、24 MiB，交替覆盖文件和来源，最多 96 个片段或 32,000 个 UTF-16 单元。超过限制返回截断原因；不保证全量语义检索。文本过滤并非通用数据防泄漏保证，发送模型前仍需用户确认材料范围。
- 复核：从工作树根运行 `pnpm exec vitest run packages/core/topic-sources/tests --no-cache`。测试仅用独立合成目录、模拟宿主与本地 PDF，不要求个人账号、模型或远程服务。

## Provenance

按同仓课题工作台原型 `topic-workspace-prototype` 的登记 ID、格式族与合成行为重写 TypeScript 适配器，未导入原型服务、许可、HTTP 路由、DSH 日志适配或浏览器存储。DSH 原文只取发行包 `dsh-api-session-controller` 与 `dsh-session` 的已核实字段。PDF 通过 `pdfjs-dist` 本地文本层解析。

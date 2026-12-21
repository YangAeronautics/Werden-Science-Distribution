# @werden-science/dsh-retrieval-digup

## Overview

A requested R2 query falling back to a working text-only model returns R1 hits with a degradation reason. Text-only candidates alone are not proof of a model failure.

可选宿主插件 `werden-retrieval-digup` 提供 `ctx.get('werdenRetriever')`。加载插件不会启动模型或下载权重。宿主探测通过 `subprocess.resolveExecutable` 和实际 worker 握手完成。二进制、模型或兼容索引缺失时，查询返回调用方提供的关键词命中，附 `tier: 'R0'`、`degraded: true` 和原因。仅文本就绪为 R1，图像与文本均就绪为 R2。

入库以不可变解析版本或上传文件摘要绑定素材与原文锚点，按模型指纹把 768 维 Float16 向量写入数据仓 `digupIndex` 分区的 `search-vectors.db`。混合检索先由调用方限定候选集，再按模态对余弦分数计算 z-score，通过阈值的语义命中与关键词覆盖率融合。只在同一模型指纹内比较向量。每条向量对应来源的当前解析版本或科研对象的当前冻结版本；旧缓存需重新索引，过期向量不会出现在搜索和计数中。样本数不足以达到 z-score 阈值时，仅召回余弦相似度至少为 0.5 的候选。

## Model Experience

插件通过工作台和已有领域工具提供检索服务。`search` 的结果带 `tier`、`degraded`、`reason`、素材 ID 与可回溯的锚点。无语义向量时沿用工作区的 FTS5 检索结果。

#### KV Cache effect

不添加模型工具或提示词，对已有提示词前缀无影响。

## Known Limitations and Deferred Work

模型管理支持官方源和 HF 镜像、文本与媒体分包、断点续传及 SHA-256 校验。模型按 DigUp 平台约定存放在机器级目录，可复用已验证的 HF 缓存。worker 池串行执行重计算并在空闲 60 秒后退出。

官方下载不可用时，可调用 `werdenRetriever.importLocalModels(directory, signal)` 导入已经在本机的两个 GGUF：`embeddinggemma-2-Q8_0.gguf` 与 `mmproj-embeddinggemma-2-Q8_0.gguf`。将两个普通文件直接放入独立的本地绝对目录；不支持 UNC、映射网络盘、远程或未知文件系统、链接和设备路径。导入只读源，按固定清单校验两包的大小与 SHA-256，再写入模型目录；与下载互斥，不覆盖下载断点，不联网、不运行 DigUp CLI、不重建索引。只有两包均安装成功才返回 `verified: true`；这不代表 CLI 或检索已验证。

环境设置的「验证并保存」用输入的可执行文件启动独立受管 worker，对固定测试文本执行一次向量计算。缺文件、握手失败、回复缺失、维度错误或零向量均不会保存路径。返回的 `embeddingDimensions` 是验证收据，不代表该工作区已有索引，也不代表已验证图片召回。未安装 CLI 时先安装受支持的 DigUp，再在工作台下载所需权重、验证路径和重建索引；下载完成与检索成功是独立状态。

运行 `node scripts/smoke-digup-retrieval.mjs` 可用已有模型在临时索引中验证文本检索，环境变量 `DIGUP_EXECUTABLE` 可指定二进制。运行 `node scripts/smoke-digup-download.mjs --download --source official` 或将源改为 `mirror`，可在独立临时目录验收两包真实下载。下载验收脚本未显式选择下载时以 `EXTERNAL_REQUIRED` 退出。

领域知识的 owner API `GET /werden/api/knowledge/insights?topicId=<id>&q=<query>` 会在现有课题可见范围内检索最近 100 条非归档洞察。文本向量仅在本机 worker 中生成，按修订号与模型指纹缓存于内存，插件卸载即清空。结果中的 `status` 不会将草稿提升为已审核；`anchorId` 仅指向活动解析版本中仍能核对到逐字摘录的支持原文。缺少 DigUp 时显式回退工作区关键词检索。

## Provenance

CLI 命令、NDJSON worker 握手、下载与计时事件以 [DigUp 源码 dc2651a](https://github.com/YangAeronautics/DigUp/tree/dc2651a/Sources/digup) 为参考。原版可执行文件和权重由用户机器提供。SQLite 素材索引与融合评分在本包独立实现。

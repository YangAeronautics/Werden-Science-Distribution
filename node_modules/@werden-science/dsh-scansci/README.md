# @werden-science/dsh-scansci

## Overview

Werden 文献会话的授权全文下载组件。目标是把取得的文件直接保存到共享文献库，不让模型操作上游 CLI、提供任意输出目录或处理登录凭据。随科研 bundle 的 `werden-scansci` 行独立启停；关闭后原有本地 PDF 导入和 arXiv 获取仍可用。

## Model Experience

`werden_paper_download` 是公开入口。下载以可重新打开的论文和文件为结果，不以 HTTP 200、题录或网页摘要充当取得全文。单篇与清单使用同一资产仓。对外部条件（校园网络、订阅、需要本人确认的登录或下载）应显示原因，不能把等待授权显示为完成。旧工具 `werden_paper_fetch_fulltext` 在本地文件和原有渠道均未命中时才尝试可选下载服务；指定本地文件失败时不会改走网络。

子进程异常退出时，`WORKER_FAILED` 附带动作阶段、退出码和标准错误末尾可识别的错误类别与原因。未识别的文字、请求地址、路径和凭据不会原样回传。

#### KV Cache effect

下载工具和提示属于文献域扩展，不向普通 DSH 会话注册全局工具。只有启用组件并进入相应科研会话时才需要这些定义。

### 使用示例

```js
await tools.werden_paper_download({ action: 'download', query: '10.1371/journal.pone.0000308', citations: true })
const job = await tools.werden_paper_download({ action: 'batch', queries: ['10.21105/joss.00024', '10.1371/journal.pone.0000308'] })
await tools.werden_paper_download({ action: 'status', jobId: job.jobId })
```

常规下载使用 Python 3.11+，管理员可用 `pythonCommand` 指定解释器；不需要安装上游 ScanSci CLI。开放和 API 来源包括 arXiv、PLOS、Europe PMC、Elsevier、Unpaywall 与 OpenAlex（其中部分来源需要调用方的联系邮箱或授权凭据）。可选 PDF 文本提取器随包提供。批量清单可给文件名（管理员配置的 `importDirectory` 内的普通文件）或文本；Excel 以文件提交。根据返回的 `reason` 决定是修订题录、恢复任务还是申请访问权。

机构浏览器通道默认关闭，需在**有桌面的宿主机**配置 `allowInteractive`、学校入口及需要的可选依赖。管理员可在隔离的 Python 环境运行 `python -m pip install -r requirements-institutional.txt`（清单位于包内 `python/`），再运行 `python -m playwright install chromium`，然后将 `pythonCommand` 指向该环境。`schools` 按 `schoolQuery` 检索随包的 140 校 WebVPN 名单；把选中的完整 `schoolId` 传给 `login` 或单篇交互下载，只影响本次调用，不修改管理员配置。学校在名单中不代表拥有目标论文订阅。工具不会静默安装浏览器或采集日常浏览器 Cookie。`login` 列出入口；`download` 指定 `paperId`、`platform` 和 `interactive: true` 后，由本人登录并确认所选文件，确认后自动入库。浏览器缺失或无人确认时不算成功。见[机构通道说明](python/institutional/README.md)。

后台机构下载复用当前学校的浏览器配置。页面声明的 DOI 与题录一致后，组件可识别 ScienceDirect、ACS、AIP、Wiley、RSC、Springer 和 Nature 的正文链接，也支持通用的 `citation_pdf_url`。遇到出版社人机验证时返回 `HUMAN_VERIFICATION_REQUIRED`，可在机构浏览器中交互获取。学校订阅范围以实际交付结果为准。

## Provenance

上游基线为 [Rimagination/scansci-pdf@0132972](https://github.com/Rimagination/scansci-pdf/tree/0132972fe749aa497fdadba3c1ca76c7ab366916)，[MIT](https://github.com/Rimagination/scansci-pdf/blob/0132972fe749aa497fdadba3c1ca76c7ab366916/LICENSE)。[`upstream-contract.json`](upstream-contract.json) 逐项列出已核对的下载、清单、登录、学校、渠道状态和引用入口参数。`python scripts/check-scansci-contract.py` 与固定版本源码做签名比对（可用 `--source` 离线核验）。这项检查不代替功能测试，也不代表渠道联通实测。

## Known Limitations and Deferred Work

软件许可不授予论文的访问权。组件不提供灰色来源、绕过访问限制或导入日常浏览器凭据的选项。上游可透传的任意路径、可执行程序和流量重定向配置不是模型工具参数。没有订阅、测试账号或校园网络的渠道须分别记录为 `EXTERNAL_REQUIRED`，不计为实网验收通过。

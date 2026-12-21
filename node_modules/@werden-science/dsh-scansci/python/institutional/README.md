# 机构单篇交付

`login` 只列入口，不开浏览器，也不代表登录成功。`institutional` 只用于本人在桌面前操作的单篇任务，不能加入无人值守队列。需要 Python 3.11+、普通 Playwright 和匹配的 Chromium（`python -m pip install playwright`、`python -m playwright install chromium`）。无 GUI、缺少浏览器、用户取消、门户拒绝或没有该校订阅，均不应标为已下载。

1. 由宿主提供单篇标识、专用空 staging 目录和受信配置中的平台（不接受模型给出的任意 URL）。WebVPN 官方网关必须命中随包学校表；EZProxy 允许配置学校 HTTPS 入口，不接受会话链接、令牌、代理模板或口令。CARSI/知网/万方/维普/NCPSSD 使用固定官方入口。
2. 隔离的可见浏览器先显示目标文献，须本人点击继续，再在官网按题名/DOI 检索并亲自登录、选择下载。认证与中文平台在同一个临时浏览器上下文内使用，因此 SSO 和浏览器自身的授权跳转可以正常工作；不同任务之间不保留权限。不附着现有浏览器、不读取或导出 cookie、不走隐藏接口。只有经审核的出版商和校园登录域可用；不支持的域/第三方 CDN、学校门户、防自动化提示或非 PDF 格式须停止，不尝试绕过。
3. 等待浏览器 `download` 事件和完成文件。第二个本地确认页要求本人核对站点内看到的题名/作者/DOI，显示来源域名与原始文件名；校验有限（不是 PDF 语义识别），不确定须取消。未确认的文件不交付。只交付签名与结束标记有效、≤64 MiB 的 PDF，不把 CAJ 改名为 PDF。浏览器端拒绝/超时不会自动重试。
4. Python 只写固定 `paper.pdf` 到宿主 staging，返回字节数与 SHA-256；这一步**不是入库成功**。宿主负责重新核验并关联到已选择的文献、维护作业账本并回收临时目录。取消与宿主卸载时，进程桥须终止本次启动的整棵进程树（而非仅终止 Python）。中断的人工操作必须重新确认，不重放登录。

## 证据边界

`python -B -m unittest discover -s packages/literature/scansci/python/institutional -v` 测试入口、越权 URL、降级及交付校验。设置 `SCANSCI_BROWSER_TEST=1` 额外启动真实 Chromium，并用离线传输响应验证两次确认、下载事件、原字节和上下文关闭；这不是订阅权限证据。

无学校账号的公开首页探测不提交表单、不跟随跳转、不获取论文。2026-12-08 本运行环境单次 GET：知网/万方 200，CARSI/NCPSSD 403，维普 412。未对拒绝请求重试；HTTP 200 只意味着返回页面。各学校 SSO、订阅权益、平台官方文件与真实论文库最终成对验收均为 `EXTERNAL_REQUIRED`。需由有权用户持本人订阅，以实际目标论文在真实宿主完成整条流程。

## 数据来源

[固定提交的技术参考](https://github.com/Rimagination/scansci-pdf/blob/0132972fe749aa497fdadba3c1ca76c7ab366916/docs/REFERENCE.md) 和 [WebVPN 清单](https://github.com/Rimagination/scansci-pdf/blob/0132972fe749aa497fdadba3c1ca76c7ab366916/src/scansci_pdf/data/webvpn.json)。学校表仅保留 140 条 `*.edu.cn` 主机和校名，剔除其他字段，不复制原来的抓取、登录、代理重写或规避流程。它不是 140 所学校订阅权益或实测可用性的承诺。上游 MIT 许可见同目录 [NOTICE](NOTICE)。

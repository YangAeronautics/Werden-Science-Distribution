---
name: paper-writing
description: 将可追溯的研究证据写成完整论文，并核对体例、论断和引用。
metadata:
  provenance: Werden-Science original workflow; see SOURCES-graphics.md
  license: MIT
---

# paper-writing

1. 确定文章类型、目标读者、投稿阶段和已核实的作者须知。建立论断表：拟写句、来源版本、页段或数据单元、限制；证据缺失的句子先退出正文。
2. 先写方法与结果，再解释意义、替代解释与局限；最后写摘要，避免把相关性改写成因果。用 [初稿骨架](assets/report-template.tex) 可起草普通 LaTeX 文章，它不是期刊官方模板。
3. 逐项对照摘要、表、图和结果段的样本量、效应、单位和区间。检查每个引文针对的是实际原文；记录未解析引文与目标期刊待核条件。

## 交付

用 [格式清单](references/venue-check.md) 交付稿件及核验表。仅当限额包含全部页时，给 [页数检查器](scripts/validate_format.py) 传入本地 PDF 和 `--max-pages`；它不验证其他规则。编译能力缺失时交付源稿并写明未校样，不声称满足投稿要求。

## 参考

参考：`references/journal-styles.md`。

## 上游方法学

已许可的 OpenScience 方法学正文见 [upstream-method.md](references/upstream-method.md)，仅清洗私有路径、凭据、自动安装/下载与不适用工具名。

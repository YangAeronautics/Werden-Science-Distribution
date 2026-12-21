"""Command-line entry point for `werden_plot` (`python -m werden_plot`)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .adapters import probe_optional_libraries
from .ecosystem import search_ecosystem
from .palettes import PALETTE_SPECS, audit_palette, palette_catalog
from .rhetoric import EMPIRICAL_MESSAGES, FIGURE1_ROLES, route_argument
from .templates import TEMPLATE_ALIASES, TEMPLATE_CATALOG, emit_standalone_script
from .themes import JOURNAL_THEMES


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="werden-plot", description="Werden-Science 通用原子图、复合图与科研调色板 CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    p_list = sub.add_parser("list", help="列出全部内置期刊主题、调色板、原子图与复合图模板")
    p_list.add_argument("--kind", choices=["all", "atomic", "composite"], default="all")
    p_list.add_argument("--json", action="store_true", dest="as_json")

    p_pal = sub.add_parser("palettes", help="查看或审计 32 套内置科研调色板（OKLab / 色盲 / 灰度）")
    p_pal.add_argument("--audit", default="", help="指定调色板 ID 输出详细色盲与对比度审计")
    p_pal.add_argument("--json", action="store_true", dest="as_json")

    p_eco = sub.add_parser("ecosystem", help="搜索经许可证核验的 GitHub 开源绘图项目")
    p_eco.add_argument("--q", default="", help="搜索关键词")
    p_eco.add_argument("--category", default="all", help="生态分类筛选")
    p_eco.add_argument("--permissive-only", action="store_true", help="仅显示 MIT/BSD/Apache 宽松许可项目")
    p_eco.add_argument("--json", action="store_true", dest="as_json", help="输出 JSON")

    all_ids = sorted(set(TEMPLATE_CATALOG) | set(TEMPLATE_ALIASES))
    p_emit = sub.add_parser("emit", help="生成 Tavotto 兼容的期刊级 .py 绘图脚本")
    p_emit.add_argument("template_id", choices=all_ids)
    p_emit.add_argument("-o", "--output", required=True, help="输出 .py 文件路径")
    p_emit.add_argument("--journal", default="nature", choices=sorted(JOURNAL_THEMES))
    p_emit.add_argument("--palette", default=None, choices=sorted(PALETTE_SPECS))
    p_emit.add_argument("--width-mm", type=float, default=None)
    p_emit.add_argument("--height-mm", type=float, default=None)

    p_check = sub.add_parser("check", help="检测当前 Python 环境中已安装的可选开源绘图库")
    p_check.add_argument("--json", action="store_true", dest="as_json")

    p_route = sub.add_parser("route", help="按科学论点（Claim / Role / Message）检索修辞角色、消歧规则与推荐模板")
    p_route.add_argument("--q", default="", help="论点关键词或一句话结论（支持中英文）")
    p_route.add_argument("--role", default=None, help="Figure 1 角色过滤（如 prior-vs-ours,pipeline）")
    p_route.add_argument("--message", default=None, help="定量论证意图过滤（如 tradeoff.pareto,regime）")
    p_route.add_argument("--limit", type=int, default=5)
    p_route.add_argument("--list-all", action="store_true", help="列出全部 8 类首图 Role 与 20 种实验论证 Message")
    p_route.add_argument("--json", action="store_true", dest="as_json")

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "list":
        templates = [
            tpl for tpl in TEMPLATE_CATALOG.values() if args.kind == "all" or tpl.kind == args.kind
        ]
        if args.as_json:
            print(json.dumps([t.to_dict() for t in templates], ensure_ascii=False, indent=2))
            return 0
        print("== Journal Themes ==")
        for tid, theme in JOURNAL_THEMES.items():
            print(f"  {tid:<15} {theme.label} (single={theme.single_col_mm}mm, double={theme.double_col_mm}mm, {theme.dpi}dpi)")
        print(f"\n== Chart Templates ({len(templates)}) ==")
        for tpl in templates:
            print(f"  {tpl.id:<30} [{tpl.kind}/{tpl.category}] {tpl.name} ({tpl.width_mm}x{tpl.height_mm}mm)")
            print(f"      应用场景：{tpl.scenarios}")
        return 0

    if args.command == "palettes":
        if args.audit:
            report = audit_palette(args.audit)
            print(json.dumps(report, ensure_ascii=False, indent=2))
            return 0
        specs = palette_catalog()
        if args.as_json:
            print(json.dumps([s.__dict__ for s in specs], ensure_ascii=False, indent=2))
        else:
            for s in specs:
                print(f"  {s.id:<20} [{s.kind:<19}] {s.name_zh} | CVD={s.cvd_safe} | {s.use_for}")
        return 0

    if args.command == "ecosystem":
        items = search_ecosystem(args.q, category=args.category, permissive_only=args.permissive_only)
        if args.as_json:
            print(json.dumps([item.to_dict() for item in items], ensure_ascii=False, indent=2))
        else:
            for item in items:
                print(f"[{item.category}] {item.name} ({item.repo}, ★{item.stars}, {item.license}) -> pip install {item.pip_package}")
                print(f"    {item.summary} | {item.boundary}")
        return 0

    if args.command == "emit":
        emit_standalone_script(
            args.template_id,
            journal=args.journal,
            palette=args.palette,
            output_path=Path(args.output),
            width_mm=args.width_mm,
            height_mm=args.height_mm,
        )
        print(f"Generated {args.output}")
        return 0

    if args.command == "check":
        report = probe_optional_libraries()
        if args.as_json:
            print(json.dumps(report, ensure_ascii=False, indent=2))
        else:
            for name, info in report.items():
                mark = "OK" if info["installed"] else "MISSING"
                print(f"  [{mark:<7}] {name:<16} {info['role']}")
        return 0

    if args.command == "route":
        if args.list_all:
            payload = {
                "roles": [r.to_dict() for r in FIGURE1_ROLES.values()],
                "messages": [m.to_dict() for m in EMPIRICAL_MESSAGES.values()],
            }
        else:
            payload = route_argument(args.q, role=args.role, message=args.message, limit=args.limit)
        if args.as_json:
            print(json.dumps(payload, ensure_ascii=False, indent=2))
            return 0
        roles = payload["roles"]
        msgs = payload["messages"]
        if roles:
            print(f"== Matched Figure-1 / Overview Roles ({len(roles)}) ==")
            for r in roles:
                print(f"  [{r['id']}] {r['name_zh']} ({r['drawing_mode']})")
                print(f"      论点：{r['argues']}")
                print(f"      适用：{r['include_if']}")
                print(f"      排除：{r['exclude_if']}")
                print(f"      搭配模板：{', '.join(r['paired_templates'])} | 机关：{', '.join(r['recommended_devices'])}")
        if msgs:
            print(f"\n== Matched Empirical Plot Messages ({len(msgs)}) ==")
            for m in msgs:
                print(f"  [{m['id']}] {m['name_zh']} ({m['name_en']})")
                print(f"      论点：{m['argues']}")
                print(f"      适用：{m['include_if']}")
                print(f"      排除：{m['exclude_if']}")
                print(f"      推荐模板：{', '.join(m['recommended_templates'])} | 机关：{', '.join(m['recommended_devices'])}")
        return 0

    return 1


if __name__ == "__main__":
    sys.exit(main())

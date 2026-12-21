# Scientific workflow catalog: release routing

The earlier path-level records in [methods](SOURCES-methods.md), [graphics](SOURCES-graphics.md) and [evidence](SOURCES-evidence.md) document **historical** review decisions and original upstream locations. Translate their old local paths as follows. Licenses and authorship remain attached to the retained files; new entry points do not relicense them. The full release inventory is the normalized SHA-256 lock. The preceding 40 entry points and the workspace plotting guide were reorganized by function, not deduplicated by throwing away scripts or examples.

| Old skill(s) | Current entry | Retained tree below the entry |
| --- | --- | --- |
| research-workflows | supervisor/research-playbook | resources/research-workflows |
| sources | shared/evidence-discipline | resources/sources |
| scholar-evaluation | audit/pre-submission-review | resources/scholar-evaluation |
| analysis-report | experiment/evidence-chain | resources/analysis-report (reporting reference, not a result store) |
| statistical-conventions, statistical-power | experiment/statistical-rigor | resources/OLD-NAME |
| paper-lookup, liteparse | literature/research-lookup | resources/OLD-NAME (parsing is a lookup aid, not a skill) |
| figures, scientific-visualization, matplotlib, seaborn, schematics, plotly | figures/werden-plotting | references/OLD-NAME |
| workspace werden-plotting | figures/werden-plotting | references/plotting-core |
| generate-image, infographics | figures/concept-illustration | references/OLD-NAME |
| paper-writing, ml-paper-writing, markdown-mermaid-writing, research-grants | manuscript/paper-drafting | references/OLD-NAME |
| peer-review | manuscript/rebuttal-strategy | references/peer-review |
| latex-posters, pptx-posters | presentation/academic-posters | references/OLD-NAME |

Retained legacy entry files in the `resources` trees are named `METHOD.md`; those in the `references` trees are named `guide.md`. Companions remain relative to their respective guide. Other names either remain at the old location or are new local workflow entries. The new workflows implement the design's methodological descriptions; the following are design influences rather than newly imported code or licenses:

- [HKUSTDIAL Supervisor Skills](https://github.com/hkustdial/supervisor-skills): survey, idea and pre-submission reviews, drafting and figures.
- [Orchestra AI Research Skills](https://github.com/Orchestra-Research/AI-Research-SKILLs): divergent ideation and bounded iteration.
- [Weizhena Deep Research](https://github.com/Weizhena/Deep-Research-skills): survey synthesis.
- [Labrat](https://github.com/fcakyon/labrat): evaluation checks and reproduction.
- [Research Paper Writing Skills](https://github.com/Master-cai/Research-Paper-Writing-Skills): venue, story and figure planning.
- [Academic Humanizer](https://github.com/AIScientists-Dev/academic-humanizer): evidence-strength and language/meaning separation.
- Gebru et al., *Datasheets for Datasets*: dataset documentation.

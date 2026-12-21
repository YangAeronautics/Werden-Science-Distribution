# @werden-science/dsh-insights-view

## Overview

Registers two reversible contributions with the workbench’s client-side `werdenUi` service: «轨迹洞察» in the research capability library, and «轨迹与洞察» in Settings. The plugin contributes no DSH slots of its own. Its panels render on the workbench’s React root and use the owner-authenticated Werden Bridge; they are hidden when its Insights backend is unavailable. The view and backend bundle rows can be independently disabled.

## Model Experience

No model prompts, tools, or background inference.

#### KV Cache effect

No change to reusable prompt prefixes.

## Known Limitations and Deferred Work

- Diagnostics do not upload automatically. The download contains bounded, strongly anonymized records even when local traces include research text.
- Review suggestions, candidate diffs, and paired evaluation belong to the separately gated analysis phase.

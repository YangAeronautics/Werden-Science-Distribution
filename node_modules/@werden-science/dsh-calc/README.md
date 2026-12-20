# @werden-science/dsh-calc

## Overview

Global DeepSeek Harness plugin for exact arithmetic, unit conversion, and calendar dates. It registers `calc_eval`, `calc_convert`, and `calc_date` on `ctx.tools` and does not depend on any other Werden package. The science bundle does not load it; install the package on its own when a session should be able to calculate.

The behavior follows `@magpie-community/tools-calc` at `magpie-community/plugins@86298250`. See `NOTICE.md`.

## Model Experience

- `calc_eval` returns an exact rational (`3/10`) and a decimal for rational operations. Roots and fractional powers return a labeled approximation. `rounded: true` means the decimal was cut at `places`.
- `calc_convert` converts data, time, length, mass, angle, CSS, and temperature units. `value` may be an expression.
- `calc_date` adds calendar durations and reports the gap to a second date. A `1d` step keeps the local clock time across a daylight-saving change. Omitted timezone means UTC.

#### KV Cache effect

The plugin adds three tool schemas to sessions where it is installed. It does not insert a system-prompt section.

## Known Limitations and Deferred Work

- In `calc_eval`, `sqrt(x)` and fractional powers of nonnegative bases use floating point. The result includes `approximate: true` and omits `exact`. Unit conversion accepts only exact expressions.
- `maxBits` cannot be configured above 1,000,000, and expressions cannot be configured above 4096 characters.
- Preset assignment (experiment, math, writing) is not wired here. That waits on a separate host check and must not make the science bundle depend on this package.

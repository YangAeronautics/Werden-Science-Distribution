# @werden-science/dsh-science

## Overview

The bundle mounts the workspace, managed-session orchestrator, bridge and workbench, plus an independently switchable literature domain. The 13 team presets and one reserved `werden-topic-intake` task preset are declarations, not 14 active services. The task declaration includes only its persona, never filesystem, shell, skill or general-purpose tool defaults. The independent `werden-topic-sources` provider can be turned off without disabling ordinary sessions or confirmed questions. To rebuild their static declarations after changing the role matrix or canonical contracts personas, run `node packages/bundle/science/generate-patch.ts`. A registered domain and a durable session binding determine which research capabilities an Agent receives. Selecting the same preset in an ordinary DSH session does not confer a topic binding.

The supervisor isolates its platform shell executor so its five-second foreground budget does not change other presets. Job waits are also capped at five seconds. Literature includes file operations, local and web search, skills, and spawned subagents; spawned helpers use `standard`, not the managed session’s research authority. No borrowed per-session worktrees or private DSH APIs are needed.

### Provenance

- [Orchestration prototype, pinned reference](https://github.com/YangAeronautics/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/cordis.patch.yml#L125-L175): sandbox isolation, platform guards and foreground/job budgets.
- Published `@deepseek-ai/dsh-web-app` versions `0.2.2-rc.5` and `0.2.3-alpha.3`: the `standard` preset declarations establish the native file, skill, web and subagent module names. Source comparison is not a claim of runtime activation.

### Events and configuration

`emitLifecycleEvents` defaults to `true`. When enabled, mounting/disposal emits `werden-science/bundle-ready` / `werden-science/bundle-disposed`.

## Model Experience

Research tool definitions are attached to managed Agents, not registered globally by the bundle. Non-literature specialist rows reserve native identities; they do not invent missing domain backends.

#### KV Cache effect

The root row itself adds no prompt tokens. Each selected preset retains its own composition; tools and role text can change the prompt prefix inside affected sessions.

## Known Limitations and Deferred Work

The presence of a roster row does not establish that a domain is enabled, an external provider is reachable, or an LLM has completed a turn. Verify these separately.

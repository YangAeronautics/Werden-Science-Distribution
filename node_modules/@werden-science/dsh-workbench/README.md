# @werden-science/dsh-workbench

## Overview

Web Client bridge for the self-drawn Werden Science workbench:

- **Reversible surface toggle** anchored at DSH's bottom-left `sidebar.footer.action`: entering masks the host `sidebar` (`priority: -100`), registers the `werden-science` `main` panel and selects it; leaving returns the panel first, then disposes in reverse order and removes its style node. The host switching the active panel away also exits, and disposing the plugin mid-session runs the same cleanup through a `ctx.effect` disposer.
- **Host-native footer entry**: `src/client/entry.ts` renders the entry as the host's own footer action — a 42px transparent row (flask mark + `科研工作台`) that inherits the host font, reads `--dsw-alias-label-primary` / `--dsw-alias-interactive-bg-hover` with a `currentColor` fallback, tints on hover, rings on `:focus-visible`, and collapses to a 36px icon circle while the sidebar is in its 56px rail. This is the plugin's only permanent host-side node, so it is the one sheet scoped to `[data-werden-entry]` instead of `[data-werden-ui]` (that attribute is asserted absent after exit); every selector is namespaced to our own attribute and a unit test keeps it that way.
- **Two render roots**: the slot views only render empty containers with the host's React; the `ui-kit` client (`@werden-science/dsh-ui-kit`) opens one React 19 root on those containers and portals the Agent-UI workbench into them.
- **Host inputs & L-frame shell stay live**: `collapsed` follows the host sidebar slot, `onToggleSidebar` forwards to `ctx.layout.toggleSidebar()` (host contract H02), `colorMode` follows `ctx.theme`'s `theme/change`, active skin/mode `--sidebar` tokens project onto the host outer frame via `ctx.theme.overrideTokens` when available (host contract H53, reverted on exit), and the surface's exit action closes the science session.
- **One mount, one unmount**: `createSurfaceHost` (`src/client/surface-host.ts`) mounts only after both host containers exist, unmounts when either goes away, and never reuses a disposed surface.
- **Entry does not wait on the owner snapshot**: the click mounts the science surface on the same turn. `src/client/research-source.ts` reads the same-origin `/werden/api/snapshot` in the background (owner-only admission) and maps topics, canvas nodes, edges, session bindings and enabled presets into `ResearchSurfaceData` when the response arrives. Until that payload arrives, and when it is refused, times out (10s) or has no topics, the workbench stays on the empty real shell. The ui-kit client and the initial owner snapshot start loading when the footer entry is installed. If that snapshot fails, the open panel retries with its own disposable request signal. Node updates and proposal changes invalidate the workbench snapshot without reopening the surface.

### Scoped composer interactions (H61)

The remote handlers compare `ctx.sessions.scopeOf(this)` with the bridge-verified session currently displayed by the surface. A foreign request immediately continues the native waterfall. When the stock DSH handler already owns a request, its session-scoped pending card supplies the same composer through its published answer channel. This also preserves the Host claim and deadline on timed questions. Switching sessions releases the selected card subscription. A claimed approval stays with its original session across navigation. Removing or archiving the binding cancels all requests held for that session. Only the selected session can submit a decision.

The read-only topic observer checks the host’s elected pending interactions for bound sessions and reports only the session ID and operation label. It also lists locally held approvals. The observer releases all subscriptions when the topic changes or the workbench closes. It reads `uiSession.sessionStatus`, so the client plugin declares `uiSession` and `uiSession.sessionStatus` in `inject` as DSH 0.3/Cordis 4.2 requires for nested services.

The Desktop `0.2.2-rc.5` approval event accepts `allowed-once` and `rejected` as user decisions. The native card therefore only offers a one-time grant and refusal. Question replies carry the original ids and selected labels in `{ answers }`. See official `packages/interaction/{user-approval,user-questions}/src/types.ts` and `packages/client/{ui-approval,ui-user-questions}/src/client/index.ts` at `fcc0ad4621`.

## Model Experience

None, as `@werden-science/dsh-workbench` manages browser UI layout and surface mounting without contributing prompt prose or tool schemas.

#### KV Cache effect

Preserves existing reusable prompt prefixes.

## Known Limitations and Deferred Work

- **Partially wired** — Topics, canvas nodes, edges and presets come from the bridge snapshot. Screens whose host route is still missing stay empty and say so. The way back to DSH is the sidebar user-menu and the topbar return. The snapshot fills in after entry and follows the workspace event feed.
- **Real-host verification** — Unit tests cover the controller, surface host, snapshot mapping and jsdom mount/unmount. Whether the browser request is admitted as the owner, desktop hosts, real model turns and external services are `EXTERNAL_REQUIRED` until a recorded smoke run is committed under `scripts/` or `tests/`.

## Contract

- UI and bridge behaviour: [`docs/architecture/ui-framework-and-slots.md`](../../../docs/architecture/ui-framework-and-slots.md)
- Workbench props and mount seam: [`docs/architecture/research-workbench-contract.md`](../../../docs/architecture/research-workbench-contract.md)

## Topic entry and read-only session library

Each real DSH mount requests `initialView: 'topics'` from the existing UI kit. Topic lists occupy the registered science overlay; a selected conversation restores the ordinary split surface. Embedded consumers can still start at `home`. No additional host navigation rows or native rightbar registrations are made. The user-only catalog and source handling go through the same owner-admitted Bridge as the rest of this client. Leaving a topic cancels in-flight reads; leaving the global panel or disposing releases the roots and managed-session selection. Demo data is not an import source.

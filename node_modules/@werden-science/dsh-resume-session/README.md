# @werden-science/dsh-resume-session

## Overview

Global DeepSeek Harness plugin that copies a local Claude Code or Codex transcript into an existing DSH session log. The imported turns become ordinary session messages, so the next model request sees them as prior context and can keep talking and calling the session's own tools. This package registers no model tools. The science bundle loads it as `werden-resume-session`, and the workbench calls `ctx.foreignSessionImport`. Disabling that row leaves the import route in a visible `PLUGIN_ABSENT` state.

## Model Experience

There is no tool schema. A person imports one foreign session into a DSH session they already opened.

- Completed turns are appended as `user/message` and `assistant/message` events. User lines are marked `form: 'recall'`. Assistant lines record provider `imported` and the origin name, with a text stream that matches the imported text.
- If the transcript ends on a user turn, that turn is not copied into the closed history. It is sent with `sessionController.prompt` in `queue` mode, so the agent runs it against the imported context.
- An `instruction` is queued the same way after the whole transcript, including a trailing user turn.
- A transcript that already ends on an assistant reply is stored and left idle until the next DSH prompt. The result says `AWAITING_NEXT_MESSAGE`.
- Credentials are redacted before anything is written. A path that resolves outside the configured root is refused. A missing directory fails the import instead of creating an empty conversation.

#### KV Cache effect

Import appends surface messages, so later requests reuse the prefix only up to the first imported turn. The plugin adds no tool definition and no system-prompt section.

## Known Limitations and Deferred Work

- Only Claude Code JSONL transcripts and Codex rollouts (plain or `.jsonl.zst`, with optional `state_5.sqlite`) are recognized.
- Tool arguments and tool results from the foreign session are omitted. The DSH agent does not re-run those calls; it continues from the visible text.
- Codex rows that are not `response_item` messages are ignored.
- The imported assistant turns were not produced by the DSH model. Their provider is `imported`.

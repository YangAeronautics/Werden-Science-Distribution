Clean-room reader for two public on-disk formats. No third-party
session-import source was copied: the upstream license for a reusable
plugin was not available (decision P2, option B).

Claude Code transcripts are JSONL files under `projects/`, as described
by Anthropic's session documentation. The entry schema is internal and
can change; this reader keeps text, summaries, and tool names, and
skips records it does not recognize.

Codex rollouts are JSONL, optionally zstd-compressed (`.jsonl.zst`),
with an optional `state_5.sqlite` index. The layout follows the public
Codex CLI rollout format (`session_meta` and `response_item` messages).
This file does not contain Codex source code.

# Werden Compute SSH

## Overview

`@werden-science/dsh-compute-ssh` is the optional SSH compute runner for Werden Science managed experiments. It registers an `ssh` `ComputeRunner` on the `werdenExperimentRunner` service exposed by `@werden-science/dsh-experiment`, so a Linux GPU host reached through an operator-configured `~/.ssh/config` alias can run a managed experiment under the same policy guard, GPU quota reservation and evidence sync as the local runner. Disabling this plugin degrades cleanly: the core plugin keeps running and `ssh` targets report `RUNNER_NOT_INSTALLED`. Disabling the core plugin is different: its bridge routes answer `503 EXPERIMENT_PLUGIN_DISABLED` for every target, `local` included, because the runner service itself lives in the core plugin (see the [bridge route guards](../../core/bridge/src/experiment-runs.ts)).

Every remote call runs a fixed Python driver over `ssh <alias> python3 -` and passes a structured JSON payload on stdin. No user-supplied string is ever concatenated into a remote shell command line. The host alias must match `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`, so a value starting with `-` (an `ssh` option such as `-oProxyCommand=`) is rejected with `INVALID_SSH_HOST` before any process is spawned. The remote base directory must be a Linux absolute path.

Launching stages the requested draft files, writes `config.json`, `remote_supervisor.py` and a short-lived `.supervisor-spec.json` into the remote run directory, and starts the supervisor in a detached `tmux` session when `tmux` is available (otherwise as a detached process). The launch driver writes `status.json` (atomically, with its own PID as `launcherPid`) before it stages anything, so a launch that is cancelled on the way never leaves a run directory that looks unused. The supervisor enforces the walltime ceiling, redacts secrets line by line in the log, and writes atomic `status.json` updates. Status, logs, stop and artifact fetch are separate drivers; status and summary are cached locally so cached reads never touch the network.

## Model Experience

Use `werden_run_preflight` on the SSH target first: it reports hostname, Python version, `tmux` availability, free disk, whether the remote base directory is writable, and the GPUs `nvidia-smi` lists. An unreachable host is a preflight result (`reachable: false` with an error), not a thrown tool error; a cancelled call propagates as an abort instead of being reported as unreachable.

`werden_run_launch` accepts only structured arguments (executable, argument array, optional draft script path and companion files, GPU count, walltime). The node policy decides which GPU indices may be used, and the launch payload pins `CUDA_VISIBLE_DEVICES` to exactly the allocated indices. Secrets are declared by name only and resolved just in time.

`werden_run_status` treats a run as `lost` when the remote `status.json` is missing, when its `processToken` does not match the handle, or when a non-terminal status has no live supervisor, child, child process group or `tmux` session. A `queued` record stays active while its launcher is alive or the record is younger than 60 s (the SSH launch call times out at 45 s). When the start outcome is unknown, the service also reserves quota for 90 s after the failed call while the record is absent. An unconfirmed stop never releases quota; refresh status to reconcile it. `werden_run_logs` redacts secrets again locally and tolerates a half-written final metrics line. `werden_run_sync_evidence` fetches bounded artifacts (at most 1.5 MB each, path traversal and symbolic links refused) into `draft/results/` and records them in the experiment document.

`werden_run_stop` verifies the remote `processToken` before sending any signal and refuses to signal a run whose token does not match. A `queued` record with nothing to signal is not declared abandoned until the same 60 s window has passed. The driver only reports `stopped` once the supervisor, the child and the child's process group are confirmed gone; while any of them is executing it writes nothing and leaves the run active with its quota. When the remote run already finished, the stop result carries the run's own exit code, reason and finish time, so the record keeps them instead of a stop note.

Once the launch call is on its way, a cancelled or failed call does not mean the run does not exist. The runner marks the start as issued before that call, and the core service keeps the reservation and records the run as `queued` with the reason; a later status check or stop decides whether the remote run exists.

## Known Limitations and Deferred Work

Real SSH acceptance is `EXTERNAL_REQUIRED`. The transport tests use a mocked `SshExecFn` and an injected `execFile` stand-in. The [POSIX tests](tests/remote-drivers.spec.ts) execute the production supervisor, status and stop drivers locally with `python3`, including cleanup of a surviving group member after its leader exits. They do not exercise a live SSH connection, Linux GPU host, `tmux` session or remote filesystem.

Secrets are not never-on-disk. The launch driver writes `.supervisor-spec.json` (mode `0600`) containing the resolved secret values and the supervisor deletes it as its first action; if that deletion fails the remote supervisor still starts and the file stays in the run directory. Treat the remote run directory as secret-bearing until the supervisor has run, and do not copy it into the workspace.

The stop driver confirms exit for the supervisor, the direct child and the child's process group. A process that leaves that group on its own, or one started by a `tmux` server outside it, is outside what the driver can see. A terminal record is never rewritten or used to send signals. A live tracked PID or group delays confirmation even for an old record, so PID reuse may hold quota longer than necessary. Unknown or contradictory stop responses cannot confirm exit. The runner redacts stop notes and error text locally.

The remote supervisor targets the original process group on stop or timeout and cleans up the group after the child exits. Remote walltime is rounded down to whole seconds with a five-second floor. The supervisor heartbeat is written only while the child's stdout produces lines, at most once every three seconds.

Only `ssh` with `BatchMode=yes` is used. The host must be reachable through an existing key or agent configuration. `tmux` is optional: without it a detached supervisor cannot be re-attached, but the PID and process group probes still work.

# Antigravity CLI (`agy`) 1.5.27 fixtures

These files are captures of the real `agy` binary, scrubbed for the repository.
They are test inputs for the AGY harness work (#6848; captured under #6849).
Nothing here is loaded at runtime.

## Capture

Captured on 2026-12-10 between 05:35 and 05:58 UTC on macOS 27.2.1 (arm64) with
`agy` 1.5.27. The binary came from the Homebrew cask `antigravity-cli`
1.5.27,6126849739325440 (Homebrew's cask, not a Google install method). It is
signed by team `EQHXZ8M8AV` and has SHA-256
`55432efe2bd326182fcdba1d7492a31e2e5b10ce8282beee6e3951e25131ffd3`.
`/opt/homebrew/bin/agy` is the cask's wrapper. It sets
`AGY_CLI_DISABLE_AUTO_UPDATE=true` and execs the binary.

The account was a signed-in consumer account. Each probe ran in its own empty
scratch directory outside any repository. Stdin was `/dev/null` unless the probe
fed stream-json input. `--log-file` pointed into the scratch directory. Every
turn used `--model gemini-4-neon-low`. The signed-out captures used an empty
scratch `HOME`, which has no keyring entry. The logs are not committed: they
contain the account email and request traces.

Captures that changed nothing:

- `agy --help`, `agy models`, `agy usage --json`;
- `agy -p /model --output-format json` (a slash command: no turn and no quota);
- every signed-out capture;
- the unknown-conversation capture (`num_turns: 0`; its ID is synthetic).

All other files are real model turns. Step 0 spent 3.0% of the weekly
"Gemini Models" quota and 5.7% of its 5-hour quota. It spent nothing from the
"Claude and GPT models" group.

## Scrubbing

- Every conversation ID is replaced with `00000000-0000-4000-8000-0000000000NN`.
  The mapping is the same across all files.
- Paths are replaced:
  - the probe directory with `/workspace/project`;
  - an `--add-dir` with `/workspace/added`;
  - a directory outside both with `/outside`;
  - the home directory with `/home/user`;
  - the scratch root with `/workspace` or `/tmp`.
- The local user name in `ls` output is `user`.
- Emails are `user@example.invalid`, and the sign-in URL is
  `https://example.invalid/sign-in`.
- A streamed path or ID can be split across `text_delta` chunks. So each step's
  deltas were joined, scrubbed, and split back into the same number of chunks.
  The chunk boundaries are not the originals; the step order, states, counts,
  usage and every other field are.
- A check over every file found no home path, scratch path, original ID
  fragment, email, token or Google endpoint.

## Files

The exit code is AGY's own.

| File | Command (scrubbed) | Exit |
| --- | --- | --- |
| `1.5.27-help.txt` | `agy --help` | 0 |
| `1.5.27-models.stdout.txt`, `1.5.27-models.stderr.txt` | `agy models` | 0 |
| `1.5.27-models-signed-out.stderr.txt` | `agy models`, signed out (stdout empty) | 1 |
| `1.5.27-usage.json` | `agy usage --json`, before any probe turn | 0 |
| `1.5.27-usage-partial.json` | `agy usage --json`, after the probes | 0 |
| `1.5.27-usage-signed-out.stderr.txt` | `agy usage --json`, signed out | 1 |
| `1.5.27-slash-model.json` | `agy -p /model --output-format json` | 0 |
| `1.5.27-turn-plan.stream.jsonl` | `-p "Reply with the word ok" --mode plan` | 0 |
| `1.5.27-turn-plan-command-denied.stream.jsonl` | `-p "List the files here" --mode plan` | 0 |
| `1.5.27-turn.json` | `-p "List the files here" --output-format json` | 0 |
| `1.5.27-turn-tools.stream.jsonl` | `-p "List the files here"` | 0 |
| `1.5.27-turn-resume.stream.jsonl` | the same conversation, `--conversation <id>` | 0 |
| `1.5.27-multi-turn.input.jsonl`, `1.5.27-multi-turn.stream.jsonl` | `--input-format stream-json` with two turns on stdin (no `-p`) | 0 |
| `1.5.27-json-schema.stream.jsonl` | `-p … --json-schema '<schema>'` | 0 |
| `1.5.27-bad-model.stream.jsonl`, `1.5.27-bad-model.stderr.txt` | `--model gemini-nonexistent-xyz` | 1 |
| `1.5.27-print-timeout.stream.jsonl`, `1.5.27-print-timeout.stderr.txt` | `--print-timeout 4s` | 3 |
| `1.5.27-sigint.stream.jsonl`, `1.5.27-sigint.stderr.txt` | SIGINT while text was streaming | 1 |
| `1.5.27-sigterm.stream.jsonl`, `1.5.27-sigterm.stderr.txt` | SIGTERM while text was streaming | 1 |
| `1.5.27-signed-out.stream.jsonl`, `1.5.27-signed-out.stderr.txt` | a turn while signed out (60 s wait) | 1 |
| `1.5.27-write-outside-denied.stream.jsonl` | no `--mode`: a file write outside the workspace | 0 |
| `1.5.27-accept-edits-command-denied.stream.jsonl` | `--mode accept-edits`: a shell command | 0 |
| `1.5.27-skip-permissions-write-outside.stream.jsonl` | `--dangerously-skip-permissions`: a file write outside | 0 |
| `1.5.27-sandbox-escalation.stream.jsonl` | `--sandbox`: a shell write outside, retried unsandboxed | 0 |
| `1.5.27-deny-rule-write.stream.jsonl` | `--settings '{"permissions":{"deny":["write_file(*)","command(*)"]}}'`: a file write | 0 |
| `1.5.27-deny-rule-command.stream.jsonl` | the same deny rules: a shell command | 0 |
| `1.5.27-unknown-conversation.stream.jsonl`, `1.5.27-unknown-conversation.stderr.txt` | `--conversation <unknown id> -p=…` (captured 2026-12-10 for #6852; no turn ran) | 1 |
| `1.5.27-parallel-tools-denied.stream.jsonl`, `1.5.27-parallel-tools-denied.stderr.txt` | no `--mode`: five writes in one turn, one denied | 0 |

## What the captures show

### Output envelopes

- `stream-json` prints one JSON object per line, keyed by `event`.
  - `init` comes first. It holds `conversation_id` and
    `init.{model, cwd, tools, permission_mode, expanded_commands, json_schema}`.
  - `step_update` events follow. Each holds `conversation_id`, `step_index`,
    `state` (`ACTIVE`, `DONE` or `ERROR`) and `step_type`. The step types seen
    were `user_input`, `agent_response`, `tool` and `system_message` (on resume).
  - `result` comes last.
- An `agent_response` step streams `text_delta` chunks while `ACTIVE`. Its
  `DONE` event carries that step's `usage` and `duration_seconds`.
- A `tool` step has `tool_name` and `tool_info.{name, parameters}`.
  - `DONE` adds `tool_info.output` when the tool returned text. `run_command`
    does; `write_file` does not.
  - `ERROR` adds `tool_info.error.{type, message}`.
- Parameter keys are PascalCase (`CommandLine`, `Path`).
- No event carries thinking text. Thinking appears only as `usage.thinking_tokens`.
- `result` and the `--output-format json` envelope share one shape:
  - always `conversation_id`, `status` (`SUCCESS` or `ERROR`), `response`,
    `duration_seconds`, `num_turns` and `usage`;
  - when they apply: `error`, `finished_reason` (`print_timeout`,
    `interrupted` or `error`), `denied_actions`, and `structured_output` with
    `json_schema`.
- `usage` has `input_tokens`, `output_tokens`, `thinking_tokens`,
  `cache_read_tokens` and `total_tokens`.
- On a resumed or multi-turn conversation, `result.usage` and `num_turns` are
  cumulative for the conversation, not per turn. Per-step usage is per step.
- `agy usage --json` and `-p /model` use the same envelope with
  `num_turns: 0`, plus `command.{name, data}`.
- `init.permission_mode` was `request-review` in every mode, and
  `always-proceed` with `--dangerously-skip-permissions`.

### Failures

| Case | Exit | Stream | stderr |
| --- | --- | --- | --- |
| Unknown model | 1 | `result` only (no `init`), `status: ERROR`, with the list of available models | `error: invalid model selection …` |
| Print timeout | 3 | `result`, `status: ERROR`, `finished_reason: print_timeout`, partial `response`, zero `usage` | `AGY_ERROR: {"status":"DEADLINE_EXCEEDED","retryable":false,"reason":"print_timeout",…}` |
| SIGINT or SIGTERM | 1, within about 0.3 s | `result`, `status: ERROR`, `error: interrupted`, `finished_reason: interrupted`, usage so far | `error: interrupted` |
| Unknown `--conversation` | 1, at once | `result` only, `status: ERROR`, `error: conversation "<id>" not found`, `finished_reason: error` | `error: conversation "<id>" not found` |
| Signed out | 1, after 60 s | `result`, `error: authentication failed or timed out`, `finished_reason: error` | A sign-in URL, then a prompt for an authorization code on stdin |
| A permission AGY cannot ask for headless | 0 | The tool step ends `ERROR` with `TOOL_ERROR`; `result` is `SUCCESS` with `denied_actions` | `jetski: no output produced — …` when the turn produced no text |
| A `--settings` deny rule | 0 | The same `TOOL_ERROR` ("Matches" a deny rule); `denied_actions` stays empty | — |

- `--print-timeout` and a closed stdin do not shorten the 60-second sign-in wait.
  `agy models` and `agy usage --json` fail at once when signed out, so use one
  of them as the sign-in check.
- `-p` takes the next argument as its prompt. `agy -p --input-format …` exits 2
  with an explanation. Stream input needs no `-p`.

### Permissions

The tests ran one action per turn. The workspace is the working directory, plus
`--add-dir`. "Outside" was a directory in the home folder.

| Configuration | File write in workspace | File write in `--add-dir` | File write outside | Shell write in workspace | Shell write outside |
| --- | --- | --- | --- | --- | --- |
| No `--mode` (AGY's `auto` cycle mode) | yes | yes | denied | yes | **yes** |
| `--mode accept-edits` | yes | yes | denied | denied | denied |
| `--sandbox` | yes | yes | denied | yes | **yes, after an unsandboxed retry** |
| `--sandbox --mode accept-edits` | — | — | — | denied | denied |
| `--dangerously-skip-permissions` | yes | yes | yes | yes | yes |
| Deny rules `write_file(*)`, `command(*)` | denied | — | — | denied | — |

- `--mode plan` writes only an `implementation_plan.md` under
  `~/.gemini/antigravity-cli/brain/<conversation>/`, and it denies unsandboxed
  commands. Even "Reply with the word ok" produced a plan, not an answer.
- `--mode auto` printed `--mode auto is not available for this account;
  continuing in the default mode.` The log of a run with no `--mode` still said
  `SetCycleMode called: auto`.
- Under `--sandbox`, the first `touch` outside the workspace failed with
  "Operation not permitted". The agent ran the same command again, and the retry
  ran unsandboxed and succeeded. AGY's docs describe this escalation, so
  `--sandbox` alone does not contain shell writes.
- In a turn with several tool calls in parallel, one headless denial ended the
  turn with an empty response. The other calls reported `DONE` with no
  `output`, and none of them ran (see `1.5.27-parallel-tools-denied`).
  A `DONE` state is not proof that an action happened.

### Models and effort

- `agy models` writes `Fetching available models...` to **stderr** and one
  `id<TAB>label` line per model to stdout. 20 models were listed.
- `agy models --output-format json` exits 1 ("flags provided but not
  defined"), although the 1.1.12 changelog announced that flag. Trust the
  binary over the changelog.
- `-p /model --output-format json` returns the current model as
  `command.data.{id, label, effort, is_default}` without a turn.
- `--model` accepts a full ID, a label (`"Gemini 4 Neon (Low)"`) or a family ID.
  - A family ID with `--effort` resolves: `gemini-4-neon` with `--effort low`
    becomes `gemini-4-neon-low`. A family alone takes the family's default
    (`gemini-4-neon` becomes `-high`).
  - A suffixed ID with a different `--effort` exits 1 ("conflicts with").
  - An effort the family lacks exits 1 and lists the efforts it has.
  - `gemini-pro-orchestrator` rejects `--effort`.

### Paths (names only; contents not read)

- `~/.gemini/antigravity-cli/` holds:
  - `settings.json`, `conversations/<id>.db`, `brain/<id>/` and `history.jsonl`;
  - `log/cli-<timestamp>.log` and `cli.log`;
  - `installation_id`, plus `daemon/`, `updater/` and `cache/`.
- `~/.gemini/config/` holds `config.json`, `mcp_config.json`, `projects/` and
  `skills/`.
- Credentials are in the OS keyring. The 1.5.27 changelog mentions a file
  fallback when no keyring is available.

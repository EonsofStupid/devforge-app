# Benchmark plan

No token-saving percentage is claimed. Compact outputs and a single discoverable
tool reduce payload surface by design, but actual model tokens and task success
must be measured. Bytes are not tokens.

Use pinned repositories and equivalent tasks: reference discovery, same-file
semantic rename, cross-file rename (currently unsupported), literal replacement,
import-aware move (currently unsupported), and diagnostics after an edit. Include
unicode, comments/string false positives, generated files, stale edits, provider
absence and broken builds. Record unsupported cases as unsupported, never success.

Compare a plain agent, Serena at a recorded version, and DevForge using the same
model, tokenizer, prompts, language servers and machine. Separate warm and cold
runs; record duplicate language-server process counts. Randomize run order and
repeat. Store raw traces with secrets/source redacted and a fixed expected patch.

Capture: input/output tokens including tool definitions, tool calls, bytes,
latency p50/p95, provider startup/index time, files read, edit correctness against
the expected patch, fresh compile/test outcomes, undo behavior and total cost per
successful task. Report median and spread, failures and exclusions. Do not compare
latency from mocked provider tests with a real IDE run.

Suggested result columns: revision, task, adapter, model, tokenizer, warm, inputTokens,
outputTokens, calls, responseBytes, elapsedMs, servers, exactPatch, buildPassed,
status, environment. A future CI job can emit these after real-provider fixtures
exist; no fake benchmark data is included here.

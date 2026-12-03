# DevForge

AI reasons about intent; DevForge executes established engineering operations.

This is the first working slice of a provider-independent IDE MCP, with Eclipse
Theia as its first adapter. It extends upstream Theia without a fork and uses the
IDE's existing Monaco language providers. It starts no language servers itself.
It is an early single-user local prototype, not a hosted multi-tenant service.

## Run

Use Node 22 or 24 and npm. Native dependencies may require a compiler toolchain;
this checkout was validated with Node 24 on Windows. From the repository root:

```sh
npm ci
npm test
npm run ide:build
```

The root npm workspace shares one Theia dependency tree; do not install a
separate dependency tree under apps/ide. Set `DEVFORGE_MCP_TOKEN` to a fresh random secret of at least 32 characters, then
run `npm run ide:start -- /absolute/path/to/workspace`. The application binds to
127.0.0.1. Open the printed local URL. Use exactly one workspace folder, trust it,
and open a file before operating on it. In PowerShell, set the token with:

```powershell
$env:DEVFORGE_MCP_TOKEN = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
npm run ide:start
```

Connect an MCP client to `http://127.0.0.1:3000/mcp` using Streamable HTTP with
`Authorization: Bearer <your token>`. Browser-origin requests are rejected.
Theia appends an IDE-window delegate ID to `devforge_ide`; discover the full name
with `tools/list`. Never assume the suffix is stable. Keep one IDE window open.
Theia 1.77 wraps frontend results as JSON text in MCP `content`; parse that JSON
and inspect its `status` and `code`. The standalone SDK test also checks
`structuredContent`, but production Theia does not preserve that field.

Example arguments to the discovered tool:

```json
{"request":{"operation":"capabilities","uri":"file:///absolute/workspace/example.ts"}}
```

Then call `text.replace.preview` with `uri`, `literal`, and `replacement`. Review
the returned ranges and replacement text; call `edit.apply` with its `changeId`.
The IDE asks the developer to approve access for each call and separately confirms
an edit. A stale, expired, declined or reused preview cannot be applied. Changes
are native undoable editor edits; save through the IDE. Auto-save remains an IDE
setting, so `persisted: false` means DevForge makes no persistence guarantee.

## Actual scope

| Operation | Implemented behavior |
| --- | --- |
| `capabilities` | Discover contract, provider availability, scope and limits |
| `text.search` | Case-sensitive, non-overlapping literal matches in one loaded document |
| `text.replace.preview` | Literal replacement preview; no mutation until apply |
| `symbol.references` | Existing Monaco reference providers; workspace-filtered results |
| `symbol.rename.preview` | Existing rename provider; only plain edits to the same loaded document |
| `code.diagnostics` | Current marker snapshot; not a fresh compilation guarantee |
| `edit.apply` | Human-confirmed, version-checked, one-shot native edit |
| `workspace.move` | Explicitly unsupported, including import updates; no raw move fallback |
| Cross-document rename, code actions, recursive search | Explicitly unsupported in this slice |

The minimal IDE ships no language extensions. Semantic operations require a
provider installed by an adopter; discovery reports false when absent. Literal
operations do not pretend to be semantic refactoring. There are no VS Code,
JetBrains or headless adapters yet. There is no model-provider dependency.

## Layout

`apps/ide` composes the optional OSS IDE. `packages/contracts` defines the adapter
boundary; `capabilities` owns planning and limits; `mcp-server` owns the compact
tool contract; `adapters/theia` binds native services; `permissions` owns scope
and transport checks. Tests cover contract behavior and real MCP SDK exchange.
No empty future adapter packages or proprietary service stubs are included.

See [architecture](docs/architecture.md), [security](docs/security.md),
[upstream audit](research/upstream-audit.md), [validation](docs/validation.md),
[benchmark plan](benchmarks/README.md), and [notices](THIRD_PARTY_NOTICES).

## License status

Original DevForge source is **MIT licensed**. The contracts and adapters form an
optional OSS layer, separate from any proprietary service; no proprietary service
is implemented or required here. Upstream licenses remain in force, including
Theia's covered-source and notice requirements where applicable.

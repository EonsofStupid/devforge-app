# Connect an assistant to DevForge

DevForge's VS Code extension exposes a local, authenticated MCP endpoint. The
assistant can discover workspace documents and request that a plan or ADR be
opened for review. The developer reviews and saves or cancels in VS Code. An
assistant may use the tools when prompted; automatic tool selection depends on
the client and its instructions and is not guaranteed by the extension.

Install the VSIX, open a trusted local workspace in VS Code and keep VS Code
open. The connection's port and secret change when the bridge restarts; copy a
fresh configuration for each client when that happens. The copied configuration
contains a secret. Do not post it or commit it to a repository.

## Codex desktop and CLI

In VS Code run **DevForge: Copy Codex MCP Configuration**. Add the copied TOML
to Codex's user configuration, preserving any existing server entries. Reload
or restart the client as needed. This config uses the documented local HTTP
MCP settings and extends the tool timeout for a human review. Ask Codex, for
example: “Use DevForge to open `docs/plan.md` for me to review.”

Reference: [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)
and [configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference).

## Claude Desktop

In VS Code run **DevForge: Copy Claude Desktop MCP Configuration**. Merge the
copied `devforge` entry into Claude Desktop's local MCP configuration; preserve
your other entries. Restart Claude Desktop and ask it to use DevForge to review
the workspace plan. The packaged stdio relay uses VS Code's existing runtime,
so it does not download a runtime or libraries. Keep VS Code and the bridge
running. This is a local-server configuration, not Claude's cloud-hosted
remote connector: a cloud connector cannot reach your loopback address.

See [Claude Desktop local MCP servers](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop)
and [remote connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).
Claude Desktop itself was not available for an end-to-end test on this machine.

## ChatGPT

ChatGPT's in-chat app is a separate integration surface. Its custom app flow
uses a reachable MCP service or a supported secure tunnel; the VS Code
extension's loopback endpoint cannot simply be pasted into ChatGPT. The app
also needs an MCP Apps UI to render the review inside chat. Do not expose the
local IDE endpoint directly to the internet. Follow the separate ChatGPT app
[draft review example](chatgpt-app.md) and its verification status before connecting it.

References: [MCP server and UI quickstart](https://developers.openai.com/plugins/build/app-quickstart),
[secure MCP tunnels](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels),
and [desktop-only plugins](https://developers.openai.com/plugins/deploy/desktop-only).

## What the IDE tools do

- `ide_list_review_documents` lists up to 50 Markdown and text workspace paths.
- `ide_review_workspace_file` opens an existing workspace-relative file for a
  local user decision; specify the workspace folder for a multi-root workspace.
- `ide_review_document` accepts a local file URI for clients that already have one.

The review result is compact and reports save or cancellation and whether the
document changed; it does not return the edited document. Saving rechecks the
source version and content, but does not lock out simultaneous external writes.
Ask the client to read the file afterward when it needs the revised content.

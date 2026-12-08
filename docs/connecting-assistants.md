# Connect an assistant to DevForge

DevForge's VS Code extension exposes a local, authenticated MCP endpoint. The
assistant can discover workspace documents and request that a plan or ADR be
opened for review. The developer reviews and saves or cancels in VS Code. An
assistant may use the tools when prompted; automatic tool selection depends on
the client and its instructions and is not guaranteed by the extension.

Install the VSIX, open a trusted local workspace in VS Code and keep VS Code
open. The connection's port and bearer secret change when the bridge restarts.
The original connection configurations require a fresh copy; the experimental
paired relay can discover a restarted bridge after it is started again. Copied configuration
contains a secret. Do not post it or commit it to a repository.

## Codex desktop and CLI

For experimental pairing, run **DevForge: Copy Paired Codex Configuration** and
add the copied TOML to the user's configuration without removing other entries.
Restart Codex. After pairing, trusted single-folder workspaces attempt to restore
the bridge on startup. The installed Codex app-server was tested in an isolated
profile; a desktop chat and complete VS Code process restart remain unverified.

In VS Code run **DevForge: Copy Codex MCP Configuration**. Add the copied TOML
to Codex's user configuration, preserving any existing server entries. Reload
or restart the client as needed. This config uses the documented local HTTP
MCP settings and extends the tool timeout for a human review. Ask Codex, for
example: “Use DevForge to open `docs/plan.md` for me to review.”

Reference: [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)
and [configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference).

## Claude Desktop

For experimental pairing, run **DevForge: Copy Paired MCP Relay Configuration**
and merge its `devforge` entry into the existing local Claude Desktop config.
The bridge attempts to restore after restarting VS Code. Claude Desktop has not been tested.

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

- `ide_native_search_review` requests a native VS Code search and opens the
  reviewed results in a separate VS Code window when the experimental patched
  Code - OSS workbench is running. `ide_native_search_status` returns the local
  decision and compact outcome. A person must confirm replacement locally.
  Stock VS Code does not expose the workbench hooks required by this flow, so
  the tool reports unsupported there. A real editor test covers per-file and
  all-file approval on a disposable project copy. In an isolated protocol test,
  the installed Codex app-server discovered the bridge, requested native review
  and received its cancellation status. This did not run a model or demonstrate
  a call from a Codex or ChatGPT desktop conversation.
- `ide_preview_workspace_replace` requests a separate-window review for a
  literal find and replace. The assistant gets a request ID, not approval; the
  user chooses to scan and then may apply. `ide_workspace_replace_status` takes
  the request ID and reports compact progress, affected paths and outcome.
  This flow has been exercised in an isolated VS Code host using an MCP client
  and simulated surface decisions. An installed Codex app-server also issued
  the request and retrieved the result from the isolated VS Code host. The
  separate window was exercised visually with fixture data; actual Codex
  desktop/CLI chat use still requires verification. Status includes `termsChanged` if the
  person changed the requested terms; it does not return those terms or file
  contents to the assistant.
- `ui_present_document` accepts a versioned `plan` or `adr` signal with a fresh
  UUID, title, Markdown content and optional workspace name. The separate review
  returns the same request ID and the decision, plus text only when edited. An
  assistant must explicitly invoke it; installing the VSIX alone does not
  intercept plans in other clients. The user may opt out of future reviews of
  that type in the workspace, producing `not_presented`, not approval.
- `ui_review_plan` sends a proposed plan as bounded Markdown to the separate
  DevForge window and waits for the person's approval or rejection. It returns
  edited text only when changed; approval neither writes a file nor authorizes
  execution. The user can hide later plan reviews for this workspace and can
  restore them with **DevForge: Reset Review Preferences**. A hidden review
  returns `not_presented`, not approval.
- `ide_list_review_documents` lists up to 50 Markdown and text workspace paths.
- `ide_review_workspace_file` opens an existing workspace-relative file for a
  local user decision; specify the workspace folder for a multi-root workspace.
- `ide_review_document` accepts a local file URI for clients that already have one.

The review result is compact and reports save or cancellation and whether the
document changed; it does not return the edited document. Saving rechecks the
source version and content, but does not lock out simultaneous external writes.
Ask the client to read the file afterward when it needs the revised content.

In extension-development mode or the internal build, the separate window's **Developer trace** toggle shows the bounded in-memory
review lifecycle: requested, renderer-acknowledged presented, and final outcome
or error, with request ID and elapsed time. It does not record document text,
paths, tokens, model cost or arbitrary assistant activity. The trace is not
persisted and the 200-event bound means duplicate-ID detection is not durable.

## Agent plugin and bridge status

The product needs an assistant-side plugin that discovers and authenticates a
running DevForge host, reconnects safely after restarts, and makes the tools and
signal guidance discoverable. The existing manually copied configuration and
relay are a first local bridge, not that finished plugin. The paired relay reads
an AES-GCM encrypted endpoint announcement. Its pairing key is held by VS Code's
secret storage and copied into client configuration. Treat that configuration
as a secret: anyone with it can access this local bridge. This is not per-client
authorization. Newly copied configurations select an encrypted announcement
matching the client's working directory and fail closed if multiple live windows
match. The upgraded stable relay also discovers the registry for older paired
configurations. If no registry is present, those configurations retain the
legacy last-publisher behavior. Older versioned relay paths may require recopying.
After initial pairing, trusted single-folder local workspaces attempt automatic
startup. A full VS Code process restart has not been verified: this machine's
isolated test profile used in-memory storage while other VS Code windows were open.
Starting with 0.1.13,
the relay entry point lives in stable extension storage; compatible updates
switch content-addressed relay assets while preserving that entry point. A
configuration copied from 0.1.12 or earlier must be recopied once to migrate.
Moving VS Code, changing profiles, deleting extension storage, or changing its
runtime executable can still require re-pairing. A local plugin package and actual
desktop client integrations still need implementation and end-to-end validation.

OpenAI documents both [desktop-only plugins](https://developers.openai.com/plugins/deploy/desktop-only)
and [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)
for different deployment contexts. They have different installation and access
requirements; desktop-only public submissions currently require approved-partner
access. Tunnel availability depends on the user's organization and workspace.
Do not assume either route is configured or expose the local IDE endpoint publicly.

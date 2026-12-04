# DevForge extension

Install the VSIX in VS Code using **Extensions: Install from VSIX…**. Open a
trusted workspace, then run **DevForge: Open Workspace** from the command
palette. Choose a workspace document to review, edit and save; use headings
to navigate. The search controls open VS Code's native Find and Replace with
the terms filled in. Opening search does not apply a replacement.

Run **DevForge: Start MCP Bridge and Copy Configuration** to start an opt-in,
loopback-only MCP endpoint. Its URL and bearer token are copied to the clipboard.
Add the URL and Authorization header to an MCP client that supports authenticated
Streamable HTTP. Client configuration formats differ; the copied JSON is a
starting point, not a claim that every client accepts that exact format. The
token is regenerated when the bridge stops and starts; copy the new config.
Use **DevForge: Stop MCP Bridge** to stop it. Treat the copied token as a secret.

The current MCP tools discover capabilities, open the DevForge UI, request a
learning modal or guided Find and Replace, open native workspace search, request a document review, and
ask the IDE's existing reference provider for results. Document review waits
for the developer to save or cancel and returns a compact outcome. There is no
silent replacement, arbitrary command execution, cross-file rename or move.
The guided Find and Replace presents the proposed terms and waits for the user
to choose whether to open the native search. Its MCP acknowledgement means the
guide was requested, not that a search or replacement was completed.

Workspace review checks the source version and content before applying an
editor edit and saving. This is a best-effort precheck, not an atomic transaction
against simultaneous external changes. The VSIX contains its Svelte UI and
extension JavaScript; no npm install or library download is required to run it
inside the editor.

Theia compatibility and specific Codex and Claude integrations have not yet
been verified. See the repository documentation for tests and limitations.

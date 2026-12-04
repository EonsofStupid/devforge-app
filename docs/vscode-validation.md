# VS Code extension validation

The VSIX is a first working slice of DevForge, not the complete product. Its
Svelte interface is displayed in a VS Code webview editor; the document-review
dialog is modal within that webview, not an overlay over the entire workbench.

## Verified locally

- The bundled VSIX was installed into an isolated extension directory with
  VS Code 1.107.1. The installed package was then loaded in a separate VS Code
  extension-host test workspace and profile.
- The host test activated the extension, checked its registered commands,
  exercised the editor's reference provider, opened a review, submitted a
  simulated webview save event and verified the file was saved to disk. It
  opened native workspace search and initialized and called the authenticated
  MCP endpoint in the real extension host.
- The compiled Svelte interface was also exercised in a local browser harness
  with a simulated editor API. This covers its modal and edit interactions,
  but is not an end-to-end test of an actual webview message round trip.
- The repository test suite includes real MCP SDK clients, reconnection, bearer
  authentication, origin checks and token rotation.

## Boundaries and next work

The local endpoint is opt-in, bound to loopback, authenticated with a random
bearer token, and rejects browser origins. A user should keep its configuration
secret. The document review requires a trusted workspace and checks file scope,
version and content before saving. Those checks are not atomic against external
writes. The endpoint is not a multi-user isolation boundary.

Find and Replace opens the native VS Code view with the requested terms; it does
not apply replacements. Reference results depend on installed language
providers. Multi-file review, semantic rename, file moves with import updates,
arbitrary scripted editor actions, full A2UI interoperability, and demonstrated
token savings are not implemented in this extension. Specific Codex and Claude
client connections have not been verified.

Theia's VS Code-extension compatibility varies by API and has not been tested
for this VSIX. A trial of adding its plugin host to the existing app failed to
build on Windows due to an unresolved `@vscode/windows-ca-certs` dependency;
those trial dependencies were removed to preserve the existing Theia build.
The existing Theia adapter is a separate implementation.

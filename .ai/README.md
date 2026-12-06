# Project development context

This directory holds project-specific guidance and development integration data.
`intent.md` describes the product; `workflows/` defines how changes are assessed;
`decisions/` records boundaries; and `plans/` tracks execution and evidence.
Implementations belong with the feature that owns them, not in a speculative
tree of empty technology folders. Platform-specific entry points are exceptions
when the platform requires a particular location.

`chats/` is local, ignored raw input received by enabled integrations. Existing
`sessions/` remains private and untouched. Neither directory proves complete
capture. Prompts may contain secrets: files are unencrypted, protected only by
the local filesystem, and can be deleted by the project owner. Do not add them
to commits, telemetry, examples or model context without an explicit decision.
No retention, redaction, backup or cross-client capture service is implemented.

See [development workflow](workflows/development.md), [boundary decision](decisions/0001-development-pipeline.md),
and [implementation plan](plans/development-pipeline.md).

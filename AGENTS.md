# DevForge engineering contract

- Preserve existing work. Use dedicated branches; never force-push.
- Read README, research/upstream-audit.md and docs/security.md before changes.
- Keep IDE-neutral contracts free of Theia/model-provider imports.
- Reuse registered IDE providers. Do not start a duplicate language server.
- Never substitute literal edits for semantic rename or raw moves for import-aware moves.
- Add capabilities only with tested implementations; return explicit unsupported results.
- Keep edits previewed, bounded, version-safe, scoped and human-approved.
- Document real validation and failures. Do not claim benchmark savings without data.
- Keep copied code and dependency license provenance explicit.
- Run npm test and the relevant application build before uploading changes.

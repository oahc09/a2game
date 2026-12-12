# Agent-first P0 · 2026-12-12

The two candidate packages @a2game/cli and @a2game/mcp carry the same built internal modules. Only a2game and a2game-mcp are entry points. No public JS API. Both are local tarball candidates at 1.0.0. Namespace ownership is UNKNOWN. Root and integration packages stay private and the root runtime lock stays intact.

GameSpec and capability protocol stay 0.1.0. Keep MCP contract v1, old statuses, pointers, repair hints, case budgets and opt-in provider routing. CLI v1 envelopes are opt-in. Breaking changes require a new contract version and explicit migration. No change to historical game, G3 or device gates.

Linux x64 Node 24 is the initial package target. See support-matrix.json for untested targets. No Python, game SDK, browser, provider or secret is needed for discovery, full validation, headless test, state inspection and JSON content export. Browser preview and visual inspection require the separately provisioned trusted SDK profile and have independent evidence. Source checkout developers install both existing locks. Python is an optional oracle for parity.

Keep all versioned resources in the package. Resolve mutable paths below A2GAME_STATE_DIR (absolute), defaulting to a user-local state root for installed packages. MCP response paths including lifecycle and exports are relative to that state root. Source runs without an override retain the checkout layout. Never infer write access from package location.

Measure elapsed time with a monotonic clock from the first quickstart operation through successful receipt of list_capabilities. Include package fetch, install, configuration, process startup, handshake and call. Track Node and host setup separately. Artifact time runs from submission to successful validated/tested output, excludes installation. Retain every failed trial. Three fresh caches per real host and OS, each within 300 seconds, are required before READY. Public re-installation is a separate RELEASE gate.

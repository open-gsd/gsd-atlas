# ADR: SDK Catalog built from the developer's tools

- **Status:** Proposed (2026-12-21). Atlas is alpha; this record is an open proposal.
- **Issue:** [#33](https://github.com/open-gsd/gsd-atlas/issues/33)
- **Part of:** [30-atlas-module-map](30-atlas-module-map.md)
- **Built on:** [PRD](../PRD.md) sections 4.1, 5 and 8; `docs/SDK-PROVIDERS.md` (research)
- **Checked against:** `main` at 417b812

## Context

Three modules need SDK facts: the Rulebook checks availability and deprecation against the environment profile, the Code Map matches the SDK symbols code uses, and the Guide answers "how do I do this here". The first environments are TypeScript (gsd-core) and the full Apple SDK set. The Open GSD team ruled that Atlas never ships a corpus: "never ship a corpus, built from developers tools only".

## Decision

1. **One module, the SDK Catalog.**
   - `lookup(symbol, sdkId) → SdkSymbol`: declaration, availability per platform (introduced, deprecated, obsoleted, renamed, with the replacement), privacy reason category, source and the date read.
   - `build(profile) → BuildReport`: builds or refreshes the facts for the SDKs a profile names.
2. **Facts are built on the developer's machine, from the developer's tools.** Nothing is shipped or redistributed. Apple's site terms bar copying, so Atlas stores facts, ids and links and quotes briefly.
3. **SDK providers are a real seam:**
   - **Apple:** the installed SDKs (`xcrun --show-sdk-path`, `SDKSettings.json`, `.swiftinterface`, `swift-symbolgraph-extract`), the documentation JSON behind each developer.apple.com page, and Xcode MCP (`xcrun mcpbridge`) where Xcode is running.
   - **Node and TypeScript:** the installed compiler's `lib.*.d.ts`, `@types` packages and nodejs.org `all.json`.
   - **A Mac runner snapshot:** a server deployment imports Apple facts built on a Mac, keyed by SDK id.
   - Recorded fixtures in tests.
4. **Every fact counts as an exact fact for the Rulebook,** including structured fields read from the web; the installed SDK wins where they disagree ([32](32-rulebook-and-rule-lifecycle.md), the Open GSD team, 2026-12-21).
5. **SDK ids** carry platform, version, build and variant, so betas and variants never collide. Symbol keys are meaningful only within one SDK id.
6. **Refresh** uses `ETag` and `Last-Modified` where the source offers them, so a check that nothing changed is cheap.
7. **Storage** is SDK catalog tables in the Fact Store, shared per machine by SDK id in the solo runtime ([16](16-host-process-model.md)).

## Consequences

- Answers depend on which SDKs are installed; a missing Xcode or SDK puts rules under `unchecked` rather than guessing.
- Apple documentation JSON is undocumented and can change; its adapter has contract tests against recorded pages.
- More languages join through the same provider seam.

Sources: PRD sections 4.1, 5 and 8; `docs/SDK-PROVIDERS.md`; the Open GSD team's answers of 2026-12-21.

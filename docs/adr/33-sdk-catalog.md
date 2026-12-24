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

## Amendment 2026-12-23: Node and TypeScript facts as built (Proposed)

Phase 5 built the Node and TypeScript provider. This section says what the code does. The Apple providers and the runner snapshot are not built.

1. **Symbol keys** are `<module>` or `<module>#<member path>`, where the module is `node:<name>`, `global`, `lib` or a package specifier. An instance member, an instance property or an event holds a second `#`. No import produces such a key, so a call on an instance is not checked against it.
2. **SDK ids** are `<platform>:<version>[+<build>][~<variant>]`, and no part holds `:`, `+` or `~`. Node is `node:<release>`, the installed compiler's library `typescript:<version>~<variant>`, and an installed `@types` package `types/<name>:<version>`.
3. **Which lines are read.** For Node, the newest release of each release line that the `engines` range of the confirmed profile reaches, from `all.json`. For TypeScript, the library files that `lib` or the target names, from the installed compiler, and the installed `@types` packages.
4. **Stability** comes from the entry, else its class, else its page. A level taken from the page is used over several lines only when the lowest line of the range states one and the newest line does not differ from it in the major level. Otherwise it is unknown. Unknown is not a break (decision 5 of [32](32-rulebook-and-rule-lifecycle.md)).
5. **Limits of the stability facts.** A level is that of the newest release of a line, not of every release in it. Members under a section whose level differs from the page's get no page level. A submodule whose members are headed with the parent module's name has no rows of its own. A page level that an older line took from one member still counts in a range of that line alone.
6. **`.tsx` files are not parsed**, so no SDK fact is checked against them.
7. **Refresh** (decision 6) is a conditional request with the `ETag`; `Last-Modified` is not used. A resident host rechecks once a day. A release that is held is not read again. A source that fails, or a document with far fewer entries than the one held before, leaves the earlier facts in place and is listed.
8. **Storage** is the catalog database of [7](7-fact-store-interface.md), shared per machine by SDK id. Reading Node's data is the network read of [3](3-trust-boundaries.md).

Sources: [PRD](../PRD.md) sections 4.1 and 5; `src/sdk/`, `src/host/facts.ts`.

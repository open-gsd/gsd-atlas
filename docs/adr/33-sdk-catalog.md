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

## Amendment 2026-12-24: reading the whole Node document (Proposed)

Phase 5 then closed gaps in how the Node document is read. This section says what the code does, and which points of the amendment of 2026-12-23 it replaces.

1. **Below a member.** What stands below a property or a method has a row when code reaches it by that name. An option of a function has none.
2. **One key for one API.** A part of a module that is a module itself has the key of its own module, such as `node:util/types#x`. A second specifier of a module has its own rows, copied from the first. Where the document has a row of its own for the second specifier, that row stands. The strict names of `node:assert/strict` stand for the strict functions. A module that is one of its own exports, such as `node:events` with `EventEmitter`, has its members under that export too.
3. **Fixed tables.** An exported object whose members stand in a class or a section, and a global that a module exports, have rows from fixed tables of Atlas's own. A row of the document wins over a copy, and a copy for a global carries only a level of the entry itself.
4. **Section levels.** The level of a section counts like that of a class, and a finding names the API. With point 2 this replaces the second and the third sentence of point 5 of the amendment of 2026-12-23. The last sentence of that point does not hold any more either: a level that the page has word for word from one of its parts is not read as the page's. Its first sentence still holds.
5. **Which lines are read.** For Node, the newest release of every released line from the lowest one that the `engines` range reaches to the newest one. This replaces the first sentence on Node in point 3 of that amendment. A document names only what its own line has, so that an API came after a closed range is known from the newer lines alone. Lines below the range have no say in a verdict, and what another repository brought into the catalog changes no verdict on a range. For a range that starts above line 20, the newest release of line 20 is read too, last, for the replacement of an API that newer documents no longer describe (D-55). What point 3 says of TypeScript still holds.
6. **Which lines give a level.** Only those that the range reaches, and the newest of them has the word: "the newest line" in point 4 of that amendment is the newest one of the range. The note and the replacement come from the same document. An API that no line of the range documents has no level of its own, and no note or replacement. A newer document can name an older API anew and keep its date, so such a member of a module can count as present in the range. It therefore has the level of its module there, and a use of it is found on the module, when every line of the range is in the catalog. A name that no document has an entry for has its module's level in the same way. In a TypeScript file such a name may be a type, which loads nothing: an import of it, or an export of it from the module, is refused only where the file uses it as a value and is advice otherwise. For a level taken from a module's page, the second sentence of that point 4 changes too: the line that must state one is the lowest line of the range that has the page or a row of the API, and where only one line has it, that line decides. The document of the lowest line of the range is still needed.
7. **What is missing.** Without one of the needed lines the availability rule is unchecked and the others decide. When the missing line is one of the range itself, they name no Node API as a replacement. Without any line of the range itself, all of them are unchecked. Without line 20 every verdict stays, and the approved way can be the general one.
8. **Silent documents.** A line of the range whose document does not describe an API has it when the document of a newer line names only earlier lines as the ones that added it.
9. **Built-ins as replacements.** A replacement may be one of a fixed table of JavaScript built-ins, each with the Node version since which it is there.
10. **Parser version.** Rows carry the version of the parser that wrote them, and a release that an older parser read is downloaded and read again. A held release is otherwise not read again, as point 7 of that amendment says.
11. **The list of deprecations.** The page of deprecations gives a row to a name that no other page of the same document describes: with a level for one that is deprecated, and with the version for one that Node removed. It changes no row that is there. Across lines, a page entry has the word over a deprecated name of the list, and a removal from the list counts only from a line newer than every line that describes the API. That a document does not name an API proves no removal.
12. **Making an instance.** Making an instance of a class is an API of its own, under the key of the class with `.new` behind it, so that a deprecated constructor is told from its class. Its row comes from the list of deprecations. Without one, the use is judged as the class.
13. **Objects of a file.** `import.meta` and the object `module` of a file, which no import gives, have rows under `global#import.meta` and `global#module`.

14. **The import of a whole module.** It is a use of the module, and so of the module's level. It is passed for that level where every place in the file that names the module takes a literal member from it or names it in a type, at least one member is taken, and Node calls each of them stable (the Open GSD team's phase 5 decision D-58). A member in a type counts only where no member is taken as a value. An import that hands the module on, or takes nothing from it, is judged by the module's level.

Known limits that stay: a marker that only some of the entries for one API carry does not speak for it; and an API that Node dropped without an entry in its list of deprecations gets no finding.

Sources: [PRD](../PRD.md) sections 4.1 and 5; the Open GSD team's phase 5 decisions D-55 and D-58 in `05-CONTEXT.md`; `src/sdk/node/`, `src/sdk/build.ts`, `src/rulebook/node-range.ts`, `src/host/facts.ts`, `src/host/rulebook.ts`.

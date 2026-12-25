# API Coverage — nodejs.org release and API data

The phase reads two public, unauthenticated documents of nodejs.org over HTTPS. There is no account, token, webhook or write.

| capability | decision | reason |
|------------|----------|--------|
| Release index `dist/index.json` (which releases each Node line has) | INTEGRATE | |
| API data of one pinned release `docs/vX.Y.Z/api/all.json` | INTEGRATE | |
| Conditional requests (`ETag` and `If-None-Match`, answer 304) | INTEGRATE | |
| Error answers, redirects, size and time limits | INTEGRATE | |
| Moving addresses such as `docs/latest-v24.x/api/all.json` | OPT-OUT | A pinned release gives a citation that does not change; the release index already says which release is newest. |
| API data of single pages `docs/vX.Y.Z/api/<page>.json` | OPT-OUT | The whole document holds the same data in one request, and single pages would need one request for each module. |
| Release candidates and nightly builds under `download/` | OPT-OUT | Rules follow released versions; an engines range names no prerelease in this phase. |
| Release signatures and checksums `SHASUMS256.txt` | OPT-OUT | They cover the binaries, not the API data; the data is checked by HTTPS, its shape and its size. |
| Release schedule of the Node release working group | OPT-OUT | It lives on another host and is not needed: the range decides which lines count, not their support state. |

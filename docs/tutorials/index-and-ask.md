<!-- replayed: 2026-12-23 at 66a6911 -->

# Index a repository and ask it questions

In this tutorial we will build gsd-atlas, index a small repository of our own, and ask where a function is defined, who uses it and what would break if we changed it. Then we will ask gsd-atlas why it gave one of its answers, and at the end we will save a new file and see the next question find it.

Everything happens in two folders side by side: `gsd-atlas`, the program, and `atlas-demo`, a scratch repository we create. gsd-atlas keeps its index inside `atlas-demo/.git`, so none of our files or history change. The commands below are for a POSIX shell.

## Step 1: check Node

Windows is not supported in the alpha; Linux and macOS are.

First, check the Node version:

```sh
node --version
```

The output should be `v24.16.0` or newer, for example:

```
v26.15.1
```

## Step 2: build gsd-atlas

If you installed gsd-atlas from npm (see [the release channels](../reference/release-channels.md#channels)), skip this step and the `cd ..` of Step 3, and type `gsd-atlas` where a command says `node ../gsd-atlas/dist/bin/gsd-atlas.js`.

Now, from the folder where you want the two folders to live, clone and build gsd-atlas:

```sh
git clone https://github.com/open-gsd/gsd-atlas.git
cd gsd-atlas
npm ci --ignore-scripts
npm run build
```

The install ends with npm's summary. It may list vulnerabilities; when we replayed this lesson, all of them were in packages that only the build and the tests use. The build prints only npm's two banner lines and then returns to the prompt:

```
> @opengsd/gsd-atlas@0.1.0-alpha.0 build
> tsc -p tsconfig.build.json
```

Check that the program runs:

```sh
node dist/bin/gsd-atlas.js --version
```

The output should be:

```
gsd-atlas 0.1.0-alpha.0
```

## Step 3: create a repository to index

Now go back up one folder and create the repository:

```sh
cd ..
git init atlas-demo
```

The output should look something like this, with your own path:

```
Initialized empty Git repository in /path/to/atlas-demo/.git/
```

With your editor, create the file `atlas-demo/src/config.ts` with this content:

```ts
export interface Config {
  name: string;
  retries: number;
}

export function parseConfig(text: string): Config {
  const data = JSON.parse(text) as Partial<Config>;
  return { name: data.name ?? "demo", retries: data.retries ?? 3 };
}
```

And the file `atlas-demo/src/main.ts`:

```ts
import { parseConfig } from "./config.ts";

export function start(text: string): string {
  const config = parseConfig(text);
  return `starting ${config.name}`;
}
```

## Step 4: index it

Now move into the demo repository and build its index:

```sh
cd atlas-demo
node ../gsd-atlas/dist/bin/gsd-atlas.js build
```

The command prints one line of JSON:

<!-- verified-by: cli: gsd-atlas build -->
```json
{"schema":"gsd-atlas.build/1","ok":true,"data":{"worktree":"/path/to/atlas-demo","files":2,"parsed":2,"linked":0,"removed":0,"skipped":0,"failed":0,"failedCodes":{}},"diagnostics":[]}
```

Notice that `ok` is `true` and `files` is 2: the two files we wrote are indexed. The path in `worktree` is your own.

## Step 5: ask where a function is defined

Now ask where `parseConfig` is defined:

```sh
node ../gsd-atlas/dist/bin/gsd-atlas.js find parseConfig
```

The output should look like this. The `nonce` and the `answer_id` differ on every answer, so yours will not match them:

<!-- verified-by: cli: gsd-atlas find parseConfig -->
```json
{"schema":"gsd-atlas.code-find/1","ok":true,"data":{"results":[{"name":"parseConfig","kind":"function","path":"src/config.ts","line":6,"col":8,"exported":true,"confidence":"EXTRACTED","citation":"c1"}]},"diagnostics":[],"citations":[{"id":"c1","path":"src/config.ts","line":6,"col":8,"endLine":9,"endCol":2,"confidence":"EXTRACTED","debug":"sym/src%2Fconfig.ts/5be21c1961bd854a67afb280adcbb8d86f2f0460/3","text_ref":"ut1"}],"watermark":{"seq":3,"stalePaths":[]},"untrusted_text":{"nonce":"c6e270745bb599c02fe3c8500c649e6a","entries":[{"ref":"ut1","text":"BEGIN-UNTRUSTED-c6e270745bb599c02fe3c8500c649e6a\nexport function parseConfig(text: string): Config {\nEND-UNTRUSTED-c6e270745bb599c02fe3c8500c649e6a"}]},"answer_id":"a_84bdb6fe4267fc9d"}
```

Notice three things. The answer is cited: citation `c1` gives the path `src/config.ts`, line 6 and column 8. Its `confidence` is `EXTRACTED`, because a definition is read straight from the file. And the source line itself arrives in `untrusted_text`, between the `BEGIN-UNTRUSTED` and `END-UNTRUSTED` lines that carry the nonce. The long hexadecimal id in `debug` depends on the exact bytes of your file, so it matches ours only if your file does.

## Step 6: ask who uses it and what depends on it

Now ask who refers to `parseConfig`:

```sh
node ../gsd-atlas/dist/bin/gsd-atlas.js refs parseConfig
```

<!-- verified-by: cli: gsd-atlas refs parseConfig -->
```json
{"schema":"gsd-atlas.code-refs/1","ok":true,"data":{"targets":[{"name":"parseConfig","kind":"function","path":"src/config.ts","line":6,"handle":"sym/src%2Fconfig.ts/5be21c1961bd854a67afb280adcbb8d86f2f0460/3"}],"results":[{"target":"sym/src%2Fconfig.ts/5be21c1961bd854a67afb280adcbb8d86f2f0460/3","path":"src/main.ts","line":4,"col":18,"kind":"call","enclosing":"start","tier":"grammar","confidence":"INFERRED","ambiguous":false,"candidates":1,"citation":"c1"}]},"diagnostics":[{"code":"precise_unavailable","severity":"info","message":"no tsconfig.json covers a TypeScript file in this answer; it was answered from grammar facts"}],"citations":[{"id":"c1","path":"src/main.ts","line":4,"col":18,"endLine":4,"endCol":29,"confidence":"INFERRED","debug":"ref/src%2Fmain.ts/99b83294d51bd78aafe182ef98363a7c13992586/0","text_ref":"ut1"}],"watermark":{"seq":3,"stalePaths":[]},"untrusted_text":{"nonce":"fc1b189b09c07aadc06e4aa75c37a547","entries":[{"ref":"ut1","text":"BEGIN-UNTRUSTED-fc1b189b09c07aadc06e4aa75c37a547\n  const config = parseConfig(text);\nEND-UNTRUSTED-fc1b189b09c07aadc06e4aa75c37a547"}]},"degraded":["precise_unavailable"],"answer_id":"a_1228b8bbc57ce50b"}
```

Notice that the one reference is a `call` inside `start`, in `src/main.ts` at line 4. Its `confidence` is `INFERRED`: the match was made by name, and gsd-atlas says so. Notice also the `degraded` field: it names why this answer is weaker than it could be. Here `precise_unavailable` says that our demo repository has no `tsconfig.json`, so no compiler was asked ([what the tiers are](../reference/typescript-support.md#tiers)).

Now ask what surrounds the function:

```sh
node ../gsd-atlas/dist/bin/gsd-atlas.js context parseConfig
```

<!-- verified-by: cli: gsd-atlas context parseConfig -->
```json
{"schema":"gsd-atlas.code-context/1","ok":true,"data":{"results":[{"section":"definition","name":"parseConfig","kind":"function","path":"src/config.ts","line":6,"col":8,"exported":true,"confidence":"EXTRACTED","citation":"c1"},{"section":"export","name":"Config","kind":"export","path":"src/config.ts","line":1,"col":1,"local":"Config","confidence":"EXTRACTED","citation":"c2"},{"section":"export","name":"parseConfig","kind":"export","path":"src/config.ts","line":6,"col":1,"local":"parseConfig","confidence":"EXTRACTED","citation":"c3"},{"section":"reference","name":"parseConfig","kind":"call","path":"src/main.ts","line":4,"col":18,"target":"sym/src%2Fconfig.ts/5be21c1961bd854a67afb280adcbb8d86f2f0460/3","enclosing":"start","tier":"grammar","confidence":"INFERRED","ambiguous":false,"candidates":1,"citation":"c4"}],"alternatives":[]},"diagnostics":[{"code":"precise_unavailable","severity":"info","message":"no tsconfig.json covers a TypeScript file in this answer; it was answered from grammar facts"}],"citations":[{"id":"c1","path":"src/config.ts","line":6,"col":8,"endLine":9,"endCol":2,"confidence":"EXTRACTED","debug":"sym/src%2Fconfig.ts/5be21c1961bd854a67afb280adcbb8d86f2f0460/3","text_ref":"ut1"},{"id":"c2","path":"src/config.ts","line":1,"col":1,"endLine":4,"endCol":2,"confidence":"EXTRACTED","debug":"exp/src%2Fconfig.ts/5be21c1961bd854a67afb280adcbb8d86f2f0460/0","text_ref":"ut2"},{"id":"c3","path":"src/config.ts","line":6,"col":1,"endLine":9,"endCol":2,"confidence":"EXTRACTED","debug":"exp/src%2Fconfig.ts/5be21c1961bd854a67afb280adcbb8d86f2f0460/1","text_ref":"ut3"},{"id":"c4","path":"src/main.ts","line":4,"col":18,"endLine":4,"endCol":29,"confidence":"INFERRED","debug":"ref/src%2Fmain.ts/99b83294d51bd78aafe182ef98363a7c13992586/0","text_ref":"ut4"}],"watermark":{"seq":3,"stalePaths":[]},"untrusted_text":{"nonce":"b603c266e88f6028d79b40fa66b9a8c8","entries":[{"ref":"ut1","text":"BEGIN-UNTRUSTED-b603c266e88f6028d79b40fa66b9a8c8\nexport function parseConfig(text: string): Config {\nEND-UNTRUSTED-b603c266e88f6028d79b40fa66b9a8c8"},{"ref":"ut2","text":"BEGIN-UNTRUSTED-b603c266e88f6028d79b40fa66b9a8c8\nexport interface Config {\nEND-UNTRUSTED-b603c266e88f6028d79b40fa66b9a8c8"},{"ref":"ut3","text":"BEGIN-UNTRUSTED-b603c266e88f6028d79b40fa66b9a8c8\nexport function parseConfig(text: string): Config {\nEND-UNTRUSTED-b603c266e88f6028d79b40fa66b9a8c8"},{"ref":"ut4","text":"BEGIN-UNTRUSTED-b603c266e88f6028d79b40fa66b9a8c8\n  const config = parseConfig(text);\nEND-UNTRUSTED-b603c266e88f6028d79b40fa66b9a8c8"}]},"tier":"grammar","degraded":["precise_unavailable"],"answer_id":"a_c35cae49b3dac9f6"}
```

Notice that `results` is one list, and each item has a `section`: the `definition`, the `export` entries of its file and the `reference` we just saw.

Finally, ask what would break if we changed `parseConfig`:

```sh
node ../gsd-atlas/dist/bin/gsd-atlas.js impact parseConfig
```

<!-- verified-by: cli: gsd-atlas impact parseConfig -->
```json
{"schema":"gsd-atlas.code-impact/1","ok":true,"data":{"seeds":[{"name":"parseConfig","kind":"function","path":"src/config.ts","line":6,"handle":"sym/src%2Fconfig.ts/5be21c1961bd854a67afb280adcbb8d86f2f0460/3"}],"results":[{"hop":1,"via":"call","kind":"function","name":"start","path":"src/main.ts","line":3,"col":8,"confidence":"INFERRED","chain_confidence":"INFERRED","handle":"sym/src%2Fmain.ts/99b83294d51bd78aafe182ef98363a7c13992586/0","from":"sym/src%2Fconfig.ts/5be21c1961bd854a67afb280adcbb8d86f2f0460/3","citation":"c1"},{"hop":1,"via":"import","kind":"file","name":"src/main.ts","path":"src/main.ts","line":1,"col":1,"confidence":"EXTRACTED","chain_confidence":"EXTRACTED","handle":"imp/src%2Fmain.ts/99b83294d51bd78aafe182ef98363a7c13992586/0","from":"sym/src%2Fconfig.ts/5be21c1961bd854a67afb280adcbb8d86f2f0460/3","citation":"c2"}]},"diagnostics":[{"code":"precise_unavailable","severity":"info","message":"no tsconfig.json covers a TypeScript file in this answer; it was answered from grammar facts"}],"citations":[{"id":"c1","path":"src/main.ts","line":3,"col":8,"endLine":6,"endCol":2,"confidence":"INFERRED","debug":"sym/src%2Fmain.ts/99b83294d51bd78aafe182ef98363a7c13992586/0","text_ref":"ut1"},{"id":"c2","path":"src/main.ts","line":1,"col":1,"endLine":1,"endCol":43,"confidence":"EXTRACTED","debug":"imp/src%2Fmain.ts/99b83294d51bd78aafe182ef98363a7c13992586/0","text_ref":"ut2"}],"watermark":{"seq":3,"stalePaths":[]},"untrusted_text":{"nonce":"3b6b09635039b140d0614a00c4cfa039","entries":[{"ref":"ut1","text":"BEGIN-UNTRUSTED-3b6b09635039b140d0614a00c4cfa039\nexport function start(text: string): string {\nEND-UNTRUSTED-3b6b09635039b140d0614a00c4cfa039"},{"ref":"ut2","text":"BEGIN-UNTRUSTED-3b6b09635039b140d0614a00c4cfa039\nimport { parseConfig } from \"./config.ts\";\nEND-UNTRUSTED-3b6b09635039b140d0614a00c4cfa039"}]},"tier":"grammar","degraded":["precise_unavailable"],"answer_id":"a_df2fd3b59e626fa8"}
```

Notice that two things at distance one hop depend on `parseConfig`: the function `start`, which calls it, and the file `src/main.ts`, which imports it. Each item carries `chain_confidence`, the confidence of the whole path from `parseConfig`.

## Step 7: ask why it answered that way

Every answer to a question ends with an `answer_id`. Copy the value from the output of the `impact` command you just ran (ours was `a_df2fd3b59e626fa8`; yours is different) and ask gsd-atlas about that answer:

```sh
node ../gsd-atlas/dist/bin/gsd-atlas.js explain a_df2fd3b59e626fa8
```

Replace the id in the command with your own. The output should look like this:

<!-- verified-by: cli: gsd-atlas explain a_df2fd3b59e626fa8 -->
```json
{"schema":"gsd-atlas.code-explain/1","ok":true,"data":{"answer":{"id":"a_df2fd3b59e626fa8","tool":"code_impact","outcome":"ok","latency":"le5","degraded":["precise_unavailable"],"results":2},"facts":[{"handle":"sym/src%2Fmain.ts/99b83294d51bd78aafe182ef98363a7c13992586/0","status":"ok","kind":"symbol","tier":"grammar","confidence":"EXTRACTED"},{"handle":"imp/src%2Fmain.ts/99b83294d51bd78aafe182ef98363a7c13992586/0","status":"ok","kind":"import","tier":"grammar","confidence":"EXTRACTED"}],"tiers":{"grammar":"active","precise":"inactive","reason":"no TypeScript project configuration was found in this repository"}},"diagnostics":[],"watermark":{"seq":3,"stalePaths":[]},"answer_id":"a_6a1e690aa44935a9"}
```

Notice that `data.answer` names the tool that gave the answer, `code_impact`, and that `data.facts` lists the two facts it rests on, both from the `grammar` tier. And notice `tiers`: the `precise` tier is `inactive`, and the `reason` says no TypeScript project configuration was found. That is why the answers of Step 6 carried `precise_unavailable`.

## Step 8: save a new file and ask again

Now create the file `atlas-demo/src/queue.ts` with your editor:

```ts
export class JobQueue {
  private jobs: string[] = [];

  add(job: string): void {
    this.jobs.push(job);
  }
}
```

Without building again, ask for the new class:

```sh
node ../gsd-atlas/dist/bin/gsd-atlas.js find JobQueue
```

The output should look like this:

<!-- verified-by: cli: gsd-atlas find JobQueue -->
```json
{"schema":"gsd-atlas.code-find/1","ok":true,"data":{"results":[{"name":"JobQueue","kind":"class","path":"src/queue.ts","line":1,"col":8,"exported":true,"confidence":"EXTRACTED","citation":"c1"}]},"diagnostics":[],"citations":[{"id":"c1","path":"src/queue.ts","line":1,"col":8,"endLine":7,"endCol":2,"confidence":"EXTRACTED","debug":"sym/src%2Fqueue.ts/1cc096c07663be2eab21aa3eb18d17ec8e570f0e/0","text_ref":"ut1"}],"watermark":{"seq":4,"stalePaths":[]},"untrusted_text":{"nonce":"3aff181551ee4fd8f20e92b2ef2cd0f6","entries":[{"ref":"ut1","text":"BEGIN-UNTRUSTED-3aff181551ee4fd8f20e92b2ef2cd0f6\nexport class JobQueue {\nEND-UNTRUSTED-3aff181551ee4fd8f20e92b2ef2cd0f6"}]},"answer_id":"a_0c5bbd8ddad2ea00"}
```

Notice that the new class is found, a `class` this time, and that we did not run `build` again. The `seq` in `watermark` went from 3 to 4: the index recorded our change.

We have built an index, asked it all four kinds of question, asked why it answered as it did and watched it follow our edit. Well done.

## Next

- Ask the Guide before you change the code: [How to ask the Guide before a change](../how-to/ask-the-guide-before-a-change.md).
- Register the server with your coding agent: [How to register the MCP server with Claude Code, Cursor and Codex](../how-to/register-the-mcp-server.md).
- Explain any other answer the same way: [How to see why atlas gave an answer](../how-to/see-why-atlas-gave-an-answer.md).
- Look up every command and option: [the CLI reference](../reference/cli.md).
- Find out why the index stays current and why only one process may write to it: [About how freshness and the writer lease work](../explanation/how-freshness-and-the-writer-lease-work.md).
- See what this alpha does and does not do: [gsd-atlas alpha limitations reference](../reference/alpha-limitations.md).

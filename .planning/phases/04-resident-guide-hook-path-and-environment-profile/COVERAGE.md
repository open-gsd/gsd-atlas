# API Coverage - @modelcontextprotocol/server 2.6.0 and Claude Code hooks

> Full coverage by default. Opt-outs are explicit, reasoned decisions. Phase 4 integrates two interfaces that others define, and no remote service: the MCP TypeScript SDK behind `gsd-atlas-mcp`, moved from 2.3.1 to 2.6.0 (D-13), and Claude Code's hooks, which `gsd-atlas init` registers. The SDK rows were decided again for 2.6.0 and not copied from Phase 2. The hook rows follow the event list at code.claude.com/docs/en/hooks as read on 2026-12-23. Codex, Cursor and Xcode get configuration entries and skills only, which are files and not an API.

| capability | decision | reason |
|---|---|---|
| mcp-sdk:McpServer construction with name, version and capabilities | INTEGRATE | |
| mcp-sdk:registerTool with zod input schema | INTEGRATE | |
| mcp-sdk:tool annotations (readOnlyHint, destructiveHint, idempotentHint) | INTEGRATE | |
| mcp-sdk:server instructions | INTEGRATE | |
| mcp-sdk:stdio transport (serveStdio) | INTEGRATE | |
| mcp-sdk:tool call results with isError | INTEGRATE | |
| mcp-sdk:Streamable HTTP transport (createMcpHandler) | OPT-OUT | not needed: agents reach the resident host through the stdio server and its Unix socket; the hook port accepts hook calls only |
| mcp-sdk:OAuth and bearer authentication helpers | OPT-OUT | they serve the HTTP transport, which Atlas does not use; the socket has its own token file |
| mcp-sdk:Host and Origin validation helpers | OPT-OUT | the hook route does its own check of both, because it serves no MCP traffic |
| mcp-sdk:resources and resource templates | OPT-OUT | not needed yet: every answer is a tool result with its citations |
| mcp-sdk:prompts | OPT-OUT | guidance reaches the agent through the skills, the session context and the server instructions |
| mcp-sdk:completions | OPT-OUT | no tool argument benefits from completion |
| mcp-sdk:sampling | OPT-OUT | Atlas asks no model for anything |
| mcp-sdk:roots | OPT-OUT | the repository arrives as an explicit tool argument, or is the server's working directory |
| mcp-sdk:elicitation and input-required results | OPT-OUT | a person confirms at a terminal, never through the agent (PROF-03) |
| mcp-sdk:logging capability | OPT-OUT | standard output carries only protocol frames; problems are reported in the answer or on standard error |
| mcp-sdk:progress notifications and cancellation | OPT-OUT | not needed yet: answers are bounded by a budget, and long work runs from the command line |
| mcp-sdk:structuredContent and outputSchema | OPT-OUT | the envelope is one text item, so the CLI and MCP give the same bytes |
| mcp-sdk:subscriptions and the server event bus | OPT-OUT | tools and answers do not change while a client is connected |
| mcp-sdk:OpenTelemetry instrumentation | OPT-OUT | Atlas sends no usage data (ADR 15); src/mcp-shim/telemetry.test.ts checks that it stays off |
| mcp-sdk:ext/skills | OPT-OUT | init installs the skills as files where each agent reads them |
| mcp-sdk:ext/events | OPT-OUT | not needed: agents tell Atlas about events through hooks and atlas_tell |
| mcp-sdk:ext/tasks | OPT-OUT | not needed yet: no MCP tool starts work that outlives its answer |
| claude-hooks:event PreToolUse | INTEGRATE | |
| claude-hooks:event SessionStart | INTEGRATE | |
| claude-hooks:event PreCompact | INTEGRATE | |
| claude-hooks:event Stop | OPT-OUT | the diff check and the merged Stop verdict are Phase 5 work |
| claude-hooks:event SubagentStop | OPT-OUT | belongs with the Stop verdict of Phase 5 |
| claude-hooks:event SessionEnd | OPT-OUT | not needed yet: it could only make the note about an idle stop quieter, and a killed session never sends it |
| claude-hooks:event PostToolUse | OPT-OUT | not needed yet: Phase 4 only advises before an edit; checks of written code come with the rules in Phase 5 |
| claude-hooks:events PostToolUseFailure and PostToolBatch | OPT-OUT | a failed edit changes no file, and a batch adds nothing to the call for each edit |
| claude-hooks:event UserPromptSubmit | OPT-OUT | Atlas does not read what a person writes to the agent |
| claude-hooks:events UserPromptExpansion and PreSkillShellCommand | OPT-OUT | they are about commands and skills, not about project code |
| claude-hooks:events PermissionRequest and PermissionDenied | OPT-OUT | Atlas advises and leaves permissions to the person and to Claude Code |
| claude-hooks:event PostCompact | OPT-OUT | PreCompact already adds the context to the summary |
| claude-hooks:events SubagentStart and TeammateIdle | OPT-OUT | not needed yet: a subagent's edits reach Atlas through PreToolUse |
| claude-hooks:events TaskCreated and TaskCompleted | OPT-OUT | plans belong to gsd-core; Atlas checks a plan when it is asked |
| claude-hooks:events InstructionsLoaded and ConfigChange | OPT-OUT | Atlas reads its own configuration for itself |
| claude-hooks:events CwdChanged and DirectoryAdded | OPT-OUT | each hook call names its own working directory |
| claude-hooks:event FileChanged | OPT-OUT | the indexer has its own watcher and checks file hashes |
| claude-hooks:events WorktreeCreate and WorktreeRemove | OPT-OUT | Atlas finds a worktree from the directory a request names |
| claude-hooks:events PreModelSwitch and PostModelSwitch | OPT-OUT | answers do not depend on the model |
| claude-hooks:events Elicitation and ElicitationResult | OPT-OUT | Atlas's MCP server asks for no input |
| claude-hooks:events Setup, Notification and MessageDisplay | OPT-OUT | they carry nothing Atlas checks |
| claude-hooks:events StopFailure and Interrupt | OPT-OUT | a turn that failed or was interrupted gives Atlas nothing to check |
| claude-hooks:handler type http | INTEGRATE | |
| claude-hooks:handler type command | INTEGRATE | |
| claude-hooks:handler types prompt and agent | OPT-OUT | they ask a model, and Atlas's checks are deterministic |
| claude-hooks:handler type mcp_tool | OPT-OUT | the http hook reaches the same host with a token that opens only the hook route |
| claude-hooks:fields matcher, timeout, headers and allowedEnvVars | INTEGRATE | |
| claude-hooks:field onFailure | OPT-OUT | never set, by the team's decision: an edit goes ahead when Atlas is down |
| claude-hooks:fields if, statusMessage, once and async | OPT-OUT | not needed: the matcher selects the edits, and an answer is used only if it is waited for |
| claude-hooks:output additionalContext | INTEGRATE | |
| claude-hooks:output permissionDecision deny with its reason | INTEGRATE | |
| claude-hooks:outputs permissionDecision allow and updatedInput | OPT-OUT | Atlas never approves an edit for the person and never rewrites what the agent sends |

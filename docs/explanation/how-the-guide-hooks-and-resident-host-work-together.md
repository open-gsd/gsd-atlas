# About how the Guide, the hooks and the resident host work together

Atlas has three parts that are easy to take for one. The Guide is the part that answers: it takes a question and gives an answer, or takes an event, such as an edit that is about to happen, and gives a verdict. Hooks and MCP tools carry those questions and events to it, and so does the command line. The resident host is the background process that holds the Guide and the index.

The design behind them is still a set of proposals: [the host process model](../adr/16-host-process-model.md) and [the Guide asks and tells](../adr/31-guide-ask-and-tell.md).

## Why is there one host for each user?

An agent session, a terminal and a hook could each open the index for itself. The record proposes one host for each user instead. The commands, all the MCP servers and the hooks of Claude Code and Codex then reach the same Guide and the same writer. They get the same rules and the same profile, whichever way they ask. Apart from session start and compaction, an event that is sent again with the same id in one session gets its first verdict again. A `build` in a terminal also works while agents are open, because it goes through the process that already writes the index.

The host is not a system service, and nothing starts it at login. A client that needs it starts it. A command does, and so does a tool call of an MCP server. The hooks differ. Codex runs each of its hooks as a command, which can start a host. Of the hooks of Claude Code, only the ones at session start and before compaction are commands. Those before and after a tool, and at Stop, are requests to a port, so they reach only a host that already runs.

For the same reason, the hooks of Claude Code alone do not keep the host running. It ends after a while with no request and no connected Atlas MCP server, and the edits of a session that has only the hooks then go unchecked until something starts a host again.

## When does a changed setting take effect?

With the next host, in general. The resident host reads your [configuration file](../reference/cli.md#environment-and-user-configuration) when it starts, and then looks at it each second for other bytes, or for a file that was created or deleted. A file that is written again with the same bytes changes nothing. What happens next depends on whether an Atlas MCP server is connected. You do not have to restart anything in either case.

With no connected Atlas MCP server, the host ends as soon as no request is in flight. The next request that can start a host starts one, and that host reads the new file. A tool call of an Atlas MCP server, a `gsd-atlas` command, a Codex hook, and the session start or compaction of Claude Code can each start a host. The tool hooks of Claude Code and its check at Stop cannot, so in a session that has only the hooks they reach no host until one of those has started it.

With a connected Atlas MCP server, the host stays and goes on with the settings it read, so the hooks of that session are still answered. The change takes effect after the last Atlas MCP server, of any of your sessions, has gone: the host then ends once no request is in flight. No `gsd-atlas` command ends the host for you. The host is not ended at once because the MCP server only joins a host that already runs and starts none.

Some things do not wait. Your approved commands are read again for each request, and when `init` changes the hook port it [asks the host to stop](../reference/cli.md#hooks-for-claude-code).

A file that Atlas cannot use is a change like any other. A host that reads it runs with the defaults. The defaults include the default hook port, so where `init` saved another port, the tool hooks of Claude Code reach nothing until the file is repaired.

## When does Atlas block, and when does it only advise?

Atlas blocks a rule break once a person has confirmed the environment profile of the repository. Until then an edit only gets advice, and nothing is looked at around a shell command or at Stop. Atlas proposes the profile from the project's files, and a proposal read from files can have gaps or can contradict itself, so the record on rules proposes that a repository's first session never blocks ([the Rulebook and the rule lifecycle](../adr/32-rulebook-and-rule-lifecycle.md)).

A confirmed profile is not the only condition. The break has to be new and proven, and the rule has to name an approved way. [About how Atlas decides what to block](how-atlas-decides-what-to-block.md) discusses why.

## Why is a shell command not refused before it runs?

An edit says what the file will hold. A shell command does not: Atlas cannot tell from its words what it will write. So the hooks note the state of the files before a command, report the breaks it wrote after it, and hold the session once at Stop while one is still open. A break that one command both writes and commits is left to the check at commit and in CI.

The hooks do this only under a confirmed profile. They are installed for the user, so they run in every project. Where nobody confirmed a profile, the look could only advise and would still cost time.

## Why does the hook never say "allow"?

Claude Code asks a person before some actions, according to that person's own settings. A hook that answers "allow" would skip that question. Atlas is there to add what it knows, not to grant permission, so before an edit a `proceed` verdict either stays silent or only adds context: that the profile is unconfirmed, a piece of advice, or a rule that could not be checked.

## Why do the hooks fail open?

When a hook cannot reach Atlas, the edit goes ahead. The record proposes this so that an outage of Atlas does not stop a person's work. Behind the hooks stands a check before a commit and in continuous integration. `init` installs neither: [a person sets them up](../how-to/check-commits-and-pull-requests.md) in each repository. They also run what no edit hook runs, the rules that need the project's linter.

The price is that an edit can go ahead unchecked. So the outage should not be silent. When the hook before an edit cannot connect, Claude Code counts a failed hook and shows the person a notice. Atlas tells the agent at the next session start or compaction. It does not record every case; [`gsd-atlas status`](../reference/cli.md#gsd-atlas-status) lists them.

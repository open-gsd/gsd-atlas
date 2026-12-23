# About how the Guide, the hooks and the resident host work together

Atlas has three parts that are easy to take for one. The Guide is the part that answers: it takes a question and gives an answer, or takes an event, such as an edit that is about to happen, and gives a verdict. Hooks and MCP tools carry those questions and events to it, and so does the command line. The resident host is the background process that holds the Guide and the index.

The design behind them is still a set of proposals: [the host process model](../adr/16-host-process-model.md) and [the Guide asks and tells](../adr/31-guide-ask-and-tell.md).

## Why is there one host for each user?

An agent session, a terminal and a hook could each open the index for itself. The record proposes one host for each user instead. The commands, all the MCP servers and the Claude Code hooks then reach the same Guide and the same writer. They get the same rules and the same profile, whichever way they ask. Apart from session start and compaction, an event that is sent again with the same id in one session gets its first verdict again. A `build` in a terminal also works while agents are open, because it goes through the process that already writes the index.

The host is not a system service, and nothing starts it at login. A client that needs it starts it. A command does, and so does a tool call of an MCP server. Of the three hooks that `gsd-atlas init` installs for Claude Code, two can start it: the one at session start and the one before compaction. The hook before an edit is a request to a port, so it only reaches a host that already runs.

For the same reason, hooks alone do not keep the host running. It ends after a while with no request and no connected Atlas MCP server, and the edits of a session that has only the hooks then go unchecked until something starts a host again.

## Why does Atlas only advise today?

The Guide can return a verdict that blocks, and today it never does. There are two separate reasons.

The first is that no rules exist yet, so there is nothing to block with.

The second is the environment profile. Atlas proposes it from the project's files, and a proposal read from files can have gaps or can contradict itself. The record on rules proposes that every finding only advises until a person has confirmed the profile, so that a repository's first session never blocks ([the Rulebook and the rule lifecycle](../adr/32-rulebook-and-rule-lifecycle.md)). Confirming the profile removes this reason and not the first one, so confirming alone blocks nothing.

## Why does the hook never say "allow"?

Claude Code asks a person before some actions, according to that person's own settings. A hook that answers "allow" would skip that question. Atlas is there to add what it knows, not to grant permission, so before an edit a `proceed` verdict either stays silent or, while the profile is unconfirmed, adds one line that says so.

## Why do the hooks fail open?

When a hook cannot reach Atlas, the edit goes ahead. The record proposes this so that an outage of Atlas does not stop a person's work. The record also proposes a check before a commit and in continuous integration as a backstop. Atlas installs neither today.

The price is that an edit can go ahead unchecked. So the outage should not be silent. When the hook before an edit cannot connect, Claude Code counts a failed hook and shows the person a notice. Atlas tells the agent at the next session start or compaction. It does not record every case; [`gsd-atlas status`](../reference/cli.md#gsd-atlas-status) lists them.

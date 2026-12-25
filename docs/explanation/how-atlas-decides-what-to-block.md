# About how Atlas decides what to block

A check that stops an agent's work has to be right, and it has to leave a way forward. This page discusses the choices that follow from those two needs. The exact conditions are listed in [What gsd-atlas checks](../reference/what-atlas-checks.md), and the files in [Rule files](../reference/rule-files.md). The design is in records that are proposals: [the Rulebook and the rule lifecycle](../adr/32-rulebook-and-rule-lifecycle.md) and [the Guide asks and tells](../adr/31-guide-ask-and-tell.md).

## Why do facts come before rules?

An agent writes what it remembers, and what it remembers about a platform can be old or wrong. A rule such as "use only what your Node versions have" is no help to an agent that does not know what they have. So Atlas first builds the facts, on the developer's machine, from Node's own data, the installed TypeScript and the project's own files, and judges a change against them. A finding names the use, the rule and the facts, each with its source. An agent, or the person reading over its shoulder, can check the claim instead of taking it on trust.

A rule that a person wrote rests on that person's authority instead, and its finding says who verified it.

## Why does nothing block before a person confirms the profile?

The profile says which platforms and versions the project supports. Atlas reads it from the project's files, and those can have gaps or contradict each other. A block that rests on a wrong reading would stop work in a repository on its first day. So until a person has looked at the profile and confirmed it, every finding is advice.

## Why do only new and proven breaks block?

Most repositories already hold uses that their rules now forbid. If those blocked, the first edit of an old file would be held for everything in it, and the way out would be to turn the rule off. A finding blocks only when the change adds the use. What was there before is counted apart, and a person can ask to see it.

A break also has to be proven by the text of the file. A computed name, or a method called on a value of unknown type, might be the forbidden API and might not. Atlas does not guess, so such a use is not judged. A block that is sometimes wrong teaches people and agents to look for ways around every block.

An API that Node removed before your range is described by no document of that range. It blocks all the same, because Node's own list of deprecations says in which version it went. That a document does not mention a name would prove nothing by itself.

## Why does a browser global only advise in some files?

Node and browsers share a number of globals, and Node can call one experimental, or too new for your range, that every browser has had for years. A front-end file that uses it is correct code, and Node's data says nothing about such a file. The text of a file does not say where it will run either. It can say one thing: that the file loads a module of Node. Code that does so is written for Node, or for a tool that stands in for Node, so there Atlas blocks as it does for any other use. In a file that loads none, it says what it found, says that browsers have the global too, and lets the change go ahead.

The members of `import.meta` are read the same way, since browsers have `import.meta` too. `main`, `dirname` and `filename` are the exception: no browser has them, so front-end code cannot rely on them, and a break about one blocks wherever it stands.

This has a price. A file that runs in Node and loads none of its modules gets advice where a block would have been right. Atlas takes that side because a block that is wrong for correct front-end code costs more trust than the advice loses. A team that wants a block there writes a rule for the global, and a rule that a person wrote holds in every file. The exact conditions are under [Globals that browsers have too](../reference/what-atlas-checks.md#globals-that-browsers-have-too).

## Why is unknown not a break?

Sometimes Atlas cannot decide: Node's data is not there, a file does not parse, the linter is not installed. Blocking then would stop work because of the state of a machine, not of the code. Saying nothing would be worse in another way, because silence reads as a pass. So the rule is reported as not checked, with a reason. In CI, a change that rules apply to, where none of them could be checked, has an exit code of its own and fails the job.

## Why does the approved way come first?

A refusal that offers nothing leaves an agent to invent its own way past it, and that way can be worse than what was refused. So a block leads with what to do instead, and a rule that names no approved way never blocks: it only advises. The way to ask for an exception comes after.

## Why two redirects, and then a person?

A redirect is a block that expects another try. An agent that is redirected twice for the same rule in the same file, and tries again, is not going to be talked round by a third copy of the same message. The third answer tells it to stop that change, carry on with other work and report to a person, with the command that would allow the use, where there is one. Writing the same thing by another route, such as a shell command after a redirected edit, is handed to a person at once.

This has a price. An unattended run can stall on it. It is still a block: Atlas does not give way because it was asked often enough.

## Why does Stop hold a session once?

A session can end with a break that it wrote by a route the edit hook does not refuse. Stop is the last chance to say so, so open breaks hold the session and the agent can fix them. Holding it again and again would trap a session that cannot fix them. At the next Stop the person is told what is still open, and the session ends. The check at commit and in CI still stands behind it.

## Why is an exception a file and not a comment?

A comment that switches a rule off is written by whoever writes the code, which is often the agent that was just blocked. It is one line among many in a diff, and it records no reason, no end and no approver. So a comment changes nothing.

An exception is a file under `okf/atlas/exceptions/`. It names the rule, the API, the folder, the last day and the reason, and it counts only with a person's approval. An agent can draft one, which allows nothing. The hooks refuse an agent's edit of the approved files, and the check at commit and in CI lists every new approval. Allowing a use is then a change of its own, that a reviewer can see and that can be listed, reviewed again and ended.

## Why does the stricter rule win?

A team can keep rules that hold for all of its repositories in a shared folder. If a repository could open or lower such a rule, the rule would be advice that each repository could switch off. So built-in rules, a repository's rules and shared rules all hold together. A repository can add rules of its own and can, with a person's approval, lower a built-in rule for itself. It cannot lower or open a shared rule: that exception has to be made where the rule is kept.

## What does an approval not prove?

An approval is a typed reviewer id, and a hash of the content where Atlas wrote it. It is not a signature. It does not prove who typed the id, or that a person did: a program that can write files or drive a terminal can produce the same text. An approval written by hand, as in a shared folder, has no hash.

The terminal requirement and the protected files stop an agent that works through its tools and hooks from approving itself by accident or for convenience. They are not a defence against a program that sets out to forge an approval. The safeguard is the person who reviews the pull request, and that is why each new approval is listed in the check's report.

## See also

- [How to allow a blocked use](../how-to/allow-a-blocked-use.md)
- [How to write a rule for your repository](../how-to/write-a-rule-for-your-repository.md)
- [How to check commits and pull requests](../how-to/check-commits-and-pull-requests.md)
- [About how the Guide, the hooks and the resident host work together](how-the-guide-hooks-and-resident-host-work-together.md)
- [About how atlas decides what to trust and what it never sends](how-atlas-decides-what-to-trust.md)

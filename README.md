# pi-compact

`pi-compact` lets an agent trigger Pi’s built-in context compaction when the user authorizes it, or on its own judgment once context usage passes 70%. It provides a minimal tool for the mechanism and a skill for safe-use policy.

## Install

```bash
pi install git:github.com/williamleong/pi-compact
```

Then reload Pi:

```text
/reload
```

## What it adds

- tool: `compact_context`
- skill: `pi-compact`
- a hidden notice to the agent when context usage passes 70%

The tool invokes Pi’s compaction function and accepts optional instructions for the generated summary. The skill tells the agent when it may use the tool.

## When the agent may compact

The agent may compact after:

- a direct request from the user;
- the user’s explicit approval of an agent proposal;
- a standing authorization with clear boundaries; or
- context usage passes 70%, if the agent judges it useful.

The last case is a suggestion. When usage passes 70%, the point where Pi’s footer turns yellow, the extension tells the agent once that it may compact. The agent decides whether and when, and carrying on is fine. The notice does not start a turn, and it repeats only if usage is above 70% again after a compaction or a drop. To opt out, tell the agent not to compact.

A direct request or approval authorizes one compaction by default. A standing authorization can cover repeated compactions during the current session, such as:

> For this session, compact between discrete tasks.

The policy is advisory and does not add a redundant confirmation dialog. If authorization is unclear, the agent should ask before calling the tool.

## Examples

Direct request:

> Compact now and preserve the current implementation decisions.

Proposal and approval:

> **Agent:** We finished the migration and the context is large. Would you like me to compact before the next task?
>
> **User:** Yes.

Standing authorization:

> For this session, compact between discrete tasks and preserve unresolved issues.

## Safe behavior

The agent should call `compact_context` as a final, standalone action at a completed task boundary. It should finish active edits, commands, tests, and other tools first.

The tool prevents overlapping compactions and reports start, completion, and failure through Pi’s UI when available. It does not retry automatically.

## Compaction and history

Compaction is lossy: Pi summarizes older context while retaining recent messages. The full session history remains in Pi’s JSONL session file and can still be revisited with `/tree`.

## Development

```bash
npm run check
npm test
```

## License

MIT

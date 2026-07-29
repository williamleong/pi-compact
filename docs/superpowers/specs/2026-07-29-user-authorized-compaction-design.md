# User-Authorized Compaction Design

## Purpose

Simplify `pi-compact` into a small Pi package that lets the model trigger context compaction only when the user has authorized it. The package will separate mechanism from policy:

- an extension exposes a minimal compaction tool;
- a skill defines when the model may call that tool.

The package will not schedule compaction by turns, tools, lifecycle events, or context thresholds.

## Authorization Model

Compaction remains under user control. The model may call the tool only under one of these conditions:

1. The user directly requests a compaction.
2. The model proposes a compaction and the user approves it.
3. The user grants a standing rule for the current session, such as “compact between discrete tasks.”

A standing rule authorizes calls only within its stated boundaries. It ends with the session unless the user explicitly states a broader scope. Ambiguous consent does not authorize compaction; the model must ask.

Authorization is advisory and enforced through the skill and tool guidance. The extension will not parse conversation history, store grants, or open a second confirmation dialog.

## Extension

The extension will register one tool named `compact_context`.

### Parameters

- `customInstructions` (optional string): Extra guidance for Pi’s compaction summary.

### Execution

The tool will:

1. invoke `ctx.compact()` with the optional instructions;
2. notify the user when compaction starts, completes, or fails when UI is available;
3. return a short acknowledgement with Pi’s `terminate` hint so no unnecessary model turn follows;
4. prevent a second invocation while a compaction is already in flight.

The tool will not decide when compaction is appropriate. It will contain concise prompt guidance that repeats the authorization requirement and directs the model to call it as a final, standalone action at a safe boundary.

## Skill

The companion `pi-compact` skill will teach the model to:

- require a direct request, explicit approval, or active standing authorization;
- propose compaction when it may help but authorization is absent;
- call the tool only after current work and tool sequences have finished;
- avoid compacting short conversations merely for tidiness;
- avoid repeated retries after failure without user approval;
- preserve decisions, constraints, modified and read files, unresolved issues, next steps, and active standing authorization in custom summary instructions;
- distinguish a one-time grant from a session-scoped standing rule;
- ask rather than infer when authorization or timing is unclear.

The skill will include examples for direct requests, proposal-and-approval flows, standing session rules, ambiguous requests, and prohibited autonomous calls.

## Removed Behavior

The current scheduling system will be removed:

- `compact_control` actions for scheduling, listing, and clearing rules;
- `/compact-after`, `/compact-rules`, and `/compact-clear` commands;
- persisted rule state and footer status;
- turn, agent, context-threshold, and tool-triggered schedules;
- parsing and countdown logic in `core.js`.

This deletion keeps the package aligned with the user-controlled design and avoids two overlapping policy systems.

## Error Handling

Synchronous errors from `ctx.compact()` and asynchronous errors reported through `onError` will clear the in-flight guard and produce an error notification. Successful completion will also clear the guard. A concurrent call will return a clear non-success result without starting another compaction.

The extension will not retry automatically.

## Testing

Tests will verify:

- exactly one tool is registered with the intended schema and guidance, with no commands, event hooks, or persisted state;
- custom instructions are passed unchanged to `ctx.compact()`;
- completion and failure callbacks clear the in-flight guard;
- concurrent calls do not trigger multiple compactions;
- UI notifications are guarded by `ctx.hasUI`;
- obsolete scheduling behavior and package documentation are removed;
- the skill states the authorization, standing-rule, safe-boundary, and ambiguity policies explicitly.

## Documentation

The README will describe:

- the `compact_context` tool;
- the user-authorization policy;
- one-time and session-standing authorization examples;
- installation and reload steps;
- the fact that Pi compaction is lossy while full session history remains in JSONL.

## Success Criteria

The package exposes only the minimal compaction mechanism and its policy skill. The model can compact after a direct request or approved proposal, and it can follow an explicit standing session rule. It does not compact without authorization, schedule hidden future rules, or require a redundant confirmation dialog.

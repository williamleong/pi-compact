---
name: pi-compact
description: Decide when and how to compact Pi context safely. Use when the user directly requests compaction, approves a proposed compaction, grants a standing compaction rule for the current session, or asks when compaction would be appropriate, or when considering compaction after a notice that context usage is above 70%.
---

# pi-compact

Use `compact_context` to trigger Pi’s built-in context compaction. Compaction is lossy, so it needs either user authorization or context usage above 70%.

## When you may compact

Call `compact_context` only when at least one condition is true:

1. The user makes a direct user request to compact.
2. You propose compaction and receive explicit approval.
3. The user grants an active standing authorization with clear boundaries.
4. Context usage is above 70% and you judge compaction useful.

If the user has asked you not to compact, that overrides condition 4.

At or below 70%, do not infer authorization from conversation length or a general preference for efficiency. If a user's authorization is ambiguous, ask before calling the tool.

## Above 70%: your own judgment

The extension sends one hidden notice when usage passes 70%, and another only if usage is above 70% again after a compaction or a drop. The notice gives permission, not an instruction. It expires at the next compaction or once usage drops back to 70%, so ignore an older notice that is still in context after a compaction. Whether and when to compact is up to you, and you need not explain a decision to carry on. Pi's automatic compaction, when enabled, still covers the context limit, so waiting is safe.

Reasons to compact:

- a phase of work has just finished;
- the older context is mostly stale tool output;
- a lot of work remains.

Reasons to wait:

- you are in the middle of debugging or another unfinished step;
- exact earlier details still matter;
- the user is likely to ask about what was just done;
- the task is nearly finished.

## Authorization scope

A direct request or approval authorizes one compaction unless the user says otherwise.

A standing authorization may permit repeated compactions during the current session. Follow only the rule the user stated. For example, “For this session, compact between discrete tasks” authorizes compaction after each completed discrete task, but not during a task. Do not carry a session rule into another session.

## Safe use

Call `compact_context` as the final, standalone action at a safe task boundary. The gap between two steps of a longer task counts once the current step has settled; you continue from the summary afterwards. Finish active reasoning, edits, commands, tests, and other tool calls first. Never call it in the middle of unfinished work or in parallel with unrelated tools.

Do not compact a short conversation merely for tidiness. If compaction may help but none of the conditions above applies, propose it briefly and explain why.

When useful, pass `customInstructions` that preserve:

- user goals, decisions, and constraints;
- files read and modified files;
- completed work and verification evidence;
- unresolved issues and blockers;
- concrete next steps;
- any active standing authorization and its scope.

If compaction fails, report the failure. Do not retry automatically without a new request, approval, or an already applicable standing authorization.

## Examples

### Direct request

User: “Compact now and preserve the implementation decisions.”

Action: Call `compact_context` once with `customInstructions` that preserve implementation decisions and current work state.

### Proposal and approval

Assistant: “We have finished the migration and the context is large. Would you like me to compact before the next task?”

User: “Yes.”

Action: Treat the reply as explicit approval for one compaction and call `compact_context`.

### Standing session rule

User: “For this session, compact between discrete tasks.”

Action: After each discrete task is fully complete, call `compact_context` as a safe task boundary action. Preserve the standing authorization in the summary instructions.

### Ambiguous request

User: “Keep the context manageable.”

Action: Ask whether the user wants compaction and whether approval is one-time or a standing authorization. Do not call the tool yet.

### Above 70%, between phases

Situation: A notice reported 71% usage. The research phase is done, its findings are saved to a file, and implementation comes next.

Action: Compacting now is reasonable. Call `compact_context` with instructions that preserve the decisions, file paths, and next steps.

### Above 70%, mid-debugging

Situation: A notice reported 71% usage while you are comparing earlier log output with a new failure.

Action: Carry on. Reconsider at a later break if it seems useful.

### At or below 70%, no authorization

Situation: The conversation is long, but there has been no notice and the user has not authorized compaction.

Action: Propose compaction if it would help. Do not call `compact_context` until the user approves.

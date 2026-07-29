---
name: pi-compact
description: Trigger safe, user-authorized Pi context compaction. Use when the user directly requests compaction, approves a proposed compaction, grants a standing compaction rule for the current session, or asks when compaction would be appropriate.
---

# pi-compact

Use `compact_context` to trigger Pi’s built-in context compaction. Compaction is lossy, so user authorization is required.

## Authorization required

Call `compact_context` only when at least one condition is true:

1. The user makes a direct user request to compact.
2. You propose compaction and receive explicit approval.
3. The user grants an active standing authorization with clear boundaries.

Do not infer authorization from context pressure, conversation length, or a general preference for efficiency. If authorization or timing is ambiguous, ask the user before calling the tool.

## Authorization scope

A direct request or approval authorizes one compaction unless the user says otherwise.

A standing authorization may permit repeated compactions during the current session. Follow only the rule the user stated. For example, “For this session, compact between discrete tasks” authorizes compaction after each completed discrete task, but not during a task. Do not carry a session rule into another session.

## Safe use

Call `compact_context` as the final, standalone action at a safe task boundary. Finish active reasoning, edits, commands, tests, and other tool calls first. Never call it in the middle of unfinished work or in parallel with unrelated tools.

Do not compact a short conversation merely for tidiness. If compaction may help but no authorization exists, propose it briefly and explain why.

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

### Prohibited autonomous call

Situation: Context usage is high, but the user has not requested or approved compaction and no standing authorization applies.

Action: Propose compaction. Do not call `compact_context` until the user approves.

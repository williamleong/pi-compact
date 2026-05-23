---
name: pi-compact
description: Schedule future pi context compactions. Use when the user asks to compact after or when some condition happens, such as 'compact after this task', 'compact after 3 turns', 'compact when context > 70%', 'compact after agent_end', 'compact after turn_end', 'compact after tool bash', or when they want to list or clear scheduled compactions.
---

# pi-compact

Use the `compact_control` tool instead of only describing what you would do.

## When to use

Use this skill when the user wants future compaction behavior, for example:

- compact after this task
- compact after 2 turns
- compact when context > 75%
- compact after tool read
- compact after agent_end
- list compact rules
- clear compact rule 2

## Tool mapping

Call `compact_control` with one of these actions:

- `schedule`
- `list`
- `clear`

## Scheduling guide

Normalize the user's request into one of these `when` strings when possible:

- `this task`
- `this turn`
- `3 turns`
- `context > 70%`
- `agent_end`
- `turn_end`
- `tool bash`

If the user provides extra preferences for the future compaction summary, pass them through `instructions`.

## Examples

- User: `compact after this task`
  - Tool: `compact_control` with `action: schedule`, `when: "this task"`

- User: `compact when context > 80% and focus on code changes`
  - Tool: `compact_control` with `action: schedule`, `when: "context > 80%"`, `instructions: "Focus on code changes."`

- User: `what compact rules are active?`
  - Tool: `compact_control` with `action: list`

- User: `clear compact rule 3`
  - Tool: `compact_control` with `action: clear`, `id: 3`

- User: `clear all compact rules`
  - Tool: `compact_control` with `action: clear`

## Ambiguity

If the user's schedule is not clearly one of the supported forms, ask a brief clarifying question instead of guessing.

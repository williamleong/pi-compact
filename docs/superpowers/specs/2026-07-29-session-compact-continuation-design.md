# Event-Authoritative Post-Compaction Continuation

## Problem

`compact_context` starts manual compaction asynchronously and returns `terminate: true`. With Pi automatic compaction enabled, post-turn automatic compaction can finish first. The manual attempt then reports `Already compacted`, so its `onComplete` callback never runs even though Pi successfully compacted the session. Callback-based continuation therefore misses a valid success.

## Design

The extension will treat Pi's `session_compact` event as the authoritative success signal. Before invoking `ctx.compact()`, the tool creates one in-memory pending continuation request. The next `session_compact` event consumes that request, regardless of whether manual, threshold, or overflow compaction produced the saved entry.

After consuming the request, the extension immediately queues the hidden continuation with `triggerTurn: true` and `deliverAs: "followUp"`. Queuing it from `session_compact` while the terminating turn is still active ensures Pi sees pending follow-up work before emitting `agent_settled`; waiting for `agent_settled` would create a transient false-idle boundary for lifecycle integrations.

The manual `onComplete` callback no longer triggers continuation. It may clear the in-flight guard, but successful state is established by `session_compact`.

## State and Ordering

The extension maintains one request with these conceptual states:

1. `pending`: the tool requested compaction but no successful event has arrived.
2. `ready`: `session_compact` succeeded, but the agent is not idle.
3. `consumed`: continuation was sent exactly once.
4. `failed`: the specific attempt failed before any successful compaction event.

The implementation need not expose these names if equivalent booleans preserve the same transitions.

JavaScript event handling is synchronous between state mutation and `ctx.compact()`, so no compaction event can consume the request before it is marked pending.

## Error Handling

If `onError` runs before any matching `session_compact`, the extension clears the request, clears the in-flight guard, and reports the failure.

If `session_compact` already consumed the request, a later error from the losing manual attempt—especially `Already compacted`—must not clear continuation state or report the overall operation as failed. Pi already completed the requested compaction.

A synchronous exception from `ctx.compact()` remains a genuine failure and is rethrown after state cleanup.

## Tests

Tests will verify:

- `session_compact` is the only successful-compaction continuation hook.
- Automatic compaction can win, followed by manual `onError("Already compacted")`, while continuation is still sent once.
- A successful event queues continuation before the terminating turn settles, whether Pi is currently idle or busy.
- Repeated lifecycle callbacks cannot send duplicate continuations.
- A genuine error before `session_compact` clears state and permits another request.
- Existing authorization, custom-instruction forwarding, UI-free operation, and synchronous-error behavior remain intact.

## Scope

This change does not disable Pi automatic compaction, alter global settings, retry compaction, persist continuation state across reloads, or change authorization policy.

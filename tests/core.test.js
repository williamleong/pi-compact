import test from "node:test";
import assert from "node:assert/strict";

import {
  advanceAgentEnd,
  advanceTurnEnd,
  buildCompactionInstructions,
  clearRules,
  createEmptyState,
  formatRule,
  formatRuleList,
  markToolObserved,
  parseSchedule,
  sanitizeState,
  scheduleRule,
} from "../extensions/pi-compact/core.js";

test("parseSchedule handles supported forms", () => {
  assert.deepEqual(parseSchedule("this task"), {
    ok: true,
    spec: { kind: "turn_end", sourceText: "this task" },
  });

  assert.deepEqual(parseSchedule("3 turns"), {
    ok: true,
    spec: { kind: "turns", turns: 3, sourceText: "3 turns" },
  });

  assert.deepEqual(parseSchedule("context > 75%"), {
    ok: true,
    spec: { kind: "context_percent", thresholdPercent: 75, sourceText: "context > 75%" },
  });

  assert.deepEqual(parseSchedule("agent end"), {
    ok: true,
    spec: { kind: "agent_end", sourceText: "agent end" },
  });

  assert.deepEqual(parseSchedule("tool bash"), {
    ok: true,
    spec: { kind: "tool", toolName: "bash", sourceText: "tool bash" },
  });
});

test("scheduleRule creates countdown rules and advanceTurnEnd decrements them", () => {
  const initial = createEmptyState();
  const scheduled = scheduleRule(initial, "2 turns");
  assert.equal(scheduled.ok, true);
  assert.equal(scheduled.rule.remainingTurns, 2);

  const firstTurn = advanceTurnEnd(scheduled.state, null);
  assert.equal(firstTurn.matched.length, 0);
  assert.equal(firstTurn.state.rules[0].remainingTurns, 1);

  const secondTurn = advanceTurnEnd(firstTurn.state, null);
  assert.equal(secondTurn.matched.length, 1);
  assert.equal(secondTurn.state.rules.length, 0);
  assert.equal(formatRule(secondTurn.matched[0]), "#1 after 2 turns");
});

test("tool rules arm on matching tool call and fire at turn end", () => {
  const initial = scheduleRule(createEmptyState(), "tool read");
  assert.equal(initial.ok, true);

  const armed = markToolObserved(initial.state, "read");
  assert.equal(armed.changed, true);
  assert.equal(armed.state.rules[0].pending, true);

  const fired = advanceTurnEnd(armed.state, null);
  assert.equal(fired.matched.length, 1);
  assert.equal(fired.state.rules.length, 0);
});

test("context rules persist after firing", () => {
  const scheduled = scheduleRule(createEmptyState(), "context > 70%");
  assert.equal(scheduled.ok, true);

  const result = advanceTurnEnd(scheduled.state, 85);
  assert.equal(result.matched.length, 1);
  assert.equal(result.state.rules.length, 1);
  assert.equal(result.state.rules[0].thresholdPercent, 70);
});

test("agent_end rules fire only on agent end", () => {
  const scheduled = scheduleRule(createEmptyState(), "agent_end");
  assert.equal(scheduled.ok, true);

  const atTurnEnd = advanceTurnEnd(scheduled.state, null);
  assert.equal(atTurnEnd.matched.length, 0);
  assert.equal(atTurnEnd.state.rules.length, 1);

  const atAgentEnd = advanceAgentEnd(atTurnEnd.state);
  assert.equal(atAgentEnd.matched.length, 1);
  assert.equal(atAgentEnd.state.rules.length, 0);
});

test("clearRules clears one rule or all rules", () => {
  const one = scheduleRule(createEmptyState(), "this task");
  const two = scheduleRule(one.state, "context > 70%");

  const clearOne = clearRules(two.state, 1);
  assert.equal(clearOne.ok, true);
  assert.equal(clearOne.state.rules.length, 1);
  assert.equal(clearOne.state.rules[0].id, 2);

  const clearAll = clearRules(clearOne.state);
  assert.equal(clearAll.ok, true);
  assert.equal(clearAll.state.rules.length, 0);
});

test("sanitizeState drops invalid rules and repairs nextId", () => {
  const state = sanitizeState({
    nextId: 1,
    rules: [
      { id: 2, kind: "turn_end", sourceText: "this task", createdAt: 1 },
      { id: 3, kind: "tool", toolName: "bash", pending: true, createdAt: 1 },
      { id: -1, kind: "bad" },
    ],
  });

  assert.equal(state.rules.length, 2);
  assert.equal(state.nextId, 4);
});

test("formatRuleList and buildCompactionInstructions stay readable", () => {
  const first = scheduleRule(createEmptyState(), "this task", "Focus on code changes.");
  const second = scheduleRule(first.state, "context > 80%", "Mention modified files.");
  const list = formatRuleList(second.state);
  const instructions = buildCompactionInstructions(second.state.rules);

  assert.match(list, /Scheduled compactions:/);
  assert.match(list, /#1 after this task/);
  assert.match(list, /#2 when context > 80%/);
  assert.match(instructions, /Triggered scheduled compaction rule/);
  assert.match(instructions, /Focus on code changes/);
  assert.match(instructions, /Mention modified files/);
});

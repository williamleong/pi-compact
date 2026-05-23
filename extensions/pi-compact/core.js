export const STATE_ENTRY_TYPE = "pi-compact-state";
export const STATE_VERSION = 1;

export function createEmptyState() {
  return { version: STATE_VERSION, nextId: 1, rules: [] };
}

export function normalizeToolName(value) {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, "-");
}

function normalizeInput(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function parseSchedule(value) {
  let text = normalizeInput(value);
  if (!text) {
    return {
      ok: false,
      error:
        "Missing schedule. Try 'this task', '3 turns', 'context > 70%', 'agent_end', 'turn_end', or 'tool bash'.",
    };
  }

  text = text
    .replace(/^compact\s+/, "")
    .replace(/^after\s+/, "")
    .replace(/^when\s+/, "")
    .replace(/^on\s+/, "")
    .trim();

  if (["this task", "task", "current task", "this prompt", "current prompt"].includes(text)) {
    return { ok: true, spec: { kind: "turn_end", sourceText: text } };
  }

  if (["this turn", "turn", "current turn", "end of turn", "next turn end"].includes(text)) {
    return { ok: true, spec: { kind: "turn_end", sourceText: text } };
  }

  const turnsMatch = text.match(/^(\d+)\s+turns?$/);
  if (turnsMatch) {
    const turns = Number(turnsMatch[1]);
    if (!Number.isInteger(turns) || turns <= 0) {
      return { ok: false, error: "Turn count must be a positive integer." };
    }
    return { ok: true, spec: { kind: "turns", turns, sourceText: text } };
  }

  const contextMatch = text.match(/^context(?: usage)?\s*(?:>|>=|over|above|at least)?\s*(\d{1,3})%?$/);
  if (contextMatch) {
    const thresholdPercent = Number(contextMatch[1]);
    if (!Number.isFinite(thresholdPercent) || thresholdPercent < 1 || thresholdPercent > 100) {
      return { ok: false, error: "Context threshold must be between 1 and 100." };
    }
    return {
      ok: true,
      spec: { kind: "context_percent", thresholdPercent, sourceText: text },
    };
  }

  const eventText = text.replace(/\s+/g, "_");
  if (eventText === "agent_end") {
    return { ok: true, spec: { kind: "agent_end", sourceText: text } };
  }
  if (eventText === "turn_end") {
    return { ok: true, spec: { kind: "turn_end", sourceText: text } };
  }

  const toolMatch = text.match(/^tool\s+([a-z0-9._-]+)$/);
  if (toolMatch) {
    return {
      ok: true,
      spec: { kind: "tool", toolName: normalizeToolName(toolMatch[1]), sourceText: text },
    };
  }

  return {
    ok: false,
    error:
      "Unsupported schedule. Try 'this task', '3 turns', 'context > 70%', 'agent_end', 'turn_end', or 'tool bash'.",
  };
}

export function createRule(spec, id, instructions, now = Date.now()) {
  const base = {
    id,
    kind: spec.kind,
    sourceText: spec.sourceText,
    createdAt: now,
    instructions: normalizeOptionalText(instructions),
  };

  switch (spec.kind) {
    case "turn_end":
    case "agent_end":
      return base;
    case "turns":
      return { ...base, turns: spec.turns, remainingTurns: spec.turns };
    case "context_percent":
      return { ...base, thresholdPercent: spec.thresholdPercent };
    case "tool":
      return { ...base, toolName: spec.toolName, pending: false };
    default:
      throw new Error(`Unknown schedule kind: ${spec.kind}`);
  }
}

export function scheduleRule(state, when, instructions, now = Date.now()) {
  const parsed = parseSchedule(when);
  if (!parsed.ok) return parsed;

  const rule = createRule(parsed.spec, state.nextId, instructions, now);
  return {
    ok: true,
    rule,
    state: {
      ...state,
      nextId: state.nextId + 1,
      rules: [...state.rules, rule],
    },
  };
}

export function clearRules(state, id) {
  if (id === undefined || id === null) {
    return { ok: true, cleared: state.rules.length, state: { ...state, rules: [] } };
  }

  const numericId = Number(id);
  if (!Number.isInteger(numericId)) {
    return { ok: false, error: "Rule id must be an integer." };
  }

  const before = state.rules.length;
  const rules = state.rules.filter((rule) => rule.id !== numericId);
  if (rules.length === before) {
    return { ok: false, error: `Rule #${numericId} was not found.` };
  }

  return { ok: true, cleared: before - rules.length, state: { ...state, rules } };
}

export function markToolObserved(state, toolName) {
  const normalized = normalizeToolName(toolName);
  let changed = false;
  const rules = state.rules.map((rule) => {
    if (rule.kind !== "tool" || rule.toolName !== normalized || rule.pending) return rule;
    changed = true;
    return { ...rule, pending: true };
  });
  return { changed, state: changed ? { ...state, rules } : state };
}

export function advanceTurnEnd(state, contextPercent) {
  const matched = [];
  const rules = [];

  for (const rule of state.rules) {
    switch (rule.kind) {
      case "turn_end":
        matched.push(rule);
        break;
      case "turns": {
        const remainingTurns = rule.remainingTurns - 1;
        if (remainingTurns <= 0) matched.push({ ...rule, remainingTurns: 0 });
        else rules.push({ ...rule, remainingTurns });
        break;
      }
      case "tool":
        if (rule.pending) matched.push({ ...rule, pending: false });
        else rules.push(rule);
        break;
      case "context_percent":
        if (Number.isFinite(contextPercent) && contextPercent > rule.thresholdPercent) matched.push(rule);
        rules.push(rule);
        break;
      default:
        rules.push(rule);
        break;
    }
  }

  return { matched, state: { ...state, rules } };
}

export function advanceAgentEnd(state) {
  const matched = [];
  const rules = [];

  for (const rule of state.rules) {
    if (rule.kind === "agent_end") matched.push(rule);
    else rules.push(rule);
  }

  return { matched, state: { ...state, rules } };
}

export function formatRule(rule) {
  switch (rule.kind) {
    case "turn_end":
      return `#${rule.id} after this task`;
    case "agent_end":
      return `#${rule.id} after agent_end`;
    case "turns": {
      const turnLabel = `turn${rule.turns === 1 ? "" : "s"}`;
      return rule.remainingTurns === rule.turns || rule.remainingTurns <= 0
        ? `#${rule.id} after ${rule.turns} ${turnLabel}`
        : `#${rule.id} after ${rule.turns} ${turnLabel} (${rule.remainingTurns} left)`;
    }
    case "context_percent":
      return `#${rule.id} when context > ${rule.thresholdPercent}%`;
    case "tool":
      return `#${rule.id} after tool ${rule.toolName}${rule.pending ? " (armed)" : ""}`;
    default:
      return `#${rule.id} ${rule.kind}`;
  }
}

export function formatRuleList(state) {
  if (!state.rules.length) return "No scheduled compactions.";
  return `Scheduled compactions:\n${state.rules.map((rule) => `- ${formatRule(rule)}`).join("\n")}`;
}

export function formatStatus(state) {
  if (!state.rules.length) return undefined;
  const pieces = state.rules.slice(0, 2).map((rule) => {
    switch (rule.kind) {
      case "turn_end":
        return "task";
      case "agent_end":
        return "agent_end";
      case "turns":
        return `${rule.remainingTurns}t`;
      case "context_percent":
        return `ctx>${rule.thresholdPercent}%`;
      case "tool":
        return `tool:${rule.toolName}${rule.pending ? "*" : ""}`;
      default:
        return rule.kind;
    }
  });
  if (state.rules.length > 2) pieces.push(`+${state.rules.length - 2}`);
  return `compact ${pieces.join(" • ")}`;
}

export function buildCompactionInstructions(rules) {
  const compactRules = Array.isArray(rules) ? rules : [];
  const summary = compactRules.map(formatRule).join("; ");
  const custom = compactRules.map((rule) => normalizeOptionalText(rule.instructions)).filter(Boolean);
  if (!summary && !custom.length) return undefined;
  if (!custom.length) return `Triggered scheduled compaction rule(s): ${summary}.`;
  return [
    `Triggered scheduled compaction rule(s): ${summary}.`,
    "Additional instructions:",
    ...custom.map((text, index) => `${index + 1}. ${text}`),
  ].join("\n");
}

export function sanitizeState(value) {
  const fallback = createEmptyState();
  if (!value || typeof value !== "object") return fallback;

  const rules = [];
  if (Array.isArray(value.rules)) {
    for (const item of value.rules) {
      const rule = sanitizeRule(item);
      if (rule) rules.push(rule);
    }
  }

  const maxId = rules.reduce((max, rule) => Math.max(max, rule.id), 0);
  const nextId = Number.isInteger(value.nextId) && value.nextId > maxId ? value.nextId : maxId + 1;

  return {
    version: STATE_VERSION,
    nextId: Math.max(1, nextId),
    rules,
  };
}

export function statesEqual(left, right) {
  return JSON.stringify(sanitizeState(left)) === JSON.stringify(sanitizeState(right));
}

function sanitizeRule(value) {
  if (!value || typeof value !== "object") return null;
  const id = Number(value.id);
  const kind = typeof value.kind === "string" ? value.kind : "";
  if (!Number.isInteger(id) || id <= 0) return null;

  const base = {
    id,
    kind,
    sourceText: typeof value.sourceText === "string" ? value.sourceText : "",
    createdAt: Number.isFinite(value.createdAt) ? value.createdAt : Date.now(),
    instructions: normalizeOptionalText(value.instructions),
  };

  switch (kind) {
    case "turn_end":
    case "agent_end":
      return base;
    case "turns": {
      const turns = Number(value.turns);
      const remainingTurns = Number(value.remainingTurns);
      if (!Number.isInteger(turns) || turns <= 0) return null;
      if (!Number.isInteger(remainingTurns) || remainingTurns <= 0) return null;
      return { ...base, turns, remainingTurns };
    }
    case "context_percent": {
      const thresholdPercent = Number(value.thresholdPercent);
      if (!Number.isFinite(thresholdPercent) || thresholdPercent < 1 || thresholdPercent > 100) return null;
      return { ...base, thresholdPercent };
    }
    case "tool": {
      const toolName = normalizeToolName(value.toolName);
      if (!toolName) return null;
      return { ...base, toolName, pending: Boolean(value.pending) };
    }
    default:
      return null;
  }
}

function normalizeOptionalText(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? text : undefined;
}

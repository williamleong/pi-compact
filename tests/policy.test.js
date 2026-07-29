import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("skill requires authorization and safe compaction boundaries", async () => {
  const skill = (
    await readFile(new URL("../skills/pi-compact/SKILL.md", import.meta.url), "utf8")
  ).toLowerCase();

  for (const phrase of [
    "compact_context",
    "direct user request",
    "explicit approval",
    "standing authorization",
    "current session",
    "safe task boundary",
    "ask",
    "modified files",
    "unresolved issues",
  ]) {
    assert.ok(skill.includes(phrase), `skill must include: ${phrase}`);
  }

  assert.doesNotMatch(skill, /compact_control|context >|after \d+ turns|compact-after/);
});

test("README and package metadata describe only user-authorized compaction", async () => {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const pkg = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );

  assert.match(readme, /compact_context/);
  assert.match(readme, /direct request/i);
  assert.match(readme, /standing authorization/i);
  assert.match(readme, /lossy/i);
  assert.match(readme, /JSONL/);
  assert.doesNotMatch(
    readme,
    /compact_control|compact-after|compact-rules|compact-clear|context >|after N turns/i,
  );
  assert.match(pkg.description, /user-authorized/i);
});

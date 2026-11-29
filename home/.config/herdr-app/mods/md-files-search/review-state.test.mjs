import test from "node:test";
import assert from "node:assert/strict";
import { normalizeReview, createAgent, groupNotes, clearSent, pruneAgents } from "./review-state.js";

function note(id, agentId, body = id) {
  return { id, anchor: { quote: "passage", start: 12, before: "before", after: "after" },
    body, ...(agentId === undefined ? {} : { agentId }) };
}

test("legacy notes keep their content and receive distinct deterministic pending agents", () => {
  const first = { ...note("first"), resolved: true };
  const second = { ...note("second"), resolved: false };
  const stored = [first, second];
  const original = structuredClone(stored);
  const migrated = normalizeReview(stored);
  const [firstAgent, secondAgent] = migrated.agents;

  assert.notEqual(firstAgent.id, secondAgent.id);
  assert.deepEqual(migrated.agents.map(agent => agent.number), [1, 2]);
  assert.deepEqual(migrated.agents.map(agent => [agent.harness, agent.model]), [
    ["omp", "github-copilot/gpt-6-luna"], ["omp", "github-copilot/gpt-6-luna"],
  ]);
  assert.deepEqual(migrated.notes, [
    { ...note("first"), agentId: firstAgent.id },
    { ...note("second"), agentId: secondAgent.id },
  ]);
  assert.equal(normalizeReview([second]).notes[0].agentId, secondAgent.id);
  assert.deepEqual(normalizeReview(stored), migrated);
  assert.deepEqual(normalizeReview(migrated), migrated);
  assert.deepEqual(stored, original);
  assert.deepEqual(normalizeReview(undefined), { notes: [], agents: [] });
});

test("normalization preserves assignments and registry order while restoring missing agents", () => {
  const stored = {
    notes: [note("orphan", "missing"), note("assigned", "existing")],
    agents: [{ id: "empty", number: 7 }, {
      id: "existing", number: 3, harness: "claude", model: "", metadata: { color: "blue" },
    }],
  };
  const original = structuredClone(stored);
  const normalized = normalizeReview(stored);

  assert.deepEqual(normalized, {
    notes: stored.notes,
    agents: [
      { id: "empty", number: 7, harness: "omp", model: "github-copilot/gpt-6-luna" },
      stored.agents[1],
      { id: "missing", number: 8, harness: "omp", model: "github-copilot/gpt-6-luna" },
    ],
  });
  assert.deepEqual(normalizeReview(normalized), normalized);
  assert.deepEqual(stored, original);
});

test("grouping follows agent order and saved note order, never empty groups or note adjacency", () => {
  const agents = [
    { id: "second", number: 2, harness: "omp", model: "custom/model" },
    { id: "empty", number: 3, harness: "codex", model: "" },
    { id: "first", number: 1, harness: "pi", model: "pi-model" },
  ];
  const first = note("first-note", "first");
  const second = note("second-note", "second");
  const third = note("third-note", "first");
  const state = { agents, notes: [first, second, third] };
  const original = structuredClone(state);

  assert.deepEqual(groupNotes(state), [
    { agent: agents[0], notes: [second] },
    { agent: agents[2], notes: [first, third] },
  ]);
  assert.deepEqual(state, original);
});

test("new agent numbers advance beyond the maximum without changing existing agents", () => {
  const agents = [{ id: "higher", number: 7 }, { id: "lower", number: 2 }];
  const created = createAgent(agents, "new");

  assert.deepEqual(created, { id: "new", number: 8, harness: "omp", model: "github-copilot/gpt-6-luna" });
  assert.deepEqual(createAgent([...agents, created], "next"), {
    id: "next", number: 9, harness: "omp", model: "github-copilot/gpt-6-luna",
  });
  assert.deepEqual(createAgent([], "first"), {
    id: "first", number: 1, harness: "omp", model: "github-copilot/gpt-6-luna",
  });
  assert.deepEqual(agents, [{ id: "higher", number: 7 }, { id: "lower", number: 2 }]);
});

test("saved launch settings round trip with their assigned notes and agent metadata", () => {
  const agents = [
    { id: "omp-default", number: 1, harness: "omp", model: "" },
    { id: "custom", number: 2, harness: "copilot", model: "custom-model", metadata: { color: "blue" } },
    { id: "own-default", number: 3, harness: "pi" },
    { id: "unsupported", number: 4, harness: "unknown", model: "keep-this-choice" },
    { id: "model-only", number: 5, model: "chosen-omp-model" },
  ];
  const stored = { agents, notes: agents.map(agent => note("note-" + agent.id, agent.id)) };
  const original = structuredClone(stored);
  const normalized = normalizeReview(stored);
  const restored = normalizeReview(JSON.parse(JSON.stringify(normalized)));

  assert.deepEqual(restored, {
    notes: stored.notes,
    agents: [
      { ...agents[0], model: "github-copilot/gpt-6-luna" },
      agents[1],
      { ...agents[2], model: "" },
      agents[3],
      { ...agents[4], harness: "omp" },
    ],
  });
  const groups = groupNotes(restored);
  assert.deepEqual(groups.map(group => group.notes[0]), stored.notes);
  assert.deepEqual(clearSent(restored, groups[0].notes, [groups[0].agent.id]), {
    notes: restored.notes.slice(1), agents: restored.agents.slice(1),
  });
  assert.deepEqual(stored, original);
});

test("reassigning the second note to Agent 1 lets the next note use Agent 2", () => {
  const firstAgent = { ...createAgent([], "first-agent"), harness: "pi", model: "custom-model" };
  const firstNote = note("first-note", firstAgent.id);
  const secondAgent = createAgent([firstAgent], "second-agent");
  const secondNote = note("second-note", secondAgent.id);
  const state = {
    agents: [firstAgent, secondAgent],
    notes: [firstNote, { ...secondNote, agentId: firstAgent.id }],
  };
  const original = structuredClone(state);
  const pruned = pruneAgents(state);
  const nextAgent = createAgent(pruned.agents, "next-agent");

  assert.equal(firstAgent.number, 1);
  assert.equal(secondAgent.number, 2);
  assert.equal(nextAgent.number, 2);
  assert.deepEqual(pruned, { notes: state.notes, agents: [firstAgent] });
  assert.equal(pruned.notes, state.notes);
  assert.deepEqual(groupNotes(pruned), [{ agent: firstAgent, notes: state.notes }]);
  assert.deepEqual(state, original);
});

test("pruning protects a pending draft without keeping unrelated empty agents or renumbering", () => {
  const active = { ...createAgent([], "active"), number: 4, harness: "codex", model: "custom" };
  const unused = createAgent([active], "unused");
  const draft = createAgent([active, unused], "draft");
  const state = { notes: [note("saved", active.id)], agents: [active, unused, draft] };

  assert.deepEqual(pruneAgents(state, draft.id), { notes: state.notes, agents: [active, draft] });
  assert.deepEqual(pruneAgents(state), { notes: state.notes, agents: [active] });
  assert.equal(createAgent(pruneAgents(state, draft.id).agents, "next").number, 7);
});

test("partial handoff clears only unchanged sent snapshots and unreferenced batch agents", () => {
  const sentNotes = [
    note("accepted", "accepted"), note("body-edited", "edited"),
    note("anchor-edited", "edited"), note("reassigned", "old-assignment"),
  ];
  const accepted = { ...sentNotes[0], anchor: { after: "after", before: "before", start: 12, quote: "passage" } };
  const bodyEdited = { ...sentNotes[1], body: "updated while sending" };
  const anchorEdited = { ...sentNotes[2], anchor: { ...sentNotes[2].anchor, start: 99 } };
  const reassigned = { ...sentNotes[3], agentId: "new-assignment" };
  const failed = note("failed", "failed");
  const added = note("new-note", "accepted");
  const agents = [
    { id: "accepted", number: 1 }, { id: "edited", number: 2 },
    { id: "old-assignment", number: 3 }, { id: "failed", number: 4 },
    { id: "unused-batch", number: 5 }, { id: "outside-batch", number: 6 },
    { id: "new-assignment", number: 7 },
  ];
  const state = { agents, notes: [accepted, bodyEdited, anchorEdited, reassigned, failed, added] };
  const original = structuredClone(state);
  const result = clearSent(state, sentNotes,
    ["accepted", "edited", "old-assignment", "failed", "unused-batch"]);

  assert.deepEqual(result, {
    notes: [bodyEdited, anchorEdited, reassigned, failed, added],
    agents: [agents[0], agents[1], agents[3], agents[5], agents[6]],
  });
  assert.deepEqual(state, original);
});

test("successful handoff removes sent and unused batch agents but not newer registry entries", () => {
  const sent = note("accepted", "sent");
  const newer = { id: "created-after-snapshot", number: 3 };
  const state = { notes: [sent], agents: [
    { id: "sent", number: 1 }, { id: "unused", number: 2 }, newer,
  ] };

  assert.deepEqual(clearSent(state, [structuredClone(sent)], ["sent", "unused"]), {
    notes: [], agents: [newer],
  });
});

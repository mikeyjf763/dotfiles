import { DEFAULT_HARNESS, DEFAULT_MODEL } from './review-launch.js';

function withSettings(agent) {
  const harness = agent.harness ?? DEFAULT_HARNESS;
  const model = harness === DEFAULT_HARNESS ? agent.model || DEFAULT_MODEL : agent.model ?? '';
  return { ...agent, harness, model };
}

function nextAgentNumber(agents) {
  return agents.reduce((number, agent) => Math.max(number, agent.number), 0) + 1;
}

export function createAgent(agents, id) {
  return withSettings({ id, number: nextAgentNumber(agents) });
}

export function normalizeReview(stored) {
  const agents = (Array.isArray(stored) ? [] : stored?.agents || []).map(withSettings);
  const knownIds = new Set(agents.map(agent => agent.id));
  let nextNumber = nextAgentNumber(agents);
  const notes = (Array.isArray(stored) ? stored : stored?.notes || []).map(saved => {
    const note = { ...saved };
    delete note.resolved;
    if (!note.agentId) note.agentId = "legacy:" + note.id;
    if (!knownIds.has(note.agentId)) {
      agents.push(withSettings({ id: note.agentId, number: nextNumber++ }));
      knownIds.add(note.agentId);
    }
    return note;
  });
  return { notes, agents };
}

export function groupNotes(state) {
  const { notes, agents } = normalizeReview(state);
  const groups = agents.map(agent => ({ agent, notes: [] }));
  const byId = new Map(groups.map(group => [group.agent.id, group]));
  for (const note of notes) byId.get(note.agentId).notes.push(note);
  return groups.filter(group => group.notes.length > 0);
}

export function pruneAgents(state, draftAgentId = null) {
  const retainedIds = new Set(state.notes.map(note => note.agentId));
  if (draftAgentId !== null) retainedIds.add(draftAgentId);
  return { notes: state.notes, agents: state.agents.filter(agent => retainedIds.has(agent.id)) };
}

function sameAnchor(left, right) {
  return left === right || (left != null && right != null &&
    left.quote === right.quote && left.start === right.start &&
    left.before === right.before && left.after === right.after);
}

export function clearSent(state, sentNotes, batchAgentIds) {
  const sentById = new Map(sentNotes.map(note => [note.id, note]));
  const notes = state.notes.filter(note => {
    const sent = sentById.get(note.id);
    return !sent || note.agentId !== sent.agentId || note.body !== sent.body ||
      !sameAnchor(note.anchor, sent.anchor);
  });
  const retainedAgentIds = new Set(notes.map(note => note.agentId));
  const batchIds = new Set(batchAgentIds);
  const agents = state.agents.filter(agent =>
    !batchIds.has(agent.id) || retainedAgentIds.has(agent.id));
  return { notes, agents };
}

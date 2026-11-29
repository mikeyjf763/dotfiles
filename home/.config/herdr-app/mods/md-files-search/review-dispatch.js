import { locateAnchor } from './review.js';
import { agentCommand } from './review-launch.js';

function noteTask(text, note, index) {
  const at = locateAnchor(text, note.anchor);
  let location;
  if (at === null) {
    location = 'Current location unavailable: the quoted passage has changed or cannot be uniquely located. The original quote and surrounding context are preserved below.';
  } else {
    let line = 1;
    for (let newline = text.indexOf('\n'); newline !== -1 && newline < at; newline = text.indexOf('\n', newline + 1)) line++;
    location = `Current location: line ${line}.`;
  }
  return [
    `Note ${index + 1} (${note.id})`,
    note.body,
    location,
    `Original anchored quote:\n${note.anchor.quote}`,
    `Original context before the quote:\n${note.anchor.before || ''}`,
    `Original context after the quote:\n${note.anchor.after || ''}`,
  ].join('\n\n');
}

function reason(error) {
  return error instanceof Error ? error.message : String(error);
}

export async function dispatchReviews({ file, text, space, folder, installed, groups }, launch, accepted) {
  const sentNotes = [];
  const receipts = [];
  const result = error => ({ sentNotes, receipts, error });
  const filename = file.split(/[\\/]/).pop();

  for (const group of groups) {
    if (!group.notes.length) continue;
    const label = `Agent ${group.agent.number}`;
    const task = [
      `Review file: ${file}`,
      `Pending review group: ${label} (${group.agent.id}).`,
      'Read the actual current file before answering. Address just this group\'s questions and proposed edits, using the anchored notes below as review input.',
      'Return concrete proposed patches and answers. DO NOT modify the shared source file: other agents are reviewing separate groups against the same file. Do not mark the notes resolved or complete.',
      ...group.notes.map((note, index) => noteTask(text, note, index)),
    ].join('\n\n');

    let receipt;
    try {
      const argv = agentCommand(group.agent, installed);
      receipt = await launch({ name: `Review: ${label} — ${filename}`, space, folder, argv, task, focus: false });
    } catch (error) {
      return result(`${label} launch failed: ${reason(error)}`);
    }
    if (!receipt || typeof receipt.tab !== 'string' || !receipt.tab.trim() ||
      typeof receipt.terminal !== 'string' || !receipt.terminal.trim()) {
      return result(`${label} launch returned an invalid acknowledgement: expected non-empty tab and terminal strings. The handoff is unconfirmed; no automatic retry was attempted.`);
    }
    try {
      await accepted(group, receipt);
    } catch (error) {
      return result(`${label} handoff is uncertain: tab ${receipt.tab} and terminal ${receipt.terminal} were created, but recording acceptance failed: ${reason(error)}. No later groups were launched; do not retry this group automatically.`);
    }
    sentNotes.push(...group.notes);
    receipts.push(receipt);
  }
  return result(null);
}

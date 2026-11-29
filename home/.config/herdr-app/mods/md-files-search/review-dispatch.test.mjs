import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchReviews } from './review-dispatch.js';

const file = '/reviews/spec.md';
const text = 'Heading\nFirst passage\nSecond passage\n';
const installed = [
  { key: 'omp', installed: true, run: ['omp', '--profile', 'review', '--model', 'old-luna', '--model=older-luna', '--no-tools'] },
  { key: 'claude', installed: true, run: ['/opt/bin/claude', '--permission-mode', 'plan', '--model=old-sonnet'] },
  { key: 'codex', installed: false, run: ['codex'] },
];
const options = { file, text, space: 'space-1', folder: '/reviews', installed };
const first = {
  id: 'note-1', agentId: 'agent-3', body: 'Explain the first claim.',
  anchor: { quote: 'First passage', start: 8, before: 'Heading\n', after: '\nSecond passage\n' },
};
const second = {
  id: 'note-2', agentId: 'agent-3', body: 'Propose a clearer version.',
  anchor: { quote: 'Second passage', start: 22, before: 'First passage\n', after: '\n' },
};
const third = { ...first, id: 'note-3', agentId: 'agent-1', body: 'Check the supporting evidence.' };

function group(number, notes, settings = {}) {
  return { agent: { id: `agent-${number}`, number, ...settings }, notes };
}

function receipt(number) {
  return { space: 'space-1', tab: `tab-${number}`, terminal: `terminal-${number}` };
}

test('launches each non-empty group with its own harness and model in registry order', async () => {
  const groups = [
    group(3, [first, second], { harness: 'omp', model: 'github-copilot/gpt-6-luna' }),
    group(2, [], { harness: 'unavailable', model: '' }),
    group(1, [third], { harness: 'claude', model: 'claude-sonnet-4-5' }),
  ];
  const original = structuredClone(installed);
  const launches = [];
  const events = [];
  const result = await dispatchReviews({ ...options, groups }, async args => {
    launches.push(args);
    events.push(args.name);
    return receipt(launches.length);
  }, async (acceptedGroup, ack) => {
    await Promise.resolve();
    events.push(`accepted ${acceptedGroup.agent.number} on ${ack.tab}`);
  });

  assert.deepEqual(events, [
    'Review: Agent 3 — spec.md', 'accepted 3 on tab-1',
    'Review: Agent 1 — spec.md', 'accepted 1 on tab-2',
  ]);
  assert.equal(launches.length, 2);
  assert.deepEqual(launches[0].argv, ['omp', '--profile', 'review', '--no-tools', '--model', 'github-copilot/gpt-6-luna']);
  assert.deepEqual(launches[1].argv, ['/opt/bin/claude', '--permission-mode', 'plan', '--model', 'claude-sonnet-4-5']);
  assert.deepEqual(installed, original);
  for (const launch of launches) {
    assert.equal(launch.space, 'space-1');
    assert.equal(launch.folder, '/reviews');
    assert.equal(launch.focus, false);
  }
  assert.ok(launches[0].task.includes(file));
  assert.ok(launches[0].task.includes('Agent 3'));
  assert.ok(launches[0].task.includes('agent-3'));
  assert.ok(launches[0].task.includes(first.body));
  assert.ok(launches[0].task.includes(second.body));
  assert.ok(!launches[0].task.includes(third.body));
  assert.deepEqual(result, { sentNotes: [first, second, third], receipts: [receipt(1), receipt(2)], error: null });
});

test('preserves original quotes and context when passages move or disappear', async () => {
  const missing = {
    id: 'missing', agentId: 'agent-3', body: 'Is this old assertion still justified?',
    anchor: {
      quote: 'Old assertion\nwith detail', start: 200,
      before: 'Original prefix\n', after: '\nOriginal suffix',
    },
  };
  let task;
  const result = await dispatchReviews({
    ...options,
    text: '# Changed\n\nNew introduction\nFirst passage\nTail\n',
    groups: [group(3, [first, missing])],
  }, async args => {
    task = args.task;
    return receipt(1);
  }, async () => {});

  assert.equal(result.error, null);
  assert.match(task, /Current location: line 4\./u);
  for (const note of [first, missing]) {
    assert.ok(task.includes(note.body));
    assert.ok(task.includes(note.anchor.quote));
    assert.ok(task.includes(note.anchor.before));
    assert.ok(task.includes(note.anchor.after));
  }
  assert.match(task, /quoted passage has changed or cannot be uniquely located/u);
  assert.ok(!task.includes('line 201'));
});

test('stops at the first launch failure or invalid acknowledgement without accepting that group', async t => {
  const failures = [
    ['launch rejection', () => { throw new Error('launcher unavailable'); }, /launcher unavailable/u],
    ['null acknowledgement', () => null, /invalid acknowledgement/u],
    ['missing terminal', () => ({ tab: 'tab-2' }), /invalid acknowledgement/u],
    ['empty tab', () => ({ tab: '', terminal: 'terminal-2' }), /invalid acknowledgement/u],
    ['blank terminal', () => ({ tab: 'tab-2', terminal: '  ' }), /invalid acknowledgement/u],
    ['non-string terminal', () => ({ tab: 'tab-2', terminal: 2 }), /invalid acknowledgement/u],
  ];
  for (const [name, fail, expectedError] of failures) {
    await t.test(name, async () => {
      const groups = [group(3, [first, second]), group(1, [third]), group(4, [{ ...third, agentId: 'agent-4' }])];
      let launches = 0;
      const acknowledged = [];
      const result = await dispatchReviews({ ...options, groups }, async () => {
        launches++;
        return launches === 1 ? receipt(1) : fail();
      }, async acceptedGroup => { acknowledged.push(acceptedGroup); });

      assert.equal(launches, 2);
      assert.deepEqual(acknowledged, [groups[0]]);
      assert.deepEqual(result.sentNotes, [first, second]);
      assert.deepEqual(result.receipts, [receipt(1)]);
      assert.match(result.error, /Agent 1/u);
      assert.match(result.error, expectedError);
    });
  }
});

test('rejects unavailable or unsupported selected harnesses without accepting or substituting them', async t => {
  for (const [harness, expectedError] of [
    ['codex', /codex.*not installed/u],
    ['pi', /pi.*not installed/u],
    ['unknown', /Unsupported review harness "unknown"/u],
  ]) {
    await t.test(harness, async () => {
      const groups = [group(3, [first]), group(1, [third], { harness, model: 'requested-model' }), group(4, [second])];
      const launches = [];
      const acknowledged = [];
      const result = await dispatchReviews({ ...options, groups }, async args => {
        launches.push(args);
        return receipt(launches.length);
      }, async acceptedGroup => { acknowledged.push(acceptedGroup); });

      assert.equal(launches.length, 1);
      assert.deepEqual(acknowledged, [groups[0]]);
      assert.deepEqual(result.sentNotes, [first]);
      assert.deepEqual(result.receipts, [receipt(1)]);
      assert.match(result.error, /Agent 1 launch failed/u);
      assert.match(result.error, expectedError);
    });
  }
});

test('reports an uncertain handoff when acceptance fails and never launches later groups', async () => {
  const groups = [group(3, [first]), group(1, [third]), group(4, [second])];
  let launches = 0;
  const acknowledged = [];
  const result = await dispatchReviews({ ...options, groups }, async () => receipt(++launches), async acceptedGroup => {
    acknowledged.push(acceptedGroup);
    if (acceptedGroup.agent.number === 1) throw new Error('shared state unavailable');
  });

  assert.equal(launches, 2);
  assert.deepEqual(acknowledged, groups.slice(0, 2));
  assert.deepEqual(result.sentNotes, [first]);
  assert.deepEqual(result.receipts, [receipt(1)]);
  assert.match(result.error, /Agent 1 handoff is uncertain/u);
  assert.match(result.error, /tab-2/u);
  assert.match(result.error, /shared state unavailable/u);
  assert.match(result.error, /do not retry this group automatically/u);
});

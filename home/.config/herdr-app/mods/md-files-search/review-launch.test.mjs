import test from 'node:test';
import assert from 'node:assert/strict';
import { agentCommand } from './review-launch.js';

// Model selection is exercised at the launch-argv seam, including configured launcher flags.
test('missing or empty omp settings override older configured models with exact Luna', () => {
  const installed = [{
    key: 'omp', installed: true,
    run: ['/opt/bin/omp', '--profile', 'reviews', '--model=github-copilot/gpt-5-luna', '--model', 'github-copilot/gpt-6-luna-utility'],
  }];
  const original = structuredClone(installed);

  for (const agent of [{}, { harness: 'omp' }, { harness: 'omp', model: '' }]) {
    assert.deepEqual(agentCommand(agent, installed), [
      '/opt/bin/omp', '--profile', 'reviews', '--model', 'github-copilot/gpt-6-luna',
    ]);
  }
  assert.deepEqual(installed, original);
});

test('each non-omp harness passes explicit model selection without losing configured flags', () => {
  for (const harness of ['claude', 'pi', 'codex', 'copilot']) {
    const installed = [{ key: harness, installed: true, run: [harness, '--profile', 'reviews', '--model', 'old', '--model=also-old', '--verbose'] }];
    const original = structuredClone(installed);

    assert.deepEqual(agentCommand({ harness, model: 'chosen-model' }, installed), [
      harness, '--profile', 'reviews', '--verbose', '--model', 'chosen-model',
    ]);
    assert.deepEqual(installed, original);
  }
});

test('empty or missing non-omp models preserve the selected harness configured defaults', () => {
  for (const harness of ['claude', 'pi', 'codex', 'copilot']) {
    for (const run of [[harness, '--verbose'], [harness, '--model=configured-default', '--verbose']]) {
      const installed = [{ key: harness, installed: true, run }];
      for (const agent of [{ harness }, { harness, model: '' }]) {
        const argv = agentCommand(agent, installed);
        assert.deepEqual(argv, run);
        assert.notEqual(argv, run);
      }
    }
  }
});

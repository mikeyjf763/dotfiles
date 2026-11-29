export const DEFAULT_HARNESS = 'omp';
export const DEFAULT_MODEL = 'github-copilot/gpt-6-luna';

export const HARNESSES = [
  { key: DEFAULT_HARNESS, label: 'omp', model: DEFAULT_MODEL },
  { key: 'claude', label: 'Claude Code', model: '' },
  { key: 'pi', label: 'Pi', model: '' },
  { key: 'codex', label: 'Codex', model: '' },
  { key: 'copilot', label: 'Copilot', model: '' },
];

export function agentCommand(agent, installed) {
  const harness = agent.harness ?? DEFAULT_HARNESS;
  if (!HARNESSES.some(option => option.key === harness)) {
    throw new Error(`Unsupported review harness "${harness}".`);
  }
  const launcher = installed.find(candidate => candidate.key === harness && candidate.installed);
  if (!launcher) throw new Error(`Review harness "${harness}" is not installed on this machine.`);
  if (!launcher.run?.length) throw new Error(`Review harness "${harness}" has no launch command configured.`);

  const model = harness === DEFAULT_HARNESS ? agent.model || DEFAULT_MODEL : agent.model ?? '';
  if (!model) return [...launcher.run];
  const argv = [launcher.run[0]];
  for (let index = 1; index < launcher.run.length; index++) {
    const argument = launcher.run[index];
    if (argument === '--model') index++;
    else if (!argument.startsWith('--model=')) argv.push(argument);
  }
  argv.push('--model', model);
  return argv;
}

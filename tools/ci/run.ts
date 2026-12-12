import { spawnSync } from 'node:child_process';

export function run(
  command: string,
  args: string[],
  { cwd, capture = false }: { cwd?: string; capture?: boolean } = {},
): string {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args[0]} failed (${result.signal ?? result.status})`,
    );
  }
  return result.stdout?.trim() ?? '';
}

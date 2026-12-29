import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { app } from 'electron';
import { z } from 'zod';

import type { AgentName } from '../shared/types';

/** Settings of the app itself. Losing them costs one click. */
const SettingsSchema = z.object({
  agent: z.enum(['codex', 'claude']).optional(),
});

const file = () => join(app.getPath('userData'), 'settings.json');

export function chosenAgent(): AgentName | undefined {
  try {
    return SettingsSchema.parse(JSON.parse(readFileSync(file(), 'utf-8')))
      .agent;
  } catch {
    return undefined;
  }
}

export function chooseAgent(agent: AgentName): void {
  writeFileSync(file(), `${JSON.stringify({ agent })}\n`);
}

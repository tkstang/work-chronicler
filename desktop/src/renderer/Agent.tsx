import { useEffect, useState } from 'react';

import { AGENT_LABEL, type AgentName, type Agents } from '../shared/types';
import { Select } from './ui';

const seconds = (n: number) =>
  n < 60 ? `${n} s` : `${Math.floor(n / 60)} min ${n % 60} s`;

/** How long an agent has been at it */
export function Elapsed() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const began = Date.now();
    const timer = setInterval(
      () => setElapsed(Math.floor((Date.now() - began) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, []);
  return <span>{seconds(elapsed)}</span>;
}

/** Which agent, when there is a choice */
export function AgentPick({
  label,
  agents,
  choose,
}: {
  label: string;
  agents: Agents;
  choose: (agent: AgentName) => void;
}) {
  if (agents.found.length < 2 || !agents.chosen) return null;
  return (
    <Select
      aria-label={label}
      value={agents.chosen}
      onChange={(e) => choose(e.target.value as AgentName)}
    >
      {agents.found.map((a) => (
        <option key={a.name} value={a.name}>
          {AGENT_LABEL[a.name].name}
        </option>
      ))}
    </Select>
  );
}

export const chosenAgent = (agents: Agents | null) =>
  agents?.found.find((a) => a.name === agents.chosen);

import type { AgentChoice } from './protocol'

/** Offered when Orca cannot say which agents it has: on Windows, or for a project on another host. */
const USUAL: AgentChoice[] = [
  { id: 'claude', name: 'Claude' },
  { id: 'codex', name: 'Codex' },
  { id: 'gemini', name: 'Gemini' },
  { id: 'cursor', name: 'Cursor' },
  { id: 'copilot', name: 'GitHub Copilot' },
  { id: 'opencode', name: 'OpenCode' }
].map((agent) => ({ ...agent, preferred: false }))

/** `found` lists this computer's agents; another host can have others, so the usual ones join them. */
export function agentChoices(found: AgentChoice[], here: boolean): AgentChoice[] {
  if (here && found.length > 0) {
    return found
  }
  return [...found, ...USUAL.filter((agent) => !found.some((item) => item.id === agent.id))]
}

/** The person's last choice while it is still offered, else Orca's own default. */
export function chosenAgent(choices: AgentChoice[], last: string): string {
  const pick =
    choices.find((agent) => agent.id === last) ?? choices.find((agent) => agent.preferred) ?? choices[0]
  return pick?.id ?? ''
}

import type { AgentChoice } from './protocol'
import { fail } from './trello'

/** Orca's plugin API always starts agents in a terminal; its command line can start a chat. */

type Reply = {
  ok: boolean
  error?: {
    code?: string
    message?: string
    data?: { operationId?: string; cause?: string }
  }
  result?: {
    worktree?: { identity?: { key?: string } }
    launch?: Launch
  } & Launch
}
type Launch = { worktreeId?: string; outcome?: { kind?: string }; prompt?: { outcome?: string } }
export type Surface = 'chat' | 'terminal'
/** `promptSent` is false when Orca could not hand the card text over, or cannot tell. */
export type Started = { surface: Surface; promptSent: boolean }

/** Refused before Orca made or started anything, so another way may be tried. */
const NOT_BEGUN = ['agent_launch_surface_unavailable', 'incompatible_runtime', 'invalid_argument']
/** Orca lost track of the launch: the agent may well be running. */
const UNKNOWN = 'agent_session_operation_unknown'
const ASK_AGAIN = 3

/** Thrown when the agent may be running, so nobody may start it afresh. */
export class UnknownOutcome extends Error {}

/**
 * The command inside the Orca that runs this worker. PATH is not searched: another `orca` can come
 * first there, and on Linux that name is a screen reader. None on Windows, where Orca's command is a
 * batch file, which cannot be given card text safely.
 */
export function commandPath(platform: string, resources: string | undefined): string | null {
  if (!resources || (platform !== 'darwin' && platform !== 'linux')) {
    return null
  }
  return `${resources}/bin/${platform === 'linux' ? 'orca-ide' : 'orca'}`
}

/** Never through a shell: the arguments hold card text. Null only when nothing was run. */
export async function runCommand(
  command: string | null,
  args: string[],
  timeout = 0
): Promise<string | null> {
  if (!command) {
    return null
  }
  const { execFile } = await import('node:child_process')
  return new Promise((resolve) => {
    const child = execFile(command, args, { maxBuffer: 16 * 1024 * 1024, timeout }, (_error, stdout) =>
      // Without a process id it never ran. Anything after that may have had effects.
      resolve(child.pid === undefined ? null : stdout)
    )
  })
}

/** Replaced in tests. */
export const cli = {
  /** `timeout` in milliseconds, for commands that only read; none by default. */
  run: (args: string[], timeout?: number) =>
    runCommand(commandPath(process.platform, process.resourcesPath), args, timeout),
  wait: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
}

const startedBy = (launch: Launch | undefined): Started => ({
  surface: launch?.outcome?.kind === 'terminal' ? 'terminal' : 'chat',
  promptSent: ['journaled', 'handed-to-terminal'].includes(launch?.prompt?.outcome ?? '')
})

function parse(out: string): Reply {
  try {
    return JSON.parse(out) as Reply
  } catch {
    // It ran, so what it did is unknown.
    throw new UnknownOutcome('Orca gave no clear answer.')
  }
}

/** Null when a chat cannot be started this way and nothing was begun. */
async function ask(args: string[]): Promise<NonNullable<Reply['result']> | null> {
  const command = [...args, '--surface', 'chat', '--json']
  const out = await cli.run(command)
  if (out === null) {
    return null
  }
  let reply = parse(out)
  // The same command with the operation's id asks about that launch and never starts another.
  for (let n = 0; n < ASK_AGAIN && reply.error?.code === UNKNOWN; n += 1) {
    const { operationId, cause } = reply.error.data ?? {}
    if (!operationId) {
      break
    }
    const again = await cli.run([...command, '--retry-launch', operationId])
    if (again === null) {
      break
    }
    const next = parse(again)
    if (!next.ok && next.error?.code !== UNKNOWN) {
      throw new UnknownOutcome(next.error?.message ?? cause)
    }
    reply = next.ok || next.error?.data?.operationId ? next : reply
  }
  if (reply.error?.code === UNKNOWN) {
    throw new UnknownOutcome(reply.error.data?.cause ?? reply.error.message)
  }
  if (reply.ok) {
    return reply.result ?? {}
  }
  if (NOT_BEGUN.includes(reply.error?.code ?? '')) {
    return null
  }
  throw fail('action_failed', reply.error?.message ?? 'Orca gave no clear answer.')
}

/** Card and form values follow a flag, so one that looks like a flag is refused. */
function plain(value: string): string {
  if (value.startsWith('-')) {
    throw fail('invalid_params', 'A branch or agent name cannot start with a dash.')
  }
  return value
}

export async function createWithChat(input: {
  projectId: string
  name: string
  agent: string
  prompt: string
  baseBranch?: string
}): Promise<(Started & { workspaceId: string | null; path: string }) | null> {
  const result = await ask([
    'worktree', 'create', '--no-parent',
    '--repo', `id:${input.projectId}`,
    '--name', plain(input.name),
    '--agent', plain(input.agent),
    '--prompt', input.prompt,
    ...(input.baseBranch ? ['--base-branch', plain(input.baseBranch)] : [])
  ])
  if (!result) {
    return null
  }
  const key = result.worktree?.identity?.key
  // The agent can be running while Orca could not read the workspace back; its path still names it.
  const path = result.launch?.worktreeId?.split('::').slice(1).join('::') ?? ''
  if (!key && !path) {
    throw new UnknownOutcome('Orca gave no clear answer.')
  }
  return { ...startedBy(result.launch), workspaceId: key ? `identity:${key}` : null, path }
}

export async function launchChat(
  workspaceId: string,
  agent: string,
  prompt: string
): Promise<Started | null> {
  const result = await ask([
    'agent', 'launch', '--worktree', workspaceId, '--agent', plain(agent), '--prompt', prompt
  ])
  return result ? startedBy(result.outcome ? result : result.launch) : null
}

/** For questions the panel can do without. */
const LOOKUP_MS = 10_000
const LOOK_EVERY_MS = 1_500
/** Looks at a silent chat before it is woken, and in all. */
const LOOKS_BEFORE_WAKING = 3
const LOOKS = 15

/** What a command that only reads or sends answers, or null when it fails. */
async function result<T>(args: string[], timeout?: number): Promise<T | null> {
  const out = await cli.run([...args, '--json'], timeout)
  try {
    const reply = JSON.parse(out ?? '') as { ok: boolean; result?: T }
    return reply.ok ? (reply.result ?? null) : null
  } catch {
    return null
  }
}

/** The agents Orca can start on this computer. Orca's plugin API does not list them. */
export async function installedAgents(): Promise<AgentChoice[]> {
  const found = await result<{ agents?: { id?: string; name?: string; default?: boolean }[] }>(
    ['agent', 'installed'],
    LOOKUP_MS
  )
  return (Array.isArray(found?.agents) ? found.agents : []).flatMap(({ id, name, default: preferred }) =>
    typeof id === 'string' && id
      ? [{ id, name: typeof name === 'string' && name ? name : id, preferred: preferred === true }]
      : []
  )
}

/**
 * Orca saves a chat's first message, then opens its tab, then starts the agent. If the tab fails, it
 * reports an unknown outcome and the message waits for good. Any further message sets the chat going,
 * the first one first. Only the one chat that holds this card is woken, so no second agent can start.
 * True once the agent is seen to work.
 */
export async function wakeChat(workspaceId: string, prompt: string): Promise<boolean> {
  type Entry = { kind?: string; role?: string; text?: string }
  const read = (id: string) =>
    result<{ state?: string; entries?: Entry[] }>(['agent', 'read', id])
  const listed = await result<{ agents?: { kind?: string; orcaSessionId?: string }[] }>([
    'agent', 'list', '--worktree', workspaceId
  ])
  const chats = (listed?.agents ?? []).filter((agent) => agent.kind === 'chat')
  const id = chats[0]?.orcaSessionId
  if (chats.length !== 1 || !id) {
    return false
  }
  let silent = 0
  let woken = false
  for (let look = 0; look < LOOKS; look += 1) {
    const chat = await read(id)
    const entries = chat?.entries ?? []
    if (chat && entries[0]?.text?.trim() !== prompt.trim()) {
      return false
    }
    if (entries.some((entry) => entry.role !== 'user')) {
      return true
    }
    // A chat that is starting has a state; one that was never started has none.
    silent = chat && !chat.state ? silent + 1 : 0
    if (!woken && silent >= LOOKS_BEFORE_WAKING) {
      woken = true
      await result(['agent', 'send', id, 'Please start on the card above.'])
    }
    await cli.wait(LOOK_EVERY_MS)
  }
  return false
}

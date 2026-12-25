import type { AgentChoice } from './protocol'
import { fail, shareable } from './trello'

/** Orca's plugin API always starts agents in a terminal; its command line can start a chat. */

type Reply = {
  ok: boolean
  error?: {
    code?: string
    message?: string
    data?: { operationId?: string; cause?: string; effectsApplied?: boolean; requestSent?: boolean }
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
/** No agent runs: refused for what was asked, or it ended at once. Orca reports most other failures,
 *  before the start and after it, as `runtime_error`, which tells nothing. */
const NOT_RUNNING = [
  'selector_not_found', 'selector_ambiguous', 'repo_not_found', 'worktree_create_collision',
  'agent_launch_target_forbidden', 'agent_session_exited_during_start'
]
const ASK_AGAIN = 3
/** For questions that only look something up; nothing is lost when they are cut off. */
const LOOKUP_MS = 10_000
/** A start also runs the project's setup. One that hangs must not block its card for good. */
const START_MS = 600_000

/** Thrown when the agent may be running, so nobody may start it afresh. */
export class UnknownOutcome extends Error {
  /** The workspace it would be in, as far as the answer told. */
  made: { workspaceId: string | null; path: string } | null = null
}

/** The same, because the answer has a form this file was not written for: Orca itself has changed. */
export class ChangedAnswer extends UnknownOutcome {
  constructor() {
    super('Orca answered in an unknown form, perhaps since an update.')
  }
}

/**
 * The Orca versions whose commands this file was written for: 1.4, from 276 on. Orca releases almost
 * daily, so naming single versions would switch chats off with every update. Before raising this, go
 * through the table in the README.
 */
const TRIED = { line: '1.4', from: 276 }

export function isTried(version: string): boolean {
  const [, line, patch] = /^(\d+\.\d+)\.(\d+)$/.exec(version) ?? []
  return line === TRIED.line && Number(patch) >= TRIED.from
}

/**
 * The version of this Orca when chats were not tried on it, or an empty text when it does not say, as
 * where there is no command to ask. Null when nothing speaks against a chat.
 */
export async function untriedOrca(): Promise<string | null> {
  const out = await cli.run(['status', '--json'], LOOKUP_MS)
  let version: unknown
  try {
    version = (JSON.parse(out ?? '') as { result?: { runtime?: { appVersion?: unknown } } }).result?.runtime
      ?.appVersion
  } catch {
    // No version, so not known to be tried.
  }
  return typeof version !== 'string' ? '' : isTried(version) ? null : version
}

/**
 * The command inside the Orca that runs this worker. PATH is not searched: another `orca` can come
 * first there, and on Linux that name is a screen reader. None on Windows, where Orca's command is a
 * batch file, which cannot be given card text safely.
 */
export function commandPath({ platform, resourcesPath, env }: typeof process): string | null {
  // Orca's plugin API names neither the command nor its folder. The variable is Orca's own, so it can change.
  const resources = resourcesPath || env.ORCA_APP_RESOURCES_PATH
  if (!resources?.startsWith('/') || (platform !== 'darwin' && platform !== 'linux')) {
    return null
  }
  return `${resources}/bin/${platform === 'linux' ? 'orca-ide' : 'orca'}`
}

/** Never through a shell, nor in the log: the arguments hold card text. Null only when nothing was run. */
export async function runCommand(
  command: string | null,
  args: string[],
  timeout = 0
): Promise<string | null> {
  if (!command) {
    cli.log('No Orca command to run: Orca did not name its folder, or this is Windows. Agents start in a terminal.')
    return null
  }
  const { execFile } = await import('node:child_process')
  return new Promise((resolve) => {
    const child = execFile(command, args, { maxBuffer: 16 * 1024 * 1024, timeout }, (error, stdout) => {
      // Without a process id it never ran. Anything after that may have had effects.
      if (child.pid === undefined) {
        cli.log(`Orca's command could not be run (${(error as { code?: string } | null)?.code}): ${command}`)
        resolve(null)
      } else {
        resolve(stdout)
      }
    })
  })
}

/** Replaced in tests, and `log` by the worker. */
export const cli = {
  log: (_line: string): void => undefined,
  /** `timeout` in milliseconds. A command that is cut off gives no answer, though it ran. */
  run: (args: string[], timeout?: number) => runCommand(commandPath(process), args, timeout),
  wait: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
}

/** Only an answer that names where the agent opened shows that one did. */
function startedBy(launch: Launch | undefined): Started {
  const kind = launch?.outcome?.kind
  if (kind !== 'structured' && kind !== 'terminal') {
    throw new ChangedAnswer()
  }
  return {
    surface: kind === 'terminal' ? 'terminal' : 'chat',
    promptSent: ['journaled', 'handed-to-terminal'].includes(launch?.prompt?.outcome ?? '')
  }
}

/** The command ran, so when the answer is no use, what it did is unknown. */
function parse(out: string): Reply {
  if (!out.trim()) {
    throw new UnknownOutcome('Orca gave no clear answer.')
  }
  let reply: Reply | null
  try {
    reply = JSON.parse(out) as Reply | null
  } catch {
    throw new ChangedAnswer()
  }
  // A refusal has to say which one it is, or it could be one that came after the start.
  if (typeof reply?.ok !== 'boolean' || (!reply.ok && typeof reply.error?.code !== 'string')) {
    throw new ChangedAnswer()
  }
  return reply
}

/** What cannot be read came after the command ran, so what it did is unknown. */
async function orChanged<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    const known =
      error instanceof UnknownOutcome ||
      ['action_failed', 'invalid_params'].includes((error as { code?: string }).code ?? '')
    throw known ? error : new ChangedAnswer()
  }
}

/** Null when a chat cannot be started this way and nothing was begun. */
async function ask(args: string[]): Promise<NonNullable<Reply['result']> | null> {
  const command = [...args, '--surface', 'chat', '--json']
  const out = await cli.run(command, START_MS)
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
    const again = await cli.run([...command, '--retry-launch', operationId], START_MS)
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
    // It did something, so never "nothing was begun".
    if (!reply.result || typeof reply.result !== 'object') {
      throw new ChangedAnswer()
    }
    return reply.result
  }
  const { code = '', message = 'Orca gave no clear answer.', data } = reply.error ?? {}
  // Orca's own word on this counts for more than what the code usually means.
  if (data?.effectsApplied) {
    throw new UnknownOutcome(message)
  }
  if (NOT_BEGUN.includes(code)) {
    return null
  }
  const nothing =
    NOT_RUNNING.includes(code) || data?.effectsApplied === false || data?.requestSent === false
  throw nothing ? fail('action_failed', message) : new UnknownOutcome(message)
}

/** Card and form values follow a flag, so one that looks like a flag is refused. */
function plain(value: string): string {
  if (value.startsWith('-')) {
    throw fail('invalid_params', 'A branch or agent name cannot start with a dash.')
  }
  return value
}

type NewChat = {
  projectId: string
  name: string
  agent: string
  prompt: string
  baseBranch?: string
}
export const createWithChat = (input: NewChat) => orChanged(() => create(input))

async function create(
  input: NewChat
): Promise<(Started & { workspaceId: string | null; path: string }) | null> {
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
  const id = result.launch?.worktreeId
  const path = typeof id === 'string' ? id.split('::').slice(1).join('::') : ''
  const made = { workspaceId: typeof key === 'string' && key ? `identity:${key}` : null, path }
  if (!made.workspaceId && !path) {
    throw new ChangedAnswer()
  }
  try {
    return { ...startedBy(result.launch), ...made }
  } catch (error) {
    throw Object.assign(error as UnknownOutcome, { made })
  }
}

export const launchChat = (workspaceId: string, agent: string, prompt: string) =>
  orChanged(async () => {
    const result = await ask([
      'agent', 'launch', '--worktree', workspaceId, '--agent', plain(agent), '--prompt', prompt
    ])
    return result && startedBy(result.outcome ? result : result.launch)
  })

const LOOK_EVERY_MS = 1_500
/** Looks at a silent chat before it is woken, and in all. */
const LOOKS_BEFORE_WAKING = 3
const LOOKS = 15
/** What a chat holds besides messages once its agent does something. */
const AT_WORK = ['tool', 'approval', 'question']
type Entry = { kind?: string; role?: string; text?: string }
/** Tool calls have a kind but often no role. A message without a role does not say who wrote it. */
const byAgent = ({ kind = 'message', role }: Entry) =>
  kind === 'message'
    ? role === 'assistant'
    : AT_WORK.includes(kind) && (!role || role === 'assistant')

/** What a command that only reads or sends answers, or null when it fails. */
async function result<T>(args: string[], timeout = LOOKUP_MS): Promise<T | null> {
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
    ['agent', 'installed']
  )
  return (Array.isArray(found?.agents) ? found.agents : []).flatMap((agent) => {
    const { id, name, default: preferred } = agent ?? {}
    return typeof id === 'string' && id
      ? [{ id, name: typeof name === 'string' && name ? name : id, preferred: preferred === true }]
      : []
  })
}

/** The pull or merge request linked to a workspace in Orca, if any. Without the part after its path,
 *  which can hold a key and which nobody would look at before posting it. */
export async function linkedReview(workspaceId: string): Promise<string | null> {
  const found = await result<{ references?: { type?: string; url?: string }[] }>(
    ['reference', 'list', '--worktree', workspaceId]
  )
  const items = Array.isArray(found?.references) ? found.references : []
  const url = items.find((item) => item?.type === 'pr' || item?.type === 'mr')?.url
  return typeof url === 'string' ? shareable(url.replace(/[?#].*$/, '')) : null
}

/**
 * Orca saves a chat's first message, then opens its tab, then starts the agent. If the tab fails, it
 * reports an unknown outcome and the message waits for good. Any further message sets the chat going,
 * the first one first. Only the one chat that holds this card is woken, so no second agent can start.
 * True once the agent is seen to work.
 */
export async function wakeChat(workspaceId: string, prompt: string): Promise<boolean> {
  const read = (id: string) =>
    result<{ state?: string; entries?: Entry[] }>(['agent', 'read', id])
  const listed = await result<{ agents?: { kind?: string; orcaSessionId?: string }[] }>([
    'agent', 'list', '--worktree', workspaceId
  ])
  const chats = (Array.isArray(listed?.agents) ? listed.agents : []).filter(
    (agent) => agent?.kind === 'chat'
  )
  const id = chats[0]?.orcaSessionId
  if (chats.length !== 1 || !id) {
    return false
  }
  let silent = 0
  let woken = false
  for (let look = 0; look < LOOKS; look += 1) {
    const chat = await read(id)
    const entries = Array.isArray(chat?.entries) ? chat.entries : []
    if (chat && entries[0]?.text?.trim() !== prompt.trim()) {
      return false
    }
    if (entries.some(byAgent)) {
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

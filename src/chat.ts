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
    launch?: { outcome?: { kind?: string } }
    outcome?: { kind?: string }
  }
}
export type Surface = 'chat' | 'terminal'

/** Refused before Orca made or started anything, so another way may be tried. */
const NOT_BEGUN = ['agent_launch_surface_unavailable', 'incompatible_runtime', 'invalid_argument']
/** Orca lost track of the launch: the agent may well be running. */
const UNKNOWN = 'agent_session_operation_unknown'
const ASK_AGAIN = 3

/** Thrown when the agent may be running, so nobody may start it afresh. */
export class UnknownOutcome extends Error {}

/** On Linux `orca` is a screen reader; Orca's own command there is `orca-ide`. */
function commands(): string[] {
  if (process.platform === 'linux') {
    return ['orca-ide']
  }
  return process.platform === 'darwin'
    ? ['orca', '/usr/local/bin/orca', '/opt/homebrew/bin/orca', '/Applications/Orca.app/Contents/Resources/bin/orca']
    : ['orca']
}

/** Never through a shell: the arguments hold card text. Null when the command cannot be run. */
async function runOrca(args: string[]): Promise<string | null> {
  const { execFile } = await import('node:child_process')
  for (const command of commands()) {
    const out = await new Promise<string | null>((resolve) => {
      try {
        execFile(command, args, { maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout) =>
          resolve(typeof (error as { code?: unknown } | null)?.code === 'string' ? null : stdout)
        )
      } catch {
        // Windows refuses to run a .cmd file without a shell.
        resolve(null)
      }
    })
    if (out !== null) {
      return out
    }
  }
  return null
}

/** Replaced in tests. */
export const cli = { run: runOrca }

const surfaceOf = (kind: string | undefined): Surface => (kind === 'terminal' ? 'terminal' : 'chat')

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
}): Promise<{ workspaceId: string; surface: Surface } | null> {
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
  if (!key) {
    throw new UnknownOutcome('Orca gave no clear answer.')
  }
  return { workspaceId: `identity:${key}`, surface: surfaceOf(result.launch?.outcome?.kind) }
}

export async function launchChat(
  workspaceId: string,
  agent: string,
  prompt: string
): Promise<{ surface: Surface } | null> {
  const result = await ask([
    'agent', 'launch', '--worktree', workspaceId, '--agent', plain(agent), '--prompt', prompt
  ])
  return result ? { surface: surfaceOf((result.outcome ?? result.launch?.outcome)?.kind) } : null
}

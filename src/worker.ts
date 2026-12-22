import type { OrcaWorkerApi } from 'orca/worker'
import './protocol'
import { createWithChat, launchChat, type Surface } from './chat'
import { cardPrompt, workspaceName } from './prompt'
import { fail, requireId, requireToken, trello } from './trello'

/** Token and member in one record, so they always belong together. */
const SESSION = 'trello.session'
/** One storage key per card, so two starts never overwrite each other's link. */
const linkKey = (cardId: string) => `workspace.${cardId}`

/** Set while a card's workspace exists but its agent has not started. */
const pendingKey = (cardId: string) => `pending.${cardId}`

/** The workspace started from a card, and the host it is on. */
type Link = { id: string; hostId: string }

type Session = { token: string; member: { id: string; name: string } }

export default function activate(orca: OrcaWorkerApi): void {
  const starting = new Set<string>()

  /** Connect and disconnect run one after the other, whichever panels ask. */
  let turn: Promise<unknown> = Promise.resolve()
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = turn.then(work)
    turn = result.catch(() => undefined)
    return result
  }

  async function readSession(): Promise<Session | null> {
    const saved = await orca.secrets.get(SESSION)
    return saved ? (JSON.parse(saved) as Session) : null
  }

  async function session(): Promise<Session> {
    const now = await readSession()
    if (!now) {
      throw fail('consent_required', 'Connect your Trello account first.')
    }
    return now
  }

  async function linkedWorkspace(cardId: string): Promise<string | null> {
    const link = (await orca.storage.get(linkKey(cardId))) as Link | undefined
    if (!link) {
      return null
    }
    const { workspaces, truncated } = await orca.host.call('workspace.list')
    if (workspaces.some((workspace) => workspace.id === link.id)) {
      return link.id
    }
    // A cut-short list, or a host Orca cannot reach now, does not prove the workspace is gone.
    const reached =
      link.hostId === 'local' || workspaces.some((workspace) => workspace.hostId === link.hostId)
    return truncated || !reached ? link.id : null
  }

  orca.panels.handle('session.get', async () => {
    const [now, protection] = await Promise.all([
      readSession(),
      orca.host.call('secrets.protection')
    ])
    return {
      connected: now !== null,
      name: now?.member.name ?? null,
      canStoreToken: protection.status === 'os-keyring'
    }
  })

  orca.panels.handle('session.connect', (input) =>
    inTurn(async () => {
      const token = requireToken(input?.token)
      const me = await trello.me(token)
      const member = { id: me.id, name: me.fullName }
      await orca.secrets.set(SESSION, JSON.stringify({ token, member }))
      return { name: member.name }
    })
  )

  orca.panels.handle('session.disconnect', () =>
    inTurn(async () => {
      const now = await readSession()
      await orca.secrets.delete(SESSION)
      return { revoked: now ? await trello.revoke(now.token) : true }
    })
  )

  orca.panels.handle('boards.list', async () => trello.boards((await session()).token))

  orca.panels.handle('board.get', async (input) => {
    const boardId = requireId(input?.boardId, 'board')
    const { token, member } = await session()
    return trello.board(token, member.id, boardId)
  })

  orca.panels.handle('card.get', async (input) => {
    const cardId = requireId(input?.cardId, 'card')
    const { token, member } = await session()
    const [card, linked, pending] = await Promise.all([
      trello.card(token, member.id, cardId),
      linkedWorkspace(cardId),
      orca.storage.get(pendingKey(cardId))
    ])
    return {
      ...card,
      prompt: cardPrompt(card),
      workspaceId: linked,
      agentPending: linked !== null && pending === true
    }
  })

  orca.panels.handle('card.move', async (input) => {
    const cardId = requireId(input?.cardId, 'card')
    const listId = requireId(input?.listId, 'list')
    await trello.move((await session()).token, cardId, listId)
    return { ok: true as const }
  })

  orca.panels.handle('card.create', async (input) => {
    const listId = requireId(input?.listId, 'list')
    const name = input.name?.trim()
    if (!name) {
      throw fail('invalid_params', 'Give the card a title.')
    }
    const { id } = await trello.create(
      (await session()).token,
      listId,
      name,
      input.description?.trim() ?? ''
    )
    return { cardId: id }
  })

  orca.panels.handle('projects.list', async () => {
    const { projects, truncated } = await orca.host.call('project.list')
    return {
      projects: projects
        .filter((project) => project.kind === 'git' && !project.hidden)
        .map(({ id, hostId, name }) => ({ id, hostId, name })),
      truncated
    }
  })

  orca.panels.handle('card.start', async (input, { signal }) => {
    const cardId = requireId(input?.cardId, 'card')
    if (!input.agent) {
      throw fail('invalid_params', 'Choose an agent.')
    }
    if (starting.has(cardId)) {
      throw fail('conflict', 'A workspace for this card is already being created.')
    }
    starting.add(cardId)
    try {
      const [linked, pending] = await Promise.all([
        linkedWorkspace(cardId),
        orca.storage.get(pendingKey(cardId))
      ])
      if (linked && !pending) {
        return { workspaceId: linked, existing: true, surface: null }
      }
      const { token, member } = await session()
      const card = await trello.card(token, member.id, cardId)
      const prompt = cardPrompt(card)
      if (prompt !== input.prompt) {
        throw fail('conflict', 'This card changed after you opened it. Read it again, then start.')
      }
      if ((await readSession())?.token !== token) {
        throw fail('cancelled', 'Trello was disconnected, so no agent was started.')
      }
      if (signal.aborted) {
        throw fail('cancelled', 'The panel closed, so no agent was started.')
      }
      // Orca runs chats on this computer only.
      const wantsChat = input.surface === 'chat' && (input.hostId ?? 'local') === 'local'
      const save = async (id: string) => {
        const link: Link = { id, hostId: input.hostId ?? 'local' }
        await orca.storage.set(linkKey(cardId), link)
      }
      const notStarted = (error: unknown) => {
        orca.log(`The agent did not start: ${(error as Error).message}`)
        return fail(
          'action_failed',
          `The workspace is ready, but the agent did not start.\n${(error as Error).message.slice(0, 300)}`
        )
      }

      if (linked) {
        let surface: Surface = 'terminal'
        try {
          const chat = wantsChat ? await launchChat(linked, input.agent, prompt) : null
          if (chat) {
            surface = chat.surface
          } else {
            await orca.host.call('agent.launch', { workspaceId: linked, agent: input.agent, prompt })
          }
        } catch (error) {
          throw notStarted(error)
        }
        await orca.storage.delete(pendingKey(cardId))
        return { workspaceId: linked, existing: false, surface }
      }

      if (!input.projectId) {
        throw fail('invalid_params', 'Choose a project.')
      }
      const before = new Set(
        (await orca.host.call('workspace.list')).workspaces.map((workspace) => workspace.id)
      )
      const name = workspaceName(card)
      // Written first, so storage that cannot save stops this before anything is created.
      await orca.storage.set(pendingKey(cardId), true)
      try {
        const baseBranch = input.baseBranch?.trim()
        const chat = wantsChat
          ? await createWithChat({ projectId: input.projectId, name, agent: input.agent, prompt, baseBranch })
          : null
        if (chat) {
          await save(chat.workspaceId)
          await orca.storage.delete(pendingKey(cardId))
          return { ...chat, existing: false }
        }
        const { workspaceId } = await orca.host.call('workspace.create', {
          projectId: input.projectId,
          ...(input.hostId ? { hostId: input.hostId } : {}),
          ...(baseBranch ? { baseBranch } : {}),
          name,
          agent: input.agent,
          prompt
        })
        await save(workspaceId)
        await orca.storage.delete(pendingKey(cardId))
        return { workspaceId, existing: false, surface: 'terminal' as const }
      } catch (error) {
        // The workspace can exist even so: Orca's error then names it. Only new ones count, so
        // another workspace is never taken for this card's.
        const message = String((error as Error).message)
        const now = await orca.host.call('workspace.list').catch(() => null)
        const added = (now?.workspaces ?? []).filter((workspace) => !before.has(workspace.id))
        const made =
          added.find((workspace) => message.includes(workspace.id)) ??
          added.find(
            (workspace) =>
              workspace.projectId === input.projectId &&
              `${workspace.name} ${workspace.branch}`.includes(name)
          )
        if (!made) {
          await orca.storage.delete(pendingKey(cardId))
          if (!now || now.truncated) {
            throw fail(
              'action_failed',
              `A workspace may have been created. Look in Orca's sidebar before you start again.\n${message.slice(0, 300)}`
            )
          }
          throw error
        }
        await save(made.id)
        throw notStarted(error)
      }
    } finally {
      starting.delete(cardId)
    }
  })

  orca.panels.handle('card.unlink', async (input) => {
    const cardId = requireId(input?.cardId, 'card')
    await orca.storage.delete(linkKey(cardId))
    await orca.storage.delete(pendingKey(cardId))
    return { ok: true as const }
  })

  orca.panels.handle('workspace.open', async (input) => {
    await orca.host.call('workspace.open', { workspaceId: input.workspaceId })
    return { ok: true as const }
  })
}

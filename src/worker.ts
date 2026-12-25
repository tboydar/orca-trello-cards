import type { PluginRequestInput } from 'orca'
import type { OrcaWorkerApi } from 'orca/worker'
import { agentChoices } from './agents'
import type { Move } from './protocol'
import {
  ChangedAnswer, createWithChat, installedAgents, launchChat, linkedReview, UnknownOutcome, untriedOrca,
  wakeChat, type Started
} from './chat'
import { doneComment, startedComment } from './comment'
import { cardPrompt, workspaceName } from './prompt'
import { fail, isWebLink, requireId, requireToken, trello } from './trello'

/** Token and member in one record, so they always belong together. */
const SESSION = 'trello.session'
/** One storage key per card, so two starts never overwrite each other's link. */
const linkKey = (cardId: string) => `workspace.${cardId}`

/** Set while a card's workspace exists but its agent has not started. */
const pendingKey = (cardId: string) => `pending.${cardId}`

/** The workspace started from a card, and the host it is on. */
type Link = { id: string; hostId: string }

type Session = {
  token: string
  member: { id: string; name: string }
  /** When the token was made and ends. Null when unknown, as for tokens saved before this was kept. */
  madeAt: number | null
  endsAt: number | null
}
const timeOrNull = (value: unknown) => (typeof value === 'number' ? value : null)

export default function activate(orca: OrcaWorkerApi): void {
  /** Cards being started, and the names of the workspaces being made for them. */
  const starting = new Set<string>()
  const making = new Set<string>()

  /** Connect and disconnect run one after the other, whichever panels ask. */
  let turn: Promise<unknown> = Promise.resolve()
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = turn.then(work)
    turn = result.catch(() => undefined)
    return result
  }

  async function readSession(): Promise<Session | null> {
    const saved = await orca.secrets.get(SESSION)
    if (!saved) {
      return null
    }
    try {
      const parsed = JSON.parse(saved) as Partial<Session> | null
      const member = parsed?.member
      if (
        typeof parsed?.token !== 'string' ||
        !parsed.token ||
        typeof member?.id !== 'string' ||
        !member.id ||
        typeof member.name !== 'string'
      ) {
        throw new Error('not a session')
      }
      return {
        token: parsed.token,
        member: { id: member.id, name: member.name },
        madeAt: timeOrNull(parsed.madeAt),
        endsAt: timeOrNull(parsed.endsAt)
      }
    } catch {
      // A damaged record must not wedge the panel: forget it and let the person connect again.
      // Only the same record goes, in case another panel connected meanwhile.
      if ((await orca.secrets.get(SESSION).catch(() => null)) === saved) {
        await orca.secrets.delete(SESSION).catch(() => undefined)
      }
      return null
    }
  }

  async function session(): Promise<Session> {
    const now = await readSession()
    if (!now) {
      throw fail('consent_required', 'Connect your Trello account first.')
    }
    return now
  }

  /** Asks Trello as the connected member, and forgets a token Trello no longer accepts. */
  async function asMember<T>(work: (now: Session) => Promise<T>): Promise<T> {
    const now = await session()
    try {
      return await work(now)
    } catch (error) {
      if (error instanceof Error && 'tokenGone' in error) {
        await inTurn(async () => {
          // Someone may have connected again meanwhile.
          if ((await readSession())?.token === now.token) {
            await orca.secrets.delete(SESSION)
          }
        })
      }
      throw error
    }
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
      canStoreToken: protection.status === 'os-keyring',
      endsAt: now?.endsAt ?? null
    }
  })

  orca.panels.handle('session.connect', (input) =>
    inTurn(async () => {
      const token = requireToken(input?.token)
      const me = await trello.me(token)
      const member = { id: me.id, name: me.fullName }
      const { madeAt, endsAt } = await trello.dates(token)
      await orca.secrets.set(
        SESSION,
        JSON.stringify({ token, member, madeAt, endsAt } satisfies Session)
      )
      return { name: member.name, endsAt }
    })
  )

  orca.panels.handle('session.disconnect', () =>
    inTurn(async () => {
      const now = await readSession()
      await orca.secrets.delete(SESSION)
      return { revoked: now ? await trello.revoke(now.token) : true, madeAt: now?.madeAt ?? null }
    })
  )

  orca.panels.handle('boards.list', () => asMember(({ token }) => trello.boards(token)))

  orca.panels.handle('board.get', (input) => {
    const boardId = requireId(input?.boardId, 'board')
    return asMember(({ token, member }) => trello.board(token, member.id, boardId))
  })

  orca.panels.handle('card.get', async (input) => {
    const cardId = requireId(input?.cardId, 'card')
    const [card, linked, pending] = await Promise.all([
      asMember(({ token, member }) => trello.card(token, member.id, cardId)),
      linkedWorkspace(cardId),
      orca.storage.get(pendingKey(cardId))
    ])
    const agentPending = linked !== null && pending === true
    return {
      ...card,
      prompt: cardPrompt(card),
      workspaceId: linked,
      agentPending,
      review: linked && !agentPending ? await linkedReview(linked) : null
    }
  })

  const move = (cardId: string, listId: string): Promise<Move> =>
    asMember(async ({ token }) => {
      const from = await trello.place(token, cardId)
      await trello.move(token, cardId, listId, 'bottom')
      return { cardId, from, to: listId }
    })

  orca.panels.handle('card.move', async (input) =>
    move(requireId(input?.cardId, 'card'), requireId(input?.listId, 'list'))
  )

  orca.panels.handle('card.moveBack', async (input) => {
    const cardId = requireId(input?.cardId, 'card')
    const listId = requireId(input?.from?.listId, 'list')
    const { pos } = input.from
    if (!Number.isFinite(pos)) {
      throw fail('invalid_params', 'That position is not valid.')
    }
    await asMember(async ({ token }) => {
      // Someone else may have moved it on since. Theirs is the newer choice, so it stands.
      if ((await trello.place(token, cardId)).listId !== input.to) {
        throw fail('conflict', 'The card has been moved again since, so it was left where it is.')
      }
      await trello.move(token, cardId, listId, pos)
    })
    return { ok: true as const }
  })

  orca.panels.handle('card.create', async (input) => {
    const listId = requireId(input?.listId, 'list')
    const name = input.name?.trim()
    if (!name) {
      throw fail('invalid_params', 'Give the card a title.')
    }
    const { id } = await asMember(({ token }) =>
      trello.create(token, listId, name, input.description?.trim() ?? '')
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

  orca.panels.handle('agents.installed', async () => {
    const [agents, untried] = await Promise.all([installedAgents(), untriedOrca()])
    return { agents, untried }
  })

  async function branchOf(workspaceId: string): Promise<string | null> {
    const { workspaces } = await orca.host.call('workspace.list')
    const branch = workspaces.find((workspace) => workspace.id === workspaceId)?.branch
    return branch?.replace(/^refs\/heads\//, '') || null
  }

  orca.panels.handle('card.start', async (input, { signal }) => {
    const started = await start(input, signal)
    if (input.comment !== true || started.existing) {
      return { ...started, commented: null }
    }
    // The agent runs by now, so whatever goes wrong here must not read as a failed start.
    try {
      const at = new Date()
      const [found, branch] = await Promise.all([installedAgents(), branchOf(started.workspaceId)])
      const name = agentChoices(found, false).find((agent) => agent.id === input.agent)?.name
      const text = startedComment(name ?? input.agent, branch, at)
      await asMember(({ token }) => trello.comment(token, input.cardId, text))
      return { ...started, commented: true }
    } catch (error) {
      orca.log(`The start was not noted on the card: ${(error as Error).message}`)
      return { ...started, commented: false }
    }
  })

  orca.panels.handle('card.report', async (input) => {
    const cardId = requireId(input?.cardId, 'card')
    const listId = input.listId ? requireId(input.listId, 'list') : null
    const link = input.link?.trim() ?? ''
    if (link && (!isWebLink(link) || link.length > 2000)) {
      throw fail('invalid_params', 'That is not a web address.')
    }
    const workspaceId = await linkedWorkspace(cardId)
    const text = doneComment(workspaceId && (await branchOf(workspaceId)), link && new URL(link).href)
    await asMember(({ token }) => trello.comment(token, cardId, text))
    if (!listId) {
      return { move: null }
    }
    try {
      return { move: await move(cardId, listId) }
    } catch (error) {
      throw fail(
        'action_failed',
        `The comment was added, but the card was not moved.\n${(error as Error).message}`
      )
    }
  })

  async function start(input: PluginRequestInput<'card.start'>, signal: AbortSignal) {
    const cardId = requireId(input?.cardId, 'card')
    if (!input.agent) {
      throw fail('invalid_params', 'Choose an agent.')
    }
    if (starting.has(cardId)) {
      throw fail('conflict', 'A workspace for this card is already being created.')
    }
    starting.add(cardId)
    try {
      const [linked, pending, untried] = await Promise.all([
        linkedWorkspace(cardId),
        orca.storage.get(pendingKey(cardId)),
        input.surface === 'chat' ? untriedOrca() : null
      ])
      if (linked && !pending) {
        return { workspaceId: linked, existing: true, surface: null, promptSent: true }
      }
      const { card, token } = await asMember(async (now) => ({
        card: await trello.card(now.token, now.member.id, cardId),
        token: now.token
      }))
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
      const link = linked ? ((await orca.storage.get(linkKey(cardId))) as Link) : null
      const hostId = link?.hostId ?? input.hostId ?? 'local'
      let wantsChat = input.surface === 'chat' && hostId === 'local' && untried === null
      const save = async (id: string) => {
        await orca.storage.set(linkKey(cardId), { id, hostId } satisfies Link)
      }
      /** A chat Orca lost track of may only need waking. Null when it is not seen to work. */
      const woken = async (error: unknown, workspaceId: string) => {
        if (!(error instanceof UnknownOutcome)) {
          return null
        }
        orca.log(`Orca lost track of the chat: ${error.message}`)
        if (!(await wakeChat(workspaceId, prompt))) {
          return null
        }
        await orca.storage.delete(pendingKey(cardId))
        return { workspaceId, existing: false, surface: 'chat' as const, promptSent: true }
      }
      /** Settles what the card remembers after a failed start, and says what to do. */
      const notStarted = async (error: unknown) => {
        orca.log(`The agent did not start cleanly: ${(error as Error).message}`)
        if (error instanceof UnknownOutcome) {
          // Offering another start could run the card twice, so the card counts as started.
          await orca.storage.delete(pendingKey(cardId))
          return fail(
            'action_failed',
            error instanceof ChangedAnswer
              ? 'Orca answered in a way this plugin does not know, perhaps since an update. The agent may be running: open the workspace to check, and use Terminal until the plugin is updated.'
              : `Orca could not confirm that the agent started. Open the workspace to check.\n${error.message.slice(0, 300)}`
          )
        }
        return fail(
          'action_failed',
          `The workspace is ready, but the agent did not start.\n${(error as Error).message.slice(0, 300)}`
        )
      }

      if (linked) {
        let started: Started = { surface: 'terminal', promptSent: true }
        try {
          const chat = wantsChat ? await launchChat(linked, input.agent, prompt) : null
          if (chat) {
            started = chat
          } else {
            await orca.host.call('agent.launch', { workspaceId: linked, agent: input.agent, prompt })
          }
        } catch (error) {
          const chat = await woken(error, linked)
          if (chat) {
            return chat
          }
          throw await notStarted(error)
        }
        await orca.storage.delete(pendingKey(cardId))
        return { workspaceId: linked, existing: false, ...started }
      }

      if (!input.projectId) {
        // The panel names no project for a workspace it thinks is there.
        await orca.storage.delete(linkKey(cardId))
        await orca.storage.delete(pendingKey(cardId))
        throw fail('invalid_params', 'The workspace is gone. Choose a project to start again.')
      }
      const before = new Set(
        (await orca.host.call('workspace.list')).workspaces.map((workspace) => workspace.id)
      )
      const name = workspaceName(card)
      // Cards of two boards can share a number and title. One at a time, or a lost one could be
      // taken for the other.
      if (making.has(name)) {
        throw fail('conflict', 'A workspace with this name is being created. Try again in a moment.')
      }
      if (wantsChat) {
        // The command line names a project by id alone, which two hosts can share.
        const { projects } = await orca.host.call('project.list')
        wantsChat = projects.filter((project) => project.id === input.projectId).length < 2
      }
      making.add(name)
      // Written first, so storage that cannot save stops this before anything is created.
      await orca.storage.set(pendingKey(cardId), true)
      try {
        const baseBranch = input.baseBranch?.trim()
        const chat = wantsChat
          ? await createWithChat({ projectId: input.projectId, name, agent: input.agent, prompt, baseBranch })
          : null
        if (chat) {
          const workspaceId =
            chat.workspaceId ??
            (await orca.host.call('workspace.list')).workspaces.find(
              (workspace) => workspace.path === chat.path
            )?.id
          if (!workspaceId) {
            throw new UnknownOutcome('Orca gave no clear answer.')
          }
          await save(workspaceId)
          await orca.storage.delete(pendingKey(cardId))
          const { surface, promptSent } = chat
          return { workspaceId, existing: false, surface, promptSent }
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
        return { workspaceId, existing: false, surface: 'terminal' as const, promptSent: true }
      } catch (error) {
        // The workspace can exist even so: Orca's error then names it. Only new ones count, so
        // another workspace is never taken for this card's.
        const message = String((error as Error).message)
        const now = await orca.host.call('workspace.list').catch(() => null)
        const added = (now?.workspaces ?? []).filter((workspace) => !before.has(workspace.id))
        const alike = added.filter(
          (workspace) =>
            workspace.projectId === input.projectId &&
            (workspace.hostId ?? 'local') === hostId &&
            `${workspace.name} ${workspace.branch}`.includes(name)
        )
        const made =
          added.find((workspace) => message.includes(workspace.id)) ??
          (alike.length === 1 ? alike[0] : undefined)
        if (!made) {
          await orca.storage.delete(pendingKey(cardId))
          if (!now || now.truncated || error instanceof UnknownOutcome) {
            throw fail(
              'action_failed',
              `A workspace may have been created. Look in Orca's sidebar before you start again.\n${message.slice(0, 300)}`
            )
          }
          throw error
        }
        await save(made.id)
        const chat = await woken(error, made.id)
        if (chat) {
          return chat
        }
        throw await notStarted(error)
      } finally {
        making.delete(name)
      }
    } finally {
      starting.delete(cardId)
    }
  }

  orca.panels.handle('card.unlink', async (input) => {
    const cardId = requireId(input?.cardId, 'card')
    if (starting.has(cardId)) {
      throw fail('conflict', 'An agent is being started on this card. Try again in a moment.')
    }
    await orca.storage.delete(linkKey(cardId))
    await orca.storage.delete(pendingKey(cardId))
    return { ok: true as const }
  })

  orca.panels.handle('workspace.open', async (input) => {
    await orca.host.call('workspace.open', { workspaceId: input.workspaceId })
    return { ok: true as const }
  })
}

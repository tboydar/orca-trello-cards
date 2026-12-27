import type { PluginRequestInput } from 'orca'
import type { OrcaWorkerApi } from 'orca/worker'
import { agentChoices } from './agents'
import type { Cleanup, Move, Place, Shown } from './protocol'
import {
  ChangedAnswer, cli, createWithChat, installedAgents, launchChat, linkedReview, UnknownOutcome, untriedOrca,
  wakeChat, type Started
} from './chat'
import { doneComment, startedComment } from './comment'
import { cardPrompt, promptIsCut, workspaceName } from './prompt'
import { fail, ID, requireId, requireToken, shareable, TOKEN_DAYS, trello } from './trello'

/** Token and member in one record, so they always belong together. */
const SESSION = 'trello.session'
/** Kept while a damaged connection could not be revoked at Trello. */
const CLEANUP = 'session.cleanup'

/** Orca's answer names a workspace that cannot be the one this start made. */
class ConflictingAnswer extends UnknownOutcome {
  constructor(message: string) {
    super(message)
  }
}
/** One storage key per card, so two starts never overwrite each other's link. */
const linkKey = (cardId: string) => `workspace.${cardId}`

/** Set while a card's workspace exists but its agent has not started. */
const pendingKey = (cardId: string) => `pending.${cardId}`
/** When a workspace was about to be created, until it is sure what came of it. Means nothing on a card that
 *  has a workspace. */
const triedKey = (cardId: string) => `tried.${cardId}`

/** The workspace started from a card, and the host it is on. */
type Link = { id: string; hostId: string }

type Session = {
  token: string
  member: { id: string; name: string }
  /** Null for a session of 0.1.0, whose token never ends. */
  connectedAt: number | null
}
/** The latest a token can end. Trello tells the real day only to a request with the token in its URL. */
const endOf = (connectedAt: number | null) =>
  connectedAt === null ? null : connectedAt + TOKEN_DAYS * 24 * 60 * 60 * 1000

/** Whether a text holds this id whole. One id can be the beginning of another. */
const mentions = (text: string, id: string) =>
  new RegExp(`(?<![\\w/-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w/-]|\\.\\w)`).test(text)

export default function activate(orca: OrcaWorkerApi): void {
  /** Once, not each time the panel asks for the agents. */
  let logged = ''
  cli.log = (line) => {
    if (line !== logged) {
      logged = line
      orca.log(line)
    }
  }

  /** Cards being started, and the names of the workspaces being made for them. */
  const starting = new Set<string>()
  const making = new Set<string>()
  /** Cards being reported on. */
  const reporting = new Set<string>()

  /** Whatever changes the saved session, or the place of one card, runs one after the other, whichever
   *  panels ask. */
  const turns = new Map<string, Promise<void>>()
  function inTurn<T>(what: string, work: () => Promise<T>): Promise<T> {
    const result = (turns.get(what) ?? Promise.resolve()).then(work)
    const over: Promise<void> = result.then(() => undefined, () => undefined).then(() => {
      if (turns.get(what) === over) {
        turns.delete(what)
      }
    })
    turns.set(what, over)
    return result
  }

  /** The token in a saved connection, also in one that is damaged. */
  const tokenIn = (saved: string | null | undefined) =>
    /"token"\s*:\s*"([\w-]{32,256})"/.exec(saved ?? '')?.[1] ?? null
  /** Whether a saved connection is surely over at Trello too. */
  const revokeSaved = async (saved: string): Promise<boolean> => {
    const token = tokenIn(saved)
    return token !== null && trello.revoke(token)
  }

  /** Null for a record that is not a whole connection, without touching what is stored. */
  function parseSession(saved: string): Session | null {
    try {
      const parsed = JSON.parse(saved) as Partial<Session> | null
      const member = parsed?.member
      if (
        !parsed ||
        typeof member?.id !== 'string' ||
        !ID.test(member.id) ||
        typeof member.name !== 'string'
      ) {
        return null
      }
      return {
        token: requireToken(parsed.token),
        member: { id: member.id, name: member.name },
        connectedAt: typeof parsed.connectedAt === 'number' ? parsed.connectedAt : null
      }
    } catch {
      return null
    }
  }

  /** When a damaged record still says when its token was made, for the person to find it at Trello. */
  function savedConnectedAt(saved: string): number | null {
    try {
      const parsed = JSON.parse(saved) as { connectedAt?: unknown } | null
      return typeof parsed?.connectedAt === 'number' && Number.isFinite(parsed.connectedAt)
        ? parsed.connectedAt
        : null
    } catch {
      return null
    }
  }

  const asCleanup = (value: unknown): Cleanup | null => {
    if (!value || typeof value !== 'object') {
      return null
    }
    const at = (value as { connectedAt?: unknown }).connectedAt
    return at === null || (typeof at === 'number' && Number.isFinite(at)) ? { connectedAt: at } : null
  }

  async function readSession(): Promise<Session | null> {
    const saved = await orca.secrets.get(SESSION)
    if (saved === undefined || saved === null) {
      return null
    }
    const now = parseSession(saved)
    if (now) {
      return now
    }
    // A damaged record must not wedge the panel: forget it and let the person connect again.
    // In turn, so a session that another panel saves meanwhile stays.
    await inTurn(SESSION, async () => {
      if ((await orca.secrets.get(SESSION)) !== saved) {
        return
      }
      await orca.secrets.delete(SESSION)
      // Nobody can disconnect it any more, so what is left of it is revoked here.
      if (!(await revokeSaved(saved))) {
        orca.log('A damaged Trello connection was deleted, but could not be revoked.')
        // Told in the panel too, and kept there until the person closes it or connects again.
        await orca.storage.set(CLEANUP, { connectedAt: savedConnectedAt(saved) } satisfies Cleanup).catch(
          (error: Error) => {
            orca.log(`The note that a damaged Trello connection could not be revoked was not kept: ${error.message}`)
          }
        )
      }
    }).catch((error: Error) => {
      orca.log(`A damaged Trello connection could not be forgotten: ${error.message}`)
    })
    return null
  }

  async function session(): Promise<Session> {
    const now = await readSession()
    if (!now) {
      throw fail('consent_required', 'Connect your Trello account first.')
    }
    return now
  }

  const otherAccount = () =>
    fail('conflict', 'Another Trello account is connected by now. Refresh to see it.')

  /** Forgets a token Trello no longer accepts. */
  async function dropIfGone(error: unknown, token: string): Promise<void> {
    if (error instanceof Error && 'tokenGone' in error && error.tokenGone) {
      await inTurn(SESSION, async () => {
        // Someone may have connected again meanwhile. Read directly: this already runs in the turn.
        const saved = await orca.secrets.get(SESSION)
        if (saved && parseSession(saved)?.token === token) {
          await orca.secrets.delete(SESSION)
        }
      })
    }
  }

  /** Asks Trello as the connected member. */
  async function asMember<T>(work: (now: Session) => Promise<T>, shown?: Shown): Promise<T> {
    const now = await session()
    // Another panel can have connected someone else, even while a workspace was being made.
    if (shown && shown.memberId !== now.member.id) {
      throw otherAccount()
    }
    try {
      return await work(now)
    } catch (error) {
      await dropIfGone(error, now.token)
      throw error
    }
  }

  async function linkedWorkspace(cardId: string): Promise<Link | null> {
    const link = (await orca.storage.get(linkKey(cardId))) as Link | undefined
    if (!link) {
      return null
    }
    const { workspaces, truncated } = await orca.host.call('workspace.list')
    if (workspaces.some((workspace) => workspace.id === link.id)) {
      return link
    }
    // A cut-short list, or a host Orca cannot reach now, does not prove the workspace is gone.
    const reached =
      link.hostId === 'local' || workspaces.some((workspace) => workspace.hostId === link.hostId)
    return truncated || !reached ? link : null
  }

  orca.panels.handle('session.get', async () => {
    // First, since cleaning up a damaged record may be what leaves a note to show now.
    const now = await readSession()
    const [savedCleanup, protection] = await Promise.all([
      orca.storage.get(CLEANUP).catch(() => null),
      orca.host.call('secrets.protection')
    ])
    return {
      connected: now !== null,
      memberId: now?.member.id ?? null,
      name: now?.member.name ?? null,
      canStoreToken: protection.status === 'os-keyring',
      endsAt: endOf(now?.connectedAt ?? null),
      cleanup: asCleanup(savedCleanup)
    }
  })

  orca.panels.handle('session.dismissCleanup', () =>
    inTurn(SESSION, async () => {
      await orca.storage.delete(CLEANUP)
      return { ok: true as const }
    })
  )

  orca.panels.handle('session.connect', (input) =>
    inTurn(SESSION, async () => {
      const token = requireToken(input?.token)
      const member = await trello.me(token)
      const connectedAt = Date.now()
      const old = await orca.secrets.get(SESSION)
      await orca.secrets.set(SESSION, JSON.stringify({ token, member, connectedAt } satisfies Session))
      // Connected again: the note about an earlier damaged record is no longer needed here. If this
      // connection replaced one that could not be revoked, `oldLeft` still says so.
      await orca.storage.delete(CLEANUP).catch((error: Error) => {
        orca.log(`The note about an earlier damaged Trello connection could not be cleared: ${error.message}`)
      })
      // Connected in another panel. Nothing here can use or revoke that token once it is replaced.
      const oldLeft = !!old && tokenIn(old) !== token && !(await revokeSaved(old))
      return { memberId: member.id, name: member.name, endsAt: endOf(connectedAt), oldLeft }
    })
  )

  orca.panels.handle('session.disconnect', (input) =>
    inTurn(SESSION, async () => {
      const saved = await orca.secrets.get(SESSION)
      // Read directly: this already runs in the turn, and a damaged record is revoked below.
      const now = saved ? parseSession(saved) : null
      if (now && now.member.id !== input?.memberId) {
        // The person agreed to disconnect the account they see.
        throw otherAccount()
      }
      await orca.secrets.delete(SESSION)
      return {
        revoked: !saved || (await revokeSaved(saved)),
        connectedAt: now?.connectedAt ?? null
      }
    })
  )

  orca.panels.handle('boards.list', (input) =>
    asMember(({ token }) => trello.boards(token), input)
  )

  orca.panels.handle('board.get', (input) => {
    const boardId = requireId(input?.boardId, 'board')
    return asMember(({ token, member }) => trello.board(token, member.id, boardId), input)
  })

  orca.panels.handle('card.get', async (input) => {
    const cardId = requireId(input?.cardId, 'card')
    const [card, link, pending, tried] = await Promise.all([
      asMember(({ token, member }) => trello.card(token, member.id, cardId), input),
      linkedWorkspace(cardId),
      orca.storage.get(pendingKey(cardId)),
      orca.storage.get(triedKey(cardId))
    ])
    const linked = link?.id ?? null
    const agentPending = linked !== null && pending === true
    return {
      ...card,
      prompt: cardPrompt(card),
      promptCut: promptIsCut(card),
      workspaceId: linked,
      workspaceHostId: link?.hostId ?? null,
      agentPending,
      startUnsure: linked === null && typeof tried === 'number' && !starting.has(cardId) ? tried : null,
      review: linked && !agentPending ? await linkedReview(linked) : null
    }
  })

  /** When Trello's answer is lost, one look tells whether the card is `there` all the same. */
  const orThere = (token: string, cardId: string, there: (now: Place) => boolean) =>
    async (error: { code?: string }): Promise<Place> => {
      const now = error.code === 'unavailable' && (await trello.place(token, cardId).catch(() => null))
      if (now && there(now)) {
        return now
      }
      throw error
    }

  async function move(token: string, cardId: string, listId: string): Promise<Move | null> {
    const from = await trello.place(token, cardId)
    if (from.listId === listId) {
      // Someone was first, or an earlier try worked. Its place in the list is no longer ours to set.
      return null
    }
    const to = await trello.move(token, cardId, listId, 'bottom').catch(
      orThere(token, cardId, (now) => now.listId === listId)
    )
    return { cardId, from, to }
  }

  orca.panels.handle('card.move', async (input) => {
    const cardId = requireId(input?.cardId, 'card')
    const listId = requireId(input?.listId, 'list')
    // Where it comes from is read in turn too, or an undo would skip the move of another panel.
    return inTurn(cardId, () => asMember(({ token }) => move(token, cardId, listId), input))
  })

  orca.panels.handle('card.moveBack', async (input) => {
    const cardId = requireId(input?.cardId, 'card')
    const listId = requireId(input?.from?.listId, 'list')
    const { pos } = input.from
    if (!Number.isFinite(pos)) {
      throw fail('invalid_params', 'That position is not valid.')
    }
    // The list alone tells, as Trello may adjust the place within it.
    const back = (now: Place) => now.listId === listId
    await inTurn(cardId, () => asMember(async ({ token }) => {
      const now = await trello.place(token, cardId)
      if (back(now)) {
        // An undo before this one worked, though its answer was lost.
        return
      }
      // Someone else may have moved it since, also within the list. Theirs is the newer choice.
      if (now.listId !== input.to?.listId || now.pos !== input.to.pos) {
        throw fail('conflict', 'The card has been moved again since, so it was left where it is.')
      }
      await trello.move(token, cardId, listId, pos).catch(orThere(token, cardId, back))
    }, input))
    return { ok: true as const }
  })

  orca.panels.handle('card.create', async (input) => {
    const listId = requireId(input?.listId, 'list')
    const name = input.name?.trim()
    if (!name) {
      throw fail('invalid_params', 'Give the card a title.')
    }
    const { id } = await asMember(
      ({ token }) => trello.create(token, listId, name, input.description?.trim() ?? ''),
      input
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

  const otherBoard = () => fail('conflict', 'This card has moved to another board.')

  /** Other people read another board, so a comment stays off a card that has moved there. */
  async function commentOn(token: string, at: { cardId: string; boardId: string }, text: string) {
    if ((await trello.boardOf(token, at.cardId)) !== at.boardId) {
      throw otherBoard()
    }
    await trello.comment(token, at.cardId, text)
  }

  orca.panels.handle('card.start', async (input, { signal }) => {
    const started = await start(input, signal)
    if (input.comment !== true || started.existing) {
      return { ...started, commented: null }
    }
    // The agent runs by now, so whatever goes wrong here must not read as a failed start.
    try {
      const at = new Date()
      // Without the branch the comment still says what was asked for.
      const [found, branch] = await Promise.all([
        installedAgents(),
        branchOf(started.workspaceId).catch(() => null)
      ])
      const name = agentChoices(found, false).find((agent) => agent.id === input.agent)?.name
      const text = startedComment(name ?? input.agent, branch, at)
      await asMember(({ token }) => commentOn(token, input, text), input)
      return { ...started, commented: true }
    } catch (error) {
      orca.log(`The start was not noted on the card: ${(error as Error).message}`)
      return { ...started, commented: false }
    }
  })

  orca.panels.handle('card.report', async (input) => {
    const cardId = requireId(input?.cardId, 'card')
    const listId = input.listId ? requireId(input.listId, 'list') : null
    const typed = input.link?.trim() ?? ''
    const link = typed ? shareable(typed) : null
    if (typed && (!link || link.length > 2000)) {
      throw fail('invalid_params', 'That is not a web address, or it says more than where the page is. Leave out any password, and what follows “?” or “#”.')
    }
    if (reporting.has(cardId)) {
      // Two panels, or one that was opened again. The board needs to read it once.
      throw fail('conflict', 'A report on this card is already being sent. Refresh in a moment to see it.')
    }
    reporting.add(cardId)
    try {
      await requireSame(cardId, input.workspaceId)
      // The work can be reported without its branch: when the workspace is gone from Orca, as after a
      // merge, or when Orca cannot tell now.
      const branch = input.workspaceId && (await branchOf(input.workspaceId).catch(() => null))
      return await asMember(async ({ token }) => {
        await commentOn(token, input, doneComment(branch, link))
        if (!listId) {
          return { move: null, notMoved: null }
        }
        // Not a failure as a whole: reporting again would add the comment again.
        return inTurn(cardId, () => move(token, cardId, listId)).then(
          (done) => ({ move: done, notMoved: null }),
          async (error: Error) => {
            await dropIfGone(error, token)
            return { move: null, notMoved: error.message }
          }
        )
      }, input)
    } finally {
      reporting.delete(cardId)
    }
  })

  const otherWorkspace = () =>
    fail('conflict', 'This card has another workspace by now, or none. Refresh to see it.')

  /** Another panel can have unlinked the workspace a person sees, or started a new one. */
  async function requireSame(cardId: string, seen: string | null): Promise<void> {
    const link = (await orca.storage.get(linkKey(cardId))) as Link | undefined
    if ((link?.id ?? null) !== seen) {
      throw otherWorkspace()
    }
  }

  /** Orca may have begun although it could not be heard. An agent that fails is `action_failed`. */
  const begun = <T>(work: Promise<T>): Promise<T> =>
    work.catch((error: Error & { code?: string }) => {
      throw ['timeout', 'unavailable', 'cancelled'].includes(error.code ?? '')
        ? new UnknownOutcome(error.message)
        : error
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
    let reserved = ''
    try {
      const [link, pending, tried, untried] = await Promise.all([
        linkedWorkspace(cardId),
        orca.storage.get(pendingKey(cardId)),
        orca.storage.get(triedKey(cardId)),
        input.surface === 'chat' ? untriedOrca() : null
      ])
      const linked = link?.id ?? null
      if (linked && !pending) {
        return { workspaceId: linked, existing: true, surface: null, promptSent: true }
      }
      if (linked && linked !== input.workspaceId) {
        // Made for the project another panel chose, which is not what this person sees.
        throw otherWorkspace()
      }
      if (!linked && tried && input.looked !== tried) {
        throw fail(
          'conflict',
          "An earlier start may have created a workspace. Look in Orca's sidebar before you start again."
        )
      }
      const { card, token } = await asMember(async (now) => ({
        card: await trello.card(now.token, now.member.id, cardId),
        token: now.token
      }), input)
      if (card.boardId !== input.boardId) {
        throw otherBoard()
      }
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
      const hostId = link?.hostId ?? input.hostId ?? 'local'
      // True while a chat is tried, so that no chat is woken for an agent in a terminal.
      let wantsChat = input.surface === 'chat' && hostId === 'local' && untried === null
      const save = async (id: string) => {
        await orca.storage.set(linkKey(cardId), { id, hostId } satisfies Link)
      }
      /** A chat Orca lost track of may only need waking. Null when it is not seen to work. */
      const woken = async (error: unknown, workspaceId: string) => {
        if (!wantsChat || !(error instanceof UnknownOutcome)) {
          return null
        }
        orca.log(`Orca lost track of the chat: ${error.message}`)
        if (!(await wakeChat(workspaceId, prompt).catch(() => false))) {
          return null
        }
        return { workspaceId, existing: false, surface: 'chat' as const, promptSent: true }
      }
      /** The agent runs by now, so failing to note that must not read as a failed start. */
      const remember = (workspaceId: string) =>
        save(workspaceId).catch(() => save(workspaceId)).catch((error: Error) => {
          const made = { workspaceId, path: '' }
          throw Object.assign(new UnknownOutcome(`${workspaceId}: ${error.message}`), { made })
        })
      /** Says what to do after a failed start. A card counts as started unless it surely was not. */
      const notStarted = async (error: unknown) => {
        orca.log(`The agent did not start cleanly: ${(error as Error).message}`)
        if (error instanceof UnknownOutcome) {
          return fail(
            'action_failed',
            error instanceof ChangedAnswer
              ? 'Orca answered in a way this plugin does not know, perhaps since an update. The agent may be running: open the workspace to check. For other cards, choose Terminal until the plugin is updated.'
              : `Orca could not confirm that the agent started. Open the workspace to check.\n${error.message.slice(0, 300)}`
          )
        }
        // The one place that offers another start in the same workspace.
        await orca.storage.set(pendingKey(cardId), true).catch(() => undefined)
        return fail(
          'action_failed',
          `The workspace is ready, but the agent did not start.\n${(error as Error).message.slice(0, 300)}`
        )
      }

      if (linked) {
        // Before the launch, so that storage failing after it cannot offer a second one.
        await orca.storage.delete(pendingKey(cardId))
        let started: Started = { surface: 'terminal', promptSent: true }
        try {
          const chat = wantsChat ? await launchChat(linked, input.agent, prompt) : null
          if (chat) {
            started = chat
          } else {
            wantsChat = false
            await begun(
              orca.host.call('agent.launch', { workspaceId: linked, agent: input.agent, prompt })
            )
          }
        } catch (error) {
          const chat = await woken(error, linked)
          if (chat) {
            return chat
          }
          throw await notStarted(error)
        }
        return { workspaceId: linked, existing: false, ...started }
      }

      if (!input.projectId) {
        // The panel names no project for a workspace it thinks is there.
        await orca.storage.delete(linkKey(cardId))
        await orca.storage.delete(pendingKey(cardId))
        throw fail('invalid_params', 'The workspace is gone. Choose a project to start again.')
      }
      const first = await orca.host.call('workspace.list')
      const before = new Set(first.workspaces.map((workspace) => workspace.id))
      const name = workspaceName(card)
      // Cards of two boards can share a number and title. One at a time, or a lost one could be
      // taken for the other.
      if (making.has(name)) {
        throw fail('conflict', 'A workspace with this name is being created. Try again in a moment.')
      }
      making.add(name)
      reserved = name
      if (wantsChat) {
        // The command line names a project by id alone, which two hosts can share.
        const { projects, truncated } = await orca.host.call('project.list')
        const same = projects.filter((project) => project.id === input.projectId)
        wantsChat = !truncated && same.length === 1 && (same[0]!.hostId ?? 'local') === 'local'
      }
      /** The workspaces made since, where this start makes one. */
      const newHere = async () => {
        const listed = await orca.host.call('workspace.list').catch(() => null)
        const all = listed?.workspaces ?? []
        const here = all.filter(
          (workspace) =>
            !before.has(workspace.id) &&
            workspace.projectId === input.projectId &&
            (workspace.hostId ?? 'local') === hostId
        )
        return { all, here, complete: listed !== null && !listed.truncated }
      }
      /** What Orca's answer says, checked against the workspaces that were here before and those listed now.
       *  An answer that contradicts itself or names an older workspace is not this start's. */
      const judge = (
        made: { workspaceId: string | null; path: string },
        all: typeof first.workspaces,
        here: typeof first.workspaces
      ): { id: string | null; conflict: string | null } => {
        const { workspaceId, path } = made
        if (!workspaceId) {
          // Only a path. The caller looks for the new workspace with it, and no answer is contradicted.
          return { id: null, conflict: null }
        }
        if (before.has(workspaceId)) {
          return { id: null, conflict: 'The workspace Orca named was there before this start.' }
        }
        const row = all.find((workspace) => workspace.id === workspaceId)
        if (row) {
          if (!here.some((workspace) => workspace.id === row.id)) {
            return { id: null, conflict: 'The workspace Orca named is not in this project on this computer.' }
          }
          if (path && row.path !== path) {
            return { id: null, conflict: 'The workspace and the path Orca named do not match.' }
          }
        } else if (path) {
          // An id-only answer can name a workspace Orca does not list yet. A path that belongs to
          // another new workspace here says the two parts of the answer are not about the same one.
          const byPath = here.find((workspace) => workspace.path === path)
          if (byPath && byPath.id !== workspaceId) {
            return { id: null, conflict: 'The workspace and the path Orca named do not match.' }
          }
        }
        return { id: workspaceId, conflict: null }
      }
      // Of a workspace before this one, which is gone.
      await orca.storage.delete(pendingKey(cardId))
      // Kept until the outcome is sure. Whatever fails from here on, even storage or this worker, nobody
      // starts a second agent without being told to look first.
      await orca.storage.set(triedKey(cardId), Date.now())
      const settled = () => orca.storage.delete(triedKey(cardId)).catch(() => undefined)
      /** A workspace Orca does not list reads as gone, and must not make room for a second one. */
      const settledIn = async (workspaceId: string) => {
        if ((await newHere()).all.some((workspace) => workspace.id === workspaceId)) {
          await settled()
        }
      }
      try {
        const baseBranch = input.baseBranch?.trim()
        const chat = wantsChat
          ? await createWithChat({ projectId: input.projectId, name, agent: input.agent, prompt, baseBranch })
          : null
        if (chat) {
          const looked = await newHere()
          const judged = judge(chat, looked.all, looked.here)
          if (judged.conflict) {
            throw new ConflictingAnswer(judged.conflict)
          }
          const workspaceId =
            judged.id ?? looked.here.find((workspace) => workspace.path === chat.path)?.id
          if (!workspaceId) {
            throw Object.assign(new UnknownOutcome('Orca gave no clear answer.'), { made: chat })
          }
          await remember(workspaceId)
          await settledIn(workspaceId)
          const { surface, promptSent } = chat
          return { workspaceId, existing: false, surface, promptSent }
        }
        wantsChat = false
        const { workspaceId } = await begun(
          orca.host.call('workspace.create', {
            projectId: input.projectId,
            ...(input.hostId ? { hostId: input.hostId } : {}),
            ...(baseBranch ? { baseBranch } : {}),
            name,
            agent: input.agent,
            prompt
          })
        )
        await remember(workspaceId)
        await settledIn(workspaceId)
        return { workspaceId, existing: false, surface: 'terminal' as const, promptSent: true }
      } catch (error) {
        // The workspace can exist even so: Orca's error then names it. Only new ones count, so
        // another workspace is never taken for this card's.
        const message = String((error as Error).message)
        const { all, here, complete } = await newHere()
        // The whole name, as another card's can begin with it. Orca may put a prefix or a number to it.
        const named = new RegExp(`(^|/)${name}(-\\d+)?$`)
        const alike = here.filter(
          (workspace) => named.test(workspace.name) || named.test(workspace.branch ?? '')
        )
        const told = error instanceof UnknownOutcome ? error.made : null
        const lookFirst = (reason: string) =>
          fail(
            'action_failed',
            `A workspace may have been created. Look in Orca's sidebar before you start again.\n${reason.slice(0, 300)}`
          )
        if (error instanceof ConflictingAnswer) {
          throw lookFirst(message)
        }
        let madeId: string | null = null
        if (told) {
          const checked = judge(told, all, here)
          if (checked.conflict) {
            throw lookFirst(checked.conflict)
          }
          madeId = checked.id ?? here.find((workspace) => !!told.path && workspace.path === told.path)?.id ?? null
        }
        madeId ??=
          here.find((workspace) => mentions(message, workspace.id))?.id ??
          // After a list that was cut short, an old one can look new. Then only Orca's own word counts.
          (alike.length === 1 && !first.truncated ? alike[0]!.id : null)
        if (!madeId) {
          if (!complete || error instanceof UnknownOutcome) {
            throw lookFirst(message)
          }
          await settled()
          throw error
        }
        await save(madeId).catch((failure: Error) => {
          throw lookFirst(failure.message)
        })
        const chat = await woken(error, madeId)
        if (chat || !(error instanceof UnknownOutcome)) {
          await settledIn(madeId)
        }
        if (chat) {
          return chat
        }
        throw await notStarted(error)
      }
    } finally {
      making.delete(reserved)
      starting.delete(cardId)
    }
  }

  orca.panels.handle('card.unlink', async (input) => {
    const cardId = requireId(input?.cardId, 'card')
    if (starting.has(cardId)) {
      throw fail('conflict', 'An agent is being started on this card. Try again in a moment.')
    }
    // No start may read what is being deleted.
    starting.add(cardId)
    try {
      await requireSame(cardId, input.workspaceId)
      await orca.storage.delete(linkKey(cardId))
      await orca.storage.delete(pendingKey(cardId))
      await orca.storage.delete(triedKey(cardId))
      return { ok: true as const }
    } finally {
      starting.delete(cardId)
    }
  })

  orca.panels.handle('workspace.open', async (input) => {
    await orca.host.call('workspace.open', { workspaceId: input.workspaceId })
    return { ok: true as const }
  })
}

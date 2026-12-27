import { atom, derived, plugin, read, set, shell, update } from 'orca'
import { agentChoices, chosenAgent } from './agents'
import { dateText, t } from './i18n'
import type { AgentChoice, Board, BoardView, CardDetail, Cleanup, Move, Project } from './protocol'
import { API_KEY, TOKEN_DAYS } from './trello'

type Session = {
  connected: boolean
  memberId: string | null
  name: string | null
  canStoreToken: boolean
  endsAt: number | null
  /** A damaged connection that was removed here but not revoked at Trello. */
  cleanup: Cleanup | null
}

export const session = atom<Session | null>(null)
export const tokenDraft = atom('')
export const boards = atom<Board[]>([])
export const boardId = atom('boardId', '', { persist: 'plugin' })
export const board = atom<BoardView | null>(null)
export const card = atom<CardDetail | null>(null)
/** The part of the open card that shows. */
export const cardTab = atom('description')
export const projects = atom<Project[]>([])
export const moreProjects = atom(false)
/** `hostId|projectId`: the same project id can exist on two hosts. */
export const projectKey = atom('projectKey', '', { persist: 'plugin' })
/** The agent chosen last. `startWith` is the one a start would use now. */
export const agent = atom('agent', 'claude', { persist: 'plugin' })
const installed = atom<AgentChoice[]>([])
/** This Orca's version when chats were not tried on it, empty when unknown; null when all is well. */
export const untried = atom<string | null>(null)
/** Empty means the project's own default. Not kept: it belongs to one project. */
/** Where a new agent opens. */
export const surface = atom<'chat' | 'terminal'>('surface', 'chat', { persist: 'plugin' })
export const baseBranch = atom('')
/** Whether to note the start on the card. Off for every card, since the whole board sees it. */
export const comment = atom(false)
/** The unsure start of which the person says that no agent is at work. It says nothing of others. */
export const looked = atom<number | null>(null)
/** Stands for no list. Orca draws no Select that has an empty value among its options. */
export const STAY = 'stay'
/** What a report says and does: a link to the work, and the list the card goes to. */
export const reportLink = atom('')
/** True once the person has changed the link, also to nothing. Until then it follows Orca. */
export const linkTyped = atom(false)
export const reportList = atom(STAY)
/** The chosen list while the card can still go there. */
export const reportTo = derived(() => {
  const id = read(reportList)
  const there = read(board)?.lists.some((list) => list.id === id) && read(card)?.listId !== id
  return there ? id : STAY
})
export const newCard = atom({ listId: '', name: '', description: '' })
export const search = atom('')
export const onlyMine = atom('onlyMine', false, { persist: 'plugin' })
export const busy = atom<string | null>(null)
export const error = atom<string | null>(null)
export const notice = atom<{ text: string; tone: 'success' | 'warning' } | null>(null)
/** The last move, while it can still be taken back. */
export const lastMove = atom<Move | null>(null)
/** True while the panel asks whether to disconnect. */
export const leaving = atom(false)
const tell = (
  text: string,
  tone: 'success' | 'warning' = 'success',
  values?: Record<string, string | number>
) => set(notice, { text: t(text, values), tone })

/** Goes with every request to Trello, so none is made as an account the panel does not show. */
const shown = () => ({ memberId: read(session)?.memberId ?? null })

export const keyOf = (project: Project) => `${project.hostId ?? ''}|${project.id}`
const chosenProject = () => read(projects).find((item) => keyOf(item) === read(projectKey))

export const agents = derived(() => {
  const now = read(card)
  const hostId = now?.agentPending ? now.workspaceHostId : chosenProject()?.hostId
  const here = (hostId ?? 'local') === 'local'
  return agentChoices(read(installed), here)
})
export const startWith = derived(() => chosenAgent(read(agents), read(agent)))

export const visibleCards = derived(() => {
  const words = read(search).trim().toLowerCase()
  return (read(board)?.cards ?? []).filter(
    (item) =>
      (!read(onlyMine) || item.mine) &&
      (!words || `#${item.number} ${item.name} ${item.labels.join(' ')}`.toLowerCase().includes(words))
  )
})

/** Nothing of one account may still show when another connects. What was said about the last action stays. */
function forgetAccount(): void {
  update(session, (now) => (now ? { ...now, connected: false, memberId: null, name: null, endsAt: null } : now))
  set(boards, [])
  set(board, null)
  set(card, null)
  set(lastMove, null)
  // An answer to "Disconnect?" was about that account.
  set(leaving, false)
  set(search, '')
  set(newCard, { listId: '', name: '', description: '' })
}

/** Shows who is connected now, as another panel can have changed that. Answers whether anyone is. */
async function readAccount(): Promise<boolean> {
  const now = await plugin.request('session.get')
  if (!now.connected || now.memberId !== read(session)?.memberId) {
    forgetAccount()
  }
  set(session, now)
  return now.connected
}

/** Leaves the open card when its account is no longer the connected one. */
async function checkConnection(): Promise<void> {
  const before = read(session)?.memberId
  const connected = await readAccount().catch(() => false)
  if (connected && read(session)?.memberId !== before) {
    await fetchBoards()
  }
}

/** Runs one action at a time and shows its failure; answers whether it succeeded. */
async function run(label: string, action: () => Promise<void>): Promise<boolean> {
  if (read(busy)) {
    return false
  }
  set(busy, t(label))
  set(error, null)
  set(notice, null)
  try {
    await action()
    return true
  } catch (caught) {
    const failure = caught as { code?: string; message?: string }
    // A second line is what Orca or Trello said, in its own words.
    const [first, ...rest] = (failure.message || 'Something went wrong.').split('\n')
    set(error, [t(first!), ...rest].join('\n'))
    if (failure.code === 'consent_required' || failure.code === 'cancelled') {
      // Orca uses these codes too.
      await checkConnection().catch(() => undefined)
    }
    return false
  } finally {
    set(busy, null)
  }
}

async function fetchBoard(): Promise<void> {
  const id = read(boardId)
  const found = id ? await plugin.request('board.get', { ...shown(), boardId: id }) : null
  if (read(boardId) === id) {
    set(board, found)
  }
}

/** All to their end, even when one fails, so nothing arrives once the panel is free for something else. */
async function together(...parts: Promise<void>[]): Promise<void> {
  for (const part of await Promise.allSettled(parts)) {
    if (part.status === 'rejected') {
      throw part.reason
    }
  }
}

async function fetchBoards(): Promise<void> {
  const found = await plugin.request('boards.list', shown())
  set(boards, found)
  if (!found.some((item) => item.id === read(boardId))) {
    // The old board is gone, so nothing of it may show under the next one's name.
    set(board, null)
    set(card, null)
    set(lastMove, null)
    set(boardId, found[0]?.id ?? '')
  }
  await fetchBoard()
}

export const start = () =>
  run('Loading', async () => {
    const now = await plugin.request('session.get')
    set(session, now)
    if (now.connected) {
      await fetchBoards()
    }
  })

/** Reading boards needs `read`; moving, adding and commenting on cards needs `write`. Thirty days
 *  is the longest Trello offers short of `never`, so a leaked token stops working by itself. */
export const authorize = () =>
  shell.openExternal(
    `https://trello.com/1/authorize?${new URLSearchParams({
      key: API_KEY,
      name: 'Card Panel for Orca',
      scope: 'read,write',
      expiration: `${TOKEN_DAYS}days`,
      response_type: 'token'
    })}`
  )

export const connect = () =>
  run('Connecting', async () => {
    const { oldLeft, ...now } = await plugin.request('session.connect', { token: read(tokenDraft) })
    set(tokenDraft, '')
    set(session, { connected: true, canStoreToken: true, cleanup: null, ...now })
    if (oldLeft) {
      tell(
        'An earlier connection was replaced, but Trello could not be told. In your Trello account settings, revoke the older “Card Panel for Orca”.',
        'warning'
      )
    }
    await fetchBoards()
  })

export const disconnect = () =>
  run('Disconnecting', async () => {
    set(leaving, false)
    const { revoked, connectedAt } = await plugin.request('session.disconnect', shown())
    forgetAccount()
    if (revoked) {
      tell('Disconnected from Trello.')
    } else {
      tell(
        connectedAt
          ? 'Token removed from this computer, but Trello could not be told. In your Trello account settings, revoke “Card Panel for Orca”, connected on {date}.'
          : 'Token removed from this computer, but Trello could not be told. In your Trello account settings, revoke “Card Panel for Orca”.',
        'warning',
        { date: connectedAt ? dateText(connectedAt) : '' }
      )
    }
  })

export const dismissCleanup = () =>
  run('Closing', async () => {
    await plugin.request('session.dismissCleanup')
    update(session, (now) => (now ? { ...now, cleanup: null } : now))
  })

export const refresh = () =>
  run('Refreshing', async () => {
    if (!(await readAccount())) {
      return
    }
    await fetchBoards()
    if (read(card)) {
      await together(reloadCard(), fetchChoices())
    }
  })

/** True when what was asked may have been done, although no answer came. */
const isUnsure = ({ code }: { code?: string }) =>
  ['unavailable', 'timeout', 'cancelled'].includes(code ?? '')

/** Changes the open card, unless the person has left it meanwhile. */
function changeCard(id: string, next: (now: CardDetail) => CardDetail): void {
  update(card, (now) => (now?.id === id ? next(now) : now))
}

/** Everything the start form offers. */
async function fetchChoices(): Promise<void> {
  const [{ projects: found, truncated }, orca] = await Promise.all([
    plugin.request('projects.list'),
    // Without the list the form offers the usual agents.
    plugin.request('agents.installed').catch(() => ({ agents: [], untried: '' }))
  ])
  set(installed, orca.agents)
  set(untried, orca.untried)
  set(projects, found)
  set(moreProjects, truncated)
  if (!found.some((project) => keyOf(project) === read(projectKey))) {
    set(projectKey, found[0] ? keyOf(found[0]) : '')
    // A branch of the old project means nothing in this one.
    set(baseBranch, '')
  }
}

/** The panel shows one board. A card that has moved to another is closed, as other people read it there. */
function hasLeft(fresh: CardDetail): boolean {
  if (fresh.boardId === read(boardId)) {
    return false
  }
  set(card, null)
  tell('This card has moved to another board.', 'warning')
  return true
}

/** Reads the open card again. `known` is what the panel knows better than the answer. */
async function reloadCard(known: Partial<CardDetail> = {}): Promise<void> {
  const id = read(card)?.id
  if (id) {
    const fresh = { ...(await plugin.request('card.get', { ...shown(), cardId: id })), ...known }
    const now = read(card)
    if (now?.id === id && !hasLeft(fresh)) {
      set(card, fresh)
      if (now.workspaceId !== fresh.workspaceId) {
        newReport(fresh.review)
      } else if (!read(linkTyped)) {
        set(reportLink, fresh.review ?? '')
      }
    }
  }
}

function newReport(review: string | null): void {
  set(reportLink, review ?? '')
  set(linkTyped, false)
  set(reportList, STAY)
}

export const chooseBoard = (id: string) =>
  run('Loading board', async () => {
    set(lastMove, null)
    set(boardId, id)
    set(board, null)
    await fetchBoard()
  })

export const openCard = (id: string) =>
  run('Loading card', async () => {
    let detail: CardDetail | undefined
    await together(
      plugin.request('card.get', { ...shown(), cardId: id }).then((found) => {
        detail = found
      }),
      fetchChoices()
    )
    // Only once all is there, or it would offer the choices of the card before.
    if (detail && !hasLeft(detail)) {
      if (read(lastMove)?.cardId !== id) {
        set(lastMove, null)
      }
      set(cardTab, 'description')
      set(comment, false)
      set(looked, null)
      newReport(detail.review)
      set(card, detail)
    }
  })

export const createCard = async () => {
  const draft = read(newCard)
  const lists = read(board)?.lists ?? []
  const listId = (lists.find((list) => list.id === draft.listId) ?? lists[0])?.id
  if (!listId) {
    return
  }
  await run('Adding card', async () => {
    await plugin.request('card.create', { ...shown(), ...draft, listId }).catch(async (failure: { code?: string }) => {
      if (isUnsure(failure)) {
        // It may be there although the answer was lost, so the board shows it before anyone tries again.
        set(search, '')
        set(onlyMine, false)
        await fetchBoard().catch(() => undefined)
        if (read(board)?.truncated) {
          // Then it can be missing here although it was added, and refreshing would not tell.
          throw Object.assign(
            new Error('The card may have been added, but this board is too large to show every card. Look in Trello before you try again.'),
            { code: failure.code }
          )
        }
      }
      throw failure
    })
    // Keeps what was typed while the card was being added.
    update(newCard, (now) => ({
      listId,
      name: now.name === draft.name ? '' : now.name,
      description: now.description === draft.description ? '' : now.description
    }))
    // Said even when the board then fails to load, so nobody adds the card twice.
    tell('Card added.')
    await fetchBoard()
  })
}

export function closeCard(): void {
  set(card, null)
  set(error, null)
  set(notice, null)
}

/** Trello may be slow, and is asked again when an answer is lost. */
const TRELLO_WRITE = { timeoutMs: 90_000 }

export const moveCard = (listId: string) =>
  run('Moving card', async () => {
    const current = read(card)
    if (!current || current.listId === listId) {
      return
    }
    // The move before stays undoable until this one is made.
    const move = await plugin.request('card.move', { ...shown(), cardId: current.id, listId }, TRELLO_WRITE)
    set(lastMove, move)
    if (move) {
      showIn(current.id, listId)
    } else {
      // It was there already, and only Trello knows its place among the other cards.
      changeCard(current.id, (now) => ({ ...now, listId }))
      await fetchBoard()
    }
  })

/** Shows a card at the bottom of a list, which is where a move puts it. */
function showIn(id: string, listId: string): void {
  changeCard(id, (now) => ({ ...now, listId }))
  update(board, (now) => {
    const moved = now?.cards.find((item) => item.id === id)
    return now && moved
      ? { ...now, cards: [...now.cards.filter((item) => item !== moved), { ...moved, listId }] }
      : now
  })
}

export const undoMove = () =>
  run('Moving card', async () => {
    const move = read(lastMove)
    if (!move) {
      return
    }
    try {
      await plugin.request('card.moveBack', { ...shown(), ...move }, TRELLO_WRITE)
    } catch (failure) {
      if ((failure as { code?: string }).code === 'conflict') {
        set(lastMove, null)
        // Shows where it is now, so nobody moves it on from where it is not.
        await together(reloadCard(), fetchBoard()).catch(() => undefined)
      }
      throw failure
    }
    set(lastMove, null)
    showIn(move.cardId, move.from.listId)
    // Said even when the board then fails to load, so nobody moves the card twice.
    tell('The card is back where it was.')
    // Only Trello knows its place among the other cards.
    await fetchBoard()
  })

export const startAgent = () =>
  run(read(card)?.agentPending ? 'Starting agent' : 'Creating workspace', async () => {
    const current = read(card)
    const project = chosenProject()
    if (!current || (!project && !current.agentPending)) {
      return
    }
    // Kept for another try, whose list of agents can be a different one.
    set(agent, read(startWith))
    // No project is on screen for a workspace that is already there, so none is sent.
    const target =
      current.agentPending || !project
        ? { projectId: '', hostId: null }
        : { projectId: project.id, hostId: project.hostId, baseBranch: read(baseBranch) }
    const { workspaceId, existing, surface: opened, promptSent, commented } = await plugin.request(
      'card.start',
      {
        ...shown(),
        prompt: current.prompt,
        cardId: current.id,
        boardId: current.boardId,
        looked: read(looked),
        workspaceId: current.workspaceId,
        ...target,
        agent: read(startWith),
        // As the form says beside it.
        surface: read(untried) === null ? read(surface) : 'terminal',
        comment: read(comment)
      },
      // Creating a worktree also runs the project's setup.
      { timeoutMs: 120_000 }
    ).catch(async (failure: { code?: string }) => {
      // The start may have got part of the way, so show what the card has now.
      await reloadCard().catch(() => undefined)
      throw failure.code === 'timeout'
        ? new Error('This is taking long, and the workspace may still be on its way. Refresh in a moment.')
        : failure
    })
    const started = { workspaceId, agentPending: false, startUnsure: null }
    changeCard(current.id, (now) => ({ ...now, ...started }))
    const wanted = read(surface)
    if (existing) {
      tell('This card already has a workspace.')
    } else if (!promptSent) {
      tell('The agent started, but may not have received the card. Open the workspace to check.', 'warning')
    } else if (opened === 'chat') {
      tell('Agent started in a chat.')
    } else if (wanted === 'chat') {
      tell('A chat could not be opened here, so the agent started in a terminal.', 'warning')
    } else {
      tell('Agent started in a terminal.')
    }
    if (commented === false) {
      const missing = t('The comment may be missing. Look at the card in Trello.')
      set(notice, { text: `${read(notice)?.text ?? ''}\n${missing}`.trim(), tone: 'warning' })
      await checkConnection()
    } else if (commented) {
      // Orca may not list the workspace yet, which must not read as a start that is unsure.
      await reloadCard(started).catch(checkConnection)
    }
  })

export const report = () =>
  run('Commenting', async () => {
    const current = read(card)
    if (!current) {
      return
    }
    const listId = read(reportTo) === STAY ? null : read(reportTo)
    const { move, notMoved } = await plugin.request(
      'card.report',
      {
        ...shown(),
        cardId: current.id,
        boardId: current.boardId,
        workspaceId: current.workspaceId,
        link: read(reportLink),
        listId
      },
      TRELLO_WRITE
    ).catch(async (failure: { code?: string }) => {
      // The comment may be there although the answer was lost, so it shows before anyone tries again.
      await reloadCard().catch(() => undefined)
      if (isUnsure(failure)) {
        set(cardTab, 'comments')
      }
      throw failure
    })
    set(reportList, STAY)
    if (notMoved) {
      const [first, ...rest] = notMoved.split('\n')
      const said = [t('The comment was added, but the card may not have moved.'), t(first!), ...rest]
      set(notice, { text: said.join('\n'), tone: 'warning' })
    } else {
      tell('Comment added.')
    }
    if (move) {
      showIn(current.id, move.to.listId)
      set(lastMove, move)
    }
    // Shows the new comment, and where the card is. The comment is on it even when this fails.
    await together(reloadCard(), ...(listId && !move ? [fetchBoard()] : [])).catch(checkConnection)
  })

export const openWorkspace = () =>
  run('Opening workspace', async () => {
    const workspaceId = read(card)?.workspaceId
    if (workspaceId) {
      await plugin.request('workspace.open', { workspaceId })
    }
  })

export const unlinkWorkspace = () =>
  run('Unlinking workspace', async () => {
    const { id, workspaceId } = read(card) ?? {}
    if (id && workspaceId) {
      await plugin.request('card.unlink', { cardId: id, workspaceId })
      changeCard(id, (now) => ({ ...now, workspaceId: null, agentPending: false, review: null }))
      newReport(null)
    }
  })

import type { OrcaWorkerApi } from 'orca/worker'
import './protocol'
import { cardPrompt, workspaceName } from './prompt'
import { fail, requireId, requireToken, trello } from './trello'

const TOKEN = 'trello.token'
const MEMBER = 'member'
/** One storage key per card, so two starts never overwrite each other's link. */
const linkKey = (cardId: string) => `workspace.${cardId}`

type Member = { id: string; name: string }

export default function activate(orca: OrcaWorkerApi): void {
  const starting = new Set<string>()

  async function session(): Promise<{ token: string; member: Member }> {
    const token = await orca.secrets.get(TOKEN)
    const member = (await orca.storage.get(MEMBER)) as Member | null
    if (!token || !member) {
      throw fail('consent_required', 'Connect your Trello account first.')
    }
    return { token, member }
  }

  async function linkedWorkspace(cardId: string): Promise<string | null> {
    const id = await orca.storage.get(linkKey(cardId))
    if (typeof id !== 'string') {
      return null
    }
    const { workspaces, truncated } = await orca.host.call('workspace.list')
    // A cut-short list cannot prove the workspace is gone.
    return truncated || workspaces.some((workspace) => workspace.id === id) ? id : null
  }

  orca.panels.handle('session.get', async () => {
    const [token, member, protection] = await Promise.all([
      orca.secrets.get(TOKEN),
      orca.storage.get(MEMBER) as Promise<Member | null>,
      orca.host.call('secrets.protection')
    ])
    return {
      connected: Boolean(token && member),
      name: member?.name ?? null,
      canStoreToken: protection.status === 'os-keyring'
    }
  })

  orca.panels.handle('session.connect', async (input) => {
    const token = requireToken(input?.token)
    const me = await trello.me(token)
    await orca.secrets.set(TOKEN, token)
    await orca.storage.set(MEMBER, { id: me.id, name: me.fullName })
    return { name: me.fullName }
  })

  orca.panels.handle('session.disconnect', async () => {
    const token = await orca.secrets.get(TOKEN)
    await orca.secrets.delete(TOKEN)
    await orca.storage.delete(MEMBER)
    if (!token) {
      return { revoked: true }
    }
    return trello.revoke(token).then(
      () => ({ revoked: true }),
      (error: { code?: string }) => ({ revoked: error.code === 'consent_required' })
    )
  })

  orca.panels.handle('boards.list', async () => trello.boards((await session()).token))

  orca.panels.handle('board.get', async (input) => {
    const boardId = requireId(input?.boardId, 'board')
    const { token, member } = await session()
    return trello.board(token, member.id, boardId)
  })

  orca.panels.handle('card.get', async (input) => {
    const cardId = requireId(input?.cardId, 'card')
    const { token, member } = await session()
    const [card, workspaceId] = await Promise.all([
      trello.card(token, member.id, cardId),
      linkedWorkspace(cardId)
    ])
    return { ...card, workspaceId }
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
    const { projects } = await orca.host.call('project.list')
    return projects
      .filter((project) => project.kind === 'git' && !project.hidden)
      .map(({ id, hostId, name }) => ({ id, hostId, name }))
  })

  orca.panels.handle('card.start', async (input) => {
    const cardId = requireId(input?.cardId, 'card')
    if (!input?.projectId || !input.agent) {
      throw fail('invalid_params', 'Choose a project and an agent.')
    }
    if (starting.has(cardId)) {
      throw fail('conflict', 'A workspace for this card is already being created.')
    }
    starting.add(cardId)
    try {
      const existing = await linkedWorkspace(cardId)
      if (existing) {
        return { workspaceId: existing, existing: true }
      }
      const { token, member } = await session()
      const card = await trello.card(token, member.id, cardId)
      const { workspaceId } = await orca.host.call('workspace.create', {
        projectId: input.projectId,
        ...(input.hostId ? { hostId: input.hostId } : {}),
        ...(input.baseBranch?.trim() ? { baseBranch: input.baseBranch.trim() } : {}),
        name: workspaceName(card),
        agent: input.agent,
        prompt: cardPrompt(card)
      })
      await orca.storage.set(linkKey(cardId), workspaceId)
      return { workspaceId, existing: false }
    } finally {
      starting.delete(cardId)
    }
  })

  orca.panels.handle('workspace.open', async (input) => {
    await orca.host.call('workspace.open', { workspaceId: input.workspaceId })
    return { ok: true as const }
  })
}

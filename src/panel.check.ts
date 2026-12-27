import { defineCheck } from 'orca/testing'
import { agents, boards, detail, ids, projects, showcase, showcaseCard, view } from './fixtures'

const connected = {
  'session.get': { connected: true, memberId: ids.me, name: 'Sam Lee', canStoreToken: true, endsAt: null, cleanup: null },
  'boards.list': boards,
  'board.get': view,
  'card.get': detail,
  'projects.list': { projects, truncated: false },
  'agents.installed': { agents, untried: null }
}
export default defineCheck({
  disconnected: { results: { 'secrets.protection': { status: 'os-keyring' } } },
  noKeyStore: { results: { 'secrets.protection': { status: 'unavailable' } } },
  board: { requests: connected, persisted: { plugin: { boardId: ids.board } } },
  showcase: {
    requests: {
      ...connected,
      'boards.list': [{ id: ids.board, name: 'Tea shop website' }],
      'board.get': showcase,
      'card.get': showcaseCard
    }
  },
  noBoards: { requests: { ...connected, 'boards.list': [] } }
})

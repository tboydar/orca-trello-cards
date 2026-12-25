// Sample data for tests and `orca plugin check`. Nothing here comes from a real board.
import type { AgentChoice, Board, BoardView, CardDetail, Project } from './protocol'

const id = (n: number) => n.toString(16).padStart(24, '0')
export const ids = { board: id(1), todo: id(2), doing: id(3), card: id(4), other: id(5), me: id(6) }
export const token = `ATTA${'a1'.repeat(36)}`
export const boards: Board[] = [{ id: ids.board, name: 'Website' }]
export const view: BoardView = {
  lists: [
    { id: ids.todo, name: 'To do' },
    { id: ids.doing, name: 'Doing' }
  ],
  cards: [
    { id: ids.card, number: 12, name: 'Fix login redirect', listId: ids.todo, due: '2027-01-15T09:00:00.000Z', dueComplete: false, labels: ['bug'], mine: true },
    { id: ids.other, number: 13, name: '更新首頁文案', listId: ids.doing, due: null, dueComplete: false, labels: [], mine: false }
  ],
  truncated: false
}
export const detail: CardDetail = {
  ...view.cards[0]!,
  description: 'After signing in, people land on **/404**.',
  url: 'https://trello.com/c/example',
  members: ['Sam Lee'],
  checklists: [{ name: 'Steps', items: [{ name: 'Reproduce', done: true }, { name: 'Add a test', done: false }] }],
  attachments: [
    { name: 'login-error.png', url: 'https://trello.com/1/cards/x/attachments/y/download/login-error.png', bytes: 248_000 },
    { name: 'Error report', url: 'https://example.com/report/42', bytes: null }
  ],
  comments: [
    { author: 'Mei Chen', at: Date.parse('2026-12-20T03:00:00Z'), text: 'Happens only after the session **expires**.' },
    { author: 'Sam Lee', at: Date.parse('2026-12-19T03:00:00Z'), text: 'I can reproduce it on the staging site.' }
  ],
  moreComments: false,
  truncated: false,
  boardId: ids.board,
  agentPending: false,
  startUnsure: null,
  prompt: 'Work on this Trello card',
  workspaceId: null,
  workspaceHostId: null,
  review: null,
  promptCut: false
}
export const agents: AgentChoice[] = [
  { id: 'claude', name: 'Claude', preferred: false },
  { id: 'grok', name: 'Grok', preferred: true }
]
export const projects: Project[] = [{ id: 'p1', hostId: 'local', name: 'website' }]

/** The made-up board in the store screenshots. */
const shown = (
  n: number, name: string, listId: string, labels: string[] = [], due: string | null = null, dueComplete = false
) => ({ id: id(100 + n), number: n, name, listId, due, dueComplete, labels, mine: n % 2 === 0 })
export const showcase: BoardView = {
  lists: [
    { id: ids.todo, name: 'To do' },
    { id: ids.doing, name: 'In progress' },
    { id: id(7), name: 'Done' }
  ],
  cards: [
    shown(24, 'Add oolong and high-mountain filters', ids.todo, ['feature'], '2027-01-15T04:00:00.000Z'),
    shown(26, 'Show shipping cost before checkout', ids.todo, ['feature', 'checkout']),
    shown(27, 'Translate the brewing guide', ids.todo, ['content']),
    shown(21, 'Fix login redirect after sign-in', ids.doing, ['bug'], '2026-12-01T04:00:00.000Z'),
    shown(22, 'Speed up the product photo grid', ids.doing, ['performance']),
    shown(18, 'Add order confirmation email', id(7), ['feature'], '2026-12-10T04:00:00.000Z', true)
  ],
  truncated: false
}
export const showcaseCard: CardDetail = {
  ...showcase.cards[3]!,
  description:
    'After signing in, people land on **/404** instead of the page they came from.\n\n### Expected\n- Return to the page that asked for sign-in\n- Fall back to the home page',
  url: 'https://trello.com/c/example',
  members: ['Sam Lee'],
  checklists: [
    {
      name: 'Steps',
      items: [
        { name: 'Reproduce with an expired session', done: true },
        { name: 'Add a failing test', done: false },
        { name: 'Fix the redirect', done: false }
      ]
    }
  ],
  attachments: [
    { name: 'login-error.png', url: 'https://trello.com/1/cards/x/attachments/y/download/login-error.png', bytes: 248_000 },
    { name: 'Error report', url: 'https://example.com/report/42', bytes: null }
  ],
  comments: [
    { author: 'Mei Chen', at: Date.parse('2026-12-20T03:00:00Z'), text: 'Happens only after the session **expires**.' },
    { author: 'Sam Lee', at: Date.parse('2026-12-19T03:00:00Z'), text: 'I can reproduce it on the staging site.' }
  ],
  moreComments: false,
  truncated: false,
  boardId: ids.board,
  agentPending: false,
  startUnsure: null,
  prompt: 'Work on this Trello card',
  workspaceId: null,
  workspaceHostId: null,
  review: null,
  promptCut: false
}

// Trello REST client. Runs only in the worker, so the token never reaches the panel after connect.
import type { Board, BoardView, Card, CardDetail } from './protocol'

/** Public by design: a Trello API key identifies the app and grants no access without a token.
 *  https://developer.atlassian.com/cloud/trello/guides/rest-api/authorization */
export const API_KEY = '7e91bd3640b1c0d23a950e5f7923b531'
const BASE = 'https://api.trello.com/1'
const TIMEOUT_MS = 20_000
/** Keeps a board under Orca's 1 MiB / 10,000 object answer limit. */
export const MAX_CARDS = 1000
const MAX_COMMENTS = 30
const MAX_COMMENT_TEXT = 4000

type Fetch = (url: string, init: RequestInit) => Promise<Response>
/** Tests replace `fetch` here. */
export const deps: { fetch: Fetch } = { fetch: (url, init) => fetch(url, init) }

export function fail(code: string, message: string, retryAfterMs?: number): Error {
  return Object.assign(new Error(message), {
    code,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs })
  })
}

export function requireId(value: unknown, what: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{24}$/i.test(value)) {
    throw fail('invalid_params', `That ${what} id is not valid.`)
  }
  return value
}

export function requireToken(value: unknown): string {
  const token = typeof value === 'string' ? value.trim() : ''
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(token)) {
    throw fail('invalid_params', 'That does not look like a Trello token. Copy the whole token.')
  }
  return token
}

async function call<T>(token: string, method: string, path: string, body?: object): Promise<T> {
  let response: Response
  try {
    response = await deps.fetch(`${BASE}${path}`, {
      method,
      // In a header, not the query string, so the token stays out of URLs and proxy logs.
      headers: {
        Accept: 'application/json',
        Authorization: `OAuth oauth_consumer_key="${API_KEY}", oauth_token="${token}"`,
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch {
    // The cause is not repeated: a fetch error can quote the request.
    throw fail('unavailable', 'Could not reach Trello. Check your connection and try again.')
  }
  if (response.ok) {
    return (await response.json()) as T
  }
  const detail = (await response.text().catch(() => '')).toLowerCase()
  if (/(invalid|expired) (app )?token|invalid key/.test(detail)) {
    throw fail('consent_required', 'Trello no longer accepts this connection. Connect again.')
  }
  if (response.status === 401 || response.status === 403) {
    throw fail('action_failed', 'Your Trello account is not allowed to do that.')
  }
  if (response.status === 404) {
    throw fail('action_failed', 'Trello could not find that. It may have been deleted.')
  }
  if (response.status === 429) {
    throw fail('rate_limited', 'Trello is limiting requests. Try again in a few seconds.', 10_000)
  }
  throw fail('action_failed', `Trello answered with an error (${response.status}).`)
}

type RawCard = {
  id: string
  idShort: number
  name: string
  idList: string
  due: string | null
  dueComplete?: boolean
  idMembers?: string[]
  labels?: { name?: string; color?: string | null }[]
}
type RawDetail = RawCard & {
  desc?: string
  shortUrl: string
  members?: { fullName: string }[]
  attachments?: { name: string; url: string; bytes: number | null }[]
  actions?: { date: string; data: { text?: string }; memberCreator?: { fullName?: string } }[]
  checklists?: { name: string; checkItems?: { name: string; state: string }[] }[]
}
const CARD_FIELDS = 'idShort,name,idList,due,dueComplete,idMembers,labels'

function toCard(raw: RawCard, memberId: string): Card {
  return {
    id: raw.id,
    number: raw.idShort,
    name: raw.name,
    listId: raw.idList,
    due: raw.due,
    dueComplete: raw.dueComplete === true,
    labels: (raw.labels ?? [])
      .map((label) => label.name || label.color || '')
      .filter(Boolean)
      .join(', '),
    mine: (raw.idMembers ?? []).includes(memberId)
  }
}

export const trello = {
  me: (token: string) =>
    call<{ id: string; fullName: string }>(token, 'GET', '/members/me?fields=fullName'),
  revoke: (token: string) => call<unknown>(token, 'DELETE', `/tokens/${token}`),
  async boards(token: string): Promise<Board[]> {
    const boards = await call<Board[]>(token, 'GET', '/members/me/boards?filter=open&fields=name')
    return boards.map(({ id, name }) => ({ id, name }))
  },
  async board(token: string, memberId: string, boardId: string): Promise<BoardView> {
    const [lists, cards] = await Promise.all([
      call<{ id: string; name: string }[]>(
        token,
        'GET',
        `/boards/${boardId}/lists?filter=open&fields=name`
      ),
      call<RawCard[]>(token, 'GET', `/boards/${boardId}/cards?filter=visible&fields=${CARD_FIELDS}`)
    ])
    return {
      lists: lists.map(({ id, name }) => ({ id, name })),
      cards: cards.slice(0, MAX_CARDS).map((card) => toCard(card, memberId)),
      truncated: cards.length > MAX_CARDS
    }
  },
  async card(
    token: string,
    memberId: string,
    cardId: string
  ): Promise<Omit<CardDetail, 'workspaceId'>> {
    const raw = await call<RawDetail>(
      token,
      'GET',
      `/cards/${cardId}?fields=${CARD_FIELDS},desc,shortUrl&members=true&member_fields=fullName&checklists=all&attachments=true&attachment_fields=name,url,bytes&actions=commentCard&actions_limit=${MAX_COMMENTS + 1}`
    )
    const comments = raw.actions ?? []
    return {
      ...toCard(raw, memberId),
      description: raw.desc ?? '',
      url: raw.shortUrl,
      members: (raw.members ?? []).map((member) => member.fullName),
      // Anyone on the board can attach a link, so only web addresses are offered to open.
      attachments: (raw.attachments ?? [])
        .filter((item) => /^https?:\/\//i.test(item.url))
        .map(({ name, url, bytes }) => ({ name: name || url, url, bytes })),
      comments: comments.slice(0, MAX_COMMENTS).map((action) => {
        const text = action.data.text ?? ''
        return {
          author: action.memberCreator?.fullName ?? '',
          at: Date.parse(action.date),
          text: text.length > MAX_COMMENT_TEXT ? `${text.slice(0, MAX_COMMENT_TEXT)}…` : text
        }
      }),
      moreComments: comments.length > MAX_COMMENTS,
      checklists: (raw.checklists ?? []).map((list) => ({
        name: list.name,
        items: (list.checkItems ?? []).map((item) => ({
          name: item.name,
          done: item.state === 'complete'
        }))
      }))
    }
  },
  create: (token: string, listId: string, name: string, desc: string) =>
    call<{ id: string }>(token, 'POST', '/cards', { idList: listId, name, desc, pos: 'bottom' }),
  move: (token: string, cardId: string, listId: string) =>
    call<unknown>(token, 'PUT', `/cards/${cardId}`, { idList: listId, pos: 'bottom' })
}

// Trello REST client. Runs only in the worker, so the token never reaches the panel after connect.
import type { Board, BoardView, Card, CardDetail, Place } from './protocol'

/** Public by design: a Trello API key identifies the app and grants no access without a token.
 *  https://developer.atlassian.com/cloud/trello/guides/rest-api/authorization */
export const API_KEY = '7e91bd3640b1c0d23a950e5f7923b531'
const BASE = 'https://api.trello.com/1'
const TIMEOUT_MS = 20_000
/** Keeps a board under Orca's 1 MiB / 10,000 object answer limit. */
export const MAX_CARDS = 1000
/** Bytes for one part of an answer, so the parts together stay under 1 MiB. */
const BOARD_BYTES = 800_000
const CARD_PART_BYTES = 200_000
const NAMES_BYTES = 50_000
const MAX_ITEMS = 2000
const MAX_COMMENTS = 30
const MAX_COMMENT_TEXT = 4000
const MAX_NAME = 500
const MAX_LABEL = 100

type Fetch = (url: string, init: RequestInit) => Promise<Response>
/** Tests replace `fetch` here. */
export const deps: { fetch: Fetch } = { fetch: (url, init) => fetch(url, init) }

export function fail(code: string, message: string, retryAfterMs?: number): Error {
  return Object.assign(new Error(message), {
    code,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs })
  })
}

const cut = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length)}…` : text

/** The leading items that fit in `bytes` of JSON. */
function fit<T>(items: T[], bytes: number): T[] {
  const encoder = new TextEncoder()
  let used = 0
  const end = items.findIndex((item) => {
    used += encoder.encode(JSON.stringify(item)).length + 1
    return used > bytes
  })
  return end < 0 ? items : items.slice(0, end)
}

export function isWebLink(url: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol)
  } catch {
    return false
  }
}

/** What a value in a web address is called when it opens something by itself. */
const KEY_NAME = /token|secret|passw|pwd|key$|auth(?!ors?$)|sig$|signature|session|credential/i
/** Longer than any number or word a link needs, and shorter than a key. */
const LONG = 24
/** Places on a page that code hosts name themselves. */
const ANCHOR = /^((issuecomment-|discussion_r|pullrequestreview-|note_)\d+|diff-[0-9a-f]+([LR]\d+)?)$/

/** A web address that can go on a card for all to see: without a password, and with only short, harmless
 *  parts after its path. A path can hold a key too, which nothing can tell, so the person still sees the
 *  link before it is posted. */
export function shareable(url: string): string | null {
  if (!isWebLink(url)) {
    return null
  }
  const { username, password, href, search, hash } = new URL(url)
  let secret = false
  for (const part of [search, hash].flatMap((text) => text.slice(1).split('&'))) {
    // Its length as written, and its name as read, since either can be written in another way.
    secret ||= part.length >= LONG && !ANCHOR.test(part)
    new URLSearchParams(part).forEach((_value, name) => {
      secret ||= KEY_NAME.test(name)
    })
  }
  return username || password || secret ? null : href
}

const ID = /^[0-9a-f]{24}$/i

export function requireId(value: unknown, what: string): string {
  if (typeof value !== 'string' || !ID.test(value)) {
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

/** Trello may have done what was asked, although no proper answer came. */
const unsure = (error: Error) => Object.assign(error, { unsure: true })
/** For requests that change something: says to look first, so nothing is done twice. */
const lookFirst = (message: string) => (error: { unsure?: boolean }) => {
  throw error.unsure ? fail('unavailable', message) : error
}

async function call<T>(token: string, method: string, path: string, body?: object): Promise<T> {
  let response: Response
  try {
    response = await deps.fetch(`${BASE}${path}`, {
      method,
      // In a header, not the query string, so the token stays out of URLs. Only `revoke` cannot avoid it.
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
    throw unsure(fail('unavailable', 'Could not reach Trello. Check your connection and try again.'))
  }
  if (response.ok) {
    try {
      return (await response.json()) as T
    } catch (error) {
      // The connection can drop, or something in between can answer with a page of its own.
      throw unsure(
        error instanceof SyntaxError
          ? fail('action_failed', 'Trello answered with an error.')
          : fail('unavailable', 'Could not reach Trello. Check your connection and try again.')
      )
    }
  }
  const detail = (await response.text().catch(() => '')).toLowerCase()
  const tokenGone = /(invalid|expired) (app )?token/.test(detail)
  if (tokenGone || detail.includes('invalid key')) {
    throw Object.assign(
      fail('consent_required', 'Trello no longer accepts this connection. Connect again.'),
      { tokenGone }
    )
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
  const error = fail('action_failed', `Trello answered with an error.\nHTTP ${response.status}`)
  throw response.status >= 500 ? unsure(error) : error
}

type RawCard = {
  id: string
  idShort: number
  name: string
  idBoard?: string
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

const labelNames = (raw: RawCard) =>
  (raw.labels ?? []).map((label) => label.name || label.color || '').filter(Boolean)

function toCard(raw: RawCard, memberId: string): Card {
  return {
    id: raw.id,
    number: raw.idShort,
    name: cut(raw.name, MAX_NAME),
    listId: raw.idList,
    due: raw.due,
    dueComplete: raw.dueComplete === true,
    // Kept apart, so a label whose name holds a comma stays one label. Any one fits by itself.
    labels: fit(labelNames(raw).map((label) => cut(label, MAX_LABEL)), 900),
    mine: (raw.idMembers ?? []).includes(memberId)
  }
}

export type CardText = Omit<
  CardDetail,
  'workspaceId' | 'agentPending' | 'startUnsure' | 'prompt' | 'promptCut' | 'review'
>

const noAnswer = () => unsure(fail('action_failed', 'Trello answered with an error.'))

/** Whatever Trello makes has an id, so an answer without one does not show that it was made. */
function toId(raw: { id?: unknown } | null): { id: string } {
  if (typeof raw?.id !== 'string' || !raw.id) {
    throw noAnswer()
  }
  return { id: raw.id }
}

/** Undoing a move depends on both parts, so an answer without them is no answer. */
function toPlace(raw: { idList?: unknown; pos?: unknown } | null): Place {
  if (typeof raw?.idList !== 'string' || !ID.test(raw.idList) || typeof raw.pos !== 'number') {
    throw noAnswer()
  }
  return { listId: raw.idList, pos: raw.pos }
}

/** How long a token lasts: the longest Trello offers short of `never`. */
export const TOKEN_DAYS = 30

export const trello = {
  me: (token: string) =>
    call<{ id?: unknown; fullName?: unknown } | null>(
      token,
      'GET',
      '/members/me?fields=fullName'
    ).then((raw) => {
      // Checked before it replaces a connection that works.
      if (typeof raw?.id !== 'string' || !ID.test(raw.id) || typeof raw.fullName !== 'string') {
        throw noAnswer()
      }
      return { id: raw.id, name: raw.fullName }
    }),
  /** Whether Trello confirmed the token no longer works. */
  revoke: (token: string) =>
    call<unknown>(token, 'DELETE', `/tokens/${token}`).then(
      () => true,
      (error: { tokenGone?: boolean }) => error.tokenGone === true
    ),
  async boards(token: string): Promise<Board[]> {
    const boards = await call<Board[]>(token, 'GET', '/members/me/boards?filter=open&fields=name')
    return fit(
      boards.map(({ id, name }) => ({ id, name })),
      BOARD_BYTES
    )
  },
  async board(token: string, memberId: string, boardId: string): Promise<BoardView> {
    const [lists, cards] = await Promise.all([
      call<{ id: string; name: string }[]>(
        token,
        'GET',
        `/boards/${boardId}/lists?filter=open&fields=name`
      ),
      call<RawCard[]>(token, 'GET', `/boards/${boardId}/cards?filter=visible&limit=${MAX_CARDS}&fields=${CARD_FIELDS}`)
    ])
    const shownLists = fit(
      lists.map(({ id, name }) => ({ id, name: cut(name, 300) })),
      CARD_PART_BYTES
    )
    const shown = fit(
      cards.slice(0, MAX_CARDS).map((card) => toCard(card, memberId)),
      BOARD_BYTES
    )
    return {
      lists: shownLists,
      cards: shown,
      // Trello sends at most one full page, so a full page may not be all of them.
      truncated: cards.length >= MAX_CARDS || shown.length < cards.length ||
        shownLists.length < lists.length
    }
  },
  async card(
    token: string,
    memberId: string,
    cardId: string
  ): Promise<CardText> {
    const raw = await call<RawDetail>(
      token,
      'GET',
      `/cards/${cardId}?fields=${CARD_FIELDS},idBoard,desc,shortUrl&members=true&member_fields=fullName&checklists=all&attachments=true&attachment_fields=name,url,bytes&actions=commentCard&actions_limit=${MAX_COMMENTS + 1}`
    )
    // Any text cut short here makes the card say so.
    let shortened = raw.name.length > MAX_NAME ||
      labelNames(raw).some((label) => label.length > MAX_LABEL)
    const clip = (text: string, length: number) => {
      shortened ||= text.length > length
      return cut(text, length)
    }
    const allComments = raw.actions ?? []
    const comments = fit(
      allComments.slice(0, MAX_COMMENTS).map((action) => ({
        author: action.memberCreator?.fullName ?? '',
        at: Date.parse(action.date),
        text: clip(action.data.text ?? '', MAX_COMMENT_TEXT)
      })),
      CARD_PART_BYTES
    )
    const allItems = (raw.checklists ?? []).flatMap((list, at) =>
      (list.checkItems ?? []).map((item) => ({
        at,
        name: clip(item.name, 1000),
        done: item.state === 'complete'
      }))
    )
    const items = fit(allItems.slice(0, MAX_ITEMS), CARD_PART_BYTES)
    // Anyone on the board can attach a link, so only web addresses are offered to open.
    const links = (raw.attachments ?? []).filter((item) => isWebLink(item.url))
    const attachments = fit(
      links.map(({ name, url, bytes }) => ({ name: clip(name || url, 300), url, bytes })),
      CARD_PART_BYTES
    )
    const description = clip(raw.desc ?? '', 20_000)
    const checklists = (raw.checklists ?? []).slice(0, 200).map((list, at) => ({
      name: clip(list.name, 100),
      items: items.filter((item) => item.at === at).map(({ name, done }) => ({ name, done }))
    }))
    const allMembers = (raw.members ?? []).map((member) => member.fullName)
    const members = fit(allMembers, NAMES_BYTES)
    const base = toCard(raw, memberId)
    return {
      ...base,
      boardId: raw.idBoard ?? '',
      description,
      url: raw.shortUrl,
      members,
      attachments,
      comments,
      moreComments: comments.length < allComments.length,
      checklists,
      truncated: shortened || members.length < allMembers.length ||
        base.labels.length < labelNames(raw).length ||
        items.length < allItems.length || attachments.length < links.length ||
        (raw.checklists ?? []).length > 200
    }
  },
  create: (token: string, listId: string, name: string, desc: string) =>
    call<object>(token, 'POST', '/cards', {
      idList: listId,
      name,
      desc,
      pos: 'bottom'
    }).then(toId).catch(
      lookFirst('No answer from Trello. Refresh to see if the card was added before you try again.')
    ),
  comment: (token: string, cardId: string, text: string) =>
    call<object>(
      token,
      'POST',
      `/cards/${cardId}/actions/comments?${new URLSearchParams({ text })}`
    ).then(toId).catch(
      lookFirst("No answer from Trello. Refresh, then look at the card's comments before you try again.")
    ),
  boardOf: (token: string, cardId: string): Promise<string | undefined> =>
    call<{ idBoard?: string } | null>(token, 'GET', `/cards/${cardId}?fields=idBoard`).then(
      (raw) => raw?.idBoard
    ),
  place: (token: string, cardId: string): Promise<Place> =>
    call<object>(token, 'GET', `/cards/${cardId}?fields=idList,pos`).then(toPlace),
  /** Answers where the card is now. */
  move: (token: string, cardId: string, listId: string, pos: number | 'bottom'): Promise<Place> =>
    call<object>(token, 'PUT', `/cards/${cardId}`, { idList: listId, pos }).then((raw) => {
      const place = toPlace(raw)
      // Its place within the list is Trello's to adjust.
      if (place.listId !== listId) {
        throw noAnswer()
      }
      return place
    }).catch(
      lookFirst('No answer from Trello. Refresh to see if the card was moved before you try again.')
    )
}

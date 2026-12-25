// The panel <-> worker contract, declared once: both sides type-check against it.
export type Board = { id: string; name: string }
export type Card = {
  id: string
  number: number
  name: string
  listId: string
  due: string | null
  dueComplete: boolean
  labels: string[]
  mine: boolean
}
export type BoardList = { id: string; name: string }
export type BoardView = {
  lists: BoardList[]
  cards: Card[]
  /** True when the board has more cards than the panel shows. */
  truncated: boolean
}
export type CardDetail = Card & {
  description: string
  url: string
  members: string[]
  checklists: { name: string; items: { name: string; done: boolean }[] }[]
  attachments: { name: string; url: string; bytes: number | null }[]
  /** Newest first. */
  comments: { author: string; at: number; text: string }[]
  /** True when Trello has older comments than these. */
  moreComments: boolean
  /** True when the description, members, labels, checklist items or attachments were cut for size. */
  truncated: boolean
  /** True when the workspace exists but its agent has not started. */
  agentPending: boolean
  /** What an agent would get; `card.start` refuses if the card has changed since. */
  prompt: string
  /** The card is longer than what the agent gets of it. */
  promptCut: boolean
  /** The workspace started from this card, while it still exists. */
  workspaceId: string | null
  /** The pull or merge request Orca has linked to that workspace. */
  review: string | null
}
/** `preferred` marks the default agent chosen in Orca's settings. */
export type AgentChoice = { id: string; name: string; preferred: boolean }
export type Place = { listId: string; pos: number }
/** A move that can be taken back: where the card was, and where it went. */
export type Move = { cardId: string; from: Place; to: Place }
export type Project = { id: string; hostId: string | null; name: string }

declare module 'orca' {
  interface PluginRequests {
    /** `endsAt` is the latest day the token can end; null for one from 0.1.0, which never ends. */
    'session.get': {
      output: { connected: boolean; name: string | null; canStoreToken: boolean; endsAt: number | null }
    }
    'session.connect': { input: { token: string }; output: { name: string; endsAt: number | null } }
    /** `revoked` is false when Trello could not be told; the local token is gone either way.
     *  `connectedAt` then helps to find it among the account's applications. */
    'session.disconnect': { output: { revoked: boolean; connectedAt: number | null } }
    'boards.list': { output: Board[] }
    'board.get': { input: { boardId: string }; output: BoardView }
    'card.get': { input: { cardId: string }; output: CardDetail }
    /** To the bottom of the list. Null when the card was in that list already; it then stays put. */
    'card.move': { input: { cardId: string; listId: string }; output: Move | null }
    /** Puts the card back; `conflict` when it is no longer where the move put it. */
    'card.moveBack': { input: Move; output: { ok: true } }
    'card.create': {
      input: { listId: string; name: string; description: string }
      output: { cardId: string }
    }
    /** `truncated` when Orca has more projects than it listed. */
    'projects.list': { output: { projects: Project[]; truncated: boolean } }
    /** The agents Orca can start on this computer; none when it cannot tell. `untried` is this Orca's
     *  version when chats were not tried on it (empty when unknown): agents then open in a terminal. */
    'agents.installed': { output: { agents: AgentChoice[]; untried: string | null } }
    'card.start': {
      /** `workspaceId` is the one on screen that still waits for its agent; null to make a new one. */
      input: { cardId: string; workspaceId: string | null; projectId: string; hostId: string | null; agent: string; baseBranch?: string; prompt: string; surface: 'chat' | 'terminal'; comment: boolean }
      /** `conflict` when the card changed after `prompt` was read, or has another workspace by now. */
      /** `surface` is where the agent really started; null when it already had. */
      output: {
        workspaceId: string
        existing: boolean
        surface: 'chat' | 'terminal' | null
        /** False when the agent runs but may not have got the card text. */
        promptSent: boolean
        /** Whether the comment that was asked for is on the card; null when none was, or nothing started. */
        commented: boolean | null
      }
    }
    /** Comments that the work is ready, with the branch and `link`, then moves the card to `listId`. */
    'card.report': {
      input: { cardId: string; workspaceId: string | null; link: string; listId: string | null }
      /** `notMoved` says why the card may not have moved. The comment is on it all the same. */
      output: { move: Move | null; notMoved: string | null }
    }
    /** Forgets the card's workspace; the workspace itself stays. `conflict` when it has another by now. */
    'card.unlink': { input: { cardId: string; workspaceId: string }; output: { ok: true } }
    'workspace.open': { input: { workspaceId: string }; output: { ok: true } }
  }
}

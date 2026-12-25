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
  /** The workspace started from this card, while it still exists. */
  workspaceId: string | null
  /** The pull or merge request Orca has linked to that workspace. */
  review: string | null
}
/** `preferred` marks the default agent chosen in Orca's settings. */
export type AgentChoice = { id: string; name: string; preferred: boolean }
/** A move that can be taken back: where the card was, and the list it went to. */
export type Move = { cardId: string; from: { listId: string; pos: number }; to: string }
export type Project = { id: string; hostId: string | null; name: string }

declare module 'orca' {
  interface PluginRequests {
    /** `endsAt` is null for a token that never ends, or when Trello did not say. */
    'session.get': {
      output: { connected: boolean; name: string | null; canStoreToken: boolean; endsAt: number | null }
    }
    'session.connect': { input: { token: string }; output: { name: string; endsAt: number | null } }
    /** `revoked` is false when Trello could not be told; the local token is gone either way.
     *  `madeAt` then helps to find it among the account's applications. */
    'session.disconnect': { output: { revoked: boolean; madeAt: number | null } }
    'boards.list': { output: Board[] }
    'board.get': { input: { boardId: string }; output: BoardView }
    'card.get': { input: { cardId: string }; output: CardDetail }
    /** To the bottom of the list. */
    'card.move': { input: { cardId: string; listId: string }; output: Move }
    /** Puts the card back; `conflict` when it is no longer in the list it was moved to. */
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
      input: { cardId: string; projectId: string; hostId: string | null; agent: string; baseBranch?: string; prompt: string; surface: 'chat' | 'terminal'; comment: boolean }
      /** `conflict` when the card changed after `prompt` was read. */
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
      input: { cardId: string; link: string; listId: string | null }
      output: { move: Move | null }
    }
    /** Forgets the card's workspace; the workspace itself stays. */
    'card.unlink': { input: { cardId: string }; output: { ok: true } }
    'workspace.open': { input: { workspaceId: string }; output: { ok: true } }
  }
}

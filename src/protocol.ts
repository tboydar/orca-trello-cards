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
  boardId: string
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
  /** Set when an earlier start may have made a workspace that this card does not know of: which one. */
  startUnsure: number | null
  /** What an agent would get; `card.start` refuses if the card has changed since. */
  prompt: string
  /** The card is longer than what the agent gets of it. */
  promptCut: boolean
  /** The workspace started from this card, while it still exists. */
  workspaceId: string | null
  /** The host that workspace is on. */
  workspaceHostId: string | null
  /** The pull or merge request Orca has linked to that workspace. */
  review: string | null
}
/** `preferred` marks the default agent chosen in Orca's settings. */
export type AgentChoice = { id: string; name: string; preferred: boolean }
export type Place = { listId: string; pos: number }
/** A move that can be taken back: where the card was, and where it went. */
export type Move = { cardId: string; from: Place; to: Place }
export type Project = { id: string; hostId: string | null; name: string }
/** A damaged connection removed from this computer that Trello did not confirm revoking.
 *  `connectedAt` is when it was made, when the record still says. */
export type Cleanup = { connectedAt: number | null }

/** The account the panel shows. Nothing is read or written as another one: `conflict` when it has
 *  changed. */
export type Shown = { memberId: string | null }

declare module 'orca' {
  interface PluginRequests {
    /** `endsAt` is the latest day the token can end; null for one from 0.1.0, which never ends.
     *  `cleanup` is set while an earlier, damaged connection could not be revoked at Trello. */
    'session.get': {
      output: { connected: boolean; memberId: string | null; name: string | null; canStoreToken: boolean; endsAt: number | null; cleanup: Cleanup | null }
    }
    /** Closes the note about a damaged connection that could not be revoked. */
    'session.dismissCleanup': { output: { ok: true } }
    'session.connect': {
      input: { token: string }
      /** `oldLeft` when the connection this one replaces could not be revoked. */
      output: { memberId: string; name: string; endsAt: number | null; oldLeft: boolean }
    }
    /** `revoked` is false when Trello could not be told; the local token is gone either way.
     *  `connectedAt` then helps to find it among the account's applications. `conflict` when another
     *  account than `memberId` is connected by now. */
    'session.disconnect': { input: Shown; output: { revoked: boolean; connectedAt: number | null } }
    'boards.list': { input: Shown; output: Board[] }
    'board.get': { input: Shown & { boardId: string }; output: BoardView }
    'card.get': { input: Shown & { cardId: string }; output: CardDetail }
    /** To the bottom of the list. Null when the card was in that list already; it then stays put. */
    'card.move': { input: Shown & { cardId: string; listId: string }; output: Move | null }
    /** Puts the card back; `conflict` when it is neither back already nor where the move put it. */
    'card.moveBack': { input: Shown & Move; output: { ok: true } }
    'card.create': {
      input: Shown & { listId: string; name: string; description: string }
      output: { cardId: string }
    }
    /** `truncated` when Orca has more projects than it listed. */
    'projects.list': { output: { projects: Project[]; truncated: boolean } }
    /** The agents Orca can start on this computer; none when it cannot tell. `untried` is this Orca's
     *  version when chats were not tried on it (empty when unknown): agents then open in a terminal. */
    'agents.installed': { output: { agents: AgentChoice[]; untried: string | null } }
    'card.start': {
      /** `workspaceId` is the one on screen that still waits for its agent; null to make a new one.
       *  `looked`: the `startUnsure` for which the person has checked in Orca that no agent is at work.
       *  It counts for that start alone. */
      input: Shown & { cardId: string; boardId: string; looked: number | null; workspaceId: string | null; projectId: string; hostId: string | null; agent: string; baseBranch?: string; prompt: string; surface: 'chat' | 'terminal'; comment: boolean }
      /** `conflict` when the card changed after `prompt` was read, or has another workspace or board by now,
       *  or when an earlier start is unsure and nobody `looked`. */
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
    /** Comments that the work is ready, with the branch and `link`, then moves the card to `listId`.
     *  `conflict` when the card is no longer on `boardId`, where other people would read it, or while
     *  another report on it is being sent. */
    'card.report': {
      input: Shown & { cardId: string; boardId: string; workspaceId: string | null; link: string; listId: string | null }
      /** `notMoved` says why the card may not have moved. The comment is on it all the same. */
      output: { move: Move | null; notMoved: string | null }
    }
    /** Forgets the card's workspace; the workspace itself stays. `conflict` when it has another by now. */
    'card.unlink': { input: { cardId: string; workspaceId: string }; output: { ok: true } }
    'workspace.open': { input: { workspaceId: string }; output: { ok: true } }
  }
}

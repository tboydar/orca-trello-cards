import { assert, hostError, mockHost, mount, test } from 'orca/testing'
import { agents, boards, detail, ids, projects, token, view } from './fixtures'
import * as panel from './panel'

const base = {
  'session.get': { connected: true, memberId: ids.me, name: 'Sam Lee', canStoreToken: true, endsAt: null, cleanup: null },
  'boards.list': boards,
  'board.get': view,
  'card.get': detail,
  'projects.list': { projects, truncated: false },
  'agents.installed': { agents, untried: null }
}

const moved = { cardId: ids.card, from: { listId: ids.todo, pos: 16384 }, to: { listId: ids.doing, pos: 65536 } }

test('connects with a pasted token and shows the board', async () => {
  const host = mockHost({
    results: { 'shell.openExternal': { opened: true } },
    requests: {
      ...base,
      'session.get': { connected: false, memberId: null, name: null, canStoreToken: true, endsAt: null, cleanup: null },
      'session.connect': { memberId: ids.me, name: 'Sam Lee', endsAt: null, oldLeft: true }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'Button', text: 'Open Trello' })
  const { url } = host.callsOf('shell.openExternal')[0] as { url: string }
  assert.match(url, /^https:\/\/trello\.com\/1\/authorize\?key=[0-9a-f]{32}&/)
  assert.equal(new URL(url).searchParams.get('expiration'), '30days')
  assert.equal(new URL(url).searchParams.get('scope'), 'read,write')
  await shown.type({ label: 'Trello token' }, token)
  await shown.press({ type: 'Button', text: 'Connect' })
  assert.ok(shown.find({ type: 'ListItem', label: 'Fix login redirect' }))
  assert.ok(shown.find({ type: 'Callout', text: /An earlier connection was replaced/ }))
  assert.deepEqual(shown.errors, [])
  assert.deepEqual(shown.refusals, [])
  assert.ok(!JSON.stringify(shown.persisted).includes(token))
  await shown.unmount()
})

test('filters cards by text and by member', async () => {
  const shown = await mount(panel, { host: mockHost({ requests: base }) })
  assert.equal(shown.findAll({ type: 'ListItem' }).length, 2)
  await shown.type({ label: 'Search cards' }, '首頁')
  assert.deepEqual(shown.findAll({ type: 'ListItem' }).map((item) => item.label), ['更新首頁文案'])
  await shown.toggle({ label: 'Only my cards' })
  assert.equal(shown.findAll({ type: 'ListItem' }).length, 0)
  await shown.unmount()
})

test('searches cards by label', async () => {
  const shown = await mount(panel, { host: mockHost({ requests: base }) })
  await shown.type({ label: 'Search cards' }, 'bug')
  assert.deepEqual(shown.findAll({ type: 'ListItem' }).map((item) => item.label), ['Fix login redirect'])
  await shown.unmount()
})

test('moves a card and starts an agent', async () => {
  const sent: unknown[] = []
  const host = mockHost({
    requests: {
      ...base,
      'card.move': (input) => (sent.push(input), moved),
      'card.start': (input) => (sent.push(input), { workspaceId: 'w1', existing: false, surface: 'chat', promptSent: true, commented: null })
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.select({ label: 'List' }, ids.doing)
  await shown.type({ label: 'Start from branch' }, 'dev')
  await shown.press({ type: 'Button', text: 'Start agent' })
  assert.deepEqual(sent, [
    { memberId: ids.me, cardId: ids.card, listId: ids.doing },
    { surface: 'chat', prompt: 'Work on this Trello card', memberId: ids.me, cardId: ids.card, boardId: ids.board, looked: null, workspaceId: null, projectId: 'p1', hostId: 'local', agent: 'claude', baseBranch: 'dev', comment: false }
  ])
  assert.ok(shown.find({ type: 'Button', text: 'Open workspace' }))
  assert.deepEqual(shown.errors, [])
  await shown.unmount()
})

test('notes a start on the card only when asked, for that card alone', async () => {
  const asked: boolean[] = []
  const host = mockHost({
    requests: {
      ...base,
      'card.start': ({ comment }) => {
        asked.push(comment)
        return { workspaceId: 'w1', existing: false, surface: 'chat', promptSent: true, commented: false }
      }
    }
  })
  const shown = await mount(panel, { host })
  const box = { label: 'Comment on the card when the agent starts' }
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  assert.equal(shown.find(box)?.props.checked, false)
  await shown.toggle(box)
  await shown.press({ type: 'Button', text: 'Back to board' })
  await shown.press({ type: 'ListItem', label: '更新首頁文案' })
  assert.equal(shown.find(box)?.props.checked, false)
  await shown.toggle(box)
  await shown.press({ type: 'Button', text: 'Start agent' })
  assert.deepEqual(asked, [true])
  // The agent runs all the same, and the panel says both.
  assert.ok(shown.find({ type: 'Callout', text: /Agent started in a chat[^]*comment may be missing/ }))
  assert.ok(shown.find({ type: 'Button', text: 'Open workspace' }))
  await shown.unmount()
})

test('shows the comment about a start right away', async () => {
  let started = false
  const noted = { author: 'Sam Lee', at: Date.now(), text: 'An agent started on this card.' }
  const host = mockHost({
    requests: {
      ...base,
      // Orca does not list the workspace yet, so the card alone would read as an unsure start.
      'card.get': () => (started ? { ...detail, startUnsure: 1, comments: [noted, ...detail.comments] } : detail),
      'card.start': () => {
        started = true
        return { workspaceId: 'w1', existing: false, surface: 'chat', promptSent: true, commented: true }
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.toggle({ label: 'Comment on the card when the agent starts' })
  await shown.press({ type: 'Button', text: 'Start agent' })
  assert.ok(shown.find({ type: 'Callout', text: 'Agent started in a chat.' }))
  assert.ok(shown.find({ type: 'Button', text: 'Open workspace' }))
  assert.equal(shown.find({ type: 'Button', text: 'Start agent' }), null)
  assert.equal(shown.find({ text: /An earlier start/ }), null)
  await shown.select({ type: 'Tabs' }, 'comments')
  assert.ok(shown.find({ text: /An agent started on this card/ }))
  await shown.unmount()
})

test('reports the work with the link Orca knows, moves the card, and can undo that move', async () => {
  const sent: unknown[] = []
  const review = 'https://github.com/a/b/pull/7'
  const host = mockHost({
    requests: {
      ...base,
      'card.get': () => ({ ...detail, workspaceId: 'w1', review, ...(sent.length ? { listId: ids.doing } : {}) }),
      'card.report': (input) => (sent.push(input), { move: moved, notMoved: null }),
      'card.moveBack': (input) => (sent.push(input), { ok: true as const })
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.toggle({ type: 'Collapsible', label: 'Report the work to Trello' })
  assert.equal(shown.valueOf({ label: 'Pull request link' }), review)
  await shown.select({ label: 'Then move the card to' }, ids.doing)
  assert.deepEqual(sent, [])
  await shown.press({ type: 'Button', text: 'Add comment' })
  assert.deepEqual(sent, [{ memberId: ids.me, cardId: ids.card, boardId: ids.board, workspaceId: 'w1', link: review, listId: ids.doing }])
  assert.ok(shown.find({ type: 'Callout', text: 'Comment added.' }))
  assert.equal(shown.find({ label: 'List' })?.props.value, ids.doing)
  await shown.press({ type: 'Button', text: 'Undo move' })
  assert.deepEqual(sent.at(-1), { memberId: ids.me, ...moved })
  assert.equal(shown.find({ label: 'List' })?.props.value, ids.todo)
  assert.deepEqual(shown.errors, [])
  await shown.unmount()
})

test('a move stays undoable until another one is made', async () => {
  let fails = false
  let gone = false
  let lists = view.lists
  const sent: unknown[] = []
  const host = mockHost({
    requests: {
      ...base,
      'board.get': () => ({ ...view, lists }),
      'card.get': () => {
        if (gone) throw hostError('action_failed', 'Trello could not find that. It may have been deleted.')
        return { ...detail, workspaceId: 'w1' }
      },
      'card.move': () => {
        if (fails) throw hostError('rate_limited', 'No.')
        return moved
      },
      'card.report': { move: null, notMoved: null },
      'card.moveBack': (input) => (sent.push(input), { ok: true as const })
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.select({ label: 'List' }, ids.doing)
  await shown.toggle({ type: 'Collapsible', label: 'Report the work to Trello' })
  await shown.press({ type: 'Button', text: 'Add comment' })
  assert.ok(shown.find({ type: 'Button', text: 'Undo move' }))
  assert.ok(shown.find({ text: /^Moved to the bottom of “/ }))
  // Another card that does not open changes nothing.
  await shown.press({ type: 'Button', text: 'Back to board' })
  gone = true
  await shown.press({ type: 'ListItem', label: view.cards[1]!.name })
  gone = false
  assert.ok(shown.find({ type: 'Button', text: 'Undo move' }))
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  // The list can be gone since.
  lists = []
  await shown.press({ type: 'IconButton', label: 'Refresh' })
  assert.ok(shown.find({ type: 'Button', text: 'Undo move' }))
  assert.ok(shown.find({ text: 'Card moved.' }))
  lists = view.lists
  await shown.press({ type: 'IconButton', label: 'Refresh' })
  fails = true
  await shown.select({ label: 'List' }, ids.doing)
  await shown.press({ type: 'Button', text: 'Undo move' })
  assert.deepEqual(sent, [{ memberId: ids.me, ...moved }])
  await shown.unmount()
})

test('a report whose move failed says so, and does not offer the same move again', async () => {
  const host = mockHost({
    requests: {
      ...base,
      'card.get': { ...detail, workspaceId: 'w1' },
      'card.report': {
        move: null,
        notMoved: 'Trello answered with an error.\nHTTP 500'
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.toggle({ type: 'Collapsible', label: 'Report the work to Trello' })
  await shown.select({ label: 'Then move the card to' }, ids.doing)
  await shown.press({ type: 'Button', text: 'Add comment' })
  const said = shown.find({ type: 'Callout', text: /comment was added, but the card may not have moved[^]*HTTP 500/ })
  assert.equal(said?.props.tone, 'warning')
  assert.equal(shown.find({ label: 'Then move the card to' })?.props.value, 'stay')
  assert.equal(shown.find({ type: 'Button', text: 'Undo move' }), null)
  await shown.unmount()
})

test('a report whose answer was lost shows the comments, and offers only what still holds', async () => {
  let review = 'https://github.com/a/b/pull/7'
  let comments = detail.comments
  let lists = view.lists
  const host = mockHost({
    requests: {
      ...base,
      'board.get': () => ({ ...view, lists }),
      'card.get': () => ({ ...detail, workspaceId: 'w1', review, comments }),
      'card.report': () => {
        comments = [{ author: 'Sam Lee', at: Date.now(), text: 'ready for review' }, ...comments]
        throw hostError('unavailable', "No answer from Trello. Look at the card's comments before you try again.")
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.toggle({ type: 'Collapsible', label: 'Report the work to Trello' })
  await shown.press({ type: 'Button', text: 'Add comment' })
  assert.ok(shown.find({ type: 'Callout', text: /Look at the card's comments/ }))
  assert.equal(shown.find({ type: 'Tabs' })?.props.value, 'comments')
  assert.ok(shown.find({ type: 'Tab', label: `Comments ${comments.length}` }))

  // Untouched, the link follows Orca. Emptied, it stays empty. A list that is gone is not chosen.
  await shown.select({ label: 'Then move the card to' }, ids.doing)
  review = 'https://github.com/a/b/pull/8'
  lists = view.lists.filter((list) => list.id !== ids.doing)
  await shown.press({ type: 'IconButton', label: 'Refresh' })
  assert.equal(shown.valueOf({ label: 'Pull request link' }), review)
  assert.equal(shown.find({ label: 'Then move the card to' })?.props.value, 'stay')
  await shown.type({ label: 'Pull request link' }, '', { replace: true })
  await shown.press({ type: 'IconButton', label: 'Refresh' })
  assert.equal(shown.valueOf({ label: 'Pull request link' }), '')
  for (review of ['', 'https://github.com/a/b/pull/9']) {
    await shown.press({ type: 'IconButton', label: 'Refresh' })
    assert.equal(shown.valueOf({ label: 'Pull request link' }), '')
  }
  await shown.unmount()
})

test('warns beside the start when the agent gets only a part of the card', async () => {
  for (const promptCut of [true, false]) {
    const shown = await mount(panel, { host: mockHost({ requests: { ...base, 'card.get': { ...detail, promptCut } } }) })
    await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
    assert.equal(shown.find({ text: /agent gets only its first part/ }) !== null, promptCut)
    await shown.unmount()
  }
})

test('a report never carries the link of another workspace or card', async () => {
  const review = 'https://github.com/a/b/pull/7'
  let linked: string | null = 'w1'
  let late: (() => void) | undefined
  let slow = false
  const host = mockHost({
    requests: {
      ...base,
      'projects.list': () => {
        if (slow) throw hostError('unavailable', 'No.')
        return base['projects.list']
      },
      'card.get': ({ cardId }) => {
        const mine = cardId === ids.card
        const answer = { ...detail, id: cardId, workspaceId: mine ? linked : 'w5', review: linked === 'w1' && mine ? review : null }
        return slow && mine ? new Promise((done) => (late = () => done(answer))) : answer
      },
      'card.unlink': { ok: true },
      'card.start': () => ((linked = 'w2'), { workspaceId: 'w2', existing: false, surface: 'chat', promptSent: true, commented: null })
    }
  })
  const shown = await mount(panel, { host })
  const link = async () => {
    if (!shown.find({ label: 'Pull request link' })) {
      await shown.toggle({ type: 'Collapsible', label: 'Report the work to Trello' })
    }
    return shown.valueOf({ label: 'Pull request link' })
  }
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  assert.equal(await link(), review)
  await shown.press({ type: 'Button', text: 'Unlink workspace' })
  await shown.press({ type: 'Button', text: 'Start agent' })
  assert.equal(await link(), '')

  // What was typed outlives a refresh, but not the workspace it was about.
  await shown.type({ label: 'Pull request link' }, 'https://example.com/2')
  await shown.press({ type: 'IconButton', label: 'Refresh' })
  assert.equal(await link(), 'https://example.com/2')
  linked = 'w1'
  await shown.press({ type: 'IconButton', label: 'Refresh' })
  assert.equal(await link(), review)

  // One half of a refresh fails while the card is still on its way: the panel waits for both.
  slow = true
  const refreshing = shown.press({ type: 'IconButton', label: 'Refresh' })
  while (!late) {
    await new Promise((done) => setTimeout(done, 1))
  }
  await new Promise((done) => setTimeout(done, 20))
  assert.equal(shown.find({ type: 'Button', text: 'Add comment' })?.props.disabled, true)
  late()
  await refreshing
  await shown.unmount()
})

test('a move can be undone, also from the board, and only once', async () => {
  const sent: unknown[] = []
  const host = mockHost({
    requests: { ...base, 'card.move': moved, 'card.moveBack': (input) => (sent.push(input), { ok: true as const }) }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.select({ label: 'List' }, ids.doing)
  assert.ok(shown.find({ text: 'Moved to the bottom of “Doing”.' }))
  await shown.press({ type: 'Button', text: 'Back to board' })
  // The board shows it last in its new list, as Trello does.
  assert.deepEqual(shown.findAll({ type: 'ListItem' }).map((item) => item.label), ['更新首頁文案', 'Fix login redirect'])
  await shown.press({ type: 'Button', text: 'Undo move' })
  assert.deepEqual(sent, [{ memberId: ids.me, ...moved }])
  assert.deepEqual(shown.findAll({ type: 'ListItem' }).map((item) => item.label), ['Fix login redirect', '更新首頁文案'])
  assert.equal(shown.find({ type: 'Button', text: 'Undo move' }), null)
  assert.deepEqual(shown.errors, [])
  await shown.unmount()
})

test('an undo that failed can be tried again, unless the card has moved on', async () => {
  for (const [code, stays] of [['unavailable', true], ['conflict', false]] as const) {
    const host = mockHost({
      requests: {
        ...base,
        'card.move': moved,
        'card.moveBack': () => {
          throw hostError(code, 'No.')
        }
      }
    })
    const shown = await mount(panel, { host })
    await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
    await shown.select({ label: 'List' }, ids.doing)
    await shown.press({ type: 'Button', text: 'Undo move' })
    // After a conflict the panel shows where the card is by now, which Trello says is "To do".
    assert.equal(shown.find({ label: 'List' })?.props.value, stays ? ids.doing : ids.todo)
    assert.equal(shown.find({ type: 'Button', text: 'Undo move' }) !== null, stays)
    await shown.unmount()
  }
})

test('offers the agents Orca has, and the usual ones when it cannot tell or the project is elsewhere', async () => {
  const usual = ['claude', 'codex', 'gemini', 'cursor', 'copilot', 'opencode']
  const grok = { id: 'grok', name: 'Grok', preferred: true }
  const away = [{ id: 'p2', hostId: 'ssh:box', name: 'api' }]
  for (const [found, where, offered, picked] of [
    [agents, projects, ['claude', 'grok'], 'claude'],
    // Without the last choice, Orca's own default is taken.
    [[{ ...grok, id: 'pi', preferred: false }, grok], projects, ['pi', 'grok'], 'grok'],
    [[], projects, usual, 'claude'],
    [[grok], away, ['grok', ...usual], 'claude']
  ] as const) {
    const sent: { agent: string }[] = []
    const host = mockHost({
      requests: {
        ...base,
        'agents.installed': { agents: [...found], untried: null },
        'projects.list': { projects: [...where], truncated: false },
        'card.start': (input) => (sent.push(input), { workspaceId: 'w1', existing: false, surface: 'chat', promptSent: true, commented: null })
      }
    })
    const shown = await mount(panel, { host })
    await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
    const { options, value } = shown.find({ type: 'Select', label: 'Agent' })!.props as {
      options: { value: string }[]
      value: string
    }
    assert.deepEqual(options.map((option) => option.value), offered)
    assert.equal(value, picked)
    await shown.press({ type: 'Button', text: 'Start agent' })
    assert.equal(sent[0]!.agent, picked)
    await shown.unmount()
  }
})

test('offers the agents of the host a workspace is on when its agent has to be started again', async () => {
  const grok = { id: 'grok', name: 'Grok', preferred: true }
  for (const [workspaceHostId, offered] of [['local', 1], ['ssh:box', 7]] as const) {
    const host = mockHost({
      requests: {
        ...base,
        'agents.installed': { agents: [grok], untried: null },
        // The project that shows is on this computer in both.
        'card.get': { ...detail, workspaceId: 'w1', workspaceHostId, agentPending: true }
      }
    })
    const shown = await mount(panel, { host })
    await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
    const { options } = shown.find({ type: 'Select', label: 'Agent' })!.props as { options: unknown[] }
    assert.equal(options.length, offered)
    await shown.unmount()
  }
})

test('says beforehand that a chat will not open on an Orca it was not tried on', async () => {
  for (const [untried, text] of [
    ['1.5.0', 'Chat has not been tried on Orca 1.5.0, so the agent will open in a terminal.'],
    ['', 'This Orca does not tell its version, so the agent will open in a terminal.']
  ] as const) {
    const host = mockHost({ requests: { ...base, 'agents.installed': { agents, untried } } })
    const shown = await mount(panel, { host })
    await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
    assert.ok(shown.find({ text }))
    await shown.select({ label: 'Open in' }, 'terminal')
    assert.equal(shown.find({ text }), null)
    await shown.unmount()
  }
})

test('opens the card even when Orca cannot list its agents', async () => {
  const host = mockHost({
    requests: {
      ...base,
      'agents.installed': () => {
        throw hostError('timeout', 'No answer.')
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  assert.ok(shown.find({ type: 'Button', text: 'Start agent' }))
  assert.equal(shown.find({ type: 'Callout' }), null)
  await shown.unmount()
})

test('adds a card to the chosen list', async () => {
  const sent: unknown[] = []
  const host = mockHost({
    requests: { ...base, 'card.create': (input) => (sent.push(input), { cardId: ids.other }) }
  })
  const shown = await mount(panel, { host })
  await shown.toggle({ type: 'Collapsible', label: 'New card' })
  await shown.select({ label: 'Add to list' }, ids.doing)
  await shown.type({ label: 'Title' }, '更新 README')
  await shown.press({ type: 'Button', text: 'Add card' })
  assert.deepEqual(sent, [{ memberId: ids.me, listId: ids.doing, name: '更新 README', description: '' }])
  assert.ok(shown.find({ type: 'Callout', text: 'Card added.' }))
  assert.equal(shown.valueOf({ label: 'Title' }), '')
  assert.deepEqual(shown.errors, [])
  await shown.unmount()
})

test('a failed move keeps the card where it was and says why', async () => {
  const host = mockHost({
    requests: {
      ...base,
      'card.move': () => {
        throw hostError('action_failed', 'Your Trello account is not allowed to do that.')
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.select({ label: 'List' }, ids.doing)
  assert.equal(shown.find({ label: 'List' })?.props.value, ids.todo)
  assert.ok(shown.find({ type: 'Callout', text: /not allowed/ }))
  await shown.unmount()
})

test('a rejected token returns to the connect screen', async () => {
  let connected = true
  const host = mockHost({
    requests: {
      ...base,
      'session.get': () => ({ connected, memberId: connected ? ids.me : null, name: 'Sam Lee', canStoreToken: true, endsAt: null, cleanup: null }),
      'boards.list': () => {
        connected = false
        throw hostError('consent_required', 'Trello no longer accepts this connection. Connect again.')
      }
    }
  })
  const shown = await mount(panel, { host })
  assert.ok(shown.find({ label: 'Trello token' }))
  assert.ok(shown.find({ type: 'Callout', text: /Connect again/ }))
  await shown.unmount()
})

test('a lost connection leaves nothing of the old account', async () => {
  let gone = false
  const host = mockHost({
    requests: {
      ...base,
      'session.get': () => ({ connected: !gone, memberId: ids.me, name: 'Sam Lee', canStoreToken: true, endsAt: null, cleanup: null }),
      'boards.list': () => {
        if (gone) throw hostError('consent_required', 'Trello no longer accepts this connection. Connect again.')
        return boards
      },
      'session.connect': { memberId: ids.me, name: 'Someone else', endsAt: null, oldLeft: false }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  gone = true
  await shown.press({ type: 'IconButton', label: 'Refresh' })
  gone = false
  await shown.type({ label: 'Trello token' }, token, { submit: true })
  assert.equal(shown.find({ type: 'Button', text: 'Back to board' }), null)
  assert.ok(shown.find({ type: 'ListItem', label: 'Fix login redirect' }))
  await shown.unmount()
})

test('a board that is gone never lends its cards to the next one', async () => {
  let list = boards
  const host = mockHost({
    requests: {
      ...base,
      'boards.list': () => list,
      'board.get': ({ boardId }) => {
        if (boardId !== ids.board) throw hostError('unavailable', 'Could not reach Trello.')
        return view
      }
    }
  })
  const shown = await mount(panel, { host })
  list = [{ id: ids.other, name: 'Next' }]
  await shown.press({ type: 'IconButton', label: 'Refresh' })
  assert.equal(shown.findAll({ type: 'ListItem' }).length, 0)
  await shown.unmount()
})

test('going back during a move stays back', async () => {
  let finish = () => {}
  const host = mockHost({
    requests: { ...base, 'card.move': () => new Promise((done) => (finish = () => done(moved))) }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  const moving = shown.select({ label: 'List' }, ids.doing)
  // Each act resolves once nothing is pending, so the move must finish before either does.
  const leaving = shown.press({ type: 'Button', text: 'Back to board' })
  await new Promise((done) => setTimeout(done, 20))
  finish()
  await Promise.all([moving, leaving])
  await shown.settled()
  assert.equal(shown.find({ type: 'Button', text: 'Back to board' }), null)
  await shown.unmount()
})

test('an agent that did not start can be retried in its workspace, without a project', async () => {
  let pending = false
  const host = mockHost({
    requests: {
      ...base,
      'card.get': () => ({ ...detail, workspaceId: pending ? 'w1' : null, agentPending: pending }),
      // The second start must work with no project to choose.
      'projects.list': () => ({ projects: pending ? [] : projects, truncated: false }),
      'card.start': () => {
        if (pending) return { workspaceId: 'w1', existing: false, surface: 'chat', promptSent: true, commented: null }
        pending = true
        throw hostError('action_failed', 'The workspace is ready, but the agent did not start.\nclaude: not found')
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.press({ type: 'Button', text: 'Start agent' })
  assert.ok(shown.find({ text: /claude: not found/ }))
  assert.equal(shown.find({ type: 'Select', label: 'Project' }), null)
  assert.ok(shown.find({ type: 'Button', text: 'Unlink workspace' }))
  await shown.press({ type: 'Button', text: 'Start agent' })
  assert.equal(shown.find({ type: 'Button', text: 'Start agent' }), null)
  assert.ok(shown.find({ type: 'Button', text: 'Open workspace' }))
  await shown.unmount()
})

test('failing to load boards does not claim there are none', async () => {
  const host = mockHost({
    requests: {
      ...base,
      'boards.list': () => {
        throw hostError('unavailable', 'Could not reach Trello.')
      }
    }
  })
  const shown = await mount(panel, { host })
  assert.equal(shown.find({ type: 'EmptyState' }), null)
  assert.ok(shown.find({ type: 'IconButton', label: 'Refresh' }))
  await shown.unmount()
})

test('a refusal from Orca itself does not sign out of Trello', async () => {
  const host = mockHost({
    requests: {
      ...base,
      'card.start': () => {
        throw hostError('consent_required', 'Orca needs approval.')
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.press({ type: 'Button', text: 'Start agent' })
  assert.ok(shown.find({ text: 'Orca needs approval.' }))
  assert.ok(shown.find({ type: 'Button', text: 'Back to board' }))
  await shown.unmount()
})

test('tries again with the agent that was tried first, though another list is shown then', async () => {
  const sent: string[] = []
  const host = mockHost({
    requests: {
      ...base,
      'agents.installed': { agents: [{ id: 'grok', name: 'Grok', preferred: true }], untried: null },
      'card.get': () => ({ ...detail, workspaceId: sent.length ? 'w1' : null, agentPending: sent.length > 0 }),
      'card.start': ({ agent }) => {
        sent.push(agent)
        throw hostError('action_failed', 'The workspace is ready, but the agent did not start.')
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.press({ type: 'Button', text: 'Start agent' })
  await shown.press({ type: 'Button', text: 'Start agent' })
  assert.deepEqual(sent, ['grok', 'grok'])
  await shown.unmount()
})

test('a start uses what the form says when Orca did not tell its version', async () => {
  const sent: string[] = []
  const host = mockHost({
    requests: {
      ...base,
      'agents.installed': () => {
        throw hostError('timeout', 'No answer.')
      },
      'card.start': ({ surface }) => {
        sent.push(surface)
        return { workspaceId: 'w1', existing: false, surface: 'terminal', promptSent: true, commented: null }
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  assert.ok(shown.find({ text: /does not tell its version, so the agent will open in a terminal/ }))
  await shown.press({ type: 'Button', text: 'Start agent' })
  assert.deepEqual(sent, ['terminal'])
  await shown.unmount()
})

test('opens no card with the choices of the one before', async () => {
  let fails = false
  const host = mockHost({
    requests: {
      ...base,
      'projects.list': () => {
        if (fails) throw hostError('unavailable', 'No projects now.')
        return base['projects.list']
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.press({ type: 'Button', text: 'Back to board' })
  fails = true
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  assert.equal(shown.find({ type: 'Button', text: 'Start agent' }), null)
  assert.ok(shown.find({ text: /No projects now/ }))
  await shown.unmount()
})

test('signs out when Trello ends the connection while a start or a report is noted', async () => {
  for (const what of ['Start agent', 'Add comment', 'cancelled']) {
    let gone = false
    const starts = what !== 'Add comment'
    const host = mockHost({
      requests: {
        ...base,
        'session.get': () => ({ connected: !gone, memberId: ids.me, name: 'Sam Lee', canStoreToken: true, endsAt: null, cleanup: null }),
        'card.get': () => {
          if (gone) throw hostError('consent_required', 'Trello no longer accepts this connection. Connect again.')
          return { ...detail, workspaceId: starts ? null : 'w1' }
        },
        'card.start': ({ comment }) => {
          gone = true
          assert.equal(comment, true)
          if (what === 'cancelled') throw hostError('cancelled', 'Trello was disconnected, so no agent was started.')
          return { workspaceId: 'w1', existing: false, surface: 'chat', promptSent: true, commented: false }
        },
        'card.report': ({ listId }) => {
          gone = true
          assert.equal(listId, ids.doing)
          return { move: null, notMoved: 'Trello no longer accepts this connection. Connect again.' }
        }
      }
    })
    const shown = await mount(panel, { host })
    await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
    if (starts) {
      await shown.toggle({ type: 'Checkbox', label: 'Comment on the card when the agent starts' })
    } else {
      await shown.toggle({ type: 'Collapsible', label: 'Report the work to Trello' })
      await shown.select({ label: 'Then move the card to' }, ids.doing)
    }
    await shown.press({ type: 'Button', text: starts ? 'Start agent' : what })
    assert.ok(shown.find({ label: 'Trello token' }), what)
    assert.equal(shown.find({ type: 'Button', text: 'Back to board' }), null)
    // What was done is still said.
    const said = what === 'cancelled' ? /no agent was started/ : /The comment (may be missing|was added)/
    assert.ok(shown.find({ type: 'Callout', text: said }), what)
    await shown.unmount()
  }
})

test('a card that was surely not added leaves the filters alone', async () => {
  let asked = 0
  const host = mockHost({
    requests: {
      ...base,
      'board.get': () => ((asked += 1), view),
      'card.create': () => {
        throw hostError('rate_limited', 'Trello is limiting requests. Try again in a few seconds.')
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.toggle({ type: 'Checkbox', label: 'Only my cards' })
  await shown.type({ label: 'Search cards' }, 'login')
  await shown.toggle({ type: 'Collapsible', label: 'New card' })
  await shown.type({ label: 'Title' }, 'Not added')
  await shown.press({ type: 'Button', text: 'Add card' })
  assert.equal(shown.valueOf({ label: 'Search cards' }), 'login')
  assert.equal(shown.find({ type: 'Checkbox', label: 'Only my cards' })?.props.checked, true)
  assert.equal(asked, 1)
  await shown.unmount()
})

test('starts again after an unsure start only once the person has looked', async () => {
  const sent: (number | null)[] = []
  let startUnsure: number | null = 1
  const host = mockHost({
    requests: {
      ...base,
      'card.get': () => ({ ...detail, startUnsure }),
      'card.start': ({ looked }) => {
        sent.push(looked)
        if (sent.length === 1) {
          startUnsure = 2
          throw hostError('action_failed', 'Orca gave no clear answer.')
        }
        return { workspaceId: 'w1', existing: false, surface: 'chat', promptSent: true, commented: null }
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  const start = () => shown.find({ type: 'Button', text: 'Start agent' })
  const looked = { type: 'Checkbox', label: 'I looked: no agent works on this card' }
  for (let n = 1; n < 3; n += 1) {
    // Asked anew after each try.
    assert.ok(shown.find({ text: /earlier start may have created a workspace/ }))
    assert.equal(start()?.props.disabled, true)
    if (n === 1) {
      // Another panel starts in between, which this person has not looked for.
      await shown.toggle(looked)
      assert.equal(start()?.props.disabled, false)
      startUnsure = 9
      await shown.press({ type: 'IconButton', label: 'Refresh' })
      assert.equal(start()?.props.disabled, true)
    }
    await shown.toggle(looked)
    await shown.press({ type: 'Button', text: 'Start agent' })
  }
  assert.deepEqual(sent, [9, 2])
  assert.ok(shown.find({ type: 'Button', text: 'Open workspace' }))
  // It went well, but Orca does not list the workspace. That is a start nobody has looked for yet.
  startUnsure = 3
  await shown.press({ type: 'IconButton', label: 'Refresh' })
  assert.equal(start()?.props.disabled, true)
  await shown.unmount()
})

test('a card that failed to open leaves the next one alone', async () => {
  let late: (() => void) | undefined
  let opened = 0
  const host = mockHost({
    requests: {
      ...base,
      'card.get': () => {
        opened += 1
        if (opened === 1) throw hostError('unavailable', 'No.')
        return detail
      },
      'projects.list': () =>
        opened > 1 || late ? base['projects.list'] : new Promise((done) => (late = () => done(base['projects.list'])))
    }
  })
  const shown = await mount(panel, { host })
  const opening = shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  while (!late) {
    await new Promise((done) => setTimeout(done, 1))
  }
  await new Promise((done) => setTimeout(done, 20))
  assert.ok(shown.find({ type: 'Spinner' }))
  late()
  await opening
  assert.equal(shown.find({ type: 'Spinner' }), null)
  await shown.unmount()
})

test('shows who is connected after a refresh, and that account alone is disconnected', async () => {
  let who = { memberId: ids.me, name: 'Sam Lee' }
  const asked: unknown[] = []
  const host = mockHost({
    requests: {
      ...base,
      'session.get': () => ({ connected: true, canStoreToken: true, endsAt: null, cleanup: null, ...who }),
      'session.disconnect': (input) => (asked.push(input), { revoked: true, connectedAt: null })
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  // Asked about the first account, the question goes away with it.
  await shown.press({ type: 'IconButton', label: 'Disconnect Sam Lee' })
  assert.ok(shown.find({ type: 'Button', text: 'Disconnect' }))
  who = { memberId: ids.other, name: 'Kim Wu' }
  await shown.press({ type: 'IconButton', label: 'Refresh' })
  assert.equal(shown.find({ type: 'Button', text: 'Back to board' }), null)
  assert.equal(shown.find({ type: 'Button', text: 'Disconnect' }), null)
  await shown.press({ type: 'IconButton', label: 'Disconnect Kim Wu' })
  await shown.press({ type: 'Button', text: 'Disconnect' })
  assert.deepEqual(asked, [{ memberId: ids.other }])
  await shown.unmount()
})

test('closes a card that has moved to another board, where other people would read a report', async () => {
  let at = ids.board
  const host = mockHost({
    requests: {
      ...base,
      'card.get': () => ({ ...detail, boardId: at, workspaceId: 'w1' }),
      'card.report': () => {
        at = ids.other
        throw hostError('conflict', 'This card has moved to another board.')
      }
    }
  })
  const shown = await mount(panel, { host })
  const open = () => shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await open()
  await shown.toggle({ type: 'Collapsible', label: 'Report the work to Trello' })
  await shown.press({ type: 'Button', text: 'Add comment' })
  assert.equal(shown.find({ type: 'Button', text: 'Add comment' }), null)
  assert.ok(shown.find({ type: 'Callout', text: 'This card has moved to another board.' }))
  await open()
  assert.equal(shown.find({ type: 'Button', text: 'Back to board' }), null)
  at = ids.board
  await open()
  at = ids.other
  await shown.press({ type: 'IconButton', label: 'Refresh' })
  assert.equal(shown.find({ type: 'Button', text: 'Back to board' }), null)
  await shown.unmount()
})

test('shows the board again when it is unsure whether a card was added', async () => {
  let cards = view.cards
  const host = mockHost({
    requests: {
      ...base,
      'board.get': () => ({ ...view, cards }),
      'card.create': () => {
        cards = [...cards, { ...view.cards[0]!, id: ids.other, number: 13, name: 'Added after all', mine: false }]
        throw hostError('unavailable', 'No answer from Trello. Refresh to see if the card was added before you try again.')
      }
    }
  })
  const shown = await mount(panel, { host })
  // Neither of these may hide it.
  await shown.toggle({ type: 'Checkbox', label: 'Only my cards' })
  await shown.type({ label: 'Search cards' }, 'login')
  await shown.toggle({ type: 'Collapsible', label: 'New card' })
  await shown.type({ label: 'Title' }, 'Added after all')
  await shown.press({ type: 'Button', text: 'Add card' })
  assert.ok(shown.find({ type: 'Callout', text: /No answer from Trello/ }))
  assert.ok(shown.find({ type: 'ListItem', label: 'Added after all' }))
  await shown.unmount()
})

test('sends the person to Trello when a card may be added to a board that is not shown whole', async () => {
  const host = mockHost({
    requests: {
      ...base,
      'board.get': { ...view, truncated: true },
      'card.create': () => {
        throw hostError('unavailable', 'No answer from Trello. Refresh to see if the card was added before you try again.')
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.toggle({ type: 'Collapsible', label: 'New card' })
  await shown.type({ label: 'Title' }, 'Added after all')
  await shown.press({ type: 'Button', text: 'Add card' })
  assert.ok(shown.find({ type: 'Callout', text: /Look in Trello before you try again/ }))
  assert.equal(shown.find({ text: /Refresh to see/ }), null)
  await shown.unmount()
})

test('leaves a card once a start shows that another account is connected', async () => {
  for (const reached of [true, false]) {
    let who = { memberId: ids.me, name: 'Sam Lee' }
    const asked: unknown[] = []
    const host = mockHost({
      requests: {
        ...base,
        'session.get': () => ({ connected: true, canStoreToken: true, endsAt: null, cleanup: null, ...who }),
        'boards.list': ({ memberId }) => {
          asked.push(memberId)
          if (memberId === ids.other && !reached) throw hostError('unavailable', 'Could not reach Trello.')
          return memberId === ids.me ? boards : [{ id: ids.other, name: 'Of Kim Wu' }]
        },
        'card.start': () => {
          who = { memberId: ids.other, name: 'Kim Wu' }
          return { workspaceId: 'w1', existing: false, surface: 'chat', promptSent: true, commented: false }
        }
      }
    })
    const shown = await mount(panel, { host })
    await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
    await shown.toggle({ label: 'Comment on the card when the agent starts' })
    await shown.press({ type: 'Button', text: 'Start agent' })
    assert.equal(shown.find({ type: 'Button', text: 'Back to board' }), null)
    assert.ok(shown.find({ type: 'IconButton', label: 'Disconnect Kim Wu' }))
    assert.deepEqual(asked, [ids.me, ids.other])
    // What was done is still said, and no board is claimed to be missing.
    assert.ok(shown.find({ type: 'Callout', text: /Agent started in a chat/ }))
    assert.equal(shown.find({ type: 'EmptyState' }), null)
    await shown.unmount()
  }
})

test('says which links a report takes before one is sent', async () => {
  const host = mockHost({ requests: { ...base, 'card.get': { ...detail, workspaceId: 'w1' } } })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.toggle({ type: 'Collapsible', label: 'Report the work to Trello' })
  assert.ok(shown.find({ text: /Leave out any password in it, and what follows “\?” or “#”/ }))
  await shown.unmount()
})

test('a card that was in the list already shows where Trello has it', async () => {
  let cards = view.cards
  const host = mockHost({
    requests: {
      ...base,
      'board.get': () => ({ ...view, cards }),
      'card.move': () => {
        cards = [{ ...view.cards[0]!, listId: ids.doing }, { ...view.cards[0]!, id: ids.other, number: 13, name: 'Below it', listId: ids.doing }]
        return null
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.select({ label: 'List' }, ids.doing)
  assert.equal(shown.find({ label: 'List' })?.props.value, ids.doing)
  await shown.press({ type: 'Button', text: 'Back to board' })
  const order = shown.findAll({ type: 'ListItem' }).map((item) => item.props.title ?? item.label)
  assert.ok(order.indexOf('Below it') > order.findIndex((title) => String(title).includes('Fix login redirect')), String(order))
  assert.ok(order.some((title) => String(title).includes('Fix login redirect')))
  assert.equal(shown.find({ type: 'Button', text: 'Undo move' }), null)
  await shown.unmount()
})

test('disconnecting asks first, and warns when Trello could not be told', async () => {
  const host = mockHost({ requests: { ...base, 'session.disconnect': { revoked: false, connectedAt: Date.parse('2026-12-01T04:00:00Z') } } })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'IconButton', label: 'Disconnect Sam Lee' })
  await shown.press({ type: 'Button', text: 'Cancel' })
  assert.equal(shown.find({ type: 'Button', text: 'Disconnect' }), null)
  assert.ok(shown.find({ type: 'ListItem', label: 'Fix login redirect' }))
  await shown.press({ type: 'IconButton', label: 'Disconnect Sam Lee' })
  await shown.press({ type: 'Button', text: 'Disconnect' })
  assert.equal(shown.find({ type: 'Callout' })?.props.tone, 'warning')
  assert.ok(shown.find({ text: /Card Panel for Orca.*2026/ }))
  await shown.unmount()
})

test('reminds only in the last week of a connection', async () => {
  const day = 24 * 60 * 60 * 1000
  for (const [endsAt, reminds] of [
    [null, false],
    [Date.now() + 8 * day, false],
    [Date.now() + 6 * day, true]
  ] as const) {
    const host = mockHost({
      requests: { ...base, 'session.get': { ...base['session.get'], endsAt } }
    })
    const shown = await mount(panel, { host })
    assert.equal(shown.find({ type: 'Callout', text: /connection ends by/ }) !== null, reminds, String(endsAt))
    await shown.unmount()
  }
})

test('a workspace can be unlinked even while it opens fine, to start over', async () => {
  let workspaceId: string | null = 'w1'
  const sent: unknown[] = []
  const host = mockHost({
    requests: {
      ...base,
      'projects.list': { projects: [...projects, { id: 'p2', hostId: 'local', name: 'api' }], truncated: false },
      'card.get': () => ({ ...detail, workspaceId }),
      'card.unlink': (input) => {
        sent.push(input)
        workspaceId = null
        return { ok: true }
      },
      'card.start': (input) => {
        sent.push([input.workspaceId, input.projectId, input.agent])
        return { workspaceId: 'w2', existing: false, surface: 'chat', promptSent: true, commented: null }
      }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  assert.ok(shown.find({ type: 'Button', text: 'Open workspace' }))
  assert.ok(shown.find({ text: /does not stop its agent/ }))
  await shown.press({ type: 'Button', text: 'Unlink workspace' })
  assert.deepEqual(sent, [{ cardId: ids.card, workspaceId: 'w1' }])
  // The worker has it that way too.
  await shown.press({ type: 'IconButton', label: 'Refresh' })
  await shown.select({ type: 'Select', label: 'Project' }, 'local|p2')
  await shown.select({ type: 'Select', label: 'Agent' }, 'grok')
  await shown.press({ type: 'Button', text: 'Start agent' })
  assert.deepEqual(sent[1], [null, 'p2', 'grok'])
  await shown.unmount()
})

test('a workspace that will not open can still be unlinked', async () => {
  const host = mockHost({
    requests: {
      ...base,
      'card.get': { ...detail, workspaceId: 'w1' },
      'workspace.open': () => {
        throw hostError('not_found', 'No such workspace.')
      },
      'card.unlink': { ok: true }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.press({ type: 'Button', text: 'Open workspace' })
  await shown.press({ type: 'Button', text: 'Unlink workspace' })
  assert.ok(shown.find({ type: 'Button', text: 'Start agent' }))
  await shown.unmount()
})

test('shows comments and opens an attachment', async () => {
  const host = mockHost({ requests: base, results: { 'shell.openExternal': { opened: true } } })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  assert.ok(shown.find({ type: 'Tab', label: 'Comments 2' }))
  await shown.select({ type: 'Tabs' }, 'comments')
  assert.ok(shown.find({ text: 'Mei Chen' }))
  await shown.select({ type: 'Tabs' }, 'attachments')
  await shown.press({ type: 'ListItem', label: 'Error report' })
  assert.deepEqual(host.callsOf('shell.openExternal'), [{ url: 'https://example.com/report/42' }])
  assert.deepEqual(shown.errors, [])
  assert.deepEqual(shown.warnings, [])
  await shown.unmount()
})

test('speaks Traditional Chinese when Orca does, worker errors included', async () => {
  const host = mockHost({
    requests: {
      ...base,
      'card.move': () => {
        throw hostError('action_failed', 'Your Trello account is not allowed to do that.')
      }
    }
  })
  const shown = await mount(panel, { host, locale: 'zh-TW' })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.select({ label: '列表' }, ids.doing)
  assert.ok(shown.find({ type: 'Callout', text: '你的 Trello 帳號沒有這項權限。' }))
  assert.ok(shown.find({ type: 'Button', text: '開始工作' }))
  assert.deepEqual(shown.errors, [])
  assert.deepEqual(shown.warnings, [])
  await shown.unmount()
})

test('warns when a damaged connection could not be revoked, and closes the warning', async () => {
  let dismissed = 0
  const host = mockHost({
    requests: {
      ...base,
      'session.get': { connected: false, memberId: null, name: null, canStoreToken: true, endsAt: null, cleanup: { connectedAt: null } },
      'session.dismissCleanup': () => (dismissed++, { ok: true })
    }
  })
  const shown = await mount(panel, { host })
  const notice = shown.find({ type: 'Callout', text: /Token removed from this computer, but Trello could not be told/ })
  assert.equal(notice?.props.tone, 'warning')
  assert.ok(shown.find({ type: 'Callout', text: /Card Panel for Orca/ }))
  await shown.press({ type: 'Button', text: 'Close' })
  assert.equal(dismissed, 1)
  assert.ok(!shown.find({ type: 'Callout', text: /Token removed from this computer/ }))
  assert.ok(shown.find({ type: 'Button', text: 'Connect' }))
  assert.deepEqual(shown.errors, [])
  assert.deepEqual(shown.refusals, [])
  await shown.unmount()
})

test('the damaged connection warning names the date and also shows over a live session', async () => {
  const host = mockHost({
    requests: {
      ...base,
      'session.get': () => ({
        ...base['session.get'],
        cleanup: { connectedAt: Date.parse('2026-12-01T04:00:00Z') }
      }),
      'session.dismissCleanup': { ok: true }
    }
  })
  const shown = await mount(panel, { host })
  assert.ok(shown.find({ type: 'Callout', text: /Card Panel for Orca.*2026/ }))
  assert.ok(shown.find({ type: 'ListItem', label: 'Fix login redirect' }))
  await shown.unmount()
})

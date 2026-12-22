import { assert, hostError, mockHost, mount, test } from 'orca/testing'
import { boards, detail, ids, projects, token, view } from './fixtures'
import * as panel from './panel'

const base = {
  'session.get': { connected: true, name: 'Sam Lee', canStoreToken: true },
  'boards.list': boards,
  'board.get': view,
  'card.get': detail,
  'projects.list': projects
}

test('connects with a pasted token and shows the board', async () => {
  const host = mockHost({
    results: { 'shell.openExternal': { opened: true } },
    requests: {
      ...base,
      'session.get': { connected: false, name: null, canStoreToken: true },
      'session.connect': { name: 'Sam Lee' }
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'Button', text: 'Open Trello' })
  const { url } = host.callsOf('shell.openExternal')[0] as { url: string }
  assert.match(url, /^https:\/\/trello\.com\/1\/authorize\?key=[0-9a-f]{32}&/)
  await shown.type({ label: 'Trello token' }, token)
  await shown.press({ type: 'Button', text: 'Connect' })
  assert.ok(shown.find({ type: 'ListItem', label: 'Fix login redirect' }))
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

test('moves a card and starts an agent', async () => {
  const sent: unknown[] = []
  const host = mockHost({
    requests: {
      ...base,
      'card.move': (input) => (sent.push(input), { ok: true as const }),
      'card.start': (input) => (sent.push(input), { workspaceId: 'w1', existing: false })
    }
  })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  await shown.select({ label: 'List' }, ids.doing)
  await shown.type({ label: 'Start from branch' }, 'dev')
  await shown.press({ type: 'Button', text: 'Start agent' })
  assert.deepEqual(sent, [
    { cardId: ids.card, listId: ids.doing },
    { cardId: ids.card, projectId: 'p1', hostId: 'local', agent: 'claude', baseBranch: 'dev' }
  ])
  assert.ok(shown.find({ type: 'Button', text: 'Open workspace' }))
  assert.deepEqual(shown.errors, [])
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
  assert.deepEqual(sent, [{ listId: ids.doing, name: '更新 README', description: '' }])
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
  const host = mockHost({
    requests: {
      ...base,
      'boards.list': () => {
        throw hostError('consent_required', 'Trello no longer accepts this connection. Connect again.')
      }
    }
  })
  const shown = await mount(panel, { host })
  assert.ok(shown.find({ label: 'Trello token' }))
  assert.ok(shown.find({ type: 'Callout', text: /Connect again/ }))
  await shown.unmount()
})

test('shows comments and opens an attachment', async () => {
  const host = mockHost({ requests: base, results: { 'shell.openExternal': { opened: true } } })
  const shown = await mount(panel, { host })
  await shown.press({ type: 'ListItem', label: 'Fix login redirect' })
  assert.ok(shown.find({ type: 'Collapsible', label: 'Comments · 2' }))
  assert.ok(shown.find({ text: 'Mei Chen' }))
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

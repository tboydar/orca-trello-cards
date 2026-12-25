import {
  Badge, Box, Button, Checkbox, CodeView, Collapsible, Heading, Input, List, ListItem, Markdown, Progress, read,
  RelativeTime, Row, Select, set, shell, Stack, Tab, Tabs, Text
} from 'orca'
import { dueText, isLate } from './board-screen'
import { t } from './i18n'
import type { CardDetail } from './protocol'
import {
  agent, agents, baseBranch, board, busy, card, cardTab, closeCard, comment, keyOf, linkTyped, looked, moreProjects, moveCard,
  openWorkspace, projectKey, projects, report, reportLink, reportList, reportTo, STAY, startAgent, startWith,
  surface, unlinkWorkspace, untried
} from './state'

function ProjectFields() {
  const working = read(busy) !== null
  return (
    <>
      <Select
        label={t('Project')}
        value={read(projectKey)}
        disabled={working}
        options={read(projects).map((project) => ({
          value: keyOf(project),
          label:
            project.hostId && project.hostId !== 'local'
              ? `${project.name} (${project.hostId})`
              : project.name
        }))}
        onChange={(value) => {
          set(projectKey, value)
          set(baseBranch, '')
        }}
      />
      {read(moreProjects) ? (
        <Text tone="warning" size="xs">
          {t('Orca has more projects than are listed here.')}
        </Text>
      ) : null}
      <Input
        label={t('Start from branch')}
        placeholder={t('Project default')}
        value={read(baseBranch)}
        disabled={working}
        onChange={(value) => set(baseBranch, value)}
      />
    </>
  )
}

function AgentFields() {
  const working = read(busy)
  const version = read(untried)
  const unsure = read(card)?.startUnsure ?? null
  const mayStart = unsure === null || read(looked) === unsure
  return (
    <>
      <Select
        label={t('Agent')}
        value={read(startWith)}
        disabled={working !== null}
        options={read(agents).map(({ id, name }) => ({ value: id, label: name }))}
        onChange={(value) => set(agent, value)}
      />
      <Select
        label={t('Open in')}
        value={read(surface)}
        disabled={working !== null}
        options={[
          { value: 'chat', label: t('Chat') },
          { value: 'terminal', label: t('Terminal') }
        ]}
        onChange={(value) => set(surface, value === 'terminal' ? 'terminal' : 'chat')}
      />
      {read(surface) === 'chat' && version !== null ? (
        <Text tone="warning" size="xs">
          {version
            ? t('Chat has not been tried on Orca {version}, so the agent will open in a terminal.', { version })
            : t('This Orca does not tell its version, so the agent will open in a terminal.')}
        </Text>
      ) : null}
      {read(card)?.promptCut ? (
        <Text tone="warning" size="xs">
          {t('This card is long, so the agent gets only its first part. See below where it is cut.')}
        </Text>
      ) : null}
      <Collapsible title={t('What the agent gets')}>
        <CodeView label={t('What the agent gets')} code={read(card)?.prompt ?? ''} wrap maxHeight="sm" />
      </Collapsible>
      <Checkbox
        label={t('Comment on the card when the agent starts')}
        description={t('Everyone on the board sees the agent, the branch and the time.')}
        checked={read(comment)}
        disabled={working !== null}
        onChange={(value) => set(comment, value)}
      />
      {unsure !== null ? (
        <>
          <Text tone="warning" size="sm">
            {t("An earlier start may have created a workspace. Look in Orca's sidebar before you start again.")}
          </Text>
          <Checkbox
            label={t('I looked: no agent works on this card')}
            checked={mayStart}
            disabled={working !== null}
            onChange={(value) => set(looked, value ? unsure : null)}
          />
        </>
      ) : null}
      <Button icon="play" disabled={working !== null || !mayStart} onPress={startAgent}>
        {t('Start agent')}
      </Button>
      {working ? (
        <Text muted size="xs">
          {working}…
        </Text>
      ) : null}
    </>
  )
}

function OpenWorkspace() {
  const working = read(busy) !== null
  return (
    <>
      <Button icon="branch" variant="outline" disabled={working} onPress={openWorkspace}>
        {t('Open workspace')}
      </Button>
      <Text muted size="xs">
        {t(
          'Unlink the workspace to start over in a new one. Unlinking deletes nothing and does not stop its agent.'
        )}
      </Text>
      <Button variant="ghost" disabled={working} onPress={unlinkWorkspace}>
        {t('Unlink workspace')}
      </Button>
    </>
  )
}

/** Orca can tell when an agent stops, not whether the work is done, so the person says so. */
function Report() {
  const working = read(busy) !== null
  const current = read(card)!
  const lists = (read(board)?.lists ?? []).filter((list) => list.id !== current.listId)
  return (
    <Collapsible title={t('Report the work to Trello')}>
      <Stack gap="sm">
        <Text muted size="xs">
          {t(
            'Adds a comment that everyone on the board sees: the branch, and this link if you give one. Leave out any password in it, and what follows “?” or “#”.'
          )}
        </Text>
        <Input
          label={t('Pull request link')}
          placeholder={t('Optional')}
          value={read(reportLink)}
          disabled={working}
          onChange={(value) => {
            set(reportLink, value)
            set(linkTyped, true)
          }}
        />
        <Select
          label={t('Then move the card to')}
          value={read(reportTo)}
          disabled={working}
          options={[
            { value: STAY, label: t('Leave it where it is') },
            ...lists.map((list) => ({ value: list.id, label: list.name }))
          ]}
          onChange={(value) => set(reportList, value)}
        />
        <Button variant="outline" disabled={working} onPress={report}>
          {t('Add comment')}
        </Button>
      </Stack>
    </Collapsible>
  )
}

function StartAgent() {
  const { workspaceId, agentPending } = read(card)!
  return (
    <Box background="card" border radius="lg" padding="md" gap="sm">
      <Heading level={3}>{t('Start an agent')}</Heading>
      {workspaceId && agentPending ? (
        <>
          <Text size="sm">
            {t('The workspace is ready, but its agent has not started. Try again, or choose another agent.')}
          </Text>
          <AgentFields />
          <OpenWorkspace />
        </>
      ) : workspaceId ? (
        <>
          <Text muted size="sm">
            {t('This card has a workspace.')}
          </Text>
          <Report />
          <OpenWorkspace />
        </>
      ) : read(projects).length === 0 ? (
        <Text muted>
          {t(
            read(moreProjects)
              ? 'Orca has more projects than are listed here.'
              : 'Add a Git project to Orca to start an agent from this card, then refresh.'
          )}
        </Text>
      ) : (
        <>
          <Text muted size="sm">
            {t('Creates a workspace and sends the card text to the agent.')}
          </Text>
          <ProjectFields />
          <AgentFields />
        </>
      )}
    </Box>
  )
}

function size(bytes: number | null): string | undefined {
  if (!bytes) {
    return undefined
  }
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function Checklists({ lists }: { lists: CardDetail['checklists'] }) {
  return (
    <Stack gap="md">
      {lists.map((list, index) => {
        const done = list.items.filter((item) => item.done).length
        return (
          <Stack key={String(index)} gap="xs">
            <Row justify="between">
              <Text weight="semibold">{list.name}</Text>
              <Text muted size="xs">
                {done}/{list.items.length}
              </Text>
            </Row>
            {list.items.length > 0 ? (
              <Progress label={list.name} labelHidden value={(100 * done) / list.items.length} />
            ) : null}
            <Markdown
              content={list.items
                .map((item) => `- [${item.done ? 'x' : ' '}] ${item.name.replace(/\s+/g, ' ')}`)
                .join('\n')}
            />
          </Stack>
        )
      })}
    </Stack>
  )
}

function Comments({ items, more }: { items: CardDetail['comments']; more: boolean }) {
  return (
    <Stack gap="md">
      {items.map((item, index) => (
        <Stack key={String(index)} gap="xs">
          <Row justify="between">
            <Text size="sm" weight="semibold">
              {item.author || t('Someone')}
            </Text>
            <Text size="xs" muted>
              <RelativeTime at={item.at} format="short" />
            </Text>
          </Row>
          <Markdown content={item.text} />
        </Stack>
      ))}
      {more ? (
        <Text muted size="xs">
          {t('Older comments are in Trello.')}
        </Text>
      ) : null}
    </Stack>
  )
}

function Attachments({ items }: { items: CardDetail['attachments'] }) {
  return (
    <Stack gap="xs">
      <List label={t('Attachments')}>
        {items.map((item, index) => (
          <ListItem
            key={String(index)}
            icon={item.bytes ? 'file' : 'link'}
            title={item.name}
            description={[new URL(item.url).hostname, size(item.bytes)].filter(Boolean).join(' · ')}
            onPress={() => shell.openExternal(item.url)}
          />
        ))}
      </List>
      <Text muted size="xs">
        {t('Files open in your browser, where you may need to sign in to Trello.')}
      </Text>
    </Stack>
  )
}

/** The card's own content; long content scrolls here, so Start an agent stays in reach. */
function Content({ of: current }: { of: CardDetail }) {
  const { description, checklists, comments, attachments } = current
  const items = checklists.flatMap((list) => list.items)
  const count = (label: string, total: string | number) => (total ? `${label} ${total}` : label)
  const body = (shown: boolean, content: () => ReturnType<typeof Checklists>, empty: string) => (
    <Box background="muted" radius="md" padding="md" maxHeight={320} scroll="y">
      {shown ? content() : <Text muted>{t(empty)}</Text>}
    </Box>
  )
  return (
    <Tabs label={t('Card content')} value={read(cardTab)} onChange={(tab) => set(cardTab, tab)}>
      <Tab value="description" label={t('Description')}>
        {body(description !== '', () => <Markdown content={description} />, 'No description')}
      </Tab>
      <Tab
        value="checklists"
        label={count(
          t('Checklist'),
          items.length && `${items.filter((item) => item.done).length}/${items.length}`
        )}
      >
        {body(checklists.length > 0, () => <Checklists lists={checklists} />, 'No checklist')}
      </Tab>
      <Tab
        value="comments"
        label={count(t('Comments'), current.moreComments ? `${comments.length}+` : comments.length)}
      >
        {body(
          comments.length > 0,
          () => <Comments items={comments} more={current.moreComments} />,
          'No comments'
        )}
      </Tab>
      <Tab value="attachments" label={count(t('Attachments'), attachments.length)}>
        {body(attachments.length > 0, () => <Attachments items={attachments} />, 'No attachments')}
      </Tab>
    </Tabs>
  )
}

export function CardScreen() {
  const current = read(card)
  if (!current) {
    return null
  }
  const labels = current.labels
  return (
    <Stack gap="md">
      <Row justify="between">
        <Button variant="ghost" size="sm" onPress={closeCard}>
          {t('Back to board')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          icon="open-external"
          onPress={() => shell.openExternal(current.url)}
        >
          {t('Open in Trello')}
        </Button>
      </Row>
      <Stack gap="xs">
        <Text muted size="xs">
          #{current.number}
        </Text>
        <Heading level={2}>{current.name}</Heading>
      </Stack>
      {current.due || labels.length > 0 ? (
        <Row gap="xs" wrap>
          {current.due ? (
            <Badge tone={current.dueComplete ? 'success' : isLate(current) ? 'danger' : 'warning'}>
              {dueText(current)}
            </Badge>
          ) : null}
          {labels.map((label, index) => (
            <Badge key={String(index)}>{label}</Badge>
          ))}
        </Row>
      ) : null}
      {current.members.length > 0 ? (
        <Text muted size="sm">
          {t('Members')} · {current.members.join(', ')}
        </Text>
      ) : null}
      <Select
        label={t('List')}
        value={current.listId}
        disabled={read(busy) !== null}
        options={(read(board)?.lists ?? []).map((list) => ({ value: list.id, label: list.name }))}
        onChange={moveCard}
      />
      <Content of={current} />
      {current.truncated ? (
        <Text tone="warning" size="xs">
          {t('Some items are left out. See the whole card in Trello.')}
        </Text>
      ) : null}
      <StartAgent />
    </Stack>
  )
}

import {
  Badge, Box, Button, Collapsible, Heading, Input, List, ListItem, Markdown, Progress, read,
  RelativeTime, Row, Select, set, shell, Stack, Text
} from 'orca'
import { dueText, isLate } from './board-screen'
import { t } from './i18n'
import type { CardDetail } from './protocol'
import {
  agent, baseBranch, board, busy, card, closeCard, keyOf, moveCard, openWorkspace, projectKey,
  projects, startAgent
} from './state'

const AGENTS = [
  { value: 'claude', label: 'Claude Code' },
  { value: 'codex', label: 'Codex' },
  { value: 'gemini', label: 'Gemini CLI' },
  { value: 'cursor', label: 'Cursor' },
  { value: 'copilot', label: 'GitHub Copilot' },
  { value: 'opencode', label: 'OpenCode' }
]

function AgentForm() {
  const working = read(busy) !== null
  return (
    <>
      <Text muted size="sm">
        {t('Creates a workspace and sends the card text to the agent.')}
      </Text>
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
      <Input
        label={t('Start from branch')}
        placeholder={t('Project default')}
        value={read(baseBranch)}
        disabled={working}
        onChange={(value) => set(baseBranch, value)}
      />
      <Select
        label={t('Agent')}
        value={read(agent)}
        disabled={working}
        options={AGENTS}
        onChange={(value) => set(agent, value)}
      />
      <Button icon="play" disabled={working} onPress={startAgent}>
        {t('Start agent')}
      </Button>
    </>
  )
}

function StartAgent() {
  const started = Boolean(read(card)?.workspaceId)
  return (
    <Box background="card" border radius="lg" padding="md" gap="sm">
      <Heading level={3}>{t('Start an agent')}</Heading>
      {started ? (
        <>
          <Text muted size="sm">
            {t('This card has a workspace.')}
          </Text>
          <Button icon="branch" disabled={read(busy) !== null} onPress={openWorkspace}>
            {t('Open workspace')}
          </Button>
        </>
      ) : read(projects).length === 0 ? (
        <Text muted>{t('Add a Git project to Orca to start an agent from this card.')}</Text>
      ) : (
        <AgentForm />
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

function Attachments({ items }: { items: CardDetail['attachments'] }) {
  return (
    <Collapsible title={`${t('Attachments')} · ${items.length}`} defaultOpen>
      <Box background="card" border radius="md" padding="xs">
        <List label={t('Attachments')}>
          {items.map((item, index) => (
            <ListItem
              key={String(index)}
              icon={item.bytes ? 'file' : 'link'}
              title={item.name}
              description={size(item.bytes) ?? new URL(item.url).hostname}
              onPress={() => shell.openExternal(item.url)}
            />
          ))}
        </List>
      </Box>
    </Collapsible>
  )
}

function Comments({ items, more }: { items: CardDetail['comments']; more: boolean }) {
  return (
    <Collapsible title={`${t('Comments')} · ${items.length}${more ? '+' : ''}`} defaultOpen>
      <Stack gap="sm">
        {items.map((item, index) => (
          <Box key={String(index)} background="card" border radius="md" padding="sm" gap="xs">
            <Row justify="between">
              <Text size="sm" weight="medium">
                {item.author || t('Someone')}
              </Text>
              <Text size="xs" muted>
                <RelativeTime at={item.at} format="short" />
              </Text>
            </Row>
            <Markdown content={item.text} />
          </Box>
        ))}
        {more ? (
          <Text muted size="xs">
            {t('Older comments are in Trello.')}
          </Text>
        ) : null}
      </Stack>
    </Collapsible>
  )
}

export function CardScreen() {
  const current = read(card)
  if (!current) {
    return null
  }
  const labels = current.labels.split(', ').filter(Boolean)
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
      {current.description ? (
        <Box background="muted" radius="md" padding="md" maxHeight={320} scroll="y">
          <Markdown content={current.description} />
        </Box>
      ) : (
        <Text muted>{t('No description')}</Text>
      )}
      {current.checklists.map((list, index) => {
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
            {list.items.map((item, at) => (
              <Text key={String(at)} size="sm" muted={item.done}>
                {item.done ? '✓' : '○'} {item.name}
              </Text>
            ))}
          </Stack>
        )
      })}
      {current.attachments.length > 0 ? <Attachments items={current.attachments} /> : null}
      <StartAgent />
      {current.comments.length > 0 ? (
        <Comments items={current.comments} more={current.moreComments} />
      ) : null}
    </Stack>
  )
}

import {
  Box, Button, Checkbox, Collapsible, EmptyState, env, Input, List, ListItem, read, Select, set,
  Stack, Text, Textarea, update
} from 'orca'
import { t } from './i18n'
import type { Card } from './protocol'
import {
  board, boardId, boards, busy, chooseBoard, createCard, error, newCard, onlyMine, openCard, search,
  visibleCards
} from './state'

export function dueText(card: Card): string {
  if (!card.due) {
    return ''
  }
  const date = new Date(card.due).toLocaleDateString(env.locale, { month: 'short', day: 'numeric' })
  return t(card.dueComplete ? 'Done, was due {date}' : 'Due {date}', { date })
}

export const isLate = (card: Card) =>
  card.due !== null && !card.dueComplete && Date.parse(card.due) < Date.now()

function NewCard() {
  const draft = read(newCard)
  const lists = read(board)?.lists ?? []
  const working = read(busy) !== null
  if (lists.length === 0) {
    return null
  }
  // A draft can outlive a board switch; its list then no longer applies.
  const listId = lists.some((list) => list.id === draft.listId) ? draft.listId : lists[0]!.id
  return (
    <Collapsible title={t('New card')}>
      <Box background="card" border radius="md" padding="md" gap="sm">
        <Select
          label={t('Add to list')}
          value={listId}
          disabled={working}
          options={lists.map((list) => ({ value: list.id, label: list.name }))}
          onChange={(value) => update(newCard, (now) => ({ ...now, listId: value }))}
        />
        <Input
          label={t('Title')}
          value={draft.name}
          onChange={(value) => update(newCard, (now) => ({ ...now, name: value }))}
        />
        <Textarea
          label={t('Description')}
          rows={5}
          maxLength={16384}
          value={draft.description}
          onChange={(value) => update(newCard, (now) => ({ ...now, description: value }))}
        />
        <Button icon="add" disabled={working || !draft.name.trim()} onPress={createCard}>
          {t('Add card')}
        </Button>
      </Box>
    </Collapsible>
  )
}

export function BoardScreen() {
  const view = read(board)
  const cards = read(visibleCards)
  const working = read(busy) !== null
  if (read(boards).length === 0) {
    // After a failure the error shows instead: there may well be boards.
    return working || read(error) ? null : (
      <EmptyState
        icon="layers"
        title={t('No open boards')}
        description={t('Create a board in Trello, then refresh.')}
      />
    )
  }
  return (
    <Stack gap="md">
      <Select
        label={t('Board')}
        labelHidden
        value={read(boardId)}
        disabled={working}
        options={read(boards).map((item) => ({ value: item.id, label: item.name }))}
        onChange={chooseBoard}
      />
      <Input
        label={t('Search cards')}
        labelHidden
        type="search"
        placeholder={t('Search cards')}
        value={read(search)}
        onChange={(value) => set(search, value)}
      />
      <Checkbox
        label={t('Only my cards')}
        checked={read(onlyMine)}
        onChange={(value) => set(onlyMine, value)}
      />
      <NewCard />
      {view?.truncated ? (
        <Text tone="warning" size="xs">
          {t('This board is large. Only the first {count} cards are shown.', {
            count: view.cards.length
          })}
        </Text>
      ) : null}
      {view && view.lists.length === 0 ? (
        <EmptyState
          icon="layers"
          title={t('No lists on this board')}
          description={t('Add a list in Trello, then refresh.')}
        />
      ) : null}
      {(view?.lists ?? []).map((list) => {
        const inList = cards.filter((item) => item.listId === list.id)
        return (
          <Collapsible key={list.id} title={`${list.name} · ${inList.length}`} defaultOpen>
            {inList.length === 0 ? (
              <Text muted size="sm">
                {t('No cards')}
              </Text>
            ) : (
              <Box background="card" border radius="md" padding="xs">
                <List label={list.name}>
                  {inList.map((item) => (
                    <ListItem
                      key={item.id}
                      icon={item.dueComplete ? 'check' : isLate(item) ? 'warning' : undefined}
                      title={item.name}
                      description={[`#${item.number}`, dueText(item), item.labels.join(', ')]
                        .filter(Boolean)
                        .join(' · ')}
                      disabled={working}
                      onPress={() => openCard(item.id)}
                    />
                  ))}
                </List>
              </Box>
            )}
          </Collapsible>
        )
      })}
    </Stack>
  )
}

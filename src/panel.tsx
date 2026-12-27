// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  Box, Button, Callout, env, Heading, IconButton, Image, Input, read, Row, set, Spinner, Stack, Text
} from 'orca'
import { BoardScreen } from './board-screen'
import { CardScreen } from './card-screen'
import { dateText, t } from './i18n'
import type { Cleanup } from './protocol'
import {
  authorize, board, busy, card, connect, disconnect, dismissCleanup, error, lastMove, leaving, notice, refresh,
  session, start, tokenDraft, undoMove
} from './state'

const REMIND_MS = 7 * 24 * 60 * 60 * 1000

export function setup(): void {
  void start()
}

function ConnectScreen({ canStoreToken }: { canStoreToken: boolean }) {
  if (!canStoreToken) {
    return (
      <Callout tone="warning" title={t('No secure storage')}>
        {t("Orca cannot reach this computer's key store, so the panel will not save a Trello token. On Linux, install or unlock GNOME Keyring or KWallet, then restart Orca.")}
      </Callout>
    )
  }
  return (
    <Box background="card" border radius="lg" padding="lg" gap="md">
      <Heading level={2}>{t('Connect your Trello account')}</Heading>
      <Text size="sm">
        {t('1. Allow access in your browser, then copy the token Trello shows.')}
      </Text>
      <Button icon="open-external" variant="outline" onPress={authorize}>
        {t('Open Trello')}
      </Button>
      <Text size="sm">{t('2. Paste the token here.')}</Text>
      <Input
        label={t('Trello token')}
        labelHidden
        type="password"
        value={read(tokenDraft)}
        onChange={(value) => set(tokenDraft, value)}
        onSubmit={connect}
      />
      <Button onPress={connect} disabled={read(busy) !== null || !read(tokenDraft).trim()}>
        {t('Connect')}
      </Button>
      <Text muted size="xs">
        {t(
          'Trello calls this app “Card Panel for Orca”. The token can read and change your boards and ends after 30 days; Disconnect revokes it sooner. It is stored encrypted on this computer and sent only to Trello. Unofficial plugin, not affiliated with Trello or Atlassian.'
        )}
      </Text>
    </Box>
  )
}

/** A damaged connection had to be removed here, and Trello may still honour its token. */
function CleanupNotice({ cleanup, working }: { cleanup: Cleanup; working: boolean }) {
  return (
    <Callout tone="warning">
      <Stack gap="xs">
        <Text size="sm">
          {cleanup.connectedAt !== null
            ? t('Token removed from this computer, but Trello could not be told. In your Trello account settings, revoke “Card Panel for Orca”, connected on {date}.', {
                date: dateText(cleanup.connectedAt)
              })
            : t('Token removed from this computer, but Trello could not be told. In your Trello account settings, revoke “Card Panel for Orca”.')}
        </Text>
        <Button size="sm" variant="outline" disabled={working} onPress={dismissCleanup}>
          {t('Close')}
        </Button>
      </Stack>
    </Callout>
  )
}

/** Stays while the person goes back to the board, where a wrong move is easier to see. */
function UndoMove() {
  const move = read(lastMove)
  if (!move) {
    return null
  }
  const list = read(board)?.lists.find((item) => item.id === move.to.listId)?.name
  return (
    <Callout tone="success">
      <Stack gap="xs">
        <Text size="sm">{list ? t('Moved to the bottom of “{list}”.', { list }) : t('Card moved.')}</Text>
        <Button size="sm" variant="outline" disabled={read(busy) !== null} onPress={undoMove}>
          {t('Undo move')}
        </Button>
      </Stack>
    </Callout>
  )
}

export default function Panel() {
  const now = read(session)
  const working = read(busy)
  const failure = read(error)
  const message = read(notice)
  return (
    <Stack gap="md">
      <Image src={`assets/band-${env.theme.colorScheme}.png`} alt="" size="full" rounded />
      <Row justify="between">
        <Row gap="sm">
          <Image src="assets/icon.png" alt="" size="xs" />
          <Heading>{t('Trello Cards')}</Heading>
        </Row>
        <Row gap="xs">
          {working ? <Spinner label={working} labelHidden /> : null}
          {now?.connected ? (
            <>
              <IconButton
                icon="refresh"
                label={t('Refresh')}
                variant="ghost"
                disabled={working !== null}
                onPress={refresh}
              />
              <IconButton
                icon="plug"
                label={t('Disconnect {name}', { name: now.name ?? 'Trello' })}
                variant="ghost"
                disabled={working !== null}
                onPress={() => set(leaving, !read(leaving))}
              />
            </>
          ) : null}
        </Row>
      </Row>
      {failure ? <Callout tone="danger">{failure}</Callout> : null}
      {message ? <Callout tone={message.tone}>{message.text}</Callout> : null}
      {now?.cleanup ? <CleanupNotice cleanup={now.cleanup} working={working !== null} /> : null}
      {now?.connected ? <UndoMove /> : null}
      {now?.connected && now.endsAt !== null && now.endsAt - Date.now() < REMIND_MS ? (
        <Callout tone="warning">
          {t('Your Trello connection ends by {date}. To renew it, disconnect, then connect again.', {
            date: dateText(now.endsAt)
          })}
        </Callout>
      ) : null}
      {now?.connected && read(leaving) ? (
        <Box background="card" border radius="md" padding="md" gap="sm">
          <Text size="sm">
            {t('Disconnect from Trello? The token is deleted and revoked, so you need a new one to connect again.')}
          </Text>
          <Row gap="xs">
            <Button size="sm" tone="danger" disabled={working !== null} onPress={disconnect}>
              {t('Disconnect')}
            </Button>
            <Button size="sm" variant="ghost" onPress={() => set(leaving, false)}>
              {t('Cancel')}
            </Button>
          </Row>
        </Box>
      ) : null}
      {now === null ? (
        failure ? <Button onPress={start}>{t('Try again')}</Button> : null
      ) : !now.connected ? (
        <ConnectScreen canStoreToken={now.canStoreToken} />
      ) : read(card) ? (
        <CardScreen />
      ) : (
        <BoardScreen />
      )}
    </Stack>
  )
}

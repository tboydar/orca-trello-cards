# Trello Cards for Orca

An unofficial [Orca](https://orca.dev) plugin. Not affiliated with, or endorsed by, Trello or Atlassian.

- Browse a Trello board in the sidebar, search it, or show only your cards.
- Read a card with its checklists, attachments and latest 30 comments, and move it to another list.
  Attachments open in your browser.
- Add a card.
- Start a coding agent on a card, in its own workspace, from the branch you choose.
- Offers Trello's official MCP server (`https://mcp.trello.com/v1`) to your agents. It has its own
  sign-in, under Settings → MCP servers.

Needs Orca 1.4.276 or newer.

## Connect

1. Open the panel and press **Open Trello**. Allow access and copy the token.
2. Paste the token in the panel and press **Connect**.

The token can read and change your boards and does not expire. It is stored encrypted through your
system's key store and sent only to `api.trello.com`. **Disconnect** deletes it and revokes it in Trello.

The API key in `src/trello.ts` is public by design: it identifies this app and gives no access without
a token.

## Access

| Capability | Used for |
| --- | --- |
| `secrets:own` | Your Trello token |
| `storage:own` | Your Trello name, and which workspace belongs to which card |
| `workspace:read`, `workspace:write` | Listing projects, opening a card's workspace |
| `workspace:create`, `agent:launch` | Start agent |

Like every Orca plugin with a worker, it runs Node.js code with your user account's access.
Starting an agent sends it the card's title, description and checklists, not its comments or attachments. Anyone who can edit the card
can change that text, so check it first on shared boards.

## Develop

```sh
orca plugin types .
orca plugin test .
orca plugin check .
orca plugin dev load .
```

`e2e/live.py` presses the panel's real buttons in your Orca and checks the result in Trello. Run it on a
board made for testing: it adds a card, and with `--start` a workspace and an agent.

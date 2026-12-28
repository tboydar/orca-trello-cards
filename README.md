# Trello Cards for Orca

An unofficial [Orca](https://orca.dev) plugin. Not affiliated with, or endorsed by, Trello or Atlassian.

- Browse a Trello board in the sidebar, search it, or show only your cards.
- Read a card in four tabs: description, checklists, the latest 30 comments, and attachments, which
  open in your browser. Move it to the bottom of another list, and undo that if it was the wrong one.
- Add a card.
- Start a coding agent on a card, in its own workspace, from the branch you choose.
- If you want, tell the board: a comment when an agent starts, and one with the pull request when the work is
  ready.

Needs Orca 1.4.276 or newer, on macOS, Windows or Linux. So far it has only been tried on macOS:
**Windows and Linux are untested** ([what was tried](#what-was-tried)). For chats the plugin runs the command
inside your Orca app, `bin/orca` on macOS and `bin/orca-ide` on Linux. On Windows it runs none, and agents
start in a terminal. Please [report what you find](https://github.com/tboydar/orca-trello-cards/issues). On
Linux, Orca needs a key store such as GNOME Keyring or KWallet to keep your token.

The panel speaks English and Traditional Chinese.

## Connect

1. Open the panel and press **Open Trello**. Allow access and copy the token.
2. Paste the token in the panel and press **Connect**.

The token can read and change your boards (`read,write`): the panel reads boards and cards, moves cards, adds
them, and comments when you ask it to. It ends after 30 days, the longest Trello offers short of never, so a
leaked token stops working by itself. In its last week, counted from the day you connect, the panel
reminds you to renew it: disconnect, then connect again.

It is stored encrypted through your system's key store and sent only to `api.trello.com`. **Disconnect** deletes
it from this computer and asks Trello to revoke it. You can also revoke it yourself at any time: it is listed
as **Card Panel for Orca** among the applications in your Trello account settings. If Trello cannot confirm,
the panel asks you to do that, and says when you connected.

**Connected with 0.1.0?** That token never ends. Disconnect and connect again to replace it.

The API key in `src/trello.ts` is public by design: it identifies this app and gives no access without
a token.

## Access

| Capability | Used for |
| --- | --- |
| `secrets:own` | Your Trello token |
| `storage:own` | Which workspace belongs to which card |
| `workspace:read`, `workspace:write` | Listing projects, opening a card's workspace |
| `workspace:create`, `agent:launch` | Start agent |

The agent menu lists the agents Orca finds on this computer; turn them on or off under Settings → Agents. Where
Orca cannot tell (on Windows, or for a project on another host) it also offers Claude, Codex, Gemini, Cursor,
GitHub Copilot and OpenCode. To add to those, edit `src/agents.ts` with an id from `orca agent installed`.

Agents open in Orca's Chat UI unless you choose **Terminal**. Orca's plugin API can only start terminals, so
for a chat the plugin runs the command-line tool inside your Orca app, without a shell. Where that cannot
work (projects on SSH hosts, Windows, or an agent without a chat), the agent starts in a terminal and the
panel says so. The same goes for an Orca outside 1.4: that tool can change between versions, so chats stay off
until they were tried there, and the panel tells you before you start. If the plugin cannot find or run that
tool, the agent also starts in a terminal and the panel says so; the plugin log says why. `orca plugin list`
shows the plugin's key, and `orca plugin logs <key>` shows its log.

**Agents get no access to Trello from this plugin.** They get the card text you see before you start them, and
nothing else: your token stays in the plugin, and it adds no MCP server. If you want agents to read and change
Trello themselves, add Trello's official MCP server (`https://mcp.trello.com/v1`) under Settings → MCP servers
and sign in there. Know what that opens: an agent then reaches every board that sign-in allows, without this
panel's preview or its check for changed cards, and text on a shared card could steer it there.

Like every Orca plugin with a worker, it runs Node.js code with your user account's access.

## Before you start an agent

- **Read the card first, above all on shared boards.** The agent gets the card's title, description and
  checklists, not its comments or attachments, and the panel shows the exact text. Anyone who can edit the
  card can write instructions in it. The agent runs with the permissions you set in Orca: if it skips
  permission prompts, it may act on such text without asking you. If the text the agent gets
  changed after you opened the card, the panel shows the new text instead of starting.
- **Closing the panel does not stop a start** that has begun. Stop the agent in its workspace.
- **Orca can lose track of a chat it is opening.** The plugin then wakes that same chat with a short message
  and never starts a second agent. If it still cannot tell, it asks you to open the workspace and look.

## Comments on the card

The plugin writes on a card only when you ask, because everyone on the board sees it:

- **When an agent starts**, if you tick the box above **Start agent**. It is off again for every card you open.
- **When the work is ready**, if you open **Report the work to Trello** on a card with a workspace and press
  **Add comment**. It can also move the card. The panel fills in the pull request if one is linked to the
  workspace in Orca (refresh to see a new one); otherwise paste it, without what follows `?` or `#`. Report
  before you delete the workspace. Orca can tell that an agent stopped, not that the work is done, so the plugin
  never does this by itself.

Comments always look like this, and hold nothing else about your computer:

```
🤖 Trello Cards for Orca: an agent started on this card.
- Agent: Claude
- Branch: you/trello-12-fix-login-redirect
- Started: 2026-12-25 08:03 UTC
```

If Trello does not take the first comment, the agent keeps running and the panel says so.

## What was tried

| | Chat | Terminal |
| --- | --- | --- |
| macOS | Worked on 2026-12-25, with Orca 1.4.320 on macOS 26.7.3 and Claude, on the code of [#24](https://github.com/tboydar/orca-trello-cards/pull/24): one workspace, one agent, and the card text as the panel showed it | Worked on 2026-12-25, same Orca, macOS and agent, on the code before [#24](https://github.com/tboydar/orca-trello-cards/pull/24): one workspace, one agent, and the full card text |
| Windows | Not tried; the plugin is written to open a terminal instead, and to say so | Not tried |
| Linux | Not tried | Not tried |

Chats are allowed on Orca 1.4.276 and later 1.4 versions (`TRIED` in `src/chat.ts`). Before allowing a new line
such as 1.5, start one agent per cell with a board made for testing (`e2e/live.py --start` does it on macOS and
prints the version), check that exactly one agent runs and has the card text, and write the version and date
here. The script compares the card text only in a chat; in a terminal, look at it yourself. If Orca changes its answers within 1.4, the panel says that Orca answered in a way it does not know, as
opposed to an agent that failed to start, and never starts a second one.

When Orca cannot say what became of a start, the card remembers that. The panel then asks you to look in Orca
and to confirm that no agent works on the card before it starts another.

## Develop

```sh
orca plugin types .
orca plugin test .
orca plugin check .
orca plugin dev load .
```

`e2e/live.py` presses the panel's real buttons in your Orca and checks the result in Trello. It takes a
board id; use a board made for testing: it adds a card, and with `--start` a workspace and an agent.

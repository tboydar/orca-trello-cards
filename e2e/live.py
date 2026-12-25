"""End to end, on your real Orca and Trello: presses the panel's own buttons, then checks Trello
and, with --start, that the card has a workspace with one agent, in a chat or terminal as asked.

  python3 e2e/live.py --board <board id> --title "..." --description-file task.md \
      [--start --project <name> --agent claude --surface chat --branch main]

Needs macOS, the plugin loaded and connected, and Orca in Traditional Chinese or English. It hides Orca's
window while it runs. It adds a card, and with --start a workspace and an agent; it deletes nothing.
Use a board made for testing.
"""
import argparse, json, pathlib, subprocess, sys, time

ROOT = pathlib.Path(__file__).resolve().parent.parent
KEY = "local.trello-cards"
OUT = ROOT / ".orca" / "e2e"
WORDS = {
    "zh": dict(board="看板", new="新增卡片", list="加入列表", title="標題", desc="說明", add="新增", move="列表", project="專案", agent="Agent", surface="開啟方式", branch="起始 branch", start="開始工作"),
    "en": dict(board="Board", new="New card", list="Add to list", title="Title", desc="Description", add="Add card", move="List", project="Project", agent="Agent", surface="Open in", branch="Start from branch", start="Start agent"),
}

def orca(*args, timeout=60):
    done = subprocess.run(["orca", "plugin", *args, "--json"], cwd=ROOT, capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=timeout)
    try:
        answer = json.loads(done.stdout)
    except ValueError:
        sys.exit(f"orca {args[0]} failed: {done.stdout[-400:]}{done.stderr[-400:]}")
    if not answer.get("ok"):
        sys.exit(f"orca {args[0]} failed: {json.dumps(answer, ensure_ascii=False)[:600]}")
    return answer["result"]

def trello(name, **data):
    # Trello is read as the account the panel shows.
    return worker(name, {**data, "memberId": worker("session.get")["memberId"]})

def worker(name, data=None):
    return orca("dev", "request", KEY, name, *(["--data", json.dumps(data)] if data else []))["result"]

hidden = False

def visible(on):
    global hidden
    hidden = not on
    subprocess.run(["osascript", "-e", 'tell application "System Events" to set visible of (first process whose bundle identifier is (id of application "Orca")) to ' + str(on).lower()], check=True, timeout=15)

def act(name, *steps):
    visible(False)
    time.sleep(1)
    # The first step waits for the panel to load. Nothing has been pressed until it works, so it can repeat.
    for _ in range(5):
        shot = orca("shot", KEY, "--act", json.dumps(steps, ensure_ascii=False), "--out", str(OUT / f"{name}.png"))
        done = shot.get("actions") or []
        if not done or done[0]["ok"]:
            break
        time.sleep(2)
    bad = [a for a in done if not a["ok"]]
    if bad or shot.get("errors"):
        sys.exit(f"{name}: {bad} {shot.get('errors')}")

def check(what, good):
    print(("ok    " if good else "FAIL  ") + what, flush=True)
    if not good:
        sys.exit(1)

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--board", required=True); p.add_argument("--title", required=True)
    p.add_argument("--description-file", required=True); p.add_argument("--lang", choices=WORDS, default="zh")
    p.add_argument("--start", action="store_true"); p.add_argument("--branch", default="")
    p.add_argument("--project"); p.add_argument("--agent", default="claude")
    p.add_argument("--surface", choices=["chat", "terminal"], default="chat")
    a = p.parse_args()
    if a.start and not a.project:
        p.error("--start needs --project")
    w, text = WORDS[a.lang], pathlib.Path(a.description_file).read_text().strip()
    OUT.mkdir(parents=True, exist_ok=True)
    print("orca", subprocess.run(["orca", "--version"], capture_output=True, text=True, timeout=30).stdout.strip(), sys.platform, a.surface if a.start else "no agent")
    board = a.board
    check("the board is open", any(b["id"] == board for b in trello("boards.list")))
    before = trello("board.get", boardId=board)
    check("the board has two lists and no card with this title", len(before["lists"]) > 1 and all(c["name"] != a.title for c in before["cards"]))
    project = [p for p in worker("projects.list")["projects"] if p["name"] == a.project] if a.start else []
    check("one project has that name", len(project) == 1) if a.start else None
    first, second = before["lists"][:2]
    pick = {"select": {"label": w["board"]}, "value": board}

    act("1-add", pick, {"toggle": {"type": "Collapsible", "label": w["new"]}}, {"select": {"label": w["list"]}, "value": first["id"]},
        {"type": {"label": w["title"]}, "text": a.title}, {"type": {"label": w["desc"]}, "text": text}, {"press": {"type": "Button", "text": w["add"]}})
    known = {c["id"] for c in before["cards"]}
    added = [c for c in trello("board.get", boardId=board)["cards"] if c["id"] not in known]
    check("the panel added exactly one card", len(added) == 1 and added[0]["name"] == a.title and added[0]["listId"] == first["id"])
    card = added[0]["id"]
    check("Trello has the whole description", trello("card.get", cardId=card)["description"].strip() == text)

    open_card = {"press": {"type": "ListItem", "label": a.title}}
    act("2-move", pick, open_card, {"select": {"label": w["move"]}, "value": second["id"]})
    check(f"the panel moved it to {second['name']}", trello("card.get", cardId=card)["listId"] == second["id"])

    if a.start:
        listed = lambda: json.loads(subprocess.run(["orca", "worktree", "ps", "--json"], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=30).stdout)["result"]["worktrees"]
        running = lambda rows: {x["address"] for r in rows for x in r["agents"]}
        before_rows = listed()
        old = {r["identity"]["key"] for r in before_rows}
        branch = [{"type": {"label": w["branch"]}, "text": a.branch}] if a.branch else []
        act("3-start", pick, open_card, {"select": {"label": w["project"]}, "value": f"{project[0]['hostId'] or ''}|{project[0]['id']}"},
            {"select": {"label": w["agent"]}, "value": a.agent},
            {"select": {"label": w["surface"]}, "value": a.surface}, *branch, {"press": {"type": "Button", "text": w["start"]}})
        workspace, until = None, time.time() + 45
        while not workspace and time.time() < until:
            now = trello("card.get", cardId=card)
            workspace = now["workspaceId"] if not now["agentPending"] else None
            time.sleep(2)
        check("the panel started a workspace and its agent for the card", bool(workspace))
        rows = listed()
        check("exactly one workspace was made", ["identity:" + r["identity"]["key"] for r in rows if r["identity"]["key"] not in old] == [workspace])
        agents = next(r for r in rows if "identity:" + r["identity"]["key"] == workspace)["agents"]
        check("exactly one agent was started in all of Orca", len(running(rows) - running(before_rows)) == 1)
        chats = [x["address"].startswith("orca_session_id:") for x in agents]
        check(f"exactly one agent runs, in a {a.surface}", chats == [a.surface == "chat"])
        if a.surface == "chat":
            # A chat can be listed as working although its agent was never started.
            answered = False
            for _ in range(20):
                out = subprocess.run(["orca", "agent", "read", agents[0]["orcaSessionId"], "--json"], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=30).stdout
                answered = any(e.get("kind", "message") in ("message", "tool", "approval", "question") and (e.get("role") == "assistant" or not e.get("role") and e.get("kind", "message") != "message") for e in json.loads(out)["result"]["entries"])
                if answered:
                    break
                time.sleep(2)
            check("the agent answers in the chat", answered)
            told = json.loads(out)["result"]["entries"][0].get("text") or ""
            check("the chat begins with the card", told.strip() == trello("card.get", cardId=card)["prompt"].strip())
    print("card", card)

try:
    main()
finally:
    if hidden:
        visible(True)

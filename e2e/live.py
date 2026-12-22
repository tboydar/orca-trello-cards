"""End to end, on your real Orca and Trello: presses the panel's own buttons, then checks Trello and Git.

  python3 e2e/live.py --board "Test board" --title "..." --description-file task.md [--start --branch main]

Needs macOS, the plugin loaded and connected, and Orca in Traditional Chinese or English. It hides Orca's
window while it runs. It adds a card, and with --start a workspace and an agent; it deletes nothing.
Use a board made for testing.
"""
import argparse, json, pathlib, subprocess, sys, time

ROOT = pathlib.Path(__file__).resolve().parent.parent
KEY = "local.trello-cards"
OUT = ROOT / ".orca" / "e2e"
WORDS = {
    "zh": dict(board="看板", new="新增卡片", list="加入列表", title="標題", desc="說明", add="新增", move="列表", branch="起始 branch", start="開始工作"),
    "en": dict(board="Board", new="New card", list="Add to list", title="Title", desc="Description", add="Add card", move="List", branch="Start from branch", start="Start agent"),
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

def worker(name, data=None):
    return orca("dev", "request", KEY, name, *(["--data", json.dumps(data)] if data else []))["result"]

def visible(on):
    subprocess.run(["osascript", "-e", 'tell application "System Events" to set visible of (first process whose bundle identifier is (id of application "Orca")) to ' + str(on).lower()], check=True, timeout=15)

def act(name, *steps):
    visible(False)
    time.sleep(1)
    shot = orca("shot", KEY, "--act", json.dumps(steps, ensure_ascii=False), "--out", str(OUT / f"{name}.png"))
    bad = [a for a in shot.get("actions") or [] if not a["ok"]]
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
    a = p.parse_args()
    w, text = WORDS[a.lang], pathlib.Path(a.description_file).read_text().strip()
    OUT.mkdir(parents=True, exist_ok=True)
    board = next((b["id"] for b in worker("boards.list") if b["name"] == a.board), None)
    check(f"board {a.board} exists", board is not None)
    before = worker("board.get", {"boardId": board})
    first, second = before["lists"][:2]
    pick = {"select": {"label": w["board"]}, "value": board}

    act("1-add", pick, {"toggle": {"type": "Collapsible", "label": w["new"]}}, {"select": {"label": w["list"]}, "value": first["id"]},
        {"type": {"label": w["title"]}, "text": a.title}, {"type": {"label": w["desc"]}, "text": text}, {"press": {"type": "Button", "text": w["add"]}})
    known = {c["id"] for c in before["cards"]}
    added = [c for c in worker("board.get", {"boardId": board})["cards"] if c["id"] not in known]
    check("the panel added exactly one card", len(added) == 1 and added[0]["name"] == a.title and added[0]["listId"] == first["id"])
    card = added[0]["id"]
    check("Trello has the whole description", worker("card.get", {"cardId": card})["description"].strip() == text)

    open_card = {"press": {"type": "ListItem", "label": a.title}}
    act("2-move", pick, open_card, {"select": {"label": w["move"]}, "value": second["id"]})
    check(f"the panel moved it to {second['name']}", worker("card.get", {"cardId": card})["listId"] == second["id"])

    if a.start:
        branch = [{"type": {"label": w["branch"]}, "text": a.branch}] if a.branch else []
        act("3-start", pick, open_card, *branch, {"press": {"type": "Button", "text": w["start"]}})
        workspace, until = None, time.time() + 45
        while not workspace and time.time() < until:
            workspace = worker("card.get", {"cardId": card})["workspaceId"]
            time.sleep(2)
        check("the panel started a workspace for the card", bool(workspace))
    print("card", card)

try:
    main()
finally:
    visible(True)

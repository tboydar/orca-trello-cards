"""Composes the cover and screenshots from `orca plugin shot --scenario showcase` captures.

Orca draws scenarios without images, so the band and seal go back where the live panel shows them.
Usage: python3 design/store.py <folder with s-board-dark.png, s-card-dark.png and the light pair>
"""
import pathlib, subprocess, sys, tempfile
ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = pathlib.Path(sys.argv[1]).resolve()
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
uri = lambda p: pathlib.Path(p).as_uri()

def panel(kind, theme, x, y):
    shot, bg = uri(SHOTS / f"s-{kind}-{theme}.png"), {"dark": "#171717", "light": "#fafafa"}[theme]
    return (f'<div class="p" style="left:{x}px;top:{y}px;background:{bg}">'
            f'<i style="top:73px;height:32px;background:url({shot}) 0 -279px"></i><i style="top:119px;height:534px;background:url({shot}) 0 -317px"></i>'
            f'<b style="background:{bg}"></b><img src="{uri(ROOT / f"assets/band-{theme}.png")}" style="left:12px;top:12px;width:453px;border-radius:6px">'
            f'<img src="{uri(ROOT / "assets/icon.png")}" style="left:12px;top:65px;width:48px"></div>')

def save(name, w, h, bg, body):
    with tempfile.TemporaryDirectory() as d:
        page = pathlib.Path(d, "p.html")
        page.write_text(f'''<meta charset=utf-8><style>*{{margin:0;box-sizing:border-box}}body{{width:{w}px;height:{h}px;background:{bg};position:relative;overflow:hidden;font-family:-apple-system,sans-serif}}
.p{{position:absolute;width:477px;height:653px;border-radius:12px;overflow:hidden;box-shadow:0 0 0 1px #8884,0 24px 60px #0007}}.p>*{{position:absolute;left:0;width:477px}}.p b{{left:12px;top:73px;width:50px;height:32px}}
.t{{position:absolute;color:#E6DAC2}}h1{{font-size:68px;line-height:1.05;letter-spacing:-1.5px}}p{{font-size:25px;line-height:1.45;color:#B9C4C1;margin-top:26px}}</style>{body}''')
        subprocess.run([CHROME, "--headless", "--disable-gpu", "--hide-scrollbars", "--allow-file-access-from-files", f"--user-data-dir={d}/u", f"--window-size={w},{h}",
                        f"--screenshot={ROOT / 'assets' / name}", page.as_uri()], check=True, capture_output=True, timeout=40)

band = f'<div style="position:absolute;left:0;bottom:0;width:100%;height:118px;background:url({uri(ROOT / "assets/band-dark.png")}) 0 0/1298px 118px"></div>'
save("cover.png", 1600, 1000, "#101A1D", band + f'<div class="t" style="left:80px;top:236px;width:400px"><h1>Trello Cards</h1><p>Your boards in Orca\'s sidebar. Pick a card and hand it to a coding agent.</p><p style="font-size:18px">Unofficial. Not affiliated with Trello or Atlassian.</p></div>' + panel("board", "dark", 540, 110) + panel("card", "dark", 1045, 110))
for theme, bg in (("dark", "#101A1D"), ("light", "#E9E2D3")):
    save(f"screenshot-{theme}.png", 1280, 800, bg, panel("board", theme, 143, 73) + panel("card", theme, 660, 73))

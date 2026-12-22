"""Draws assets/*.png: original artwork, no fonts or outside images. Usage: python3 design/render.py"""
import math, pathlib, subprocess, tempfile
ROOT = pathlib.Path(__file__).resolve().parent.parent
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
CREAM = "#E6DAC2"
# Dark: a night-green glaze with muted colours, so the band stays quieter than the cards.
DARK = ("#18262A", "#0F1A1D", "#9C3B32", "#BE7568", "#2F6F61", "#55897A", "#557D93", "#A98240")
LIGHT = ("#F6EEDC", "#CDBF9F", "#B8322A", "#E58A7B", "#1F7A6B", "#6FAF8F", "#23496B", "#E0A83A")

def use(palette):
    global GLAZE, GROUT, RED, ROSE, JADE, LEAF, BLUE, GOLD
    GLAZE, GROUT, RED, ROSE, JADE, LEAF, BLUE, GOLD = palette

def petals(n, r, w, h, fill, turn=0):
    return "".join(f'<ellipse cy="{-r}" rx="{w}" ry="{h}" fill="{fill}" transform="rotate({turn + 360 / n * i})"/>' for i in range(n))

def flower():
    return (f'<g transform="translate(80 80)">{petals(4, 47, 8, 21, JADE, 45)}{petals(4, 45, 3, 14, LEAF, 45)}'
            f'{petals(8, 23, 11, 15, RED)}{petals(8, 20, 6, 10, ROSE)}<circle r="11" fill="{GOLD}"/><circle r="5" fill="{RED}"/></g>')

def lattice():
    # Iron window-grille curls
    c = "".join(f'<g transform="rotate({90 * i})"><path d="M0 -12C22 -18 26 -46 8 -50C-6 -53 -12 -36 0 -34" fill="none" stroke="{BLUE}" stroke-width="7" stroke-linecap="round"/>'
                f'<circle cx="30" cy="-30" r="6" fill="{RED}"/></g>' for i in range(4))
    return f'<g transform="translate(80 80)">{c}<circle r="12" fill="{GOLD}"/></g>'

def tile(x, art, corner):
    q = "".join(f'<g transform="translate({cx} {cy})"><circle r="30" fill="{corner}"/><circle r="21" fill="{GLAZE}"/><circle r="12" fill="{GOLD}"/></g>' for cx in (0, 160) for cy in (0, 160))
    return (f'<svg x="{x}" width="160" height="160" viewBox="0 0 160 160"><rect width="160" height="160" fill="{GLAZE}"/>{q}{art}'
            f'<rect x="1" y="1" width="158" height="158" fill="none" stroke="{GROUT}" stroke-width="3"/></svg>')

def band():
    return "".join(tile(160 * i, *((flower(), JADE) if i % 2 == 0 else (lattice(), BLUE))) for i in range(11))

def seal():
    # The character for "card", cut from strokes like a carved seal
    s = "M256 122V250M256 178H350M126 250H386M256 250V392M288 302L342 342"
    return (f'<path d="M58 34L452 28L484 60L480 450L452 482L62 484L30 454L34 58Z" fill="{RED}" stroke="{RED}" stroke-width="16" stroke-linejoin="round"/>'
            f'<rect x="58" y="58" width="396" height="396" rx="10" fill="none" stroke="{CREAM}" stroke-width="10"/>'
            f'<path d="{s}" fill="none" stroke="{CREAM}" stroke-width="40" stroke-linecap="square"/>')

def save(name, w, h, body):
    with tempfile.TemporaryDirectory() as d:
        page = pathlib.Path(d, "p.html")
        page.write_text(f'<style>*{{margin:0}}svg{{display:block}}</style><svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">{body}</svg>')
        subprocess.run([CHROME, "--headless", "--disable-gpu", "--hide-scrollbars", "--default-background-color=00000000", f"--user-data-dir={d}/u",
                        f"--window-size={w},{h}", f"--screenshot={ROOT / 'assets' / name}", page.as_uri()], check=True, capture_output=True, timeout=40)

use(LIGHT)
save("band-light.png", 1760, 160, band())
use(DARK)
save("band-dark.png", 1760, 160, band())
save("icon.png", 512, 512, seal())

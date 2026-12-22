"""9.12 brand: the white loop with a larger SkinFair mark at the top left, on a glossy midnight-navy tile (theme 3).

    python scripts/make_icons_912.py

Makes, from one drawing: favicon.svg/.ico, PWA icons (any + maskable), apple-touch icon, iOS launch images,
Android launcher icons (legacy, round, adaptive foreground/background, monochrome), the Android 12 splash icon,
the notification icon and the older splash images, and the desktop icons (png, ico, icns, Linux sizes).
Renders with the Chromium that Playwright uses (scripts/render_svgs.cjs)."""
from __future__ import annotations

import json
import subprocess
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
PUB, DESK = ROOT / "frontend" / "public", ROOT / "desktop" / "build"
RES = ROOT / "frontend" / "android" / "app" / "src" / "main" / "res"
LOOP = (Path(__file__).parent / "brand_loop_path.txt").read_text().strip()
SF = ('<path d="M46.2 0.9 L0.0 38.7 L0.0 52.8 L32.7 27.0 L33.0 44.7 L46.2 54.7 Z"/>'
      '<path d="M99.7 0.0 L65.7 27.0 L65.1 11.0 L51.6 0.3 L51.6 53.1 L99.7 15.4 Z"/>')
NAVY = ("#22304F", "#0B1122", "#000000")
SPLASH_BG, SPLASH_INK, SPLASH_SUB = "#070B16", "#FFFFFF", "#9AA6BF"
# the composition in 1024 units: the loop (centred) and the SkinFair mark in the top-left corner
LOOP_T = "translate(512 512) scale(0.99) translate(-510.5 -497)"
MARK_X, MARK_Y, MARK_S = 100, 112, 2.12   # 9.11: 118, 132, 1.75 (about 2 px bigger on a phone home screen)
MARK_T = f"translate({MARK_X} {MARK_Y}) scale({MARK_S})"
COMP_C = (500.8, 459.0)          # centre of the composition's bounding box


def defs(p: str, shadow=True) -> str:
    a, b, c = NAVY
    return (f'<defs><linearGradient id="{p}t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{a}"/>'
            f'<stop offset=".5" stop-color="{b}"/><stop offset="1" stop-color="{c}"/></linearGradient>'
            f'<linearGradient id="{p}w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/>'
            f'<stop offset=".6" stop-color="#F2F4F8"/><stop offset="1" stop-color="#C5CDD9"/></linearGradient>'
            f'<radialGradient id="{p}s" cx=".5" cy=".28" r=".65"><stop offset="0" stop-color="#fff" stop-opacity=".14"/>'
            f'<stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>'
            f'<linearGradient id="{p}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".20"/>'
            f'<stop offset=".6" stop-color="#fff" stop-opacity=".04"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>'
            f'<radialGradient id="{p}l" cx=".5" cy="1.02" r=".62"><stop offset="0" stop-color="#4F7BFF" stop-opacity=".16"/>'
            f'<stop offset="1" stop-color="#5B8CFF" stop-opacity="0"/></radialGradient>'
            f'<linearGradient id="{p}r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".62"/>'
            f'<stop offset=".45" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-color="#9DB6FF" stop-opacity=".30"/></linearGradient>'
            + (f'<filter id="{p}f" x="-25%" y="-25%" width="150%" height="160%"><feDropShadow dx="0" dy="18" '
               f'stdDeviation="22" flood-color="#000" flood-opacity=".62"/></filter>' if shadow else '')
            + f'<clipPath id="{p}c"><rect width="1024" height="1024" rx="230"/></clipPath></defs>')


def comp(p: str, shadow=True, fill=None) -> str:
    w = fill or f"url(#{p}w)"
    f = f' filter="url(#{p}f)"' if shadow else ''
    return (f'<g transform="{LOOP_T}"><path{f} fill-rule="evenodd" fill="{w}" d="{LOOP}"/></g>'
            f'<g transform="{MARK_T}" fill="{w}" stroke="{w}" stroke-width="1.6" stroke-linejoin="round">{SF}</g>')


def bg(p: str) -> str:
    return (f'<rect width="1024" height="1024" fill="url(#{p}t)"/><rect width="1024" height="1024" fill="url(#{p}l)"/>'
            f'<rect width="1024" height="1024" fill="url(#{p}s)"/>')


def gloss(p: str) -> str:   # the glassy top highlight, over everything
    return f'<path d="M0 0H1024V418C780 500 260 500 0 418Z" fill="url(#{p}g)"/>'


def fit(scale: float) -> str:   # the composition scaled about its centre into the middle of the canvas
    return f"translate(512 512) scale({scale}) translate({-COMP_C[0]} {-COMP_C[1]})"


def svg(body: str, p="i", shadow=True) -> str:
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">{defs(p, shadow)}{body}</svg>'


def tile(p="i", shadow=True) -> str:        # rounded app icon with a light rim
    return svg(f'<g clip-path="url(#{p}c)">{bg(p)}{comp(p, shadow)}{gloss(p)}</g>'
               f'<rect x="8" y="8" width="1008" height="1008" rx="223" fill="none" stroke="url(#{p}r)" stroke-width="12"/>', p, shadow)


def square(scale=1.0, p="i") -> str:        # full bleed (maskable, round, store)
    inner = comp(p) if scale == 1.0 else f'<g transform="{fit(scale)}">{comp(p)}</g>'
    return svg(bg(p) + inner + gloss(p), p)


def fg(scale: float, p="i") -> str:          # adaptive foreground: transparent, inside the safe zone
    return svg(f'<g transform="{fit(scale)}">{comp(p)}</g>', p)


def circle(scale: float, p="i") -> str:
    return svg(f'<clipPath id="{p}o"><circle cx="512" cy="512" r="512"/></clipPath><g clip-path="url(#{p}o)">{bg(p)}'
               f'<g transform="{fit(scale)}">{comp(p)}</g>{gloss(p)}</g>', p)


def img(s: str, w: int, h: int | None = None) -> str:
    h = h or w
    return f'<div style="width:{w}px;height:{h}px">{s.replace("<svg ", f"<svg width={chr(34)}{w}{chr(34)} height={chr(34)}{h}{chr(34)} ", 1)}</div>'


def splash_html(w: int, h: int) -> str:
    s = int(min(w, h) * 0.24)
    return (f'<div style="width:{w}px;height:{h}px;background:{SPLASH_BG};position:relative;font-family:Urbanist,Inter,'
            f'\'Segoe UI\',Roboto,Arial,sans-serif;overflow:hidden">'
            f'<div style="position:absolute;left:50%;top:42%;width:{s*2.6}px;height:{s*2.6}px;transform:translate(-50%,-50%);'
            f'background:radial-gradient(circle,rgba(91,140,255,.30),rgba(91,140,255,0) 65%)"></div>'
            f'<div style="position:absolute;left:{(w-s)//2}px;top:{int(h*0.42-s/2)}px;width:{s}px;height:{s}px;'
            f'filter:drop-shadow(0 {s//14}px {s//8}px rgba(0,0,0,.6))">{img(tile("sp"), s)}</div>'
            f'<div style="position:absolute;left:0;right:0;top:{int(h*0.42+s*0.66)}px;text-align:center;color:{SPLASH_INK};'
            f'font-weight:700;font-size:{int(s*0.30)}px;letter-spacing:-.01em">SkinFair</div>'
            f'<div style="position:absolute;left:0;right:0;top:{int(h*0.42+s*1.06)}px;text-align:center;color:{SPLASH_SUB};'
            f'font-size:{max(10,int(s*0.115))}px">Fair, explainable skin-lesion insights</div></div>')


def android_group_comp(scale: float, fill: str, evenodd=True, mark=True, view=108) -> str:
    """The composition as Android vector paths: outer scale to the viewport, then the same transforms as the SVG."""
    k = view / 1024
    tx, ty = 512 - scale * COMP_C[0], 512 - scale * COMP_C[1]
    loop = (f'<group android:translateX="{512-0.99*510.5:.2f}" android:translateY="{512-0.99*497:.2f}" android:scaleX="0.99" android:scaleY="0.99">'
            f'<path android:fillColor="{fill}" android:fillType="{"evenOdd" if evenodd else "nonZero"}" android:pathData="{LOOP}"/></group>')
    m = (f'<group android:translateX="{MARK_X}" android:translateY="{MARK_Y}" android:scaleX="{MARK_S}" android:scaleY="{MARK_S}">'
         f'<path android:fillColor="{fill}" android:pathData="M46.2,0.9 L0,38.7 L0,52.8 L32.7,27 L33,44.7 L46.2,54.7 Z"/>'
         f'<path android:fillColor="{fill}" android:pathData="M99.7,0 L65.7,27 L65.1,11 L51.6,0.3 L51.6,53.1 L99.7,15.4 Z"/></group>') if mark else ''
    return (f'<group android:scaleX="{k:.6f}" android:scaleY="{k:.6f}"><group android:translateX="{tx:.2f}" android:translateY="{ty:.2f}" '
            f'android:scaleX="{scale}" android:scaleY="{scale}">{loop}{m}</group></group>')


def main() -> None:
    jobs: list[dict] = []
    tmp = Path(tempfile.mkdtemp())
    add = lambda html, w, h, out: jobs.append({"html": html, "w": w, "h": h, "out": str(out)})
    # web
    (PUB / "favicon.svg").write_text(tile("f", shadow=False))
    for n in (48, 72, 96, 128, 144, 152, 192, 256, 384, 512):
        add(img(tile(), n), n, n, PUB / "icons" / f"icon-{n}.png")
    for n in (192, 512):
        add(img(square(0.79), n), n, n, PUB / "icons" / f"maskable-{n}.png")       # 80 % safe zone
    add(img(square(0.86), 180), 180, 180, PUB / "icons" / "apple-touch-icon.png")
    add(img(tile(shadow=False), 32), 32, 32, PUB / "icons" / "favicon-32.png")
    for n in (16, 32, 48, 64, 128, 256):
        add(img(tile(shadow=n >= 64), n), n, n, tmp / f"ico-{n}.png")
    for f in sorted((PUB / "splash").glob("splash-*.png")):
        w, h = map(int, f.stem.split("-")[1].split("x"))
        add(splash_html(w, h), w, h, f)
    # desktop
    add(img(tile(), 1024), 1024, 1024, DESK / "icon.png")
    for n in (16, 32, 48, 64, 128, 256, 512, 1024):
        add(img(tile(shadow=n >= 64), n), n, n, DESK / "icons" / f"{n}x{n}.png")
    if (DESK / "splash.png").exists():
        w, h = Image.open(DESK / "splash.png").size
        add(splash_html(w, h), w, h, DESK / "splash.png")
    # android launcher (legacy tile, round, adaptive layers)
    for d, n in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
        add(img(tile(), n), n, n, RES / f"mipmap-{d}" / "ic_launcher.png")
        add(img(circle(0.74), n), n, n, RES / f"mipmap-{d}" / "ic_launcher_round.png")
        f = n * 108 // 48
        add(img(fg(0.63), f), f, f, RES / f"mipmap-{d}" / "ic_launcher_foreground.png")
        add(img(svg(bg("b"), "b"), f), f, f, RES / f"mipmap-{d}" / "ic_launcher_background.png")
    for f in sorted(RES.glob("drawable*/splash.png")):
        w, h = Image.open(f).size
        add(splash_html(w, h), w, h, f)
    jf = tmp / "jobs.json"
    jf.write_text(json.dumps(jobs))
    subprocess.run(["node", str(Path(__file__).parent / "render_svgs.cjs"), str(jf)], check=True, cwd=ROOT / "frontend")
    # favicon.ico / icon.ico / icon.icns from the rendered sizes
    ims = [Image.open(tmp / f"ico-{n}.png") for n in (16, 32, 48, 64, 128, 256)]
    ims[-1].save(PUB / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)], append_images=ims[:3])
    ims[-1].save(DESK / "icon.ico", sizes=[(n, n) for n in (16, 32, 48, 64, 128, 256)], append_images=ims[:-1])
    Image.open(DESK / "icon.png").save(DESK / "icon.icns")
    # android vectors: adaptive icon, monochrome (Android 13 themed icons), Android 12 splash icon, notification icon
    A = 'xmlns:android="http://schemas.android.com/apk/res/android"'
    for name in ("ic_launcher", "ic_launcher_round"):
        (RES / "mipmap-anydpi-v26" / f"{name}.xml").write_text(
            '<?xml version="1.0" encoding="utf-8"?>\n<!-- 9.12: glossy navy tile, white loop, SkinFair mark (scripts/make_icons_912.py) -->\n'
            f'<adaptive-icon {A}>\n    <background android:drawable="@mipmap/ic_launcher_background"/>\n'
            '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n'
            '    <monochrome android:drawable="@drawable/ic_launcher_monochrome"/>\n</adaptive-icon>\n')
    (RES / "drawable" / "ic_launcher_monochrome.xml").write_text(
        f'<?xml version="1.0" encoding="utf-8"?>\n<vector {A} android:width="108dp" android:height="108dp" '
        f'android:viewportWidth="108" android:viewportHeight="108">{android_group_comp(0.63, "#FFFFFFFF")}</vector>\n')
    (RES / "drawable" / "ic_stat_skinfair.xml").write_text(
        f'<?xml version="1.0" encoding="utf-8"?>\n<!-- Status-bar icon: the SkinFair loop (white; Android tints it) -->\n'
        f'<vector {A} android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">'
        f'<group android:scaleX="0.023438" android:scaleY="0.023438"><group android:translateX="-136.3" android:translateY="-119.2" '
        f'android:scaleX="1.27" android:scaleY="1.27"><path android:fillColor="#FFFFFFFF" android:fillType="evenOdd" '
        f'android:pathData="{LOOP}"/></group></group></vector>\n')
    a, b, c = NAVY
    tile_vec = (f'<group android:translateX="84" android:translateY="84" android:scaleX="0.117188" android:scaleY="0.117188">'
                f'<path android:pathData="M230,0 L794,0 Q1024,0 1024,230 L1024,794 Q1024,1024 794,1024 L230,1024 Q0,1024 0,794 L0,230 Q0,0 230,0 Z">'
                f'<aapt:attr name="android:fillColor"><gradient android:type="linear" android:startX="0" android:startY="0" '
                f'android:endX="0" android:endY="1024"><item android:offset="0" android:color="{a}"/><item android:offset="0.5" '
                f'android:color="{b}"/><item android:offset="1" android:color="{c}"/></gradient></aapt:attr></path>'
                f'<group android:translateX="{512-0.99*510.5:.2f}" android:translateY="{512-0.99*497:.2f}" android:scaleX="0.99" android:scaleY="0.99">'
                f'<path android:fillColor="#FFFFFF" android:fillType="evenOdd" android:pathData="{LOOP}"/></group>'
                f'<group android:translateX="{MARK_X}" android:translateY="{MARK_Y}" android:scaleX="{MARK_S}" android:scaleY="{MARK_S}">'
                '<path android:fillColor="#FFFFFF" android:pathData="M46.2,0.9 L0,38.7 L0,52.8 L32.7,27 L33,44.7 L46.2,54.7 Z"/>'
                '<path android:fillColor="#FFFFFF" android:pathData="M99.7,0 L65.7,27 L65.1,11 L51.6,0.3 L51.6,53.1 L99.7,15.4 Z"/></group></group>')
    for d in ("drawable", "drawable-night"):
        (RES / d / "splash_logo.xml").write_text(
            f'<?xml version="1.0" encoding="utf-8"?>\n<!-- Android 12+ start screen: the 9.12 SkinFair icon in the middle -->\n'
            f'<vector {A} xmlns:aapt="http://schemas.android.com/aapt" android:width="288dp" android:height="288dp" '
            f'android:viewportWidth="288" android:viewportHeight="288">{tile_vec}</vector>\n')
    print(f"rendered {len(jobs)} images")


if __name__ == "__main__":
    main()

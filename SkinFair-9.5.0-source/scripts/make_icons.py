"""Generate every app icon and splash screen from the four-petal logo (no SVG renderer needed).

    python scripts/make_icons.py

Writes:
  frontend/public/icons/        PWA icons (any + maskable), apple-touch-icon, favicons
  frontend/public/splash/       iOS launch images (apple-touch-startup-image)
  desktop/build/                icon.png (1024), icon.ico (Windows), icon.icns (macOS), icons/NxN.png (Linux)
"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
PUB = ROOT / "frontend" / "public"
DESK = ROOT / "desktop" / "build"
LIGHT, DARK, FRAME, INK = (34, 197, 94), (21, 127, 70), (244, 246, 246), (17, 23, 20)
# petals on a 40x40 grid: (x, y, w, h, colour)
PETALS = [(15, 2, 10, 15, LIGHT), (15, 23, 10, 15, DARK), (2, 15, 15, 10, DARK), (23, 15, 15, 10, LIGHT)]
SS = 4  # supersampling for smooth edges


def logo(size: int) -> Image.Image:
    big = Image.new("RGBA", (size * SS, size * SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    k = size * SS / 40
    for x, y, w, h, c in PETALS:
        d.rounded_rectangle([x * k, y * k, (x + w) * k, (y + h) * k], radius=5 * k, fill=c + (255,))
    return big.resize((size, size), Image.LANCZOS)


def app_icon(size: int, pad: float = 0.18, radius: float = 0.22, bg=(255, 255, 255), maskable: bool = False) -> Image.Image:
    """Logo on a rounded tile. Maskable icons are full-bleed with the logo inside the 80% safe zone."""
    big = Image.new("RGBA", (size * SS, size * SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    if maskable:
        d.rectangle([0, 0, size * SS, size * SS], fill=bg + (255,))
        pad = 0.27
    else:
        d.rounded_rectangle([0, 0, size * SS - 1, size * SS - 1], radius=int(size * SS * radius), fill=bg + (255,))
    inner = int(size * SS * (1 - 2 * pad))
    big.alpha_composite(logo(inner // SS).resize((inner, inner), Image.LANCZOS), (int(size * SS * pad), int(size * SS * pad)))
    return big.resize((size, size), Image.LANCZOS)


def font(px: int):
    for f in (ROOT / "frontend/node_modules/@fontsource-variable/urbanist/files/urbanist-latin-wght-normal.woff2",
              Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")):
        try:
            return ImageFont.truetype(str(f), px)
        except OSError:
            continue
    return ImageFont.load_default()


def splash(w: int, h: int) -> Image.Image:
    img = Image.new("RGB", (w, h), FRAME)
    s = int(min(w, h) * 0.22)
    mark = logo(s)
    img.paste(mark, ((w - s) // 2, int(h * 0.42 - s / 2)), mark)
    d = ImageDraw.Draw(img)
    f = font(int(s * 0.32))
    text = "SkinFair"
    tw = d.textlength(text, font=f)
    d.text(((w - tw) / 2, h * 0.42 + s * 0.62), text, fill=INK, font=f)
    f2 = font(int(s * 0.13))
    sub = "Fair, explainable skin-lesion insights"
    d.text(((w - d.textlength(sub, font=f2)) / 2, h * 0.42 + s * 1.05), sub, fill=(110, 119, 115), font=f2)
    return img


# iPhone / iPad portrait launch sizes (px) and their CSS device sizes + pixel ratio for the media queries
IOS = [(1290, 2796, 430, 932, 3), (1179, 2556, 393, 852, 3), (1284, 2778, 428, 926, 3), (1170, 2532, 390, 844, 3),
       (1125, 2436, 375, 812, 3), (1242, 2688, 414, 896, 3), (828, 1792, 414, 896, 2), (1242, 2208, 414, 736, 3),
       (750, 1334, 375, 667, 2), (640, 1136, 320, 568, 2), (2048, 2732, 1024, 1366, 2), (1668, 2388, 834, 1194, 2),
       (1640, 2360, 820, 1180, 2), (1620, 2160, 810, 1080, 2), (1536, 2048, 768, 1024, 2)]


def main() -> None:
    icons = PUB / "icons"
    icons.mkdir(parents=True, exist_ok=True)
    for n in (48, 72, 96, 128, 144, 152, 192, 256, 384, 512):
        app_icon(n).save(icons / f"icon-{n}.png")
    for n in (192, 512):
        app_icon(n, bg=FRAME, maskable=True).save(icons / f"maskable-{n}.png")
    app_icon(180, pad=0.16, radius=0, bg=(255, 255, 255)).convert("RGB").save(icons / "apple-touch-icon.png")
    logo(32).save(icons / "favicon-32.png")
    app_icon(256).save(PUB / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    (PUB / "favicon.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">'
        + "".join(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="5" fill="#{c[0]:02x}{c[1]:02x}{c[2]:02x}"/>'
                  for x, y, w, h, c in PETALS) + "</svg>\n")
    sp = PUB / "splash"
    sp.mkdir(exist_ok=True)
    links = []
    for w, h, cw, ch, r in IOS:
        splash(w, h).save(sp / f"splash-{w}x{h}.png", optimize=True)
        links.append(f'<link rel="apple-touch-startup-image" href="/splash/splash-{w}x{h}.png" media="(device-width: {cw}px) '
                     f'and (device-height: {ch}px) and (-webkit-device-pixel-ratio: {r}) and (orientation: portrait)" />')
    (sp / "links.html").write_text("\n".join(links) + "\n")

    DESK.mkdir(parents=True, exist_ok=True)
    big = app_icon(1024, pad=0.2)
    big.save(DESK / "icon.png")
    big.save(DESK / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    big.save(DESK / "icon.icns")
    (DESK / "icons").mkdir(exist_ok=True)
    for n in (16, 32, 48, 64, 128, 256, 512, 1024):
        app_icon(n, pad=0.2).save(DESK / "icons" / f"{n}x{n}.png")
    splash(900, 600).save(DESK / "splash.png")
    print("icons and splash screens written")


if __name__ == "__main__":
    main()

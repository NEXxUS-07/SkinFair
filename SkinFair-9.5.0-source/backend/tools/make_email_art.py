"""Draw the animated e-mail header (backend/email_art/header.gif) in the app's Ember look.

Black card, faint dot grid, the SF dot logo building dot by dot, the SkinFair wordmark sliding in, an orange pulse.
Frame 1 is the finished picture: Outlook on Windows shows only the first frame, so it still looks complete there.
Drawn at 2x and reduced for crisp edges; one shared palette keeps the file small.

    python tools/make_email_art.py
"""
from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = Path(__file__).resolve().parents[1] / "email_art" / "header.gif"
W, H, S = 600, 190, 2                      # shown size, supersampling
BG, ORANGE, ORANGE2, WHITE, GREY = (11, 11, 12), (255, 79, 26), (255, 122, 77), (255, 255, 255), (60, 60, 64)
FONT = "/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf"
FONT2 = "/usr/share/fonts/opentype/inter/Inter-SemiBold.otf"
GLYPHS = {"S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
          "F": ["11111", "10000", "10000", "11110", "10000", "10000", "10000"]}
CELL, OX, OY = 15, 40, 43                  # dot logo: cell size and origin (shown pixels)


def ease(t: float) -> float:              # easeOutBack: a small overshoot, like the app
    t = max(0.0, min(1.0, t))
    c = 1.70158
    return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2


def smooth(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


DOTS = [(gi, r, c, ch == "1") for gi, g in enumerate("SF") for r, row in enumerate(GLYPHS[g]) for c, ch in enumerate(row)]


def frame(t: float, glow: float) -> Image.Image:
    """t: seconds into the build (>= 2 means finished); glow: 0..1 pulse phase."""
    im = Image.new("RGB", (W * S, H * S), BG)
    # soft orange light, top right, breathing with the pulse
    light = Image.new("L", (W * S, H * S), 0)
    ld = ImageDraw.Draw(light)
    r = (150 + 18 * math.sin(glow * 2 * math.pi)) * S
    cx, cy = (W - 40) * S, -10 * S
    ld.ellipse([cx - r, cy - r, cx + r, cy + r], fill=120)
    light = light.filter(ImageFilter.GaussianBlur(60 * S))
    im = Image.composite(Image.new("RGB", im.size, ORANGE), im, light.point(lambda v: int(v * 0.55)))
    d = ImageDraw.Draw(im)
    for x in range(8, W, 16):                                 # faint dot grid
        for y in range(8, H, 16):
            d.ellipse([(x - .8) * S, (y - .8) * S, (x + .8) * S, (y + .8) * S], fill=(30, 30, 33))
    # the SF dot logo
    for gi, rr, c, on in DOTS:
        x = (OX + (gi * 6 + c) * CELL + CELL / 2) * S
        y = (OY + rr * CELL + CELL / 2) * S
        if not on:
            d.ellipse([x - 1.6 * S, y - 1.6 * S, x + 1.6 * S, y + 1.6 * S], fill=GREY)
            continue
        start = 0.05 + (gi * 6 + c) * 0.045 + rr * 0.03
        k = ease((t - start) / 0.35)
        if k <= 0:
            d.ellipse([x - 1.6 * S, y - 1.6 * S, x + 1.6 * S, y + 1.6 * S], fill=GREY)
            continue
        rad = 5.6 * S * k
        d.ellipse([x - rad, y - rad, x + rad, y + rad], fill=ORANGE if gi else WHITE)
    # pulse ring around the last dot of the F once it is built
    if t >= 2:
        x, y = (OX + 6 * CELL + CELL / 2) * S, (OY + CELL / 2) * S
        pr = (7 + 16 * glow) * S
        a = 1 - glow
        col = tuple(int(BG[i] + (ORANGE[i] - BG[i]) * a) for i in range(3))
        d.ellipse([x - pr, y - pr, x + pr, y + pr], outline=col, width=int(2 * S))
    # wordmark slides in from the right and sharpens
    k = smooth((t - 0.9) / 0.6)
    if k > 0:
        f1, f2 = ImageFont.truetype(FONT, 46 * S), ImageFont.truetype(FONT2, 13 * S)
        dx = (1 - k) * 26 * S
        col = tuple(int(BG[i] + (WHITE[i] - BG[i]) * k) for i in range(3))
        col2 = tuple(int(BG[i] + (ORANGE2[i] - BG[i]) * k) for i in range(3))
        x0 = 250 * S + dx
        d.text((x0, 60 * S), "SkinFair", font=f1, fill=col)
        d.text((x0 + 3 * S, 120 * S), "A I   S K I N   C H E C K", font=f2, fill=col2)
        d.ellipse([x0 - 11 * S, 125 * S, x0 - 3 * S, 133 * S], fill=col2)
    return im.resize((W, H), Image.LANCZOS)


def main() -> None:
    frames, durations = [frame(9, 0.0)], [1200]                # frame 1: finished (Outlook shows only this)
    for i in range(1, 9):                                       # fade the dots away quickly
        frames.append(frame(2 - i * 0.25, 0.0)); durations.append(45)
    for i in range(30):                                         # build: 2 s
        frames.append(frame(i / 15, 0.0)); durations.append(66)
    for i in range(18):                                         # two calm pulses, then loop
        frames.append(frame(9, (i % 9) / 9)); durations.append(110)
    sheet = Image.new("RGB", (W, H * 4))                        # one palette from the finished, fading and pulsing frames
    for i, k in enumerate((0, 22, 26, 45)):
        sheet.paste(frames[k], (0, H * i))
    pal = sheet.quantize(colors=96, method=Image.Quantize.MEDIANCUT)
    q = [f.quantize(palette=pal, dither=Image.Dither.NONE) for f in frames]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    q[0].save(OUT, save_all=True, append_images=q[1:], duration=durations, loop=0, optimize=True, disposal=1)
    print(OUT, f"{OUT.stat().st_size / 1024:.0f} KB, {len(q)} frames")


if __name__ == "__main__":
    main()

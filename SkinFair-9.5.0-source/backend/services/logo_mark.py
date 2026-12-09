"""The app logo mark (two angled strokes) for PDFs: the same shape as the app icon and the in-app logo."""
POLYGONS = [[(46.2, 0.9), (0.0, 38.7), (0.0, 52.8), (32.7, 27.0), (33.0, 44.7), (46.2, 54.7)], [(99.7, 0.0), (65.7, 27.0), (65.1, 11.0), (51.6, 0.3), (51.6, 53.1), (99.7, 15.4)]]   # x 0..100, y 0..55 (y down)


def draw_mark(c, x, y, width, color) -> None:
    """Draw the mark on a reportlab canvas with its lower-left corner at (x, y), ``width`` points wide."""
    k = width / 100
    c.setFillColor(color)
    for poly in POLYGONS:
        p = c.beginPath()
        for i, (px, py) in enumerate(poly):
            (p.moveTo if i == 0 else p.lineTo)(x + px * k, y + (55 - py) * k)
        p.close()
        c.drawPath(p, stroke=0, fill=1)

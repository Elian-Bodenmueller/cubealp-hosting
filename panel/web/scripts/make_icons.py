"""Generates Cubealp's icons and social share image into panel/web/public.

Original pixel art (grass cube + snowy peak = "Cube" + "Alp"); no Mojang assets.
Run:  python panel/web/scripts/make_icons.py
"""
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

PUBLIC = Path(__file__).resolve().parent.parent / "public"
FONT_PIXEL = PUBLIC / "fonts" / "PixelifySans.ttf"
FONT_BODY = Path("C:/Windows/Fonts/segoeuib.ttf")
FONT_TITLE = Path("C:/Windows/Fonts/seguibl.ttf")  # Segoe UI Black

GRASS = [(93, 158, 52), (106, 174, 59), (79, 138, 43), (118, 187, 67)]
DIRT = [(134, 96, 67), (121, 85, 58), (150, 108, 74), (95, 65, 43)]
STONE_L, STONE, STONE_D = (176, 182, 190), (138, 143, 152), (104, 109, 118)
SNOW, SNOW_SHADE = (255, 255, 255), (214, 226, 240)
OUTLINE = (24, 24, 24)


def icon16() -> Image.Image:
    rnd = random.Random(5)
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    px = img.load()
    # Mountain peak rising behind the cube (rows 0-6).
    for r in range(0, 7):
        left, right = 7 - r, 8 + r
        for c in range(max(left, 0), min(right, 15) + 1):
            if r <= 1:
                col = SNOW if c <= 7 else SNOW_SHADE
            elif r == 2 and left < c < right:
                col = SNOW if c <= 7 else SNOW_SHADE
            else:
                col = STONE_L if c < 7 else (STONE if c < 10 else STONE_D)
            px[c, r] = col + (255,)
        px[max(left, 0), r] = OUTLINE + (255,)
        px[min(right, 15), r] = OUTLINE + (255,)
    # The grass block (rows 5-15).
    for r in range(5, 16):
        for c in range(1, 15):
            if r in (5, 15) or c in (1, 14):
                px[c, r] = OUTLINE + (255,)
                continue
            grass_depth = 8 + (1 if c % 3 == 0 else 0)
            if r <= 6:
                col = GRASS[3] if r == 6 and c < 5 else rnd.choice(GRASS)
            elif r <= grass_depth:
                col = rnd.choice(GRASS[:3])
            else:
                col = rnd.choices(DIRT, [5, 4, 3, 2])[0]
            px[c, r] = col + (255,)
    return img


def scaled(img: Image.Image, size: int) -> Image.Image:
    return img.resize((size, size), Image.NEAREST)


def svg(img: Image.Image) -> str:
    px = img.load()
    rects = []
    for y in range(16):
        for x in range(16):
            r, g, b, a = px[x, y]
            if a:
                rects.append(f'<rect x="{x}" y="{y}" width="1" height="1" fill="#{r:02x}{g:02x}{b:02x}"/>')
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">'
            + "".join(rects) + "</svg>")


def og_image(icon: Image.Image) -> Image.Image:
    w, h = 1200, 630
    img = Image.new("RGB", (w, h))
    d = ImageDraw.Draw(img)
    for y in range(h):  # sky gradient
        t = y / h
        d.line([(0, y), (w, y)], fill=(int(58 + 85 * t), int(123 + 70 * t), int(213 + 32 * t)))
    rnd = random.Random(9)
    block = 30  # grass/dirt ground strip
    for x in range(0, w, block):
        for i, y in enumerate(range(h - 4 * block, h, block)):
            pal = GRASS if i == 0 else DIRT
            d.rectangle([x, y, x + block - 1, y + block - 1], fill=rnd.choice(pal))
    for cx, cy, cw in [(140, 90, 180), (860, 60, 240), (1010, 190, 150)]:  # blocky clouds
        d.rectangle([cx, cy, cx + cw, cy + 36], fill=(255, 255, 255))
        d.rectangle([cx + cw // 4, cy - 28, cx + cw * 3 // 4, cy], fill=(255, 255, 255))
    img.paste(scaled(icon, 288), (90, 120), scaled(icon, 288))

    title = ImageFont.truetype(str(FONT_TITLE), 120)
    body = ImageFont.truetype(str(FONT_BODY), 40)
    small = ImageFont.truetype(str(FONT_BODY), 32)
    tx = 430
    d.text((tx + 6, 96 + 6), "Cubealp", font=title, fill=(31, 63, 110))
    d.text((tx, 96), "Cubealp", font=title, fill=(255, 255, 255))
    lines = ["Minecraft server hosting", "One-click modpacks", "Share link for your friends"]
    for i, line in enumerate(lines):
        d.text((tx + 3, 262 + i * 52 + 3), line, font=body, fill=(31, 63, 110))
        d.text((tx, 262 + i * 52), line, font=body, fill=(255, 255, 255))
    d.rectangle([tx, 428, tx + 340, 482], fill=(60, 133, 39), outline=(0, 0, 0), width=3)
    d.text((tx + 20, 435), "From CHF 6 / month", font=small, fill=(255, 255, 255))
    return img


def main():
    icon = icon16()
    (PUBLIC / "favicon.svg").write_text(svg(icon), encoding="utf-8")
    scaled(icon, 48).save(PUBLIC / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    scaled(icon, 32).save(PUBLIC / "favicon-32.png")
    for size, name in [(180, "apple-touch-icon.png"), (192, "icon-192.png"), (512, "icon-512.png")]:
        # Phones crop corners/add masks - give the icon a solid sky background there.
        bg = Image.new("RGBA", (size, size), (90, 154, 230, 255))
        inner = scaled(icon, int(size * 0.75))
        off = (size - inner.width) // 2
        bg.paste(inner, (off, off), inner)
        bg.convert("RGB").save(PUBLIC / name)
    og_image(icon).save(PUBLIC / "og-image.png", optimize=True)
    print("icons written to", PUBLIC)


if __name__ == "__main__":
    main()

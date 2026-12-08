# -*- coding: utf-8 -*-
"""국장 단타 앱 아이콘 생성 (Pillow).
   python3 scripts/gen-icons.py  → public/icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png
"""
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public")
S = 4  # 슈퍼샘플링 배율
BG = (15, 23, 42, 255)      # #0F172A
CARD = (30, 41, 59, 255)    # #1E293B
BLUE = (59, 130, 246, 255)  # #3B82F6
LIGHT = (96, 165, 250, 255)  # #60A5FA
RED = (248, 113, 113, 255)  # #F87171
GRID = (51, 65, 85, 140)    # #334155


def rounded_mask(size, radius):
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return m


def draw_art(img, size, scale_hint=1.0):
    """차트(캔들 + 상승 라인)를 그린다. size는 실제 캔버스 크기."""
    d = ImageDraw.Draw(img, "RGBA")
    cx, cy = size / 2, size / 2

    # 은은한 그리드
    step = size / 7
    for i in range(1, 7):
        w = max(1, int(size * 0.004))
        d.line([(step * i, size * 0.24), (step * i, size * 0.78)], fill=GRID, width=w)
        d.line([(size * 0.22, step * i), (size * 0.80, step * i)], fill=GRID, width=w)

    # 캔들 5개 — 왼쪽 낮고 오른쪽 높은 상승 배열
    base = size * 0.74
    heights = [0.14, 0.22, 0.18, 0.32, 0.40]
    tops = [0.60, 0.55, 0.58, 0.47, 0.40]
    xs = [0.255, 0.365, 0.475, 0.585, 0.695]
    bw = size * 0.062
    for x, h, t in zip(xs, heights, tops):
        x0, x1 = cx + (x - 0.5) * size - bw / 2, cx + (x - 0.5) * size + bw / 2
        top = cy + (t - 0.5) * size
        bot = top + h * size
        col = LIGHT if t > 0.52 else BLUE
        d.rounded_rectangle([x0, top, x1, bot], radius=bw * 0.28, fill=(30, 41, 59, 255), outline=col, width=max(2, int(size * 0.012)))
        # 꼬리
        d.line([(cx + (x - 0.5) * size, top - size * 0.055), (cx + (x - 0.5) * size, top)], fill=col, width=max(2, int(size * 0.010)))
        d.line([(cx + (x - 0.5) * size, bot), (cx + (x - 0.5) * size, bot + size * 0.045)], fill=col, width=max(2, int(size * 0.010)))

    # 상승 추세선
    pts = [
        (cx + (0.235 - 0.5) * size, cy + (0.66 - 0.5) * size),
        (cx + (0.355 - 0.5) * size, cy + (0.56 - 0.5) * size),
        (cx + (0.475 - 0.5) * size, cy + (0.60 - 0.5) * size),
        (cx + (0.595 - 0.5) * size, cy + (0.44 - 0.5) * size),
        (cx + (0.735 - 0.5) * size, cy + (0.31 - 0.5) * size),
    ]
    d.line(pts, fill=RED, width=max(3, int(size * 0.022)), joint="curve")
    # 화살촉
    ax, ay = pts[-1]
    d.polygon([(ax, ay - size * 0.035), (ax + size * 0.052, ay + size * 0.012), (ax - size * 0.045, ay + size * 0.022)], fill=RED)


def make_icon(size, radius_ratio, inset_ratio):
    big = size * S
    canvas = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    inner = Image.new("RGBA", (big, big), BG)
    draw_art(inner, big)

    if inset_ratio > 0:
        # maskable: 배경은 꽉 차게, 그림은 가운데로
        bg = Image.new("RGBA", (big, big), BG)
        art_px = int(big * (1 - inset_ratio * 2))
        small = Image.new("RGBA", (art_px, art_px), (0, 0, 0, 0))
        base = Image.new("RGBA", (art_px, art_px), CARD)
        draw_art(base, art_px)
        r = int(art_px * 0.24)
        base.putalpha(rounded_mask(art_px, r))
        small.paste(base, (0, 0), base)
        off = (big - art_px) // 2
        bg.paste(small, (off, off), small)
        canvas = bg
    else:
        inner.putalpha(rounded_mask(big, int(big * radius_ratio)))
        canvas.paste(inner, (0, 0), inner)

    return canvas.resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(OUT, exist_ok=True)
    make_icon(512, 0.225, 0).save(os.path.join(OUT, "icon-512.png"))
    make_icon(192, 0.225, 0).save(os.path.join(OUT, "icon-192.png"))
    make_icon(512, 0.0, 0.14).save(os.path.join(OUT, "icon-maskable-512.png"))
    make_icon(180, 0.0, 0).convert("RGB").save(os.path.join(OUT, "apple-touch-icon.png"))
    make_icon(32, 0.20, 0).save(os.path.join(OUT, "favicon-32.png"))
    print("icons →", os.path.abspath(OUT))


if __name__ == "__main__":
    main()

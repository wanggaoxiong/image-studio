#!/usr/bin/env python3

from __future__ import annotations

import math
import shutil
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parent.parent
BUILD_DIR = ROOT / "build"
ICONSET_DIR = BUILD_DIR / "icon.iconset"
PNG_DIR = BUILD_DIR / "png"
WEB_PUBLIC_DIR = ROOT / "web" / "public"


def ensure_dirs() -> None:
    BUILD_DIR.mkdir(parents=True, exist_ok=True)
    ICONSET_DIR.mkdir(parents=True, exist_ok=True)
    PNG_DIR.mkdir(parents=True, exist_ok=True)
    WEB_PUBLIC_DIR.mkdir(parents=True, exist_ok=True)


def make_icon(size: int) -> Image.Image:
    scale = size / 1024
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    def box(x1: float, y1: float, x2: float, y2: float) -> tuple[int, int, int, int]:
        return (
            int(round(x1 * scale)),
            int(round(y1 * scale)),
            int(round(x2 * scale)),
            int(round(y2 * scale)),
        )

    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    shadow_draw = ImageDraw.Draw(shadow)
    shadow_draw.rounded_rectangle(
        box(120, 140, 904, 924),
        radius=int(214 * scale),
        fill=(81, 41, 22, 105),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=max(int(38 * scale), 2)))
    image.alpha_composite(shadow)

    panel = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    panel_draw = ImageDraw.Draw(panel)
    panel_draw.rounded_rectangle(
        box(132, 108, 892, 868),
        radius=int(196 * scale),
        fill=(251, 242, 231, 255),
    )
    image.alpha_composite(panel)

    gradient = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    grad_draw = ImageDraw.Draw(gradient)
    for idx in range(size):
      t = idx / max(size - 1, 1)
      r = int(179 + (226 - 179) * t)
      g = int(93 + (146 - 93) * t)
      b = int(47 + (198 - 47) * t)
      grad_draw.line([(0, idx), (size, idx)], fill=(r, g, b, 255))
    mask = Image.new("L", (size, size), 0)
    mask_draw = ImageDraw.Draw(mask)
    mask_draw.rounded_rectangle(
        box(150, 126, 874, 850),
        radius=int(184 * scale),
        fill=255,
    )
    gradient.putalpha(mask)
    image.alpha_composite(gradient)

    overlay = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    overlay_draw = ImageDraw.Draw(overlay)
    overlay_draw.ellipse(box(202, 134, 814, 650), fill=(255, 255, 255, 36))
    overlay = overlay.filter(ImageFilter.GaussianBlur(radius=max(int(18 * scale), 2)))
    image.alpha_composite(overlay)

    draw = ImageDraw.Draw(image)
    frame_color = (255, 246, 239, 235)
    frame_width = max(int(58 * scale), 4)
    corner = int(90 * scale)

    draw.line([box(268, 298, 420, 298)[:2], box(268, 298, 420, 298)[2:]], fill=frame_color, width=frame_width)
    draw.line([box(268, 298, 268, 450)[:2], box(268, 298, 268, 450)[2:]], fill=frame_color, width=frame_width)
    draw.line([box(604, 298, 756, 298)[:2], box(604, 298, 756, 298)[2:]], fill=frame_color, width=frame_width)
    draw.line([box(756, 298, 756, 450)[:2], box(756, 298, 756, 450)[2:]], fill=frame_color, width=frame_width)
    draw.line([box(268, 634, 420, 634)[:2], box(268, 634, 420, 634)[2:]], fill=frame_color, width=frame_width)
    draw.line([box(268, 482, 268, 634)[:2], box(268, 482, 268, 634)[2:]], fill=frame_color, width=frame_width)
    draw.line([box(604, 634, 756, 634)[:2], box(604, 634, 756, 634)[2:]], fill=frame_color, width=frame_width)
    draw.line([box(756, 482, 756, 634)[:2], box(756, 482, 756, 634)[2:]], fill=frame_color, width=frame_width)

    ring_width = max(int(52 * scale), 4)
    draw.ellipse(box(346, 328, 678, 660), outline=(255, 250, 245, 255), width=ring_width)
    draw.ellipse(box(426, 408, 598, 580), fill=(244, 153, 79, 255))
    draw.ellipse(box(455, 437, 569, 551), fill=(255, 244, 233, 255))

    sparkle = [
        (756, 262, 38),
        (808, 330, 24),
        (248, 248, 28),
    ]
    for cx, cy, radius in sparkle:
        px = int(cx * scale)
        py = int(cy * scale)
        pr = int(radius * scale)
        draw.polygon(
            [
                (px, py - pr),
                (px + pr // 2, py - pr // 2),
                (px + pr, py),
                (px + pr // 2, py + pr // 2),
                (px, py + pr),
                (px - pr // 2, py + pr // 2),
                (px - pr, py),
                (px - pr // 2, py - pr // 2),
            ],
            fill=(255, 244, 215, 255),
        )

    return image


def save_svg() -> None:
    svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="g" x1="0%" x2="100%" y1="0%" y2="100%">
      <stop offset="0%" stop-color="#b35d2f"/>
      <stop offset="100%" stop-color="#e2925c"/>
    </linearGradient>
  </defs>
  <rect x="132" y="108" width="760" height="760" rx="196" fill="#fbf2e7"/>
  <rect x="150" y="126" width="724" height="724" rx="184" fill="url(#g)"/>
  <g stroke="#fff7f2" stroke-linecap="round" stroke-width="58">
    <path d="M268 298h152"/>
    <path d="M268 298v152"/>
    <path d="M604 298h152"/>
    <path d="M756 298v152"/>
    <path d="M268 634h152"/>
    <path d="M268 482v152"/>
    <path d="M604 634h152"/>
    <path d="M756 482v152"/>
    <circle cx="512" cy="494" r="166" fill="none"/>
  </g>
  <circle cx="512" cy="494" r="86" fill="#f4994f"/>
  <circle cx="512" cy="494" r="57" fill="#fff4e9"/>
</svg>
"""
    (BUILD_DIR / "icon.svg").write_text(svg, encoding="utf-8")
    (WEB_PUBLIC_DIR / "favicon.svg").write_text(svg, encoding="utf-8")


def save_pngs() -> None:
    icon_sizes = [16, 32, 64, 128, 256, 512, 1024]
    base = make_icon(1024)
    for size in icon_sizes:
        file_path = PNG_DIR / f"icon-{size}.png"
        base.resize((size, size), Image.LANCZOS).save(file_path)
    base.resize((180, 180), Image.LANCZOS).save(WEB_PUBLIC_DIR / "apple-touch-icon.png")

    iconset_mapping = {
        "icon_16x16.png": 16,
        "icon_16x16@2x.png": 32,
        "icon_32x32.png": 32,
        "icon_32x32@2x.png": 64,
        "icon_128x128.png": 128,
        "icon_128x128@2x.png": 256,
        "icon_256x256.png": 256,
        "icon_256x256@2x.png": 512,
        "icon_512x512.png": 512,
        "icon_512x512@2x.png": 1024,
    }
    for name, size in iconset_mapping.items():
        base.resize((size, size), Image.LANCZOS).save(ICONSET_DIR / name)

    base.save(
        BUILD_DIR / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )


def save_icns() -> None:
    if not shutil.which("iconutil"):
        return
    subprocess.run(
        [
            "iconutil",
            "-c",
            "icns",
            str(ICONSET_DIR),
            "-o",
            str(BUILD_DIR / "icon.icns"),
        ],
        check=True,
    )


def main() -> None:
    ensure_dirs()
    save_svg()
    save_pngs()
    save_icns()


if __name__ == "__main__":
    main()

#!/usr/bin/env python3

from __future__ import annotations

import sys
import tempfile
import shutil
import subprocess
from pathlib import Path

from PIL import Image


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


def render(svg: str) -> Image.Image:
    with tempfile.TemporaryDirectory() as folder:
        source = Path(folder) / "mark.svg"
        target = Path(folder) / "mark.png"
        source.write_text(svg, encoding="utf-8")
        if sys.platform == "darwin":
            subprocess.run(["sips", "-s", "format", "png", "-Z", "1024", str(source), "--out", str(target)], check=True)
        else:
            import cairosvg
            cairosvg.svg2png(url=str(source), write_to=str(target), output_width=1024, output_height=1024)
        return Image.open(target).convert("RGBA")


def save_pngs(base: Image.Image) -> None:
    icon_sizes = [16, 32, 64, 128, 256, 512, 1024]
    for size in icon_sizes:
        file_path = PNG_DIR / f"icon-{size}.png"
        base.resize((size, size), Image.LANCZOS).save(file_path)
    for size in [192, 512]:
        base.resize((size, size), Image.LANCZOS).save(WEB_PUBLIC_DIR / f"studio-{size}.png")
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
    save_pngs(render(sys.argv[1]))
    save_icns()


if __name__ == "__main__":
    main()

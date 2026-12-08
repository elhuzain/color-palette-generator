#!/usr/bin/env python3
"""Download a Figma screenshot URL (from get_screenshot) and cut tall images
into readable horizontal strips, so text labels in style guides stay legible.

Usage: python3 fetch_screenshot.py <image_url> <out_dir> [strip_height_px=800]
Prints the paths of the strips to read.
"""
import subprocess
import sys
from pathlib import Path

url, out = sys.argv[1], Path(sys.argv[2])
strip = int(sys.argv[3]) if len(sys.argv) > 3 else 800
out.mkdir(parents=True, exist_ok=True)
full = out / "frame.png"
# curl, not urllib: Figma's asset URLs return an empty body to urllib.
subprocess.run(["curl", "-sfL", "-o", str(full), url], check=True)
if full.stat().st_size == 0:
    sys.exit("download was empty: the screenshot URL may have expired; call get_screenshot again")

try:
    from PIL import Image
except ImportError:
    print(f"{full}  (Pillow not installed: not split; read it whole or `pip install pillow`)")
    sys.exit(0)

im = Image.open(full)
w, h = im.size
if h <= strip * 1.25:
    print(full)
    sys.exit(0)
overlap = 40  # so a row cut at a boundary appears whole in one strip
top, i = 0, 0
while top < h:
    part = out / f"strip-{i}.png"
    im.crop((0, top, w, min(h, top + strip))).save(part)
    print(part)
    top += strip - overlap
    i += 1

"""Shrinks the product photos in assets/products for faster pages and less bandwidth.

Each JPG or PNG becomes a WebP of at most 720 px on its longer side (transparent backgrounds kept),
the page (index.html) and sources.json are updated to the new names, and the originals are removed.
Run from the repository root:  python3 scripts/shrink-photos.py
"""
import json, os, re, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIR = os.path.join(ROOT, "assets", "products")
MAX = 720
QUALITY = 80

renames, before, after = {}, 0, 0
for name in sorted(os.listdir(DIR)):
    stem, ext = os.path.splitext(name)
    if ext.lower() not in (".jpg", ".jpeg", ".png"):
        continue
    src = os.path.join(DIR, name)
    im = Image.open(src)
    im = im.convert("RGBA")
    if im.getextrema()[3][0] == 255:
        im = im.convert("RGB")  # fully opaque: drop the unused alpha channel
    im.thumbnail((MAX, MAX), Image.LANCZOS)
    out = stem + ".webp"
    im.save(os.path.join(DIR, out), "WEBP", quality=QUALITY, method=6)
    before += os.path.getsize(src)
    after += os.path.getsize(os.path.join(DIR, out))
    os.remove(src)
    renames[name] = out

def update(path):
    with open(path, encoding="utf-8") as f:
        text = f.read()
    for old, new in renames.items():
        text = text.replace("assets/products/" + old, "assets/products/" + new)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)

update(os.path.join(ROOT, "index.html"))
update(os.path.join(DIR, "sources.json"))
print(f"{len(renames)} photos: {before/1e6:.1f} MB -> {after/1e6:.1f} MB")

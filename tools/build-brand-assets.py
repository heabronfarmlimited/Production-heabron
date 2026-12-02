"""
Turn the supplied logo into assets that fill the space they are given.

THE PROBLEM WITH THE FILE AS SUPPLIED

It is 1280x1280 with the artwork occupying 51.8% of the width and 24.8%
of the height. Every slot that shows it sizes by HEIGHT and lets the
width follow, so that padding is not neutral: in a 44px-tall header the
artwork came out 23px wide. Trimming to the artwork takes the same slot
to 92px wide, which is the whole of the "make it big" ask.

WHITE IS REMOVED, NOT KEPT

The source is flat colour on opaque white. Left as-is it shows a white
block on any surface that is not white — a dark email client, a tinted
card. Alpha is recovered from how far each pixel is from white and the
colour is un-premultiplied back out, which keeps the anti-aliased edges
smooth instead of leaving a white fringe.
"""
from PIL import Image
import numpy as np
import sys, pathlib

SRC = sys.argv[1]
OUT = pathlib.Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)

rgb = np.array(Image.open(SRC).convert('RGB')).astype(np.float64)

# Alpha from distance to white. The darkest channel carries it: both brand
# colours have one channel near zero (green #019934 has red at 1, orange
# #FF6500 has blue at 0), so a fully-inked pixel reads as fully opaque.
alpha = 1.0 - rgb.min(axis=2) / 255.0

# Un-premultiply against the white matte: observed = fg*a + 255*(1-a).
a3 = np.clip(alpha, 1e-6, 1.0)[..., None]
fg = np.clip((rgb - 255.0 * (1.0 - a3)) / a3, 0, 255)

# Snap every inked pixel to the exact brand colour it belongs to.
#
# The artwork is two flat colours; un-premultiplying leaves each pixel a
# fraction off, so the colour planes carry noise that has no business
# being there. Snapping puts all the gradation in the alpha channel —
# which is what a clean vector export looks like — and takes the file
# from 176 kB to a fraction of it, because two constant colour planes
# compress to almost nothing.
GREEN = np.array([1, 153, 52])
ORANGE = np.array([255, 101, 0])

inked = alpha > 0.004
dist_g = np.linalg.norm(fg - GREEN, axis=2)
dist_o = np.linalg.norm(fg - ORANGE, axis=2)
snapped = np.where((dist_g <= dist_o)[..., None], GREEN, ORANGE).astype(np.float64)
fg = np.where(inked[..., None], snapped, fg)

rgba = np.dstack([fg, alpha * 255.0]).astype(np.uint8)
full = Image.fromarray(rgba, 'RGBA')


def trimmed(img, pad_frac=0.0):
    """Crop to the inked pixels, with optional breathing room."""
    bbox = img.getbbox()          # alpha-aware
    x0, y0, x1, y1 = bbox
    if pad_frac:
        pad = int(round(max(x1 - x0, y1 - y0) * pad_frac))
        x0, y0 = max(0, x0 - pad), max(0, y0 - pad)
        x1, y1 = min(img.width, x1 + pad), min(img.height, y1 + pad)
    return img.crop((x0, y0, x1, y1))


def squared(img, pad_frac=0.08):
    """Centre on a transparent square — for slots that insist on one."""
    art = trimmed(img)
    side = int(round(max(art.size) * (1 + 2 * pad_frac)))
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    canvas.paste(art, ((side - art.width) // 2, (side - art.height) // 2), art)
    return canvas


def on_white(img, side, pad_frac=0.10):
    """iOS ignores alpha on a touch icon and composites on black."""
    art = trimmed(img)
    canvas = Image.new('RGBA', (side, side), (255, 255, 255, 255))
    inner = int(round(side * (1 - 2 * pad_frac)))
    scale = min(inner / art.width, inner / art.height)
    art = art.resize((max(1, round(art.width * scale)), max(1, round(art.height * scale))), Image.LANCZOS)
    canvas.paste(art, ((side - art.width) // 2, (side - art.height) // 2), art)
    return canvas


def snap(img):
    """Re-flatten the colour planes to the two brand colours.

    Any resample mixes neighbouring pixels and reintroduces in-between
    colours, which undoes the snapping and makes the file BIGGER than the
    original it was downscaled from — 560px came out heavier than 694px
    before this existed. Alpha keeps its smooth gradation; only the colour
    planes are flattened.
    """
    a = np.array(img).astype(np.float64)
    rgb_, al = a[:, :, :3], a[:, :, 3]
    inked_ = al > 1
    dg = np.linalg.norm(rgb_ - GREEN, axis=2)
    do = np.linalg.norm(rgb_ - ORANGE, axis=2)
    snapped_ = np.where((dg <= do)[..., None], GREEN, ORANGE).astype(np.float64)
    rgb_ = np.where(inked_[..., None], snapped_, rgb_)
    return Image.fromarray(np.dstack([rgb_, al]).astype(np.uint8), 'RGBA')


def to_width(img, w):
    h = max(1, round(img.height * w / img.width))
    return snap(img.resize((w, h), Image.LANCZOS))


# The burst sits above the wordmark with a clean break at row 632; the
# wordmark runs to the bottom. Measured, not guessed — see the split check.
MARK_BOTTOM = 632
mark = trimmed(full.crop((0, 0, full.width, MARK_BOTTOM)))
lockup = trimmed(full, pad_frac=0.015)

# 420px wide is ~5x the largest place it is rendered (an email header at
# roughly 81px). Past that the file grows for detail no screen resolves.
to_width(lockup, 420).save(OUT / 'logo.png', optimize=True)
to_width(squared(mark), 256).save(OUT / 'logo-mark.png', optimize=True)

# A reversed lockup, for dark surfaces.
#
# The email header is a forest-green gradient and the wordmark is green:
# on it, "Heabron" all but disappears while the orange burst reads fine.
# So only the green is knocked out to white. Recolouring the accent too
# would throw away the one part that was already working.
#
# Done on the trimmed lockup before any resample, so the white is applied
# to clean flat colour rather than to edge pixels that have already been
# blended with their neighbours.
arr = np.array(lockup).astype(np.float64)
is_green = (
    np.linalg.norm(arr[:, :, :3] - GREEN, axis=2)
    <= np.linalg.norm(arr[:, :, :3] - ORANGE, axis=2)
) & (arr[:, :, 3] > 1)
arr[:, :, :3] = np.where(is_green[..., None], np.array([255.0, 255.0, 255.0]), arr[:, :, :3])
on_dark = Image.fromarray(arr.astype(np.uint8), 'RGBA')


def snap_dark(img):
    """As snap(), but the palette is white and the accent orange."""
    a = np.array(img).astype(np.float64)
    rgb_, al = a[:, :, :3], a[:, :, 3]
    inked_ = al > 1
    white = np.array([255.0, 255.0, 255.0])
    dw = np.linalg.norm(rgb_ - white, axis=2)
    do = np.linalg.norm(rgb_ - ORANGE, axis=2)
    snapped_ = np.where((dw <= do)[..., None], white, ORANGE)
    rgb_ = np.where(inked_[..., None], snapped_, rgb_)
    return Image.fromarray(np.dstack([rgb_, al]).astype(np.uint8), 'RGBA')


w = 420
snap_dark(on_dark.resize((w, max(1, round(on_dark.height * w / on_dark.width))), Image.LANCZOS)).save(
    OUT / 'logo-on-dark.png', optimize=True
)
# The favicon gets almost no padding. The burst is made of thin separated
# petals, and a browser drawing it into 16 CSS pixels throws away most of
# what little ink there is — every pixel of margin is taken out of the
# only thing that makes it recognisable.
snap(squared(mark, pad_frac=0.02).resize((64, 64), Image.LANCZOS)).save(
    OUT / 'favicon.png', optimize=True
)
on_white(mark, 180).convert('RGB').save(OUT / 'apple-touch-icon.png', optimize=True)

for f in sorted(OUT.glob("*.png")):
    im = Image.open(f)
    print(f'{f.name:24} {str(im.size):12} {im.mode:5} {f.stat().st_size/1024:6.1f} kB')

# tools/

## build-brand-assets.py

Regenerates everything in `frontend/public/` from the master logo.

```
python3 tools/build-brand-assets.py tools/brand/heabron-logo-master.png frontend/public
```

The master is kept in `tools/brand/` so the assets can be rebuilt without
going back to whoever holds the original. It is 1280×1280 with the artwork
filling 52% of the width and 25% of the height; every slot in the app sizes
the logo by height and lets the width follow, so pasting it in untrimmed
rendered the artwork 23px wide in a 44px-tall header.

The script trims to the ink, lifts the white matte into an alpha channel,
and snaps the two brand colours (`#019934` green, `#FF6500` orange) so all
the gradation lives in alpha — without that last step the un-premultiplied
colour noise makes the files four times larger, and a downscale comes out
heavier than the original it came from.

Needs Pillow and numpy.

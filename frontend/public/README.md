# public/

Served at the site root, copied verbatim into `dist/`. Vercel's SPA rewrite
in `vercel.json` only applies when no file here matches, so `/logo.png`
resolves as a file rather than falling through to `index.html`.

## Brand assets

| File | Where it is used |
|---|---|
| `logo.png` | The full lockup. Sidebar, sign-in, change-password, and the header of every email. |
| `logo-on-dark.png` | The same lockup with the wordmark knocked out to white. The email header is a forest-green gradient, on which the green wordmark all but disappeared. Only the green is reversed — the orange burst already read fine. |
| `logo-mark.png` | The burst on its own, square and transparent — for square slots. |
| `favicon.png` | Browser tab. The burst, trimmed almost to the edge. |
| `apple-touch-icon.png` | iOS home screen. On white, because iOS ignores alpha and composites on black. |

These are generated from the supplied master, not hand-cropped. The master
is 1280×1280 with the artwork filling 52% of the width and 25% of the
height; every slot sizes the logo by height and lets the width follow, so
that padding rendered the artwork 23px wide in a 44px-tall header. Each
asset here is trimmed to the ink and has a transparent background.

Emails need an absolute URL — a mail client has no page to resolve a
relative path against — so the backend config points `brand.logoUrl` at
`${PUBLIC_APP_URL}/logo.png` and `brand.logoOnDarkUrl` at
`${PUBLIC_APP_URL}/logo-on-dark.png`: these files, on this origin, the same
one the "Open the app" button in the email already uses. If the web app
moves, set `BRAND_LOGO_URL` and `BRAND_LOGO_ON_DARK_URL`.

To regenerate from a new master, the colours are snapped to the two brand
values (`#019934` green, `#FF6500` orange) so the gradation lives entirely
in the alpha channel; without that the un-premultiplied colour noise makes
the file four times larger.

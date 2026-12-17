# Handoff — bon.kim

Last checked 2026-12-16. Read `README.md` first: it is the reference for how the
site is put together. This note covers state, decisions and traps the README
does not.

## Current state

- **Live** at https://bonkimsite.github.io from repo
  `bonkimsite/bonkimsite.github.io` (public, branch `main`).
- All 21 pages build from `content/`; `npm run check` passes.
- **Bon adds new works herself** through the form at
  https://bonkimsite.github.io/submit/. She emails the file it downloads, and it
  goes on the site with `npm run import -- <file>` (README, "Adding a new
  work"). It was tested end to end with a made-up work, which was then removed;
  no work has been added this way yet.
- The build is **deterministic**: a fresh build reproduces the committed `site/`
  exactly.
- The `bon.kim` domain does not point here yet (see Open items).

## Decisions

- **Pages are plain HTML files in `content/`**, edited by hand. Only works added
  with the form stay in the form's format (`content/form-works/`).
- **One page per work, responsive.** Phone differences live in the stylesheet
  at `<= 767px`: the home page swaps in a portrait photo with a stacked menu,
  inner pages reorder the menu to CV / Works / Contact, and some work pages
  move their sidebar below the photos.
- **Type size follows the screen's width only** (`clamp(9px, 0.45vw + 7.2px,
  15px)` on the root), so a short window does not shrink the text.
- **Rows are a twelve-column CSS grid** (`.cols` / `.col`); masonry galleries are
  packed at build time. No layout script ships.
- **Standalone lightbox (`src/lightbox.js`)**, loaded only on pages that use it.
  The jump links on `drawings-2016` are plain hash anchors.
- **Noto Sans KR for Korean text**, cut by `npm run fonts` to the characters the
  pages use (77KB, variable weight). IBM Plex Sans KR has no Hanja, so it would
  have split 열곡(熱哭) across two typefaces.
- **The RSS feed has no dates.** The site records none for when a work was made
  or shown.
- **`/exhibitions/` is built but left out of the menu**: Bon has not finished
  it. It renders white on black with no header or footer.
- **One repo, named `bonkimsite.github.io`**, so the site serves at the root.
- **No password on the form, deliberately.** It uploads nothing: all anyone can
  do with it is make a file on their own computer, and nothing reaches the site
  unless a maintainer imports it. A password couldn't truly restrict it anyway,
  because the site is static and the repo is public.
- **Photos carry no location or camera data.** `npm run check` fails on GPS
  EXIF, WebP EXIF/XMP or JPEG comments in `site/assets/media/`. One photo keeps
  its photographer's copyright tag (`g152581329-sdim8111-edit.jpg`).
- **Nothing is loaded from other sites** except embedded video players;
  `npm run check` enforces it.

## Traps

- **Nothing in the build may vary between runs** (timestamps, hash ordering).
  The Pages workflow rebuilds `site/` and fails if it differs from what is
  committed. A `<lastBuildDate>` in the RSS feed broke this once.
- **A green Actions run does not prove the right site is live.** Pages must stay
  on `build_type: workflow`. When GitHub enabled Pages itself it chose `legacy`,
  and its Jekyll build served the README while both runs reported success. If
  that happens again:
  `gh api repos/bonkimsite/bonkimsite.github.io/pages -X PUT -f build_type=workflow`.
  After deploying, fetch the live URLs.
- **Every repo on this machine needs `git config --local` user.name/email.**
  This repo uses `bonkimsite` and its noreply address.
- **The build deletes any `site/work/<dir>/` it did not write this run**, so
  a removed work's page goes with it. Don't keep anything hand-made in there.
- **`site/submit/site-data.js` is generated** (the Works order and title colours
  for the form). It changes whenever a work is added or the Works page changes;
  commit it with the rest of `site/`.
- **A masonry gallery may hold only `<figure>` elements.** Anything else and the
  build leaves it unlaid-out; `npm run check` catches that.
- **Headless-browser screenshots of long pages show some photos blank.** The
  photos load lazily and decode late; check positions in a real browser.

## Dead ends (do not retry)

- **`@property --fs-base` with a `rem` initial value.** Browsers silently drop
  the registration, which unsizes every untyped span. Keep it a plain custom
  property.
- **`vertical-align: baseline` on figures.** It leaves descender space under
  every image, and that adds up down the page. Use `bottom`.
- **Fontsource's Noto Sans KR files.** They are sliced by unicode range and
  contain no Hanja. Use the full variable TTF from `google/fonts`.
- **Renaming the font for the OFL Reserved Font Name.** Not needed: Noto's
  reserved name is "Source", not "Noto".

## Working on this machine (Fedora)

- `gh` is logged in as `bonkimsite` and git pushes over HTTPS through it.
- Node v22 is installed. `npm run fonts` also needs Python fonttools
  (`pip install "fonttools[woff]" brotli`), which is **not** installed. Without
  it the script keeps the committed font, which is fine unless Korean text
  changes.
- Chromium is at `/usr/bin/chromium-browser`, for looking at local pages
  headlessly.

## Open items

- **Custom domain `bon.kim`.** Not set up: needs `site/CNAME` plus DNS records.
  Switch DNS only after the Pages site is confirmed, since a domain serves one
  host at a time.
- **Full-size originals of the photos.** The site holds them at 1800px at most;
  make sure Bon has the originals somewhere of her own.
- **Workflow action versions.** The build runs on Node 22, but
  `actions/checkout@v4`, `configure-pages@v5`, `upload-pages-artifact@v3` and
  `deploy-pages@v4` still use GitHub's deprecated runtime. Deploys pass; update
  them before they stop.
- **Re-cutting the Noto Sans KR subset.** `build/fetch-fonts.js` passes
  `--name-IDs=*` so the OFL licence records stay in the `.woff2` name table the
  next time the font is re-cut (the licence already ships alongside it in
  `OFL-NotoSansKR.txt`).

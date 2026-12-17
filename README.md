# bon.kim

Bon Kim's portfolio: a static site hosted on GitHub Pages. Plain HTML and CSS, no
framework, and one small script (`assets/lightbox.js`) on pages whose photos open
large when clicked.

There are 21 pages: home, Works, CV, Contact, Exhibitions, twelve works and the
four Mourning Heat essays. There is an RSS feed at `/rss.xml`, and Korean text is
set in a font shipped with the site rather than left to the reader's system.

## The three parts (read this first)

1. **`content/` is what the site says.** One HTML file per page, holding Bon's
   text and the photos' places on the page. This is what you edit.

2. **`build/` turns `content/` into `site/`.** It runs on your computer with
   Node. Think of it as a printing press: you run it to produce the pages, but
   nobody needs it to read them. GitHub runs it only to confirm `site/` is up
   to date.

3. **`site/` is the website.** Plain HTML, CSS, images, fonts. **GitHub only
   ever serves this folder.** Everything in it except `assets/media/`,
   `assets/fonts/` and `favicon.ico` is written by the build; do not edit it by
   hand.

## Quick start

You need [Node.js](https://nodejs.org) (v18+). Then, from this folder:

```bash
npm run build     # render site/ from content/
npm run check     # validate the output
npm run serve     # preview at http://localhost:8899
npm run fonts     # re-cut the Korean font (only when Korean text changes)
npm run import -- bon-kim-work-x.json  # add a work laid out with the form (below)
```

`npm run all` does build + fonts + check.

`build` needs nothing but Node and is deterministic: two runs produce
byte-identical output. `fonts` reaches the network and needs Python with
`fonttools` (`pip install "fonttools[woff]" brotli`); it skips itself with a
warning if that is missing.

`npm run serve` is closest to the live site, but the site is **also fully
clickable straight off disk**: open `site/index.html` in a browser. Links name
the file (`work/foo/index.html`) and all paths are page-relative, so nothing
depends on a server. On the live site the clean URL works too (`/work/foo/`),
and `<link rel="canonical">` marks it as the one to share.

## Where things are

| Path | What it is |
| --- | --- |
| `content/home.html`, `works.html`, `cv.html`, `contact.html`, `exhibitions.html` | The top-level pages |
| `content/work/<slug>.html` | One work or essay each, served at `/work/<slug>/` |
| `content/_footer.html`, `_footer-home.html` | The footer of inner pages, and of the home page |
| `content/form-works/<slug>.json` | Works added with the form (none yet) |
| `src/styles.css` | The stylesheet |
| `src/lightbox.js` | Opens a photo large; no dependencies |
| `src/submit/` | The "new work" form, copied to `site/submit/` by the build |
| `src/submit/work-markup.js` | Turns a filled-in form into a page; shared by the form's preview and the build |
| `build/lib.js` | Reads the content, adds the form's works, lays out the galleries |
| `build/build.js` | Writes `site/` |
| `build/check.js` | Checks the result |
| `build/import-work.js` | Adds, exports or removes a work made with the form |
| `build/fetch-fonts.js` | Cuts the Korean font subset; `build/font-coverage.json` records what it holds |
| `site/assets/media/` | The photos, at most 1800px wide, with location and camera data removed |

## Editing a page

Open its file in `content/`, change it, then `npm run build && npm run check`
and commit `content/` and `site/` together.

A page file is HTML. Its first line is a comment holding the page's settings as
JSON, and the rest is the page:

```html
<!-- {"title":"Weathered Buddha"} -->
<h1 class="work-title" style="…">Weathered Buddha</h1>
…
```

Settings: `title` (browser tab, feed, and the form's list of works);
`wide` (no side margins: Works and Exhibitions); `theme: "dark"` and
`chrome: false` (white on black with no header or footer: Exhibitions);
`description`; and `background` (the home page's full-screen photo, with its own
crop for phones).

Links and image addresses are written from the site's root (`/works/`,
`/assets/media/photo.jpg`); the build makes them page-relative.

### The pieces a page is made of

- **Text styles.** `small`, `bodyoftextlight`, `reading` and `small-white` are
  Bon's own text styles, defined in `src/styles.css`. A style can be resized
  in place with `style="--type-scale: 0.9;"`. The scale multiplies the style's
  own base size, never the surrounding text's size, so nested spans repeating
  the same scale do not shrink further and further.

- **Figures.** A photo is
  `<figure class="fig"><img src="/assets/media/x.jpg" width="3000" height="2000" alt="…"></figure>`,
  with an optional `<figcaption>`. `width` and `height` are the photo's
  proportions, not its display size; the build uses them to reserve the space.
  `style="--w:50%"` makes it half its column's width; `fig-phone-full` makes
  such a photo full width on phones. Wrap the `<img>` in
  `<a href="…" data-lightbox="page">` and add `fig-link` to open it large.

- **Columns.** `<div class="cols" style="--gap:2rem">` is a row on a
  twelve-column grid, and each `<div class="col" style="--span:9">` inside says
  how many columns it takes. Most work pages are one 9 + 3 row: photos and text
  on the left, exhibitions and credits on the right. `cols cols-equal` shares
  the row equally between its columns, for photos side by side. On phones the
  columns stack.

- **Masonry.** `<div class="masonry" data-gap="2">` holding figures is a
  gallery of thumbnails in three columns (two on tablets, one on phones), used
  on Works, Exhibitions and one work page. Each figure goes into whichever
  column is shortest, and `data-span="2"` runs one across two columns. The
  build works out every position, in units that scale with the page, so no
  script runs in the browser. Captions inside a masonry show on hover.

- **A sidebar that moves on phones.** Where the right-hand column should come
  after the photos on a phone rather than before them, the page carries it
  twice: `col work-sidebar-desktop` in the row, and a `work-sidebar-mobile`
  copy at the end. Change both.

### Type size

Everything is sized in `rem`, and the root size grows with the screen's width
(`clamp(9px, 0.45vw + 7.2px, 15px)` in `src/styles.css`). Changing that one
line makes the whole site larger or smaller.

### The feed

`/rss.xml` lists the works in the order the Works page shows them, which is
Bon's own ordering. It carries **no dates**, deliberately: the site records no
date for when a work was made or shown, and `pubDate` is optional in RSS 2.0, so
the feed omits it rather than inventing one.

### Exhibitions

`/exhibitions/` is built and public but linked from nowhere, and is not in the
menu. That is how Bon has it for now: the page is unfinished. To add it to the
menu, add it to `NAV` in `build/build.js`; to take it down, delete
`content/exhibitions.html` and the `site/exhibitions/` folder.

## Adding a new work (the form)

Bon adds works without touching any of this. There is an unlisted page at
**`/submit/`** (hidden from search engines and linked from nowhere) where she:

1. fills in the title, year, a details line and a title colour;
2. builds the page from blocks: a photo (full width, two-thirds or half, with an
   optional caption), 2–4 photos side by side, text, or a YouTube/Vimeo video,
   with credits and exhibitions in the narrow right-hand column. This is the
   layout most work pages use, so a new work looks like one of them;
3. picks the photo for the Works page and which work it comes after;
4. downloads one `.json` file and emails it.

A live preview shows the page under the real stylesheet at computer and phone
sizes. Everything happens in her browser: photos are resized there to the
site's 1800px width (which also strips camera metadata, GPS included), the draft
is kept in the browser between visits, and nothing is uploaded anywhere. The
file can be opened in the form again ("Open a saved file") to make changes.
Text boxes take `**bold**`, `*italic*` and `[words](https://link)`, with buttons for each.

To put the file on the site:

```bash
npm run import -- ~/Downloads/bon-kim-work-some-title-2026.json
npm run serve                      # look at it: the import prints the address
git add -A && git commit && git push   # publishes it
```

`import` stores the layout in `content/form-works/<slug>.json` and the photos in
`site/assets/media/`, then runs `build` and `check`. It also prints anything Bon
wrote in the form's "Notes" box: those are instructions for you, and are not
stored in the repo. Importing a file for a work that is already on the site
updates it in place, matching on the id the form keeps, so the address stays the same.

```bash
npm run import -- --export <slug>   # write a work back out as a form file, for Bon to change
npm run import -- --remove <slug>   # take it off the site, with its photos and page
```

A work added this way stays in the form's format, so Bon can keep changing it in
the form. The other pages are plain files in `content/` and are edited by hand.

If the work has Korean text, `check` fails until the font subset is re-cut with
`npm run fonts`, then commit the font together with the work.

## Deploying to GitHub Pages

`.github/workflows/pages.yml` publishes the site on every push to `main`. In the
repository, **Settings → Pages → Source** must be **GitHub Actions**.

The workflow re-runs the build, fails if the result differs from what is
committed in `site/`, runs the checks, then publishes. The build is
deterministic, so that comparison is meaningful: it catches content edited
without re-running the build.

To use the real domain, add a file named `CNAME` containing just `bon.kim` to
`site/`, then point the domain's DNS at GitHub Pages. Switch DNS only
**after** the Pages site is live and checked: a domain serves one host at a
time. Pages already declare `https://bon.kim/…` as their canonical address.

## Fonts and licences

- **IBM Plex Mono** for Latin text (SIL Open Font License,
  `site/assets/fonts/OFL.txt`).
- **Noto Sans KR** for Korean, subset to the 637 characters the site uses (77KB,
  from about 10MB). SIL Open Font License; `OFL-NotoSansKR.txt` and `NOTICE.txt`
  record the licence and that the file is a subset. IBM Plex Sans KR would have
  been the designed companion to Plex Mono, but it has no Hanja, and would have
  split a title like 열곡(熱哭) across two typefaces mid-word.

Bon's texts and images are hers; the photographers credited on the pages hold
the rights to their photos.

## What the site loads from elsewhere

Nothing, with one exception: a work page with a video embeds a **YouTube** (or
Vimeo) player. These use `youtube-nocookie.com` (no tracking cookie until play)
and load only when scrolled into view. `npm run check` fails if a page loads
anything else from another site.

## Things to know

- **Adding Korean text needs `npm run fonts`.** The font holds exactly the
  characters the pages used when it was last cut. `npm run check` fails and
  names any character that has outrun it, so this cannot ship unnoticed.
- **Photos are stored once, at 1800px wide at most.** Keep the full-size
  originals elsewhere; the site does not hold them.

## History

Bon's pages were first made in a hosted website builder and were moved here in
2026. The content was converted once into the plain HTML in `content/`; the
site uses no code, stylesheet or font from that service.

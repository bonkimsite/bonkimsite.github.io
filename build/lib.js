'use strict';
// Shared by the build and the importer: reads the pages in content/, adds the
// works laid out with the form, and finishes figures and masonry galleries.
const fs = require('fs');
const path = require('path');
const WorkMarkup = require('../src/submit/work-markup');

const ROOT = path.join(__dirname, '..');
const CONTENT = path.join(ROOT, 'content');
const FORM_WORKS = path.join(CONTENT, 'form-works');
const WORKS_ROUTE = '/works/';

// --- small helpers -----------------------------------------------------------
function slugify(s) {
  return String(s).toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'page';
}

function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

const escapeAttr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const stripTags = s => decodeEntities(
  String(s)
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
).replace(/\s+/g, ' ').trim();

// The file a photo added with the form is stored as in site/assets/media/.
function mediaFile(img) {
  const base = slugify(String(img.name || '').replace(/\.[^.]+$/, '') || 'image').slice(0, 40);
  const ext = (img.file_type || 'jpg').toLowerCase().replace('jpeg', 'jpg');
  return `${img.hash.slice(0, 10).toLowerCase()}-${base}.${ext}`;
}
const mediaUrl = img => '/assets/media/' + mediaFile(img);

// --- content -----------------------------------------------------------------
// A page is an HTML file. Its first line may be a comment holding its settings
// as JSON: <!-- {"title": "CV"} -->. Everything after that line is the body.
function readContent(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const m = /^<!--\s*(\{.*\})\s*-->\n?/.exec(text);
  let meta = {};
  if (m) {
    try { meta = JSON.parse(m[1]); }
    catch (e) { throw new Error(`${path.relative(ROOT, file)}: the settings on line 1 are not valid JSON (${e.message})`); }
  }
  const body = (m ? text.slice(m[0].length) : text).replace(/\n$/, '');
  return { meta, body };
}

// content/home.html is "/", content/cv.html is "/cv/", content/work/x.html is
// "/work/x/". Files starting with "_" are pieces shared between pages.
const pages = [];
{
  const add = (file, route) => {
    const { meta, body } = readContent(file);
    pages.push({ route, title: meta.title || '', meta, body });
  };
  const htmlIn = dir => fs.existsSync(dir)
    ? fs.readdirSync(dir).filter(f => f.endsWith('.html') && !f.startsWith('_')).sort()
    : [];
  for (const f of htmlIn(CONTENT)) add(path.join(CONTENT, f), f === 'home.html' ? '/' : `/${f.slice(0, -5)}/`);
  for (const f of htmlIn(path.join(CONTENT, 'work'))) add(path.join(CONTENT, 'work', f), `/work/${f.slice(0, -5)}/`);
}

const footers = {
  home: readContent(path.join(CONTENT, '_footer-home.html')).body,
  inner: readContent(path.join(CONTENT, '_footer.html')).body,
};

// --- works added with the "new work" form -------------------------------------
// Each lives in content/form-works/<slug>.json (written by import-work.js), its
// photos already in site/assets/media/. Here each becomes a page and a tile on
// the Works page, and from then on is a page like any other.
const formWorks = fs.existsSync(FORM_WORKS)
  ? fs.readdirSync(FORM_WORKS).filter(f => f.endsWith('.json')).sort()
      .map(f => JSON.parse(fs.readFileSync(path.join(FORM_WORKS, f), 'utf8')))
  : [];

{
  const tiles = [];
  for (const stored of formWorks) {
    const w = WorkMarkup.normalizeWork(stored.work);
    const image = id => {
      const img = stored.images[id];
      if (!img) throw new Error(`form-works/${stored.slug}.json: photo "${id}" is not in its images`);
      return { src: mediaUrl(img), width: img.width, height: img.height };
    };
    const route = `/work/${stored.slug}/`;
    pages.push({ route, title: WorkMarkup.pageTitle(w), meta: {}, body: WorkMarkup.workMarkup(w, { image }), added: true });
    tiles.push({ slug: stored.slug, after: w.after, html: WorkMarkup.worksTile(w, route, image(w.thumbnail)) });
  }

  // Each tile goes right after the tile of the work it names, or first. A tile
  // may name another new work, so place in passes until nothing more can go
  // in; anything still waiting names a work that is gone, and goes first.
  const works = pages.find(p => p.route === WORKS_ROUTE);
  const insertAt = (at, html) => { works.body = works.body.slice(0, at) + html + works.body.slice(at); };
  const start = () => works.body.indexOf('>', works.body.indexOf('<div class="masonry"')) + 1;
  const endOfTile = slug => {
    const re = /<figure\b[^>]*>[\s\S]*?<\/figure>/g;
    let m;
    while ((m = re.exec(works.body))) {
      if (m[0].includes(`href="/work/${slug}/"`)) return m.index + m[0].length;
    }
    return -1;
  };
  let pending = tiles;
  for (let progress = true; pending.length && progress;) {
    progress = false;
    const waiting = [];
    for (const t of pending) {
      const at = t.after ? endOfTile(t.after) : start();
      if (at === -1) { waiting.push(t); continue; }
      insertAt(at, t.html);
      progress = true;
    }
    pending = waiting;
  }
  for (const t of pending) {
    console.warn(`  !! ${t.slug}: "${t.after}" is not on the Works page; placing it first`);
    insertAt(start(), t.html);
  }
}

// --- order ---------------------------------------------------------------------
// The top-level pages first, then each work in the order a reader meets it:
// the Works page's tiles, then anything a work page links on to (the Mourning
// Heat essays). A work nothing links to comes last.
const TOP = ['/', '/works/', '/cv/', '/contact/', '/exhibitions/'];
{
  const byRoute = Object.fromEntries(pages.map(p => [p.route, p]));
  const isWork = r => r.startsWith('/work/');
  const ordered = [
    ...TOP.filter(r => byRoute[r]).map(r => byRoute[r]),
    ...pages.filter(p => !isWork(p.route) && !TOP.includes(p.route)),
  ];
  const seen = new Set(ordered.map(p => p.route));
  for (let i = 0; i < ordered.length; i++) {
    for (const m of ordered[i].body.matchAll(/href="(\/work\/[^"/]+\/)"/g)) {
      if (seen.has(m[1]) || !byRoute[m[1]]) continue;
      seen.add(m[1]);
      ordered.push(byRoute[m[1]]);
    }
  }
  for (const p of pages) if (!seen.has(p.route)) ordered.push(p);
  pages.splice(0, pages.length, ...ordered);
}
const byRoute = Object.fromEntries(pages.map(p => [p.route, p]));

// --- masonry ---------------------------------------------------------------------
// A masonry gallery is packed here, at build time, so no layout script ships:
// each item goes into whichever column is shortest. Every box is a sum of
// container-query units (1cqw = 1% of the gallery's width) and rem, so the
// columns scale with the page while the gap between them stays fixed. Only the
// column count changes with screen size (3, 2, 1).
const MASONRY_COLS = [3, 2, 1];   // desktop, tablet, phone
// A typical gallery width and root font size (px) for each column count, used
// only to decide which of two columns is shorter.
const MASONRY_REFERENCE = {
  3: { width: 1382, root: 13.68 },
  2: { width: 850, root: 11.2 },
  1: { width: 376, root: 9 },
};

const affine = (cqw = 0, rem = 0) => ({ cqw, rem });
const addAffine = (a, b) => affine(a.cqw + b.cqw, a.rem + b.rem);
const scaleAffine = (a, n) => affine(a.cqw * n, a.rem * n);
const valueAt = (a, reference) => a.cqw / 100 * reference.width + a.rem * reference.root;

function maxAffine(values, reference) {
  return values.reduce((best, value) =>
    valueAt(value, reference) > valueAt(best, reference) ? value : best
  );
}

function packMasonry(items, cols, gapRem) {
  const gap = affine(0, gapRem);
  const colW = affine(100 / cols, -gapRem * (cols - 1) / cols);
  const step = addAffine(colW, gap);
  const reference = MASONRY_REFERENCE[cols];
  const colY = Array.from({ length: cols }, () => affine());
  const boxes = [];

  for (const it of items) {
    const span = Math.min(it.span, cols);
    let start = 0;
    let top = null;
    let topValue = Infinity;
    for (let s = 0; s + span <= cols; s++) {
      const y = maxAffine(colY.slice(s, s + span), reference);
      const yValue = valueAt(y, reference);
      if (yValue < topValue - 1e-9) {
        top = y;
        topValue = yValue;
        start = s;
      }
    }
    const w = addAffine(scaleAffine(colW, span), scaleAffine(gap, span - 1));
    const h = scaleAffine(w, 1 / it.ar);
    boxes.push({ x: scaleAffine(step, start), y: top, w });
    const bottom = addAffine(addAffine(top, h), gap);
    for (let s = start; s < start + span; s++) colY[s] = bottom;
  }
  const heightWithGap = maxAffine(colY, reference);
  return { boxes, height: addAffine(heightWithGap, scaleAffine(gap, -1)) };
}

function affineCss(value) {
  const terms = [];
  if (Math.abs(value.cqw) > 1e-9) terms.push(`${value.cqw.toFixed(6)}cqw`);
  if (Math.abs(value.rem) > 1e-9) {
    const amount = `${Math.abs(value.rem).toFixed(6)}rem`;
    if (!terms.length) terms.push(value.rem < 0 ? `-${amount}` : amount);
    else terms.push(`${value.rem < 0 ? '-' : '+'} ${amount}`);
  }
  if (!terms.length) return '0px';
  return terms.length === 1 ? terms[0] : `calc(${terms.join(' ')})`;
}

// --- finishing a page's body ---------------------------------------------------
const FIGURE = /<figure\b([^>]*)>([\s\S]*?)<\/figure>/g;
const attrOf = (tag, name) => (new RegExp(`\\b${name}="([^"]*)"`).exec(tag) || [])[1];

function withStyle(attrs, add, where) {
  const cur = attrOf(attrs, 'style');
  if (cur === undefined) return `${attrs} style="${add}"`;
  const next = where === 'start' ? `${add};${cur}` : `${cur};${add}`;
  return attrs.replace(/\bstyle="[^"]*"/, `style="${next}"`);
}

// Every figure states its picture's proportions (--ar), so the page keeps its
// shape while photos load, and photos load only as they come into view.
function finishFigures(html) {
  return html.replace(FIGURE, (full, attrs, inner) => {
    const img = /<img\b[^>]*>/.exec(inner);
    if (img && !/--ar:/.test(attrOf(attrs, 'style') || '')) {
      const w = attrOf(img[0], 'width'), h = attrOf(img[0], 'height');
      if (w && h) attrs = withStyle(attrs, `--ar:${w}/${h}`, 'start');
    }
    inner = inner.replace(/<img\b([^>]*?)\s*\/?>/g, (f, a) =>
      /\bloading=/.test(a) ? f : `<img${a} loading="lazy" decoding="async">`);
    return `<figure${attrs}>${inner}</figure>`;
  });
}

// <div class="masonry" data-gap="2" data-gap-phone="0.4"> holding figures, each
// optionally data-span="2" to run across two columns. Gaps are in rem.
function finishMasonry(html) {
  return html.replace(
    /<div class="masonry"([^>]*)>\s*((?:<figure\b[^>]*>[\s\S]*?<\/figure>\s*)*)<\/div>/g,
    (full, galleryAttrs, figures) => {
      const gap = parseFloat(attrOf(galleryAttrs, 'data-gap')) || 2;
      const phoneGap = parseFloat(attrOf(galleryAttrs, 'data-gap-phone')) || gap;
      const items = [...figures.matchAll(FIGURE)].map(m => {
        const ar = /--ar:\s*([\d.]+)\s*\/\s*([\d.]+)/.exec(attrOf(m[1], 'style') || '');
        return {
          attrs: m[1].replace(/\s*\bdata-span="[^"]*"/, ''),
          inner: m[2],
          span: Math.max(1, parseInt(attrOf(m[1], 'data-span'), 10) || 1),
          ar: ar ? ar[1] / ar[2] : 16 / 9,
        };
      });
      if (!items.length) return '';
      const packs = MASONRY_COLS.map(c => packMasonry(items, c, c === 1 ? phoneGap : gap));
      const out = items.map((it, i) => {
        const vars = [];
        packs.forEach((p, k) => {
          const b = p.boxes[i];
          const n = MASONRY_COLS[k];
          vars.push(`--x${n}:${affineCss(b.x)}`, `--y${n}:${affineCss(b.y)}`, `--w${n}:${affineCss(b.w)}`);
        });
        return `<figure${withStyle(it.attrs, vars.join(';'), 'end')}>${it.inner}</figure>`;
      });
      const heights = packs.map((p, k) => `--h${MASONRY_COLS[k]}:${affineCss(p.height)}`).join(';');
      return `<div class="masonry" style="${heights}">${out.join('')}</div>`;
    }
  );
}

const finish = html => finishMasonry(finishFigures(String(html || '')));

module.exports = {
  ROOT, CONTENT, FORM_WORKS, WORKS_ROUTE,
  pages, byRoute, footers, formWorks,
  slugify, stripTags, escapeAttr, mediaFile, mediaUrl, finish,
};

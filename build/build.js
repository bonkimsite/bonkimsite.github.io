'use strict';
// Renders the pages in content/ to static HTML in site/.
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const OUT = path.join(L.ROOT, 'site');
const SITE_ORIGIN = 'https://bon.kim';

const NAV = [
  { key: 'works', label: 'Works', route: '/works/' },
  { key: 'cv', label: 'CV', route: '/cv/' },
  { key: 'contact', label: 'Contact', route: '/contact/' },
];

function nav(current) {
  const link = n => {
    const here = n.route === current;
    return `<a class="nav-${n.key}" href="${n.route}"${here ? ' aria-current="page"' : ''}>${n.label}</a>`;
  };
  return `<nav class="site-nav">${link(NAV[0])}<span class="sep sep-1">/</span>${link(NAV[1])}<span class="sep sep-2">/</span>${link(NAV[2])}</nav>`;
}

// Blocks IBM Plex Mono does not cover, so the CJK subset is what renders them.
const CJK_RE = /[ᄀ-ᇿ　-〿㄰-㆏㐀-䶿一-鿿가-힯豈-﫿＀-￯]/;

// A full-screen photo behind the page (the home page), with its own crop on phones.
function backgroundHtml(bg) {
  if (!bg) return '';
  const vars = [`--bg-fit:${bg.fit || 'cover'}`, `--bg-pos:${bg.pos || '50% 50%'}`];
  if (bg.phone && bg.phone.pos) vars.push(`--bg-pos-phone:${bg.phone.pos}`);
  const img = `<img src="${bg.src}" alt="${L.escapeAttr(bg.alt || '')}" fetchpriority="high">`;
  const inner = bg.phone && bg.phone.src
    ? `<picture><source media="(max-width: 767px)" srcset="${bg.phone.src}">${img}</picture>`
    : img;
  return `<div class="bg" style="${vars.join(';')}">${inner}</div>`;
}

function layout({ title, route, theme, background, main, footer, description, hasCJK, hasLightbox, kind, chrome }) {
  const headerHtml = chrome
    ? `<header class="site-header">\n<h1 class="site-title"><a href="/">Bon Kim</a></h1>\n${nav(route)}\n</header>\n`
    : '';
  const footerHtml = chrome
    ? `<footer class="site-footer">${footer}</footer>\n`
    : '';
  const lbScript = hasLightbox
    ? `<script src="/assets/lightbox.js" defer></script>\n`
    : '';

  return `<!doctype html>
<html lang="en" class="theme-${theme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${L.escapeAttr(title)}</title>
<meta name="description" content="${L.escapeAttr(description || '')}">
<link rel="canonical" href="${SITE_ORIGIN}${route}">
<link rel="alternate" type="application/rss+xml" title="Bon Kim — Works" href="/rss.xml">
<link rel="icon" href="/favicon.ico">
<link rel="preload" href="/assets/fonts/ibm-plex-mono-latin-600-normal.woff2" as="font" type="font/woff2" crossorigin>
${hasCJK ? `<link rel="preload" href="/assets/fonts/noto-sans-kr-cjk-subset.woff2" as="font" type="font/woff2" crossorigin>
` : ''}<link rel="stylesheet" href="/assets/styles.css">
${lbScript}</head>
<body class="kind-${kind}">
${backgroundHtml(background)}${headerHtml}<main class="site-main">
${main}
</main>
${footerHtml}</body>
</html>
`;
}

// Content names pages and files from the site's root ("/works/",
// "/assets/media/x.jpg"). Rewrite those to page-relative paths, and point page
// links at the actual index.html, so the site works on GitHub Pages, from a
// subfolder, and straight off disk.
function relativize(html, route) {
  const depth = route === '/' ? 0 : route.replace(/^\/|\/$/g, '').split('/').length;
  const prefix = '../'.repeat(depth);
  return html.replace(/(src|href|srcset)="\/([^"]*)"/g, (full, attr, rest) => {
    const isPage = rest === '' || rest.endsWith('/');
    const target = prefix + rest + (isPage ? 'index.html' : '');
    return `${attr}="${target || 'index.html'}"`;
  });
}

function writePage(route, html) {
  const dir = path.join(OUT, route === '/' ? '' : route.replace(/^\/|\/$/g, ''));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  return path.relative(OUT, path.join(dir, 'index.html')).replace(/\\/g, '/');
}

// ---------------------------------------------------------------------------
const built = [];
for (const page of L.pages) {
  const { route, meta } = page;
  const isHome = route === '/';
  const body = L.finish(page.body);

  // The feed's summary: the page's opening text. A sidebar repeated at the
  // bottom for phones is not part of it.
  const summary = L.stripTags(page.body.replace(/<div class="work-sidebar-mobile">[\s\S]*$/, '')).slice(0, 320).trim();

  const main = isHome
    ? ''
    : `<article class="page${meta.wide ? ' page-wide' : ''}">${body}</article>`;
  const footer = isHome ? L.footers.home : L.footers.inner;

  const html = layout({
    title: isHome ? page.title : `${page.title} — Bon Kim`,
    route,
    theme: meta.theme || (meta.background ? 'dark' : 'light'),
    background: meta.background,
    main,
    footer,
    description: meta.description || page.title,
    // Title, body and footer (the home page's footer carries Korean text).
    hasCJK: CJK_RE.test(page.title) || CJK_RE.test(body) || (isHome && CJK_RE.test(footer)),
    hasLightbox: /data-lightbox="/.test(body),
    chrome: meta.chrome !== false,
    kind: isHome                     ? 'home'
        : route === '/works/'        ? 'works'
        : route.startsWith('/work/') ? 'work'
        : L.slugify(route),
  });

  built.push({ file: writePage(route, relativize(html, route)), route, title: page.title, summary });
}

// A work taken off the site leaves its old page behind unless something removes
// it. site/work/ holds nothing but built pages, so whatever this build did not
// write there goes.
{
  const WORK_OUT = path.join(OUT, 'work');
  const current = new Set(built.filter(b => b.route.startsWith('/work/')).map(b => b.route.split('/')[2]));
  for (const d of fs.existsSync(WORK_OUT) ? fs.readdirSync(WORK_OUT).sort() : []) {
    if (current.has(d)) continue;
    fs.rmSync(path.join(WORK_OUT, d), { recursive: true, force: true });
    console.log(`  removed site/work/${d}/ (no longer built)`);
  }
}

// --- rss --------------------------------------------------------------------
// The works, in the order the Works page shows them. No dates: the site has
// none for when a work was made or shown, and the feed does not invent them.
const xml = s => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const feedItems = built
  .filter(b => b.route.startsWith('/work/'))
  .map(b => `  <item>
    <title>${xml(b.title)}</title>
    <link>${SITE_ORIGIN}${b.route}</link>
    <guid isPermaLink="true">${SITE_ORIGIN}${b.route}</guid>
    <description>${xml(b.summary)}</description>
  </item>
`)
  .join('');

fs.writeFileSync(path.join(OUT, 'rss.xml'),
`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>Bon Kim — Works</title>
  <link>${SITE_ORIGIN}/works/</link>
  <atom:link href="${SITE_ORIGIN}/rss.xml" rel="self" type="application/rss+xml"/>
  <description>Works by Bon Kim.</description>
  <language>en</language>
${feedItems}</channel>
</rss>
`);

fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true });
fs.copyFileSync(path.join(L.ROOT, 'src', 'styles.css'), path.join(OUT, 'assets', 'styles.css'));
fs.copyFileSync(path.join(L.ROOT, 'src', 'lightbox.js'), path.join(OUT, 'assets', 'lightbox.js'));

// --- the "new work" form ----------------------------------------------------
// Unlisted page at /submit/ where Bon lays out a new work and downloads it as one
// file (see build/import-work.js). It runs entirely in her browser. Besides its
// own files it needs to know the works already on the Works page, in order, so
// she can say where the new one goes, and the title colours already in use.
const SUBMIT_SRC = path.join(L.ROOT, 'src', 'submit');
const SUBMIT_OUT = path.join(OUT, 'submit');
fs.mkdirSync(SUBMIT_OUT, { recursive: true });
for (const f of fs.readdirSync(SUBMIT_SRC).sort()) {
  fs.copyFileSync(path.join(SUBMIT_SRC, f), path.join(SUBMIT_OUT, f));
}
{
  const works = [...L.byRoute[L.WORKS_ROUTE].body.matchAll(/<figure\b[^>]*>\s*<a href="\/work\/([^"/]+)\/"/g)]
    .map(m => m[1])
    .filter(slug => L.byRoute[`/work/${slug}/`])
    .map(slug => ({ slug, title: L.byRoute[`/work/${slug}/`].title }));
  const accents = [];
  for (const page of L.pages) {
    if (!page.route.startsWith('/work/')) continue;
    const m = /<h1\b[^>]*\bcolor:\s*(rgb\([^)]*\))/.exec(page.body);
    if (m && m[1] !== 'rgb(255, 255, 255)' && !accents.includes(m[1])) accents.push(m[1]);
  }
  fs.writeFileSync(path.join(SUBMIT_OUT, 'site-data.js'),
    '// Written by build/build.js: the Works page as it stands, for the form.\n' +
    `window.BON_SITE = ${JSON.stringify({ works, accents }, null, 1)};\n`);
}

console.log('Built pages:');
for (const b of built) console.log(`  ${b.route.padEnd(26)} -> site/${b.file}`);
console.log(`\n${built.filter(b => b.route.startsWith('/work/')).length} works -> site/rss.xml`);

'use strict';
// Sanity checks over the built site: nothing left unfinished by the build, no
// invalid nesting, nothing loaded from another site, no dead internal links,
// no unresolved images, no location data in photos.
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'site');
let failures = 0;

const fail = (msg) => { console.log('  FAIL  ' + msg); failures++; };
const pass = (msg) => console.log('  ok    ' + msg);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = walk(OUT);
const htmlFiles = files.filter(f => f.endsWith('.html'));
const rel = f => '/' + path.relative(OUT, f).replace(/\\/g, '/');

// The only other sites a page may load from: the embedded video players.
const REMOTE_OK = new Set(['www.youtube-nocookie.com', 'player.vimeo.com']);

console.log(`Checking ${htmlFiles.length} pages\n`);

for (const f of htmlFiles) {
  const html = fs.readFileSync(f, 'utf8');
  const name = rel(f);

  // The build finishes every masonry gallery; one it could not read is left
  // with its data- attributes and no layout.
  if (/\bdata-gap|\bdata-span=/.test(html) || /<div class="masonry"(?![^>]*--h3)/.test(html))
    fail(`${name}: a masonry gallery was not laid out (it must hold only <figure> elements)`);

  const custom = html.match(/<[a-z]+-[a-z-]+\b/g);
  if (custom) fail(`${name}: unknown elements ${[...new Set(custom)].join(', ')}`);

  // nested anchors: any <a> opened before the previous one closed
  const anchors = [...html.matchAll(/<a\b[^>]*>|<\/a>/g)].map(m => m[0]);
  let depth = 0, nested = false;
  for (const t of anchors) {
    if (t === '</a>') depth--;
    else { depth++; if (depth > 1) nested = true; }
  }
  if (nested) fail(`${name}: nested <a> tags`);
  if (depth !== 0) fail(`${name}: unbalanced <a> tags (depth ${depth})`);

  // Everything a page loads must be in site/, except embedded video players.
  for (const m of html.matchAll(/<(?:img|source|script|iframe|link|video|audio)\b[^>]*?\b(?:src|srcset|href)="(https?:)?\/\/([^"\/]+)[^"]*"/g)) {
    if (/^<link\b[^>]*\brel="(canonical|alternate)"/.test(m[0])) continue;
    if (!REMOTE_OK.has(m[2])) fail(`${name}: loads from ${m[2]}`);
  }

  if (/href="mailto:"/.test(html))
    fail(`${name}: empty mailto: link`);
}
if (!failures) pass('galleries laid out, no nested anchors, nothing loaded from another site but video players');

// Verify SIL OFL font licence texts ship alongside the vendored fonts.
{
  const fontDir = path.join(OUT, 'assets', 'fonts');
  const required = ['OFL.txt', 'OFL-NotoSansKR.txt', 'NOTICE.txt'];
  let missingLic = 0;
  for (const name of required) {
    if (!fs.existsSync(path.join(fontDir, name))) {
      fail(`missing font licence/notice file site/assets/fonts/${name}`);
      missingLic++;
    }
  }
  if (!missingLic) pass('vendored font OFL licences and notices are present');
}

// Verify published images carry no GPS coordinates, WebP EXIF/XMP, or JPEG comment leaks.
{
  const mediaDir = path.join(OUT, 'assets', 'media');
  let leakyMedia = 0;
  for (const name of fs.existsSync(mediaDir) ? fs.readdirSync(mediaDir).sort() : []) {
    const buf = fs.readFileSync(path.join(mediaDir, name));
    if (/\.(webp)$/i.test(name)) {
      let i = 12;
      let hasMeta = false;
      while (i + 8 <= buf.length) {
        const fourcc = buf.toString('ascii', i, i + 4);
        const size = buf.readUInt32LE(i + 4);
        if (fourcc === 'EXIF' || fourcc === 'XMP ') { hasMeta = true; break; }
        i += 8 + size + (size & 1);
      }
      if (hasMeta) {
        fail(`site/assets/media/${name}: contains WebP EXIF/XMP metadata`);
        leakyMedia++;
      }
      continue;
    }
    if (!/\.(jpe?g)$/i.test(name)) continue;
    let hasGps = false, hasCom = false;
    let i = 2;
    while (i + 4 < buf.length && buf[i] === 0xff) {
      const mk = buf[i + 1];
      if (mk === 0xda || mk === 0xd9) break;
      if (mk === 0xff) { i++; continue; }
      const len = buf.readUInt16BE(i + 2);
      const seg = buf.subarray(i + 4, i + 2 + len);
      if (mk === 0xfe) hasCom = true;
      if (mk === 0xe1 && seg.length > 14 && seg.subarray(0, 6).toString('latin1') === 'Exif\0\0') {
        const le = seg.toString('ascii', 6, 8) === 'II';
        const r16 = off => le ? seg.readUInt16LE(off) : seg.readUInt16BE(off);
        const r32 = off => le ? seg.readUInt32LE(off) : seg.readUInt32BE(off);
        const ifd0 = 6 + r32(10);
        if (ifd0 + 2 < seg.length) {
          const count = r16(ifd0);
          for (let e = 0; e < count; e++) {
            const pos = ifd0 + 2 + e * 12;
            if (pos + 12 > seg.length) break;
            if (r16(pos) === 0x8825) { hasGps = true; break; }
          }
        }
      }
      i += 2 + len;
    }
    if (hasGps || hasCom) {
      const kinds = [hasGps && 'GPS EXIF', hasCom && 'JPEG comment'].filter(Boolean).join(', ');
      fail(`site/assets/media/${name}: contains stripped metadata (${kinds})`);
      leakyMedia++;
    }
  }
  if (!leakyMedia) pass('no GPS EXIF, WebP EXIF/XMP, or JPEG comment leaks in site/assets/media/');
}

// Assets and links must be page-relative, and must resolve on disk. A path
// starting with "/" is the bug that breaks file:// and Pages project sites.
const missing = new Set();
const internalLinks = new Set();
for (const f of htmlFiles) {
  const html = fs.readFileSync(f, 'utf8');
  const pageDir = path.dirname(f);

  for (const m of html.matchAll(/(?:src|href|srcset)="([^"]+)"/g)) {
    const target = m[1];
    if (/^(https?:|mailto:|data:|#)/.test(target)) continue;
    if (target.startsWith('/')) { fail(`${rel(f)}: root-relative path "${target}"`); continue; }

    const resolved = path.resolve(pageDir, target);
    if (/\.(css|js|woff2|jpg|jpeg|png|webp|svg|ico|xml|txt)$/.test(target)) {
      if (!fs.existsSync(resolved)) missing.add(`${rel(f)} -> ${target}`);
    } else {
      // an internal page link — now naming index.html directly, but tolerate a
      // bare directory too — reduced to its clean "/works/" form for comparison.
      const file = /\.html$/.test(target) ? resolved : path.join(resolved, 'index.html');
      internalLinks.add('/' + path.relative(OUT, file).replace(/\\/g, '/').replace(/index\.html$/, ''));
    }
  }
}
if (missing.size) { for (const m of missing) fail('missing asset ' + m); }
else pass('every referenced asset resolves on disk');

// CSS-referenced assets (fonts) resolve relative to the stylesheet itself
const cssPath = path.join(OUT, 'assets', 'styles.css');
if (fs.existsSync(cssPath)) {
  const css = fs.readFileSync(cssPath, 'utf8');
  let cssBad = 0;
  for (const m of css.matchAll(/url\(['"]?([^'")]+)['"]?\)/g)) {
    const u = m[1];
    if (/^(https?:|data:)/.test(u)) continue;
    if (u.startsWith('/')) { fail(`styles.css: root-relative url("${u}")`); cssBad++; continue; }
    if (!fs.existsSync(path.resolve(path.dirname(cssPath), u))) { fail(`styles.css: missing ${u}`); cssBad++; }
  }
  if (!cssBad) pass('stylesheet asset urls are relative and resolve');
}

// Every CJK character on a page must be in the vendored subset, or it renders in
// whatever face the reader happens to have — the gap the font was built to close.
// build/font-coverage.json is written by fetch-fonts.js, so this catches Korean
// text added since the font was last cut, and needs no Python to run in CI.
const COVERAGE = path.join(__dirname, 'font-coverage.json');
const CJK_BLOCKS = [
  [0x1100, 0x11ff], [0x3000, 0x303f], [0x3130, 0x318f], [0x3400, 0x4dbf],
  [0x4e00, 0x9fff], [0xac00, 0xd7af], [0xf900, 0xfaff], [0xff00, 0xffef],
];
const isCJK = c => CJK_BLOCKS.some(([a, b]) => c >= a && c <= b);

if (fs.existsSync(COVERAGE)) {
  const { font, codepoints } = JSON.parse(fs.readFileSync(COVERAGE, 'utf8'));
  const covered = new Set(codepoints);
  const uncovered = new Map();          // char -> first page it appears on

  for (const f of htmlFiles) {
    for (const ch of fs.readFileSync(f, 'utf8')) {
      const c = ch.codePointAt(0);
      if (isCJK(c) && !covered.has(c) && !uncovered.has(ch)) uncovered.set(ch, rel(f));
    }
  }

  if (!fs.existsSync(path.join(OUT, 'assets', 'fonts', font))) {
    fail(`font-coverage.json describes ${font}, which is not in site/assets/fonts/`);
  } else if (uncovered.size) {
    fail(`${uncovered.size} CJK character(s) are not in ${font} — run "npm run fonts"`);
    for (const [ch, where] of [...uncovered].slice(0, 12)) {
      console.log(`          ${ch}  U+${ch.codePointAt(0).toString(16).toUpperCase()}  first seen ${where}`);
    }
  } else {
    pass(`all CJK on the pages is covered by ${font} (${codepoints.length} characters)`);
  }
}

// internal page links must lead to a built page
const built = new Set(htmlFiles.map(f => rel(f).replace(/index\.html$/, '')));
const dead = [...internalLinks].filter(l => !built.has(l.endsWith('/') ? l : l + '/'));
if (dead.length) {
  for (const d of dead.sort()) fail('link to a page that does not exist: ' + d);
} else pass('every internal link leads to a page');

console.log(failures ? `\n${failures} FAILURE(S)` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);

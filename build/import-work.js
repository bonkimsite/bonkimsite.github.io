'use strict';
// Puts a work laid out with the "new work" form (/submit/) on the site.
//
//   npm run import -- <file.json>             add it, or update it if it was added before
//   npm run import -- --export <slug> [file]  write an added work back out as a form file,
//                                             so it can be opened in the form and changed
//   npm run import -- --remove <slug>         take a work added this way off the site
//
// The form's file holds the layout and the photos, already resized in the browser
// (which also drops their camera metadata, location included). This stores the
// layout in content/form-works/<slug>.json and the photos in site/assets/media/,
// then runs the build and its checks. Like `fonts`, it runs on a
// maintainer's machine; the Pages workflow only ever sees the result.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const WM = require('../src/submit/work-markup');

const ROOT = path.join(__dirname, '..');
const WORKS_DIR = path.join(ROOT, 'content', 'form-works');
const MEDIA_DIR = path.join(ROOT, 'site', 'assets', 'media');
const MAX_W = 1800;          // site display width
const QUALITY = 82;
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

const die = msg => { console.error(`\n  !! ${msg}\n`); process.exit(1); };
const here = p => path.resolve(process.env.INIT_CWD || process.cwd(), p);
const rel = p => path.relative(ROOT, p).replace(/\\/g, '/');

let L;
const lib = () => (L = L || require('./lib'));
const fileFor = img => path.join(MEDIA_DIR, lib().mediaFile(img));

function storedWorks() {
  if (!fs.existsSync(WORKS_DIR)) return [];
  return fs.readdirSync(WORKS_DIR).filter(f => f.endsWith('.json')).sort()
    .map(f => ({ file: path.join(WORKS_DIR, f), data: JSON.parse(fs.readFileSync(path.join(WORKS_DIR, f), 'utf8')) }));
}

const writeJson = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');

// --- images ------------------------------------------------------------------
// Type and pixel size straight from the file header.
function imageInfo(b) {
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const mk = b[i + 1];
      if (mk === 0xff) { i++; continue; }
      if (mk === 0xd8 || mk === 0x01 || (mk >= 0xd0 && mk <= 0xd7)) { i += 2; continue; }
      if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) {
        return { type: 'jpg', height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      }
      i += 2 + b.readUInt16BE(i + 2);
    }
    return null;
  }
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) {
    return { type: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = b.toString('ascii', 12, 16);
    if (chunk === 'VP8 ') return { type: 'webp', width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') { const v = b.readUInt32LE(21); return { type: 'webp', width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 }; }
    if (chunk === 'VP8X') return { type: 'webp', width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  }
  return null;
}

function magickCmd() {
  for (const c of ['magick', 'convert']) {
    try { execFileSync(c, ['-version'], { stdio: 'ignore' }); return c; }
    catch { /* try next */ }
  }
  return null;
}

// The form already resized each photo. A PNG (what a browser that cannot write
// WebP falls back to) is converted to WebP, and anything still oversized is
// brought down to the site's width.
function preparePhoto(id, img) {
  const m = /^(?:data:[^,]*,)?([A-Za-z0-9+/=\s]+)$/.exec(String(img.data || ''));
  if (!m) die(`Photo "${img.name || id}" has no picture data in the file.`);
  let buf = Buffer.from(m[1], 'base64');
  let info = imageInfo(buf);
  if (!info) die(`Photo "${img.name || id}" is not a JPEG, PNG or WebP image.`);

  if (info.type === 'png' || info.width > MAX_W) {
    const magick = magickCmd();
    if (!magick) {
      console.warn(`  !! ${img.name}: ImageMagick not found, keeping it as ${info.type} at ${info.width}px`);
    } else {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-import-'));
      const src = path.join(tmp, `in.${info.type}`);
      const out = path.join(tmp, `out.${info.type === 'png' ? 'webp' : info.type}`);
      fs.writeFileSync(src, buf);
      execFileSync(magick, [src, '-auto-orient', '-strip', '-resize', `${MAX_W}x>`, '-quality', String(QUALITY), out]);
      buf = fs.readFileSync(out);
      fs.rmSync(tmp, { recursive: true, force: true });
      info = imageInfo(buf);
    }
  }

  const name = String(img.name || id).replace(/\.[^.]+$/, '');
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  return { record: { hash, name, width: info.width, height: info.height, file_type: info.type }, buf };
}

// Photos no remaining work uses. Only form-added photos are ever touched.
function deleteUnused(records, keep) {
  for (const r of records) {
    if (keep.has(r.hash)) continue;
    const f = fileFor(r);
    if (fs.existsSync(f)) { fs.unlinkSync(f); console.log(`  removed ${rel(f)}`); }
  }
}
const hashesIn = works => new Set(works.flatMap(w => Object.values(w.data.images).map(i => i.hash)));

function buildAndCheck(slug) {
  const run = script => spawnSync(process.execPath, [path.join(__dirname, script)], { stdio: 'inherit' }).status;
  console.log('\n--- build');
  if (run('build.js') !== 0) die('The build failed.');
  console.log('\n--- check');
  const ok = run('check.js') === 0;
  if (!ok) {
    console.log('\n  If the failure is Korean text the font does not have yet, run "npm run fonts".');
    process.exit(1);
  }
  if (slug) console.log(`\nPreview: npm run serve, then http://localhost:8899/work/${slug}/`);
}

// --- add or update ----------------------------------------------------------
function importFile(file) {
  if (!fs.existsSync(file)) die(`No such file: ${file}`);
  let sub;
  try { sub = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { die(`${path.basename(file)} is not a file from the new-work form (${e.message}).`); }
  if (!sub || sub.format !== WM.FORMAT) die(`${path.basename(file)} is not a file from the new-work form.`);
  if (sub.version > WM.VERSION) die('This file was made by a newer version of the form than this script understands.');

  const work = WM.normalizeWork(sub.work);
  const issues = WM.problems(work);
  if (issues.length) die('The work is not ready yet:\n     ' + issues.join('\n     '));
  const images = sub.images || {};
  for (const id of WM.photoIds(work)) {
    if (!images[id]) die(`The page uses photo ${id}, but the file does not contain it.`);
  }

  const others = storedWorks();
  if (!work.id) work.id = 'w-' + crypto.randomBytes(6).toString('hex');
  const prev = others.find(o => o.data.work.id === work.id);

  let slug;
  if (prev) {
    slug = prev.data.slug;
  } else {
    // Clear of every page address already on the site.
    const taken = new Set(['works', 'cv', 'contact', 'exhibitions', 'work', 'assets', 'submit']);
    for (const p of lib().pages) taken.add(p.route.split('/').filter(Boolean).pop());
    const base = WM.slugFor(work);
    slug = base;
    for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
  }
  if (work.after && work.after.toLowerCase() === slug) work.after = '';

  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  const records = {};
  for (const id of WM.photoIds(work)) {
    const { record, buf } = preparePhoto(id, images[id]);
    records[id] = record;
    const dest = fileFor(record);
    if (!fs.existsSync(dest)) fs.writeFileSync(dest, buf);
    console.log(`  ${rel(dest)}  ${record.width}x${record.height}  ${(buf.length / 1e3).toFixed(0)}KB`);
  }

  // Bon's notes are for whoever imports the file, not for the public repo.
  const notes = work.notes;
  delete work.notes;

  fs.mkdirSync(WORKS_DIR, { recursive: true });
  const out = path.join(WORKS_DIR, `${slug}.json`);
  const stored = { format: WM.FORMAT, version: WM.VERSION, slug, work, images: records };
  writeJson(out, stored);

  if (prev) {
    const rest = others.filter(o => o !== prev);
    deleteUnused(Object.values(prev.data.images), new Set([...hashesIn(rest), ...Object.values(records).map(r => r.hash)]));
  }

  console.log(`\n${prev ? 'Updated' : 'Added'} "${WM.pageTitle(work)}" -> ${rel(out)}`);
  console.log(`  page: /work/${slug}/   photos: ${Object.keys(records).length}   ` +
              `on the Works page: ${work.after ? `after ${work.after}` : 'first'}`);
  if (notes) console.log(`\n  Notes from the form:\n${notes.split('\n').map(l => '  | ' + l).join('\n')}`);

  buildAndCheck(slug);
}

// --- export -------------------------------------------------------------------
function exportWork(slug, target) {
  const src = path.join(WORKS_DIR, `${slug}.json`);
  if (!fs.existsSync(src)) die(`No work added with the form is called "${slug}" (see content/form-works/).`);
  const stored = JSON.parse(fs.readFileSync(src, 'utf8'));
  const images = {};
  for (const [id, img] of Object.entries(stored.images)) {
    const f = fileFor(img);
    if (!fs.existsSync(f)) die(`${rel(f)} is missing.`);
    images[id] = { name: img.name, width: img.width, height: img.height, type: MIME[img.file_type] || 'image/jpeg',
                   data: fs.readFileSync(f).toString('base64') };
  }
  const out = target || here(`bon-kim-work-${slug}.json`);
  writeJson(out, { format: WM.FORMAT, version: WM.VERSION, work: stored.work, images });
  console.log(`Wrote ${out}\nOpen it in the form ("Open a saved file"), change it, download it, and import that.`);
}

// --- remove ---------------------------------------------------------------------
function removeWork(slug) {
  const all = storedWorks();
  const gone = all.find(o => o.data.slug === slug);
  if (!gone) die(`No work added with the form is called "${slug}" (see content/form-works/).`);
  const rest = all.filter(o => o !== gone);

  // Works placed after this one move up into its spot.
  for (const o of rest) {
    if (o.data.work.after === slug) {
      o.data.work.after = gone.data.work.after || '';
      writeJson(o.file, o.data);
      console.log(`  ${o.data.slug} now follows ${o.data.work.after || 'nothing (first)'}`);
    }
  }
  fs.unlinkSync(gone.file);
  console.log(`  removed ${rel(gone.file)}`);
  deleteUnused(Object.values(gone.data.images), hashesIn(rest));
  buildAndCheck(null);
}

// ---------------------------------------------------------------------------------
const args = process.argv.slice(2);
if (args[0] === '--remove' && args[1]) removeWork(args[1]);
else if (args[0] === '--export' && args[1]) exportWork(args[1], args[2] && here(args[2]));
else if (args.length === 1 && !args[0].startsWith('--')) importFile(here(args[0]));
else {
  console.log('Usage:\n' +
    '  npm run import -- <file.json>             add a work from the form (or update it)\n' +
    '  npm run import -- --export <slug> [file]  write an added work back out as a form file\n' +
    '  npm run import -- --remove <slug>         take an added work off the site');
  process.exit(args.length ? 1 : 0);
}

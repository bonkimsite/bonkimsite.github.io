/* The "new work" form (/submit/).
 *
 * Runs entirely in the browser. Photos are resized here to the width the site
 * serves (re-encoding also drops camera metadata, location included); the
 * layout and photos are kept in this browser's IndexedDB between visits; and
 * the result is one downloaded .json file holding both, which
 * build/import-work.js puts on the site. The preview renders the page with
 * work-markup.js, the same code the build uses, under the site's stylesheet.
 */
(function () {
  'use strict';

  const WM = window.WorkMarkup;
  const SITE = window.BON_SITE || { works: [], accents: [] };
  const MAX_W = 1800;            // site display width
  const JPEG_QUALITY = 0.85;
  const EMAIL_LIMIT = 20e6;
  const DEVICES = { desktop: { w: 1440, h: 900 }, phone: { w: 390, h: 844 } };
  const TYPE_LABEL = { photo: 'Photo', photos: 'Photos side by side', text: 'Text', video: 'Video' };

  const $ = id => document.getElementById(id);
  const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

  let state = blank();
  const images = new Map();      // id -> { blob, url, name, width, height }
  let preparing = 0;             // photos being resized, for the checklist
  let busy = 0;                  // photo work in progress: hold off tidying
  let storageOk = true;

  function blank() {
    return {
      id: 'w-' + uid(), title: '', year: '', details: '',
      accent: SITE.accents[0] || WM.DEFAULT_ACCENT,
      blocks: [], sidebar: '', thumbnail: '', after: '', notes: '',
    };
  }

  // ---------------------------------------------------------------- dom ---
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'disabled' || k === 'hidden' || k === 'multiple') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : String(c));
    }
    return el;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 7000);
  }

  function setStatus(msg) { $('status').textContent = msg; }

  const timers = {};
  function later(name, fn, ms) {
    clearTimeout(timers[name]);
    timers[name] = setTimeout(fn, ms);
  }

  function autoGrow(ta) {
    if (ta.dataset.grows) return;
    ta.dataset.grows = '1';
    const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 600) + 'px'; };
    ta.addEventListener('input', fit);
    requestAnimationFrame(fit);
  }

  // ------------------------------------------------------------ storage ---
  let dbPromise;
  function db() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        if (!window.indexedDB) { reject(new Error('no IndexedDB')); return; }
        const req = indexedDB.open('bon-new-work', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }
  async function tx(mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction('kv', mode);
      const req = fn(t.objectStore('kv'));
      t.oncomplete = () => resolve(req && req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }
  const dbGet = key => tx('readonly', s => s.get(key));
  const dbPut = (key, val) => tx('readwrite', s => s.put(val, key));
  const dbDel = key => tx('readwrite', s => s.delete(key));
  const dbKeys = () => tx('readonly', s => s.getAllKeys());
  const dbClear = () => tx('readwrite', s => s.clear());

  function storageFailed() {
    if (!storageOk) return;
    storageOk = false;
    setStatus('');
    toast('This browser won’t keep your progress. Download the file before closing the page.');
  }

  // Every photo the draft still refers to, finished or not.
  function referencedImages() {
    const ids = new Set();
    for (const b of state.blocks) {
      if (b.type === 'photo' && b.image) ids.add(b.image);
      if (b.type === 'photos') for (const i of b.items) if (i.image) ids.add(i.image);
    }
    return ids;
  }

  async function save() {
    // Photos no longer on the page are let go, unless one is still on its way
    // to the block it was added for.
    const keep = referencedImages();
    for (const [id, img] of busy ? [] : images) {
      if (keep.has(id)) continue;
      URL.revokeObjectURL(img.url);
      images.delete(id);
      if (storageOk) dbDel('img:' + id).catch(() => {});
    }
    if (!storageOk) return;
    try {
      await dbPut('state', JSON.parse(JSON.stringify(state)));
      setStatus('Saved in this browser');
    } catch (e) { storageFailed(); }
  }

  async function restore() {
    const saved = await dbGet('state');
    if (!saved) return;
    const keys = await dbKeys();
    for (const key of keys) {
      if (!String(key).startsWith('img:')) continue;
      const rec = await dbGet(key);
      if (rec && rec.blob) images.set(key.slice(4), { ...rec, url: URL.createObjectURL(rec.blob) });
    }
    state = adopt(saved);
  }

  // Fills in anything an older draft or a saved file lacks.
  function adopt(w) {
    const s = Object.assign(blank(), w || {});
    s.blocks = (Array.isArray(s.blocks) ? s.blocks : []).filter(b => b && TYPE_LABEL[b.type]).map(b => {
      const out = Object.assign({ key: uid() }, b);
      if (out.type === 'photo') out.size = out.size || 'full';
      if (out.type === 'photos') {
        out.items = (out.items || []).map(i => ({ image: i.image || '', caption: i.caption || '' }));
        while (out.items.length < 2) out.items.push({ image: '', caption: '' });
      }
      for (const k of ['caption', 'text', 'url']) if (k in out && out[k] == null) out[k] = '';
      return out;
    });
    return s;
  }

  // ------------------------------------------------------------- photos ---
  const isImageFile = f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|avif|hei[cf]|tiff?)$/i.test(f.name);

  async function decode(file) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (e) { /* fall back to an <img>, which reads more formats in Safari */ }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  const toBlob = (canvas, type, q) => new Promise(r => canvas.toBlob(r, type, q));
  function canvasOf(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  // Resized to the site's width, halving first so large photos stay sharp.
  async function prepare(file) {
    const src = await decode(file);
    const sw = src.naturalWidth || src.width;
    const sh = src.naturalHeight || src.height;
    if (!sw || !sh) throw new Error('empty image');
    const scale = Math.min(1, MAX_W / sw);
    const w = Math.max(1, Math.round(sw * scale));
    const hgt = Math.max(1, Math.round(sh * scale));

    let cur = src, cw = sw, ch = sh;
    while (cw / 2 >= w) {
      const nw = Math.round(cw / 2), nh = Math.round(ch / 2);
      const c = canvasOf(nw, nh);
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(cur, 0, 0, nw, nh);
      cur = c; cw = nw; ch = nh;
    }
    const out = canvasOf(w, hgt);
    const ctx = out.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    // Drawings and screenshots may be transparent: keep that as WebP. Photos
    // become JPEG on white.
    const alpha = /png|webp|gif|avif/i.test(file.type);
    if (!alpha) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, hgt); }
    ctx.drawImage(cur, 0, 0, w, hgt);
    if (src.close) src.close();

    let blob = await toBlob(out, alpha ? 'image/webp' : 'image/jpeg', JPEG_QUALITY);
    if (alpha && (!blob || blob.type !== 'image/webp')) blob = await toBlob(out, 'image/png');
    if (!blob) throw new Error('could not encode');
    return { blob, width: w, height: hgt, name: file.name };
  }

  function readError(file) {
    if (/\.hei[cf]$/i.test(file.name)) {
      return `“${file.name}” is an iPhone HEIC photo, which this browser can’t read. Open it in Photos or Preview, export it as JPEG, and add that instead (or use Safari).`;
    }
    return `“${file.name}” couldn’t be read as a photo. Try saving it as a JPEG first.`;
  }

  // Run photo work so that saving doesn't tidy away a photo before the block
  // it belongs to has it.
  async function holding(fn) {
    busy++;
    try { return await fn(); }
    finally { busy--; later('save', save, 400); }
  }

  async function addImage(file) {
    preparing++;
    setStatus('Preparing photos…');
    renderChecklist();
    try {
      const p = await prepare(file);
      const id = 'p' + uid();
      images.set(id, { ...p, url: URL.createObjectURL(p.blob) });
      if (storageOk) {
        await dbPut('img:' + id, { blob: p.blob, name: p.name, width: p.width, height: p.height }).catch(storageFailed);
      }
      return id;
    } finally {
      preparing--;
      renderChecklist();
    }
  }

  const addPhotoBlocks = files => holding(async () => {
    for (const f of [...files]) {
      if (!isImageFile(f)) { toast(`“${f.name}” isn’t a photo.`); continue; }
      try {
        const id = await addImage(f);
        state.blocks.push({ key: uid(), type: 'photo', image: id, size: 'full', caption: '' });
        changed(true);
      } catch (e) { toast(readError(f)); }
    }
  });

  const addSideBySide = files => holding(async () => {
    const list = [...files].filter(isImageFile);
    if (list.length > 4) toast('Side by side takes up to 4 photos; the first 4 were used.');
    const b = { key: uid(), type: 'photos', items: [] };
    for (const f of list.slice(0, 4)) {
      try { b.items.push({ image: await addImage(f), caption: '' }); }
      catch (e) { toast(readError(f)); }
    }
    while (b.items.length < 2) b.items.push({ image: '', caption: '' });
    state.blocks.push(b);
    changed(true);
  });

  // -------------------------------------------------------- change flow ---
  function changed(structural) {
    if (structural) { renderBlocks(); renderThumbs(); }
    renderChecklist();
    setStatus(storageOk ? 'Saving…' : '');
    later('save', save, 400);
    later('preview', updatePreview, 200);
  }

  // ---------------------------------------------------------- the about ---
  function bindField(id, key) {
    const el = $(id);
    el.value = state[key] || '';
    el.oninput = () => { state[key] = el.value; changed(false); };
    if (el.tagName === 'TEXTAREA') autoGrow(el);
  }

  function renderSwatches() {
    const box = $('swatches');
    const current = WM.safeColor(state.accent);
    const pick = c => { state.accent = c; renderSwatches(); changed(false); };
    const presets = SITE.accents.length ? SITE.accents : [WM.DEFAULT_ACCENT];
    const swatches = presets.map(c => h('button', {
      type: 'button', class: 'swatch', role: 'radio', style: `background:${c}`,
      'aria-checked': String(WM.safeColor(c) === current), 'aria-label': c, title: c,
      onclick: () => pick(c),
    }));
    const isCustom = !presets.some(c => WM.safeColor(c) === current);
    const custom = h('input', {
      type: 'color', value: toHex(current), 'aria-label': 'Choose another colour',
      oninput: e => { state.accent = e.target.value; changed(false); },
      onchange: () => renderSwatches(),
    });
    const label = h('label', { class: 'swatch-custom' + (isCustom ? ' is-custom' : '') }, custom, isCustom ? 'Your colour' : 'Other…');
    box.replaceChildren(...swatches, label);
  }

  function toHex(c) {
    if (c.startsWith('#')) return c;
    const m = /(\d+),\s*(\d+),\s*(\d+)/.exec(c);
    return m ? '#' + [m[1], m[2], m[3]].map(n => Number(n).toString(16).padStart(2, '0')).join('') : '#5898b1';
  }

  // ---------------------------------------------------------- the blocks ---
  function renderBlocks() {
    $('blocks').replaceChildren(...state.blocks.map(blockCard));
    $('blocks-empty').hidden = state.blocks.length > 0;
  }

  function iconBtn(text, label, disabled, onclick, act) {
    return h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, title: label, disabled, onclick, 'data-act': act }, text);
  }

  function blockCard(b, i) {
    const n = state.blocks.length;
    const head = h('div', { class: 'block-head' },
      h('span', { class: 'grip', 'aria-hidden': 'true' }, '⋮⋮'),
      h('span', { class: 'block-type' }, `${i + 1} · ${TYPE_LABEL[b.type]}`),
      h('div', { class: 'block-tools' },
        iconBtn('↑', 'Move up', i === 0, () => move(i, i - 1, 'up'), 'up'),
        iconBtn('↓', 'Move down', i === n - 1, () => move(i, i + 1, 'down'), 'down'),
        iconBtn('✕', 'Remove', false, () => removeBlock(i), 'remove')));
    const li = h('li', { class: `block block-${b.type}`, 'data-key': b.key }, head, h('div', { class: 'block-body' }, blockBody(b)));
    dragToMove(li, head, i);
    return li;
  }

  function blockBody(b) {
    if (b.type === 'photo') {
      return h('div', { class: 'photo-row' },
        slot(b.image, id => { b.image = id; changed(true); }),
        h('div', {},
          h('div', { class: 'field' },
            h('span', { class: 'label' }, 'Size'),
            segmented([['full', 'Full width'], ['two-thirds', 'Two-thirds'], ['half', 'Half']], b.size,
              v => { b.size = v; changed(false); })),
          textField('Caption (optional)', b.caption, v => { b.caption = v; changed(false); })));
    }
    if (b.type === 'photos') {
      const items = b.items.map((it, j) => h('div', { class: 'side-item' },
        slot(it.image, id => { it.image = id; changed(true); }),
        textField('Caption', it.caption, v => { it.caption = v; changed(false); }),
        b.items.length > 2
          ? h('button', { type: 'button', class: 'link-btn', onclick: () => { b.items.splice(j, 1); changed(true); } }, 'Remove this one')
          : null));
      return h('div', {},
        h('div', { class: 'side-grid', style: `--n:${b.items.length}` }, items),
        b.items.length < 4
          ? h('button', { type: 'button', class: 'link-btn', onclick: () => { b.items.push({ image: '', caption: '' }); changed(true); } }, '+ Add another (up to 4)')
          : null);
    }
    if (b.type === 'text') {
      const ta = h('textarea', { rows: 5, value: b.text, 'aria-label': 'Text', oninput: e => { b.text = e.target.value; changed(false); } });
      autoGrow(ta);
      return h('div', {}, toolbar(ta), ta);
    }
    if (b.type === 'video') {
      const status = h('div', { class: 'video-status' });
      const show = () => {
        const v = WM.parseVideo(b.url);
        status.className = 'video-status ' + (v ? 'ok' : b.url.trim() ? 'bad' : '');
        status.textContent = v
          ? `✓ ${v.provider === 'youtube' ? 'YouTube' : 'Vimeo'} video`
          : b.url.trim() ? 'This doesn’t look like a YouTube or Vimeo link.' : 'Paste the link from YouTube or Vimeo.';
      };
      show();
      const input = h('input', {
        type: 'url', value: b.url, placeholder: 'https://youtu.be/…', 'aria-label': 'Video link',
        oninput: e => { b.url = e.target.value; show(); changed(false); },
      });
      return h('div', {},
        h('label', { class: 'field' }, h('span', { class: 'label' }, 'Link'), input, status),
        textField('Caption (optional)', b.caption, v => { b.caption = v; changed(false); }));
    }
    return null;
  }

  function textField(label, value, onInput) {
    return h('label', { class: 'field' },
      h('span', { class: 'label' }, label),
      h('input', { type: 'text', value, oninput: e => onInput(e.target.value) }));
  }

  function segmented(options, value, onPick) {
    const group = h('div', { class: 'seg', role: 'group' });
    for (const [v, label] of options) {
      group.append(h('button', {
        type: 'button', 'aria-pressed': String(v === value),
        onclick: () => {
          for (const btn of group.children) btn.setAttribute('aria-pressed', 'false');
          group.children[options.findIndex(o => o[0] === v)].setAttribute('aria-pressed', 'true');
          onPick(v);
        },
      }, label));
    }
    return group;
  }

  // **bold**, *italic* and [words](link), applied to the selection.
  function toolbar(ta) {
    const wrap = (before, after, placeholder) => {
      const s = ta.selectionStart, e = ta.selectionEnd;
      const sel = ta.value.slice(s, e) || placeholder;
      ta.setRangeText(before + sel + after, s, e, 'end');
      ta.focus();
      ta.setSelectionRange(s + before.length, s + before.length + sel.length);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    };
    return h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'tb-b', title: 'Bold', onclick: () => wrap('**', '**', 'bold text') }, 'B'),
      h('button', { type: 'button', class: 'tb-i', title: 'Italic', onclick: () => wrap('*', '*', 'italic text') }, 'I'),
      h('button', {
        type: 'button', title: 'Link',
        onclick: () => {
          const url = (prompt('Paste the link (starting with https://)', 'https://') || '').trim();
          if (!/^(https?:\/\/\S+\.\S+|mailto:\S+@\S+)$/i.test(url)) {
            if (url && url !== 'https://') toast('That doesn’t look like a web address. Links start with https://');
            return;
          }
          wrap('[', `](${url})`, 'link text');
        },
      }, 'Link'),
      h('small', {}, 'Select words, then press B, I or Link.'));
  }

  // A place for one photo: click to choose, or drop a file on it.
  function slot(id, onSet) {
    const img = id && images.get(id);
    const input = h('input', { type: 'file', accept: 'image/*', hidden: true });
    const el = h('div', {
      class: 'slot' + (img ? ' has-photo' : ''), tabindex: '0', role: 'button',
      'aria-label': img ? 'Replace this photo' : 'Choose a photo',
    },
      img ? h('img', { src: img.url, alt: '' }) : h('span', { class: 'slot-empty' }, 'Choose a photo', h('small', {}, 'or drop one here')),
      img ? h('span', { class: 'slot-replace' }, 'Replace') : null,
      input);
    const take = async file => {
      if (!isImageFile(file)) { toast(`“${file.name}” isn’t a photo.`); return; }
      el.classList.add('busy');
      await holding(async () => {
        try { onSet(await addImage(file)); }
        catch (e) { el.classList.remove('busy'); toast(readError(file)); }
      });
    };
    input.addEventListener('click', e => e.stopPropagation());
    input.addEventListener('change', () => { if (input.files[0]) take(input.files[0]); });
    el.addEventListener('click', () => input.click());
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
    });
    fileDrop(el, files => take(files[0]));
    return el;
  }

  const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  function fileDrop(el, onFiles) {
    el.addEventListener('dragover', e => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      el.classList.add('over');
    });
    el.addEventListener('dragleave', () => el.classList.remove('over'));
    el.addEventListener('drop', e => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      el.classList.remove('over');
      if (e.dataTransfer.files.length) onFiles(e.dataTransfer.files);
    });
  }

  function move(from, to, act) {
    if (to < 0 || to >= state.blocks.length || from === to) return;
    const [b] = state.blocks.splice(from, 1);
    state.blocks.splice(to, 0, b);
    changed(true);
    // Keep the keyboard where it was: on the same button of the moved block.
    if (act) {
      const li = document.querySelector(`.block[data-key="${b.key}"]`);
      const btn = li && (li.querySelector(`[data-act="${act}"]:not(:disabled)`) || li.querySelector('[data-act]:not(:disabled)'));
      if (btn) btn.focus();
    }
  }

  function removeBlock(i) {
    const b = state.blocks[i];
    const hasContent = (b.type === 'text' && b.text.trim()) || (b.type === 'video' && b.url.trim()) ||
      (b.type === 'photo' && b.image) || (b.type === 'photos' && b.items.some(x => x.image));
    if (hasContent && !confirm(`Remove this ${TYPE_LABEL[b.type].toLowerCase()}?`)) return;
    state.blocks.splice(i, 1);
    changed(true);
  }

  // Dragging a block by its top bar.
  let dragFrom = null;
  function dragToMove(li, head, i) {
    head.addEventListener('pointerdown', e => { if (!e.target.closest('button')) li.draggable = true; });
    li.addEventListener('dragstart', e => {
      if (!li.draggable) return;
      dragFrom = i;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(i));
      li.classList.add('dragging');
    });
    li.addEventListener('dragend', () => {
      li.draggable = false;
      dragFrom = null;
      document.querySelectorAll('.block').forEach(x => x.classList.remove('dragging', 'mark-before', 'mark-after'));
    });
    const below = e => { const r = li.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; };
    li.addEventListener('dragover', e => {
      if (dragFrom === null) return;
      e.preventDefault();
      li.classList.toggle('mark-after', below(e));
      li.classList.toggle('mark-before', !below(e));
    });
    li.addEventListener('dragleave', () => li.classList.remove('mark-before', 'mark-after'));
    li.addEventListener('drop', e => {
      if (dragFrom === null) return;
      e.preventDefault();
      let to = i + (below(e) ? 1 : 0);
      if (dragFrom < to) to--;
      move(dragFrom, to);
    });
  }
  document.addEventListener('pointerup', () => {
    if (dragFrom === null) document.querySelectorAll('.block[draggable="true"]').forEach(li => { li.draggable = false; });
  });

  // ------------------------------------------------------ works page ---
  function renderThumbs() {
    const w = WM.normalizeWork(state);
    const ids = WM.photoIds(w);
    $('thumbs-note').textContent = ids.length ? 'Shown on the Works page, linking to this page.' : 'Add a photo to the page first.';
    $('thumbs').replaceChildren(...ids.map((id, n) => h('button', {
      type: 'button', class: 'thumb', role: 'radio', 'aria-checked': String(id === w.thumbnail),
      'aria-label': `Photo ${n + 1}`,
      onclick: () => { state.thumbnail = id; renderThumbs(); changed(false); },
    }, h('img', { src: images.get(id) ? images.get(id).url : '', alt: '' }))));
  }

  function renderAfter() {
    const sel = $('f-after');
    sel.replaceChildren(
      h('option', { value: '' }, 'First, before all the others'),
      ...SITE.works.map(wk => h('option', { value: wk.slug }, `After “${wk.title}”`)));
    sel.value = SITE.works.some(wk => wk.slug === state.after) ? state.after : '';
    sel.onchange = () => { state.after = sel.value; changed(false); };
  }

  // ----------------------------------------------------------- send ---
  const usedIds = () => WM.photoIds(WM.normalizeWork(state)).filter(id => images.has(id));
  const fileSize = () => usedIds().reduce((n, id) => n + images.get(id).blob.size, 0) * 4 / 3 + 4000;
  const mb = n => n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;

  function renderChecklist() {
    const w = WM.normalizeWork(state);
    const todo = [];
    const notes = [];
    if (preparing) todo.push(`${preparing} photo${preparing > 1 ? 's are' : ' is'} still being prepared…`);
    todo.push(...WM.problems(w));
    state.blocks.forEach((b, i) => {
      const where = `Block ${i + 1}`;
      if (b.type === 'video' && b.url.trim() && !WM.parseVideo(b.url)) todo.push(`${where}: the video link isn’t a YouTube or Vimeo address.`);
      if (b.type === 'video' && !b.url.trim()) notes.push(`${where}: the video has no link yet, so it will be left out.`);
      if (b.type === 'text' && !b.text.trim()) notes.push(`${where}: the text is empty, so it will be left out.`);
      if (b.type === 'photos' && b.items.some(x => !x.image)) notes.push(`${where}: empty photo spaces will be left out.`);
    });
    const items = [
      ...todo.map(t => h('li', { class: 'todo' }, t)),
      ...notes.map(t => h('li', { class: 'note' }, t)),
    ];
    if (!todo.length) items.unshift(h('li', { class: 'ready' }, 'Ready to send.'));
    $('checklist').replaceChildren(...items);

    const size = fileSize();
    $('size-note').textContent = !usedIds().length ? ''
      : size < EMAIL_LIMIT
        ? `The file will be about ${mb(size)}, small enough to attach to an email.`
        : `The file will be about ${mb(size)}, too big for most email. Send it with WeTransfer or Google Drive instead.`;
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1]);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  async function download() {
    if (preparing) { toast('Wait a moment: photos are still being prepared.'); return; }
    const btn = $('download');
    btn.disabled = true;
    try {
      const imgs = {};
      for (const id of usedIds()) {
        const im = images.get(id);
        imgs[id] = { name: im.name, width: im.width, height: im.height, type: im.blob.type, data: await blobToBase64(im.blob) };
      }
      const payload = { format: WM.FORMAT, version: WM.VERSION, savedAt: new Date().toISOString(), work: state, images: imgs };
      const name = `bon-kim-work-${WM.slugFor(WM.normalizeWork(state))}.json`;
      const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(payload)], { type: 'application/json' })), download: name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      const ready = !WM.problems(WM.normalizeWork(state)).length;
      toast(ready
        ? `Downloaded “${name}”. Attach it to an email. Your work stays here in case you want to change something.`
        : `Downloaded “${name}” as a copy to keep. It isn’t ready to go on the site yet: see the list above the button.`);
    } finally {
      btn.disabled = false;
    }
  }

  function base64ToBlob(b64, type) {
    const bin = atob(String(b64).replace(/^data:[^,]*,/, ''));
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], { type: type || 'image/jpeg' });
  }

  const hasContent = () => state.title || state.blocks.length || state.sidebar || state.details;

  async function openSaved(file) {
    let data;
    try { data = JSON.parse(await file.text()); } catch (e) { data = null; }
    if (!data || data.format !== WM.FORMAT) { toast(`“${file.name}” isn’t a file from this form.`); return; }
    if (hasContent() && !confirm('Replace what is here with the saved file?')) return;
    await holding(async () => {
      clearTimeout(timers.save);
      await reset();
      let bad = 0;
      for (const [id, im] of Object.entries(data.images || {})) {
        let blob;
        try { blob = base64ToBlob(im.data, im.type); } catch (e) { bad++; continue; }
        images.set(id, { blob, name: im.name, width: im.width, height: im.height, url: URL.createObjectURL(blob) });
      }
      state = adopt(data.work);
      renderAll();
      changed(true);
      if (storageOk) {
        for (const [id, im] of images) {
          await dbPut('img:' + id, { blob: im.blob, name: im.name, width: im.width, height: im.height }).catch(storageFailed);
        }
      }
      toast(bad ? `Opened “${file.name}”, but ${bad} photo(s) in it were damaged.` : `Opened “${file.name}”.`);
    });
  }

  async function reset() {
    for (const img of images.values()) URL.revokeObjectURL(img.url);
    images.clear();
    state = blank();
    if (storageOk) await dbClear().catch(storageFailed);
  }

  // ---------------------------------------------------------- preview ---
  let device = 'desktop';
  let frameReady = false;
  let lastHtml = null;

  function pageHtml() {
    const w = WM.normalizeWork(state);
    if (!w.title) w.title = 'Title of the work';
    const image = id => {
      const img = images.get(id);
      return img ? { src: img.url, width: img.width, height: img.height } : null;
    };
    return WM.workMarkup(w, { image, preview: true });
  }

  function previewDoc(body) {
    const base = new URL('./', location.href).href;
    const css = new URL('../assets/styles.css', location.href).href;
    return '<!doctype html><html lang="en" class="theme-light"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Preview — Bon Kim</title>' +
      `<base href="${base}" target="_blank"><link rel="stylesheet" href="${css}"></head>` +
      '<body class="kind-work"><header class="site-header"><h1 class="site-title"><a>Bon Kim</a></h1>' +
      '<nav class="site-nav"><a class="nav-works">Works</a><span class="sep sep-1">/</span><a class="nav-cv">CV</a>' +
      '<span class="sep sep-2">/</span><a class="nav-contact">Contact</a></nav></header>' +
      `<main class="site-main"><article class="page" id="page">${body}</article></main></body></html>`;
  }

  function updatePreview() {
    if (!frameReady) return;
    const html = pageHtml();
    if (html === lastHtml) return;
    lastHtml = html;
    const page = $('frame').contentDocument && $('frame').contentDocument.getElementById('page');
    if (page) page.innerHTML = html;
  }

  // The page is drawn at a real screen width and scaled down to fit, so type
  // and spacing are what visitors will see.
  function fitFrame() {
    const d = DEVICES[device];
    const stage = $('stage');
    const cs = getComputedStyle(stage);
    const availW = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const availH = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const scale = Math.max(0.1, Math.min(1, availW / d.w));
    const height = Math.max(d.h, Math.floor(availH / scale));
    const frame = $('frame');
    frame.style.width = d.w + 'px';
    frame.style.height = height + 'px';
    frame.style.transform = `scale(${scale})`;
    const box = $('frame-box');
    box.style.width = d.w * scale + 'px';
    box.style.height = height * scale + 'px';
    box.classList.toggle('phone', device === 'phone');
  }

  function setupPreview() {
    const frame = $('frame');
    frame.addEventListener('load', () => { frameReady = true; lastHtml = null; fitFrame(); updatePreview(); });
    frame.srcdoc = previewDoc('');
    for (const btn of document.querySelectorAll('[data-device]')) {
      btn.addEventListener('click', () => {
        device = btn.dataset.device;
        for (const b of document.querySelectorAll('[data-device]')) b.setAttribute('aria-pressed', String(b === btn));
        fitFrame();
      });
    }
    new ResizeObserver(fitFrame).observe($('stage'));
    fitFrame();
    $('open-preview').addEventListener('click', () => {
      const url = URL.createObjectURL(new Blob([previewDoc(pageHtml())], { type: 'text/html' }));
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
  }

  // ------------------------------------------------------------- setup ---
  function renderAll() {
    bindField('f-title', 'title');
    bindField('f-year', 'year');
    bindField('f-details', 'details');
    bindField('f-sidebar', 'sidebar');
    bindField('f-notes', 'notes');
    renderSwatches();
    renderBlocks();
    renderThumbs();
    renderAfter();
    renderChecklist();
    lastHtml = null;
    updatePreview();
  }

  function setupControls() {
    $('f-sidebar').before(toolbar($('f-sidebar')));

    const pick = (btn, input, onFiles) => {
      $(btn).addEventListener('click', () => { $(input).value = ''; $(input).click(); });
      $(input).addEventListener('change', () => { if ($(input).files.length) onFiles([...$(input).files]); });
    };
    pick('add-photo', 'add-photo-input', addPhotoBlocks);
    pick('add-photos', 'add-photos-input', addSideBySide);
    $('add-text').addEventListener('click', () => {
      state.blocks.push({ key: uid(), type: 'text', text: '' });
      changed(true);
      document.querySelector('.block:last-child textarea').focus();
    });
    $('add-video').addEventListener('click', () => {
      state.blocks.push({ key: uid(), type: 'video', url: '', caption: '' });
      changed(true);
      document.querySelector('.block:last-child input[type="url"]').focus();
    });
    fileDrop($('drop'), files => addPhotoBlocks(files));

    // A photo dropped beside its target shouldn't replace the whole page.
    window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', e => { if (hasFiles(e)) e.preventDefault(); });

    $('download').addEventListener('click', download);
    $('open-file').addEventListener('click', () => { $('open-input').value = ''; $('open-input').click(); });
    $('open-input').addEventListener('change', () => { if ($('open-input').files[0]) openSaved($('open-input').files[0]); });
    $('start-over').addEventListener('click', async () => {
      if (busy) { toast('Wait a moment: photos are still being prepared.'); return; }
      if (hasContent() && !confirm('Start over? This clears everything here. Download the file first if you want to keep it.')) return;
      clearTimeout(timers.save);
      await reset();
      renderAll();
      changed(true);
    });
  }

  async function init() {
    setupControls();
    try { await restore(); }
    catch (e) { storageFailed(); }
    renderAll();
    setupPreview();
  }

  init();
})();

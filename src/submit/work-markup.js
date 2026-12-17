/* Turns a work described with the "new work" form into the page's HTML.
 *
 * Shared by the form (site/submit/), which uses it for its live preview, and by
 * the build (build/lib.js), which makes the real page from it. Both therefore
 * agree on what a filled-in form looks like: a title in the work's colour, a
 * details line, then a wide main column with a narrow column of credits on the
 * right, written with the same classes as the pages in content/.
 *
 * Plain browser script and CommonJS module in one, with no dependencies.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WorkMarkup = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FORMAT = 'bon-kim-work';
  const VERSION = 1;

  // Photo sizes within the main column. Each stands on its own line; photos
  // meant to sit next to each other go in a "photos side by side" block.
  const SIZES = { full: null, 'two-thirds': '65%', half: '50%' };

  const DEFAULT_ACCENT = 'rgb(88, 152, 177)';

  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // Same rule as build/lib.js, so a work's address is predictable.
  function slugify(s) {
    return String(s).toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function safeColor(c) {
    const s = String(c || '').trim();
    if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
    const m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(s);
    if (m && [m[1], m[2], m[3]].every(n => Number(n) <= 255)) return `rgb(${m[1]}, ${m[2]}, ${m[3]})`;
    return DEFAULT_ACCENT;
  }

  function parseVideo(url) {
    const s = String(url || '').trim();
    let m = /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#\s]*&)?v=|embed\/|shorts\/|live\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/.exec(s);
    if (m) return { provider: 'youtube', id: m[1] };
    m = /vimeo\.com\/(?:video\/|channels\/[^/\s]+\/|groups\/[^/\s]+\/videos\/)?(\d{6,})/.exec(s);
    if (m) return { provider: 'vimeo', id: m[1] };
    return null;
  }

  // --- text ----------------------------------------------------------------
  // A tiny, forgiving syntax for the text boxes: **bold**, *italic*,
  // [words](https://link), bare links, and line breaks as typed. Everything
  // else is shown literally.
  function emphasis(s) {
    return s
      .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<b>$1</b>')
      .replace(/\*(?=\S)([^*\n]*?\S)\*/g, '<i>$1</i>');
  }

  function inline(raw, accent) {
    const color = safeColor(accent);
    const slots = [];
    const hold = html => `\u0000${slots.push(html) - 1}\u0000`;
    const link = (url, label) => {
      const ext = /^https?:/i.test(url) ? ' target="_blank" rel="noopener"' : '';
      return `<a href="${esc(url)}"${ext} style="color: ${color};"><u>${label}</u></a>`;
    };

    let s = String(raw == null ? '' : raw).replace(/\u0000/g, '').replace(/\r\n?/g, '\n').trim();
    s = s.replace(/\[([^\]\n]+)\]\(\s*((?:https?:\/\/|mailto:)[^\s)]+)\s*\)/gi,
      (_, label, url) => hold(link(url, emphasis(esc(label)))));
    s = s.replace(/https?:\/\/[^\s<>()\u0000]*[^\s<>().,;:!?'"\u0000]/gi,
      url => hold(link(url, esc(url))));
    s = emphasis(esc(s));
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => slots[Number(i)]);
    return s.replace(/\n/g, '<br />\n');
  }

  // --- the work ------------------------------------------------------------
  // Brings anything the form saved (or a hand-edited file) into one known
  // shape, dropping empty blocks and anything unrecognised.
  function normalizeWork(w) {
    w = w || {};
    const str = v => (typeof v === 'string' ? v : v == null ? '' : String(v))
      .replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
    const blocks = [];
    for (const b of Array.isArray(w.blocks) ? w.blocks : []) {
      if (!b || typeof b !== 'object') continue;
      if (b.type === 'photo' && b.image) {
        blocks.push({
          type: 'photo',
          image: str(b.image),
          size: Object.prototype.hasOwnProperty.call(SIZES, b.size) ? b.size : 'full',
          caption: str(b.caption).trim(),
        });
      } else if (b.type === 'photos') {
        const items = (Array.isArray(b.items) ? b.items : [])
          .filter(i => i && i.image)
          .slice(0, 4)
          .map(i => ({ image: str(i.image), caption: str(i.caption).trim() }));
        if (items.length === 1) blocks.push({ type: 'photo', image: items[0].image, size: 'full', caption: items[0].caption });
        else if (items.length) blocks.push({ type: 'photos', items });
      } else if (b.type === 'text' && str(b.text).trim()) {
        blocks.push({ type: 'text', text: str(b.text).trim() });
      } else if (b.type === 'video' && parseVideo(b.url)) {
        blocks.push({ type: 'video', url: str(b.url).trim(), caption: str(b.caption).trim() });
      }
    }
    const photos = photoIds({ blocks });
    const thumb = str(w.thumbnail);
    return {
      id: str(w.id).trim(),
      title: str(w.title).replace(/\s+/g, ' ').trim(),
      year: str(w.year).replace(/\s+/g, ' ').trim(),
      details: str(w.details).trim(),
      accent: safeColor(w.accent),
      blocks,
      sidebar: str(w.sidebar).trim(),
      thumbnail: photos.includes(thumb) ? thumb : (photos[0] || ''),
      after: str(w.after),
      notes: str(w.notes).trim(),
    };
  }

  // Every photo the page shows, in order.
  function photoIds(w) {
    const ids = [];
    for (const b of w.blocks || []) {
      if (b.type === 'photo' && b.image) ids.push(b.image);
      if (b.type === 'photos') for (const i of b.items || []) if (i && i.image) ids.push(i.image);
    }
    return [...new Set(ids)];
  }

  // What a work still needs before it can go on the site. Empty when ready.
  function problems(w) {
    const out = [];
    if (!w.title) out.push('The work needs a title.');
    if (!photoIds(w).length) out.push('Add at least one photo (it is also the picture on the Works page).');
    return out;
  }

  const titleText = w => w.year ? `${w.title} (${w.year})` : w.title;
  const pageTitle = w => w.year ? `${w.title}, ${w.year}` : w.title;
  // The page's address. A title with no Latin letters (열곡) gives "work-2026".
  const slugFor = w => (slugify(w.title) ? slugify(`${w.title} ${w.year}`) : slugify(`work ${w.year}`)) || 'work';

  const plain = html => String(html).replace(/<[^>]*>/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();

  // A caption inside a photo that is itself a link cannot hold links of its
  // own, so there they become plain coloured text.
  function caption(text, accent, insideLink) {
    if (!text) return '';
    let html = inline(text, accent);
    if (insideLink) {
      html = html
        .replace(/<a\b[^>]*?(\sstyle="[^"]*")?>/g, (f, style) => `<span${style || ''}>`)
        .replace(/<\/a>/g, '</span>');
    }
    return '<figcaption><span class="small" style="--type-scale: 0.78; color: rgba(0, 0, 0, 0.5);">' +
      html + '</span></figcaption>';
  }

  // `opts.image(id)` says where a photo is and how big: { src, width, height }.
  // The real page opens each photo large when clicked; the form's preview
  // (`opts.preview`) shows plain photos, and a still in place of a video player.
  function photoFigure(id, width, cap, w, opts) {
    const img = opts.image(id);
    if (!img) return '';
    const capHtml = caption(cap, w.accent, !opts.preview);
    const alt = esc(plain(capHtml) || pageTitle(w));
    const tag = `<img src="${esc(img.src)}" width="${img.width}" height="${img.height}" alt="${alt}">`;
    const style = `--ar:${img.width}/${img.height}` + (width ? `;--w:${width}` : '');
    const phone = width ? ' fig-phone-full' : '';
    if (opts.preview) return `<figure class="fig${phone}" style="${style}">${tag}${capHtml}</figure>`;
    return `<figure class="fig${phone} fig-link" style="${style}">` +
      `<a href="${esc(img.src)}" data-lightbox="page">${tag}${capHtml}</a></figure>`;
  }

  function videoFigure(url, cap, w, opts) {
    const v = parseVideo(url);
    const capHtml = caption(cap, w.accent, false);
    let player;
    if (opts.preview) {
      // A still rather than a player, so typing doesn't reload the video.
      const still = v.provider === 'youtube' ? `background-image:url(https://i.ytimg.com/vi/${v.id}/hqdefault.jpg);` : '';
      player = `<div style="${still}width:100%;height:100%;background-color:#222;background-size:cover;background-position:center;` +
        `display:grid;place-items:center;color:#fff;font:600 1.3rem/1 sans-serif">▶ ${v.provider === 'youtube' ? 'YouTube' : 'Vimeo'}</div>`;
    } else if (v.provider === 'youtube') {
      player = `<iframe class="video" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}" title="${esc(pageTitle(w))}" ` +
        'loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; ' +
        'gyroscope; picture-in-picture" allowfullscreen></iframe>';
    } else {
      player = `<iframe class="video" src="https://player.vimeo.com/video/${encodeURIComponent(v.id)}" title="${esc(pageTitle(w))}" ` +
        'loading="lazy" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>';
    }
    return `<figure class="fig fig-video" style="--ar:16/9">${player}${capHtml}</figure>`;
  }

  function workMarkup(work, opts) {
    const w = normalizeWork(work);
    const accent = w.accent;
    const blocks = w.blocks.map(b => {
      if (b.type === 'photo') return photoFigure(b.image, SIZES[b.size], b.caption, w, opts);
      if (b.type === 'photos') {
        return '<div class="cols cols-equal" style="--gap:1rem">' +
          b.items.map(i => `<div class="col">${photoFigure(i.image, null, i.caption, w, opts)}</div>`).join('') +
          '</div>';
      }
      if (b.type === 'text') return `<span class="bodyoftextlight" style="--type-scale: 1.1;">${inline(b.text, accent)}</span>`;
      if (b.type === 'video') return videoFigure(b.url, b.caption, w, opts);
      return '';
    }).filter(Boolean);

    const details = w.details
      ? `<span class="small" style="--type-scale: 0.9;">${inline(w.details, accent)}<br />\n<br />\n</span>`
      : '';
    const sidebar = w.sidebar
      ? `<span style="color: rgb(0, 0, 0); --type-scale: 0.85;"><span class="bodyoftextlight">${inline(w.sidebar, accent)}</span></span>`
      : '';

    return `<span style="color: rgb(0, 0, 0);"><h1 class="work-title" style="background: rgb(255, 255, 255); display: inline-block; color: ${accent}; --type-scale: 1.1;">  ${esc(titleText(w))}  </h1><br />\n` +
      `</span>${details}<br />\n` +
      '<div class="cols" style="--gap:2rem"><div class="col" style="--span:9">' +
      blocks.map(b => `<div class="work-block">${b}</div>`).join('\n') +
      `</div><div class="col" style="--span:3">${sidebar}</div></div>`;
  }

  // The work's tile on the Works page, linking to its page at `href`.
  function worksTile(work, href, img) {
    const w = normalizeWork(work);
    const year = w.year
      ? `<br />\n<br />\n<span style="color: rgba(255, 255, 255, 0.5);">${esc(w.year)}</span>`
      : '';
    const cap = `<span style="color: rgb(255, 255, 255);"><b>${esc(w.title)}</b>${year}</span>`;
    return `<figure class="fig fig-link"><a href="${esc(href)}">` +
      `<img src="${esc(img.src)}" width="${img.width}" height="${img.height}" alt="${esc(plain(cap))}">` +
      `<figcaption>${cap}</figcaption></a></figure>`;
  }

  return {
    FORMAT, VERSION, SIZES, DEFAULT_ACCENT,
    slugify, safeColor, parseVideo, inline,
    normalizeWork, photoIds, problems, titleText, pageTitle, slugFor,
    workMarkup, worksTile,
  };
});

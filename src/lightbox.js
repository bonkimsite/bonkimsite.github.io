'use strict';
// Standalone, zero-dependency lightbox for quick-view portfolio images.
// Written from scratch for this static site; pages still work as plain image
// links if JavaScript is disabled.
(() => {
  const triggers = [...document.querySelectorAll('a[data-lightbox]')];
  if (!triggers.length) return;

  let overlay = null;
  let imgEl = null;
  let prevBtn = null;
  let nextBtn = null;
  let current = -1;
  let lastFocus = null;

  function ensureOverlay() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.className = 'lightbox';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Image viewer');
    overlay.hidden = true;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'lightbox-btn lightbox-close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '\u00d7';
    closeBtn.addEventListener('click', close);

    prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'lightbox-btn lightbox-prev';
    prevBtn.setAttribute('aria-label', 'Previous image');
    prevBtn.textContent = '\u2039';
    prevBtn.addEventListener('click', () => show(current - 1));

    nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'lightbox-btn lightbox-next';
    nextBtn.setAttribute('aria-label', 'Next image');
    nextBtn.textContent = '\u203a';
    nextBtn.addEventListener('click', () => show(current + 1));

    imgEl = document.createElement('img');
    imgEl.className = 'lightbox-img';
    imgEl.alt = '';

    overlay.append(closeBtn, prevBtn, imgEl, nextBtn);
    overlay.addEventListener('click', e => {
      if (e.target === overlay) close();
    });
    document.body.appendChild(overlay);
  }

  function show(index) {
    current = (index + triggers.length) % triggers.length;
    const link = triggers[current];
    const thumb = link.querySelector('img');
    imgEl.src = link.getAttribute('href');
    imgEl.alt = thumb ? (thumb.getAttribute('alt') || '') : '';
    const multi = triggers.length > 1;
    prevBtn.hidden = !multi;
    nextBtn.hidden = !multi;
  }

  function open(index, trigger) {
    ensureOverlay();
    lastFocus = trigger;
    show(index);
    overlay.hidden = false;
    document.documentElement.classList.add('lightbox-open');
    overlay.querySelector('.lightbox-close').focus();
    document.addEventListener('keydown', onKey);
  }

  function close() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    imgEl.removeAttribute('src');
    document.documentElement.classList.remove('lightbox-open');
    document.removeEventListener('keydown', onKey);
    if (lastFocus) lastFocus.focus();
  }

  function onKey(e) {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowLeft' && triggers.length > 1) show(current - 1);
    else if (e.key === 'ArrowRight' && triggers.length > 1) show(current + 1);
  }

  triggers.forEach((a, i) => {
    a.addEventListener('click', e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      open(i, a);
    });
  });
})();

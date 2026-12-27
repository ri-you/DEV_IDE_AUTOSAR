/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
  const layout = document.querySelector('main');
  const handles = { left: document.getElementById('left-splitter'), right: document.getElementById('right-splitter') };
  const min = { left: 180, right: 400 }, max = { left: 520, right: 800 };
  const storageKey = 'layout:panel-widths';
  const visibilityKey = 'layout:visibility-v2';
  const visibility = { left: true, bottom: false, right: true };
  const toggles = {
    left: document.getElementById('toggle-left-panel'),
    bottom: document.getElementById('toggle-bottom-panel'),
    right: document.getElementById('toggle-right-panel')
  };
  const defaults = () => layout.clientWidth < 1150 ? { left: 200, right: 400 } : { left: 235, right: 420 };
  const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));
  let preferred = defaults(), actual, drag = null;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    for (const side of ['left', 'right']) if (Number.isFinite(saved?.[side])) preferred[side] = clamp(saved[side], min[side], max[side]);
  } catch { /* Use defaults if saved settings are unavailable or malformed. */ }
  try {
    const saved = JSON.parse(localStorage.getItem(visibilityKey));
    for (const region of Object.keys(visibility)) if (typeof saved?.[region] === 'boolean') visibility[region] = saved[region];
  } catch { /* Keep every region visible if saved settings are unavailable or malformed. */ }
  const regionNames = { left: '左侧项目栏', bottom: '底部终端', right: '右侧编程助手' };
  function paintVisibility() {
    for (const region of Object.keys(visibility)) {
      layout.classList.toggle(`layout-${region}-hidden`, !visibility[region]);
      toggles[region].classList.toggle('active', visibility[region]);
      toggles[region].setAttribute('aria-pressed', String(visibility[region]));
      toggles[region].title = `${visibility[region] ? '收起' : '展开'}${regionNames[region]}`;
    }
    window.dispatchEvent(new CustomEvent('layout-visibility', { detail: { ...visibility } }));
  }
  function toggle(region) {
    visibility[region] = !visibility[region];
    paintVisibility();
    try { localStorage.setItem(visibilityKey, JSON.stringify(visibility)); } catch { /* Toggling remains usable without storage. */ }
  }
  for (const region of Object.keys(toggles)) toggles[region].addEventListener('click', () => toggle(region));
  function available() { return layout.clientWidth - 300 - 10; }
  function paint() {
    actual = { left: clamp(preferred.left, min.left, max.left), right: clamp(preferred.right, min.right, max.right) };
    // Fit the window without overwriting the user's preferred sizes.
    const excess = actual.left + actual.right - available();
    if (excess > 0) {
      const spare = actual.left - min.left + actual.right - min.right;
      if (spare > 0) {
        actual.left -= excess * (actual.left - min.left) / spare;
        actual.right -= excess * (actual.right - min.right) / spare;
      }
    }
    layout.style.setProperty('--sidebar-width', `${actual.left}px`);
    layout.style.setProperty('--chat-width', `${actual.right}px`);
    for (const side of ['left', 'right']) {
      handles[side].setAttribute('aria-valuemin', String(min[side]));
      handles[side].setAttribute('aria-valuemax', String(Math.floor(Math.min(max[side], available() - actual[side === 'left' ? 'right' : 'left']))));
      handles[side].setAttribute('aria-valuenow', String(Math.round(actual[side])));
      handles[side].setAttribute('aria-valuetext', `${Math.round(actual[side])} 像素`);
    }
  }
  function save() { try { localStorage.setItem(storageKey, JSON.stringify(preferred)); } catch { /* Resizing remains usable without storage. */ } }
  function change(side, value) {
    const other = side === 'left' ? 'right' : 'left';
    preferred = { ...actual, [side]: clamp(value, min[side], Math.min(max[side], available() - actual[other])) };
    paint();
  }
  function finish() {
    if (!drag) return;
    const { handle, pointerId } = drag; drag = null;
    handle.classList.remove('dragging'); document.body.classList.remove('resizing-panels');
    if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    save();
  }
  for (const [side, handle] of Object.entries(handles)) {
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault(); handle.focus();
      drag = { side, handle, pointerId: event.pointerId, x: event.clientX, width: actual[side] };
      handle.setPointerCapture(event.pointerId);
      handle.classList.add('dragging'); document.body.classList.add('resizing-panels');
    });
    handle.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      change(side, drag.width + (event.clientX - drag.x) * (side === 'left' ? 1 : -1));
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, finish);
    handle.addEventListener('dblclick', () => { finish(); change(side, defaults()[side]); save(); });
    handle.addEventListener('keydown', event => {
      let value = actual[side];
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') value += (event.key === 'ArrowRight' ? 1 : -1) * (side === 'left' ? 1 : -1) * (event.shiftKey ? 40 : 16);
      else if (event.key === 'Home') value = min[side];
      else if (event.key === 'End') value = max[side];
      else return;
      event.preventDefault(); change(side, value); save();
    });
  }
  window.addEventListener('blur', finish);
  new ResizeObserver(() => { finish(); paint(); }).observe(layout);
  paintVisibility();
  paint();
})();

/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
  function linesOf(diff) {
    let inHunk = false;
    return diff.split('\n').map(text => {
      if (text.startsWith('@@')) { inHunk = true; return { text, kind: 'meta' }; }
      return { text, kind: inHunk && text.startsWith('+') ? 'add' : inHunk && text.startsWith('-') ? 'remove' : '' };
    });
  }
  window.renderDiffFiles = (container, changes) => {
    const group = document.createElement('div'), toolbar = document.createElement('div'), count = document.createElement('span'), actions = document.createElement('div');
    group.className = 'diff-files'; toolbar.className = 'diff-files-toolbar'; actions.className = 'diff-files-actions';
    window.i18n.text(count, '共 {count} 个文件变更', { count: changes.length });
    const cards = [];
    for (const [key, open] of [['全部展开', true], ['全部收起', false]]) {
      const button = document.createElement('button'); button.type = 'button'; button.dataset.diffExpand = String(open);
      window.i18n.text(button, key); button.addEventListener('click', () => { for (const card of cards) card.open = open; }); actions.append(button);
    }
    toolbar.append(count, actions); group.append(toolbar);
    for (const change of changes) {
      const card = document.createElement('details'), summary = document.createElement('summary'), name = document.createElement('span'), counts = document.createElement('span');
      card.className = 'diff-file'; summary.className = 'diff-file-summary'; name.className = 'diff-title'; name.dataset.i18nIgnore = ''; name.textContent = change.path; name.title = change.path;
      const lines = linesOf(change.diff), added = lines.filter(line => line.kind === 'add').length, removed = lines.filter(line => line.kind === 'remove').length;
      counts.className = 'diff-file-counts'; counts.setAttribute('role', 'img'); window.i18n.text(counts, '新增 {added} 行，删除 {removed} 行', { added, removed }, 'aria-label');
      for (const [kind, value, prefix] of [['add', added, '+'], ['remove', removed, '−']]) { const badge = document.createElement('span'); badge.className = `diff-count-${kind}`; badge.textContent = prefix + value; badge.setAttribute('aria-hidden', 'true'); counts.append(badge); }
      summary.append(name, counts); card.append(summary); cards.push(card); group.append(card);
      let rendered = false;
      const render = () => {
        if (!card.open || rendered) return;
        rendered = true;
        const pre = document.createElement('pre'), fragment = document.createDocumentFragment(); pre.className = 'diff-body';
        for (const line of lines) { const span = document.createElement('span'); span.className = `diff-line ${line.kind}`; span.textContent = line.text; fragment.append(span); }
        pre.append(fragment); card.append(pre);
      };
      card.addEventListener('toggle', render);
      if (changes.length === 1) { card.open = true; render(); }
    }
    container.append(group);
  };
})();

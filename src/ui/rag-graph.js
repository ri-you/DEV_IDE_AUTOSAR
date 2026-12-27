/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
  const el = id => document.getElementById(id);
  const dialog = el('rag-graph-dialog'), svg = el('rag-graph-svg');
  const namespace = 'http://www.w3.org/2000/svg';
  let graph = null, selected = null, collapsed = new Set(), requestVersion = 0, libraryId = null, view = null;
  const text = (element, key, values = {}) => window.i18n.text(element, key, values);
  function shape(tag, attributes = {}, value) {
    const element = document.createElementNS(namespace, tag);
    for (const [key, attribute] of Object.entries(attributes)) element.setAttribute(key, attribute);
    if (value !== undefined) { element.textContent = value; element.dataset.i18nIgnore = ''; }
    return element;
  }
  function raw(tag, value, className) {
    const element = document.createElement(tag); element.textContent = value; element.dataset.i18nIgnore = '';
    if (className) element.className = className;
    return element;
  }
  function applyView() { if (view) svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.width} ${view.height}`); }
  function fit(projection, all = false) {
    const rect = svg.getBoundingClientRect(), aspect = Math.max(0.4, (rect.width || 900) / (rect.height || 600));
    const width = all ? Math.max(projection.width, projection.height * aspect) : Math.min(projection.width, Math.max(900, (rect.width || 900) * 1.15));
    const height = width / aspect;
    const anchor = projection.nodes.find(node => node.id === selected) || projection.nodes.find(node => !node.parent);
    view = { x: all ? (projection.width - width) / 2 : Math.max(0, Math.min(projection.width - width, anchor ? anchor.x + 115 - width / 2 : 0)),
      y: all ? (projection.height - height) / 2 : Math.max(0, Math.min(Math.max(0, projection.height - height), anchor ? anchor.y + 26 - height / 2 : 0)), width, height };
    applyView();
  }
  function zoom(factor, point = null) {
    if (!view) return;
    const width = Math.max(280, Math.min(100000, view.width * factor));
    const ratio = width / view.width;
    const center = point || { x: view.x + view.width / 2, y: view.y + view.height / 2 };
    view = { x: center.x - (center.x - view.x) * ratio, y: center.y - (center.y - view.y) * ratio, width, height: view.height * ratio };
    applyView();
  }
  function details(id) {
    const panel = el('rag-graph-details'); panel.replaceChildren();
    const node = graph?.nodes.find(item => item.id === id);
    if (!node) { text(panel, '点击节点查看文件及关联依据。'); return; }
    panel.append(raw('h3', node.path || graph.libraryName));
    const meta = document.createElement('p');
    text(meta, node.kind === 'file' ? '索引片段：{count}' : '目录节点', { count: node.chunks || 0 }); panel.append(meta);
    if (node.category) { const category = document.createElement('p'); text(category, '资料分类：{category}', { category: node.category }); panel.append(category); }
    if (node.documentTitle) panel.append(raw('p', node.documentTitle));
    if (node.sections?.length) {
      const title = document.createElement('h4'); text(title, '章节分块：{count}（最多显示 100 项）', { count: node.sectionCount }); panel.append(title);
      for (const section of node.sections) {
        const card = document.createElement('div'); card.className = 'rag-graph-evidence';
        card.append(raw('p', section.title));
        const location = document.createElement('small'); text(location, '第 {page} 页 · 第 {line} 行 · {count} 个片段', { page: section.startPage, line: section.startLine, count: section.chunks }); card.append(location); panel.append(card);
      }
    }
    if (node.excerpt) panel.append(raw('pre', node.excerpt, 'rag-graph-excerpt'));
    const connected = graph.edges.filter(edge => edge.source === id || edge.target === id);
    const heading = document.createElement('h4'); text(heading, '关联依据'); panel.append(heading);
    if (!connected.length) { const empty = document.createElement('p'); text(empty, '没有检测到文件关联'); panel.append(empty); }
    for (const edge of connected.slice(0, 50)) {
      const targetId = edge.source === id ? edge.target : edge.source;
      const target = graph.nodes.find(item => item.id === targetId);
      if (!target) continue;
      const card = document.createElement('div'); card.className = 'rag-graph-evidence';
      const label = document.createElement('small');
      const kind = edge.kind === 'contains' ? '目录归属' : edge.kind === 'similar' ? '内容相似（非依赖）' : edge.source === id ? '引用文件' : '被文件引用';
      text(label, kind); card.append(label);
      const button = document.createElement('button'); button.type = 'button'; button.append(raw('span', target.path || graph.libraryName));
      button.onclick = () => {
        selected = target.id; el('rag-graph-search').value = '';
        let parent = target.parent;
        while (parent) { collapsed.delete(parent); parent = graph.nodes.find(item => item.id === parent)?.parent; }
        draw(true); details(selected);
      };
      card.append(button);
      if (edge.kind === 'similar') {
        const score = document.createElement('p'); text(score, '余弦相似度：{score}', { score: edge.score.toFixed(3) }); card.append(score);
      }
      for (const evidence of edge.kind === 'reference' ? edge.evidence || [] : []) {
        const line = document.createElement('p'); text(line, '来源行号：{line}', { line: evidence.line }); card.append(line, raw('code', evidence.text));
      }
      panel.append(card);
    }
  }
  function draw(reset = false, all = false) {
    svg.replaceChildren();
    if (!graph) return;
    const projection = window.ragGraphModel.projectGraph(graph, { collapsed, query: el('rag-graph-search').value, focusId: selected });
    const shown = new Map(projection.nodes.map(node => [node.id, node]));
    const { NODE_WIDTH, NODE_HEIGHT, displayEdges, edgePath } = window.ragGraphModel;
    const mode = el('rag-graph-links').value;
    const edges = displayEdges(projection.edges.filter(edge => !(edge.kind === 'reference' && !el('rag-graph-references').checked || edge.kind === 'similar' && !el('rag-graph-similar').checked)), { mode, selected });
    const neighbours = new Set([selected]);
    for (const edge of edges) if (edge.source === selected || edge.target === selected) { neighbours.add(edge.source); neighbours.add(edge.target); }
    const defs = shape('defs'), marker = shape('marker', { id: 'rag-reference-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' });
    marker.append(shape('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: '#8dcda9' })); defs.append(marker); svg.append(defs);
    if (!projection.nodes.length) svg.append(shape('text', { x: 30, y: 100, fill: '#b3c3b8' }, window.i18n.t('没有匹配的文件或目录')));
    for (const [index, edge] of edges.entries()) {
      const source = shown.get(edge.source), target = shown.get(edge.target);
      const line = shape('path', { d: edgePath(edge, source, target, index), class: `rag-graph-edge ${edge.kind}${edge.highlighted ? ' highlighted' : ''}${edge.muted ? ' muted' : ''}` });
      if (edge.kind === 'reference') line.setAttribute('marker-end', 'url(#rag-reference-arrow)');
      const title = shape('title', {}, edge.kind === 'similar' ? `${window.i18n.t('内容相似（非依赖）')} · ${edge.score.toFixed(3)}` : window.i18n.t(edge.kind === 'reference' ? '明确引用' : '目录归属'));
      line.append(title); svg.append(line);
    }
    for (const node of projection.nodes) {
      const group = shape('g', { transform: `translate(${node.x} ${node.y})`, class: `rag-graph-node ${node.kind}${selected === node.id ? ' selected' : ''}${selected && !neighbours.has(node.id) ? ' muted' : ''}`, tabindex: '0', role: 'button', 'data-graph-node': node.id });
      group.append(shape('rect', { width: NODE_WIDTH, height: NODE_HEIGHT, rx: 8 }));
      const name = node.path ? node.label : graph.libraryName;
      group.append(shape('text', { x: 12, y: 31 }, `${node.kind === 'directory' ? node.collapsed ? '▸ ' : '▾ ' : '· '}${Array.from(name).slice(0, 23).join('')}${Array.from(name).length > 23 ? '…' : ''}`));
      group.append(shape('title', {}, node.path || graph.libraryName));
      const choose = () => {
        selected = node.id;
        if (node.kind === 'directory') { if (collapsed.has(node.id)) collapsed.delete(node.id); else collapsed.add(node.id); }
        draw(node.kind === 'directory'); details(selected);
      };
      group.onclick = choose; group.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(); } };
      svg.append(group);
    }
    text(el('rag-graph-summary'), '显示 {shown}/{total} 个节点 · {references} 条引用 · {similar} 条相似关联', { shown: projection.nodes.length, total: graph.nodes.length, references: graph.stats.references, similar: graph.stats.similar });
    text(el('rag-graph-limits'), '相似关系分析 {count} 个文件，上限 {limit}；目录可展开，搜索可定位更多文件。', { count: graph.stats.semanticFiles, limit: graph.stats.semanticFileLimit });
    text(el('rag-graph-view-note'), mode === 'focus' ? '仅显示选中节点的关联线；点击文件查看关系。' : mode === 'all' ? '显示当前展开节点的全部关联线；可拖动或缩放画布。' : '简洁模式减少交叉连线；点击文件突出关联，完整关系可在右侧查看。');
    if (reset || !view) fit(projection, all); else applyView();
  }
  async function load(id) {
    const version = ++requestVersion;
    text(el('rag-graph-summary'), '正在读取关系图…');
    try {
      const result = await api.ragLibraryGraph(id);
      if (version !== requestVersion || !dialog.open) return;
      graph = result; selected = null;
      if (!graph) { svg.replaceChildren(); text(el('rag-graph-summary'), '尚无关系图，请先更新索引。'); details(null); return; }
      text(el('rag-graph-library'), '资料库：{name}', { name: graph.libraryName });
      collapsed = new Set(graph.nodes.filter(node => node.kind === 'directory' && node.path).map(node => node.id));
      draw(true); details(null);
    } catch (error) { if (version === requestVersion) { el('rag-graph-summary').textContent = error.message; notify(error.message, true); } }
  }
  window.openRagGraph = async id => {
    libraryId = id; graph = null; view = null; svg.replaceChildren(); el('rag-graph-search').value = ''; el('rag-graph-library').textContent = ''; el('rag-graph-limits').textContent = '';
    if (!dialog.open) dialog.showModal();
    await load(id);
  };
  window.onRagGraphStatus = event => { if (dialog.open && event.id === libraryId && event.status.graphReady) load(libraryId); };
  el('rag-library-graph').onclick = () => { if (selectedRagLibraryId) window.openRagGraph(selectedRagLibraryId); };
  el('rag-graph-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { requestVersion++; });
  el('rag-graph-search').oninput = () => { selected = null; draw(true); details(null); };
  el('rag-graph-references').onchange = () => draw(); el('rag-graph-similar').onchange = () => draw();
  el('rag-graph-links').onchange = () => draw();
  el('rag-graph-zoom-in').onclick = () => zoom(0.8); el('rag-graph-zoom-out').onclick = () => zoom(1.25);
  el('rag-graph-fit').onclick = () => draw(true);
  el('rag-graph-all').onclick = () => draw(true, true);
  svg.addEventListener('wheel', event => { if (!view) return; event.preventDefault(); zoom(event.deltaY > 0 ? 1.12 : 1 / 1.12); }, { passive: false });
  let drag = null;
  svg.addEventListener('pointerdown', event => { if (!view || event.target.closest('[data-graph-node]')) return; drag = { x: event.clientX, y: event.clientY, view: { ...view } }; svg.setPointerCapture(event.pointerId); });
  svg.addEventListener('pointermove', event => {
    if (!drag) return;
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    view.x = drag.view.x - (event.clientX - drag.x) / matrix.a; view.y = drag.view.y - (event.clientY - drag.y) / matrix.d; applyView();
  });
  const stopDrag = () => { drag = null; }; svg.addEventListener('pointerup', stopDrag); svg.addEventListener('pointercancel', stopDrag);
  window.addEventListener('language-changed', () => { if (dialog.open && graph) { draw(); details(selected); } });
})();

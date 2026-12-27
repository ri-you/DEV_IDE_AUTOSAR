/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(function (root) {
  const NODE_WIDTH = 230, NODE_HEIGHT = 52;
  function projectGraph(graph, { collapsed = new Set(), query = '', limit = 220, focusId = null } = {}) {
    const all = new Map(graph.nodes.map(node => [node.id, node]));
    const children = new Map();
    for (const node of graph.nodes) {
      if (!children.has(node.parent)) children.set(node.parent, []);
      children.get(node.parent).push(node);
    }
    for (const list of children.values()) list.sort((a, b) => (a.kind === 'directory' ? 0 : 1) - (b.kind === 'directory' ? 0 : 1) || a.path.localeCompare(b.path));
    const allowed = new Set(), term = query.trim().toLowerCase();
    const addAncestors = id => {
      let node = all.get(id);
      while (node && !allowed.has(node.id)) { allowed.add(node.id); node = all.get(node.parent); }
    };
    if (term) for (const node of graph.nodes) if (`${node.path}\n${node.label}`.toLowerCase().includes(term)) addAncestors(node.id);
    if (focusId) addAncestors(focusId);
    const priority = new Set(allowed);
    const visible = [];
    function visit(node, depth) {
      if (term && !allowed.has(node.id)) return;
      if (visible.length >= limit && !priority.has(node.id)) return;
      visible.push({ ...node, depth });
      if (!term && collapsed.has(node.id) && (!allowed.has(node.id) || node.id === focusId)) return;
      for (const child of children.get(node.id) || []) visit(child, depth + 1);
    }
    for (const node of children.get(null) || []) visit(node, 0);
    // Search may match thousands of files. Keep parents before children and
    // enforce the display limit even for large search result sets.
    if (visible.length > limit) {
      const required = new Set();
      let focus = all.get(focusId);
      while (focus) { required.add(focus.id); focus = all.get(focus.parent); }
      const kept = new Set(visible.filter(node => required.has(node.id)).map(node => node.id));
      for (const node of visible) if (kept.size < limit && (!node.parent || kept.has(node.parent))) kept.add(node.id);
      visible.splice(0, visible.length, ...visible.filter(node => kept.has(node.id)));
    }
    const shown = new Map(visible.map(node => [node.id, node]));
    function position(node, x, top) {
      const descendants = (children.get(node.id) || []).filter(child => shown.has(child.id)).map(child => shown.get(child.id));
      const folders = descendants.filter(child => child.kind === 'directory'), files = descendants.filter(child => child.kind !== 'directory');
      node.x = x;
      let nextTop = top;
      // Each subtree gets its own vertical band. Flat folders fan out into a
      // grid, rather than placing every resource in one tall narrow column.
      for (const folder of folders) nextTop += position(folder, x + 460, nextTop) + 100;
      const columns = files.length < 6 ? 1 : Math.min(6, Math.ceil(Math.sqrt(files.length / 2)));
      files.forEach((file, index) => {
        file.x = x + 460 + (index % columns) * 360;
        file.y = nextTop + Math.floor(index / columns) * 132;
        file.childCount = 0; file.collapsed = false;
      });
      const filesHeight = files.length ? (Math.ceil(files.length / columns) - 1) * 132 + NODE_HEIGHT : 0;
      const bottom = files.length ? nextTop + filesHeight : folders.length ? nextTop - 100 : top + NODE_HEIGHT;
      node.y = descendants.length ? (descendants[0].y + descendants.at(-1).y) / 2 : top;
      node.childCount = (children.get(node.id) || []).length;
      node.collapsed = collapsed.has(node.id) && !term && !descendants.length;
      return Math.max(NODE_HEIGHT, bottom - top);
    }
    let top = 90;
    for (const node of visible.filter(node => !shown.has(node.parent))) top += position(node, 80, top) + 100;
    return { nodes: visible, edges: graph.edges.filter(edge => shown.has(edge.source) && shown.has(edge.target)), hidden: graph.nodes.length - visible.length,
      width: Math.max(700, ...visible.map(node => node.x + NODE_WIDTH + 100)), height: Math.max(360, ...visible.map(node => node.y + NODE_HEIGHT + 100)) };
  }
  function displayEdges(edges, { mode = 'overview', selected = null } = {}) {
    const result = [], degree = new Map(); let overviewCount = 0;
    for (const edge of edges.filter(item => item.kind === 'contains')) result.push({ ...edge, highlighted: !!selected && (edge.source === selected || edge.target === selected), muted: !!selected && edge.source !== selected && edge.target !== selected });
    const links = edges.filter(edge => edge.kind !== 'contains').sort((a, b) => (a.kind === 'reference' ? 0 : 1) - (b.kind === 'reference' ? 0 : 1) || (b.score || 0) - (a.score || 0));
    for (const edge of links) {
      const related = !!selected && (edge.source === selected || edge.target === selected);
      if (mode === 'focus' && !related) continue;
      if (mode === 'overview' && !related) {
        if (overviewCount >= 32 || (degree.get(edge.source) || 0) >= 3 || (degree.get(edge.target) || 0) >= 3) continue;
        overviewCount++; degree.set(edge.source, (degree.get(edge.source) || 0) + 1); degree.set(edge.target, (degree.get(edge.target) || 0) + 1);
      }
      result.push({ ...edge, highlighted: related, muted: !!selected && !related });
    }
    return result;
  }
  function edgePath(edge, source, target, index = 0) {
    const a = { x: source.x, y: source.y }, b = { x: target.x, y: target.y };
    const offset = 12 + (index % 5) * 7;
    if (edge.kind === 'contains') {
      // Rows with several columns use the empty space above the cards, so a
      // folder's membership lines do not run straight through intermediate files.
      if (b.x - a.x > 500) {
        const bus = a.x + NODE_WIDTH + 110;
        return `M ${a.x + NODE_WIDTH} ${a.y + 26} H ${bus} V ${b.y - 34} H ${b.x + NODE_WIDTH / 2} V ${b.y}`;
      }
      const middle = (a.x + NODE_WIDTH + b.x) / 2;
      return `M ${a.x + NODE_WIDTH} ${a.y + 26} C ${middle} ${a.y + 26}, ${middle} ${b.y + 26}, ${b.x} ${b.y + 26}`;
    }
    if (Math.abs(a.y - b.y) < NODE_HEIGHT + 20 && Math.abs(a.x - b.x) > NODE_WIDTH + 100) {
      const lane = Math.min(a.y, b.y) - 30 - index % 3 * 14;
      return `M ${a.x + NODE_WIDTH / 2} ${a.y} C ${a.x + NODE_WIDTH / 2} ${lane}, ${b.x + NODE_WIDTH / 2} ${lane}, ${b.x + NODE_WIDTH / 2} ${b.y}`;
    }
    if (Math.abs(a.x - b.x) < NODE_WIDTH) {
      const right = index % 2 === 0, port = right ? NODE_WIDTH : 0;
      const lane = right ? Math.max(a.x, b.x) + NODE_WIDTH + 30 + index % 3 * 14 : Math.min(a.x, b.x) - 30 - index % 3 * 14;
      return `M ${a.x + port} ${a.y + offset} C ${lane} ${a.y + offset}, ${lane} ${b.y + offset}, ${b.x + port} ${b.y + offset}`;
    }
    const forward = b.x > a.x, start = a.x + (forward ? NODE_WIDTH : 0), end = b.x + (forward ? 0 : NODE_WIDTH), middle = (start + end) / 2;
    return `M ${start} ${a.y + offset} C ${middle} ${a.y + offset}, ${middle} ${b.y + offset}, ${end} ${b.y + offset}`;
  }
  const api = { projectGraph, displayEdges, edgePath, NODE_WIDTH, NODE_HEIGHT };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ragGraphModel = api;
})(globalThis);

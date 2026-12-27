/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Project } = require('../src/core/project.cjs');
const { RagIndex } = require('../src/core/rag.cjs');
const { RagLibraryStore, ProjectRagStore } = require('../src/core/rag-library.cjs');

test('one imported directory has a persistent vector database shared by selected projects only', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'local-code-rag-library-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const docs = path.join(root, 'docs'), firstProject = path.join(root, 'first'), secondProject = path.join(root, 'second');
  await Promise.all([fs.mkdir(docs), fs.mkdir(firstProject), fs.mkdir(secondProject)]);
  await fs.writeFile(path.join(docs, 'protocol.md'), '车辆诊断协议通过 DoIP 传输。');
  await fs.writeFile(path.join(firstProject, 'main.js'), 'const projectOnlySecret = 1;');
  const libraries = new RagLibraryStore(root), selections = new ProjectRagStore(root);
  const library = await libraries.save({ folder: docs, name: '协议资料', provider: 'builtin' });
  await selections.save(firstProject, { enabled: true, libraryIds: [library.id] });
  await selections.save(secondProject, { enabled: true, libraryIds: [library.id] });
  assert.deepEqual((await selections.get(firstProject)).libraryIds, (await selections.get(secondProject)).libraryIds);
  assert.equal((await new RagLibraryStore(root).get(library.id)).folder, await fs.realpath(docs));
  const project = new Project(docs); await project.scan();
  const index = new RagIndex(root, library.id, 'rag-libraries');
  assert.equal((await index.index(project, library)).files, 1);
  const hits = await index.search('车辆诊断使用什么协议', library);
  assert.ok(hits.some(hit => hit.path === 'protocol.md' && hit.content.includes('DoIP')));
  assert.ok(hits.every(hit => hit.path !== 'main.js'));
  const indexDirectory = index.directory;
  await libraries.remove(library.id);
  assert.equal(await fs.stat(indexDirectory).then(() => true, () => false), false);
});

test('multiple libraries survive concurrent creation and edits, with independent project selections and vector stores', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-multi-rag-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new RagLibraryStore(root), selections = new ProjectRagStore(root);
  const folders = ['Android', 'Spring', 'AUTOSAR'].map(name => path.join(root, name));
  await Promise.all(folders.map(async folder => { await fs.mkdir(folder); await fs.writeFile(path.join(folder, 'guide.md'), `# ${path.basename(folder)}\n\n${path.basename(folder)} 独立资料内容。`); }));
  const libraries = await Promise.all(folders.map(folder => store.save({ folder, name: path.basename(folder), provider: 'builtin' })));
  assert.equal((await new RagLibraryStore(root).list()).length, 3);
  assert.equal(new Set(libraries.map(library => library.id)).size, 3);
  const first = path.join(root, 'project-a'), second = path.join(root, 'project-b');
  await selections.save(first, { enabled: true, libraryIds: [libraries[0].id, libraries[1].id] });
  await selections.save(second, { enabled: true, libraryIds: [libraries[2].id] });
  assert.deepEqual((await new ProjectRagStore(root).get(first)).libraryIds, libraries.slice(0, 2).map(library => library.id));
  const indexes = [];
  for (const library of libraries) {
    const project = new Project(library.folder); await project.scan();
    const index = new RagIndex(root, library.id, 'rag-libraries');
    await index.index(project, library); indexes.push(index);
    const hits = await index.search('独立资料', library);
    assert.ok(hits.length && hits.every(hit => hit.content.includes(library.name)));
  }
  await store.save({ ...libraries[0], name: 'Android 文档' });
  assert.equal((await store.list()).length, 3);
  assert.equal((await store.get(libraries[1].id)).name, 'Spring');
  await selections.save(first, { enabled: false, libraryIds: [] });
  assert.deepEqual(await selections.get(first), { enabled: false, libraryIds: [] });
  assert.deepEqual((await selections.get(second)).libraryIds, [libraries[2].id]);
  await store.remove(libraries[0].id);
  assert.equal((await store.list()).length, 2);
  assert.ok((await indexes[2].search('独立资料', libraries[2])).length);
});

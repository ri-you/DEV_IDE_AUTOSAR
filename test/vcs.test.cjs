/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const { parseGit, parseSvn, readVcs } = require('../src/core/vcs.cjs');
const { Project } = require('../src/core/project.cjs');
test('Git NUL records preserve names and consume rename source', () => {
 const result = parseGit(' M 中文 name.js\0R  new.js\0old.js\0 D gone.js\0?? line\nbreak.js\0UU conflict.js\0A  add.js\0');
 assert.deepEqual(result.map(e => e.status), ['M','R','D','?','C','A']);
 assert.equal(result[3].path, 'line\nbreak.js'); assert.match(result[1].detail, /old.js/);
});
test('SVN XML handles property changes, deleted, conflicts and escaped paths', () => {
 const result = parseSvn('<status><target path="."><entry path="a&amp;b.js"><wc-status item="normal" props="modified"></wc-status></entry><entry path="gone.js"><wc-status item="missing" props="none"/></entry><entry path="conflict.js"><wc-status item="normal" tree-conflicted="true"/></entry></target></status>');
 assert.deepEqual(result.map(e => e.status), ['M','D','C']); assert.equal(result[0].path, 'a&b.js'); assert.equal(result[1].deleted, true);
});
test('real Git working tree, subfolder scope, deleted reveal and independent refresh', async t => {
 const root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-vcs-')); t.after(() => fs.rm(root, { recursive:true, force:true }));
 const git = (...args) => exec('git', ['-C', root, ...args]);
 await git('init'); await fs.mkdir(path.join(root,'src'));
 for (const name of ['src/a.js','src/deleted.js','outside.js']) await fs.writeFile(path.join(root,name),'initial');
 await git('add','.'); await git('-c','user.name=Test','-c','user.email=test@example.com','commit','-m','baseline');
 const project = new Project(root); assert.equal((await project.scan()).vcs.entries.length,0);
 await fs.writeFile(path.join(root,'src/a.js'),'changed'); await fs.unlink(path.join(root,'src/deleted.js'));
 await fs.writeFile(path.join(root,'outside.js'),'changed'); await fs.writeFile(path.join(root,'src/new.js'),'new');
 const revision = project.revision; const vcs = await project.refreshVcs(); assert.equal(project.revision,revision);
 assert.equal(vcs.entries.find(e => e.path === 'src/a.js').status,'M');
 assert.equal(await project.revealPath('src/deleted.js'),path.join(root,'src'));
 const sub = await readVcs(path.join(root,'src')); assert.deepEqual(sub.entries.map(e => e.path).sort(),['a.js','deleted.js','new.js']);
 await fs.mkdir(path.join(root,'.svn')); await fs.writeFile(path.join(root,'.svn','hidden.js'),'secret');
 assert.ok(!(await project.scan()).files.some(e=>e.path.startsWith('.svn/')));
});

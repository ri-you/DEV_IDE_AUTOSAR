/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { search, download } = require('../src/core/extension-market.cjs');
const entry = { name:'demo', namespace:'Author', version:'1.0.0', files:{
  download:'https://open-vsx.org/api/demo.vsix', sha256:'https://open-vsx.org/api/demo.sha256'
}};
const pkg = { ...entry, publisher:'Author' };
test('registry search encodes input, paginates and filters malformed identities',async()=>{
  const result = await search('a&b',20,async url=>{
    const params = new URL(url).searchParams;
    assert.equal(params.get('query'),'a&b');
    assert.equal(params.get('offset'),'20');
    return Response.json({extensions:[entry,{...entry,name:'../evil'}],totalSize:66});
  });
  assert.deepEqual(result.items.map(item=>item.id),['author.demo']);
  assert.ok(result.more);
});
test('download verifies identity, redirects and SHA-256, with bounded response size',async()=>{
  const mock = async url => {
    if (url.endsWith('vsix')) return Response.redirect('https://openvsx.eclipsecontent.org/content');
    if (url.endsWith('content')) return new Response('bytes');
    if (url.endsWith('sha256')) return new Response(createHash('sha256').update('bytes').digest('hex'));
    return Response.json(entry);
  };
  assert.equal(await download(pkg,mock),Buffer.from('bytes').toString('base64'));
  await assert.rejects(download({...pkg,name:'other'},mock),/IDENTITY/);
  await assert.rejects(download(pkg,async url=>url.endsWith('sha256')?new Response('bad'):mock(url)),/CHECKSUM/);
  await assert.rejects(download(pkg,async url=>url.endsWith('vsix')?Response.redirect('https://example.org/content'):mock(url)),/REGISTRY/);
  await assert.rejects(download(pkg,async url=>url.endsWith('vsix')?new Response('large',{headers:{'content-length':'4194305'}}):mock(url)),/SIZE/);
});

/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const { createHash } = require('node:crypto');
const origin = 'https://open-vsx.org';
const validName = value => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
const validVersion = value => typeof value === 'string' && /^\d+\.\d+\.\d+([+-][\w.-]+)?$/.test(value);
function item(entry) {
  const {namespace, name, version, displayName, description, downloadCount} = entry;
  if (!validName(namespace) || !validName(name) || !validVersion(version) || entry.deprecated) return null;
  return { publisher:namespace, name, version, id:(namespace+'.'+name).toLowerCase(),
    title:String(displayName || name).slice(0,120), description:String(description || '').slice(0,500),
    downloads:Number(downloadCount) || 0 };
}
async function read(url, max, fetcher) {
  const signal = AbortSignal.timeout(20000);
  for (let i=0; i<4; i++) {
    const target = new URL(url);
    if (target.protocol !== 'https:' || target.port || target.username || target.password ||
        !['open-vsx.org','openvsx.eclipsecontent.org'].includes(target.hostname)) throw Error('REGISTRY');
    const response = await fetcher(target.href, { redirect:'manual', credentials:'omit', signal });
    if (response.status >= 300 && response.status < 400 && response.headers.has('location')) {
      url = new URL(response.headers.get('location'), target);
      await response.body?.cancel();
      continue;
    }
    if (!response.ok) throw Error('HTTP ' + response.status);
    if (Number(response.headers.get('content-length')) > max) {
      await response.body?.cancel();
      throw Error('SIZE');
    }
    const parts = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > max) throw Error('SIZE');
      parts.push(chunk);
    }
    return Buffer.concat(parts);
  }
  throw Error('REGISTRY');
}
async function search(query, offset = 0, fetcher = fetch) {
  if (typeof query !== 'string' || query.length > 120 || !Number.isInteger(offset) || offset < 0 || offset > 10000) throw Error('QUERY');
  const params = new URLSearchParams({query:query.trim(),size:20,offset});
  const data = JSON.parse(await read(origin+'/api/-/search?'+params, 1024*1024, fetcher));
  return { items:data.extensions.map(item).filter(Boolean), more:offset+20 < data.totalSize };
}
async function download({publisher,name,version}, fetcher = fetch) {
  if (!validName(publisher) || !validName(name) || !validVersion(version)) throw Error('IDENTITY');
  const base = origin+'/api/'+publisher+'/'+name+'/'+version;
  const info = JSON.parse(await read(base, 1024*1024, fetcher));
  if (item(info)?.id !== (publisher+'.'+name).toLowerCase() || info.version !== version) throw Error('IDENTITY');
  const { files } = info;
  if (files.manifest) {
    const manifest = JSON.parse((await read(files.manifest,1024*1024,fetcher)).toString().replace(/^\uFEFF/,''));
    if (manifest.main || manifest.browser || manifest.extensionDependencies?.length) throw Error('SCRIPT');
  }
  const bytes = await read(files.download,4194304,fetcher);
  if (files.sha256) {
    const expected = (await read(files.sha256,1024,fetcher)).toString().trim().split(/\s/)[0];
    if (createHash('sha256').update(bytes).digest('hex') !== expected.toLowerCase()) throw Error('CHECKSUM');
  }
  return bytes.toString('base64');
}
module.exports = { search, download };

/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

import { unzipSync, strFromU8 } from 'fflate';

const limit = 4 * 1024 * 1024;
const identifier = /^[\w-]{1,100}$/;
function validate(value) {
  if (!value) throw new Error('Unsupported VSIX');
}

// Only contribute declarative language resources. Never extract to disk or
// pass arbitrary entry points, activation events or commands to the host.
export function readVsix(bytes) {
  validate(bytes.length <= limit);
  let total = 0;
  const files = unzipSync(bytes, { filter({ name, originalSize }) {
    if (!name.startsWith('extension/') || name.endsWith('/')) return false;
    total += originalSize;
    if (total > limit) throw Error('SIZE');
    return true;
  } });
  const source = JSON.parse(strFromU8(files['extension/package.json']).replace(/^\uFEFF/,''));
  if (source.main || source.browser || source.extensionDependencies?.length) throw Error('SCRIPT');
  const { name, publisher, version, contributes = {} } = source;
  validate([name, publisher].every(v => typeof v === 'string' && identifier.test(v)));
  validate(typeof version === 'string' && /^\d+\.\d+\.\d+([+-][\w.-]+)?$/.test(version));
  const resources = Object.create(null);
  function resource(value) {
    validate(typeof value === 'string');
    const path = value.replace(/^\.\//, '');
    validate(!path.split('/').some(s => !s || s === '..' || s === '.') && !/[\\:?#]/.test(path));
    const data = files['extension/' + path];
    validate(data?.length);
    resources[path] = strFromU8(data);
    return path;
  }
  const languages = (contributes.languages || []).map(({ id, aliases, extensions, filenames, configuration }) => {
    validate(typeof id === 'string' && /^[\w.+-]+$/.test(id));
    return { id, aliases, extensions, filenames, configuration: configuration && resource(configuration) };
  });
  const grammars = (contributes.grammars || []).map(({ language, scopeName, path, injectTo, embeddedLanguages }) => {
    validate(typeof scopeName === 'string');
    return { language, scopeName, path: resource(path), injectTo, embeddedLanguages };
  });
  const snippets = (contributes.snippets || []).map(({ language, path }) => ({ language, path: resource(path) }));
  validate(languages.length + grammars.length + snippets.length);
  return { manifest: { name, publisher, version, engines: { vscode: '*' },
    contributes: { languages, grammars, snippets } }, resources };
}

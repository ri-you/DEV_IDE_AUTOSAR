/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

import { registerExtension } from '@codingame/monaco-vscode-api/extensions';

const extension = registerExtension({
  publisher: 'studio', name: 'kotlin', version: '1.0.0', engines: { vscode: '*' },
  contributes: {
    languages: [{ id: 'kotlin', aliases: ['Kotlin'], extensions: ['.kt', '.kts'], configuration: './language.json' }],
    grammars: [{ language: 'kotlin', scopeName: 'source.kotlin', path: './kotlin.tmLanguage.json' }]
  }
}, undefined, { system: true });
function resource(path, data) {
  extension.registerFileUrl(path, 'data:application/json;base64,' + new TextEncoder().encode(JSON.stringify(data)).toBase64());
}
resource('language.json', {
  comments: { lineComment: '//', blockComment: ['/*', '*/'] },
  brackets: [['{','}'], ['[',']'], ['(',')']],
  autoClosingPairs: [['{','}'], ['[',']'], ['(',')'], ['"', '"'], ["'", "'"]]
});
export const kotlinWords = 'abstract actual annotation as break by catch class companion const constructor continue crossinline data delegate do dynamic else enum expect external false field file final finally for fun get if import in infix init inline inner interface internal is lateinit noinline null object open operator out override package param private property protected public reified return sealed set super suspend tailrec this throw true try typealias typeof val var vararg when where while';
resource('kotlin.tmLanguage.json', {
  scopeName: 'source.kotlin', patterns: [
    { name:'comment.line.double-slash.kotlin', match:'//.*$' },
    { name:'comment.block.kotlin', begin:'/\\*', end:'\\*/' },
    { name:'string.quoted.triple.kotlin', begin:'"""', end:'"""' },
    ...['"', "'"].map(quote => ({ name:'string.quoted.kotlin', begin:quote, end:quote,
      patterns:[{ name:'constant.character.escape.kotlin', match:'\\\\.' }, { name:'variable.other.kotlin', match:'\\$\\w+' }] })),
    { name:'storage.type.annotation.kotlin', match:'@\\w+' },
    { name:'constant.numeric.kotlin', match:'\\b[0-9][0-9_.]*[fFL]?' },
    { name:'keyword.control.kotlin', match:'\\b(' + kotlinWords.split(' ').join('|') + ')\\b' },
    { name:'entity.name.type.kotlin', match:'\\b[A-Z]\\w*' },
    { name:'entity.name.function.kotlin', match:'\\b\\w+(?=\\s*\\()' }
  ]
});

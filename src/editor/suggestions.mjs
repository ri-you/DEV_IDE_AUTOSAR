/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

import { kotlinWords } from './kotlin.mjs';
const common = 'break case class const continue default do else enum for if new return static switch this throw try void while';
const words = {
  kotlin: kotlinWords + ' String Int Long Double Boolean Unit Any List Map Set MutableList println print listOf mapOf setOf mutableListOf repeat require check lazy let apply also run with filter map forEach',
  java: common + ' public private protected interface extends implements package import final boolean int String System',
  python: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield print range len enumerate isinstance',
  javascript: common + ' async await catch export extends finally function import let of true false null undefined typeof yield console document window',
  typescript: 'interface type keyof declare implements abstract readonly private public protected namespace string number boolean unknown never',
  c: common + ' char struct union typedef int double float long short unsigned include define printf sizeof',
  cpp: 'namespace using virtual public private protected template typename override constexpr auto nullptr bool std vector string',
  csharp: common + ' namespace using public private protected interface async await override var bool string int get set Console',
  go: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var fmt println append make',
  rust: 'as async await break const continue crate else enum extern false fn for if impl in let loop match mod move mut pub ref return self static struct super trait true type unsafe use where while println String Vec Option Result',
  swift: 'class struct enum protocol extension import func let var guard if else switch case for in while return public private override async await throws print String Int Bool',
  ruby: 'class def module end if elsif else unless while do begin rescue ensure return require puts attr_reader',
  php: common + ' function namespace require include public private protected echo array foreach',
  sql: 'SELECT FROM WHERE UPDATE DELETE INSERT INTO VALUES CREATE TABLE DROP ALTER GROUP ORDER BY JOIN INNER LEFT RIGHT ON LIMIT DISTINCT COUNT HAVING AS AND OR NULL',
  html: 'html head title body meta link script style div span section main header footer form input button label class href src',
  css: 'display position color background margin padding border width height font-size font-family flex grid align-items justify-content',
  shellscript: 'if then else elif fi for do done while case esac function echo export local return exit',
  lua: 'function local if then else elseif end for while do return repeat until true false nil print',
  json: 'true false null', yaml: 'true false null', groovy: common + ' def println dependencies implementation repositories plugins'
};
words.typescript += ' ' + words.javascript;
words.cpp += ' ' + words.c;
Object.assign(words, { javascriptreact: words.javascript, typescriptreact: words.typescript, jsonc: words.json, scss: words.css, less: words.css });
export function suggestions(monaco) {
  const { languages, Range } = monaco;
  languages.registerCompletionItemProvider(Object.keys(words), {
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      if (!word.word || model.getLineContent(position.lineNumber)[word.startColumn - 2] === '.') return;
      const prefix = word.word.toLowerCase();
      const range = new Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      return { suggestions: words[model.getLanguageId()].split(' ')
        .filter(label => label.toLowerCase().startsWith(prefix) && label !== word.word)
        .map(label => ({ label, insertText:label, range, kind:languages.CompletionItemKind.Keyword, sortText:'zzzz'+label })) };
    }
  });
}

// Prefix typing should also work immediately after a model switch, when the
// previous editor selection can suppress Monaco's first quick suggestion.
export function prefixSuggestions(editor, monaco) {
  let timer;
  const cancel = () => clearTimeout(timer);
  editor.onDidChangeModel(cancel);
  editor.onDidBlurEditorText(cancel);
  editor.onKeyDown(event => { if (event.keyCode === monaco.KeyCode.Escape) cancel(); });
  editor.onDidType(text => {
    cancel();
    const member = text === '.' && ['java','kotlin','python','javascript','javascriptreact','typescript','typescriptreact','c','cpp','go','rust','swift'].includes(editor.getModel().getLanguageId());
    if (!member && !/[a-zA-Z_$0-9]$/.test(text)) return;
    const model = editor.getModel(), position = editor.getPosition();
    const version = model.getVersionId();
    timer = setTimeout(() => {
      if (editor.getModel() !== model || version !== model.getVersionId() || !editor.hasTextFocus()
          || !position.equals(editor.getPosition()) || !editor.getSelection().isEmpty()
          || editor.getOption(monaco.editor.EditorOption.readOnly) || document.querySelector('.suggest-widget.visible')) return;
      const word = model.getWordAtPosition(position);
      if (!member && (!word || word.endColumn !== position.column || /^\d/.test(word.word))) return;
      const tokens = model.tokenization.getLineTokens(position.lineNumber);
      if (tokens.getStandardTokenType(tokens.findTokenIndexAtOffset(position.column - 2)) !== 0) return;
      editor.trigger('keyboard', 'editor.action.triggerSuggest', {});
    }, member ? 320 : 150);
  });
}

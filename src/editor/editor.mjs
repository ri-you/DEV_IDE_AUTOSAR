/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

import { suggestions, prefixSuggestions } from './suggestions.mjs';
import { initialize, getService, ILanguageService, IExtensionService } from '@codingame/monaco-vscode-api';
import configuration, { updateUserConfiguration } from '@codingame/monaco-vscode-configuration-service-override';
import extensions from '@codingame/monaco-vscode-extensions-service-override';
import themes from '@codingame/monaco-vscode-theme-service-override';
import languages from '@codingame/monaco-vscode-languages-service-override';
import snippets from '@codingame/monaco-vscode-snippets-service-override';
import textmate from '@codingame/monaco-vscode-textmate-service-override';
import 'vscode/localExtensionHost';
import 'studio:extensions';
import * as monaco from 'monaco-editor';
import 'monaco-editor/esm/vs/editor/edcore.main';

import { loadExtensions, manageExtensions, extensionManager } from './extensions.mjs';

loadExtensions();
window.MonacoEnvironment = { getWorker: (_, label) => new Worker(label === 'TextMateWorker' ? './editor-dist/textmate.js' : './editor-dist/worker.js', { type: 'module' }) };
await initialize({
  ...configuration(), ...extensions(), ...languages(), ...themes(), ...textmate(), ...snippets()
});
const languageService = await getService(ILanguageService);
await (await getService(IExtensionService)).whenInstalledExtensionsRegistered();
await updateUserConfiguration(JSON.stringify({
  'workbench.colorTheme': 'Dark Modern',
  'workbench.colorCustomizations': {
    'editor.background': '#111315', 'editor.foreground': '#c3cbd0',
    'editorLineNumber.foreground': '#93a0aa', 'editorCursor.foreground': '#e2e9e4',
    'editor.selectionBackground': '#557061aa', 'editorGutter.background': '#111315'
  },
  'files.eol': '\n', 'editor.tabSize': 2, 'editor.detectIndentation': false
}));
const editor = monaco.editor.create(document.querySelector('#surface'), {
  quickSuggestions: { other: 'on', comments: 'off', strings: 'off' }, quickSuggestionsDelay: 90,
  suggestOnTriggerCharacters: true, wordBasedSuggestions: 'currentDocument', parameterHints: { enabled:true },
  model: null, automaticLayout: true, minimap: { enabled: false },
  glyphMargin: true, fontSize: 12, lineHeight: 22, lineNumbersMinChars: 3,
  fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
  padding: { top: 16, bottom: 16 }, scrollBeyondLastLine: false,
  links: false, ariaLabel: parent.document.getElementById('code-input').getAttribute('aria-label')
});
suggestions(monaco);
prefixSuggestions(editor, monaco);

manageExtensions(editor);
window.studio = { editor, monaco, languageService, extensionManager };
window.frameElement.dispatchEvent(new Event('studio-ready'));

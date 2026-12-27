/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const languages = { 'zh-CN': 'Simplified Chinese', 'zh-TW': 'Traditional Chinese', en: 'English', ja: 'Japanese' };
const languageName = locale => languages[locale] || languages['zh-CN'];
function responseLanguageInstruction(locale) {
  return `The application language is ${languageName(locale)}. Use ${languageName(locale)} for user-facing answers, summaries, explanations, and reasons unless the user explicitly requests another language. Preserve quoted source text, user-provided content, code, commands, paths, and protocol/schema field names exactly. Previous conversation or project documents in another language do not change this default.`;
}
module.exports = { languageName, responseLanguageInstruction };

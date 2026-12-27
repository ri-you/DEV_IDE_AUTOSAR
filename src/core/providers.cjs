/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const ollama = require('./ollama.cjs');
const cloud = require('./cloud.cjs');
const lmstudio = require('./lmstudio.cjs');
function provider(name = 'ollama') {
  if (name === 'ollama') return ollama;
  if (name === 'lmstudio') return lmstudio;
  if (Object.hasOwn(cloud.services, name)) return { models: (base, apiKey) => cloud.models(name, base, apiKey), chat: request => cloud.chat({ ...request, provider: name }) };
  throw new Error('不支持的模型服务');
}
module.exports = {
  models: ({ provider: name, base, apiKey } = {}) => provider(name).models(base, apiKey),
  chat: request => provider(request.provider).chat(request)
};

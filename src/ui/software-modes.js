/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(function (root, factory) {
  const modes = factory();
  if (typeof module === 'object' && module.exports) module.exports = modes;
  else root.softwareModes = modes;
})(typeof globalThis === 'object' ? globalThis : this, () => ({
  springboot: { label: 'Spring Boot', description: 'Java / Kotlin 后端服务', fields: { sourceRoot: ['源码目录', '例如 src/main/java 或 src/main/kotlin'], resourcesRoot: ['资源与配置目录', '例如 src/main/resources'] } },
  android: { label: 'Android', description: 'Java / Kotlin 移动应用', fields: { moduleRoot: ['应用模块目录', '例如 app'] } },
  ios: { label: 'iOS', description: 'Swift / Objective-C 移动应用', fields: { targetRoot: ['应用源码目录', '例如 MyApp'] } },
  web: { label: 'Web 前端', description: 'JavaScript / TypeScript · React / Vue 等', fields: { sourceRoot: ['前端源码目录', '例如 src'] } },
  nodejs: { label: 'Node.js', description: 'JavaScript / TypeScript 后端与工具', fields: { sourceRoot: ['服务或工具源码目录', '例如 src 或 server'] } },
  python: { label: 'Python', description: '服务、脚本与数据处理', fields: { sourceRoot: ['Python 源码目录', '例如 src'] } },
  dotnet: { label: '.NET', description: 'C# / F# · ASP.NET Core 等', fields: { sourceRoot: ['应用源码目录', '例如 src/MyApp'] } }
}));

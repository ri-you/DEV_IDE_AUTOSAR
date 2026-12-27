/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
  const $ = id => document.getElementById(id), api = window.studio;
  let launches = [], current = '', version = 0;
  const fields = ['name', 'type', 'entry', 'cwd', 'springProfiles'];
  const toolInputs = [...document.querySelectorAll('#java-tools input')];
  function renderType() {
    const type = $('launch-type').value;
    $('launch-springProfiles').parentElement.hidden = type.startsWith('python');
    $('launch-vm').parentElement.hidden = type.startsWith('python');
    $('launch-classpath').parentElement.hidden = !type.endsWith('-main');
  }
  $('launch-type').onchange = renderType;
  function capture() {
    const item = launches.find(item => item.id === current);
    if (!item) return;
    for (const key of fields) item[key] = $(`launch-${key}`).value;
    for (const [key, id] of [['args', 'launch-args'], ['vmArgs', 'launch-vm'], ['classpath', 'launch-classpath'], ['environment', 'launch-env']]) item[key] = JSON.parse($(id).value);
  }
  function render() {
    const select = $('launch-select'); select.replaceChildren();
    const none = document.createElement('option'); none.value = ''; window.i18n.text(none, '使用自定义运行命令'); select.append(none);
    for (const item of launches) { const option = document.createElement('option'); option.value = item.id; option.textContent = item.name; option.dataset.i18nIgnore = ''; select.append(option); }
    select.value = current;
    const item = launches.find(item => item.id === current);
    $('launch-fields').hidden = !item; $('launch-delete').disabled = !item;
    if (!item) return;
    for (const key of fields) $(`launch-${key}`).value = item[key] || '';
    for (const [key, id] of [['args', 'launch-args'], ['vmArgs', 'launch-vm'], ['classpath', 'launch-classpath'], ['environment', 'launch-env']]) $(id).value = JSON.stringify(item[key] || (key === 'environment' ? {} : []), null, 2);
    renderType();
  }
  function failure(error) { $('runtime-feedback').textContent = error.message; }
  $('launch-select').onchange = () => {
    try { const next = $('launch-select').value; capture(); current = next; render(); }
    catch (error) { $('launch-select').value = current; failure(error); }
  };
  $('launch-new').onclick = () => {
    try {
      capture(); const id = crypto.randomUUID();
      launches.push({ id, name: window.i18n.t('运行配置 {count}', { count: launches.length + 1 }), type: 'python-file', entry: '', cwd: '', args: [], vmArgs: [], classpath: [], environment: {} });
      current = id; render(); $('launch-settings').open = true; $('launch-entry').focus();
    } catch (error) { failure(error); }
  };
  $('launch-delete').onclick = () => { launches = launches.filter(item => item.id !== current); current = ''; render(); };
  const selectedRuntime = () => ({ python: $('runtime-python').value.trim(), javaHome: $('runtime-java').value.trim(),
    ...Object.fromEntries(toolInputs.map(input => [input.id, input.value.trim()])) });
  $('runtime-choose-jdk').onclick = async () => { try { const home = await api.runtimeChooseJdk(); if (home) $('runtime-java').value = home; } catch (error) { failure(error); } };
  $('runtime-discover').onclick = async () => {
    const request = version; $('runtime-discover').disabled = true;
    try {
      const result = await api.runtimeDiscover(); if (request !== version) return;
      for (const [key, id] of [['python', 'runtime-python-options'], ['java', 'runtime-java-options'], ['maven', 'runtime-maven-options'], ['gradle', 'runtime-gradle-options']]) {
        $(id).replaceChildren();
        for (const item of result[key] || []) { const option = document.createElement('option'); option.value = item.path; $(id).append(option); }
      }
      $('runtime-feedback').textContent = window.i18n.t('找到 {python} 个 Python 环境和 {java} 个 JDK', { python: result.python.length, java: result.java.length }) + ' · Maven ' + result.maven.length + ' · Gradle ' + result.gradle.length;
    } catch (error) { if (request === version) failure(error); }
    finally { $('runtime-discover').disabled = false; }
  };
  $('runtime-check').onclick = async () => {
    const request = version; $('runtime-check').disabled = true;
    $('runtime-feedback').textContent = window.i18n.t('正在检查工程环境…');
    try {
      const result = await api.runtimeCheck(selectedRuntime()); if (request !== version) return;
      $('runtime-feedback').textContent = ['python', 'java'].map(key => {
        const item = result[key];
        return item ? `${key === 'python' ? 'Python' : 'Java'} ${item.version || ''}\n${item.path}${item.required ? '\n' + window.i18n.t('工程声明 Java {version}（静态识别）', { version: item.required.version }) + ' · ' + item.required.source : ''}${item.error ? '\n' + window.i18n.t(item.error) : ''}` : '';
      }).filter(Boolean).concat((result.warnings || []).map(value => window.i18n.t(value))).join('\n\n');
    } catch (error) { if (request === version) failure(error); }
    finally { $('runtime-check').disabled = false; }
  };
  window.runtimeSettings = {
    fill(config) {
      version++; launches = structuredClone(config.launches || []); current = config.activeLaunch || '';
      $('runtime-python').value = config.runtime?.python || ''; $('runtime-java').value = config.runtime?.javaHome || '';
      for (const input of toolInputs) input.value = config.runtime?.[input.id] || '';
      $('runtime-feedback').textContent = ''; render();
    },
    read() { capture(); return { runtime: selectedRuntime(), launches, activeLaunch: current }; }
  };
})();

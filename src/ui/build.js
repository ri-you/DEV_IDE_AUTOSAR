/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
  const $ = id => document.getElementById(id);
  const api = window.studio;
  const dialog = $('build-dialog');
  const fieldByAction = { build: 'build-command', run: 'run-command', debug: 'debug-command' };
  const labelByAction = { build: '编译', run: '运行', debug: '调试' };
  const passed=result=>result.exitCode===0&&!result.cancelled&&!result.timedOut&&!result.outputLimited;
  let state = null, projectRoot = null, loadVersion = 0, executing = false;

  function syncButtons() {
    const blocked = !projectRoot || !state || executing || running || writing || hasChanges || dirtyPaths().length > 0;
    for (const id of ['build-compile', 'build-run', 'build-debug']) $(id).disabled = blocked;
    $('build-compile').title = state?.config.build ? `使用 ${state.systems.find(item => item.id === state.config.system)?.label || '自定义命令'} 编译` : '设置编译命令';
    $('build-run').title = state?.effectiveRun ? '编译后运行项目' : '设置运行命令';
    $('build-debug').title = state?.config.debug ? '编译后执行调试命令' : '设置调试命令';
  }
  window.updateBuildControls = syncButtons;

  async function loadForProject(root) {
    const version = ++loadVersion;
    projectRoot = root; $('build-repair').hidden=true;
    state = null;
    syncButtons();
    try {
      const result = await api.buildConfig();
      if (version !== loadVersion || projectRoot !== root) return;
      state = result;
      syncButtons();
    } catch (error) { if (version === loadVersion) notify(`构建配置读取失败：${error.message}`, true); }
  }
  window.addEventListener('project-updated', event => loadForProject(event.detail.root));

  function setFields(config) {
    $('build-command').value = config.build;
    $('run-command').value = config.run;
    $('debug-command').value = config.debug;
    const c = config.cmake || {};
    $('cmake-managed').checked = Boolean(config.cmake);
    $('build-timeout').value = config.timeoutSeconds || 1800;
    $('build-environment').value = JSON.stringify(config.environment || {},null,2);
    const fields = {configurePreset:'cmake-configure-preset',buildPreset:'cmake-build-preset',buildDirectory:'cmake-build-directory',buildType:'cmake-build-type',toolchainFile:'cmake-toolchain',cCompiler:'cmake-c-compiler',cxxCompiler:'cmake-cxx-compiler',target:'cmake-target'};
    for (const [key,id] of Object.entries(fields)) $(id).value = c[key] || (key === 'buildDirectory' ? 'build' : '');

  }
  function openConfig(focusField) {
    if (!state || !projectRoot) return;
    $('build-project-path').textContent = projectRoot;
    $('build-feedback').textContent = '';
    const select = $('build-system'); select.replaceChildren();
    for (const system of state.systems) {
      const option = document.createElement('option'); option.value = system.id; option.textContent = system.label; select.append(option);
    }
    select.value = state.config.system;
    for(const [kind,id] of [['configure','cmake-configure-preset'],['build','cmake-build-preset']]) {
      const select=$(id);select.replaceChildren();const empty=document.createElement('option');empty.value='';empty.textContent='无预设';select.append(empty);
      for(const preset of state.presets?.[kind] || []) {const option=document.createElement('option');option.value=preset.name;option.textContent=preset.displayName;option.dataset.i18nIgnore='';select.append(option);}
    }
    window.i18n.text($('compilation-database-status'),state.compilationDatabase?'编译数据库：{path} · {count} 项':'未找到 compile_commands.json',state.compilationDatabase?{path:state.compilationDatabase.path,count:state.compilationDatabase.total}:{});
    setFields(state.config);
    window.runtimeSettings.fill(state.config);
    if (!dialog.open) dialog.showModal();
    $(focusField || 'build-system').focus();
  }
  $('cmake-configure-preset').onchange=()=>{
    const preset=state.presets?.configure.find(item=>item.name===$('cmake-configure-preset').value);
    const build=state.presets?.build.find(item=>item.configurePreset===preset?.name);
    if(build)$('cmake-build-preset').value=build.name;
    if(preset?.binaryDir) {
      const dir=preset.binaryDir.replaceAll('${sourceDir}',projectRoot).replaceAll('${presetName}',preset.name);
      if(dir.startsWith(projectRoot+'/'))$('cmake-build-directory').value=dir.slice(projectRoot.length+1);
      else if(!dir.startsWith('/')&&!dir.includes('$'))$('cmake-build-directory').value=dir;
    }
    $('cmake-managed').checked=true;
  };
  $('build-repair').onclick=async()=>{
    if(executing||running||writing||dirtyPaths().length||hasChanges)return;
    const connection=window.activeModelConnection?.();if(!connection)return notify('请先连接模型',true);
    executing=true;writing=true;validating=true;controls();syncButtons();
    try{const result=await api.buildRepair(connection);updateProject(result.info);canUndo=result.repairs>0||canUndo;clearChanges();notify(window.i18n.t('验证结果：{status} · 修复 {count} 次',{status:window.i18n.t(result.status),count:result.repairs}));$('build-repair').hidden=result.status==='passed';if(currentFile)await openFile(currentFile,true);}
    catch(error){notify(error.message,true);}finally{executing=false;writing=false;validating=false;controls();syncButtons();}
  };
  window.addEventListener('project-runtime-changed', () => { if (projectRoot) loadForProject(projectRoot); });
  $('build-close').onclick = () => dialog.close();
  $('build-cancel').onclick = () => dialog.close();
  $('build-system').onchange = () => {
    const system = state.systems.find(item => item.id === $('build-system').value);
    if (system) setFields(system);
  };
  $('build-form').onsubmit = async event => {
    event.preventDefault();
    if (!state || executing) return;
    const input = { system: $('build-system').value, build: $('build-command').value, run: $('run-command').value, debug: $('debug-command').value };
    try {
      Object.assign(input, window.runtimeSettings.read());
      input.environment=JSON.parse($('build-environment').value);input.timeoutSeconds=Number($('build-timeout').value);
      if($('cmake-managed').checked && input.system==='cmake') input.cmake=Object.fromEntries(Object.entries({configurePreset:'cmake-configure-preset',buildPreset:'cmake-build-preset',buildDirectory:'cmake-build-directory',buildType:'cmake-build-type',toolchainFile:'cmake-toolchain',cCompiler:'cmake-c-compiler',cxxCompiler:'cmake-cxx-compiler',target:'cmake-target'}).map(([key,id])=>[key,$(id).value]));
    } catch(error) {$('build-feedback').textContent=error.message;return;}
    $('build-save').disabled = true; $('build-feedback').textContent = '正在保存…';
    try {
      const previousRuntime = JSON.stringify(state.config.runtime);
      state = await api.buildSave(input);
      const runtimeChanged = previousRuntime !== JSON.stringify(state.config.runtime);
      window.appLog('build', 'success', window.logText("已保存 {p0} 构建配置", { p0: window.logText(state.systems.find(item => item.id === state.config.system)?.label || '自定义') }));
      dialog.close();
      syncButtons();
      if (runtimeChanged) window.dispatchEvent(new CustomEvent('project-runtime-changed'));
    } catch (error) { $('build-feedback').textContent = error.message; }
    finally { $('build-save').disabled = false; }
  };

  async function execute(action) {
    if (!state || !projectRoot || executing || running || writing) return;
    if (hasChanges) return notify('请先应用或放弃待确认的代码修改', true);
    if (dirtyPaths().length) return notify('请先保存已编辑的文件，再执行项目命令', true);
    const command = action === 'run' ? state.effectiveRun : state.config[action];
    if (!command) { openConfig(fieldByAction[action]); $('build-feedback').textContent = `请先填写${labelByAction[action]}命令`; return; }
    if (window.projectTerminalBusy?.()) return notify('终端中已有命令正在运行', true);
    const startedIn = projectRoot;
    executing = true; syncButtons();
    $(action === 'build' ? 'build-compile' : action === 'run' ? 'build-run' : 'build-debug').classList.add('running');
    try {
      if (action !== 'build' && state.config.build) {
        const built = await window.runInProjectTerminal(state.config.build, '编译', 'build');
        if (!passed(built)) { $('build-repair').hidden=false; return notify('编译失败，已停止后续操作', true); }
      }
      if (projectRoot !== startedIn) return notify('当前项目已切换，已停止后续操作', true);
      const result = await window.runInProjectTerminal(command, labelByAction[action], action);
      if(action==='build')$('build-repair').hidden=passed(result);
      if (!passed(result)) notify(`${labelByAction[action]}失败，请查看下方终端输出`, true);
    } catch (error) { notify(error.message, true); }
    finally {
      executing = false;
      for (const id of ['build-compile', 'build-run', 'build-debug']) $(id).classList.remove('running');
      syncButtons();
    }
  }
  $('build-compile').onclick = () => execute('build');
  $('build-run').onclick = () => execute('run');
  $('build-debug').onclick = () => execute('debug');
  syncButtons();
})();

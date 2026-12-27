/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const path = require('node:path');
const fs = require('node:fs/promises');
const { findProgram } = require('./project-runtime.cjs');
const { validateCommand } = require('./commands.cjs');
const { describe } = require('./language-validation.cjs');

// These are reviewable post-apply commands. Discovery never runs a build,
// installs dependencies, executes a project configuration, or changes permissions.
async function planProjectVerification(project, pending, options = {}) {
  const commands = [], unavailable = [], seen = new Set(), originalFiles = project.files, files = new Map(project.files);
  for (const change of pending.changes) files.set(change.path, { text: change.after });
  const proposed = new Map(pending.changes.map(change => [change.path, change.after]));
  const contents = name => proposed.get(name) ?? files.get(name)?.text ?? '';
  const join = (directory, name) => directory === '.' ? name : `${directory}/${name}`;
  const inDirectory = directory => [...files.keys()].filter(name => path.posix.dirname(name) === directory);
  async function available(spec) {
    if (options.available) return options.available(spec);
    const runtime = options.environment ? await options.environment(spec.command, spec.cwd) : { env: process.env, programs: {} };
    if (runtime.error) return { available: false, reason: runtime.error };
    if (spec.command.includes('/')) {
      try { const file = await project.resolve(path.posix.join(spec.cwd, spec.command).replace(/^\.\//, '')); const stat = await fs.stat(file); return { available: process.platform === 'win32' || Boolean(stat.mode & 0o111), reason: '工程包装脚本缺失或没有执行权限' }; }
      catch { return { available: false, reason: '工程包装脚本不可用' }; }
    }
    if (runtime.programs?.[spec.command]) return { available: true };
    const names = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''].map(ext => spec.command + ext) : [spec.command];
    return { available: Boolean(await findProgram(names, runtime.env || process.env)), reason: `未找到 ${spec.command}，请检查工程工具链或 PATH` };
  }
  async function add(command, args, cwd, reason) {
    const spec = validateCommand({ command, args, cwd, reason }), key = JSON.stringify([spec.command, spec.args, spec.cwd]);
    if (seen.has(key)) return true;
    if (commands.length >= 3) { unavailable.push({ path: cwd, reason: '已达到本次 3 条应用后检查命令上限' }); return false; }
    let status;
    try { status = await available(spec); } catch (error) { status = { available: false, reason: error.message }; }
    if (typeof status === 'boolean') status = { available: status, reason: `未找到 ${command}` };
    if (!status.available) { unavailable.push({ path: cwd, reason: status.reason || `未找到 ${command}` }); seen.add(key); return false; }
    commands.push(spec); seen.add(key); return true;
  }
  const wrapper = (directory, names, fallback) => {
    const name = names.find(name => files.has(join(directory, name)));
    return name ? `./${name}` : fallback;
  };
  const descriptors = pending.changes.filter(change => describe(change.path).language !== 'text');
  // Explicit, saved commands take precedence when they can be represented as
  // an executable plus arguments. Shell chains stay in the build toolbar.
  if (descriptors.length && options.buildSettings?.saved && options.buildSettings.config?.build && !options.buildSettings.config.cmake) {
    try {
      const spec = validateCommand({ command: options.buildSettings.config.build, reason: '使用当前工程已保存的构建检查' });
      if (!await add(spec.command, spec.args, spec.cwd, spec.reason)) return { commands, unavailable };
      return { commands, unavailable };
    } catch { unavailable.push({ path: '.', reason: '已保存的构建命令包含 Shell 语法，未自动转换；可在构建工具栏执行' }); }
  }
  for (const change of descriptors) {
    const language = describe(change.path).language, dirs = []; let directory = path.posix.dirname(change.path);
    while (true) { dirs.push(directory); if (directory === '.') break; directory = path.posix.dirname(directory); }
    let matched = false;
    const general = ['json', 'xml', 'yaml', 'toml', 'ini', 'properties', 'configuration', 'unknown', 'a2l', 'aml', 'dbc', 'aidl', 'blueprint', 'sln'].includes(language);
    for (const dir of dirs) {
      const has = name => files.has(join(dir, name));
      if ((general || ['java', 'kotlin'].includes(language)) && has('pom.xml')) {
        await add(wrapper(dir, process.platform === 'win32' ? ['mvnw.cmd'] : ['mvnw'], 'mvn'), ['-B', 'test'], dir, '编译 Java/Kotlin 工程并运行 Maven 测试'); matched = true; break;
      }
      if ((general || ['java', 'kotlin', 'groovy'].includes(language)) && (has('build.gradle') || has('build.gradle.kts'))) {
        await add(wrapper(dir, process.platform === 'win32' ? ['gradlew.bat'] : ['gradlew'], 'gradle'), ['--no-daemon', 'check'], dir, '执行 Gradle 工程检查与测试'); matched = true; break;
      }
      if ((general || ['c', 'cpp', 'objc', 'qmljs'].includes(language)) && has('CMakeLists.txt')) {
        const config = dir === '.' ? options.buildSettings?.config?.cmake || {} : {}, build = config.buildDirectory || 'build', configure = ['-S', '.', '-B', build];
        if (config.configurePreset) configure.splice(0, configure.length, '--preset', config.configurePreset);
        if (config.toolchainFile) configure.push(`-DCMAKE_TOOLCHAIN_FILE=${config.toolchainFile}`);
        if (config.cCompiler) configure.push(`-DCMAKE_C_COMPILER=${config.cCompiler}`);
        if (config.cxxCompiler) configure.push(`-DCMAKE_CXX_COMPILER=${config.cxxCompiler}`);
        if (config.buildType) configure.push(`-DCMAKE_BUILD_TYPE=${config.buildType}`);
        if (await add('cmake', configure, dir, '配置当前 C/C++ 工程')) {
          const args = config.buildPreset ? ['--build', '--preset', config.buildPreset] : ['--build', build];
          if (config.buildType) args.push('--config', config.buildType);
          if (config.target) args.push('--target', config.target);
          await add('cmake', args, dir, '编译 C/C++ 工程并检查跨文件引用');
        }
        matched = true; break;
      }
      const makefile = ['Makefile', 'makefile', 'GNUmakefile'].find(has);
      if ((general || ['c', 'cpp', 'objc'].includes(language)) && makefile) {
        const target = ['check', 'test', 'all'].find(name => new RegExp(`^${name}\\s*:`, 'm').test(contents(join(dir, makefile))));
        if (target) await add('make', [target], dir, '执行 Makefile 已声明的检查或编译目标');
        else unavailable.push({ path: join(dir, makefile), reason: '未找到明确的 check/test/all 目标，未猜测执行 Make 默认目标' });
        matched = true; break;
      }
      if ((general || language === 'go') && has('go.mod')) { await add('go', ['test', './...'], dir, '编译并测试 Go 工程'); matched = true; break; }
      if ((general || language === 'rust') && has('Cargo.toml')) { await add('cargo', ['check'], dir, '检查 Rust 工程类型与跨模块引用'); matched = true; break; }
      const dotnet = inDirectory(dir).find(name => /\.(?:csproj|fsproj|vbproj)$/i.test(name));
      if ((general || ['c_sharp', 'fsharp', 'razor', 'visual-basic'].includes(language)) && dotnet) { await add('dotnet', ['build', path.posix.basename(dotnet)], dir, '编译 .NET 工程并检查 C#/F# 引用'); matched = true; break; }
      if ((general || language === 'swift') && has('Package.swift')) {
        const tests = contents(join(dir, 'Package.swift')).includes('.testTarget(') || [...files.keys()].some(name => name.startsWith(join(dir, 'Tests/')));
        await add('swift', [tests ? 'test' : 'build'], dir, '检查 Swift Package 工程'); matched = true; break;
      }
      const xcode = inDirectory(dir).find(name => /\.xcodeproj\/project\.pbxproj$/i.test(name)) || [...files.keys()].find(name => path.posix.dirname(path.posix.dirname(name)) === dir && /\.xcodeproj\/project\.pbxproj$/i.test(name));
      if ((general || ['swift', 'objc'].includes(language)) && xcode) {
        await add('xcodebuild', ['-project', path.posix.basename(path.posix.dirname(xcode)), '-configuration', 'Debug', 'CODE_SIGNING_ALLOWED=NO', 'build'], dir, '编译 Xcode 工程（关闭签名）'); matched = true; break;
      }
      if ((general || language === 'dart') && has('pubspec.yaml')) {
        const flutter = /sdk\s*:\s*flutter\b/.test(contents(join(dir, 'pubspec.yaml')));
        await add(flutter ? 'flutter' : 'dart', flutter ? ['analyze', '--no-pub'] : ['analyze'], dir, '分析 Dart/Flutter 工程'); matched = true; break;
      }
      if ((general || language === 'elixir') && has('mix.exs')) { await add('mix', ['compile'], dir, '编译 Elixir 工程'); matched = true; break; }
      if ((general || language === 'erlang') && has('rebar.config')) { await add('rebar3', ['compile'], dir, '编译 Erlang 工程'); matched = true; break; }
      if ((general || language === 'scala') && has('build.sbt')) { await add('sbt', ['-batch', 'compile'], dir, '编译 Scala 工程'); matched = true; break; }
      if ((general || language === 'haskell') && (has('stack.yaml') || inDirectory(dir).some(name => name.endsWith('.cabal')))) {
        await add(has('stack.yaml') ? 'stack' : 'cabal', ['build'], dir, '编译 Haskell 工程'); matched = true; break;
      }
      if ((general || language === 'python') && (has('pyproject.toml') || has('pytest.ini') || has('setup.py') || has('requirements.txt'))) {
        const pytest = has('pytest.ini') || /\[tool\.pytest\b|\bpytest\b/.test(contents(join(dir, 'pyproject.toml')) + '\n' + contents(join(dir, 'requirements.txt')));
        await add('python', pytest ? ['-m', 'pytest'] : ['-I', '-m', 'compileall', '-q', '-x', '(^|[\\/])(\\.venv|venv|site-packages|node_modules|build|dist)([\\/]|$)', '.'], dir, pytest ? '运行工程声明的 pytest 检查' : '使用所选 Python 解释器检查工程语法'); matched = true; break;
      }
      if ((general || ['javascript', 'typescript', 'tsx', 'html', 'css', 'vue', 'svelte'].includes(language)) && has('package.json')) {
        let original, next; try { original = JSON.parse(originalFiles.get(join(dir, 'package.json'))?.text || '').scripts; next = JSON.parse(contents(join(dir, 'package.json'))).scripts; } catch {}
        const script = ['test', 'typecheck', 'check', 'lint', 'build', 'compile'].find(key => typeof original?.[key] === 'string' && original[key] === next?.[key] && original[key].trim() && !/(?:--watch|--fix|\b(?:electron|nodemon|serve|start|dev)\b|\bvitest\b(?!\s+run\b))/i.test(original[key]));
        if (script) { await add('npm', ['run', script], dir, '执行工程已声明且未被提案改写的检查脚本'); matched = true; break; }
      }
      if ((general || language === 'php') && has('composer.json')) {
        let original, next; try { original = JSON.parse(originalFiles.get(join(dir, 'composer.json'))?.text || '').scripts; next = JSON.parse(contents(join(dir, 'composer.json'))).scripts; } catch {}
        const script = ['test', 'analyse', 'lint'].find(key => original?.[key] && JSON.stringify(original[key]) === JSON.stringify(next?.[key]) && !/--watch|--fix/.test(JSON.stringify(original[key])));
        if (script) { await add('composer', ['run-script', script], dir, '执行 Composer 已声明的工程检查'); matched = true; break; }
      }
    }
    if (matched) continue;
    const single = language === 'python' ? ['python', ['-I', '-m', 'compileall', '-q', change.path]] : language === 'ruby' ? ['ruby', ['-c', change.path]] : language === 'php' ? ['php', ['-l', change.path]] : language === 'lua' ? ['luac', ['-p', change.path]] : language === 'r' ? ['Rscript', ['--vanilla', '-e', 'parse(file=commandArgs(TRUE)[1])', change.path]] : /\.(?:sh|bash|zsh)$/i.test(change.path) ? [/\.zsh$/i.test(change.path) ? 'zsh' : 'bash', ['-n', change.path]] : null;
    if (single) await add(single[0], single[1], '.', '使用本机工具检查修改后的语法');
    else unavailable.push({ path: change.path, reason: '未找到适用的工程检查配置；语法解析不代表类型或运行验证通过' });
  }
  return { commands, unavailable: [...new Map(unavailable.map(item => [JSON.stringify(item), item])).values()] };
}
function missingTool(result) {
  return result.exitCode !== 0 && /No module named ['"]?pytest\b|JAVA_HOME[^\n]*(?:not|invalid|incorrect)|Unable to locate a Java Runtime|No Java runtime present|SDK ['"][^'"]+['"].*could not be found|flutter: command not found/i.test(String(result.output || ''));
}
module.exports = { planProjectVerification, missingTool };

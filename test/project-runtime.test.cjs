/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { promisify } = require('node:util');
const execute = promisify(require('node:child_process').execFile);
const { validateLaunches, projectRuntime, launchProgram, discoverRuntimes, runtimeStatus, javaRequirement } = require('../src/core/project-runtime.cjs');
const { BuildConfigStore } = require('../src/core/build-config.cjs');
const { TerminalSession } = require('../src/core/terminal.cjs');
const { runCommand } = require('../src/core/commands.cjs');
async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'studio-project-runtime-')));
  t.after(() => fs.rm(root, { recursive: true, force: true })); return root;
}
const profile = (extra = {}) => ({ id: 'one', name: 'Main', type: 'python-file', entry: 'main.py', args: [], vmArgs: [], classpath: [], cwd: '', environment: {}, ...extra });

test('structured profiles persist per project; invalid arrays, duplicate IDs and escaping paths are rejected', async t => {
  const root = await fixture(t), first = path.join(root, 'first'), second = path.join(root, 'second');
  await Promise.all([fs.mkdir(first), fs.mkdir(second)]);
  const config = { system: 'custom', build: '', run: '', debug: '', runtime: { python: '.venv/bin/python', javaHome: '/jdk' }, launches: [profile(), profile({ id: 'module', type: 'python-module', entry: 'app.main' })], activeLaunch: 'module' };
  await new BuildConfigStore(root).save(first, config);
  const reopened = new BuildConfigStore(root);
  assert.deepEqual((await reopened.get(first)).config, config);
  assert.equal((await reopened.get(first)).effectiveRun, 'python -m app.main');
  assert.deepEqual(await reopened.runtime(second), { python: '', javaHome: '' });
  for (const entries of [[profile({ entry: '../main.py' })], [profile({ args: 'wrong' })], [profile(), profile()], [profile({ type: 'java-main', entry: 'Main; rm' })]]) assert.throws(() => validateLaunches(entries, 'one'));
});

test('selected JDK applies JAVA_HOME, PATH and compiler consistently, and missing selections do not silently use another JDK', async t => {
  const root = await fixture(t), home = path.join(root, 'jdk'), bin = path.join(home, 'bin'); await fs.mkdir(bin, { recursive: true });
  await Promise.all(['java', 'javac'].map(name => fs.writeFile(path.join(bin, name + (process.platform === 'win32' ? '.exe' : '')), '', { mode: 0o700 })));
  const selected = await projectRuntime(root, { javaHome: home }, { PATH: '/tools' }, { javaRequired: true });
  assert.equal(selected.env.JAVA_HOME, home); assert.ok(selected.env.PATH.startsWith(bin + path.delimiter));
  assert.equal(selected.programs.javac, path.join(bin, process.platform === 'win32' ? 'javac.exe' : 'javac'));
  await assert.rejects(projectRuntime(root, { javaHome: '/missing/jdk' }, {}, { javaRequired: true }), /JDK/);
  const status = await projectRuntime(root, { javaHome: '/missing/jdk' }, { PATH: '/tools' }, { strict: false });
  assert.equal(status.env.PATH, '/tools'); assert.ok(status.warnings.length);
});

test('file entries and working directories reject symlink escapes while arguments remain separate data', async t => {
  const root = await fixture(t), project = path.join(root, 'project'); await fs.mkdir(project);
  await fs.writeFile(path.join(root, 'outside.py'), ''); await fs.writeFile(path.join(project, 'main.py'), '');
  const runtime = { python: '/python', java: '/java' };
  const program = await launchProgram(project, profile({ args: ['space value', '$(echo bad)', 'a;b'] }), runtime);
  assert.deepEqual(program.args.slice(1), ['space value', '$(echo bad)', 'a;b']);
  if (process.platform !== 'win32') {
    await fs.symlink(path.join(root, 'outside.py'), path.join(project, 'escaped.py'));
    await assert.rejects(launchProgram(project, profile({ entry: 'escaped.py' }), runtime), /超出当前工程/);
  }
});

test('a selected real Python is used by terminal commands, structured profiles and AI checks even when their names are generic', { skip: process.platform === 'win32' }, async t => {
  const root = await fixture(t), selected = path.join(root, 'chosen'), automatic = path.join(root, '.venv');
  try { await Promise.all([execute('python3', ['-m', 'venv', '--without-pip', selected]), execute('python3', ['-m', 'venv', '--without-pip', automatic])]); }
  catch (error) { if (error.code === 'ENOENT') { t.skip('Python unavailable'); return; } throw error; }
  const python = path.join(selected, 'bin', 'python');
  await fs.writeFile(path.join(root, 'main.py'), 'import os,sys,json;print(json.dumps({"prefix":sys.prefix,"args":sys.argv[1:],"cwd":os.getcwd(),"flag":os.getenv("FLAG")}))');
  const session = new TerminalSession({ cwd: root, env: { ...process.env, SHELL: '/bin/sh' }, logDirectory: path.join(root, 'logs') }); t.after(() => session.close());
  session.setRuntime({ python }); await session.environment;
  const direct = await session.run(`python3 -c 'import sys;print(sys.prefix)'`); assert.equal(direct.output.trim(), selected);
  const runtime = await session.executionEnvironment('python');
  const launch = await launchProgram(root, profile({ args: ['a b', '$(echo injected)', '; ls'] }), runtime);
  const launched = await session.run(launch.command, { program: launch, env: { FLAG: 'profile-value' } });
  const parsed = JSON.parse(launched.output); assert.equal(parsed.prefix, selected); assert.equal(parsed.flag, 'profile-value'); assert.deepEqual(parsed.args, ['a b', '$(echo injected)', '; ls']);
  const checked = await runCommand(root, { command: 'python', args: ['-c', 'import sys;print(sys.prefix)'] }, { env: runtime.env, programs: runtime.programs, policy: 'ask', approve: async () => true, logDirectory: path.join(root, 'logs') });
  assert.equal(checked.output.trim(), selected);
  assert.equal((await runtimeStatus(root, { python }, session.baseEnvironment)).python.prefix, selected);
  assert.ok((await discoverRuntimes(root, session.baseEnvironment)).python.some(item => item.path === path.join(automatic, 'bin', 'python')));
  session.setRuntime({ python: '/missing/python' }); assert.equal((await session.run('echo still-usable')).exitCode, 0);
  await assert.rejects(session.run('python main.py'), /解释器不存在/);
});

test('a real selected JDK runs Main classes with explicit classpath, JVM arguments and unchanged program arguments', async t => {
  const root = await fixture(t);
  let home;
  try { const result = await execute('java', ['-XshowSettings:properties', '-version'], { timeout: 4000 }); home = result.stderr.match(/java.home = ([^\n]+)/)?.[1].trim(); }
  catch { t.skip('Java unavailable'); return; }
  const javac = home && path.join(home, 'bin', process.platform === 'win32' ? 'javac.exe' : 'javac');
  if (!javac || !await fs.stat(javac).catch(() => null)) { t.skip('JDK compiler unavailable'); return; }
  const classes = path.join(root, 'classes with spaces'); await fs.mkdir(classes);
  await fs.writeFile(path.join(root, 'Main.java'), 'public class Main { public static void main(String[] args) { System.out.println("JVM:"+System.getProperty("fixture.value")); for(String value:args) System.out.println(value); } }');
  await execute(javac, ['-d', classes, path.join(root, 'Main.java')]);
  const runtime = await projectRuntime(root, { javaHome: home }, process.env, { javaRequired: true });
  const launch = await launchProgram(root, profile({ type: 'java-main', entry: 'Main', vmArgs: ['-Dfixture.value=selected'], classpath: [classes], args: ['space value', '; echo should-not-run'] }), runtime);
  const result = await execute(launch.file, launch.args, { cwd: launch.cwd, env: runtime.env });
  assert.equal(result.stdout.trim(), 'JVM:selected\nspace value\n; echo should-not-run');
  const status = await runtimeStatus(root, { javaHome: home }, process.env);
  assert.match(status.java.version, /^\d/);
  await fs.writeFile(path.join(root, 'pom.xml'), '<project><!-- <java.version>99</java.version> --><properties><maven.compiler.release>98</maven.compiler.release></properties></project>');
  const incompatible = await runtimeStatus(root, { javaHome: home }, process.env);
  assert.equal(incompatible.java.required.version, 98); assert.ok(incompatible.warnings.some(value => value.includes('低于工程声明')));
});

test('Java target discovery reads literal Maven and Gradle toolchains without evaluating build scripts', async t => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, 'pom.xml'), '<properties><java.version>1.8</java.version></properties>');
  assert.equal((await javaRequirement(root)).version, 8);
  await fs.writeFile(path.join(root, 'build.gradle.kts'), '// sourceCompatibility = 99\njava { toolchain { languageVersion.set(JavaLanguageVersion.of(21)) } }');
  assert.deepEqual(await javaRequirement(root), { version: 21, source: 'build.gradle.kts' });
});

test('Java build tools isolate project options, keep wrapper commands and preserve Spring VM overrides', async t => {
  const root = await fixture(t);
  const runtime = { python: '', javaHome: '', mavenSettings: 'custom settings.xml', mavenRepository: 'local repo',
    mavenProfiles: 'dev, qa', gradleUserHome: 'cache', gradleJavaHome: 'gradleJdk' };
  await fs.writeFile(path.join(root, runtime.mavenSettings), '<settings/>');
  await fs.mkdir(path.join(root, 'gradleJdk/bin'), { recursive: true });
  for (const name of ['java','javac']) await fs.writeFile(path.join(root, 'gradleJdk/bin', name + (process.platform === 'win32' ? '.exe' : '')), '');
  const store = new BuildConfigStore(root);
  const config = { system: 'custom', build: '', run: '', debug: '', runtime, launches: [profile({ type: 'java-main', entry: 'Main', springProfiles: 'dev,local' })], activeLaunch: 'one' };
  await store.save(root, config);
  assert.deepEqual((await new BuildConfigStore(root).get(root)).config, config);
  const mvn = await projectRuntime(root, runtime, {}, { command: './mvnw' });
  assert.deepEqual(mvn.toolArgs, ['-s', path.join(root, runtime.mavenSettings), '-Dmaven.repo.local=' + path.join(root, 'local repo'), '-Pdev,qa']);
  const gradle = await projectRuntime(root, runtime, {}, { command: 'gradlew.bat' });
  assert.equal(gradle.env.GRADLE_USER_HOME, path.join(root,'cache'));
  assert.equal(gradle.env.JAVA_HOME, path.join(root,'gradleJdk'));
  assert.deepEqual(gradle.toolArgs, ['-Dorg.gradle.java.home=' + gradle.env.JAVA_HOME]);
  assert.equal(mvn.env.JAVA_HOME, undefined);
  const launch = config.launches[0];
  assert.equal((await launchProgram(root, launch, { java: 'java' })).args[0], '-Dspring.profiles.active=dev,local');
  launch.vmArgs = ['-Dspring.profiles.active=prod'];
  assert.deepEqual((await launchProgram(root, launch, { java: 'java' })).args.slice(0, 2), ['-Dspring.profiles.active=prod','-cp']);
  await assert.rejects(projectRuntime(root, { mavenProfiles: 'bad;echo' }, {}), /Profile/);
  await assert.rejects(projectRuntime(root, { mavenHome: 'missing' }, {}, { command:'mvn' }), /MAVEN_HOME/);
});

test('Maven wrapper gets quoted project settings without executing shell syntax', {skip: process.platform === 'win32'}, async t => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, 'mvnw'), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
  const session = new TerminalSession({cwd:root, env:{...process.env, SHELL:'/bin/sh'}, logDirectory:path.join(root,'logs')});
  t.after(() => session.close());
  session.setRuntime({ mavenRepository: "repo ' $(touch unintended)", mavenProfiles: 'local' });
  const result = await session.run('./mvnw test');
  assert.equal(result.exitCode, 0);
  assert.deepEqual(result.output.trim().split('\n'), ["-Dmaven.repo.local=" + path.join(root,"repo ' $(touch unintended)"), '-Plocal','test']);
  await assert.rejects(fs.stat(path.join(root,'unintended')), {code:'ENOENT'});
});

test('tool discovery finds cached distributions without launching wrappers', async t => {
  const { discoverJavaTools } = require('../src/core/java-tools.cjs');
  const root = await fixture(t);
  const maven = path.join(root, '.m2/wrapper/dists/test-bin/hash/apache-maven');
  const gradle = path.join(root, 'gradle');
  for (const [dir, tool] of [[maven, 'mvn'], [gradle, 'gradle']]) {
    await fs.mkdir(path.join(dir,'bin'),{recursive:true});
    const suffix = process.platform !== 'win32' ? '' : tool === 'mvn' ? '.cmd' : '.bat';
    await fs.writeFile(path.join(dir, 'bin', tool + suffix), '');
  }
  const found = await discoverJavaTools({HOME:root,GRADLE_HOME:gradle});
  assert.deepEqual(found.maven,[{path:maven}]);
  assert.deepEqual(found.gradle,[{path:gradle}]);
});

test('Kotlin/JVM compiles and launches a top-level main with project JVM options and stdlib', {timeout:60000}, async t => {
  const root = await fixture(t);
  const { kotlinLib, kotlinStdlib } = require('../src/core/kotlin.cjs');
  if (!await fs.stat(kotlinStdlib).catch(()=>null)) return t.skip('npm run prepare:kotlin');
  const runtime = await projectRuntime(root,{},process.env,{javaRequired:true});
  await fs.writeFile(path.join(root,'Main.kt'),'package demo\nfun main(args: Array<String>) { println(System.getProperty("test.value") + args.first()) }');
  await execute(runtime.java,['-cp',path.join(kotlinLib,'*'),'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler','-no-stdlib','-no-reflect','-classpath',kotlinStdlib,'-d','build/classes/kotlin/main','Main.kt'],{cwd:root});
  const { launches } = validateLaunches([profile({type:'kotlin-main',entry:'demo.MainKt',args:['passed'],vmArgs:['-Dtest.value=Kotlin:']})]);
  const program = await launchProgram(root, launches[0], runtime);
  const {stdout}=await execute(program.file,program.args,{cwd:root});
  assert.equal(stdout.trim(),'Kotlin:passed');
});

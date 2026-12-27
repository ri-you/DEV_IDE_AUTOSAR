/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs/promises');
const path = require('node:path');

const keys = ['mavenHome', 'mavenSettings', 'mavenRepository', 'mavenProfiles', 'gradleHome', 'gradleUserHome', 'gradleJavaHome'];
function javaTools(input, text) {
  const result = {};
  for (const key of keys) {
    if (input[key]) result[key] = text(input[key]);
  }
  if (result.mavenProfiles && !/^[\w.-]+(?:\s*,\s*[\w.-]+)*$/.test(result.mavenProfiles)) throw Error('Maven Profile 名称请用逗号分隔');
  return result;
}
const file = async name => fs.stat(name).then(stat => stat.isFile(), () => false);
const toolName = command => command.replace(/^\.\/|\.(?:cmd|bat)$/gi, '');
async function configureTools(root, config, env, prepend, warnings, command = '') {
  const name = toolName(command);
  const args = [];
  for (const [key, variable, executable] of [['mavenHome', 'MAVEN_HOME', 'mvn'], ['gradleHome', 'GRADLE_HOME', 'gradle']]) {
    if (!config[key]) continue;
    const home = path.resolve(root, config[key]), bin = path.join(home, 'bin');
    const extension = process.platform !== 'win32' ? '' : executable === 'mvn' ? '.cmd' : '.bat';
    if (!await file(path.join(bin, executable + extension))) {
      const error = variable + ' · ' + path.join(bin, executable + extension);
      if (name === executable) throw Error(error);
      warnings.push(error);
    } else {
      env[variable] = home;
      prepend(bin);
    }
  }
  if (config.gradleUserHome) env.GRADLE_USER_HOME = path.resolve(root, config.gradleUserHome);
  if (config.mavenSettings) {
    const settings = path.resolve(root, config.mavenSettings);
    if (!await file(settings)) {
      if (/^mvnw?$/.test(name)) throw Error('settings.xml · ' + settings);
      warnings.push('settings.xml · ' + settings);
    }
    if (/^mvnw?$/.test(name)) args.push('-s', settings);
  }
  if (/^mvnw?$/.test(name)) {
    if (config.mavenRepository) args.push('-Dmaven.repo.local=' + path.resolve(root, config.mavenRepository));
    if (config.mavenProfiles) args.push('-P' + config.mavenProfiles.replace(/\s/g, ''));
  }
  if (config.gradleJavaHome) {
    const home = path.resolve(root, config.gradleJavaHome);
    const valid = await Promise.all(['java', 'javac'].map(tool => file(path.join(home, 'bin', tool + (process.platform === 'win32' ? '.exe' : '')))));
    if (!valid.every(Boolean)) {
      if (/^gradlew?$/.test(name)) throw Error('Gradle JVM · ' + home);
      warnings.push('Gradle JVM · ' + home);
    } else if (/^gradlew?$/.test(name)) {
      env.JAVA_HOME = home;
      prepend(path.join(home, 'bin'));
      args.push('-Dorg.gradle.java.home=' + home);
    }
  }
  return args;
}
// Only inspect installations. Never execute a wrapper or build script during discovery.
async function discoverJavaTools(env) {
  const home = env.HOME || env.USERPROFILE || require('node:os').homedir();
  const directories = async parent => (await fs.readdir(parent, { withFileTypes: true }).catch(() => []))
    .filter(entry => entry.isDirectory()).slice(0, 32).map(entry => path.join(parent, entry.name));
  const result = {};
  for (const [tool, variable, command, cache] of [
    ['maven', 'MAVEN_HOME', 'mvn', path.join(home, '.m2')],
    ['gradle', 'GRADLE_HOME', 'gradle', env.GRADLE_USER_HOME || path.join(home, '.gradle')]
  ]) {
    const executable = command + (process.platform !== 'win32' ? '' : tool === 'maven' ? '.cmd' : '.bat');
    const candidates = new Set([env[variable], tool === 'maven' && env.M2_HOME].filter(Boolean));
    for (const bin of (env.PATH || env.Path || '').split(path.delimiter).filter(Boolean)) {
      const name = path.join(bin, executable);
      if (await file(name)) candidates.add(path.dirname(path.dirname(await fs.realpath(name).catch(() => name))));
    }
    for (const dir of await directories(path.join(home, '.sdkman', 'candidates', tool))) candidates.add(dir);
    for (const version of await directories(path.join(cache, 'wrapper', 'dists'))) {
      for (const hash of await directories(version)) for (const dir of await directories(hash)) candidates.add(dir);
    }
    result[tool] = [];
    for (const dir of candidates) if (await file(path.join(dir, 'bin', executable))) result[tool].push({ path: dir });
  }
  return result;
}
module.exports = { javaTools, configureTools, discoverJavaTools };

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
const { TerminalDisplay, prompt, indexedColor } = require('../src/ui/terminal-display.js');
const { TerminalSession } = require('../src/core/terminal.cjs');
const { activeEnvironments } = require('../src/core/terminal.cjs');
const text = display => display.lines.map(line => line.runs.map(run => run.text).join('')).join('\n');

test('native prompts follow the actual shell, preserve Windows paths and abbreviate only the real home prefix', () => {
  assert.equal(prompt({ platform: 'win32', shellName: 'cmd' }, 'C:\\Work\\App'), 'C:\\Work\\App>');
  assert.equal(prompt({ platform: 'win32', shellName: 'pwsh' }, 'C:\\Work'), 'PS C:\\Work>');
  const unix = { platform: 'darwin', shellName: 'zsh', username: 'lee', hostname: 'Mac', home: '/Users/lee' };
  assert.equal(prompt(unix, '/Users/lee/项目'), 'lee@Mac ~/项目 %');
  assert.equal(prompt(unix, '/Users/lee-other'), 'lee@Mac /Users/lee-other %');
  assert.equal(prompt({ ...unix, platform: 'linux', shellName: 'bash' }, '/work'), 'lee@Mac:/work $');
});

test('active Conda and venv labels match the environment, including Windows and deactivated Conda', () => {
  const env = { CONDA_PREFIX: '/opt/conda', CONDA_DEFAULT_ENV: 'base', CONDA_SHLVL: '1' };
  const environments = activeEnvironments(env, 'darwin');
  assert.equal(prompt({ platform: 'darwin', shellName: 'bash', username: 'liyang', hostname: 'MacBookPro', home: '/Users/liyang', environments }, '/Users/liyang'), '(base) liyang@MacBookPro:~ $');
  assert.equal(prompt({ platform: 'win32', shellName: 'cmd', environments }, 'C:\\Work'), '(base) C:\\Work>');
  assert.deepEqual(activeEnvironments({ CONDA_DEFAULT_ENV: 'base' }, 'darwin'), []);
  assert.deepEqual(activeEnvironments({ ...env, CONDA_SHLVL: '0' }, 'darwin'), []);
  assert.deepEqual(activeEnvironments({ CONDA_PREFIX: 'C:\\conda\\envs\\vision', CONDA_DEFAULT_ENV: 'C:\\conda\\envs\\vision' }, 'win32'), [{ kind: 'conda', name: 'vision' }]);
  assert.deepEqual(activeEnvironments({ VIRTUAL_ENV: '/work/.venv' }, 'linux'), [{ kind: 'venv', name: '.venv' }]);
});

test('split ANSI sequences preserve colors and reset, including indexed and RGB colors', () => {
  const display = new TerminalDisplay();
  display.write('\x1b[3'); display.write('1;1mred'); display.write('\x1b[0m plain\n');
  assert.equal(text(display), 'red plain\n');
  assert.equal(display.lines[0].runs[0].style.color, indexedColor(1));
  assert.equal(display.lines[0].runs[0].style.bold, true);
  assert.deepEqual(display.lines[0].runs[1].style, {});
  display.write('\x1b[38;5;196mindexed\x1b[48;2;1;2;3mrgb');
  assert.equal(display.lines[1].runs[0].style.color, 'rgb(255,0,0)');
  assert.equal(display.lines[1].runs[1].style.backgroundColor, 'rgb(1,2,3)');
});

test('carriage return, backspace, tabs and erase-line update progress without flooding the scrollback', () => {
  const display = new TerminalDisplay();
  display.write('Progress 10%'); display.write('\r\x1b[2KDone\n');
  display.write('abc\bX\t界😀');
  assert.equal(text(display), 'Done\nabX     界😀');
  assert.equal(display.lines.length, 2);
  display.write('\rX');
  assert.equal(text(display), 'Done\nXbX     界😀');
  const emoji = new TerminalDisplay(); emoji.write('😀'); emoji.write('\rX');
  assert.equal(text(emoji), 'X');
});

test('OSC links, clipboard requests and split title controls never appear as executable markup', () => {
  const display = new TerminalDisplay();
  display.write('\x1b]52;c;c2VjcmV0'); display.write('\x07safe\x1b]8;;https://example.com\x1b');
  display.write('\\<script>literal</script>\x1b]8;;\x1b\\');
  assert.equal(text(display), 'safe<script>literal</script>');
  assert.equal(display.pending, '');
});

test('scrollback is bounded and clear resets parser state and color', () => {
  const display = new TerminalDisplay(3); const changes = display.write('1\n2\n3\n4');
  assert.equal(text(display), '2\n3\n4'); assert.equal(changes.removed.length, 1);
  display.write('\x1b[31mred'); display.reset(); display.write('plain');
  assert.equal(text(display), 'plain'); assert.deepEqual(display.lines[0].runs[0].style, {});
});

test('terminal state exposes the selected shell and streams color while keeping task results and logs plain', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'terminal-color-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const events = [], session = new TerminalSession({ cwd: directory, logDirectory: directory, onEvent: event => events.push(event) });
  assert.equal(session.state().platform, process.platform); assert.ok(session.state().shellName);
  const script = path.join(directory, 'color.cjs');
  await fs.writeFile(script, "process.stdout.write('\\x1b[32m绿色\\x1b[0m\\n')");
  const result = await session.run(`${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`);
  assert.equal(result.exitCode, 0); assert.match(events.find(event => event.type === 'output').data, /\x1b\[32m/);
  assert.equal(result.output, '绿色\n'); assert.equal(await fs.readFile(result.logPath, 'utf8'), '绿色\n');
  const win = new TerminalSession({ cwd: 'C:\\Work', platform: 'win32', env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe', USERNAME: 'tester' } });
  assert.equal(win.state().shellName, 'cmd'); assert.equal(win.state().username, 'tester');
});

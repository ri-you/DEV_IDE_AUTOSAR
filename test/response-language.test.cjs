/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { languageName, responseLanguageInstruction } = require('../src/core/response-language.cjs');
const { messages } = require('../src/core/ollama.cjs');
const { suggestionMessages } = require('../src/core/terminal-ai.cjs');
const { runComputerAgent } = require('../src/core/computer-agent.cjs');
const { runAgent } = require('../src/core/agent.cjs');
const { Project } = require('../src/core/project.cjs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

test('provider fallback and terminal instructions use all four selected languages without altering user or code context', () => {
  for (const [locale, name] of Object.entries({'zh-CN':'Simplified Chinese','zh-TW':'Traditional Chinese',en:'English',ja:'Japanese'})) {
    assert.equal(languageName(locale), name);
    const prompt = '用户的中文原文 / do not rewrite';
    const context = 'const 中文变量 = "日本語";';
    const coding = messages(prompt, context, 'edit', locale);
    assert.ok(coding[0].content.includes(`application language is ${name}`));
    assert.ok(coding[0].content.includes('unless the user explicitly requests another language'));
    assert.ok(coding[1].content.includes(context));
    assert.ok(coding[1].content.endsWith(prompt));
    const terminal = suggestionMessages({locale,prompt,platform:'darwin',cwd:'/tmp/中文项目'});
    assert.ok(terminal[0].content.includes(`application language is ${name}`));
    assert.ok(terminal[1].content.includes('/tmp/中文项目'));
    assert.ok(terminal[1].content.endsWith(prompt));
    if (locale === 'en' || locale === 'ja') assert.ok(!coding[0].content.includes('Respond in Chinese'));
  }
  assert.equal(languageName('invalid'), 'Simplified Chinese');
});
test('coding exploration and final response receive the language and preserve repository evidence', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'studio-response-language-'));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  await fs.writeFile(path.join(root,'main.js'),'// 中文注释\nconst value = 1;\n');
  const project = new Project(root); await project.scan();
  const captured = [];
  const result = await runAgent(project,{provider:'ollama',model:'test',prompt:'解释这段代码',locale:'ja',mode:'ask',selected:['main.js'],history:[]},{
    chat: async request => {
      captured.push(request);
      return request.outputSchema ? JSON.stringify({taskType:'answer',done:true,reason:'確認済み',actions:[]}) : 'コードの説明';
    }
  });
  assert.equal(result.text,'コードの説明');
  assert.ok(captured[0].chatMessages[0].content.includes('reason (brief Japanese)'));
  assert.ok(captured.at(-1).chatMessages[0].content.includes('application language is Japanese'));
  assert.ok(captured.some(request => request.chatMessages.some(message => message.content.includes('// 中文注释'))));
});
test('computer actions and independent risk review both use the selected language and keep approval safeguards', async () => {
  let actions=0,reviews=0;
  const result = await runComputerAgent({locale:'en',prompt:'查看详情',computerApprovalPolicy:'assist'}, {
    browser:{run:async()=>{actions++;return 'page read';}}, desktop:{},
    chat:async request=>{
      const system=request.chatMessages[0].content;
      assert.ok(system.includes('application language is English'));
      assert.ok(!/[\u4e00-\u9fff]/.test(system));
      if(request.outputSchema.properties.dangerous){reviews++;assert.ok(system.includes('mark it dangerous'));return JSON.stringify({dangerous:false,reason:'Read-only navigation'});}
      return actions ? JSON.stringify({type:'answer',text:'Read the page.'}) : JSON.stringify({type:'tool',tool:'browser',action:'click',arguments:{role:'button',name:'查看详情'}});
    }
  });
  assert.equal(reviews,1);assert.equal(actions,1);assert.match(result,/^Read the page\.\nThe action ran/);
});

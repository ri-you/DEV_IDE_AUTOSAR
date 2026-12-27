/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

(() => {
  const el = id => document.getElementById(id);
  const api = window.studio;
  const layout = document.querySelector('main');
  let view = null;
  let busy = false;
  let responseBody = null;
  let tokenReceived = false;
  let receiving = false;
  let attachments = [];
  const computerEnabled = true;
  let computerApprovalId = null;
  let computerRecordGroup = null;
  let executionId=null;
  const approvalSelect = el('general-chat-approval-policy'),stepBudget=el('general-chat-step-budget');
  stepBudget.value=['20','60','120','200'].includes(localStorage.getItem('general-chat:step-budget'))?localStorage.getItem('general-chat:step-budget'):'60';stepBudget.onchange=()=>localStorage.setItem('general-chat:step-budget',stepBudget.value);
  const savedPolicy = localStorage.getItem('general-chat:computer-approval-policy');
  approvalSelect.value = ['ask', 'assist', 'full'].includes(savedPolicy) ? savedPolicy : 'ask';
  const approvalDescriptions = { ask: '按现有规则，文件写入、命令、点击和输入等操作请求你批准', assist: 'AI 判断操作风险，普通操作自动批准，危险或无法判断的操作请求你批准', full: '所有支持的电脑操作自动批准' };
  function paintApprovalPolicy() { approvalSelect.title = approvalDescriptions[approvalSelect.value]; }
  paintApprovalPolicy();
  approvalSelect.onchange = () => {
    localStorage.setItem('general-chat:computer-approval-policy', approvalSelect.value);
    paintApprovalPolicy();
  };
  const drafts = new Map();
  const modelRow = document.querySelector('#chat-sidebar .model-row');
  const modelLabel = modelRow.querySelector('label[for="model"]');
  const modelSelect = el('model');
  const modelSlot = el('chat-model-slot');
  let historyVisible = localStorage.getItem('general-chat:history-visible') !== 'false';

  function paintHistory() {
    el('general-chat-sidebar').hidden = !historyVisible;
    const button = el('general-chat-history-toggle');
    button.setAttribute('aria-expanded', String(historyVisible));
    button.setAttribute('aria-label', historyVisible ? '隐藏聊天记录' : '展开聊天记录');
    button.title = historyVisible ? '隐藏聊天记录' : '展开聊天记录';
    button.classList.toggle('active', historyVisible);
  }

  function paintMode(chat) {
    if (chat) { modelSlot.append(modelLabel, modelSelect); modelSlot.hidden = false; }
    else { modelRow.prepend(modelLabel, modelSelect); modelSlot.hidden = true; }
    layout.classList.toggle('chat-mode', chat);
    el('general-chat').hidden = !chat;
  }

  el('general-chat-history-toggle').onclick = () => {
    historyVisible = !historyVisible;
    localStorage.setItem('general-chat:history-visible', String(historyVisible));
    paintHistory();
  };
  paintHistory();

  function renderAttachments() {
    const container = el('general-chat-attachments');
    container.replaceChildren(); container.hidden = !attachments.length;
    for (const item of attachments) {
      const chip = document.createElement('div'); chip.className = 'attachment-chip';
      const name = document.createElement('span'); name.textContent = `${item.kind === 'image' ? '🖼' : '📄'} ${item.name}`; name.title = item.name;
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '×'; window.i18n.text(remove, '移除 {name}', { name: item.name }, 'title'); remove.disabled = busy;
      remove.onclick = async () => {
        try { await api.removeAttachment(item.id); attachments = attachments.filter(file => file.id !== item.id); renderAttachments(); }
        catch (error) { addMessage('assistant', error.message, 'error'); }
      };
      chip.append(name, remove); container.append(chip);
    }
  }

  function renderList() {
    const list = el('general-chat-list');
    list.replaceChildren();
    for (const chat of view?.chats || []) {
      const row = document.createElement('div'); row.className = 'general-chat-row';
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'general-chat-item';
      button.classList.toggle('active', chat.id === view.activeId);
      button.setAttribute('aria-current', chat.id === view.activeId ? 'true' : 'false');
      const title = document.createElement('strong'); title.textContent = chat.title;
      const date = document.createElement('small'); date.textContent = new Date(chat.updatedAt).toLocaleString(window.i18n.locale);
      button.append(title, date);
      button.onclick = () => select(chat.id);
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'chat-delete-button'; window.i18n.text(remove, '删除 {name}', { name: chat.title }, 'title'); window.i18n.text(remove, '删除 {name}', { name: chat.title }, 'aria-label');
      remove.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 4h4m-8 3 1 13h10l1-13M10 11v6m4-6v6"/></svg>';
      remove.onclick = () => deleteChat(chat.id, chat.title);
      row.append(button, remove); list.append(row);
    }
  }

  function addMessage(role, content, kind = 'normal') {
    const node = document.createElement('div');
    node.className = `general-chat-message ${role}${kind === 'error' ? ' error' : ''}`;
    const label = document.createElement('div'); label.className = 'message-label';
    label.textContent = role === 'user' ? '你' : '聊天助手';
    const body = document.createElement('div'); body.className = 'message-body'; body.textContent = content; if (kind === 'error') window.i18n.text(body, content);
    node.append(label, body);
    el('general-chat-messages').append(node);
    el('general-chat-messages').scrollTop = el('general-chat-messages').scrollHeight;
    return body;
  }

  function render() {
    renderList();
    const messages = el('general-chat-messages'); messages.replaceChildren();
    if (!view?.current.messages.length) {
      const empty = document.createElement('p'); empty.className = 'general-chat-empty';
      empty.textContent = '开始一段新聊天。聊天记录会保存在本机。'; messages.append(empty);
    } else for (const item of view.current.messages) {const body=addMessage(item.role,item.content,item.kind);if(item.executionId){const button=document.createElement('button');button.type='button';window.i18n.text(button,'查看执行记录');button.onclick=()=>window.openExecutionRecord?.(item.executionId);body.parentElement.append(button);}}
    el('general-chat-prompt').value = drafts.get(view?.activeId) || '';
  }

  function controls() {
    el('assistant-mode').disabled = busy;
    el('general-chat-new').disabled = busy || !view;
    el('general-chat-send').disabled = busy || !view;
    el('general-chat-prompt').disabled = !view;
    el('general-chat-attach').disabled = busy;
    el('general-chat-computer').disabled = busy;
    approvalSelect.disabled = busy;stepBudget.disabled=busy;
    el('general-chat-stop').hidden = !busy;
    el('general-chat-pause').hidden = !busy;
    el('general-chat-send').hidden = busy;
    for (const button of el('general-chat-list').querySelectorAll('button')) button.disabled = busy;
    renderAttachments();
  }

  function closeComputerApproval() {
    computerApprovalId = null;
    el('general-computer-approval').hidden = true;
  }

  function computerStep(detail, result, review = false) {
    if (!computerRecordGroup) {
      const group = document.createElement('details'); group.className = 'general-computer-records'; group.open = true;
      const summary = document.createElement('summary');
      const entries = document.createElement('div'); entries.className = 'general-computer-record-list';
      group.append(summary, entries); responseBody.parentElement.append(group);
      computerRecordGroup = { group, summary, entries, steps: 0, reviews: 0 };
    }
    if (review) computerRecordGroup.reviews++; else computerRecordGroup.steps++;
    const item = document.createElement('details'); item.className = 'general-computer-step';
    const title = document.createElement('summary'); title.textContent = detail;
    const body = document.createElement('pre'); body.textContent = result;
    item.append(title, body); computerRecordGroup.entries.append(item);
    updateComputerRecordSummary(false);
    el('general-chat-messages').scrollTop = el('general-chat-messages').scrollHeight;
  }
  function updateComputerRecordSummary(finished) {
    if (!computerRecordGroup) return;
    const { summary, steps, reviews } = computerRecordGroup;
    summary.textContent = `电脑操作记录 · ${finished ? '已结束' : '进行中'}${steps ? ` · ${steps} 步` : ''}${reviews ? ` · ${reviews} 次风险判断` : ''}`;
  }
  function finishComputerRecords() {
    if (!computerRecordGroup) return;
    updateComputerRecordSummary(true);
    computerRecordGroup.group.open = false;
    computerRecordGroup = null;
  }

  el('general-chat-computer').classList.add('active');
  el('general-chat-computer').setAttribute('aria-pressed','true');
  el('general-chat-computer').onclick = async () => {try{await api.computerPermissions();}catch(error){addMessage('assistant',error.message,'error');}};
  for (const [id, allowed] of [['general-computer-allow', true], ['general-computer-deny', false]]) {
    el(id).onclick = () => {
      if (!computerApprovalId) return;
      const approvalId = computerApprovalId;
      closeComputerApproval();
      api.respondApproval(approvalId, allowed).catch(error => addMessage('assistant', error.message, 'error'));
    };
  }

  async function open() {
    controls();
    if (!view) {
      try { view = await api.generalChatOpen(); render(); }
      catch (error) { window.appLog('assistant', 'error', window.logText("聊天记录读取失败：{p0}", { p0: error.message })); addMessage('assistant', `聊天记录读取失败：${error.message}`, 'error'); }
    }
    controls();
  }

  async function select(id) {
    if (busy || !view || id === view.activeId) return;
    drafts.set(view.activeId, el('general-chat-prompt').value);
    try { view = await api.generalChatSelect(id); render(); }
    catch (error) { window.appLog('assistant', 'error', error.message); }
  }

  async function deleteChat(id, title) {
    if (busy || !view || !(await window.confirmChatDeletion(title))) return;
    drafts.set(view.activeId, el('general-chat-prompt').value);
    busy = true; controls();
    try { view = await api.generalChatDelete(id); drafts.delete(id); render(); }
    catch (error) { window.appLog('assistant', 'error', error.message); addMessage('assistant', error.message, 'error'); }
    finally { busy = false; controls(); }
  }

  el('general-chat-new').onclick = async () => {
    if (busy || !view) return;
    drafts.set(view.activeId, el('general-chat-prompt').value);
    try { view = await api.generalChatNew(); render(); el('general-chat-prompt').focus(); }
    catch (error) { window.appLog('assistant', 'error', error.message); }
  };

  el('general-chat-attach').onclick = async () => {
    if (busy) return;
    const connection = window.activeModelConnection();
    if (!connection) { addMessage('assistant', '请先在连接设置中连接并选择模型。', 'error'); return; }
    try { attachments.push(...await api.chooseAttachments(connection)); renderAttachments(); }
    catch (error) { addMessage('assistant', error.message, 'error'); }
  };

  const composer = el('general-chat-form');
  composer.addEventListener('dragover', event => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; composer.classList.add('drag-over');
  });
  composer.addEventListener('dragleave', event => { if (!composer.contains(event.relatedTarget)) composer.classList.remove('drag-over'); });
  composer.addEventListener('drop', async event => {
    composer.classList.remove('drag-over');
    if (!event.dataTransfer?.files?.length) return;
    event.preventDefault();
    const connection = window.activeModelConnection();
    if (busy || !connection) { addMessage('assistant', '请先连接模型，再添加附件。', 'error'); return; }
    const files = [...event.dataTransfer.files];
    if (files.length + attachments.length > 6 || files.some(file => file.size > 4 * 1024 * 1024)) { addMessage('assistant', '一次最多 6 个附件，单个文件不能超过 4 MB。', 'error'); return; }
    try {
      const input = await Promise.all(files.map(file => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ name: file.name, dataUrl: reader.result });
        reader.onerror = () => reject(new Error(`${file.name}：读取失败`));
        reader.readAsDataURL(file);
      })));
      attachments.push(...await api.addDroppedAttachments(connection, input)); renderAttachments();
    } catch (error) { addMessage('assistant', error.message, 'error'); }
  });

  el('assistant-mode').onchange = () => {
    const chat = el('assistant-mode').value === 'chat';
    if (busy || document.getElementById('stop').hidden === false) {
      el('assistant-mode').value = chat ? 'code' : 'chat';
      return;
    }
    paintMode(chat);
    localStorage.setItem('assistant:mode', chat ? 'chat' : 'code');
    if (chat) open();
  };

  el('general-chat-form').onsubmit = async event => {
    event.preventDefault();
    if (busy || !view) return;
    const prompt = el('general-chat-prompt').value.trim() || (attachments.length ? window.i18n.t('请分析这些附件。') : '');
    if (!prompt) return;
    if (prompt.length > 12000) { addMessage('assistant', '消息最多 12000 字符。', 'error'); return; }
    const connection = window.activeModelConnection();
    if (!connection) { addMessage('assistant', '请先在连接设置中连接并选择模型。', 'error'); return; }
    const id = view.activeId;
    const history = view.current.messages.filter(item => item.kind === 'normal').map(({ role, content }) => ({ role, content })).slice(-16);
    const sentAttachments = [...attachments];
    const userText = `${prompt}${sentAttachments.length ? `\n\n附件：${sentAttachments.map(item => item.name).join('、')}` : ''}`;
    busy = true; controls();
    try { view = await api.generalChatAppend(id, { role: 'user', content: userText }); }
    catch (error) { addMessage('assistant', `聊天记录保存失败：${error.message}`, 'error'); busy = false; controls(); return; }
    el('general-chat-messages').querySelector('.general-chat-empty')?.remove();
    addMessage('user', userText);
    el('general-chat-prompt').value = ''; drafts.delete(id);
    tokenReceived = false;
    computerRecordGroup = null;executionId=null;
    receiving = true;
    responseBody = addMessage('assistant', ''); window.i18n.text(responseBody, '正在回复…');
    try {
      const answer = await api.generalChatAsk({ ...connection, prompt, history, attachmentIds: sentAttachments.map(item => item.id), computerEnabled,chatId:id,maxSteps:Number(stepBudget.value), computerApprovalPolicy: approvalSelect.value });
      receiving = false;
      window.i18n.release(responseBody); responseBody.textContent = answer || window.i18n.t('模型没有返回内容。');
      view = await api.generalChatAppend(id, { role: 'assistant', content: responseBody.textContent,executionId });
      renderList();
    } catch (error) {
      window.i18n.text(responseBody, error.message);
      responseBody.parentElement.classList.add('error');
      try { view = await api.generalChatAppend(id, { role: 'assistant', content: error.message, kind: 'error',executionId }); renderList(); }
      catch (saveError) { window.appLog('assistant', 'error', window.logText("聊天记录保存失败：{p0}", { p0: saveError.message })); }
    } finally {
      finishComputerRecords();
      await Promise.all(sentAttachments.map(item => api.removeAttachment(item.id).catch(() => {})));
      attachments = attachments.filter(item => !sentAttachments.some(sent => sent.id === item.id));
      closeComputerApproval();
      receiving = false; responseBody = null; busy = false; controls(); el('general-chat-messages').scrollTop = el('general-chat-messages').scrollHeight;
    }
  };

  window.generalChatResume=async record=>{
    if(busy||running||writing)throw Error(window.i18n.t('请先保存文件并结束当前任务'));
    const connection=window.activeModelConnection();if(!connection)throw Error(window.i18n.t('请先连接并选择模型'));
    await open();if(record.chatId&&record.chatId!==view.activeId){view=await api.generalChatSelect(record.chatId);render();}
    el('assistant-mode').value='chat';paintMode(true);busy=true;receiving=true;executionId=record.id;computerRecordGroup=null;controls();responseBody=addMessage('assistant','');
    try{const answer=await api.executionResume(record.id,connection);window.i18n.release(responseBody);responseBody.textContent=answer;view=await api.generalChatOpen();renderList();}
    catch(e){window.i18n.text(responseBody,e.message);throw e;}
    finally{finishComputerRecords();closeComputerApproval();receiving=false;responseBody=null;busy=false;controls();}
  };

  el('general-chat-prompt').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); el('general-chat-form').requestSubmit(); }
  });
  el('general-chat-pause').onclick=async()=>{await api.executionPause();window.i18n.text(responseBody,'将在当前操作结束后暂停…');};
  el('general-chat-stop').onclick = () => api.cancel();
  api.onEvent(event => {
    if (event.type === 'approval-request' && event.approvalType === 'computer' && busy) {
      computerApprovalId = event.id;
      el('general-computer-action').textContent = event.command || event.reason || '操作浏览器或桌面软件';
      el('general-computer-reason').textContent = event.reason || '';
      el('general-computer-approval').hidden = false;
      return;
    }
    if (event.type === 'approval-dismiss' && event.id === computerApprovalId) { closeComputerApproval(); return; }
    if (!busy || !responseBody) return;
    if(event.type==='computer-task'){executionId=event.executionId;const link=document.createElement('button');link.type='button';window.i18n.text(link,'查看执行记录');link.onclick=()=>window.openExecutionRecord?.(event.executionId);responseBody.parentElement.append(link);return;}
    if(event.type==='computer-plan'){computerStep(window.i18n.t('任务计划'),event.plan.map((s,i)=>`${i+1}. ${s}`).join('\n'));return;}
    // Tool events can arrive while the final answer is being saved.
    if (event.type === 'computer-approval-review') {
      computerStep(`${event.dangerous ? '需要批准' : 'AI 自动批准'} · ${event.detail}`, event.reason, true);
      return;
    }
    if (event.type === 'computer-tool-result') {
      computerStep(event.detail, event.result);
      if (receiving) window.i18n.text(responseBody, '正在根据操作结果继续分析…');
      return;
    }
    if (!receiving) return;
    if (event.type === 'general-chat-token') {
      if (!tokenReceived) { tokenReceived = true; window.i18n.release(responseBody); responseBody.textContent = ''; }
      responseBody.textContent += event.token;
      el('general-chat-messages').scrollTop = el('general-chat-messages').scrollHeight;
    } else if (event.type === 'general-chat-status' && !tokenReceived) window.i18n.text(responseBody, event.text);
    else if (event.type === 'computer-status' && !tokenReceived) window.i18n.text(responseBody, event.text);
    else if (event.type === 'computer-tool-start') window.i18n.text(responseBody, '正在执行：{detail}', { detail: event.detail });
  });

  controls();
  if (localStorage.getItem('assistant:mode') === 'chat') {
    el('assistant-mode').value = 'chat';
    paintMode(true);
    open();
  }
})();

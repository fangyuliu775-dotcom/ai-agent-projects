'use strict';

(() => {
  const host = 'com.applymate.bridge';
  const maximumBytes = 512 * 1024;
  const state = document.getElementById('bridge-state');
  const detail = document.getElementById('bridge-detail');
  const send = document.getElementById('bridge-send');
  const retry = document.getElementById('bridge-retry');
  const feedback = document.getElementById('bridge-feedback');
  let port = null;
  let ready = false;
  let interval;
  let watchdog;
  let pending;
  let sentId;
  let sectionQuery;
  function sendPart() {
    const { bytes, index, count, id } = pending;
    const part = bytes.subarray(index * 294912, (index + 1) * 294912);
    let binary = '';
    for (let pos = 0; pos < part.length; pos += 8192) {
      binary += String.fromCharCode(...part.subarray(pos, pos + 8192));
    }
    port.postMessage({ type: 'scan_chunk', request_id: id, index, count, data: btoa(binary) });
    say('正在发送选项 ' + (index + 1) + ' / ' + count);
  }
  function settleCounts(counts=null) {
    if(!sectionQuery) return;
    clearTimeout(sectionQuery.timer);
    sectionQuery.resolve(counts);
    sectionQuery=null;
  }
  globalThis.requestSectionCounts = sections => new Promise(resolve=>{
    if (!ready || !port || pending || sectionQuery) return resolve(null);
    const id=crypto.randomUUID();
    sectionQuery={id,resolve,timer:setTimeout(()=>settleCounts(),3500)};
    try { port.postMessage({type:'section_request', request_id:id, sections}); }
    catch { settleCounts(); }
  });
  const pull = $('fill-pull');
  function invalidate() {
    if(!scanning)operation.clear();
    settleCounts();
    sentId = null;
    fillPanel.reset();
    if (pending) finish('页面或连接已变化，请重新发送。','error');
  }
  let lastContact = 0;

  function updateButton() {
    send.disabled = operation.busy() || !ready || !identityReady() || !!pending;
  }

  function display(label, description, tone = 'idle') {
    state.textContent = label;
    state.dataset.tone = tone;
    detail.hidden = !description || tone === 'success';
    detail.textContent = tone === 'success' ? '' : description;
    detail.dataset.tone = tone;
    updateButton();
  }

  function say(message = '', tone = 'idle') {
    feedback.hidden = !message;
    feedback.textContent = message;
    feedback.dataset.tone = tone;
  }

  function finish(message, tone) {
    if (!pending) return;
    clearTimeout(pending.timer);
    if (pending.pull) {pull.disabled = false; if (tone === 'error') fillPanel.reset(true,message,tone);}
    pending = null;
    say(message, tone);
    updateButton();
  }

  function disconnect() {
    invalidate();
    clearInterval(interval);
    clearInterval(watchdog);
    ready = false;
    const previous = port;
    port = null;
    previous?.disconnect();
    updateButton();
  }

  function disconnectedHint(reason) {
    if (/not found|specified native messaging host/i.test(reason)) return '找不到 Native Host，请按安装说明注册后重试。';
    if (/forbidden|access|permission/i.test(reason)) return 'Native Host 未授权此扩展，请核对 Chrome 扩展 ID。';
    return '与 Native Host 的通信已断开，请重新连接。';
  }

  function connect() {
    disconnect();
    finish('连接已重置，请重新发送。', 'error');
    say();
    display('连接中', '');
    let channel;
    try {
      channel = chrome.runtime.connectNative(host);
      port = channel;
    } catch {
      display('连接异常', '无法启动 Native Host，请确认扩展权限和安装配置。', 'error');
      return;
    }
    lastContact = Date.now();
    channel.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message || '';
      if (port !== channel) return;
      disconnect();
      const hint = disconnectedHint(reason);
      display('未连接', hint, 'error');
      finish(hint, 'error');
    });
    channel.onMessage.addListener((message) => {
      if (port !== channel) return;
      lastContact = Date.now();
      if (message.type==='section_counts' && message.request_id===sectionQuery?.id) {
        settleCounts(message.counts);
      } else if (message.type === 'bridge_status') {
        ready = message.connected === true && message.backend_available === true;
        if (!ready) invalidate();
        display(ready ? '已连接' : message.code === 'BACKEND_UNAVAILABLE' ? '未启动' : '连接异常',
          ready ? '' : message.message, ready ? 'success' : 'error');
      } else if (message.type === 'scan_chunk_ack' && pending?.bytes && message.request_id === pending.id) {
        if (message.index !== pending.index || ++pending.index >= pending.count) return finish('分批确认不一致，请重发。', 'error');
        try { sendPart(); } catch { finish('分批发送中断，请重新发送。', 'error'); }
      } else if (message.type === 'scan_ack' && message.request_id === pending?.id && message.success === true) {
        sentId = pending.id;
        fillPanel.reset(true);
        finish(message.message, 'success');
      } else if (message.type === 'fill_plan' && pending?.pull && message.request_id === sentId) {
        finish('');
        fillPanel.apply(message);
      } else if (message.type === 'error') {
        if (sectionQuery && (!message.request_id || message.request_id===sectionQuery.id)) settleCounts();
        if (pending && (!message.request_id || message.request_id === pending.id)) finish(message.message, 'error');
        if (['BRIDGE_CONFIG_INVALID', 'ORIGIN_NOT_ALLOWED'].includes(message.code)) {
          disconnect();
          display('连接异常', message.message, 'error');
        } else if (message.code === 'BACKEND_UNAVAILABLE' || message.code === 'BRIDGE_AUTH_FAILED') {
          ready = false;
          invalidate();
          display(message.code === 'BACKEND_UNAVAILABLE' ? '桌面服务未启动' : '连接异常', message.message, 'error');
        }
      }
    });
    try { channel.postMessage({ type: 'hello', protocol_version: 1 }); } catch {
      disconnect();
      display('连接异常', '无法发送本地握手，请重新连接。', 'error');
      return;
    }
    interval = setInterval(() => {
      if (port !== channel) return;
      try { channel.postMessage({ type: 'heartbeat' }); } catch { /* onDisconnect handles closed ports */ }
    }, 3000);
    watchdog = setInterval(() => {
      if (port === channel && Date.now() - lastContact > 18000) {
        disconnect();
        const hint = '本地通信超时，请重新连接。';
        display('连接异常', hint, 'error');
        finish(hint, 'error');
      }
    }, 1000);
  }

  send.addEventListener('click', () => {
    if (!ready || !port || !identityReady() || pending) return;
    invalidate();
    const id = crypto.randomUUID();
    const data = { type: 'scan_result', request_id: id, payload: scanForDesktop() };
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    if (bytes.length > 8 * 1024 * 1024) {
      say('结果超过 8 MiB，请分栏目识别。未发送不完整数据。', 'error');
      return;
    }
    pending = { id, timer: setTimeout(() => finish('发送未确认，请先到桌面端刷新查看。', 'error'), 30000) };
    say('正在发送…');
    updateButton();
    try {
      if (bytes.length <= maximumBytes) port.postMessage(data);
      else {
        Object.assign(pending, { bytes, index: 0, count: Math.ceil(bytes.length / 294912) });
        sendPart();
      }
    } catch { finish('通信已断开，请重新连接。', 'error'); }
  });
  pull.onclick = () => {
    if (!ready || !port || !sentId || pending || !lastResult) return;
    fillPanel.reset(true);
    pending = {id:sentId,pull:true,timer:setTimeout(()=>finish('获取建议超时，请重试。','error'),6000)};
    pull.disabled = true;
    pull.textContent = '正在获取简历…';
    say('正在获取填写建议…');
    updateButton();
    try { port.postMessage({type:'fill_request',request_id:sentId}); } catch {finish('连接已中断，请重新发送。','error');}
  };
  document.addEventListener('applymate-task',updateButton);
  document.addEventListener('applymate-scan-changed', () => {
    invalidate();
    if (!pending) say();
    updateButton();
  });
  retry.addEventListener('click', connect);
  window.addEventListener('pagehide', disconnect);
  connect();
})();

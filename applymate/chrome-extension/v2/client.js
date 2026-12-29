// V2 AI-Native Side-Panel Orchestrator (primary scan engine; V1 files remain archived on disk).
'use strict';

const v2Engine = (() => {
  const host = 'com.applymate.bridge';
  let activePort = null;

  function abort() {
    try { activePort?.disconnect(); } catch { /* ignore */ }
    activePort = null;
  }

  function queryNative(payload, expectedType = 'v2_understand_reply', timeoutMs = 88000) {
    if (payload.queries) {
      payload.queries = payload.queries.filter(q => !globalThis.applyMatePolicy.field(q) &&
        ![...(q.options || []), ...(q.desired || []), ...(q.outline || [])].some(globalThis.applyMatePolicy.sensitive))
      if (!payload.queries.length) return Promise.resolve({status:'invalid'})
    }
    if (payload.tasks) {
      payload.tasks = payload.tasks.filter(t => !globalThis.applyMatePolicy.field(t)).map(t => ({
        ...t, current_value: '',
        control_outline: t.control_outline.filter(s => !globalThis.applyMatePolicy.sensitive(s)),
        overlay_outline: t.overlay_outline.filter(s => !globalThis.applyMatePolicy.sensitive(s)),
      }))
      if (!payload.tasks.length) return Promise.resolve({status:'invalid'})
    }
    return new Promise(resolve => {
      let sent = false, done = false, port = null;
      const timer = setTimeout(() => finish({ status: 'timeout' }), timeoutMs);
      function finish(val) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (activePort === port) activePort = null;
        try { port?.disconnect(); } catch { /* ignore */ }
        resolve(val);
      }
      try {
        port = chrome.runtime.connectNative(host);
        activePort = port;
        port.onDisconnect.addListener(() => { void chrome.runtime.lastError; finish({ status: 'offline' }); });
        port.onMessage.addListener(msg => {
          if (done) return;
          if (msg.type === 'bridge_status' && !sent) {
            if (!msg.backend_available) return finish({ status: 'offline' });
            sent = true;
            try { port.postMessage(payload); } catch { finish({ status: 'offline' }); }
          } else if (msg.type === expectedType && sent && msg.request_id === payload.request_id) {
            finish(msg);
          } else if (msg.type === 'error') {
            finish({ status: msg.code === 'PROTOCOL_INVALID' ? 'protocol' : 'unavailable', message: msg.message });
          }
        });
        port.postMessage({ type: 'hello', protocol_version: 1 });
      } catch {
        finish({ status: 'offline' });
      }
    });
  }

  function queryBackend(payload) {
    return queryNative(payload, 'v2_understand_reply', 88000);
  }

  function fetchAttachment(attachmentId) {
    return new Promise(resolve => {
      let done = false, port = null, started = false, nextIndex = 0, totalChunks = 1;
      let meta = null;
      const chunks = [];
      let currentReqId = null;
      const timer = setTimeout(() => finish(null), 45000);
      function finish(val) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { port?.disconnect(); } catch { /* ignore */ }
        resolve(val);
      }
      function requestNext() {
        currentReqId = crypto.randomUUID();
        try {
          port.postMessage({
            type: 'attachment_chunk_request',
            request_id: currentReqId,
            attachment_id: attachmentId,
            chunk_index: nextIndex,
          });
        } catch {
          finish(null);
        }
      }
      try {
        port = chrome.runtime.connectNative(host);
        port.onDisconnect.addListener(() => { void chrome.runtime.lastError; finish(null); });
        port.onMessage.addListener(msg => {
          if (done) return;
          if (msg.type === 'bridge_status' && !started) {
            if (!msg.backend_available) return finish(null);
            started = true;
            requestNext();
          } else if (msg.type === 'attachment_chunk_reply' && msg.request_id === currentReqId) {
            if (msg.status !== 'ok' || typeof msg.data_b64 !== 'string') return finish(null);
            meta = { filename: msg.filename, mimeType: msg.mime_type };
            totalChunks = Math.max(1, Number(msg.total_chunks) || 1);
            chunks.push(msg.data_b64);
            nextIndex++;
            if (nextIndex >= totalChunks) finish({ ...meta, chunks });
            else requestNext();
          } else if (msg.type === 'error') {
            finish(null);
          }
        });
        port.postMessage({ type: 'hello', protocol_version: 1 });
      } catch {
        finish(null);
      }
    });
  }

  function clear() {
    abort();
  }

  async function runV2Scan() {
    if (scanning || operation.busy()) return;
    scanning = true;
    const run = ++revision;
    $('scan').disabled = true;
    showResult(null);
    status('识别中', 'active');
    feedback();
    let task = null;
    try {
      const tab = await activeTab();
      if (run !== revision) return;
      currentTabId = tab?.id;
      currentUrl = tab?.url;
      $('domain').textContent = domainOf(currentUrl) || '当前标签页';
      if (!Number.isInteger(currentTabId) || !/^https?:\/\//i.test(currentUrl || '') ||
          /^(?:chromewebstore\.google\.com|chrome\.google\.com)$/i.test(domainOf(currentUrl))) {
        status('无法识别', 'error');
        feedback('仅支持普通招聘网页。', 'error');
        return;
      }

      const [inject] = await chrome.scripting.executeScript({
        target: { tabId: currentTabId },
        files: ['rows.js', 'v3/field-policy.js', 'v3/verify.js', 'v2/overlay.js', 'v2/agent_tools.js', 'v2/distiller.js', 'v2/runner.js'],
        world: 'ISOLATED',
      });
      if (run !== revision) return;
      const docId = inject?.documentId;
      const target = { tabId: currentTabId, documentIds: [docId] };
      task = await operation.start(target, '提取页面结构…');
      if (run !== revision || task.cancelled) return;

      const distill = async () => {
        const [{ result }] = await chrome.scripting.executeScript({
          target, world: 'ISOLATED', func: () => globalThis.applyMateV2Distill(),
        });
        return result;
      };

      const errors = {
        offline: '桌面服务未启动。',
        protocol: 'Native Host 版本不匹配。',
        unconfigured: '缺少模型配置。',
        unavailable: 'AI 服务暂时不可用。',
        timeout: '识别超时，请重试。',
        busy: '模型繁忙，请稍后重试。',
        invalid: '返回格式异常，请重试。',
      };

      let firstDistill = await distill();
      if (run !== revision || task.cancelled) return;

      operation.setProgress(task, 'AI 理解整页表单…');
      let reply = await queryBackend({
        type: 'v2_understand_request',
        request_id: crypto.randomUUID(),
        pass_index: 1,
        page_domain: firstDistill.page_domain,
        page_title: firstDistill.page_title,
        outline: firstDistill.outline,
        node_ids: firstDistill.node_ids,
        raw_html_chars: firstDistill.raw_html_chars,
      });
      if (run !== revision || task.cancelled) return;
      const warnings = []
      if (reply.status !== 'ok') {
        if (!firstDistill.controls?.length) {
          status('识别失败', 'error')
          feedback(reply.message || errors[reply.status] || '识别失败。', 'error')
          return
        }
        warnings.push('AI 未返回页面结构，已保留浏览器识别到的选择框和日期。请核对标签。')
        reply = {fields:[], sections:[], status:'local'}
      }

      const expandActions = (reply.sections || [])
        .filter(s => (s.status === 'empty' || s.status === 'collapsed') && s.expand_node_id)
        .map(s => ({ nodeId: s.expand_node_id, kind: s.expand_kind || 'add', sectionTitle: s.title }));
      let expandedCount = 0;
      if (expandActions.length) {
        operation.setProgress(task, `展开 ${expandActions.length} 个空栏目…`);
        const [{ result: expRes }] = await chrome.scripting.executeScript({
          target, world: 'ISOLATED',
          func: (actions, url) => globalThis.applyMateV2Runner.executeExpansions(actions, url),
          args: [expandActions, currentUrl],
        });
        if (run !== revision || task.cancelled) return;
        expandedCount = expRes?.executed?.length || 0;
        if (expRes?.blockedByModal) warnings.push('出现弹窗，已暂停展开。');
        if (expRes?.mutated && !expRes?.blockedByModal) {
          const secondDistill = await distill();
          if (run !== revision || task.cancelled) return;
          operation.setProgress(task, '汇总展开后字段…');
          const reply2 = await queryBackend({
            type: 'v2_understand_request',
            request_id: crypto.randomUUID(),
            pass_index: 2,
            page_domain: secondDistill.page_domain,
            page_title: secondDistill.page_title,
            outline: secondDistill.outline,
            node_ids: secondDistill.node_ids,
            raw_html_chars: secondDistill.raw_html_chars,
          });
          if (run !== revision || task.cancelled) return;
          if (reply2.status === 'ok') {
            reply = reply2;
            firstDistill = secondDistill;
          } else {
            warnings.push('二次汇总失败，保留首轮结果。');
          }
        }
      }

      // Merge the independent control inventory even when Qwen omitted or merged a dropdown.
      reply = globalThis.applyMatePolicy.reconcile(reply, firstDistill.controls)
      // Exclude date/time & phone fields from dropdown probing (some SaaS like Moka wrap date pickers in combobox shells!)
      const NON_DROPDOWN_KEYS = new Set([
        'phone', 'email', 'work_start', 'work_end', 'project_start', 'project_end',
        'education_start', 'graduation', 'award_date', 'contest_date', 'birth_date',
      ]);
      const NON_DROPDOWN_LBL = /^(?:手机|手机号|手机号码|电话|联系电话|出生日期|生日|开始时间|结束时间|入学时间|毕业时间|入职时间|离职时间|获奖时间)$|(?:日期|年月|date|birth|phone|mobile)/i;
      // The outlined DOM role is independent of the model's type and preview.
      const customNodes = new Set((firstDistill.outline || []).flatMap(line => {
        const match = line.match(/^\s*\[(e\d+)\]\s+(?:combobox|listbox)\b/i)
        return match ? [match[1]] : []
      }))
      const probes = (reply.fields || [])
        .filter(f => {
          if (!f.control_node_ids?.length) return false;
          if (f.local) return f.needs_option_probe;
          const sk = (f.semantic_key || '').toLowerCase();
          const lbl = (f.label || '').trim();
          if (NON_DROPDOWN_KEYS.has(sk) || NON_DROPDOWN_LBL.test(lbl)) return false;
          return customNodes.has(f.control_node_ids[0]) || f.needs_option_probe || ['combobox', 'listbox'].includes(f.field_type);
        })
        .map(f => ({ fieldId: f.field_id, nodeId: f.control_node_ids[0], label: f.label, semanticKey: f.semantic_key || '' }));
      let probedResults = {};
      if (probes.length) {
        // Fetch safe resume search keywords (school, major+stems, degree, city, language) so remote-search
        // dropdowns can pre-fetch real portal options during scan -> decided upfront in Desktop Matching!
        let probeHints = {};
        try {
          const hr = await queryNative({ type: 'probe_hints_request', request_id: crypto.randomUUID() }, 'probe_hints_reply', 4500);
          if (hr?.hints && typeof hr.hints === 'object') probeHints = hr.hints;
        } catch { /* optional */ }
        const enrichedProbes = probes.map(p => {
          const sk = (p.semanticKey || '').toLowerCase();
          const lbl = p.label || '';
          let keywords = [];
          if (sk === 'school' || /学校|院校|大学/i.test(lbl)) keywords = probeHints.school || [];
          else if (['major', 'major_group', 'discipline'].includes(sk) || /专业|学科/i.test(lbl)) keywords = probeHints.major || [];
          else if (sk === 'degree' || /学历|学位/i.test(lbl)) keywords = probeHints.degree || [];
          else if (['location', 'location_preference'].includes(sk) || /城市|地区|地点/i.test(lbl)) keywords = probeHints.location || [];
          else if (sk === 'languages' || /语言|语种/i.test(lbl)) keywords = probeHints.language || [];
          return { ...p, keywords: [...new Set(keywords)] };
        });
        operation.setProgress(task, `读取 ${enrichedProbes.length} 个下拉选项…`);
        const [{ result: probeOut }] = await chrome.scripting.executeScript({
          target, world: 'ISOLATED',
          func: (list, url) => globalThis.applyMateV2Runner.probeDropdowns(list, url),
          args: [enrichedProbes, currentUrl],
        });
        if (run !== revision || task.cancelled) return;
        probedResults = probeOut?.results || {};
        if (probeOut?.warnings?.length) warnings.push(...probeOut.warnings);

        // True ReAct Widget Agent Scan Fallback: for ANY real dropdown that STILL returned 0 options
        // (e.g. Moka custom/virtualized dropdowns with non-standard inner triggers), let the AI Agent operate it directly!
        const stoppedProbe = Object.values(probedResults).some(p => p.stop || p.unclosed)
        const emptyProbes = stoppedProbe ? [] : enrichedProbes.filter(p => {
          const result = probedResults[p.fieldId]
          return result && !result.options?.length && !result.overCap && result.collection !== 'blocked'
        })
        if (reply.status === 'ok' && emptyProbes.length && run === revision && !task.cancelled) {
          const todayStr = new Date().toISOString().slice(0, 10);
          for (const ep of emptyProbes) {
            if (run !== revision || task.cancelled) break;
            operation.setProgress(task, `AI Agent 探索下拉「${ep.label}」…`);
            const history = [];
            let discovered = [];
            try {
              const [{ result: initObs }] = await chrome.scripting.executeScript({
                target, world: 'ISOLATED',
                func: (fk, nid) => globalThis.applyMateAgentTools?.observeWidget(fk, nid, true) || { ok: false },
                args: [ep.fieldId, ep.nodeId],
              });
              let obs = initObs;
              if (obs?.raw_options?.length) discovered = [...new Set([...discovered, ...obs.raw_options])];
              for (let r = 0; r < 3 && obs?.ok && run === revision && !task.cancelled; r++) {
                if (discovered.length >= 2 && (!ep.keywords.length || discovered.some(o => ep.keywords.some(k => o.includes(k) || k.includes(o))))) {
                  break;
                }
                const waReply = await queryNative({
                  type: 'v2_widget_agent_request',
                  request_id: crypto.randomUUID(),
                  mode: 'probe',
                  today: todayStr,
                  tasks: [{
                    field_key: ep.fieldId,
                    label: ep.label || '下拉选择',
                    goal: ep.keywords.length ? ep.keywords : [ep.label || '获取全部选项'],
                    current_value: '',
                    control_outline: (obs.control_outline || []).slice(0, 40),
                    overlay_outline: (obs.overlay_outline || []).slice(0, 160),
                    node_ids: (obs.node_ids || []).slice(0, 200),
                    history: history.slice(-8),
                  }],
                }, 'v2_widget_agent_reply', 50000);
                if (waReply.status !== 'ok' || !waReply.plans?.length) break;
                const pl = waReply.plans[0];
                // Only DOM observations can introduce candidate labels.
                const terminal = pl.actions.some(a => a.tool === 'done' || a.tool === 'give_up');
                const execActs = pl.actions.filter(a => a.tool !== 'done' && a.tool !== 'give_up');
                if (execActs.length) {
                  const [{ result: stepObs }] = await chrome.scripting.executeScript({
                    target, world: 'ISOLATED',
                    func: (fk, nid, acts) => globalThis.applyMateAgentTools?.execWidgetActions(fk, nid, acts) || { ok: false },
                    args: [ep.fieldId, ep.nodeId, execActs],
                  });
                  obs = stepObs;
                  if (obs?.ok) history.push(execActs.map(a=>a.tool).join(', '));
                  if (obs?.raw_options?.length) discovered = [...new Set([...discovered, ...obs.raw_options])];
                }
                if (terminal) break;
              }
            } finally {
              await chrome.scripting.executeScript({
                target, world: 'ISOLATED',
                func: (fk) => globalThis.applyMateAgentTools?.closeWidget(fk, true),
                args: [ep.fieldId],
              }).catch(() => {});
            }
            if (discovered.length) {
              probedResults[ep.fieldId] = {
                options: discovered.slice(0, 20000),
                complete: false, collection: 'partial',
                overCap: false,
                status: 'AI Agent 已采集官网候选选项',
                unclosed: false,
                stop: false,
              };
            }
          }
        }
      }

      const [{ result: bound }] = await chrome.scripting.executeScript({
        target, world: 'ISOLATED',
        func: (r, p, w) => globalThis.applyMateV2Runner.bindV2Result(r, p, w),
        args: [reply, probedResults, warnings],
      });
      if (run !== revision) return;
      scanDocumentId = docId;
      pageMap = bound.pageMap;
      scanDetails = '';
      showResult(bound.result, { expandedCount });
      if (firstDistill.privateCount) feedback('已在浏览器跳过隐私字段，请在网页手动填写。')
      status(bound.result.fields.length ? '识别完成' : '无表单', bound.result.fields.length ? 'success' : 'idle');
    } catch {
      if (run !== revision) return;
      showResult(null);
      status('识别失败', 'error');
      feedback('未能完成识别，请刷新网页重试。', 'error');
    } finally {
      operation.end(task);
      if (run === revision) {
        scanning = false;
        $('scan').disabled = false;
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('scan')?.addEventListener('click', runV2Scan);
    $('cancel')?.addEventListener('click', abort);
  }, { once: true });

  return { runV2Scan, clear, abort, queryNative, fetchAttachment };
})();

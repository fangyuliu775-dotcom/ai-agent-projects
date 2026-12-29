// V2 Universal Atomic Executor + Local Safety Gate + Standard Result Adapter.
// Zero V1 rule dependencies: executes ONLY LLM-proposed node IDs after strict local safety validation.
;(() => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const RISK_RE = /提交|申请|删除|保存|授权|同意|隐私|支付|上传|下载|撤销|登录|注册|确认|验证码|签署|重置|退出|submit|delete|upload|download|save|consent|confirm|checkout|payment|reset|remove|sign.?in|log.?out/i;
  const LOCAL_PATH_RE = /(?:\bfile:\/{1,3}|\b[A-Z]:[\\/]|\\\\[\w.-]+\\|(?:^|[\s(])\/(?:Users|home|private|tmp|var|Volumes|mnt|media|root|Documents|Desktop)\/)/i;
  const PRIVATE_RE = /(?:\b(?:password|passcode|passwd|otp|totp|cvv2?|cvc2?|iban|captcha|credit|debit|payment|billing|bank)\b|验证码|密码|银行卡|信用卡|借记卡|付款|支付|安全码)/i;
  const MAX_OPTIONS = 20000;

  const clickedHistory = globalThis.applyMateV2Clicked ??= new WeakSet();

  function visible(node) {
    if (!node || !node.isConnected || node.closest('[hidden],[inert],[aria-hidden="true"]')) return false;
    const rects = [...node.getClientRects()];
    if (!rects.some(r => r.width > 0 && r.height > 0)) return false;
    return node.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true });
  }

  function clippedZero(node, stop) {
    for (let cur = node.parentElement; cur && cur !== stop && cur !== node.ownerDocument.body; cur = cur.parentElement) {
      const st = cur.ownerDocument.defaultView.getComputedStyle(cur);
      if (/hidden|clip/i.test(st.overflow + st.overflowY + st.overflowX) && (cur.clientHeight === 0 || cur.clientWidth === 0)) return true;
    }
    return false;
  }

  function hasModal(root = document) {
    return [...root.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]')].some(visible);
  }

  function fireClick(node) {
    const init = { bubbles: true, cancelable: true, view: node.ownerDocument.defaultView };
    node.dispatchEvent(new MouseEvent('mousedown', init));
    if (!node.isConnected) return;
    node.dispatchEvent(new MouseEvent('mouseup', init));
    if (node.isConnected) node.click();
  }

  function cleanOption(raw) {
    if (typeof raw !== 'string') return null;
    let s = raw.replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!s || LOCAL_PATH_RE.test(s) || PRIVATE_RE.test(s) || globalThis.applyMatePolicy?.sensitive(s)) return null;
    if (/^(?:请选择|加载中|暂无数据|无数据|loading|no results)[….\s]*$/i.test(s)) return null;
    s = s.replace(/[\u0000-\u001F\u007F-\u009F\uD800-\uDFFF]/g, '');
    return s || null;
  }

  // Strict local safety gate before any LLM-proposed expansion click.
  function isSafeExpansion(entry, kind, ignoreHistory = false) {
    if (!entry?.el?.isConnected) return false;
    const el = entry.el;
    const target = entry.anchorEl && entry.anchorEl.isConnected ? entry.anchorEl : el;
    if (!visible(target)) return false;
    if (el.closest(':disabled,[aria-disabled="true"],[inert],nav,footer,aside,dialog,[role="dialog"],[role="alertdialog"]')) return false;
    if (el.matches('a[href]:not([href^="#"]),button[type="submit"],input[type="submit"],input[type="file"],input[type="password"],select,textarea,[contenteditable],[aria-pressed]')) return false;
    if (el.localName === 'button' && el.type === 'submit' && el.form) return false;
    if (el.closest('[data-autosave]:not([data-autosave="false"]),[data-auto-save]:not([data-auto-save="false"])')) return false;
    if (!ignoreHistory && clickedHistory.has(el)) return false;
    const texts = [
      target.textContent?.trim(),
      el.getAttribute('aria-label')?.trim(),
      el.getAttribute('title')?.trim(),
      el.getAttribute('data-action')?.trim(),
    ].filter(Boolean);
    if (texts.some(t => t.length > 60 || RISK_RE.test(t))) return false;
    if (kind === 'uncheck_none') {
      const isChecked = el.matches('input[type="checkbox"]') ? el.checked : el.getAttribute('aria-checked') === 'true';
      if (!isChecked) return false;
      const joined = texts.join(' ').replace(/\s+/g, '');
      if (!/^(?:无|暂无|没有)/.test(joined)) return false;
    }
    return true;
  }

  async function executeExpansions(actions, expectedUrl) {
    const state = globalThis.applyMateV2State;
    if (!state || location.href !== expectedUrl || hasModal(document)) {
      return { executed: [], skipped: actions.length, mutated: false, blockedByModal: hasModal(document) };
    }
    const executed = [];
    let skipped = 0;
    let mutated = false;
    let blockedByModal = false;

    for (const act of actions.slice(0, 16)) {
      if (location.href !== expectedUrl) break;
      if (hasModal(document)) { blockedByModal = true; break; }
      const entry = state.nodeMap.get(act.nodeId);
      if (!isSafeExpansion(entry, act.kind)) { skipped++; continue; }
      const target = entry.anchorEl && visible(entry.anchorEl) ? entry.anchorEl : entry.el;
      const root = entry.root || document;
      const beforeInputs = root.querySelectorAll('input,textarea,select,[role="combobox"],[role="radio"],[role="checkbox"],[role="switch"]').length;
      let lastMut = Date.now();
      let sawMut = false;
      const obs = new MutationObserver(() => { lastMut = Date.now(); sawMut = true; });
      obs.observe(root === document ? document.body : root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'style', 'class', 'aria-expanded', 'open'] });
      try {
        clickedHistory.add(entry.el);
        target.click();
        const deadline = Date.now() + 1800;
        while (Date.now() < deadline && location.href === expectedUrl) {
          await sleep(60);
          if (hasModal(root)) { blockedByModal = true; break; }
          if (sawMut && Date.now() - lastMut >= 240) break;
        }
      } finally {
        obs.disconnect();
      }
      const afterInputs = root.querySelectorAll('input,textarea,select,[role="combobox"],[role="radio"],[role="checkbox"],[role="switch"]').length;
      if (sawMut || afterInputs !== beforeInputs) mutated = true;
      executed.push({ nodeId: act.nodeId, sectionTitle: act.sectionTitle, addedControls: Math.max(0, afterInputs - beforeInputs) });
      if (blockedByModal) break;
    }
    return { executed, skipped, mutated, blockedByModal };
  }

  // Multi-row expansion during AI Autofill: clicks each safe `+ 添加` trigger `clicks` times
  // to match all resume entries. Caps at 10 clicks per action and 24 total clicks per round.
  async function executeMultiExpansions(actions, expectedUrl) {
    const state = globalThis.applyMateV2State;
    if (!state || location.href !== expectedUrl || hasModal(document)) {
      return { executedClicks: 0, remaining: false, mutated: false, blockedByModal: hasModal(document) };
    }
    let executedClicks = 0;
    let mutated = false;
    let remaining = false;
    let blockedByModal = false;

    for (const act of (actions || []).slice(0, 16)) {
      if (location.href !== expectedUrl || executedClicks >= 24) break;
      if (hasModal(document)) { blockedByModal = true; break; }
      const entry = state.nodeMap.get(act.node_id || act.nodeId);
      const kind = act.kind || 'add';
      const wantClicks = Math.max(1, Math.min(10, Number(act.clicks) || 1));
      let doneForAction = 0;
      for (let i = 0; i < wantClicks && executedClicks < 24; i++) {
        if (location.href !== expectedUrl) break;
        if (hasModal(document)) { blockedByModal = true; break; }
        if (!isSafeExpansion(entry, kind, true)) {
          if (i > 0) remaining = true; // Button replaced after first click (e.g. empty state -> list add button)
          break;
        }
        const target = entry.anchorEl && visible(entry.anchorEl) ? entry.anchorEl : entry.el;
        const root = entry.root || document;
        const beforeInputs = root.querySelectorAll('input,textarea,select,[role="combobox"],[role="radio"],[role="checkbox"],[role="switch"]').length;
        let lastMut = Date.now();
        let sawMut = false;
        const obs = new MutationObserver(() => { lastMut = Date.now(); sawMut = true; });
        obs.observe(root === document ? document.body : root, {
          childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'style', 'class', 'aria-expanded', 'open'],
        });
        try {
          target.scrollIntoView({ block: 'center', inline: 'nearest' });
          await sleep(50);
          fireClick(target);
          const deadline = Date.now() + 2000;
          while (Date.now() < deadline && location.href === expectedUrl) {
            await sleep(60);
            if (hasModal(root)) { blockedByModal = true; break; }
            if (sawMut && Date.now() - lastMut >= 240) break;
          }
        } finally {
          obs.disconnect();
        }
        const afterInputs = root.querySelectorAll('input,textarea,select,[role="combobox"],[role="radio"],[role="checkbox"],[role="switch"]').length;
        if (sawMut || afterInputs !== beforeInputs) mutated = true;
        executedClicks++;
        doneForAction++;
        if (blockedByModal || kind === 'uncheck_none') break;
        if (!sawMut && afterInputs === beforeInputs) break; // Stop clicking if page ignored the click
        await sleep(120);
      }
      if (doneForAction < wantClicks && doneForAction > 0 && !blockedByModal) remaining = true;
      if (blockedByModal) break;
    }
    return { executedClicks, remaining, mutated, blockedByModal };
  }

  // Bind V2 AI Fill actions onto live DOM targets from the freshly distilled nodeMap so interactWithForm,
  // Undo, and side-panel locate all work identically on newly expanded segments!
  function bindAIFillPlan(fillActions, fileReminders) {
    const state = globalThis.applyMateV2State;
    if (!state) return null;
    const edited = globalThis.applyMateEdits || new WeakSet();
    const targets = new Map();
    const items = [];
    const fields = [];
    const fileList = [];
    const sameUrl = globalThis.applyMateAIBoundUrl === location.href;
    if (!sameUrl) globalThis.applyMateAISeq = 0;

    // Existing fields belong to the desktop plan (including deliberately skipped fields).
    // AI can only supplement new controls, never replace an earlier decision.
    const prior = globalThis.applyMateTargets?.(true) || new Map();
    const reserved = new Set([...prior.values()].flatMap(t => t.elements));
    const disconnected = (globalThis.applyMateInspect?.()?.result?.fields || [])
      .filter(f => !prior.has(f.field_key));
    const stale = new Set(disconnected.map(f => JSON.stringify(f.locator)));
    for (const act of (fillActions || [])) {
      const entries = (act.node_ids || []).map(id => state.nodeMap.get(id)).filter(e => e?.el?.isConnected);
      if (!entries.length || entries.length !== act.node_ids.length ||
          entries.some(e => reserved.has(e.el) || stale.has(JSON.stringify(e.locator)) ||
            [...reserved].some(n => n.contains?.(e.el) || e.el.contains?.(n)))) continue;
      if (disconnected.some(f => f.label === act.label)) continue;
      if (globalThis.applyMatePolicy?.field(act) || entries.some(e=>globalThis.applyMatePolicy?.context(e.el).blocked)) continue
      for (const entry of entries) reserved.add(entry.el);
      const first = entries[0];
      const { type: resolvedType, nativeType } = resolveFieldTypes(act.kind, first, entries);
      const seq = (globalThis.applyMateAISeq = (globalThis.applyMateAISeq || 0) + 1);
      const fieldKey = `ai_${String(seq).padStart(3, '0')}`;
      const isChoice = resolvedType === 'radio' || resolvedType === 'checkbox';
      const options = [];
      let activeEntries = entries;
      if (isChoice) {
        const kept = [];
        const seen = new Set();
        for (const [idx, e] of entries.entries()) {
          const isSwitch = e.el.matches('[role="switch"]');
          const lblEl = e.el.labels?.[0] || e.el.closest('label') || e.anchorEl;
          const valFallback = e.el.matches('input[type="radio"],input[type="checkbox"]') && e.el.value && e.el.value !== 'on' ? e.el.value : '';
          const domTxt = isSwitch ? null : cleanBridgeText(lblEl?.textContent || e.el.getAttribute('aria-label') || valFallback, 200);
          const optLbl = domTxt || (entries.length === 1 ? act.label : `选项${idx + 1}`);
          if (seen.has(optLbl)) continue;
          seen.add(optLbl);
          options.push({ label: optLbl, locator: e.locator });
          kept.push(e);
        }
        activeEntries = kept;
      }
      const fieldObj = {
        field_key: fieldKey,
        label: act.label,
        multiple: !!(first.isMulti || first.el.multiple || resolvedType === 'checkbox'),
        type: resolvedType,
        required: false,
        placeholder: cleanBridgeText(first.el.getAttribute('placeholder'), 300),
        options,
        group: null,
        locator: first.locator,
        ...(nativeType ? { native_type: nativeType } : {}),
      };
      fields.push(fieldObj);
      targets.set(fieldKey, {
        field: fieldObj,
        elements: activeEntries.map(e => e.el),
        visualElements: activeEntries.map(e => e.anchorEl || e.el),
        edited,
        reviewOnly: false,
      });
      items.push({
        field_key: fieldKey,
        lines: act.lines || [],
        choice_path: act.choice_path || [],
      });
    }

    for (const rem of (fileReminders || [])) {
      const entry = state.nodeMap.get(rem.node_id);
      if (globalThis.applyMatePolicy?.field(rem) || (entry?.el && globalThis.applyMatePolicy?.context(entry.el).blocked)) continue
      if (!entry?.el?.isConnected || reserved.has(entry.el) || stale.has(JSON.stringify(entry.locator)) || !entry.el.matches('input[type="file"]')) continue;
      const fieldKey = `ai_file_${String(fileList.length + 1).padStart(2, '0')}`;
      const fieldObj = {
        field_key: fieldKey,
        label: rem.label || '上传文件',
        type: 'file',
        required: false,
        options: [],
        accept: rem.accept || [],
        group: null,
        locator: entry.locator,
      };
      fields.push(fieldObj);
      targets.set(fieldKey, {
        field: fieldObj,
        elements: [entry.el],
        visualElements: [entry.anchorEl || entry.el],
        edited,
        reviewOnly: false,
      });
      fileList.push({
        field_key: fieldKey,
        node_id: rem.node_id,
        label: fieldObj.label,
        accept: fieldObj.accept,
        attachment_id: rem.attachment_id || null,
        filename: rem.filename || null,
        mime_type: rem.mime_type || null,
        size: rem.size || 0,
      });
    }

    const boundUrl = location.href;
    if (globalThis.applyMateAIBoundUrl === boundUrl && globalThis.applyMateAIMap && globalThis.applyMateAIFields) {
      for (const [k, v] of targets) globalThis.applyMateAIMap.set(k, v);
      globalThis.applyMateAIFields.push(...fields);
    } else {
      const aiMap = new Map(targets);
      const aiFields = [...fields];
      globalThis.applyMateAIBoundUrl = boundUrl;
      globalThis.applyMateAIMap = aiMap;
      globalThis.applyMateAIFields = aiFields;
      const prevInspect = globalThis.applyMateInspect;
      const prevTargets = globalThis.applyMateTargets;
      globalThis.applyMateTargets = (partial = false) => {
        if (location.href !== boundUrl) return null;
        const merged = new Map();
        const oldMap = prevTargets?.(true);
        if (oldMap) for (const [k, v] of oldMap) if (v.elements.every(el => el?.isConnected)) merged.set(k, v);
        for (const [k, v] of aiMap) if (v.elements.every(el => el?.isConnected)) merged.set(k, v);
        if (!partial && aiMap.size > 0 && ![...aiMap.keys()].every(k => merged.has(k))) return null;
        return merged;
      };
      globalThis.applyMateInspect = () => {
        const base = prevInspect?.()?.result;
        return {
          result: base ? { ...base, fields: [...(base.fields || []), ...aiFields] } : { fields: aiFields },
        };
      };
    }
    return { items, fields, fileItems: fileList };
  }

  // Inject a base64-chunked file from Desktop Attachment Library directly into `<input type="file">` via DataTransfer.
  function injectFile(fieldKey, nodeId, filename, mimeType, b64Chunks) {
    try {
      const state = globalThis.applyMateV2State;
      let input = (nodeId && state?.nodeMap.get(nodeId)?.el) || null;
      if (!input?.isConnected) {
        const t = globalThis.applyMateTargets?.(true)?.get(fieldKey);
        input = t?.elements?.[0] || null;
      }
      if (!input?.isConnected || !input.matches('input[type="file"]') || input.disabled) return 'unsupported';
      const parts = [];
      for (const b64 of (b64Chunks || [])) {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        parts.push(bytes);
      }
      const file = new File(parts, filename, {
        type: mimeType || 'application/octet-stream',
        lastModified: Date.now(),
      });
      const dt = new DataTransfer();
      dt.items.add(file);
      globalThis.applyMateOwnWrite = input;
      try {
        input.files = dt.files;
        input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      } finally {
        delete globalThis.applyMateOwnWrite;
      }
      return input.files?.length > 0 && input.files[0].name === filename ? 'uploaded' : 'failed';
    } catch {
      return 'failed';
    }
  }

  // Generic overlay & option detection (no site-specific rules)
  const OPT_SEL = '[role="option"],option,[data-option],.option,[class$="-option"],[class*="dropdown__item"],[class*="dropdown-item"],[class*="select-item"]';
  const LIST_SEL = '[role="listbox"],[data-listbox],.dropdown-menu,.options,[class*="select-dropdown"],[class*="option-list"],[class*="select-popup"],[class*="select-menu"]';

  function findPanels(root) {
    const cands = new Set(
      [...root.querySelectorAll(LIST_SEL)].filter(n =>
        visible(n) && !n.matches(OPT_SEL) && !n.matches('[class*="__item"],[class*="__wrap"],[class*="__list"]')
      )
    );
    for (const n of root.querySelectorAll(OPT_SEL)) {
      if (!visible(n) || clippedZero(n) || n.closest(LIST_SEL + ',select,datalist')) continue;
      const p = n.parentElement;
      if (p && !p.matches('body,form,main,section')) cands.add(p);
    }
    return [...cands].filter(el => ![...cands].some(other => other !== el && el.contains(other)));
  }

  function findScroller(panel) {
    const nodes = [
      ...panel.querySelectorAll('[role="listbox"],[class*="virtual" i],[class*="scrollbar__wrap" i],[class*="dropdown__wrap" i],[class*="list-holder" i],[class*="option-list" i]'),
      panel,
    ];
    const seen = new Set();
    for (const n of nodes) {
      if (!n || seen.has(n) || !visible(n)) continue;
      seen.add(n);
      if (n.clientHeight > 0 && n.scrollHeight > n.clientHeight + 2) {
        const oy = n.ownerDocument.defaultView.getComputedStyle(n).overflowY;
        if (/auto|scroll|overlay/i.test(oy) || n.matches('[role="listbox"],[class*="virtual" i],[class*="scrollbar__wrap" i]')) return n;
      }
    }
    return null;
  }

  function readOptionsInto(panel, labels, st) {
    const rows = panel.querySelectorAll(OPT_SEL);
    const items = rows.length ? rows : panel.querySelectorAll(':scope > li');
    for (const n of items) {
      if (!visible(n) || clippedZero(n, panel) ||
          n.closest(':disabled,[aria-disabled="true"],.disabled,.is-disabled,[class*="disabled" i],[data-disabled="true"]') ||
          n.querySelector(OPT_SEL)) continue;
      const sz = Number(n.getAttribute('aria-setsize'));
      if (sz > st.maxSetSize) st.maxSetSize = sz;
      const lbl = cleanOption(n.getAttribute('aria-label') || n.textContent);
      if (!lbl || labels.has(lbl)) continue;
      if (labels.size >= MAX_OPTIONS) { st.overCap = true; break; }
      labels.add(lbl);
    }
  }

  function triggerFor(el) {
    const inner = el.querySelector('[class*="selection" i],[class*="selector" i],[class*="select__wrapper" i],[class*="select-view" i],[class*="select-trigger" i],input[readonly]');
    if (inner && visible(inner) && !inner.closest('a[href]:not([href^="#"]),button[type="submit"]')) return inner;
    return el;
  }

  function overlaps(a, b) {
    const r1 = a.getBoundingClientRect(), r2 = b.getBoundingClientRect();
    return r1.width > 0 && r1.height > 0 && r2.width > 0 && r2.height > 0 &&
      r1.left < r2.right && r1.right > r2.left && r1.top < r2.bottom && r1.bottom > r2.top;
  }

  function readOverlayOptionsInto(panel, labels, st) {
    const ov = globalThis.applyMateOverlay;
    const extracted = ov ? ov.extractOptions(panel).options : [];
    const items = extracted.length ? extracted : [...panel.querySelectorAll(OPT_SEL), ...panel.querySelectorAll(':scope > li')];
    for (const n of items) {
      if (!visible(n) || clippedZero(n, panel) ||
          n.closest(':disabled,[aria-disabled="true"],.disabled,.is-disabled,[data-disabled="true"]')) continue;
      const sz = Number(n.getAttribute('aria-setsize'));
      if (sz > st.maxSetSize) st.maxSetSize = sz;
      const lbl = cleanOption(n.getAttribute('aria-label') || n.textContent);
      if (!lbl || labels.has(lbl)) continue;
      if (labels.size >= MAX_OPTIONS) { st.overCap = true; break; }
      labels.add(lbl);
    }
  }

  async function probeOneDropdown(el, expectedUrl, keywords = []) {
    const root = el.getRootNode();
    const doc = el.ownerDocument;
    const ov = globalThis.applyMateOverlay;
    el.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    await sleep(30);
    const diff = ov ? ov.captureOverlayDiff(el) : null;
    const before = new Set(findPanels(root));
    const trigger = triggerFor(el);
    let changed = false;
    let ownSearch = false;
    // Only stop for REAL user keyboard/pointer input (e.isTrusted); NEVER let synthetic framework resets abort later dropdowns!
    const guard = (e) => { if (!ownSearch && e?.isTrusted) changed = true; };
    const samePage = () => globalThis.applyMateTask?.live?.() !== false && el.isConnected && location.href === expectedUrl && el.getRootNode() === root;
    const ids = [...new Set([el, ...el.querySelectorAll('[aria-controls],[aria-owns]')].flatMap(n =>
      ['aria-controls', 'aria-owns'].flatMap(k => (n.getAttribute(k) || '').split(/\s+/).filter(Boolean))
    ))];

    function resolvePanel() {
      // 1. Universal zero-class-name Before/After DOM diff overlay detection (supports treeitem & cascaders too!)
      if (diff) {
        const freshOv = diff.findNew();
        if (freshOv.length >= 1) {
          const owned = freshOv.filter(p => el.contains(p) || ids.some(id => p.id === id || p.querySelector('#' + CSS.escape(id))));
          const panel = owned.length === 1 ? owned[0] : freshOv.length === 1 ? freshOv[0] : null;
          if (!panel) return { fresh: freshOv, panel: null };
          if (!panel.closest('nav,aside,footer,[role="alertdialog"]') &&
              !panel.querySelector('a[href]:not([href^="#"]),button[type="submit"],textarea,[contenteditable]')) {
            return { fresh: freshOv, panel };
          }
        }
      }
      // 2. Fallback to legacy explicit aria/listbox detection
      const fresh = findPanels(root).filter(n => !before.has(n));
      const targets = ids.flatMap(id => [...root.querySelectorAll('#' + CSS.escape(id))]);
      let eligible = fresh.filter(n => el.contains(n) || targets.some(t => t === n || t.contains(n) || n.contains(t)));
      if (!eligible.length && fresh.length === 1) eligible = fresh;
      if (eligible.length !== 1) return { fresh, panel: null };
      const panel = eligible[0];
      if (panel.closest('nav,aside,footer,[role="alertdialog"]') || panel.querySelector('a[href]:not([href^="#"]),button[type="submit"],textarea,[contenteditable]')) {
        return { fresh, panel: null };
      }
      return { fresh, panel };
    }

    function findSearchField(panel) {
      const cands = [
        ...(el.matches('input') ? [el] : [...el.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])')]),
        ...(panel ? [...panel.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])')] : []),
      ].filter(n => n && n.isConnected && !n.readOnly && !n.disabled && n.matches('input:is([type="text"],[type="search"],:not([type]))'));
      return cands.find(visible) || cands[0] || null;
    }

    function setSearch(inp, val) {
      ownSearch = true;
      try {
        inp.focus?.({ preventScroll: true });
        const prev = inp.value;
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(inp), 'value').set.call(inp, val);
        if (inp._valueTracker) inp._valueTracker.setValue(prev === val ? '' : prev);
        try {
          inp.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: val, inputType: val ? 'insertText' : 'deleteContentBackward' }));
        } catch {
          inp.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        }
      } finally {
        ownSearch = false;
      }
    }

    for (const ev of ['input', 'change']) root.addEventListener(ev, guard, true);
    let out = { options: [], complete: false, overCap: false, status: '未发现可读取的选项', unclosed: false, stop: false };
    try {
      (ov ? ov.fireRealClick : fireClick)(trigger);
      let retriedOpen = false;
      const startTs = Date.now();
      const end = startTs + 1300;
      let sig = null, quiet = 0, readyPanel = null, seenEmptyPanel = null;
      while (samePage() && !changed && !hasModal(root) && Date.now() < end) {
        await sleep(50);
        const { fresh, panel } = resolvePanel();
        if (!panel || panel.closest('[aria-busy="true"]')) {
          if (!retriedOpen && Date.now() - startTs >= 320) {
            retriedOpen = true;
            const innerInp = findSearchField(null);
            if (innerInp && innerInp !== trigger && visible(innerInp)) {
              innerInp.focus?.({ preventScroll: true });
              (ov ? ov.fireRealClick : fireClick)(innerInp);
            } else if (el !== trigger && visible(el)) {
              (ov ? ov.fireRealClick : fireClick)(el);
            }
          }
          sig = null; readyPanel = null;
          out.status = fresh.length ? '无法确认选项归属' : '未发现可读取的选项';
          if (fresh.length > 1 && !ids.length) break;
          continue;
        }
        seenEmptyPanel = panel;
        const preview = new Set(), st = { overCap: false, maxSetSize: 0, truncated: false };
        readOverlayOptionsInto(panel, preview, st);
        const cur = JSON.stringify([...preview]);
        if (cur !== sig) { sig = cur; quiet = Date.now(); }
        if (preview.size && Date.now() - quiet >= 180) { readyPanel = panel; break; }
        // Remote-search select showing empty popup + search input -> stop waiting and jump straight to keyword probing!
        if (!preview.size && keywords.length && findSearchField(panel) && Date.now() - startTs >= 400) break;
      }

      if (readyPanel && samePage() && !changed && !hasModal(root)) {
        const labels = new Set(), st = { overCap: false, maxSetSize: 0, truncated: false };
        readOverlayOptionsInto(readyPanel, labels, st);
        const scroller = (ov ? ov.findScroller(readyPanel) : null) || findScroller(readyPanel);
        if (scroller && !st.overCap) {
          const initialTop = scroller.scrollTop;
          const scrollEnd = Date.now() + 15000;
          if (initialTop > 0) {
            scroller.scrollTop = 0;
            scroller.dispatchEvent(new Event('scroll'));
            await sleep(100);
            if (scroller.scrollTop === 0) labels.clear();
            else st.truncated = true;
            readOverlayOptionsInto(readyPanel, labels, st);
          }
          let steps = 0, bottomHits = 0;
          try {
            while (steps < 500 && Date.now() < scrollEnd && samePage() && !changed && !hasModal(root) && !st.overCap && scroller.isConnected) {
              if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) {
                const size = labels.size, height = scroller.scrollHeight;
                await sleep(160);
                readOverlayOptionsInto(readyPanel, labels, st);
                bottomHits = size === labels.size && height === scroller.scrollHeight &&
                  !readyPanel.querySelector('[aria-busy=true]') && !readyPanel.matches('[aria-busy=true]') ? bottomHits + 1 : 0;
                if (bottomHits >= 4) break;
                continue;
              }
              bottomHits = 0;
              const prevTop = scroller.scrollTop;
              scroller.scrollTop = Math.min(scroller.scrollHeight, prevTop + Math.max(1, Math.floor(scroller.clientHeight * 0.75)));
              scroller.dispatchEvent(new Event('scroll'));
              steps++;
              await sleep(65);
              if (!samePage() || changed || hasModal(root) || !scroller.isConnected) break;
              readOverlayOptionsInto(readyPanel, labels, st);
              if (scroller.scrollTop <= prevTop && scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2) {
                st.truncated = true;
                break;
              }
            }
            if (bottomHits < 4 || !scroller.isConnected || !readyPanel.isConnected) st.truncated = true;
          } finally {
            if (scroller.isConnected) scroller.scrollTop = initialTop;
          }
        }
        const oy = readyPanel.ownerDocument.defaultView.getComputedStyle(readyPanel).overflowY;
        const tree = ov?.extractOptions(readyPanel)?.hasBranches;
        const remote = !!findSearchField(readyPanel);
        const partial = tree || remote || st.overCap || st.truncated || st.maxSetSize > labels.size ||
          (!scroller && /auto|scroll|hidden|clip/i.test(oy) && readyPanel.scrollHeight > readyPanel.clientHeight + 2);
        out = {
          options: [...labels],
          collection: tree ? 'cascading' : remote ? 'searchable' : partial ? 'partial' : 'complete',
          multiple: readyPanel.matches('[aria-multiselectable=true]') || !!readyPanel.querySelector('[aria-multiselectable=true]'),
          complete: !partial && labels.size > 0 && labels.size <= MAX_OPTIONS,
          overCap: st.overCap,
          status: st.overCap ? '选项较多，仅采集部分候选项' : partial ? '仅读取当前可见选项' : '已读取展开列表',
          unclosed: false,
          stop: false,
        };
      }

      // Remote-search, over-250-item, OR default-popular-list pre-probing using safe resume keywords!
      const activePanel = readyPanel || seenEmptyPanel;
      const searchInp = findSearchField(activePanel);
      const allKeywordsFound = keywords.length > 0 && keywords.every(kw =>
        out.options.some(o => o.toLowerCase() === kw.toLowerCase()));
      if (keywords.length && searchInp && !searchInp.value && (out.options.length === 0 || out.overCap || !allKeywordsFound) && samePage() && !changed && !hasModal(root)) {
        const focused = new Set();
        const stF = { overCap: false, maxSetSize: 0, truncated: false };
        try {
          for (const kw of keywords) {
            if (!samePage() || changed || hasModal(root) || stF.overCap) break;
            if (out.options.includes(kw) || focused.has(kw)) continue;
            setSearch(searchInp, kw);
            const started = Date.now();
            let previous = '', stable = 0;
            while (Date.now() - started < 2400 && samePage() && !changed) {
              await sleep(110);
              const p = resolvePanel().panel || activePanel;
              if (!p || !visible(p) || p.closest('[aria-busy=true]') || p.querySelector('[aria-busy=true]')) continue;
              const seen = new Set();
              readOverlayOptionsInto(p, seen, stF);
              const signature = JSON.stringify([...seen]);
              stable = previous === signature ? stable + 1 : 0;
              previous = signature;
              if (seen.size && stable >= 2 && (seen.has(kw) || Date.now() - started > 850)) {
                for (const label of seen) focused.add(label);
                break;
              }
            }
          }
        } finally {
          if (searchInp.isConnected && !changed && samePage()) {
            setSearch(searchInp, '');
            await sleep(80);
          }
        }
        if (focused.size > 0) {
          const merged = [...new Set([...focused, ...out.options])];
          out = {
            ...out, options: merged.slice(0, MAX_OPTIONS),
            complete: false, collection: keywords.some(kw => focused.has(kw)) ? 'target_found' : 'searchable',
            overCap: merged.length > MAX_OPTIONS || out.overCap,
            status: '已按简历关键词预采集官网候选选项',
            unclosed: false,
            stop: false,
          };
        }
      } else if (keywords.length && activePanel && ov && !allKeywordsFound && samePage() && !changed && !hasModal(root)) {
        // 2-level Cascader / Tree pre-probing (e.g. Level 1 "理学" -> Level 2 "地理学")
        const ext = ov.extractOptions(activePanel);
        if (ext.hasBranches && ext.options.length) {
          const branch = ext.options.find(n => {
            const t = cleanOption(n.getAttribute('aria-label') || n.textContent);
            return keywords.some(kw => t === kw || t.includes(kw) || kw.includes(t));
          });
          if (branch && branch.matches('[aria-expanded=false],[aria-haspopup=menu],[aria-haspopup=tree]')) {
            ov.fireRealClick(branch);
            await sleep(220);
            const deep = new Set();
            const stD = { overCap: false, maxSetSize: 0, truncated: false };
            readOverlayOptionsInto(activePanel, deep, stD);
            if (deep.size > 0) {
              out = {
                options: [...new Set([...deep, ...out.options])].slice(0, MAX_OPTIONS),
                complete: false, collection: 'cascading', multiple: out.multiple,
                overCap: stD.overCap || out.overCap,
                status: '已按学科分类预采集次级候选选项',
                unclosed: false,
                stop: false,
              };
            }
          }
        }
      }
    } finally {
      try {
        const isOpen = () => samePage() && (
          el.matches('[aria-expanded="true"],.ant-select-open') ||
          !!el.querySelector('[aria-expanded="true"]') ||
          (diff ? diff.findNew().length > 0 : findPanels(root).some(n => !before.has(n)))
        );
        if (isOpen() && !changed && !hasModal(root)) {
          const esc = () => new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, composed: true });
          if (doc.activeElement && (el.contains(doc.activeElement) || doc.activeElement === el)) doc.activeElement.dispatchEvent(esc());
          el.dispatchEvent(esc());
          await sleep(100);
          if (!changed && !hasModal(root) && isOpen()) { (ov ? ov.fireRealClick : fireClick)(trigger); await sleep(120); }
          if (!changed && !hasModal(root) && isOpen() && doc.activeElement && (el.contains(doc.activeElement) || doc.activeElement === el)) { doc.activeElement.blur?.(); await sleep(70); }
          if (!changed && !hasModal(root) && isOpen() && doc.body) {
            const init = { bubbles: true, cancelable: true, view: doc.defaultView };
            doc.body.dispatchEvent(new MouseEvent('mousedown', init));
            doc.body.dispatchEvent(new MouseEvent('mouseup', init));
            doc.body.dispatchEvent(new MouseEvent('click', init));
            await sleep(110);
          }
        }
        out.unclosed = isOpen() && samePage() && !hasModal(root);
      } finally {
        diff?.stop();
        for (const ev of ['input', 'change']) root.removeEventListener(ev, guard, true);
      }
    }
    if (changed) return { options: [], complete: false, overCap: false, status: '检测到输入变化，已停止探索', unclosed: false, stop: true };
    if (!samePage() || hasModal(root)) return { ...out, complete: false, stop: true };
    return out;
  }

  async function probeDropdowns(probes, expectedUrl) {
    const state = globalThis.applyMateV2State;
    if (!state || location.href !== expectedUrl || hasModal(document)) return { results: {}, warnings: [] };
    const results = {};
    const warnings = [];
    const unclosedPopups = new Set();
    const deadline = Date.now() + 150000;
    const pushWarn = m => { if (!warnings.includes(m)) warnings.push(m); };

    for (const item of probes) {
      if (location.href !== expectedUrl || hasModal(document) || Date.now() > deadline || globalThis.applyMateTask?.live?.() === false) {
        pushWarn('部分控件尚未读取，将在填写时重新检查。'); break;
      }
      const entry = state.nodeMap.get(item.nodeId);
      if (!entry?.el?.isConnected || !visible(entry.el)) continue;
      if (globalThis.applyMatePolicy?.field(item) || globalThis.applyMatePolicy?.context(entry.el).blocked) continue
      if (RISK_RE.test((item.label || '').replace(/申请(?=岗位|职位|方向|类型|地点|城市)/g,''))) continue;
      if ([...unclosedPopups].some(p => p.isConnected && visible(p) && overlaps(p, entry.el))) {
        results[item.fieldId] = { options: [], complete: false, overCap: false, collection: 'blocked', status: '被其他未收起弹层遮挡，未操作' };
        continue;
      }
      const root = entry.el.getRootNode();
      const beforePanels = new Set(findPanels(root));
      const res = await probeOneDropdown(entry.el, expectedUrl, item.keywords || []);
      results[item.fieldId] = res;
      if (res.stop) { pushWarn('检测到输入变化或弹窗，已停止剩余下拉框读取。'); break; }
      if (res.unclosed) {
        for (const p of findPanels(root)) if (!beforePanels.has(p)) unclosedPopups.add(p);
        pushWarn('部分下拉框未能安全收起，请手动核对。');
      }
    }
    return { results, warnings };
  }

  const ACCEPT_TOKEN_RE = /^(?:\.[\w+-]+|[\w.+-]+\/[\w.+*-]+)$/;

  function cleanBridgeText(raw, maxLen = 300) {
    if (typeof raw !== 'string') return null;
    let s = raw.replace(/\s+/g, ' ').trim();
    if (!s || LOCAL_PATH_RE.test(s) || PRIVATE_RE.test(s) || globalThis.applyMatePolicy?.sensitive(s)) return null;
    s = s.replace(/[\u0000-\u001F\u007F-\u009F\uD800-\uDFFF]/g, '').trim();
    return s.slice(0, maxLen).trim() || null;
  }

  function resolveFieldTypes(llmType, first, entries) {
    const el = first.el;
    if (entries.every(e => e.el.matches('[aria-pressed]'))) {
      const multi = !!el.closest('[aria-multiselectable="true"],[data-multiple="true"]');
      return { type: multi ? 'checkbox' : 'radio', nativeType: null };
    }
    if (el.matches('[role="switch"]')) return { type: 'checkbox', nativeType: null };
    if (el.matches('select')) return { type: 'select', nativeType: null };
    if (el.matches('textarea') || el.isContentEditable) return { type: 'textarea', nativeType: null };
    if (el.matches('[role="listbox"]') && !el.matches('[role="combobox"]')) return { type: 'listbox', nativeType: null };
    if (el.matches('[role="combobox"],[aria-haspopup="listbox"],[aria-haspopup="tree"]') || first.kind === 'combobox') {
      return { type: 'combobox', nativeType: null };
    }
    if (el.matches('input')) {
      const domType = (el.type || 'text').toLowerCase();
      if (['search','text'].includes(domType) && (llmType === 'combobox' || llmType === 'listbox')) return {type:'combobox',nativeType:null}
      if (domType === 'search') return {type:'text',nativeType:null}
      if (domType === 'text' && (llmType === 'email' || llmType === 'tel')) {
        return { type: llmType, nativeType: 'text' };
      }
      if (['text', 'email', 'tel', 'url', 'number', 'date', 'month', 'week', 'time', 'datetime-local', 'search', 'radio', 'checkbox', 'file', 'range', 'color'].includes(domType)) {
        return { type: domType, nativeType: null };
      }
      return { type: 'text', nativeType: null };
    }
    if (el.matches('[role="radio"]')) return { type: 'radio', nativeType: null };
    if (el.matches('[role="checkbox"]')) return { type: 'checkbox', nativeType: null };
    return { type: llmType || 'text', nativeType: null };
  }

  // Convert V2 LLM result + probed options into strict ScanPayload & bind V2 targets for Desktop & Autofill.
  function bindV2Result(reply, probedResults, extraWarnings = []) {
    const state = globalThis.applyMateV2State;
    const urlObj = new URL(location.href);
    const kuaishouRoute = urlObj.hostname === 'zhaopin.kuaishou.cn'
      ? (urlObj.hash.match(/^#\/official\/[a-z-]+\/job-apply\/\d+(?=[?#]|$)/i)?.[0] || '')
      : '';
    const publicUrl = `${urlObj.origin}${urlObj.pathname}${kuaishouRoute}`;
    const warnings = [...new Set((extraWarnings || []).map(w => cleanBridgeText(w, 480)).filter(Boolean))].slice(0, 40);
    const fields = [];
    const targets = new Map();
    const sectionMap = new Map();
    const fieldCatalog = [];
    const sectionOrder = [];

    function ensureSection(title) {
      const key = cleanBridgeText(title, 120) || '其他字段';
      if (!sectionMap.has(key)) {
        const sObj = {
          section_id: `section_${sectionOrder.length + 1}`,
          parent_id: null,
          original_title: key,
          section_type: 'other',
          section_types: [],
          evidence: ['layout'],
          confidence: 'high',
          state: 'visible',
          locator: { steps: [{ kind: 'element', selector: 'html:nth-of-type(1) > body:nth-of-type(1)' }] },
          instances: [],
          actions: [],
        };
        sectionMap.set(key, sObj);
        sectionOrder.push(sObj);
      }
      return sectionMap.get(key);
    }

    for (const s of reply.sections || []) {
      const sObj = ensureSection(s.title);
      if (s.status === 'empty') sObj.state = 'empty';
      else if (s.status === 'collapsed') sObj.state = 'collapsed';
      const expEntry = s.expand_node_id ? state?.nodeMap.get(s.expand_node_id) : null;
      if (expEntry?.locator) sObj.locator = expEntry.anchorLocator || expEntry.locator;
    }

    globalThis.applyMateRelease?.();
    const edited = new WeakSet();
    globalThis.applyMateEdits = edited;
    const abort = new AbortController();
    globalThis.applyMateRelease = () => { abort.abort(); delete globalThis.applyMateUndo; delete globalThis.applyMateAudit; };


    for (const f of reply.fields || []) {
      if (fields.length >= 300) { if (warnings.length < 40) warnings.push('已达 300 个字段上限，更多内容请分栏目处理。'); break; }
      const entries = (f.control_node_ids || []).map(id => state?.nodeMap.get(id)).filter(e => e?.el?.isConnected);
      if (!entries.length) continue;
      if (globalThis.applyMatePolicy?.field(f) || entries.some(e=>globalThis.applyMatePolicy?.context(e.el).blocked)) continue
      const cleanLabel = cleanBridgeText(f.label, 300);
      if (!cleanLabel) continue;
      const first = entries[0];
      const { type: resolvedType, nativeType } = resolveFieldTypes(f.field_type, first, entries);
      const fieldKey = `field_${String(fields.length + 1).padStart(3, '0')}`;
      const probed = probedResults?.[f.field_id] || null;
      const isChoice = resolvedType === 'radio' || resolvedType === 'checkbox';
      let options = [];
      let catalogOptions = [];
      let optionStatus = null;

      let activeEntries = entries;
      if (isChoice) {
        const keptEntries = [];
        const seenChoice = new Set();
        for (const [idx, e] of entries.entries()) {
          const isSwitch = e.el.matches('[role="switch"]');
          const lblEl = e.el.labels?.[0] || e.el.closest('label') || e.anchorEl;
          const valFallback = e.el.matches('input[type="radio"],input[type="checkbox"]') && e.el.value && e.el.value !== 'on' ? e.el.value : '';
          const domTxt = isSwitch ? null : cleanBridgeText(lblEl?.textContent || e.el.getAttribute('aria-label') || valFallback, 200);
          const rawLbl = domTxt || (f.options && f.options[idx]) || (entries.length === 1 ? cleanLabel : `选项${idx + 1}`);
          const optLbl = cleanBridgeText(rawLbl, 200) || (entries.length === 1 ? cleanLabel : `选项${idx + 1}`);
          if (seenChoice.has(optLbl)) continue;
          seenChoice.add(optLbl);
          options.push({ label: optLbl, locator: e.locator });
          keptEntries.push(e);
        }
        activeEntries = keptEntries;
        catalogOptions = options.map(o => o.label);
      } else if (first.datalist && first.el.list) {
        const all = [...first.el.list.options].filter(o => !o.disabled && o.value)
        catalogOptions = [...new Set(all.map(o => cleanBridgeText(o.value)).filter(Boolean))].slice(0,MAX_OPTIONS)
        options = catalogOptions.map(label => ({label}))
        optionStatus = all.length === options.length ? '已读取全部选项' : '仅部分可选'
      } else if (resolvedType === 'select') {
        // The LLM only sees a preview. Enumerate from the live control, never from its summary.
        const labels = [...first.el.options].filter(o => !o.matches(':disabled,[hidden],[aria-hidden=true]') && o.value !== '')
          .map(o => cleanBridgeText(o.getAttribute('label') || o.getAttribute('aria-label') || o.textContent)).filter(Boolean);
        catalogOptions = [...new Set(labels)].slice(0, MAX_OPTIONS);
        options = catalogOptions.map(label => ({ label }));
        optionStatus = labels.length === options.length ? '已读取全部选项' : '含重复、隐藏或超限项，请核对';
      } else if (probed || f.options?.length) {
        optionStatus = probed?.status || '仅预览，填写前复核';
        // Only export observed candidates. A model preview is not evidence of selection.
        catalogOptions = [...new Set((probed?.options || []).map(s => cleanBridgeText(s)).filter(Boolean))].slice(0, MAX_OPTIONS);
        options = catalogOptions.map(label => ({ label }));
      }
      let collection = resolvedType === 'select' || first.datalist ? (optionStatus === '已读取全部选项' ? 'complete' : 'partial') :
        isChoice ? 'complete' : probed?.stop ? 'blocked' : probed?.collection ||
        (probed?.complete ? 'complete' : catalogOptions.length ? 'partial' : 'unknown');

      if (resolvedType === 'listbox' && !options.length) {
        const labels = [...first.el.querySelectorAll('[role=option],[role=treeitem]')]
          .filter(n => !n.matches('[aria-disabled=true],[hidden]'))
          .map(n => cleanOption(n.getAttribute('aria-label') || n.textContent)).filter(Boolean);
        catalogOptions = [...new Set(labels)].slice(0, MAX_OPTIONS);
        options = catalogOptions.map(label => ({ label }));
        if (options.length) { collection = 'partial'; optionStatus = '已读取可见选项'; }
      }
      const cleanSection = cleanBridgeText(f.section_title, 120);
      const groupLabel = cleanSection
        ? (f.entry_index > 1 ? `${cleanSection} ${f.entry_index}` : cleanSection)
        : null;
      const accept = resolvedType === 'file'
        ? (first.el.getAttribute('accept') || '').split(',').map(s => s.trim()).filter(tok => ACCEPT_TOKEN_RE.test(tok)).slice(0, 50)
        : undefined;
      const triggerLocator = resolvedType === 'file' && first.anchorLocator ? first.anchorLocator : undefined;
      const placeholder = cleanBridgeText(first.el.getAttribute('placeholder') || first.el.getAttribute('aria-placeholder'), 300);
      const nameAttr = cleanBridgeText(first.el.getAttribute('name'), 300);
      const idAttr = cleanBridgeText(first.el.getAttribute('id'), 300);
      const hasSemantic = !!(f.semantic_key && f.semantic_key !== 'unknown' && cleanBridgeText(f.semantic_label, 120));

      const fieldObj = {
        field_key: fieldKey,
        label: cleanLabel,
        type: resolvedType,
        required: !!f.required,
        placeholder,
        name: nameAttr,
        id: idAttr,
        options,
        multiple: !!(first.isMulti || first.el.multiple || first.el.matches('[aria-multiselectable=true]') || probed?.multiple || resolvedType === 'checkbox'),
        collection_status: collection,
        entry_index: Math.min(300, Math.max(1, f.entry_index || 1)),
        format_hint: cleanBridgeText(f.format_hint || placeholder),
        group: groupLabel,
        label_source: 'visual_label',
        confidence: 0.92,
        locator: first.locator,
        ...(nativeType ? { native_type: nativeType } : {}),
        ...(triggerLocator ? { trigger_locator: triggerLocator } : {}),
        ...(accept !== undefined ? { accept } : {}),
        ...(hasSemantic ? {
          semantic_key: f.semantic_key.slice(0, 80),
          semantic_label: cleanBridgeText(f.semantic_label, 120),
          semantic_confidence: 0.92,
          semantic_source: 'ai',
        } : {}),
      };
      fields.push(fieldObj);

      const liveEls = activeEntries.map(e => e.el);
      for (const el of liveEls) {
        const mark = ev => { if (ev.isTrusted && globalThis.applyMateOwnWrite !== el) edited.add(el); };
        for (const evName of ['input', 'change']) el.addEventListener(evName, mark, { capture: true, signal: abort.signal });
      }
      targets.set(fieldKey, {
        field: fieldObj,
        elements: liveEls,
        visualElements: activeEntries.map(e => e.anchorEl || e.el),
        edited,
        reviewOnly: false,
      });

      const sec = ensureSection(cleanSection);
      sec.state = 'visible';
      let inst = sec.instances.find(it => it.index === (f.entry_index || 1));
      if (!inst) {
        inst = { instance_id: `${sec.section_id}_${f.entry_index || 1}`, index: f.entry_index || 1, field_keys: [] };
        sec.instances.push(inst);
      }
      inst.field_keys.push(fieldKey);

      fieldCatalog.push({
        component: first.isMulti ? 'multi_select' : first.isCascader ? 'cascader' : f.field_type,
        placeholder: fieldObj.placeholder,
        field_id: fieldKey,
        field_label: fieldObj.label,
        field_type: fieldObj.type,
        native_type: nativeType || fieldObj.type,
        required: fieldObj.required,
        label_source: 'visual_label',
        confidence: 0.92,
        group: groupLabel,
        section_id: sec.section_id,
        section_instance_index: f.entry_index || 1,
        instance_id: inst.instance_id,
        visibility: 'visible',
        enabled: true,
        option_count: catalogOptions.length,
        ...(optionStatus ? { option_status: optionStatus } : {}),
        options: catalogOptions,
        accept: accept || [],
        compound: isChoice ? { kind: resolvedType, role: 'choice_group' } : resolvedType === 'file' ? { kind: 'attachment', role: 'upload' } : null,
        locator: triggerLocator || first.locator,
        semantic_key: fieldObj.semantic_key || null,
        semantic_label: fieldObj.semantic_label || null,
        semantic_confidence: fieldObj.semantic_confidence || 0,
        semantic_source: fieldObj.semantic_source || 'unresolved',
        format_hint: cleanBridgeText(f.format_hint, 120),
      });
    }

    const required = fields.filter(f => f.required).length;
    const result = {
      page: {
        url: publicUrl,
        domain: urlObj.hostname,
        title: cleanBridgeText(document.title, 300) || '',
        company: cleanBridgeText(reply.company, 300),
        job_title: cleanBridgeText(reply.job_title, 300),
      },
      fields,
      summary: {
        total: fields.length,
        required,
        optional: fields.length - required,
        unidentified: fields.filter(f => !f.label).length,
      },
      warnings,
    };

    const pageMap = {
      version: 2,
      mode: 'v2_ai',
      sections: sectionOrder,
      unassigned_field_keys: [],
      field_catalog: fieldCatalog,
      components: fields.map(f => ({ field_key: f.field_key, kind: f.type })),
    };

    // Bind targets and inspect hook for side-panel locate AND fill.js autofill compatibility.
    const boundUrl = location.href;
    delete globalThis.applyMateAudit;
    globalThis.applyMateAIBoundUrl = null;
    globalThis.applyMateAIMap = null;
    globalThis.applyMateAIFields = null;
    globalThis.applyMateAISeq = 0;
    globalThis.applyMateInspect = () => ({ result });
    globalThis.applyMateTargets = (partial = false) => {
      if (location.href !== boundUrl) return null;
      const active = new Map();
      for (const [key, item] of targets) {
        if (item.elements.every(el => el?.isConnected)) active.set(key, item);
      }
      if (!partial && active.size !== targets.size) return null;
      return active;
    };
    globalThis.applyMateLocateReadOnlySection = id => {
      const sec = sectionOrder.find(s => s.section_id === id);
      const firstKey = sec?.instances?.[0]?.field_keys?.[0];
      const t = firstKey ? targets.get(firstKey) : null;
      const el = t?.visualElements?.[0] || t?.elements?.[0];
      if (!el?.isConnected) return false;
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      el.animate([{ outline: '3px solid #7655dd', outlineOffset: '3px' }, { outline: '3px solid transparent' }], 1800);
      return true;
    };

    return { result, pageMap };
  }

  // Execute AI-planned clicks inside a distilled calendar overlay (universal fallback for unconventional date pickers).
  async function runCalendarAIStep(fieldKey, targetDate, steps) {
    const ov = globalThis.applyMateOverlay;
    const t = globalThis.applyMateTargets?.(true)?.get(fieldKey);
    const rawEl = t?.elements?.[0];
    if (!ov || !rawEl?.isConnected || t.edited.has(rawEl)) return { status: 'failed' };
    const el = rawEl.matches('input') ? rawEl : rawEl.querySelector('input:not([type="hidden"])') || rawEl;
    if (globalThis.applyMatePolicy?.rangeOf?.(el) || globalThis.applyMatePolicy?.field(t.field) ||
        globalThis.applyMatePolicy?.context(el).blocked) return {status:'failed'};
    const diff = ov.captureOverlayDiff(el);
    try {
      let menus = diff.findAnyOpen(true);
      if (!menus.length) {
        el.focus?.({ preventScroll: true });
        ov.fireRealClick(el);
        for (let w = 0; w < 10 && !menus.length; w++) {
          await sleep(60);
          menus = diff.findAnyOpen(true);
        }
      }
      if (menus.length!==1) return {status:'no_overlay'};
      const cal = ov.distillCalendar(menus[0])
      const want = globalThis.applyMateVerify.parse(targetDate)
      const node = cal.nodeMap.get(steps?.[0]?.node_id)
      if (!want || !node?.isConnected || t.edited.has(rawEl) || !ov.interactive(node) ||
          globalThis.applyMateTask?.live?.()===false || cal.todayBtns.includes(node) ||
          cal.presentBtns.includes(node) || cal.confirmBtns.includes(node)) return {status:'failed'}
      // A popup node ID is local to the current render. Never play an old sequence after a navigation.
      for (const p of cal.panels) {
        if (p.dayCells.some(d=>d.el===node) && (!want.day ||
            globalThis.applyMateVerify.calendarStep(cal.panels,want)?.el!==node)) return {status:'failed'}
        if (p.yearCells.some(y=>y.el===node && y.year!==want.year) ||
            p.monthCells.some(m=>m.el===node && (m.month!==want.month || (p.year && p.year!==want.year))))
          return {status:'failed'}
      }
      ov.fireRealClick(node)
      await sleep(200)
      const curVal = el.matches('input') ? el.value : el.textContent || '';
      const verify = globalThis.applyMateVerify;
      if (verify.dateMatches(curVal, verify.parse(targetDate), verify.precision(el, t.field))) {
        return { status: 'filled' };
      }
      const nextMenus = diff.findAnyOpen(true);
      if (nextMenus.length!==1) return { status: 'failed' };
      const nextCal = ov.distillCalendar(nextMenus[0]);
      return { status: 'continue', outline: nextCal.outline, node_ids: nextCal.nodeIds };
    } finally {
      diff.stop();
    }
  }

  globalThis.applyMateV2Runner = {
    executeExpansions,
    executeMultiExpansions,
    probeDropdowns,
    bindV2Result,
    bindAIFillPlan,
    injectFile,
    runCalendarAIStep,
  };
})();

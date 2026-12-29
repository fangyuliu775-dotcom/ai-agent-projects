// Universal Atomic Browser Tool Layer for the ReAct Widget Agent.
// Zero framework CSS class assumptions — exposes ONLY observe, click, type, scroll, press_key, close!
;(() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const DANGEROUS_TEXT_RE = /^(?:提交|确认提交|投递|提交申请|删除|清空表单|退出登录|注销|同意并继续|submit|delete|logout)$/i;
  const NOISE_OPT_RE = /^(?:请选择|请搜索|加载中|暂无数据|无数据|无匹配数据|没有数据|loading|no data|no results|empty)[….\s]*$/i;

  function cleanText(s, max = 100) {
    return String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);
  }

  function isSafeNode(el) {
    const ov = globalThis.applyMateOverlay;
    if (!el || !el.isConnected || (ov && !ov.interactive(el))) return false;
    if (el.matches('button[type="submit"],a[href]:not([href^="#"]):not([href^="javascript:"])')) return false;
    const txt = cleanText(el.textContent || el.getAttribute('aria-label') || '', 40);
    if (globalThis.applyMatePolicy?.sensitive(txt)) return false
    if (DANGEROUS_TEXT_RE.test(txt)) return false;
    return true;
  }

  function readControlValue(el) {
    if (!el || !el.isConnected) return '';
    if (el.matches('input,textarea')) return cleanText(el.value, 160);
    const inp = el.querySelector('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])');
    const selectedBadges = [...el.querySelectorAll('[class*="selected" i],[class*="value" i],[class*="selection-item" i],[class*="tag" i]')].filter((n) => {
      const ov = globalThis.applyMateOverlay;
      return (!ov || ov.visible(n)) && !n.querySelector('input') && !n.matches('[class*="placeholder" i]');
    });
    const badgeTxt = selectedBadges.map((n) => cleanText(n.textContent.replace(/[×✕✖]\s*$/, ''), 60)).filter(Boolean);
    if (badgeTxt.length) {
      const uniq = [...new Set(badgeTxt)];
      const joined = uniq.join(', ');
      if (!/^(?:请选择|请搜索|select\b|choose\b)/i.test(joined)) return joined.slice(0, 160);
    }
    if (inp && cleanText(inp.value, 160)) return cleanText(inp.value, 160);
    const raw = cleanText(el.textContent, 160);
    return /^(?:请选择|请搜索|select\b|choose\b)/i.test(raw) ? '' : raw;
  }

  // Distill target control's own clickable triggers & inner inputs as [c1..cN]
  function distillControl(el) {
    const ov = globalThis.applyMateOverlay;
    const nodeMap = new Map();
    const outline = [];
    let seq = 0;
    const reg = (node, desc) => {
      if (!node || seq >= 18 || [...nodeMap.values()].includes(node)) return null;
      const id = 'c' + (++seq);
      nodeMap.set(id, node);
      outline.push(`[${id}] ${desc}`);
      return id;
    };

    const elTxt = cleanText(el.getAttribute('placeholder') || el.getAttribute('aria-label'), 50);
    reg(el, `${el.localName}(control) "${elTxt}"`);

    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT);
    let n, seen = 0;
    while ((n = walker.nextNode()) && seen < 120 && seq < 14) {
      seen++;
      if (!isSafeNode(n)) continue;
      if (n.matches('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])')) {
        const ph = cleanText(n.getAttribute('placeholder') || '', 40);
        const ro = n.readOnly ? ' readonly' : '';
        reg(n, `input(${n.type || 'text'}${ro}) placeholder="${ph}"`);
        continue;
      }
      const st = n.ownerDocument.defaultView.getComputedStyle(n);
      const r = n.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) continue;
      const isTrigger = n.matches('button,[role="button"],[role="combobox"],svg') ||
        (st.cursor === 'pointer' && n.childElementCount <= 2 && r.height <= 64);
      if (isTrigger) {
        const t = cleanText(n.getAttribute('aria-label') || n.getAttribute('title'), 40);
        reg(n, `trigger "${t || '内部按钮/箭头'}"`);
      }
    }

    // Also inspect field-scoped sibling "至今" checkbox/button (never crossing into other form fields!)
    let scope = el.closest('.ant-form-item,.el-form-item,.arco-form-item,.semi-form-field,[data-field],.field,.form-item');
    if (!scope) {
      let cur = el.parentElement;
      for (let d = 0; cur && cur !== document.body && d < 3; d++, cur = cur.parentElement) {
        if (cur.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio])').length > 2) break;
        scope = cur;
      }
    }
    if (scope) {
      for (const ctrl of scope.querySelectorAll('label,input[type="checkbox"],[role="checkbox"],button[type="button"]')) {
        if (el.contains(ctrl) || !isSafeNode(ctrl)) continue;
        const txt = cleanText(ctrl.textContent || ctrl.getAttribute('aria-label') || '', 24);
        if (/^(?:至今|现在|在读|在职|目前|present|now|current)$/i.test(txt)) {
          const chk = ctrl.matches('input[type="checkbox"]') ? ctrl : ctrl.querySelector('input[type="checkbox"]');
          const state = chk?.checked || ctrl.getAttribute('aria-checked') === 'true' ? ' [已勾]' : '';
          reg(ctrl, `present-control "${txt}"${state}`);
        }
      }
    }
    return { outline, nodeIds: [...nodeMap.keys()], nodeMap };
  }

  // Universal zero-class-name overlay distiller for ANY popup (virtualized Moka dropdowns, trees, cascaders, calendars!)
  function distillOverlay(overlayEl) {
    const ov = globalThis.applyMateOverlay;
    if (!overlayEl || !overlayEl.isConnected || (ov && !ov.visible(overlayEl))) {
      return { outline: [], nodeIds: [], nodeMap: new Map(), rawOptions: [] };
    }
    const nodeMap = new Map();
    const outline = [];
    const rawOptions = [];
    const registeredEls = new Set();
    let seq = 0;
    const reg = (el, line) => {
      if (!el || seq >= 150 || registeredEls.has(el)) return null;
      const id = 'p' + (++seq);
      registeredEls.add(el);
      nodeMap.set(id, el);
      outline.push(`  [${id}] ${line}`);
      return id;
    };

    // 1. Detect calendar structure first if overlay looks like a calendar
    const txtAll = overlayEl.textContent || '';
    const isCalLike = /(?:19|20)\d{2}/.test(txtAll) &&
      (/[1-9]月|[一二三四五六七八九十]+月|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|28/i.test(txtAll) ||
       /(?:19|20)\d{2}.*(?:19|20)\d{2}/.test(txtAll));
    if (isCalLike && ov?.distillCalendar) {
      const cal = ov.distillCalendar(overlayEl);
      if (cal.outline.length && cal.nodeIds.length) {
        return { outline: cal.outline, nodeIds: cal.nodeIds, nodeMap: cal.nodeMap, rawOptions: [] };
      }
    }

    // 2. Any visible search / filter input inside overlay
    for (const inp of overlayEl.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])')) {
      if (!isSafeNode(inp) || inp.readOnly) continue;
      const ph = cleanText(inp.getAttribute('placeholder') || '', 40);
      reg(inp, `input(search) placeholder="${ph}"`);
    }

    // 3. Any scrollable list container inside overlay (so AI can call scroll tool!)
    const scroller = ov ? ov.findScroller(overlayEl) : null;
    if (scroller && scroller.scrollHeight > scroller.clientHeight + 4) {
      const pct = Math.min(100, Math.round(((scroller.scrollTop + scroller.clientHeight) / scroller.scrollHeight) * 100));
      reg(scroller, `scroller scroll=${pct}%`);
    }

    // 4. Universal option / item / treeitem / virtualized-row / button collector!
    //    First try ov.extractOptions(), then fall back to scanning ALL leaf/near-leaf clickable items
    //    (covers Moka virtual lists where each row is individually wrapped in a positioned <div> or <button>!)
    let items = ov ? ov.extractOptions(overlayEl).options : [];
    if (!items.length) {
      const found = [];
      const walker = document.createTreeWalker(overlayEl, NodeFilter.SHOW_ELEMENT);
      let n, count = 0;
      while ((n = walker.nextNode()) && count < 1500 && found.length < 130) {
        count++;
        if (!isSafeNode(n)) continue;
        if (n.matches('input,textarea,select,svg,path,img,hr,br,ul,ol,table,thead,tbody,tr')) continue;
        if (n.querySelector('input:not([type="checkbox"]),textarea,select,ul,ol,table')) continue;
        const r = n.getBoundingClientRect();
        if (r.width < 18 || r.height < 14 || r.height > 96) continue;
        const txt = cleanText(n.getAttribute('aria-label') || n.textContent, 100);
        if (!txt || NOISE_OPT_RE.test(txt) || globalThis.applyMatePolicy?.sensitive(txt)) continue;
        // Prefer leaf or compact row elements (avoid giant wrapper containers)
        const hasInteractiveChild = [...n.children].some((c) => {
          const ct = cleanText(c.textContent, 100);
          return ct === txt && c.getBoundingClientRect().height >= 14 && c.matches('button,[role="option"],[role="treeitem"],[role="menuitem"],li,a');
        });
        if (hasInteractiveChild) continue;
        const st = n.ownerDocument.defaultView.getComputedStyle(n);
        const clickable = n.matches('[role="option"],[role="treeitem"],[role="menuitem"],li,button,[role="button"],a:not([href^="http"])') ||
          st.cursor === 'pointer' || n.childElementCount <= 2;
        if (clickable) found.push(n);
      }
      // Deduplicate nested elements: keep innermost when text is identical, outermost when parent wraps label+sub-badge
      items = found.filter((el) => !found.some((other) => other !== el && other.contains(el) && cleanText(other.textContent, 100) === cleanText(el.textContent, 100)));
      items = items.filter((el) => !items.some((other) => other !== el && el.contains(other)));
    }

    for (const item of items.slice(0, 120)) {
      if (!isSafeNode(item)) continue;
      const txt = cleanText(item.getAttribute('aria-label') || item.textContent, 100);
      if (!txt || NOISE_OPT_RE.test(txt) || globalThis.applyMatePolicy?.sensitive(txt)) continue;
      const isBranch = item.matches('[aria-expanded="false"],[aria-haspopup="menu"],[class*="expand" i]') ||
        !!item.querySelector('[class*="expand" i],[class*="arrow" i],[class*="postfix" i]');
      const isSel = item.matches('[aria-selected="true"],.is-selected,[class*="selected" i]');
      const tag = isBranch ? 'branch' : 'option';
      const mark = isSel ? ' [已选]' : '';
      reg(item, `${tag} "${txt}"${mark}`);
      if (!rawOptions.includes(txt)) rawOptions.push(txt);
    }

    return { outline, nodeIds: [...nodeMap.keys()], nodeMap, rawOptions };
  }

  function reactSafeType(inp, val) {
    globalThis.applyMateOwnWrite = inp;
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
      inp.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    } finally {
      delete globalThis.applyMateOwnWrite;
    }
  }

  // Persistent per-widget active diff session (kept across ReAct rounds while operating one widget!)
  const activeSessions = new Map();

  function getOverlayFor(el, session) {
    const ov = globalThis.applyMateOverlay;
    if (!ov) return null;
    if (session?.diff) {
      const fresh = session.diff.findNew();
      if (fresh.length === 1) return fresh[0];
      if (fresh.length > 1) return null;
      const ids = (el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || '').split(/\s+/);
      const owned = ids.filter(Boolean).map(id => el.getRootNode().getElementById?.(id)).filter(n => n && ov.visible(n));
      if (owned.length === 1) return owned[0];
    }
    return null;
  }

  function resolveWidgetEl(fieldKey, nodeId) {
    const state = globalThis.applyMateV2State;
    if (nodeId && state?.nodeMap.get(nodeId)?.el?.isConnected) return state.nodeMap.get(nodeId).el;
    const t = globalThis.applyMateTargets?.(true)?.get(fieldKey);
    return t?.elements?.[0]?.isConnected ? t.elements[0] : null;
  }

  async function observeWidget(fieldKey, nodeId = null, autoClickOnce = false) {
    const ov = globalThis.applyMateOverlay;
    const el = resolveWidgetEl(fieldKey, nodeId);
    if (!nodeId && globalThis.applyMateTargets?.(true)?.get(fieldKey)?.edited.has(el)) return { ok: false, error: 'edited' };
    if (el && globalThis.applyMatePolicy?.context(el).blocked) return {ok:false,error:'manual'}
    if (!el || !ov) return { ok: false, error: 'missing_element' };
    el.scrollIntoView?.({ block: 'center', inline: 'nearest' });

    let session = activeSessions.get(fieldKey);
    if (!session || session.el !== el) {
      session?.diff?.stop();
      session = { el, diff: ov.captureOverlayDiff(el), typedInputs: new Set() };
      activeSessions.set(fieldKey, session);
    }

    let overlayEl = getOverlayFor(el, session);
    if (!overlayEl && autoClickOnce) {
      el.focus?.({ preventScroll: true });
      ov.fireRealClick(el);
      for (let w = 0; w < 6 && !overlayEl; w++) {
        await sleep(60);
        overlayEl = getOverlayFor(el, session);
      }
      // If clicking outer wrapper didn't open it, try inner input or trigger once!
      if (!overlayEl) {
        const ctrl = distillControl(el);
        for (const [id, node] of ctrl.nodeMap) {
          if (id === 'c1' || !isSafeNode(node)) continue;
          node.focus?.({ preventScroll: true });
          ov.fireRealClick(node);
          await sleep(160);
          overlayEl = getOverlayFor(el, session);
          if (overlayEl) break;
        }
      }
    }

    const ctrl = distillControl(el);
    const over = overlayEl ? distillOverlay(overlayEl) : { outline: [], nodeIds: [], nodeMap: new Map(), rawOptions: [] };
    session.lastCtrlMap = ctrl.nodeMap;
    session.lastOverlayMap = over.nodeMap;
    session.lastOverlayEl = overlayEl;
    return {
      ok: true,
      current_value: '',
      control_outline: ctrl.outline,
      overlay_outline: over.outline,
      node_ids: [...ctrl.nodeIds, ...over.nodeIds],
      raw_options: over.rawOptions,
    };
  }

  async function execWidgetActions(fieldKey, nodeId, actions) {
    const ov = globalThis.applyMateOverlay;
    const el = resolveWidgetEl(fieldKey, nodeId);
    let session = activeSessions.get(fieldKey);
    if (!nodeId && globalThis.applyMateTargets?.(true)?.get(fieldKey)?.edited.has(el)) return { ok: false, error: 'edited' };
    if (el && globalThis.applyMatePolicy?.context(el).blocked) return {ok:false,error:'manual'}
    if (!el || !ov) return { ok: false, summary: '控件已失效' };
    if (!session || session.el !== el) {
      await observeWidget(fieldKey, nodeId, false);
      session = activeSessions.get(fieldKey);
    }

    const lookup = (nid) => {
      if (!nid) return null;
      if (nid.startsWith('c')) {
        let node = session.lastCtrlMap?.get(nid);
        if (!node?.isConnected) {
          const fresh = distillControl(el);
          session.lastCtrlMap = fresh.nodeMap;
          node = fresh.nodeMap.get(nid);
        }
        return node;
      }
      let node = session.lastOverlayMap?.get(nid);
      if (!node?.isConnected) {
        const overlayEl = (session.lastOverlayEl?.isConnected && ov.visible(session.lastOverlayEl))
          ? session.lastOverlayEl
          : getOverlayFor(el, session);
        if (overlayEl) {
          const fresh = distillOverlay(overlayEl);
          session.lastOverlayMap = fresh.nodeMap;
          session.lastOverlayEl = overlayEl;
          node = fresh.nodeMap.get(nid);
        }
      }
      return node;
    };

    const logs = [];
    for (const act of (actions || [])) {
      if (globalThis.applyMateTask?.live?.() === false || !el.isConnected ||
          globalThis.applyMateTargets?.(true)?.get(fieldKey)?.edited.has(el)) break;
      if (nodeId && act.tool === 'press_key' && act.text !== 'Escape') continue;
      if (act.tool === 'done' || act.tool === 'give_up') {
        logs.push(act.tool);
        break;
      }
      if (act.tool === 'press_key') {
        const target = document.activeElement && el.contains(document.activeElement) ? document.activeElement : el;
        target.dispatchEvent(new KeyboardEvent('keydown', { key: act.text || 'Enter', bubbles: true, cancelable: true }));
        target.dispatchEvent(new KeyboardEvent('keyup', { key: act.text || 'Enter', bubbles: true, cancelable: true }));
        logs.push(`press ${act.text}`);
        await sleep(120);
        continue;
      }
      const node = lookup(act.node_id);
      if (!node || !isSafeNode(node)) {
        logs.push(`${act.tool} ${act.node_id}: missing/blocked`);
        continue;
      }
      if (nodeId && act.tool === 'click' && (act.node_id.startsWith('p') ||
          node.matches('input[type=checkbox],input[type=radio],[role=option],[role=treeitem]'))) continue;
      if (act.tool === 'click') {
        const cnt = Math.max(1, Math.min(20, Number(act.times) || 1));
        for (let i = 0; i < cnt; i++) {
          let liveNode = lookup(act.node_id);
          if (!liveNode || !isSafeNode(liveNode)) break;
          if (!liveNode.matches('button,[role="button"],a,input')) {
            const inner = [...liveNode.querySelectorAll('button,[role="button"],a:not([href^="http"])')].filter(isSafeNode);
            if (inner.length === 1) liveNode = inner[0];
          }
          ov.fireRealClick(liveNode);
          await sleep(75);
        }
        logs.push(`click ${act.node_id}x${cnt}`);
        await sleep(160);
      } else if (act.tool === 'type') {
        if (node.matches('input,textarea')) {
          if (nodeId && (node.type !== 'search' && !node.matches('[role=combobox],[aria-autocomplete]') || node.value && !session.typedInputs.has(node))) continue;
          reactSafeType(node, act.text || '');
          session.typedInputs.add(node);
          logs.push(`type ${act.node_id}`);
          await sleep(420);
        }
      } else if (act.tool === 'scroll') {
        const delta = Math.max(60, Math.floor(node.clientHeight * 0.85));
        node.scrollTop += act.direction === 'up' ? -delta : delta;
        node.dispatchEvent(new Event('scroll', { bubbles: true }));
        logs.push(`scroll ${act.node_id} ${act.direction || 'down'}`);
        await sleep(180);
      }
    }

    const after = await observeWidget(fieldKey, nodeId, false);
    return {
      ...after,
      action_log: `${logs.join(', ')} -> val="${after.current_value}" overlay=${after.overlay_outline.length}行`,
    };
  }

  async function closeWidget(fieldKey, clearTyped = false) {
    const session = activeSessions.get(fieldKey);
    if (!session) return true;
    try {
      if (clearTyped) {
        for (const inp of session.typedInputs) {
          if (inp?.isConnected) reactSafeType(inp, '');
        }
        await sleep(60);
      }
      const overlayEl = getOverlayFor(session.el, session);
      if (overlayEl) {
        session.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await sleep(80);
        if (getOverlayFor(session.el, session) && document.body) {
          document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
          document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
          document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
          await sleep(80);
        }
      }
    } finally {
      session.diff?.stop();
      activeSessions.delete(fieldKey);
    }
    return true;
  }

  globalThis.applyMateAgentTools = {
    readControlValue,
    distillControl,
    distillOverlay,
    observeWidget,
    execWidgetActions,
    closeWidget,
  };
})();

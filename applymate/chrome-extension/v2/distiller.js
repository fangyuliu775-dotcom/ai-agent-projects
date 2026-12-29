// V2 AI-Native DOM Distiller ("网页脱水机")
// Completely decoupled from V1 rules: zero site-specific or UI-library hardcoding.
// Strips bloat, scripts, styles, SVGs, nav/footer, and ALL user-filled answers / sensitive data.
// Produces a compact, human- & LLM-readable indented outline with temporary node IDs [e1], [e2]...
;(() => {
  const SKIP_TAGS = new Set([
    'script', 'style', 'noscript', 'template', 'link', 'meta', 'head',
    'iframe', 'frame', 'object', 'embed', 'canvas', 'audio', 'video', 'source', 'track', 'map', 'area',
  ]);
  const EXCLUDED_LANDMARK = 'nav,footer,aside,[role="navigation"],[role="contentinfo"],[role="banner"],[role="toolbar"],[role="menubar"],[role="complementary"],[data-ad]';
  const PRIVATE_RE = /(?:\b(?:password|passcode|passwd|otp|totp|hotp|cvv2?|cvc2?|cid|pin|iban|swift|cc\s*(?:name|number|num|exp|csc|type)|(?:verification|security|auth(?:entication)?|sms|mfa|2fa|one\s*time)\s*(?:code|pin|pass(?:code|word)?)|captcha|(?:bank|credit|debit|billing|payment|routing|cardholder|card\s*number|card\s*expiry|account\s*number|transaction\s*amount))\b|提取码|验证码|驗證碼|动态码|校验码|口令|密[码碼]|银行卡|銀行卡|[银銀]行[账帳賬][号户戶]|信用卡|借记卡|[卡账帳賬][号號]|持卡人|付款|支付|账单|安全码)/i;
  const VALUE_CLASS_RE = /(?:^|\b)(?:selected|chosen|current|selection)[-_]?(?:value|item|text|label|answer|name|overflow|tags?)(?:\b|$)/i;
  const LOCAL_PATH_RE = /(?:\bfile:\/{1,3}|\b[A-Z]:[\\/]|\\\\[\w.-]+\\|(?:^|[\s(])\/(?:Users|home|private|tmp|var|Volumes|mnt|media|root|Documents|Desktop)\/)/i;
  const ADD_WORD_RE = /^(?:[+＋]\s*)?(?:(?:立即|去|点击|点此|再|继续)?(?:添加|新增|增加|新建|补充|补录|完善)|add\b|create\b|new\b)|^[+＋]$/i;
  const HEADING_SEL = 'h1,h2,h3,h4,h5,h6,[role="heading"],legend,summary,caption';
  const MAX_LINES = 1800;
  const MAX_NODES = 1200;

  function cleanStr(raw, maxLen = 140) {
    if (typeof raw !== 'string') return '';
    let s = raw.replace(/\s+/g, ' ').trim();
    if (!s || LOCAL_PATH_RE.test(s)) return '';
    s = s.replace(/[\u0000-\u001F\u007F-\u009F\uD800-\uDFFF]/g, '');
    return s.slice(0, maxLen).trim();
  }

  function isPrivate(str) {
    if (!str) return false;
    if (globalThis.applyMatePolicy.sensitive(str)) return true;
    const norm = str.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[^\p{L}\p{N}]+/gu, ' ');
    return PRIVATE_RE.test(norm) || /\b(?:onetime(?:code|password)?|(?:verification|security|sms|auth|mfa|2fa)code|card(?:no|num|number|expiry)|cc(?:num|number|expiry|csc))\b/i.test(norm);
  }

  function parentOf(el) {
    return el.parentElement || el.getRootNode().host || null;
  }

  function selectorFor(el) {
    const segments = [];
    for (let item = el; item; item = item.parentElement) {
      let index = 1;
      for (let sibling = item.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.localName === item.localName && sibling.namespaceURI === item.namespaceURI) index++;
      }
      segments.push(`${CSS.escape(item.localName)}:nth-of-type(${index})`);
    }
    return segments.reverse().join(' > ');
  }

  function distillDocument(includeFillState = false) {
    const policy = globalThis.applyMatePolicy
    const privacy = policy.inspect(document)
    const controls = []
    const visCache = new WeakMap();
    const nodeMap = new Map();
    const elToId = new WeakMap();
    const lines = [];
    let seq = 0;

    // Privacy-safe boolean fill status for Stage 4 AI post-fill verification ONLY (never emits any text value!).
    const SEL_VAL =
      '.ant-select-selection-selected-value,.ant-select-selection-item,.el-select__selected-item,.el-select__tags-text,.semi-select-selection-text,.arco-select-view-value,.t-select__single,.n-base-selection-input__content,[class~="selected"]';
    function stateTag(el, kind) {
      if (!includeFillState) return '';
      try {
        if (kind === 'file') return el.files?.length > 0 ? ' [已填]' : ' [空]';
        if (kind === 'radio' || kind === 'checkbox') {
          const on = el.matches('input') ? el.checked : el.getAttribute('aria-checked') === 'true';
          return on ? ' [已填]' : ' [空]';
        }
        if (kind === 'switch') return el.getAttribute('aria-checked') === 'true' ? ' [已填]' : ' [空]';
        if (kind === 'toggle-btn') return el.getAttribute('aria-pressed') === 'true' ? ' [已填]' : ' [空]';
        if (kind === 'select') return el.value && !/^(?:请选择|select\b|--)/i.test(el.selectedOptions?.[0]?.text?.trim() || '') ? ' [已填]' : ' [空]';
        if (kind === 'combobox' || kind === 'listbox') {
          const disp = el.querySelector(SEL_VAL);
          const dispTxt = disp?.textContent?.trim() || '';
          if (dispTxt && !/^(?:请选择|请搜索|select\b|choose\b)/i.test(dispTxt)) return ' [已填]';
          const inner = el.matches('input') ? el : el.querySelector('input:not([type="hidden"])');
          if (inner?.value?.trim()) return ' [已填]';
          if (el.querySelector('[aria-selected="true"]')) return ' [已填]';
          return ' [空]';
        }
        if (el.isContentEditable) return el.textContent?.trim() ? ' [已填]' : ' [空]';
        if (el.matches('input,textarea')) return el.value?.trim() ? ' [已填]' : ' [空]';
      } catch { /* ignore */ }
      return '';
    }

    function displayed(el) {
      if (visCache.has(el)) return visCache.get(el);
      const view = el.ownerDocument.defaultView;
      const st = view.getComputedStyle(el);
      const anc = parentOf(el);
      const closedDetails = anc?.matches('details:not([open])') && el !== anc.querySelector(':scope > summary');
      const ok = !closedDetails && !el.matches('[hidden],[inert],[aria-hidden="true"]') &&
        st.display !== 'none' && st.contentVisibility !== 'hidden' && Number(st.opacity) !== 0 &&
        (!anc || displayed(anc));
      visCache.set(el, ok);
      return ok;
    }

    function visible(el) {
      if (!el || !el.isConnected || !displayed(el)) return false;
      const st = el.ownerDocument.defaultView.getComputedStyle(el);
      if (st.visibility !== 'visible' || /^inset\(50%\)$/.test(st.clipPath)) return false;
      const clip = st.clip.match(/^rect\(([^)]+)\)$/)?.[1].split(/,\s*/).map(Number.parseFloat);
      if (clip?.length === 4 && (clip[0] >= clip[2] || clip[3] >= clip[1])) return false;
      return [...el.getClientRects()].some(r => r.width > 0 && r.height > 0);
    }

    function disabled(el) {
      for (let a = el; a; a = parentOf(a)) {
        if (a.matches(':disabled,[aria-disabled="true"],[inert]')) return true;
      }
      return false;
    }

    function hasRequiredStar(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.matches('[required],[aria-required="true"],[data-required="true"]')) return true;
      const cls = typeof el.className === 'string' ? el.className : '';
      if (/(?:^|[-_\s])required(?:$|[-_\s])/i.test(cls)) return true;
      const view = el.ownerDocument.defaultView;
      for (const pseudo of ['::before', '::after']) {
        const content = view.getComputedStyle(el, pseudo).content || '';
        if (/[*＊]/.test(content)) return true;
      }
      return false;
    }

    // Generic visual plus icon detection (SVG geometry, CSS ::before/::after, or icon class/attr)
    function isPlusIcon(el) {
      if (!el || el.nodeType !== 1) return false;
      const cls = typeof el.className === 'string' ? el.className : '';
      const di = el.getAttribute('data-icon') || '';
      if (/(?:plus|add)(?:$|[-_\s])/i.test(di) || /\b(?:icon-?plus|icon-?add|anticon-plus|el-icon-(?:circle-)?plus|plus-icon)\b/i.test(cls)) {
        if (!/close|delete|remove|trash|minus|cancel/i.test(cls + ' ' + di)) return true;
      }
      if (el.localName === 'svg') {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0 || r.width > 40 || r.height > 40) return false;
        const tf = (el.getAttribute('transform') || '') + ' ' + el.ownerDocument.defaultView.getComputedStyle(el).transform;
        if (/rotate\(\s*45|matrix\(0\.70/.test(tf)) return false;
        const paths = [...el.querySelectorAll('path,line,rect')];
        if (paths.length === 2) {
          const boxes = paths.map(p => p.getBoundingClientRect()).filter(b => b.width > 0 || b.height > 0);
          if (boxes.length === 2) {
            const horiz = boxes.find(b => b.width > b.height * 2);
            const vert = boxes.find(b => b.height > b.width * 2);
            if (horiz && vert) return true;
          }
        }
        const dAll = paths.map(p => p.getAttribute('d') || '').join(' ');
        if (/[vhVH]/.test(dAll) && /[mM]/.test(dAll) && !/[cCqQaA]/.test(dAll) && paths.length <= 2) {
          const hasH = /[hH]/.test(dAll), hasV = /[vV]/.test(dAll);
          if (hasH && hasV) return true;
        }
      }
      const view = el.ownerDocument.defaultView;
      for (const pseudo of ['::before', '::after']) {
        if (/^["'][+＋]["']$/.test(view.getComputedStyle(el, pseudo).content || '')) return true;
      }
      return false;
    }

    function hasChevronHint(el) {
      if (!el) return false;
      return !!el.querySelector('[class*="arrow" i],[class*="chevron" i],[class*="caret" i],[data-icon*="down" i]');
    }

    function hasCalendarHint(el) {
      if (!el) return false;
      const cls = typeof el.className === 'string' ? el.className : '';
      if (/(?:date|month|time)[-_]?picker|(?:^|[-_\s])calendar(?:$|[-_\s])|(?:^|[-_\s])date(?:$|[-_\s])/i.test(cls) || !!el.querySelector('[class*="calendar" i],[data-icon*="calendar" i]')) return true;
      const innerInp = el.querySelector('input:not([type="hidden"])');
      const ph = (innerInp?.getAttribute('placeholder') || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim();
      if (/(?:yyyy|选择日期|选择年月|开始日期|结束日期|开始时间|结束时间|出生日期|入学时间|毕业时间|入职时间|离职时间|获奖时间)/i.test(ph)) return true;
      return false;
    }

    // Generic hidden native radio/checkbox/file shell lookup (no library class hardcoding)
    function hiddenNativeShell(el) {
      if (!el.matches('input[type="radio"],input[type="checkbox"],input[type="file"]')) return null;
      if (visible(el)) return null;
      const lbl = el.closest('label');
      if (lbl && visible(lbl) && !disabled(lbl) && lbl.querySelectorAll('input:not([type="hidden"]),textarea,select').length === 1) return lbl;
      const id = el.getAttribute('id');
      if (id) {
        const linked = el.getRootNode().querySelector(`label[for="${CSS.escape(id)}"]`);
        if (linked && visible(linked) && !disabled(linked)) return linked;
      }
      const isFile = el.matches('input[type="file"]');
      const maxW = isFile ? 1200 : 420;
      const maxH = isFile ? 420 : 90;
      for (let p = el.parentElement, d = 0; p && d < (isFile ? 4 : 3); p = p.parentElement, d++) {
        if (p.matches('form,section,fieldset,body,main,table,tr')) break;
        if (visible(p) && !disabled(p) && p.querySelectorAll('input:not([type="hidden"]),textarea,select').length === 1) {
          const r = p.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && r.width <= maxW && r.height <= maxH) return p;
        }
      }
      return null;
    }

    function isSelectedValueNode(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.matches('[aria-selected],output,[aria-live],[role="status"]')) return true;
      const cls = typeof el.className === 'string' ? el.className : '';
      const id = el.getAttribute('id') || '';
      return VALUE_CLASS_RE.test(cls + ' ' + id);
    }

    function ariaLabelledText(el) {
      const refs = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
      if (!refs.length) return '';
      const root = el.getRootNode();
      const parts = [];
      for (const id of refs) {
        const refEl = root.getElementById(id);
        if (!refEl || isSelectedValueNode(refEl)) continue;
        const t = safeText(refEl);
        if (t && !isPrivate(t)) parts.push(t);
      }
      return cleanStr(parts.join(' '), 80);
    }

    // Safe structural text extraction (never reads form values or selected-value badges)
    function safeText(el, allowButton = false) {
      if (!el) return '';
      let out = '';
      function walk(n) {
        if (out.length >= 240) return;
        if (n.nodeType === 3) { out += n.data; return; }
        if (n.nodeType !== 1) return;
        if (SKIP_TAGS.has(n.localName) || n.localName === 'svg') return;
        if (n !== el && (n.matches('input,textarea,select,[contenteditable],output,[hidden],[aria-hidden="true"]') ||
            (!allowButton && n.matches('button')) || isSelectedValueNode(n))) return;
        if (n === el && n.matches('input,textarea,select,[contenteditable]')) return;
        if (n.localName === 'br') { out += ' '; return; }
        for (const c of n.childNodes) walk(c);
      }
      walk(el);
      return cleanStr(out, 140);
    }

    function directText(el) {
      let out = '';
      for (const c of el.childNodes) if (c.nodeType === 3) out += c.data;
      return cleanStr(out, 140);
    }

    function register(el, anchorEl, root, scopeSteps, meta) {
      if (elToId.has(el)) return elToId.get(el);
      const info = policy.context(el)
      if (info.blocked || privacy.hidden.has(el)) return null
      if (seq >= MAX_NODES) return null;
      const id = 'e' + (++seq);
      elToId.set(el, id);
      const kind = meta.kind
      if (meta.dateInput || ['select','combobox','listbox','month','date'].includes(kind)) {
        const format = cleanStr(el.getAttribute('placeholder') || el.querySelector('input')?.getAttribute('placeholder'),80)
        const host = el.closest('[data-repeat-row],[data-experience-row]')
        const index = host && host.parentElement ? [...host.parentElement.children].filter(
          n => n.matches('[data-repeat-row],[data-experience-row]')).indexOf(host)+1 : 1
        const date = !!meta.dateInput || ['date','month'].includes(kind) || hasCalendarHint(el) || /日期|生日|年月|^开始时间$|^结束时间$|^毕业时间$|^入学时间$/i.test(info.label)
        controls.push({id, kind, date, boundary:date ? policy.rangeOf(el)?.side : undefined, label:info.label, group:info.groupTitle, format, index,
          required:hasRequiredStar(el) || hasRequiredStar(el.parentElement),
          probe: ['combobox','listbox'].includes(kind) && !meta.datalist && !date &&
            !/^(?:手机号|手机号码|电话|联系电话|邮箱|phone|mobile|email)$/i.test(info.label)})
      }
      nodeMap.set(id, {
        el,
        anchorEl: anchorEl || el,
        root,
        scopeSteps: [...scopeSteps],
        locator: { steps: [...scopeSteps, { kind: 'element', selector: selectorFor(el) }] },
        anchorLocator: anchorEl && anchorEl !== el
          ? { steps: [...scopeSteps, { kind: 'element', selector: selectorFor(anchorEl) }] }
          : null,
        ...meta,
      });
      return id;
    }

    function isCompositeSelect(el) {
      if (!el || el.nodeType !== 1 || !visible(el)) return false;
      if (el.matches('select,input,textarea,label,form,section,fieldset,table,tr,td,ul,ol,body,main')) return false;
      if (hasCalendarHint(el)) return false;
      if (el.matches('[role=combobox],[aria-haspopup=listbox],[aria-haspopup=tree]') &&
          policy.rangeOf(el.querySelector('input'))) return false;
      if ([...el.querySelectorAll('select,input[list]')].some(visible)) return false
      if (el.matches('[role="combobox"],[aria-haspopup="listbox"],[aria-haspopup="tree"]')) return true;
      if (el.matches('[role=listbox],[role=option],a[href],button[type=submit],[aria-pressed]') ||
          (el.localName === 'button' && el.type === 'submit' && el.form)) return false
      const hint = cleanStr(el.getAttribute('data-placeholder') || el.getAttribute('aria-placeholder') || safeText(el,true),80)
      const prompt = /^(?:请选择|选择[一项]|搜索并选择|请搜索|select\b|choose\b|please select\b)/i.test(hint)
      const shell = el.matches('button,[role=button],[tabindex],[aria-expanded],[data-placeholder]') ||
        el.ownerDocument.defaultView.getComputedStyle(el).cursor === 'pointer' || hasChevronHint(el)
      if (shell && prompt && !el.querySelector('input,select,textarea,button,[role=combobox],[role=button]') &&
          !(el.parentElement?.matches('button,[role=button],[role=combobox]'))) return true
      if (el.matches('button')) return false;
      const cls = typeof el.className === 'string' ? el.className : '';
      const selectLikeClass = /(?:^|[-_\s])(?:select|cascader|combobox|dropdown)(?:$|[-_\s]|-v\d)/i.test(cls) &&
        !/(?:dropdown__item|option|menu|popup|list|wrapper|selector|arrow|icon|label|placeholder|search|overflow|tag|item)/i.test(cls);
      if (selectLikeClass && el.querySelectorAll('input:not([type="hidden"]),textarea,select').length <= 1) {
        const r = el.getBoundingClientRect();
        if (r.width >= 30 && r.height >= 18 && r.height <= 120) return true;
      }
      return false;
    }

    function isClickableTrigger(el) {
      if (!el || el.nodeType !== 1 || !visible(el) || disabled(el)) return false;
      if (el.matches('button,[role="button"],summary,a')) return true;
      if (el.matches('input,textarea,select,label,form,section,fieldset,main,body,ul,ol,table,tr,td')) return false;
      if (el.matches(HEADING_SEL)) return false;
      if (el.querySelector('input,textarea,select,button,a[href],[role="button"],[role="combobox"],[contenteditable]')) return false;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || r.width > 300 || r.height > 72) return false;
      const txt = safeText(el, true);
      const plus = isPlusIcon(el) || [...el.querySelectorAll('svg,i,span')].some(isPlusIcon);
      const ptr = el.ownerDocument.defaultView.getComputedStyle(el).cursor === 'pointer';
      if (plus && txt.length <= 28) return true;
      if (ADD_WORD_RE.test(txt) && txt.length <= 28 && el.childElementCount <= 4) return true;
      if (ptr && txt.length > 0 && txt.length <= 24 && el.childElementCount <= 3) return true;
      return false;
    }

    function readOwnedStaticOptions(el) {
      const root = el.getRootNode();
      const refs = [el, ...el.querySelectorAll('[aria-controls],[aria-owns]')].flatMap(n =>
        ['aria-controls', 'aria-owns'].flatMap(k => (n.getAttribute(k) || '').split(/\s+/).filter(Boolean))
      );
      const targets = new Set();
      for (const id of refs) {
        const t = root.getElementById(id);
        if (!t) continue;
        const st = t.ownerDocument.defaultView.getComputedStyle(t);
        // Skip 0x0 screen-reader stubs (e.g. AntD rc-select a11y mirror)
        if (st.height === '0px' && st.width === '0px' && /hidden|clip/.test(st.overflow + st.overflowY)) continue;
        targets.add(t);
      }
      if (el.matches('input[list]')) {
        const dl = root.getElementById(el.getAttribute('list'));
        if (dl) targets.add(dl);
      }
      const opts = [];
      const seen = new Set();
      for (const t of targets) {
        for (const item of t.querySelectorAll('[role="option"],option')) {
          if (disabled(item) || item.matches('[hidden],[aria-hidden="true"]')) continue;
          const lbl = cleanStr(item.getAttribute('label') || item.getAttribute('aria-label') || safeText(item), 80);
          if (lbl && !isPrivate(lbl) && !seen.has(lbl)) {
            seen.add(lbl);
            opts.push(lbl);
          }
          if (opts.length >= 40) break;
        }
      }
      return opts;
    }

    function emit(depth, text) {
      if (!text || lines.length >= MAX_LINES || isPrivate(text)) return;
      const cleaned = cleanStr(text, 560);
      if (!cleaned) return;
      const indent = '  '.repeat(Math.min(depth, 10));
      lines.push(indent + cleaned);
    }

    // Extract explicit public JSON-LD job/company metadata if present
    (function emitPageMeta() {
      const jobs = [], companies = [];
      for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
        if (s.textContent.length > 80000) continue;
        try {
          const walkJson = (v, d = 0) => {
            if (!v || typeof v !== 'object' || d > 5) return;
            if (Array.isArray(v)) { v.forEach(x => walkJson(x, d + 1)); return; }
            if ([v['@type']].flat().some(t => typeof t === 'string' && /JobPosting$/.test(t))) {
              if (typeof v.title === 'string') jobs.push(cleanStr(v.title, 80));
              for (const org of [v.hiringOrganization].flat()) {
                if (typeof org?.name === 'string') companies.push(cleanStr(org.name, 80));
              }
            }
            walkJson(v['@graph'], d + 1);
            walkJson(v.mainEntity, d + 1);
          };
          walkJson(JSON.parse(s.textContent));
        } catch { /* ignore */ }
      }
      const metaParts = [];
      if (companies[0] && !isPrivate(companies[0])) metaParts.push(`company="${companies[0]}"`);
      if (jobs[0] && !isPrivate(jobs[0])) metaParts.push(`job="${jobs[0]}"`);
      if (metaParts.length) emit(0, `[PageMeta] ${metaParts.join(' ')}`);
    })();

    const visitedControls = new WeakSet();

    function walkNode(node, depth, root, scopeSteps) {
      if (seq >= MAX_NODES || privacy.hidden.has(node)) return;
      if (node.nodeType === 3) {
        const t = cleanStr(node.data, 120);
        if (t && !isPrivate(t)) emit(depth, t);
        return;
      }
      if (node.nodeType !== 1) return;
      const el = node;
      const tag = el.localName;
      if (SKIP_TAGS.has(tag)) {
        // Still traverse accessible same-origin iframes!
        if ((tag === 'iframe' || tag === 'frame') && visible(el)) {
          try {
            if (el.contentDocument?.body) {
              emit(depth, `[Frame "${cleanStr(el.title || '内嵌表单', 60)}"]`);
              privacy.index(el.contentDocument)
              walkNode(el.contentDocument.body, depth + 1, el.contentDocument, [...scopeSteps, { kind: 'frame', selector: selectorFor(el) }]);
            } else {
              emit(depth, `[CrossOriginFrame "${cleanStr(el.title || '受限内嵌页', 60)}"]`);
            }
          } catch {
            emit(depth, `[CrossOriginFrame "${cleanStr(el.title || '受限内嵌页', 60)}"]`);
          }
        }
        return;
      }
      if (el.matches(EXCLUDED_LANDMARK) && !el.querySelector('form,[role=form],fieldset')) return;
      if (el.matches('[hidden],[inert],[aria-hidden="true"]')) return;
      if (isSelectedValueNode(el) && !el.querySelector('input,textarea,select,[role="combobox"],[role="radio"],[role="checkbox"],[role="switch"]')) return;
      if (tag === 'svg') {
        if (isPlusIcon(el)) emit(depth, '[+图标]');
        return;
      }

      // Check open Shadow DOM
      if (el.shadowRoot && displayed(el)) {
        privacy.index(el.shadowRoot)
        emit(depth, `[ShadowRoot]`);
        for (const c of el.shadowRoot.childNodes) {
          walkNode(c, depth + 1, el.shadowRoot, [...scopeSteps, { kind: 'shadow', selector: selectorFor(el) }]);
        }
      }

      // 1. Visible dialog / modal marker
      if (el.matches('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]') && visible(el)) {
        const title = cleanStr(el.getAttribute('aria-label') || safeText(el.querySelector('h1,h2,h3,[class*="title" i]')) || safeText(el), 100);
        emit(depth, `[ModalDialog "${title || '弹窗'}"]`);
        return;
      }

      // 2. ARIA switch (never emit live checked text!)
      if (el.matches('[role="switch"]') && visible(el)) {
        if (disabled(el)) return;
        const innerChk = el.querySelector('input[type="checkbox"]');
        if (innerChk) visitedControls.add(innerChk);
        const aria = cleanStr(el.getAttribute('aria-label'), 80);
        if (isPrivate(aria)) return;
        const id = register(el, el, root, scopeSteps, { kind: 'switch' });
        if (id) emit(depth, `[${id}] switch${aria ? ` aria="${aria}"` : ''}${hasRequiredStar(el) ? ' (必填)' : ''}${stateTag(el, 'switch')}`);
        return;
      }

      // 3. ARIA radio / checkbox
      if (el.matches('[role="radio"],[role="checkbox"]') && visible(el)) {
        if (disabled(el)) return;
        const role = el.getAttribute('role');
        const inner = el.querySelector(`input[type="${role}"]`);
        if (inner) visitedControls.add(inner);
        const txt = cleanStr(el.getAttribute('aria-label') || safeText(el), 80);
        if (isPrivate(txt)) return;
        const id = register(el, el, root, scopeSteps, { kind: role });
        if (id) emit(depth, `[${id}] ${role}${txt ? ` "${txt}"` : ''}${hasRequiredStar(el) ? ' (必填)' : ''}${stateTag(el, role)}`);
        return;
      }

      // 4. Pill / toggle button with aria-pressed
      if (el.matches('button[type="button"][aria-pressed],[role="button"][aria-pressed]') && visible(el)) {
        const pr = el.getAttribute('aria-pressed');
        if ((pr === 'true' || pr === 'false') && !disabled(el) && !el.querySelector('input,textarea,select,button,a[href]')) {
          const txt = cleanStr(safeText(el, true) || el.getAttribute('aria-label'), 60);
          if (txt && !isPrivate(txt)) {
            const id = register(el, el, root, scopeSteps, { kind: 'toggle-btn' });
            if (id) emit(depth, `[${id}] toggle-btn "${txt}"${stateTag(el, 'toggle-btn')}`);
            return;
          }
        }
      }

      // 5. Composite custom select / combobox / cascader widget
      if (isCompositeSelect(el)) {
        if (disabled(el) || el.matches('[aria-readonly="true"],.is-disabled,[class*="disabled" i]')) {
          emit(depth, `[DisabledSelect "${cleanStr(el.getAttribute('aria-label') || '', 60)}"]`);
          return;
        }
        const innerInputs = [...el.querySelectorAll('input:not([type="hidden"])')];
        if (innerInputs.some(n => disabled(n) || n.type === 'password' || isPrivate(n.name + ' ' + n.id + ' ' + (n.getAttribute('aria-label') || '')))) return;
        innerInputs.forEach(n => visitedControls.add(n));
        const aria = cleanStr(el.getAttribute('aria-label') || ariaLabelledText(el) || innerInputs[0]?.getAttribute('aria-label'), 80);
        const ph = cleanStr(el.getAttribute('placeholder') || el.getAttribute('aria-placeholder') || el.getAttribute('data-placeholder') || innerInputs[0]?.getAttribute('placeholder') || safeText(el.querySelector('[class*="placeholder" i]')), 60);
        if (isPrivate(aria) || isPrivate(ph)) return;
        const cls = typeof el.className === 'string' ? el.className : '';
        const isCascader = /cascader/i.test(cls) || el.matches('[aria-haspopup="tree"]');
        const isMulti = el.matches('[aria-multiselectable="true"]') || /multiple/i.test(cls) || !!el.querySelector('[aria-multiselectable="true"],[class*="tags" i],[class*="overflow" i]');
        const isSearch = innerInputs.some(n => !n.readOnly && (n.type === 'search' || n.matches('[aria-autocomplete]'))) || /show-search|filter/i.test(cls);
        const staticOpts = readOwnedStaticOptions(el);
        const id = register(el, el, root, scopeSteps, { kind: 'combobox', isMulti, isCascader });
        if (!id) return;
        const flags = [];
        if (isCascader) flags.push('cascader');
        if (isMulti) flags.push('multi');
        if (isSearch) flags.push('searchable');
        if (hasRequiredStar(el) || innerInputs.some(hasRequiredStar)) flags.push('必填');
        const extra = [
          flags.length ? `(${flags.join(',')})` : '',
          aria ? `aria="${aria}"` : '',
          ph ? `placeholder="${ph}"` : '',
          staticOpts.length ? `options=[${staticOpts.slice(0, 25).join(' | ')}${staticOpts.length > 25 ? ` ...共${staticOpts.length}项` : ''}]` : '',
        ].filter(Boolean).join(' ');
        emit(depth, `[${id}] combobox ${extra}${stateTag(el, 'combobox')}`.trim());
        return;
      }

      // 6. Native controls: input, textarea, select
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        if (visitedControls.has(el)) return;
        const inputType = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : tag;
        if (tag === 'input' && /^(hidden|password|submit|reset|button|image)$/.test(inputType)) {
          if (inputType === 'submit') emit(depth, `[SubmitButton "${cleanStr(el.value || '提交', 40)}"]`);
          return;
        }
        const shell = visible(el) ? null : hiddenNativeShell(el);
        if (!visible(el) && !shell) return;
        if (disabled(el)) return;
        const auto = cleanStr(el.getAttribute('autocomplete'), 40);
        const nameAttr = cleanStr(el.getAttribute('name'), 60);
        const idAttr = cleanStr(el.getAttribute('id'), 60);
        const aria = cleanStr(el.getAttribute('aria-label') || ariaLabelledText(el), 80);
        const ph = cleanStr(el.getAttribute('placeholder'), 80);
        const fsLegend = safeText(el.closest('fieldset')?.querySelector(':scope > legend'));
        if (auto === 'one-time-code' || /^cc-|^transaction-/i.test(auto) || isPrivate(nameAttr) || isPrivate(idAttr) || isPrivate(aria) || isPrivate(ph) || isPrivate(fsLegend)) {
          emit(depth, `[敏感输入已过滤]`);
          return;
        }
        const readonly = el.hasAttribute('readonly') || el.getAttribute('aria-readonly') === 'true';
        const isDateHint = inputType === 'date' || inputType === 'month' || !!policy.rangeOf(el) || hasCalendarHint(el.parentElement) || /yyyy|日期|年月|开始|结束/i.test(ph);
        const datalist = !!el.list && el.matches('input[list]')
        const dropdown = !isDateHint && (datalist || el.matches('[role=combobox],[aria-haspopup=listbox],[aria-autocomplete=list],[aria-autocomplete=both]') ||
          !!el.getAttribute('aria-controls') || /^(?:请选择|请搜索|选择或输入|select\b|choose\b)/i.test(ph) ||
          (readonly && hasChevronHint(el.parentElement)))
        if (!dropdown && readonly && !isDateHint && !el.matches('[role="combobox"],[aria-controls],[aria-haspopup]') && !hasChevronHint(el.parentElement)) {
          return; // Skip pure readonly display inputs
        }
        const id = register(el, shell || el, root, scopeSteps, { kind: dropdown && tag === 'input' ? 'combobox' : inputType, datalist, dateInput:inputType === 'text' && isDateHint, hasShell: !!shell });
        if (!id) return;
        if (tag === 'select') {
          const opts = [...el.options]
            .filter(o => !disabled(o) && !o.matches('[hidden],[aria-hidden="true"]'))
            .map(o => cleanStr(o.getAttribute('label') || o.getAttribute('aria-label') || o.textContent, 80))
            .filter(s => s && !isPrivate(s));
          const unique = [...new Set(opts)];
          const optPreview = unique.length ? ` options=[${unique.slice(0, 30).join(' | ')}${unique.length > 30 ? ` ...共${unique.length}项` : ''}]` : '';
          emit(depth, `[${id}] select${el.multiple ? '(multi)' : ''}${hasRequiredStar(el) ? ' (必填)' : ''}${aria ? ` aria="${aria}"` : ''}${optPreview}${stateTag(el, 'select')}`);
          return;
        }
        if (inputType === 'radio' || inputType === 'checkbox') {
          const lblEl = el.labels?.[0] || shell;
          const lblTxt = lblEl ? safeText(lblEl) : aria;
          if (isPrivate(lblTxt)) return;
          emit(depth, `[${id}] ${inputType}${nameAttr ? ` name="${nameAttr}"` : ''}${lblTxt ? ` "${lblTxt}"` : ''}${hasRequiredStar(el) ? ' (必填)' : ''}${stateTag(el, inputType)}`);
          return;
        }
        if (inputType === 'file') {
          const accept = cleanStr(el.getAttribute('accept'), 80);
          const triggerTxt = shell ? safeText(shell, true) : '';
          emit(depth, `[${id}] file${accept ? ` accept="${accept}"` : ''}${triggerTxt ? ` trigger="${triggerTxt}"` : ''}${hasRequiredStar(el) ? ' (必填)' : ''}${stateTag(el, 'file')}`);
          return;
        }
        const range = isDateHint && policy.rangeOf(el)
        const kindTag = isDateHint && inputType === 'text'
          ? 'date-input'
          : (dropdown || el.matches('[role="combobox"],[aria-controls],[aria-haspopup]') || readonly)
            ? 'combobox' : `input(${inputType})`;
        const staticOpts = kindTag === 'combobox' ? readOwnedStaticOptions(el) : [];
        const parts = [
          `[${id}] ${kindTag}`,
          readonly ? 'readonly' : '',
          range ? 'range=' + range.side : '',
          hasRequiredStar(el) ? '(必填)' : '',
          aria ? `aria="${aria}"` : '',
          ph ? `placeholder="${ph}"` : '',
          nameAttr ? `name="${nameAttr}"` : '',
          staticOpts.length ? `options=[${staticOpts.slice(0, 20).join(' | ')}]` : '',
          stateTag(el, kindTag === 'combobox' ? 'combobox' : inputType).trim(),
        ].filter(Boolean);
        emit(depth, parts.join(' '));
        return;
      }

      // 7. Rich text contenteditable (only inside form/section/fieldset or explicitly labelled, never standalone paragraphs)
      if (el.matches('[contenteditable="true"],[contenteditable=""],[contenteditable="plaintext-only"]') && visible(el)) {
        if (disabled(el)) return;
        if (!el.closest('form,[role="form"],section,fieldset') && !el.matches('[role="textbox"],[aria-label],[aria-labelledby]')) return;
        const aria = cleanStr(el.getAttribute('aria-label') || ariaLabelledText(el), 80);
        if (isPrivate(aria)) return;
        const id = register(el, el, root, scopeSteps, { kind: 'textarea' });
        if (id) emit(depth, `[${id}] richtext${aria ? ` aria="${aria}"` : ''}${hasRequiredStar(el) ? ' (必填)' : ''}${stateTag(el, 'textarea')}`);
        return;
      }

      // 8. Standalone listbox (not owned by any combobox)
      if (el.matches('[role="listbox"]') && visible(el)) {
        if (disabled(el)) return;
        const opts = [...el.querySelectorAll('[role="option"]')]
          .filter(o => visible(o) && !disabled(o))
          .map(o => cleanStr(o.getAttribute('aria-label') || safeText(o), 60))
          .filter(s => s && !isPrivate(s));
        const id = register(el, el, root, scopeSteps, { kind: 'listbox' });
        if (id) emit(depth, `[${id}] listbox options=[${[...new Set(opts)].slice(0, 25).join(' | ')}]${stateTag(el, 'listbox')}`);
        return;
      }

      // 9. Labels wrapping a single hidden/visible radio/checkbox — emit inline without duplicating label text
      if (tag === 'label' && visible(el)) {
        const innerChoice = el.querySelector('input[type="radio"],input[type="checkbox"]');
        if (innerChoice && el.querySelectorAll('input:not([type="hidden"]),textarea,select').length === 1 && !disabled(innerChoice)) {
          walkNode(innerChoice, depth, root, scopeSteps);
          return;
        }
        const txt = safeText(el);
        if (txt && !isPrivate(txt)) {
          const req = hasRequiredStar(el) || hasRequiredStar(el.parentElement) ? ' (必填)' : '';
          emit(depth, `label: ${txt}${req}`);
        }
        // Still traverse any non-choice input wrapped inside this label (e.g. <label>邮箱 <input type="email"></label>)
        for (const c of el.children) {
          if (c.matches('input,textarea,select,[role="combobox"],[role="switch"],[contenteditable="true"]') ||
              c.querySelector('input,textarea,select,[role="combobox"],[role="switch"],[contenteditable="true"]')) {
            walkNode(c, depth + 1, root, scopeSteps);
          }
        }
        return;
      }

      // 10. Action / expand / add triggers (buttons, summaries, compact pointer/plus divs)
      if (isClickableTrigger(el)) {
        // Upload wrapper (e.g. AntD <span class="ant-upload" role="button"><input type="file"><button>上传</button></span>):
        // emit the underlying file input directly and suppress its inner trigger button.
        const wrappedFiles = el.querySelectorAll('input[type="file"]');
        if (wrappedFiles.length === 1 && el.querySelectorAll('input:not([type="hidden"]):not([type="file"]),textarea,select').length === 0) {
          walkNode(wrappedFiles[0], depth, root, scopeSteps);
          return;
        }
        const isSubmit = el.matches('button[type="submit"]') || (tag === 'button' && el.type === 'submit' && !!el.form);
        const isLink = tag === 'a' && el.hasAttribute('href') && !el.getAttribute('href').startsWith('#');
        const txt = cleanStr(safeText(el, true) || el.getAttribute('aria-label') || el.getAttribute('title'), 60);
        if (isPrivate(txt)) return;
        if (isSubmit) { emit(depth, `[SubmitBtn "${txt || '提交'}"]`); return; }
        if (isLink) { emit(depth, `[Link "${txt}"]`); return; }
        const plus = isPlusIcon(el) || [...el.querySelectorAll('svg,i,span')].some(isPlusIcon);
        const collapsed = el.getAttribute('aria-expanded') === 'false' || (tag === 'summary' && el.parentElement?.matches('details:not([open])'));
        const id = register(el, el, root, scopeSteps, { kind: 'trigger', plus, collapsed });
        if (id) {
          const tags = [plus ? '[+图标]' : '', collapsed ? '(已折叠)' : ''].filter(Boolean).join(' ');
          emit(depth, `[${id}] btn${tags ? ' ' + tags : ''}${txt ? ` "${txt}"` : ''}`);
        }
        return;
      }

      // 11. Headings & group titles
      if (visible(el) && (el.matches(HEADING_SEL) || (el.matches('div,span,header,strong') && /(?:^|[-_\s])(?:group|section|module|card)[-_]?title/i.test(typeof el.className === 'string' ? el.className : '') && !el.querySelector('input,textarea,select,button,[role="combobox"]')))) {
        const txt = safeText(el);
        if (txt && !isPrivate(txt)) {
          const req = hasRequiredStar(el) ? ' (必填)' : '';
          emit(depth, `## ${txt}${req}`);
        }
        return;
      }

      // 12. Structural containers: flatten meaningless single-child wrappers!
      if (!displayed(el)) {
        // Closed <details>: still emit <summary> so LLM sees collapsed section!
        if (tag === 'details' && !el.hasAttribute('open')) {
          const sum = el.querySelector(':scope > summary');
          if (sum && visible(sum)) walkNode(sum, depth, root, scopeSteps);
        }
        return;
      }

      // Table header awareness: emit compact column names once on <table>
      if (tag === 'table' && visible(el)) {
        const ths = [...el.querySelectorAll('thead th, tr:first-child th')].filter(visible).map(th => safeText(th)).filter(Boolean);
        if (ths.length) emit(depth, `[Table cols: ${ths.join(' | ')}]`);
      }

      // Group/Fieldset/Section boundary cues
      const isBoundary = el.matches('section,fieldset,article,[role="radiogroup"],[role="group"],[data-repeat-row],[data-experience-row],[data-field],tr');
      const ariaGroup = isBoundary ? cleanStr(el.getAttribute('aria-label'), 80) : '';
      const isMultiGroup = isBoundary && el.matches('[aria-multiselectable="true"],[data-multiple="true"]');
      const groupReq = isBoundary && hasRequiredStar(el);
      let nextDepth = depth;
      if (isBoundary && (ariaGroup || el.matches('[role="radiogroup"],[role="group"],[data-repeat-row],[data-experience-row]'))) {
        const roleTag = el.getAttribute('role') || (el.matches('[data-repeat-row],[data-experience-row]') ? 'repeat-row' : tag);
        const info = [ariaGroup ? `"${ariaGroup}"` : '', isMultiGroup ? '(多选)' : '', groupReq ? '(必填)' : ''].filter(Boolean).join(' ');
        emit(depth, `[${roleTag}${info ? ' ' + info : ''}]`);
        nextDepth = depth + 1;
      } else if (el.matches('section,fieldset')) {
        nextDepth = depth + 1;
      }

      // Pure leaf text element only (never swallow subtrees containing custom div-buttons, plus icons, or div-selects!)
      const own = directText(el);
      const isPureInlineLeaf = el.childElementCount === 0 || (
        el.childElementCount <= 3 &&
        ![...el.querySelectorAll('*')].some(d =>
          !d.matches('span,strong,em,b,small,sup,sub,mark,abbr,br') ||
          isCompositeSelect(d) || isClickableTrigger(d) || isPlusIcon(d) || isSelectedValueNode(d)
        )
      );
      if (isPureInlineLeaf && visible(el)) {
        const leafTxt = safeText(el);
        if (leafTxt && !isPrivate(leafTxt)) {
          const req = hasRequiredStar(el) || [...el.children].some(hasRequiredStar) ? ' (必填)' : '';
          emit(nextDepth, leafTxt + req);
        }
        return;
      }

      // Emit direct text before recursing into children
      if (own && !isPrivate(own) && visible(el)) {
        const req = hasRequiredStar(el) ? ' (必填)' : '';
        emit(nextDepth, own + req);
      }

      // Flatten single-element wrapper without extra indentation
      const visibleChildren = [...el.children].filter(c => !SKIP_TAGS.has(c.localName) || c.localName === 'iframe');
      const childDepth = visibleChildren.length === 1 && !isBoundary && !own ? depth : nextDepth;
      for (const child of el.children) {
        walkNode(child, childDepth, root, scopeSteps);
      }
    }

    walkNode(document.body, 0, document, []);
    const rawHtmlChars = document.documentElement?.outerHTML?.length || 0;
    const nodeIds = [...nodeMap.keys()];
    globalThis.applyMateV2State = {
      url: location.href,
      nodeMap,
      outline: lines,
      rawHtmlChars,
    };
    return {
      page_domain: location.hostname,
      page_title: isPrivate(document.title) ? '' : cleanStr(document.title, 300),
      controls, privateCount: privacy.count(),
      outline: lines.length ? lines : ['(空白页面)'],
      node_ids: nodeIds,
      raw_html_chars: rawHtmlChars,
      distilled_chars: lines.join('\n').length,
    };
  }

  globalThis.applyMateV2Distill = distillDocument;
})();

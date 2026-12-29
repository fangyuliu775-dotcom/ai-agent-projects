// Universal Zero-Class-Name Overlay Engine (Before/After DOM Diff + Structural Option & Calendar Distiller).
// Shared by BOTH V2 Scan (v2/runner.js) and V2 Fill (fill.js) — zero framework CSS class whitelists!
;(() => {
  const BLOCKED_SEL =
    'a[href]:not([href^="#"]):not([href^="javascript:"]),button[type="submit"],[hidden],[aria-hidden="true"],[aria-disabled="true"],:disabled,[inert],.is-disabled,[data-disabled="true"],[class*="disabled" i]';
  const LANDMARK_EXCL = 'nav,footer,aside,[role="navigation"],[role="contentinfo"],[role="alertdialog"]';
  const DATE_RE = /^(\d{4})\s*[-./年]\s*(\d{1,2})(?:\s*[-./月]\s*(\d{1,2})\s*日?)?\s*月?$/;
  const MONTH_SYNONYMS = [
    ['1月', '01', '一月', 'jan', 'january', '1'],
    ['2月', '02', '二月', 'feb', 'february', '2'],
    ['3月', '03', '三月', 'mar', 'march', '3'],
    ['4月', '04', '四月', 'apr', 'april', '4'],
    ['5月', '05', '五月', 'may', '5'],
    ['6月', '06', '六月', 'jun', 'june', '6'],
    ['7月', '07', '七月', 'jul', 'july', '7'],
    ['8月', '08', '八月', 'aug', 'august', '8'],
    ['9月', '09', '九月', 'sep', 'sept', 'september', '9'],
    ['10月', '10', '十月', 'oct', 'october', '10'],
    ['11月', '11', '十一月', 'nov', 'november', '11'],
    ['12月', '12', '十二月', 'dec', 'december', '12'],
  ];

  const norm = (s) => String(s || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

  function visible(el) {
    if (!el || !el.isConnected || el.nodeType !== 1) return false;
    if (el.closest('[hidden],[inert],[aria-hidden="true"]')) return false;
    const rects = [...el.getClientRects()];
    if (!rects.some(r => r.width > 0 && r.height > 0)) return false;
    return el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true });
  }

  function interactive(el) {
    if (!visible(el)) return false;
    // Allow elements whose class name merely mentions disabled in an unrelated way only if not disabled itself
    if (el.closest('a[href]:not([href^="#"]):not([href^="javascript:"]),button[type="submit"],:disabled,[aria-disabled="true"],[data-disabled="true"],.is-disabled,.disabled,.ant-select-item-option-disabled,.ant-select-dropdown-menu-item-disabled,.ant-calendar-disabled-cell,.ant-picker-cell-disabled')) {
      return false;
    }
    return true;
  }

  function clippedZero(node, stop) {
    for (let cur = node.parentElement; cur && cur !== stop && cur !== node.ownerDocument.body; cur = cur.parentElement) {
      const st = cur.ownerDocument.defaultView.getComputedStyle(cur);
      if (/hidden|clip/i.test(st.overflow + st.overflowY + st.overflowX) && (cur.clientHeight === 0 || cur.clientWidth === 0)) return true;
    }
    return false;
  }

  function fireRealClick(el) {
    if (!el || !el.isConnected || !visible(el)) return false;
    const view = el.ownerDocument.defaultView;
    const init = { bubbles: true, cancelable: true, view };
    try {
      el.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    } catch { /* PointerEvent optional */ }
    if (!el.isConnected) return true;
    el.dispatchEvent(new MouseEvent('mousedown', init));
    if (!el.isConnected) return true;
    try {
      el.dispatchEvent(new PointerEvent('pointerup', { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    } catch { /* PointerEvent optional */ }
    if (!el.isConnected) return true;
    el.dispatchEvent(new MouseEvent('mouseup', init));
    if (el.isConnected) el.click();
    return true;
  }

  function isFloatingLayer(el) {
    if (!el || el.nodeType !== 1 || !visible(el)) return false;
    if (el.matches('html,body,main,form,section,' + LANDMARK_EXCL)) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 28 || r.height < 18) return false;
    if (el.matches('[role="listbox"],[role="dialog"],[role="menu"],[role="grid"],dialog[open],[popover]')) return true;
    const st = el.ownerDocument.defaultView.getComputedStyle(el);
    if (st.position === 'fixed' || st.position === 'absolute') return true;
    const z = Number.parseInt(st.zIndex, 10);
    if (Number.isFinite(z) && z > 0) return true;
    return false;
  }

  function allFloatingLayers(root) {
    const out = [];
    const scope = root === document ? document.body : root;
    if (!scope) return out;
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT);
    let node;
    let visited = 0;
    while ((node = walker.nextNode()) && visited < 4500) {
      visited++;
      if (isFloatingLayer(node)) out.push(node);
    }
    return out;
  }

  function rectDistance(a, b) {
    const dx = Math.max(0, Math.max(a.left - b.right, b.left - a.right));
    const dy = Math.max(0, Math.max(a.top - b.bottom, b.top - a.bottom));
    return Math.hypot(dx, dy);
  }

  function referencedOverlays(triggerEl, root) {
    const nodes = [triggerEl, ...triggerEl.querySelectorAll('[aria-controls],[aria-owns]')];
    const res = [];
    for (const n of nodes) {
      for (const attr of ['aria-controls', 'aria-owns']) {
        for (const id of (n.getAttribute(attr) || '').split(/\s+/).filter(Boolean)) {
          const target = root.getElementById?.(id) || root.querySelector?.('#' + CSS.escape(id));
          if (target && visible(target) && !target.closest(LANDMARK_EXCL)) {
            const r = target.getBoundingClientRect();
            if (r.width >= 28 && r.height >= 18) res.push(target);
          }
        }
      }
    }
    return [...new Set(res)];
  }

  function dedupeOutermost(elements, triggerEl) {
    // Mutation records, child changes and floating-layer discovery can all point
    // to the very same popup. Remove duplicates before deciding ambiguity.
    const filtered = [...new Set(elements)].filter(el =>
      el && el.isConnected && visible(el) && !el.closest(LANDMARK_EXCL) &&
      !el.contains(triggerEl) &&
      el.getBoundingClientRect().width >= 28 && el.getBoundingClientRect().height >= 18
    );
    const outer = filtered.filter(el => !filtered.some(other => other !== el && other.contains(el)));
    if (outer.length <= 1) return outer;
    const tr = triggerEl.getBoundingClientRect();
    return outer.sort((a, b) => rectDistance(a.getBoundingClientRect(), tr) - rectDistance(b.getBoundingClientRect(), tr));
  }

  // Capture Before-click floating layer snapshot + live MutationObserver!
  function captureOverlayDiff(triggerEl) {
    const root = triggerEl.getRootNode();
    const observeTarget = root === document ? document.body : root;
    const beforeFloating = new Set(allFloatingLayers(root));
    const touched = new Set();
    const obs = new MutationObserver((records) => {
      for (const rec of records) {
        if (rec.type === 'childList') {
          for (const added of rec.addedNodes) {
            if (added.nodeType === 1) touched.add(added);
          }
        } else if (rec.type === 'attributes' && rec.target.nodeType === 1) {
          touched.add(rec.target);
        }
      }
    });
    if (observeTarget) {
      obs.observe(observeTarget, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden', 'style', 'class', 'aria-hidden', 'open', 'data-state'],
      });
    }

    function promoteOverlayRoot(el) {
      let cur = el;
      let best = null;
      for (let d = 0; cur && cur !== observeTarget && d < 8; d++, cur = cur.parentElement) {
        if (cur.contains(triggerEl)) break;
        if (isFloatingLayer(cur)) {
          // If a child mutated INSIDE an already-open overlay, it is NOT a brand new overlay!
          if (beforeFloating.has(cur)) return null;
          best = cur;
        }
      }
      if (best) return best;
      // Support newly-unhidden static/inline popovers (e.g. containers without explicit CSS position/z-index)
      if (visible(el) && !el.contains(triggerEl) && el.childElementCount >= 1) {
        const r = el.getBoundingClientRect();
        if (r.width >= 60 && r.height >= 40) return el;
      }
      return null;
    }

    function looksLikeCalendar(el) {
      const txt = el.textContent || '';
      if (el.querySelectorAll('[data-date], [data-ymd], [role=gridcell]').length >= 20) return true
      return /(?:19|20)\d{2}/.test(txt) &&
        (/[1-9]月|[一二三四五六七八九十]+月|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|28/i.test(txt) ||
         /(?:19|20)\d{2}.*(?:19|20)\d{2}/.test(txt));
    }

    function findNew() {
      const ref = referencedOverlays(triggerEl, root).filter(n => !beforeFloating.has(n));
      if (ref.length) return dedupeOutermost(ref, triggerEl);

      const cands = [];
      for (const n of touched) {
        if (!n.isConnected || !visible(n) || beforeFloating.has(n)) continue;
        if (triggerEl.contains(n) && !isFloatingLayer(n)) continue;
        const promoted = promoteOverlayRoot(n);
        if (promoted && !beforeFloating.has(promoted)) cands.push(promoted);
      }
      for (const f of allFloatingLayers(root)) {
        if (!beforeFloating.has(f)) cands.push(f);
      }
      return dedupeOutermost(cands, triggerEl);
    }

    function findAnyOpen(preferCalendar = false) {
      const fresh = findNew();
      if (preferCalendar) {
        const freshCal = fresh.filter(looksLikeCalendar);
        if (freshCal.length) return freshCal;
      } else if (fresh.length) {
        return fresh;
      }
      const ref = referencedOverlays(triggerEl, root);
      if (ref.length) return dedupeOutermost(ref, triggerEl);
      const tr = triggerEl.getBoundingClientRect();
      const near = allFloatingLayers(root).filter(el => {
        if (el.contains(triggerEl)) return false;
        if (rectDistance(el.getBoundingClientRect(), tr) > 520) return false;
        if (preferCalendar) return looksLikeCalendar(el);
        return extractOptions(el).options.length > 0;
      });
      return dedupeOutermost(near, triggerEl);
    }

    return {
      beforeCount: beforeFloating.size,
      findNew,
      findAnyOpen,
      stop: () => obs.disconnect(),
    };
  }

  function cleanItemText(el) {
    const raw = el.getAttribute('aria-label') || el.textContent || '';
    return raw.replace(/\s+/g, ' ').trim().slice(0, 160);
  }

  function isNoiseOptionText(txt) {
    return !txt || /^(?:请选择|请搜索|加载中|暂无数据|无数据|无匹配数据|没有数据|loading|no data|no results|empty)[….\s]*$/i.test(txt);
  }

  // Zero-class-name structural option extractor: finds semantic options OR repeating clickable sibling rows!
  function extractOptions(overlayEl) {
    if (!overlayEl || !visible(overlayEl)) return { options: [], hasBranches: false, scroller: null };

    // 1. Detect multi-column cascader layouts (2+ visible side-by-side list panes)
    const lists = [...overlayEl.querySelectorAll('ul,[role="listbox"],[role="menu"]')].filter(n =>
      visible(n) && n.getBoundingClientRect().height >= 24 && n.children.length >= 1
    );
    const topLists = lists.filter(n => !lists.some(other => other !== n && other.contains(n)));
    let scope = overlayEl;
    if (topLists.length >= 2) {
      const sorted = [...topLists].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
      if (sorted[sorted.length - 1].getBoundingClientRect().left - sorted[0].getBoundingClientRect().left >= 40) {
        // Rightmost column is the deepest active cascader level
        scope = sorted[sorted.length - 1];
      }
    }

    // 2. Semantic option roles first (universal ARIA standard)
    const semantic = [...scope.querySelectorAll('[role="option"],[role="treeitem"],option,[data-option]')].filter(n =>
      interactive(n) && !clippedZero(n, overlayEl) &&
      !n.querySelector('input:not([type="checkbox"]),textarea,button,a[href]:not([href^="#"]),[contenteditable]') &&
      !n.parentElement?.closest('[role="option"],[role="treeitem"],[data-option]')
    );

    let items = semantic;

    // 3. Pure structural fallback: repeating clickable sibling rows (ZERO CSS class assumptions!)
    if (!items.length) {
      const groups = new Map();
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT);
      let node;
      let count = 0;
      while ((node = walker.nextNode()) && count < 1200) {
        count++;
        if (!interactive(node) || clippedZero(node, overlayEl)) continue;
        if (node.matches('input,textarea,select,table,thead,tbody,tr,th,svg,path,i,img,hr,br')) continue;
        if (node.querySelector('input:not([type="checkbox"]),textarea,select,table,ul,ol,a[href]:not([href^="#"])')) continue;
        const r = node.getBoundingClientRect();
        if (r.width < 20 || r.height < 14 || r.height > 92) continue;
        const txt = cleanItemText(node);
        if (isNoiseOptionText(txt)) continue;
        const parent = node.parentElement;
        if (!parent) continue;
        const clsSig = typeof node.className === 'string'
          ? node.className.split(/\s+/).filter(c => c && !/active|selected|hover|focus|current/i.test(c)).sort().join('.')
          : '';
        const key = `${node.localName}|${clsSig}`;
        if (!groups.has(parent)) groups.set(parent, new Map());
        const byKey = groups.get(parent);
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key).push(node);
      }

      let best = [];
      let bestScore = -1;
      for (const [, byKey] of groups) {
        for (const [, list] of byKey) {
          // Deduplicate nested elements inside same list
          const clean = list.filter(n => !list.some(other => other !== n && other.contains(n)));
          if (!clean.length) continue;
          const isLi = clean[0].localName === 'li';
          const ptr = clean[0].ownerDocument.defaultView.getComputedStyle(clean[0]).cursor === 'pointer';
          if (clean.length === 1 && !isLi && !ptr) continue;
          const sc = clean.length * 10 + (isLi ? 8 : 0) + (ptr ? 5 : 0);
          if (sc > bestScore) {
            bestScore = sc;
            best = clean;
          }
        }
      }
      items = best;
    }

    // 4. Virtualized / individually-wrapped row fallback (e.g. Moka / react-window where each option sits in its own wrapper div or button!)
    if (!items.length) {
      const candidates = [];
      const vw = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT);
      let vn, vCount = 0;
      while ((vn = vw.nextNode()) && vCount < 1400 && candidates.length < 180) {
        vCount++;
        if (!interactive(vn) || clippedZero(vn, overlayEl)) continue;
        if (vn.matches('input,textarea,select,table,thead,tbody,tr,th,svg,path,i,img,hr,br,ul,ol')) continue;
        if (vn.querySelector('input:not([type="checkbox"]),textarea,select,table,ul,ol,a[href]:not([href^="#"])')) continue;
        const r = vn.getBoundingClientRect();
        if (r.width < 24 || r.height < 14 || r.height > 88) continue;
        const txt = cleanItemText(vn);
        if (isNoiseOptionText(txt)) continue;
        const st = vn.ownerDocument.defaultView.getComputedStyle(vn);
        if (vn.matches('button,[role="button"],[role="menuitem"],li,a:not([href^="http"])') || st.cursor === 'pointer' || vn.childElementCount <= 2) {
          candidates.push({ el: vn, r, txt });
        }
      }
      // Keep innermost non-nested rows and group by similar width bucket (vertical stacked list geometry!)
      const leafRows = candidates.filter(c => !candidates.some(o => o !== c && c.el.contains(o.el)));
      const byBucket = new Map();
      for (const row of leafRows) {
        const bKey = `${row.el.localName}|${Math.round(row.r.width / 32)}`;
        if (!byBucket.has(bKey)) byBucket.set(bKey, []);
        byBucket.get(bKey).push(row);
      }
      let bestVirt = [];
      for (const [, rows] of byBucket) {
        const distinctTops = new Set(rows.map(x => Math.round(x.r.top / 6)));
        if (distinctTops.size >= 2 && rows.length > bestVirt.length) {
          bestVirt = rows.sort((a, b) => a.r.top - b.r.top).map(x => x.el);
        }
      }
      if (bestVirt.length >= 2) items = bestVirt;
    }

    // Unwrap row wrappers down to an inner clickable <button>/<a>/[role=button] when present
    // (clicking the inner button triggers BOTH inner button listeners AND outer row listeners via bubbling!)
    items = items.map(n => {
      if (n.matches('button,[role="button"],[role="option"],[role="treeitem"],[role="menuitem"],a')) return n;
      const innerBtns = [...n.querySelectorAll('button,[role="button"],[role="option"],[role="treeitem"],[role="menuitem"],a:not([href^="http"])')].filter(interactive);
      return innerBtns.length === 1 ? innerBtns[0] : n;
    });

    // Filter out noise items (like "暂无数据")
    items = items.filter(n => !isNoiseOptionText(cleanItemText(n)));
    const hasBranches = items.some(n =>
      n.matches('[aria-expanded="false"],[aria-haspopup="menu"],[class*="expand" i]') ||
      !!n.querySelector('[class*="expand" i],[class*="arrow" i],[class*="postfix" i]')
    );
    const scroller = findScroller(scope) || findScroller(overlayEl);
    return { options: items, hasBranches, scroller };
  }

  function findScroller(root) {
    if (!root || !visible(root)) return null;
    const cands = [root];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let n, count = 0;
    while ((n = walker.nextNode()) && count < 400) {
      count++;
      if (visible(n)) cands.push(n);
    }
    for (const el of cands) {
      if (el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2) {
        const oy = el.ownerDocument.defaultView.getComputedStyle(el).overflowY;
        if (/auto|scroll|overlay/i.test(oy)) return el;
      }
    }
    return null;
  }

  function monthOption(select, target) {
    if (select.options.length !== 12) return null
    const options = Array.from(select.options)
    const byText = options.filter(o=>MONTH_SYNONYMS[target-1].includes(norm(o.text || o.label)))
    if (byText.length === 1) return byText[0].disabled ? null : byText[0]
    const base = options.some(o=>o.value === '0') ? 0 : 1
    if (!options.every((o,i) => /^\d+$/.test(o.value) && Number(o.value) === i + base)) return null
    return options[target - 1].disabled ? null : options[target-1]
  }
  function cellDate(cell) {
    for (const el of [cell, ...cell.querySelectorAll('[data-date],[data-ymd],[data-value],[datetime],[title],[aria-label]')]) {
      for (const key of ['data-date','data-ymd','datetime','data-value','title','aria-label']) {
        const text = el.getAttribute(key)
        if (!text) continue
        const match = text.match(/\d{4}\s*[-./年]\s*\d{1,2}(?:\s*[-./月]\s*\d{1,2}\s*[日号]?)?|\b\d{8}\b/)
        const parsed = parseDateParts(match?.[0] || text)
        if (parsed?.day) return parsed
        if (parsed && /^\d{4}[-./年]\d{1,2}月?$/.test(text)) return parsed
        const en = text.match(/(?:^|\W)([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i)
        if (en) {
          const m = parseHeaderMonth(en[1])
          if (m) return parseDateParts([en[3],m,en[2]].join('-'))
        }
      }
    }
    return null
  }
  function parseDateParts(raw) {
    if (globalThis.applyMateVerify) return globalThis.applyMateVerify.parse(raw)

    const m = String(raw || '').trim().match(DATE_RE);
    if (!m) return null;
    const year = Number(m[1]), month = Number(m[2]), day = m[3] ? Number(m[3]) : null;
    if (year < 1950 || year > 2099 || month < 1 || month > 12 || (day !== null && (day < 1 || day > 31))) return null;
    return {
      year, month, day,
      ym: `${year}-${String(month).padStart(2, '0')}`,
      ymd: day ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : null,
    };
  }

  function parseHeaderMonth(txt) {
    const zh = txt.match(/(?:^|\D)(1[0-2]|0?[1-9])\s*月/);
    if (zh) return Number(zh[1]);
    const iso = txt.match(/(?:19|20)\d{2}\s*[-./]\s*(1[0-2]|0?[1-9])(?:\D|$)/);
    if (iso) return Number(iso[1]);
    const chinese = txt.match(/(十一|十二|[一二三四五六七八九十])月/)
    if (chinese) return MONTH_SYNONYMS.findIndex(g=>g.includes(chinese[0])) + 1
    const low = txt.toLowerCase();
    for (let i = 0; i < 12; i++) {
      for (const tok of MONTH_SYNONYMS[i]) {
        if (/^[a-z]{3,}$/.test(tok) && new RegExp(`\\b${tok}\\b`).test(low)) return i + 1;
      }
    }
    return null;
  }

  // Zero-class-name Calendar Overlay Distiller: produces BOTH structured sub-panel metadata
  // AND a tiny 15-40 line [pN] outline for universal AI calendar planning fallback!
  function distillCalendar(overlayEl) {
    const nodeMap = new Map();
    const outline = [];
    let seq = 0;
    const reg = (el) => {
      if (seq >= 150) return null;
      const id = 'p' + (++seq);
      nodeMap.set(id, el);
      return id;
    };

    // Split multi-panel calendars (e.g. 2-panel RangePicker) purely by visible <table>s or side-by-side grids!
    const tables = [...overlayEl.querySelectorAll('table,[role="grid"]')].filter(t =>
      visible(t) && t.querySelectorAll('td,[role="gridcell"]').length >= 6
    );
    const subPanels = [];
    if (tables.length >= 2) {
      for (const tbl of tables) {
        // Walk up from each table until its ancestor does NOT contain the other tables -> exact sub-panel root!
        let root = tbl;
        while (root.parentElement && root.parentElement !== overlayEl) {
          const p = root.parentElement;
          if (tables.some(other => other !== tbl && p.contains(other))) break;
          root = p;
        }
        if (!subPanels.includes(root)) subPanels.push(root);
      }
    }
    if (!subPanels.length) subPanels.push(overlayEl);

    const panels = subPanels.map((sp, pIdx) => {
      if (subPanels.length > 1) outline.push(`## 面板 ${pIdx + 1}`);
      const spRect = sp.getBoundingClientRect();
      const midX = spRect.left + spRect.width / 2;

      // Native <select> year/month controls
      const selects = [...sp.querySelectorAll('select')].filter(interactive);

      // Extract header text (elements above the main cell grid/table)
      const tbl = sp.querySelector('table,[role="grid"]');
      // Fallback for 100% div/CSS-grid custom calendars (zero <table>, zero role="gridcell")!
      let divCells = [];
      let divGridTop = null;
      if (!tbl) {
        const isCellTxt = (t) =>
          /^(?:19|20)\d{2}年?$/.test(t) ||
          MONTH_SYNONYMS.some(syns => syns.includes(norm(t)) && !/^\d{1,2}$/.test(t)) ||
          /^(0?[1-9]|[12]\d|3[01])(?:日|号)?$/.test(t);
        const byParent = new Map();
        const cw = document.createTreeWalker(sp, NodeFilter.SHOW_ELEMENT);
        let cn, cSeen = 0;
        while ((cn = cw.nextNode()) && cSeen < 700) {
          cSeen++;
          if (!interactive(cn) || cn.childElementCount > 2) continue;
          const t = (cn.textContent || '').replace(/\s+/g, ' ').trim();
          if (!isCellTxt(t)) continue;
          const p = cn.parentElement;
          if (!p || p === sp && sp.childElementCount <= 3) continue;
          if (!byParent.has(p)) byParent.set(p, []);
          byParent.get(p).push(cn);
        }
        let bestList = [];
        for (const [, list] of byParent) {
          const clean = list.filter(x => !list.some(o => o !== x && o.contains(x)));
          if (clean.length >= 4 && clean.length > bestList.length) bestList = clean;
        }
        // A calendar may render one sibling container per week.
        const weeks = [...byParent].filter(([,row])=>row.length >= 4 && row.length <= 7 &&
          row.every(n=>/^\d{1,2}(?:日|号)?$/.test(norm(n.textContent))))
        for (const [week] of weeks) {
          const cells = weeks.filter(([n])=>n.parentElement === week.parentElement).flatMap(([,row])=>row)
          if (cells.length >= 20 && cells.length > bestList.length) bestList = cells
        }
        if (bestList.length >= 4) {
          divCells = bestList;
          divGridTop = Math.min(...bestList.map(x => x.getBoundingClientRect().top));
        }
      }
      const tblTop = tbl ? tbl.getBoundingClientRect().top : (divGridTop !== null ? divGridTop : spRect.top + 48);

      const headerTexts = [];
      const headerButtons = [];
      const divCellSet = new Set(divCells);
      const walker = document.createTreeWalker(sp, NodeFilter.SHOW_ELEMENT);
      let n, seen = 0;
      while ((n = walker.nextNode()) && seen < 600) {
        seen++;
        if (!visible(n) || (tbl && tbl.contains(n)) || n.closest('select') || divCellSet.has(n)) continue;
        const r = n.getBoundingClientRect();
        if (r.top > tblTop - 2) continue;
        const st = n.ownerDocument.defaultView.getComputedStyle(n);
        const isBtn = n.matches('button,[role="button"],a:not([href^="http"])') ||
          (st.cursor === 'pointer' && n.childElementCount <= 2 && r.width <= 120 && r.height <= 44);
        const txt = (n.textContent || '').replace(/\s+/g, ' ').trim();
        const hint = (n.getAttribute('title') || n.getAttribute('aria-label') || '').trim();
        if (isBtn && interactive(n) && !n.querySelector('button,[role="button"]')) {
          headerButtons.push({ el: n, txt, hint, r, side: r.left + r.width / 2 < midX ? 'left' : 'right' });
        } else if (n.childElementCount === 0 && txt) {
          headerTexts.push(txt);
        }
      }
      // Deduplicate nested header buttons
      const uniqBtns = headerButtons.filter(b => !headerButtons.some(o => o !== b && o.el.contains(b.el)));
      const headerJoined = [...headerTexts, ...uniqBtns.map(b => b.txt)].join(' ');
      const ym = headerJoined.match(/(?:^|\D)(19\d{2}|20\d{2})(?:\D|$)/);
      let year = ym ? Number(ym[1]) : null;
      let month = parseHeaderMonth(headerJoined)
      for (const sel of selects) {
        const current = sel.options[sel.selectedIndex]
        if (!current) continue
        const shownYear = String(current.text).match(/^((?:19|20)\d{2})年?$/)
        if (shownYear) year = Number(shownYear[1])
        if (!shownYear && sel.options.length === 12) {
          const idx = MONTH_SYNONYMS.findIndex((_,i) => monthOption(sel,i+1) === current)
          if (idx >= 0) month = idx+1
        }
      }

      // Classify navigation arrows purely by text/title/aria/symbol & side (ZERO framework classes!)
      const prevYearBtns = [], nextYearBtns = [], prevMonthBtns = [], nextMonthBtns = [], yearSelectBtns = [], monthSelectBtns = [];
      const rawLeftIcons = [], rawRightIcons = [];
      for (const b of uniqBtns) {
        const comb = `${b.txt} ${b.hint} ${typeof b.el.className === 'string' ? b.el.className : ''}`;
        if (/^(?:19|20)\d{2}\s*年?$/.test(b.txt)) { yearSelectBtns.push(b.el); continue; }
        if (/^(?:1[0-2]|0?[1-9])\s*月$/.test(b.txt)) { monthSelectBtns.push(b.el); continue; }
        if (/上一年|前一年|previous year|prev.?year|super.?prev|d-arrow-left|^[«‹]{2}$|^«$/i.test(comb)) { prevYearBtns.push(b.el); continue; }
        if (/下一年|后一年|next year|next.?year|super.?next|d-arrow-right|^[»›]{2}$|^»$/i.test(comb)) { nextYearBtns.push(b.el); continue; }
        if (/上个?月|前个?月|previous month|prev.?month|arrow-left|^[‹<]$/i.test(comb.trim())) { prevMonthBtns.push(b.el); continue; }
        if (/下个?月|后个?月|next month|next.?month|arrow-right|^[›>]$/i.test(comb.trim())) { nextMonthBtns.push(b.el); continue; }
        // Pure icon buttons (no visible text and no title/aria-label) -> classify by universal header geometry!
        if (!b.txt && !b.hint) {
          if (b.side === 'left') rawLeftIcons.push(b);
          else rawRightIcons.push(b);
        }
      }
      // Emit header buttons into outline (with outer/inner icon position hints so AI never guesses blindly)
      rawLeftIcons.sort((a, b) => a.r.left - b.r.left);
      rawRightIcons.sort((a, b) => a.r.left - b.r.left);
      const iconRoleHint = new Map();
      if (rawLeftIcons.length >= 2) {
        iconRoleHint.set(rawLeftIcons[0].el, '左外侧图标(可能上一年)');
        iconRoleHint.set(rawLeftIcons[1].el, '左内侧图标(可能上个月)');
      } else if (rawLeftIcons.length === 1) {
        iconRoleHint.set(rawLeftIcons[0].el, '左侧图标');
      }
      if (rawRightIcons.length >= 2) {
        iconRoleHint.set(rawRightIcons[0].el, '右内侧图标(可能下个月)');
        iconRoleHint.set(rawRightIcons[1].el, '右外侧图标(可能下一年)');
      } else if (rawRightIcons.length === 1) {
        iconRoleHint.set(rawRightIcons[0].el, '右侧图标');
      }
      for (const b of uniqBtns) {
        const id = reg(b.el);
        const label = (b.txt || b.hint || iconRoleHint.get(b.el) || '图标按钮').slice(0, 40);
        if (id) outline.push(`  [${id}] btn(${b.side}) "${label}"`);
      }
      if (year !== null) outline.push(`  header: ${year}年${month ? ` ${month}月` : ''}`);

      // Extract cells (dated, year-grid, month-grid, day-grid) purely by cell text & attributes!
      let rawCells = [...(tbl || sp).querySelectorAll('td,[role="gridcell"]')].filter(c =>
        interactive(c) && !c.querySelector('td')
      );
      if (!rawCells.length && divCells.length) rawCells = divCells;
      // Use the dominant labelled month, never the first visible adjacent-month cell.
      const dates = new Map(rawCells.map(c => [c, cellDate(c)]))
      const monthCounts = new Map()
      for (const date of dates.values()) if (date?.day) monthCounts.set(date.ym, (monthCounts.get(date.ym) || 0) + 1)
      const dominant = [...monthCounts.entries()].sort((a,b) => b[1]-a[1])
      if (dominant.length && dominant[0][1] >= 10 && dominant[0][1] > (dominant[1]?.[1] || 0)) {
        const inferred = parseDateParts(dominant[0][0])
        year ??= inferred.year
        month ??= inferred.month
      }
      // On an unlabelled six-week grid, the contiguous 1..last-day run is the current month.
      const digits = rawCells.map(c=>Number(norm(c.textContent).replace(/[日号]$/,'')))
      const daysInMonth = year && month ? new Date(Date.UTC(year,month,0)).getUTCDate() : 0
      const first = digits.indexOf(1)
      const continuous = first >= 0 && daysInMonth && digits.length >= first + daysInMonth &&
        digits.slice(first,first+daysInMonth).every((d,i)=>d === i+1)
      const datedCells = [], yearCells = [], monthCells = [], dayCells = [];
      for (const c of rawCells) {
        const clickable = c.querySelector('a:not([href^="http"]),button,[role="button"]') || c;
        const txt = (c.textContent || '').replace(/\s+/g, ' ').trim();
        if (clickable !== c && !interactive(clickable)) continue
        if (c.matches('[data-outside=true],[data-outside-month=true],[data-other-month=true]') ||
            /prev-month|next-month|last-month|out-view|other-month|outside-month|outsideMonth/i.test(c.className || '')) continue
        const titleDate = dates.get(c)
        if (titleDate?.day && ((month && month !== titleDate.month) || (year && year !== titleDate.year))) continue
        if (titleDate) {
          datedCells.push({ el: clickable, cell: c, parsed: titleDate, txt });
        }
        if (/^(?:19|20)\d{2}年?$/.test(txt)) {
          const val = Number(txt.replace(/\D/g, ''));
          const id = reg(clickable);
          if (id) outline.push(`  [${id}] year "${txt}"`);
          yearCells.push({ el: clickable, year: val, txt });
          continue;
        }
        const mIdx = MONTH_SYNONYMS.findIndex(syns => syns.includes(norm(txt)));
        const monthGrid = rawCells.length === 12 && digits.every((d,i) => d === i+1) && !monthCounts.size
        if (mIdx >= 0 && (monthGrid || !/^\d{1,2}$/.test(txt))) {
          const id = reg(clickable);
          if (id) outline.push(`  [${id}] month "${txt}"`);
          monthCells.push({ el: clickable, month: mIdx + 1, txt });
          continue;
        }
        const number = txt.match(/^(0?[1-9]|[12]\d|3[01])(?:日|号)?$/)
        if (number || titleDate?.day) {
          const index = rawCells.indexOf(c)
          if (continuous && (index < first || index >= first + daysInMonth)) continue
          const day = titleDate?.day || Number(number[1])
          dayCells.push({el:clickable, day, txt, parsed:titleDate?.day ? titleDate : null})
        }
      }
      // Apply geometric fallback for pure unlabeled icon arrows once grid type (month/year vs day) is known!
      const isCoarseGrid = monthCells.length >= 6 || yearCells.length >= 6;
      if (rawLeftIcons.length >= 2) {
        if (!prevYearBtns.length) prevYearBtns.push(rawLeftIcons[0].el);
        if (!prevMonthBtns.length) prevMonthBtns.push(rawLeftIcons[1].el);
      } else if (rawLeftIcons.length === 1) {
        if (isCoarseGrid && !prevYearBtns.length) prevYearBtns.push(rawLeftIcons[0].el);
        else if (!isCoarseGrid && !prevMonthBtns.length) prevMonthBtns.push(rawLeftIcons[0].el);
      }
      if (rawRightIcons.length >= 2) {
        if (!nextMonthBtns.length) nextMonthBtns.push(rawRightIcons[0].el);
        if (!nextYearBtns.length) nextYearBtns.push(rawRightIcons[1].el);
      } else if (rawRightIcons.length === 1) {
        if (isCoarseGrid && !nextYearBtns.length) nextYearBtns.push(rawRightIcons[0].el);
        else if (!isCoarseGrid && !nextMonthBtns.length) nextMonthBtns.push(rawRightIcons[0].el);
      }

      // Emit compact day summary in outline (avoid flooding outline with 31 lines unless needed)
      if (dayCells.length && !monthCells.length && !yearCells.length) {
        const sample = dayCells.slice(0, 31);
        const ids = sample.map(d => {
          const id = reg(d.el);
          return id ? `[${id}]${d.day}` : null;
        }).filter(Boolean);
        if (ids.length) outline.push(`  days: ${ids.join(' ')}`);
      }

      return {
        sp, year, month, selects,
        prevYearBtns, nextYearBtns, prevMonthBtns, nextMonthBtns, yearSelectBtns, monthSelectBtns,
        datedCells, yearCells, monthCells, dayCells,
      };
    });

    // Extract footer/action buttons inside the calendar overlay (至今 / 确定 / 今天) outside cell grids!
    const presentBtns = [], confirmBtns = [], todayBtns = [];
    const seenFooter = new Set();
    const fWalker = document.createTreeWalker(overlayEl, NodeFilter.SHOW_ELEMENT);
    let fn, fSeen = 0;
    while ((fn = fWalker.nextNode()) && fSeen < 800) {
      fSeen++;
      if (!interactive(fn) || fn.closest('table,[role="grid"]')) continue;
      if (fn.querySelector('button,[role="button"],a:not([href^="http"])')) continue;
      const st = fn.ownerDocument.defaultView.getComputedStyle(fn);
      const isCtrl = fn.matches('button,[role="button"],a:not([href^="http"]),label,input[type="checkbox"]') ||
        (st.cursor === 'pointer' && fn.childElementCount <= 2);
      if (!isCtrl) continue;
      const txt = (fn.textContent || fn.getAttribute('aria-label') || fn.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
      if (!txt || txt.length > 16 || seenFooter.has(fn)) continue;
      if (/^(?:至今|现在|在读|在职|目前|present|now|current)$/i.test(txt)) {
        seenFooter.add(fn);
        presentBtns.push(fn);
        const id = reg(fn);
        if (id) outline.push(`  [${id}] footer "${txt}"`);
      } else if (/^(?:确定|确认|完成|ok|confirm)$/i.test(txt)) {
        seenFooter.add(fn);
        confirmBtns.push(fn);
        const id = reg(fn);
        if (id) outline.push(`  [${id}] footer "${txt}"`);
      } else if (/^(?:今天|此刻|本月|today)$/i.test(txt)) {
        seenFooter.add(fn);
        todayBtns.push(fn);
        const id = reg(fn);
        if (id) outline.push(`  [${id}] footer "${txt}"`);
      }
    }

    return {
      panels,
      presentBtns,
      confirmBtns,
      todayBtns,
      outline: outline.slice(0, 150),
      nodeIds: [...nodeMap.keys()],
      nodeMap,
    };
  }

  globalThis.applyMateOverlay = {
    visible,
    interactive,
    fireRealClick,
    captureOverlayDiff,
    extractOptions,
    findScroller,
    distillCalendar,
    monthOption,
    parseDateParts,
    MONTH_SYNONYMS,
  };
})();

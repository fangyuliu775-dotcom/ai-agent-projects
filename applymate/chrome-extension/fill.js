'use strict'

// Serialized into the extension's isolated world. Return only status codes & public option labels, never website answers.
async function interactWithForm(items, expires, url, undoId, overwrite = true, preserveUndo = false) {
  const inspect = globalThis.applyMateTargets
  const targets = inspect?.(true)
  if (!targets || location.href !== url || Date.now() >= expires) return null
  if (!items) return globalThis.applyMateUndo?.(undoId) ?? null
  if (!preserveUndo) delete globalThis.applyMateUndo
  const { bind, existing } = globalThis.applyMateRows
  // V3 decisions are already bound to a specific record and control. Preserve legacy
  // row reassignment only for older plans without record metadata.
  const fixed = items.filter(i => i.confirmed || i.record_path)
  const binding = bind(items.filter(i => !fixed.includes(i)), targets, overwrite)
  if (fixed.length) {
    const map = new Map([...binding.items, ...fixed].map(i => [i.field_key, i]))
    binding.items = [...map.values()].sort((a,b) => items.indexOf(a) - items.indexOf(b))
  }
  items = binding.items
  const task = globalThis.applyMateTask
  let undoing = false
  const initial = globalThis.applyMateInspect().result.fields
  const checks = new Map()
  const verifier = globalThis.applyMateVerify
  const audit = verifier.begin(undoId)
  const locked = new Set(items.filter(i => i.confirmed).map(i => i.field_key))
  const unresolvedDropdowns = []
  const unresolvedCalendars = []
  const ov = globalThis.applyMateOverlay
  const pause = async (ms) => {
    await new Promise((resolve) => setTimeout(resolve, ms))
    if (!(await task.check())) throw Error()
  }

  function control({ field, elements }, lines) {
    const el = elements[0]
    const choice = ['radio', 'checkbox'].includes(field.type)
    if (
      !el ||
      elements.some(
        (e) =>
          !e?.isConnected ||
          e.readOnly ||
          e.matches(':disabled, [aria-disabled="true"], [aria-readonly="true"]'),
      )
    )
      return
    if (field.type === 'textarea' && el.isContentEditable && !el.querySelector('*')) {
      const desired = lines.join('\n')
      return {
        read: () => el.textContent,
        desired,
        write: (v = desired) => {
          if (!live() || el.querySelector('*')) throw Error()
          el.textContent = v
          el.dispatchEvent(
            new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText' }),
          )
        },
      }
    }
    if (choice) {
      if (
        elements.length === 1 &&
        el.matches('[role=switch][aria-checked]') &&
        displayed(el) &&
        !el.querySelector('a,textarea,[contenteditable]')
      ) {
        if (lines.length !== 1) return
        const v = norm(lines[0])
        const optNorm = field.options[0] ? norm(field.options[0].label) : ''
        let want = null
        if (v === optNorm || ['是', '开启', '已开启', '接受', '同意', '有', 'true', 'yes', 'on', '1'].includes(v)) want = true
        else if (['否', '关闭', '未开启', '不接受', '不同意', '无', 'false', 'no', 'off', '0'].includes(v)) want = false
        if (want === null) return
        return {
          desired: [want],
          read: () => [el.getAttribute('aria-checked') === 'true'],
          custom: true,
          write: () => {
            if ((el.getAttribute('aria-checked') === 'true') !== want && !click(el)) throw Error()
          },
        }
      }
      if (
        elements.every(
          (e) =>
            e.matches('[aria-pressed="true"],[aria-pressed="false"]') &&
            displayed(e) &&
            !e.querySelector('button,a,input,[contenteditable]'),
        )
      ) {
        const chosen = field.options.map((o) => lines.some((l) => equivalent(field, o.label, l)))
        if (chosen.filter(Boolean).length !== lines.length || (field.type === 'radio' && lines.length !== 1))
          return
        return {
          desired: chosen,
          read: () => elements.map((e) => e.getAttribute('aria-pressed') === 'true'),
          custom: true,
          write: () =>
            elements.forEach((e, i) => {
              if (
                (field.type === 'checkbox' || chosen[i]) &&
                (e.getAttribute('aria-pressed') === 'true') !== chosen[i] &&
                !click(e)
              )
                throw Error()
            }),
        }
      }
      if (
        elements.every(
          (e) =>
            e.matches(`[role=${field.type}][aria-checked]`) &&
            displayed(e) &&
            !e.querySelector('button,a,input,[contenteditable]'),
        )
      ) {
        const chosen = field.options.map((o) => lines.some((l) => equivalent(field, o.label, l)))
        if (chosen.filter(Boolean).length !== lines.length || (field.type === 'radio' && lines.length !== 1))
          return
        return {
          desired: chosen,
          read: () => elements.map((e) => e.getAttribute('aria-checked') === 'true'),
          custom: true,
          write: () =>
            elements.forEach((e, i) => {
              if (
                (field.type === 'checkbox' || chosen[i]) &&
                (e.getAttribute('aria-checked') === 'true') !== chosen[i] &&
                !click(e)
              )
                throw Error()
            }),
        }
      }
      if (elements.some((e) => !e.matches('input') || e.type !== field.type)) return
      if (field.type === 'radio') {
        if (lines.length !== 1) return
        if (el.name) {
          const siblings = [...el.getRootNode().querySelectorAll('input[type="radio"]')].filter(
            (n) => n.name === el.name && n.form === el.form,
          )
          if (siblings.some((n) => !elements.includes(n))) return
        }
      }
      const exactDesired = field.options.map((o) => lines.includes(o.label))
      const desired = exactDesired.filter(Boolean).length === lines.length
        ? exactDesired
        : field.options.map((o) => lines.some((l) => equivalent(field, o.label, l)))
      if (desired.filter(Boolean).length !== lines.length) return
      const shellFor = (n) => {
        const visiblyInteractive =
          displayed(n) &&
          n.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) &&
          [...n.getClientRects()].some((r) => r.width > 1 && r.height > 1)
        if (visiblyInteractive) return null
        const wrapSel = globalThis.applyMateAdapters?.choiceWrapperSelector
        const cand = n.closest('label') ||
          (n.id && n.getRootNode().querySelector(`label[for="${CSS.escape(n.id)}"]`)) ||
          (wrapSel && n.closest(wrapSel))
        return cand && displayed(cand) ? cand : null
      }
      return {
        read: () => elements.map((n) => n.checked),
        desired,
        write: (values = desired) =>
          elements.forEach((n, i) => {
            if (n.checked !== values[i] && (n.type === 'checkbox' || values[i] || !values.some(Boolean))) {
              const shell = shellFor(n)
              if (shell) {
                globalThis.applyMateOwnWrite = n
                try {
                  click(shell)
                  if (n.checked !== values[i]) set(n, 'checked', values[i])
                } finally {
                  delete globalThis.applyMateOwnWrite
                }
              } else {
                set(n, 'checked', values[i])
              }
            }
          }),
      }
    }
    if (field.type === 'select') {
      if (!el.matches('select') || (!el.multiple && lines.length !== 1)) return
      const label = (o) => o.getAttribute('label') || o.getAttribute('aria-label') || o.text
      const available = [...el.options].filter(o => o.value && !o.matches(':disabled,[hidden],[aria-hidden=true]'))
      const matches = []
      for (const wanted of lines) {
        let hits = available.filter(o => norm(label(o)) === norm(wanted))
        if (!hits.length && !locked.has(field.field_key)) hits = available.filter(o => equivalent(field, label(o), wanted))
        if (hits.length !== 1 || matches.includes(hits[0])) return
        matches.push(hits[0])
      }
      if (el.multiple) {
        const all = [...el.options]
        const desired = all.map(o => matches.includes(o))
        return {
          desired, read: () => all.map((o, i) => el.options[i] === o ? o.selected : null),
          write: (values = desired) => {
            if (all.some((o, i) => el.options[i] !== o)) throw Error()
            all.forEach((o, i) => { o.selected = values[i] })
            for (const event of ['input', 'change']) el.dispatchEvent(new Event(event, { bubbles: true }))
          },
        }
      }
      if (
        matches.length !== 1 ||
        matches[0].matches(':disabled,[hidden],[aria-hidden="true"]') ||
        !matches[0].value
      )
        return
      const desired = matches[0]
      return {
        read: () => el.options[el.selectedIndex],
        desired,
        write: (value = desired) => {
          if (value && el.options[value.index] !== value) throw Error()
          set(el, 'selectedIndex', value?.index ?? -1)
        },
      }
    }
    if (
      !(el.matches('textarea') && field.type === 'textarea') &&
      !(
        el.matches('input') &&
        ['email', 'text', 'tel', 'url', 'number', 'month', 'date'].includes(el.type) &&
        (el.type === (field.native_type || field.type) || el.type === 'text')
      )
    )
      return
    const desired = lines.join(el.matches('textarea') ? '\n' : '、')
    const trial = el.cloneNode(false)
    trial.value = desired
    if (
      trial.value !== desired ||
      !trial.validity.valid ||
      (el.maxLength >= 0 && desired.length > el.maxLength) ||
      desired.length < el.minLength
    )
      return
    return {
      read: () => el.value,
      desired,
      write: (value = desired) => set(el, 'value', value),
    }
  }
  function set(el, key, value) {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), key)?.set
    if (!setter || !el.isConnected || Date.now() >= expires || location.href !== url) throw Error()
    globalThis.applyMateOwnWrite = el
    try {
      setter.call(el, value)
      for (const event of ['input', 'change'])
        el.dispatchEvent(new Event(event, { bubbles: true, composed: true }))
    } finally {
      delete globalThis.applyMateOwnWrite
    }
  }
  const results = Object.fromEntries([
    ...binding.skipped,
    ...items.map((item) => [item.field_key, 'changed']),
  ])
  const written = []
  const pendingDates = []
  const same = (a, b) => (Array.isArray(a) ? JSON.stringify(a) === JSON.stringify(b) : a === b)
  const untouched = (target) => target.elements.every((el) => el?.isConnected && !target.edited.has(el))
  const live = () =>
    (undoing || task.live()) &&
    location.href === url &&
    inspect === globalThis.applyMateTargets &&
    Date.now() < expires
  const norm = (value) => (value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
  const rawOptionText = (n) =>
    (
      n.getAttribute('aria-label') ||
      n.querySelector(
        '.ant-cascader-menu-item-content,.el-cascader-node__label,.ant-select-item-option-content,.semi-select-option-text,.arco-select-option-content',
      )?.textContent ||
      n.textContent ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160)
  const optionLabel = (n) => norm(rawOptionText(n))
  const academic = (field) => /专业|学科|门类|一级学科/.test(field.label)
  function stripGeo(s) {
    return s.length > 2 ? s.replace(/(?:特别行政区|自治区|市|省)$/, '') : s
  }
  function equivalent(field, actual, desired) {
    const a = norm(actual),
      b = norm(desired)
    if (!a || !b) return false
    if (a === b) return true
    if (locked.has(field.field_key)) return false
    if (academic(field) && a.replace(/^[（(【\[]?\d{2,7}[tk]*[）)】\]]?[.、:：\s-]*/, '') === b) return true
    const synonymGroups = [
      ['硕士', '硕士研究生', '硕士学位', 'master'],
      ['博士', '博士研究生', '博士学位', 'phd', 'doctor'],
      ['本科', '本科生', '大学本科', 'bachelor'],
      ['专科', '大专', '专科生', '高职', 'college'],
      ['高中', '高中学历'],
      ['全日制', '统招全日制', '全日制统招'],
      ['男', '男性', 'male'],
      ['女', '女性', 'female'],
      ['是', 'true', 'yes'],
      ['否', 'false', 'no'],
      ['中国', '中华人民共和国', 'china'],
      ['中文', '汉语', '普通话', 'chinese'],
      ['英语', '英文', 'english'],
    ]
    if (synonymGroups.some((grp) => grp.includes(a) && grp.includes(b))) return true
    if (/城市|地点|省市|地区|籍贯|city|location/i.test(field.label) && stripGeo(a) && stripGeo(a) === stripGeo(b)) return true
    return false
  }
  const blocked =
    'a[href]:not([href^="#"]):not([href^="javascript:"]),button[type=submit],[hidden],[aria-hidden=true],[aria-disabled=true],:disabled,[inert],.is-disabled,.ant-select-item-option-disabled,.ant-select-dropdown-menu-item-disabled,.ant-cascader-menu-item-disabled,.ant-calendar-disabled-cell'
  const displayed = (n) =>
    !!n?.getClientRects().length && n.checkVisibility({ checkVisibilityCSS: true }) && !n.closest(blocked)
  const popup =
    '.ant-select-dropdown,.ant-cascader-menus,.ant-cascader-dropdown,.el-select-dropdown,.el-select-v2__dropdown,.el-cascader-panel,.el-popper,.arco-select-popup,.arco-select-dropdown,.arco-trigger-popup,.semi-select-option-list,.semi-popover,.semi-portal-inner,.ivu-select-dropdown,.t-select__dropdown,.n-base-select-menu,.ud__select__popup,.atsx-select-dropdown,.ks-select-dropdown,.k-select-dropdown,.byted-select-popup,.moka-select-dropdown,[role=listbox],[data-listbox],.dropdown-menu,[class*="select-dropdown" i],[class*="select-popup" i],[class*="select-popper" i],[class*="option-list" i],[class*="select-menu" i],[class*="dropdown-panel" i]'
  const choiceSelector =
    '[role=option],[role=treeitem],.ant-select-item-option,.ant-select-dropdown-menu-item,.ant-cascader-menu-item,.el-select-dropdown__item,.el-select-v2__dropdown-item,.el-cascader-node,.semi-select-option,.arco-select-option,.ivu-select-item,.t-select-option,.n-base-select-option,.ud__select__option,.atsx-select-item-option,[data-option],[class$="-option"],[class*="dropdown__item"],[class*="dropdown-item"],[class*="select-item"]'
  function owned(el) {
    const nodes = [el, ...el.querySelectorAll('[aria-controls],[aria-owns]')]
    return [
      ...new Set(
        nodes
          .flatMap((n) =>
            ['aria-controls', 'aria-owns'].flatMap((key) =>
              (n.getAttribute(key) || '')
                .split(/\s+/)
                .filter(Boolean)
                .map((id) => n.getRootNode().getElementById(id)),
            ),
          )
          .filter(Boolean)
          .map((n) => n.closest(popup) || n),
      ),
    ]
  }
  function openPopups(el) {
    const root = el.getRootNode()
    const cands = new Set(
      [...root.querySelectorAll(popup)].filter(
        (n) =>
          displayed(n) &&
          !n.matches(choiceSelector) &&
          !n.closest('nav,aside,footer,[role="alertdialog"]') &&
          !n.parentElement?.closest(popup) &&
          !!n.querySelector(choiceSelector),
      ),
    )
    // Generic fallback for custom portals without known wrapper class names or role="option"
    for (const opt of root.querySelectorAll(choiceSelector)) {
      if (!displayed(opt) || opt.closest(popup + ',select,datalist,nav,aside,footer')) continue
      const p = opt.parentElement
      if (p && !p.matches('body,form,main,section') && !p.closest('nav,aside,footer')) cands.add(p)
    }
    return [...cands].filter((n) => ![...cands].some((other) => other !== n && n.contains(other)))
  }
  function click(n) {
    if (!displayed(n) || !live()) return false
    const view = n.ownerDocument.defaultView
    const init = { bubbles: true, cancelable: true, view }
    try {
      n.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true }))
    } catch { /* PointerEvent optional */ }
    if (!n.isConnected) return true
    n.dispatchEvent(new MouseEvent('mousedown', init))
    if (!n.isConnected) return true
    try {
      n.dispatchEvent(new PointerEvent('pointerup', { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true }))
    } catch { /* PointerEvent optional */ }
    if (!n.isConnected) return true
    n.dispatchEvent(new MouseEvent('mouseup', init))
    if (n.isConnected) n.click()
    return true
  }
  async function choose(target, lines, path) {
    const {
      field,
      elements: [el],
    } = target
    const isMulti = field.multiple ||
      el.matches(
        '[aria-multiselectable=true],.ant-select-multiple,.el-select--multiple,.arco-select-multiple,.semi-select-multiple,.t-select-input--multiple,.n-select--multiple',
      ) || !!el.querySelector('.el-select__tags,.ant-select-selection-overflow,[aria-multiselectable=true]')
    if (
      !lines.length ||
      (!isMulti && lines.length !== 1) ||
      el.closest(blocked) ||
      el.querySelector('a[href]:not([href^="#"]),button[type=submit],input[type=file],input[type=password]')
    )
      return 'unsupported'
    const input = el.matches('input') ? el : el.querySelector('input:not([type=hidden])')
    let label = lines[0]
    const diff = ov ? ov.captureOverlayDiff(el) : null
    const previous = openPopups(el)
    const wasExpanded =
      el.matches('[aria-expanded=true],.ant-select-open') || !!el.querySelector('[aria-expanded=true]')
    const roots = () => {
      const explicit = owned(el).filter(displayed)
      const diffNew = diff ? diff.findNew() : []
      const nowOpen = openPopups(el)
      const fresh = nowOpen.filter((n) => !previous.includes(n))
      const combined = [...new Set(explicit.length ? explicit : [...diffNew, ...fresh])]
      if (combined.length > 1 && !combined.every(n => n === combined[0] || combined[0].contains(n) || n.contains(combined[0]))) return [el]
      if (combined.length || field.type === 'listbox') return [...new Set([el, ...combined])]
      if (wasExpanded) {
        const diffAny = diff ? diff.findAnyOpen(false) : []
        if (diffAny.length) return [el, diffAny[0]]
        if (nowOpen.length === 1) return [el, nowOpen[0]]
      }
      return [el]
    }
    const options = () => {
      const rts = roots()
      const overlayNodes = rts.slice(1)
      // Prefer universal zero-class-name structural option extractor on newly appeared overlays!
      if (ov && overlayNodes.length) {
        const structOpts = overlayNodes.flatMap((root) => ov.extractOptions(root).options)
        if (structOpts.length) return [...new Set(structOpts)]
      }
      return [...new Set(rts.flatMap((root) => [...root.querySelectorAll(choiceSelector)]))].filter(
        (n) =>
          displayed(n) &&
          !n.querySelector('input:not([type=checkbox]),textarea,button,a[href]:not([href^="#"]),[contenteditable]') &&
          !n.parentElement.closest(choiceSelector),
      )
    }
    const isBranchNode = (n) =>
      n.matches('[aria-expanded=false],[aria-haspopup=menu],.ant-cascader-menu-item-expand') ||
      !!n.querySelector('.el-cascader-node__postfix,.ant-cascader-menu-item-expand-icon,[class*="expand-icon" i]')
    const matches = (nodes, value) => {
      const want = norm(value)
      const exact = nodes.filter((n) => optionLabel(n) === want)
      if (exact.length) return exact
      const eq = nodes.filter((n) => equivalent(field, optionLabel(n), value))
      if (eq.length) return eq
      return []
    }
    const isMatchedText = (actual, want) => !!actual && !!want && equivalent(field, actual, want)
    let closedAfterChoice = false
    const selectedTagNodes = () => [
      ...el.querySelectorAll(
        '.ant-select-selection-selected-value,[class*="selection-item" i]:not([class*="remove" i]),.el-select__selected-item,.el-select__tags-text,.ant-cascader-picker-label,.arco-select-view-value,.semi-select-selection-text,.t-select__single,.n-base-selection-input__content,[class~="selected"]',
      ),
    ]
    const selectedTagTexts = () =>
      selectedTagNodes()
        .map((n) => n.textContent.replace(/[×✕✖]\s*$/, '').split(/\s*[/>›]\s*/).pop().trim())
        .filter((t) => t && !/^(?:请选择|请搜索|select\b|choose\b)/i.test(t))
    const isChosenLabel = (want) => {
      const current = selectedTagTexts()
      return (
        current.some((txt) => isMatchedText(txt, want)) ||
        options().some(
          (n) =>
            n.matches('[aria-selected=true],.is-selected,.ant-select-item-option-selected,.ant-select-dropdown-menu-item-selected') &&
            isMatchedText(optionLabel(n), want),
        )
      )
    }
    const hasStaleMulti = () => {
      if (!isMulti) return false
      const current = selectedTagTexts()
      return current.some((txt) => !lines.some((want) => isMatchedText(txt, want)))
    }
    const selected = () => {
      if (isMulti) return lines.every((want) => isChosenLabel(want)) && !hasStaleMulti()
      const current = selectedTagTexts()
      const curExisting = existing(target)
      return (
        (closedAfterChoice && input && isMatchedText(input.value, label)) ||
        (closedAfterChoice && !!curExisting && isMatchedText(curExisting, label)) ||
        current.some((txt) => isMatchedText(txt, label)) ||
        (!input && isMatchedText(el.textContent.split(/\s*[/>›]\s*/).pop(), label)) ||
        options().some(
          (n) =>
            n.matches('[aria-selected=true],.is-selected,.ant-select-item-option-selected,.ant-select-dropdown-menu-item-selected') &&
            isMatchedText(optionLabel(n), label),
        )
      )
    }
    checks.set(field.field_key, () => {
      const tags = selectedTagTexts()
      const marked = [...el.querySelectorAll('[role=option][aria-selected=true],[role=treeitem][aria-selected=true]')]
        .map(rawOptionText)
      const actual = tags.length ? tags : marked
      if (isMulti) return verifier.equalSet(actual, lines, isMatchedText)
      if (actual.length) return actual.length === 1 && isMatchedText(actual[0], label)
      if (el.matches('[aria-expanded=true]') || input?.getAttribute('aria-expanded') === 'true') return false
      // An editable query string alone is never an accepted option.
      if (input && !input.readOnly && !el.querySelector('[data-selected],[aria-selected=true],input[type=hidden][value]:not([value=""])')) return false
      const selectedText = existing(target) || globalThis.applyMateAgentTools?.readControlValue(el) || ''
      const parts = selectedText.split(/\s*[/>›]\s*/).filter(Boolean)
      if (path.length && parts.length > 1 && !path.every((p,i) => isMatchedText(parts[i], p))) return false
      return isMatchedText(parts.at(-1), label)
    })
    let searched = false,
      chosen = false
    let activeSearchInput = null
    if (selected() || (!isMulti && input?.readOnly && isMatchedText(input.value, label))) return 'same'

    // If multi-select has stale chips with explicit close buttons, remove them first when overwriting
    if (isMulti && overwrite && hasStaleMulti()) {
      for (const tagNode of selectedTagNodes()) {
        const txt = tagNode.textContent.replace(/[×✕✖]\s*$/, '').trim()
        if (!txt || lines.some((want) => isMatchedText(txt, want))) continue
        const closeBtn = tagNode.querySelector(
          '.ant-select-selection-item-remove,.el-tag__close,.arco-tag-close-btn,.semi-tag-close,[class*="remove" i],[class*="close" i]',
        )
        if (closeBtn && displayed(closeBtn)) {
          click(closeBtn)
          await pause(55)
        }
      }
    }

    const trigger =
      el.querySelector(
        '.ant-select-selection,.ant-select-selector,.el-select__wrapper,.el-select-v2__wrapper,.el-input__inner,.arco-select-view,.semi-select-selection,.t-input,.n-base-selection,.ivu-select-selection,[class*="selector" i],[class*="select-view" i],[class*="select__wrapper" i],[class*="select-trigger" i],[class*="select-input" i],input[readonly]',
      ) || el
    const isNowOpen = () =>
      el.matches('[aria-expanded=true],.ant-select-open') ||
      !!el.querySelector('[aria-expanded=true]') ||
      (diff ? diff.findNew().length > 0 : false) ||
      openPopups(el).length > previous.length ||
      options().length > 0
    if (field.type !== 'listbox' && !isNowOpen()) {
      el.scrollIntoView?.({ block: 'center', inline: 'nearest' })
      click(trigger)
      await pause(120)
      if (!isNowOpen() && input && input !== trigger && displayed(input)) {
        input.focus?.({ preventScroll: true })
        click(input)
      } else if (!isNowOpen() && el !== trigger && displayed(el)) {
        click(el)
      }
    }
    const check = () => live() && untouched(target) && inspect(true)?.has(field.field_key)
    const findSearchInput = () => {
      const popupInputs = roots()
        .slice(1)
        .flatMap((r) => [...r.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio])')])
      const cands = [input, ...popupInputs].filter(
        (n) =>
          n &&
          n.isConnected &&
          !n.readOnly &&
          !n.disabled &&
          n.matches('input:is([type=text],[type=search],:not([type]))') &&
          !n.matches('[autocomplete=one-time-code],[autocomplete^=cc-]'),
      )
      return cands.find(displayed) || cands[0] || null
    }
    const search = (inp, v) => {
      if (!inp) return
      globalThis.applyMateOwnWrite = inp
      try {
        inp.focus?.({ preventScroll: true })
        const prev = inp.value
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(inp), 'value').set.call(inp, v)
        if (inp._valueTracker) inp._valueTracker.setValue(prev === v ? '' : prev)
        try {
          inp.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: v, inputType: v ? 'insertText' : 'deleteContentBackward' }))
        } catch {
          inp.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
        }
      } finally {
        delete globalThis.applyMateOwnWrite
      }
    }
    const scrollNext = (scrolled) => {
      const rts = roots().slice(1)
      const ovScrollers = ov ? rts.map((r) => ov.findScroller(r)).filter(Boolean) : []
      const lists = [
        ...ovScrollers,
        ...roots().flatMap((root) => [
          root,
          ...root.querySelectorAll(
            '[role=listbox],.rc-virtual-list-holder,.el-scrollbar__wrap,.el-select-dropdown__wrap,[class*=virtual i]',
          ),
        ]),
      ]
      const scrollable = [...new Set(lists)].filter(
        (n) =>
          n !== el &&
          n.clientHeight > 0 &&
          n.scrollHeight > n.clientHeight + 1 &&
          /scroll|auto|overlay/.test(n.ownerDocument.defaultView.getComputedStyle(n).overflowY),
      )
      if (scrollable.length >= 1) {
        const list = scrollable[0],
          count = scrolled.get(list) || 0
        if (!count && list.scrollTop > 0) {
          list.scrollTop = 0
          list.dispatchEvent(new Event('scroll'))
          scrolled.set(list, 1)
          return true
        }
        if (count < 500 && list.scrollTop + list.clientHeight < list.scrollHeight - 1) {
          list.scrollTop += Math.max(1, Math.floor(list.clientHeight * 0.85))
          list.dispatchEvent(new Event('scroll'))
          scrolled.set(list, count + 1)
          return true
        }
      }
      return false
    }
    const collectedLabels = new Set()
    let sawBranches = false
    const recordVisibleOptions = (allNodes) => {
      // For cascaders, prioritize the deepest currently visible column's options
      const cols = roots()
        .slice(1)
        .flatMap((r) => [...r.querySelectorAll('.ant-cascader-menu,.el-cascader-menu,[class*="cascader-menu" i]')])
        .filter(displayed)
      const activeNodes = cols.length > 1
        ? [...cols[cols.length - 1].querySelectorAll(choiceSelector)].filter(displayed)
        : allNodes
      for (const n of activeNodes) {
        if (isBranchNode(n)) sawBranches = true
        const txt = rawOptionText(n)
        if (txt && !/^(?:请选择|加载中|暂无数据|no data|loading)[….\s]*$/i.test(txt) && collectedLabels.size < 20000) {
          collectedLabels.add(txt)
        }
      }
    }
    const queueAIResolution = (desiredList, pathSoFar = []) => {
      if (!locked.has(field.field_key) && desiredList.length <= 20 && collectedLabels.size > 0 && !unresolvedDropdowns.some((u) => u.field_key === field.field_key)) {
        unresolvedDropdowns.push({
          field_key: field.field_key,
          label: field.label || '下拉选择',
          desired: desiredList.slice(0, 20),
          options: verifier.liveCandidates(collectedLabels, [...desiredList, ...path]),
          is_multi: isMulti,
          has_branches: sawBranches,
          path_so_far: pathSoFar.slice(0, 4),
        })
      }
    }
    try {
      if (isMulti) {
        let filledAny = false
        if (overwrite) {
          for (let w = 0; w < 6; w++) {
            await pause(55)
            const all = options()
            if (all.length) {
              recordVisibleOptions(all)
              for (const n of all) {
                if (
                  n.matches('[aria-selected=true],.is-selected,.ant-select-item-option-selected') &&
                  !lines.some((want) => isMatchedText(optionLabel(n), want))
                ) {
                  if (check() && click(n)) {
                    filledAny = true
                    await pause(60)
                  }
                }
              }
              break
            }
          }
        }
        for (const want of lines) {
          if (isChosenLabel(want)) continue
          let choice = null
          const scrolled = new Map()
          let didSearch = false
          for (let wait = 0; wait < 50 + 2 * Math.min(500, [...scrolled.values()].reduce((a,b) => a+b, 0)); wait++) {
            await pause(55)
            if (!live() || !untouched(target)) return 'changed'
            const all = options()
            recordVisibleOptions(all)
            const hits = matches(all, want)
            if (hits.length > 1) {
              return 'ambiguous'
            }
            if (hits.length === 1) {
              choice = hits[0]
              break
            }
            if (wait >= 4 && wait % 2 === 0 && all.length && scrollNext(scrolled)) continue
            if (wait === 3 && !didSearch && want.length <= 120) {
              const sInp = findSearchInput()
              if (sInp && check()) {
                didSearch = true
                activeSearchInput = sInp
                search(sInp, want)
              }
            }
          }
          if (!choice) {
            if (didSearch && activeSearchInput) {
              search(activeSearchInput, '')
              await pause(120)
              recordVisibleOptions(options())
            }
            queueAIResolution(lines)
            return 'no_option'
          }
          if (!check() || !click(choice)) return 'changed'
          let confirmed = false
          for (let attempt = 0; attempt < 8; attempt++) {
            await pause(60)
            if (!live() || !untouched(target)) return 'changed'
            if (
              isChosenLabel(want) ||
              choice.matches('[aria-selected=true],.is-selected,.ant-select-item-option-selected')
            ) {
              confirmed = true
              filledAny = true
              break
            }
          }
          if (!confirmed) return 'failed'
        }
        chosen = true
        if (el.matches('[aria-expanded=true],.ant-select-open,:has([aria-expanded=true])')) {
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        }
        return filledAny ? 'filled' : 'same'
      }

      let remaining = [...path]
      const traversedPath = []
      for (let step = 0; step <= path.length; step++) {
        let choice,
          parent = false
        const scrolled = new Map()
        collectedLabels.clear()
        sawBranches = false
        for (let wait = 0; wait < 50 + 2 * Math.min(500, [...scrolled.values()].reduce((a,b) => a+b, 0)); wait++) {
          await pause(55)
          if (!live() || !untouched(target)) return 'changed'
          const all = options()
          recordVisibleOptions(all)
          const hits = matches(all, label)
          if (hits.length > 1) {
            return 'ambiguous'
          }
          if (hits.length === 1) {
            choice = hits[0]
            break
          }
          const branches = all.filter(isBranchNode)
          for (const [i, ancestor] of remaining.entries()) {
            const parents = matches(branches.length ? branches : all, ancestor)
            if (parents.length > 1) {
              return 'ambiguous'
            }
            if (parents.length) {
              choice = parents[0]
              traversedPath.push(rawOptionText(choice))
              remaining = remaining.slice(i + 1)
              parent = true
              break
            }
          }
          if (choice) break
          if (wait >= 5 && wait % 2 === 0 && !branches.length && all.length && scrollNext(scrolled)) {
            continue
          }
          if (wait === 2 && step === 0 && !branches.length && !searched && label.length <= 120 && check()) {
            const sInp = findSearchInput()
            if (sInp) {
              searched = true
              activeSearchInput = sInp
              if (sInp.value) search(sInp, '')
              search(sInp, label)
            }
          }
        }
        if (!choice) {
          // Clear search filter AND probe ancestor/2-char stem keywords (even when clearing shows default popular items!)
          if (searched && activeSearchInput) {
            search(activeSearchInput, '')
            await pause(350)
            recordVisibleOptions(options())
            const stem = label.length > 2 ? label.slice(0, 2) : ''
            const hasRelevant = [...collectedLabels].some(
              (o) => (stem && o.includes(stem)) || path.some((anc) => anc && (o.includes(anc) || anc.includes(o))),
            )
            if (!hasRelevant) {
              const probeTerms = [...new Set([...path, ...(stem ? [stem] : [])].filter(Boolean))].slice(0, 3)
              for (const term of probeTerms) {
                if (!live() || !untouched(target)) break
                search(activeSearchInput, term)
                await pause(520)
                const curOpts = options()
                recordVisibleOptions(curOpts)
                const directHit = matches(curOpts, term)
                if (isMatchedText(term, label) && directHit.length === 1) {
                  choice = directHit[0]
                  label = rawOptionText(choice) || term
                  break
                }
              }
            }
          }
          if (!choice) {
            queueAIResolution([label], traversedPath)
            return 'no_option'
          }
        }
        const expanded = [el, input].find((n) => n?.getAttribute('aria-expanded') === 'true')
        if (!check() || !click(choice)) return 'changed'
        if (parent) {
          await pause(140)
          continue
        }
        for (let attempt = 0; attempt < 9; attempt++) {
          await pause(70)
          if (!live() || !untouched(target)) return 'changed'
          const afterText = existing(target)
          closedAfterChoice =
            (expanded?.getAttribute('aria-expanded') === 'false' || !displayed(choice)) &&
            isMatchedText(afterText, label)
          if (
            selected() ||
            closedAfterChoice ||
            choice.matches('[aria-selected=true],.is-selected,.ant-select-item-option-selected,.ant-select-dropdown-menu-item-selected') ||
            (input && !searched && isMatchedText(input.value?.split(/\s*[/>›]\s*/).pop(), label))
          ) {
            chosen = true
            return 'filled'
          }
        }
        return 'failed'
      }
      return 'no_option'
    } finally {
      try {
        if (!chosen && live() && untouched(target)) {
          if (searched && activeSearchInput && activeSearchInput.value === lines[0] && !selected()) {
            search(activeSearchInput, '')
          }
          const stillOpen = () =>
            el.matches('[aria-expanded=true],.ant-select-open,:has([aria-expanded=true])') ||
            (diff ? diff.findNew().length > 0 : false) ||
            openPopups(el).length > previous.length
          if (stillOpen()) {
            el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
            document.body?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
            document.body?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
            if (stillOpen()) click(trigger)
          }
        }
      } finally {
        diff?.stop()
      }
    }
  }

  // Universal Date & Month Picker (handles 至今 checkbox, native month/date, editable date inputs,
  // single calendar popups, AND 2-panel side-by-side RangePickers + year grids + <select> headers)
  const PRESENT_RE = /^(?:至今|现在|在读|在职|目前|present|now|current)$/i
  const DATE_VAL_RE = /^(\d{4})\s*[-./年]\s*(\d{1,2})(?:\s*[-./月]\s*(\d{1,2})\s*日?)?\s*月?$/
  const MONTH_NAMES = [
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
  ]
  const parseDateParts = verifier.parse
  function parseHeaderMonth(headerTxt) {
    const zh = headerTxt.match(/(?:^|\D)(1[0-2]|0?[1-9])\s*月/)
    if (zh) return Number(zh[1])
    const iso = headerTxt.match(/(?:19|20)\d{2}\s*[-./]\s*(1[0-2]|0?[1-9])(?:\D|$)/)
    if (iso) return Number(iso[1])
    const low = headerTxt.toLowerCase()
    for (let i = 0; i < 12; i++) {
      for (const tok of MONTH_NAMES[i]) {
        if (/^[a-z]{3,}$/.test(tok) && new RegExp(`\\b${tok}\\b`).test(low)) return i + 1
      }
    }
    return null
  }
  function dateInputOf(target) {
    const raw = target.elements[0]
    if (!raw) return null
    if (raw.matches('input')) return raw
    return raw.querySelector('input:not([type=hidden])') || raw
  }
  function isDateField(target, lines) {
    const el = dateInputOf(target)
    if (!el || lines.length !== 1) return false
    if (el.matches('input') && (el.type === 'date' || el.type === 'month')) return true
    const raw = lines[0]?.trim() || ''
    if (!verifier.parse(raw, target.field.format_hint) && !PRESENT_RE.test(raw)) return false
    if (el.matches('input') && el.readOnly && target.field.type === 'text') return true
    if (
      el.closest(
        '.ant-picker,.el-date-editor,.ant-calendar-picker,.arco-picker,.semi-datepicker,.semi-datepicker-range-input,.ud__picker,.atsx-picker,[class*=date-picker i],[class*=datepicker i],[class*=month-picker i]',
      )
    )
      return true
    return /时间|日期|年月|入学|毕业|出生|到岗|入职|离职|start|end|date|birth|graduat/i.test(target.field.label || '')
  }

  async function fillDate(target, lines) {
    const el = dateInputOf(target)
    if (!el || lines.length !== 1) return 'unsupported'
    const raw = lines[0].trim()
    const picker = el.closest(
      '.ant-picker,.el-date-editor,.ant-calendar-picker,.arco-picker,.semi-datepicker,.semi-datepicker-range-input,.ud__picker,.atsx-picker,[class*=date-picker i],[class*=datepicker i],[class*=month-picker i]',
    )
    const isRangePicker =
      !!picker?.matches('[class*="range" i]') ||
      (!!picker && picker.querySelectorAll('input:not([type=hidden])').length >= 2)
    const currentVal = () => (el.matches('input') ? el.value : el.textContent || '')

    const openCalendarTrigger = async (calDiff, reuseExisting) => {
      if (reuseExisting && calDiff?.findAnyOpen(true).length) return true
      el.scrollIntoView?.({ block: 'center', inline: 'nearest' })
      el.focus?.({ preventScroll: true })
      const ok = click(el) || (picker && click(picker))
      if (!ok) return false
      await pause(120)
      if (calDiff && !calDiff.findAnyOpen(true).length) {
        const icon =
          (picker || el.parentElement)?.querySelector('button,[role="button"],.ant-picker-suffix,.ant-calendar-picker-icon,svg') ||
          null
        if (icon && icon !== el && displayed(icon)) click(icon)
        else if (picker && picker !== el && displayed(picker)) click(picker)
        else if (el.parentElement && displayed(el.parentElement)) click(el.parentElement)
        await pause(100)
      }
      return true
    }

    const unit = verifier.precision(el, target.field)
    const hint = el.getAttribute('placeholder') || el.getAttribute('data-format') || target.field.format_hint || ''
    const matchesDate = (val, want) => verifier.dateMatches(val, want, unit, hint)
    let parsed = null
    let preOpenedDiff = null

    if (PRESENT_RE.test(raw)) {
      let container = el.closest(
        '.ant-form-item,.el-form-item,.arco-form-item,.semi-form-field,[data-field],.field,.form-item,fieldset',
      )
      if (!container) {
        const maxSibInputs = isRangePicker ? 2 : 1
        let cur = el.parentElement
        for (let depth = 0; cur && cur !== document.body && depth < 3; depth++, cur = cur.parentElement) {
          const textInputs = cur.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio])').length
          if (textInputs > maxSibInputs) break
          container = cur
        }
      }
      if (container) {
        const presentControls = [
          ...container.querySelectorAll('label,input[type=checkbox],[role=checkbox],button[type=button]'),
        ].filter((n) => {
          const t = (n.textContent || n.getAttribute('aria-label') || '').trim()
          return PRESENT_RE.test(t) && displayed(n)
        })
        if (presentControls.length === 1) {
          const ctrl = presentControls[0]
          const chk = ctrl.matches('input[type=checkbox]') ? ctrl : ctrl.querySelector('input[type=checkbox]')
          if (chk) {
            checks.set(target.field.field_key, () => chk.isConnected && chk.checked)
            if (chk.checked) return 'same'
            click(ctrl)
            await pause(90)
            if (!chk.checked) set(chk, 'checked', true)
            return chk.checked ? 'filled' : 'failed'
          }
          const on = () => ctrl.isConnected && (ctrl.getAttribute('aria-checked') === 'true' || ctrl.getAttribute('aria-pressed') === 'true' || PRESENT_RE.test(currentVal().trim()))
          checks.set(target.field.field_key, on)
          if (on()) return 'same'
          click(ctrl)
          await pause(120)
          return on() ? 'filled' : 'confirm'
        }
      }
      // Open calendar popup to check for an in-popup "至今 / 在读 / Present" button first!
      if (ov && el.matches('input,button,[role="combobox"],div,span') && el.type !== 'date' && el.type !== 'month') {
        preOpenedDiff = ov.captureOverlayDiff(el)
        const existingCal = preOpenedDiff.findAnyOpen(true)
        await openCalendarTrigger(preOpenedDiff, isRangePicker && existingCal.length === 1)
        let sawPopup = false
        for (let w = 0; w < 6; w++) {
          await pause(60)
          const menus = preOpenedDiff.findAnyOpen(true)
          if (!menus.length) continue
          sawPopup = true
          const cal = ov.distillCalendar(menus[0])
          if (cal.presentBtns?.length) {
            click(cal.presentBtns[0])
            await pause(150)
            preOpenedDiff.stop()
            checks.set(target.field.field_key, () => PRESENT_RE.test(currentVal().trim()))
            return PRESENT_RE.test(currentVal().trim()) ? 'filled' : 'confirm'
          }
          break
        }
        if (sawPopup) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        preOpenedDiff.stop()
      }
      return 'confirm'
    } else {
      parsed = parseDateParts(raw, hint)
      if (!parsed || (unit === 'date' && !parsed.day)) return 'confirm'
      if (unit === 'month' && parsed.day) parsed = parseDateParts(parsed.ym)
    }

    checks.set(target.field.field_key, () => matchesDate(currentVal(), parsed))
    if (matchesDate(currentVal(), parsed)) {
      preOpenedDiff?.stop()
      return 'same'
    }

    // 2. Native <input type="month"> or <input type="date">
    if (el.matches('input') && (el.type === 'month' || el.type === 'date')) {
      preOpenedDiff?.stop()
      const desired = el.type === 'month' ? parsed.ym : parsed.ymd
      if (!desired || (el.min && desired < el.min) || (el.max && desired > el.max)) return 'confirm'
      const before = el.value
      set(el, 'value', desired)
      const ok = matchesDate(el.value, parsed)
      written.push({
        key: target.field.field_key,
        target,
        op: { read: () => el.value, desired, write: (v = desired) => set(el, 'value', v) },
        before,
        accepted: ok,
      })
      return ok ? 'filled' : 'failed'
    }

    // Prepare universal overlay diff ONCE so we cleanly separate "direct-input date box" vs "calendar popup picker"!
    const calDiff = preOpenedDiff || (ov ? ov.captureOverlayDiff(el) : null)

    // Probe once for editable text date inputs: click it to see if a calendar popup actually opens!
    // - If a calendar popup opens -> it IS a calendar picker -> go straight to Step 4 reusing the already-open popup!
    // - If NO calendar popup opens -> it IS a genuine editable text date input -> type directly & verify!
    let probedOpenedCal = !!preOpenedDiff
    if (el.matches('input') && !el.readOnly && el.type === 'text' && !preOpenedDiff) {
      el.scrollIntoView?.({ block: 'center', inline: 'nearest' })
      el.focus({ preventScroll: true })
      click(el)
      await pause(110)
      if (calDiff?.findAnyOpen(true).length) {
        probedOpenedCal = true
      } else {
        const candidates = [verifier.format(parsed, hint)]
        const before = el.value
        for (const desired of candidates) {
          el.focus({ preventScroll: true })
          await pause(25)
          set(el, 'value', desired)
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true }))
          el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true }))
          el.dispatchEvent(new Event('change', { bubbles: true, composed: true }))
          if (!isRangePicker) {
            el.blur()
            el.dispatchEvent(new FocusEvent('blur', { bubbles: false }))
            el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
          }
          await pause(130)
          if (calDiff?.findAnyOpen(true).length) {
            probedOpenedCal = true
            break
          }
          if (matchesDate(el.value, parsed)) {
            const finalVal = el.value
            calDiff?.stop()
            written.push({
              key: target.field.field_key,
              target,
              op: { read: () => el.value, desired: finalVal, write: (v = finalVal) => set(el, 'value', v) },
              before,
              accepted: true,
            })
            return 'filled'
          }
        }
        if (el.value !== before && !matchesDate(el.value, parsed)) set(el, 'value', before)
      }
    }

    // 4. Universal Zero-Class-Name Calendar Popup Navigation (Before/After DOM Diff + 3-Level Year/Month/Day + AI Fallback)
    const alreadyOpenCal = calDiff ? calDiff.findAnyOpen(true) : []
    const reuseOpenPanel = alreadyOpenCal.length >= 1 && (isRangePicker || probedOpenedCal || !!calDiff?.findNew().length)
    if (!(await openCalendarTrigger(calDiff, reuseOpenPanel))) {
      calDiff?.stop()
      return 'unsupported'
    }

    let picked = false
    let lastDistilledCal = null
    const maybeClickConfirm = async (menu) => {
      await pause(110)
      if (matchesDate(currentVal(), parsed)) return
      if (menu?.isConnected && ov.visible(menu)) {
        const afterCal = ov.distillCalendar(menu)
        if (afterCal.confirmBtns?.length) {
          click(afterCal.confirmBtns[0])
          await pause(120)
        }
      }
    }

    try {
      for (let tries = 0; tries < 36; tries++) {
        await pause(70)
        if (!live() || !untouched(target) || !inspect(true)?.has(target.field.field_key)) return 'changed'
        const menus = calDiff ? calDiff.findAnyOpen(true) : []
        if (!menus.length) continue
        if (menus.length !== 1) return 'confirm'
        const menu = menus[0]
        const cal = ov.distillCalendar(menu)
        lastDistilledCal = cal

        const targetDay = parsed.day
        if (!targetDay && cal.panels.some(p => p.dayCells.length >= 20)) return 'confirm'
        const exactDated = cal.panels.flatMap((p) => p.datedCells).filter((dc) => {
          if (dc.parsed.year !== parsed.year || dc.parsed.month !== parsed.month) return false
          return dc.parsed.day === targetDay
        })
        if (exactDated.length > 1) return 'confirm'
        if (exactDated.length === 1) {
          if (!click(exactDated[0].el)) return 'failed'
          picked = true
          await maybeClickConfirm(menu)
          return 'pending'
        }

        // 4b. Year Grid mode (6+ visible year cells) -> click target year directly & keep looping into month/day!
        const allYearCells = cal.panels.flatMap((p) => p.yearCells)
        if (allYearCells.length >= 6) {
          const hit = allYearCells.find((y) => y.year === parsed.year)
          if (hit) {
            click(hit.el)
            await pause(110)
            continue
          }
          const ys = allYearCells.map((y) => y.year)
          const dir = parsed.year < Math.min(...ys) ? 'prev' : 'next'
          const navBtns = cal.panels.flatMap((p) =>
            dir === 'prev' ? [...p.prevYearBtns, ...p.prevMonthBtns] : [...p.nextYearBtns, ...p.nextMonthBtns],
          )
          if (navBtns.length && click(dir === 'prev' ? navBtns[0] : navBtns[navBtns.length - 1])) {
            await pause(90)
            continue
          }
          break
        }

        // 4c. Native <select> year/month selectors inside custom calendar header
        let changedSelect = false
        for (const p of cal.panels) {
          for (const sel of p.selects) {
            const yrOpt = [...sel.options].find(
              (o) => Number(o.value) === parsed.year || Number(o.text.replace(/\D/g, '')) === parsed.year,
            )
            if (yrOpt && sel.selectedIndex !== yrOpt.index) {
              set(sel, 'selectedIndex', yrOpt.index)
              changedSelect = true
              continue
            }
            const moOpt = ov.monthOption(sel, parsed.month)
            if (moOpt && sel.selectedIndex !== moOpt.index && sel.options.length === 12) {
              set(sel, 'selectedIndex', moOpt.index)
              changedSelect = true
            }
          }
        }
        if (changedSelect) {
          await pause(90)
          continue
        }

        // 4d. Check any sub-panel whose header year ALREADY matches parsed.year!
        const yrMatched = cal.panels.filter((p) => p.year === parsed.year)
        if (yrMatched.length) {
          let drilledIntoDay = false
          for (const p of yrMatched) {
            const mHit = p.monthCells.find((m) => m.month === parsed.month)
            if (mHit) {
              click(mHit.el)
              await pause(150)
              // If popup closed or value already matched (month-only picker!), we are done!
              if (matchesDate(currentVal(), parsed) || !menu.isConnected || !ov.visible(menu)) {
                picked = true
                return 'pending'
              }
              // Otherwise check whether clicking the month drilled down into a day grid (Year->Month->Day picker!)
              const afterCal = ov.distillCalendar(menu)
              if (targetDay || afterCal.panels.some((ap) => ap.dayCells.length >= 20)) {
                drilledIntoDay = true
                break
              }
              picked = true
              await maybeClickConfirm(menu)
              return 'pending'
            }
            if (p.month === parsed.month && p.dayCells.length) {
              if (!targetDay) return 'confirm'
              const hits = p.dayCells.filter(d => d.day === targetDay && (!d.parsed || d.parsed.ymd === parsed.ymd))
              const dHit = hits.length === 1 ? hits[0] : null
              if (dHit) {
                if (!click(dHit.el)) return 'failed'
                picked = true
                await maybeClickConfirm(menu)
                return 'pending'
              }
              // Do not navigate to another month when the requested day is ambiguous or disabled.
              return 'confirm'
            }
          }
          if (drilledIntoDay) continue

          // Year matched on a day grid -> click monthSelectBtn OR step month prev/next!
          const shownMonths = yrMatched.map((p) => p.month).filter((m) => m !== null)
          if (shownMonths.length) {
            const deltaM = Math.min(...shownMonths.map((m) => Math.abs(m - parsed.month)))
            const mSelects = yrMatched.flatMap((p) => p.monthSelectBtns || [])
            if (deltaM >= 4 && mSelects.length && click(mSelects[0])) {
              await pause(100)
              continue
            }
            const dir = parsed.month < Math.min(...shownMonths) ? 'prev' : 'next'
            const mBtns = cal.panels.flatMap((p) => (dir === 'prev' ? p.prevMonthBtns : p.nextMonthBtns))
            if (mBtns.length && click(dir === 'prev' ? mBtns[0] : mBtns[mBtns.length - 1])) {
              await pause(80)
              continue
            }
          }
        }

        // 4e. Year doesn't match yet -> step year arrow, OR click year-select header button, OR step months if close!
        const shownYears = cal.panels.map((p) => p.year).filter((y) => y !== null)
        if (shownYears.length) {
          const dir = parsed.year < Math.min(...shownYears) ? 'prev' : 'next'
          const yBtns = cal.panels.flatMap((p) => (dir === 'prev' ? p.prevYearBtns : p.nextYearBtns))
          if (yBtns.length && click(dir === 'prev' ? yBtns[0] : yBtns[yBtns.length - 1])) {
            await pause(80)
            continue
          }
          const ySelects = cal.panels.flatMap((p) => p.yearSelectBtns)
          if (ySelects.length && click(ySelects[0])) {
            await pause(100)
            continue
          }
          const yearGap = Math.min(...shownYears.map((y) => Math.abs(y - parsed.year)))
          const mBtns = cal.panels.flatMap((p) => (dir === 'prev' ? p.prevMonthBtns : p.nextMonthBtns))
          if (yearGap <= 2 && mBtns.length && click(dir === 'prev' ? mBtns[0] : mBtns[mBtns.length - 1])) {
            await pause(70)
            continue
          }
        }
        break
      }

      // Unconventional calendar (e.g. custom unlabeled stepper/wheel) -> queue local distilled outline for AI Calendar Planner!
      if (lastDistilledCal?.outline?.length && lastDistilledCal?.nodeIds?.length) {
        unresolvedCalendars.push({
          field_key: target.field.field_key,
          label: target.field.label || '日期',
          target_date: parsed.day ? parsed.ymd : parsed.ym,
          outline: lastDistilledCal.outline,
          node_ids: lastDistilledCal.nodeIds,
        })
      }
      return 'no_option'
    } finally {
      const stillOpen = !picked && !isRangePicker && !!calDiff?.findNew().length
      calDiff?.stop()
      if (!picked && !isRangePicker) {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        if (stillOpen) {
          document.body?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
          document.body?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        }
      }
    }
  }

  // Resolve by DOM identity, even if the model produced the two sides out of order.
  const paired = new Map()
  const byInput = new Map()
  for (const item of items) {
    const t = targets.get(item.field_key)
    if (!t || t.elements.length!==1) continue
    const input = dateInputOf(t)
    if (!input || !globalThis.applyMatePolicy?.rangeOf?.(input)) continue
    byInput.set(input,byInput.has(input) ? null : item)
  }
  for (const [input,item] of byInput) {
    if (!item) continue
    const range = globalThis.applyMatePolicy.rangeOf(input)
    if (range.inputs.every(n=>verifier.precision(n)==='month')) continue
    paired.set(item.field_key,{...range,plans:range.inputs.map(n=>byInput.get(n))})
  }
  const processed = new Set()
  async function executeRange(range) {
    const {inputs,plans} = range
    if (plans.some(it=>!it || it.lines?.length!==1)) return 'range_incomplete'
    const keys = plans.map(it=>it.field_key)
    if (plans[0].record_path !== plans[1].record_path) return 'conflict'
    if (keys.some(k=>binding.guards.has(k) && !binding.guards.get(k)(results))) return 'conflict'
    const sameTargets = () => {
      const snapshot = globalThis.applyMateTargets?.(true)
      return keys.every((k,i)=>{
        const t = snapshot?.get(k)
        return t && !t.reviewOnly && untouched(t) && dateInputOf(t)===inputs[i] &&
          !globalThis.applyMatePolicy.field(t.field) && !globalThis.applyMatePolicy.context(inputs[i]).blocked
      })
    }
    const safe = () => live() && sameTargets()
    if (!safe()) return 'edited'
    const hints = inputs.map((n,i)=>[n.getAttribute('data-format'),n.getAttribute('placeholder'),
      targets.get(keys[i]).field.format_hint].filter(Boolean).join(' '))
    return verifier.fillRange({...range, raw:plans.map(it=>it.lines[0].trim()), hints, safe, pause, click, set,
      displayed,overwrite, register:fn=>keys.forEach(k=>checks.set(k,()=>sameTargets() && fn() &&
        !inputs.some(invalid)))})
  }

  // Trigger normal input/change handlers; revalidate later controls after framework rerenders.
  let dirty = false
  const observer = new MutationObserver(() => {
    dirty = true
  })
  const roots = new Set([document])
  for (const { elements } of targets.values()) for (const el of elements) if (el) roots.add(el.getRootNode())
  for (const root of roots)
    observer.observe(root, { attributes: true, childList: true, characterData: true, subtree: true })
  let valid = targets
  let index = 0
  try {
    for (const { field_key: key, lines, choice_path = [] } of items) {
      if (
        !(await task.check(
          `填写 ${++index}/${items.length} · ${targets.get(key)?.field.group || ''} ${targets.get(key)?.field.label || '核对控件'}`,
        )) ||
        !live()
      )
        break
      if (index % 4 === 0) await pause(35)
      if (dirty || observer.takeRecords().length) {
        valid = inspect(true)
        dirty = false
      }
      if (processed.has(key)) continue
      const target = valid?.get(key)
      if (!target || !untouched(target)) continue
      if (target.reviewOnly || globalThis.applyMatePolicy?.field(target.field) || target.elements.some(e=>globalThis.applyMatePolicy?.context(e).blocked)) {
        results[key] = 'manual'
        continue
      }
      try {
        if (paired.has(key)) {
          const range = paired.get(key)
          let outcome = 'range_unverified'
          try { outcome = await executeRange(range) } catch (error) {
            if (!live()) throw error
          }
          for (const plan of range.plans.filter(Boolean)) {
            processed.add(plan.field_key)
            results[plan.field_key] = outcome
          }
          continue
        }
        if (binding.guards.has(key) && !binding.guards.get(key)(results)) {
          results[key] = /^竞赛 /.test(target.field.group) ? 'contest_unverified' : 'conflict'
          continue
        }
        if (/证件|签证|薪资|工作授权|同意|隐私|电子签名|法律声明/.test(target.field.label)) {
          results[key] = 'confirm'
          continue
        }
        if (!overwrite && (['combobox', 'listbox'].includes(target.field.type) || target.elements[0].readOnly)) {
          const current = existing(target)
          if (current) {
            checks.set(key, () => lines.length === 1 && equivalent(target.field, existing(target), lines[0]))
            results[key] = checks.get(key)() ? 'same' : 'preserved'
            continue
          }
        }
        const listed = target.elements[0]
        if (listed?.matches('input[list]') && listed.list) {
          const hits = [...listed.list.options].filter(o => !o.disabled && o.value === lines[0])
          if (lines.length !== 1 || hits.length !== 1 || listed.readOnly) { results[key] = 'no_option'; continue }
          const before = listed.value, desired = hits[0].value
          checks.set(key, () => listed.value === desired)
          if (before === desired) { results[key] = 'same'; continue }
          set(listed,'value',desired)
          written.push({key,target,before,op:{read:()=>listed.value,desired,write:(v=desired)=>set(listed,'value',v)},accepted:checks.get(key)()})
          results[key] = checks.get(key)() ? 'filled' : 'mismatch'
          continue
        }
        if (target.field.type !== 'select' && isDateField(target, lines)) {
          results[key] = await fillDate(target, lines)
          if (results[key] === 'pending') pendingDates.push({ key, target, value: lines[0] })
          continue
        }
        if (['combobox', 'listbox'].includes(target.field.type)) {
          results[key] = await choose(target, lines, choice_path)
          continue
        }
        let op = control(target, lines)
        if (!op && target.field.type === 'select' && academic(target.field)) {
          for (let i = 0; i < 20 && !op; i++) {
            await pause(60)
            if (!live() || !untouched(target) || !inspect(true)?.has(key)) break
            op = control(target, lines)
          }
          if (!op) {
            results[key] = 'no_option'
            continue
          }
        }
        if (!op) {
          results[key] = 'unsupported'
          continue
        }
        checks.set(key, () => same(op.read(), op.desired))
        const before = op.read()
        if (same(before, op.desired)) {
          results[key] = 'same'
          continue
        }
        if (!overwrite && (Array.isArray(before) ? before.some((v, i) => v && !op.desired[i]) : existing(target))) {
          results[key] = 'preserved'
          continue
        }
        op.write()
        const accepted = same(op.read(), op.desired)
        if (accepted && /^竞赛 /.test(target.field.group)) results[key] = 'filled'
        written.push({ key, target, op, before, accepted })
      } catch {
        results[key] = 'failed'
      }
    }
  } catch (error) {
    if (live()) throw error
  } finally {
    observer.disconnect()
  }
  const stopped = !live()
  task.progress = '正在复查内容、必填项和网站校验结果…'
  if (!stopped) await new Promise((resolve) => setTimeout(resolve, 550))
  for (const { key, target, value } of pendingDates) {
    results[key] = untouched(target) && checks.get(key)?.() ? 'filled' : 'mismatch'
  }
  const reversible = written.filter(({ key, target, op, accepted }) => {
    const success = untouched(target) && same(op.read(), op.desired)
    results[key] = success ? 'filled' : accepted ? 'lost' : 'failed'
    return success && !op.custom
  })
  const finalTargets = inspect(true)
  const missing = []
  const finalFields = globalThis.applyMateInspect().result.fields
  const identity = (f) => JSON.stringify([f.locator, f.group, f.label, f.type])
  const old = new Set(initial.map(identity))
  const revealed = finalFields.filter((f) => !old.has(identity(f)))
  function invalid(e) { return (
    e.matches('[aria-invalid=true]') ||
    (e.validity && !e.validity.valid && !e.validity.valueMissing) ||
    e.closest(
      '.ant-form-item-has-error,.el-form-item.is-error,.arco-form-item-status-error,.semi-form-field-error,[data-invalid=true]',
    ) ||
    [
      ...(e
        .closest('.form-item,.ant-form-item,.arco-form-item,.el-form-item,[data-field]')
        ?.querySelectorAll('.error-message,.ant-form-item-explain-error,.el-form-item__error,[role=alert]') ||
        []),
    ].some((n) => displayed(n) && n.textContent.trim())
  ) }
  for (const item of items) {
    const key = item.field_key
    const target = targets.get(key)
    const check = checks.get(key)
    audit.checks.set(key, () => {
      if (!target || !target.elements.every(el => el?.isConnected)) return 'changed'
      if (!untouched(target)) return 'edited'
      if (target.elements.some(invalid)) return 'validation'
      if (!check) return 'unverified'
      if (check()) return 'verified'
      return item.lines.length > 1 && target.field.multiple ? 'partial' : 'mismatch'
    })
  }
  const checkedKeys = preserveUndo ? new Set(items.map((it) => it.field_key)) : null
  for (const { field } of targets.values()) {
    const key = field.field_key
    if (checkedKeys && !checkedKeys.has(key)) continue
    const target = finalTargets?.get(key)
    if (!target) {
      results[key] = 'changed'
      continue
    }
    if (results[key] === 'changed' && stopped) results[key] = 'stopped'
    const elements = target.elements
    if (!untouched(target)) {
      results[key] = 'edited'
      continue
    }
    if (elements.some(invalid)) results[key] = 'validation'
    else if (['filled', 'same'].includes(results[key]) && !checks.get(key)?.()) results[key] = 'lost'
    if (field.required && field.type !== 'file') {
      const empty = ['radio', 'checkbox'].includes(field.type)
        ? !elements.some(
            (e) =>
              e.checked ||
              e.getAttribute('aria-checked') === 'true' ||
              e.getAttribute('aria-pressed') === 'true',
          )
        : elements.some(
            (e) =>
              e.validity?.valueMissing ||
              (['combobox', 'listbox'].includes(field.type) &&
                !existing(target) &&
                !['same', 'filled'].includes(results[key]) &&
                !e.querySelector('[aria-selected=true]')) ||
              (e.matches('input,select,textarea') && field.type !== 'combobox' && !e.value.trim()),
          )
      if (empty) {
        missing.push(key)
        results[key] ??= 'required'
      }
    }
    if (
      [undefined, 'required'].includes(results[key]) &&
      /证件|签证|工作授权|薪资|薪酬|工资|声明|同意|隐私|承诺|授权|签名|visa|salary|consent|sponsor|authorization/i.test(
        field.label,
      )
    )
      results[key] = 'confirm'
  }
  if (!preserveUndo && reversible.length) {
    const undo = (id) => {
      if (
        id !== undoId ||
        location.href !== url ||
        Date.now() >= expires ||
        inspect !== globalThis.applyMateTargets
      )
        return null
      delete globalThis.applyMateUndo
      undoing = true
      let count = 0
      for (const { key, target, op, before } of reversible.reverse()) {
        if (!untouched(target) || !inspect(true)?.has(key) || !same(op.read(), op.desired)) continue
        try {
          op.write(before)
          if (same(op.read(), before)) count++
        } catch {
          /* site rejected undo */
        }
      }
      return { count }
    }
    globalThis.applyMateUndo = undo
    setTimeout(
      () => {
        if (globalThis.applyMateUndo === undo) delete globalThis.applyMateUndo
        reversible.length = 0
      },
      Math.max(0, expires - Date.now()),
    )
  }
  return {
    results,
    executedItems: items,
    rangeKeys: [...paired.keys()],
    reversible: reversible.length,
    missing: missing.length,
    missingKeys: missing,
    stopped: stopped || !live(),
    revealed,
    unresolvedDropdowns,
    unresolvedCalendars,
  }
}

const fillPanel = (() => {
  const button = $('fill-pull'),
    undo = $('fill-undo'),
    status = $('fill-status'),
    fileBox = $('file-reminders')
  let generation = 0,
    timer
  function reset(show = false, message = '', tone = 'idle') {
    generation++
    clearTimeout(timer)
    $('fill-card').hidden = !show
    $('fill-target').textContent =
      show && lastResult ? `${lastResult.page.company} · ${lastResult.page.job_title}` : ''
    button.textContent = '一键填写'
    button.disabled = false
    undo.hidden = true
    $('report').hidden = true
    if (fileBox) {
      fileBox.hidden = true
      fileBox.replaceChildren()
    }
    undo.onclick = null
    status.hidden = !message
    status.textContent = message
    status.dataset.tone = tone
  }

  function renderFileReminders(entries, target) {
    if (!fileBox) return
    fileBox.replaceChildren()
    if (!entries.length) {
      fileBox.hidden = true
      return
    }
    fileBox.hidden = false
    for (const item of entries) {
      const row = node('div', null, item.status === 'uploaded' ? 'file-reminder done' : 'file-reminder')
      const extHint = item.accept?.length ? `（${item.accept.slice(0, 4).join(' / ')}）` : ''
      const text =
        item.status === 'uploaded'
          ? `已上传：${item.filename || item.label}`
          : `需上传：${item.label}${extHint}`
      row.append(node('span', text))
      const loc = node('button', '定位', 'locate-btn')
      loc.type = 'button'
      loc.onclick = async () => {
        try {
          const [{ result }] = await chrome.scripting.executeScript({
            target,
            world: 'ISOLATED',
            args: [item.field_key, item.node_id || null],
            func: (fKey, nId) => {
              const state = globalThis.applyMateV2State
              const entry = nId ? state?.nodeMap.get(nId) : null
              const t = globalThis.applyMateTargets?.(true)?.get(fKey)
              const raw = entry?.anchorEl || entry?.el || t?.visualElements?.[0] || t?.elements?.[0]
              const el = raw?.getClientRects().length ? raw : raw?.closest('label') || raw?.parentElement || raw
              if (!el?.isConnected) return false
              el.scrollIntoView({ block: 'center', inline: 'nearest' })
              el.animate(
                [{ outline: '3px solid #4f46e5', outlineOffset: '3px' }, { outline: '3px solid transparent', outlineOffset: '7px' }],
                1600,
              )
              return true
            },
          })
          loc.textContent = result ? '已定位' : '失效'
        } catch {
          loc.textContent = '失效'
        }
      }
      row.append(loc)
      fileBox.append(row)
    }
  }

  async function apply(plan) {
    const run = ++generation,
      scan = lastResult,
      url = currentUrl,
      expires = plan.expires_at * 1000,
      overwrite = plan.overwrite !== false
    const target = { tabId: currentTabId, documentIds: [scanDocumentId] }
    const id = crypto.randomUUID()
    button.disabled = true
    button.textContent = '正在智能填写…'
    if (fileBox) {
      fileBox.hidden = true
      fileBox.replaceChildren()
    }
    const fail = () => {
      if (run === generation) reset(true, '表单已变化或连接失效，请再次识别并发送到桌面端。', 'error')
    }
    async function checkActiveTab() {
      const tab = await activeTab()
      if (!url || tab?.id !== target.tabId || tab.url !== url || run !== generation || Date.now() >= expires)
        throw Error()
    }
    async function execute(items, preserveUndo = false) {
      await checkActiveTab()
      const [{ result }] = await chrome.scripting.executeScript({
        target,
        world: 'ISOLATED',
        func: interactWithForm,
        args: [items, expires, url, id, overwrite, preserveUndo],
      })
      if (!result || run !== generation) throw Error()
      return result
    }

    let task
    try {
      task = await operation.start(target, '准备智能填写…')
      await chrome.scripting.executeScript({target, world: 'ISOLATED', files: ['v3/verify.js']})

      const strategies = new Map()
      let activeItems = [...(plan.items || [])]
      let activeFileItems = plan.file_items || []
      let displayFields = scan?.fields || []
      let addedRowsCount = 0
      let aiUsed = false
      let aiStatusNote = ''
      let hasV2 = false

      const distillNow = async (includeFillState = false) => {
        await checkActiveTab()
        const [{ result }] = await chrome.scripting.executeScript({
          target,
          world: 'ISOLATED',
          func: (inc) => globalThis.applyMateV2Distill(inc),
          args: [includeFillState],
        })
        return result
      }

      // Bound the size of each RPC without dropping the rest of the work queue.
      const batches = (queries, limit) => {
        const groups = []
        let group = [], length = 0
        for (const q of queries) {
          const bytes = new TextEncoder().encode(JSON.stringify(q)).length
          if (group.length && (group.length === limit || length + bytes > 450000)) {
            groups.push(group); group = []; length = 0
          }
          group.push(q); length += bytes
        }
        if (group.length) groups.push(group)
        return groups
      }
      const readBack = async keys => {
        await checkActiveTab()
        const [{ result }] = await chrome.scripting.executeScript({
          target, world: 'ISOLATED', args: [id, keys],
          func: (id, keys) => globalThis.applyMateAudit?.id === id ? globalThis.applyMateAudit.run(keys) : {},
        })
        return result || {}
      }
      const resolvePendingDropdowns = async (pendingList, baseItems, resultMap) => {
        let pendingOpts = pendingList || []
        const itemLookup = new Map(baseItems.map((it) => [it.field_key, { ...it, choice_path: [...(it.choice_path || [])] }]))
        if (typeof v2Engine?.queryNative !== 'function') return false
        let wasStopped = false
        for (let optRound = 0; optRound < 3 && pendingOpts.length && !wasStopped && run === generation && !task.cancelled; optRound++) {
          operation.setProgress(task, `AI 智能匹配 ${pendingOpts.length} 个下拉选项…`)
          const resolved = { choices: [] }
          for (const queries of batches(pendingOpts, 30)) {
            if (run !== generation || task.cancelled) return true
            const reply = await v2Engine.queryNative({
              type: 'v2_resolve_options_request', request_id: crypto.randomUUID(),
              session_id: plan.session_id || null, queries,
            }, 'v2_resolve_options_reply', 50000)
            if (reply.status === 'ok') resolved.choices.push(...(reply.choices || []))
          }
          if (run !== generation || task.cancelled) return true
          const retryItems = []
          for (const ch of resolved.choices) {
            const orig = itemLookup.get(ch.field_key)
            if (!orig || orig.confirmed || !ch.selected?.length) continue
            const query = pendingOpts.find(q => q.field_key === orig.field_key)
            if (!query || !ch.selected.every(s => query.options.includes(s))) continue
            if (query.is_multi && !ch.is_branch && ch.selected.length !== orig.lines.length) continue
            if (ch.is_branch) {
              const nextPath = [...orig.choice_path, ch.selected[0]].slice(0, 4)
              orig.choice_path = nextPath
              retryItems.push({ ...orig, choice_path: nextPath })
            } else {
              orig.lines = ch.selected
              retryItems.push({ ...orig })
              const goal = baseItems.find(item => item.field_key === ch.field_key)
              if (goal) goal.lines = ch.selected
            }
          }
          if (!retryItems.length) break
          operation.setProgress(task, `正在选择 AI 匹配的 ${retryItems.length} 项下拉值…`)
          const retryOut = await execute(retryItems, true)
          Object.assign(resultMap, retryOut.results)
          wasStopped = wasStopped || retryOut.stopped
          pendingOpts = retryOut.unresolvedDropdowns || []
        }
        return wasStopped
      }

      // Stage 1 + 2: V2 AI Fill Module (auto-expand experience rows to match full resume + holistic fill map)
      if (plan.session_id && typeof v2Engine !== 'undefined' && typeof v2Engine.queryNative === 'function') {
        const [{ result: v2Ready }] = await chrome.scripting.executeScript({
          target,
          world: 'ISOLATED',
          func: () => typeof globalThis.applyMateV2Distill === 'function' && typeof globalThis.applyMateV2Runner?.bindAIFillPlan === 'function',
        })
        hasV2 = !!v2Ready
        if (hasV2 && run === generation && !task.cancelled) {
          for (let round = 0; round < 2 && run === generation && !task.cancelled; round++) {
            operation.setProgress(task, round === 0 ? 'AI 核对经历段数…' : 'AI 补充剩余经历段…')
            const snap = await distillNow(false)
            const expReply = await v2Engine.queryNative(
              {
                type: 'v2_fill_plan_request',
                request_id: crypto.randomUUID(),
                session_id: plan.session_id,
                phase: 'expand',
                page_domain: snap.page_domain,
                page_title: snap.page_title,
                outline: snap.outline,
                node_ids: snap.node_ids,
              },
              'v2_fill_plan_reply',
              88000,
            )
            if (run !== generation || task.cancelled) break
            if (expReply.status !== 'ok') {
              aiStatusNote = `AI 扩行状态：${expReply.status}`
              break
            }
            if (!expReply.expand_actions?.length) break
            const totalWanted = expReply.expand_actions.reduce((acc, a) => acc + (a.clicks || 1), 0)
            operation.setProgress(task, `自动展开 ${totalWanted} 段经历…`)
            const [{ result: expRes }] = await chrome.scripting.executeScript({
              target,
              world: 'ISOLATED',
              func: (actions, u) => globalThis.applyMateV2Runner.executeMultiExpansions(actions, u),
              args: [expReply.expand_actions, url],
            })
            addedRowsCount += expRes?.executedClicks || 0
            if (!expRes?.remaining || !expRes?.mutated || expRes?.blockedByModal) break
          }

          if (run === generation && !task.cancelled) {
            operation.setProgress(task, 'AI 映射整页字段…')
            const snap2 = await distillNow(false)
            const fillReply = await v2Engine.queryNative(
              {
                type: 'v2_fill_plan_request',
                request_id: crypto.randomUUID(),
                session_id: plan.session_id,
                phase: 'fill',
                page_domain: snap2.page_domain,
                page_title: snap2.page_title,
                outline: snap2.outline,
                node_ids: snap2.node_ids,
              },
              'v2_fill_plan_reply',
              88000,
            )
            if (run === generation && !task.cancelled && fillReply.status === 'ok') {
              if (fillReply.fill_actions?.length || fillReply.file_reminders?.length) {
                const [{ result: boundAI }] = await chrome.scripting.executeScript({
                  target,
                  world: 'ISOLATED',
                  func: (fa, fr) => globalThis.applyMateV2Runner.bindAIFillPlan(fa, fr),
                  args: [fillReply.fill_actions || [], fillReply.file_reminders || []],
                })
                if (boundAI && (boundAI.items.length || boundAI.fileItems.length)) {
                  aiUsed = true
                  activeItems = [...activeItems, ...boundAI.items]
                  activeFileItems = [...activeFileItems, ...boundAI.fileItems]
                  displayFields = [...displayFields, ...boundAI.fields]
                }
              }
            } else if (fillReply.status && fillReply.status !== 'ok') {
              aiStatusNote = `AI 映射未启用（${fillReply.status}），已回退基础填写`
            }
          }
        }
      }

      if (run !== generation || task.cancelled) return

      // Stage 3: Execute form fill (direct overwrite + AntD v3/v4/v5/Element/Arco/Semi dropdowns & dates)
      let fillOut = { results: {}, reversible: 0, missing: 0, stopped: false, revealed: [], unresolvedDropdowns: [] }
      if (activeItems.length) {
        operation.setProgress(task, `正在写入 ${activeItems.length} 项内容…`)
        fillOut = await execute(activeItems, false)
      }
      const { results, reversible, revealed } = fillOut
      activeItems = fillOut.executedItems || activeItems
      for (const item of activeItems) results[item.field_key] ??= 'changed'
      let { missing, stopped } = fillOut

      // Stage 3.5: AI Live Dropdown Option Resolver (e.g. 地理信息科学 -> 地理学, or 2-3 level cascaders 理学 -> 地理学!)
      if (!stopped && fillOut.unresolvedDropdowns?.length) {
        stopped = (await resolvePendingDropdowns(fillOut.unresolvedDropdowns, activeItems, results)) || stopped
      }

      // Stage 3.6: AI Universal Calendar Overlay Planner (for unconventional custom calendars!)
      let pendingCals = fillOut.unresolvedCalendars || []
      if (!stopped && pendingCals.length && typeof v2Engine?.queryNative === 'function') {
        for (let calRound = 0; calRound < 3 && pendingCals.length && !stopped && run === generation && !task.cancelled; calRound++) {
          operation.setProgress(task, `AI 操作 ${pendingCals.length} 个日历弹窗…`)
          const calReply = { plans: [] }
          for (const queries of batches(pendingCals, 12)) {
            if (run !== generation || task.cancelled) return
            const reply = await v2Engine.queryNative({
              type: 'v2_calendar_plan_request', request_id: crypto.randomUUID(), queries,
            }, 'v2_calendar_plan_reply', 50000)
            if (reply.status === 'ok') calReply.plans.push(...(reply.plans || []))
          }
          if (run !== generation || task.cancelled) return
          const nextCals = []
          const byKey = new Map(pendingCals.map((c) => [c.field_key, c]))
          for (const cp of calReply.plans) {
            const orig = byKey.get(cp.field_key)
            if (!orig) continue
            await checkActiveTab()
            const [{ result: stepRes }] = await chrome.scripting.executeScript({
              target,
              world: 'ISOLATED',
              func: (fk, dt, sts) => globalThis.applyMateV2Runner?.runCalendarAIStep(fk, dt, sts) || { status: 'failed' },
              args: [cp.field_key, orig.target_date, cp.steps],
            })
            if (stepRes?.status === 'filled') {
              results[cp.field_key] = 'filled'
            } else if (stepRes?.status === 'continue' && stepRes.outline?.length && stepRes.node_ids?.length) {
              nextCals.push({ ...orig, outline: stepRes.outline, node_ids: stepRes.node_ids })
            }
          }
          pendingCals = nextCals
        }
      }

      // Stage 3.7: Unified ReAct Widget Agent Loop — autonomously operates ANY still-unfilled dynamic widget
      // (unknown/virtualized Moka dropdowns, remote search, cascaders, tree selects, or unconventional date/至今 pickers!)
      if (!stopped && typeof v2Engine?.queryNative === 'function') {
        const fieldByKey = new Map(displayFields.map((f) => [f.field_key, f]))
        const unresolvedWidgets = activeItems.filter((it) => {
          const st = results[it.field_key]
          if (it.confirmed || fillOut.rangeKeys?.includes(it.field_key) || /^range_/.test(st) || !['no_option','failed','lost','mismatch','partial','unsupported'].includes(st)) return false
          const f = fieldByKey.get(it.field_key)
          if (!f) return false
          const isDynamic =
            ['combobox', 'listbox'].includes(f.type) ||
            /日期|时间|年月|至今|入学|毕业|入职|离职|date|start|end|birth/i.test(f.label || '') ||
            (it.lines?.length === 1 && (/^(?:\d{4}\s*[-./年]\s*\d{1,2})/.test(it.lines[0]) || /^(?:至今|现在|在读|在职|目前|present)$/i.test(it.lines[0])))
          return isDynamic
        })

        if (unresolvedWidgets.length && run === generation && !task.cancelled) {
          // Ensure atomic agent tools are loaded in the tab
          await chrome.scripting.executeScript({
            target,
            world: 'ISOLATED',
            func: () => typeof globalThis.applyMateAgentTools?.observeWidget === 'function',
          }).then(async ([{ result: hasTools }]) => {
            if (!hasTools) {
              await chrome.scripting.executeScript({ target, world: 'ISOLATED', files: ['v2/overlay.js', 'v2/agent_tools.js'] })
            }
          }).catch(() => {})

          const todayStr = new Date().toISOString().slice(0, 10)
          for (const item of unresolvedWidgets) {
            if (run !== generation || task.cancelled) break
            const f = fieldByKey.get(item.field_key)
            const lbl = f?.label || '动态控件'
            operation.setProgress(task, `AI Agent 操作「${lbl}」…`)
            const history = []
            try {
              await checkActiveTab()
              const [{ result: initObs }] = await chrome.scripting.executeScript({
                target,
                world: 'ISOLATED',
                func: (fk) => globalThis.applyMateAgentTools?.observeWidget(fk, null, true) || { ok: false },
                args: [item.field_key],
              })
              let obs = initObs
              const strategy = widgetExperience.begin(f, obs)
              if (strategy.hint) history.push(strategy.hint)
              strategies.set(item.field_key, strategy)
              for (let r = 0; r < 5 && obs?.ok && run === generation && !task.cancelled; r++) {
                const waReply = await v2Engine.queryNative(
                  {
                    type: 'v2_widget_agent_request',
                    request_id: crypto.randomUUID(),
                    mode: 'fill',
                    today: todayStr,
                    tasks: [
                      {
                        field_key: item.field_key,
                        label: lbl,
                        goal: (item.lines || []).slice(0, 10),
                        current_value: '',
                        control_outline: (obs.control_outline || []).slice(0, 40),
                        overlay_outline: (obs.overlay_outline || []).slice(0, 160),
                        node_ids: (obs.node_ids || []).slice(0, 200),
                        history: history.slice(-10),
                      },
                    ],
                  },
                  'v2_widget_agent_reply',
                  55000,
                )
                if (run !== generation || task.cancelled || waReply.status !== 'ok' || !waReply.plans?.length) break
                const pl = waReply.plans[0]
                const gaveUp = pl.actions.some((a) => a.tool === 'give_up')
                const isDone = pl.actions.some((a) => a.tool === 'done')
                const execActs = pl.actions.filter((a) => a.tool !== 'done' && a.tool !== 'give_up')
                if (execActs.length) {
                  await checkActiveTab()
                  const [{ result: stepObs }] = await chrome.scripting.executeScript({
                    target,
                    world: 'ISOLATED',
                    func: (fk, acts) => globalThis.applyMateAgentTools?.execWidgetActions(fk, null, acts) || { ok: false },
                    args: [item.field_key, execActs],
                  })
                  obs = stepObs
                  if (obs?.ok) strategy.record(execActs)
                  if (obs?.ok) history.push(execActs.map(a => a.tool).join(', '))
                }
                if (gaveUp) break
                if (isDone) {
                  const finalState = (await readBack([item.field_key]))[item.field_key]
                  results[item.field_key] = finalState === 'verified' ? 'filled' : finalState || 'mismatch'
                  break
                }
              }
            } finally {
              await chrome.scripting.executeScript({
                target,
                world: 'ISOLATED',
                func: (fk) => globalThis.applyMateAgentTools?.closeWidget(fk, false),
                args: [item.field_key],
              }).catch(() => {})
            }
          }
        }
      }

      // Stage 4: AI Post-Fill Verification & Auto-Repair Loop (inspects [已填]/[空] page state & fixes any misses!)
      if (plan.session_id && hasV2 && !stopped && run === generation && !task.cancelled) {
        operation.setProgress(task, 'AI 填后巡检与自动补漏…')
        const postSnap = await distillNow(true)
        const verReply = await v2Engine.queryNative(
          {
            type: 'v2_fill_plan_request',
            request_id: crypto.randomUUID(),
            session_id: plan.session_id,
            phase: 'verify',
            page_domain: postSnap.page_domain,
            page_title: postSnap.page_title,
            outline: postSnap.outline,
            node_ids: postSnap.node_ids,
          },
          'v2_fill_plan_reply',
          88000,
        )
        if (run === generation && !task.cancelled && verReply.status === 'ok') {
          // Expand any still-missing rows caught by AI verification
          if (verReply.expand_actions?.length) {
            operation.setProgress(task, 'AI 巡检补展遗漏经历…')
            const [{ result: expVer }] = await chrome.scripting.executeScript({
              target,
              world: 'ISOLATED',
              func: (actions, u) => globalThis.applyMateV2Runner.executeMultiExpansions(actions, u),
              args: [verReply.expand_actions, url],
            })
            addedRowsCount += expVer?.executedClicks || 0
            if (expVer?.mutated && !expVer?.blockedByModal) {
              // Re-distill after newly expanded rows so AI maps those newly added fields too!
              const repairSnap = await distillNow(true)
              const repFill = await v2Engine.queryNative(
                {
                  type: 'v2_fill_plan_request',
                  request_id: crypto.randomUUID(),
                  session_id: plan.session_id,
                  phase: 'verify',
                  page_domain: repairSnap.page_domain,
                  page_title: repairSnap.page_title,
                  outline: repairSnap.outline,
                  node_ids: repairSnap.node_ids,
                },
                'v2_fill_plan_reply',
                88000,
              )
              if (repFill.status === 'ok') {
                verReply.fill_actions = repFill.fill_actions || []
                verReply.file_reminders = repFill.file_reminders || []
              }
            }
          }
          // Fill any remaining empty controls detected by AI verification
          if (verReply.fill_actions?.length && run === generation && !task.cancelled) {
            operation.setProgress(task, `AI 巡检补填 ${verReply.fill_actions.length} 项遗漏…`)
            const [{ result: boundRep }] = await chrome.scripting.executeScript({
              target,
              world: 'ISOLATED',
              func: (fa, fr) => globalThis.applyMateV2Runner.bindAIFillPlan(fa, fr),
              args: [verReply.fill_actions || [], verReply.file_reminders || []],
            })
            if (boundRep?.items?.length) {
              const repOut = await execute(boundRep.items, true)
              Object.assign(results, repOut.results)
              stopped = stopped || repOut.stopped
              displayFields = [...displayFields, ...boundRep.fields]
              activeItems.push(...(repOut.executedItems || boundRep.items))
              if (!stopped && repOut.unresolvedDropdowns?.length) {
                stopped = (await resolvePendingDropdowns(repOut.unresolvedDropdowns, boundRep.items, results)) || stopped
              }
            }
            if (boundRep?.fileItems?.length && !activeFileItems.length) {
              activeFileItems = boundRep.fileItems
            }
          }
        }
      }

      // Phase 4: One-click file attachment injection + upload reminders
      const fileOutcome = []
      let uploadedCount = 0
      let pendingFileCount = 0
      if (activeFileItems.length && !stopped && run === generation && !task.cancelled) {
        for (const fItem of activeFileItems) {
          if (fItem.attachment_id && typeof v2Engine?.fetchAttachment === 'function') {
            operation.setProgress(task, `上传附件：${fItem.filename || fItem.label}…`)
            const blob = await v2Engine.fetchAttachment(fItem.attachment_id)
            if (blob?.chunks?.length) {
              await checkActiveTab()
              const [{ result: injStatus }] = await chrome.scripting.executeScript({
                target,
                world: 'ISOLATED',
                func: (fk, nid, fn, mt, ch) => globalThis.applyMateV2Runner?.injectFile(fk, nid, fn, mt, ch) || 'failed',
                args: [fItem.field_key, fItem.node_id || null, blob.filename, blob.mimeType, blob.chunks],
              })
              results[fItem.field_key] = injStatus === 'uploaded' ? 'uploaded' : 'failed'
              if (injStatus === 'uploaded') {
                uploadedCount++
                fileOutcome.push({ ...fItem, status: 'uploaded' })
                continue
              }
            }
          }
          results[fItem.field_key] = 'manual'
          pendingFileCount++
          fileOutcome.push({ ...fItem, status: 'manual' })
        }
      }

      renderFileReminders(fileOutcome, target)

      let rangeReview = null
      const planned = [...new Set(activeItems.map(i => i.field_key))]
      if (planned.length && !stopped && run === generation && !task.cancelled) {
        operation.setProgress(task, '重新读取实际选中项和日期…')
        await new Promise(resolve => setTimeout(resolve, 350))
        const actual = await readBack(planned)
        const [{result:coverage}] = await chrome.scripting.executeScript({
          target,world:'ISOLATED',args:[actual],
          func: status => globalThis.applyMateVerify?.rangeCoverage?.(status) ?? null,
        })
        rangeReview = coverage
        for (const key of planned) {
          if (/^range_/.test(results[key]) || ['edited','confirm','manual','conflict','changed','preserved','stopped'].includes(results[key])) continue
          strategies.get(key)?.finish(actual[key])
          if (actual[key] === 'verified') results[key] = results[key] === 'same' ? 'same' : 'filled'
          else if (['same','filled'].includes(results[key]) || ['edited','changed','validation','partial'].includes(actual[key])) {
            results[key] = actual[key] || 'unverified'
          } else results[key] ??= 'unverified'
        }
      }
      missing = (fillOut.missingKeys || []).filter(k => !['filled','same'].includes(results[k])).length
      const states = Object.values(results)
      const filled = states.filter((v) => v === 'filled').length,
        same = states.filter((v) => v === 'same').length
      const extra = revealed.map((f, i) => ({ ...f, field_key: `new_${i}` }))
      for (const f of extra) results[f.field_key] = 'revealed'
      const shownFields = displayFields.length ? displayFields : scan?.fields || []
      const left = Math.max(0, shownFields.length - filled - same - uploadedCount)
      showFields([...shownFields, ...extra], results)

      const failed = states.filter((v) =>
        ['failed', 'validation', 'lost', 'unsupported', 'ambiguous', 'no_option', 'changed', 'unverified','mismatch','partial'].includes(v),
      ).length
      const review = states.filter((v) => v === 'confirm' || /^range_/.test(v)).length
      const protectedCount = states.filter((v) => ['preserved', 'edited', 'conflict', 'contest_unverified'].includes(v)).length
      const report = $('report')
      report.hidden = false
      report.textContent = [
        `已填写 ${filled} · 已一致 ${same}${uploadedCount ? ` · 已上传 ${uploadedCount}` : ''} · 待核对 ${left + extra.length}`,
        addedRowsCount ? `自动添加经历 ${addedRowsCount} 段` : '',
        rangeReview?.total ? '起止日期核验通过 ' + rangeReview.passed + ' / ' + rangeReview.total + ' 组' : '',
        rangeReview?.missing ? '有 ' + rangeReview.missing + ' 组日期未完整纳入计划，请保留展开的经历并重新扫描' : '',
        planned.length ? '计划内核验通过 ' + (filled + same) + ' / ' + planned.length : '',
        states.includes('mismatch') ? '值不符 ' + states.filter(v => v === 'mismatch').length + ' 项' : '',
        states.includes('partial') ? '部分匹配 ' + states.filter(v => v === 'partial').length + ' 项' : '',
        states.includes('range_present') ? '未找到“至今”，请在桌面端确认本次结束日期或在网页手填' : '',
        states.includes('range_incomplete') ? '缺少起止时间，请展开全部经历后重新扫描' : '',
        states.includes('range_day') ? '网站要求具体日，请补充完整年月日' : '',
        states.includes('range_order') ? '开始日期晚于结束日期，请核对' : '',
        states.includes('range_unverified') ? '日期区间未能完整回读，请在原表单核对' : '',
        aiStatusNote ? aiStatusNote : '',
        pendingFileCount ? `待上传附件 ${pendingFileCount} 项` : '',
        missing ? `必填未填 ${missing} 项` : '',
        failed ? `未写入 ${failed} 项` : '',
        protectedCount ? `已保护内容 ${protectedCount} 项` : '',
        review ? `需亲自确认 ${review} 项` : '',
        extra.length ? `新出现 ${extra.length} 项` : '',
      ]
        .filter(Boolean)
        .join('\n')
      status.hidden = false
      status.dataset.tone = filled + same + uploadedCount ? 'success' : 'idle'
      status.textContent =
        (stopped ? '已停止 · ' : '') +
        `已填写 ${filled} 项${same ? `，一致 ${same} 项` : ''}${uploadedCount ? `，上传 ${uploadedCount} 个附件` : ''}`
      if (reversible) {
        undo.hidden = false
        undo.textContent = `撤销填写（${reversible} 项）`
        undo.onclick = async () => {
          undo.disabled = true
          try {
            const { count } = await execute(null)
            reset(true, `已撤销 ${count} 项。`)
            showFields(scan?.fields || [])
          } catch {
            fail()
          } finally {
            undo.disabled = false
          }
        }
        timer = setTimeout(
          () => {
            undo.hidden = true
            undo.onclick = null
          },
          Math.max(0, expires - Date.now()),
        )
      }
    } catch {
      fail()
    } finally {
      // The audit retains DOM references only until the final check or cancellation.
      await chrome.scripting.executeScript({
        target, world:'ISOLATED', args:[id],
        func: id => { if (globalThis.applyMateAudit?.id === id) delete globalThis.applyMateAudit },
      }).catch(() => {})
      operation.end(task)
      if (run === generation) {
        button.disabled = false
        button.textContent = '一键填写'
      }
    }
  }
  return { reset, apply }
})()

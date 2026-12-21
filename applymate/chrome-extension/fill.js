'use strict'

// Serialized into the extension's isolated world. Return only status codes, never website answers.
async function interactWithForm(items, expires, url, undoId) {
  const inspect = globalThis.applyMateTargets
  const targets = inspect?.(!items)
  if (!targets || location.href !== url || Date.now() >= expires) return null
  if (!items) return globalThis.applyMateUndo?.(undoId) ?? null
  delete globalThis.applyMateUndo
  const { bind, existing } = globalThis.applyMateRows
  const binding = bind(items, targets)
  items = binding.items
  const task = globalThis.applyMateTask
  let undoing = false
  const initial = globalThis.applyMateInspect().result.fields
  const checks = new Map()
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
        elements.every(
          (e) =>
            e.matches(`[role=${field.type}][aria-checked]`) &&
            displayed(e) &&
            !e.querySelector('button,a,input,[contenteditable]'),
        )
      ) {
        const chosen = field.options.map((o) => lines.includes(o.label))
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
        if (!el.name || lines.length !== 1) return
        const siblings = [...el.getRootNode().querySelectorAll('input[type="radio"]')].filter(
          (n) => n.name === el.name && n.form === el.form,
        )
        if (siblings.some((n) => !elements.includes(n))) return
      }
      const desired = field.options.map((o) => lines.includes(o.label))
      if (desired.filter(Boolean).length !== lines.length) return
      return {
        read: () => elements.map((n) => n.checked),
        desired,
        write: (values = desired) =>
          elements.forEach((n, i) => {
            if (n.checked !== values[i] && (n.type === 'checkbox' || values[i] || !values.some(Boolean)))
              set(n, 'checked', values[i])
          }),
      }
    }
    if (field.type === 'select') {
      if (!el.matches('select') || el.multiple || lines.length !== 1) return
      const label = (o) => o.getAttribute('label') || o.getAttribute('aria-label') || o.text
      const exact = [...el.options].filter((o) => norm(label(o)) === norm(lines[0]))
      const matches = exact.length
        ? exact
        : [...el.options].filter((o) => equivalent(field, label(o), lines[0]))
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
        el.type === (field.native_type || field.type)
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
    setter.call(el, value)
    for (const event of ['input', 'change'])
      el.dispatchEvent(new Event(event, { bubbles: true, composed: true }))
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
  const optionLabel = (n) =>
    norm(
      n.getAttribute('aria-label') ||
        n.querySelector(
          '.ant-cascader-menu-item-content,.el-cascader-node__label,.ant-select-item-option-content',
        )?.textContent ||
        n.textContent,
    )
  const academic = (field) => /专业|学科|门类|一级学科/.test(field.label)
  function equivalent(field, actual, desired) {
    const a = norm(actual),
      b = norm(desired)
    if (a === b) return true
    if (academic(field)) return a.replace(/^[（(【\[]?\d{2,7}[tk]*[）)】\]]?[.、:：\s-]*/, '') === b
    if (/学历|学位|degree/i.test(field.label)) {
      const levels = [
        ['硕士', '硕士研究生', 'master'],
        ['博士', '博士研究生', 'phd'],
        ['本科', '学士', '本科生', 'bachelor'],
        ['专科', '大专'],
      ]
      return levels.some((level) => level.includes(a) && level.includes(b))
    }
    return false
  }
  const blocked =
    'a,button:not([type=button]),[hidden],[aria-hidden=true],[aria-disabled=true],:disabled,[inert],.is-disabled,.ant-select-item-option-disabled,.ant-cascader-menu-item-disabled'
  const displayed = (n) =>
    !!n?.getClientRects().length && n.checkVisibility({ checkVisibilityCSS: true }) && !n.closest(blocked)
  const popup =
    '.ant-select-dropdown,.ant-cascader-menus,.ant-cascader-dropdown,.el-select-dropdown,.el-cascader-panel,.arco-select-popup,.semi-select-option-list,.ivu-select-dropdown'
  const choiceSelector =
    '[role=option],[role=treeitem],.ant-select-item-option,.ant-cascader-menu-item,.el-select-dropdown__item,.el-cascader-node,.semi-select-option,.arco-select-option,.ivu-select-item'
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
    return [...el.getRootNode().querySelectorAll(popup)].filter(
      (n) => displayed(n) && !n.parentElement?.closest(popup),
    )
  }
  function click(n) {
    if (!displayed(n) || !live()) return false
    const init = { bubbles: true, cancelable: true, view: n.ownerDocument.defaultView }
    n.dispatchEvent(new MouseEvent('mousedown', init))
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
    if (
      lines.length !== 1 ||
      el.closest(blocked) ||
      el.matches('[aria-multiselectable=true],.ant-select-multiple') ||
      el.querySelector('a,button:not([type=button]),input[type=file],input[type=password]')
    )
      return 'unsupported'
    const input = el.matches('input') ? el : el.querySelector('input:not([type=hidden])')
    let label = lines[0]
    const previous = openPopups(el)
    const roots = () => {
      const explicit = owned(el)
      if (explicit.length || field.type === 'listbox') return [el, ...explicit]
      // Portal libraries may omit aria-controls. Only accept a single newly opened library popup.
      const fresh = openPopups(el).filter((n) => !previous.includes(n))
      return fresh.length === 1 ? [el, fresh[0]] : [el]
    }
    const options = () =>
      [...new Set(roots().flatMap((root) => [...root.querySelectorAll(choiceSelector)]))].filter(
        (n) =>
          displayed(n) &&
          !n.querySelector('input,textarea,button,a,[contenteditable]') &&
          !n.parentElement.closest(choiceSelector),
      )
    const matches = (nodes, value) => {
      const exact = nodes.filter((n) => optionLabel(n) === norm(value))
      return exact.length ? exact : nodes.filter((n) => equivalent(field, optionLabel(n), value))
    }
    // Search text alone is not a selection. Require a real option click plus an observed close.
    let closedAfterChoice = false
    const selected = () => {
      const current = [
        ...el.querySelectorAll(
          '[class*="selection-item" i],.el-select__selected-item,.ant-cascader-picker-label,.arco-select-view-value,.semi-select-selection-text,[class~="selected"]',
        ),
      ]
      return (
        (closedAfterChoice && input && equivalent(field, input.value, label)) ||
        current.some((n) => equivalent(field, n.textContent.split(/\s*[/>›]\s*/).pop(), label)) ||
        (!input && equivalent(field, el.textContent.split(/\s*[/>›]\s*/).pop(), label)) ||
        options().some(
          (n) =>
            n.matches('[aria-selected=true],.is-selected,.ant-select-item-option-selected') &&
            equivalent(field, optionLabel(n), label),
        )
      )
    }
    checks.set(
      field.field_key,
      () => selected() || (!searched && !!input && equivalent(field, input.value, label)),
    )
    let searched = false,
      chosen = false
    if (selected() || (input?.readOnly && equivalent(field, input.value, label))) return 'same'
    const trigger =
      el.querySelector('.ant-select-selector,.el-select__wrapper,.el-input__inner,.arco-select-view') || el
    if (
      field.type !== 'listbox' &&
      !el.matches('[aria-expanded=true]') &&
      !el.querySelector('[aria-expanded=true]')
    )
      click(trigger)
    const check = () => live() && untouched(target) && inspect(true)?.has(field.field_key)
    const search = (v) => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, v)
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
    }
    try {
      let remaining = [...path]
      for (let step = 0; step <= path.length; step++) {
        let choice,
          parent = false
        const scrolled = new Map()
        for (let wait = 0; wait < 30; wait++) {
          await pause(60)
          if (!live() || !untouched(target)) return 'changed'
          const all = options()
          const hits = matches(all, label)
          if (hits.length > 1) return 'ambiguous'
          if (hits.length === 1) {
            choice = hits[0]
            break
          }
          // Only traverse declared branches. A similar terminal option must never be clicked.
          const branches = all.filter(
            (n) =>
              n.matches('[aria-expanded=false],[aria-haspopup=menu],.ant-cascader-menu-item-expand') ||
              n.querySelector('.el-cascader-node__postfix,.ant-cascader-menu-item-expand-icon'),
          )
          for (const [i, ancestor] of remaining.entries()) {
            const parents = matches(branches, ancestor)
            if (parents.length > 1) return 'ambiguous'
            if (parents.length) {
              choice = parents[0]
              remaining = remaining.slice(i + 1)
              parent = true
              break
            }
          }
          if (choice) break
          // Only scroll an owned popup. A virtual list can replace every option while scrolling.
          if (wait >= 6 && wait % 2 === 0 && !branches.length && all.length) {
            const lists = roots().flatMap((root) => [
              root,
              ...root.querySelectorAll('[role=listbox],.rc-virtual-list-holder,[class*=virtual i]'),
            ])
            const scrollable = [...new Set(lists)].filter(
              (n) =>
                n !== el &&
                n.clientHeight > 0 &&
                n.scrollHeight > n.clientHeight + 1 &&
                n.querySelector(choiceSelector) &&
                /scroll|auto/.test(n.ownerDocument.defaultView.getComputedStyle(n).overflowY),
            )
            if (scrollable.length === 1) {
              const list = scrollable[0],
                count = scrolled.get(list) || 0
              if (count < 8 && list.scrollTop + list.clientHeight < list.scrollHeight - 1) {
                list.scrollTop += Math.max(1, Math.floor(list.clientHeight * 0.85))
                scrolled.set(list, count + 1)
                continue
              }
            }
          }
          if (
            wait >= 4 &&
            step === 0 &&
            !branches.length &&
            path.length &&
            /^(?:学科类别|专业类别|学科分类|专业分类|专业大类)$/.test(field.label)
          ) {
            const broad = matches(all, path[0])
            if (broad.length > 1) return 'ambiguous'
            if (broad.length === 1) {
              label = path[0]
              choice = broad[0]
              break
            }
          }
          if (
            wait === 2 &&
            step === 0 &&
            !branches.length &&
            input &&
            !input.readOnly &&
            !input.disabled &&
            !input.value &&
            input.matches('input:is([type=text],[type=search],:not([type]))') &&
            (input.matches('[aria-autocomplete=list],[aria-autocomplete=both]') ||
              (/^竞赛 /.test(field.group) && input.matches('[role=combobox][aria-controls]') && owned(el).length === 1) ||
              el.matches(
                '.ant-select-show-search,.el-select,.arco-select,.semi-select-filter,.semi-select-search',
              )) &&
            !input.matches('[autocomplete=one-time-code],[autocomplete^=cc-]') &&
            label.length <= 120 &&
            check()
          ) {
            searched = true
            search(label)
          }
        }
        if (!choice) return 'no_option'
        const expanded = [el, input].find(n => n?.getAttribute('aria-expanded') === 'true')
        if (!check() || !click(choice)) return 'changed'
        if (parent) continue
        for (let attempt = 0; attempt < 8; attempt++) {
          await pause(70)
          if (!live() || !untouched(target)) return 'changed'
          closedAfterChoice = searched && expanded?.getAttribute('aria-expanded') === 'false' && !displayed(choice)
          if (
            selected() ||
            choice.matches('[aria-selected=true],.is-selected') ||
            (input && !searched && equivalent(field, input.value?.split(/\s*[/>›]\s*/).pop(), label))
          ) {
            chosen = true
            return 'filled'
          }
        }
        return 'failed'
      }
      return 'no_option'
    } finally {
      if (!chosen && live() && untouched(target)) {
        if (searched && input.value === lines[0] && !selected()) search('')
        if (el.matches('[aria-expanded=true],:has([aria-expanded=true])'))
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      }
    }
  }

  // Calendar widgets: only operate on explicitly dated cells, never infer day 1 or click a submit/OK button.
  async function calendar(target, lines) {
    const el = target.elements[0]
    const picker = el.closest(
      '.ant-picker,.el-date-editor,.ant-calendar-picker,.arco-picker,.semi-datepicker,.semi-datepicker-range-input,[class*=date-picker i],[class*=datepicker i]',
    )
    if (
      (!picker && !el.hasAttribute('aria-controls')) ||
      lines.length !== 1 ||
      !/^\d{4}[-./年]\d{1,2}月?$/.test(lines[0])
    )
      return 'unsupported'
    const month = (text) => {
      const m = text?.trim().match(/^(\d{4})[-./年](\d{1,2})月?$/)
      return m && `${m[1]}-${m[2].padStart(2, '0')}`
    }
    const desired = month(lines[0])
    checks.set(target.field.field_key, () => month(el.value) === desired)
    if (month(el.value) === desired) return 'same'
    const selector =
      '.ant-picker-dropdown,.el-picker-panel,.ant-calendar-picker-container,.arco-picker-container,.semi-datepicker-dropdown,.semi-datepicker-popup'
    const panels = () => [...el.getRootNode().querySelectorAll(selector)].filter(displayed)
    const before = panels()
    el.focus({ preventScroll: true })
    if (!click(el)) return 'unsupported'
    for (let tries = 0; tries < 22; tries++) {
      await pause(65)
      if (!live() || !untouched(target) || !inspect(true)?.has(target.field.field_key)) return 'changed'
      const associated = [...owned(el), ...(picker ? owned(picker) : [])].filter(displayed)
      const menus = associated.length
        ? [...new Set(associated)]
        : panels().filter((p) => !before.includes(p) || picker?.contains(p))
      if (menus.length > 1) return 'ambiguous'
      if (!menus.length) continue
      const menu = menus[0]
      const cells = [
        ...menu.querySelectorAll('td[title],[role=gridcell][aria-label],.ant-picker-cell[title]'),
      ].filter(
        (n) =>
          displayed(n) &&
          !n.matches('.ant-picker-cell-disabled,.disabled') &&
          !n.querySelector('a,button,input') &&
          month(n.title || n.getAttribute('aria-label')),
      )
      const found = cells.filter((n) => month(n.title || n.getAttribute('aria-label')) === desired)
      if (found.length > 1) return 'ambiguous'
      if (found.length === 1) {
        click(found[0].querySelector('.ant-picker-cell-inner') || found[0])
        await pause(150)
        // A range may not commit until the second endpoint is selected. Verify it at the end.
        return 'pending'
      }
      if (!cells.length) continue
      const years = cells.map((n) => Number(month(n.title || n.getAttribute('aria-label')).slice(0, 4)))
      const year = Number(desired.slice(0, 4))
      const direction = year < Math.min(...years) ? 'prev' : year > Math.max(...years) ? 'next' : null
      if (!direction) break
      const arrows = [
        ...menu.querySelectorAll(`button[type=button].ant-picker-header-super-${direction}-btn`),
      ].filter(displayed)
      if (arrows.length !== 1 || !click(arrows[0])) break
      await pause(90)
    }
    return 'no_option'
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
      const target = valid?.get(key)
      if (!target || !untouched(target)) continue
      try {
        if (binding.guards.has(key) && !binding.guards.get(key)(results)) {
          results[key] = /^竞赛 /.test(target.field.group) ? 'contest_unverified' : 'conflict'
          continue
        }
        if (/证件|签证|薪资|工作授权|同意|隐私|电子签名|法律声明/.test(target.field.label)) {
          results[key] = 'confirm'
          continue
        }
        if (['combobox', 'listbox'].includes(target.field.type) || target.elements[0].readOnly) {
          const current = existing(target)
          if (current) {
            checks.set(key, () => lines.length === 1 && equivalent(target.field, existing(target), lines[0]))
            results[key] = checks.get(key)() ? 'same' : 'preserved'
            continue
          }
        }
        if (target.elements[0]?.matches('input[readonly]') && target.field.type === 'text') {
          results[key] = await calendar(target, lines)
          if (results[key] === 'pending') pendingDates.push({ key, target, value: lines[0] })
          continue
        }
        if (['combobox', 'listbox'].includes(target.field.type)) {
          results[key] = await choose(target, lines, choice_path)
          continue
        }
        let op = control(target, lines)
        if (!op && target.field.type === 'select' && academic(target.field)) {
          // Native child selects are often populated asynchronously after a change event.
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
        if (Array.isArray(before) ? before.some((v, i) => v && !op.desired[i]) : existing(target)) {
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
  // Wait for delayed framework validation, including property-only changes which do not emit mutations.
  if (!stopped) await new Promise((resolve) => setTimeout(resolve, 550))
  for (const { key, target, value } of pendingDates) {
    const parts = (text) =>
      text
        .trim()
        .split(/[-./年月]/)
        .filter(Boolean)
        .map(Number)
    results[key] =
      untouched(target) && same(parts(target.elements[0].value), parts(value)) ? 'filled' : 'failed'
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
  const invalid = (e) =>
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
  for (const { field } of targets.values()) {
    const key = field.field_key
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
        ? !elements.some((e) => e.checked || e.getAttribute('aria-checked') === 'true')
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
  if (reversible.length) {
    // Original values never leave this isolated document; do not undo later user edits.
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
    reversible: reversible.length,
    missing: missing.length,
    stopped: stopped || !live(),
    revealed,
  }
}

const fillPanel = (() => {
  const scanAgain = () => scan(true)
  const button = $('fill-pull'),
    undo = $('fill-undo'),
    status = $('fill-status')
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
    $('rescan').hidden = true
    undo.onclick = null
    status.hidden = !message
    status.textContent = message
    status.dataset.tone = tone
  }
  async function apply(plan) {
    const run = ++generation,
      scan = lastResult,
      url = currentUrl,
      expires = plan.expires_at * 1000
    const target = { tabId: currentTabId, documentIds: [scanDocumentId] }
    const id = crypto.randomUUID()
    button.disabled = true
    button.textContent = '正在填写并核对…'
    const fail = () => {
      if (run === generation) reset(true, '表单已变化或连接失效，请重新识别并发送到桌面端。', 'error')
    }
    async function execute(items) {
      const tab = await activeTab()
      if (!url || tab?.id !== target.tabId || tab.url !== url || run !== generation || Date.now() >= expires)
        throw Error()
      const [{ result }] = await chrome.scripting.executeScript({
        target,
        world: 'ISOLATED',
        func: interactWithForm,
        args: [items, expires, url, id],
      })
      if (!result || run !== generation) throw Error()
      return result
    }
    let task
    try {
      task = await operation.start(target, '正在核对网页和简历…')
      const { results, reversible, missing, stopped, revealed } = await execute(plan.items)
      const states = Object.values(results)
      const filled = states.filter((v) => v === 'filled').length,
        same = states.filter((v) => v === 'same').length
      const left = scan.fields.length - filled - same
      const extra = revealed.map((f, i) => ({ ...f, field_key: `new_${i}` }))
      for (const f of extra) results[f.field_key] = 'revealed'
      showFields([...scan.fields, ...extra], results)
      const failed = states.filter((v) =>
        ['failed', 'validation', 'lost', 'unsupported', 'ambiguous', 'no_option', 'changed'].includes(v),
      ).length
      const review = states.filter((v) => v === 'confirm').length
      const protectedCount = states.filter((v) => ['preserved', 'edited', 'conflict', 'contest_unverified'].includes(v)).length
      const report = $('report')
      report.hidden = false
      $('rescan').hidden = !extra.length && !failed
      $('rescan').onclick = () => scanAgain()
      report.textContent = [
        scanDetails,
        `写入 ${filled} · 一致 ${same} · 未自动完成 ${left + extra.length}`,
        `待确认 ${review} · 未识别 ${scan.summary.unidentified + extra.filter((f) => !f.label).length} · 失败或变化 ${failed}`,
        protectedCount ? `已有内容或经历冲突 ${protectedCount} 项，已保护` : '',
        `原表单必填未填 ${missing} 项`,
        extra.length
          ? `新出现 ${extra.length} 项（必填 ${extra.filter((f) => f.required).length}），请重新识别后发送匹配。`
          : '',
        failed ? '展开字段查看原因，核对后从桌面重新发送即可重试。' : '',
        review ? '请在官网亲自确认授权、声明或敏感信息。' : '',
        '提交前请逐项核对，插件不会提交。',
      ]
        .filter(Boolean)
        .join('\n')
      status.hidden = false
      status.dataset.tone = filled + same ? 'success' : 'idle'
      status.textContent =
        (stopped ? '任务已停止。' : '') +
        `已填写 ${filled} 项，已有一致 ${same} 项。${left ? `另有 ${left} 项请在下方核对。` : ''}未提交申请。`
      if (reversible) {
        undo.hidden = false
        undo.textContent = `撤销填写（${reversible} 项）`
        undo.onclick = async () => {
          undo.disabled = true
          try {
            const { count } = await execute(null)
            reset(true, `已撤销 ${count} 项。请核对其余内容，重新填写前请从桌面端再次发送。`)
            showFields(scan.fields)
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
      operation.end(task)
      if (run === generation) {
        button.disabled = false
        button.textContent = '一键填写'
      }
    }
  }
  return { reset, apply }
})()

// Runs only on an explicit fill. Existing answers stay in the isolated document.
;(() => {
  const anchors = {
    项目经历: /^(项目名称|项目名|课题名称|项目标题|project name|project title)$/i,
    竞赛: /^(竞赛名称|比赛名称|赛事名称|获奖名称|奖项名称|competition|contest name)$/i,
    实习经历: /^(公司名称|公司|单位名称|实习单位|employer|company name)$/i,
    工作经历: /^(公司名称|公司|单位名称|employer|company name)$/i,
    教育经历: /^(学校名称|学校|毕业院校|就读学校|院校名称|university|school name)$/i,
    获奖经历: /^(奖项名称|获奖名称|荣誉名称)$/,
    资格证书: /^(证书名称|名称)$/,
    语言能力: /^(语言|语种)$/,
  }
  const norm = (value) =>
    String(value || '')
      .normalize('NFKC')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase()
  const selected =
    '.ant-select-selection-selected-value,.ant-select-selection-item,.el-select__selected-item,.el-select__tags-text,.semi-select-selection-text,.arco-select-view-value,.t-select__single,.n-base-selection-input__content,[class~="selected"],[class*="selectedValue" i]'
  function existing(target) {
    const {
      elements: [el],
      field,
    } = target
    if (!el || field.type === 'file' || /证件|授权|密码|薪资|身份证/.test(field.label)) return ''
    if (el.matches('select')) return el.value ? el.selectedOptions[0]?.text.trim() : ''
    if (el.matches('[type=radio],[type=checkbox],[role=radio],[role=checkbox],[role=switch],[aria-pressed]')) {
      return target.elements.some((n) => n.checked || n.getAttribute('aria-checked') === 'true' || n.getAttribute('aria-pressed') === 'true') ? '✓' : ''
    }
    const display = el.querySelector(selected) || el.closest('[class*=select i]')?.querySelector(selected)
    if (display) return display.textContent.trim()
    if (el.matches('input,textarea')) return el.value.trim()
    const inner = el.querySelector('input:not([type=hidden]):not([type=password]):not([type=file])')
    if (inner?.value) return inner.value.trim()
    const active = el.querySelector('[role=option][aria-selected=true]')
    if (active) return active.textContent.trim()
    if (el.isContentEditable) return el.textContent.trim()
    if (field.type === 'combobox' && !el.querySelector('input,[role=option]')) {
      const v = el.textContent.trim()
      return /^(?:请选择|请搜索|select\b|choose\b|--)/i.test(v) ? '' : v
    }
    return ''
  }
  function bind(items, targets, overwrite = true) {
    const plans = new Map(items.map((item) => [item.field_key, item]))
    const sections = new Map(),
      passthrough = [],
      guards = new Map(),
      skipped = new Map()
    for (const [key, target] of targets) {
      const { field } = target
      const parts = field.group?.match(/^(.+) ([1-9]\d?)$/)
      if (!parts && field.group === '竞赛') {
        if (plans.has(key)) {
          if (overwrite) passthrough.push(plans.get(key))
          else skipped.set(key, 'conflict')
        }
        continue
      }
      if (!parts || !anchors[parts[1]]) {
        if (plans.has(key)) passthrough.push(plans.get(key))
        continue
      }
      const title = parts[1]
      if (!sections.has(title)) sections.set(title, new Map())
      const groups = sections.get(title)
      if (!groups.has(field.group)) groups.set(field.group, [])
      groups.get(field.group).push(target)
    }
    for (const [title, groups] of sections) {
      const rows = [...groups.values()].map((fields) => {
        const names = fields.filter((t) => anchors[title].test(t.field.label))
        const name = names.length === 1 ? names[0] : null
        const source = (t) => plans.get(t?.field.field_key)?.lines[0]
        const current = name ? norm(existing(name)) : ''
        return { fields, name, current, expected: norm(source(name)), source }
      })
      const used = new Set(),
        assigned = new Map()
      // Reserve nonempty identities before allocating remaining slots, even when the page order is C,A,B.
      for (const row of rows) {
        if (!row.current) continue
        let hits = rows.filter((r) => r.expected === row.current)
        for (const t of row.fields) {
          if (!/^(学历|学位|职位名称|开始时间|结束时间|项目角色|专业)$/.test(t.field.label)) continue
          const value = norm(existing(t))
          if (!value) continue
          hits = hits.filter((r) => {
            const other = r.fields.find((v) => v.field.label === t.field.label)
            const expected = norm(r.source(other))
            return !expected || expected === value
          })
        }
        for (const candidate of hits) used.add(candidate)
        if (hits.length === 1) assigned.set(row, hits[0])
      }
      const uncertain = !overwrite && rows.some((r) => r.current && !assigned.has(r))
      for (const row of rows) {
        let from = assigned.get(row)
        if (!from && (overwrite || (!row.current && !uncertain))) {
          const partial = !overwrite && row.fields.some((t) => existing(t))
          if (!partial)
            from =
              rows.find((r) => !used.has(r) && r.expected) || (!used.has(row) && !row.expected ? row : null)
          if (from) used.add(from)
        }
        const ambiguous = from && [...assigned.values()].filter((v) => v === from).length > 1
        // Never write a contest description until its own event name has been verified (unless overwriting directly).
        const contest = title === '竞赛'
        const ordered = contest && row.name ? [row.name, ...row.fields.filter(t => t !== row.name)] : row.fields
        for (const t of ordered) {
          const f = t.field
          const candidates =
            from?.fields.filter((v) => v.field.label === f.label && v.field.type === f.type) || []
          if (
            !from ||
            (!overwrite && contest && (!row.name || !from.expected)) ||
            ambiguous ||
            candidates.length !== 1 ||
            row.fields.filter((v) => v.field.label === f.label).length !== 1
          ) {
            if (!overwrite && (plans.has(f.field_key) || row.current)) skipped.set(f.field_key, 'conflict')
            continue
          }
          const item = plans.get(candidates[0].field.field_key)
          if (!item) continue
          if (!overwrite && row.name)
            guards.set(f.field_key, (results) => {
              if (contest && t !== row.name && !['filled', 'same'].includes(results[row.name.field.field_key])) return false
              const now = norm(existing(row.name))
              return row.name.elements[0].isConnected && (now ? now === from.expected : !row.current && (!contest || t === row.name))
            })
          passthrough.push({ ...item, field_key: f.field_key })
        }
      }
    }
    return { items: passthrough, guards, skipped }
  }
  globalThis.applyMateRows = { bind, existing }
})()

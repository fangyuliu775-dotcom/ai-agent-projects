// Lives in the isolated document. No raw web answers leave this verifier.
;(() => {
  const present = /^(?:至今|现在|在读|在职|目前|present|now|current)$/i
  function parse(raw, hint = '') {
    let s = String(raw || '').normalize('NFKC').trim().replace(/号$/, '日')
    s = s.replace(/^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}.*$/, '$1')
    const compact = s.match(/^(\d{4})(\d{2})(\d{2})$/)
    if (compact) s = compact.slice(1).join('-')
    const local = s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/)
    if (local && /(?:dd|mm)[-./](?:dd|mm)[-./]yyyy/i.test(hint)) {
      const md = /mm[-./]dd[-./]yyyy/i.test(hint)
      s = [local[3],local[md ? 1 : 2],local[md ? 2 : 1]].join('-')
    }
    const m = s.match(/^(\d{4})\s*[-./年]\s*(\d{1,2})(?:\s*[-./月]\s*(\d{1,2})\s*日?)?\s*月?$/)
    if (!m) return null
    const year = +m[1], month = +m[2], day = m[3] ? +m[3] : null
    if (year < 1900 || year > 2199 || month < 1 || month > 12) return null
    if (day !== null && (!day || day > new Date(Date.UTC(year, month, 0)).getUTCDate())) return null
    const ym = year + '-' + String(month).padStart(2, '0')
    return { year, month, day, ym, ymd: day ? ym + '-' + String(day).padStart(2, '0') : null }
  }
  function precision(el, field = {}) {
    if (el.type === 'date' || el.type === 'month') return el.type
    const hint = [el.getAttribute('placeholder'),el.getAttribute('data-format'),el.getAttribute('aria-placeholder'),field.format_hint].filter(Boolean).join(' ')
    if (/dd|年月日|月\s*d?\s*日|精确到日|yyyy[-./]m{1,2}[-./]d\b/i.test(hint)) return 'date'
    if (/yyyy[-./年]?mm|年月|月份|精确到月/i.test(hint)) return 'month'
    return 'unknown'
  }
  function format(want,hint) {
    const mm = String(want.month).padStart(2,'0')
    const dd = want.day ? String(want.day).padStart(2,'0') : ''
    if (/年.*月/.test(hint)) return want.year+'年'+mm+'月'+(dd ? dd+'日' : '')
    const sep = /yyyyMMdd/i.test(hint) ? '' : hint.includes('/') ? '/' : hint.includes('.') ? '.' : '-'
    if (dd && /dd[-./]mm[-./]yyyy/i.test(hint)) return [dd,mm,want.year].join(sep)
    if (dd && /mm[-./]dd[-./]yyyy/i.test(hint)) return [mm,dd,want.year].join(sep)
    return [want.year,mm,dd].filter(Boolean).join(sep)
  }
  function dateMatches(raw, want, unit = 'unknown', hint = '') {
    const got = parse(raw,hint)
    if (!got || !want || got.ym !== want.ym) return false
    if (unit === 'month') return got.day === null
    if (unit === 'date' && want.day === null) return false
    return got.day === want.day
  }
  // Return a single action tied to the currently visible DOM. The two panels can
  // show non-consecutive months and their arrow sets can differ.
  function calendarStep(panels, goal, unit = 'date') {
    const period = p => p.year*12 + p.month
    const day = unit === 'date'
    const usable = panels.filter(p=>p.year && (day ? p.month : p.monthCells.length))
    const distance = p => day ? period(goal) - period(p) : (goal.year - p.year)*12
    const current = usable.filter(p=>!distance(p))
    if (current.length) {
      const hits = current.flatMap(p => day
        ? p.dayCells.filter(d=>d.day===goal.day && (!d.parsed || d.parsed.ymd===goal.ymd))
        : p.monthCells.filter(m=>m.month===goal.month))
      return hits.length===1 ? {el:hits[0].el,select:true} : null
    }
    const moves = []
    for (const p of usable) {
      const delta = distance(p)
      const dir = delta < 0 ? 'prev' : 'next'
      for (const [name,step] of [['Year',12],['Month',1]]) {
        if (Math.abs(delta)<step || (!day && step===1)) continue
        const buttons = p[dir+name+'Btns']
        if (buttons?.length===1) moves.push({el:buttons[0],remaining:Math.abs(delta)-step})
      }
    }
    return moves.sort((a,b)=>a.remaining-b.remaining)[0] || null
  }

  // A single transaction owns both endpoints, all calendar mutations and both
  // delayed verification callbacks. Never count a transient popup value as saved.
  async function fillRange({inputs, box, raw, hints, safe, pause, click, set, displayed, register, overwrite}) {
    const ov = globalThis.applyMateOverlay
    const policy = globalThis.applyMatePolicy
    const ongoing = present.test(raw[1])
    const goals = raw.map((v,i)=>parse(v,hints[i]))
    if (!goals[0] || (!goals[1] && !ongoing)) return 'range_incomplete'
    if (!ongoing && (goals[0].ymd && goals[1].ymd ? goals[0].ymd > goals[1].ymd : goals[0].ym > goals[1].ym))
      return 'range_order'
    const before = inputs.map(n=>n.value)
    const unchanged = () => inputs.every((n,i)=>n.value===before[i])
    let unit = inputs.every(n=>precision(n)==='month') ? 'month' : 'unknown'
    let presentControl = null
    const checked = () => presentControl?.isConnected &&
      (presentControl.checked || presentControl.getAttribute('aria-checked')==='true' ||
       presentControl.getAttribute('aria-pressed')==='true')
    const matches = (n,i) => i===1 && ongoing ? (present.test(n.value.trim()) || (!n.value && checked())) :
      dateMatches(n.value,goals[i],unit,hints[i])
    const committed = () => inputs.every((n,i)=>n.isConnected && matches(n,i))
    register(committed)
    if (committed() && (unit==='month' || goals[0].day && (ongoing || goals[1].day))) return 'same'
    if (!overwrite && before.some(Boolean)) return 'preserved'
    if (!ov || !safe() || !inputs.every(displayed)) return 'range_unverified'
    const [start] = inputs
    const diff = ov.captureOverlayDiff(start)
    let menu = null
    const observe = async () => {
      for (let retry=0;retry<5;retry++) {
        await pause(retry ? 65 : 105)
        if (!safe()) return null
        const open = diff.findAnyOpen(true)
        if (open.length>1) return null
        if (!open.length) continue
        const next = open[0]
        // Only operate a newly opened or explicitly owned calendar.
        if (next!==menu && !diff.findNew().some(n=>n===next || n.contains(next)) &&
            !(next.id && inputs.some(n=>n.getAttribute('aria-controls')===next.id))) return null
        menu = next
        const cal = ov.distillCalendar(menu)
        if (cal.panels.some(p=>p.dayCells.length || p.monthCells.length)) return cal
      }
      return null
    }
    const editors = () => {
      if (!menu || !ov.visible(menu)) return []
      const pair = [...menu.querySelectorAll('input')].filter(n=>n.type==='text' && !n.readOnly &&
        !n.matches('[aria-readonly=true]') && displayed(n))
      return pair.length===2 && policy.boundary(pair[0])==='start' && policy.boundary(pair[1])==='end' &&
        !pair.some(n=>policy.context(n).blocked || inputs.includes(n)) ? pair : []
    }
    const close = async () => {
      if (!safe() || !menu || !ov.visible(menu)) return
      const active = start.ownerDocument.activeElement
      const trigger = active && menu.contains(active) ? active : start
      trigger.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}))
      await pause(105)
    }
    const finish = async () => {
      await pause(160)
      if (!safe()) return false
      if (menu && ov.visible(menu) && diff.findAnyOpen(true).includes(menu)) {
        const buttons = ov.distillCalendar(menu).confirmBtns
        if (buttons.length===1 && click(buttons[0])) await pause(150)
      }
      if (!committed()) return false
      await close()
      return safe() && committed()
    }
    const pick = async (goal,cal) => {
      const seen = new Set()
      for (let i=0;i<52 && cal && safe();i++) {
        const signature = cal.panels.map(p=>[p.year,p.month].join('-')).join('/')
        if (seen.has(signature)) return false
        seen.add(signature)
        const move = calendarStep(cal.panels,goal,unit)
        if (!move || !click(move.el)) return false
        if (move.select) return true
        cal = await observe()
      }
      return false
    }
    try {
      start.scrollIntoView?.({block:'center',inline:'nearest'})
      if (!click(start)) return 'range_unverified'
      let cal = await observe()
      if (!cal) return 'range_unverified'
      if (cal.panels.some(p=>p.dayCells.length)) unit='date'
      else if (cal.panels.some(p=>p.monthCells.length>=6) &&
               !inputs.some(n=>precision(n)==='date') && (unit==='month' || !goals[0].day)) unit='month'
      else return 'range_unverified'
      if (unit==='date' && (!goals[0].day || (!ongoing && !goals[1].day))) return 'range_day'
      if (committed()) { await close(); return committed() ? 'same' : 'range_unverified' }
      if (ongoing) {
        const owner = box.closest('.form-item,.ant-form-item,.el-form-item,[data-field]') || box
        const controls = [...owner.querySelectorAll('label,[role=checkbox],button[type=button]')]
          .filter(n=>displayed(n) && present.test((n.textContent || n.getAttribute('aria-label') || '').trim()))
        if (cal.presentBtns.length===0 && controls.length===1)
          presentControl = controls[0].querySelector('input[type=checkbox]') || controls[0]
        if (cal.presentBtns.length!==1 && !presentControl) return 'range_present'
      }
      // Text entry is scoped to a known two-editor calendar. Do not use Enter
      // or a page-wide confirm button. Re-resolve after each React render.
      if (!ongoing && unit==='date' && editors().length===2) {
        for (const goal of goals) {
          const visibleMonth=cal.panels.some(p=>p.year===goal.year && p.month===goal.month)
          if (visibleMonth && !calendarStep(cal.panels,goal)?.select) return 'range_unverified'
        }
        let typed = true
        for (let i=0;i<2;i++) {
          const input = editors()[i]
          if (!safe() || !input) { typed=false; break }
          const hint = input.getAttribute('data-format') || input.getAttribute('placeholder') || hints[i]
          input.focus?.({preventScroll:true})
          if (!safe() || !input.isConnected) { typed=false; break }
          set(input,'value',format(goals[i],hint))
          await pause(105)
          if (committed()) break
          if (!dateMatches(editors()[i]?.value,goals[i],'date',hint)) { typed=false; break }
        }
        if (committed() || (typed && editors().length===2 && editors().every(matches))) {
          if (await finish()) return 'filled'
        }
        if (!safe()) return 'edited'
        await close()
        if (committed()) return 'filled'
        for (let wait=0; wait<4 && diff.findAnyOpen(true).length; wait++) await pause(75)
        if (!safe() || !unchanged() || diff.findAnyOpen(true).length || !click(start)) return 'range_unverified'
        cal = await observe()
      }
      if (!(await pick(goals[0],cal))) return 'range_unverified'
      cal = await observe()
      if (!safe()) return 'edited'
      if (ongoing) {
        if (cal?.presentBtns.length===1) {
          presentControl = cal.presentBtns[0]
          if (!click(presentControl)) return 'range_present'
        } else if (!presentControl || (!checked() && !click(presentControl))) return 'range_present'
      } else if (!(await pick(goals[1],cal))) return 'range_unverified'
      return await finish() ? 'filled' : 'range_unverified'
    } finally {
      try { if (!committed()) await close() } finally { diff.stop() }
    }
  }

  // Count both planned and unplanned visible ranges, never return any raw date.
  function rangeCoverage(status) {
    const nodeMap = globalThis.applyMateV2State?.nodeMap
    const policy = globalThis.applyMatePolicy
    if (!nodeMap || !policy?.rangeOf) return null
    const keys = new Map()
    for (const [k,t] of globalThis.applyMateTargets?.(true) || []) {
      if (t.elements.length===1) keys.set(t.elements[0],k)
    }
    const seen = new Set()
    let passed=0,missing=0
    for (const {el,dateInput} of nodeMap.values()) {
      if (!dateInput || !el?.isConnected || !el.checkVisibility({checkVisibilityCSS:true})) continue
      const range=policy.rangeOf(el)
      if (!range || seen.has(range.box) || range.inputs.some(n=>policy.context(n).blocked)) continue
      seen.add(range.box)
      const states=range.inputs.map(n=>status[keys.get(n)])
      if (states.every(s=>s==='verified')) passed++
      if (states.some(s=>!s)) missing++
    }
    return {total:seen.size,passed,missing}
  }
  // The live resolver accepts 250 labels per query. Rank over all observed options
  // so the end of a virtual/remote list has the same chance as its first screen.
  function liveCandidates(pool, desired, limit = 250) {
    const values = Array.from(pool)
    if (values.length <= limit) return values
    const clean = s => String(s).normalize('NFKC').toLowerCase().replace(/\s+/g,'')
    const terms = s => new Set(Array.from(s, (_, i) => s.slice(i,i+2)))
    const queries = desired.map(clean)
    const tokens = new Set(queries.flatMap(q => [...terms(q)]))
    return values.map(value => {
      const n = clean(value)
      const weight = [...terms(n)].reduce((sum,t) => sum + Number(tokens.has(t)), 0)
      const score = queries.includes(n) ? Infinity : weight / Math.sqrt(1 + n.length)
      return {value,score}
    }).sort((a,b) => b.score - a.score).slice(0,limit).map(x => x.value)
  }
  function equalSet(actual, expected, equal) {
    if (!actual.length || actual.length !== expected.length) return false
    return actual.every(a => expected.filter(b => equal(a,b)).length === 1) &&
      expected.every(b => actual.filter(a => equal(a,b)).length === 1)
  }
  // Verifiers keep references to the actual controls used for each operation. A detached
  // control never passes. Rechecking after subsequent actions detects dependent resets.
  function begin(id) {
    if (globalThis.applyMateAudit?.id === id) return globalThis.applyMateAudit
    const checks = new Map()
    const audit = {
      id, checks,
      run(keys) {
        const result = {}
        for (const key of keys) {
          const check = checks.get(key)
          if (!check) { result[key] = 'unverified'; continue }
          try { result[key] = check() } catch { result[key] = 'changed' }
        }
        return result
      },
    }
    globalThis.applyMateAudit = audit
    return audit
  }
  globalThis.applyMateVerify = { parse, format, present, precision, dateMatches, calendarStep, fillRange, rangeCoverage, equalSet, liveCandidates, begin }
})()

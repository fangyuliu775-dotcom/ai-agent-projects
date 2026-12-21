// Runs only on an explicit scan, in the same isolated world as scan.js. Never inspect input values.
;(() => {
  const definitions = {
    competitions: ['竞赛', globalThis.applyMateContest, globalThis.applyMateIdentity.竞赛],
    projects: [
      '项目经历',
      /^(?:项目(?:经历|经验|信息|实践)?|projects?|project experience)$/i,
      /^(?:项目)?(?:名称|标题|名|全称)$|^(?:实践项目名称|课题名称)$|^project (?:name|title)$/i,
    ],
    internship: [
      '实习经历',
      /^(?:实习(?:经历|经验|信息)?|internships?|internship experience)$/i,
      /^(?:实习)?(?:公司|单位|企业)(?:名称)?$|^(?:employer|company)(?: name)?$/i,
    ],
    experience: [
      '工作经历',
      /^(?:工作(?:经历|经验|信息)|工作与实习经历|employment|work experience)$/i,
      /^(?:工作|所在)?(?:单位|公司|企业)(?:名称)?$|^(?:employer|company)(?: name)?$/i,
    ],
    education: [
      '教育经历',
      /^(?:教育(?:背景|经历|信息|情况)|education)$/i,
      /(?:学校|院校|大学)(?:名称|全称)?$|^(?:school|university|institution)(?: name)?$/i,
    ],
    awards: [
      '获奖经历',
      /^(?:奖项|荣誉|荣誉奖励|获奖信息|获奖经历|获奖情况|荣誉奖项|奖项荣誉|awards?|honors?)$/i,
      /(?:奖项|获奖|荣誉)名称|^名称$/,
    ],
    certifications: [
      '资格证书',
      /^(?:资格证书|证书|专业证书|职业资格|证书信息|certifications?|certificates?)$/i,
      /证书名称|^名称$/,
    ],
    skills: ['技能', /^(?:专业技能|技能|技能特长|skills?)$/i, /^(?:技能(?:名称)?|名称|skill(?: name)?)$/i],
    languages: [
      '语言能力',
      /^(?:语言能力|语言|外语能力|语言技能|languages?)$/i,
      /^(?:语种|语言(?:名称)?|外语|language)$/i,
    ],
    additional_sections: [
      '其他信息',
      /^(?:其他信息|补充信息|additional information)$/i,
      /^(?:标题|名称|其他信息标题|补充信息标题|条目名称|title)$/i,
    ],
    research: [
      '科研经历',
      /^(?:科研经历|科研项目|研究经历|研究项目|research experience|research projects?)$/i,
      /^(?:科研|研究|课题|项目)(?:名称|标题|题目)?$|^(?:research )?project (?:name|title)$/i,
    ],
    publication: [
      '论文发表',
      /^(?:论文发表|论文成果|学术论文|发表论文|publications?|papers?)$/i,
      /^(?:论文|文章|发表)(?:名称|标题|题目)?$|^(?:publication|paper) title$/i,
    ],
    campus: [
      '校园经历',
      /^(?:校园经历|校园活动|学生工作|社团经历|campus activities?)$/i,
      /^(?:活动|社团|校园)(?:名称|标题)?$|^(?:activity|club) name$/i,
    ],
    volunteer: [
      '志愿服务',
      /^(?:志愿服务|志愿经历|志愿者经历|volunteer(?: experience| work)?)$/i,
      /^(?:服务|志愿)(?:组织|项目|名称)?$|^(?:volunteer )?(?:organization|project)$/i,
    ],
    patent: [
      '专利信息',
      /^(?:专利信息|专利经历|专利成果|patents?)$/i,
      /^(?:专利)(?:名称|标题|号)?$|^patent (?:name|title)$/i,
    ],
    training: [
      '培训经历',
      /^(?:培训经历|培训课程|课程培训|training(?: experience| courses?)?)$/i,
      /^(?:课程|培训)(?:名称|标题)?$|^(?:course|training) name$/i,
    ],
    research_direction: [
      '研究方向',
      /^(?:研究方向|研究领域|领域方向|research interests?)$/i,
      /^(?:研究方向|研究领域|研究课题|方向|领域|research interest)$/i,
    ],
  }
  const titleSelector =
    'legend,summary,h2,h3,h4,h5,.title,.form-title,.group-title,.section-title,.module-title,[role=heading],[class*="sectionTitle" i],[class*="groupTitle" i],[class*="moduleTitle" i],[class*="panel-title" i],[class*="block-title" i]'
  const buttons =
    'button,[role=button],summary,[aria-expanded][aria-controls],[class*="add-item" i],[class*="add-more" i],.no-content-plus-btn,.add-experience,.add-icon,.icon-add,.icon-plus,.anticon-plus,.el-icon-plus,[data-icon=plus],.add-btn,.add-item,.add-button,[class*="add-btn" i],[class*="addButton" i],[tabindex="0"]'
  const rowSelector =
    '[data-experience-row],.experience-item,.resume-item,.form-list-item,.resume-form-item-group,[data-repeat-row],.experience-row,.project-item,.education-item,.award-item,.competition-item,.contest-item,.certificate-item,.repeat-row'
  const clean = (text) =>
    (text || '')
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/^[+＋*＊\s]+|[：:*＊\s]+$/g, '')
  const kind = (text) => Object.keys(definitions).find((k) => definitions[k][1].test(clean(text)))
  const disclosureKind = (text) =>
    kind(text) ||
    (/^(个人信息|基本信息|联系方式|个人资料|个人简介|自我评价|personal information)$/i.test(clean(text))
      ? 'personal'
      : null)
  const sectionLabel = (section) => definitions[section]?.[0] || '个人信息'
  const visible = (el) =>
    el.getClientRects().length &&
    el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    !el.closest('[hidden],[inert],[aria-hidden=true]')
  function heading(el) {
    const copy = el.cloneNode(true)
    copy.querySelectorAll(`${buttons},input,select,textarea,svg,[contenteditable]`).forEach((n) => n.remove())
    return disclosureKind(clean(copy.textContent).replace(/\s*[（(]\d+[）)]$/, ''))
  }
  let moduleRoots = new Map()
  function action(el) {
    const campus = el.closest('.send_list > li.send_box')
    if (campus && !globalThis.applyMateCampusAdd(el, moduleRoots.get(campus))) return
    if (
      !visible(el) ||
      el.closest(
        `${rowSelector},label,[class*="upload" i],[class*="attachment" i],[class*="delete" i],[class*="remove" i]`,
      ) ||
      typeof el.click !== 'function' ||
      el.parentElement?.closest(
        'button,[role=button],summary,[aria-expanded][aria-controls],[class*="add-item" i],[class*="add-more" i],.add-btn,.no-content-plus-btn',
      ) ||
      el.closest(
        'a,[role=link],button:not([type=button]),:disabled,[aria-disabled=true],[contenteditable],[role=combobox],[role=listbox],[role=dialog],[role=option],.is-disabled,[formaction]',
      ) ||
      el.querySelector('input,textarea,select,button,a,[role=button],[contenteditable]')
    )
      return
    const names = [el.getAttribute('aria-label'), el.getAttribute('title'), el.textContent]
      .map((s) => (s || '').trim())
      .filter(Boolean)
    if (!names.length && el.querySelector('.anticon-plus,[data-icon=plus],.el-icon-plus')) names.push('+')
    if (
      !names.length &&
      el.matches(
        '.no-content-plus-btn,.add-icon,.icon-add,.icon-plus,.anticon-plus,.el-icon-plus,[data-icon=plus]',
      )
    )
      names.push('+')
    if (!names.length || names.some((n) => n.length > 36)) return
    const disclosure = el.matches('summary') && el.parentElement.matches('details:not([open])')
    if (el.matches('summary') && !disclosure) return
    if (el.getAttribute('aria-expanded') === 'true') return
    let named,
      expand = false,
      add = false
    for (const name of names) {
      if (/^[+＋]$/.test(name)) continue
      if (disclosure || el.matches('[aria-expanded=false]')) {
        const section = disclosureKind(name)
        if (section) {
          named = section
          expand = true
          continue
        }
      }
      const more = clean(name).match(/^(?:展开|显示|查看更多|show more|expand)\s*(.*)$/i)
      if (more) {
        const part = more[1].replace(/^更多(?:信息|内容)?$/, '')
        if (part && !disclosureKind(part)) return
        if (part) named = disclosureKind(part)
        expand = true
        continue
      }
      const m = clean(name).match(
        /^(?:添加|新增|增加|再添加|继续添加|add)(?:另一段|另一条|另一项|一个新的|一段|一条|一项|一个|更多|新的| another)?\s*(.*)$/i,
      )
      if (!m) return
      add = true
      if (!m[1] || /^(?:经历|记录)$/.test(m[1])) continue
      const section = campus && m[1] === '学历' ? 'education' : kind(m[1])
      if (!section || (named && section !== named)) return
      named = section
    }
    if ((expand && add) || (!expand && named === 'personal')) return
    if (
      !add &&
      !expand &&
      el.closest('form') &&
      el.closest('[class*=field i]:not(fieldset),[class*=attachment i],.ant-upload')
    )
      return
    if (disclosure && named) return { root: el.parentElement, section: named, el, expand: true }
    if (
      !expand &&
      !named &&
      el.closest('.form-item,.form-row,.ant-form-item,.el-form-item,.arco-form-item,[data-field]')
    )
      return
    for (let root = el.parentElement; root && !root.matches('body,html'); root = root.parentElement) {
      if (moduleRoots.has(root)) {
        const section = kind(moduleRoots.get(root))
        if (
          !section ||
          (named && section !== named) ||
          [...moduleRoots.keys()].some((other) => other !== root && root.contains(other))
        )
          return
        return { root, section, el, expand }
      }
      const heads = [...root.querySelectorAll(titleSelector)].filter(visible).map(heading).filter(Boolean)
      if (heads.length) {
        if (!expand && heads[0] === 'personal') return
        if (heads.length !== 1 || (named && heads[0] !== named)) return
        const outer = root.closest('section,fieldset,.resume-form-group,.form-section,[data-section]')
        const container =
          outer &&
          [...outer.querySelectorAll(titleSelector)].filter(visible).map(heading).filter(Boolean).length === 1
            ? outer
            : root.matches('header,h2,h3,h4,[class*=header i],[class*=title i]')
              ? root.parentElement
              : root
        if (!container || container.matches('body,html,form')) return
        return { root: container, section: heads[0], el, expand }
      }
      if (named && root.matches('section,fieldset,.resume-form-group,.form-section,[data-section]'))
        return { root, section: named, el, expand }
      if (root.matches('form')) break
    }
  }
  const task = globalThis.applyMateTask,
    url = location.href
  const warnings = new Set(),
    additions = {},
    visited = new Set(),
    blocked = new Set()
  const pending = (globalThis.applyMatePendingAdds ??= new WeakMap())
  const live = () => task.live() && url === location.href
  const scopes = () => {
    const scan = globalThis.applyMateInspect()
    moduleRoots = scan.moduleRoots
    return scan.scopes
  }
  const dialog = (roots) =>
    roots.some((r) => [...r.querySelectorAll('[role=dialog],dialog[open]')].some(visible))
  const sectionSelector = 'section,fieldset,.resume-form-group,.form-section,[data-section],details'
  // Some campus sites render a pointer-styled text link without button semantics.
  // Limit this fallback to a recognized competition module outside any record or field.
  function actionCandidates(scope) {
    const candidates = new Set(scope.querySelectorAll(buttons))
    // Keep resume-driven exploration in lockstep with the general discovery
    // pass. The shared detector understands SVG/CSS plus icons and wrappers
    // that do not expose a native <button> element.
    const entrances = globalThis.applyMateEntrances
    if (entrances?.evidence) {
      for (const el of entrances.evidence(scope, visible).keys()) candidates.add(el)
    }
    for (const [box, title] of moduleRoots) {
      if (title !== '竞赛' || box.getRootNode() !== scope) continue
      for (const el of box.querySelectorAll('span,div')) {
        if (el.childElementCount || el.closest(`${buttons},${rowSelector},[role],a,label,article,li,textarea,[contenteditable]`)) continue
        if (!/^(?:[＋+]|[＋+]?\s*(?:添加|新增|增加)(?:一项|一条|一段)?(?:竞赛|竞赛经历|比赛经历|赛事)?)$/.test(el.textContent.trim())) continue
        if (el.ownerDocument.defaultView.getComputedStyle(el).cursor !== 'pointer') continue
        if (el.parentElement.closest('[class*=delete i],[class*=upload i],[class*=remove i],[aria-label],[title]')) continue
        candidates.add(el)
      }
    }
    return candidates
  }
  function discover(roots) {
    const containers = new Map(),
      open = [],
      adders = new Map()
    function register(section, root) {
      if (!root || section === 'personal' || root.matches('form,body,html')) return
      const prior = containers.get(section)
      if (!containers.has(section) || root.contains(prior)) containers.set(section, root)
      else if (!prior?.contains(root)) containers.set(section, null)
    }
    for (const [box, title] of moduleRoots) {
      const key = kind(title)
      if (key) register(key, box)
    }
    for (const scope of roots) {
      for (const h of scope.querySelectorAll(titleSelector)) {
        if (!visible(h)) continue
        const k = heading(h),
          root = h.closest(sectionSelector)
        if (
          k &&
          root &&
          [...root.querySelectorAll(titleSelector)].filter(visible).map(heading).filter(Boolean).length === 1
        )
          register(k, root)
      }
      for (const el of actionCandidates(scope)) {
        const a = action(el)
        if (!a) continue
        if (a.expand) open.push(a)
        else {
          register(a.section, a.root)
          adders.set(a.section, adders.has(a.section) ? null : a)
        }
      }
    }
    const map = new WeakMap()
    for (const [section, root] of containers) if (root) map.set(root, definitions[section][0])
    globalThis.applyMateSectionRoots = map
    return { containers, open, adders }
  }
  function count(root, section, atoms) {
    if (!root) return -1
    if (root.matches('.send_list > li.send_box')) {
      if (root.matches('.hide_box') || !root.querySelector(':scope > .send_content')) return -1
      root = root.querySelector(':scope > .send_content')
    }
    const controls = atoms.filter((a) => root.contains(a.anchor))
    const names = controls.filter(({ field }) =>
      definitions[section][2].test(clean(field.label).replace(/^(?:请)?(?:输入|选择|填写|搜索)/, '')),
    )
    const rows = [...root.querySelectorAll(rowSelector)].filter(visible)
    if (
      rows.length &&
      (rows.length !== names.length ||
        rows.some((r) => names.filter((a) => r.contains(a.anchor)).length !== 1))
    )
      return -1
    if (
      [
        ...root.querySelectorAll(
          'details:not([open]),.resume-item-preview,.experience-card,[class*=collapsed i],[aria-expanded=false][aria-controls]:not([role=combobox]):not(input)',
        ),
      ].some(visible)
    )
      return -1
    if (
      !names.length &&
      (controls.length ||
        root.querySelector('input:not([type=hidden]),textarea,select,[contenteditable=true]'))
    )
      return -1
    if (names.length > 1 && !rows.length) {
      // Infer repeated containers only when each sibling has exactly one identity control.
      let parent = names[0].anchor.parentElement
      while (parent && parent !== root && !names.every((n) => parent.contains(n.anchor)))
        parent = parent.parentElement
      if (parent)
        for (const child of parent.children)
          if (names.filter((n) => child.contains(n.anchor)).length === 1) rows.push(child)
    }
    if (
      names.length === 1 &&
      section === 'skills' &&
      !rows.length &&
      names[0].anchor.matches('input[type=text],input:not([type])') &&
      clean(names[0].field.label) === '技能名称'
    ) {
      const row = names[0].anchor.parentElement
      if (row !== root) rows.push(row)
    }
    if (rows.length === names.length)
      rows.forEach((row, i) =>
        globalThis.applyMateSectionRoots.set(row, `${definitions[section][0]} ${i + 1}`),
      )
    if (section === 'competitions' && names.length > 1 && rows.length !== names.length) return -1
    return names.length
  }
  // Observe before the action so synchronous rerenders are not missed. Require a meaningful change.
  async function change(roots, trigger, probe, limit) {
    let dirty = true,
      last = 0
    const observer = new MutationObserver(() => {
      dirty = true
      last = performance.now()
    })
    for (const root of roots)
      observer.observe(root, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['hidden', 'class', 'open', 'aria-expanded', 'aria-selected', 'aria-hidden', 'style', 'disabled'],
      })
    try {
      trigger()
      const until = performance.now() + limit
      while (live() && performance.now() < until) {
        await new Promise((r) => setTimeout(r, 65))
        if (dirty && performance.now() - last > 55) {
          dirty = false
          if (probe()) return true
        }
      }
      return probe()
    } finally {
      observer.disconnect()
    }
  }
  globalThis.applyMateDiscoveryTools = { change, buttons, rowSelector, titleSelector, dialog,
    candidates(scope, modules) {
      moduleRoots = modules
      return actionCandidates(scope)
    },
    action, sectionLabel }
  let steps = 0,
    scrolled = false
  const started = Date.now()
  globalThis.applyMateExplore = async (counts) => {
    while (live() && steps < 32 && Date.now() - started < 45000) {
      if (!(await task.check(`正在复查表单 · 已执行 ${steps} 步`))) break
      const roots = scopes()
      if (dialog(roots)) {
        warnings.add('当前有弹窗，请先手动处理后重新识别。')
        break
      }
      const { containers, open, adders } = discover(roots)
      const snapshot = globalThis.applyMateInspect()
      const next = open.find((a) => !visited.has(a.section + ':' + clean(a.el.textContent)))
      if (next) {
        const { el, section } = next
        visited.add(section + ':' + clean(el.textContent))
        steps++
        if (
          !(await task.check(`第 ${steps} 步 · 展开${sectionLabel(section)}`)) ||
          !el.isConnected ||
          !live()
        )
          break
        const verified = action(el)
        if (!verified?.expand || verified.section !== section || dialog(roots)) continue
        const ok = await change(
          roots,
          () => el.click(),
          () => {
            const fresh = globalThis.applyMateInspect()
            return (
              fresh.atoms.length > snapshot.atoms.length ||
              fresh.scopes.some((root) =>
                [...root.querySelectorAll(buttons)].some((e) => {
                  const a = action(e)
                  return a && !a.expand && a.section === section && !adders.has(section)
                }),
              )
            )
          },
          2000,
        )
        if (!ok) warnings.add(`${sectionLabel(section)}：展开后未确认新字段，请手动核对。`)
        continue
      }
      if (!scrolled) {
        scrolled = true
        const boxes = roots
          .flatMap((scope) => [
            scope.scrollingElement,
            ...scope.querySelectorAll('form,[role=main],main,[class*=scroll i]'),
          ])
          .filter(
            (scroll) =>
              scroll &&
              scroll.scrollHeight > scroll.clientHeight + 20 &&
              scroll.clientHeight > 0 &&
              scroll.querySelector('form,input,textarea,select,[role=combobox],section'),
          )
        for (const scroll of boxes.slice(0, 6)) {
          const scope = scroll.getRootNode()
          const start = scroll.scrollTop
          try {
            for (let i = 1; i <= 4 && live(); i++) {
              if (!(await task.check(`检查滚动加载 · ${i}/4`))) break
              const before = globalThis.applyMateInspect().atoms.length
              await change(
                [scope],
                () =>
                  scroll.scrollTo({
                    top: ((scroll.scrollHeight - scroll.clientHeight) * i) / 4,
                    behavior: 'instant',
                  }),
                () => globalThis.applyMateInspect().atoms.length > before,
                180,
              )
            }
          } finally {
            scroll.scrollTo({ top: start, behavior: 'instant' })
          }
        }
        continue
      }
      if (
        visited.size &&
        open.some(
          (a) =>
            visited.has(a.section + ':' + clean(a.el.textContent)) &&
            a.el.matches('[aria-expanded=false],summary'),
        )
      )
        warnings.add('仍有折叠分组未确认展开，请手动核对。')
      const missing = [...containers.keys()].filter((s) => !(s in counts))
      if (missing.length) return { need: [...containers.keys()] }
      let clicked = false
      for (const [section, root] of containers) {
        const label = definitions[section][0],
          current = count(root, section, snapshot.atoms),
          target = counts[section]
        if (!target && section === 'competitions') warnings.add('竞赛：主简历中未找到明确赛事名称，请核对获奖经历或竞赛记录。')
        if (!target || current >= target || blocked.has(section)) continue
        if (current < 0) {
          warnings.add(`${label}：分组或条数不明确，请手动核对。`)
          continue
        }
        const next = adders.get(section)
        if (!next || current >= 10 || pending.get(root) === current) {
          warnings.add(
            `${label}：当前 ${current} 条，简历 ${target} 条，仍差 ${target - current} 条。${current >= 10 ? '已达自动添加上限' : adders.has(section) ? '添加入口不唯一或上次未确认' : '没有可用的添加入口或已达网站上限'}。`,
          )
          continue
        }
        if (!(await task.check(`第 ${++steps} 步 · ${label} ${current + 1}/${target}`)) || !live()) break
        const verified = action(next.el)
        if (
          !root.isConnected ||
          !next.el.isConnected ||
          !verified ||
          verified.expand ||
          verified.section !== section ||
          verified.root !== next.root ||
          count(root, section, globalThis.applyMateInspect().atoms) !== current ||
          dialog(roots)
        ) {
          blocked.add(section)
          warnings.add(`${label}：页面已变化，请重扫。`)
          continue
        }
        pending.set(root, current)
        const ok = await change(
          roots,
          () => next.el.click(),
          () => {
            const after = discover(scopes()).containers.get(section)
            return count(after, section, globalThis.applyMateInspect().atoms) === current + 1
          },
          2600,
        )
        if (ok) {
          pending.delete(root)
          additions[label] = (additions[label] || 0) + 1
        } else {
          blocked.add(section)
          warnings.add(`${label}：未确认新增第 ${current + 1} 条，简历共 ${target} 条，已停止此组。`)
        }
        clicked = true
        break
      }
      if (!clicked) break
    }
    if (steps >= 32 || Date.now() - started >= 45000)
      warnings.add('已达探索次数或时间上限，仍可能有未展开的经历。')
    globalThis.applyMateCarryEdits = globalThis.applyMateEdits
    return { additions, warnings: [...warnings], stopped: !live() }
  }
  return true
})()

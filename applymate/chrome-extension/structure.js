// Isolated world only. Identify structural captions, never read a form's answers or body text.
;(() => {
  const names = {
    申请信息: '意向信息|申请信息|求职意向|投递信息|apply information|application information',
    基本信息: '基础信息|基本资料|个人信息|个人资料|基本信息|联系方式|personal information',
    教育经历: '教育经历|教育背景|学习经历|学历信息|院校经历|education',
    工作经历: '工作经历|任职经历|职业经历|工作经验|work experience|employment',
    实习经历: '实习经历|实习经验|企业实习|实习记录|internship experience|internships?',
    项目经历: '项目经历|项目经验|实践项目|科研项目|项目实践|project experience|projects?',
    校园经历: '校园经历|学生工作|校园实践|社团经历',
    竞赛: '竞赛|比赛|赛事|竞赛经历|学科竞赛|比赛经历|竞赛记录|竞赛项目|参赛经历|赛事经历|竞赛信息|竞赛情况|competitions?|contests?|competition experience',
    其他信息: '其他关键信息|其他信息|补充信息|additional information',
    获奖经历: '获奖信息|竞赛获奖|竞赛奖励|competition awards?|荣誉奖项|获奖经历|获奖情况|奖励情况|个人荣誉|奖项|awards?|honors?',
    资格证书: '证书|资格证书|技能认证|职业认证|certifications?|certificates?',
    语言能力: '语言能力|外语能力|外语水平|语言技能|languages?',
    作品: '作品或个人主页|作品经历|作品|作品集|作品展示|个人作品|portfolio',
    自我评价: '自我评价|个人总结|个人优势|自我介绍',
    社交账号: '社交账号|社交媒体',
    技能: '技能|技能特长|专业技能|开发技能|development skills|skills?',
    游戏经历: '游戏经历|游戏项目|游戏经验|game experience|game projects?',
    AI应用技能: 'AI\\s*应用技能',
    内推串码: '内推串码',
    简历附件: '简历附件',
    证明人: '资料证明人|证明人|推荐人|references?|referees?',
    科研经历: '科研经历|科研项目|研究经历|研究项目|research experience|research projects?',
    论文发表: '论文发表|论文成果|发表论文|publications?|papers?',
    学术论文: '学术论文',
    志愿服务: '志愿服务|志愿经历|志愿者经历|volunteer(?: experience| work)?',
    校园活动: '校园活动|campus activities?',
    专利信息: '专利信息|专利经历|专利成果|patents?',
    培训经历: '培训经历|培训课程|课程培训|training(?: experience| courses?)?',
    研究方向: '研究方向|研究领域|领域方向|research interests?',
  }
  const dictionary = Object.entries(names).map(([title, aliases]) => [
    title,
    new RegExp(`^(?:${aliases})$`, 'i'),
  ])
  const identity = {
    教育经历: /^(?:学校名称|学校|毕业院校|就读学校|院校名称|university|school name)$/i,
    工作经历: /^(?:公司名称|公司|单位名称|company name|employer)$/i,
    实习经历: /^(?:公司名称|公司|实习单位|单位名称|company name|employer)$/i,
    项目经历: /^(?:项目名称|项目名|项目标题|项目全称|实践项目名称|课题名称|project name|project title)$/i,
    获奖经历: /^(?:奖项名称|获奖名称|荣誉名称)$/,
    资格证书: /^证书名称$/,
    语言能力: /^(?:语种|语言)$/,
    竞赛: /^(?:竞赛名称|比赛名称|赛事名称|参赛名称|竞赛项目名称|竞赛项目|竞赛名|名称|competition name|contest name|competition title)$/i,
    其他信息: /^(?:其他信息标题|补充信息标题|条目名称|标题)$/,
    科研经历: /^(?:科研项目名称|研究项目名称|课题名称|research project(?: name| title)?)$/i,
    论文发表: /^(?:论文标题|论文题目|文章标题|publication title|paper title)$/i,
    志愿服务: /^(?:服务组织|志愿组织|志愿项目|volunteer organization|volunteer project)$/i,
    校园活动: /^(?:活动名称|社团名称|校园活动名称|activity name|club name)$/i,
    专利信息: /^(?:专利名称|专利标题|patent name|patent title)$/i,
    培训经历: /^(?:课程名称|培训名称|培训课程|course name|training name)$/i,
    研究方向: /^(?:研究方向|研究领域|研究课题|research interest)$/i,
  }
  const controls = 'input:not([type=hidden]),select,textarea,[role=combobox],[contenteditable=true]'
  const forbidden =
    '[role=option],[role=listbox],[role=combobox],[contenteditable],button,a,output,nav,[aria-live],[aria-selected],[role=alert],script,style,template'
  const trim = (s) => s?.trim().replace(/^[*＊\s]+|[：:*＊\s]+$/g, '')
  // Tencent campus: the title, errors and widget can be three independent siblings.
  // Bind only inside a verified section. Never read a selection, filename or input value.
  function campusLayout(root, visible, caption, modules, labels) {
    const names = new Map(), groups = new WeakMap(), manual = [], ignored = new WeakSet()
    const direct = node => trim([...node.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join(' ').replace(/\s+/g, ' '))
    for (const box of root.querySelectorAll('.send_list > li.send_box')) {
      const title = box.querySelector(':scope > .send_title')
      if (!title || !visible(title) || !box.querySelector(':scope > .send_content')) continue
      const raw = caption(title.querySelector(':scope > span')) || direct(title)
      const name = globalThis.applyMateModuleName(raw) ||
        (/^[\u4e00-\u9fff]{2,18}$/.test(raw) && !/密码|提取码|验证码|银行卡/.test(raw) ? raw : null)
      if (!name) continue
      modules.set(box, name)
      names.set(name, raw)
      const rows = [...box.querySelectorAll(name === '教育经历' ? '.send_content > .experience_box' :
        name === '作品' ? '.experience_box .box-continer' : '.experience_box > .info_list')]
      const groupFor = el => {
        const index = rows.findIndex(row => row.contains(el))
        return index < 0 ? name : `${name} ${index + 1}`
      }
      const note = (el, label, reason) => {
        if (label) manual.push({group:groupFor(el),label,reason})
      }
      for (const el of box.querySelectorAll('.no_experience,.switch_box,.applicant-department,.dep_content')) {
        ignored.add(el)
        if (!visible(el)) continue
        if (el.matches('.no_experience')) note(el, caption(el.querySelector('.el-checkbox__label')) || '无相关经历', '本人确认')
        if (el.matches('.switch_box')) note(el, caption(el.querySelector('.switch_text')), '本人确认')
        if (el.matches('.applicant-department')) note(el, '感兴趣的部门', '在官网弹窗选择')
      }
      if (box.matches('.hide_box')) ignored.add(box.querySelector(':scope > .send_content'))
      const widgets = '.el-select,.el-cascader,.el-dropdown,.el-radio,.el-checkbox,[role=combobox]'
      for (const el of box.querySelectorAll(`${controls},${widgets}`)) {
        if (ignored.has(el.closest('.send_content')) || el.parentElement.closest(widgets) || el.closest('.no_experience,.switch_box,.applicant-department,.dep_content')) continue
        groups.set(el, groupFor(el))
        const row = el.closest('.info_box')
        const head = row?.querySelector(':scope > .subtitle')
        let label = head && visible(head) ? direct(head) || caption(head.querySelector(':scope > span:first-child:not([class])')) : null
        if (!label && ['内推串码','简历附件'].includes(name)) label = name
        if (!label && row?.matches('.accessory_upload')) label = '作品附件'
        if (!label) continue
        const sofar = el.matches('.sofar_check')
        const date = el.matches('input') && !!el.closest('.el-date-editor')
        const combo = el.matches('.el-select,.el-cascader,.el-dropdown,[role=combobox]')
        if (sofar) label = '至今'
        else if (date && label === '起止时间') {
          const dates = [...row.querySelectorAll('.el-date-editor input:not([type=hidden])')]
          if (dates.length === 2) label = dates[0] === el ? '开始时间' : '结束时间'
        } else if (label === '个人证件') label = combo ? '证件类型' : '证件号码'
        else if (label === '手机号码' && combo) label = '电话区号'
        else if (label === '外语考试/等级' && !combo) label = '外语考试分数'
        const required = !sofar && !!head && [...head.querySelectorAll(':scope > span')].some(s => visible(s) && /^[*＊]$/.test(s.textContent.trim()))
        const choice = el.matches('.el-radio,.el-checkbox') && !sofar ? row : null
        // A disabled or display-only widget is useful to review but must never become a fill target.
        if (visible(el) && (el.matches(':disabled,.is-disabled,.isDisabled,[aria-disabled=true]') ||
          (combo && el.querySelector('input:disabled')) || (!combo && !date && el.matches('input[readonly],textarea[readonly]')))) {
          ignored.add(el)
          note(el,label,'官网已锁定')
          continue
        }
        labels.set(el,{head,label,required,choice,date,campus:true,compound:true})
      }
    }
    return {names, groups, manual, ignored}
  }
  function structure(root, visible, caption) {
    const modules = new Map(),
      labels = new WeakMap()
    const blocks = root.querySelectorAll(
      'form > div, form > section, section, fieldset, [data-section], [class*=module i], [class*=section i], [class*=block i], [class*=group i]',
    )
    for (const box of blocks) {
      const first = box.firstElementChild
      if (
        !first ||
        !first.nextElementSibling ||
        !visible(first) ||
        first.matches(controls) ||
        first.querySelector(controls) ||
        box.closest(forbidden)
      )
        continue
      if (!box.querySelector(`${controls},button,[role=button]`)) continue
      let title = first
      for (let depth = 0; title && depth < 5; depth++, title = title.firstElementChild) {
        if (title.closest(forbidden)) break
        const t = trim(caption(title))?.replace(/\s*[（(]\d+[）)]$/, '')
        if (!t) continue
        const hit = dictionary.find(([, re]) => re.test(t))
        if (hit) {
          modules.set(box, hit[0])
          break
        }
      }
    }
    // A label and helper text can precede several nested wrappers. Stop at a real field boundary.
    const byBox = new Map()
    for (const node of root.querySelectorAll(controls)) {
      if (
        !visible(node) ||
        node.parentElement?.closest('[role=combobox]') ||
        node.closest('[role=option],[contenteditable=true]')
      )
        continue
      for (
        let child = node, level = 0;
        child?.parentElement && level < 15;
        child = child.parentElement, level++
      ) {
        const box = child.parentElement
        if (modules.has(box) || box.matches('body,form,section,fieldset')) break
        if (!child.previousElementSibling) continue
        const head = box.firstElementChild
        if (head.matches(controls) || head.querySelector(controls) || head.closest(forbidden)) continue
        const name = trim(caption(head))
        if (
          !name ||
          !/^(?:GPA|平均绩点|绩点|平均学分绩点|成绩绩点|内推码|起止时间|起止年月|在校时间|任职时间|项目时间|实习时间|工作时间|手机号码|手机号|联系电话|个人证件|身份证件|意向城市|期望工作地点|学历类型|实验室|领域方向|导师|作品链接|项目链接|竞赛名称|赛事名称|比赛名称|竞赛项目名称|获奖等级|获奖级别|赛事级别|竞赛描述|参赛角色|竞赛时间|参赛时间|语言|精通程度|所属学院|实习单位|培养方式|证书名称|就读学校|毕业院校|学位|专业类别|入学时间|毕业时间|起止日期|date range|phone number)$/i.test(
            name,
          )
        )
          continue
        if (!byBox.has(box)) byBox.set(box, { head, name, nodes: [] })
        byBox.get(box).nodes.push(node)
        break
      }
    }
    for (const [box, { head, name, nodes }] of byBox) {
      const date = /时间|起止|date range/i.test(name) && !/入学|毕业/.test(name)
      let parts = [name]
      if (/^(?:GPA|平均绩点|绩点|平均学分绩点|成绩绩点)$/i.test(name) && nodes.length===2 &&
          nodes.every(n=>n.matches('input[type=number],input[type=text],input:not([type])'))) {
        const between=box.ownerDocument.createRange()
        between.setStartAfter(nodes[0]); between.setEndBefore(nodes[1])
        const divider=between.cloneContents()
        if (divider.querySelector('input,textarea,select,[contenteditable],[aria-live],output') ||
            !/^(?:[/／]|满分|out of)$/i.test(divider.textContent.trim())) continue
        parts=['平均绩点','满分绩点']
      } else if (date && nodes.length === 2 && nodes.every((n) => n.matches('input:not([role=combobox])')))
        parts = ['开始时间', '结束时间']
      else if (
        nodes.length === 2 &&
        nodes[0].matches('select,[role=combobox]') &&
        nodes[1].matches('input:not([role=combobox])')
      ) {
        if (/证件/.test(name)) parts = ['证件类型', '证件号码']
        if (/手机|电话|phone/i.test(name)) parts = ['电话区号', '手机号码']
      } else if (date) continue
      if (
        nodes.length !== parts.length ||
        [...box.querySelectorAll(controls)].some((n) => visible(n) && !nodes.some((c) => c.contains(n)))
      )
        continue
      nodes.forEach((el, i) => labels.set(el, { head, label: parts[i], compound: parts.length > 1, date }))
    }
    const campus = campusLayout(root,visible,caption,modules,labels)
    function organize(atoms) {
      atoms = atoms.filter(a => {
        const group = campus.groups.get(a.anchor)
        if (group) a.field.group = group
        return !group
      })
      // A missing or stale heading must not bind a project description to the preceding job.
      // Require two independent anchors inside a tight container, never just a generic “描述”.
      for (const a of atoms) {
        if (!identity.项目经历.test(a.field.label)) continue
        for (let box = a.anchor.parentElement; box && !box.matches('form,body'); box = box.parentElement) {
          const local = atoms.filter((t) => box.contains(t.anchor))
          if (local.filter((t) => identity.项目经历.test(t.field.label)).length > 1 || local.length > 14)
            break
          if (
            local.some((t) => identity.工作经历.test(t.field.label) || identity.教育经历.test(t.field.label))
          )
            break
          if (
            local.some((t) => /^(项目角色|项目职责|项目链接|project role)$/i.test(t.field.label)) &&
            local.some((t) => /^(描述|项目描述|description)$/i.test(t.field.label))
          ) {
            if (![...modules.keys()].some((m) => m.contains(box))) {
              for (const t of local)
                if (!t.field.group || /^工作经历|^实习经历/.test(t.field.group)) t.field.group = '项目经历'
            }
            break
          }
        }
      }
      const sections = new Map()
      for (const a of atoms) {
        let box = a.anchor.parentElement
        while (box && !modules.has(box)) box = box.parentElement
        if (!box) continue
        if (!sections.has(box)) sections.set(box, [])
        sections.get(box).push(a)
      }
      for (const [box, members] of sections) {
        let title = modules.get(box)
        if (
          ['工作经历', '实习经历'].includes(title) &&
          members.some((a) => identity.项目经历.test(a.field.label)) &&
          members.some((a) => /^(项目角色|项目链接|项目职责)$/.test(a.field.label)) &&
          !members.some((a) => identity.工作经历.test(a.field.label))
        ) {
          title = '项目经历'
          modules.set(box, title)
        }
        const anchors = members.filter((a) => identity[title]?.test(a.field.label))
        // Generic career sites often expose a correctly titled section but use
        // site-specific labels inside it (for example, "求职城市" or
        // "个人亮点").  The section root is already independently verified by
        // structure(), so these fields still have a safe owner even when none
        // of their labels are in the small identity dictionary.  Keep fields
        // outside a recognized module unassigned and retain any stronger group
        // (campus layout / repeat-row inference) that was already established.
        if (!anchors.length) {
          for (const a of members) {
            if (!a.field.group) a.field.group = title
          }
          continue
        }
        for (const a of members) {
          if (!/ \d+$/.test(a.field.group) && !a.group) a.field.group = title
        }
        // Split anonymous sibling containers only when every row has one identity; retain dates before the anchor.
        let parent = anchors[0].anchor.parentElement
        while (parent !== box && !anchors.every((a) => parent.contains(a.anchor)))
          parent = parent.parentElement
        if (anchors.length === 1) {
          if (
            title !== '竞赛' &&
            !box.querySelector('button,[role=button],[data-repeat-row]') &&
            !members.some((a) => a.field.label === '描述')
          )
            continue
          parent = box
        }
        const containers =
          anchors.length === 1
            ? [box]
            : [...parent.children].filter((c) => anchors.some((a) => c.contains(a.anchor)))
        if (containers.length !== anchors.length) continue
        containers.forEach((container, i) => {
          const group = `${title} ${i + 1}`
          for (const a of members) if (container.contains(a.anchor) && !a.group) a.field.group = group
        })
      }
    }
    return { modules, labels, organize, campus }
  }
  // A plus alone is not evidence of an experience action in this layout.
  // Share this guard with the independent resume-driven add pass.
  globalThis.applyMateCampusAdd = (el, title) => {
    if (!el.matches('button[type=button][id=add_btn]') || !el.closest('.send_content') ||
        el.closest('.hide_box,.input_box,.urlBox,.applicant-department,.el-upload,[data-autosave]:not([data-autosave=false]),[data-auto-save]:not([data-auto-save=false])') ||
        el.matches('[data-action],[data-command],[onclick],[aria-controls],[aria-expanded]') ||
        el.querySelector('[class*=delete],[class*=remove],[class*=upload]')) return false
    const expected = {教育经历:'添加学历',实习经历:'添加实习经历',项目经历:'添加项目经历',
      游戏经历:'添加游戏经历',获奖经历:'添加获奖信息'}[title]
    return !!expected && el.textContent.trim() === expected &&
      [el.title,el.getAttribute('aria-label')].every(t => !t || t.trim() === expected)
  }
  globalThis.applyMateModuleName = text => dictionary.find(([, re]) => re.test(text))?.[0]
  const sectionTypes = new Map([
      ['教育经历','education'], ['工作经历','work'], ['实习经历','internship'],
      ['项目经历','project'], ['竞赛','competition'], ['获奖经历','award'],
      ['资格证书','certificate'], ['技能','skills'], ['语言能力','language'],
      ['其他信息','additional'], ['科研经历','research'], ['科研成果','research'],
      ['论文发表','publication'], ['学术论文','publication'],
      ['校园经历','campus'], ['志愿服务','volunteer'], ['专利信息','patent'],
      ['校园活动','campus'], ['培训经历','training'], ['研究方向','research_direction'],
      ['作品','portfolio'], ['基本信息','personal'], ['申请信息','application'], ['招聘信息来源','source'],
      ['内推串码','referral'], ['简历附件','attachment'], ['游戏经历','game'],
      ['AI应用技能','skills'], ['证明人','reference'],
      ['自我评价','self_evaluation'], ['社交账号','social'],
    ])
  globalThis.applyMateSectionType = title => sectionTypes.get(title) || 'other'
  globalThis.applyMateIdentity = identity
  globalThis.applyMateContest = dictionary.find(([title]) => title === '竞赛')[1]
  globalThis.applyMateStructure = structure
})()

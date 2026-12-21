'use strict'

// Page understanding is deliberately separate from DOM execution.  This layer
// turns a site's wording into stable semantic keys; it never clicks, reads
// answers, or chooses an option.  DOM locators remain owned by scan.js.
;(() => {
  const aliases = [
    ['name', /^(?:姓名|真实姓名|本人姓名|名字|name|full name)$/i],
    ['email', /^(?:邮箱|电子邮箱|邮件地址|email|e-mail)$/i],
    ['phone', /^(?:手机(?:号码)?|联系电话|电话号码|手机号|phone|mobile|telephone)$/i],
    ['school', /^(?:学校名称|学校|毕业院校|就读学校|院校名称|university|school(?: name)?)$/i],
    ['major', /^(?:专业名称|专业|所学专业|主修专业|major|field of study)$/i],
    ['major_group', /^(?:专业类别|专业大类|学科类别|专业分类|major category|discipline)$/i],
    ['degree', /^(?:学历|学位|学历类型|学位类型|degree|education level)$/i],
    ['education_start', /^(?:入学时间|入学日期|就读开始时间|education start|start date)$/i],
    ['graduation', /^(?:毕业时间|毕业日期|预计毕业时间|graduation(?: date| time)?|expected graduation)$/i],
    ['gpa', /^(?:gpa|平均绩点|绩点|平均学分绩点)$/i],
    ['company', /^(?:公司名称|公司|单位名称|雇主|任职公司|company(?: name)?|employer)$/i],
    ['position', /^(?:职位名称|职位|岗位名称|岗位|职务|position|job title|role)$/i],
    ['work_start', /^(?:工作开始时间|任职开始时间|实习开始时间|入职时间|work start|employment start)$/i],
    ['work_end', /^(?:工作结束时间|任职结束时间|实习结束时间|离职时间|work end|employment end)$/i],
    ['project_name', /^(?:项目名称|项目名|项目标题|项目全称|成果标题|project(?: name| title)?|achievement title)$/i],
    ['project_role', /^(?:项目角色|项目职责|个人职责|个人贡献|承担角色|职责概述|project role|responsibilit(?:y|ies)|contribution)$/i],
    ['project_description', /^(?:项目描述|项目介绍|项目内容|成果说明|项目概述|description|project description|summary)$/i],
    ['skills', /^(?:技能|技能名称|专业技能|技能特长|技术栈|掌握技能|skills?|technologies|tech stack)$/i],
    ['certificate', /^(?:证书名称|资格证书|证书|认证名称|certificate|certification)$/i],
    ['award', /^(?:奖项名称|获奖名称|荣誉名称|奖项|award|honou?r)$/i],
    ['contest_name', /^(?:竞赛名称|比赛名称|赛事名称|参赛名称|竞赛项目|competition|contest)$/i],
    ['contest_role', /^(?:参赛角色|竞赛角色|比赛角色|competition role)$/i],
    ['contest_date', /^(?:获奖时间|获奖日期|颁奖时间|award date)$/i],
    ['language', /^(?:语种|语言|语言名称|language|spoken language)$/i],
    ['location', /^(?:所在地|工作地点|工作城市|意向城市|期望地点|location|work city)$/i],
    ['availability', /^(?:可入职时间|到岗时间|最快入职|availability|available date)$/i],
    ['salary', /^(?:期望薪资|薪资要求|薪酬期望|salary|expected salary)$/i],
    ['website', /^(?:个人网站|个人主页|作品链接|portfolio|website|personal website)$/i],
  ]
  const sectionTypes = [
    ['education', /教育|学校|院校|学历|education|academic/i],
    ['work', /工作|任职|employment|work experience/i],
    ['internship', /实习|internship/i],
    ['project', /项目|实践|project/i],
    ['competition', /竞赛|比赛|赛事|competition|contest/i],
    ['award', /获奖|荣誉|奖项|award|honou?r/i],
    ['skills', /技能|技术|语言|证书|认证|skill|language|certificat/i],
    ['preferences', /意向|期望|求职|申请|偏好|preference|availability|salary/i],
    ['personal', /基本|个人|联系|personal|contact/i],
  ]
  const semanticLabels = {
    name:'姓名', email:'邮箱', phone:'联系电话', school:'学校名称', major:'专业',
    major_group:'专业类别', degree:'学历/学位', education_start:'入学时间',
    graduation:'毕业时间', gpa:'平均绩点', company:'公司名称', position:'职位',
    work_start:'工作开始时间', work_end:'工作结束时间', project_name:'项目名称',
    project_role:'项目角色/职责', project_description:'项目描述', skills:'技能',
    certificate:'证书', award:'奖项', contest_name:'竞赛名称', contest_role:'参赛角色',
    contest_date:'获奖时间', language:'语种', location:'地点', availability:'到岗时间',
    salary:'期望薪资', website:'个人网站', attachment:'附件',
  }
  const normalize = value => (value || '').normalize('NFKC').toLowerCase()
    .replace(/[\s*_＊*：:（）()[\]{}<>《》"'`·•/\\-]+/g, '')
  const sectionType = group => sectionTypes.find(([, pattern]) => pattern.test(group || ''))?.[0] || null
  const contextRule = (key, type) => {
    if (key === 'company' && !['work', 'internship'].includes(type)) return null
    if (key.startsWith('work_') && !['work', 'internship'].includes(type)) return null
    if (key.startsWith('project_') && type !== 'project') return null
    if (key.startsWith('contest_') && type !== 'competition') return null
    if (key === 'award' && type !== 'award') return null
    return key
  }
  function classify(field) {
    const label = normalize(field.label)
    const type = sectionType(field.group)
    if (field.type === 'file') return {key:'attachment', label:semanticLabels.attachment, confidence:.99, source:'component'}
    if (field.type === 'email') return {key:'email', label:semanticLabels.email, confidence:.99, source:'component'}
    if (field.type === 'tel') return {key:'phone', label:semanticLabels.phone, confidence:.98, source:'component'}
    const component = globalThis.applyMateComponentMeaning?.(field)
    if (component) return component
    let best = null
    for (const [key, pattern] of aliases) {
      if (!pattern.test(field.label || '')) continue
      const contextual = contextRule(key, type)
      if (!contextual) continue
      const score = .94
      if (!best || score > best.confidence) best = {key:contextual, label:semanticLabels[contextual] || contextual, confidence:score, source:'knowledge_base'}
    }
    if (best) return best
    // Short labels such as “角色” and “描述” need section context.
    if (type === 'project' && /^角色|职位|职责|description|描述$/i.test(field.label || '')) {
      const key = /角色|职位/.test(field.label || '') ? 'project_role' : 'project_description'
      return {key, label:semanticLabels[key], confidence:.76, source:'context'}
    }
    if (type === 'competition' && /^名称|角色|描述$/.test(field.label || '')) {
      const key='contest_'+({名称:'name',角色:'role',描述:'details'}[field.label] || 'details')
      return {key, label:semanticLabels[key] || '竞赛字段', confidence:.75, source:'context'}
    }
    return {key:null, label:null, confidence:0, source:'unresolved'}
  }
  globalThis.applyMateUnderstandFields = fields => fields.map(field => {
    const meaning = classify(field)
    if (meaning.key) return {...field, semantic_key:meaning.key, semantic_label:meaning.label,
      semantic_confidence:meaning.confidence, semantic_source:meaning.source}
    // Mark only labelled controls as unresolved so the server can selectively
    // invoke the AI fallback.  Legacy callers that do not send this marker
    // remain byte-compatible and never trigger a surprise model request.
    return field.label ? {...field, semantic_key:'unknown', semantic_label:'待理解',
      semantic_confidence:0, semantic_source:'unresolved'} : field
  })
})()

'use strict'

// Cross-site component knowledge.  This is deliberately a small, data-only
// layer: it recognizes wording patterns used by common form components and
// supplies semantic candidates to the page-understanding agent.  It never
// clicks, opens a menu, reads values, or returns a locator.
;(() => {
  const normalize = value => (value || '').normalize('NFKC').toLowerCase()
    .replace(/[\s*_＊*：:（）()[\]{}<>《》"'`·•/\\-]+/g, '')

  const sections = [
    ['education', /教育|学校|院校|学历|学位|专业|学科|education|academic|school|university|degree/i],
    ['work', /工作|任职|雇主|employment|workexperience|employer/i],
    ['internship', /实习|internship/i],
    ['project', /项目|实践|成果|project|portfolio/i],
    ['competition', /竞赛|比赛|赛事|competition|contest|challenge/i],
    ['award', /获奖|荣誉|奖项|award|honou?r/i],
    ['certificate', /证书|认证|资格|certificate|certification/i],
    ['language', /语言|语种|language/i],
  ]
  const aliases = [
    ['school', /^(?:学校全称|学校名称|院校全称|教育机构|就读院校|毕业学校|institution|college|universityname)$/i],
    ['major', /^(?:所学专业名称|主修方向|专业方向|专业名称|就读专业|专业全称|majorname|fieldofstudy)$/i],
    ['major_group', /^(?:专业大类|所属专业类|专业所属类别|学科大类|学科门类|disciplinecategory)$/i],
    ['degree', /^(?:学历层次|学位类型|培养层次|educationlevel|qualification)$/i],
    ['graduation', /^(?:预计毕业年月|预计毕业日期|毕业年份|毕业年月|graduationmonth|graduationyear)$/i],
    ['company', /^(?:任职单位|所在单位|实习单位名称|雇主名称|工作单位名称|organizationname)$/i],
    ['position', /^(?:担任岗位|职位名称|岗位名称|岗位职务|工作职务|jobtitle|positiontitle)$/i],
    ['work_start', /^(?:任职起始时间|入职日期|工作起始日期|employmentstartdate)$/i],
    ['work_end', /^(?:任职结束时间|离职日期|工作结束日期|employmentenddate)$/i],
    ['project_name', /^(?:项目标题|项目全称|成果名称|成果标题|实践项目名称|实践名称|项目主题|achievementname)$/i],
    ['project_role', /^(?:个人分工|承担工作|主要工作|负责内容|项目分工|个人职责|contribution|responsibilities)$/i],
    ['project_description', /^(?:项目说明|项目详情|项目内容|具体描述|成果说明|实践内容|projectdetails|detail)$/i],
    ['contest_name', /^(?:竞赛项目名称|比赛名称|赛事名称|参赛项目|参加竞赛|competitionname|contestname)$/i],
    ['contest_role', /^(?:参赛身份|比赛角色|竞赛角色|参赛分工|competitionrole)$/i],
    ['contest_date', /^(?:获奖日期|得奖时间|颁奖日期|获奖年月|awarddate)$/i],
    ['award', /^(?:荣誉名称|获奖项目名称|奖项标题|honorname|awardtitle)$/i],
    ['certificate', /^(?:证书名称|资格证名称|证照名称|认证名称|certificatename)$/i],
    ['language', /^(?:语言名称|外语语种|语言类别|spokenlanguage)$/i],
  ]
  const labels = {
    school: '学校名称', major: '专业', major_group: '专业类别', degree: '学历/学位',
    graduation: '毕业时间', company: '公司名称', position: '职位', work_start: '工作开始时间',
    work_end: '工作结束时间', project_name: '项目名称', project_role: '项目角色/职责',
    project_description: '项目描述', contest_name: '竞赛名称', contest_role: '参赛角色',
    contest_date: '获奖时间', award: '奖项', certificate: '证书', language: '语种',
  }
  const sectionOf = value => sections.find(([, pattern]) => pattern.test(value || ''))?.[0] || null
  const contextual = (key, section) => {
    if (key.startsWith('project_') && section !== 'project') return null
    if (key.startsWith('contest_') && section !== 'competition') return null
    if (key === 'award' && section !== 'award') return null
    if (key.startsWith('work_') && !['work', 'internship'].includes(section)) return null
    if (key === 'company' && !['work', 'internship'].includes(section)) return null
    if (key === 'position' && !['work', 'internship'].includes(section)) return null
    if (key === 'language' && section !== 'language') return null
    return key
  }

  globalThis.applyMateComponentMeaning = field => {
    const section = sectionOf(field.group)
    const label = normalize(field.label)
    for (const [key, pattern] of aliases) {
      if (pattern.test(label)) {
        const resolved = contextual(key, section)
        if (resolved) return {key: resolved, label: labels[resolved], confidence: .88, source: 'component'}
      }
    }
    return null
  }
})()


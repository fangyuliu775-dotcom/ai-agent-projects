// Real Chrome + Compiled Native Host + Real FastAPI end-to-end test for V2-only UI,
// whole-page understanding, empty-section expansion, dropdown probing, Send to Desktop, and One-Click Autofill.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as httpServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const EXT_DIR = resolve(TEST_DIR, '..');
const AI_ROOT = resolve(EXT_DIR, '..');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

async function freePort() {
  const s = netServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  await new Promise((res, rej) => s.close(e => (e ? rej(e) : res())));
  return port;
}

function idOf(line) {
  return line?.match(/\[(e\d+)\]/)?.[1] || null;
}

function findId(lines, re) {
  return idOf(lines.find(l => re.test(l)));
}

function findIdAfter(lines, anchorRe, targetRe, window = 12) {
  const idx = lines.findIndex(l => anchorRe.test(l));
  if (idx < 0) return null;
  for (let i = idx + 1; i < Math.min(lines.length, idx + 1 + window); i++) {
    if (targetRe.test(lines[i])) return idOf(lines[i]);
  }
  return null;
}

function buildMockReply(systemPrompt, userPrompt) {
  if (systemPrompt.includes('AI 原生简历匹配 Agent')) {
    const req = JSON.parse(userPrompt);
    const r = req.resume || {};
    const matches = (req.fields || []).map(f => {
      if (f.label === '姓名') return { id: f.id, st: 'matched', k: 'name', kl: '姓名', v: r.personal_info?.name, src: 'resume:personal_info.name', rec_sec: '基本信息' };
      if (f.label === '邮箱') return { id: f.id, st: 'matched', k: 'email', kl: '邮箱', v: r.personal_info?.email, src: 'resume:personal_info.email', rec_sec: '基本信息' };
      if (f.label === '意向城市') return { id: f.id, st: 'matched', k: 'location_preference', kl: '意向城市', v: (f.options || []).find(o => o.includes('上海')) || '上海', src: 'resume:personal_info.location', rec_sec: '基本信息' };
      if (f.label === '一级学科') return { id: f.id, st: 'matched', k: 'major', kl: '一级学科', v: (f.options || []).includes('地理学') ? '地理学' : r.education?.[0]?.major, src: 'resume:education[0].major', rec_sec: '教育经历', rec_title: r.education?.[0]?.school };
      if (f.label === '语言等级') return { id: f.id, st: 'matched', k: 'language_level', kl: '语言等级', v: (f.options || []).includes('流利') ? '流利' : '流利', src: 'resume:languages[1].proficiency', rec_sec: '语言能力' };
      if (f.label === '项目名称') return { id: f.id, st: 'matched', k: 'project_name', kl: '项目名称', v: r.projects?.[0]?.name, src: 'resume:projects[0].name', rec_sec: '项目经历', rec_title: r.projects?.[0]?.name };
      return { id: f.id, st: 'missing', k: 'unknown', kl: f.label, v: null };
    });
    return { matches };
  }
  if (systemPrompt.includes('浏览器交互 Agent')) {
    const req = JSON.parse(userPrompt);
    const plans = (req.tasks || []).map(t => {
      const cLines = String(t.control_outline || '').split('\n').filter(Boolean);
      const oLines = String(t.overlay_outline || '').split('\n').filter(Boolean);
      if (!oLines.length) {
        const innerBtn = cLines.find(l => /\[c[2-9]\]/.test(l))?.match(/\[(c\d+)\]/)?.[1];
        if (innerBtn) return { field_key: t.field_key, actions: [{ tool: 'click', node_id: innerBtn, times: 1 }], chosen_value: null, discovered_options: [] };
        return { field_key: t.field_key, actions: [{ tool: 'give_up' }], chosen_value: null, discovered_options: [] };
      }
      const opts = oLines.map(l => ({ id: l.match(/\[(p\d+)\]/)?.[1], txt: l.match(/"([^"]+)"/)?.[1] })).filter(x => x.id && x.txt);
      if (req.mode === 'probe') {
        return { field_key: t.field_key, actions: [{ tool: 'done' }], chosen_value: null, discovered_options: opts.map(o => o.txt) };
      }
      const want = (t.goal || [])[0] || '';
      const hit = opts.find(o => o.txt === want || o.txt.includes(want));
      if (hit) {
        return { field_key: t.field_key, actions: [{ tool: 'click', node_id: hit.id, times: 1 }, { tool: 'done' }], chosen_value: hit.txt, discovered_options: [] };
      }
      return { field_key: t.field_key, actions: [{ tool: 'done' }], chosen_value: t.current_value || null, discovered_options: [] };
    });
    return { plans };
  }
  // Handle V2 AI Fill Phase 1 (expand) and Phase 2 (fill)
  if (systemPrompt.includes('网页简历扩行规划专家')) {
    const req = JSON.parse(userPrompt);
    const lines = String(req.outline || '').split('\n');
    const existingProjects = lines.filter(l => /请输入项目名称/.test(l)).length;
    const wantProjects = req.resume_counts?.projects || 0;
    const addBtn = findId(lines, /btn.*添加项目/);
    if (addBtn && wantProjects > existingProjects) {
      return { expand: [{ node_id: addBtn, section: '项目经历', clicks: wantProjects - existingProjects, kind: 'add' }] };
    }
    return { expand: [] };
  }
  if (systemPrompt.includes('填后检测')) {
    const req = JSON.parse(userPrompt);
    const lines = String(req.outline || '').split('\n');
    const phoneLine = lines.find(l => /name="phone"/.test(l) && /\[空\]/.test(l));
    if (phoneLine) {
      return {
        summary: 'AI 巡检发现 1 处遗漏空项（联系电话）已自动补填',
        expand: [],
        fill: [{ n: [idOf(phoneLine)], l: '联系电话', t: 'tel', v: [req.resume.personal_info.phone], p: [] }],
        files: [],
      };
    }
    return { summary: 'AI 巡检通过：全部经历段与字段已核对', expand: [], fill: [], files: [] };
  }
  if (systemPrompt.includes('通用网页日历弹窗操作专家')) {
    const req = JSON.parse(userPrompt);
    const plans = (req.queries || []).map(q => {
      const lines = String(q.outline || '').split('\n');
      const headerYr = Number(lines.find(l => /header:\s*(\d{4})年/.test(l))?.match(/(\d{4})/)?.[1] || 2026);
      const targetYr = Number(String(q.target_date || '').slice(0, 4));
      const targetMo = Number(String(q.target_date || '').slice(5, 7));
      const backBtn = lines.find(l => /"往前"/.test(l))?.match(/\[(p\d+)\]/)?.[1];
      const fwdBtn = lines.find(l => /"往后"/.test(l))?.match(/\[(p\d+)\]/)?.[1];
      const moCell = lines.find(l => new RegExp(`month\\s+"${targetMo}月"`).test(l))?.match(/\[(p\d+)\]/)?.[1];
      const steps = [];
      if (targetYr < headerYr && backBtn) steps.push({ node_id: backBtn, clicks: headerYr - targetYr });
      if (targetYr > headerYr && fwdBtn) steps.push({ node_id: fwdBtn, clicks: targetYr - headerYr });
      if (moCell) steps.push({ node_id: moCell, clicks: 1 });
      return steps.length ? { field_key: q.field_key, steps, done_after: Boolean(moCell) } : null;
    }).filter(Boolean);
    return { plans };
  }
  if (systemPrompt.includes('下拉选项智能匹配专家')) {
    const req = JSON.parse(userPrompt);
    const choices = (req.queries || []).map(q => {
      if (q.desired.some(d => d.includes('地理信息科学')) && q.options.includes('地理学')) {
        return { field_key: q.field_key, selected: ['地理学'], is_branch: false };
      }
      return null;
    }).filter(Boolean);
    return { choices };
  }
  if (systemPrompt.includes('整页简历智能填写映射专家')) {
    const req = JSON.parse(userPrompt);
    const lines = String(req.outline || '').split('\n');
    const fill = [];
    const files = [];
    const nameId = findId(lines, /name="name"/);
    const emailId = findId(lines, /name="email"/);
    const male = findId(lines, /radio.*"男"/);
    const female = findId(lines, /radio.*"女"/);
    const degree = findIdAfter(lines, /最高学历/, /\] combobox/);
    const city = findIdAfter(lines, /意向城市/, /\] combobox/);
    const lang = findIdAfter(lines, /掌握语言/, /\] combobox/);
    const major = findIdAfter(lines, /所学专业/, /\] combobox/);
    const antd3Remote = findIdAfter(lines, /一级学科/, /\] combobox/);
    const antd3Month = findIdAfter(lines, /入职时间/, /\] (?:date-input|input)/);
    const rangeStart = findId(lines, /placeholder="开始年月"/);
    const rangeEnd = findId(lines, /placeholder="结束年月"/);
    const startId = findIdAfter(lines, /入学时间/, /\] (?:date-input|input)/);
    const gradId = findIdAfter(lines, /毕业时间/, /\] (?:date-input|input)/);
    const endId = findIdAfter(lines, /结束时间/, /\] (?:date-input|input)/);
    const obfSelect = findIdAfter(lines, /期望工作模式/, /\] combobox/);
    const obfCal = findIdAfter(lines, /最早到岗年月/, /\] (?:date-input|input)/);
    const calPresentToday = findIdAfter(lines, /在职截止时间/, /\] (?:date-input|input)/);
    const calPresentPopup = findIdAfter(lines, /在读截止时间/, /\] (?:date-input|input)/);
    const calEditableReject = findIdAfter(lines, /研究开始时间/, /\] (?:date-input|input)/);
    const mokaVirt = findIdAfter(lines, /语言等级/, /\] combobox/);
    const projNames = lines.filter(l => /请输入项目名称/.test(l)).map(idOf).filter(Boolean);
    const projRoles = lines.filter(l => /请输入项目角色/.test(l)).map(idOf).filter(Boolean);
    const resumeFile = findIdAfter(lines, /附件简历/, /\] file/);
    const portFile = findIdAfter(lines, /作品集/, /\] file/);

    const r = req.resume;
    if (nameId) fill.push({ n: [nameId], l: '姓名', t: 'text', v: [r.personal_info.name], p: [] });
    if (emailId) fill.push({ n: [emailId], l: '邮箱', t: 'email', v: [r.personal_info.email], p: [] });
    if (male && female) fill.push({ n: [male, female], l: '性别', t: 'radio', v: ['女'], p: [] });
    if (degree) fill.push({ n: [degree], l: '最高学历', t: 'combobox', v: ['硕士'], p: [] });
    if (city) fill.push({ n: [city], l: '意向城市', t: 'combobox', v: ['上海'], p: [] });
    if (lang) fill.push({ n: [lang], l: '掌握语言', t: 'combobox', v: ['中文', '英语'], p: [] });
    const matchedMajor = (req.matched_choices || []).find(c => c.label === '一级学科')?.website_option;
    if (major) fill.push({ n: [major], l: '所学专业', t: 'combobox', v: ['地理信息科学'], p: [] });
    if (antd3Remote) fill.push({ n: [antd3Remote], l: '一级学科', t: 'combobox', v: [matchedMajor || '地理信息科学'], p: [] });
    if (antd3Month) fill.push({ n: [antd3Month], l: '入职时间', t: 'date-input', v: ['2024.09.01'], p: [] });
    if (rangeStart) fill.push({ n: [rangeStart], l: '实习开始时间', t: 'text', v: ['2024.06.01'], p: [] });
    if (rangeEnd) fill.push({ n: [rangeEnd], l: '实习结束时间', t: 'text', v: ['2025.03.15'], p: [] });
    if (startId) fill.push({ n: [startId], l: '入学时间', t: 'text', v: ['2023.09.01'], p: [] });
    if (gradId) fill.push({ n: [gradId], l: '毕业时间', t: 'text', v: ['2025.06.30'], p: [] });
    if (endId) fill.push({ n: [endId], l: '结束时间', t: 'text', v: ['至今'], p: [] });
    if (obfSelect) fill.push({ n: [obfSelect], l: '期望工作模式', t: 'combobox', v: ['远程办公'], p: [] });
    if (obfCal) fill.push({ n: [obfCal], l: '最早到岗年月', t: 'date-input', v: ['2023-08'], p: [] });
    if (calPresentToday) fill.push({ n: [calPresentToday], l: '在职截止时间', t: 'date-input', v: ['至今'], p: [] });
    if (calPresentPopup) fill.push({ n: [calPresentPopup], l: '在读截止时间', t: 'date-input', v: ['至今'], p: [] });
    if (calEditableReject) fill.push({ n: [calEditableReject], l: '研究开始时间', t: 'date-input', v: ['2023.07.15'], p: [] });
    if (mokaVirt) fill.push({ n: [mokaVirt], l: '语言等级', t: 'combobox', v: ['流利'], p: [] });
    (r.projects || []).forEach((proj, idx) => {
      if (projNames[idx]) fill.push({ n: [projNames[idx]], l: '项目名称', t: 'text', v: [proj.name], p: [] });
      if (projRoles[idx]) fill.push({ n: [projRoles[idx]], l: '项目角色', t: 'text', v: [proj.role], p: [] });
    });
    if (resumeFile) files.push({ n: resumeFile, l: '附件简历', a: ['.pdf', '.docx'] });
    if (portFile) files.push({ n: portFile, l: '作品集', a: ['.pdf', '.pptx'] });
    return { fill, files };
  }

  const outline = userPrompt.split('\n');
  if (userPrompt.includes('高级 AI 产品经理')) {
    const resumeFile = findIdAfter(outline, /附件简历/, /\] file/);
    const portFile = findIdAfter(outline, /作品集/, /\] file/);
    const nameId = findId(outline, /name="name"/);
    const emailId = findId(outline, /name="email"/);
    const cityId = findIdAfter(outline, /意向城市/, /\] combobox/);
    const antd3Remote = findIdAfter(outline, /一级学科/, /\] combobox/);
    const obfSelect = findIdAfter(outline, /期望工作模式/, /\] combobox/);
    const mokaVirt = findIdAfter(outline, /语言等级/, /\] combobox/);
    const projName = findId(outline, /请输入项目名称/);
    return {
      c: '星河科技',
      j: '高级 AI 产品经理',
      sum: '包含附件上传、基本信息及动态项目经历。',
      sec: [
        { t: '附件材料', st: 'has_fields', ex: null, ek: null },
        { t: '基本信息', st: 'has_fields', ex: null, ek: null },
        { t: '项目经历', st: 'has_fields', ex: null, ek: null },
      ],
      fld: [
        resumeFile && { l: '附件简历', g: '附件材料', i: 1, t: 'file', r: false, k: 'unknown', n: [resumeFile], o: [], p: false, h: null },
        portFile && { l: '作品集', g: '附件材料', i: 1, t: 'file', r: false, k: 'unknown', n: [portFile], o: [], p: false, h: null },
        nameId && { l: '姓名', g: '基本信息', i: 1, t: 'text', r: true, k: 'name', n: [nameId], o: [], p: false, h: null },
        emailId && { l: '邮箱', g: '基本信息', i: 1, t: 'email', r: true, k: 'email', n: [emailId], o: [], p: false, h: null },
        // Deliberately probe 意向城市 FIRST (which emits a synthetic input event) and set p:false on 一级学科 to test defense-in-depth!
        cityId && { l: '意向城市', g: '基本信息', i: 1, t: 'combobox', r: false, k: 'location_preference', n: [cityId], o: [], p: true, h: null },
        antd3Remote && { l: '一级学科', g: '基本信息', i: 1, t: 'combobox', r: true, k: 'major', n: [antd3Remote], o: [], p: false, h: null },
        obfSelect && { l: '期望工作模式', g: '基本信息', i: 1, t: 'combobox', r: false, k: 'work_mode', n: [obfSelect], o: [], p: true, h: null },
        mokaVirt && { l: '语言等级', g: '基本信息', i: 1, t: 'combobox', r: false, k: 'language_level', n: [mokaVirt], o: [], p: true, h: null },
        projName && { l: '项目名称', g: '项目经历', i: 1, t: 'text', r: false, k: 'project_name', n: [projName], o: [], p: false, h: null },
      ].filter(Boolean),
      rsk: [],
    };
  }
  if (userPrompt.includes('日常实习-投递职位')) {
    const fileId = findId(outline, /\] file\b/);
    const nameId = findId(outline, /name="name"/);
    const phoneId = findId(outline, /name="phone"/);
    const emailId = findId(outline, /name="email"/);
    const selfId = findIdAfter(outline, /## 自我评价/, /\] input\(textarea\)/);
    const workAdd = findIdAfter(outline, /## 工作经历/, /btn.*添加/);
    const projAdd = findIdAfter(outline, /## 项目经历/, /btn.*添加/);
    const eduAdd = findIdAfter(outline, /## 教育经历/, /btn.*添加/);
    const worksAdd = findIdAfter(outline, /## 作品/, /btn.*添加/);
    const workComp = findId(outline, /请输入公司名称/);
    const workTitle = findId(outline, /请输入职位名称/);
    const projName = findId(outline, /请输入项目名称/);
    const projDesc = findIdAfter(outline, /项目描述/, /\] input\(textarea\)/);
    const eduSchool = findId(outline, /请输入学校名称/);
    const eduMajor = findId(outline, /请输入专业/);
    const worksUrl = findId(outline, /请输入作品链接/);

    const sec = [
      { t: '附件简历', st: 'has_fields', ex: null, ek: null },
      { t: '基本信息', st: 'has_fields', ex: null, ek: null },
      { t: '工作经历', st: workComp ? 'has_fields' : 'empty', ex: workComp ? null : workAdd, ek: workComp ? null : 'add' },
      { t: '项目经历', st: projName ? 'has_fields' : 'empty', ex: projName ? null : projAdd, ek: projName ? null : 'add' },
      { t: '教育经历', st: eduSchool ? 'has_fields' : 'empty', ex: eduSchool ? null : eduAdd, ek: eduSchool ? null : 'add' },
      { t: '自我评价', st: 'has_fields', ex: null, ek: null },
      { t: '作品', st: worksUrl ? 'has_fields' : 'empty', ex: worksUrl ? null : worksAdd, ek: worksUrl ? null : 'add' },
    ];
    const fld = [
      fileId && { l: '附件简历', g: '附件简历', i: 1, t: 'file', r: false, k: 'unknown', n: [fileId], o: [], p: false, h: '.pdf/.docx' },
      nameId && { l: '姓名', g: '基本信息', i: 1, t: 'text', r: true, k: 'name', n: [nameId], o: [], p: false, h: null },
      phoneId && { l: '电话', g: '基本信息', i: 1, t: 'tel', r: true, k: 'phone', n: [phoneId], o: [], p: false, h: null },
      emailId && { l: '邮箱', g: '基本信息', i: 1, t: 'email', r: true, k: 'email', n: [emailId], o: [], p: false, h: null },
      workComp && { l: '公司名称', g: '工作经历', i: 1, t: 'text', r: true, k: 'work_company', n: [workComp], o: [], p: false, h: null },
      workTitle && { l: '职位名称', g: '工作经历', i: 1, t: 'text', r: true, k: 'work_title', n: [workTitle], o: [], p: false, h: null },
      projName && { l: '项目名称', g: '项目经历', i: 1, t: 'text', r: true, k: 'project_name', n: [projName], o: [], p: false, h: null },
      projDesc && { l: '项目描述', g: '项目经历', i: 1, t: 'textarea', r: false, k: 'project_description', n: [projDesc], o: [], p: false, h: null },
      eduSchool && { l: '学校名称', g: '教育经历', i: 1, t: 'text', r: true, k: 'school', n: [eduSchool], o: [], p: false, h: null },
      eduMajor && { l: '专业', g: '教育经历', i: 1, t: 'text', r: false, k: 'major', n: [eduMajor], o: [], p: false, h: null },
      selfId && { l: '自我评价', g: '自我评价', i: 1, t: 'textarea', r: false, k: 'summary', n: [selfId], o: [], p: false, h: null },
      worksUrl && { l: '作品链接', g: '作品', i: 1, t: 'url', r: false, k: 'portfolio_url', n: [worksUrl], o: [], p: false, h: null },
    ].filter(Boolean);

    return {
      c: '快手',
      j: '示例产品实习生',
      sum: workComp
        ? '已识别附件简历、基本信息、工作经历、项目经历、教育经历、自我评价和作品共 7 个栏目 12 个字段。'
        : '本页包含基本信息和自我评价，另有工作、项目、教育、作品 4 个空栏目待展开。',
      sec,
      fld,
      rsk: [{ l: '取消与投递提交按钮', r: 'submit_or_nav' }],
    };
  }

  // choices-and-dropdowns.html
  const male = findId(outline, /radio.*"男"/);
  const female = findId(outline, /radio.*"女"/);
  const bj = findId(outline, /checkbox.*"北京"/);
  const sh = findId(outline, /checkbox.*"上海"/);
  const sz = findId(outline, /checkbox.*"深圳"/);
  const reloc = findIdAfter(outline, /是否接受调剂/, /\] checkbox/);
  const swIntern = findIdAfter(outline, /是否需要实习转正/, /\] switch/);
  const swAssign = findIdAfter(outline, /是否服从岗位分配/, /\] switch/);
  const full = findId(outline, /toggle-btn "全职"/);
  const intern = findId(outline, /toggle-btn "实习"/);
  const part = findId(outline, /toggle-btn "兼职"/);
  const fe = findId(outline, /toggle-btn "前端"/);
  const be = findId(outline, /toggle-btn "后端"/);
  const algo = findId(outline, /toggle-btn "算法"/);
  const degree = findIdAfter(outline, /最高学历/, /\] combobox/);
  const major = findIdAfter(outline, /毕业专业类/, /\] combobox/);
  const school = findIdAfter(outline, /毕业院校/, /\] combobox/);
  const lang = findIdAfter(outline, /掌握语言/, /\] combobox/);
  const blood = findIdAfter(outline, /血型/, /\] combobox/);
  const marital = findIdAfter(outline, /婚姻状况/, /\] combobox/);

  return {
    c: '星途科技',
    j: 'AI 产品经理',
    sum: '本页包含基本选择（单选、多选、开关、胶囊按钮）和 6 个自定义下拉框，已自动避开敏感银行卡与操作栏按钮。',
    sec: [
      { t: '基本选择', st: 'has_fields', ex: null, ek: null },
      { t: '下拉扩展测试', st: 'has_fields', ex: null, ek: null },
    ],
    fld: [
      { l: '性别', g: '基本选择', i: 1, t: 'radio', r: true, k: 'gender', n: [male, female].filter(Boolean), o: ['男', '女'], p: false, h: null },
      { l: '意向城市', g: '基本选择', i: 1, t: 'checkbox', r: false, k: 'target_city', n: [bj, sh, sz].filter(Boolean), o: ['北京', '上海', '深圳'], p: false, h: '支持多选' },
      { l: '是否接受调剂', g: '基本选择', i: 1, t: 'checkbox', r: false, k: 'unknown', n: [reloc].filter(Boolean), o: ['是'], p: false, h: null },
      { l: '是否需要实习转正', g: '基本选择', i: 1, t: 'checkbox', r: false, k: 'unknown', n: [swIntern].filter(Boolean), o: ['是'], p: false, h: null },
      { l: '是否服从岗位分配', g: '基本选择', i: 1, t: 'checkbox', r: false, k: 'unknown', n: [swAssign].filter(Boolean), o: ['是'], p: false, h: null },
      { l: '期望工作性质', g: '基本选择', i: 1, t: 'radio', r: true, k: 'unknown', n: [full, intern, part].filter(Boolean), o: ['全职', '实习', '兼职'], p: false, h: null },
      { l: '熟悉方向', g: '基本选择', i: 1, t: 'checkbox', r: false, k: 'skills', n: [fe, be, algo].filter(Boolean), o: ['前端', '后端', '算法'], p: false, h: '支持多选' },
      { l: '最高学历', g: '下拉扩展测试', i: 1, t: 'combobox', r: true, k: 'degree', n: [degree].filter(Boolean), o: [], p: true, h: null },
      { l: '毕业专业类', g: '下拉扩展测试', i: 1, t: 'combobox', r: false, k: 'major', n: [major].filter(Boolean), o: [], p: true, h: null },
      { l: '毕业院校', g: '下拉扩展测试', i: 1, t: 'combobox', r: false, k: 'school', n: [school].filter(Boolean), o: [], p: true, h: null },
      { l: '掌握语言', g: '下拉扩展测试', i: 1, t: 'combobox', r: false, k: 'languages', n: [lang].filter(Boolean), o: [], p: true, h: '支持多选' },
      { l: '血型', g: '下拉扩展测试', i: 1, t: 'combobox', r: false, k: 'unknown', n: [blood].filter(Boolean), o: [], p: true, h: null },
      { l: '婚姻状况', g: '下拉扩展测试', i: 1, t: 'combobox', r: false, k: 'unknown', n: [marital].filter(Boolean), o: [], p: true, h: null },
    ],
    rsk: [{ l: '银行卡类型与操作栏按钮', r: 'sensitive' }],
  };
}

const profile = await mkdtemp(join(tmpdir(), 'applymate-v2-e2e-prof-'));
const temp = await mkdtemp(join(tmpdir(), 'applymate-v2-e2e-host-'));
const fixtures = new Map(await Promise.all(
  ['empty.html', 'kuaishou-real.html', 'choices-and-dropdowns.html', 'autofill-v2-advanced.html'].map(async name => [
    `/${name}`, await readFile(join(TEST_DIR, name)),
  ]),
));

const webServer = httpServer((req, res) => {
  const file = fixtures.get(new URL(req.url, 'http://localhost').pathname);
  res.writeHead(file ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(file);
});
webServer.listen(0, '127.0.0.1');
await once(webServer, 'listening');
const origin = `http://127.0.0.1:${webServer.address().port}`;

// Local deterministic OpenAI-compatible mock Qwen server
const mockLlm = httpServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const parsed = JSON.parse(body);
  const sysMsg = (parsed.messages || []).find(m => m.role === 'system')?.content || '';
  const userMsg = (parsed.messages || []).find(m => m.role === 'user')?.content || '';
  const payload = buildMockReply(sysMsg, userMsg);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    id: 'chatcmpl-v2-mock',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'qwen-mock',
    choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(payload) }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 420, completion_tokens: 210, total_tokens: 630 },
  }));
});
mockLlm.listen(0, '127.0.0.1');
await once(mockLlm, 'listening');
const mockBaseUrl = `http://127.0.0.1:${mockLlm.address().port}/v1`;

const port = await freePort();
const secret = randomBytes(32).toString('hex');
const backend = spawn(join(AI_ROOT, '.venv/bin/python'), [
  '-m', 'uvicorn', 'api:app', '--host', '127.0.0.1', '--port', String(port), '--no-proxy-headers',
], {
  cwd: AI_ROOT,
  env: {
    ...process.env,
    APPLYMATE_BRIDGE_TOKEN: secret,
    RESUME_DB_PATH: join(temp, 'e2e.sqlite3'),
    DASHSCOPE_API_KEY: 'mock-key',
    DASHSCOPE_BASE_URL: mockBaseUrl,
    DASHSCOPE_MODEL: 'qwen-mock',
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
backend.stderr.on('data', d => {
  const s = String(d);
  if (/ERROR|Traceback|Exception/i.test(s)) process.stderr.write('[FastAPI] ' + s);
});

const browser = spawn(CHROME, [
  `--user-data-dir=${profile}`, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
  '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
  '--disable-backgrounding-occluded-windows', `${origin}/empty.html`,
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

const pending = new Map();
let seq = 0, buf = '';
browser.stdio[3].on('error', () => {});
browser.stdio[4].setEncoding('utf8').on('data', data => {
  buf += data;
  for (let i; (i = buf.indexOf('\0')) !== -1;) {
    const m = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    pending.get(m.id)?.(m);
  }
});
function cdp(method, params, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const t = setTimeout(() => { pending.delete(id); reject(Error(`CDP timeout: ${method}`)); }, 15000);
    pending.set(id, m => { pending.delete(id); clearTimeout(t); m.error ? reject(Error(m.error.message)) : resolve(m.result); });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}
async function wait(fn, label, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await delay(100);
  }
  throw Error(`Timeout waiting for: ${label}`);
}
async function getTarget(pred) {
  const { targetInfos } = await cdp('Target.getTargets', { filter: [{}] });
  return targetInfos.find(pred);
}
async function attach(targetId) {
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
  return (m, p) => cdp(m, p, sessionId);
}
async function ev(client, expr) {
  const { result, exceptionDetails } = await client('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw Error(result?.description || exceptionDetails.text);
  return result.value;
}
async function click(client, sel) {
  const { x, y } = await ev(client, `(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  await client('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await client('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

try {
  await wait(async () => {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/integration/chrome/status`, {
        headers: { Authorization: `Bearer ${secret}` },
      });
      return r.ok;
    } catch { return false; }
  }, 'FastAPI ready', 20000);

  const { id } = await cdp('Extensions.loadUnpacked', { path: EXT_DIR });
  await cp(join(AI_ROOT, 'native-host/dist/applymate-bridge'), temp, { recursive: true, verbatimSymlinks: true });
  const executable = join(temp, 'applymate-bridge');
  await chmod(executable, 0o700);
  await writeFile(join(temp, 'host_config.json'), JSON.stringify({ extension_id: id, token: secret, backend_port: port }), { mode: 0o600 });
  await mkdir(join(profile, 'NativeMessagingHosts'), { recursive: true });
  await writeFile(join(profile, 'NativeMessagingHosts/com.applymate.bridge.json'), JSON.stringify({
    name: 'com.applymate.bridge',
    description: 'ApplyMate Local Chrome Bridge',
    path: executable,
    type: 'stdio',
    allowed_origins: [`chrome-extension://${id}/`],
  }), { mode: 0o600 });

  const pageTarget = await wait(() => getTarget(t => t.type === 'page' && t.url.includes('/empty.html')), 'initial page');
  const tabTarget = await wait(() => getTarget(t => t.type === 'tab' && t.url.includes('/empty.html')), 'initial tab');
  const page = await attach(pageTarget.targetId);
  await page('Page.bringToFront');
  const swTarget = await wait(() => getTarget(t => t.type === 'service_worker' && t.url.includes(id)), 'service worker');
  const sw = await attach(swTarget.targetId);
  await wait(() => ev(sw, 'globalThis.chrome?.action?.onClicked.hasListeners()'), 'action listener');
  await cdp('Extensions.triggerAction', { id, targetId: tabTarget.targetId });
  const panelTarget = await wait(() => getTarget(t => t.url === `chrome-extension://${id}/panel.html`), 'side panel');
  const panel = await attach(panelTarget.targetId);
  try {
    await wait(async () => (await ev(panel, 'document.querySelector("#bridge-state")?.textContent')) === '已连接', 'bridge connected', 20000);
  } catch (err) {
    const diag = await ev(panel, '({ state: document.querySelector("#bridge-state")?.textContent, detail: document.querySelector("#bridge-detail")?.textContent, fb: document.querySelector("#bridge-feedback")?.textContent })').catch(() => null);
    console.error('[DIAG bridge]', diag);
    throw err;
  }

  // 1. Assert clean V2 UI with collapsible section/field viewer and zero debug clutter or filler text
  const uiCheck = await ev(panel, `({
    hasScan: !!document.getElementById('scan'),
    hasFieldsCard: !!document.getElementById('fields-card'),
    scanText: document.getElementById('scan')?.textContent,
    removedIds: ['scan-v2','scan-resume','qwen-review','snapshot-review','coverage','v2-compare','v2-summary-card','v2-page-summary','unidentified','site','title','scan-hint','fill-help']
      .filter(id => !!document.getElementById(id)),
  })`);
  assert.equal(uiCheck.hasScan, true);
  assert.equal(uiCheck.hasFieldsCard, true);
  assert.equal(uiCheck.scanText, 'AI 识别当前网页');
  assert.deepEqual(uiCheck.removedIds, [], `Unexpected cluttered UI elements remained: ${uiCheck.removedIds}`);
  console.log('✓ 1/4 Clean V2 UI + collapsible field viewer verified');

  // 2. Kuaishou E2E: V2 scan -> 4 empty sections auto-expanded -> Send to Desktop (200 scan_ack) -> Autofill + Undo
  await page('Page.navigate', { url: `${origin}/kuaishou-real.html` });
  await wait(async () => (await ev(panel, 'document.querySelector("#status")?.textContent')) === '待识别' &&
    await ev(page, 'document.readyState === "complete"'), 'kuaishou load');
  const rev1 = await ev(panel, 'revision');
  await click(panel, '#scan');
  await wait(() => ev(panel, `revision > ${rev1} && !scanning`), 'kuaishou V2 scan', 30000);

  const ksState = await ev(panel, `({
    status: document.getElementById('status')?.textContent,
    totalText: document.getElementById('total')?.textContent,
    reqText: document.getElementById('required')?.textContent,
    expandedText: document.getElementById('expanded')?.textContent,
    sectionCount: document.getElementById('section-count')?.textContent,
    fieldsVisible: !document.getElementById('fields-card')?.hidden,
    fieldsText: document.getElementById('fields')?.textContent,
    total: lastResult?.fields?.length,
    required: lastResult?.summary?.required,
    company: lastResult?.page?.company,
    job: lastResult?.page?.job_title,
    sendDisabled: document.getElementById('bridge-send')?.disabled,
    fields: lastResult?.fields?.map(f => ({ key: f.field_key, label: f.label, type: f.type })),
  })`);
  const ksDom = await ev(page, '({ opened: window.ksOpened, bad: window.ksBad })');
  assert.equal(ksState.status, '识别完成');
  assert.equal(ksState.total, 12);
  assert.equal(ksState.required, 7);
  assert.equal(ksState.totalText, '12');
  assert.equal(ksState.reqText, '7');
  assert.equal(ksState.expandedText, '4');
  assert.equal(ksState.fieldsVisible, true);
  assert.equal(ksState.sectionCount, '7 栏目');
  assert.equal(/名称置信度|识别依据|识别编号|字段名称属性/.test(ksState.fieldsText), false, 'Debug clutter leaked into field viewer');
  assert.equal(ksState.company, '快手');
  assert.equal(ksState.job, '示例产品实习生');
  assert.equal(ksState.sendDisabled, false);
  assert.equal(ksDom.bad, 0);
  assert.equal(ksDom.opened.length, 4);

  // Send to real FastAPI via Native Host!
  await click(panel, '#bridge-send');
  await wait(async () => !(await ev(panel, 'document.getElementById("fill-card")?.hidden')), 'kuaishou scan_ack -> fill-card shown', 15000);
  const ksBridgeMsg = await ev(panel, 'document.getElementById("bridge-feedback")?.textContent');
  assert.match(ksBridgeMsg, /已发送|同步|接收/);

  // Apply autofill across BOTH original and newly-expanded Kuaishou fields!
  const ksByLabel = Object.fromEntries(ksState.fields.map(f => [f.label, f.key]));
  const ksPlan = {
    expires_at: Math.floor(Date.now() / 1000) + 300,
    items: [
      { field_key: ksByLabel['姓名'], lines: ['林星河'] },
      { field_key: ksByLabel['电话'], lines: ['13800138000'] },
      { field_key: ksByLabel['邮箱'], lines: ['lin@example.com'] },
      { field_key: ksByLabel['公司名称'], lines: ['星河科技'] },
      { field_key: ksByLabel['职位名称'], lines: ['AI 产品实习生'] },
      { field_key: ksByLabel['项目名称'], lines: ['智能表单助手'] },
      { field_key: ksByLabel['项目描述'], lines: ['负责整页理解架构设计与落地'] },
      { field_key: ksByLabel['学校名称'], lines: ['示例大学'] },
      { field_key: ksByLabel['专业'], lines: ['计算机科学'] },
      { field_key: ksByLabel['自我评价'], lines: ['具备 AI 产品规划与跨端协作经验'] },
      { field_key: ksByLabel['作品链接'], lines: ['https://example.com/portfolio'] },
    ],
  };
  await ev(panel, `fillPanel.apply(${JSON.stringify(ksPlan)})`);
  const ksFillStatus = await ev(panel, 'document.getElementById("fill-status")?.textContent');
  assert.match(ksFillStatus, /已填写 11 项/, `Unexpected Kuaishou fill status: ${ksFillStatus}`);
  const ksValues = await ev(page, `({
    name: document.querySelector('input[name="name"]')?.value,
    phone: document.querySelector('input[name="phone"]')?.value,
    email: document.querySelector('input[name="email"]')?.value,
    comp: document.querySelector('input[placeholder="请输入公司名称"]')?.value,
    school: document.querySelector('input[placeholder="请输入学校名称"]')?.value,
    selfEval: document.querySelector('textarea.self-evaluate-textarea')?.value,
  })`);
  assert.deepEqual(ksValues, {
    name: '林星河',
    phone: '13800138000',
    email: 'lin@example.com',
    comp: '星河科技',
    school: '示例大学',
    selfEval: '具备 AI 产品规划与跨端协作经验',
  });
  // Verify Undo works cleanly
  await click(panel, '#fill-undo');
  await wait(async () => /已撤销 11 项/.test(await ev(panel, 'document.getElementById("fill-status")?.textContent') || ''), 'kuaishou undo');
  assert.equal(await ev(page, 'document.querySelector(\'input[name="name"]\')?.value'), '');
  console.log('✓ 2/4 Kuaishou V2 scan + 4-section expansion + Send to Desktop + 11/11 autofill + undo verified');

  // 3. Choices & Dropdowns E2E: V2 scan -> 6 dropdowns probed -> Send to Desktop -> 10/10 choice/dropdown autofill!
  await page('Page.navigate', { url: `${origin}/choices-and-dropdowns.html` });
  await wait(async () => (await ev(panel, 'document.querySelector("#status")?.textContent')) === '待识别' &&
    await ev(page, 'document.readyState === "complete"'), 'choices load');
  const rev2 = await ev(panel, 'revision');
  await click(panel, '#scan');
  await wait(() => ev(panel, `revision > ${rev2} && !scanning`), 'choices V2 scan', 40000);

  const cdState = await ev(panel, `({
    status: document.getElementById('status')?.textContent,
    total: lastResult?.fields?.length,
    required: lastResult?.summary?.required,
    fields: lastResult?.fields?.map(f => ({ key: f.field_key, label: f.label, type: f.type, optLen: f.options.length })),
    catalog: pageMap?.field_catalog?.map(c => ({ label: c.field_label, optCount: c.option_count, status: c.option_status })),
    rawJson: JSON.stringify(lastResult),
  })`);
  assert.equal(cdState.status, '识别完成');
  assert.equal(cdState.total, 13);
  assert.equal(cdState.required, 3);
  assert.equal(await ev(page, 'window.forbidden'), 0);
  assert.equal(/PRIVATE_/.test(cdState.rawJson), false, 'Private state text leaked!');
  const fMap = Object.fromEntries(cdState.fields.map(f => [f.label, f]));
  const cMap = Object.fromEntries(cdState.catalog.map(c => [c.label, c]));
  assert.equal(fMap['最高学历'].optLen, 8);
  assert.equal(fMap['毕业专业类'].optLen, 40);
  assert.equal(fMap['毕业院校'].optLen, 280, 'All school options must reach Desktop');
  assert.equal(cMap['毕业院校'].optCount, 280, 'Panel and desktop must agree');
  assert.equal(fMap['掌握语言'].optLen, 4);
  assert.equal(fMap['血型'].optLen, 4);
  assert.equal(fMap['婚姻状况'].optLen, 2);

  // Send to real FastAPI via Native Host!
  await click(panel, '#bridge-send');
  await wait(async () => !(await ev(panel, 'document.getElementById("fill-card")?.hidden')), 'choices scan_ack -> fill-card shown', 15000);

  // Apply autofill across ALL 10 fillable choice & dropdown control types!
  const cdPlan = {
    expires_at: Math.floor(Date.now() / 1000) + 300,
    items: [
      { field_key: fMap['性别'].key, lines: ['女'] },
      { field_key: fMap['意向城市'].key, lines: ['北京', '深圳'] },
      { field_key: fMap['是否接受调剂'].key, lines: ['是'] },
      { field_key: fMap['是否需要实习转正'].key, lines: ['是'] },
      { field_key: fMap['是否服从岗位分配'].key, lines: ['是'] },
      { field_key: fMap['期望工作性质'].key, lines: ['全职'] },
      { field_key: fMap['熟悉方向'].key, lines: ['前端', '算法'] },
      { field_key: fMap['最高学历'].key, lines: ['硕士'] },
      { field_key: fMap['毕业专业类'].key, lines: ['专业35'] },
      { field_key: fMap['掌握语言'].key, lines: ['中文', '日语'] },
    ],
  };
  await ev(panel, `fillPanel.apply(${JSON.stringify(cdPlan)})`);
  const cdFillStatus = await ev(panel, 'document.getElementById("fill-status")?.textContent');
  assert.match(cdFillStatus, /已填写 10 项/, `Unexpected choices fill status: ${cdFillStatus}`);
  const cdDom = await ev(page, `({
    gender: [...document.querySelectorAll('#gender-group input')].map(n => n.checked),
    cities: [...document.querySelectorAll('#city-group input')].map(n => n.checked),
    reloc: document.getElementById('reloc-chk')?.checked,
    swIntern: document.getElementById('sw-intern')?.getAttribute('aria-checked'),
    swAssign: document.getElementById('sw-assign')?.getAttribute('aria-checked'),
    pillSingle: [...document.querySelectorAll('#pill-single .pill-btn')].map(n => n.getAttribute('aria-pressed')),
    pillMulti: [...document.querySelectorAll('#pill-multi .pill-btn')].map(n => n.getAttribute('aria-pressed')),
    degree: document.querySelector('#antd-degree .ant-select-selection-item')?.textContent,
    major: document.querySelector('#el-major .el-input__inner')?.value,
    langs: [...document.querySelectorAll('#antd-lang .ant-select-selection-item')].map(n => n.textContent),
  })`);
  assert.deepEqual(cdDom, {
    gender: [false, true],
    cities: [true, false, true],
    reloc: true,
    swIntern: 'true',
    swAssign: 'true',
    pillSingle: ['true', 'false', 'false'],
    pillMulti: ['true', 'false', 'true'],
    degree: '硕士',
    major: '专业35',
    langs: ['中文', '日语'],
  });
  console.log('✓ 3/4 Choices & Dropdowns V2 scan + 6/6 probes + Send to Desktop + 10/10 autofill verified');

  // 4. Advanced V2 AI Autofill E2E:
  //    (a) Direct overwrite of pre-filled values + Undo restores originals
  //    (b) AI multi-row expansion (1 -> 3 projects automatically!) + AI fill ALL 3 projects
  //    (c) Synonym dropdowns (硕士->硕士研究生, 上海->上海市), multi-select overwrite (法语 -> 中文+英语),
  //        readonly calendar popup (2023-09), editable dot date (2025.06), and 至今 checkbox!
  //    (d) Real >300 KiB PDF uploaded to Desktop Attachment Library -> chunked transfer -> DataTransfer injection
  //        into <input type="file"> + amber reminder for unmatched 作品集!
  const apiBase = `http://127.0.0.1:${port}`;
  const saveMasterRes = await fetch(`${apiBase}/api/resume/profile`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      personal_info: { name: '林星河', email: 'lin@example.com', phone: '13800138000', location: '上海', linkedin: null, website: null },
      summary: '专注 AI 产品落地',
      education: [{ school: '示例大学', degree: '硕士', major: '地理信息科学', start_date: '2023-09', end_date: '2026-06', gpa: null, relevant_coursework: [] }],
      experience: [],
      projects: [
        { name: 'AI 表单理解引擎', role: '产品负责人', start_date: '2025-01', end_date: '至今', description: ['负责 V2 整页理解'], technologies: [] },
        { name: '智能简历精修系统', role: '核心 PM', start_date: '2024-06', end_date: '2024-12', description: ['负责 JD 匹配与话术'], technologies: [] },
        { name: '校园招聘增长平台', role: '产品实习生', start_date: '2023-10', end_date: '2024-05', description: ['负责投递转化优化'], technologies: [] },
      ],
      skills: ['Python', '产品规划'],
      certifications: [],
      languages: [{ name: '中文', proficiency: '母语' }, { name: '英语', proficiency: '流利' }],
      awards: [],
      additional_sections: [],
    }),
  });
  assert.equal(saveMasterRes.status, 200, 'Failed to seed master resume');

  // Upload a >300 KiB PDF (>1 chunk) to Desktop Attachment Library
  const pdfBytes = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(310 * 1024, 'A')]);
  const uploadAttRes = await fetch(`${apiBase}/api/resume/attachments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind: 'resume',
      label: '附件简历',
      filename: '林星河_产品简历.pdf',
      data_b64: pdfBytes.toString('base64'),
    }),
  });
  assert.equal(uploadAttRes.status, 201, 'Failed to upload resume PDF to Attachment Library');

  await page('Page.navigate', { url: `${origin}/autofill-v2-advanced.html` });
  await wait(async () => (await ev(panel, 'document.querySelector("#status")?.textContent')) === '待识别' &&
    await ev(page, 'document.readyState === "complete"'), 'advanced page load');
  const rev3 = await ev(panel, 'revision');
  await click(panel, '#scan');
  await wait(() => ev(panel, `revision > ${rev3} && !scanning`), 'advanced V2 scan', 30000);

  // Verify v0.31.0 UPSTREAM scan pre-probing (remote-search, zero-class-name overlay, AND Moka inner-trigger virtualized dropdown via ReAct Agent!)
  const advPreScan = await ev(panel, `Object.fromEntries((lastResult?.fields || []).map(f => [f.label, (f.options || []).map(o => o.label)]))`);
  assert.ok(advPreScan['一级学科']?.includes('地理学'), `Remote-search dropdown was NOT pre-probed at scan time! Got: ${JSON.stringify(advPreScan['一级学科'])}`);
  assert.deepEqual(advPreScan['期望工作模式'], ['现场办公', '混合办公', '远程办公'], `Zero-class-name dropdown was NOT captured by Before/After DOM Diff! Got: ${JSON.stringify(advPreScan['期望工作模式'])}`);
  assert.deepEqual(advPreScan['语言等级'], ['基础', '流利', '母语'], `Moka inner-trigger virtualized dropdown was NOT discovered by ReAct Widget Agent! Got: ${JSON.stringify(advPreScan['语言等级'])}`);

  await click(panel, '#bridge-send');
  await wait(async () => !(await ev(panel, 'document.getElementById("fill-card")?.hidden')), 'advanced scan_ack', 15000);

  // Start real matching session & prepare real fill plan on FastAPI!
  const authHdr = { Authorization: `Bearer ${secret}` };
  const jobsRes = await fetch(`${apiBase}/api/integration/chrome/jobs`, { headers: authHdr });
  assert.equal(jobsRes.status, 200, 'Failed to list bridge jobs');
  const jobsList = await jobsRes.json();
  const advJob = jobsList.find(j => j.page.job_title === '高级 AI 产品经理');
  assert.ok(advJob, 'Advanced job not found in bridge');
  const jobDetailRes = await fetch(`${apiBase}/api/integration/chrome/jobs/${advJob.job_id}`, { headers: authHdr });
  const jobDetail = await jobDetailRes.json();
  const sessRes = await fetch(`${apiBase}/api/matching/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-ApplyMate-Workspace': '1' },
    body: JSON.stringify({ job_id: advJob.job_id, jd_only: false }),
  });
  assert.equal(sessRes.status, 201, 'Failed to create matching session');
  const sessReport = await sessRes.json();
  // Verify True AI-Native Matching Agent ran as PRIMARY engine (replacing V1 dead rules!)
  assert.equal(sessReport.engine, 'ai', `Expected True AI-Native Matching Agent (engine='ai'), got: ${sessReport.engine}`);
  const desktopMajorField = sessReport.fields.find(f => f.label === '一级学科');
  assert.ok(desktopMajorField, 'Desktop report missing 一级学科');
  assert.equal(desktopMajorField.status, 'matched', `Expected 一级学科 matched upstream at Desktop Match, got: ${desktopMajorField.status}`);
  assert.equal(desktopMajorField.suggestion, '地理学', `Expected Desktop Match to resolve 地理信息科学 -> 地理学 upstream, got: ${desktopMajorField.suggestion}`);
  const desktopLangLevel = sessReport.fields.find(f => f.label === '语言等级');
  assert.equal(desktopLangLevel?.suggestion, '流利', `Expected Desktop AI Agent to match 语言等级 -> 流利, got: ${desktopLangLevel?.suggestion}`);
  // An explicit user decision must win over the contradictory second model plan.
  const modeField = sessReport.fields.find(f => f.label === '期望工作模式');
  const answer = await fetch(apiBase + '/api/matching/sessions/' + sessReport.session_id + '/answers/' + modeField.field_key, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-ApplyMate-Workspace': '1' },
    body: JSON.stringify({value:'混合办公', save_for_future:false, sync_to_master:false}),
  });
  assert.equal(answer.status, 200, 'Failed to confirm work mode');
  const prepRes = await fetch(`${apiBase}/api/integration/chrome/jobs/${advJob.job_id}/fill`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHdr },
    body: JSON.stringify({ request_id: jobDetail.request_id, session_id: sessReport.session_id }),
  });
  assert.equal(prepRes.status, 200, 'Failed to prepare fill plan');

  // Click real One-Click Autofill button in side panel!
  await click(panel, '#fill-pull');
  await wait(async () => {
    const txt = await ev(panel, 'document.getElementById("fill-status")?.textContent || ""');
    return /已填写/.test(txt) && !(await ev(panel, 'document.getElementById("fill-pull")?.disabled'));
  }, 'advanced AI autofill complete', 35000);

  const advDom = await ev(page, `({
    name: document.getElementById('f-name')?.value,
    email: document.getElementById('f-email')?.value,
    gender: [...document.querySelectorAll('#gender-radios input')].map(n => n.checked),
    degree: document.querySelector('#dd-degree .ant-select-selection-item')?.textContent,
    city: document.querySelector('#dd-city .ant-select-selection-item')?.textContent,
    langs: [...document.querySelectorAll('#dd-lang .ant-select-selection-item')].map(n => n.getAttribute('data-val')),
    major: document.querySelector('#dd-major .selected')?.textContent,
    antd3Remote: document.querySelector('#dd-antd3-remote .ant-select-selection-selected-value')?.textContent,
    antd3Month: document.getElementById('antd3-month')?.value,
    phoneVerify: document.getElementById('f-phone-verify')?.value,
    rangeStart: document.getElementById('range-start')?.value,
    rangeEnd: document.getElementById('range-end')?.value,
    dateStart: document.getElementById('date-start')?.value,
    dateGrad: document.getElementById('date-grad')?.value,
    presentChecked: document.getElementById('chk-present')?.checked,
    obfSelect: document.querySelector('#dd-obf .x9a_val')?.textContent,
    obfCal: document.getElementById('obf-cal-inp')?.value,
    calPresentToday: document.getElementById('cal-present-today')?.value,
    calPresentPopup: document.getElementById('cal-present-popup')?.value,
    calEditableReject: document.getElementById('cal-editable-reject')?.value,
    mokaVirt: document.querySelector('#dd-moka-virt .moka_val')?.textContent,
    projectAdds: window.projectAdds,
    projNames: [...document.querySelectorAll('.proj-name')].map(n => n.value),
    projRoles: [...document.querySelectorAll('.proj-role')].map(n => n.value),
    resumeFile: document.getElementById('file-resume')?.files?.[0]
      ? { name: document.getElementById('file-resume').files[0].name, size: document.getElementById('file-resume').files[0].size }
      : null,
    fileChanged: window.fileChanged,
  })`);
  const advPanel = await ev(panel, `({
    status: document.getElementById('fill-status')?.textContent,
    report: document.getElementById('report')?.textContent,
    reminders: document.getElementById('file-reminders')?.textContent,
  })`);

  assert.equal(advDom.name, '林星河', 'Pre-filled name was not overwritten');
  assert.equal(advDom.email, 'lin@example.com', 'Pre-filled email was not overwritten');
  assert.deepEqual(advDom.gender, [false, true], 'Pre-filled radio was not overwritten');
  assert.equal(advDom.degree, '硕士研究生', 'Dropdown synonym overwrite failed');
  assert.equal(advDom.city, '上海市', 'Searchable geo-suffix dropdown overwrite failed');
  assert.deepEqual(advDom.langs.sort(), ['中文', '英语'].sort(), 'Multi-select stale chip overwrite failed');
  assert.equal(advDom.major, '地理学', 'AI live option matcher failed to map 地理信息科学 -> 地理学 in dialog popover');
  assert.equal(advDom.antd3Remote, '地理学', 'AntD v3 remote-search stem fallback + AI resolver failed');
  assert.equal(advDom.antd3Month, '2024-09', 'AntD v3 MonthPicker (<a> arrows & 九月 cell) failed');
  assert.equal(advDom.phoneVerify, '13800138000', 'Stage 4 AI post-fill verify failed to catch & repair missed phone field');
  assert.match(advPanel.report, /AI 巡检发现 1 处遗漏空项/);
  assert.equal(advDom.rangeStart, '2024-06', '2-panel RangePicker start date failed');
  assert.equal(advDom.rangeEnd, '2025-03', '2-panel RangePicker end date failed (already-open popup reuse)');
  assert.equal(advDom.dateStart, '2023-09', 'Readonly calendar popup navigation failed');
  assert.equal(advDom.dateGrad, '2025.06', 'Editable dot-separator date overwrite failed');
  assert.equal(advDom.presentChecked, true, '至今 checkbox was not checked');
  assert.equal(advDom.obfSelect, '混合办公', 'Zero-class-name obfuscated dropdown fill failed');
  assert.equal(advDom.obfCal, '2023-08', 'Stage 3.6 AI Calendar Planner on zero-table div CSS-grid calendar failed');
  const nowD = new Date();
  const expectedTodayYM = `${nowD.getFullYear()}-${String(nowD.getMonth() + 1).padStart(2, '0')}`;
  assert.equal(advDom.calPresentToday, '', 'Do not invent an end date for an ongoing role');
  assert.equal(advDom.calPresentPopup, '至今', 'In-popup 至今 footer button was not clicked');
  assert.equal(advDom.calEditableReject, '2023-07', 'Non-readonly calendar rejecting typed text failed to hand off cleanly to calendar clicking');
  assert.equal(advDom.mokaVirt, '流利', 'ReAct Widget Agent failed to open inner arrow & select virtualized Moka option 流利');
  assert.equal(advDom.projectAdds, 2, 'AI expand did not add 2 project rows');
  assert.deepEqual(advDom.projNames, ['AI 表单理解引擎', '智能简历精修系统', '校园招聘增长平台'], 'Not all 3 projects filled');
  assert.deepEqual(advDom.projRoles, ['产品负责人', '核心 PM', '产品实习生'], 'Not all 3 project roles filled');
  assert.deepEqual(advDom.resumeFile, { name: '林星河_产品简历.pdf', size: pdfBytes.length }, 'DataTransfer PDF injection failed');
  assert.equal(advDom.fileChanged.length, 1, 'File input change event did not fire');
  assert.match(advPanel.reminders, /已上传：林星河_产品简历\.pdf/);
  assert.match(advPanel.reminders, /需上传：作品集/);
  assert.match(advPanel.report, /自动添加经历 2 段/);

  // Verify Undo restores overwritten pre-filled values cleanly!
  await click(panel, '#fill-undo');
  await wait(async () => /已撤销/.test(await ev(panel, 'document.getElementById("fill-status")?.textContent') || ''), 'advanced undo');
  assert.equal(await ev(page, 'document.getElementById("f-name")?.value'), '旧姓名', 'Undo did not restore original pre-filled name');
  console.log('✓ 4/4 Advanced AI Autofill (overwrite + 1->3 multi-row expand + dropdowns/dates/至今 + >300KB chunked PDF upload + reminder + undo) verified');
  console.log('\nALL V2 E2E TESTS PASSED!');
} finally {
  try { await cdp('Browser.close'); } catch { browser.kill(); }
  await delay(400);
  backend.kill();
  mockLlm.close();
  webServer.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
}

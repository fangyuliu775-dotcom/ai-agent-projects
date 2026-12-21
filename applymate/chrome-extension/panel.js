'use strict';

const $ = (id) => document.getElementById(id);
const types = {
  text: '文本', email: '邮箱', tel: '电话', url: '网址', number: '数字', date: '日期',
  'datetime-local': '日期和时间', month: '月份', week: '周', time: '时间', search: '搜索', range: '范围滑块', color: '颜色选择',
  textarea: '多行文本', select: '下拉选择', radio: '单选', checkbox: '复选', file: '文件上传',
  combobox: '自定义下拉框', listbox: '自定义选项列表',
};
const sources = {
  label: '关联标签', parent_label: '外层标签', aria_label: '无障碍标签', aria_labelledby: '引用的无障碍标签',
  visual_label: '表单行标签', form_item_name: '网页表单项标识', upload_label: '上传区域标题', control_text: '控件文字', placeholder: '输入提示', group: '分组标题', adjacent_text: '相邻说明', unidentified: '没有找到标签',
};
let currentTabId;
let scanDocumentId;
let currentUrl;
let revision = 0;
let tabLookup = 0;
let lastResult = null;
let scanning = false;
let scanDetails='';
let moduleTitles=[];
let review;
let survey=null;
let pageMap=null;
function surveyResult(result) {
  if (pageMap && result) return {...result,page_map:pageMap};
  if (!survey || !result) return result;
  const fields=[...result.fields,...survey.snapshots];
  const required=fields.filter(f=>f.required).length;
  return {...result,fields,summary:{total:fields.length,required,optional:fields.length-required,
    unidentified:fields.filter(f=>!f.label).length},discovery:{modules:survey.modules,
    snapshots:survey.snapshots.map(f=>f.field_key),live:result.fields.length,partial:survey.partial}};
}
function showSurvey(list) {
  const filter=$('pending-only');
  const pending=survey?.modules.filter(m=>m.reason).length || 0;
  $('coverage').hidden=!survey;
  filter.hidden=!pending;
  if (pageMap) {
    const sections=pageMap.sections;
    const empty=sections.filter(s=>!s.instances.length).length;
    const count=pageMap.unassigned_field_keys.length;
    $('coverage').hidden=false;
    const candidates=sections.reduce((n,s)=>n+s.actions.filter(a=>a.kind==='add').length,0);
    $('coverage').textContent=`只读扫描 · ${sections.length} 个栏目 · ${candidates} 个添加候选 · ${empty} 个暂无可见字段 · ${count} 项未归栏`;
    return;
  }
  if (!survey) return;
  $('coverage').textContent=`${survey.modules.length} 个栏目 · ${pending} 个待处理 · 当前 ${lastResult.fields.length} 项 · 快照 ${survey.snapshots.length} 项。`+
    (survey.snapshots.length?'快照只用于查看和复制，发送与填写仅包括当前字段。':'');
  const apply=only=>{
    filter.setAttribute('aria-pressed',String(only));
    filter.textContent=only?'显示全部栏目':`只看待处理（${pending}）`;
    for(const block of list.children) block.hidden=only && !block.classList.contains('pending');
  };
  apply(false);
  filter.onclick=()=>apply(filter.getAttribute('aria-pressed')!=='true');
}
function moduleInfo(body,meta) {
  if(meta.reason) body.append(node('p',meta.reason,'reason'));
  const actions=node('div',null,'module-actions');
  const locate=node('button','定位栏目'),retry=node('button','重扫本栏');
  locate.onclick=async()=>{
    try {
      if ((await activeTab())?.id!==currentTabId || !locate.isConnected) return;
      const [r]=await chrome.scripting.executeScript({target:{tabId:currentTabId,documentIds:[scanDocumentId]},
        world:'ISOLATED',func:name=>globalThis.applyMateLocateSection?.(name),args:[meta.title]});
      locate.textContent=r.result?'已定位栏目':'请先手动展开';
    } catch {locate.textContent='请重新识别';}
  };
  retry.onclick=()=>scan(true,meta.title);
  actions.append(locate,retry);
  body.append(actions);
}

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function status(message, tone = 'idle') {
  $('status').textContent = message;
  $('status').dataset.tone = tone;
}

function feedback(message = '', tone = 'idle') {
  $('feedback').textContent = message;
  $('feedback').hidden = !message;
  $('feedback').dataset.tone = tone;
}

function validName(name) {
  const text = name?.trim();
  return text && !/^(无法识别|未识别|岗位未识别|公司未识别|未知|未知公司|未知岗位)$/.test(text) ? text : null;
}
function identityReady() {
  return !!(lastResult?.page.company && lastResult.page.job_title);
}
fetch('job-catalog.json').then(r => r.json()).then(catalog => {
  for (const key of ['companies','titles']) {
    $(key).replaceChildren(...catalog[key].map(([name, ...aliases]) => new Option([name,...aliases].join(' · '), name)));
  }
}).catch(() => { /* Manual input remains available offline. */ });
for (const id of ['company-name','job-name']) $(id).addEventListener('input', () => {
  if (!lastResult) return;
  const page = {...lastResult.page, company: validName($('company-name').value), job_title: validName($('job-name').value)};
  lastResult = {...lastResult,page};
  $('company').textContent = page.company || '无法识别';
  $('job').textContent = page.job_title || '无法识别';
  $('identity-hint').hidden = identityReady();
  $('manual').hidden = true;
  document.dispatchEvent(new Event('applymate-scan-changed'));
});

function showResult(result, emptyMessage = '打开招聘表单后开始识别。') {
  if (!result) { survey=null; review=null; pageMap=null; }
  lastResult = result;
  result=surveyResult(result);
  $('identity').hidden = !result;
  $('company-name').value = validName(result?.page.company) || '';
  $('job-name').value = validName(result?.page.job_title) || '';
  if (result) {
    result.page.company = validName(result.page.company);
    result.page.job_title = validName(result.page.job_title);
  }
  $('identity-hint').hidden = identityReady();
  document.dispatchEvent(new Event('applymate-scan-changed'));
  $('copy').disabled = !result;
  $('scan').textContent = result ? '重新识别' : '识别当前页面';
  $('manual').hidden = true;
  $('json').value = '';
  for (const [id, value] of [['site', result?.page.domain], ['title', result?.page.title], ['job', result?.page.job_title], ['company', result?.page.company]]) {
    $(id).textContent = value || (result ? '无法识别' : '等待识别');
  }
  for (const key of ['total', 'required', 'optional', 'unidentified']) $(key).textContent = result?.summary[key] ?? '—';
  $('warnings').hidden = !result?.warnings.length;
  $('warnings').replaceChildren(...(result?.warnings.map((message) => node('li', message)) || []));
  $('empty').textContent = result ? '当前页面没有可识别的表单字段。若表单尚未展开，请展开后重新识别。' : emptyMessage;
  $('empty').hidden = !!result?.fields.length || !!pageMap?.sections.length;
  showFields(result?.fields || []);
}

function showFields(fields, states) {
  const list = $('fields');
  list.replaceChildren();
  showSurvey(list);
  if (states) $('pending-only').hidden=true;
  const filter = $('review-only');
  const remaining = states ? fields.filter(f=>!['filled','same'].includes(states[f.field_key])).length : 0;
  filter.hidden = !states || !remaining;
  filter.setAttribute('aria-pressed','false');
  filter.textContent = `只看待核对（${remaining}）`;
  const mapped=!states && pageMap;
  const sections=new Map(mapped ? mapped.sections.map(s=>[s.section_id,s]) : []);
  const catalog=new Map(mapped ? mapped.field_catalog.map(f=>[f.field_id,f]) : []);
  const owners=new Map();
  for (const section of sections.values()) for (const instance of section.instances) {
    for (const key of instance.field_keys) owners.set(key,section.section_id);
  }
  const groups = new Map((mapped ? [...sections.keys()] : lastResult ? moduleTitles : []).map(name=>[name,[]]));
  for (const field of fields) {
    const title = mapped ? owners.get(field.field_key) || '未归栏字段' : field.group?.replace(/ [1-9]\d?$/, '') || '其他字段';
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title).push(field);
  }
  const done = f => ['filled','same'].includes(states?.[f.field_key]);
  for (const [title,members] of groups) {
    const block = node('section',null,'scan-group');
    const toggle=node('button',null,'module-toggle');
    toggle.type='button';
    const rows=new Set(members.map(f=>f.group?.match(/ (\d+)$/)?.[1]).filter(Boolean));
    const count=members.filter(done).length;
    const badge = states ? `待核对 ${members.length-count}` : members.length ?
      `${rows.size?rows.size+' 段 · ':''}${members.length} 项` : '暂无可见字段';
    const meta=!states && survey?.modules.find(m=>m.title===title);
    if (meta?.reason) block.classList.add('pending');
    const section=sections.get(title);
    const parent=sections.get(section?.parent_id);
    const manual = !states && review?.manual.filter(m=>{
      const key=m.group.replace(/ \d+$/,'');
      return section ? review.titles[key]===section.original_title : key===title;
    }) || [];
    const heading = section?.original_title || (Object.hasOwn(review?.titles || {},title) ? review.titles[title] : title);
    const hint = section?.state==='collapsed'?'已折叠':section?.state==='add_candidate'?'有添加候选':section?.section_type==='composite'?'复合栏目':'';
    if (parent) block.classList.add('subsection');
    toggle.append(node('strong',heading),node('span',(meta?`${badge} · ${meta.state}`:hint?`${badge} · ${hint}`:badge)+(manual.length?` · 另有 ${manual.length} 项需查看`:'')));
    const body=node('div',null,'module-body');
    const expand=open=>{
      body.hidden=!open;
      toggle.setAttribute('aria-expanded',String(open));
    };
    toggle.onclick=()=>expand(body.hidden);
    toggle.disabled=!members.length && !meta && !manual.length && !section;
    if(section) {
      const names={anchor:'导航锚点',tab:'标签页',disclosure:'折叠控件',heading:'栏目标题',region:'区域标签',siblings:'同级卡片',layout:'表单布局',container:'栏目容器'};
      const info=[parent && `所属栏目：${parent.original_title}`,`识别依据：${section.evidence.map(k=>names[k]).join('、')}`];
      if(section.confidence==='low') info.push('导航与正文名称不同，请核对');
      if(section.section_type==='other') info.push('保留官网原名，类别待确认');
      if(section.actions.length) info.push(`发现 ${section.actions.length} 个候选入口，未点击`);
      body.append(node('p',info.filter(Boolean).join(' · '),'map-info'));
    }
    if(meta) moduleInfo(body,meta);
    for (const item of manual) {
      const index=item.group.match(/ (\d+)$/)?.[1];
      body.append(node('p',`${index?'第 '+index+' 段 · ':''}${item.label} · ${item.reason}（仅查看）`,'reason'));
    }
    expand(false);
    let previous;
    for (const f of members) {
      const position=f.group?.match(/ (\d+)$/)?.[1];
      if (position && previous!==position) body.append(node('h4',`第 ${position} 段`));
      previous=position;
      const displayField=section ? {...f,group:[parent?.original_title,heading].filter(Boolean).join(' › ')+(position?` · 第 ${position} 段`:'')} : f;
      const card=fieldCard(displayField,'',states && (states[f.field_key] || 'manual'),catalog.get(f.field_key));
      body.append(card);
    }
    block.append(toggle,body);
    list.append(block);
  }
  filter.onclick = () => {
    const only=filter.getAttribute('aria-pressed')!=='true';
    filter.setAttribute('aria-pressed',String(only));
    filter.textContent=only?'显示全部字段':`只看待核对（${remaining}）`;
    for (const section of list.children) {
      for (const card of section.querySelectorAll('details')) card.hidden=only && !!card.querySelector('.tag.done');
      for (const h of section.querySelectorAll('h4')) {
        let card=h.nextElementSibling;
        while(card?.matches('details[hidden]')) card=card.nextElementSibling;
        h.hidden=!card?.matches('details');
      }
      section.hidden=only && !section.querySelector('details:not([hidden])');
      const toggle=section.querySelector('.module-toggle');
      if (!section.hidden && only!== (toggle.getAttribute('aria-expanded')==='true')) toggle.click();
    }
  };
}

function fieldCard(field, prefix, state, meta) {
  const components={rich_text:'富文本',cascader:'级联选择',multi_select:'多选下拉',search_select:'搜索选择',date_picker:'日期选择'};
  const pairs={date_range:'日期区间',phone:'组合电话',identity_document:'组合证件',gpa:'绩点与满分'};
  const pair=pairs[meta?.compound?.kind];
  const details = node('details');
  const header = node('summary');
  const name = node('span', prefix + (field.label || '未识别字段'), 'field-name');
  const tags = node('span', null, 'tags');
  const confidence = `${Math.round(field.confidence * 100)}%`;
  const typeName=field.type==='text' && /^(开始|结束|最早可入职)时间$/.test(field.label)?'日期':
    field.label==='获奖时间' && review?.titles['获奖经历']==='获奖信息'?'年份':types[field.type];
  if (pair) tags.append(node('span',pair,'tag'));
  tags.append(node('span', components[meta?.component] || typeName || '其他控件', 'tag'),
    node('span', field.required ? '必填' : '选填', field.required ? 'tag required' : 'tag'));
  if (field.semantic_label) {
    tags.append(node('span', `语义：${field.semantic_label}`, 'tag semantic'));
  }
  if (state) {
    const notes = {contest_unverified:'未确认竞赛名称，已跳过本行关联内容',conflict:'经历对应不明确 · 已跳过',preserved:'保留网页已有内容',stopped:'已停止 · 尚未执行',revealed:'新增字段 · 请重新识别',validation:'官网校验未通过',lost:'重新渲染后内容丢失',edited:'保留手动修改',required:'必填项未填写',confirm:'请在官网亲自确认',filled:'已填写', same:'内容一致',changed:'内容或控件已变化，已保留', failed:'网站未确认写入',no_option:'没有找到对应选项',ambiguous:'存在多个同名选项',unsupported:'格式或控件不支持',manual: field.type==='file'?'请手动上传':!field.label?'缺少字段名':'请核对 · 未自动填写'};
    tags.prepend(node('span',notes[state],['same','filled'].includes(state)?'tag done':'tag review'));
  }
  header.append(name, tags);
  const body = node('div', null, 'field-body');
  const properties = node('dl', null, 'field-info');
  for (const [label, value] of [['字段分组', field.group], ['标准语义', field.semantic_label ? `${field.semantic_label}（${Math.round((field.semantic_confidence || 0) * 100)}%）` : '待理解'], ['名称置信度', confidence], ['识别依据', sources[field.label_source]],
    ['输入提示', field.placeholder], ['字段名称属性', field.name], ['元素标识属性', field.id], ['识别编号', field.field_key],
    ...(meta && !field.options.length && ['combobox','listbox'].includes(field.type) ? [['可选项','尚未加载，未主动展开']] : []),
    ...(field.native_type ? [['网页控件类型', types[field.native_type]]] : []),
    ...(field.type === 'file' ? [['允许的类型', field.accept?.join('、') || '页面未限制']] : [])]) {
    const row = node('div');
    row.append(node('dt', label), node('dd', value || '未提供'));
    properties.append(row);
  }
  const locate = node('button','定位到网页');
  locate.type='button';
  locate.onclick=async()=>{
    const tabId=currentTabId, documentId=scanDocumentId;
    try {
      if ((await activeTab())?.id!==tabId || !locate.isConnected) return;
      const [{result}] = await chrome.scripting.executeScript({
        target:{tabId, documentIds:[documentId]}, world:'ISOLATED', args:[field.field_key],
        func:key=>{
          const target=globalThis.applyMateTargets?.(true)?.get(key);
          const el=target?.elements[0];
          if(!el?.getClientRects().length) return false;
          el.scrollIntoView({block:'center',inline:'nearest'});
          el.animate([{outline:'3px solid #7655dd',outlineOffset:'4px'},{outline:'3px solid transparent',outlineOffset:'8px'}],1800);
          return true;
        },
      });
      if (!result) throw Error();
      locate.textContent='已定位，再次查看';
    } catch { locate.textContent='未能定位，请重新识别'; }
  };
  const snapshot=field.field_key.startsWith('snapshot_');
  if(snapshot) tags.prepend(node('span','快照 · 当前不可定位','tag review'));
  locate.hidden=snapshot || state==='revealed';
  body.append(locate,properties);
  if (field.options.length) {
    const options = node('ul', null, 'field-options');
    options.append(...field.options.map(({ label }) => node('li', label)));
    body.append(node('div', `可选项（${field.options.length}）`, 'option-title'), options);
  }
  details.append(header, body);
  return details;
}

function domainOf(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function clearResult() {
  globalThis.applyMateClear?.();
  revision++;
  scanning = false;
  $('scan-resume').disabled = $('scan-only').disabled = $('scan').disabled = false;
  $('fields').removeAttribute('aria-busy');
  showResult(null);
  status('等待识别');
  feedback();
}

async function syncTab(invalidate = false) {
  if (invalidate) clearResult();
  const lookup = ++tabLookup;
  try {
    const tab = await activeTab();
    if (lookup !== tabLookup) return;
    if (currentTabId !== tab?.id || currentUrl !== tab?.url) clearResult();
    currentTabId = tab?.id;
    currentUrl = tab?.url;
    $('domain').textContent = domainOf(currentUrl) || '当前标签页';
  } catch {
    if (lookup === tabLookup) {
      clearResult();
      status('读取失败', 'error');
      feedback('无法读取当前标签页，请重新打开扩展。', 'error');
    }
  }
}

async function scan(expand = true, only = null) {
  if (scanning || operation.busy()) return;
  let task, report;
  const prior=only && lastResult?.page;
  scanDetails='';
  scanning = true;
  const run = ++revision;
  $('scan-resume').disabled = $('scan-only').disabled = $('scan').disabled = true;
  $('fields').setAttribute('aria-busy', 'true');
  showResult(null, '正在识别页面表单…');
  status('识别中');
  feedback();
  try {
    const tab = await activeTab();
    if (run !== revision) return;
    currentTabId = tab?.id;
    currentUrl = tab?.url;
    $('domain').textContent = domainOf(currentUrl) || '当前标签页';
    if (!Number.isInteger(currentTabId)) {
      status('无法识别', 'error');
      feedback('请先打开一个招聘网页。', 'error');
      showResult(null);
      return;
    }
    if (currentUrl && (!/^https?:\/\//i.test(currentUrl) || /^(?:chromewebstore\.google\.com|chrome\.google\.com)$/i.test(domainOf(currentUrl)))) {
      status('无法识别', 'error');
      feedback('此页面不允许扩展识别。请打开普通的招聘网页。', 'error');
      showResult(null);
      return;
    }
    let [{ result, documentId } = {}] = await chrome.scripting.executeScript({ target: { tabId: currentTabId }, files: ['structure.js','rows.js','page-map.js','component-knowledge.js','page-understanding.js','scan.js'], world: 'ISOLATED' });
    if (run!==revision) return;
    const target={tabId:tab.id,documentIds:[documentId]};
    if (expand===true && documentId) {
      task=await operation.start(target,'正在发现招聘栏目…');
      await chrome.scripting.executeScript({target,files:['sections.js','entrances.js','discovery.js'],world:'ISOLATED'});
      [{result:report}]=await chrome.scripting.executeScript({target,world:'ISOLATED',
        func:(url,name)=>location.href===url ? globalThis.applyMateDiscover(name):null,args:[tab.url,only]});
      if(run!==revision)return;
      if(report?.stopped || task.cancelled){
        status('已停止'); feedback('已停止探索，已展开或新增的栏位保留在网页中。请重新识别。');return;
      }
      result=report.result;
      if(prior && prior.url===result.page.url) result.page=prior;
      scanDetails=`${report.initial} → ${result.fields.length+report.snapshots.length} 个字段`+
        (report.created.length?` · 已建空栏：${report.created.join('、')}`:'');
    } else if (expand==='resume' && documentId) {
      const initial=result.summary.total;
      task=await operation.start(target,'正在检查折叠区域…');
      // Resume-driven exploration must use the same structural entrance detector
      // as the regular discovery pass. Otherwise icon-only "+" controls and
      // pointer-styled adders are invisible to the legacy section pass.
      await chrome.scripting.executeScript({target,files:['entrances.js','sections.js'],world:'ISOLATED'});
      let counts={},outcome;
      for(let attempt=0;attempt<11;attempt++){
        const active=await activeTab();
        if(run!==revision)return;
        if(active?.id!==tab.id || active.url!==tab.url)return syncTab(true);
        [{result:outcome}]=await chrome.scripting.executeScript({target,world:'ISOLATED',
          func:(counts,url)=>location.href===url ? globalThis.applyMateExplore(counts):null,args:[counts,tab.url]});
        if(!outcome?.need)break;
        counts=await globalThis.requestSectionCounts(outcome.need);
        if(!counts){outcome={warnings:['无法获取主简历段数，请检查桌面连接或手动展开。'],additions:{}};break;}
      }
      if (run!==revision)return;
      if(!outcome || outcome.need)throw Error();
      const [updated]=await chrome.scripting.executeScript({target,files:['scan.js'],world:'ISOLATED'});
      result=updated.result;
      result.warnings.push(...outcome.warnings);
      const created=Object.entries(outcome.additions).map(([label,n])=>`${label} +${n}`).join('、');
      scanDetails=`${initial} → ${result.summary.total} 个字段${created?' · '+created:' · 未新增栏位'}`;
      if(outcome.stopped || task.cancelled) {
        if(run!==revision)return;
        status('已停止');feedback('已停止探索，已展开或新增的栏位保留在网页中。请重新识别。');return;
      }
    }
    const latest = await activeTab();
    if (run !== revision) return;
    if (latest?.id !== tab.id || latest.url !== tab.url) {
      await syncTab(true);
      return;
    }
    if (!result?.summary) throw Error('missing_result');
    $('domain').textContent = result.page.domain;
    scanDocumentId = documentId;
    const [info]=await chrome.scripting.executeScript({target,world:'ISOLATED',args:[expand===false],func:readOnly=>({
      titles:globalThis.applyMateModuleTitles || [],review:globalThis.applyMateReview,
      map:readOnly ? globalThis.applyMateReadMap() : null,
    })});
    if (run!==revision) return;
    survey=report;
    review=info.result?.review;
    if (expand===false && !info.result?.map) throw Error('missing_map');
    pageMap=info.result?.map;
    moduleTitles=report ? report.modules.map(m=>m.title) : info.result?.titles || [];
    showResult(result);
    if (scanDetails) feedback(scanDetails,'success');
    if(report?.partial) status('部分识别完成','warning');
    else status(result.fields.length || report?.snapshots.length ? '识别完成' : pageMap?.sections.length ? '已识别栏目' : '未发现字段', 'success');
  } catch (error) {
    if (run !== revision) return;
    showResult(null);
    status('识别失败', 'error');
    const denied = /cannot access|permission|not allowed|cannot be scripted/i.test(String(error));
    feedback(denied || !currentUrl ? '当前页面尚未授权或不允许扩展访问。请在普通网页上点击工具栏中的 ApplyMate 图标，再试一次。' :
      '未能完成识别。请确认页面已加载，或刷新网页后重试。', 'error');
  } finally {
    operation.end(task);
    if (run === revision) {
      scanning = false;
      $('scan-resume').disabled = $('scan-only').disabled = $('scan').disabled = false;
      $('fields').removeAttribute('aria-busy');
    }
  }
}

$('scan').addEventListener('click', () => scan());
$('scan-resume').addEventListener('click', () => scan('resume'));
$('scan-only').addEventListener('click', () => scan(false));
$('copy').addEventListener('click', async () => {
  if (!lastResult) return;
  const result = lastResult;
  const json = JSON.stringify(surveyResult(result), null, 2);
  try {
    await navigator.clipboard.writeText(json);
    if (lastResult === result) feedback('已复制识别结果。', 'success');
  } catch {
    if (lastResult !== result) return;
    $('json').value = json;
    $('manual').hidden = false;
    $('json').focus();
    $('json').select();
    feedback('浏览器未允许自动复制。请使用系统快捷键复制选中的内容。', 'error');
  }
});
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== chrome.runtime.id || sender.tab || message?.type !== 'refresh-active-tab') return;
  activeTab().then((tab) => { if (tab?.windowId === message.windowId) syncTab(); }).catch(() => {});
});
chrome.tabs.onActivated.addListener(() => syncTab(true));
chrome.tabs.onUpdated.addListener((tabId, changes) => {
  if (tabId === currentTabId && (changes.url || changes.status === 'loading')) syncTab(true);
});
syncTab();

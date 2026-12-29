'use strict';

const $ = (id) => document.getElementById(id);
const types = {
  text: '文本', email: '邮箱', tel: '电话', url: '网址', number: '数字', date: '日期',
  'datetime-local': '日期时间', month: '月份', week: '周', time: '时间', search: '搜索', range: '滑块', color: '颜色',
  textarea: '多行文本', select: '下拉', radio: '单选', checkbox: '多选', file: '文件',
  combobox: '下拉', listbox: '列表',
};
let currentTabId;
let scanDocumentId;
let currentUrl;
let revision = 0;
let tabLookup = 0;
let lastResult = null;
let scanning = false;
let scanDetails = '';
let pageMap = null;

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
  for (const key of ['companies', 'titles']) {
    $(key).replaceChildren(...catalog[key].map(([name, ...aliases]) => new Option([name, ...aliases].join(' · '), name)));
  }
}).catch(() => { /* Manual input remains available offline. */ });

for (const id of ['company-name', 'job-name']) $(id).addEventListener('input', () => {
  if (!lastResult) return;
  const page = { ...lastResult.page, company: validName($('company-name').value), job_title: validName($('job-name').value) };
  lastResult = { ...lastResult, page };
  document.dispatchEvent(new Event('applymate-scan-changed'));
});

function scanForDesktop() {
  const local = new Set(pageMap?.field_catalog.filter(f => f.review_only).map(f => f.field_id));
  for (const f of lastResult.fields) if (globalThis.applyMatePolicy?.field(f) || f.options?.some(o=>globalThis.applyMatePolicy?.sensitive(o.label))) local.add(f.field_key)
  if (!local.size) return lastResult;
  const fields = lastResult.fields.filter(f => !local.has(f.field_key));
  const required = fields.filter(f => f.required).length;
  return {
    ...lastResult,
    fields,
    summary: {
      total: fields.length,
      required,
      optional: fields.length - required,
      unidentified: fields.filter(f => !f.label).length,
    },
  };
}

function showResult(result, meta = {}) {
  if (!result) pageMap = null;
  lastResult = result;
  $('identity').hidden = !result;
  $('scan-metrics').hidden = !result;
  $('company-name').value = validName(result?.page.company) || '';
  $('job-name').value = validName(result?.page.job_title) || '';
  if (result) {
    result.page.company = validName(result.page.company);
    result.page.job_title = validName(result.page.job_title);
    $('total').textContent = String(result.summary.total);
    $('required').textContent = String(result.summary.required);
    const expanded = Number(meta.expandedCount || 0);
    $('expanded-wrap').hidden = !expanded;
    if (expanded) $('expanded').textContent = String(expanded);
  }
  document.dispatchEvent(new Event('applymate-scan-changed'));
  $('warnings').hidden = !result?.warnings.length;
  $('warnings').replaceChildren(...(result?.warnings.map((message) => node('li', message)) || []));
  showFields(result?.fields || []);
}

function fieldCard(field, state, meta) {
  const components = { rich_text: '富文本', cascader: '级联', multi_select: '多选下拉', date_picker: '日期' };
  const details = node('details', null, 'field-item');
  const header = node('summary');
  const name = node('span', field.label || '未命名字段', 'field-name');
  const tags = node('span', null, 'tags');
  const choices = meta?.option_status ? meta.options : field.options.map(o => o.label);

  if (state) {
    const notes = {
      filled: '已填', same: '一致', uploaded: '已上传', preserved: '保留原值', edited: '已手改', required: '必填未填',
      mismatch: '值不符', partial: '仅部分匹配', lost: '未保留', confirm: '需确认', failed: '未写入', validation: '校验未过', no_option: '无匹配项',
      range_incomplete: '缺少起止日期', range_order: '日期顺序异常', range_day: '缺具体日',
      range_present: '需确认结束日期', range_unverified: '区间未核实',
      ambiguous: '重名项', unsupported: '不支持', manual: field.type === 'file' ? '需上传' : '待核对',
      revealed: '新增项', changed: '已变化', conflict: '经历冲突', stopped: '已停止',
    };
    tags.append(node('span', notes[state] || '待核对', ['same', 'filled', 'uploaded'].includes(state) ? 'tag done' : 'tag review'));
  }
  if (field.required) tags.append(node('span', '必填', 'tag required'));
  tags.append(node('span', components[meta?.component] || types[field.type] || '其他', 'tag'));
  if (choices.length) tags.append(node('span', `${choices.length} 选项`, 'tag'));
  header.append(name, tags);

  const body = node('div', null, 'field-body');
  const top = node('div', null, 'field-body-head');
  const infoText = [
    field.semantic_label && !['待补充资料', '待理解', '其他'].includes(field.semantic_label) ? field.semantic_label : null,
    meta?.format_hint || null,
    meta?.option_status || null,
    field.type === 'file' && field.accept?.length ? field.accept.join(' / ') : null,
  ].filter(Boolean).join(' · ');
  top.append(node('span', infoText, 'field-meta-tag'));

  if (state !== 'revealed') {
    const locate = node('button', '定位', 'locate-btn');
    locate.type = 'button';
    locate.onclick = async () => {
      const tabId = currentTabId, documentId = scanDocumentId;
      try {
        if ((await activeTab())?.id !== tabId || !locate.isConnected) return;
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId, documentIds: [documentId] },
          world: 'ISOLATED',
          args: [field.field_key],
          func: key => {
            const target = globalThis.applyMateTargets?.(true)?.get(key);
            const raw = target?.visualElements?.[0] || target?.elements[0];
            const el = raw?.getClientRects().length
              ? raw
              : raw?.closest('label') ||
                (raw?.id && raw.getRootNode().querySelector(`label[for="${CSS.escape(raw.id)}"]`)) ||
                (globalThis.applyMateAdapters?.choiceWrapperSelector && raw?.closest(globalThis.applyMateAdapters.choiceWrapperSelector)) ||
                raw;
            if (!el?.getClientRects().length) return false;
            el.scrollIntoView({ block: 'center', inline: 'nearest' });
            el.animate([{ outline: '3px solid #4f46e5', outlineOffset: '3px' }, { outline: '3px solid transparent', outlineOffset: '7px' }], 1600);
            return true;
          },
        });
        locate.textContent = result ? '已定位' : '失效';
      } catch {
        locate.textContent = '失效';
      }
    };
    top.append(locate);
  }
  body.append(top);

  if (choices.length) {
    const ul = node('ul', null, 'field-options');
    ul.append(...choices.slice(0, 60).map(lbl => node('li', lbl)));
    if (choices.length > 60) ul.append(node('li', `+${choices.length - 60} 项`));
    body.append(ul);
  }
  details.append(header, body);
  return details;
}

function showFields(fields, states) {
  const card = $('fields-card');
  const list = $('fields');
  list.replaceChildren();
  const hasAny = fields.length > 0 || (pageMap?.sections?.length || 0) > 0;
  card.hidden = !hasAny;
  if (!hasAny) return;

  const filter = $('review-only');
  const remaining = states ? fields.filter(f => !['filled', 'same'].includes(states[f.field_key])).length : 0;
  filter.hidden = !states || !remaining;
  filter.setAttribute('aria-pressed', 'false');
  filter.textContent = `只看待核对（${remaining}）`;

  const mapped = pageMap;
  const sections = new Map(mapped ? mapped.sections.map(s => [s.section_id, s]) : []);
  const catalog = new Map(mapped ? mapped.field_catalog.map(f => [f.field_id, f]) : []);
  const owners = new Map();
  for (const section of sections.values()) {
    for (const instance of section.instances) {
      for (const key of instance.field_keys) owners.set(key, section.section_id);
    }
  }
  const groups = new Map([...sections.keys()].map(id => [id, []]));
  for (const field of fields) {
    const sid = owners.get(field.field_key) || field.group || '其他字段';
    if (!groups.has(sid)) groups.set(sid, []);
    groups.get(sid).push(field);
  }

  let visibleSections = 0;
  const done = f => ['filled', 'same'].includes(states?.[f.field_key]);
  for (const [sid, members] of groups) {
    const section = sections.get(sid);
    if (!members.length && !section) continue;
    visibleSections++;
    const block = node('section', null, 'scan-group');
    const toggle = node('button', null, 'module-toggle');
    toggle.type = 'button';
    const rows = new Set(members.map(f => f.group?.match(/ (\d+)$/)?.[1]).filter(Boolean));
    const count = members.filter(done).length;
    const badge = states
      ? `待核对 ${members.length - count}`
      : members.length
        ? `${rows.size > 1 ? rows.size + ' 段 · ' : ''}${members.length} 项`
        : '空栏';
    const heading = section?.original_title || sid;
    toggle.append(node('strong', heading), node('span', badge));

    const body = node('div', null, 'module-body');
    const expand = open => {
      body.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
    };
    toggle.onclick = () => expand(body.hidden);
    toggle.disabled = !members.length;
    expand(false);

    let previous;
    for (const f of members) {
      const position = f.group?.match(/ (\d+)$/)?.[1];
      if (position && previous !== position) body.append(node('h4', `第 ${position} 段`));
      previous = position;
      body.append(fieldCard(f, states && (states[f.field_key] || 'manual'), catalog.get(f.field_key)));
    }
    block.append(toggle, body);
    list.append(block);
  }

  $('section-count').textContent = `${visibleSections} 栏目`;
  filter.onclick = () => {
    const only = filter.getAttribute('aria-pressed') !== 'true';
    filter.setAttribute('aria-pressed', String(only));
    filter.textContent = only ? '显示全部' : `只看待核对（${remaining}）`;
    for (const section of list.children) {
      for (const cardEl of section.querySelectorAll('details')) cardEl.hidden = only && !!cardEl.querySelector('.tag.done');
      section.hidden = only && !section.querySelector('details:not([hidden])');
      const toggle = section.querySelector('.module-toggle');
      if (!section.hidden && only !== (toggle.getAttribute('aria-expanded') === 'true')) toggle.click();
    }
  };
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
  if (typeof v2Engine !== 'undefined') v2Engine.clear();
  revision++;
  scanning = false;
  if ($('scan')) $('scan').disabled = false;
  showResult(null);
  status('待识别');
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
      feedback('无法读取当前标签页。', 'error');
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== chrome.runtime.id || sender.tab || message?.type !== 'refresh-active-tab') return;
  activeTab().then((tab) => { if (tab?.windowId === message.windowId) syncTab(); }).catch(() => {});
});
chrome.tabs.onActivated.addListener(() => syncTab(true));
chrome.tabs.onUpdated.addListener((tabId, changes) => {
  if (tabId === currentTabId && (changes.url || changes.status === 'loading')) syncTab(true);
});
document.addEventListener('DOMContentLoaded', () => syncTab(), { once: true });

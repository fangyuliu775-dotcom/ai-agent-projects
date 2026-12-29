import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const defaultChrome = {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  linux: 'google-chrome',
  win32: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
}[process.platform];
const extension = fileURLToPath(new URL('../', import.meta.url));
const profile = await mkdtemp(join(tmpdir(), 'applymate-chrome-'));
const fixtures = new Map(await Promise.all(['choices-and-dropdowns.html','kuaishou-real.html','dropdowns.html','component-probes.html','smart-scan.html','field-catalog.html','section-map.html', 'generic-fields.html', 'section-tree.html', 'action-signals.html', 'tencent-campus.html', 'first-scan.html','discovery.html', 'competitions.html', 'campus.html', 'dynamic.html', 'form.html', 'empty.html', 'wrapped-form.html'].map(async (name) => [
  `/${name}`, await readFile(new URL(name, import.meta.url)),
])));
const server = createServer((req, res) => {
  const file = fixtures.get(new URL(req.url, 'http://localhost').pathname);
  res.writeHead(file ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(file);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const form = `${origin}/form.html?session=PRIVATE_URL_TOKEN#PRIVATE_FRAGMENT`;
const browser = spawn(process.env.CHROME_PATH || defaultChrome, [
  `--user-data-dir=${profile}`, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
  ...(process.env.APPLYMATE_BRIDGE_DIAGNOSTICS ? ['--enable-logging=stderr', '--v=1'] : []),
  '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-backgrounding-occluded-windows', form,
], { stdio: ['ignore', 'ignore', process.env.APPLYMATE_BRIDGE_DIAGNOSTICS ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
browser.stderr?.on('data', chunk => {
  for (const line of String(chunk).split('\n')) if (/native.messaging|applymate-bridge|Traceback|standard.*pipe/i.test(line)) console.error(line);
});
const pending = new Map();
let seq = 0;
let buffer = '';
let bridge;
const exit = Promise.race([once(browser, 'exit'), once(browser, 'error')]).catch((error) => [null, error.message]);
exit.then((info) => { for (const receive of pending.values()) receive({ error: { message: `Chrome exited (${info.join(' ')})` } }); });
browser.stdio[3].on('error', () => {});
browser.stdio[4].setEncoding('utf8').on('data', (data) => {
  buffer += data;
  for (let index; (index = buffer.indexOf('\0')) !== -1;) {
    const message = JSON.parse(buffer.slice(0, index));
    buffer = buffer.slice(index + 1);
    pending.get(message.id)?.(message);
  }
});

function cdp(method, params, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(Error(`CDP timeout: ${method}`)); }, 6000);
    pending.set(id, (message) => {
      pending.delete(id);
      clearTimeout(timer);
      if (message.error) reject(Error(`${method}: ${message.error.message}`));
      else resolve(message.result);
    });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}

async function wait(check, description, timeout=8000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await delay(100);
  } while (Date.now() < deadline);
  throw Error(`未观察到：${description}`);
}

async function target(filter) {
  const { targetInfos } = await cdp('Target.getTargets', { filter: [{}] });
  return targetInfos.find(filter);
}

async function session(targetId) {
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
  return (method, params) => cdp(method, params, sessionId);
}

async function evaluate(client, expression) {
  const { result, exceptionDetails } = await client('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw Error(result.description || exceptionDetails.text);
  return result.value;
}

async function click(client, selector) {
  const { x, y } = await evaluate(client, `(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    element.scrollIntoView({ block: 'center' });
    const rect = element.getBoundingClientRect();
    return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
  })()`);
  await client('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await client('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

function pass(message) { console.log(`通过：${message}`); }

async function run() {
  const version = await cdp('Browser.getVersion');
  console.log(version.product);
  const { id } = await cdp('Extensions.loadUnpacked', { path: extension });
  assert.ok(id);
  if (process.argv.includes('--bridge')) {
    const { prepareBridge } = await import('./bridge-flow.mjs');
    bridge = await prepareBridge(id, profile);
  }
  const pageTarget = await wait(() => target((t) => t.type === 'page' && t.url === form), '本地招聘表单已打开');
  const tabTarget = await wait(() => target((t) => t.type === 'tab' && t.url === form), '浏览器标签页目标');
  const page = await session(pageTarget.targetId);
  await evaluate(page, 'document.readyState');
  await page('Page.bringToFront');
  pass('临时 Chrome 用户目录中安装 Manifest V3 扩展并打开本地测试页');

  // This Chrome command invokes the toolbar action (including its activeTab grant).
  const workerTarget = await wait(() => target((t) => t.type === 'service_worker' && t.url.includes(id)), '扩展服务进程');
  const worker = await session(workerTarget.targetId);
  await wait(() => evaluate(worker, 'globalThis.chrome?.action?.onClicked.hasListeners()'), '已注册扩展图标的点击事件');
  await cdp('Extensions.triggerAction', { id, targetId: tabTarget.targetId });
  const panelUrl = `chrome-extension://${id}/panel.html`;
  const panelTarget = await wait(() => target((t) => t.url === panelUrl), '工具栏操作打开原生 ApplyMate 侧边栏');
  const panel = await session(panelTarget.targetId);
  const text = (selector) => evaluate(panel, `document.querySelector(${JSON.stringify(selector)})?.textContent`);
  await wait(async () => await text('#domain') === '127.0.0.1', '侧边栏显示活动网站');
  assert.equal(await text('#status'), '等待识别');
  assert.equal(await evaluate(panel, 'document.querySelectorAll("#fields details").length'), 0);
  pass('点击扩展动作打开真实 Chrome 侧边栏，等待用户识别，不自动扫描');

  const harness={navigate:path=>page('Page.navigate',{url:origin+path}), web:expr=>evaluate(page,expr),
    ui:expr=>evaluate(panel,expr), press:selector=>click(panel,selector), text, wait, pass};
  if (process.argv.includes('--snapshot-only') || process.argv.includes('--smart-only') || !process.argv.some(s=>s.endsWith('-only'))) {
    const {verifySnapshots}=await import('./snapshot-flow.mjs')
    await verifySnapshots(harness)
    if (process.argv.includes('--snapshot-only')) return
  }
  const {verifyMenus}=await import('./dropdowns.mjs')
  if (process.argv.includes('--menus-only')) return verifyMenus(harness)
  if (process.argv.includes('--smart-only')) {
    await verifyMenus(harness)
    const { verifySmartScan } = await import('./discovery-flow.mjs');
    return verifySmartScan(harness);
  }
  if (!process.argv.includes('--fields-only')) {
    const { verifySectionMap } = await import('./section-map-flow.mjs');
    await verifySectionMap(harness);
  }
  if (process.argv.includes('--map-only')) return;
  const { verifyFieldCatalog } = await import('./field-catalog-flow.mjs');
  const { verifyComponentProbes } = await import('./component-probes.mjs');
  await verifyComponentProbes(harness);
  await verifyFieldCatalog(harness);
  if (process.argv.includes('--fields-only')) return;
  await page('Page.navigate',{url:form});
  await wait(async()=>await text('#status')==='等待识别' && await evaluate(page,'document.readyState==="complete" && !!document.querySelector("#resume")'),'返回初始表单');
  const testFile = join(profile, 'PRIVATE_RESUME_69.pdf');
  await writeFile(testFile, 'PRIVATE_FILE_CONTENT_69');
  const { root } = await page('DOM.getDocument');
  const { nodeId } = await page('DOM.querySelector', { nodeId: root.nodeId, selector: '#resume' });
  await page('DOM.setFileInputFiles', { nodeId, files: [testFile] });
  await click(panel, '#scan');
  await wait(async () => await text('#status') === '识别完成', '侧边栏完成识别');
  assert.equal(await text('#job'), '前端开发工程师');
  assert.equal(await text('#company'), '青屿科技');
  assert.equal(await evaluate(panel, 'document.querySelectorAll("#fields details").length'), 16);
  assert.equal(await text('#total'), '16');
  assert.equal(await text('#required'), '5');
  assert.equal(await text('#optional'), '11');
  assert.equal(await text('#unidentified'), '1');
  assert.match(await text('#warnings'), /跨域或受沙箱.*?无法识别/);
  assert.match(await text('#warnings'), /富文本或非标准控件/);
  await click(panel, '#fields .scan-group:has(details) .module-toggle');
  await click(panel, '#fields details summary');
  assert.equal(await evaluate(panel, 'document.querySelector("#fields details").open'), true);
  assert.match(await text('#fields details[open]'), /识别依据关联标签/);
  pass('点击识别，中文字段和统计正确；可展开查看来源、分组及识别详情');

  async function readResult() {
    const payload = await evaluate(panel, 'JSON.stringify({...lastResult,page_map:pageMap})');
    assert.doesNotMatch(payload, /PRIVATE|private-example|01012345678|"(?:checked|selected|value|files|path)":/i);
    return JSON.parse(payload);
  }
  const {page_map: map, ...result} = await readResult();
  assert.equal(map.mode,'smart');
  assert.deepEqual(result,await evaluate(panel,'lastResult'));
  pass('智能扫描栏目地图留在侧栏，原始扫描不含填写值');
  if (bridge) await bridge.verify({ text, typeText:text=>page('Input.insertText',{text}), web: expr => evaluate(page,expr), panelEval: expr => evaluate(panel,expr), clickPanel: async (selector) => {await page('Page.bringToFront');await wait(()=>evaluate(page,`document.visibilityState==='visible'`),'网页位于前台');await click(panel, selector)}, result });
  const field = (name) => result.fields.find((item) => item.name === name);
  const options = (name) => field(name).options.map((item) => item.label);
  assert.equal(result.page.url, `${origin}/form.html`);
  assert.equal(result.page.domain, '127.0.0.1');
  assert.equal(field('applicant').label_source, 'label');
  assert.equal(field('applicant').placeholder, '输入姓名');
  assert.equal(field('applicant').group, '基本信息');
  assert.equal(field('applicant').id, 'applicant');
  assert.equal(field('applicant').type, 'text');
  assert.equal(field('email').type, 'email');
  assert.equal(field('email').label_source, 'parent_label');
  assert.equal(field('phone').type, 'tel');
  assert.equal(field('phone').label_source, 'aria_label');
  assert.equal(field('website').label_source, 'placeholder');
  assert.equal(field('graduation_date').type, 'date');
  assert.equal(field('city').type, 'select');
  assert.deepEqual(options('city'), ['北京', '上海']);
  assert.equal(field('working_mode').label, '可工作方式');
  assert.equal(field('working_mode').type, 'radio');
  assert.equal(field('working_mode').required, true);
  assert.deepEqual(options('working_mode'), ['到岗办公', '远程办公']);
  assert.equal(field('tech[]').label, '掌握的技术');
  assert.equal(field('tech[]').type, 'checkbox');
  assert.deepEqual(options('tech[]'), ['JavaScript', 'Python']);
  assert.equal(field('consent').label, '同意接收职位更新');
  assert.equal(field('intro').type, 'textarea');
  assert.equal(field('intro').label_source, 'aria_labelledby');
  assert.equal(field('internship_weeks').label_source, 'adjacent_text');
  assert.equal(field('unmarked').label, null);
  assert.equal(field('unmarked').confidence, 0);
  assert.equal(field('resume').type, 'file');
  assert.deepEqual(field('resume').accept, ['.pdf', '.docx', 'application/pdf']);
  const combobox = result.fields.find((item) => item.type === 'combobox');
  assert.equal(combobox.label, '意向部门');
  assert.deepEqual(combobox.options, [{ label: '研发' }, { label: '设计' }]);
  for (const name of ['internal_hidden', 'css_hidden', 'aria_hidden', 'css_clipped', 'disabled_group', 'disabled', 'readonly',
    'pwd', 'internal_code', 'coded', 'digits', 'cardExpiry', 'amount', 'digits_extra', 'opaque_embedded', 'extra']) assert.equal(field(name), undefined, name);
  assert.deepEqual(result.summary, { total: 16, required: 5, optional: 11, unidentified: 1 });
  const anchors = result.fields.flatMap((item) => [item.locator, ...item.options.map((option) => option.locator).filter(Boolean)]);
  assert.equal(await evaluate(page, `${JSON.stringify(anchors)}.every(({steps}) => {
    let scope = document;
    for (const {kind, selector} of steps) {
      const found = scope?.querySelector(selector);
      if (!found) return false;
      scope = kind === 'frame' ? found.contentDocument : kind === 'shadow' ? found.shadowRoot : found;
    }
    return !!scope;
  })`), true);
  assert.equal(field('embedded').locator.steps[0].kind, 'frame');
  assert.equal(field('shadow_phone').locator.steps[0].kind, 'shadow');
  pass('原生及自定义控件、分组、标签优先级、敏感字段排除、同源 iframe、开放 Shadow DOM 和当前页定位');

  await evaluate(page, 'document.querySelector("details summary").click(); document.querySelector("#department").click()');
  assert.equal(await text('#total'), '16');
  assert.equal(await text('#scan'), '智能识别栏目和字段');
  await click(panel, '#scan');
  await wait(async () => await text('#total') === '17', '重新识别后新增一个字段');
  const updated = await readResult();
  assert.equal(updated.fields.find((item) => item.name === 'extra').label, '补充说明');
  assert.equal(updated.fields.filter((item) => item.type === 'listbox').length, 0);
  assert.deepEqual(updated.summary, { total: 17, required: 6, optional: 11, unidentified: 1 });
  pass('展开条件表单时保持旧结果；重新识别后出现补充字段，自定义下拉不重复');

  await page('Page.navigate', { url: `${origin}/empty.html` });
  await wait(async () => await text('#status') === '等待识别', '导航清空上一页结果');
  assert.equal(await evaluate(panel, 'lastResult === null && pageMap === null'), true);
  await click(panel, '#scan');
  await wait(async () => await text('#status') === '未发现字段', '出现空状态');
  assert.equal(await text('#total'), '0');
  assert.equal(await text('#job'), '无法识别');
  assert.equal(await text('#company'), '无法识别');
  pass('页面导航清空旧结果；无表单或岗位信息时显示中文空状态');
  assert.equal(await evaluate(panel,'identityReady()'),false);
  assert.equal(await evaluate(panel,'document.querySelector("#bridge-send").disabled'),true);
  await wait(()=>evaluate(panel,`document.querySelectorAll('#companies option').length>50 && document.querySelectorAll('#titles option').length>50`),'岗位联想词库');
  const inputName=(id,value)=>evaluate(panel, `(()=>{const input=document.getElementById('${id}');input.value='${value}';input.dispatchEvent(new Event('input'));return identityReady()})()`);
  assert.equal(await inputName('company-name','腾讯'),false);
  assert.equal(await inputName('job-name','  '),false);
  assert.equal(await inputName('job-name','产品经理'),true);
  const amended=await readResult();
  assert.equal(amended.page.company,'腾讯');assert.equal(amended.page.job_title,'产品经理');
  pass('缺名时限制发送，读取本地联想词库，补全公司和岗位后更新识别结果');

  await page('Page.navigate', { url: `${origin}/wrapped-form.html` });
  await wait(async () => await text('#status') === '等待识别', '包装式表单已切换');
  await click(panel, '#scan');
  await wait(async () => await text('#status') === '识别完成', '包装式表单识别完成');
  const wrapped = await readResult();
  assert.deepEqual(wrapped.summary, { total: 6, required: 3, optional: 3, unidentified: 0 });
  assert.deepEqual(wrapped.fields.map((item) => [item.label, item.type, item.group]), [
    ['请上传您的简历', 'file', '附件简历'], ['姓名', 'text', '基本信息'], ['电话区号', 'combobox', '基本信息'],
    ['电话', 'tel', '基本信息'], ['邮箱', 'email', '基本信息'], ['描述', 'textarea', '自我评价'],
  ]);
  const [attachment, applicant, countryCode, phone, email] = wrapped.fields;
  assert.deepEqual(attachment.accept, ['.pdf', '.docx']);
  assert.ok(attachment.trigger_locator);
  assert.equal(await evaluate(page, `document.querySelector(${JSON.stringify(attachment.trigger_locator.steps.at(-1).selector)}).localName`), 'button');
  assert.equal(applicant.required, true);
  assert.equal(applicant.label_source, 'visual_label');
  assert.equal(countryCode.label_source, 'form_item_name');
  assert.equal(phone.native_type, 'text');
  assert.equal(email.native_type, 'text');
  assert.match(wrapped.warnings.join(' '), /教育经历.*展开后/);
  assert.deepEqual(countryCode.options.map(o=>o.label),['示例地区 A','示例地区 B'])
  assert.match(wrapped.warnings.join(' '),/未能安全收起/)
  assert.match(await text('#fields'),/示例地区 A示例地区 B/)
  await evaluate(page, 'document.querySelector(\'[role="combobox"]\').click()');
  await wait(() => evaluate(page, 'document.querySelectorAll("#country-options [role=option]").length === 2'), '测试页已展开地区选项');
  await click(panel, '#scan');
  await wait(async () => await text('#status') === '识别完成', '重新识别展开的地区选项');
  const expanded = await readResult();
  assert.deepEqual(expanded.fields.find((item) => item.type === 'combobox').options.map((item) => item.label), ['示例地区 A', '示例地区 B']);
  assert.equal(expanded.fields.filter((item) => item.type === 'listbox').length, 0);
  pass('快手同类结构：包装标签、必填标记、电话区号、代理上传及展开后的下拉选项');

  await evaluate(page, `document.body.innerHTML = '<form><section><h3>教育经历</h3>' +
    '<div><div><span>* 学校：</span></div><div><div><input placeholder="请输入" value="PRIVATE_SCHOOL"></div></div></div>' +
    '<div><div class="field-label">专业</div><div><ul><li><input placeholder="请选择"></li></ul></div></div>' +
    '<div><div>在校时间</div><div><input type="month"><input type="month"></div></div>' +
    '<div><div>验证码</div><div><div><input placeholder="请输入"></div></div></div></section>' +
    '<section><h3>项目经历</h3><table><thead><tr><th>项目名称</th><th>项目角色</th></tr></thead><tbody><tr><td><input></td><td><input></td></tr></tbody></table></section>' +
    '<div><input placeholder="请输入"></div><input id="fullName" placeholder="请输入"><input autocomplete="email"></form>'`);
  await click(panel, '#scan');
  await wait(async()=>await text('#total')==='9','重新扫描嵌套表单');
  const nested=await readResult();
  assert.deepEqual(nested.fields.map(f=>f.label),['学校','专业','开始时间','结束时间','项目名称','项目角色',null,'姓名','邮箱']);
  assert.deepEqual(nested.fields.slice(0,6).map(f=>f.group),['教育经历','教育经历','教育经历','教育经历','项目经历','项目经历']);
  assert.equal(nested.fields[0].required,true);
  assert.equal(nested.summary.unidentified,1);
  pass('嵌套标签、多层控件、时间区间、表头、属性回退、验证码排除及空提示不猜测');

  await evaluate(page, `document.body.innerHTML = '<form><h3>工作经历</h3><label>公司名称<input></label><label>描述<textarea></textarea></label>' +
    '<div class="sectionTitle"><span>项目经历</span><button type="button">+</button></div><div><label>项目名称<input></label>' +
    '<div class="semi-datepicker-range-input"><div><input readonly></div><div><input readonly></div></div>' +
    '<label>描述<textarea></textarea></label></div><h3>其他信息</h3><div><input><input></div></form>'`);
  await click(panel, '#scan');
  await wait(async()=>await text('#total')==='8','分组和无标签日期区间');
  const ranges=await readResult();
  assert.deepEqual(ranges.fields.map(f=>f.group),['工作经历','工作经历','项目经历','项目经历','项目经历','项目经历',null,null]);
  assert.deepEqual(ranges.fields.map(f=>f.label),['公司名称','描述','项目名称','开始时间','结束时间','描述',null,null]);
  pass('兄弟标题就近分组；日期区间识别起止，普通成对输入框不猜测');

  await page('Page.navigate', {url: `${origin}/campus.html`});
  await wait(async()=>await text('#status')==='等待识别','切换到校招页面');
  await harness.ui('scan().then(()=>true)')
  await wait(async()=>await text('#status')==='识别完成','校招表单结构');
  const campus=await readResult();
  const dates=campus.fields.filter(f=>/^(开始|结束)时间$/.test(f.label));
  console.log('校招结构',campus.summary, '起止时间',dates.length, '分组', [...new Set(campus.fields.map(f=>f.group))]);
  assert.equal(campus.summary.total,64);
  assert.equal(campus.summary.unidentified,0);
  assert.equal(dates.length,14);
  assert.ok(dates.every(f=>f.required));
  assert.equal(campus.fields.filter(f=>/^项目经历 [1-4]$/.test(f.group)).length,24);
  assert.deepEqual(campus.fields.slice(0,9).map(f=>f.label),['内推码','意向城市','姓名','电话区号','手机号码','邮箱','证件类型','证件号码','期望工作地点']);
  assert.ok(!JSON.stringify(campus).includes('PRIVATE_KEEP'));
  assert.equal(campus.page.job_title,'激励策略产品实习生 - 示例业务');
  pass('匿名校招表单：组合字段、必填继承、跨区边界和经历编号');

  assert.equal(await evaluate(panel,'document.querySelectorAll(".module-toggle[aria-expanded=true]").length'),0);
  assert.match(await text('#fields'),/项目经历4 段 · 24 项/);
  assert.match(await text('#fields'),/证书暂无可见字段/);
  const projects=campus.fields.filter(f=>/^项目经历 /.test(f.group));
  const selector=f=>f.locator.steps.at(-1).selector;
  const projectSelectors=JSON.stringify(projects.map(selector));
  await evaluate(page, `(()=>{
    const controls=${projectSelectors}.map(s=>document.querySelector(s));
    ['丙','甲','乙',''].forEach((v,i)=>controls[i*6].value=v);
    controls[11].value='保留描述';
    window.submitCount=0; document.querySelector('form').onsubmit=e=>{e.preventDefault();window.submitCount++};
  })()`);
  const items=projects.slice(0,18).flatMap((f,i)=>{
    const name=['甲','乙','丙'][Math.floor(i/6)];
    const value=[name, name+'角色','2025-01','2025-03',null,name+'描述'][i%6];
    return value?[{field_key:f.field_key,lines:[value],source:'虚构项目'}]:[];
  });
  const applyMock=()=>evaluate(panel,`fillPanel.apply({items:${JSON.stringify(items)},expires_at:Date.now()/1000+60}).then(()=>true)`);
  await applyMock();
  const projectValues=()=>evaluate(page,`${projectSelectors}.map(s=>document.querySelector(s).value)`);
  assert.deepEqual(await projectValues(),['丙','甲','乙',''].flatMap(name=>name?[name,name+'角色','2025-01','2025-03','',name==='甲'?'保留描述':name+'描述']:Array(6).fill('')));
  assert.match(await text('#fields'),/保留网页已有内容/);
  await evaluate(page,`(()=>{const controls=${projectSelectors}.map(s=>document.querySelector(s));controls.forEach(n=>n.value='');controls[0].value='甲';controls[6].value='甲';controls[12].value='不在简历中'})()`);
  await applyMock();
  assert.ok((await projectValues()).every((v,i)=>i%6===0 || !v));
  assert.equal(await evaluate(page,'window.submitCount'),0);
  pass('项目预填顺序丙甲乙、第四段空白、原值保护、重复与未知身份跳过，未提交');

  await evaluate(page, `(()=>{
    document.body.innerHTML='<form><div><div><span>工作经历</span><span>请填写</span></div><div><label>项目名称<input></label><label>项目角色<input></label><label>描述<textarea></textarea></label></div></div><div><label>语言</label><button type="button" aria-controls="list" role="combobox">请选择</button></div></form>';
    const picker=document.querySelector('[role=combobox]');
    picker.onkeydown=e=>{if(e.key==='Escape')document.getElementById('list')?.remove()};
    picker.onclick=()=>{
      const list=document.createElement('div');list.id='list';list.setAttribute('role','listbox');
      list.style.cssText='height:48px;overflow-y:auto';document.body.append(list);
      list.innerHTML='<div role="option">德语</div><div style="height:500px"></div>';
      list.onscroll=()=>{if(list.scrollTop>10)list.firstElementChild.textContent='英语'};
      list.firstElementChild.onclick=()=>{picker.textContent=list.firstElementChild.textContent;list.remove()};
    };
  })()`);
  await click(panel,'#scan');
  await wait(async()=>await text('#total')==='4','有冲突标题及虚拟下拉框');
  const virtual=await readResult();
  assert.ok(virtual.fields.slice(0,3).every(f=>f.group==='项目经历 1'));
  await evaluate(panel,`fillPanel.apply({items:[{field_key:'field_004',lines:['英语'],source:'测试'}],expires_at:Date.now()/1000+60}).then(()=>true)`);
  assert.equal(await evaluate(page,`document.querySelector('[role=combobox]').textContent`),'英语');
  assert.match(await text('#fill-status'),/已填写 1 项/);
  pass('项目内容纠正错误标题；滚动专属虚拟列表并核验选择结果');

  const { verifyReadOnlyDiscovery, verifySmartScan } = await import('./discovery-flow.mjs');
  await verifyReadOnlyDiscovery(harness);
  await verifyMenus(harness);
  await verifySmartScan(harness);
  await page('Page.navigate', { url: 'chrome://version/' });
  await wait(async () => await text('#status') === '等待识别', '切换到受保护页面');
  await click(panel, '#scan');
  await wait(async () => /尚未授权|不允许/.test(await text('#feedback')), '受保护页面提示无权限');
  assert.equal(await evaluate(panel, 'lastResult === null && pageMap === null'), true);
  pass('Chrome 内部页面不可识别时提示打开普通网页，并清空旧结果');
  if (bridge) {
    await cdp('Browser.close');
    await exit;
    await bridge.afterChromeClosed();
  }
}

try {
  await run();
} finally {
  if (browser.exitCode === null && browser.pid) {
    await cdp('Browser.close').catch(() => browser.kill());
    await exit;
  }
  try { await bridge?.cleanup(); } finally {
    server.close();
    await rm(profile, { recursive: true, force: true });
  }
}

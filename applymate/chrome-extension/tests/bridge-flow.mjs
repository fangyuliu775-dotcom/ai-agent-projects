// Opt-in: real Chrome, the compiled Native Host, a temporary FastAPI process, and real Electron.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { chmod, cp, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { createServer as httpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '../../frontend/node_modules/playwright/index.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const frontend = join(root, 'frontend');
const prefix = '/api/integration/chrome';

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function observe(check, label, duration = 22000) {
  const until = Date.now() + duration;
  do {
    if (await check()) return;
    await delay(120);
  } while (Date.now() < until);
  throw Error(`未观察到：${label}`);
}

async function atomic(path, contents, mode) {
  const temporary = `${path}.${randomBytes(5).toString('hex')}`;
  try {
    await writeFile(temporary, contents, { flag: 'wx', mode });
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

export async function prepareBridge(id, chromeProfile) {
  assert.equal(process.platform, 'darwin', '真实端到端注册测试当前只适配 macOS');
  assert.match(id, /^[a-p]{32}$/);
  const manifest = join(chromeProfile, 'NativeMessagingHosts', 'com.applymate.bridge.json');
  const temp = await mkdtemp(join(tmpdir(), 'applymate-bridge-e2e-'));
  const executable = join(temp, 'applymate-bridge');
  const secret = randomBytes(32).toString('hex');
  const port = await freePort();
  const target = `http://127.0.0.1:${port}`;
  const modelInputs = [];
  let releaseModel;
  const modelGate = new Promise(resolve => { releaseModel = resolve; });
  const model = httpServer(async (request, response) => {
    try {
      assert.equal(request.url, '/v1/chat/completions');
      let raw = '';
      for await (const chunk of request) raw += chunk.toString();
      const input = JSON.parse(JSON.parse(raw).messages[1].content);
      if (input.buttons) {

        assert.deepEqual(Object.keys(input).sort(),['buttons','sections'])
        assert.doesNotMatch(JSON.stringify(input),/PRIVATE_|13812345678|example.com|"(?:value|url|locator|rule_action|checked|selected|path|html)":/)
        const decisions=input.buttons.map(b=>{
          if (b.text==='添加研修经历'){
            assert.equal(b.dom,undefined)
            assert.equal(b.nearest,input.sections.find(s=>s.title==='研修经历').id)
            assert.ok(b.nearby.some(r=>r.section===b.nearest && r.row && r.dx>0))
            return {id:b.id,kind:'add',section:b.nearest,evidence:['wording','row','nearest']}
          }
          if (b.text==='添加项目经历' && b.signals.includes('popup'))
            return {id:b.id,kind:'add',section:b.dom,evidence:['wording','dom','popup']}
          if (b.text==='完善') {
            const charity=input.sections.find(s=>s.title==='公益经历')?.id
            if (charity && b.nearest===charity) return {id:b.id,kind:'add',section:charity,evidence:['wording','nearest']}
          }
          // Hostile/misguided proposals on submit & link traps: local safety gate must block both.
          if (b.text==='添加危险陷阱' && b.dom) {
            return {id:b.id,kind:'add',section:b.dom,evidence:['wording','dom']}
          }
          return {id:b.id,kind:'unknown',section:'',evidence:['insufficient']}
        })
        response.writeHead(200, { 'Content-Type': 'application/json' })
        response.end(JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({decisions})}}]}))
        return
      }
      if (input.fields.some(field => field.id)) {
        const meanings = Object.fromEntries(input.fields.map(field => [field.id, field.label === '内嵌联系部门' ? 'department' : 'unknown']));
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ meanings }) } }] }));
        return;
      }
      modelInputs.push(input);
      await modelGate;
      const mockCategory = (field) => {
        if (field.type === 'file') return 'attachments';
        if (/毕业/.test(field.label)) return 'education';
        if (/工作城市|工作方式|周数|意向|联系部门/.test(field.label)) return 'preferences';
        if (/掌握的技术/.test(field.label)) return 'skills';
        if (/同意/.test(field.label)) return 'other';
        return 'personal';
      };
      const categories = Object.fromEntries(input.fields.map(field => [field.field_key, mockCategory(field)]));
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ categories }) } }] }));
    } catch {
      response.writeHead(500).end();
    }
  });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  const env = {
    ...process.env, APPLYMATE_BRIDGE_TOKEN: secret, APPLYMATE_API_TARGET: target, RESUME_DB_PATH: join(temp, 'isolated.sqlite3'),
    DASHSCOPE_API_KEY: 'test-key-not-a-secret', DASHSCOPE_BASE_URL: `http://127.0.0.1:${model.address().port}/v1`, DASHSCOPE_MODEL: 'mock-qwen',
    NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
  };
  delete env.APPLYMATE_DESKTOP_DEV_ORIGIN;
  let backend, desktop, window;

  async function stopBackend() {
    if (!backend || backend.exitCode !== null || backend.signalCode !== null) return;
    const ended = once(backend, 'exit');
    backend.kill('SIGTERM');
    await ended;
  }
  async function startBackend() {
    backend = spawn(join(root, '.venv/bin/python'), ['-m', 'uvicorn', 'api:app', '--host', '127.0.0.1', '--port', String(port), '--no-proxy-headers', '--no-access-log'], { cwd: root, env, stdio: 'ignore' });
    await observe(async () => (await fetch(`${target}/api/health`, { signal: AbortSignal.timeout(500) }).catch(() => null))?.ok, '隔离 FastAPI 已启动');
  }
  async function cleanup() {
    releaseModel();
    try {
      if (desktop) await desktop.close();
      await stopBackend();
    } finally {
      model.closeAllConnections();
      await new Promise(resolve => model.close(resolve));
      await rm(temp, { recursive: true, force: true });
    }
  }

  try {
    await cp(join(root, 'native-host/dist/applymate-bridge'), temp, { recursive: true, verbatimSymlinks: true });
    await chmod(executable, 0o700);
    await writeFile(join(temp, 'host_config.json'), JSON.stringify({ extension_id: id, token: secret, backend_port: port }), { mode: 0o600 });
    await mkdir(join(manifest, '..'), { recursive: true });
    await atomic(manifest, JSON.stringify({ name: 'com.applymate.bridge', description: 'ApplyMate local browser bridge test', path: executable, type: 'stdio', allowed_origins: [`chrome-extension://${id}/`] }), 0o600);
    await startBackend();
    desktop = await electron.launch({ args: [`--user-data-dir=${join(temp, 'electron')}`, '.'], cwd: frontend, env, timeout: 15000 });
    window = await desktop.firstWindow();
    await window.getByRole('heading', { name: '浏览器连接', exact: true }).waitFor({ timeout: 15000 });
    console.log(`通过：临时 Chrome 加载实际扩展 ID ${id}，注册已构建的主机并启动隔离 FastAPI/Electron`);
  } catch (error) { await cleanup(); throw error; }

  function api(path, method = 'GET', body, token = secret) {
    return fetch(target + prefix + path, {
      method, headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body,
      signal: AbortSignal.timeout(5000),
    });
  }
  const card = window.getByRole('region', { name: '浏览器连接' });
  const panelStatus = async (text, expected) => {
    try { await observe(async () => await text('#bridge-state') === expected, `扩展状态：${expected}`); }
    catch (error) { console.error(await text('#bridge-state'), await text('#bridge-detail')); throw error; }
  };
  function native(raw, declaredLength = raw.length, origin = id) {
    const header = Buffer.alloc(4);
    header.writeUInt32LE(declaredLength);
    const run = spawnSync(executable, [`chrome-extension://${origin}/`], { input: Buffer.concat([header, raw]), timeout: 20000 });
    assert.equal(run.status, 0);
    assert.ok(run.stdout.length >= 4);
    assert.equal(run.stdout.readUInt32LE(), run.stdout.length - 4);
    return JSON.parse(run.stdout.subarray(4));
  }

  return {
    cleanup,
    async verify({ text, typeText, web, panelEval, clickPanel, result }) {
      const direct = native(Buffer.from('{"type":"hello","protocol_version":1}'));
      if (direct.backend_available !== true) console.log('直接启动主机状态：', direct);
      assert.equal(direct.backend_available, true);
      await panelStatus(text, '已连接');
      await card.getByRole('status').filter({ hasText: /^已连接$/ }).waitFor({ timeout: 20000 });
      assert.equal((await (await api('/latest')).json()), null, '识别完成不应自动发送');
      await clickPanel('#bridge-send');
      await observe(async () => await text('#bridge-feedback') === '识别结果已发送到桌面应用', '扩展收到实际 Native Host ACK');
      let saved = await (await api('/latest')).json();
      assert.ok(saved.received_at && saved.request_id);
      assert.deepEqual(saved.payload, result);
      assert.equal(saved.arrangement.status, 'pending', '发送 ACK 不等待模型完成');
      assert.doesNotMatch(JSON.stringify(saved), /PRIVATE|private-example|01012345678|"(?:checked|selected|value|files|path)":/i);
      const firstJob = card.getByRole('button', { name: /青屿科技.*前端开发工程师/ });
      await firstJob.waitFor({ timeout: 10000 });
      assert.equal(await card.getByText('青屿科技', { exact: true }).count(), 1);
      assert.equal(await card.getByText('127.0.0.1', { exact: true }).count(), 1);
      assert.equal(await card.locator('.bridge-fields > li').count(), 0);
      assert.equal(await card.getByText('AI 整理中', { exact: true }).count(), 1);
      await firstJob.click();
      await card.getByText('工作城市', { exact: true }).waitFor({ timeout: 5000 });
      releaseModel();
      await card.getByText('AI 已整理', { exact: true }).waitFor({ timeout: 8000 });
      const preferences = card.getByRole('region', { name: '求职意向' });
      await preferences.getByText('北京', { exact: true }).waitFor();
      await preferences.getByText('上海', { exact: true }).waitFor();
      await preferences.getByText('内嵌联系部门', { exact: true }).waitFor();
      await card.getByRole('region', { name: '教育背景' }).getByText('毕业时间', { exact: true }).waitFor();
      await card.getByRole('region', { name: '上传材料' }).getByText('简历附件', { exact: true }).waitFor();
      assert.equal(await card.locator('.bridge-fields > li').count(), 15);
      assert.equal(await card.getByText('未识别字段', { exact: true }).count(), 0);
      assert.deepEqual(modelInputs.map(input => input.fields.length), [15]);
      assert.ok(modelInputs[0].fields.every(field => Object.keys(field).sort().join() === 'field_key,group,label,type'));
      assert.doesNotMatch(JSON.stringify(modelInputs), /PRIVATE|private-example|01012345678/);
      saved = await (await api('/latest')).json();
      assert.equal(saved.arrangement.status, 'ai');
      assert.deepEqual(saved.payload, result);
      await card.getByRole('button', { name: '返回岗位列表' }).click();
      await firstJob.waitFor();
      assert.equal(await card.locator('.bridge-fields > li').count(), 0);
      console.log('通过：真实链路发送成功，默认显示公司和岗位卡片；详情隐藏 1 项未识别字段，保留其余 15 项及原始选项');

      const data = JSON.stringify({ type: 'scan_result', request_id: 'wrong-token-test', payload: result });
      assert.equal((await api('/scan', 'POST', data, 'wrong-token')).status, 401);
      assert.equal((await api('/scan', 'POST', '{')).status, 422);
      assert.equal((await api('/scan', 'POST', 'x'.repeat(512 * 1024 + 1))).status, 413);
      assert.equal(native(Buffer.from('{')).code, 'PROTOCOL_INVALID');
      assert.equal(native(Buffer.alloc(0), 512 * 1024 + 1).code, 'MESSAGE_TOO_LARGE');
      assert.equal(native(Buffer.from('{"type":"hello","protocol_version":1}'), undefined, id === 'a'.repeat(32) ? 'b'.repeat(32) : 'a'.repeat(32)).code, 'ORIGIN_NOT_ALLOWED');
      assert.deepEqual(await (await api('/latest')).json(), saved);
      console.log('通过：错误 Token、非法 JSON、超过 512 KiB 及未授权扩展 ID 被拒绝，已接收数据未被改写');

      const second = { ...result, page: { ...result.page, company: '松林科技', job_title: '后端开发工程师' } };
      assert.equal((await api('/scan', 'POST', JSON.stringify({ type: 'scan_result', request_id: 'second-job', payload: second }))).status, 200);
      await card.getByRole('button', { name: /松林科技.*后端开发工程师/ }).waitFor({ timeout: 10000 });
      assert.equal(await firstJob.count(), 1);
      assert.equal(await card.locator('.bridge-fields > li').count(), 0);
      if (process.env.APPLYMATE_BRIDGE_SCREENSHOTS) {
        await card.screenshot({ path: join(process.env.APPLYMATE_BRIDGE_SCREENSHOTS, 'jobs.png') });
        await firstJob.click();
        await card.getByText('AI 已整理', { exact: true }).waitFor({ timeout: 8000 });
        await card.screenshot({ path: join(process.env.APPLYMATE_BRIDGE_SCREENSHOTS, 'job-detail.png') });
        await card.getByRole('button', { name: '返回岗位列表' }).click();
      }
      await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(760, 620));
      await observe(() => window.evaluate(() => window.innerWidth <= 800), '桌面恢复到窄窗口');
      assert.equal(await card.evaluate(element => element.scrollWidth > element.clientWidth), false);
      await firstJob.click();
      await card.getByRole('region', { name: '教育背景' }).waitFor();
      assert.equal(await card.evaluate(element => element.scrollWidth > element.clientWidth), false);
      await card.getByRole('button', { name: '返回岗位列表' }).click();
      await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 860));
      const fakeProfile = {
        personal_info: { name: '测试候选人', email: 'test@example.test', phone: '13800000008', location: null, linkedin: null, website: null },
        summary: null,
        education: [{ school: '虚构大学', major: '计算机', degree: '学士', start_date: null, end_date: '2027-06', gpa: null, relevant_coursework: [] },
          { school: '第二测试大学', major: '示范学院 地理信息科学', degree: '本科', start_date: '2023.9', end_date: '2026年6月', gpa: null, relevant_coursework: [] }],
        experience: [['模拟单位','产品经理'],['模拟实习单位','运营实习生']].map(([company,position])=>({company,position,start_date:null,end_date:null,description:[company+'的工作描述']})),
        projects: [['虚构项目','开发'],['示范研究','调研'],['示范平台','设计']].map(([name,role])=>({name,role,start_date:'2023-01',end_date:'2024-03',description:[name+'的项目描述'],technologies:['Python']})),
        skills: ['JavaScript', 'Python'], certifications: [1,2].map(i=>({name:'测试证书'+i,issuer:'认证机构'+i,date:'2024-0'+i})),
        awards: [1,2,3].map(i=>({name:['示范数据大赛 国家级银奖','虚构分析竞赛 一等奖','青屿商业挑战赛 铜奖'][i-1],issuer:'颁奖机构'+i,date:'2025-0'+i,description:'获奖说明'+i})),
        languages: [{name:'英语',proficiency:'熟练'}], additional_sections: [],
      };
      const savedProfile = await fetch(`${target}/api/resume/profile`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fakeProfile) });
      assert.equal(savedProfile.status, 200);
      await firstJob.click();
      await card.getByRole('link', { name: '和主简历匹配' }).click();
      await window.getByRole('heading', { name: '简历匹配', exact: true }).waitFor();
      await window.getByRole('button', { name: '开始匹配', exact: true }).click();
      const question = window.locator('.match-question');
      await question.getByText(/个人网站/).first().waitFor({timeout:8000});
      await question.locator('#match-answer').fill('https://before.example.test/');
      await question.getByRole('button',{name:'确认答案'}).click();
      await window.getByText('https://before.example.test/',{exact:true}).first().waitFor();
      await window.reload();
      await window.getByRole('button',{name:'修改回答'}).first().click();
      await question.locator('#match-answer').fill('https://after.example.test/');
      await question.getByRole('button',{name:'确认答案'}).click();
      await window.getByText('https://after.example.test/',{exact:true}).first().waitFor();
      const prepare = async () => {
        await window.getByRole('button',{name:'发送到插件填写'}).click();
        await window.getByRole('button',{name:'发送到插件填写'}).waitFor({timeout:5000});
        await window.getByText(/已准备 .*项。请在/).waitFor({timeout:5000});
        assert.equal(await text('#fill-pull'),'一键填写');
        assert.equal(await panelEval('document.querySelectorAll("#fill-card input").length'),0);
      };
      await web(`window.submits=0;document.addEventListener('submit', e=>{e.preventDefault(); window.submits++})`);
      await prepare();
      assert.equal(await web(`document.querySelector('[name=website]').value`),'');
      await web(`document.querySelector('[name=email]').select()`);
      await typeText('edited@example.test');
      await clickPanel('#fill-pull');
      await observe(async()=>/已填写/.test(await text('#fill-status')),'一键填写',8000).catch(async err=>{
        console.error(await text('#fill-status'),await text('#progress'),await text('#bridge-feedback'));
        throw err;
      });
      assert.deepEqual(await web(`[...['website','applicant','email','phone','pwd','internal_code','digits'].map(n=>document.querySelector('[name='+n+']').value),document.querySelector('[name=consent]').checked,window.submits]`),
        ['https://after.example.test/','PRIVATE_NAME_71','edited@example.test','01012345678','PRIVATE_PASSWORD_1','PRIVATE_OTP_2','PRIVATE_CARD_1',false,0]);
      await clickPanel('#fill-undo');
      await observe(async()=>/已撤销/.test(await text('#fill-status')),'恢复原值',4000);
      assert.deepEqual(await web(`['website','applicant','phone'].map(n=>document.querySelector('[name='+n+']').value)`),['','PRIVATE_NAME_71','01012345678']);
      await prepare();
      await web(`document.querySelector('label[for=applicant]').textContent='监护人姓名'`);
      await clickPanel('#fill-pull');
      await observe(async()=>/变化/.test(await text('#fill-status')),'表单变化拦截',4500);
      assert.equal(await web(`document.querySelector('[name=website]').value`),'');
      await web(`document.querySelector('label[for=applicant]').textContent='姓名'`);
      assert.deepEqual((await (await api('/jobs/'+saved.job_id)).json()).payload,result);
      await web(`(() => {
        const block=document.createElement('fieldset');block.id='more-education';
        block.innerHTML='<legend>教育背景</legend><label>专业 <select id="test-major"><option value="">请选择</option><option>计算机</option><option>数学</option></select></label><fieldset><legend>学历</legend><label><input type="radio" name="test-degree">学士</label><label><input type="radio" name="test-degree">硕士</label></fieldset>';
        block.insertAdjacentHTML('beforeend','<div><div><span>* 学校：</span></div><div><div><button id="school-dropdown" role="combobox" type="button" aria-expanded="false" aria-controls="school-list">请选择</button></div></div></div>');
        document.querySelector('form').append(block);
        const combo=block.querySelector('#school-dropdown');
        combo.onclick=()=>{
          const list=document.createElement('ul');list.id='school-list';list.setAttribute('role','listbox');
          list.innerHTML='<li role="option">虚构大学附中</li><li role="option">虚构大学</li>';
          combo.setAttribute('aria-expanded','true');block.append(list);
          list.onclick=e=>{combo.textContent=e.target.textContent;combo.setAttribute('aria-expanded','false');list.remove()};
        };
      })()`);
      await clickPanel('#scan-resume');
      await observe(async()=>await text('#total')==='19','识别展开的教育字段',6000);
      await clickPanel('#bridge-send');
      await observe(async()=>await text('#bridge-feedback')==='识别结果已发送到桌面应用','新一轮识别',4000);
      await prepare();
      await clickPanel('#fill-pull');
      await observe(async()=>/已填写/.test(await text('#fill-status')),'写入选项',4000);
      assert.deepEqual(await web(`[document.querySelector('#test-major').value,document.querySelector('[name=test-degree]').checked,...Array.from(document.querySelectorAll('[type=checkbox]'),el=>el.checked)]`),['计算机',true,true,true,false]);
      assert.equal(await web(`document.querySelector('#school-dropdown').textContent`),'虚构大学');
      await web(`document.querySelector('#more-education').remove()`);
      await web(`(() => {
        const group = document.createElement('fieldset'); group.id='cascade-test';
        group.innerHTML='<legend>教育经历 2</legend>' +
          '<div><span>学院</span><input id="faculty"></div>' +
          '<div><label>学科门类<select id="root"><option value="">请选择</option><option>工学</option><option>理学</option></select></label></div>' +
          '<div><label>专业类别<select id="branch"><option value="">请选择</option></select></label></div>' +
          '<div class="el-form-item"><div class="el-form-item__label">所学专业</div><div class="el-cascader" aria-controls="tree"><input readonly placeholder="请选择"></div></div>' +
          '<div><span>在校时间</span><div class="ant-picker"><input readonly id="from"><input readonly id="until"></div></div>' +
          '<div><span>学校</span><button type="button" role="combobox" aria-controls="dupes" id="ambiguous">请选择</button></div>' +
          '<div id="trap" role="option">地理信息科学</div>';
        document.querySelector('form').append(group);
        group.querySelector('#trap').onclick=()=>window.trapClicked=true;
        group.querySelector('#root').onchange=()=>setTimeout(()=>group.querySelector('#branch').add(new Option('地理科学类')),120);
        group.querySelector('#ambiguous').onclick=()=>{
          const list=document.createElement('div');list.id='dupes';document.body.append(list);
          list.innerHTML='<div role="option">第二测试大学</div><div role="option">第二测试大学</div>';
          list.onclick=()=>window.trapClicked=true;
        };
        for(const input of group.querySelectorAll('.ant-picker input')) input.onclick=()=>{
          const calendar=document.createElement('div');calendar.className='ant-picker-dropdown';document.body.append(calendar);
          calendar.innerHTML='<table><tr><td title="2023-09">九月</td><td title="2026-06">六月</td></tr></table>';
          calendar.onclick=e=>{input.value=e.target.title;calendar.remove()};
        };
        const picker=group.querySelector('.el-cascader');
        picker.onclick=()=>{
          const tree=document.createElement('div');tree.id='tree';document.body.append(tree);
          tree.innerHTML='<div role="treeitem" aria-expanded="false">理学</div>';
          tree.onclick=e=>{
            const name=e.target.textContent;
            if (name==='理学') tree.innerHTML='<div role="treeitem" aria-expanded="false">0705 地理科学类</div>';
            if (name==='0705 地理科学类') setTimeout(()=>tree.innerHTML='<div role="treeitem">地理科学</div><div role="treeitem">地理信息科学</div>',120);
            if (name==='地理信息科学') {picker.querySelector('input').value='理学 / 地理科学类 / '+name;tree.remove()}
          };
        };
      })()`);
      await clickPanel('#scan-resume');
      await observe(async()=>await text('#total')==='23','识别分级专业与日期',4000);
      await clickPanel('#bridge-send');
      await observe(async()=>await text('#bridge-feedback')==='识别结果已发送到桌面应用','发送分级专业',4000);
      await prepare();
      await clickPanel('#fill-pull');
      await observe(async()=>/已填写/.test(await text('#fill-status')),'填写分级专业',8000);
      assert.deepEqual(await web(`[...['#faculty','#root','#branch','.el-cascader input','#from','#until'].map(s=>document.querySelector(s).value),!!window.trapClicked,window.submits]`),
        ['示范学院','理学','地理科学类','理学 / 地理科学类 / 地理信息科学','2023-09','2026-06',false,0]);
      assert.ok((await text('#fields')).includes('存在多个同名选项'));
      await clickPanel('#review-only');
      assert.equal(await panelEval('document.querySelectorAll("#fields details:not([hidden]) .tag.done").length'),0);
      await panelEval(`document.querySelector('#fields details:not([hidden])').open=true`);
      await clickPanel('#fields details:not([hidden]) button');
      await observe(async()=>/已定位/.test(await text('#fields details:not([hidden]) button')),'定位待核对控件',3000);
      await clickPanel('#review-only');
      await web(`document.querySelector('#cascade-test').remove();document.querySelector('#dupes').remove()`);
      console.log('通过：院系拆分、延迟联动选择、三级专业菜单、日期区间、同名无关选项保护');
      await web(`(() => {
        window.additions=[]; window.forbidden=0;
        const block=document.createElement('div');block.id='add-tests';document.querySelector('form').append(block);
        for(const [title,label,action] of [['项目经历','项目名称','添加一段项目经历'],['实习经历','公司名称','＋'],['工作经历','公司名称','添加一段经历']]) {
          const section=document.createElement('section');block.append(section);
          section.innerHTML='<header><h3>'+title+'</h3><button type="button">'+action+'</button></header><div class="rows"></div><button type="submit">添加</button><button type="button" aria-label="删除">+</button><button type="button">上传附件</button>';
          const add=()=>section.querySelector('.rows').insertAdjacentHTML('beforeend','<div data-experience-row><label>'+label+'<input></label><label>'+(title==='项目经历'?'项目角色':'职位名称')+'<input></label></div>');
          if(title==='项目经历') {
            add();
            const row=section.querySelector('[data-experience-row]');
            row.insertAdjacentHTML('beforeend','<button type="button">＋</button>');
            row.lastElementChild.onclick=()=>window.forbidden++;
          }
          section.insertAdjacentHTML('beforeend','<div class="upload"><button type="button">+</button></div>');
          section.querySelector('.upload button').onclick=()=>window.forbidden++;
          section.querySelector('button').onclick=()=>{window.additions.push(title);setTimeout(add,110)};
          section.querySelectorAll(':scope > button').forEach(b=>b.onclick=()=>window.forbidden++);
        }
        block.insertAdjacentHTML('beforeend','<section><h3>其他信息</h3><button type="button">+</button></section>');
        block.lastElementChild.querySelector('button').onclick=()=>window.forbidden++;
      })()`);
      await panelEval('scan().then(()=>true)');
      await observe(async()=>await text('#total')==='18','仅识别已有字段',4000);
      assert.deepEqual(await web('window.additions'),[]);
      await clickPanel('#scan-resume');
      await observe(async()=>await text('#status')==='识别完成','按主简历段数补齐经历',8000);
      assert.deepEqual(await web('window.additions'),['项目经历','项目经历','实习经历','工作经历']);
      assert.equal(await text('#total'),'26');
      await clickPanel('#scan-resume');
      await observe(async()=>await text('#total')==='26','不重复追加',5000);
      assert.equal(await web('window.additions.length'),4);
      await clickPanel('#bridge-send');
      await observe(async()=>await text('#bridge-feedback')==='识别结果已发送到桌面应用','发送新增栏位',4000);
      await prepare();
      await clickPanel('#fill-pull');
      await observe(async()=>/已填写/.test(await text('#fill-status')),'填写新增栏位',6000);
      assert.deepEqual(await web(`[...Array.from(document.querySelectorAll('#add-tests input'),n=>n.value),window.forbidden,window.submits]`),
        ['虚构项目','开发','示范研究','调研','示范平台','设计','模拟实习单位','运营实习生','模拟单位','产品经理',0,0]);
      await web(`document.querySelector('#add-tests').remove()`);
      console.log('通过：仅识别不修改、按缺口补齐项目和实习/工作经历、异步加载后重扫、重复扫描不增行、准确分段填写且不触发提交或删除');
      await clickPanel('#scan-resume');
      await observe(async()=>await text('#total')==='16','恢复原表单并重新识别',4000);
      console.log('通过：真实桌面端发送修改后的岗位简历，Chrome 一键填写与撤销、嵌套标题与延迟下拉、手改保护、表单变化拦截、敏感项排除且未提交');
      await web(`new Promise(resolve=>{
        window.kept=[...document.body.children];kept.forEach(n=>n.hidden=true);
        const frame=document.createElement('iframe');frame.id='dynamic';frame.style.height='560px';frame.onload=()=>resolve(true);frame.src='/dynamic.html';document.body.append(frame)
      })`);
      const demo=expr=>web(`(()=>{const w=document.querySelector('#dynamic').contentWindow,d=w.document;return ${expr}})()`);
      await panelEval('scan().then(()=>true)');
      await observe(async()=>await text('#status')==='识别完成','动态表单初始识别');
      const initial=await text('#total');
      assert.equal(initial,'11');
      await clickPanel('#scan-resume');
      await observe(async()=>await panelEval('!document.querySelector("#task").hidden'),'探索进度');
      await clickPanel('#pause');
      await delay(550);
      const paused=await demo('w.changes');
      await delay(400);
      assert.equal(await demo('w.changes'),paused);
      await clickPanel('#cancel');
      await observe(async()=>await text('#status')==='已停止','取消探索');
      await clickPanel('#scan-resume');
      await observe(async()=>await text('#status')==='识别完成','探索重绘、折叠、异步表单',35000);
      console.log('动态探索',await text('#feedback'),await text('#warnings'));
      assert.equal(await text('#total'),'57');
      const rows=()=>demo(`Object.fromEntries(['projects','work','education','awards','certs','skills','languages'].map(id=>[id,[...d.querySelectorAll('#'+id+' [data-repeat-row]')].map(row=>Array.from(row.querySelectorAll('input,textarea,select'),el=>el.value))]))`);
      assert.deepEqual(Object.values(await rows()).map(a=>a.length),[3,2,2,3,2,1,1]);
      assert.match(await text('#warnings'),/技能.*仍差 1/);
      assert.equal(await demo('w.unsafe'),0);
      await clickPanel('#bridge-send');
      await observe(async()=>await text('#bridge-feedback')==='识别结果已发送到桌面应用','动态表单发送');
      await prepare();
      await clickPanel('#fill-pull');
      await observe(async()=>/已填写/.test(await text('#fill-status')),'填写动态表单',16000);
      console.log('填写报告',await text('#report'));
      const actual=await rows();
      assert.deepEqual(actual.projects,fakeProfile.projects.map(p=>[p.name,p.role,p.start_date,p.end_date,p.description[0],p.technologies[0]]));
      assert.deepEqual(actual.work,fakeProfile.experience.map(p=>[p.company,p.position,p.description[0]]));
      assert.deepEqual(actual.education,[['虚构大学','学士','计算机'],['第二测试大学','本科','地理信息科学']]);
      assert.deepEqual(actual.awards,fakeProfile.awards.map(p=>[p.name,p.issuer,p.date,p.description]));
      assert.deepEqual(actual.certs,fakeProfile.certifications.map(p=>[p.name,p.issuer,p.date]));
      assert.deepEqual(actual.skills,[['JavaScript']]);assert.deepEqual(actual.languages,[['英语','熟练']]);
      assert.deepEqual(await demo(`[w.unsafe,d.querySelector('#salary').value,!!d.querySelector('#conditional')]`),[0,'',true]);
      for(const reason of ['官网校验未通过','重新渲染后内容丢失','新增字段','必填项未填写','请在官网亲自确认'])assert.ok((await text('#fields')).includes(reason),reason);
      const changes=await demo('w.changes');
      await clickPanel('#scan');
      await observe(async()=>await text('#total')==='58','条件字段纳入正式扫描',12000);
      assert.equal(await demo('w.changes'),changes,'重扫没有重复点击');
      assert.equal(await panelEval('pageMap.field_catalog.length'),58);
      assert.equal(await demo('w.unsafe'),0);
      await web(`new Promise(resolve=>{const frame=document.querySelector('#dynamic');frame.onload=()=>resolve(true);frame.src='/competitions.html'})`);
      await panelEval('scan().then(()=>true)');
      await observe(async()=>await text('#total')==='0','空竞赛模块');
      assert.equal(await demo('w.added'),0);
      await clickPanel('#scan-resume');
      await observe(async()=>await text('#status')==='识别完成','空竞赛到三段异步重绘',14000);
      console.log('竞赛探测',await text('#feedback'),await text('#warnings'));
      assert.equal(await demo('w.added'),3);
      assert.equal(await text('#total'),'6');
      assert.match(await text('#fields'),/竞赛3 段 · 6 项/);
      await clickPanel('#bridge-send');
      await observe(async()=>await text('#bridge-feedback')==='识别结果已发送到桌面应用','发送竞赛模块');
      await prepare();
      await clickPanel('#fill-pull');
      await observe(async()=>/已填写/.test(await text('#fill-status')),'动态竞赛下拉与描述',13000);
      const contests=()=>demo(`Array.from(d.querySelectorAll('input,textarea'), n=>n.value)`);
      const contestValues=await contests();
      console.log('竞赛回读', contestValues);
      assert.deepEqual(contestValues,['示范数据大赛','国家级；银奖；获奖时间：2025-01；颁奖单位：颁奖机构1；获奖说明1','虚构分析竞赛','一等奖；获奖时间：2025-02；颁奖单位：颁奖机构2；获奖说明2','','']);
      assert.match(await text('#fields'),/未确认竞赛名称/);
      await clickPanel('#scan-resume');
      await observe(async()=>await text('#status')==='识别完成','重扫不再增加竞赛栏位');
      assert.equal(await demo('w.added'),3);
      assert.equal(await demo('w.unsafe'),0);
      console.log('通过：竞赛空模块、重复增栏、动态下拉、精确奖级与日期、无匹配不填描述、重扫不增行');
      await web(`document.querySelector('#dynamic').remove();kept.forEach(n=>n.hidden=false)`);
      await clickPanel('#scan-resume');
      await observe(async()=>await text('#total')==='16','恢复静态页',8000);
      console.log('通过：动态表单逐条核对，条件字段、校验失败、内容回滚、容量不足、暂停和取消');
      await window.getByText('查看匹配依据与官网原题').click();
      await window.getByText('简历覆盖情况').click();
      await window.locator('.match-coverage').getByText('项目经历',{exact:true}).click();
      await window.getByText(/虚构项目/).first().waitFor();
      const currentMaster = await fetch(`${target}/api/resume/profile`).then(r => r.json());
      assert.deepEqual(currentMaster.profile, fakeProfile);
      await window.getByRole('button', { name: '取消本次任务' }).click();
      await window.getByRole('button', { name: '确认取消' }).click();
      await window.getByText('本次匹配已取消。', { exact: true }).waitFor();
      await window.getByRole('link', { name: '工作台', exact: true }).first().click();
      await firstJob.waitFor();
      console.log('通过：Electron 匹配本地招聘表单；支持刷新恢复、修改答案、反向覆盖及取消；主简历未改写');
      await card.getByRole('button', { name: '刷新状态' }).click();
      await card.getByRole('button', { name: '清除全部识别结果' }).click();
      await window.getByRole('button', { name: '确认清除' }).click();
      await card.getByText('暂未收到识别结果。', { exact: true }).waitFor({ timeout: 5000 });
      assert.equal((await (await api('/latest')).json()), null);
      await stopBackend();
      await panelStatus(text, '桌面服务未启动');
      await card.getByRole('status').filter({ hasText: /^桌面服务未启动$/ }).waitFor({ timeout: 10000 });
      await startBackend();
      await panelStatus(text, '已连接');
      assert.equal((await (await api('/latest')).json()), null);
      console.log('通过：桌面刷新和清除有效；FastAPI 关闭时扩展与桌面均提示，重启后心跳恢复，旧结果未落盘');
    },
    async afterChromeClosed() {
      await observe(async () => !(await (await api('/status')).json()).connected, 'Chrome 关闭后断开');
      await card.getByRole('status').filter({ hasText: /^未连接$/ }).waitFor({ timeout: 6000 });
      console.log('通过：Chrome 关闭后 FastAPI 与 Electron 均检测到断开');
    },
  };
}

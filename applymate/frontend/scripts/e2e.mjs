import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium, _electron as electron } from 'playwright'

const front = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)
const mode = process.argv.find((arg) => arg.startsWith('--desktop='))?.split('=')[1]
assert.ok(!mode || mode === 'dev' || mode === 'production')
const root = resolve(front, '..')
const tmp = await mkdtemp(join(tmpdir(), 'applymate-e2e-'))
const dbPath = join(tmp, 'test.sqlite3')
const bridgeToken = randomBytes(32).toString('hex')
const python = join(root, '.venv/bin/python')
const children = []
const logs = []
let browser
let desktop
let upstream
let modelCalls = 0

function stubProfile(name) {
  return {
    personal_info: { name, email: null, phone: null, location: null, linkedin: null, website: null },
    summary: `${name} summary`,
    education: [], experience: [], projects: mode ? [{ name: '校园助手', role: null, start_date: '2025-01', end_date: null, description: ['维护选课提醒'], technologies: [] }] : [], skills: ['Python'],
    certifications: [], awards: mode ? [{ name: '优秀作品奖', issuer: '青屿大学', date: null, description: null }] : [], languages: [],
    additional_sections: [{ title: 'Activities', content: ['Keep this original detail.'] }],
  }
}

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

async function freePort() {
  const probe = createServer()
  const port = await listen(probe)
  await new Promise((done) => probe.close(done))
  return port
}

function start(label, command, args, cwd, env) {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  children.push(child)
  for (const pipe of [child.stdout, child.stderr]) {
    pipe.on('data', (chunk) => logs.push(`${label}: ${chunk}`))
  }
  child.on('error', (error) => logs.push(`${label}: ${error.message}`))
}

async function waitFor(url) {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(500) })).ok) return
    } catch { /* the process is still starting */ }
    await setTimeout(150)
  }
  throw new Error(`Service did not start: ${url}`)
}

try {
  const docs = spawnSync(python, ['-c', `
import sys
from pathlib import Path
import pymupdf
from docx import Document
folder = Path(sys.argv[1])
for filename, text in [("first.pdf", "First Fixture"), ("fail.pdf", "Fail Fixture")]:
    with pymupdf.open() as pdf:
        pdf.new_page().insert_text((64, 64), text)
        pdf.save(folder / filename)
doc = Document()
doc.add_paragraph("Second Fixture")
doc.save(folder / "second.docx")
with pymupdf.open() as pdf:
    page = pdf.new_page(width=510, height=140)
    page.insert_text((20, 55), "技术产品经理", fontname="china-s", fontsize=24)
    page.insert_text((20, 100), "Python and SQL", fontsize=24)
    page.get_pixmap(matrix=pymupdf.Matrix(2,2)).save(folder / "jd.png")
`, tmp], { cwd: root, encoding: 'utf8' })
  assert.equal(docs.status, 0, docs.stderr)

  upstream = createServer(async (request, response) => {
    try {
      assert.equal(request.url, '/v1/chat/completions')
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const { messages, stream } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const input = JSON.parse(messages[1].content)
      if (input.coach) {
        const fixtures={
          bank:()=>({questions:Array.from({length:input.count},(_,i)=>({text:`如何做数据清洗？场景 ${i+1}`,category:'技术问题',ability:'数据分析',reason:'从项目复盘数据流程',requirement:input.jd,paths:['skills'],priority:'高',credibility:'依据较强',followups:['如何衡量？'],draft:{approach:'结合自身经验',answer:'我会使用 {{skills}}。',advice:'举例说明'}}))}),
          chat:()=>({text:'结合预约项目举例。'}),
          turn:()=>({feedback:'可以说明日志字段。',quote:'去重',followup:'如何去重？'}),
          report:()=>({summary:'先讲清业务目标。',scores:input.dimensions.map((_,i)=>['清楚','具体','略短','补充细节',i===5?1:0]),strong:[0],improve:[1],retry:[1],knowledge:['日志清洗'],next_time:'说明判定依据。'}),
        }
        if(input.coach==='chat' && stream) {
          response.writeHead(200,{'Content-Type':'text/event-stream'})
          const event=(content,finish_reason=null)=>`data: ${JSON.stringify({choices:[{index:0,delta:{content},finish_reason}]})}\n\n`
          response.write(event('结合预约'))
          await setTimeout(650)
          response.end(event('项目举例。','stop')+'data: [DONE]\n\n');return
        }
        const content=JSON.stringify(fixtures[input.coach]())
        response.setHeader('Content-Type','application/json')
        response.end(JSON.stringify({choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content}}]}));return
      }
      if (input.materials) {
        const content = JSON.stringify({questions:[{text:'如何验证需求？', answer:'访谈用户。', category:'产品分析',tags:['调研']}],summary:'关注需求验证。'})
        response.setHeader('Content-Type','application/json')
        response.end(JSON.stringify({choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content}}]}))
        return
      }
      if (input.jd || input.fields) {
        const data = input.jd ? { items: [
          { requirement: 'Python', status: 'matched', path: 'skills', quote: 'Python', suggestion: '' },
          { requirement: 'SQL', status: 'missing', path: '', quote: '', suggestion: '如有，请补充 SQL 项目。', question: '你用 SQL 解决过什么实际问题？' },
        ] } : { categories: { field_001: 'personal', field_002: 'personal' } }
        response.setHeader('Content-Type', 'application/json')
        response.end(JSON.stringify({ choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(data) } }] }))
        return
      }
      const text = input.resume_text
      modelCalls++
      response.setHeader('Content-Type', 'application/json')
      if (text.includes('Fail Fixture')) {
        response.statusCode = 503
        response.end(JSON.stringify({ error: { message: 'Mock Qwen unavailable' } }))
        return
      }
      const name = text.includes('Second Fixture') ? 'Second Fixture' : 'First Fixture'
      assert.ok(text.includes(name))
      response.end(JSON.stringify({
        id: 'mock-completion', created: 1, model: 'mock-qwen', object: 'chat.completion',
        choices: [{
          index: 0, finish_reason: 'stop',
          message: { role: 'assistant', content: JSON.stringify(stubProfile(name)) },
        }],
      }))
    } catch (error) {
      logs.push(`Mock Qwen: ${error.message}`)
      response.statusCode = 500
      response.end()
    }
  })
  const qwenPort = await listen(upstream)
  const apiPort = await freePort()
  const webPort = await freePort()
  const backend = `http://127.0.0.1:${apiPort}`
  const website = `http://127.0.0.1:${webPort}`
  const profileURL = `${backend}/api/resume/profile`
  start('FastAPI', python, ['-m', 'uvicorn', 'api:app', '--host', '127.0.0.1', '--port', String(apiPort)], root, {
    RESUME_DB_PATH: dbPath, APPLYMATE_BRIDGE_TOKEN: bridgeToken, DASHSCOPE_API_KEY: 'test-key-not-a-secret', DASHSCOPE_MODEL: 'mock-qwen',
    DASHSCOPE_BASE_URL: `http://127.0.0.1:${qwenPort}/v1`, NO_PROXY: '127.0.0.1,localhost',
    LANGSMITH_TRACING: 'false', LANGCHAIN_TRACING_V2: 'false', PYTHONDONTWRITEBYTECODE: '1',
  })
  if (mode !== 'production') {
    start('Vite', process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], front, {
      APPLYMATE_API_TARGET: backend,
    })
  }
  await Promise.all([waitFor(`${backend}/api/health`), ...(mode === 'production' ? [] : [waitFor(website)])])
  const master = async () => {
    const response = await fetch(profileURL)
    const body = await response.json()
    assert.equal(response.status, 200, JSON.stringify(body))
    return body
  }
  let page
  if (mode) {
    const { ELECTRON_RUN_AS_NODE: _node, APPLYMATE_DESKTOP_DEV_ORIGIN: _origin, ...env } = process.env
    desktop = await electron.launch({
      executablePath: require('electron'), args: [`--user-data-dir=${join(tmp, 'electron')}`, '.'], cwd: front,
      env: {
        ...env, APPLYMATE_API_TARGET: backend, APPLYMATE_BRIDGE_TOKEN: bridgeToken,
        ...(mode === 'dev' ? { APPLYMATE_DESKTOP_DEV_ORIGIN: website } : {}),
      },
    })
    page = await desktop.firstWindow()
  } else {
    browser = await chromium.launch({ channel: process.env.APPLYMATE_BROWSER_CHANNEL || 'chrome' })
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  }
  page.setDefaultTimeout(8_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('dialog', (dialog) => dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss())
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const see = (text) => page.getByText(text, { exact: true }).first().waitFor()
  const section = (name) => page.getByRole('region', { name, exact: true })
  const file = (name) => page.getByLabel('简历文件').setInputFiles(join(tmp, name))
  const archive = () => page.getByRole('dialog', { name: '版本历史' })
  const openVersion = (id) => archive().getByRole('button', { name: new RegExp(`^版本 ${id} `) }).click()

  if (mode) {
    const expectedOrigin = mode === 'production' ? 'applymate://workspace' : website
    await page.getByRole('heading', { name: '工作台', exact: true }).waitFor()
    const windowVisible = await desktop.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win.isVisible()) await new Promise((resolve) => win.once('show', resolve))
      const visible = win.isVisible()
      win.hide()
      return visible
    })
    assert.ok(windowVisible)
    await see('后端已连接')
    assert.equal(page.url(), `${expectedOrigin}/`)
    assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN')
    const environment = await page.evaluate(async () => ({
      app: await window.applymateDesktop.getAppInfo(),
      exposed: Object.keys(window.applymateDesktop),
      canRequire: typeof require !== 'undefined',
      hasProcess: typeof process !== 'undefined',
      canRequestFiles: typeof window.ipcRenderer !== 'undefined',
    }))
    assert.equal(environment.app.name, 'ApplyMate')
    assert.deepEqual(environment.exposed, [
      'getAppInfo', 'exportCareer', 'saveResumeCopy', 'getChromeStatus', 'getChromeLatest', 'getChromeJobs', 'getChromeJob',
      'prepareChromeFill', 'editChromeJob', 'deleteChromeJob', 'clearChromeLatest',
    ])
    assert.equal(await page.evaluate(async () => (await window.applymateDesktop.getChromeJob('../../health')).ok), false)
    assert.equal(await page.evaluate(async () => (await window.applymateDesktop.getChromeStatus()).data?.connected), false)
    assert.equal(environment.canRequire || environment.hasProcess || environment.canRequestFiles, false)
    const preferences = await desktop.evaluate(({ BrowserWindow, Menu }) => {
      const win = BrowserWindow.getAllWindows()[0]
      const { nodeIntegration, contextIsolation, sandbox } = win.webContents.getLastWebPreferences()
      return { nodeIntegration, contextIsolation, sandbox, size: win.getSize(), minSize: win.getMinimumSize(),
        labels: Menu.getApplicationMenu().items.map((item) => item.label) }
    })
    assert.equal(preferences.nodeIntegration, false)
    assert.equal(preferences.contextIsolation, true)
    assert.equal(preferences.sandbox, true)
    assert.deepEqual(preferences.minSize, [760, 620])
    assert.ok(preferences.size[0] >= 1150 && preferences.size[1] >= 720)
    assert.deepEqual(preferences.labels, ['ApplyMate', '编辑', '显示', '窗口'])

    assert.equal(await page.evaluate(() => window.open('https://example.invalid/') === null), true)
    if (mode === 'production') {
      assert.equal(await page.evaluate(async () => (await fetch('/api/not-allowlisted')).status), 404)
    }

    const sendJob = async (number, company, jobTitle) => {
      const fields = ['姓名', '联系电话', '项目名称', '请输入在项目中担任的角色', '选择日期', '选择日期', '获奖时间'].map((label, index) => ({
        field_key: `field_00${index + 1}`, label, type: 'text', required: true, placeholder: null, name: null,
        id: null, group: null, options: [], label_source: 'label', confidence: 0.99,
        locator: { steps: [{ kind: 'element', selector: `input:nth-of-type(${index + 1})` }] },
      }))
      const response = await fetch(`${backend}/api/integration/chrome/scan`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${bridgeToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'scan_result', request_id: `test-scan-${number}`,
          payload: {
            page: { url: `https://example.test/jobs/${number}`, domain: 'example.test', title: '招聘页', company, job_title: jobTitle },
            fields, summary: { total: fields.length, required: fields.length, optional: 0, unidentified: 0 }, warnings: [],
          },
        }),
      })
      assert.equal(response.status, 200, await response.text())
    }
    await sendJob(1, '测试原公司', '测试原岗位')
    await sendJob(2, '另一家公司', '保留岗位')
    const originalJob = page.getByRole('article', { name: '测试原公司 · 测试原岗位' })
    const updatedJob = page.getByRole('article', { name: '测试新公司 · 测试新岗位' })
    await originalJob.getByRole('button', { name: '编辑岗位' }).click()
    const editJob = page.getByRole('dialog', { name: '编辑岗位' })
    const companyInput = editJob.getByRole('combobox', { name: '公司名称' })
    const titleInput = editJob.getByRole('combobox', { name: '岗位名称' })
    await companyInput.fill('')
    const ime = await page.context().newCDPSession(page)
    await ime.send('Input.imeSetComposition', { text: 'teng', selectionStart: 4, selectionEnd: 4 })
    assert.equal(await editJob.getByRole('listbox').count(), 0)
    await ime.send('Input.insertText', { text: '腾' })
    await ime.detach()
    await editJob.getByRole('option', { name: '腾讯', exact: true }).click()
    assert.equal(await companyInput.inputValue(), '腾讯')
    await titleInput.fill('技')
    await editJob.getByRole('option', { name: '技术产品经理' }).waitFor()
    await titleInput.press('ArrowDown')
    await titleInput.press('Enter')
    assert.equal(await titleInput.inputValue(), '技术产品经理')
    await titleInput.fill('产')
    await editJob.getByRole('option', { name: '产品经理', exact: true }).waitFor()
    await titleInput.press('Escape')
    assert.equal(await editJob.getByRole('listbox').count(), 0)
    await companyInput.fill('tencent')
    await editJob.getByRole('option', { name: '腾讯', exact: true }).waitFor()
    await companyInput.fill('另')
    await editJob.getByRole('option', { name: '另一家公司' }).waitFor()
    await companyInput.fill('测试新公司')
    await titleInput.fill('测试新岗位')
    await click('保存修改')
    await updatedJob.waitFor()
    await sendJob(1, '测试原公司', '测试原岗位')
    await page.reload()
    await updatedJob.getByRole('button', { name: /测试新岗位/ }).click()
    await page.getByRole('heading', { name: '测试新岗位' }).waitFor()
    await click('删除岗位')
    const deleteJob = page.getByRole('dialog', { name: '删除岗位？' })
    await deleteJob.getByRole('button', { name: '取消' }).click()
    await page.getByRole('heading', { name: '测试新岗位' }).waitFor()
    await click('删除岗位')
    await click('确认删除')
    await see('已删除该岗位。')
    assert.equal(await updatedJob.count(), 0)
    await page.getByRole('article', { name: '另一家公司 · 保留岗位' }).waitFor()

    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的简历' }).click()
    await page.getByRole('heading', { name: '主简历' }).waitFor()
    await see('后端已连接')
    assert.equal(page.url(), `${expectedOrigin}/my-resume`)
    await page.reload()
    await page.getByRole('button', { name: '上传简历', exact: true }).waitFor()
    if (process.platform === 'darwin') {
      const legacy = spawnSync('/usr/bin/textutil', ['-convert', 'doc', '-stdout', join(tmp, 'second.docx')])
      assert.equal(legacy.status, 0)
      const [picker] = await Promise.all([page.waitForEvent('filechooser'), click('上传简历')])
      const accepted = (await picker.element().getAttribute('accept')).split(',')
      for (const extension of ['.pdf', '.doc', '.docx']) assert.ok(accepted.includes(extension))
      await picker.setFiles({ name: '简历.DOC', mimeType: 'application/msword', buffer: legacy.stdout })
      await see('检查解析结果')
      await section('个人信息').getByText('Second Fixture', { exact: true }).waitFor()
      assert.equal(await master(), null)
      await click('放弃草稿')
      await page.getByRole('dialog').getByRole('button', {name: '放弃草稿'}).click()
      await see('上传你的第一份简历')
      console.log('通过：Electron 主简历选择 Word 97–2003 DOC，解析为草稿并放弃，不写入主简历。')
    }
    await file('first.pdf')
    await see('检查解析结果')
    await section('个人信息').getByText('First Fixture', { exact: true }).waitFor()
    assert.equal(await master(), null)
    await click('保存为主简历')
    await click('确认保存')
    await see('主简历已保存为版本 1。')
    await file('second.docx')
    const compare = page.getByRole('dialog', { name: '查看差异' })
    await compare.getByText('Second Fixture', { exact: true }).waitFor()
    assert.equal((await master()).profile.personal_info.name, 'First Fixture')
    await compare.getByRole('button', { name: '关闭弹窗' }).click()
    await click('保存为主简历')
    await click('确认保存')
    await see('主简历已保存为版本 2。')
    await click('版本历史')
    await openVersion(1)
    await archive().getByText('First Fixture', { exact: true }).waitFor()
    await click('恢复')
    await click('确认恢复')
    await see('已恢复版本 1，并保存为版本 3。')
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '简历匹配' }).click()
    await page.waitForFunction(() => document.querySelector('#match-job')?.selectedOptions[0]?.textContent?.includes('保留岗位'))
    await click('添加 JD')
    const jdText = page.getByLabel('岗位职责与任职要求')
    await jdText.fill('岗位要求')
    if (process.platform === 'darwin') {
      await page.getByLabel('JD 截图').setInputFiles(join(tmp, 'jd.png'))
      await page.getByRole('button', { name: '添加截图' }).waitFor({ timeout: 60000 })
      assert.match(await jdText.inputValue(), /岗位要求[\s\S]+Python and SQL/)
    } else await jdText.fill('岗位要求：Python and SQL')
    await click('用于本次匹配')
    await click('开始匹配')
    await page.locator('#match-answer').fill('12345678900')
    assert.equal(await page.locator('#experience-answer').count(), 0)
    await click('确认答案')
    const answer = async (question, value) => {
      await page.locator('.match-question-label').filter({ hasText: question }).waitFor()
      await page.locator('#match-answer').fill(value)
      await click('确认答案')
    }
    await answer('你在「校园助手」项目中担任什么角色？', '开发者')
    await page.locator('.fact-context').getByText('项目角色：开发者').waitFor()
    await page.reload()
    await answer('你什么时候结束了对「校园助手」项目的参与？', '2025-05')
    await answer('你是什么时候获得「优秀作品奖」的？', '2025-08')
    await see('没有待回答的问题了。可以核对回答，制作投递简历。')
    await page.reload()
    await see('开发者')
    await click('制作投递简历')
    const copy = page.getByRole('dialog', { name: '制作投递简历' })
    assert.equal(await copy.getByText('我已在官网投递').count(),0)
    await see('已排为 1 页')
    assert.equal(await copy.locator('select, textarea').count(), 0)
    const details = copy.locator('.copy-details')
    assert.equal(await details.getAttribute('open'), null)
    await details.getByText('已自动合并 4 项 · 查看明细').click()
    await details.getByText('项目经历 · 校园助手 · 项目角色', { exact: true }).waitFor()
    await details.getByText('开发者', { exact: true }).waitFor()
    await copy.locator('img').evaluate(img => img.decode())
    await desktop.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, join(tmp, 'copy.pdf'))
    await click('确认导出 PDF')
    await copy.getByText('我已在官网投递').waitFor()
    await see('已导出简历副本。')
    const testCopy = spawnSync(python, ['-c', `
import pymupdf, sys
with pymupdf.open(sys.argv[1]) as doc:
    text = ''.join(doc[0].get_text().split())
    assert len(doc) == 1 and '校园助手开发者2025-01' in text and '2025-05' in text and '优秀作品奖青屿大学2025-08' in text and '12345678900' in text
`, join(tmp, 'copy.pdf')], {cwd: root, encoding: 'utf8'})
    assert.equal(testCopy.status, 0, testCopy.stderr)
    assert.equal((await master()).profile.personal_info.phone, null)
    await copy.getByLabel('简历原版文件').setInputFiles(join(tmp, 'second.docx'))
    await copy.getByRole('button', {name: '确认导出 DOCX'}).waitFor()
    await copy.getByText('原件：second.docx').waitFor()
    await copy.getByRole('button', {name: '导出单页 PDF'}).waitFor()
    assert.equal(await copy.locator('img').count(), 1)
    await desktop.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, join(tmp, 'word-copy.pdf'))
    await click('导出单页 PDF')
    await see('已导出简历副本。')
    await copy.getByLabel('简历原版文件').setInputFiles(join(tmp, 'first.pdf'))
    await copy.getByText('原件：first.pdf').waitFor()
    assert.equal(await copy.locator('img').count(), 1)
    assert.equal(await copy.getByRole('button', {name: '确认导出 DOCX'}).count(), 0)
    await click('自动排版 A4')
    await see('已排为 1 页')
    await copy.getByRole('button', { name: '关闭', exact: true }).click()
    await page.locator('#match-job').selectOption('jd')
    await click('添加 JD')
    await jdText.fill('要求 Python 和 SQL')
    await click('用于本次匹配')
    await click('开始匹配')
    await see('匹配报告已保存。')
    await page.locator('#experience-answer').waitFor()
    await click('跳过')
    await see('已跳过')
    await click('重新回答')
    await page.locator('#experience-answer').fill('参与搭建内部统计平台')
    await click('保存回答')
    await see('回答已保存。')
    await click('制作投递简历')
    await copy.getByText('已自动合并 1 项 · 查看明细').click()
    await copy.getByText('补充信息 · 岗位相关经历', {exact: true}).waitFor()
    await copy.getByText('参与搭建内部统计平台', {exact: true}).waitFor()
    await copy.getByRole('button', { name: '关闭', exact: true }).click()
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(830, 650))
    await page.waitForFunction(() => innerWidth <= 850)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(errors, [])
    assert.equal(modelCalls, process.platform === 'darwin' ? 3 : 2)
    const navTo = async (name) => page.getByRole('navigation', {name:'主导航'}).getByRole('link',{name,exact:true}).click()
    await navTo('工作台')
    await page.getByRole('article', {name:'另一家公司 · 保留岗位'}).getByRole('button',{name:/保留岗位/}).click()
    await page.getByText('加入投递管理').click()
    await click('保存投递')
    await see('从浏览器获取岗位')
    await click('新建投递')
    await page.getByLabel('公司名称').fill('星海科技')
    await page.getByLabel('岗位名称').fill('运营经理')
    await click('保存投递')
    await see('发现岗位')
    await page.getByLabel('当前投递状态').selectOption('面试中')
    await see('待准备 → 面试中')
    await click('记录事件')
    await page.getByLabel('事件名称').selectOption('自定义事件')
    await page.getByLabel('自定义名称').fill('准备作品集')
    await click('保存事件')
    await see('准备作品集')
    await page.reload()
    await see('准备作品集')
    await page.getByText('＋ 关联新面试资料').click()
    await page.getByLabel('资料标题').fill('初试笔记')
    await page.getByLabel('原始内容').fill('问题：如何验证需求？我回答：访谈用户。')
    await click('保存到本机')
    await click('添加附件')
    await click('上传 Word')
    await page.locator('input[type=file]').setInputFiles(join(tmp, 'second.docx'))
    await click('保存到本机')
    await see('Second Fixture')
    await click('用 Qwen 整理')
    await click('确认发送文字并整理')
    await page.getByLabel('问题原文').waitFor()
    assert.equal((await (await fetch(`${backend}/api/career/questions`,{headers:{'X-ApplyMate-Workspace':'1'}})).json()).length,0)
    await page.getByLabel('个人复盘原文').fill('多问原因')
    await page.getByLabel('问题原文').fill('如何验证用户需求？')
    await click('确认保存到资料库')
    await see('已确认入库，可在问题知识库中搜索。')
    await page.reload()
    await see('已确认资料')
    await click('‹ 返回资料库')
    await click('问题知识库 · 1')
    await page.getByPlaceholder('搜索公司、岗位或问题').fill('星海')
    await page.getByLabel('按标签筛选').selectOption('调研')
    await page.locator('summary').filter({hasText:'如何验证用户需求？'}).click()
    await see('复盘：多问原因')
    await click('查看来源：初试笔记')
    await see('Second Fixture')
    const exported = join(tmp, 'career.json')
    await desktop.evaluate(({dialog}, filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath})},exported)
    await click('导出求职资料')
    await page.getByRole('button',{name:'导出求职资料', disabled:false}).waitFor()
    const archiveData = JSON.parse(await readFile(exported,'utf8'))
    assert.equal(archiveData.records[0].reviewed.questions[0].text,'如何验证用户需求？')
    assert.equal(archiveData.applications.length,2)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(errors, [])
    console.log(`通过：${mode} 投递、时间线、关联资料、Word 上传、AI 审核、刷新恢复与题库筛选。`)
    await page.getByRole('link',{name:'投递管理',exact:true}).click()
    await page.getByText('运营经理',{exact:false}).first().click()
    await page.getByText('面试准备与练习记录').click()
    await page.getByLabel('岗位描述（JD）').fill('清洗预约日志')
    await page.getByLabel('题目数量').selectOption('2')
    await click('生成专属面试题')
    await see('编辑答案')
    await click('编辑答案')
    await page.getByLabel('练习答案').fill('按唯一标识去重。')
    await click('保存新版本')
    await see('按唯一标识去重。')
    if (process.env.APPLYMATE_COACH_SHOTS) await page.screenshot({path:join(process.env.APPLYMATE_COACH_SHOTS,'bank.png')})
    await click('自由练习')
    await page.getByLabel('我的回答').fill('按天去重。');await click('提交回答')
    await see('自由练习反馈');await see('按唯一标识去重。')
    await click('AI 问答')
    await page.getByLabel('向教练提问').fill('如何准备？')
    await click('发送')
    await page.locator('.coach-bubble[aria-busy=true] .coach-copy').filter({hasText:/^结合预约$/}).waitFor({timeout:4000})
    await see('结合预约项目举例。');await click('保存到笔记');await see('准备笔记 · 1')
    await click('模拟面试');await click('开始模拟面试')
    await page.getByLabel('我的回答').fill('我会去重。');await click('提交回答');await see('如何去重？')
    await page.reload();await see('如何去重？')
    assert.equal(await page.getByText('按唯一标识去重。').count(),0)
    await page.getByLabel('我的回答').fill('比较请求编号。');await click('提交回答')
    await page.getByText('已保存 2 条回答').waitFor()
    await page.getByLabel('我的回答').fill('复查重复数据。');await click('提交回答');await see('模拟面试报告')
    assert.equal(await page.locator('.coach-ratings details').count(),6)
    if (process.env.APPLYMATE_COACH_SHOTS) await page.screenshot({path:join(process.env.APPLYMATE_COACH_SHOTS,'report.png')})
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(errors,[])
    console.log(`通过：${mode} 面试教练、答案编辑、笔记、追问、中断恢复、六维报告。`)
    await navTo('简历匹配')
    await page.getByRole('button',{name:/保留岗位/}).click()
    await click('我已在官网投递')
    await see('完成网申')
    assert.equal(await page.getByLabel('当前投递状态').inputValue(),'已投递')
    const submissionURL=page.url()
    const existing=await (await fetch(`${backend}/api/career/applications`,{headers:{'X-ApplyMate-Workspace':'1'}})).json()
    assert.equal(existing.length,2)
    await page.getByText('面试准备与练习记录').click()
    await see('已自动带入岗位 JD')
    await page.waitForFunction(() => document.querySelector('.coach-setup textarea:not(:disabled)')?.value)
    assert.match(await page.getByLabel('岗位描述（JD）').inputValue(),/Python|技术产品经理/)
    await page.getByRole('button',{name:'关闭弹窗'}).click()
    await page.getByText('‹ 返回投递详情').click()
    await click('记录面试进度')
    await page.getByLabel('面试方式').fill('视')
    await page.getByRole('option',{name:'视频面试'}).click()
    await click('预约一面');await see('预约一面')
    await click('参加一面');await click('参加一面并记录')
    await page.getByText('录音文件 · 最大 100 MB').waitFor()
    assert.match(await page.getByLabel('资料标题').inputValue(),/另一家公司 · 保留岗位 · 一面/)
    assert.ok(await page.getByLabel('关联投递').isDisabled())
    await click('输入文字');await page.getByLabel('原始内容').fill('第一轮面试记录')
    await click('保存到本机');await see('资料已保存在本机。')
    await click('手动整理')
    assert.equal(await page.getByLabel('面试轮次').inputValue(),'一面')
    assert.equal(await page.getByLabel('面试方式').inputValue(),'视频面试')
    await click('取消编辑')
    await page.getByText('投递时间线',{exact:true}).click()
    await see('参加一面');assert.equal(page.url(),submissionURL)
    await page.getByText('查看面试记录',{exact:true}).click();await see('第一轮面试记录')
    assert.deepEqual(errors,[])
    console.log(`通过：${mode} 官网投递确认、复用同名岗位、自动带入 JD、预约与参加一面、资料上传入口与时间线回链。`)
    const blocked = await desktop.evaluate(async ({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      const before = contents.getURL()
      const attempt = new Promise((resolve) => {
        contents.once('will-frame-navigate', (event) => resolve(event.defaultPrevented))
      })
      void contents.executeJavaScript("location.href = 'https://example.invalid/'").catch(() => {})
      const canceled = await Promise.race([attempt, new Promise((resolve) => setTimeout(() => resolve(false), 1500))])
      return canceled && contents.getURL() === before
    })
    assert.ok(blocked)
    console.log(`通过：Electron ${mode} 窗口、岗位编辑和删除、简历保存和恢复、按项目和奖项补充、PDF 导出、JD 文字与截图、单独匹配 JD 和报告重载。`)
  } else {
    await page.goto(website)
    await see('后端已连接')
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的简历' }).click()
    await page.getByRole('heading', { name: '主简历' }).waitFor()
    await page.getByRole('button', { name: '上传简历', exact: true }).waitFor()
    assert.equal(await master(), null)
    await page.getByLabel('简历文件').setInputFiles({ name: 'bad.txt', mimeType: 'text/plain', buffer: Buffer.from('bad') })
    await see('请选择 PDF 或 Word（DOC、DOCX）简历。')
    assert.equal(modelCalls, 0)
    await file('first.pdf')
    await see('检查解析结果')
    assert.equal(await master(), null)
    await click('编辑个人信息')
    await page.getByRole('textbox', { name: '姓名', exact: true }).fill('Edited Example')
    await click('编辑教育经历')
    await click('添加教育经历')
    await page.getByLabel('学校',{exact:true}).fill('Sample School')
    await click('编辑工作经历')
    await click('添加工作经历')
    await page.getByLabel('公司',{exact:true}).fill('Sample Studio')
    await click('编辑项目经历')
    await click('添加项目经历')
    await page.getByRole('textbox', { name: '项目名称', exact: true }).fill('Temporary')
    await click('删除项目经历 1')
    await click('添加项目经历')
    await page.getByRole('textbox', { name: '项目名称', exact: true }).fill('Sample Project')
    await click('编辑技能')
    await click('添加技能')
    await page.getByLabel('技能 2',{exact:true}).fill('SQL')
    await click('删除技能 1')
    await page.reload()
    await see('Edited Example')
    await see('Sample School')
    await see('Sample Studio')
    await see('Sample Project')
    await see('Keep this original detail.')
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('link', { name: '工作台' }).click()
    await page.getByRole('heading', { name: '工作台' }).waitFor()
    await nav.getByRole('link', { name: '我的简历' }).click()
    await see('Edited Example')
    await click('保存为主简历')
    await click('取消')
    assert.equal(await master(), null)
    const rejectedSave = async (route) => {
      if (route.request().method() === 'PUT') {
        await route.fulfill({ status: 503, json: { error: { code: 'RESUME_DB_WRITE_FAILED' } } })
      } else await route.continue()
    }
    await page.route('**/api/resume/profile', rejectedSave)
    await click('保存为主简历')
    await click('确认保存')
    await see('无法保存简历，请重试。 草稿仍然保留。')
    assert.equal(await master(), null)
    await page.unroute('**/api/resume/profile', rejectedSave)
    await click('确认保存')
    await see('主简历已保存为版本 1。')
    const first = await master()
    assert.equal(first.profile.personal_info.name, 'Edited Example')
    assert.equal(first.profile.education[0].school, 'Sample School')
    assert.equal(first.profile.experience[0].company, 'Sample Studio')
    assert.equal(first.profile.projects[0].name, 'Sample Project')
    assert.deepEqual(first.profile.skills, ['SQL'])
    assert.deepEqual(first.profile.additional_sections, stubProfile('').additional_sections)
    await page.reload()
    await section('个人信息').getByText('Edited Example').waitFor()
    await page.getByText(/^最后更新 /).first().waitFor()
    console.log('通过：PDF 上传、编辑、草稿刷新、确认保存和重新读取。')

    await file('second.docx')
    const compare = page.getByRole('dialog', { name: '查看差异' })
    await compare.getByText('Edited Example', { exact: true }).waitFor()
    await compare.getByText('Second Fixture', { exact: true }).waitFor()
    assert.equal((await master()).version_id, first.version_id)
    await compare.getByRole('button', { name: '关闭弹窗' }).click()
    await file('fail.pdf')
    await page.getByRole('dialog', { name: '替换当前草稿？' }).waitFor()
    await click('取消')
    assert.equal(modelCalls, 2)
    await file('fail.pdf')
    await click('解析新文件')
    await see('Qwen 无法解析这份简历，请重试或选择其他文件。')
    await section('个人信息').getByText('Second Fixture', { exact: true }).waitFor()
    assert.equal((await master()).version_id, first.version_id)
    await click('保存为主简历')
    await click('确认保存')
    await see('主简历已保存为版本 2。')
    assert.equal((await master()).profile.personal_info.name, 'Second Fixture')
    console.log('通过：DOCX 上传、查看差异、重新上传失败时保留草稿和确认保存。')

    await click('版本历史')
    await openVersion(1)
    await archive().getByText('Edited Example', { exact: true }).waitFor()
    await click('恢复')
    await click('取消')
    assert.equal((await master()).version_id, 2)
    await click('恢复')
    const restorePath = '**/api/resume/profile/versions/1/restore'
    const rejectedRestore = (route) => route.fulfill({ status: 503, json: { error: { code: 'RESUME_DB_WRITE_FAILED' } } })
    await page.route(restorePath, rejectedRestore)
    await click('确认恢复')
    await see('无法恢复版本 1。无法保存简历，请重试。')
    assert.equal((await master()).version_id, 2)
    await page.unroute(restorePath, rejectedRestore)
    await click('确认恢复')
    await see('已恢复版本 1，并保存为版本 3。')
    assert.equal((await master()).restored_from_version_id, 1)
    await click('版本历史')
    await openVersion(2)
    await archive().getByText('Second Fixture', { exact: true }).waitFor()
    await archive().getByRole('button', { name: '关闭弹窗' }).click()
    await page.reload()
    await section('个人信息').getByText('Edited Example', { exact: true }).waitFor()
    console.log('通过：版本历史、版本详情、确认恢复、生成新版本和刷新。')

    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.ok(await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize) >= 16))
    assert.deepEqual(errors, [])
    assert.equal(modelCalls, 3)
    console.log('通过：移动布局、正文字号和浏览器运行状态。')
  }

} catch (error) {
  console.error(logs.join(''))
  throw error
} finally {
  await desktop?.close()
  await browser?.close()
  await Promise.all(children.map(async (child) => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const closed = once(child, 'close').catch(() => {})
    child.kill('SIGTERM')
    await closed
  }))
  if (upstream) await new Promise((done) => upstream.close(done))
  await rm(tmp, { recursive: true, force: true })
}

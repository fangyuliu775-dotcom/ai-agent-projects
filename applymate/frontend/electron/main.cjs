const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, session } = require('electron')
const { readFile, writeFile } = require('node:fs/promises')
const path = require('node:path')
const { parseEnv } = require('node:util')

const scheme = 'applymate'
const host = 'workspace'
const productionOrigin = `${scheme}://${host}`
const appInfoChannel = 'applymate:get-app-info'
const bridgeChannels = {
  'applymate:chrome-status': ['GET', 'status'],
  'applymate:chrome-latest': ['GET', 'latest'],
  'applymate:chrome-jobs': ['GET', 'jobs'],
  'applymate:chrome-clear': ['DELETE', 'latest'],
}
const projectEnv = path.join(__dirname, '..', '..', '.env')
const dist = path.join(__dirname, '..', 'dist')
const pagePaths = new Set(['/', '/my-resume', '/my-resume/', '/resume-match', '/resume-match/', '/applications', '/interviews', '/coach'])
const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}
const csp = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:",
  "font-src 'self'", "connect-src 'self'", "base-uri 'none'", "frame-ancestors 'none'",
  "form-action 'none'", "object-src 'none'",
].join('; ')

app.setName('ApplyMate')
app.commandLine.appendSwitch('lang', 'zh-CN')
protocol.registerSchemesAsPrivileged([{
  scheme, privileges: { standard: true, secure: true, supportFetchAPI: true },
}])

function parseLocalOrigin(value) {
  const url = new URL(value)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1'
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('桌面应用只允许连接本机 127.0.0.1 服务。')
  }
  return url.origin
}

const desktopDevUrl = !app.isPackaged && process.env.APPLYMATE_DESKTOP_DEV_ORIGIN
const devOrigin = desktopDevUrl ? parseLocalOrigin(desktopDevUrl) : null
const backendOrigin = parseLocalOrigin(process.env.APPLYMATE_API_TARGET ?? 'http://127.0.0.1:8000')
const rendererOrigin = devOrigin ?? productionOrigin
let mainWindow

function isRendererOrigin(url) {
  if (url.username || url.password) return false
  if (devOrigin) return url.origin === devOrigin
  return url.protocol === `${scheme}:` && url.host === host
}

function isAppPage(value) {
  try {
    const url = new URL(value)
    return isRendererOrigin(url) && pagePaths.has(url.pathname) && !url.search
  } catch {
    return false
  }
}

function allowedApi(method, pathname) {
  if (pathname.startsWith('/api/career/')) {
    const route = pathname.slice('/api/career/'.length).replace(/\b[a-f0-9]{32}\b/g, ':id')
    if (route !== pathname.slice('/api/career/'.length) || !route.includes(':')) {
      const paths = {
        GET: ['applications/:id/jd', 'coach/plans', 'coach/plans/:id', 'coach/plans/:id/chats', 'coach/plans/:id/notes', 'coach/plans/:id/mocks', 'coach/questions/:id/answers', 'coach/chats/:id', 'coach/mocks/:id', 'applications', 'applications/:id/events', 'records', 'records/:id', 'providers', 'questions', 'export', 'retained', 'files/:id'],
        POST: ['applications/submit', 'applications/:id/rounds', 'coach/plans', 'coach/plans/:id/chats', 'coach/plans/:id/mocks', 'coach/questions/:id/regenerate', 'coach/chats/:id/messages', 'coach/chats/:id/regenerate', 'coach/mocks/:id/turns', 'coach/mocks/:id/finish', 'coach/mocks/:id/report', 'applications', 'applications/:id/events', 'events/:id/confirm', 'records', 'records/:id/files', 'records/:id/analyze', 'files/:id/transcribe'],
        PUT: ['coach/questions/:id/mastery', 'coach/questions/:id/answers', 'coach/messages/:id', 'applications/:id', 'records/:id', 'records/:id/review', 'files/:id/transcript'],
        DELETE: ['coach/plans/:id', 'coach/chats/:id', 'coach/mocks/:id', 'applications/:id', 'events/:id', 'records/:id', 'records/:id/all', 'files/:id'],
      }
      return paths[method]?.includes(route) ?? false
    }
    return false
  }
  if (method === 'PUT' && /^\/api\/matching\/sessions\/[a-f0-9]{32}\/(?:jd\/\d{1,2}|rewrites\/rw_[0-9]{1,4})$/.test(pathname)) return true
  if (method === 'POST' && /^\/api\/matching\/sessions\/[a-f0-9]{32}\/(?:jd|layout|phrase\/\d{1,2})$/.test(pathname)) return true
  if (pathname === '/api/matching/jd/image') return method === 'POST'
  if (pathname === '/api/matching/sessions') return method === 'GET' || method === 'POST'
  if (pathname === '/api/matching/supplements') return method === 'GET' || method === 'POST'
  if (['PATCH', 'PUT', 'DELETE'].includes(method) && /^\/api\/matching\/supplements\/[a-z_]+(?::[0-9a-f]{24})?$/.test(pathname)) return true
  if (method === 'GET' && /^\/api\/matching\/sessions\/[a-f0-9]{32}(?:\/question)?$/.test(pathname)) return true
  if (method === 'PUT' && /^\/api\/matching\/sessions\/[a-f0-9]{32}\/answers\/(?:batch|field_[0-9]{3,6})$/.test(pathname)) return true
  if (method === 'POST' && /^\/api\/matching\/sessions\/[a-f0-9]{32}\/(?:cancel|skip\/field_[0-9]{3,6})$/.test(pathname)) return true
  if (method === 'GET') {
    return ['/api/health', '/api/resume/profile', '/api/resume/profile/versions', '/api/resume/attachments'].includes(pathname)
      || /^\/api\/resume\/profile\/versions\/[1-9]\d*$/.test(pathname)
  }
  if (method === 'PUT') return pathname === '/api/resume/profile'
  if (method === 'POST') {
    return pathname === '/api/resume/parse'
      || pathname === '/api/resume/attachments'
      || /^\/api\/resume\/profile\/versions\/[1-9]\d*\/restore$/.test(pathname)
  }
  if (method === 'DELETE') return /^\/api\/resume\/attachments\/[a-f0-9]{32}$/.test(pathname)
  return false
}

function errorResponse(status, code, message) {
  return Response.json({ success: false, error: { code, message } }, {
    status, headers: { 'Cache-Control': 'no-store' },
  })
}

async function proxyApi(request, url) {
  if (url.search || !allowedApi(request.method, url.pathname)) {
    return errorResponse(404, 'DESKTOP_ROUTE_NOT_FOUND', '找不到该接口。')
  }
  const stream = request.headers.get('Accept') === 'application/x-ndjson' &&
    /^\/api\/career\/coach\/chats\/[a-f0-9]{32}\/(messages|regenerate)$/.test(url.pathname)
  const headers = { Accept: stream ? 'application/x-ndjson' : 'application/json' }
  if ((url.pathname.startsWith('/api/matching/') || url.pathname.startsWith('/api/career/')) && request.headers.get('X-ApplyMate-Workspace') === '1') headers['X-ApplyMate-Workspace'] = '1'
  const contentType = request.headers.get('content-type')
  if (contentType) headers['Content-Type'] = contentType
  try {
    const upstream = await fetch(`${backendOrigin}${url.pathname}`, {
      method: request.method,
      headers,
      redirect: 'error',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(url.pathname.endsWith('/transcribe') ? 3600000 : 135_000)]),
      ...(request.body ? { body: request.body, duplex: 'half' } : {}),
    })
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'Content-Type': upstream.headers.get('content-type') ?? 'application/json',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch {
    return errorResponse(503, 'BACKEND_UNAVAILABLE', '无法连接后端，请确认 FastAPI 已启动。')
  }
}

async function handleProtocol(request) {
  const url = new URL(request.url)
  if (!isRendererOrigin(url)) return new Response(null, { status: 404 })
  if (url.pathname.startsWith('/api/')) return proxyApi(request, url)
  if (request.method !== 'GET' || url.search) return new Response(null, { status: 404 })

  const isPage = pagePaths.has(url.pathname)
  const asset = /^\/assets\/[a-zA-Z0-9_.-]+$/.test(url.pathname) || ['\/icon.png', '\/favicon.png', '\/icon.svg'].includes(url.pathname)
  const type = isPage ? 'text/html; charset=utf-8' : mimeTypes[path.extname(url.pathname)]
  if ((!isPage && !asset) || !type) return new Response(null, { status: 404 })
  const filename = isPage ? 'index.html' : url.pathname.slice(1)
  try {
    const content = await readFile(path.join(dist, filename))
    return new Response(content, { headers: {
      'Content-Type': type,
      'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff',
    } })
  } catch {
    return new Response(isPage ? '找不到前端构建，请先运行 npm run build。' : null, {
      status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }
}

function hardenSession(desktopSession) {
  desktopSession.setPermissionCheckHandler(() => false)
  desktopSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  desktopSession.on('will-download', (event) => event.preventDefault())
  desktopSession.webRequest.onBeforeRequest((details, callback) => {
    let allowed = false
    try {
      const url = new URL(details.url)
      allowed = isRendererOrigin(url)
        || (devOrigin && url.origin === devOrigin.replace(/^http:/, 'ws:'))
        || url.protocol === 'data:'
    } catch { /* deny invalid URLs */ }
    callback({ cancel: !allowed })
  })
  if (!devOrigin) desktopSession.protocol.handle(scheme, handleProtocol)
}

function installMenu() {
  const about = {
    label: '关于 ApplyMate',
    click: () => void dialog.showMessageBox({
      type: 'info', title: '关于 ApplyMate', message: 'ApplyMate',
      detail: `版本 ${app.getVersion()}`, buttons: ['确定'],
    }),
  }
  const appItems = [about, { type: 'separator' }, { role: 'quit', label: '退出 ApplyMate' }]
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'ApplyMate', submenu: appItems },
    { label: '编辑', submenu: [
      { role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' },
      { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' },
      { role: 'selectAll', label: '全选' },
    ] },
    { label: '显示', submenu: [
      { role: 'reload', label: '重新加载' }, { type: 'separator' },
      { role: 'resetZoom', label: '实际大小' }, { role: 'zoomIn', label: '放大' },
      { role: 'zoomOut', label: '缩小' }, { role: 'togglefullscreen', label: '全屏显示' },
    ] },
    { label: '窗口', submenu: [
      { role: 'minimize', label: '最小化' }, { role: 'close', label: '关闭窗口' },
    ] },
  ]))
}

const appIconPath = path.join(__dirname, 'assets', 'icon.png')

function createWindow(desktopSession) {
  const window = new BrowserWindow({
    width: 1400, height: 900, minWidth: 760, minHeight: 620,
    title: 'ApplyMate', backgroundColor: '#f6f7f9', icon: appIconPath, show: false,
    webPreferences: {
      session: desktopSession,
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false,
    },
  })
  mainWindow = window

  const guardNavigation = (event, url) => {
    const target = typeof url === 'string' ? url : event.url
    if (!isAppPage(target)) event.preventDefault()
  }
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', guardNavigation)
  window.webContents.on('will-redirect', guardNavigation)
  window.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame || !isAppPage(event.url)) event.preventDefault()
  })
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())
  window.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning', title: '修改尚未保存', message: '要离开当前页面吗？',
      detail: '关闭应用可能会丢失本次编辑。请先保存需要保留的内容。',
      buttons: ['继续编辑', '离开页面'], defaultId: 0, cancelId: 0, noLink: true,
    })
    if (choice === 1) event.preventDefault()
  })
  window.once('ready-to-show', () => window.show())
  window.on('closed', () => { if (mainWindow === window) mainWindow = null })
  void window.loadURL(`${rendererOrigin}/`).then(() => {
    if (devOrigin) console.log('ApplyMate 桌面窗口已加载。')
  }).catch((error) => {
    dialog.showErrorBox('无法打开 ApplyMate', `页面加载失败：${error.code ?? '未知错误'}`)
    app.quit()
  })
}

function assertAppRequest(event) {
  const frame = event.senderFrame
  if (!mainWindow || event.sender !== mainWindow.webContents
      || !frame || frame !== event.sender.mainFrame || !isAppPage(frame.url)) {
    throw new Error('桌面请求来源无效。')
  }
}

ipcMain.handle(appInfoChannel, (event) => {
  assertAppRequest(event)
  return { name: app.getName(), version: app.getVersion() }
})

ipcMain.handle('applymate:save-resume-copy', async (event, format, content) => {
  assertAppRequest(event)
  if (!['pdf', 'docx'].includes(format) || typeof content !== 'string' || content.length > 64 * 1024 * 1024) return 'error'
  const data = Buffer.from(content, 'base64')
  if (!data.subarray(0, 5).toString('ascii').startsWith(format === 'pdf' ? '%PDF-' : 'PK\x03\x04')) return 'error'
  const target = await dialog.showSaveDialog(mainWindow, {
    title: '保存投递简历副本', defaultPath: `投递简历.${format}`,
    filters: [{ name: format.toUpperCase(), extensions: [format] }],
  })
  if (target.canceled || !target.filePath) return 'cancelled'
  if (path.extname(target.filePath).toLowerCase() !== `.${format}`) return 'error'
  try {
    await writeFile(target.filePath, data, { flag: 'wx', mode: 0o600 })
    return 'saved'
  } catch (error) { return error.code === 'EEXIST' ? 'exists' : 'error' }
})

ipcMain.handle('applymate:export-career', async (event, id, extension) => {
  assertAppRequest(event)
  if (id === 'export' ? extension !== 'json' : !/^[a-f0-9]{32}$/.test(id) || !['wav','mp3','m4a','docx'].includes(extension)) return 'error'
  const target = await dialog.showSaveDialog(mainWindow, {
    title: '导出求职资料', defaultPath: `求职资料.${extension}`, filters: [{name: '求职资料', extensions:[extension]}],
  })
  if (target.canceled || !target.filePath) return 'cancelled'
  if (path.extname(target.filePath).toLowerCase() !== `.${extension}`) return 'error'
  try {
    const route = id === 'export' ? 'export' : `files/${id}`
    const response = await fetch(`${backendOrigin}/api/career/${route}`, { headers:{'X-ApplyMate-Workspace':'1'}, redirect:'error' })
    if (!response.ok) return 'error'
    await writeFile(target.filePath, Buffer.from(await response.arrayBuffer()), {flag:'wx',mode:0o600})
    return 'saved'
  } catch (error) { return error.code === 'EEXIST' ? 'exists' : 'error' }
})

async function bridgeRequest(method, operation, payload) {
  let token = process.env.APPLYMATE_BRIDGE_TOKEN
  if (!token) {
    try { token = parseEnv(await readFile(projectEnv, 'utf8')).APPLYMATE_BRIDGE_TOKEN } catch { /* configured by the installer */ }
  }
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token ?? '')) return { ok: false, reason: 'configuration' }
  let response
  try {
    response = await fetch(`${backendOrigin}/api/integration/chrome/${operation}`, {
      method, signal: AbortSignal.timeout(1400), redirect: 'error',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json',
        ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    })
  } catch {
    return { ok: false, reason: 'offline' }
  }
  if ([401, 403, 503].includes(response.status)) return { ok: false, reason: 'configuration' }
  if (response.status === 404) {
    const data = await response.json().catch(() => null)
    return { ok: false, reason: data?.detail?.code === 'CHROME_JOB_NOT_FOUND' ? 'missing' : 'outdated' }
  }
  if (response.status === 405) return { ok: false, reason: 'outdated' }
  if (method === 'POST' && response.status === 422) return { ok: false, reason: 'invalid' }
  if (method === 'POST' && response.status === 409) return { ok: false, reason: 'missing' }
  if (response.status === 422 && method === 'PATCH') return { ok: false, reason: 'invalid' }
  if (!response.ok) return { ok: false, reason: 'error' }
  if (response.status === 204) return { ok: true, data: null }
  try { return { ok: true, data: await response.json() } } catch { return { ok: false, reason: 'error' } }
}

for (const [channel, [method, operation]] of Object.entries(bridgeChannels)) {
  ipcMain.handle(channel, (event) => {
    assertAppRequest(event)
    return bridgeRequest(method, operation)
  })
}

const validJobId = (value) => typeof value === 'string' && value.length === 32 && /^[a-f0-9]+$/.test(value)
ipcMain.handle('applymate:chrome-fill', (event, jobId, requestId, sessionId) => {
  assertAppRequest(event)
  if (!validJobId(jobId) || !validJobId(sessionId) || typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(requestId)) {
    return { ok: false, reason: 'invalid' }
  }
  return bridgeRequest('POST', `jobs/${jobId}/fill`, { request_id: requestId, session_id: sessionId })
})
const validJobName = (value) => value === null || (typeof value === 'string' && value.length <= 300)

for (const [channel, method] of [
  ['applymate:chrome-job', 'GET'],
  ['applymate:chrome-job-edit', 'PATCH'],
  ['applymate:chrome-job-delete', 'DELETE'],
]) {
  ipcMain.handle(channel, (event, jobId, company, jobTitle) => {
    assertAppRequest(event)
    if (!validJobId(jobId)) return { ok: false, reason: 'error' }
    if (method !== 'PATCH') return bridgeRequest(method, `jobs/${jobId}`)
    if (!validJobName(company) || !validJobName(jobTitle)) return { ok: false, reason: 'invalid' }
    return bridgeRequest(method, `jobs/${jobId}`, { company, job_title: jobTitle })
  })
}

app.whenReady().then(() => {
  if (process.platform === 'darwin' && app.dock) {
    try { app.dock.setIcon(appIconPath) } catch { /* ignore */ }
  }
  const desktopSession = session.fromPartition('applymate-desktop')
  hardenSession(desktopSession)
  installMenu()
  createWindow(desktopSession)
  app.on('activate', () => { if (!mainWindow) createWindow(desktopSession) })
})

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })

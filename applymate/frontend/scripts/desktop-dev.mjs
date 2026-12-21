import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { createServer } from 'vite'

const require = createRequire(import.meta.url)
const host = '127.0.0.1'
let vite
let electron

try {
  vite = await createServer({ server: { host, port: 5173, strictPort: false } })
  await vite.listen()
  const address = vite.httpServer?.address()
  if (!address || typeof address === 'string') throw new Error('无法确定 Vite 的监听端口。')
  const origin = `http://${host}:${address.port}`
  if (!(await fetch(origin)).ok) throw new Error('Vite 没有返回可用的页面。')
  console.log(`Vite 已就绪：${origin}`)
  const { ELECTRON_RUN_AS_NODE: _electronNode, ...env } = process.env
  electron = spawn(require('electron'), ['.'], {
    env: { ...env, APPLYMATE_DESKTOP_DEV_ORIGIN: origin }, stdio: 'inherit',
  })
  const stop = () => electron.kill('SIGTERM')
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    const [code] = await once(electron, 'exit')
    process.exitCode = code ?? 0
  } finally {
    process.removeListener('SIGINT', stop)
    process.removeListener('SIGTERM', stop)
  }
} catch (error) {
  console.error(`无法启动桌面应用：${error.message}`)
  process.exitCode = 1
} finally {
  await vite?.close()
}

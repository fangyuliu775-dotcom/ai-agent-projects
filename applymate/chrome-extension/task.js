// Progress and cancellation are scoped to one document and one side panel operation.
const operation = (() => {
  let active
  const inject = (target, func, ...args) =>
    chrome.scripting.executeScript({ target, world: 'ISOLATED', func, args }).then((rows) => rows[0]?.result)
  function command(task, mode) {
    return inject(
      task.target,
      (id, mode) => {
        const state = globalThis.applyMateTask
        if (!state || state.id !== id) return null
        state.heartbeat = Date.now()
        if (mode) state.mode = mode
        return state.progress
      },
      task.id,
      mode,
    )
  }
  function end(task) {
    if (!task || active !== task) return
    clearInterval(task.timer)
    command(task, 'stop').catch(() => {})
    active = null
    $('task').hidden = true
    if ($('scan-resume')) $('scan-resume').disabled = scanning
    if ($('scan')) $('scan').disabled = scanning
    $('company-name').disabled = $('job-name').disabled = false
    document.dispatchEvent(new Event('applymate-task'))
  }
  async function start(target, label) {
    if (active) throw Error()
    const task = { id: crypto.randomUUID(), target, paused: false, cancelled: false, seq: 0 }
    active = task
    $('task').hidden = false
    $('progress').textContent = label
    $('pause').textContent = '暂停'
    if ($('scan-resume')) $('scan-resume').disabled = true
    if ($('scan')) $('scan').disabled = true
    $('company-name').disabled = $('job-name').disabled = true
    document.dispatchEvent(new Event('applymate-task'))
    try {
      await inject(
        target,
        (id, label) => {
          const state = { id, progress: label, mode: 'run', heartbeat: Date.now() }
          globalThis.applyMateTask = state
          state.live = () =>
            globalThis.applyMateTask === state &&
            state.mode !== 'stop' &&
            Date.now() - state.heartbeat < 4000 &&
            document.visibilityState === 'visible'
          state.check = async (text) => {
            if (text) state.progress = text
            while (state.live() && state.mode === 'pause') await new Promise((r) => setTimeout(r, 90))
            return state.live()
          }
        },
        task.id,
        label,
      )
      if (active !== task) throw Error()
      task.timer = setInterval(async () => {
        const seq = task.seq
        const progress = await command(task, null).catch(() => null)
        if (active === task && task.seq === seq && progress && !task.paused && !task.cancelled)
          $('progress').textContent = progress
      }, 250)
      return task
    } catch (error) {
      end(task)
      throw error
    }
  }
  function setProgress(task, label) {
    if (!task || active !== task || task.cancelled) return
    task.seq++
    if (!task.paused) $('progress').textContent = label
    inject(
      task.target,
      (id, text) => {
        if (globalThis.applyMateTask?.id === id) globalThis.applyMateTask.progress = text
      },
      task.id,
      label,
    ).catch(() => {})
  }
  $('pause').onclick = () => {
    if (!active || active.cancelled) return
    active.paused = !active.paused
    $('pause').textContent = active.paused ? '继续' : '暂停'
    $('progress').textContent = active.paused ? '已暂停，完成当前步骤后等待继续。' : '正在继续…'
    command(active, active.paused ? 'pause' : 'run').catch(() => {})
  }
  $('cancel').onclick = () => {
    if (!active) return
    active.cancelled = true
    $('progress').textContent = '正在停止，已完成的操作会保留。'
    command(active, 'stop').catch(() => {})
  }
  window.addEventListener('pagehide', () => end(active))
  return { start, end, setProgress, clear: () => end(active), busy: () => !!active }
})()

globalThis.applyMateClear = operation.clear

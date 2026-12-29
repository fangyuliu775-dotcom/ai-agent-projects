// Side panel only. Store a bounded set of tool names, never page text, URLs, goals or locators.
const widgetExperience = (() => {
  const tools = new Set(['click','type','press_key','scroll'])
  const prefix = 'applymate.widget.v1.'
  function begin(field, obs) {
    const role = ['combobox','listbox','month','date'].includes(field.type) ? field.type : 'other'
    const structure = [...(obs?.control_outline || []), ...(obs?.overlay_outline || [])].join(' ')
    const key = prefix + [role, +!!field.multiple, +!!obs?.overlay_outline?.length,
      +/\binput\b|textbox/i.test(structure), +/scroll/i.test(structure), +/gridcell|calendar/i.test(structure),
      +/treeitem|branch/i.test(structure)].join('.')
    const sequence = []
    let hint = ''
    try {
      const previous = JSON.parse(localStorage.getItem(key))
      if (Array.isArray(previous) && previous.length && previous.length <= 12 && previous.every(t => tools.has(t))) {
        hint = '同类控件曾通过回读，工具顺序仅供参考，须按当前节点和目标重新判断：' + previous.join(' → ')
      }
    } catch { /* No history is required for execution. */ }
    return {
      hint,
      record(actions) {
        for (const {tool} of actions) if (tools.has(tool) && sequence.at(-1) !== tool) sequence.push(tool)
      },
      finish(status) {
        if (status !== 'verified' || !sequence.length || sequence.length > 12) return
        try { localStorage.setItem(key, JSON.stringify(sequence)) } catch { /* Optional local cache. */ }
      },
    }
  }
  return { begin }
})()

// Detect structural affordances independently of a site's resume taxonomy. Never read input state.
;(() => {
  const iconNames = /(?:^|[-_:#\s])(?:plus(?:-circle)?|add(?:ition)?|circle-plus)(?:$|[-_:\s])/i
  const interactive = 'button,[role=button],summary,[aria-expanded],[aria-controls],[tabindex="0"],[data-action],[onclick]'
  const outside = 'a,nav,aside,footer,script,style,template,label,[contenteditable],[role=dialog],[role=menu],[role=option],[role=combobox],[role=listbox],[role=tablist],[data-field],.form-item,.form-row,.ant-form-item'
  const actionName = /^(?:[+＋]|[+＋]?\s*(?:添加|新增|增加|新建|再添加|继续添加|展开|显示|查看更多|add\b|expand\b|show more\b).{0,24})$/i
  const marker = el=>['class','data-icon','data-action','data-testid','data-name'].map(k=>el.getAttribute(k)||'').join(' ').replace(/([a-z])([A-Z])/g,'$1-$2')
  const pointer = el=>el.ownerDocument.defaultView.getComputedStyle(el).cursor==='pointer'
  function plusGraphic(el) {
    if (iconNames.test(marker(el))) return true
    if (el.matches('use')) return iconNames.test(el.getAttribute('href')||el.getAttribute('xlink:href')||'')
    if (!el.matches('svg')) return false
    // Accept only a plain orthogonal cross, not general line art or a rotated close icon.
    const parts=[...el.querySelectorAll('line,path')]
    if (!parts.length || parts.length>2 || el.querySelector('[transform]')) return false
    const strokes=[]
    for (const n of parts) {
      if (n.localName==='line') {
        strokes.push(['x1','y1','x2','y2'].map(k=>Number(n.getAttribute(k))))
        continue
      }
      const d=n.getAttribute('d')||''
      if(d.length>120 || !d.startsWith('M')) return false
      for(const part of d.split('M').slice(1)) {
        const match=part.trim().match(/^([\d.]+)[,\s]+([\d.]+)\s*([VHvhLl])\s*(-?[\d.]+)(?:[,\s]+(-?[\d.]+))?$/)
        if (!match) return false
        const [,xs,ys,cmd,a,b]=match,x=+xs,y=+ys
        const dx=cmd===cmd.toUpperCase()?0:x,dy=cmd===cmd.toUpperCase()?0:y
        strokes.push([x,y,/v/i.test(cmd)?x:dx+Number(a),/h/i.test(cmd)?y:dy+Number(/l/i.test(cmd)?b:a)])
      }
    }
    const h=strokes.find(s=>s[1]===s[3]),v=strokes.find(s=>s[0]===s[2])
    return !!(strokes.length===2 && h && v && (h[0]-v[0])*(h[2]-v[0])<0 && (v[1]-h[1])*(v[3]-h[1])<0)
  }
  function evidence(scope,visible) {
    const found = new Map()
    for(const el of scope.querySelectorAll('button,span,div,i,svg,use,[role=button]')) {
      if(el.closest(outside)) continue
      const label=el.getAttribute('aria-label') || el.getAttribute('title') || ''
      const text=!el.childElementCount && el.localName!=='use' ? el.textContent.trim() : ''
      const graphic=plusGraphic(el)
      let plus=graphic || /^[+＋]$/.test(text)
      if (!plus && !actionName.test(text) && !actionName.test(label)) {
        if(el.childElementCount || text || !pointer(el)) continue
        plus=['::before','::after'].some(p=>/^["'][+＋]["']$/.test(el.ownerDocument.defaultView.getComputedStyle(el,p).content))
        if(!plus) continue
      }
      let target=el.closest(interactive)
      if (!target || !target.contains(el) || target.querySelector('input,textarea,select,button,[role=button]')) {
        target=el.closest('span,i,div')
        if (!target || !pointer(target)) continue
        // Prefer the interactive wrapper, not separate glyph and text clicks.
        for(let i=0;i<3;i++) {
          const up=target.parentElement
          if(!up?.matches('div,span') || !pointer(up) || up.childElementCount>3 ||
             up.querySelector('button,a,input,textarea,select,[role=button]') ||
             (up.textContent.trim() && !actionName.test(up.textContent.trim()))) break
          target=up
        }
      }
      if (!target || !visible(target) || target.closest(outside) || target.matches('input,textarea,select')) continue
      if (plus && [el,target].some(node=>{
        const style=node.ownerDocument.defaultView.getComputedStyle(node)
        return style.rotate!=='none' || (style.transform!=='none' && Math.abs(new DOMMatrix(style.transform).b)>0.01)
      })) continue
      found.set(target,plus || !!found.get(target))
    }
    return found
  }
  function addLabel(name,title,normalize) {
    if (/^[+＋]$/.test(name)) return true
    const m=name.match(/^[+＋]?\s*(?:添加|新增|增加|新建|再添加|继续添加|add\b)\s*(?:一段|另一段|一条|另一条|一项|一个|更多|another\b)?\s*(.*)$/i)
    return !!m && (!m[1] || /^(?:经历|记录)$/.test(m[1]) || normalize(m[1])===title)
  }
  globalThis.applyMateEntrances={evidence,addLabel}
})()

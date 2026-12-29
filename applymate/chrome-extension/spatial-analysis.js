// Viewport CSS pixels, never screen coordinates. Only compare nodes in the same scan root.
;(() => {
  function rect(node) {
    const {x,y,width,height}=node.getBoundingClientRect()
    if (!(width>0 && height>0)) return null
    return {x:Math.round(x),y:Math.round(y),width:Math.round(width),height:Math.round(height)}
  }
  function relation(a,section) {
    const b=section.heading_rect
    const dx=a.x+a.width/2-b.x-b.width/2
    const dy=a.y+a.height/2-b.y-b.height/2
    const gapX=Math.max(0,a.x-b.x-b.width,b.x-a.x-a.width)
    const gapY=Math.max(0,a.y-b.y-b.height,b.y-a.y-a.height)
    const same_row=Math.abs(dy)<=Math.max(5,Math.min(a.height,b.height)*0.65)
    const same_column=Math.abs(dx)<=Math.max(5,Math.min(a.width,b.width)*0.65)
    const box=section.rect
    const inside=!!box && a.x>=box.x-1 && a.y>=box.y-1 &&
      a.x+a.width<=box.x+box.width+1 && a.y+a.height<=box.y+box.height+1
    const position=same_row ? gapX ? dx>0?'right':'left' : 'overlap' : dy>0?'below':'above'
    return {section_id:section.section_id,dx,dy,gap:Math.round(Math.hypot(gapX,gapY)),
      same_row,same_column,position,inside}
  }
  function describe(candidate,sections) {
    const all=candidate.rect ? sections.filter(s=>s.heading_rect && s.scope_id===candidate.scope_id)
      .map(s=>relation(candidate.rect,s))
      .sort((a,b)=>a.gap-b.gap || Math.hypot(a.dx,a.dy)-Math.hypot(b.dx,b.dy)) : []
    // Preserve competing evidence, especially when the aligned title is further than another row.
    const row=all.filter(r=>r.same_row)
    const nearest=all[0]
    const tied=nearest && all[1]?.gap===nearest.gap &&
      Math.hypot(nearest.dx,nearest.dy)===Math.hypot(all[1].dx,all[1].dy)
    const near=all.slice(0,3)
    const owner=all.find(r=>r.section_id===candidate.dom_owner)
    return {nearest_heading:tied?null:nearest?.section_id || null,
      same_row_as:row.slice(0,4).map(r=>r.section_id),
      relations:[...new Set([...near,...row.slice(0,4),owner].filter(Boolean))]}
  }
  globalThis.applyMateSpatial={rect,describe}
})()

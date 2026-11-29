/* Measurement uses the rendered Montserrat font and native SVG coordinates. */
function svgGeometry(root) {
  const context = root.ownerDocument.createElement('canvas').getContext('2d');
  const find = id => [...root.querySelectorAll('[id],[data-layout-id]')].find(el =>
    el.dataset.layoutId === id || el.id === id);
  const union = boxes => {
    if (!boxes.length) throw new Error('An alignment group is empty.');
    return {
      x: Math.min(...boxes.map(b => b.x)), y: Math.min(...boxes.map(b => b.y)),
      right: Math.max(...boxes.map(b => b.right)), bottom: Math.max(...boxes.map(b => b.bottom)),
    };
  };
  function textMetrics(el, value) {
    const style = getComputedStyle(el);
    context.font = style.fontStyle + ' ' + style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
    context.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
    return context.measureText(value);
  }
  function bounds(el) {
    if (!el) throw new Error('Missing object in an alignment group.');
    const part = el.localName === 'tspan' && el.textContent.trim() ? [el] : el.localName === 'text' ? [...el.querySelectorAll('tspan')].filter(v => v.textContent.trim()) : [];
    const m = root.getCTM().inverse().multiply(el.getCTM());
    const b = el.getBBox();
    const local = part.length ? union(part.map(line => {
      const p = line.getStartPositionOfChar(0);
      const metrics = textMetrics(line, line.textContent);
      return {x:p.x - metrics.actualBoundingBoxLeft, y:p.y - metrics.actualBoundingBoxAscent,
        right:p.x + metrics.actualBoundingBoxRight, bottom:p.y + metrics.actualBoundingBoxDescent};
    })) : {x:b.x, y:b.y, right:b.x+b.width, bottom:b.y+b.height};
    return union([new DOMPoint(local.x,local.y),new DOMPoint(local.x,local.bottom),
      new DOMPoint(local.right,local.y),new DOMPoint(local.right,local.bottom)].map(p => {
      const q=p.matrixTransform(m);return {x:q.x,y:q.y,right:q.x,bottom:q.y};
    }));
  }
  function move(el, dx, dy) {
    if (Math.abs(dx) + Math.abs(dy) < 0.0001) return;
    const inverse = el.parentElement === root ? new DOMMatrix() : el.parentElement.getCTM().inverse().multiply(root.getCTM());
    const offset = new DOMPoint(dx,dy,0,0).matrixTransform(inverse);
    let shift = el.dataset.layoutShift ? JSON.parse(el.dataset.layoutShift) : [0,0];
    if (!el.hasAttribute('data-layout-base')) el.dataset.layoutBase = el.getAttribute('transform') || '';
    shift = [shift[0]+offset.x,shift[1]+offset.y];
    el.dataset.layoutShift = JSON.stringify(shift);
    el.setAttribute('transform','translate('+shift.join(' ')+') '+el.dataset.layoutBase);
  }
  const ink=el=>{
    if(el?.localName==='g' && !el.querySelector('rect')){
      const texts=[...el.querySelectorAll('text')];
      if(texts.length && !el.querySelector('image, svg, circle, path')) return union(texts.map(bounds));
    }
    return bounds(el);
  };
  return {find, union, bounds, move, textMetrics, ink};
}

function writeSvgText(el, value, gap) {
  const root = el.ownerSVGElement;
  const geometry = svgGeometry(root);
  const spans = [...el.querySelectorAll('tspan')];
  if (!spans.length) throw new Error('Missing SVG line fields: '+el.id);
  if (spans.some(span => span.children.length || [...span.attributes].some(a =>
      !['x','y'].includes(a.name)))) {
    if(!Array.isArray(value)||value.length!==spans.length||value.some(v=>typeof v!=='string'||v.includes('\n'))) {
      throw new Error('Use one string per native styled run: '+el.id);
    }
    spans.forEach((span,i)=>{span.textContent=value[i];});
    el.dataset.slotResolved='true';
    return;
  }
  if(Array.isArray(value)) value=value.join('\n');
  const x = +spans[0].getAttribute('x');
  const y = +spans[0].getAttribute('y');
  const width = +el.dataset.textWidth;
  const style = getComputedStyle(el);
  const align = el.dataset.textAlign || 'left';
  const step = gap || (spans.length > 1 ? +spans[1].getAttribute('y')-y : parseFloat(style.fontSize)*1.2);
  const lineWidth = text => geometry.textMetrics(el,text).width;
  const length = spans[0].getComputedTextLength();
  const anchor = align==='center' ? x+length/2 : align==='right' ? x+length : x;
  if (!(width>0 && step>0)) throw new Error('Missing line geometry: '+el.id);
  const lines=[];
  for (const paragraph of value.split('\n')) {
    const words = paragraph.trim().split(/[ \t]+/);
    let line='';
    for (let i=0;i<words.length;i++) {
      let word=words[i];
      while (/^(?:в|во|к|ко|на|за|из|у|о|об|с|со|по|от|до|и|а|но|для|без)$/iu.test(words[i]) && i+1<words.length) {
        word+=' '+words[++i];
      }
      const next=line?line+' '+word:word;
      if (line && lineWidth(next)>width-1) {lines.push(line);line=word;} else line=next;
      if (lineWidth(line)>width+0.5) throw new Error('Text does not fit the native field: '+el.id);
    }
    lines.push(line);
  }
  el.replaceChildren();
  lines.forEach((line,i)=>{
    const span=root.ownerDocument.createElementNS(root.namespaceURI,'tspan');
    const length=lineWidth(line);
    span.setAttribute('x',anchor-(align==='center'?length/2:align==='right'?length:0));
    span.setAttribute('y',y+i*step);
    span.textContent=line;
    el.append(span);
  });
  el.dataset.layoutAnchor=anchor;
  el.dataset.lineStep=step;
  el.dataset.slotResolved='true';
}

function nativeSvgList(svg,g) {
  if(!/^Макет (?:M22|M44B|M44C)$/.test(svg.getAttribute('aria-label')||'')) return [];
  const areas=[...g.find('list')?.children||[]].filter(el=>/^list_line(?:_\d+)?$/.test(el.id));
  let previous;
  return areas.map(area=>{
    const field=area.querySelector('text[data-b24-text]');
    const lines=[...field.querySelectorAll('tspan')];
    const first=lines[0];
    const gap=previous ? g.bounds(first).y-g.bounds(previous).bottom : 0;
    previous=lines.at(-1);
    return {id:area.id,field:field.id,x:+first.getAttribute('x'),gap};
  });
}

function positionNativeList(svg,g,items) {
  let end=null;
  for(const item of items||[]){
    const field=g.find(item.field);
    if(!field) continue;
    const area=g.find(item.id);
    const lines=[...field.querySelectorAll('tspan')].filter(line=>line.textContent.trim());
    if(!lines.length) continue;
    for(const line of lines){
      const bearing=g.textMetrics(line,line.textContent).actualBoundingBoxLeft;
      line.setAttribute('x',item.x+bearing);
    }
    const first=lines[0];
    if(end!==null) g.move(area,0,end+item.gap-g.bounds(first).y);
    const dot=area.querySelector('g[id^="bullet"] circle');
    if(dot){
      dot.setAttribute('stroke','none');
      const letter=g.bounds(first);
      const mark=g.bounds(dot);
      g.move(dot,letter.x-18-mark.right,(letter.y+letter.bottom-mark.y-mark.bottom)/2);
    }
    end=g.bounds(lines.at(-1)).bottom;
  }
}

function configureSvgLayout(svg, composition) {
  const g = svgGeometry(svg);
  const rowNodes = [...svg.querySelectorAll('g[id]')].filter(el =>
    (el.hasAttribute('data-metric-card') || /^card(?:_small|_big)?(?:_\d+)?$/.test(el.id)) &&
    el.firstElementChild?.localName==='rect');
  const defaultCards = rowNodes.map(node=>({
    frame:node.id, texts:[...node.querySelectorAll('text[data-b24-text]')].map(el=>el.id),
    media:[...node.children].filter(el=>/^(?:icon|img|image)(?:_\d+)?$/.test(el.id)).map(el=>el.id),
  }));
  const cards=composition.cards || defaultCards;
  const rowMap=new Map();
  for (const card of cards) {
    const holder=g.find(card.frame);
    if (!holder) throw new Error('Unknown card: '+card.frame);
    const frame=holder.localName==='rect'?holder:holder.firstElementChild;
    if (frame?.localName!=='rect') throw new Error('A card needs a native rectangle: '+card.frame);
    const fieldIds=[...(card.texts||[]),...(card.media||[]),...(card.inlineIcon?[card.inlineIcon]:[])];
    const children=fieldIds.map(g.find);
    if (children.some(el=>!el)) throw new Error('Unknown card content field.');
    // Move native top-level content groups together, retaining local clip and filter structure.
    const members = holder===frame ? children : [...new Set(children.map(el=>{
      while (el.parentElement!==holder && holder.contains(el)) el=el.parentElement;
      return el;
    }))];
    const rect=g.bounds(frame);
    const gapList=[];
    const boxOf=g.ink;
    members.sort((a,b)=>(holder.id.startsWith('card_small')?boxOf(a).x-boxOf(b).x:boxOf(a).y-boxOf(b).y));
    const boxes=members.map(boxOf);
    const flows=members.map(el=>[...el.querySelectorAll('text[data-b24-text]')]).filter(v=>v.length>1)
      .map(nodes=>({ids:nodes.map(n=>n.id),gaps:nodes.slice(1).map((n,i)=>Math.max(0,g.bounds(n).y-g.bounds(nodes[i]).bottom))}));
    const visible=boxes.length?g.union(boxes):rect;
    for (let i=1;i<boxes.length;i++) gapList.push(Math.max(0,boxes[i].y-boxes[i-1].bottom));
    const item={frame:card.frame, fields:members.map(el=>el.id), inline:card.inlineIcon||null,
      minimum:card.minHeight||0, base:rect, padTop:Math.max(0,visible.y-rect.y),
      padBottom:Math.max(0,rect.bottom-visible.bottom), padLeft:Math.max(0,visible.x-rect.x),
      gaps:gapList, flows, gap:card.gap, hasInline:Boolean(card.inlineIcon||holder.id.startsWith('card_small'))};
    const key=Math.round(rect.y);
    if (!rowMap.has(key)) rowMap.set(key,[]);
    rowMap.get(key).push(item);
  }
  const nativeList=nativeSvgList(svg,g);
  const listIds=new Set(nativeList.map(item=>item.id));
  const asGroup=spec=>spec ? {...spec,ids:[...new Set(spec.ids.map(id=>listIds.has(id)?'list':id))]} : spec;
  return {rows:[...rowMap.values()], stack:asGroup(composition.stack),
    centerGroup:asGroup(composition.centerGroup),columnLayout:composition.columnLayout,nativeList};
}

function applySvgLayout(svg, layout) {
  const g=svgGeometry(svg);
  const ink=g.ink;
  const flow=(els,y,gaps)=>{
    els.forEach((el,i)=>{const b=ink(el);g.move(el,0,y-b.y);y+=b.bottom-b.y+(gaps[i]||0);});
  };
  const group=ids=>ids.map(g.find).filter(Boolean);
  let priorAdjustment=0;
  for(const row of layout.rows||[]){
    const live=row.map(spec=>({spec,holder:g.find(spec.frame),items:group(spec.fields)})).filter(v=>v.holder);
    if (!live.length) continue;
    const top=Math.min(...live.map(v=>v.spec.base.y))+priorAdjustment;
    const padTop=Math.min(...live.map(v=>v.spec.padTop)),padBottom=Math.min(...live.map(v=>v.spec.padBottom));
    const baseHeight=Math.max(...live.map(v=>v.spec.base.bottom-v.spec.base.y));
    const compact=live[0].spec.hasInline;
    const originalRow=row;
    const originalWidth=originalRow[0].base.right-originalRow[0].base.x;
    const cardGap=originalRow.length>1?originalRow[1].base.x-originalRow[0].base.right:0;
    const center=(Math.min(...row.map(v=>v.base.x))+Math.max(...row.map(v=>v.base.right)))/2;
    const width=compact?Math.min(originalWidth,Math.max(...live.map(v=>{
      const b=g.union(v.items.map(ink));return b.right-b.x+2*v.spec.padLeft;
    }))):originalWidth;
    let x=center-(width*live.length+cardGap*(live.length-1))/2;
    const padded=[];
    for(const item of live){
      const {spec,holder,items}=item;
      const frame=holder.localName==='rect'?holder:holder.firstElementChild;
      for(const entry of spec.flows||[]){
        const nodes=group(entry.ids);
        if(nodes.length>1) flow(nodes,ink(nodes[0]).y,entry.gaps);
      }
      if(!items.length) throw new Error('A visible card is empty: '+spec.frame);
      if(compact){
        const before=g.bounds(frame);
        const dx=x-before.x;
        g.move(holder,dx,0);
        if(holder===frame) items.forEach(el=>g.move(el,dx,0));
        frame.setAttribute('width',width);
        x+=width+cardGap;
      }
      if(spec.hasInline){
        const boxes=items.map(ink);
        if(items.length===2){
          const a=boxes[0],b=boxes[1];
          g.move(items[1],0,(a.y+a.bottom-b.y-b.bottom)/2);
        }
      }else flow(items,top+padTop,spec.gaps.map(value=>spec.gap??value));
      const content=g.union(items.map(ink));
      if(spec.hasInline) items.forEach(el=>g.move(el,0,top+padTop-content.y));
      const height=Math.max(spec.minimum,content.bottom-content.y+padTop+padBottom);
      const frameBox=g.bounds(frame);
      g.move(frame,0,top-frameBox.y);
      frame.dataset.cardId=spec.frame;
      frame.dataset.cardTop=padTop;
      frame.dataset.cardBottom=padBottom;
      frame.dataset.cardRow=String(layout.rows.indexOf(row));
      frame.dataset.cardItems=JSON.stringify(spec.fields.filter(id=>g.find(id)));
      padded.push({frame,height});
    }
    const height=Math.max(...padded.map(v=>v.height));
    for(const {frame} of padded) frame.setAttribute('height',height);
    priorAdjustment+=height-baseHeight;
  }

  const c=layout.columnLayout;
  if(c){
    const headers=group(c.header?.ids||[]);
    const columns=c.columns.map(spec=>({items:group(spec.ids),gap:spec.gap??24}));
    const measure=(els,gap)=>els.reduce((n,el)=>{const b=ink(el);return n+b.bottom-b.y;},0)+Math.max(0,els.length-1)*gap;
    const hg=c.header?.gap??24, heights=columns.map(v=>measure(v.items,v.gap));
    const rowHeight=Math.max(...heights), headHeight=measure(headers,hg), gap=headers.length?(c.gap??40):0;
    const top=(c.centerY??540)-(headHeight+gap+rowHeight)/2;
    flow(headers,top,headers.map(()=>hg));
    columns.forEach((v,i)=>flow(v.items,top+headHeight+gap+(rowHeight-heights[i])/2,v.items.map(()=>v.gap)));
    svg.dataset.auditColumns=JSON.stringify({header:c.header?.ids||[],columns:c.columns.map(v=>v.ids),y:c.centerY??540,gap});
  }
  positionNativeList(svg,g,layout.nativeList);
  if(layout.stack){
    const all=group(layout.stack.ids), gap=layout.stack.gap;
    if(all.length){
      flow(all,layout.stack.top??ink(all[0]).y,all.map(()=>gap));
      svg.dataset.auditStacks=JSON.stringify({ids:all.map(el=>el.id),gap});
    }
  }
  if(layout.centerGroup){
    const {ids,x,y}=layout.centerGroup, elements=group(ids), box=g.union(elements.map(ink));
    const dx=x==null?0:x-(box.x+box.right)/2, dy=y==null?0:y-(box.y+box.bottom)/2;
    elements.forEach(el=>g.move(el,dx,dy));
    svg.dataset.auditCenter=JSON.stringify({ids,x,y});
  }
  for(const title of svg.querySelectorAll('text[data-center-with-frames]')){
    const frames=group(title.dataset.centerWithFrames.split(' '));
    if(!frames.length) continue;
    const grid=g.union(frames.map(g.bounds));
    const text=ink(title);
    g.move(title,0,(grid.y+grid.bottom-text.y-text.bottom)/2);
  }
}
if (typeof module !== 'undefined') module.exports={svgGeometry,writeSvgText,configureSvgLayout,applySvgLayout};

function editGeneralSvg(event){
  const original=event.target.closest('text[data-b24-text]');
  if(!original||original.hasAttribute('data-free-text')||document.fullscreenElement) return;
  const svg=original.ownerSVGElement;
  const baseline=svg.outerHTML;
  b24TextEdit(event);
  const editor=svg.querySelector('.b24-text-editor');
  const shell=editor?.closest('foreignObject');
  if(!editor||!shell) return;
  let changed=false;
  editor.addEventListener('input',event=>{changed=true;event.stopPropagation();});
  editor.addEventListener('blur',()=>{
    if(!changed||!shell.isConnected) return;
    const value=editor.innerText;
    try{
      shell.replaceWith(original);
      writeSvgText(original,value,Number(original.dataset.lineStep)||undefined);
      applySvgLayout(svg,slides[index].composition||{});
      slides[index].html=compactHTML($('canvas').innerHTML);
      if(original.id==='title'){
        const title=value.replace(/\s+/g,' ').trim();
        if(title){slides[index].title=title;$('thumbs').children[index].title=title;$('slide').setAttribute('aria-label',title);}
      }
      labelGallery();
      refreshThumbnail(index,true);
      sync();
      markDirty();
    }catch(error){
      $('canvas').innerHTML=baseline;
      $('status').textContent='Правка не поместилась: '+error.message;
    }
  },{once:true});
}

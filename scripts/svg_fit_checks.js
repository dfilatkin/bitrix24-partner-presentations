'use strict';
module.exports=async function svgChecks() {
  const svg=document.querySelector('#canvas > svg');
  const {find,ink,union,bounds}=svgGeometry(svg);
  const errors=[],cards=[];
  const tolerance=1.5;
  const close=(a,b)=>Math.abs(a-b)<=tolerance;
  const group=ids=>union(ids.map(id=>ink(find(id))));
  const right=1920,bottom=1080;
  const view=svg.viewBox.baseVal;
  const pair=find('brand-pair'), partner=find('partner-logo'), separator=find('separator'), brand=find('logo');
  if(pair || partner || brand || separator){
    if(!pair || !partner || !brand || !separator || [partner,separator,brand].some(el=>el.parentElement!==pair)){
      errors.push('Фирменная подпись должна содержать оба логотипа и знак ×.');
    }else{
      if(partner.dataset.partnerSupplied!=='true') errors.push('В фирменной подписи остался демонстрационный знак партнёра.');
      const cross=bounds(separator), mark=bounds(brand);
      if(cross.right>=mark.x || partner.nextElementSibling!==separator || separator.nextElementSibling!==brand){
        errors.push('Порядок логотипов должен быть «Партнёр × Битрикс24».');
      }
    }
  }
  if(view.x!==0||view.y!==0||view.width!==right||view.height!==bottom) errors.push('Wrong 1920 × 1080 viewBox.');
  const texts=[...svg.querySelectorAll('text[data-b24-text]')];
  const lines=[];
  for(const el of texts){
    if(el.dataset.slotResolved!=='true') errors.push('Unresolved SVG field: '+el.id);
    const b=ink(el);
    if(b.x < -tolerance||b.y < -tolerance||b.right > right+tolerance||b.bottom > bottom+tolerance) {
      errors.push('Text outside slide: '+el.id);
    }
    for(const span of el.querySelectorAll('tspan')){
      if(!span.textContent.trim()) continue;
      const line=bounds(span);
      if(span.getComputedTextLength()>Number(el.dataset.textWidth)+tolerance) errors.push('Text exceeds native width: '+el.id);
      const align=el.dataset.textAlign, anchor=Number(el.dataset.layoutAnchor);
      if(Number.isFinite(anchor)&&['center','right'].includes(align)){
        const end=Number(span.getAttribute('x'))+span.getComputedTextLength()/(align==='center'?2:1);
        if(!close(end,anchor)) errors.push('Line is off its text axis: '+el.id);
      }
      lines.push({el,...line});
    }
  }
  for(let i=0;i<lines.length;i++) for(let j=i+1;j<lines.length;j++){
    const a=lines[i],b=lines[j];
    if(a.el===b.el) continue;
    const w=Math.min(a.right,b.right)-Math.max(a.x,b.x), h=Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y);
    if(w>3&&h>4) errors.push('Overlapping fields: '+a.el.id+' / '+b.el.id);
  }
  for(const frame of svg.querySelectorAll('[data-card-id]')){
    const f=bounds(frame),c=group(JSON.parse(frame.dataset.cardItems));
    const row={id:frame.dataset.cardId,row:frame.dataset.cardRow,x:f.x,y:f.y,width:f.right-f.x,height:f.bottom-f.y,
      top:c.y-f.y,bottom:f.bottom-c.bottom,left:c.x-f.x,right:f.right-c.right};
    if(!close(row.top,Number(frame.dataset.cardTop))) errors.push('Incorrect visible top padding: '+row.id);
    if(row.bottom<Number(frame.dataset.cardBottom)-tolerance||row.left < -tolerance||row.right < -tolerance) {
      errors.push('Card contents overflow: '+row.id);
    }
    if(f.x<0||f.y<0||f.right>right+tolerance||f.bottom>bottom+tolerance) errors.push('Card exceeds slide: '+row.id);
    cards.push(row);
  }
  for(const key of new Set(cards.map(c=>c.row))){
    const row=cards.filter(c=>c.row===key).sort((a,b)=>a.x-b.x);
    const anchor=row[0];
    for(const c of row.slice(1)) for(const metric of ['y','width','height','top']){
      if(!close(c[metric],anchor[metric])) errors.push('Cards disagree on '+metric+': '+c.id);
    }
    const gaps=row.slice(1).map((c,i)=>c.x-row[i].x-row[i].width);
    if(gaps.some(gap=>gap < -tolerance||!close(gap,gaps[0]))) errors.push('Unequal card row gaps: '+key);
  }
  if(svg.dataset.auditCenter){
    const {ids,x,y}=JSON.parse(svg.dataset.auditCenter), b=group(ids);
    if(x!=null&&!close((b.x+b.right)/2,x)||y!=null&&!close((b.y+b.bottom)/2,y)) errors.push('Visible group is off its reference axis.');
  }
  if(svg.dataset.auditColumns){
    const c=JSON.parse(svg.dataset.auditColumns);
    const columns=c.columns.map(group);
    const centers=columns.map(b=>(b.y+b.bottom)/2);
    if(centers.some(y=>!close(y,centers[0]))) errors.push('Column visible centers differ.');
    const area=union([...columns,...(c.header.length?[group(c.header)]:[])]);
    if(!close((area.y+area.bottom)/2,c.y)) errors.push('Column composition is off its vertical axis.');
    if(c.header.length&&!close(Math.min(...columns.map(b=>b.y))-group(c.header).bottom,c.gap)) errors.push('Incorrect gap above columns.');
  }
  if(svg.dataset.auditStacks){
    const {ids,gap}=JSON.parse(svg.dataset.auditStacks), boxes=ids.map(id=>ink(find(id)));
    if(boxes.slice(1).some((b,i)=>!close(b.y-boxes[i].bottom,gap))) errors.push('Incorrect visible stack gaps.');
  }


  const layout=slides[index].templateLayout;
  if(layout==='M55'){
    const title=find('title');
    const frames=Array.from({length:4},(_,i)=>find('card_'+(i+1)+'-frame')).filter(Boolean);
    if(title && frames.length){
      const text=ink(title), grid=union(frames.map(bounds));
      if(!close((text.y+text.bottom)/2,(grid.y+grid.bottom)/2)) errors.push('M55: заголовок смещён относительно центра сетки карточек.');
    }
  }
  if(layout==='M01'&&index!==0) errors.push('M01 is reserved for the opening slide.');
  const badge=find('Supertitle');
  if(badge&&['M44B','M44C'].includes(layout)){
    const native=layout==='M44C'?['#006DFF','white']:['#E8D1FF','#12112F'];
    const fill=badge.querySelector('rect')?.getAttribute('fill');
    const ink=badge.querySelector('text')?.getAttribute('fill');
    if(fill!==native[0]||ink!==native[1]) errors.push('Scenario badge differs from the layout color variant.');
  }
  const template=svg.getAttribute('aria-label')?.match(/^Макет (M22|M44B|M44C)$/)?.[1];
  if(template){
    const fill={M22:'#CCF31E',M44B:'#E8D1FF',M44C:'#08A6FF'}[template];
    const entries=[...find('list')?.children||[]].filter(el=>/^list_line(?:_\d+)?$/.test(el.id));
    const expected=new Map((slides[index].composition?.nativeList||[]).map(item=>[item.id,item]));
    let left, bottom;
    for(const item of entries){
      const field=item.querySelector('text[data-b24-text]');
      const spans=[...field?.querySelectorAll('tspan')||[]].filter(line=>line.textContent.trim());
      const markers=item.querySelectorAll('g[id^="bullet"] circle');
      if(!spans.length){
        if(markers.length) errors.push('Empty list item retains a marker: '+item.id);
        continue;
      }
      if(markers.length!==1){
        errors.push('Expected one circle for the list item: '+item.id);
        continue;
      }
      const marker=markers[0];
      const dot=bounds(marker);
      const first=bounds(spans[0]);
      left??=first.x;
      if(!close(dot.right-dot.x,20)||!close(dot.bottom-dot.y,20)) errors.push('Incorrect 20 px list marker: '+item.id);
      if(getComputedStyle(marker).stroke!=='none'||marker.getAttribute('fill')?.toUpperCase()!==fill){
        errors.push('Wrong list marker color or stroke: '+item.id);
      }
      if(!close(first.x-dot.right,18)) errors.push('Incorrect 18 px marker gap: '+item.id);
      if(!close((first.y+first.bottom)/2,(dot.y+dot.bottom)/2)) errors.push('List marker is off the first line: '+item.id);
      if(spans.some(line=>!close(bounds(line).x,left))) errors.push('List lines have unequal left edges: '+item.id);
      if(!expected.has(item.id)) errors.push('Missing native list geometry: '+item.id);
      else if(bottom!==undefined&&!close(first.y-bottom,expected.get(item.id).gap)){
        errors.push('Incorrect gap between list items: '+item.id);
      }
      bottom=bounds(spans.at(-1)).bottom;
    }
  }

  const href=el=>el.getAttribute('href')||el.getAttribute('xlink:href');
  const matrix=list=>{
    let m=new DOMMatrix();
    for(let i=0;i<(list?.numberOfItems||0);i++) m=m.multiply(list.getItem(i).matrix);
    return m;
  };
  for(const slot of svg.querySelectorAll('[data-3d-slot]')){
    try {
      let image=slot; const t=svg.getCTM().inverse().multiply(slot.getCTM()); let m=new DOMMatrix([t.a,t.b,t.c,t.d,t.e,t.f]);
      if(slot.localName!=='image'){
        const pattern=find(slot.getAttribute('fill')?.match(/^url\(#(.+)\)$/)?.[1]);
        if(!pattern || pattern.hasAttribute('viewBox')) throw new Error('Unsupported 3D image pattern.');
        m=m.multiply(matrix(pattern.patternTransform.baseVal));
        if(pattern.getAttribute('patternContentUnits')==='objectBoundingBox'){
          const rect=slot.getBBox();m=m.scale(rect.width,rect.height);
        }
        image=pattern.firstElementChild;
        if(image?.localName==='use'){
          m=m.multiply(matrix(image.transform.baseVal));image=find(href(image)?.slice(1));
        }
        if(image?.localName!=='image') throw new Error('Missing raster in 3D slot.');
        m=m.multiply(matrix(image.transform.baseVal));
      }
      const uri=href(image);
      if(!uri?.startsWith('data:image/')) throw new Error('Expected an embedded raster.');
      const raster=new Image();raster.src=uri;await raster.decode();
      let w=image.width.baseVal.value,h=image.height.baseVal.value;
      const fit=image.getAttribute('preserveAspectRatio')||'xMidYMid meet';
      if(!fit.includes('none')){
        const fn=fit.includes('slice')?Math.max:Math.min;
        const scale=fn(w/raster.naturalWidth,h/raster.naturalHeight);
        w=raster.naturalWidth*scale;h=raster.naturalHeight*scale;
      }
      const x=Math.hypot(m.a,m.b),y=Math.hypot(m.c,m.d);
      const a=w*x/raster.naturalWidth,b=h*y/raster.naturalHeight;
      if(!a||!b||Math.abs(a-b)>.005*Math.max(a,b)||Math.abs(m.a*m.c+m.b*m.d)>.005*x*y) throw new Error('3D aspect ratio changed.');
      if(a>1.00001 || b>1.00001) throw new Error('3D raster enlarged beyond its native resolution.');
    }catch(error){errors.push('3D '+slot.dataset['3dSlot']+': '+error.message);}
  }
  return {errors:[...new Set(errors)],cards};
};

// Runs in the presentation page. Detects component-boundary failures missed by text/text checks.
module.exports=function(){
 const root=document.getElementById('canvas'),base=root.getBoundingClientRect(),scale=base.width/1280,errors=[];
 const rect=e=>{const r=e.getBoundingClientRect();return{x:(r.x-base.x)/scale,y:(r.y-base.y)/scale,w:r.width/scale,h:r.height/scale}};
 const inside=(a,b,p=0)=>a.x>=b.x+p-1&&a.y>=b.y+p-1&&a.x+a.w<=b.x+b.w-p+1&&a.y+a.h<=b.y+b.h-p+1;
 const overlap=(a,b)=>Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)>1&&Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>1;
 const cards=[...root.querySelectorAll('.object.shape')].filter(e=>{const s=getComputedStyle(e),r=rect(e);return r.w>80&&r.h>48&&parseFloat(s.borderTopLeftRadius)>=8&&(s.backgroundImage!=='none'||s.backgroundColor!=='rgba(0, 0, 0, 0)')}).map(el=>({el,id:el.dataset.object,box:rect(el),padding:Number(el.dataset.cardPadding||24),content:0,bounds:[]}));
 if(root.dataset.feature4Error)errors.push(root.dataset.feature4Error);
 if(typeof slides!=='undefined'&&slides[index].templateLayout===4){
  const policy=slides[index].featurePolicy,icons=['s4-o10','s4-o12','s4-o14','s4-o16'].map(id=>root.querySelector('[data-object="'+id+'"]')).filter(Boolean);
  if(policy&&(!policy.iconsAllowed||policy.hasDescription)&&icons.length)errors.push('feature layout: icon row must be absent');
  for(const icon of icons){const b=rect(icon);if(!inside(b,{x:0,y:0,w:1280,h:720}))errors.push('feature icon outside slide: '+icon.dataset.object);}
 }
 if(typeof slides!=='undefined'&&slides[index].composition?.columnLayout){
  const cfg=slides[index].composition.columnLayout,get=id=>root.querySelector('[data-object="'+id+'"]');
  const bounds=ids=>{const bs=ids.map(get).filter(Boolean).map(rect);return {top:Math.min(...bs.map(b=>b.y)),bottom:Math.max(...bs.map(b=>b.y+b.h))}};
  const header=bounds(cfg.header.ids),columns=cfg.columns.map(c=>bounds(c.ids));
  const centers=columns.map(b=>(b.top+b.bottom)/2);
  if(Math.max(...centers)-Math.min(...centers)>1)errors.push('column vertical centers differ');
  const top=Math.min(header.top,...columns.map(b=>b.top)),bottom=Math.max(header.bottom,...columns.map(b=>b.bottom));
  if(Math.abs((top+bottom)/2-(cfg.centerY??360))>1)errors.push('composition vertical center differs');
  if(cfg.header.ids.length&&Math.abs(Math.min(...columns.map(b=>b.top))-header.bottom-(cfg.gap??40))>1)errors.push('heading to columns gap differs');
  for(const group of [cfg.header,...cfg.columns])for(let i=1;i<group.ids.length;i++){
   const before=get(group.ids[i-1]),after=get(group.ids[i]);if(!before||!after){errors.push('column group member missing');continue}
   if(Math.abs(rect(after).y-rect(before).y-rect(before).h-(group.gap??24))>1)errors.push('column flow gap differs: '+group.ids[i]);
  }
 }

 const byId=new Map(cards.map(c=>[c.id,c])),ctx=document.createElement('canvas').getContext('2d'),metrics=new Map();
 const inkLines=node=>{const style=getComputedStyle(node.parentElement),font=style.fontStyle+' '+style.fontWeight+' '+style.fontSize+' '+style.fontFamily;ctx.font=font;const lines=new Map();for(let i=0;i<node.textContent.length;i++){const ch=node.textContent[i];if(/\s/.test(ch))continue;const range=document.createRange();range.setStart(node,i);range.setEnd(node,i+1);const r=range.getBoundingClientRect();if(!r.width||!r.height)continue;const key=font+'|'+ch;let m=metrics.get(key);if(!m){m=ctx.measureText(ch);metrics.set(key,m)}const x=(r.x-base.x)/scale,y=(r.y-base.y)/scale,baseline=y+m.fontBoundingBoxAscent,lineKey=Math.round(y*10);const ink={left:x-m.actualBoundingBoxLeft,right:x+m.actualBoundingBoxRight,top:baseline-m.actualBoundingBoxAscent,bottom:baseline+m.actualBoundingBoxDescent};const old=lines.get(lineKey);if(old){old.left=Math.min(old.left,ink.left);old.right=Math.max(old.right,ink.right);old.top=Math.min(old.top,ink.top);old.bottom=Math.max(old.bottom,ink.bottom)}else lines.set(lineKey,ink)}return[...lines.values()].map(a=>({x:a.left,y:a.top,w:a.right-a.left,h:a.bottom-a.top}))};
 for(const el of root.querySelectorAll('.textbox')){
  const owner=el.dataset.cardOwner?byId.get(el.dataset.cardOwner):null;
  if(el.dataset.cardOwner&&!owner)errors.push('card owner missing: '+el.dataset.object+' -> '+el.dataset.cardOwner);
  if(owner&&el.classList.contains('slide-label'))owner.bounds.push(rect(el));
  if(owner)el.querySelectorAll('.bullet').forEach(marker=>owner.bounds.push(rect(marker)));
  const walk=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let node;
  while(node=walk.nextNode()){
   if(!node.textContent.trim())continue;for(const line of inkLines(node)){if(line.w<.1||line.h<.1)continue;
    if(typeof slides!=='undefined'&&slides[index].templateLayout===4){for(const id of ['s4-o10','s4-o12','s4-o14','s4-o16']){const icon=root.querySelector('[data-object="'+id+'"]');if(icon&&overlap(line,rect(icon)))errors.push('feature icon overlaps text: '+id+' / '+el.dataset.object);}}
    if(owner)owner.bounds.push(line);
    if(owner&&!inside(line,owner.box,owner.padding))errors.push('text exceeds card padding: '+el.dataset.object+' / '+owner.id);
    for(const card of cards){
     if(inside(line,card.box,card.padding)){card.content++;continue}
     if(overlap(line,card.box))errors.push('text crosses card boundary: '+el.dataset.object+' / '+card.id);
    }
   }
  }
  for(const p of el.querySelectorAll('[data-component="bullet-item"]')){
   const s=getComputedStyle(p);
   for(const [key,attr] of [['marginTop','listMarginTop'],['marginBottom','listMarginBottom']])if(p.dataset[attr]!==undefined&&Math.abs(parseFloat(s[key])-parseFloat(p.dataset[attr]))>.1)errors.push('list spacing changed: '+el.dataset.object+' / '+key);
  }
 }
 for(const media of root.querySelectorAll('.object.media,.object.content-icon')){
  if(media.classList.contains('background'))continue;const r=rect(media);const owner=byId.get(media.dataset.cardOwner);if(owner)owner.bounds.push(r);
  for(const card of cards)if(inside(r,card.box,0))card.content++;
 }

 const configured=new Set((typeof slides!=='undefined'?slides[index].composition?.cards||[]:[]).map(c=>c.frame));
 for(const card of cards){
  if(!card.content)errors.push('orphan card without contained content: '+card.id);
  if(!configured.has(card.id)||!card.bounds.length)continue;
  const left=Math.min(...card.bounds.map(r=>r.x)),right=Math.max(...card.bounds.map(r=>r.x+r.w)),top=Math.min(...card.bounds.map(r=>r.y)),bottom=Math.max(...card.bounds.map(r=>r.y+r.h)),f=card.box;
  card.fields={top:top-f.y,bottom:f.y+f.h-bottom,left:left-f.x,right:f.x+f.w-right};
  if(Math.abs(card.fields.top-card.fields.bottom)>1)errors.push('card visible top/bottom padding differs: '+card.id);
  if(Math.abs(card.fields.left-card.fields.right)>1)errors.push('card visible left/right padding differs: '+card.id);
 }

 return{errors:[...new Set(errors)],cards:cards.map(c=>({id:c.id,padding:c.padding,contentFragments:c.content,visiblePadding:c.fields||null}))};
};

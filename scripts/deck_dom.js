'use strict';

async function buildSlides({referenceSlides, plan, assets, layoutSource}) {
  const {svgGeometry, writeSvgText, configureSvgLayout, applySvgLayout} = (() => {
    const module={exports:{}};
    return new Function('module',layoutSource+';return module.exports;')(module);
  })();
  const svgNS='http://www.w3.org/2000/svg';
  const htmlNS='http://www.w3.org/1999/xhtml';
  const catalog=new Map(referenceSlides.map(s=>[s.templateLayout,s]));
  const canonical=value=>value.replace(/\s+/g,' ').trim();
  const native = id => new Error('Unknown or ambiguous native field: '+id);
  const formats=['video','image','icon','3d'];
  const mediaBank={...assets};
  const result=[], report=[];

  async function fitPartnerLogo(slot, dataUri, {opticalCenterY, opticalHeight}) {
    const image=new Image();
    image.src=dataUri;
    await image.decode();
    const canvas=document.createElement('canvas');
    const ratio=Math.min(1,768/Math.max(image.naturalWidth,image.naturalHeight));
    const w=canvas.width=Math.max(1,Math.round(image.naturalWidth*ratio));
    const h=canvas.height=Math.max(1,Math.round(image.naturalHeight*ratio));
    const ctx=canvas.getContext('2d');
    ctx.drawImage(image,0,0,w,h);
    const pixels=ctx.getImageData(0,0,w,h).data, rows=new Uint32Array(h);
    let left=w,right=0,top=h,bottom=0;
    for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
      if(pixels[(y*w+x)*4+3]<32) continue;
      rows[y]++;left=Math.min(left,x);right=Math.max(right,x+1);
      top=Math.min(top,y);bottom=Math.max(bottom,y+1);
    }
    if(right<=left) throw new Error('The partner logo has no visible artwork.');
    let center=(top+bottom)/2;
    if(opticalCenterY!==undefined) {
      if(!Number.isFinite(opticalCenterY)||opticalCenterY<0||opticalCenterY>1)
        throw new Error('opticalCenterY must be between 0 and 1.');
      center=top+(bottom-top)*opticalCenterY;
    }else if(slot.dataset.stackedMark==='true' || (bottom-top)>(right-left)*1.15) {
      // A separate caption stays below the axis of the main emblem.
      let gap=0;
      for(let y=Math.ceil(center);y<bottom;y++) {
        if(rows[y]===0) {gap++;continue;}
        if(gap>=(bottom-top)*0.04) {center=(top+y-gap)/2;break;}
        gap=0;
      }
    }
    const scaleX=image.naturalWidth/w,scaleY=image.naturalHeight/h;
    const pair=slot.parentElement;
    const slotWidth=Number(slot.getAttribute('width'));
    const slotHeight=Number(slot.getAttribute('height'));
    const visibleWidth=(right-left)*scaleX, visibleHeight=(bottom-top)*scaleY;
    const heightLimit=slotWidth>3*slotHeight && visibleWidth<1.5*visibleHeight ? slotHeight*1.5 : slotHeight;
    const brand=pair.querySelector('#logo');
    const axis=Number(slot.dataset.lockupAxis);
    const slotX=Number(slot.getAttribute('x'));
    const brandRight=Number(brand.getAttribute('x'))+Number(brand.getAttribute('width'));
    let fit=Math.min(slotWidth/visibleWidth,heightLimit/visibleHeight);
    if(opticalHeight!==undefined){
      if(!Number.isFinite(opticalHeight)||opticalHeight<=0||opticalHeight>1)
        throw new Error('opticalHeight must be greater than 0 and at most 1.');
      const capHeight=Number(brand.dataset.capHeight);
      if(!(capHeight>0)) throw new Error('Missing reference cap height for the Bitrix24 wordmark.');
      fit=Math.min(capHeight/(visibleHeight*opticalHeight),1.5*slotWidth/visibleWidth,1.5*heightLimit/visibleHeight);
    }
    const extra=slotWidth-visibleWidth*fit;
    const anchor=pair.dataset.anchor;
    const offset=anchor==='right'?extra:anchor==='center'?extra/2:0;
    slot.setAttribute('x',slotX+offset-left*scaleX*fit);
    slot.setAttribute('y',axis-center*scaleY*fit);
    slot.setAttribute('width',image.naturalWidth*fit);
    slot.setAttribute('height',image.naturalHeight*fit);
    for(const element of pair.querySelectorAll('#separator,#logo')) {
      element.setAttribute('transform','translate('+(offset-extra)+' 0)');
    }
    if(extra<0){
      // Keep the entire enlarged lockup in its native safe area, about its original anchor.
      const width=brandRight-slotX, scale=width/(width-extra);
      const anchorX=anchor==='right'?brandRight:anchor==='center'?(slotX+brandRight)/2:slotX;
      pair.setAttribute('transform','translate('+anchorX+' '+axis+') scale('+scale+') translate('+(-anchorX)+' '+(-axis)+')');
    }
    slot.dataset.partnerSupplied='true';
    slot.setAttribute('aria-label','Логотип партнёра');
  }

  for (const [offset, spec] of plan.slides.entries()) {
    const prefix='Slide '+(offset+1)+' ('+spec.layout+'): ';
    let svg;
    try {
      const base=catalog.get(spec.layout);
      if (!base) throw new Error('Unknown layout.');
      const template=document.createElement('template');
      template.innerHTML=base.html.trim();
      svg=template.content.firstElementChild;
      if(svg?.namespaceURI!==svgNS || template.content.children.length!==1) throw new Error('Invalid SVG template.');
      svg.style.cssText='position:absolute;left:-10000px;width:1920px;height:1080px';
      document.body.append(svg);
      const find=id=>{
        const found=[...svg.querySelectorAll('[id]')].filter(el=>el.id===id);
        if(found.length!==1) throw native(id);
        return found[0];
      };
      const g=svgGeometry(svg);
      const allText=[...svg.querySelectorAll('text[data-b24-text]')];
      if(new Set(allText.map(el=>el.id)).size!==allText.length) throw new Error('Text IDs are ambiguous.');
      const removals=(spec.removeObjects||[]).map(find);
      for(const el of removals){
        const protection = el.closest('[id="brand-pair"]') || el.matches('[data-3d-slot]') ||
          el.querySelector('[data-3d-slot],[id="brand-pair"]');
        if(protection || el.parentElement===svg || el.closest('defs')) throw new Error('Protected template object: '+el.id);
      }
      const absent=el=>removals.some(parent=>parent===el || parent.contains(el));
      const slots=spec.slots||{};
      const keeps=new Set(spec.keepText||[]);
      for(const key of [...Object.keys(slots),...keeps]){
        if(!allText.some(el=>el.id===key)) throw native(key);
        if(keeps.has(key) && Object.hasOwn(slots,key)) throw new Error('Duplicate decision for field: '+key);
      }
      const composition=configureSvgLayout(svg,{...base.defaultComposition,...spec.composition});
      for(const el of allText){
        if(absent(el)) continue;
        if(keeps.has(el.id)){el.dataset.slotResolved='true';continue;}
        if(!Object.hasOwn(slots,el.id)) throw new Error('Unresolved native field: '+el.id);
        const value=slots[el.id];
        if(value===null){
          const label=el.parentElement;
          if(/^label(?:_\d+)?$/.test(label.id) && label.querySelector('rect')){
            if(label.previousElementSibling?.localName==='foreignObject') label.previousElementSibling.remove();
            label.remove();
          }else el.remove();
          continue;
        }
        const text=Array.isArray(value)?value.join('\n'):value;
        if(typeof text!=='string'||!text.trim()) throw new Error('Use text, a string array or null: '+el.id);
        const original=canonical([...el.querySelectorAll('tspan')].map(s=>s.textContent).join(' '));
        if(canonical(text)===original) throw new Error('Use keepText for a deliberate unchanged field: '+el.id);
        if(spec.layout==='M10' && el.id.startsWith('Header 4')) el.setAttribute('font-weight','600');
        writeSvgText(el,value);
      }
      removals.forEach(el=>el.remove());

      for(const [id,media] of Object.entries(spec.media||{})){
        if(!formats.includes(media.type)) throw new Error('Unknown media type: '+media.type);
        const key=media.key;
        if(!mediaBank[key]) throw new Error('Media not embedded: '+id);
        const uri='asset:'+key;
        if(media.type==='video'){
          const full=spec.layout==='M42' && id==='video';
          const framed=spec.layout==='M69' && id==='image' || spec.layout==='M59' && ['image1','image2'].includes(id);
          if(!full && !framed) throw new Error('Видео поддерживается в M42 (video), M69 (image) и M59 (image1, image2).');
          if(framed && (!media.posterKey || !media.alt?.trim())) throw new Error('Для демонстрации в рамке укажи poster и alt.');
          const fo=document.createElementNS(svgNS,'foreignObject');
          const frame=framed ? find(id) : null;
          if(frame){
            for(const attr of ['id','x','y','width','height','clip-path','transform']) {
              if(frame.hasAttribute(attr)) fo.setAttribute(attr,frame.getAttribute(attr));
            }
            frame.replaceWith(fo);
          }else{
            for(const [k,v] of Object.entries({x:0,y:0,width:1920,height:1080})) fo.setAttribute(k,v);
            svg.append(fo);
          }
          const video=document.createElementNS(htmlNS,'video');
          video.setAttribute('src',uri);
          if(media.posterKey) video.setAttribute('poster','asset:'+media.posterKey);
          if(framed) video.dataset.tour='true';
          video.style.cssText='display:block;width:100%;height:100%;object-fit:'+(framed?'contain':'cover');
          if(media.sound) video.dataset.videoSound='on';
          if(media.loop ?? framed) video.setAttribute('loop','');
          if(media.alt) video.setAttribute('aria-label',media.alt);
          fo.append(video);
          continue;
        }
        const target = media.type==='3d' ?
          [...svg.querySelectorAll('[data-3d-slot]')].find(el=>el.dataset['3dSlot']===id || el.id===id) : find(id);
        if(!target) throw native(id);
        if(media.type==='icon'){
          const image=new DOMParser().parseFromString(atob(mediaBank[key].split(',')[1]),'image/svg+xml').documentElement;
          if(image.localName!=='svg'||image.querySelector('script, foreignObject')) throw new Error('Expected a stock SVG icon.');
          const box=target.getBBox();
          const node=document.importNode(image,true);
          for(const [k,v] of Object.entries({x:box.x,y:box.y,width:box.width,height:box.height})) node.setAttribute(k,v);
          target.replaceChildren(node);
        }else if(media.type==='3d'){
          const image=document.createElementNS(svgNS,'image');
          for(const attr of ['id','x','y','width','height','transform','data-3d-slot','clip-path','mask','filter','opacity']) {
            if(target.hasAttribute(attr)) image.setAttribute(attr,target.getAttribute(attr));
          }
          image.setAttribute('href',uri);
          image.setAttribute('preserveAspectRatio','xMidYMid meet');
          image.setAttribute('data-asset-code',media.asset);
          target.replaceWith(image);
        }else{
          let image=target;
          if(target.localName==='rect'){
            const id=target.getAttribute('fill')?.match(/^url\(#(.+)\)$/)?.[1];
            const pattern=id?find(id):null;
            image=pattern?.querySelector('image');
            const use=pattern?.querySelector('use');
            if(!image && use) image=find((use.getAttribute('href')||use.getAttribute('xlink:href')||'').slice(1));
          }
          if(image?.localName!=='image') throw new Error('A native image slot is required: '+id);
          if(image.hasAttribute('data-lockup-axis')) await fitPartnerLogo(image,mediaBank[key],media);
          image.removeAttribute('xlink:href');
          image.setAttribute('href',uri);
        }
      }

      if(spec.caption!=null){
        if(spec.layout!=='M42'||spec.media?.video||typeof spec.caption!=='string'||!spec.caption.trim()) throw new Error('A short placeholder caption belongs to M42 without video.');
        const title=find('H3 Medium'), label=title.cloneNode(true);
        label.id='placeholder-caption';
        label.setAttribute('font-size','36');
        label.setAttribute('font-weight','500');
        title.after(label);
        const anchor=label.querySelector('tspan');
        anchor.setAttribute('x',960-g.textMetrics(label,anchor.textContent).width/2);
        writeSvgText(label,spec.caption,47);
        composition.stack={ids:[title.id,label.id],gap:26};
        composition.centerGroup={ids:[title.id,label.id],y:540};
      }
      applySvgLayout(svg,composition);
      svg.removeAttribute('style');
      const visible=[...svg.querySelectorAll('text[data-b24-text]')].map(el=>[...el.querySelectorAll('tspan')].map(s=>s.textContent).join(' '));
      for(const required of spec.requiredTexts){
        if(!visible.some(value=>canonical(value)===canonical(required))) throw new Error('Missing required text: '+required);
      }
      const slide={...base,title:spec.title,notes:spec.notes,html:svg.outerHTML,composition};
      if(spec.outlineLevel!=null){
        if(!['chapter','section','slide'].includes(spec.outlineLevel)) throw new Error('outlineLevel: chapter, section или slide.');
        slide.outlineLevel=spec.outlineLevel;
      }
      result.push(slide);
      report.push({slide:offset+1,layout:spec.layout,sourceBlocks:spec.sourceBlocks,filled:visible.length});
    }catch(error){
      throw new Error(prefix+error.message);
    }finally{svg?.remove();}
  }
  return {slides:result,report,assets:mediaBank};
}
module.exports={buildSlides};

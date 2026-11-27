#!/usr/bin/env node
'use strict';
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const {launchBrowser}=require('./chrome_cdp.cjs');
const {args}=require('./common.cjs');

function inspectParts({parts,names,raster}) {
  const P='http://schemas.openxmlformats.org/presentationml/2006/main';
  const A='http://schemas.openxmlformats.org/drawingml/2006/main';
  const R='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const MC='http://schemas.openxmlformats.org/markup-compatibility/2006';
  const SVG='http://schemas.microsoft.com/office/drawing/2016/SVG/main';
  const findings=[];
  const add=(part,kind,details={})=>findings.push({part,kind,...details});
  const children=(node,ns,tag)=>[...(node?.children||[])].filter(el=>el.namespaceURI===ns&&el.localName===tag);
  const first=(node,ns,tag)=>children(node,ns,tag)[0];
  const all=(node,ns,tag)=>[...node.getElementsByTagNameNS(ns,tag)];
  const counts=values=>{
    const map=new Map();
    for(const value of values) map.set(value,(map.get(value)||0)+1);
    return map;
  };
  const normalized=(owner,target)=>{
    const base=target.startsWith('/')?[]:owner.split('/').slice(0,-1);
    for(const part of decodeURIComponent(target.split(/[?#]/,1)[0]).split('/')){
      if(part==='..') base.pop();
      else if(part && part!=='.') base.push(part);
    }
    return base.join('/');
  };
  for(const [part,n] of counts(names)) if(n>1) add(part,'duplicate_zip_entry',{count:n});
  const known=new Set(names), roots=new Map(), links=new Map(), parser=new DOMParser();
  for(const [part,xml] of Object.entries(parts)){
    const doc=parser.parseFromString(xml,'application/xml');
    if(doc.querySelector('parsererror')) add(part,'xml_parse');
    else roots.set(part,doc.documentElement);
  }
  for(const [part,root] of roots){
    if(!part.endsWith('.rels')) continue;
    const owner=part==='_rels/.rels'?'':part.replace(/(^|\/)_rels\//,'$1').slice(0,-5);
    if(owner&&!known.has(owner)) add(part,'relationship_owner_missing',{owner});
    const map=new Map();
    for(const el of root.children){
      const id=el.getAttribute('Id'), target=el.getAttribute('Target')||'';
      if(map.has(id)) add(part,'duplicate_relationship_id',{id});
      const resolved=el.getAttribute('TargetMode')==='External'?null:normalized(owner,target);
      if(resolved!==null&&!known.has(resolved)) add(part,'relationship_target_missing',{id,target:resolved});
      map.set(id,{target:resolved,type:el.getAttribute('Type')||''});
    }
    links.set(owner,map);
  }
  const relating=(part,type)=>[...(links.get(part)?.values()||[])].filter(v=>v.type.endsWith('/'+type)).map(v=>v.target);
  const propOrder=(el,buckets,part,group)=>{
    const children=[...el.children].map(v=>v.localName);
    const ranks=children.map(name=>buckets.findIndex(bucket=>bucket.split(' ').includes(name))).filter(n=>n>=0);
    if(ranks.some((n,i)=>i>0&&n<ranks[i-1])) add(part,group+'_child_order',{children});
    if(new Set(ranks).size<ranks.length) add(part,'duplicate_'+group,{children});
  };
  for(const [part,root] of roots){
    if(part.endsWith('.rels')) continue;
    const mapping=links.get(part)||new Map();
    const elements=[root,...root.querySelectorAll('*')];
    if(/^ppt\/(?:slides|slideMasters|slideLayouts)\//.test(part)){
      const shapeName=shape=>shape?.firstElementChild?.firstElementChild?.getAttribute('name');
      const pairs=all(root,P,'grpSp').filter(shape=>shapeName(shape)==='brand-pair');
      if(pairs.length>1) add(part,'multiple_brand_pairs');
      for(const pair of pairs){
        const pieces=[...pair.children].filter(el=>['sp','pic','grpSp'].includes(el.localName));
        if(pieces.map(shapeName).join(',')!=='partner-logo,separator,logo'){
          add(part,'partner_first_order_required');
          continue;
        }
        const xfrm=shape=>first(first(shape,P,'spPr'),A,'xfrm');
        const x=shape=>Number(first(xfrm(shape),A,'off')?.getAttribute('x'));
        if(!(x(pieces[0])<x(pieces[1]) && x(pieces[1])<x(pieces[2]))) add(part,'partner_must_appear_on_left');
      }
      for(const pic of all(root,P,'pic')){
        const relId=all(pic,A,'blip')[0]?.getAttributeNS(R,'embed');
        const src=mapping.get(relId)?.target||'';
        if((['logo','partner-logo'].includes(shapeName(pic)) || /\/co-b24-[^/]+$/.test(src)) &&
            !pairs.includes(pic.parentElement)) add(part,'logo_outside_brand_pair');
      }
    }
    for(const el of elements){
      for(const attr of el.attributes){
        if(attr.namespaceURI===R&&!mapping.has(attr.value)) add(part,'unresolved_relationship_id',{id:attr.value});
        if(attr.namespaceURI===MC||(el.namespaceURI===MC&&el.localName==='Choice'&&attr.name==='Requires')){
          const simple=['Ignorable','MustUnderstand','Requires'].includes(attr.localName);
          if(simple||['ProcessContent','PreserveElements','PreserveAttributes'].includes(attr.localName)){
            for(const value of attr.value.trim().split(/\s+/).filter(Boolean)){
              const prefix=simple?value:value.includes(':')?value.split(':')[0]:null;
              if(prefix&&!el.lookupNamespaceURI(prefix)) add(part,'undeclared_compatibility_prefix',{prefix});
            }
          }
        }
      }
      if(el.namespaceURI===A&&/^(pPr|defPPr|lvl[1-9]pPr)$/.test(el.localName)){
        propOrder(el,['lnSpc','spcBef','spcAft','buClrTx buClr','buSzTx buSzPct buSzPts','buFontTx buFont',
          'buNone buAutoNum buChar buBlip','tabLst','defRPr','extLst'],part,'paragraph_property');
      }
      if(el.namespaceURI===A&&['lnSpc','spcBef','spcAft'].includes(el.localName) &&
         [...el.children].filter(c=>c.namespaceURI===A&&['spcPct','spcPts'].includes(c.localName)).length!==1){
        add(part,'spacing_choice_count',{property:el.localName});
      }
      if([P,A].includes(el.namespaceURI)&&el.localName==='spPr'){
        propOrder(el,['xfrm','prstGeom custGeom','noFill solidFill gradFill blipFill pattFill grpFill',
          'ln','effectLst effectDag','scene3d','sp3d','extLst'],part,'shape_property');
      }
    }
    for(const pic of all(root,P,'pic')){
      const id=first(first(pic,P,'nvPicPr'),P,'cNvPr')?.getAttribute('id');
      const props=first(pic,P,'spPr');
      if(children(props,A,'prstGeom').length+children(props,A,'custGeom').length!==1) add(part,'picture_geometry_missing_or_ambiguous',{id});
      const blip=first(first(pic,P,'blipFill'),A,'blip');
      if(blip&&all(blip,SVG,'svgBlip').length){
        const target=mapping.get(blip.getAttributeNS(R,'embed'))?.target;
        if(!target||!known.has(target)) add(part,'svg_raster_fallback_missing',{id});
        else if(raster[target]?.some(pixel=>pixel<=1)) add(part,'svg_raster_fallback_is_placeholder',{id,target});
      }
    }
    for(const tree of all(root,P,'spTree')){
      if(tree.children[0]?.localName!=='nvGrpSpPr'||tree.children[1]?.localName!=='grpSpPr') add(part,'missing_shape_tree_header');
    }
    if(root.namespaceURI===P&&root.localName==='sld'){
      const ids=counts(all(root,P,'cNvPr').map(el=>el.getAttribute('id')));
      for(const [id,n] of ids) if(n>1) add(part,'duplicate_shape_id',{id});
      for(const el of elements) if(el.hasAttribute('spid')&&!ids.has(el.getAttribute('spid'))) add(part,'unresolved_shape_reference');
      for(const notes of relating(part,'notesSlide')){
        const backlinks=relating(notes,'slide');
        if(backlinks.length!==1||backlinks[0]!==part) add(part,'notes_slide_backlink_mismatch',{notes,backlinks});
      }
    }
    if(root.namespaceURI===P&&root.localName==='presentation'){
      const registered=new Set();
      for(const master of children(first(root,P,'notesMasterIdLst'),P,'notesMasterId')){
        const id=master.getAttributeNS(R,'id'), link=mapping.get(id);
        if(!link?.type.endsWith('/notesMaster')||!roots.has(link.target)) add(part,'notes_master_registration_invalid',{id});
        else registered.add(link.target);
      }
      for(const slideId of children(first(root,P,'sldIdLst'),P,'sldId')){
        const slide=mapping.get(slideId.getAttributeNS(R,'id'))?.target;
        for(const notes of relating(slide,'notesSlide')){
          const masters=relating(notes,'notesMaster');
          if(masters.length!==1) add(notes,'notes_master_relationship_count',{slide,count:masters.length});
          for(const master of masters) if(!registered.has(master)) add(notes,'notes_master_not_registered',{slide,master});
        }
      }
    }
  }
  return {status:findings.length?'fail':'pass',finding_count:findings.length,findings};
}

async function checkPptx(file,browser){
  const archive=path.resolve(file);
  const zip=(...options)=>execFileSync('unzip',[...options,archive],{maxBuffer:64*1024*1024});
  zip('-tqq');
  const names=zip('-Z1').toString('utf8').trim().split('\n');
  const parts=Object.create(null),raster=Object.create(null);
  for(const name of new Set(names)){
    if(!name.endsWith('.xml')&&!name.endsWith('.rels')&&!name.endsWith('.png')) continue;
    const pattern=name.replace(/[[?*]/g,c=>'['+c+']');
    const data=execFileSync('unzip',['-p',archive,pattern],{maxBuffer:64*1024*1024});
    if(name.endsWith('.png')){
      if(data.length>=24&&data.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))
        raster[name]=[data.readUInt32BE(16),data.readUInt32BE(20)];
    }else parts[name]=data.toString('utf8');
  }
  const session=await launchBrowser({browser});
  try{return await session.evaluate(inspectParts,{parts,names,raster});}
  finally{await session.close();}
}
if(require.main===module){
  Promise.resolve().then(async()=>{
    const opt=args(process.argv.slice(2),['pptx','browser']);
    if(!opt.pptx) throw new Error('Usage: check_pptx_structure.cjs --pptx FILE.pptx');
    const report=await checkPptx(opt.pptx,opt.browser);
    console.log(JSON.stringify(report,null,2));
    if(report.status!=='pass') process.exitCode=1;
  }).catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={checkPptx};

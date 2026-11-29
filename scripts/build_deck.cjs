#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {launchBrowser}=require('./chrome_cdp.cjs');
const {buildSlides}=require('./deck_dom.js');
const {root,reference,read,replace,sha,args,write}=require('./common.cjs');

const layoutSource=fs.readFileSync(path.join(__dirname,'layout_runtime.js'),'utf8');
const artwork=()=>JSON.parse(fs.readFileSync(path.join(root,'assets/blue-artwork.json'),'utf8'));
const source=()=>fs.readFileSync(reference,'utf8');
const mime={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp',
  '.svg':'image/svg+xml','.mp4':'video/mp4','.webm':'video/webm','.ogv':'video/ogg'};

function embed(plan, bank, templates) {
  if(!Array.isArray(plan.slides)||!plan.slides.length) throw new Error('Plan needs a nonempty slides array.');
  const copy=structuredClone(plan),assets={...bank};
  const branded = new Set(templates.filter(row=>row.html.includes('id="brand-pair"')).map(row=>row.templateLayout));
  const bitrixLogos = new Set(['logo-white.svg','logo-two-color.svg','logo-white-on-blue-plate.svg']
    .map(name=>'data:image/svg+xml;base64,'+fs.readFileSync(path.join(root,'assets/icons',name)).toString('base64')));
  const demos = new Set(templates.flatMap(row=>{
    const match=row.html.match(/<image\b[^>]*\bid="partner-logo"[^>]*\bhref="asset:([\w]+)"/);
    return match ? [bank[match[1]]] : [];
  }));
  let library;
  for(const item of copy.slides){
    if(typeof item.title!=='string'||typeof item.notes!=='string'||!Array.isArray(item.requiredTexts)||
       !Array.isArray(item.sourceBlocks)) throw new Error('Each slide needs title, notes, sourceBlocks and requiredTexts.');
    item.media ||= {};
    if(branded.has(item.layout)){
      const logo=item.media['partner-logo'] || copy.partnerLogo;
      if(!logo || logo.type!=='image') throw new Error(item.layout+': укажи официальный логотип партнёра в partnerLogo или media["partner-logo"].');
      item.media['partner-logo']={...logo};
    }
    for(const [slot,media] of Object.entries(item.media)){
      if(['brand-pair','logo','separator'].includes(slot)) throw new Error('Защищённая часть фирменной подписи: '+slot);
      let data;
      if(media.type==='3d'){
        library ||= artwork();
        data=library[media.asset]?.uri;
      }else if(media.type==='icon'){
        if(!['blue','lime'].includes(media.color)||!/^[-\w]+\.svg$/i.test(media.file)) {
          throw new Error('Select a stock icon filename and blue or lime.');
        }
        const folder=media.color==='lime'?'icons-lime':'icons';
        const file=path.join(root,'assets',folder,media.file);
        data='data:image/svg+xml;base64,'+fs.readFileSync(file).toString('base64');
      }else if(media.path){
        const type=mime[path.extname(media.path).toLowerCase()];
        if(!type?.startsWith(media.type+'/')) throw new Error('Invalid local media type: '+media.path);
        data='data:'+type+';base64,'+fs.readFileSync(media.path).toString('base64');
      }else data=media.dataUri;
      if(!/^data:(?:image|video)\/[\w.+-]+;base64,[A-Za-z0-9+/=]+$/.test(data||'')) {
        throw new Error('Media needs an embedded file: '+JSON.stringify(media).slice(0,150));
      }
      if(bitrixLogos.has(data)) throw new Error('Логотип Битрикс24 уже входит в фирменную подпись.');
      if(slot==='partner-logo' && (demos.has(data) || !/^data:image\/(?:svg\+xml|png);base64,/.test(data))) {
        throw new Error('Для партнёра нужен собственный SVG или прозрачный PNG.');
      }
      if(media.type==='video' && media.poster){
        const type=mime[path.extname(media.poster).toLowerCase()];
        if(!['image/png','image/jpeg','image/webp'].includes(type)) throw new Error('Для постера нужен PNG, JPEG или WebP.');
        const poster='data:'+type+';base64,'+fs.readFileSync(media.poster).toString('base64');
        media.posterKey='media'+sha(poster).slice(0,24);
        assets[media.posterKey]=poster;
      }
      media.key='media'+sha(data).slice(0,24);
      assets[media.key]=data;
      delete media.dataUri;
    }
  }
  return {plan:copy,assets};
}

function packageHtml(referenceSource, result, id){
  const marker=/<meta name="presentation-id" content="[^"]+">/;
  if(!marker.test(referenceSource)) throw new Error('Reference is missing its presentation ID.');
  let html=replace(referenceSource,'deck',result.slides);
  const used=new Set(result.slides.flatMap(row=>[...row.html.matchAll(/asset:([a-zA-Z0-9]+)/g)].map(m=>m[1])));
  html=replace(html,'assets',Object.fromEntries([...used].map(key=>{
    if(!result.assets[key]) throw new Error('Unknown embedded asset: '+key);
    return [key,result.assets[key]];
  })));
  html=html.replace(marker,'<meta name="presentation-id" content="'+id+'">\n<meta name="presentation-design" content="partner">');
  const hook=/\/\* partner-layout-runtime \*\/[\s\S]*?\/\* end-partner-layout-runtime \*\//;
  if(!hook.test(html)) throw new Error('Reference presenter is missing its layout runtime.');
  return html.replace(hook,()=>layoutSource);
}

async function buildDeck({plan,browser,session}){
  const html=source();
  const referenceSlides=read(html,'deck');
  const embedded=embed(plan,read(html,'assets'),referenceSlides);
  const running=session||await launchBrowser({browser});
  try{
    await running.navigate(pathToFileURL(reference).href);
    await running.evaluate(async()=>{await document.fonts.ready;return true;});
    const result=await running.evaluate(buildSlides,{referenceSlides,layoutSource,...embedded});
    const id=plan.presentationId||'b24-partner-'+randomUUID();
    if(!/^[\w-]+$/.test(id)) throw new Error('Invalid presentation ID.');
    return {html:packageHtml(html,result,id),report:{design:'partner',sourceSha256:sha(html),slides:result.report}};
  }finally{if(!session) await running.close();}
}

async function exportArtwork({asset,file,browser}){
  const data=artwork()[asset]?.uri;
  if(!data || path.extname(file).toLowerCase()!=='.png') throw new Error('Select a library asset and a PNG file.');
  const session=await launchBrowser({browser});
  try{
    const png=await session.evaluate(async uri=>{
      const image=new Image();
      image.src=uri;await image.decode();
      const canvas=document.createElement('canvas');
      canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
      canvas.getContext('2d').drawImage(image,0,0);
      return canvas.toDataURL('image/png').split(',')[1];
    },data);
    write(file,Buffer.from(png,'base64'));
  }finally{await session.close();}
}

async function main(){
  const opts=args(process.argv.slice(2),['plan','output','report','browser','list','describe','fields',
    'list-3d','export-3d','asset'],['list','list-3d']);
  if(opts['list-3d']){
    for(const [code,row] of Object.entries(artwork())) console.log(code+'  '+row.name);
    return;
  }
  if(opts['export-3d']){
    await exportArtwork({asset:opts.asset,file:opts['export-3d'],browser:opts.browser});
    return;
  }
  if(opts.list||opts.describe||opts.fields){
    const slides=read(source(),'deck');
    if(opts.list){for(const row of slides) console.log(row.templateLayout+'  '+row.title);return;}
    const row=slides.find(s=>s.templateLayout===(opts.describe||opts.fields).toUpperCase());
    if(!row) throw new Error('Unknown layout.');
    console.log(opts.describe ? row.aiCatalog : [...row.html.matchAll(/<text\b[^>]*\bid="([^"]+)"/g)].map(m=>m[1]).join('\n'));
    return;
  }
  if(!opts.plan||!opts.output||path.extname(opts.output).toLowerCase()!=='.html') {
    throw new Error('Usage: build_deck.cjs --plan FILE.json --output FILE.html [--report FILE] [--browser EXECUTABLE]');
  }
  if(new Set([opts.plan,opts.output,opts.report].filter(Boolean).map(file=>path.resolve(file))).size!==(opts.report?3:2)){
    throw new Error('Use distinct plan, output and report paths.');
  }
  const artifact=await buildDeck({plan:JSON.parse(fs.readFileSync(opts.plan,'utf8')),browser:opts.browser});
  write(opts.output,artifact.html);
  if(opts.report) write(opts.report,JSON.stringify(artifact.report,null,2));
  console.log(JSON.stringify({design:'partner',output:opts.output,slides:artifact.report.slides.length}));
}
if(require.main===module) main().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={buildDeck};

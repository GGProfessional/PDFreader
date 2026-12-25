import * as pdfjsLib from './vendor/pdf.min.mjs';
{
const $=i=>document.getElementById(i);
pdfjsLib.GlobalWorkerOptions.workerSrc='vendor/pdf.worker.min.mjs';
let job=0,pages=[],base='text',doc=null,engine=null,onOcr=()=>{};

/* ---------- OCR engine: loaded only when a page needs it. All files ship with the app. ---------- */
const local=p=>new URL(p,location.href).href;
function ocrEngine(){
  return engine??=(async()=>{
    const slow=new Promise((_,no)=>setTimeout(()=>no(Error('The reading engine did not start. Restart the app and try again.')),90000));
    return Promise.race([slow,Tesseract.createWorker('eng',1,{workerPath:local('vendor/worker.min.js'),workerBlobURL:false,corePath:local('vendor/core'),langPath:local('vendor/lang'),cacheMethod:'none',logger:m=>{if(m.status==='recognizing text')onOcr(m.progress)}})]);
  })().catch(e=>{engine=null;throw e instanceof Error?e:Error(String(e))});
}

/* ---------- Page to lines: {words:[{t,c}],x0,x1,y0,y1,p} ---------- */
function gapJoin(prev,x0,h){const g=x0-prev;return g>h*2.2?'\t':g>h*.12?' ':''}
async function textLines(page){
  const vp=page.getViewport({scale:1}),tc=await page.getTextContent(),out=[];let cur=null;
  for(const it of tc.items){
    if(it.str===undefined)continue;
    if(it.str.trim()){
      const m=pdfjsLib.Util.transform(vp.transform,it.transform),h=Math.hypot(m[2],m[3])||10,x=m[4],y=m[5];
      if(cur&&(Math.abs(y-cur.y1)>h*.5||x<cur.x1-h*2))cur=null;
      if(!cur){cur={s:'',x0:x,x1:x,y0:y-h,y1:y,h};out.push(cur)}
      else if(!/\s$/.test(cur.s)||x-cur.x1>h*2.2)cur.s=cur.s.trimEnd()+(gapJoin(cur.x1,x,h)||(/\s$/.test(cur.s)?' ':''));
      cur.s+=it.str;cur.x1=x+it.width;cur.h=Math.max(cur.h,h);
    }else if(cur&&it.str&&!/\s$/.test(cur.s))cur.s+=' ';
    if(it.hasEOL)cur=null;
  }
  return out.map(l=>({...l,words:[{t:l.s.trim(),c:100}]}));
}
function ocrLines(data){
  const out=[];let p=0;
  for(const b of data.blocks||[])for(const pa of b.paragraphs){p++;
    for(const l of pa.lines){
      const ws=l.words.filter(w=>w.text.trim()&&!(w.confidence<25&&!/[a-z0-9]/i.test(w.text)));if(!ws.length)continue;
      const h=l.bbox.y1-l.bbox.y0,words=[];
      ws.forEach((w,i)=>{if(i)words.push({t:w.bbox.x0-ws[i-1].bbox.x1>h*2.2?'\t':' ',c:100});words.push({t:w.text,c:w.confidence})});
      out.push({words,h,p,x0:l.bbox.x0,x1:l.bbox.x1,y0:l.bbox.y0,y1:l.bbox.y1});
    }}
  return out;
}

/* ---------- Lines to clean text ---------- */
const str=l=>l.words.map(w=>w.t).join('');
function layout(lines,join,nums){
  let L=lines.filter(l=>str(l).trim());
  const isNum=l=>l&&/^[-–—\s]*(page\s*)?\d{1,4}(\s*(of|\/)\s*\d{1,4})?[-–—\s]*$/i.test(str(l));
  if(nums){if(isNum(L[L.length-1]))L=L.slice(0,-1);if(isNum(L[0]))L=L.slice(1)}
  const out=[];
  L.forEach((l,i)=>{
    const a=L[i-1];
    if(a){
      const s=str(a),n=str(l),runsOn=/[a-z,;-]$/.test(s)&&/^[a-z]/.test(n),jump=l.y0<a.y0-a.h;
      const right=Math.max(...L.filter(o=>Math.abs(o.x0-a.x0)<a.h*3).map(o=>o.x1)),short=a.x1<right-(right-a.x0)*.18;
      const gap=l.y0-a.y1>Math.min(a.h,l.h)*1.1,size=Math.abs(a.h-l.h)>Math.min(a.h,l.h)*.45&&l.p===undefined;
      const list=/^([•●▪◦*–-]\s|\(?\d{1,3}[.)]\s|\(?[a-z][.)]\s)/i.test(n),table=/\t/.test(s+n);
      const newPara=jump?!runsOn:gap||(l.p!==a.p&&!runsOn);
      if(newPara)out.push({t:'\n\n',c:100});
      else if(!join||list||table||size||(short&&!runsOn))out.push({t:'\n',c:100});
      else if(/[a-z]-$/.test(s)&&/^[a-z]/.test(n)){const w=out[out.length-1]=({...out[out.length-1]});w.t=w.t.slice(0,-1)}
      else out.push({t:' ',c:100});
    }
    out.push(...l.words);
  });
  return out;
}
function fill(pg){
  if(pg.edited)return;
  pg.box.replaceChildren(...layout(pg.lines,$('join').checked,$('nums').checked).map(w=>{
    if(w.c>=70)return w.t;const m=document.createElement('mark');m.textContent=w.t;m.title='Hard to read. Check this word.';return m}));
  const n=pg.box.querySelectorAll('mark').length;
  pg.note.textContent=pg.err||(!pg.lines.length?'No text found on this page.':pg.src==='ocr'?`Read from the picture. ${n?n+(n===1?' word':' words')+' to check.':'No doubtful words.'}`:'Taken straight from the file.');
}

/* ---------- Reading ---------- */
async function draw(src,target,rot){
  let c=document.createElement('canvas');
  if(src.getViewport){
    const r=(src.rotate+rot)%360,v=src.getViewport({scale:1,rotation:r}),k=Math.min(300/72,target/Math.max(v.width,v.height)),vp=src.getViewport({scale:k,rotation:r});
    c.width=vp.width;c.height=vp.height;const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);await src.render({canvasContext:g,viewport:vp}).promise;
  }else{
    const k=Math.min(3,target/Math.max(src.width,src.height)),w=src.width*k,h=src.height*k,q=rot%180!==0;
    c.width=q?h:w;c.height=q?w:h;const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.translate(c.width/2,c.height/2);g.rotate(rot*Math.PI/180);g.drawImage(src,-w/2,-h/2,w,h);
  }
  return c;
}
// Paint out dust: dark blobs much smaller than a full stop at 300 dpi.
function despeckle(c){
  const W=c.width,H=c.height,g=c.getContext('2d'),im=g.getImageData(0,0,W,H),d=im.data,N=W*H,v=new Uint8Array(N),hist=new Array(256).fill(0);
  for(let i=0;i<N;i++)hist[v[i]=(d[i*4]*77+d[i*4+1]*150+d[i*4+2]*29)>>8]++;
  let sum=0,wB=0,sB=0,best=0,T=128;hist.forEach((n,i)=>sum+=n*i);
  for(let i=0;i<256;i++){wB+=hist[i];if(!wB||wB===N)continue;sB+=i*hist[i];const m=sB/wB-(sum-sB)/(N-wB),b=wB*(N-wB)*m*m;if(b>best){best=b;T=i}}
  let paper=T+1;for(let i=T+1;i<256;i++)if(hist[i]>hist[paper])paper=i;
  T=Math.round((T+paper)/2);const max=Math.max(3,(Math.max(W,H)/3500)**2*16),q=new Int32Array(N);
  for(let i=0;i<N;i++){
    if(v[i]>T)continue;let a=0,b=0;q[b++]=i;v[i]=255;
    while(a<b){const p=q[a++],x=p%W;for(let dy=-W;dy<=W;dy+=W)for(let dx=-1;dx<2;dx++){const n=p+dy+dx;if(n<0||n>=N||x+dx<0||x+dx>=W||v[n]>T)continue;v[n]=255;q[b++]=n}}
    if(b<=max)for(let k=0;k<b;k++)for(const o of[0,1,-1,W,-W]){const n=(q[k]+o)*4;if(n>=0&&n<N*4)d[n]=d[n+1]=d[n+2]=paper}
  }
  g.putImageData(im,0,0);
}
const picture=c=>new Promise(r=>{const k=Math.min(1,1100/c.width),s=document.createElement('canvas');s.width=c.width*k;s.height=c.height*k;s.getContext('2d').drawImage(c,0,0,s.width,s.height);s.toBlob(b=>r(URL.createObjectURL(b)),'image/jpeg',.85)});
async function needsOcr(page,lines){
  const t=lines.map(str).join('').replace(/\s/g,'');
  if((t.match(/[\uFFFD\uE000-\uF8FF\u0000-\u001F]/g)||[]).length>t.length*.08)return true;
  if(t.length>=150)return false;
  const O=pdfjsLib.OPS,ops=(await page.getOperatorList()).fnArray;
  return !t.length||ops.some(f=>[O.paintImageXObject,O.paintInlineImageXObject,O.paintImageMaskXObject,O.paintJpegXObject].includes(f));
}
async function read(pg,id,onp){
  const src=pg.pdf?await pg.pdf.getPage(pg.n):pg.image;let lines=[],ocr=true;
  if(pg.pdf&&!pg.rot&&!$('force').checked){lines=await textLines(src);ocr=await needsOcr(src,lines)}
  const c=await draw(src,ocr?3500:1400,pg.rot);if(id!==job)return;
  if(pg.img.src)URL.revokeObjectURL(pg.img.src);pg.img.src=await picture(c);pg.img.hidden=false;
  if(ocr){
    pg.note.textContent='Reading the picture…';
    const w=await ocrEngine();if(id!==job)return;
    despeckle(c);onOcr=onp;lines=ocrLines((await w.recognize(c,{rotateAuto:true})).data);
  }
  c.width=c.height=0;src.cleanup?.();if(id!==job)return;
  pg.lines=lines;pg.src=ocr?'ocr':'text';pg.edited=false;pg.err='';fill(pg);
}
function addPage(n,from){
  const a=document.createElement('article');
  a.innerHTML='<div class="top"><h2></h2><span>Waiting…</span><button>Turn page</button></div><img hidden alt=""><div class="txt" contenteditable="true" role="textbox" aria-multiline="true" spellcheck="false"></div>';
  const pg={...from,n,rot:0,lines:[],img:a.querySelector('img'),note:a.querySelector('span'),box:a.querySelector('.txt')};
  a.querySelector('h2').textContent='Page '+n;pg.img.alt='Page '+n+' of the original';pg.box.ariaLabel='Text of page '+n;
  pg.box.oninput=()=>{pg.edited=true};
  pg.box.onpaste=e=>{e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'))};
  pg.turn=a.querySelector('button');pg.turn.title='Turn a sideways page and read it again';
  pg.turn.onclick=()=>{pg.rot=(pg.rot+90)%360;run([pg])};
  $('pages').append(a);return pg;
}
function busy(on){$('stop').hidden=!on;$('prog').hidden=!on;$('copy').disabled=$('save').disabled=on;pages.forEach(p=>p.turn.disabled=on)}
async function run(list){
  const id=++job;busy(true);let bad=0;$('prog').value=0;
  for(const [i,pg] of list.entries()){
    $('msg').textContent=list.length>1?`Reading page ${i+1} of ${list.length}`:'Reading the page';
    try{await read(pg,id,p=>{if(id===job)$('prog').value=(i+p)/list.length})}
    catch(e){if(id!==job)return;bad++;pg.err='This page could not be read. '+(e?.message||'');pg.note.textContent=pg.err;console.error(e)}
    if(id!==job)return;$('prog').value=(i+1)/list.length;
  }
  busy(false);$('msg').textContent=bad?`Finished, but ${bad} of ${list.length} pages could not be read`:'Done. Check it, then save.';
}
function reset(name){
  job++;pages.forEach(p=>p.img.src&&URL.revokeObjectURL(p.img.src));pages=[];doc?.destroy();doc=null;$('pages').replaceChildren();
  $('work').hidden=false;document.body.classList.add('open');$('name').textContent=name;base=name.replace(/\.[^.]+$/,'')||'text';scrollTo(0,0);
}
function fail(m){busy(false);$('copy').disabled=$('save').disabled=true;$('msg').textContent=m}
async function open(f){
  if(!f)return;reset(f.name);const id=job;busy(true);$('msg').textContent='Opening…';
  try{
    if(/^image\//.test(f.type)){pages=[addPage(1,{image:await createImageBitmap(f)})]}
    else{
      
      const t=pdfjsLib.getDocument({data:await f.arrayBuffer(),isEvalSupported:false,wasmUrl:'vendor/pdf/wasm/',cMapUrl:'vendor/pdf/cmaps/',standardFontDataUrl:'vendor/pdf/standard_fonts/'});
      const d=await t.promise;
      if(id!==job)return t.destroy();doc=t;
      for(let n=1;n<=d.numPages;n++)pages.push(addPage(n,{pdf:d}));
    }
  }catch(e){if(id!==job)return;console.error(e);
    return fail(e?.name==='PasswordException'?'This PDF needs a password. Save a copy without one, then try again.':e?.name==='InvalidPDFException'?'This doesn’t look like a working PDF.':'This file could not be opened. '+(e?.message||''))}
  if(id===job)run(pages);
}

/* ---------- Output ---------- */
const all=()=>pages.map(p=>p.box.innerText.replace(/\u00a0/g,' ').trim()).filter(Boolean).join('\n\n')+'\n';
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText(all());$('msg').textContent='Copied'}catch{$('msg').textContent='Copying was blocked. Select the text and copy it by hand.'}};
$('save').hidden=false;
$('save').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+all().replace(/\r?\n/g,'\r\n')],{type:'text/plain'}));a.download=base+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)};
$('stop').onclick=()=>{job++;const w=engine;engine=null;w?.then(x=>x.terminate()).catch(()=>{});busy(false);$('msg').textContent='Stopped. Pages already read are below.';pages.forEach(p=>{if(!p.src)p.note.textContent='Not read.'})};
$('join').onchange=$('nums').onchange=()=>pages.forEach(p=>p.src&&fill(p));
$('force').onchange=()=>{if(pages.length&&$('stop').hidden)run(pages.filter(p=>!p.edited))};
$('file').onchange=e=>{open(e.target.files[0]);e.target.value=''};
addEventListener('dragover',e=>{e.preventDefault();$('drop').classList.add('over')});
addEventListener('dragleave',e=>{if(!e.relatedTarget)$('drop').classList.remove('over')});
addEventListener('drop',e=>{e.preventDefault();$('drop').classList.remove('over');open(e.dataTransfer.files[0])});
$('sample').onclick=()=>{
  const c=document.createElement('canvas');c.width=1240;c.height=900;const g=c.getContext('2d');g.fillStyle='#ece8df';g.fillRect(0,0,1240,900);g.rotate(.008);g.fillStyle='#333';
  g.font='bold 40px "Courier New",monospace';g.fillText('Notice to all members',110,130);g.font='27px "Courier New",monospace';
  ['The reading room will be closed on Monday 14 March','while the shelves are being repaired. Books due back','that day can be returned on Tuesday without a charge.','','Please collect any reserved books before Friday. The','side entrance will stay open for deliveries.'].forEach((t,i)=>g.fillText(t,110,215+i*46));
  c.toBlob(b=>open(new File([b],'Sample scan.png',{type:'image/png'})));
};
}

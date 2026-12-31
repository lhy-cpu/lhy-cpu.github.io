(function(global){
  'use strict';
  // Shapes use 9525 EMU (0.75 pt) per canvas pixel, so text points convert with the same ratio to keep proportions.
  const EMU=9525,TAG_NAME='FLOWSKETCH',EPS=4800,PX_PER_PT=4/3;
  const NS={
    'http://schemas.openxmlformats.org/drawingml/2006/main':'a','http://purl.oclc.org/ooxml/drawingml/main':'a',
    'http://schemas.openxmlformats.org/presentationml/2006/main':'p','http://purl.oclc.org/ooxml/presentationml/main':'p',
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships':'r','http://purl.oclc.org/ooxml/officeDocument/relationships':'r',
    'http://schemas.openxmlformats.org/officeDocument/2006/math':'m','http://purl.oclc.org/ooxml/officeDocument/math':'m',
    'http://schemas.microsoft.com/office/drawing/2010/main':'a14','http://schemas.microsoft.com/office/drawing/2008/diagram':'dsp','http://schemas.openxmlformats.org/drawingml/2006/diagram':'dgm',
    'http://schemas.openxmlformats.org/drawingml/2006/chart':'c','http://schemas.microsoft.com/office/drawing/2016/SVG/main':'asvg','http://schemas.openxmlformats.org/markup-compatibility/2006':'mc',
    'http://schemas.openxmlformats.org/package/2006/relationships':'','http://schemas.openxmlformats.org/package/2006/content-types':'','http://schemas.openxmlformats.org/officeDocument/2006/extended-properties':'',
    'http://www.w3.org/XML/1998/namespace':'xml'
  };

  // ---- Minimal namespace-aware XML reader (OOXML parts are well-formed; prefixes are canonicalised by URI) ----
  const ENTITIES={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
  const decode=s=>s.indexOf('&')<0?s:s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi,(m,e)=>{if(e[0]!=='#')return ENTITIES[e]??m;const c=/^#x/i.test(e)?parseInt(e.slice(2),16):parseInt(e.slice(1),10);return c>0&&c<0x110000?String.fromCodePoint(c):m});
  const TOKEN=/<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s\/>!?]+)((?:\s+[^\s=\/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g,ATTR=/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  function qualify(raw,scope,attribute){
    const i=raw.indexOf(':');if(raw==='xmlns'||(i<0&&attribute))return raw;
    const prefix=i<0?'':raw.slice(0,i),local=i<0?raw:raw.slice(i+1);if(prefix==='xmlns')return raw;
    let c=scope[prefix];if(c===undefined)c=prefix;return c?c+':'+local:local;
  }
  function parseXml(source){
    const root={name:'#document',attrs:{},children:[],text:''},stack=[root],scopes=[Object.assign(Object.create(null),{xml:'xml'})];let m;
    TOKEN.lastIndex=0;
    while((m=TOKEN.exec(source))){
      const top=stack[stack.length-1];
      if(m[6]!==undefined){top.text+=decode(m[6]);continue}
      if(m[1]!==undefined){top.text+=m[1];continue}
      if(m[2]!==undefined){if(stack.length>1){stack.pop();scopes.pop()}continue}
      if(m[3]===undefined)continue;
      const scope=Object.create(scopes[scopes.length-1]),raw=[];let a;ATTR.lastIndex=0;
      while((a=ATTR.exec(m[4]))){const value=decode(a[2]??a[3]);if(a[1]==='xmlns')scope['']=NS[value]??value;else if(a[1].startsWith('xmlns:'))scope[a[1].slice(6)]=NS[value]??value;else raw.push([a[1],value])}
      const node={name:qualify(m[3],scope,false),attrs:{},children:[],text:''};
      for(const [k,v] of raw)node.attrs[qualify(k,scope,true)]=v;
      top.children.push(node);
      if(!m[5]){stack.push(node);scopes.push(scope)}
    }
    return root.children[0]||null;
  }
  const kids=(n,name)=>n?n.children.filter(c=>c.name===name):[];
  const kid=(n,name)=>n?n.children.find(c=>c.name===name)||null:null;
  const dig=(n,...names)=>names.reduce((x,name)=>kid(x,name),n);
  const num=(v,d=0)=>{const x=Number(v);return v!=null&&v!==''&&Number.isFinite(x)?x:d};
  const on=v=>v==='1'||v==='true'||v==='on';
  // Strict OOXML writes percentages as "50%" instead of 50000.
  const pct=(v,d=0)=>typeof v==='string'&&v.trim().endsWith('%')?num(parseFloat(v)*1000,d):num(v,d);
  const textOf=n=>n?n.text+n.children.map(textOf).join(''):'';
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  // Markup-compatibility: take the first Choice whose namespaces we understand, otherwise the Fallback.
  const UNDERSTOOD=new Set(['a','p','r','m','a14','p14','mc']);
  function expand(list){
    const out=[];
    for(const n of list){
      if(n.name!=='mc:AlternateContent'){out.push(n);continue}
      const choice=kids(n,'mc:Choice').find(c=>String(c.attrs.Requires||'').split(/\s+/).filter(Boolean).every(p=>UNDERSTOOD.has(p))),fallback=kid(n,'mc:Fallback');
      const chosen=expand((choice||fallback)?.children||[]);
      if(choice&&fallback)chosen.forEach(c=>{c.fallback=expand(fallback.children)});
      out.push(...chosen);
    }
    return out;
  }

  // ---- Bytes helpers ----
  function hashBytes(bytes){let h=0x811c9dc5;for(let i=0;i<bytes.length;i++){h^=bytes[i];h=Math.imul(h,0x01000193)>>>0}return bytes.length.toString(36)+'-'+h.toString(16)}
  function base64(bytes){let s='';for(let i=0;i<bytes.length;i+=0x8000)s+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));return global.btoa(s)}
  const MIME={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',jpe:'image/jpeg',gif:'image/gif',webp:'image/webp',bmp:'image/bmp'};

  // ---- Package ----
  function joinPath(base,target){
    if(target.startsWith('/'))return target.slice(1);
    const parts=base.split('/');parts.pop();
    for(const seg of target.split('/')){if(seg==='..')parts.pop();else if(seg&&seg!=='.')parts.push(seg)}
    return parts.join('/');
  }
  function openPackage(bytes){
    const fflate=global.fflate;if(!fflate)throw Error('fflate unavailable');
    let files;try{files=fflate.unzipSync(bytes instanceof Uint8Array?bytes:new Uint8Array(bytes))}catch{throw Error('不是有效的 PPTX 文件')}
    const lower=new Map(Object.keys(files).map(k=>[k.toLowerCase(),k])),cache=new Map(),relCache=new Map();
    const read=path=>path==null?null:files[path]??files[lower.get(String(path).toLowerCase())]??null;
    const xml=path=>{if(!cache.has(path)){const b=read(path);let doc=null;if(b){try{doc=parseXml(fflate.strFromU8(b))}catch{doc=null}}cache.set(path,doc)}return cache.get(path)};
    const rels=path=>{
      if(!relCache.has(path)){
        const i=path.lastIndexOf('/'),map=new Map();
        for(const r of kids(xml(path.slice(0,i+1)+'_rels/'+path.slice(i+1)+'.rels'),'Relationship'))map.set(r.attrs.Id,{type:r.attrs.Type||'',target:r.attrs.TargetMode==='External'?null:joinPath(path,r.attrs.Target||'')});
        relCache.set(path,map);
      }
      return relCache.get(path);
    };
    const relOfType=(path,suffix)=>[...rels(path).values()].find(r=>r.type.endsWith(suffix)&&r.target)?.target||null;
    return{read,xml,rels,relOfType};
  }

  // ---- Colours ----
  const PRESET={black:'000000',white:'ffffff',red:'ff0000',green:'008000',blue:'0000ff',yellow:'ffff00',gray:'808080',grey:'808080',darkGray:'a9a9a9',lightGray:'d3d3d3',orange:'ffa500',purple:'800080',navy:'000080',teal:'008080',silver:'c0c0c0',maroon:'800000',olive:'808000',lime:'00ff00',aqua:'00ffff',fuchsia:'ff00ff',cyan:'00ffff',magenta:'ff00ff',brown:'a52a2a',pink:'ffc0cb',gold:'ffd700'};
  const COLOR_TAGS=new Set(['a:srgbClr','a:schemeClr','a:sysClr','a:prstClr','a:scrgbClr','a:hslClr']);
  const hexRgb=h=>{const s=String(h||'000000').replace(/^#/,'');return /^[\da-f]{6}$/i.test(s)?[0,2,4].map(i=>parseInt(s.slice(i,i+2),16)):[0,0,0]};
  function rgbHsl([r,g,b]){r/=255;g/=255;b/=255;const max=Math.max(r,g,b),min=Math.min(r,g,b),l=(max+min)/2;if(max===min)return[0,0,l];const d=max-min,s=l>.5?d/(2-max-min):d/(max+min);let h=max===r?(g-b)/d+(g<b?6:0):max===g?(b-r)/d+2:(r-g)/d+4;return[h*60,s,l]}
  function hslRgb(h,s,l){h=((h%360)+360)%360;const c=(1-Math.abs(2*l-1))*s,x=c*(1-Math.abs((h/60)%2-1)),m=l-c/2,[r,g,b]=h<60?[c,x,0]:h<120?[x,c,0]:h<180?[0,c,x]:h<240?[0,x,c]:h<300?[x,0,c]:[c,0,x];return[r,g,b].map(v=>(v+m)*255)}
  const linearToSrgb=v=>255*(v<=.0031308?12.92*v:1.055*Math.pow(clamp(v,0,1),1/2.4)-.055),srgbToLinear=x=>{const c=x/255;return c<=.04045?c/12.92:Math.pow((c+.055)/1.055,2.4)};
  function readColor(container,ctx,ph){
    const c=container&&(COLOR_TAGS.has(container.name)?container:container.children.find(x=>COLOR_TAGS.has(x.name)));if(!c)return null;
    let rgb,alpha=1;
    if(c.name==='a:srgbClr')rgb=hexRgb(c.attrs.val);
    else if(c.name==='a:sysClr')rgb=hexRgb(c.attrs.lastClr||({windowText:'000000',window:'ffffff'}[c.attrs.val]||'000000'));
    else if(c.name==='a:prstClr')rgb=hexRgb(PRESET[c.attrs.val]||'000000');
    else if(c.name==='a:scrgbClr')rgb=['r','g','b'].map(k=>linearToSrgb(clamp(num(c.attrs[k])/100000,0,1)));
    else if(c.name==='a:hslClr')rgb=hslRgb(num(c.attrs.hue)/60000,num(c.attrs.sat)/100000,num(c.attrs.lum)/100000);
    else{
      let v=c.attrs.val;
      if(v==='phClr'){if(!ph)return null;rgb=[...ph.rgb];alpha=ph.alpha}
      else{v=ctx.map[v]||v;const base=ctx.scheme[v]?readColor(ctx.scheme[v],ctx):null;rgb=base?base.rgb:hexRgb({dk1:'000000',lt1:'ffffff',dk2:'44546a',lt2:'e7e6e6',accent1:'4472c4',accent2:'ed7d31',accent3:'a5a5a5',accent4:'ffc000',accent5:'5b9bd5',accent6:'70ad47',hlink:'0563c1',folHlink:'954f72'}[v]||'000000')}
    }
    for(const t of c.children){
      const v=pct(t.attrs.val)/100000;
      switch(t.name){
        case 'a:alpha':alpha=v;break;case 'a:alphaMod':alpha*=v;break;case 'a:alphaOff':alpha+=v;break;
        // Office applies tint and shade in linear RGB; doing it on sRGB values shifts themed gradients noticeably.
        case 'a:tint':rgb=rgb.map(x=>linearToSrgb(srgbToLinear(x)*v+(1-v)));break;
        case 'a:shade':rgb=rgb.map(x=>linearToSrgb(srgbToLinear(x)*v));break;
        case 'a:inv':rgb=rgb.map(x=>255-x);break;
        case 'a:gray':{const g=.3*rgb[0]+.59*rgb[1]+.11*rgb[2];rgb=[g,g,g];break}
        case 'a:lumMod':case 'a:lumOff':case 'a:satMod':case 'a:satOff':case 'a:hueMod':case 'a:hueOff':{
          let [h,s,l]=rgbHsl(rgb);
          if(t.name==='a:lumMod')l*=v;else if(t.name==='a:lumOff')l+=v;else if(t.name==='a:satMod')s*=v;else if(t.name==='a:satOff')s+=v;else if(t.name==='a:hueMod')h*=v;else h+=num(t.attrs.val)/60000;
          rgb=hslRgb(h,clamp(s,0,1),clamp(l,0,1));break;
        }
      }
    }
    return{rgb:rgb.map(x=>Math.round(clamp(x,0,255))),alpha:clamp(alpha,0,1)};
  }
  const hex2=x=>x.toString(16).padStart(2,'0');
  const hexOf=c=>'#'+c.rgb.map(hex2).join('');
  function css(c,opacity=1){if(!c||c.alpha<=0)return'transparent';const a=clamp(c.alpha/(opacity||1),0,1);return hexOf(c)+(a<.995?hex2(Math.round(a*255)):'')}
  function parseCss(value){
    const parsed=global.FlowSketchPptx?.parseColor?.(value);if(parsed)return{rgb:hexRgb(parsed.hex),alpha:parsed.alpha};
    const s=String(value??'').trim().toLowerCase();if(!s||s==='transparent'||s==='none')return null;
    const m=/^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.exec(s);if(!m)return null;
    const h=m[1].length<5?m[1].replace(/./g,c=>c+c):m[1];return{rgb:hexRgb(h.slice(0,6)),alpha:h.length===8?parseInt(h.slice(6),16)/255:1};
  }
  function sameColor(c,value,opacity=1){
    const p=parseCss(value),ca=c&&c.alpha>0?c.alpha:0,pa=p?p.alpha*opacity:0;
    if(!ca||!pa)return!ca&&!pa;
    return c.rgb.every((v,i)=>Math.abs(v-p.rgb[i])<=1)&&Math.abs(ca-pa)<.01;
  }
  function average(colors){const n=colors.length;return{rgb:[0,1,2].map(i=>Math.round(colors.reduce((s,c)=>s+c.rgb[i],0)/n)),alpha:colors.reduce((s,c)=>s+c.alpha,0)/n}}

  // ---- Fill, line, text ----
  function readFill(parent,ctx,ph){
    for(const c of parent?.children||[]){
      if(c.name==='a:noFill')return{kind:'none'};
      if(c.name==='a:solidFill'){const col=readColor(c,ctx,ph);return col&&col.alpha>0?{kind:'solid',color:col}:{kind:'none'}}
      if(c.name==='a:gradFill')return readGradient(c,ctx,ph);
      if(c.name==='a:pattFill'){const col=readColor(kid(c,'a:fgClr'),ctx,ph);return col?{kind:'solid',color:col,approx:true}:{kind:'none'}}
      if(c.name==='a:blipFill')return{kind:'image',node:c};
      if(c.name==='a:grpFill')return{kind:'none',approx:true};
    }
    return null;
  }
  // Linear gradients map onto FlowSketch's four-corner gradient by sampling the stops at each corner; other paths keep the average colour.
  function readGradient(g,ctx,ph){
    const stops=kids(kid(g,'a:gsLst'),'a:gs').map(gs=>({pos:clamp(pct(gs.attrs.pos)/100000,0,1),color:readColor(gs,ctx,ph)})).filter(st=>st.color).sort((a,b)=>a.pos-b.pos);
    if(!stops.length)return{kind:'none'};
    const color=average(stops.map(st=>st.color)),lin=kid(g,'a:lin'),svg={stops:stops.map(st=>({pos:st.pos,color:hexOf(st.color),alpha:st.color.alpha})),angle:num(lin?.attrs.ang)/60000,radial:!lin};
    if(!lin||stops.length<2)return{kind:'solid',color,svg,approx:stops.length>1};
    const angle=num(lin.attrs.ang)/60000*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle),span=(Math.abs(cos)+Math.abs(sin))/2||1;
    const at=t=>{const i=stops.findIndex(st=>st.pos>=t);if(i<=0)return stops[i<0?stops.length-1:0].color;const a=stops[i-1],b=stops[i],f=(t-a.pos)/((b.pos-a.pos)||1);return{rgb:a.color.rgb.map((v,j)=>Math.round(v+(b.color.rgb[j]-v)*f)),alpha:a.color.alpha+(b.color.alpha-a.color.alpha)*f}};
    const corner=(x,y)=>hexOf(at(clamp(((x-.5)*cos+(y-.5)*sin)/span/2+.5,0,1)));
    return{kind:'solid',color,svg,gradient:{tl:corner(0,0),tr:corner(1,0),bl:corner(0,1),br:corner(1,1)},approx:stops.length>2&&Math.abs(Math.sin(2*angle))>.01};
  }
  function readLine(ln,ctx,ph,base){
    const out=base?{...base}:{width:0,color:null,dash:false,head:null,tail:null};
    if(!ln)return out;
    if(ln.attrs.w!=null)out.width=num(ln.attrs.w)/EMU;
    const fill=readFill(ln,ctx,ph);
    if(fill){out.color=fill.kind==='solid'?fill.color:null;if(out.color&&!out.width)out.width=1}
    const dash=kid(ln,'a:prstDash');if(dash)out.dash=(dash.attrs.val||'solid')!=='solid';if(kid(ln,'a:custDash'))out.dash=true;
    for(const [tag,key] of [['a:headEnd','head'],['a:tailEnd','tail']]){const e=kid(ln,tag);if(e)out[key]=e.attrs.type&&e.attrs.type!=='none'?{type:e.attrs.type,w:e.attrs.w||'med',len:e.attrs.len||'med'}:null}
    return out;
  }
  function readVisual(n,ctx,inherited=[]){
    const sps=[kid(n,'p:spPr'),...inherited.map(x=>kid(x,'p:spPr'))].filter(Boolean),style=kid(n,'p:style')||inherited.map(x=>kid(x,'p:style')).find(Boolean)||null;
    let fill=null,line={width:0,color:null,dash:false,head:null,tail:null},shadow=false;
    for(const sp of sps){fill=readFill(sp,ctx);if(fill)break}
    if(style){
      const fr=kid(style,'a:fillRef'),lr=kid(style,'a:lnRef'),er=kid(style,'a:effectRef');
      if(!fill&&fr){const idx=num(fr.attrs.idx),ph=readColor(fr,ctx);if(idx){const list=dig(ctx.fmt,idx>1000?'a:bgFillStyleLst':'a:fillStyleLst'),item=list?.children[idx>1000?idx-1001:idx-1];fill=(item&&readFill({children:[item]},ctx,ph))||(ph?{kind:'solid',color:ph}:null);if(fill?.kind==='image'&&ctx.themePath)fill.rels=ctx.pkg.rels(ctx.themePath)}else fill={kind:'none'}}
      if(lr&&num(lr.attrs.idx)){const ph=readColor(lr,ctx),item=dig(ctx.fmt,'a:lnStyleLst')?.children[num(lr.attrs.idx)-1];line=item?readLine(item,ctx,ph):{...line,color:ph,width:ph?1:0}}
      if(er&&num(er.attrs.idx)){const item=dig(ctx.fmt,'a:effectStyleLst')?.children[num(er.attrs.idx)-1];shadow=!!dig(item,'a:effectLst','a:outerShdw')}
    }
    for(const sp of [...sps].reverse()){const ln=kid(sp,'a:ln');if(ln)line=readLine(ln,ctx,null,line)}
    const effects=sps.map(sp=>kid(sp,'a:effectLst')).find(Boolean);if(effects)shadow=!!kid(effects,'a:outerShdw');
    return{fill:fill||{kind:'none'},line,shadow};
  }
  const CJK=/[\u3000-\u303f\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;
  function themeFont(face,ctx){
    if(!face||face[0]!=='+')return face||null;
    const [kind,script]=face.slice(1).split('-'),group=dig(ctx.fonts,kind==='mj'?'a:majorFont':'a:minorFont');
    return kid(group,script==='ea'?'a:ea':script==='cs'?'a:cs':'a:latin')?.attrs.typeface||null;
  }
  // Where a shape's text formatting comes from, most specific first: the shape and its layout/master placeholders, then
  // the shape style's font reference, then the master's title/body/other text styles and the presentation default.
  function textSources(ctx,inherited=[],phType=null){
    const kind=phType==null?'other':['title','ctrTitle'].includes(phType)?'title':['dt','ftr','sldNum','hdr'].includes(phType)?'other':'body';
    const master=dig(ctx.master,'p:txStyles',{title:'p:titleStyle',body:'p:bodyStyle',other:'p:otherStyle'}[kind]);
    return{kind,local:inherited.map(n=>dig(n,'p:txBody','a:lstStyle')).filter(Boolean),global:[master,ctx.defaultText].filter(Boolean),bodyPrs:inherited.map(n=>dig(n,'p:txBody','a:bodyPr')).filter(Boolean)};
  }
  const first=(chain,read)=>{for(const node of chain){const value=read(node);if(value!=null)return value}return null};
  // Bullet glyphs in symbol fonts are stored as the font's private characters; map the common ones to Unicode.
  const BULLET_FONTS={wingdings:{'Ø':'➢','§':'■','q':'❑','ü':'✓','Ü':'✓','v':'❖','n':'■','l':'●','Ÿ':'•','ð':'➔','à':'➔','Ú':'➢','¨':'◆','o':'❍','w':'⬥','p':'◻','û':'✗','ª':'★'},'wingdings 3':{'Ø':'►','}':'▶','u':'▶','Æ':'►','Ã':'▷','Ö':'▶'},symbol:{'·':'•','Ø':'➢','®':'→','¨':'♦'}};
  function numberLabel(type,n){
    const m=/^(arabic|alphaLc|alphaUc|romanLc|romanUc|circleNumDbPlain|circleNumWdBlackPlain|circleNumWdWhitePlain|ea1ChsPeriod|ea1ChsPlain|ea1JpnChsDbPeriod)(.*)$/.exec(type||'')||[null,'arabic','Period'],base=m[1],tail=m[2];
    const roman=v=>[[1000,'m'],[900,'cm'],[500,'d'],[400,'cd'],[100,'c'],[90,'xc'],[50,'l'],[40,'xl'],[10,'x'],[9,'ix'],[5,'v'],[4,'iv'],[1,'i']].reduce((s,[k,r])=>{while(v>=k){s+=r;v-=k}return s},'');
    const alpha=v=>{let s='';while(v>0){v--;s=String.fromCharCode(97+v%26)+s;v=Math.floor(v/26)}return s};
    const chs=v=>{const d='零一二三四五六七八九';return v<10?d[v]:v<20?'十'+(v%10?d[v%10]:''):d[Math.floor(v/10)%10]+'十'+(v%10?d[v%10]:'')};
    if(base.startsWith('circleNum'))return String.fromCodePoint(base==='circleNumWdBlackPlain'&&n<=10?0x2775+n:n<=20?0x245f+n:0x24ea);
    if(base.startsWith('ea1'))return chs(n)+(base==='ea1ChsPlain'?'':'、');
    const v=base==='arabic'?String(n):base==='alphaLc'?alpha(n):base==='alphaUc'?alpha(n).toUpperCase():base==='romanLc'?roman(n):roman(n).toUpperCase();
    return tail==='ParenBoth'?'('+v+')':tail==='ParenR'?v+')':tail==='Plain'?v:tail==='Minus'?'- '+v+' -':v+'.';
  }
  function readText(body,ctx,shape,src=textSources(ctx)){
    if(!body)return null;
    const local=[kid(body,'a:lstStyle'),...src.local].filter(Boolean),lists=[...local,...src.global],bodyPrs=[kid(body,'a:bodyPr'),...src.bodyPrs].filter(Boolean),style=kid(shape,'p:style'),paragraphs=kids(body,'a:p'),math=[];
    const levelOf=p=>clamp(num(kid(p,'a:pPr')?.attrs.lvl,0),0,8);
    const pChain=p=>[kid(p,'a:pPr'),...lists.map(l=>kid(l,'a:lvl'+(levelOf(p)+1)+'pPr'))].filter(Boolean);
    const bodyAttr=name=>first(bodyPrs,b=>b.attrs[name]??null);
    const autofit=first(bodyPrs,b=>b.children.find(c=>['a:normAutofit','a:noAutofit','a:spAutoFit'].includes(c.name))||null),scale=autofit?.name==='a:normAutofit'?pct(autofit.attrs.fontScale,100000)/100000:1,reduction=autofit?.name==='a:normAutofit'?pct(autofit.attrs.lnSpcReduction,0)/100000:0;
    const fontRef=kid(style,'a:fontRef'),solid=chain=>{const f=first(chain,r=>readFill(r,ctx));return f?.kind==='solid'?f.color:null};
    const refFont=fontRef?.attrs.idx==='major'?'+mj':fontRef?.attrs.idx==='minor'?'+mn':null,major=src.kind==='title'?'+mj':'+mn';
    // Formatting of one run, most specific first (see textSources)
    function resolve(p,run,text){
      const level=levelOf(p)+1,pp=pChain(p),own=kid(run,'a:rPr')||(run?null:kid(p,'a:endParaRPr')),rChain=[own,...pp.map(x=>kid(x,'a:defRPr'))].filter(Boolean);
      const localR=[own,kid(p,'a:pPr'),...local.map(l=>kid(l,'a:lvl'+level+'pPr'))].filter(Boolean).map(x=>x===own?x:kid(x,'a:defRPr')).filter(Boolean),globalR=src.global.map(l=>kid(kid(l,'a:lvl'+level+'pPr'),'a:defRPr')).filter(Boolean);
      const color=solid(localR)||src.textColor||(fontRef&&readColor(fontRef,ctx))||solid(globalR)||readColor({name:'a:schemeClr',attrs:{val:'tx1'},children:[]},ctx);
      const face=tag=>themeFont(first(localR,r=>kid(r,tag)?.attrs.typeface||null)||(refFont&&refFont+(tag==='a:ea'?'-ea':'-lt'))||first(globalR,r=>kid(r,tag)?.attrs.typeface||null),ctx);
      const latin=face('a:latin'),ea=face('a:ea'),themeLatin=themeFont(major+'-lt',ctx),themeEa=themeFont(major+'-ea',ctx);
      const fontSize=(num(first(rChain,r=>r.attrs.sz??null),0)/100||18)*scale*(ctx.pxPerPt||PX_PER_PT);
      const spcPct=first(pp,x=>{const v=dig(x,'a:lnSpc','a:spcPct')?.attrs.val;return v==null?null:pct(v)/100000}),spcPts=first(pp,x=>{const v=dig(x,'a:lnSpc','a:spcPts')?.attrs.val;return v==null?null:num(v)/100});
      const gap=tag=>{const pts=first(pp,x=>{const v=dig(x,tag,'a:spcPts')?.attrs.val;return v==null?null:num(v)/100});if(pts!=null)return pts*(ctx.pxPerPt||PX_PER_PT);const p100=first(pp,x=>{const v=dig(x,tag,'a:spcPct')?.attrs.val;return v==null?null:pct(v)/100000});return p100!=null?p100*fontSize*1.2:0};
      // PowerPoint's single line spacing is about 1.2 em; FlowSketch stores a CSS line-height multiplier.
      const lineHeight=(spcPts!=null&&fontSize?spcPts*(ctx.pxPerPt||PX_PER_PT)/fontSize:1.2*(spcPct??1))*(1-reduction);
      return{fontSize,bold:on(first(localR,r=>r.attrs.b??null)??(src.bold?'1':null)??first(globalR,r=>r.attrs.b??null)),italic:on(first(rChain,r=>r.attrs.i??null)),underline:!!first(rChain,r=>r.attrs.u??null)&&first(rChain,r=>r.attrs.u??null)!=='none',color,fontFamily:(CJK.test(text)?ea||latin||themeEa||themeLatin:latin||ea||themeLatin)||null,
        align:{l:'left',ctr:'center',r:'right',just:'left',dist:'center',thaiDist:'center',justLow:'left'}[first(pp,x=>x.attrs.algn??null)||'l']||'left',lineHeight:+lineHeight.toFixed(3),lineHeightExplicit:spcPct!=null||spcPts!=null||reduction>0,spaceBefore:gap('a:spcBef'),spaceAfter:gap('a:spcAft')};
    }
    let firstText=null,firstAny=null,plain='';const counters=[];
    const paras=paragraphs.map(p=>{
      let line='',run=null,anyRun=null;
      for(const c of expand(p.children)){
        if(c.name==='a:r'||c.name==='a:fld'){const raw=c.attrs.type==='slidenum'&&ctx.slideNumber?String(ctx.slideNumber):textOf(kid(c,'a:t')),caps=first([kid(c,'a:rPr'),...pChain(p).map(x=>kid(x,'a:defRPr'))].filter(Boolean),r=>r.attrs.cap??null),t=caps==='all'||caps==='small'?raw.toUpperCase():raw;line+=t;plain+=t;anyRun=anyRun||c;if(t.trim()&&!run)run=c;if(!firstAny)firstAny={run:c,p};if(t.trim()&&!firstText)firstText={run:c,p}}
        else if(c.name==='a:br')line+='\n';
        else if(c.name==='a14:m'){math.push(c);line+=textOf(c);if(!firstText)firstText={run:null,p}}
      }
      const level=levelOf(p),pp=pChain(p),bullet=first(pp,x=>x.children.find(c=>['a:buNone','a:buChar','a:buAutoNum','a:buBlip'].includes(c.name))||null);
      let prefix='';
      if(line.trim()&&bullet&&bullet.name!=='a:buNone'){
        if(bullet.name==='a:buAutoNum'){counters.length=level+1;counters[level]=(counters[level]??num(bullet.attrs.startAt,1)-1)+1;prefix=numberLabel(bullet.attrs.type,counters[level])}
        else{const face=String(first(pp,x=>kid(x,'a:buFont')?.attrs.typeface||null)||'').toLowerCase(),raw=bullet.name==='a:buChar'?bullet.attrs.char||'•':'•',code=raw.codePointAt(0),ch=code>=0xf020&&code<=0xf0ff?String.fromCharCode(code-0xf000):raw;prefix=BULLET_FONTS[face]?.[ch]||(ch===raw?raw:'•')}
      }else if(line.trim())counters.length=level;
      // Bullets sit at marL+indent and text starts at marL; em/en spaces approximate those positions.
      const st=resolve(p,run||anyRun,line),em=st.fontSize/(ctx.pxPerPt||PX_PER_PT)*12700,marL=num(first(pp,x=>x.attrs.marL??null),0),hang=num(first(pp,x=>x.attrs.indent??null),0),at=Math.max(0,prefix?marL+hang:marL);
      const lead=line.trim()?'\u2003'.repeat(Math.round(at/em)):'',gap=prefix?'\u2002'.repeat(Math.max(1,Math.round((marL-at-Array.from(prefix).reduce((w,ch)=>w+charEm(ch),0)*em)/(em/2)))):'';
      return{text:lead+prefix+gap+line,style:st,bullet:!!prefix};
    });
    const pick=firstText||firstAny||{run:null,p:paragraphs[0]},text=paras.map(x=>x.text).join('\n').replace(/\s+$/,m=>m.replace(/[^\n]/g,'')).replace(/\n+$/,'');
    const main=paras[paragraphs.indexOf(pick.p)]?.style||resolve(pick.p,pick.run,text);
    return{
      text,math,plain,hasRun:!!(firstText?.run||firstAny),paragraphs:paras,
      ...main,bullets:paras.some(x=>x.bullet),
      vAlign:{t:'top',ctr:'center',b:'bottom'}[bodyAttr('anchor')||'t']||'top',vert:bodyAttr('vert')||'horz',
      padding:num(bodyAttr('lIns'),91440)/EMU,
      // PowerPoint shrinks "shrink text on overflow" boxes while rendering; without a saved fontScale the size has to be estimated.
      shrink:autofit?.name==='a:normAutofit'&&autofit.attrs.fontScale==null,
      insets:{l:num(bodyAttr('lIns'),91440)/EMU,r:num(bodyAttr('rIns'),91440)/EMU,t:num(bodyAttr('tIns'),45720)/EMU,b:num(bodyAttr('bIns'),45720)/EMU}
    };
  }
  const charEm=ch=>CJK.test(ch)?1:/[A-Z]/.test(ch)?.62:/[a-z0-9]/.test(ch)?.5:/[\u2002\u2003]/.test(ch)?(ch==='\u2003'?1:.5):ch===' '?.27:.4;
  // Rough line-wrapping estimate (CJK glyphs are 1 em wide, Latin about half), used for autofit and for stacking split paragraphs.
  function estimateLines(text,size,width){
    return text.split('\n').reduce((count,para)=>{let x=0,n=1;for(const token of para.match(/[\u3000-\u9fff\uff00-\uffef]|[^\s\u3000-\u9fff\uff00-\uffef]+\s*|\s+/g)||[]){const tw=Array.from(token).reduce((sum,ch)=>sum+charEm(ch),0)*size;if(x>0&&x+tw>width){n++;x=tw}else x+=tw}return count+n},0);
  }
  function fitScale(t,w,h){
    const width=Math.max(1,w-t.insets.l-t.insets.r),height=Math.max(1,h-t.insets.t-t.insets.b);
    for(let scale=1;scale>.25;scale-=.05){const size=t.fontSize*scale;if(estimateLines(t.text,size,width)*size*t.lineHeight<=height)return scale}
    return .25;
  }

  // ---- OMML -> LaTeX ----
  const GREEK={'α':'alpha','β':'beta','γ':'gamma','δ':'delta','ϵ':'epsilon','ε':'varepsilon','ζ':'zeta','η':'eta','θ':'theta','ϑ':'vartheta','ι':'iota','κ':'kappa','λ':'lambda','μ':'mu','ν':'nu','ξ':'xi','π':'pi','ϖ':'varpi','ρ':'rho','ϱ':'varrho','σ':'sigma','ς':'varsigma','τ':'tau','υ':'upsilon','ϕ':'phi','φ':'varphi','χ':'chi','ψ':'psi','ω':'omega','Γ':'Gamma','Δ':'Delta','Θ':'Theta','Λ':'Lambda','Ξ':'Xi','Π':'Pi','Σ':'Sigma','Υ':'Upsilon','Φ':'Phi','Ψ':'Psi','Ω':'Omega'};
  const SYMBOLS={'∞':'infty','±':'pm','∓':'mp','×':'times','÷':'div','⋅':'cdot','·':'cdot','∘':'circ','∙':'bullet','≤':'le','≥':'ge','≦':'leqq','≧':'geqq','≠':'ne','≈':'approx','≡':'equiv','∼':'sim','≃':'simeq','≅':'cong','∝':'propto','≪':'ll','≫':'gg','≺':'prec','≻':'succ','⊥':'perp','∥':'parallel','∣':'mid','→':'to','←':'leftarrow','↔':'leftrightarrow','⇒':'Rightarrow','⇐':'Leftarrow','⇔':'Leftrightarrow','↦':'mapsto','↑':'uparrow','↓':'downarrow','⟶':'longrightarrow','⟵':'longleftarrow','⟹':'Longrightarrow','⟺':'Longleftrightarrow','∈':'in','∉':'notin','∋':'ni','⊂':'subset','⊃':'supset','⊆':'subseteq','⊇':'supseteq','⊊':'subsetneq','∪':'cup','∩':'cap','∖':'setminus','∅':'emptyset','∀':'forall','∃':'exists','∄':'nexists','¬':'neg','∧':'land','∨':'lor','∂':'partial','∇':'nabla','…':'ldots','⋯':'cdots','⋮':'vdots','⋱':'ddots','ℓ':'ell','ℏ':'hbar','ℜ':'Re','ℑ':'Im','ℵ':'aleph','′':'prime','⊕':'oplus','⊗':'otimes','⊙':'odot','⊖':'ominus','†':'dagger','‡':'ddagger','∠':'angle','△':'triangle','□':'square','⟨':'langle','⟩':'rangle','⌊':'lfloor','⌋':'rfloor','⌈':'lceil','⌉':'rceil','‖':'Vert','⋆':'star','∗':'ast','∑':'sum','∏':'prod','∫':'int','∮':'oint','√':'surd','⊤':'top','⊢':'vdash','⊨':'models','≜':'triangleq','≔':'coloneqq','∴':'therefore','∵':'because','°':'circ'};
  const FUNCS=new Set(['sin','cos','tan','cot','sec','csc','arcsin','arccos','arctan','sinh','cosh','tanh','coth','log','ln','lg','exp','lim','liminf','limsup','max','min','sup','inf','det','dim','ker','deg','gcd','arg','hom','Pr']);
  const BIG={'∑':'sum','∏':'prod','∐':'coprod','⋀':'bigwedge','⋁':'bigvee','⋂':'bigcap','⋃':'bigcup','⨁':'bigoplus','⨂':'bigotimes','⨀':'bigodot','⨄':'biguplus','⨆':'bigsqcup'},INTS={'∫':'int','∬':'iint','∭':'iiint','∮':'oint','∯':'oiint','∰':'oiiint'};
  const ACCENTS={'\u0302':'hat','^':'hat','ˆ':'hat','\u0303':'tilde','~':'tilde','˜':'tilde','\u20d7':'vec','→':'vec','\u0307':'dot','˙':'dot','\u0308':'ddot','¨':'ddot','\u030c':'check','ˇ':'check','\u0306':'breve','˘':'breve','\u0301':'acute','´':'acute','\u0300':'grave','`':'grave','\u0305':'bar','\u00af':'bar','\u20d6':'overleftarrow','\u20e1':'overleftrightarrow'};
  const DELIMS={'(':'(',')':')','[':'[',']':']','{':'\\{','}':'\\}','|':'|','‖':'\\|','⟨':'\\langle','⟩':'\\rangle','〈':'\\langle','〉':'\\rangle','⌊':'\\lfloor','⌋':'\\rfloor','⌈':'\\lceil','⌉':'\\rceil','∣':'|','∥':'\\|','/':'/','\\':'\\backslash','':'.'};
  const MATRIX_ENV={'()':'pmatrix','[]':'bmatrix','{}':'Bmatrix','||':'vmatrix','‖‖':'Vmatrix'};
  const SCRIPTS={'double-struck':'mathbb',script:'mathcal',fraktur:'mathfrak','sans-serif':'mathsf',monospace:'mathtt'};
  // PowerPoint rewrites math letters as Mathematical Alphanumeric Symbols (e.g. U+1D465 for italic x); map them back to letters plus a font command.
  const LETTERLIKE={0x210e:'',0x212c:'mathcal',0x2130:'mathcal',0x2131:'mathcal',0x210b:'mathcal',0x2110:'mathcal',0x2112:'mathcal',0x2133:'mathcal',0x211b:'mathcal',0x212f:'mathcal',0x210a:'mathcal',0x2134:'mathcal',0x212d:'mathfrak',0x210c:'mathfrak',0x2128:'mathfrak',0x2102:'mathbb',0x210d:'mathbb',0x2115:'mathbb',0x2119:'mathbb',0x211a:'mathbb',0x211d:'mathbb',0x2124:'mathbb'};
  function mathFont(cp){
    if(cp in LETTERLIKE)return LETTERLIKE[cp];
    if(cp<0x1d400||cp>0x1d7ff)return null;
    if(cp<0x1d6a4)return['mathbf','','boldsymbol','mathcal','mathcal','mathfrak','mathbb','mathfrak','mathsf','mathsf','mathsf','mathsf','mathtt'][Math.floor((cp-0x1d400)/52)];
    if(cp<0x1d6a8)return'';
    if(cp<0x1d7ce)return['boldsymbol','','boldsymbol','boldsymbol','boldsymbol'][Math.floor((cp-0x1d6a8)/58)]??'';
    return['mathbf','mathbb','mathsf','mathsf','mathtt'][Math.floor((cp-0x1d7ce)/10)]??'';
  }
  function joinTex(parts){let out='';for(const p of parts){if(!p)continue;if(/\\[A-Za-z]+$/.test(out)&&/^[A-Za-z]/.test(p))out+=' ';out+=p}return out}
  const grp=s=>!s?'{}':(Array.from(s).length===1&&!/[\\{}\s]/.test(s))||/^\\[A-Za-z]+$/.test(s)?s:'{'+s+'}';
  function charTex(ch,align){
    if(GREEK[ch])return'\\'+GREEK[ch];if(SYMBOLS[ch])return'\\'+SYMBOLS[ch];
    if(ch==='&'&&align)return'&';
    if('#$%&_{}'.includes(ch))return'\\'+ch;
    if(/[\u2061-\u2064\u200b]/.test(ch))return'';
    return{'\\':'\\backslash','~':'\\sim','^':'\\hat{}','−':'-','\u00a0':'~','\u2003':'\\quad','\u2002':'\\enspace','\u2004':'\\;','\u2005\u200a':'\\;','\u2005':'\\:','\u205f':'\\:'}[ch]??(/\s/.test(ch)?'':ch);
  }
  function spaces(n){let out='';while(n>=12){out+='\\qquad ';n-=12}while(n>=6){out+='\\quad ';n-=6}out+='\\,'.repeat(n);return out.trim()}
  function ommlToLatex(input){
    try{
      const node=typeof input==='string'?parseXml(input):input;if(!node)return null;
      const para=node.name==='m:oMathPara'?node:kid(node,'m:oMathPara'),maths=para?kids(para,'m:oMath'):node.name==='m:oMath'?[node]:kids(node,'m:oMath');
      if(!maths.length)return null;
      const display=!!para,runs=[];let budget=0,alignContext=0;
      (function collect(n){if(n.name==='m:r')runs.push(n);n.children.forEach(collect)})(para||node);
      const colorOf=r=>{const c=readFill(dig(r,'a:rPr'));return c?.kind==='solid'?hexOf(c.color):null};
      const weights=new Map();for(const r of runs){const c=colorOf(r);if(c)weights.set(c,(weights.get(c)||0)+textOf(kid(r,'m:t')).length)}
      const base=[...weights].sort((a,b)=>b[1]-a[1])[0]?.[0]||null,size=num(runs.map(r=>dig(r,'a:rPr')?.attrs.sz).find(Boolean),0)/75||null;
      // KaTeX emits one run per glyph; merging same-styled neighbours lets words such as \mathrm{softmax} survive.
      const runKey=r=>{const p=kid(r,'m:rPr');return JSON.stringify([kid(p,'m:sty')?.attrs['m:val'],kid(p,'m:scr')?.attrs['m:val'],!!kid(p,'m:nor'),colorOf(r)])};
      function seq(n){
        if(!n)return'';const parts=[];let last=null;
        for(const c of n.children){
          if(/Pr$/.test(c.name))continue;
          if(c.name==='m:r'&&last&&runKey(last)===runKey(c)){const t=kid(last,'m:t');t.text=textOf(t)+textOf(kid(c,'m:t'));t.children=[];continue}
          if(c.name==='m:r'){last={...c,children:c.children.map(x=>x.name==='m:t'?{...x,children:[],text:textOf(x)}:x)};parts.push(last)}else{last=null;parts.push(c)}
        }
        return joinTex(parts.map(conv));
      }
      const prop=(n,pr,name,d)=>kid(kid(n,pr),name)?.attrs['m:val']??d;
      function run(r){
        const text=textOf(kid(r,'m:t')),rPr=kid(r,'m:rPr'),sty=kid(rPr,'m:sty')?.attrs['m:val']||null,scr=kid(rPr,'m:scr')?.attrs['m:val']||null,normal=!!kid(rPr,'m:nor');
        let out;
        if(normal||CJK.test(text)||(sty==='p'&&/[A-Za-z]/.test(text)&&/[ \u00a0]/.test(text)))out='\\text{'+text.replace(/[\\{}#$%&_^~\u00a0]/g,c=>({'\\':'\\textbackslash{}','^':'\\textasciicircum{}','~':'\\textasciitilde{}','\u00a0':'~'}[c]||'\\'+c))+'}';
        else{
          const upright=sty==='p'&&!scr,parts=[],segments=[];
          for(const ch of text){const font=mathFont(ch.codePointAt(0)),plain=font==null?ch:ch.normalize('NFKC'),last=segments[segments.length-1];if(last&&last.font===font)last.text+=plain;else segments.push({font,text:plain})}
          for(const seg of segments){
          if(seg.font!=null){const inner=joinTex(Array.from(seg.text,c=>/[A-Za-z0-9]/.test(c)?c:charTex(c,false)));parts.push(seg.font?'\\'+seg.font+'{'+inner+'}':inner);continue}
          for(const chunk of seg.text.match(/[A-Za-z]+|\d+|\u2009+|\u2005\u200a|[\s\S]/gu)||[]){
            if(/^[A-Za-z]+$/.test(chunk))parts.push(upright?(FUNCS.has(chunk)?'\\'+chunk:chunk==='mod'?'\\bmod':'\\mathrm{'+chunk+'}'):chunk);
            else if(/^\d+$/.test(chunk))parts.push(sty==='i'||sty==='bi'?'\\mathit{'+chunk+'}':chunk);
            else if(/^\u2009+$/.test(chunk))parts.push(spaces(chunk.length));
            else parts.push(charTex(chunk,alignContext>0));
          }
          }
          out=joinTex(parts);
          if(scr&&SCRIPTS[scr])out='\\'+SCRIPTS[scr]+'{'+out+'}';
          else if(sty==='b')out='\\mathbf{'+out+'}';
          else if(sty==='bi')out='\\boldsymbol{'+out+'}';
        }
        const color=colorOf(r);
        return color&&base&&color!==base&&out?'\\textcolor{'+color+'}{'+out+'}':out;
      }
      function delimited(n){
        const beg=prop(n,'m:dPr','m:begChr','('),end=prop(n,'m:dPr','m:endChr',')'),sep=prop(n,'m:dPr','m:sepChr','|'),items=kids(n,'m:e');
        const only=items.length===1?items[0].children.filter(c=>!/Pr$/.test(c.name)):[];
        if(only.length===1&&only[0].name==='m:f'&&prop(only[0],'m:fPr','m:type','bar')==='noBar'&&beg==='('&&end===')')return'\\binom{'+seq(kid(only[0],'m:num'))+'}{'+seq(kid(only[0],'m:den'))+'}';
        if(only.length===1&&only[0].name==='m:m'){
          const m=matrix(only[0]);
          if(beg==='{'&&end==='')return'\\begin{cases}'+m.body+'\\end{cases}';
          if(m.center&&MATRIX_ENV[beg+end])return'\\begin{'+MATRIX_ENV[beg+end]+'}'+m.body+'\\end{'+MATRIX_ENV[beg+end]+'}';
        }
        if(!(beg in DELIMS)||!(end in DELIMS))throw Error('delimiter');
        return'\\left'+DELIMS[beg]+' '+items.map(seq).join(' \\middle'+(DELIMS[sep]||'|')+' ')+' \\right'+DELIMS[end];
      }
      function matrix(n){
        const rows=kids(n,'m:mr').map(r=>kids(r,'m:e')),cols=Math.max(1,...rows.map(r=>r.length)),align=[];
        for(const mc of kids(dig(n,'m:mPr','m:mcs'),'m:mc')){const count=Math.max(1,num(prop(mc,'m:mcPr','m:count','1'),1)),jc=prop(mc,'m:mcPr','m:mcJc','center');for(let i=0;i<count;i++)align.push(jc)}
        const spec=Array.from({length:cols},(_,i)=>({left:'l',right:'r'}[align[i]||align[align.length-1]]||'c')).join('');
        return{center:/^c+$/.test(spec),spec,body:rows.map(r=>r.map(seq).join(' & ')).join(' \\\\ ')};
      }
      function conv(n){
        if(++budget>20000)throw Error('budget');
        switch(n.name){
          case 'm:r':return run(n);
          case 'm:oMath':case 'm:e':case 'm:num':case 'm:den':case 'm:sub':case 'm:sup':case 'm:deg':case 'm:lim':case 'm:fName':case 'm:box':return seq(n);
          case 'm:f':{const type=prop(n,'m:fPr','m:type','bar'),num_=seq(kid(n,'m:num')),den=seq(kid(n,'m:den'));return type==='noBar'?'\\genfrac{}{}{0pt}{}{'+num_+'}{'+den+'}':type==='bar'?'\\frac{'+num_+'}{'+den+'}':grp(num_)+'/'+grp(den)}
          case 'm:rad':{const deg=seq(kid(n,'m:deg')),body=seq(kid(n,'m:e'));return on(prop(n,'m:radPr','m:degHide','0'))||!deg?'\\sqrt{'+body+'}':'\\sqrt['+deg+']{'+body+'}'}
          case 'm:sSub':return grp(seq(kid(n,'m:e')))+'_{'+seq(kid(n,'m:sub'))+'}';
          case 'm:sSup':return grp(seq(kid(n,'m:e')))+'^{'+seq(kid(n,'m:sup'))+'}';
          case 'm:sSubSup':return grp(seq(kid(n,'m:e')))+'_{'+seq(kid(n,'m:sub'))+'}^{'+seq(kid(n,'m:sup'))+'}';
          case 'm:sPre':return'{}_{'+seq(kid(n,'m:sub'))+'}^{'+seq(kid(n,'m:sup'))+'}'+grp(seq(kid(n,'m:e')));
          case 'm:nary':{
            const chr=prop(n,'m:naryPr','m:chr','∫'),isInt=!!INTS[chr],loc=prop(n,'m:naryPr','m:limLoc',isInt?'subSup':'undOvr'),sub=on(prop(n,'m:naryPr','m:subHide','0'))?'':seq(kid(n,'m:sub')),sup=on(prop(n,'m:naryPr','m:supHide','0'))?'':seq(kid(n,'m:sup'));
            let op=INTS[chr]||BIG[chr]?'\\'+(INTS[chr]||BIG[chr]):charTex(chr);
            const preferred=display&&!isInt?'undOvr':'subSup';if((sub||sup)&&loc!==preferred)op+=loc==='undOvr'?'\\limits':'\\nolimits';
            return joinTex([op+(sub?'_{'+sub+'}':'')+(sup?'^{'+sup+'}':''),seq(kid(n,'m:e'))]);
          }
          case 'm:acc':{const chr=prop(n,'m:accPr','m:chr','\u0302'),body=seq(kid(n,'m:e'));return ACCENTS[chr]?'\\'+ACCENTS[chr]+'{'+body+'}':'\\overset{'+charTex(chr)+'}{'+body+'}'}
          case 'm:bar':return(prop(n,'m:barPr','m:pos','bot')==='top'?'\\overline{':'\\underline{')+seq(kid(n,'m:e'))+'}';
          case 'm:groupChr':{const chr=prop(n,'m:groupChrPr','m:chr','⏟'),pos=prop(n,'m:groupChrPr','m:pos','bot'),body=seq(kid(n,'m:e'));return chr==='⏟'?'\\underbrace{'+body+'}':chr==='⏞'?'\\overbrace{'+body+'}':(pos==='top'?'\\overset{':'\\underset{')+charTex(chr)+'}{'+body+'}'}
          case 'm:limLow':case 'm:limUpp':{
            const body=seq(kid(n,'m:e')),lim=seq(kid(n,'m:lim')),low=n.name==='m:limLow',fn=/^\\(lim|liminf|limsup|max|min|sup|inf|det|gcd|Pr)$/.test(body);
            if(fn||(low&&body.startsWith('\\underbrace{'))||(!low&&body.startsWith('\\overbrace{')))return body+(low?'_{':'^{')+lim+'}';
            return(low?'\\underset{':'\\overset{')+lim+'}{'+body+'}';
          }
          case 'm:d':return delimited(n);
          case 'm:m':{const m=matrix(n);return m.center?'\\begin{matrix}'+m.body+'\\end{matrix}':'\\begin{array}{'+m.spec+'}'+m.body+'\\end{array}'}
          case 'm:eqArr':{alignContext++;try{return'\\begin{aligned}'+kids(n,'m:e').map(seq).join(' \\\\ ')+'\\end{aligned}'}finally{alignContext--}}
          case 'm:func':return joinTex([seq(kid(n,'m:fName')),seq(kid(n,'m:e'))]);
          case 'm:borderBox':return'\\boxed{'+seq(kid(n,'m:e'))+'}';
          case 'm:phant':return on(prop(n,'m:phantPr','m:show','1'))?seq(kid(n,'m:e')):'\\phantom{'+seq(kid(n,'m:e'))+'}';
          default:if(n.name.startsWith('m:'))throw Error('unsupported '+n.name);return'';
        }
      }
      const parts=maths.map(conv).filter(Boolean);
      const latex=(parts.length>1?'\\begin{gathered}'+parts.join(' \\\\ ')+'\\end{gathered}':parts[0]||'').trim();
      if(!latex)return null;
      if(global.katex)global.katex.renderToString(latex,{displayMode:display,throwOnError:true,strict:'ignore',trust:false,output:'mathml'});
      return{latex,displayMode:display,fontSize:size,color:base};
    }catch{return null}
  }

  // ---- Geometry ----
  function readXfrm(x){
    if(!x)return null;const off=kid(x,'a:off'),ext=kid(x,'a:ext'),chOff=kid(x,'a:chOff'),chExt=kid(x,'a:chExt');
    if(!off&&!ext)return null;
    return{x:num(off?.attrs.x),y:num(off?.attrs.y),w:num(ext?.attrs.cx),h:num(ext?.attrs.cy),rot:num(x.attrs.rot)/60000,flipH:on(x.attrs.flipH),flipV:on(x.attrs.flipV),chX:num(chOff?.attrs.x),chY:num(chOff?.attrs.y),chW:num(chExt?.attrs.cx),chH:num(chExt?.attrs.cy)};
  }
  function groupPoint(g,p){
    const sx=g.chW?g.w/g.chW:1,sy=g.chH?g.h/g.chH:1,cx=g.x+g.w/2,cy=g.y+g.h/2;let x=g.x+(p.x-g.chX)*sx,y=g.y+(p.y-g.chY)*sy;
    if(g.flipH)x=2*cx-x;if(g.flipV)y=2*cy-y;
    if(g.rot){const a=g.rot*Math.PI/180,dx=x-cx,dy=y-cy;x=cx+dx*Math.cos(a)-dy*Math.sin(a);y=cy+dx*Math.sin(a)+dy*Math.cos(a)}
    return{x,y};
  }
  const mapPoint=(chain,p)=>{for(let i=chain.length-1;i>=0;i--)p=groupPoint(chain[i],p);return p};
  const normAngle=r=>{r=((r%360)+360)%360;return r>180?r-360:r};
  function mapFrame(chain,f){
    let c={x:f.x+f.w/2,y:f.y+f.h/2},w=f.w,h=f.h,rot=f.rot,flipH=f.flipH,flipV=f.flipV;
    for(let i=chain.length-1;i>=0;i--){const g=chain[i];c=groupPoint(g,c);w*=g.chW?g.w/g.chW:1;h*=g.chH?g.h/g.chH:1;if(g.flipH!==g.flipV)rot=-rot;if(g.flipH)flipH=!flipH;if(g.flipV)flipV=!flipV;rot+=g.rot}
    return{x:c.x-w/2,y:c.y-h/2,w,h,rot:normAngle(rot),flipH,flipV};
  }
  const pxFrame=(f,k)=>({x:f.x/EMU*k,y:f.y/EMU*k,w:Math.max(1,f.w/EMU*k),h:Math.max(1,f.h/EMU*k),rot:f.rot,flipH:f.flipH,flipV:f.flipV});

  // ---- Shapes ----
  const SHAPE_MAP={rect:'rect',ellipse:'ellipse',diamond:'diamond',triangle:'triangle',rightTriangle:'rtTriangle',parallelogram:'parallelogram',trapezoid:'trapezoid',pentagon:'pentagon',hexagon:'hexagon',star5:'star5',heart:'heart',cross:'plus',foldedRect:'foldedCorner',arrowRight:'rightArrow',arrowLeft:'leftArrow',arrowUp:'upArrow',arrowDown:'downArrow',arrowBoth:'leftRightArrow',chevron:'chevron',notchedArrow:'notchedRightArrow',braceLeft:'leftBrace',braceRight:'rightBrace'};
  const PRESET_KIND=Object.fromEntries(Object.entries(SHAPE_MAP).map(([k,v])=>[v,k]));
  const APPROX_KIND={roundRect:'rect',flowChartProcess:'rect',flowChartAlternateProcess:'rect',flowChartTerminator:'rect',snip1Rect:'rect',snip2SameRect:'rect',round1Rect:'rect',round2SameRect:'rect',plaque:'rect',frame:'rect',flowChartPredefinedProcess:'rect',flowChartDocument:'rect',flowChartDecision:'diamond',flowChartConnector:'ellipse',flowChartInputOutput:'parallelogram',flowChartManualOperation:'trapezoid',flowChartPreparation:'hexagon',octagon:'hexagon',decagon:'hexagon',dodecagon:'hexagon',homePlate:'chevron',star4:'star5',star6:'star5',star7:'star5',star8:'star5',star10:'star5',star12:'star5',mathPlus:'cross',upDownArrow:'arrowBoth',wedgeRectCallout:'rect',wedgeRoundRectCallout:'rect',wedgeEllipseCallout:'ellipse',cloudCallout:'ellipse',cloud:'ellipse',can:'rect',cube:'rect',bevel:'rect',donut:'ellipse',pie:'ellipse',chord:'ellipse',leftBracket:'braceLeft',rightBracket:'braceRight',bracePair:'rect',bracketPair:'rect'};
  const EXACT_APPROX=new Set(['roundRect','flowChartProcess','flowChartDecision','flowChartConnector','flowChartInputOutput']);
  // FlowSketch draws these presets visibly differently from PowerPoint (measured overlap below 96%), and any adjusted preset
  // other than a rounded rectangle loses its adjustment; the importer can draw them exactly instead when the user asks.
  const DEFORMING=new Set(['star5','plus','heart','leftBrace','rightBrace','rightArrow','leftArrow','upArrow','downArrow','leftRightArrow','notchedRightArrow','foldedCorner','hexagon']);
  const deforms=(prst,geom)=>!!PRESET_KIND[prst]&&(DEFORMING.has(prst)||prst!=='roundRect'&&kids(kid(geom,'a:avLst'),'a:gd').length>0);
  const FLIPPED={arrowRight:'arrowLeft',arrowLeft:'arrowRight',braceLeft:'braceRight',braceRight:'braceLeft'},VFLIPPED={arrowUp:'arrowDown',arrowDown:'arrowUp'};
  const ARROWS={triangle:'triangle',stealth:'stealth',arrow:'open',diamond:'diamond',oval:'circle'};
  const exportedPreset=e=>{const kind=e.shapeKind||'rect';return(kind==='rect'||kind==='roundRect')&&Number(e.radius)>0?'roundRect':SHAPE_MAP[kind]||'rect'};
  function element(id,type,f){return{id,type,x:f.x,y:f.y,w:f.w,h:f.h,rotation:f.rot||0,opacity:1,visible:true,locked:false,text:'',fontSize:18,fontWeight:400,fontFamily:'HarmonyOS Sans SC',italic:false,textColor:'#172554',fill:'transparent',stroke:'transparent',strokeWidth:0,radius:0,align:'center',vAlign:'center',textOffsetX:0,textOffsetY:0,padding:8,dash:false,shadow:false,colorMode:'solid',groupId:null}}
  function applyText(e,t,k){
    if(!t)return;
    const scale=t.shrink&&t.text.trim()?fitScale(t,e.w/k,e.h/k):1;
    Object.assign(e,{text:t.text,fontSize:Math.max(1,t.fontSize*k*scale),fontWeight:t.bold?700:400,italic:t.italic,underline:t.underline,lineHeight:t.lineHeight,textColor:css(t.color)||'#172554',align:t.align,vAlign:t.vAlign,padding:Math.max(0,t.padding*k)});
    if(t.fontFamily)e.fontFamily=t.fontFamily;
  }
  // Paragraphs with different formatting each become a text element, stacked the way PowerPoint lays them out.
  function mixedParagraphs(t){
    const key=p=>[Math.round(p.style.fontSize*2),p.style.bold,p.style.italic,p.style.underline,hexOf(p.style.color),p.style.fontFamily,p.style.align].join('|');
    const filled=t.paragraphs.filter(p=>p.text.trim());return filled.length>1&&new Set(filled.map(key)).size>1;
  }
  function paragraphElements(t,f,k,fresh){
    const scale=t.shrink?fitScale(t,f.w/k,f.h/k):1,width=Math.max(1,f.w/k-t.insets.l-t.insets.r);
    const items=t.paragraphs.map((p,i)=>{const size=p.style.fontSize*scale;return{p,size,before:i?p.style.spaceBefore:0,after:p.style.spaceAfter,h:(p.text.trim()?estimateLines(p.text,size,width):1)*size*p.style.lineHeight}});
    const total=items.reduce((s,it)=>s+it.before+it.h+it.after,0);
    let y=t.vAlign==='bottom'?f.h/k-t.insets.b-total:t.vAlign==='center'?(f.h/k-total)/2:t.insets.t;
    const out=[],pad=t.insets.l;
    for(const it of items){
      y+=it.before;
      if(it.p.text.trim()){const st=it.p.style;out.push({...element(fresh(),'text',{x:f.x,y:f.y+(y-pad)*k,w:f.w,h:(it.h+2*pad+2)*k,rot:0}),text:it.p.text,fontSize:Math.max(1,it.size*k),fontWeight:st.bold?700:400,italic:st.italic,underline:st.underline,lineHeight:st.lineHeight,textColor:css(st.color)||'#172554',fontFamily:st.fontFamily||'HarmonyOS Sans SC',align:st.align,vAlign:'top',padding:pad*k})}
      y+=it.h+it.after;
    }
    return out;
  }
  // Vertical text: rotated text turns the text element; East Asian vertical text stacks the characters.
  function verticalText(e,t,k,fresh,report){
    if(['vert','vert270'].includes(t.vert)){const cx=e.x+e.w/2,cy=e.y+e.h/2,el={...e,id:fresh(),type:'text',x:cx-e.h/2,y:cy-e.w/2,w:e.h,h:e.w,rotation:normAngle((e.rotation||0)+(t.vert==='vert'?90:270)),fill:'transparent',stroke:'transparent',strokeWidth:0,shadow:false};if(e.type==='text')return[el];e.text='';return[e,el]}
    if(['eaVert','wordArtVert','mongolianVert','wordArtVertRtl'].includes(t.vert)){report.approximated++;e.text=Array.from(t.text.replace(/\n/g,'')).join('\n')}
    return[e];
  }
  function applyPaint(e,v,k){
    const fill=v.fill.kind==='solid'?v.fill.color:null,line=v.line.color&&v.line.width>0?v.line:null,alphas=[fill?.alpha,line?.color.alpha].filter(a=>a!=null);
    // A shared translucency is how FlowSketch exports element opacity, so it maps back to opacity.
    const opacity=alphas.length&&alphas.every(a=>Math.abs(a-alphas[0])<.01)&&alphas[0]<1?alphas[0]:1;
    Object.assign(e,{opacity,fill:fill?css(fill,opacity):'transparent',stroke:line?css(line.color,opacity):'transparent',strokeWidth:line?line.width*k:0,dash:!!(line&&line.dash),shadow:!!v.shadow});
    if(v.fill.gradient){e.colorMode='gradient';e.gradientColors={...v.fill.gradient}}
  }
  function blipImage(ctx,blip){
    const svg=(blip?.children.find(c=>c.name==='a:extLst')?.children||[]).map(e=>kid(e,'asvg:svgBlip')).find(Boolean),svgTarget=svg&&ctx.rels.get(svg.attrs['r:embed'])?.target,svgBytes=svgTarget&&ctx.pkg.read(svgTarget);
    const target=ctx.rels.get(blip?.attrs['r:embed'])?.target,bytes=target&&ctx.pkg.read(target),ext=String(target||'').split('.').pop().toLowerCase();
    if(svgBytes)return{bytes:bytes||svgBytes,src:'data:image/svg+xml;base64,'+base64(svgBytes)};
    if(bytes&&MIME[ext])return{bytes,src:'data:'+MIME[ext]+';base64,'+base64(bytes)};
    const dib=bytes&&['emf','emz','wmf','wmz'].includes(ext)&&metafileBitmap(bytes,ext);
    if(dib)return{bytes,src:dib,approx:true};
    return{error:target?ext.toUpperCase()||'未知格式':'缺少图片数据'};
  }
  // Pasted screenshots often arrive as EMF/WMF that merely wrap a bitmap; browsers cannot draw metafiles, but the bitmap can be lifted out.
  function metafileBitmap(bytes,ext){
    try{
      if(ext.endsWith('z'))bytes=global.fflate.gunzipSync(bytes);
      const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u32=o=>view.getUint32(o,true),u16=o=>view.getUint16(o,true);
      let best=null;
      if(ext.startsWith('emf')||ext==='emz'){
        for(let o=0;o+8<=bytes.length;){
          const type=u32(o),size=u32(o+4);if(size<8||o+size>bytes.length)break;
          const at={81:48,80:48,77:84,76:84}[type];
          if(at){const offBmi=u32(o+at),cbBmi=u32(o+at+4),offBits=u32(o+at+8),cbBits=u32(o+at+12);if(cbBmi&&cbBits&&(!best||cbBits>best.cbBits))best={bmi:bytes.subarray(o+offBmi,o+offBmi+cbBmi),bits:bytes.subarray(o+offBits,o+offBits+cbBits),cbBits}}
          if(type===14)break;o+=size;
        }
      }else{
        let o=u32(0)===0x9ac6cdd7?22:0;o+=u16(o+2)*2;
        for(;o+6<=bytes.length;){
          const words=u32(o),fn=u16(o+4);if(words<3||o+words*2>bytes.length)break;
          const skip={0x0f43:22,0x0b41:20}[fn];
          if(skip){const dib=o+6+skip,headerSize=u32(dib),bitCount=u16(dib+14),comp=u32(dib+16),used=u32(dib+32),palette=bitCount<=8?(used||1<<bitCount)*4:comp===3?12:0,bmiSize=headerSize+palette,end=o+words*2;if(end-dib-bmiSize>0&&(!best||end-dib>best.cbBits))best={bmi:bytes.subarray(dib,dib+bmiSize),bits:bytes.subarray(dib+bmiSize,end),cbBits:end-dib}}
          if(fn===0)break;o+=words*2;
        }
      }
      if(!best)return null;
      const comp=new DataView(best.bmi.buffer,best.bmi.byteOffset).getUint32(16,true);
      if(comp===4||comp===5)return'data:image/'+(comp===5?'png':'jpeg')+';base64,'+base64(best.bits);
      const file=new Uint8Array(14+best.bmi.length+best.bits.length),fv=new DataView(file.buffer);
      file[0]=66;file[1]=77;fv.setUint32(2,file.length,true);fv.setUint32(10,14+best.bmi.length,true);file.set(best.bmi,14);file.set(best.bits,14+best.bmi.length);
      return'data:image/bmp;base64,'+base64(file);
    }catch{return null}
  }
  function cropOf(blipFill){
    const r=kid(blipFill,'a:srcRect');if(!r)return null;
    const l=clamp(pct(r.attrs.l)/1e5,0,1),t=clamp(pct(r.attrs.t)/1e5,0,1),w=clamp(1-l-Math.max(0,pct(r.attrs.r)/1e5),0,1-l),h=clamp(1-t-Math.max(0,pct(r.attrs.b)/1e5),0,1-t);
    return l||t||w<1||h<1?(w>0&&h>0?{x:l,y:t,w,h}:null):null;
  }
  function imageElement(id,f,ctx,blipFill,report){
    const image=blipImage(ctx,kid(blipFill,'a:blip'));
    if(image.error){report.approximated++;return{...element(id,'basicShape',f),shapeKind:'rect',fill:'#f3f4f6',stroke:'#9ca3af',strokeWidth:1,dash:true,text:'图片（'+image.error+'）无法在浏览器中显示',fontSize:14,textColor:'#4b5563'}}
    const alpha=kid(kid(blipFill,'a:blip'),'a:alphaModFix');
    if(image.approx)report.approximated++;
    return{...element(id,'image',f),opacity:alpha?clamp(pct(alpha.attrs.amt,100000)/100000,0,1):1,src:image.src,fit:'cover',crop:cropOf(blipFill),flipX:!!f.flipH,flipY:!!f.flipV,transparentColor:null,colorTolerance:24,text:''};
  }
  function nearestSide(target,p){
    const d={left:Math.abs(p.x-target.x),right:Math.abs(p.x-target.x-target.w),top:Math.abs(p.y-target.y),bottom:Math.abs(p.y-target.y-target.h)};
    return Object.keys(d).sort((a,b)=>d[a]-d[b])[0];
  }
  function connectorElement(id,a,b,route,v,k){
    const width=Math.max(0,v.line.width*k)||(v.line.color?1:0),size=(end,key)=>end?clamp(({sm:2,med:3,lg:5}[end[key]]||3)*Math.max(2,width)*1.6,4,100):null;
    const end=v.line.tail,start=v.line.head;
    return{id,type:'connector',x:0,y:0,fromX:a.x,fromY:a.y,toX:b.x,toY:b.y,fromId:null,fromSide:null,toId:null,toSide:null,route,routeBias:Math.abs(b.x-a.x)>=Math.abs(b.y-a.y)?'horizontal':'vertical',routePoints:[],curveControls:null,stroke:v.line.color?hexOf(v.line.color):'#0b2d5c',strokeWidth:width,dash:!!v.line.dash,arrowStartStyle:start?ARROWS[start.type]||'triangle':'none',arrowEndStyle:end?ARROWS[end.type]||'triangle':'none',arrowWidth:size(end||start,'w')||14,arrowLength:size(end||start,'len')||18,arrowStart:!!start,arrowEnd:!!end,visible:true,locked:false};
  }
  function lineEnds(x,chain,k){
    const a={x:x.flipH?x.x+x.w:x.x,y:x.flipV?x.y+x.h:x.y},b={x:x.flipH?x.x:x.x+x.w,y:x.flipV?x.y:x.y+x.h},cx=x.x+x.w/2,cy=x.y+x.h/2,r=x.rot*Math.PI/180;
    const turn=p=>r?{x:cx+(p.x-cx)*Math.cos(r)-(p.y-cy)*Math.sin(r),y:cy+(p.x-cx)*Math.sin(r)+(p.y-cy)*Math.cos(r)}:p;
    return[a,b].map(p=>{const q=mapPoint(chain,turn(p));return{x:q.x/EMU*k,y:q.y/EMU*k}});
  }
  function customPath(spPr){
    const path=dig(spPr,'a:custGeom','a:pathLst','a:path');if(!path)return null;
    const pts=[];let curve=false,closed=false;
    for(const c of path.children){if(c.name==='a:close')closed=true;else{if(c.name==='a:cubicBezTo'||c.name==='a:quadBezTo'||c.name==='a:arcTo')curve=true;for(const pt of kids(c,'a:pt'))pts.push({x:num(pt.attrs.x),y:num(pt.attrs.y)})}}
    return{pts,curve,closed,w:num(path.attrs.w),h:num(path.attrs.h)};
  }
  // Freeform (custom geometry) shapes have no FlowSketch counterpart, so they become crisp SVG pictures.
  const fx=x=>+x.toFixed(2);
  // DrawingML arc angles are visual angles (the ray from the centre) in the path's own coordinate space, where the radii are wR/hR;
  // convert them to parametric angles there, which then survive the scaling to the shape size.
  function arcPath(cur,rx,ry,stAng,swAng,wR=rx,hR=ry){
    const v=a=>a*Math.PI/180,param=a=>Math.atan2((wR||1)*Math.sin(v(a)),(hR||1)*Math.cos(v(a)));
    const t0=param(stAng);let t1=param(stAng+swAng);
    if(Math.abs(swAng)>=360)t1=t0+Math.sign(swAng)*2*Math.PI;else{while(swAng>0&&t1<t0)t1+=2*Math.PI;while(swAng<0&&t1>t0)t1-=2*Math.PI}
    const cx=cur.x-rx*Math.cos(t0),cy=cur.y-ry*Math.sin(t0),steps=Math.max(1,Math.ceil(Math.abs(t1-t0)/Math.PI-1e-9)),at=t=>({x:cx+rx*Math.cos(t),y:cy+ry*Math.sin(t)});let d='',p=cur;
    for(let i=1;i<=steps;i++){p=at(t0+(t1-t0)*i/steps);d+=`A${fx(rx)} ${fx(ry)} 0 0 ${t1>t0?1:0} ${fx(p.x)} ${fx(p.y)}`}
    return{d,cur:p,points:Array.from({length:17},(_,i)=>at(t0+(t1-t0)*i/16))};
  }
  // Renders path commands ([op, ...numbers] in the path's own coordinate space) as an SVG picture of the shape.
  function shapeSvg(paths,frame,v,k){
    if(!paths.length||!frame)return null;
    const w=Math.max(1,frame.w/EMU*k),h=Math.max(1,frame.h/EMU*k),line=v.line.color&&v.line.width>0?v.line:null,sw=line?line.width*k:0,pad=Math.ceil(sw/2)+1,seen=[];
    const fill=v.fill.kind==='solid'?v.fill:null;let paint='none',defs='';
    if(fill?.svg&&fill.svg.stops.length>1){
      const a=fill.svg.angle*Math.PI/180,cos=Math.cos(a),sin=Math.sin(a),span=(Math.abs(cos)+Math.abs(sin))/2,stops=fill.svg.stops.map(st=>`<stop offset="${fx(st.pos)}" stop-color="${st.color}" stop-opacity="${fx(st.alpha)}"/>`).join('');
      defs=fill.svg.radial?`<radialGradient id="g" cx=".5" cy=".5" r=".71">${stops}</radialGradient>`:`<linearGradient id="g" x1="${fx(.5-cos*span)}" y1="${fx(.5-sin*span)}" x2="${fx(.5+cos*span)}" y2="${fx(.5+sin*span)}">${stops}</linearGradient>`;paint='url(#g)';
    }
    // 3-D looking presets shade some faces with darken/lighten fill modes, mixed in sRGB as PowerPoint renders them
    const tone=mode=>{if(!fill)return'none';if(defs&&(!mode||mode==='norm'))return paint;const f={darken:.6,darkenLess:.8,lighten:.6,lightenLess:.8}[mode],c=fill.color;if(!f)return hexOf(c)+'" fill-opacity="'+fx(c.alpha);const rgb=c.rgb.map(x=>Math.round(mode.startsWith('darken')?x*f:x*f+255*(1-f)));return hexOf({rgb})+'" fill-opacity="'+fx(c.alpha)};
    const strokeAttrs=line?` stroke="${hexOf(line.color)}" stroke-opacity="${fx(line.color.alpha)}" stroke-width="${fx(sw)}" stroke-linejoin="round"${line.dash?` stroke-dasharray="${fx(sw*4)} ${fx(sw*3)}"`:''}`:' stroke="none"';
    const body=paths.map(p=>{
      const sx=w/(p.w||frame.w),sy=h/(p.h||frame.h);let d='',cur={x:0,y:0},start=cur;
      for(const [op,...a] of p.cmds){
        const pts=[];for(let i=0;op!=='A'&&i+1<a.length;i+=2)pts.push({x:a[i]*sx,y:a[i+1]*sy});seen.push(...pts);
        if(op==='M'){cur=start=pts[0];d+=`M${fx(cur.x)} ${fx(cur.y)}`}
        else if(op==='L'){cur=pts[0];d+=`L${fx(cur.x)} ${fx(cur.y)}`}
        else if(op==='C'&&pts.length===3){cur=pts[2];d+='C'+pts.map(q=>fx(q.x)+' '+fx(q.y)).join(' ')}
        else if(op==='Q'&&pts.length===2){cur=pts[1];d+='Q'+pts.map(q=>fx(q.x)+' '+fx(q.y)).join(' ')}
        else if(op==='A'){const arc=arcPath(cur,a[0]*sx,a[1]*sy,a[2]/60000,a[3]/60000,a[0],a[1]);d+=arc.d;cur=arc.cur;seen.push(...arc.points)}
        else if(op==='Z'){d+='Z';cur=start}
      }
      return d?`<path d="${d}" fill-rule="evenodd" fill="${p.fill==='none'?'none':tone(p.fill)}"${p.stroke===false?' stroke="none"':strokeAttrs}/>`:'';
    }).join('');
    if(!body)return null;
    const flip=frame.flipH||frame.flipV?` transform="translate(${frame.flipH?w:0} ${frame.flipV?h:0}) scale(${frame.flipH?-1:1} ${frame.flipV?-1:1})"`:'';
    // callout tails and similar parts reach outside the frame; grow the picture evenly so its centre (the rotation pivot) stays put
    const px=pad+Math.max(0,...seen.map(p=>Math.max(-p.x,p.x-w))),py=pad+Math.max(0,...seen.map(p=>Math.max(-p.y,p.y-h)));
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${fx(w+2*px)}" height="${fx(h+2*py)}" viewBox="${fx(-px)} ${fx(-py)} ${fx(w+2*px)} ${fx(h+2*py)}">${defs?'<defs>'+defs+'</defs>':''}<g${flip}>${body}</g></svg>`;
    return{src:'data:image/svg+xml;base64,'+base64(new TextEncoder().encode(svg)),frame:{x:frame.x/EMU*k-px,y:frame.y/EMU*k-py,w:w+2*px,h:h+2*py,rot:frame.rot}};
  }
  function customSvg(spPr,frame,v,k){
    const ops={'a:moveTo':'M','a:lnTo':'L','a:cubicBezTo':'C','a:quadBezTo':'Q','a:close':'Z'};
    const paths=kids(dig(spPr,'a:custGeom','a:pathLst'),'a:path').map(p=>({w:num(p.attrs.w),h:num(p.attrs.h),fill:p.attrs.fill||'norm',stroke:!['0','false'].includes(p.attrs.stroke),
      cmds:p.children.map(c=>c.name==='a:arcTo'?['A',num(c.attrs.wR),num(c.attrs.hR),num(c.attrs.stAng),num(c.attrs.swAng)]:ops[c.name]?[ops[c.name],...kids(c,'a:pt').flatMap(pt=>[num(pt.attrs.x),num(pt.attrs.y)])]:null).filter(Boolean)}));
    return shapeSvg(paths,frame,v,k);
  }
  // Preset geometry: evaluate the ECMA-376 guide formulas for this size and adjustment values, then draw the paths.
  const GUIDE_OPS={'*/':(a,b,c)=>a*b/c,'+-':(a,b,c)=>a+b-c,'+/':(a,b,c)=>(a+b)/c,'?:':(a,b,c)=>a>0?b:c,abs:Math.abs,at2:(a,b)=>Math.atan2(b,a)*180/Math.PI*60000,cat2:(a,b,c)=>a*Math.cos(Math.atan2(c,b)),cos:(a,b)=>a*Math.cos(b/60000*Math.PI/180),
    max:Math.max,min:Math.min,mod:(a,b,c)=>Math.sqrt(a*a+b*b+c*c),pin:(a,b,c)=>Math.max(a,Math.min(c,b)),sat2:(a,b,c)=>a*Math.sin(Math.atan2(c,b)),sin:(a,b)=>a*Math.sin(b/60000*Math.PI/180),sqrt:a=>Math.sqrt(Math.max(0,a)),tan:(a,b)=>a*Math.tan(b/60000*Math.PI/180),val:a=>a};
  function presetGuides(def,w,h,avLst){
    const g={w,h,l:0,t:0,r:w,b:h,hc:w/2,vc:h/2,ls:Math.max(w,h),ss:Math.min(w,h),cd2:10800000,cd4:5400000,cd8:2700000,'3cd4':16200000,'3cd8':8100000,'5cd8':13500000,'7cd8':18900000};
    for(const n of [2,3,4,5,6,8,10,12,16,32]){g['wd'+n]=w/n;g['hd'+n]=h/n;g['ssd'+n]=g.ss/n}
    const arg=x=>x in g?g[x]:Number(x)||0,run=f=>{const [op,...a]=String(f).trim().split(/\s+/);return(GUIDE_OPS[op]||GUIDE_OPS.val)(...a.map(arg))};
    const overrides=Object.fromEntries(kids(avLst,'a:gd').map(gd=>[gd.attrs.name,gd.attrs.fmla]));
    for(const [name,f] of def[0])g[name]=run(overrides[name]||f);
    for(const [name,f] of def[1])g[name]=run(f);
    return g;
  }
  function presetSvg(prst,geom,frame,v,k){
    const def=global.FlowSketchPptxShapes?.[prst];if(!def||!frame)return null;
    const g=presetGuides(def,frame.w,frame.h,kid(geom,'a:avLst')),val=x=>x in g?g[x]:Number(x)||0;
    const paths=def[3].map(([o,cmds])=>({w:o.w,h:o.h,fill:o.f||'norm',stroke:o.s!==0,cmds:cmds.split(';').filter(Boolean).map(c=>{const [op,...a]=c.split(' ');return[op,...a.map(val)]})}));
    const svg=shapeSvg(paths,frame,v,k);if(!svg)return null;
    const [l,t,r,b]=(def[2]||['l','t','r','b']).map(val);
    return{...svg,text:{l:(frame.flipH?frame.w-r:l)/EMU*k,t:(frame.flipV?frame.h-b:t)/EMU*k,w:Math.max(1,(r-l)/EMU*k),h:Math.max(1,(b-t)/EMU*k)}};
  }
  function placeholderChain(ctx,ph){
    const layout=placeholderIn(ctx.layout,ph,true)||placeholderIn(ctx.layout,ph,false),layoutPh=layout&&dig(nvOf(layout),'p:nvPr','p:ph');
    const master=placeholderIn(ctx.master,layoutPh||ph,false);
    return[layout,master].filter(Boolean);
  }
  function placeholderIn(part,ph,strict){
    const type=ph.attrs.type||'obj',idx=ph.attrs.idx,body=t=>t==='obj'||t==='body',match=(n,strict)=>{
      const p=dig(nvOf(n),'p:nvPr','p:ph');if(!p)return false;const t=p.attrs.type||'obj';
      return strict?(idx!=null&&p.attrs.idx===idx)||(idx==null&&t===type):t===type||(body(t)&&body(type))||(t==='title'&&type==='ctrTitle');
    };
    for(const n of expand(dig(part,'p:cSld','p:spTree')?.children||[]))if(n.name==='p:sp'&&match(n,strict))return n;
    return null;
  }
  function readTags(ctx,list){
    const out=[];
    for(const t of kids(list,'p:tags')){
      const doc=ctx.pkg.xml(ctx.rels.get(t.attrs['r:id'])?.target);
      for(const tag of kids(doc,'p:tag'))if(String(tag.attrs.name||'').toUpperCase()===TAG_NAME){try{const value=JSON.parse(tag.attrs.val);if(value&&value.v===1)out.push(value)}catch{}}
    }
    return out;
  }

  // ---- Slide context ----
  function slideContext(pkg,path,pres){
    const slide=pkg.xml(path),layoutPath=pkg.relOfType(path,'/slideLayout'),layout=layoutPath&&pkg.xml(layoutPath),masterPath=layoutPath&&pkg.relOfType(layoutPath,'/slideMaster'),master=masterPath&&pkg.xml(masterPath),themePath=masterPath&&pkg.relOfType(masterPath,'/theme'),theme=themePath&&pkg.xml(themePath);
    const scheme={};for(const c of dig(theme,'a:themeElements','a:clrScheme')?.children||[])scheme[c.name.replace(/^a:/,'')]=c;
    let map={bg1:'lt1',tx1:'dk1',bg2:'lt2',tx2:'dk2',...(kid(master,'p:clrMap')?.attrs||{})};
    for(const part of [layout,slide]){const o=dig(part,'p:clrMapOvr','a:overrideClrMapping');if(o)map={...map,...o.attrs}}
    return{pxPerPt:PX_PER_PT,pkg,path,slide,layout,layoutPath,master,masterPath,themePath,scheme,map,defaultText:dig(pres,'p:defaultTextStyle'),fonts:dig(theme,'a:themeElements','a:fontScheme'),fmt:dig(theme,'a:themeElements','a:fmtScheme'),rels:pkg.rels(path)};
  }
  // Picture fills resolve against the part that declares them: the slide, layout or master for bgPr, the theme for bgRef.
  function background(ctx,parts=[[ctx.slide,ctx.path],[ctx.layout,ctx.layoutPath],[ctx.master,ctx.masterPath]]){
    for(const [part,path] of parts){
      const bg=dig(part,'p:cSld','p:bg');if(!bg)continue;
      const pr=kid(bg,'p:bgPr');if(pr){const f=readFill(pr,ctx);if(f)return{...f,rels:ctx.pkg.rels(path)};continue}
      const ref=kid(bg,'p:bgRef');if(ref){const ph=readColor(ref,ctx),idx=num(ref.attrs.idx),item=idx>1000?dig(ctx.fmt,'a:bgFillStyleLst')?.children[idx-1001]:dig(ctx.fmt,'a:fillStyleLst')?.children[idx-1],f=item&&readFill({children:[item]},ctx,ph);return f?{...f,rels:ctx.themePath?ctx.pkg.rels(ctx.themePath):ctx.rels}:ph?{kind:'solid',color:ph}:null}
    }
    return null;
  }
  const nvOf=n=>n.children.find(c=>/^p:nv/.test(c.name))||null;
  function collect(spTree,report){
    const entries=[];
    (function walk(nodes,chain,groupKey){
      for(const n of expand(nodes)){
        if(n.name==='p:grpSp'){const g=readXfrm(dig(n,'p:grpSpPr','a:xfrm'))||{x:0,y:0,w:0,h:0,chX:0,chY:0,chW:0,chH:0,rot:0};walk(n.children,[...chain,g],groupKey||'g'+entries.length+'-'+(dig(n,'p:nvGrpSpPr','p:cNvPr')?.attrs.id||''))}
        else if(['p:sp','p:pic','p:cxnSp','p:graphicFrame'].includes(n.name))entries.push({node:n,chain,groupKey});
        else if(['p:contentPart'].includes(n.name))report.skipped++;
      }
    })(spTree?.children||[],[],null);
    return entries;
  }

  // ---- Generic conversion (shapes authored in PowerPoint or older FlowSketch exports) ----
  // Graphics drawn from the master and layout behind a slide (placeholders there are only templates), following showMasterSp.
  function templateEntries(ctx){
    if(ctx.slide?.attrs.showMasterSp==='0')return[];
    const parts=[];if(ctx.master&&ctx.layout?.attrs.showMasterSp!=='0')parts.push([ctx.master,ctx.masterPath]);if(ctx.layout)parts.push([ctx.layout,ctx.layoutPath]);
    return parts.flatMap(([part,path])=>{const partCtx={...ctx,rels:ctx.pkg.rels(path)};return collect(dig(part,'p:cSld','p:spTree'),{skipped:0}).filter(entry=>!dig(nvOf(entry.node),'p:nvPr','p:ph')).map(entry=>({...entry,ctx:partCtx,template:true}))});
  }
  const OFFICE_ACCENTS=new Set(['156082,E97132,196B24,0F9ED5,A02B93,4EA72E','4472C4,ED7D31,A5A5A5,FFC000,5B9BD5,70AD47','4F81BD,C0504D,9BBB59,8064A2,4BACC6,F79646']);
  // Whether a slide relies on template content that FlowSketch flattens: master/layout graphics, a non-white template background or a custom theme.
  function templateInfo(ctx){
    const bg=background(ctx,[[ctx.layout,ctx.layoutPath],[ctx.master,ctx.masterPath]]),accents=[1,2,3,4,5,6].map(i=>{const c=readColor(ctx.scheme['accent'+i],ctx);return c?hexOf(c).slice(1).toUpperCase():''}).join(',');
    return{graphics:templateEntries(ctx).length,background:!!bg&&!(bg.kind==='solid'&&!bg.gradient&&bg.color.rgb.every(v=>v>=250)),theme:!!ctx.scheme.accent1&&!OFFICE_ACCENTS.has(accents)};
  }
  function convertGeneric(entry,slideCtx,k,report,fresh,links){
    const ctx=entry.ctx||slideCtx,n=entry.node,nv=nvOf(n),ph=dig(nv,'p:nvPr','p:ph'),frameEmu=entry.frameEmu,inherited=entry.inherited||[];
    if(n.name==='p:graphicFrame')return convertFrame(entry,ctx,k,report,fresh);
    if(!frameEmu){report.skipped++;return[]}
    const f=pxFrame(frameEmu,k),spPr=kid(n,'p:spPr');
    if(n.name==='p:pic')return kid(kid(n,'p:blipFill'),'a:blip')?.attrs['r:embed']?[imageElement(fresh(),f,ctx,kid(n,'p:blipFill'),report)]:[];
    const v=readVisual(n,ctx,inherited),geom=kid(spPr,'a:prstGeom')||first(inherited,i=>dig(i,'p:spPr','a:prstGeom')),prst=geom?.attrs.prst||null;
    if(n.name==='p:cxnSp'||prst==='line'||prst==='straightConnector1'||/^(bent|curved)Connector/.test(prst||'')){
      const x=readXfrm(dig(spPr,'a:xfrm'));const [a,b]=lineEnds(x,entry.chain,k),c=connectorElement(fresh(),a,b,/^bent/.test(prst||'')?'orthogonal':/^curved/.test(prst||'')?'curve':'straight',v,k);
      const cn=kid(nv,'p:cNvCxnSpPr');links.push({element:c,from:kid(cn,'a:stCxn')?.attrs.id,to:kid(cn,'a:endCxn')?.attrs.id});
      return[c];
    }
    const path=!geom&&customPath(spPr);
    if(path&&!path.closed&&!path.curve&&v.fill.kind==='none'&&v.line.color&&path.pts.length>=2){
      const sx=path.w?frameEmu.w/path.w:1,sy=path.h?frameEmu.h/path.h:1,pts=path.pts.map(p=>{const q=mapPoint(entry.chain,{x:frameEmu.x+p.x*sx,y:frameEmu.y+p.y*sy});return{x:q.x/EMU*k,y:q.y/EMU*k}});
      const axis=pts.every((p,i)=>!i||Math.abs(p.x-pts[i-1].x)<.5||Math.abs(p.y-pts[i-1].y)<.5);
      if(pts.length===2||axis)return[connectorElement(fresh(),pts[0],pts[pts.length-1],pts.length===2?'straight':'orthogonal',v,k)];
    }
    const t=readText(kid(n,'p:txBody'),ctx,n,textSources(ctx,inherited,ph?(ph.attrs.type||'obj'):null));
    // An unfilled placeholder only shows prompt text while editing, so it has nothing to import.
    if(ph&&!(t&&t.text.trim())&&v.fill.kind==='none'&&!(v.line.color&&v.line.width>0))return[];
    if(t&&t.math.length===1&&!t.plain.trim()){
      const m=ommlToLatex(t.math[0]);
      if(m)return[{...element(fresh(),'formula',f),latex:m.latex,displayMode:m.displayMode,fontSize:Math.max(1,(m.fontSize||32)*k),textColor:m.color||css(t.color)||'#172554',formulaTemplateId:null,formulaValues:null}];
      const pic=(n.fallback||[]).find(c=>c.name==='p:pic'||kid(kid(c,'p:spPr'),'a:blipFill'));
      if(pic){report.approximated++;return[imageElement(fresh(),f,ctx,kid(pic,'p:blipFill')||kid(kid(pic,'p:spPr'),'a:blipFill'),report)]}
    }
    if(t&&t.math.length)report.approximated++;
    const out=[];
    const hasText=!!(t&&t.text.trim()),plainBox=v.fill.kind!=='solid'&&!(v.line.color&&v.line.width>0);
    if(v.fill.kind==='image')out.push(imageElement(fresh(),f,v.fill.rels?{...ctx,rels:v.fill.rels}:ctx,v.fill.node,report));
    let textFrame=f;
    const picture=svg=>out.push({...element(fresh(),'image',svg.frame),src:svg.src,fit:'contain',crop:null,flipX:false,flipY:false,transparentColor:null,colorTolerance:24,text:''});
    if(v.fill.kind!=='image'&&path){const svg=customSvg(spPr,mapFrame(entry.chain,readXfrm(dig(spPr,'a:xfrm'))||frameEmu),v,k);if(svg)picture(svg);else report.approximated++}
    else if(v.fill.kind!=='image'&&prst&&(!PRESET_KIND[prst]&&!EXACT_APPROX.has(prst)||ctx.exactShapes&&deforms(prst,geom))){
      const svg=presetSvg(prst,geom,frameEmu,v,k);
      if(svg){picture(svg);const box=svg.text,cx=f.x+box.l+box.w/2-f.w/2,cy=f.y+box.t+box.h/2-f.h/2,a=(f.rot||0)*Math.PI/180,ox=f.x+f.w/2,oy=f.y+f.h/2,dx=cx-f.x,dy=cy-f.y;textFrame={x:ox+dx*Math.cos(a)-dy*Math.sin(a)-box.w/2,y:oy+dx*Math.sin(a)+dy*Math.cos(a)-box.h/2,w:box.w,h:box.h,rot:f.rot}}
      else report.approximated++;
    }
    if(out.length&&!hasText)return out;
    if(v.fill.approx)report.approximated++;
    const e=element(fresh(),hasText&&(out.length||plainBox&&(on(kid(nv,'p:cNvSpPr')?.attrs.txBox)||!prst||prst==='rect'))?'text':'basicShape',out.length?textFrame:f);
    applyText(e,t,k);if(!out.length)applyPaint(e,v,k);
    if(e.type==='basicShape'){
      let kind=PRESET_KIND[prst]||APPROX_KIND[prst]||'rect';
      if(f.flipH&&FLIPPED[kind])kind=FLIPPED[kind];if(f.flipV&&VFLIPPED[kind])kind=VFLIPPED[kind];
      e.shapeKind=kind;
      const adj=num(kid(kid(geom,'a:avLst'),'a:gd')?.attrs.fmla?.replace(/^val\s+/,''),NaN),min=Math.min(f.w,f.h);
      if(prst==='roundRect'||prst==='flowChartAlternateProcess'||prst==='round2SameRect'||prst==='round1Rect')e.radius=(Number.isFinite(adj)?adj:16667)/100000*min;
      else if(prst==='flowChartTerminator')e.radius=min/2;
    }else Object.assign(e,{fill:'transparent',stroke:'transparent',strokeWidth:0,shadow:!!v.shadow});
    if(!hasText&&t)e.text='';
    if(out.length&&hasText){out.forEach(m=>{m.bundle=true});e.bundle=true}
    if(hasText&&!f.rot&&!t.math.length&&mixedParagraphs(t)){
      const parts=paragraphElements(t,out.length?textFrame:f,k,fresh),members=e.type==='text'?parts:[Object.assign(e,{text:''}),...parts];
      members.forEach(m=>{m.bundle=true});out.push(...members);return out;
    }
    if(hasText&&t.vert&&t.vert!=='horz'){const made=verticalText(e,t,k,fresh,report);if(made.length>1)made.forEach(m=>{m.bundle=true});out.push(...made);return out}
    out.push(e);return out;
  }
  // Built-in table styles are referenced by id only (PowerPoint never writes their definitions), so their look is encoded here:
  // per family and "accent / no accent" variant, the fills and text colours of whole, band1, firstRow, lastRow, firstCol, lastCol
  // and the borders top, firstRowBottom, insideH, lastRowTop, bottom, left, firstColRight, insideV, lastColLeft, right.
  // X is the variant's accent (dk1 without one), X+1 the next accent, ~t/~s tint/shade and ~a alpha in percent, :1/:3 the width in points.
  // The values were measured from PowerPoint's own rendering of all 74 styles.
  const TABLE_STYLE_IDS=Object.fromEntries('2D5ABB26-0587-4C30-8999-92F81FD0307C=themed10 3C2FFA5D-87B4-456A-9821-1D502468CF0F=themed11 284E427A-3D55-4303-BF80-6455036E1DE7=themed12 69C7853C-536D-4A76-A0AE-DD22124D55A5=themed13 775DCB02-9BB8-47FD-8907-85C794F793BA=themed14 35758FB7-9AC5-4552-8A53-C91805E547FA=themed15 08FB837D-C827-4EFA-A057-4D05807E0F7C=themed16 5940675A-B579-460E-94D1-54222C63F5DA=themed20 D113A9D2-9D6B-4929-AA2D-F23B5EE8CBE7=themed21 18603FDC-E32A-4AB5-989C-0864C3EAD2B8=themed22 306799F8-075E-4A3A-A7F6-7FBC6576F1A4=themed23 E269D01E-BC32-4049-B463-5C60D7B0CCD2=themed24 327F97BB-C833-4FB7-BDE5-3F7075034690=themed25 638B1855-1B75-4FBE-930C-398BA8C253C6=themed26 9D7B26C5-4107-4FEC-AEDC-1716B250A1EF=light10 3B4B98B0-60AC-42C2-AFA5-B58CD77FA1E5=light11 0E3FDE45-AF77-4B5C-9715-49D594BDF05E=light12 C083E6E3-FA7D-4D7B-A595-EF9225AFEA82=light13 D27102A9-8310-4765-A935-A1911B00CA55=light14 5FD0F851-EC5A-4D38-B0AD-8093EC10F338=light15 68D230F3-CF80-4859-8CE7-A43EE81993B5=light16 7E9639D4-E3E2-4D34-9284-5A2195B3D0D7=light20 69012ECD-51FC-41F1-AA8D-1B2483CD663E=light21 72833802-FEF1-4C79-8D5D-14CF1EAF98D9=light22 F2DE63D5-997A-4646-A377-4702673A728D=light23 17292A2E-F333-43FB-9621-5CBBE7FDCDCB=light24 5A111915-BE36-4E01-A7E5-04B1672EAD32=light25 912C8C85-51F0-491E-9774-3900AFEF0FD7=light26 616DA210-FB5B-4158-B5E0-FEB733F419BA=light30 BC89EF96-8CEA-46FF-86C4-4CE0E7609802=light31 5DA37D80-6434-44D0-A028-1B22A696006F=light32 8799B23B-EC83-4686-B30A-512413B5E67A=light33 ED083AE6-46FA-4A59-8FB0-9F97EB10719F=light34 BDBED569-4797-4DF1-A0F4-6AAB3CD982D8=light35 E8B1032C-EA38-4F05-BA0D-38AFFFC7BED3=light36 793D81CF-94F2-401A-BA57-92F5A7B2D0C5=medium10 B301B821-A1FF-4177-AEE7-76D212191A09=medium11 9DCAF9ED-07DC-4A11-8D7F-57B35C25682E=medium12 1FECB4D8-DB02-4DC6-A0A2-4F2EBAE1DC90=medium13 1E171933-4619-4E11-9A3F-F7608DF75F80=medium14 FABFCF23-3B69-468F-B69F-88F6DE6A72F2=medium15 10A1B5D5-9B99-4C35-A422-299274C87663=medium16 073A0DAA-6AF3-43AB-8588-CEC1D06C72B9=medium20 5C22544A-7EE6-4342-B048-85BDC9FD1C3A=medium21 21E4AEA4-8DFA-4A89-87EB-49C32662AFE0=medium22 F5AB1C69-6EDB-4FF4-983F-18BD219EF322=medium23 00A15C55-8517-42AA-B614-E9B94910E393=medium24 7DF18680-E054-41AD-8BC1-D1AEF772440D=medium25 93296810-A885-4BE3-A3E7-6D5BEEA58F35=medium26 8EC20E35-A176-4012-BC5E-935CFFF8708E=medium30 6E25E649-3F16-4E02-A733-19D2CDBF48F0=medium31 85BE263C-DBD7-4A20-BB59-AAB30ACAA65A=medium32 EB344D84-9AFB-497E-A393-DC336BA19D2E=medium33 EB9631B5-78F2-41C9-869B-9F39066F8104=medium34 74C1A8A3-306A-4EB7-A6B1-4F7E0EB9C5D6=medium35 2A488322-F2BA-4B5B-9748-0D474271808F=medium36 D7AC3CCA-C797-4891-BE02-D94E43425B78=medium40 69CF1AB2-1976-4502-BF36-3FF5EA218861=medium41 8A107856-5554-42FB-B03E-39F5DBC370BA=medium42 0505E3EF-67EA-436B-97B2-0124C06EBD24=medium43 C4B1156A-380E-4F78-BDF5-A606A8083BF9=medium44 22838BEF-8BB2-4498-84A7-C5851F593DF1=medium45 16D9F66E-5EB9-4882-86FB-DCBF35E3C3E4=medium46 E8034E78-7F5D-4C2E-B375-FC64B27BC917=dark10 125E5076-3810-47DD-B79F-674D7AD40C01=dark11 37CE84F3-28C3-443E-9E96-99CF82512B78=dark12 D03447BB-5D67-496B-8E87-E561075AD55C=dark13 E929F9F4-4A8F-4326-A1B4-22849713DDAB=dark14 8FD4443E-F989-4FC4-A0C8-D5A2AF1F390B=dark15 AF606853-7671-496A-8E4F-DF71F8EC918B=dark16 5202B0CA-FC54-4496-8BCA-5EF66A818D29=dark20 0660B408-B3CF-4A94-85FC-2B1E0A45F4A2=dark21 91EBBBCC-DAD2-459C-BE2E-F6DE35CF9A28=dark23 46F890A9-2807-4EBB-B81D-B2AA78EC7F39=dark25'.split(' ').map(entry=>{const [id,style]=entry.split('=');return['{'+id+'}',[style.slice(0,-1),+style.slice(-1)]]}));
  const TABLE_STYLES={'dark1:0':["X~t20 X~t40 X X~t60 X~t60 X~t60", "lt1 lt1 lt1 lt1 lt1 lt1", "- X:3 - lt1:3 - - X~t50:3 - X~t50:3 -"],'dark1:X':["X X~s60 dk1 X~s40 X~s60 X~s60", "lt1 lt1 lt1 lt1 lt1 lt1", "- lt1:3 - lt1:3 - - lt1:3 - lt1:3 -"],'dark2:0':["X~t20 X~t40 X - - -", "X X lt1 X X X", "- - - X:3 - - - - - -"],'dark2:X':["X~t20 X~t40 X+1 - - -", "dk1 dk1 lt1 dk1 dk1 dk1", "- - - dk1:3 - - - - - -"],'light1:0':["- X~a20 - - - -", "X X X X X X", "X:1 X:1 - X:1 X:1 - - - - -"],'light1:X':["- X~a20 - - - -", "dk1 dk1 dk1 dk1 dk1 dk1", "X:1 X:1 - X:1 X:1 - - - - -"],'light2:0':["- - X - - -", "X X lt1 X X X", "X~t50:1 X~t50:1 X:1 X:3 X:1 X:1 - - - X:1"],'light2:X':["- - X - - -", "dk1 dk1 lt1 dk1 dk1 dk1", "X~t50:1 X~t50:1 X:1 X:3 X:1 X:1 - - - X:1"],'light3:0':["- X~a20 - - - -", "X X X X X X", "X:1 X:3 X:1 X:3 X:1 X:1 X:1 X:1 X:1 X:1"],'light3:X':["- X~a20 - - - -", "dk1 dk1 dk1 dk1 dk1 dk1", "X:1 X:3 X:1 X:3 X:1 X:1 X:1 X:1 X:1 X:1"],'medium1:0':["- X~t20 X - - -", "X X lt1 X X X", "X:1 X:1 X:1 X:3 X:1 X:1 - - - X:1"],'medium1:X':["- X~t20 X - - -", "dk1 dk1 lt1 dk1 dk1 dk1", "X:1 X:1 X:1 X:3 X:1 X:1 - - - X:1"],'medium2:0':["X~t20 X~t40 X X X X", "X X lt1 lt1 lt1 lt1", "X~t50:1 lt1:3 lt1:1 lt1:3 X~t50:1 X~t50:1 lt1:1 lt1:1 lt1:1 X~t50:1"],'medium2:X':["X~t20 X~t40 X X X X", "dk1 dk1 lt1 lt1 lt1 lt1", "lt1:1 lt1:3 lt1:1 lt1:3 lt1:1 lt1:1 lt1:1 lt1:1 lt1:1 lt1:1"],'medium3:0':["- X~t20 X lt1 X X", "X X lt1 X lt1 lt1", "X~t50:1 X~t50:1 - X:3 X:3 - - - - -"],'medium3:X':["- dk1~t20 X lt1 X X", "dk1 dk1 lt1 dk1 lt1 lt1", "dk1:3 dk1:3 - dk1:3 dk1:3 - - - - -"],'medium4:0':["X~t20 X~t40 - - - -", "X X X X X X", "X:1 X:1 X:1 X:3 X:1 X:1 X:1 X:1 X:1 X:1"],'medium4:X':["X~t20 X~t40 - - - -", "dk1 dk1 dk1 dk1 dk1 dk1", "X:1 X:1 X:1 X:3 X:1 X:1 X:1 X:1 X:1 X:1"],'themed1:0':["- - - - - -", "X X X X X X", "- - - - - - - - - -"],'themed1:X':["X - - - - -", "dk1 dk1 lt1 dk1 dk1 dk1", "X~t50:1 lt1:3 - - lt1:1 X~t50:1 - - - X~t50:1"],'themed2:0':["- - - - - -", "X X X X X X", "X:1 X:1 X:1 X:1 X:1 X:1 X:1 X:1 X:1 X:1"],'themed2:X':["X lt1~a20 - - - -", "lt1 lt1 lt1 lt1 lt1 lt1", "X:1 lt1:3 - lt1:3 X:1 X:1 lt1:3 - lt1:3 X:1"]};
  const TABLE_PARTS=['whole','band1','firstRow','lastRow','firstCol','lastCol'],TABLE_EDGES=['top','firstRowBottom','insideH','lastRowTop','bottom','left','firstColRight','insideV','lastColLeft','right'];
  function builtinTableStyle(ctx,family,accent){
    const rule=TABLE_STYLES[family+(accent?':X':':0')];if(!rule)return null;
    const scheme=name=>readColor({name:'a:schemeClr',attrs:{val:name},children:[]},ctx),X=accent?scheme('accent'+accent):scheme('dk1');
    const spec=v=>{if(v==='-')return null;const [base,mod]=v.split('~'),color=base==='X'?X:base==='X+1'?scheme('accent'+Math.min(6,accent+1)):scheme(base);if(!color)return null;if(!mod)return{color};const amount=+mod.slice(1)/100,kind=mod[0];return kind==='a'?{color,alpha:amount}:{color:{rgb:color.rgb.map(x=>Math.round(clamp(linearToSrgb(kind==='t'?srgbToLinear(x)*amount+(1-amount):srgbToLinear(x)*amount),0,255))),alpha:1}}};
    const [fills,texts,edges]=rule.map(r=>r.split(' '));
    return{fills:Object.fromEntries(TABLE_PARTS.map((p,i)=>[p,spec(fills[i])])),text:Object.fromEntries(TABLE_PARTS.map((p,i)=>[p,spec(texts[i])?.color||null])),bold:{firstRow:true,lastRow:true,firstCol:true,lastCol:true},
      edges:Object.fromEntries(TABLE_EDGES.map((e,i)=>{const [c,w]=edges[i].split(':'),col=c==='-'?null:spec(c);return[e,col?{color:col.color,width:+w*12700/EMU}:null]}))};
  }
  // Custom styles defined in ppt/tableStyles.xml map onto the same structure.
  function customTableStyle(ctx,def){
    const part=name=>kid(def,'a:'+name),fill=p=>{const st=kid(part(p),'a:tcStyle'),f=readFill(kid(st,'a:fill'),ctx)||(kid(st,'a:fillRef')?{kind:'solid',color:readColor(kid(st,'a:fillRef'),ctx)}:null);return f?.kind==='solid'&&f.color?{color:f.color}:null};
    const line=(p,side)=>{const b=kid(kid(kid(part(p),'a:tcStyle'),'a:tcBdr'),'a:'+side);if(!b)return undefined;const ln=kid(b,'a:ln'),l=ln?readLine(ln,ctx):kid(b,'a:lnRef')?{color:readColor(kid(b,'a:lnRef'),ctx),width:1}:null;return l&&l.color&&l.width>0?{color:l.color,width:l.width}:null};
    const text=p=>{const t=kid(part(p),'a:tcTxStyle');return t?readColor(t,ctx)||(kid(t,'a:fontRef')?readColor(kid(t,'a:fontRef'),ctx):null):null};
    const edge=(p,side,fallback)=>{const v=line(p,side);return v===undefined?fallback:v};
    const whole={top:line('wholeTbl','top'),bottom:line('wholeTbl','bottom'),left:line('wholeTbl','left'),right:line('wholeTbl','right'),insideH:line('wholeTbl','insideH'),insideV:line('wholeTbl','insideV')};
    return{fills:{whole:fill('wholeTbl'),band1:fill('band1H'),firstRow:fill('firstRow'),lastRow:fill('lastRow'),firstCol:fill('firstCol'),lastCol:fill('lastCol')},
      text:{whole:text('wholeTbl'),band1:text('band1H'),firstRow:text('firstRow'),lastRow:text('lastRow'),firstCol:text('firstCol'),lastCol:text('lastCol')},
      bold:Object.fromEntries(['firstRow','lastRow','firstCol','lastCol'].map(p=>[p,on(kid(part(p),'a:tcTxStyle')?.attrs.b)])),
      edges:{top:whole.top??null,bottom:whole.bottom??null,left:whole.left??null,right:whole.right??null,insideH:whole.insideH??null,insideV:whole.insideV??null,firstRowBottom:edge('firstRow','bottom',whole.insideH??null),lastRowTop:edge('lastRow','top',whole.insideH??null),firstColRight:edge('firstCol','right',whole.insideV??null),lastColLeft:edge('lastCol','left',whole.insideV??null)}};
  }
  function tableStyle(ctx,tbl){
    const id=textOf(dig(tbl,'a:tblPr','a:tableStyleId')).trim(),list=ctx.pkg.xml(ctx.pkg.relOfType(ctx.presPath||'ppt/presentation.xml','/tableStyles')||'ppt/tableStyles.xml'),styleId=id||list?.attrs.def||'';
    if(!styleId)return null;
    const custom=kids(list,'a:tblStyle').find(t=>t.attrs.styleId===styleId);if(custom)return customTableStyle(ctx,custom);
    const builtin=TABLE_STYLE_IDS[styleId.toUpperCase()];return builtin?builtinTableStyle(ctx,...builtin):null;
  }
  function convertFrame(entry,ctx,k,report,fresh){
    const n=entry.node,x=readXfrm(kid(n,'p:xfrm')),data=dig(n,'a:graphic','a:graphicData');
    if(!x){report.skipped++;return[]}
    const tbl=kid(data,'a:tbl');
    if(tbl)return convertTable(entry,ctx,k,report,fresh,x,tbl);
    if(data?.attrs.uri?.endsWith('/diagram'))return convertDiagram(entry,ctx,k,report,fresh,x,data);
    if(data?.attrs.uri?.endsWith('/chart'))return[chartPlaceholder(entry,ctx,k,report,fresh,x,data)];
    const pic=(function find(list){for(const c of expand(list)){if(c.name==='p:pic')return c;const inner=find(c.children);if(inner)return inner}return null})(data?.children||[]);
    if(pic)return[imageElement(fresh(),pxFrame(mapFrame(entry.chain,x),k),ctx,kid(pic,'p:blipFill'),report)];
    report.skipped++;return[];
  }

  // SmartArt: PowerPoint stores the laid-out shapes as a drawing cache next to the data model; those shapes import like any other.
  const DSP_NAMES={'dsp:sp':'p:sp','dsp:spPr':'p:spPr','dsp:style':'p:style','dsp:txBody':'p:txBody','dsp:nvSpPr':'p:nvSpPr','dsp:cNvPr':'p:cNvPr','dsp:cNvSpPr':'p:cNvSpPr','dsp:grpSp':'p:grpSp','dsp:grpSpPr':'p:grpSpPr','dsp:nvGrpSpPr':'p:nvGrpSpPr','dsp:cNvGrpSpPr':'p:cNvGrpSpPr','dsp:spTree':'p:spTree'};
  const fromDsp=n=>({...n,name:DSP_NAMES[n.name]||n.name,children:n.children.map(fromDsp)});
  function convertDiagram(entry,ctx,k,report,fresh,x,data){
    const ids=kid(data,'dgm:relIds'),dataPath=ctx.rels.get(ids?.attrs['r:dm'])?.target,model=dataPath&&ctx.pkg.xml(dataPath);
    const ext=model&&(function find(n){if(n.name==='dsp:dataModelExt')return n;for(const c of n.children){const r=find(c);if(r)return r}return null})(model);
    const drawingPath=ctx.rels.get(ext?.attrs.relId)?.target||[...ctx.rels.values()].find(r=>r.type.endsWith('/diagramDrawing'))?.target,drawing=drawingPath&&ctx.pkg.xml(drawingPath);
    const tree=kid(drawing,'dsp:spTree');
    if(!tree){
      const texts=model?kids(kid(model,'dgm:ptLst'),'dgm:pt').filter(p=>!p.attrs.type||p.attrs.type==='node').map(p=>textOf(kid(p,'dgm:t')).trim()).filter(Boolean):[];
      report.approximated++;return[{...element(fresh(),'basicShape',pxFrame(mapFrame(entry.chain,x),k)),shapeKind:'rect',fill:'#f8fafc',stroke:'#94a3b8',strokeWidth:1,dash:true,text:'SmartArt'+(texts.length?'：'+texts.join(' / '):''),fontSize:16,textColor:'#475569',bundle:true}];
    }
    const frame={x:x.x,y:x.y,w:x.w,h:x.h,rot:x.rot,flipH:x.flipH,flipV:x.flipV,chX:0,chY:0,chW:x.w,chH:x.h},partCtx={...ctx,rels:ctx.pkg.rels(drawingPath)},out=[],links=[];
    for(const child of collect(fromDsp(tree),report)){
      const sub={...child,chain:[...entry.chain,frame,...child.chain],ctx:partCtx};sub.frameEmu=entryFrame(sub,partCtx);
      for(const e of convertGeneric(sub,ctx,k,report,fresh,links)){e.bundle=true;out.push(e)}
    }
    return out;
  }
  const CHART_KINDS={barChart:'条形图/柱形图',bar3DChart:'三维柱形图',lineChart:'折线图',line3DChart:'三维折线图',pieChart:'饼图',pie3DChart:'三维饼图',doughnutChart:'圆环图',areaChart:'面积图',area3DChart:'三维面积图',scatterChart:'散点图',bubbleChart:'气泡图',radarChart:'雷达图',stockChart:'股价图',surfaceChart:'曲面图',ofPieChart:'复合饼图'};
  // Charts carry no picture fallback, so they become a dashed frame naming the chart.
  function chartPlaceholder(entry,ctx,k,report,fresh,x,data){
    const chart=ctx.pkg.xml(ctx.rels.get(kid(data,'c:chart')?.attrs['r:id'])?.target),plot=dig(chart,'c:chart','c:plotArea'),kind=plot?.children.map(c=>CHART_KINDS[c.name.replace(/^c:/,'')]).find(Boolean);
    const titleNode=dig(chart,'c:chart','c:title','c:tx','c:rich'),title=titleNode?kids(titleNode,'a:p').map(textOf).join(' ').trim():'';
    report.placeholders=(report.placeholders||0)+1;
    return{...element(fresh(),'basicShape',pxFrame(mapFrame(entry.chain,x),k)),shapeKind:'rect',fill:'#f8fafc',stroke:'#94a3b8',strokeWidth:1,dash:true,text:'图表'+(kind?'（'+kind+'）':'')+(title?'：'+title:'')+'\n未还原，请在 PowerPoint 中查看',fontSize:16,textColor:'#475569'};
  }
  // Tables become one rectangle per (merged) cell plus thin rectangles for the borders, all in one group.
  function convertTable(entry,ctx,k,report,fresh,x,tbl){
    const pr=kid(tbl,'a:tblPr'),flag=name=>on(pr?.attrs[name]),style=tableStyle(ctx,tbl),cols=kids(kid(tbl,'a:tblGrid'),'a:gridCol').map(c=>num(c.attrs.w)),rows=kids(tbl,'a:tr'),heights=rows.map(r=>num(r.attrs.h));
    if(!style&&textOf(dig(tbl,'a:tblPr','a:tableStyleId')).trim())report.approximated++;
    const nr=rows.length,nc=cols.length,colX=[0],rowY=[0];cols.forEach(w=>colX.push(colX[colX.length-1]+w));heights.forEach(h=>rowY.push(rowY[rowY.length-1]+h));
    const grid=rows.map(row=>{const cells=[];let c=0;for(const tc of kids(row,'a:tc')){cells[c]=tc;c+=Math.max(1,num(tc.attrs.gridSpan,1))}return cells});
    const owner=Array.from({length:nr},()=>Array(nc).fill(null));
    grid.forEach((cells,r)=>cells.forEach((tc,c)=>{if(!tc||on(tc.attrs.hMerge)||on(tc.attrs.vMerge))return;const span=Math.max(1,num(tc.attrs.gridSpan,1)),rowSpan=Math.max(1,num(tc.attrs.rowSpan,1));for(let i=r;i<Math.min(nr,r+rowSpan);i++)for(let j=c;j<Math.min(nc,c+span);j++)owner[i][j]={tc,r,c,span,rowSpan}}));
    const partsFor=(r,c)=>{const p=['whole'],b1=flag('firstRow')?r-1:r,b2=flag('firstCol')?c-1:c;
      if(flag('bandRow')&&b1>=0&&b1%2===0&&!(flag('lastRow')&&r===nr-1))p.push('band1');
      if(flag('bandCol')&&b2>=0&&b2%2===0&&!(flag('lastCol')&&c===nc-1))p.push('band1');
      if(flag('firstCol')&&c===0)p.push('firstCol');if(flag('lastCol')&&c===nc-1)p.push('lastCol');
      if(flag('firstRow')&&r===0)p.push('firstRow');if(flag('lastRow')&&r===nr-1)p.push('lastRow');return p};
    const frame=(x0,y0,w,h)=>pxFrame(mapFrame(entry.chain,{x:x.x+x0,y:x.y+y0,w,h,rot:0,flipH:false,flipV:false}),k),out=[];
    for(let r=0;r<nr;r++)for(let c=0;c<nc;c++){
      const o=owner[r][c];if(!o||o.r!==r||o.c!==c)continue;
      const tcPr=kid(o.tc,'a:tcPr'),parts=partsFor(r,c),explicit=readFill(tcPr,ctx);let color=null;
      if(explicit)color=explicit.kind==='solid'?explicit.color:null;
      else for(const p of parts){const f=style?.fills[p];if(!f)continue;color=f.alpha!=null&&color?{rgb:f.color.rgb.map((v,i)=>Math.round(v*f.alpha+color.rgb[i]*(1-f.alpha))),alpha:1}:f.alpha!=null?{rgb:f.color.rgb,alpha:f.alpha}:f.color}
      const textColor=parts.reduce((a,p)=>style?.text[p]||a,null),bold=parts.some(p=>style?.bold[p]);
      const e={...element(fresh(),'basicShape',frame(colX[c],rowY[r],colX[c+o.span]-colX[c],rowY[r+o.rowSpan]-rowY[r])),shapeKind:'rect'};
      const t=readText(kid(o.tc,'a:txBody'),ctx,null,{...textSources(ctx),textColor,bold});applyText(e,t,k);
      // translucent band fills keep their alpha on the fill so the cell text stays opaque
      Object.assign(e,{fill:color?css(color):'transparent',stroke:'transparent',strokeWidth:0,opacity:1});
      e.padding=num(tcPr?.attrs.marL,91440)/EMU*k;e.vAlign={t:'top',ctr:'center',b:'bottom'}[tcPr?.attrs.anchor||'t']||'top';
      out.push(e);
    }
    // borders: explicit cell lines win over the style's edge for that position
    const cellLine=(r,c,tag)=>{const o=owner[r]?.[c];const ln=o&&kid(kid(o.tc,'a:tcPr'),tag);if(!ln)return undefined;const l=readLine(ln,ctx);return l.color&&l.width>0?{color:l.color,width:l.width}:null};
    const styleEdge=name=>style?.edges[name]||null;
    const hEdge=(k2,c)=>{if(k2>0&&k2<nr&&owner[k2-1][c]&&owner[k2-1][c]===owner[k2][c])return null;const own=cellLine(k2,c,'a:lnT')??cellLine(k2-1,c,'a:lnB');if(own!==undefined)return own;return styleEdge(k2===0?'top':k2===nr?'bottom':k2===1&&flag('firstRow')?'firstRowBottom':k2===nr-1&&flag('lastRow')?'lastRowTop':'insideH')};
    const vEdge=(k2,r)=>{if(k2>0&&k2<nc&&owner[r][k2-1]&&owner[r][k2-1]===owner[r][k2])return null;const own=cellLine(r,k2,'a:lnL')??cellLine(r,k2-1,'a:lnR');if(own!==undefined)return own;return styleEdge(k2===0?'left':k2===nc?'right':k2===1&&flag('firstCol')?'firstColRight':k2===nc-1&&flag('lastCol')?'lastColLeft':'insideV')};
    const same=(a,b)=>a&&b&&a.width===b.width&&hexOf(a.color)===hexOf(b.color)&&a.color.alpha===b.color.alpha;
    const line=(fx0,fy0,w,h,l)=>({...element(fresh(),'basicShape',frame(fx0,fy0,w,h)),shapeKind:'rect',fill:css(l.color),text:''});
    for(let k2=0;k2<=nr;k2++)for(let c=0;c<nc;){const l=hEdge(k2,c);let end=c+1;if(l)while(end<nc&&same(hEdge(k2,end),l))end++;if(l){const w=l.width*EMU;out.push(line(colX[c]-(c===0?w/2:0),rowY[k2]-w/2,colX[end]-colX[c]+(c===0?w/2:0)+(end===nc?w/2:0),w,l))}c=end}
    for(let k2=0;k2<=nc;k2++)for(let r=0;r<nr;){const l=vEdge(k2,r);let end=r+1;if(l)while(end<nr&&same(vEdge(k2,end),l))end++;if(l){const w=l.width*EMU;out.push(line(colX[k2]-w/2,rowY[r],w,rowY[end]-rowY[r],l))}r=end}
    out.forEach(e=>{e.bundle=true});
    return out;
  }

  // ---- Restoring FlowSketch elements from their tags, keeping edits made in PowerPoint ----
  function restore(entry,meta,ctx,k,report){
    const e=JSON.parse(JSON.stringify(meta.element)),then=meta.frame,now=entry.frameEmu,n=entry.node;
    const moved=!!(then&&now&&(Math.abs(now.x-then.x)>EPS||Math.abs(now.y-then.y)>EPS||Math.abs(now.w-then.w)>EPS||Math.abs(now.h-then.h)>EPS||Math.abs(normAngle(now.rot-(then.rot||0)/60000))>.05));
    if(e.type==='connector'||e.type==='tokenGrid'){
      if(moved){
        const dx=(now.x+now.w/2-then.x-then.w/2)/EMU*k,dy=(now.y+now.h/2-then.y-then.h/2)/EMU*k;
        if(e.type==='tokenGrid'){e.x=(Number(e.x)||0)+dx;e.y=(Number(e.y)||0)+dy}
        else{
          if(!e.fromId){e.fromX=(Number(e.fromX)||0)+dx;e.fromY=(Number(e.fromY)||0)+dy}
          if(!e.toId){e.toX=(Number(e.toX)||0)+dx;e.toY=(Number(e.toY)||0)+dy}
          if(Array.isArray(e.routePoints))e.routePoints=e.routePoints.map(p=>({x:(Number(p.x)||0)+dx,y:(Number(p.y)||0)+dy}));
        }
      }
      if(e.type==='connector'){const v=readVisual(n,ctx),c=v.fill.kind==='solid'?v.fill.color:v.line.color;if(c&&!sameColor(c,e.stroke))e.stroke=hexOf(c)}
    }else{
      if(moved){const f=pxFrame(now,k);Object.assign(e,{x:f.x,y:f.y,w:f.w,h:f.h});if(Math.abs(normAngle(now.rot-(Number(e.rotation)||0)))>.05)e.rotation=now.rot}
      if(e.type==='formula'){
        const math=n.name==='p:sp'?readText(kid(n,'p:txBody'),ctx,n)?.math[0]:null,m=math&&ommlToLatex(math);
        if(m&&m.latex!==meta.omml){e.latex=m.latex;if(m.fontSize)e.fontSize=m.fontSize*k;if(m.color)e.textColor=m.color}
      }else if(e.type==='image'){
        const fill=kid(n,'p:blipFill'),image=fill&&blipImage(ctx,kid(fill,'a:blip'));
        if(image&&image.bytes&&meta.media&&hashBytes(image.bytes)!==meta.media){Object.assign(e,{src:image.src,crop:cropOf(fill),transparentColor:null});delete e.imageWidth;delete e.imageHeight}
        if(then&&now&&!!now.flipH!==!!then.flipH)e.flipX=!e.flipX;if(then&&now&&!!now.flipV!==!!then.flipV)e.flipY=!e.flipY;
      }else if(n.name==='p:sp')reconcileShape(e,n,ctx,k);
    }
    if(on(dig(nvOf(n),'p:cNvPr')?.attrs.hidden))e.visible=false;
    return e;
  }
  function reconcileShape(e,n,ctx,k){
    const v=readVisual(n,ctx),t=readText(kid(n,'p:txBody'),ctx,n),prst=dig(n,'p:spPr','a:prstGeom')?.attrs.prst,opacity=e.opacity??1;
    const text=t?t.text:'';if(text!==String(e.text??'').replace(/\n+$/,''))e.text=text;
    if(t&&t.hasRun&&text){
      if(Math.abs(t.fontSize/ctx.pxPerPt*100-Math.round((Number(e.fontSize)||18)*75))>.5)e.fontSize=t.fontSize*k;
      if(t.bold!==((Number(e.fontWeight)||400)>=600))e.fontWeight=t.bold?700:400;
      if(t.italic!==!!e.italic)e.italic=t.italic;
      if(t.underline!==!!e.underline)e.underline=t.underline;
      if(t.lineHeightExplicit&&Math.abs(t.lineHeight-(Number(e.lineHeight)||1.25))>.02)e.lineHeight=t.lineHeight;
      if(t.color&&!sameColor(t.color,e.textColor||'#172554'))e.textColor=css(t.color);
      if(t.align!==(['left','center','right'].includes(e.align)?e.align:'center'))e.align=t.align;
      if(t.vAlign!==(['top','center','bottom'].includes(e.vAlign)?e.vAlign:'center'))e.vAlign=t.vAlign;
    }
    if(e.type==='basicShape'&&prst&&prst!==exportedPreset(e)){
      const kind=PRESET_KIND[prst]||APPROX_KIND[prst];if(kind){e.shapeKind=kind;if(prst==='roundRect'&&!(Number(e.radius)>0))e.radius=.16667*Math.min(e.w,e.h)}
    }
    if(e.type!=='text'){
      if(v.fill.gradient){e.colorMode='gradient';e.gradientColors={...v.fill.gradient};e.fill=css(v.fill.color,opacity)}
      else if(v.fill.kind==='solid'){if(e.colorMode==='gradient'||!sameColor(v.fill.color,e.fill,opacity)){e.colorMode='solid';e.fill=css(v.fill.color,opacity)}}
      else if(v.fill.kind==='none'&&(e.colorMode==='gradient'||parseCss(e.fill)?.alpha>0)){e.colorMode='solid';e.fill='transparent'}
    }
    const line=v.line.color&&v.line.width>0?v.line:null,had=(Number(e.strokeWidth)||0)>0&&parseCss(e.stroke)?.alpha>0;
    if(!line){if(had)e.strokeWidth=0}
    else{
      if(!had||Math.abs(line.width-Math.max(.25,Number(e.strokeWidth)||0))>.02)e.strokeWidth=line.width*k;
      if(!sameColor(line.color,e.stroke,opacity))e.stroke=css(line.color,opacity);
      if(line.dash!==!!e.dash)e.dash=line.dash;
    }
    if(v.shadow!==!!e.shadow)e.shadow=v.shadow;
  }

  // ---- Public API ----
  function entryFrame(entry,ctx){
    const n=entry.node,x=n.name==='p:graphicFrame'?readXfrm(kid(n,'p:xfrm')):readXfrm(dig(n,'p:spPr','a:xfrm'));
    const ph=dig(nvOf(n),'p:nvPr','p:ph');entry.ph=ph;entry.inherited=ph?placeholderChain(ctx,ph):[];const base=x||first(entry.inherited,i=>readXfrm(dig(i,'p:spPr','a:xfrm')));
    return base?mapFrame(entry.chain,base):null;
  }
  function inspect(bytes){
    const pkg=openPackage(bytes),presPath=pkg.relOfType('','/officeDocument')||'ppt/presentation.xml',pres=pkg.xml(presPath);
    if(!pres||pres.name!=='p:presentation')throw Error('不是有效的 PPTX 文件');
    const size=kid(pres,'p:sldSz'),rels=pkg.rels(presPath),slides=kids(kid(pres,'p:sldIdLst'),'p:sldId').map(s=>rels.get(s.attrs['r:id'])?.target).filter(path=>path&&pkg.xml(path));
    const app=pkg.xml(pkg.relOfType('','/extended-properties')||'docProps/app.xml'),deck={pkg,pres,presPath,cx:num(size?.attrs.cx,12192000),cy:num(size?.attrs.cy,6858000),slides,legacyFlowSketch:textOf(kid(app,'Application')).trim()==='FlowSketch'};
    deck.info=slides.map((path,index)=>{
      const ctx=slideContext(pkg,path,pres),meta=readTags(ctx,dig(ctx.slide,'p:cSld','p:custDataLst')).find(m=>m.role==='slide'),entries=collect(dig(ctx.slide,'p:cSld','p:spTree'),{skipped:0});
      let title='',heading='',count=0,deforming=0;
      for(const entry of entries){
        const nv=nvOf(entry.node),tag=readTags(ctx,dig(nv,'p:nvPr','p:custDataLst'))[0];if(!tag||tag.role==='element')count++;
        const geom=dig(entry.node,'p:spPr','a:prstGeom');if(!meta&&entry.node.name==='p:sp'&&geom&&deforms(geom.attrs.prst,geom))deforming++;
        const type=dig(nv,'p:nvPr','p:ph')?.attrs.type,body=readText(kid(entry.node,'p:txBody'),ctx,entry.node),text=body&&!body.math.length?body.text.trim().split('\n')[0].slice(0,80):'';
        if(!text)continue;if(!title)title=text;if(!heading&&(type==='title'||type==='ctrTitle'))heading=text;
      }
      const template=meta||deck.legacyFlowSketch?{graphics:0,background:false,theme:false}:templateInfo(ctx);
      return{index,hidden:ctx.slide.attrs.show==='0',title:heading||title,count,flowsketch:!!meta,name:meta?.project?.name||null,template:{...template,used:template.graphics>0||template.background||template.theme},shapes:{deforming}};
    });
    return deck;
  }
  function bindLinks(links,byShape){
    for(const link of links)for(const [key,side] of [['from','fromSide'],['to','toSide']]){
      const target=link[key]!=null?byShape.get(link[key]):null;if(!target||target.type==='connector')continue;
      const p={x:link.element[key+'X'],y:link.element[key+'Y']};link.element[key+'Id']=target.id;link.element[side]=nearestSide(target,p);
    }
  }
  function importSlide(deck,index,options={}){
    const pkg=deck.pkg,ctx=slideContext(pkg,deck.slides[index],deck.pres),report={approximated:0,skipped:0};ctx.slideNumber=index+1;ctx.presPath=deck.presPath;ctx.exactShapes=!!options.exactShapes;
    const slideMeta=readTags(ctx,dig(ctx.slide,'p:cSld','p:custDataLst')).find(m=>m.role==='slide')||null,canvasMeta=slideMeta?.project?.canvas||null;
    // FlowSketch exports made before element tags existed wrote one point per canvas pixel.
    if(!slideMeta&&deck.legacyFlowSketch)ctx.pxPerPt=1;
    let width=deck.cx/EMU,height=deck.cy/EMU,k=1;
    if(Math.max(width,height)>6000)k=6000/Math.max(width,height);else if(Math.min(width,height)<200)k=Math.min(200/Math.min(width,height),6000/Math.max(width,height));
    width*=k;height*=k;
    const entries=collect(dig(ctx.slide,'p:cSld','p:spTree'),report),reserved=new Set();
    for(const entry of entries){const nv=nvOf(entry.node);entry.meta=readTags(ctx,dig(nv,'p:nvPr','p:custDataLst'))[0]||null;entry.frameEmu=entryFrame(entry,ctx);if(entry.meta?.role==='element'&&typeof entry.meta.element?.id==='string')reserved.add(entry.meta.element.id)}
    for(const h of slideMeta?.hidden||[])if(typeof h?.element?.id==='string')reserved.add(h.element.id);
    let counter=0;const used=new Set(),fresh=()=>{let id;do id='pptx-'+(++counter).toString(36);while(reserved.has(id)||used.has(id));used.add(id);return id};
    const elements=[],byShape=new Map(),groupKeys=new Map(),links=[];
    for(const entry of entries){
      const meta=entry.meta;let made;
      if(meta?.role==='part')continue;
      if(meta?.role==='element'&&meta.element&&typeof meta.element==='object'&&!Array.isArray(meta.element)){
        const e=restore(entry,meta,ctx,k,report);if(typeof e.id!=='string'||used.has(e.id))e.id=fresh();else used.add(e.id);made=[e];
      }else made=convertGeneric(entry,ctx,k,report,fresh,links);
      const shapeId=dig(nvOf(entry.node),'p:cNvPr')?.attrs.id;if(shapeId!=null&&made[0])byShape.set(shapeId,made[0]);
      const hidden=on(dig(nvOf(entry.node),'p:cNvPr')?.attrs.hidden);
      for(const e of made){if(hidden)e.visible=false;elements.push(e);const table=e.bundle;delete e.bundle;if((entry.groupKey||table)&&e.type!=='connector')groupKeys.set(e,entry.groupKey||'table-'+entries.indexOf(entry))}
    }
    bindLinks(links,byShape);
    for(const h of slideMeta?.hidden||[]){
      if(!h?.element||typeof h.element!=='object'||elements.some(e=>e.id===h.element.id))continue;
      const at=h.after?elements.findIndex(e=>e.id===h.after)+1:0;elements.splice(Math.max(0,at),0,JSON.parse(JSON.stringify(h.element)));
    }
    const bg=background(ctx),full={x:0,y:0,w:width,h:height,rot:0},base=[],templateIds=[];
    if(bg?.kind==='image'){if(kid(bg.node,'a:tile')||dig(bg.node,'a:blip','a:duotone'))report.approximated++;base.push({...imageElement(fresh(),full,{...ctx,rels:bg.rels},bg.node,report),fit:'cover',locked:true})}
    if(bg?.gradient)base.push({...element(fresh(),'basicShape',full),shapeKind:'rect',fill:css(bg.color),colorMode:'gradient',gradientColors:{...bg.gradient},locked:true});
    if(!slideMeta&&options.masterGraphics!==false){
      const templateLinks=[],templateShapes=new Map();
      for(const entry of templateEntries(ctx)){
        entry.frameEmu=entryFrame(entry,entry.ctx);
        const made=convertGeneric(entry,ctx,k,report,fresh,templateLinks),shapeId=dig(nvOf(entry.node),'p:cNvPr')?.attrs.id;if(shapeId!=null&&made[0])templateShapes.set(shapeId,made[0]);
        for(const e of made){e.locked=true;base.push(e);if(e.type!=='connector')templateIds.push(e.id)}
      }
      bindLinks(templateLinks,templateShapes);
    }
    elements.unshift(...base);
    const ids=new Set(elements.map(e=>e.id)),groups=[],grouped=new Set();
    elements.forEach(e=>{e.groupId=null});
    if(templateIds.length){const id=fresh();groups.push({id,name:'母版',memberIds:templateIds,autoStack:false,stackX:12,stackY:12});templateIds.forEach(m=>{grouped.add(m);elements.find(e=>e.id===m).groupId=id})}
    for(const g of Array.isArray(slideMeta?.project?.groups)?slideMeta.project.groups:[]){
      const members=(Array.isArray(g?.memberIds)?g.memberIds:[]).filter(id=>ids.has(id)&&!grouped.has(id)&&elements.find(e=>e.id===id).type!=='connector');
      if(!members.length||typeof g.id!=='string'||ids.has(g.id)||groups.some(x=>x.id===g.id))continue;
      groups.push({...g,memberIds:members});members.forEach(id=>{grouped.add(id);elements.find(e=>e.id===id).groupId=g.id});
    }
    const buckets=new Map();for(const [e,key] of groupKeys)if(!grouped.has(e.id)){if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(e)}
    let groupNo=0;
    for(const members of buckets.values()){if(members.length<2)continue;const id=fresh();groups.push({id,name:'组合 '+(++groupNo),memberIds:members.map(e=>e.id),autoStack:false,stackX:12,stackY:12});members.forEach(e=>{e.groupId=id})}
    const canvas={width:1400,height:900,bg:'#ffffff',grid:false,gridSize:20,snap:true,theme:0,...(canvasMeta&&typeof canvasMeta==='object'?canvasMeta:{})};
    if(!canvasMeta||Math.abs(canvasMeta.width-width)>1||Math.abs(canvasMeta.height-height)>1){canvas.width=Math.round(width);canvas.height=Math.round(height)}
    if(bg?.kind==='solid'&&(!canvasMeta||!sameColor(bg.color,canvasMeta.bg)))canvas.bg=css(bg.color);
    const page=deck.slides.length>1?` - 第 ${index+1} 页`:'',name=slideMeta?.project?.name||((options.name||'导入的演示文稿')+page);
    return{name,report,project:{version:13,name,canvas,elements,groups}};
  }
  const importSlides=(deck,indices,options)=>indices.map(index=>importSlide(deck,index,options));
  const api={parseXml,ommlToLatex,hashBytes,inspect,importSlide,importSlides,TAG_NAME};
  if(typeof module==='object'&&module.exports)module.exports=api;
  global.FlowSketchPptxImport=api;
})(typeof window==='undefined'?globalThis:window);

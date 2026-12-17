'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),zlib=require('node:zlib'),util=require('node:util');
const fflate=require('../assets/vendor/fflate.min.js'),katex=require('../assets/vendor/katex.min.js'),paint=require('../assets/js/connector-paint.js'),mathExport=require('../assets/js/pptx-math.js');
globalThis.fflate=fflate;globalThis.katex=katex;
const importer=require('../assets/js/pptx-import.js'),fixtures=require('./fixtures/pptx-projects.cjs');
require('../assets/js/pptx-shapes.js');
require('../assets/js/image-editor.js');const images=globalThis.FlowSketchImages;
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const exporterContext={window:{fflate},Uint8Array};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/vendor/flowsketch-pptx.js'),'utf8'),exporterContext);
globalThis.FlowSketchPptx=exporterContext.window.FlowSketchPptx;

function png(r,g,b){
  const crc=buf=>{let value=~0;for(const byte of buf){let c=(value^byte)&255;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;value=(value>>>8)^c}return(~value)>>>0};
  const chunk=(type,data)=>{const length=Buffer.alloc(4),sum=Buffer.alloc(4),body=Buffer.concat([Buffer.from(type),data]);length.writeUInt32BE(data.length);sum.writeUInt32BE(crc(body));return Buffer.concat([length,body,sum])};
  const header=Buffer.alloc(13);header.writeUInt32BE(8,0);header.writeUInt32BE(8,4);header[8]=8;header[9]=2;
  const raw=Buffer.alloc(8*25);for(let y=0;y<8;y++)for(let x=0;x<8;x++)raw.set([r,g,b],y*25+1+x*3);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
function mathNode(latex,displayMode=true){
  const adapt=n=>({localName:n.name.slice(n.name.lastIndexOf(':')+1),children:n.children.map(adapt),getAttribute:name=>n.attrs[name]??null,get textContent(){return n.children.length?this.children.map(c=>c.textContent).join(''):n.text}});
  const markup=katex.renderToString(latex,{output:'mathml',displayMode,throwOnError:true,trust:false,strict:'ignore'});
  return adapt(importer.parseXml(markup.slice(markup.indexOf('<math'),markup.lastIndexOf('</math>')+7)));
}
// Runs the real scene builder and exporter, exactly like the export button.
async function exportProject(project,groupMode='preserve-groups'){
  project=JSON.parse(JSON.stringify(project));
  const nodes=project.elements.filter(e=>e.type==='formula').map(e=>({dataset:{id:e.id},querySelector:()=>mathNode(e.latex,e.displayMode!==false)})),raster='data:image/png;base64,'+png(80,120,220).toString('base64');
  const context={project,normalizedFromVersion:12,Uint8Array,canvas:{querySelectorAll:()=>nodes},clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),el:id=>project.elements.find(e=>e.id===id),
    window:{fflate,FlowSketchConnectorPaint:paint,FlowSketchPptxMath:mathExport,FlowSketchPptxImport:importer,FlowSketchImages:{...images,ensureSourceSize:async e=>{if(!e.imageWidth){e.imageWidth=240;e.imageHeight=120}},rasterize:async()=>raster}},
    dataUrlBytes:url=>{const [head,data]=String(url).split(',');return{mime:head.match(/^data:([^;,]+)/)[1],bytes:new Uint8Array(Buffer.from(data,'base64'))}},
    pngBlobOfElement:async()=>({arrayBuffer:async()=>new Uint8Array(png(255,255,255)).buffer})};
  const pick=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b));
  vm.runInNewContext(pick('  function tokenMetrics(','  function tokenMarkup(')+pick('  function points(','  function arrowMarkerSpec(')+pick('  function pptxFormulaItem(','  async function exportPPTX('),context);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/vendor/flowsketch-pptx.js'),'utf8'),context);
  const scene=await context.pptxScene();scene.groupMode=groupMode;
  return context.window.FlowSketchPptx.generate(scene);
}
const importBytes=(bytes,index=0,name='Deck')=>importer.importSlide(importer.inspect(bytes),index,{name});
const strip=element=>{const copy=JSON.parse(JSON.stringify(element));delete copy.groupId;return copy};
function edit(bytes,change){const files=fflate.unzipSync(bytes);change(files,{read:name=>fflate.strFromU8(files[name]),write:(name,text)=>{files[name]=fflate.strToU8(text)}});return fflate.zipSync(files)}
// Locates the shape that carries an element's primary tag so tests can edit it like PowerPoint would.
function primaryRange(io,id){
  const rels=io.read('ppt/slides/_rels/slide1.xml.rels'),slide=io.read('ppt/slides/slide1.xml');
  for(const [,rid,target] of rels.matchAll(/Id="(rId\d+)" Type="[^"]+\/tags" Target="\.\.\/tags\/([^"]+)"/g)){
    const tag=importer.parseXml(io.read('ppt/tags/'+target)),value=JSON.parse(tag.children[0].attrs.val);
    if(value.role==='element'&&value.id===id){const at=slide.indexOf(`r:id="${rid}"`),start=slide.lastIndexOf('<p:sp>',at)>slide.lastIndexOf('<p:pic>',at)?slide.lastIndexOf('<p:sp>',at):slide.lastIndexOf('<p:pic>',at),close=slide.slice(start,start+6)==='<p:sp>'?'</p:sp>':'</p:pic>';return{slide,start,end:slide.indexOf(close,at)+close.length}}
  }
  throw Error('no primary shape for '+id);
}
const formulaProject={version:12,name:'公式',canvas:{width:1200,height:700,bg:'#ffffff',grid:false,gridSize:20,snap:true,theme:0},groups:[],elements:[
  {id:'f1',type:'formula',x:60,y:60,w:420,h:120,rotation:0,opacity:1,visible:true,locked:false,latex:String.raw`\frac{x_i^2+\sqrt[3]{y}}{\sqrt{z}}`,displayMode:true,fontSize:32,textColor:'#0b2d5c',fill:'transparent',stroke:'transparent',strokeWidth:0,shadow:false},
  {id:'f2',type:'formula',x:560,y:60,w:520,h:120,rotation:0,opacity:1,visible:true,locked:false,latex:String.raw`\sum_{i=1}^n x_i+\int_0^1 x\,dx`,displayMode:true,fontSize:32,textColor:'#172554',fill:'transparent',stroke:'transparent',strokeWidth:0,shadow:false},
  {id:'f3',type:'formula',x:60,y:260,w:420,h:160,rotation:0,opacity:1,visible:true,locked:false,latex:String.raw`f(x)=\begin{cases}x&x\ge0\\-x&x<0\end{cases}`,displayMode:true,fontSize:32,textColor:'#172554',fill:'transparent',stroke:'transparent',strokeWidth:0,shadow:false},
  {id:'f4',type:'formula',x:560,y:260,w:520,h:120,rotation:0,opacity:1,visible:true,locked:false,latex:String.raw`\mathrm{softmax}\left(\frac{QK^\top}{\sqrt{d_k}}\right)V`,displayMode:false,fontSize:28,textColor:'#172554',fill:'transparent',stroke:'transparent',strokeWidth:0,shadow:false},
  {id:'t1',type:'text',x:60,y:500,w:600,h:60,rotation:0,opacity:1,visible:true,locked:false,text:'在 PowerPoint 中修改我',fontSize:24,fontWeight:700,fontFamily:'HarmonyOS Sans SC',italic:false,textColor:'#0b2d5c',fill:'transparent',stroke:'transparent',strokeWidth:0,radius:0,align:'left',vAlign:'center',textOffsetX:0,textOffsetY:0,padding:0,dash:false,shadow:false},
  {id:'hidden1',type:'text',x:700,y:500,w:300,h:60,visible:false,text:'隐藏元素'}
]};

test('FlowSketch exports round-trip losslessly, including hidden elements, groups, canvas and layer order',async()=>{
  for(const project of [fixtures.shapes,fixtures.connectors,fixtures.media,formulaProject]){
    const result=importBytes(await exportProject(project));
    assert.deepEqual(result.report,{approximated:0,skipped:0},project.name);
    assert.equal(result.name,project.name);assert.deepEqual(result.project.canvas,project.canvas);
    assert.deepEqual(result.project.elements.map(e=>e.id),project.elements.map(e=>e.id),project.name);
    for(const element of project.elements)assert.deepEqual(strip(result.project.elements.find(e=>e.id===element.id)),strip(element),`${project.name} / ${element.id}`);
    assert.deepEqual(result.project.groups,project.groups||[]);
    for(const group of project.groups||[])for(const id of group.memberIds)assert.equal(result.project.elements.find(e=>e.id===id).groupId,group.id);
  }
});

test('every exported shape owns a separate tag part so PowerPoint opens the deck without repair',async()=>{
  const files=fflate.unzipSync(await exportProject(fixtures.connectors)),slide=fflate.strFromU8(files['ppt/slides/slide1.xml']),rels=fflate.strFromU8(files['ppt/slides/_rels/slide1.xml.rels']),types=fflate.strFromU8(files['[Content_Types].xml']);
  const used=[...slide.matchAll(/<p:tags r:id="(rId\d+)"\/>/g)].map(m=>m[1]);
  assert.ok(used.length>fixtures.connectors.elements.length,'connector arrows are tagged as parts');
  assert.equal(new Set(used).size,used.length,'no tag relationship is shared between shapes');
  const roles={element:0,part:0,slide:0};
  for(const rid of used){
    const target=rels.match(new RegExp(`Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/tags" Target="\\.\\./tags/(tag\\d+\\.xml)"`))[1];
    assert.ok(files['ppt/tags/'+target]);assert.match(types,new RegExp(`PartName="/ppt/tags/${target}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tags\\+xml"`));
    const value=JSON.parse(importer.parseXml(fflate.strFromU8(files['ppt/tags/'+target])).children[0].attrs.val);roles[value.role]++;
    if(value.role==='element'){assert.equal(value.element.id,value.id);assert.ok(value.frame&&Number.isInteger(value.frame.x))}
  }
  assert.equal(roles.element+roles.slide,fixtures.connectors.elements.length+1);assert.equal(roles.slide,1);
  assert.match(slide,/<\/p:spTree><p:custDataLst><p:tags r:id="rId\d+"\/><\/p:custDataLst><\/p:cSld>/);
});

test('Office Math converts back to LaTeX that re-exports to the same OMML',()=>{
  const sample=require('../examples/native-math.json');
  const corpus=[...sample.elements.filter(e=>e.type==='formula').map(e=>e.latex),String.raw`\frac{x_i^2+\sqrt[3]{y}}{\sqrt{z}}`,String.raw`\sum_{i=1}^n x_i+\int_0^1 x\,dx`,String.raw`\begin{pmatrix}a&b\\c&d\end{pmatrix}`,String.raw`\begin{cases}x&x>0\\-x&x<0\end{cases}`,String.raw`\binom{n}{k}`,
    String.raw`\hat{x}+\vec{v}+\overline{AB}+\lim_{x\to0}x`,String.raw`\alpha+\beta\Gamma\infty\le\ge\ne\cdot\times`,String.raw`\mathbb{R}^n\mathcal{L}\mathbf{x}\boldsymbol{\theta}\mathrm{d}x`,String.raw`\sin x+\cos^2\theta+\log_2 n+\max_{i} a_i`,String.raw`\left[\frac{a}{b}\right]\left\{x\right\}\left|y\right|\langle u,v\rangle`,
    String.raw`\text{if } x\in A`,String.raw`\prod_{k=1}^{N}\left(1-\frac{1}{k^2}\right)`,String.raw`\textcolor{red}{a}+b`,String.raw`\iint_D f\,dA`,String.raw`a\quad b\qquad c\;d\:e`,String.raw`x'+y''`,String.raw`\underline{x}+\tilde{y}+\dot{z}+\ddot{w}`,String.raw`\begin{matrix}1&2&3\\4&5&6\end{matrix}`,
    String.raw`P(A\mid B)=\frac{P(B\mid A)P(A)}{P(B)}`,String.raw`\{1,2\}\cup\emptyset`,String.raw`100\%`,String.raw`\sum\nolimits_{i} x`,String.raw`\mathrm{softmax}\left(\frac{QK^\top}{\sqrt{d_k}}\right)V`];
  let checked=0;
  for(const latex of corpus)for(const display of [true,false]){
    const omml=mathExport.toOmml(mathNode(latex,display),{fontSize:32,textColor:'#172554'});if(!omml)continue;
    const back=importer.ommlToLatex(omml);assert.ok(back,latex);
    assert.equal(mathExport.toOmml(mathNode(back.latex,display),{fontSize:back.fontSize,textColor:back.color}),omml,`${latex} -> ${back.latex}`);checked++;
  }
  assert.ok(checked>=60);
  assert.equal(importer.ommlToLatex('<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>𝑥</m:t></m:r><m:r><m:t>+</m:t></m:r><m:r><m:t>𝐁ℝ</m:t></m:r></m:oMath>').latex,String.raw`x+\mathbf{B}\mathbb{R}`);
});

test('PowerPoint-authored Office Math structures become editable LaTeX',()=>{
  const m=body=>`<a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:oMathPara><m:oMath>${body}</m:oMath></m:oMathPara></a14:m>`,r=(t,sty)=>`<m:r>${sty?`<m:rPr><m:sty m:val="${sty}"/></m:rPr>`:''}<m:t>${t}</m:t></m:r>`;
  const cases=[
    [`<m:func><m:fName>${r('sin','p')}</m:fName><m:e>${r('𝜃')}</m:e></m:func>`,String.raw`\sin\theta`],
    [`<m:eqArr><m:e>${r('𝑎')}${r('&amp;=')}${r('1')}</m:e><m:e>${r('𝑏')}${r('&amp;=')}${r('2')}</m:e></m:eqArr>`,String.raw`\begin{aligned}a&=1 \\ b&=2\end{aligned}`],
    [`<m:limLow><m:e><m:groupChr><m:e>${r('𝑥+𝑦')}</m:e></m:groupChr></m:e><m:lim>${r('𝑛')}</m:lim></m:limLow>`,String.raw`\underbrace{x+y}_{n}`],
    [`<m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${r('𝑘')}</m:sub><m:sup/><m:e>${r('𝑎')}</m:e></m:nary>`,String.raw`\sum_{k}a`],
    [`<m:sPre><m:sub>${r('1')}</m:sub><m:sup>${r('2')}</m:sup><m:e>${r('𝑋')}</m:e></m:sPre>`,String.raw`{}_{1}^{2}X`],
    [`<m:borderBox><m:e>${r('𝐸')}${r('=')}${r('𝑚')}</m:e></m:borderBox>`,String.raw`\boxed{E=m}`],
    [`<m:r><m:rPr><m:nor/></m:rPr><m:t>if x</m:t></m:r>`,String.raw`\text{if x}`]
  ];
  for(const [body,latex] of cases){const result=importer.ommlToLatex(m(body));assert.ok(result,latex);assert.equal(result.latex,latex);assert.equal(result.displayMode,true)}
  assert.equal(importer.ommlToLatex(m('<m:unknownThing/>')),null);
});

test('a FlowSketch deck saved by PowerPoint keeps tags, rewritten math letters and the edits made there',()=>{
  const bytes=fs.readFileSync(path.join(__dirname,'fixtures/powerpoint-saved-formulas.pptx')),deck=importer.inspect(bytes),result=importer.importSlide(deck,0,{name:'x'});
  assert.deepEqual(deck.info,[{index:0,hidden:false,title:'PowerPoint 里改过的文字',count:5,flowsketch:true,name:'公式',template:{graphics:0,background:false,theme:false,used:false},shapes:{deforming:0}}],'FlowSketch decks never ask about templates');
  assert.match(fflate.strFromU8(fflate.unzipSync(bytes)['ppt/slides/slide1.xml']),/𝑥/,'PowerPoint stored math italic letters');
  const byId=Object.fromEntries(result.project.elements.map(e=>[e.id,e]));
  for(const id of ['f2','f3','f4','hidden1'])assert.deepEqual(strip(byId[id]),formulaProject.elements.find(e=>e.id===id),id);
  assert.deepEqual(strip(byId.f1),{...formulaProject.elements[0],y:100},'moved 30 pt down in PowerPoint');
  assert.equal(byId.t1.text,'PowerPoint 里改过的文字');assert.equal(byId.t1.fontSize,24,'font size survives a PowerPoint save');assert.ok(Math.abs(byId.t1.x-(60+100*4/3))<.01);
  assert.equal(byId.f4.displayMode,false,'inline formulas stay inline although PPTX stores display math');
});

test('edits made in PowerPoint win over the stored element: geometry, text, colours, formulas and pictures',async()=>{
  const shapes=await exportProject(fixtures.shapes);
  const edited=edit(shapes,(files,io)=>{
    let {slide,start,end}=primaryRange(io,'shape-ellipse'),shape=slide.slice(start,end)
      .replace(/<a:off x="(\d+)" y="(\d+)"\/>/,(m,x,y)=>`<a:off x="${+x+95250}" y="${y}"/>`).replace('<a:srgbClr val="DBEAFE">','<a:srgbClr val="FF0000">').replace('<a:t>Aa 中</a:t>','<a:t>改过</a:t>').replace('prst="ellipse"','prst="hexagon"');
    io.write('ppt/slides/slide1.xml',slide.slice(0,start)+shape+slide.slice(end));
  });
  const original=fixtures.shapes.elements.find(e=>e.id==='shape-ellipse'),changed=importBytes(edited).project.elements.find(e=>e.id==='shape-ellipse');
  assert.deepEqual(strip(changed),{...original,x:original.x+10,fill:'#ff0000',text:'改过',shapeKind:'hexagon'});

  const formulas=edit(await exportProject(formulaProject),(files,io)=>{let {slide,start,end}=primaryRange(io,'f1');io.write('ppt/slides/slide1.xml',slide.slice(0,start)+slide.slice(start,end).replace('>y</m:t>','>w</m:t>')+slide.slice(end))});
  const formula=importBytes(formulas).project.elements.find(e=>e.id==='f1');
  assert.equal(formula.latex,String.raw`\frac{x_{i}^{2}+\sqrt[3]{w}}{\sqrt{z}}`);assert.equal(formula.displayMode,true);assert.equal(formula.fontSize,32);

  const media=await exportProject(fixtures.media);
  const replaced=edit(media,(files,io)=>{const {slide,start}=primaryRange(io,'image-6'),rid=slide.slice(start).match(/r:embed="(rId\d+)"/)[1],target=io.read('ppt/slides/_rels/slide1.xml.rels').match(new RegExp(`Id="${rid}"[^>]*Target="\\.\\./media/([^"]+)"`))[1];files['ppt/media/'+target]=new Uint8Array(png(255,0,0))});
  const image=importBytes(replaced).project.elements.find(e=>e.id==='image-6');
  assert.equal(image.src,'data:image/png;base64,'+png(255,0,0).toString('base64'));assert.equal(image.crop,null);
  assert.equal(importBytes(media).project.elements.find(e=>e.id==='image-2').crop.x,.1,'unchanged pictures keep their editable crop');
});

test('shapes duplicated or deleted in PowerPoint are imported as fresh elements or dropped with their parts',async()=>{
  const bytes=await exportProject(fixtures.connectors);
  const changed=edit(bytes,(files,io)=>{
    let {slide,start,end}=primaryRange(io,'label-straight-none');const copy=slide.slice(start,end).replace(/<p:cNvPr id="\d+"/,'<p:cNvPr id="9001"').replace(/<a:off x="(\d+)"/,(m,x)=>`<a:off x="${+x+952500}"`);slide=slide.slice(0,end)+copy+slide.slice(end);
    const shaft=(({start,end})=>[start,end])(primaryRange({read:name=>name==='ppt/slides/slide1.xml'?slide:io.read(name)},'straight-triangle'));slide=slide.slice(0,shaft[0])+slide.slice(shaft[1]);
    io.write('ppt/slides/slide1.xml',slide);
  });
  const result=importBytes(changed),ids=result.project.elements.map(e=>e.id);
  assert.ok(!ids.includes('straight-triangle'),'deleted connector is gone');
  assert.equal(result.project.elements.length,fixtures.connectors.elements.length,'arrow heads of the deleted connector are not imported as stray shapes');
  const copies=result.project.elements.filter(e=>e.text==='straight / none');assert.equal(copies.length,2);
  assert.notEqual(copies[0].id,copies[1].id);assert.equal(copies[1].x-copies[0].x,100);
});

test('a slide authored in PowerPoint imports theme colours, layout placeholders and text styles',()=>{
  const deck=importer.inspect(fs.readFileSync(path.join(__dirname,'fixtures/powerpoint-handmade.pptx')));
  assert.deepEqual(deck.info.map(slide=>[slide.title,slide.count,slide.flowsketch]),[['季度汇报',2,false],['开始',5,false]]);
  const [title,body]=importer.importSlides(deck,[0,1],{name:'季度汇报'});
  assert.equal(title.name,'季度汇报 - 第 1 页');assert.deepEqual(title.project.canvas,{width:1280,height:720,bg:'#ffffff',grid:false,gridSize:20,snap:true,theme:0});
  const heading=title.project.elements[0];
  assert.deepEqual([heading.type,heading.text,heading.align,heading.vAlign,heading.fontSize,Math.round(heading.x),Math.round(heading.w)],['text','季度汇报','center','bottom',80,160,960]);
  assert.deepEqual(body.project.elements.map(e=>[e.type,e.shapeKind||null,e.text]),[['basicShape','rect','开始'],['basicShape','ellipse','结束'],['basicShape','diamond',''],['text',null,'说明文字'],['basicShape','arrowRight','']]);
  const start=body.project.elements[0];
  assert.deepEqual([start.fill,start.textColor,start.align,start.vAlign,start.strokeWidth>0,start.fontFamily,start.fontSize],['#156082','#ffffff','center','center',true,'等线',24],'18 pt text becomes 24 px, matching the 0.75 pt per pixel shape scale');
  assert.deepEqual([Math.round(start.x),Math.round(start.y),Math.round(start.w),Math.round(start.h)],[80,107,267,133]);
  assert.deepEqual(body.report,{approximated:0,skipped:0});
});

test('text and formula sizes use the same 0.75 pt per pixel scale as shapes, while legacy untagged exports keep their old ratio',async()=>{
  const project={version:12,name:'Sizes',canvas:{width:800,height:400,bg:'#ffffff',grid:false,gridSize:20,snap:true,theme:0},groups:[],elements:[
    {id:'t',type:'text',x:10,y:10,w:400,h:60,rotation:0,opacity:1,visible:true,locked:false,text:'Size',fontSize:24,fontWeight:400,fontFamily:'HarmonyOS Sans SC',italic:false,textColor:'#172554',fill:'transparent',stroke:'transparent',strokeWidth:0,radius:0,align:'left',vAlign:'top',textOffsetX:0,textOffsetY:0,padding:0,dash:false,shadow:false},
    {id:'f',type:'formula',x:10,y:100,w:300,h:80,rotation:0,opacity:1,visible:true,locked:false,latex:'x^2',displayMode:true,fontSize:32,textColor:'#172554',fill:'transparent',stroke:'transparent',strokeWidth:0,shadow:false}]};
  const bytes=await exportProject(project),slide=fflate.strFromU8(fflate.unzipSync(bytes)['ppt/slides/slide1.xml']);
  assert.match(slide,/<a:rPr lang="zh-CN" sz="1800"/,'24 px text is 18 pt');assert.match(slide,/<a:rPr sz="2400">/,'32 px formula is 24 pt');
  const ext=slide.match(/name="Size".*?<a:ext cx="(\d+)"/)[1];assert.equal(+ext,400*9525,'shapes keep 9525 EMU per pixel');
  assert.deepEqual(importBytes(bytes).project.elements.map(e=>e.fontSize),[24,32]);
  const legacy=edit(bytes,(files,io)=>{
    io.write('ppt/slides/slide1.xml',io.read('ppt/slides/slide1.xml').replace(/<p:custDataLst>.*?<\/p:custDataLst>/g,'').replace(/sz="1800"/g,'sz="2400"'));
    for(const name of Object.keys(files))if(name.startsWith('ppt/tags/'))delete files[name];
  });
  assert.equal(importBytes(legacy).project.elements[0].fontSize,24,'old FlowSketch exports wrote 1 pt per pixel');
  const resaved=edit(legacy,(files,io)=>io.write('docProps/app.xml',io.read('docProps/app.xml').replace('<Application>FlowSketch</Application>','<Application>Microsoft Macintosh PowerPoint</Application>')));
  assert.equal(importBytes(resaved).project.elements[0].fontSize,32,'other producers use the visual scale');
});

test('PowerPoint themes: master text styles, placeholder inheritance, locked master graphics and freeform shapes',()=>{
  const deck=importer.inspect(fs.readFileSync(path.join(__dirname,'fixtures/powerpoint-theme-facet.pptx')));
  assert.deepEqual(deck.info.map(slide=>slide.template),Array(3).fill({graphics:10,background:false,theme:true,used:true}));
  const [title,body,empty]=importer.importSlides(deck,[0,1,2],{name:'Facet',masterGraphics:true});
  const master=title.project.groups.find(g=>g.name==='母版'),members=title.project.elements.filter(e=>e.groupId===master.id);
  assert.equal(members.length,8);assert.ok(members.every(e=>e.locked));
  assert.deepEqual(title.project.elements.slice(0,10).map(e=>e.locked),Array(10).fill(true),'master graphics sit below the slide content');
  const freeforms=members.filter(e=>e.type==='image');assert.equal(freeforms.length,5);
  for(const e of freeforms){assert.match(e.src,/^data:image\/svg\+xml;base64,/);assert.match(Buffer.from(e.src.split(',')[1],'base64').toString(),/<path d="M[^"]+" fill-rule="evenodd" fill="#[0-9a-f]{6}"/)}
  const heading=title.project.elements.find(e=>e.text==='季度汇报 Quarterly Review'),subtitle=title.project.elements.find(e=>e.text==='副标题 Subtitle');
  assert.deepEqual([heading.textColor,heading.fontSize,heading.fontFamily,heading.align],['#90c226',72,'Trebuchet MS','right'],'title style comes from the layout placeholder and the master title style');
  assert.deepEqual([subtitle.textColor,subtitle.fontSize],['#808080',24]);
  const bullets=body.project.elements.find(e=>(e.text||'').includes('第一条要点'));assert.deepEqual([bullets.textColor,bullets.fontSize],['#404040',24],'body text uses the master body style');
  assert.equal(bullets.text,'▶\u2002\u2002第一条要点\n▶\u2002\u2002第二条要点\n▶\u2002\u2002Third point','Wingdings 3 bullets from the master body style');
  assert.deepEqual(body.project.elements.find(e=>e.text==='强调 Note').fill,'#90c226');
  assert.ok(empty.project.elements.every(e=>e.locked),'an unfilled title placeholder is not imported');
  assert.deepEqual(empty.report,{approximated:0,skipped:0});
  const plain=importer.importSlide(deck,1,{name:'Facet',masterGraphics:false});
  assert.equal(plain.project.groups.length,0);assert.ok(plain.project.elements.every(e=>!e.locked));assert.equal(plain.project.elements.length,3);
});

test('theme backgrounds become locked four-corner gradients and translucent master pictures keep their opacity',()=>{
  const deck=importer.inspect(fs.readFileSync(path.join(__dirname,'fixtures/powerpoint-theme-berlin.pptx')));
  assert.deepEqual(deck.info[1].template,{graphics:1,background:true,theme:true,used:true});
  const {project}=importer.importSlide(deck,1,{name:'Berlin'}),[background,overlay]=project.elements;
  assert.deepEqual([background.type,background.colorMode,background.locked,background.w,background.h],['basicShape','gradient',true,1280,720]);
  assert.deepEqual(background.gradientColors,{tl:'#f78925',tr:'#cf3f09',bl:'#d7460a',br:'#680d00'},'tint and shade are applied in linear RGB like PowerPoint');
  assert.equal(project.canvas.bg,background.fill);
  assert.deepEqual([overlay.type,overlay.opacity,overlay.locked],['image',.1,true]);
  assert.deepEqual(project.elements.slice(2).map(e=>[(e.text||'').split('\n')[0],e.textColor]),[['要点 Key points','#ffffff'],['•\u2002第一条要点','#ffffff'],['强调 Note','#ffffff']]);
});

test('inheritance details: body levels, autofit, caps, showMasterSp, strict percentages and theme picture fills',async()=>{
  const base=fflate.unzipSync(await globalThis.FlowSketchPptx.generate({name:'Inherit',width:1280,height:720,items:[],media:[]})),files={...base};
  files['docProps/app.xml']=fflate.strToU8(fflate.strFromU8(base['docProps/app.xml']).replace('<Application>FlowSketch</Application>','<Application>Microsoft Macintosh PowerPoint</Application>'));
  const P='xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const box=(id,body,extra='')=>`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="T${id}"/><p:cNvSpPr txBox="1"/><p:nvPr${extra}/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${id*952500}" y="0"/><a:ext cx="1905000" cy="476250"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody>${body}</p:txBody></p:sp>`;
  const tree=[
    box(2,'<a:bodyPr><a:normAutofit fontScale="50%"/></a:bodyPr><a:p><a:r><a:rPr sz="4000"><a:solidFill><a:srgbClr val="FF0000"><a:alpha val="50%"/></a:srgbClr></a:solidFill></a:rPr><a:t>Strict</a:t></a:r></a:p>'),
    box(3,'<a:bodyPr><a:normAutofit/></a:bodyPr><a:p><a:r><a:rPr sz="6000"/><a:t>这段文字放不下这个小框，所以要缩小</a:t></a:r></a:p>'),
    box(4,'<a:bodyPr/><a:p><a:r><a:rPr cap="all"/><a:t>caps text</a:t></a:r></a:p>'),
    box(5,'<a:bodyPr/><a:p><a:pPr lvl="1"/><a:r><a:t>second level</a:t></a:r></a:p>')
  ].join('');
  files['ppt/slides/slide1.xml']=fflate.strToU8(`<?xml version="1.0" encoding="UTF-8"?><p:sld ${P}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${tree}</p:spTree></p:cSld></p:sld>`);
  let master=fflate.strFromU8(base['ppt/slideMasters/slideMaster1.xml']);
  master=master.replace('<p:cSld>','<p:cSld><p:bg><p:bgRef idx="1003"><a:schemeClr val="accent1"/></p:bgRef></p:bg>').replace('</p:spTree>','<p:sp><p:nvSpPr><p:cNvPr id="9" name="Logo"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="952500" cy="476250"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></p:spPr></p:sp></p:spTree>')
    .replace('<p:otherStyle/>','<p:otherStyle><a:lvl1pPr><a:defRPr sz="1500"><a:solidFill><a:srgbClr val="123456"/></a:solidFill></a:defRPr></a:lvl1pPr><a:lvl2pPr><a:defRPr sz="3000"/></a:lvl2pPr></p:otherStyle>');
  files['ppt/slideMasters/slideMaster1.xml']=fflate.strToU8(master);
  let theme=fflate.strFromU8(base['ppt/theme/theme1.xml']);
  theme=theme.replace(/(<a:bgFillStyleLst>(?:<a:solidFill>.*?<\/a:solidFill>){2})<a:solidFill>.*?<\/a:solidFill>/,'$1<a:blipFill><a:blip r:embed="rId1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>');
  files['ppt/theme/theme1.xml']=fflate.strToU8(theme);
  files['ppt/theme/_rels/theme1.xml.rels']=fflate.strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/bg.png"/></Relationships>');
  files['ppt/media/bg.png']=new Uint8Array(png(9,8,7));
  const bytes=fflate.zipSync(files),result=importBytes(bytes),els=result.project.elements;
  assert.equal(els[0].src,'data:image/png;base64,'+png(9,8,7).toString('base64'),'bgRef pictures resolve against the theme part');
  assert.deepEqual([els[1].fill,els[1].locked],['#00ff00',true],'master graphics are imported');
  const [strict,shrink,caps,level]=els.slice(2);
  assert.ok(Math.abs(strict.fontSize-40*4/3*.5)<1e-9,'a saved fontScale applies');assert.equal(strict.textColor,'#ff000080','strict percentages');
  assert.ok(shrink.fontSize<80*.6,'normAutofit without a saved scale shrinks overflowing text');
  assert.deepEqual([caps.text,caps.textColor,caps.fontSize],['CAPS TEXT','#123456',20],'all caps, master other-text style');
  assert.equal(level.fontSize,40,'paragraph levels pick the matching level style');
  const hidden=edit(bytes,(f,io)=>io.write('ppt/slides/slide1.xml',io.read('ppt/slides/slide1.xml').replace('<p:sld ','<p:sld showMasterSp="0" ')));
  assert.ok(!importBytes(hidden).project.elements.some(e=>e.fill==='#00ff00'),'showMasterSp="0" hides master graphics');
});

test('generic connectors, groups, pictures, tables, math boxes and unsupported frames get basic support',async()=>{
  const base=fflate.unzipSync(await globalThis.FlowSketchPptx.generate({name:'Generic',width:1280,height:720,items:[],media:[]}));
  const P='xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const sp=(id,name,x,y,w,h,inner,extra='')=>`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"${extra}/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>${inner}</p:spPr></p:sp>`;
  const rect='<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr></a:solidFill><a:ln w="19050"><a:solidFill><a:srgbClr val="112233"/></a:solidFill></a:ln>';
  const tree=[
    sp(2,'A',952500,952500,1905000,952500,rect),
    sp(3,'B',5715000,952500,1905000,952500,rect),
    `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="4" name="Link"/><p:cNvCxnSpPr><a:stCxn id="2" idx="3"/><a:endCxn id="3" idx="1"/></p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm><a:off x="2857500" y="1428750"/><a:ext cx="2857500" cy="0"/></a:xfrm><a:prstGeom prst="straightConnector1"><a:avLst/></a:prstGeom><a:ln w="28575"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill><a:tailEnd type="triangle"/></a:ln></p:spPr></p:cxnSp>`,
    `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="5" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="952500" y="3810000"/><a:ext cx="1905000" cy="952500"/><a:chOff x="0" y="0"/><a:chExt cx="952500" cy="476250"/></a:xfrm></p:grpSpPr>${sp(6,'G1',0,0,476250,476250,'<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="00FF00"><a:alpha val="50000"/></a:srgbClr></a:solidFill>')}${sp(7,'G2',476250,0,476250,476250,'<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 50000"/></a:avLst></a:prstGeom><a:solidFill><a:srgbClr val="0000FF"/></a:solidFill>')}</p:grpSp>`,
    `<p:pic><p:nvPicPr><p:cNvPr id="8" name="Picture"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdPic"/><a:srcRect l="10000" t="20000" r="30000"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm flipH="1"><a:off x="4762500" y="3810000"/><a:ext cx="952500" cy="952500"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
    `<p:pic><p:nvPicPr><p:cNvPr id="9" name="Legacy"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdEmf"/></p:blipFill><p:spPr><a:xfrm><a:off x="6667500" y="3810000"/><a:ext cx="952500" cy="952500"/></a:xfrm></p:spPr></p:pic>`,
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="10" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="952500" y="5715000"/><a:ext cx="1905000" cy="476250"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblGrid><a:gridCol w="952500"/><a:gridCol w="952500"/></a:tblGrid><a:tr h="476250"><a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>甲</a:t></a:r></a:p></a:txBody><a:tcPr><a:solidFill><a:srgbClr val="EEEEEE"/></a:solidFill></a:tcPr></a:tc><a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>乙</a:t></a:r></a:p></a:txBody><a:tcPr><a:solidFill><a:srgbClr val="DDDDDD"/></a:solidFill></a:tcPr></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="11" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame>`,
    `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14">${sp(12,'Math',5715000,5715000,1905000,476250,'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/>').replace('</p:sp>','<p:txBody><a:bodyPr/><a:p><a14:m><m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:oMath><m:sSup><m:e><m:r><m:t>𝑒</m:t></m:r></m:e><m:sup><m:r><m:t>𝑥</m:t></m:r></m:sup></m:sSup></m:oMath></m:oMathPara></a14:m></a:p></p:txBody></p:sp>')}</mc:Choice><mc:Fallback>${sp(12,'Math fallback',0,0,1,1,'')}</mc:Fallback></mc:AlternateContent>`,
    sp(13,'Hidden',0,0,952500,952500,rect,' hidden="1"')
  ].join('');
  const files={...base};
  files['ppt/slides/slide1.xml']=fflate.strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld ${P}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="F0F0F0"/></a:solidFill></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${tree}</p:spTree></p:cSld></p:sld>`);
  files['ppt/slides/_rels/slide1.xml.rels']=fflate.strToU8(fflate.strFromU8(base['ppt/slides/_rels/slide1.xml.rels']).replace('</Relationships>','<Relationship Id="rIdPic" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/photo.png"/><Relationship Id="rIdEmf" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/old.emf"/></Relationships>'));
  files['ppt/media/photo.png']=new Uint8Array(png(1,2,3));files['ppt/media/old.emf']=new Uint8Array([1,2,3]);
  const result=importBytes(fflate.zipSync(files)),[a,b,link,g1,g2,picture,legacy,cell1,cell2,chart,math,hidden]=result.project.elements;
  assert.equal(result.project.elements.length,12);assert.deepEqual(result.report,{approximated:1,skipped:0,placeholders:1});
  assert.equal(result.project.canvas.bg,'#f0f0f0');
  assert.deepEqual([a.type,a.fill,a.stroke,a.strokeWidth,a.x,a.y,a.w,a.h],['basicShape','#1b2480','#112233',2,100,100,200,100]);
  assert.deepEqual([link.type,link.fromId,link.fromSide,link.toId,link.toSide,link.route,link.stroke,link.strokeWidth,link.arrowEndStyle,link.arrowStartStyle],['connector',a.id,'right',b.id,'left','straight','#ff0000',3,'triangle','none']);
  assert.deepEqual([g1.shapeKind,g1.x,g1.y,g1.w,g1.h,g1.opacity,g1.fill],['ellipse',100,400,100,100,.5,'#00ff00']);
  assert.deepEqual([g2.shapeKind,g2.x,g2.radius],['rect',200,50]);
  const group=result.project.groups[0];assert.deepEqual(group.memberIds,[g1.id,g2.id]);assert.equal(g1.groupId,group.id);
  assert.equal(picture.type,'image');assert.equal(picture.src,'data:image/png;base64,'+png(1,2,3).toString('base64'));assert.equal(picture.flipX,true);
  assert.ok(Math.abs(picture.crop.x-.1)<1e-9&&Math.abs(picture.crop.y-.2)<1e-9&&Math.abs(picture.crop.w-.6)<1e-9&&Math.abs(picture.crop.h-.8)<1e-9);
  assert.equal(legacy.type,'basicShape');assert.match(legacy.text,/EMF/);
  assert.deepEqual([cell1.text,cell1.fill,cell2.text,cell2.x],['甲','#eeeeee','乙',200]);assert.equal(cell1.groupId,cell2.groupId,'table cells form one group');
  assert.deepEqual([chart.dash,chart.text.split('\n')[0]],[true,'图表'],'charts become a dashed placeholder');
  assert.deepEqual([math.type,math.latex,math.displayMode],['formula','e^{x}',true]);
  assert.equal(hidden.visible,false);
});

test('all 74 built-in table styles match the cell fills and text colours PowerPoint renders',()=>{
  const measured=require('./fixtures/powerpoint-table-styles.json'),deck=importer.inspect(fs.readFileSync(path.join(__dirname,'fixtures/powerpoint-table-styles.pptx')));
  const pos={whole:[2,1],band1:[1,1],firstRow:[0,1],lastRow:[4,1],firstCol:[2,0],lastCol:[2,3],corner:[4,0]},W=measured.W/9525,H=measured.H/9525;
  const flatten=fill=>{if(fill==='transparent')return'ffffff';if(fill.length===9){const a=parseInt(fill.slice(7),16)/255;return[1,3,5].map(i=>Math.round(parseInt(fill.slice(i,i+2),16)*a+255*(1-a)).toString(16).padStart(2,'0')).join('')}return fill.slice(1)};
  let checked=0;
  for(let slide=0;slide<deck.slides.length;slide++){
    const cells=importer.importSlide(deck,slide,{name:'styles'}).project.elements.filter(e=>e.w>30&&e.h>30);
    for(const t of measured.slides.filter(t=>t.slide===slide))for(const [part,[r,c]] of Object.entries(pos)){
      const cx=t.x/9525+(c+.5)*W,cy=t.y/9525+(r+.5)*H,cell=cells.find(e=>Math.abs(e.x+e.w/2-cx)<2&&Math.abs(e.y+e.h/2-cy)<2),[fill,text]=measured.styles[t.id][part];
      assert.ok(cell,t.id+' '+part);assert.equal(flatten(cell.fill),fill,`${t.id} ${part} fill`);if(text)assert.equal(cell.textColor,'#'+text,`${t.id} ${part} text`);checked++;
    }
  }
  assert.equal(checked,74*7);
});

test('tables keep merged cells, bold header text and border lines in one group; SmartArt imports from its drawing cache',()=>{
  const {project}=importBytes(fs.readFileSync(path.join(__dirname,'fixtures/powerpoint-tables.pptx'))),header=project.elements.find(e=>e.text==='项目');
  assert.deepEqual([header.fill,header.textColor,header.fontWeight],['#5965dc','#ffffff',700]);
  const group=project.groups.find(g=>g.memberIds.includes(header.id)),members=project.elements.filter(e=>e.groupId===group.id);
  const thick=members.filter(e=>!e.text&&e.fill==='#ffffff'&&Math.abs(e.h-4)<.01&&e.w>500);assert.equal(thick.length,1,'Medium Style 2 draws a 3 pt white line under the header');assert.equal(Math.round(thick[0].y+2),Math.round(header.y+header.h));
  assert.equal(project.groups.length,4,'one group per table');
  const smart=importBytes(fs.readFileSync(path.join(__dirname,'fixtures/powerpoint-smartart.pptx'))).project;
  assert.deepEqual(smart.elements.map(e=>[e.type,e.text]),[['basicShape','调研'],['basicShape','设计'],['basicShape','开发'],['basicShape','上线']]);
  assert.deepEqual(smart.elements.map(e=>Math.round(e.x)),[100,376,653,929]);assert.equal(smart.groups.length,1);assert.equal(smart.groups[0].memberIds.length,4);
});

test('SVG originals are preferred, bitmaps inside EMF/WMF are recovered and charts become named placeholders',async()=>{
  const base=fflate.unzipSync(await globalThis.FlowSketchPptx.generate({name:'Pictures',width:1280,height:720,items:[],media:[]})),files={...base};
  files['docProps/app.xml']=fflate.strToU8(fflate.strFromU8(base['docProps/app.xml']).replace('<Application>FlowSketch</Application>','<Application>Microsoft Macintosh PowerPoint</Application>'));
  const P='xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const pic=(id,blip)=>`<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="P${id}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill>${blip}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${id*952500}" y="0"/><a:ext cx="952500" cy="952500"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
  const chart='<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="1905000"/><a:ext cx="3810000" cy="1905000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdChart"/></a:graphicData></a:graphic></p:graphicFrame>';
  const tree=[pic(1,'<a:blip r:embed="rIdPng"><a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="rIdSvg"/></a:ext></a:extLst></a:blip>'),pic(2,'<a:blip r:embed="rIdEmf"/>'),pic(3,'<a:blip r:embed="rIdWmf"/>'),chart].join('');
  files['ppt/slides/slide1.xml']=fflate.strToU8(`<?xml version="1.0" encoding="UTF-8"?><p:sld ${P}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${tree}</p:spTree></p:cSld></p:sld>`);
  const R='http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  files['ppt/slides/_rels/slide1.xml.rels']=fflate.strToU8(fflate.strFromU8(base['ppt/slides/_rels/slide1.xml.rels']).replace('</Relationships>',`<Relationship Id="rIdPng" Type="${R}image" Target="../media/a.png"/><Relationship Id="rIdSvg" Type="${R}image" Target="../media/a.svg"/><Relationship Id="rIdEmf" Type="${R}image" Target="../media/b.emf"/><Relationship Id="rIdWmf" Type="${R}image" Target="../media/c.wmf"/><Relationship Id="rIdChart" Type="${R}chart" Target="../charts/chart1.xml"/></Relationships>`));
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/></svg>';
  // 1x1 24-bit DIB: BITMAPINFOHEADER + one BGR pixel padded to 4 bytes
  const bmi=Buffer.alloc(40);bmi.writeUInt32LE(40,0);bmi.writeInt32LE(1,4);bmi.writeInt32LE(1,8);bmi.writeUInt16LE(1,12);bmi.writeUInt16LE(24,14);const bits=Buffer.from([0x33,0x22,0x11,0]);
  const emfHeader=Buffer.alloc(88);emfHeader.writeUInt32LE(1,0);emfHeader.writeUInt32LE(88,4);
  const stretch=Buffer.alloc(80);stretch.writeUInt32LE(81,0);stretch.writeUInt32LE(80+40+4,4);stretch.writeUInt32LE(80,48);stretch.writeUInt32LE(40,52);stretch.writeUInt32LE(120,56);stretch.writeUInt32LE(4,60);
  const eof=Buffer.alloc(20);eof.writeUInt32LE(14,0);eof.writeUInt32LE(20,4);
  const wmfHeader=Buffer.alloc(18);wmfHeader.writeUInt16LE(1,0);wmfHeader.writeUInt16LE(9,2);
  const wmfRecord=Buffer.alloc(6+22);wmfRecord.writeUInt32LE((28+44)/2,0);wmfRecord.writeUInt16LE(0x0f43,4);const wmfEnd=Buffer.from([3,0,0,0,0,0]);
  Object.assign(files,{'ppt/media/a.png':new Uint8Array(png(1,1,1)),'ppt/media/a.svg':fflate.strToU8(svg),'ppt/media/b.emf':new Uint8Array(Buffer.concat([emfHeader,stretch,bmi,bits,eof])),'ppt/media/c.wmf':new Uint8Array(Buffer.concat([wmfHeader,wmfRecord,bmi,bits,wmfEnd])),
    'ppt/charts/chart1.xml':fflate.strToU8('<?xml version="1.0"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>季度收入</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:barChart/></c:plotArea></c:chart></c:chartSpace>')});
  const {project,report}=importBytes(fflate.zipSync(files)),[svgPic,emf,wmf,chartBox]=project.elements;
  assert.equal(svgPic.src,'data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64'));
  for(const e of [emf,wmf]){assert.equal(e.type,'image');const bmp=Buffer.from(e.src.split(',')[1],'base64');assert.equal(e.src.slice(0,22),'data:image/bmp;base64,');assert.equal(bmp.toString('latin1',0,2),'BM');assert.deepEqual([...bmp.subarray(54,57)],[0x33,0x22,0x11])}
  assert.equal(chartBox.text,'图表（条形图/柱形图）：季度收入\n未还原，请在 PowerPoint 中查看');assert.equal(chartBox.dash,true);
  assert.deepEqual(report,{approximated:2,skipped:0,placeholders:1},'metafile bitmaps count as approximations, charts as placeholders');
});

test('text from PowerPoint keeps line spacing, underline, bullets, numbering, mixed paragraphs and vertical text',()=>{
  const {project,report}=importBytes(fs.readFileSync(path.join(__dirname,'fixtures/powerpoint-text.pptx'))),find=text=>project.elements.find(e=>(e.text||'').includes(text));
  const title=find('项目计划'),body=find('普通正文'),step=find('第一步'),sub=find('访谈用户'),warn=find('带下划线');
  assert.deepEqual([title.type,title.fontWeight,title.textColor,Math.round(title.fontSize)],['text',700,'#1d4ed8',37],'a bold blue title paragraph becomes its own element');
  assert.deepEqual([body.fontWeight,Math.round(body.fontSize)],[400,21]);assert.ok(title.groupId&&title.groupId===body.groupId&&body.groupId===warn.groupId,'split paragraphs stay grouped');
  assert.ok(body.y>title.y&&step.y>body.y&&warn.y>step.y,'paragraphs are stacked in order');
  assert.equal(step.text,'1.\u2002\u2002第一步：调研');assert.equal(sub.text,'\u2003\u2003a)\u2002访谈用户','second-level numbering is indented to its margin');assert.equal(find('第二步').text.slice(0,2),'2.');
  assert.deepEqual([warn.underline,warn.textColor],[true,'#b91c1c']);
  const card=project.elements.find(e=>e.fill==='#4338ca');assert.deepEqual([card.shapeKind,card.text],['rect','']);assert.equal(find('核心结论').groupId,card.groupId,'text split off a filled shape is grouped with it');
  assert.equal(find('一点五倍').lineHeight,1.8,'150% spacing is 1.5 x 1.2 em');assert.equal(find('固定行距').lineHeight,1.875,'30 pt exact spacing over 16 pt text');
  assert.equal(find('竖\n排').text,'竖\n排\n文\n字','East Asian vertical text stacks its characters');
  const rotated=find('Rotated text');assert.deepEqual([rotated.type,rotated.rotation,Math.round(rotated.w),Math.round(rotated.h)],['text',90,280,80]);
  assert.equal(find('Wingdings').text,'➢\u2002\u2002Wingdings 箭头\n✓\u2002\u2002Wingdings 对勾\n•\u2002\u2002圆点','symbol-font bullets map to Unicode');
  assert.deepEqual(report,{approximated:1,skipped:0});
});

test('line height and underline survive a FlowSketch export and PowerPoint edits',async()=>{
  const text={id:'t',type:'text',x:10,y:10,w:400,h:120,rotation:0,opacity:1,visible:true,locked:false,text:'行高与下划线',fontSize:24,fontWeight:400,fontFamily:'HarmonyOS Sans SC',italic:false,underline:true,lineHeight:1.6,textColor:'#172554',fill:'transparent',stroke:'transparent',strokeWidth:0,radius:0,align:'left',vAlign:'top',textOffsetX:0,textOffsetY:0,padding:0,dash:false,shadow:false};
  const project={version:12,name:'Spacing',canvas:{width:800,height:400,bg:'#ffffff',grid:false,gridSize:20,snap:true,theme:0},groups:[],elements:[text]};
  const bytes=await exportProject(project),slide=fflate.strFromU8(fflate.unzipSync(bytes)['ppt/slides/slide1.xml']);
  assert.match(slide,/<a:lnSpc><a:spcPct val="133333"\/><\/a:lnSpc>/);assert.match(slide,/<a:rPr lang="zh-CN" sz="1800" u="sng">/);
  assert.deepEqual(strip(importBytes(bytes).project.elements[0]),text);
  const edited=edit(bytes,(files,io)=>io.write('ppt/slides/slide1.xml',io.read('ppt/slides/slide1.xml').replace('val="133333"','val="200000"').replace(' u="sng"','')));
  const back=importBytes(edited).project.elements[0];assert.deepEqual([back.lineHeight,back.underline],[2.4,false]);
});

test('every PowerPoint preset shape imports exactly: FlowSketch shapes stay editable, the rest become SVG geometry',()=>{
  const deck=importer.inspect(fs.readFileSync(path.join(__dirname,'fixtures/powerpoint-preset-shapes.pptx')));let pictures=0,editable=0;
  for(let i=0;i<deck.slides.length;i++){
    const {project,report}=importer.importSlide(deck,i,{name:'shapes'});assert.deepEqual(report,{approximated:0,skipped:0});
    for(const e of project.elements){
      if(e.type==='image'){pictures++;const svg=Buffer.from(e.src.split(',')[1],'base64').toString();assert.doesNotMatch(svg,/NaN|Infinity|undefined/);assert.match(svg,/<path d="M/)}
      else if(e.type==='basicShape')editable++;
    }
  }
  assert.equal(pictures,149);assert.equal(editable,27);
});

test('shapes FlowSketch draws differently can be imported exactly when the user asks',()=>{
  const deck=importer.inspect(fs.readFileSync(path.join(__dirname,'fixtures/powerpoint-preset-shapes.pptx')));
  assert.equal(deck.info.reduce((sum,slide)=>sum+slide.shapes.deforming,0),13,'the import window counts shapes that would change shape');
  const count=exactShapes=>deck.slides.map((_,i)=>importer.importSlide(deck,i,{name:'shapes',exactShapes}).project.elements).flat().reduce((c,e)=>{c[e.type]=(c[e.type]||0)+1;return c},{});
  assert.deepEqual([count(false).image,count(false).basicShape],[149,27]);assert.deepEqual([count(true).image,count(true).basicShape],[162,14]);
  const adjusted=edit(fs.readFileSync(path.join(__dirname,'fixtures/powerpoint-shape-adjustments.pptx')),(files,io)=>io.write('ppt/slides/slide1.xml',io.read('ppt/slides/slide1.xml').replace('prst="octagon">','prst="triangle">')));
  assert.equal(importer.inspect(adjusted).info[0].shapes.deforming,1,'an adjusted FlowSketch shape (the triangle with a moved apex) also counts');
});

test('preset adjustments, flips, rotation, overflowing callout tails and text boxes follow PowerPoint',()=>{
  const bytes=fs.readFileSync(path.join(__dirname,'fixtures/powerpoint-shape-adjustments.pptx')),{project,report}=importBytes(bytes),find=t=>project.elements.find(e=>e.text===t);
  assert.deepEqual(report,{approximated:0,skipped:0});
  const callout=find('标注文字'),tail=project.elements.find(e=>e.type==='image'&&e.groupId===callout.groupId);
  assert.ok(tail.y+tail.h>60+140+50&&tail.y<60-50,'the picture grows to include the tail below the frame');
  assert.ok(Math.abs(tail.x+tail.w/2-(60+130))<.01&&Math.abs(tail.y+tail.h/2-(60+70))<.01,'it grows evenly so the rotation pivot is unchanged');
  const can=find('圆柱文字区');assert.ok(can.y>330+30&&can.y+can.h<=330+220,'text sits in the cylinder body below the lid');
  const star=find('旋转');assert.equal(star.rotation,20);
  const blockArc=project.elements.filter(e=>e.type==='image')[3],svg=Buffer.from(blockArc.src.split(',')[1],'base64').toString();assert.match(svg,/A\d/,'arcs are drawn as SVG arcs');
  const lid=Buffer.from(project.elements.find(e=>e.type==='image'&&e.groupId===can.groupId).src.split(',')[1],'base64').toString();assert.match(lid,/fill="#f9c56d"/,'lighten fill mode mixed in sRGB');
  const shapes=global.FlowSketchPptxShapes;delete global.FlowSketchPptxShapes;
  try{const fallback=importBytes(bytes);assert.ok(fallback.report.approximated>=8,'without the shape library presets fall back to approximations')}finally{global.FlowSketchPptxShapes=shapes}
});

test('multi-slide decks list every page and import only the chosen ones as separate files',async()=>{
  const first=fflate.unzipSync(await exportProject(fixtures.shapes)),second=fflate.unzipSync(await exportProject(formulaProject)),files={...first};
  let pres=fflate.strFromU8(files['ppt/presentation.xml']),rels=fflate.strFromU8(files['ppt/_rels/presentation.xml.rels']),types=fflate.strFromU8(files['[Content_Types].xml']);
  for(const [name,bytes] of Object.entries(second))if(/^ppt\/(tags|media)\//.test(name)){const renamed=name.replace(/(tags\/tag|media\/)/,'$1s2-');files[renamed]=bytes;if(name.includes('/tags/'))types=types.replace('</Types>',`<Override PartName="/${renamed}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tags+xml"/></Types>`)}
  if(!types.includes('Extension="png"'))types=types.replace('<Default Extension="xml"','<Default Extension="png" ContentType="image/png"/><Default Extension="xml"');
  files['ppt/slides/slide2.xml']=fflate.strToU8(fflate.strFromU8(second['ppt/slides/slide1.xml']).replace('<p:sld ','<p:sld show="0" '));
  files['ppt/slides/_rels/slide2.xml.rels']=fflate.strToU8(fflate.strFromU8(second['ppt/slides/_rels/slide1.xml.rels']).replace(/Target="\.\.\/(tags\/tag|media\/)/g,'Target="../$1s2-'));
  types=types.replace('</Types>','<Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>');
  rels=rels.replace('</Relationships>','<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/></Relationships>');
  pres=pres.replace('</p:sldIdLst>','<p:sldId id="257" r:id="rId9"/></p:sldIdLst>');
  Object.assign(files,{'ppt/presentation.xml':fflate.strToU8(pres),'ppt/_rels/presentation.xml.rels':fflate.strToU8(rels),'[Content_Types].xml':fflate.strToU8(types)});
  const deck=importer.inspect(fflate.zipSync(files));
  assert.deepEqual(deck.info.map(slide=>[slide.index,slide.hidden,slide.name,slide.count]),[[0,false,'PPTX all shapes and styles',60],[1,true,'公式',5]]);
  const chosen=importer.importSlides(deck,[1],{name:'Deck'});
  assert.equal(chosen.length,1);assert.equal(chosen[0].name,'公式');assert.deepEqual(chosen[0].project.elements.map(e=>e.id),formulaProject.elements.map(e=>e.id));
});

test('files that are not PowerPoint packages are rejected with a readable error',()=>{
  assert.throws(()=>importer.inspect(new Uint8Array([1,2,3,4])),/不是有效的 PPTX 文件/);
  assert.throws(()=>importer.inspect(fflate.zipSync({'hello.txt':fflate.strToU8('hi')})),/不是有效的 PPTX 文件/);
});

test('the editor loads the importer, accepts PPTX in the picker and drop zone and asks which pages to import',()=>{
  const at=name=>html.indexOf(`<script src="${name}`);
  assert.ok(at('assets/vendor/flowsketch-pptx.js')<at('assets/js/pptx-import.js')&&at('assets/js/pptx-import.js')<html.indexOf('<script>\n'));
  assert.match(html,/<input id="jsonInput" type="file" accept="[^"]*\.pptx[^"]*"/);
  assert.match(html,/projectFiles=all\.filter\([^;]*isPptxFile\(file\)\|\|isLegacyPpt\(file\)\)/);
  assert.match(html,/deck\.slides\.length>1\|\|deck\.info\.some\(slide=>slide\.template\.used\|\|slide\.shapes\.deforming\)\?await choosePptxSlides\(file\.name,deck\.info\)/);
  assert.match(html,/name="pptxShapeMode" value="exact"/);
  assert.match(html,/之后从 FlowSketch 再导出 PPTX 时，不会保留原来的母版、版式和主题。/);assert.match(html,/id="pptxMasterGraphics" checked/);
  assert.match(html,/暂不支持旧版 \.ppt，请在 PowerPoint 中另存为 \.pptx 后再导入/);
  assert.match(html,/let items=file\.items\|\|parseImportedPayload\(/);
});

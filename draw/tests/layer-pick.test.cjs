'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {stackFromNodes,createPicker}=require('../assets/js/layer-pick.js');
const at=(x,y,time)=>({x,y,time});
// box (unfilled, on top) > arrow > text, all overlapping the clicked point.
const stack=['box','arrow','text'];

test('hit stack keeps topmost-first order, dedupes child nodes and skips unpickable ones',()=>{
  const nodes=[{id:'box'},{id:null},{id:'box'},{id:'locked'},{id:'arrow'},{id:'text'},{id:'arrow'}];
  assert.deepEqual(stackFromNodes(nodes,node=>node.id==='locked'?null:node.id),stack);
  assert.deepEqual(stackFromNodes(undefined,()=>'x'),[]);
});

test('first click picks the topmost; repeated clicks at the same spot walk down and wrap around',()=>{
  const picker=createPicker();let selection=[];
  selection=picker.press(stack,selection);assert.deepEqual(selection,['box']);
  selection=picker.click(stack,selection,at(100,100,0));assert.deepEqual(selection,['box']);
  selection=picker.click(stack,selection,at(102,101,1000));assert.deepEqual(selection,['arrow'],'within tolerance counts as the same spot');
  selection=picker.click(stack,selection,at(100,100,2000));assert.deepEqual(selection,['text']);
  selection=picker.click(stack,selection,at(100,100,3000));assert.deepEqual(selection,['box'],'wraps to the top');
});

test('a click elsewhere or on a different stack starts again from the topmost',()=>{
  const picker=createPicker();let selection=picker.click(stack,[],at(100,100,0));
  selection=picker.click(stack,selection,at(100,100,1000));assert.deepEqual(selection,['arrow']);
  assert.deepEqual(picker.click(stack,selection,at(130,100,2000)),['box'],'outside the tolerance');
  picker.click(stack,[],at(0,0,0));
  assert.deepEqual(picker.click(['arrow','text'],['arrow'],at(0,0,1000)),['arrow'],'a changed stack (e.g. the box was deleted) is a new spot');
  assert.deepEqual(picker.click(['arrow','text'],['arrow'],at(0,0,2000)),['text']);
  picker.reset();assert.deepEqual(picker.click(stack,['text'],at(0,0,3000)),['box']);
});

test('pressing where a selected element lies keeps the whole selection for dragging',()=>{
  const picker=createPicker();
  assert.deepEqual(picker.press(stack,['text']),['text'],'a lower selected element is not replaced by the box above it');
  assert.deepEqual(picker.press(stack,['text','other']),['text','other'],'multi-selection survives');
  assert.deepEqual(picker.press(stack,['other']),['box'],'nothing selected under the pointer: pick the topmost');
  assert.deepEqual(picker.press([],['other']),['other']);
});

test('groups expand to all members and are visited once while cycling',()=>{
  const groups={a:'g',b:'g'},members={g:['a','b']};
  const picker=createPicker({expand:id=>groups[id]?members[groups[id]]:[id]});
  const layered=['a','b','c'];
  let selection=picker.press(layered,[]);assert.deepEqual(selection,['a','b']);
  selection=picker.click(layered,selection,at(0,0,0));
  selection=picker.click(layered,selection,at(0,0,1000));assert.deepEqual(selection,['c'],'skips the second member of the same group');
  selection=picker.click(layered,selection,at(0,0,2000));assert.deepEqual(selection,['a','b']);
});

test('the second click of a double click does not cycle, and the double click edits the element it started from',()=>{
  const picker=createPicker({doubleClickMs:400});let selection=picker.click(stack,[],at(0,0,0));
  selection=picker.click(stack,selection,at(0,0,1000));assert.deepEqual(selection,['arrow']);
  // Double click to edit the arrow: its first click cycles to the text, the second one is quick.
  selection=picker.click(stack,selection,at(0,0,2000));assert.deepEqual(selection,['text']);
  selection=picker.click(stack,selection,at(1,0,2150));assert.deepEqual(selection,['text'],'no second cycle');
  assert.deepEqual(picker.doubleClick(stack,selection,at(1,0,2160)),{selection:['arrow'],target:'arrow'});
  const fresh=createPicker();const top=fresh.click(stack,['elsewhere'],at(0,0,0));fresh.click(stack,top,at(0,0,100));
  assert.deepEqual(fresh.doubleClick(stack,top,at(0,0,110)),{selection:['box'],target:'box'},'a double click on a new spot edits the topmost');
  // A lower element selected earlier (e.g. from the 精确选择 menu) stays the edit target even though the
  // first click of the double click, on a new spot, picked the topmost.
  const kept=createPicker();const first=kept.click(stack,['text'],at(50,50,0));assert.deepEqual(first,['box']);kept.click(stack,first,at(50,50,120));
  assert.deepEqual(kept.doubleClick(stack,first,at(50,50,130)),{selection:['text'],target:'text'});
  assert.deepEqual(createPicker().doubleClick(stack,['text'],at(0,0,0)),{selection:['text'],target:'text'},'without a click chain the selected element under the pointer wins');
  assert.deepEqual(createPicker().doubleClick([],[],at(0,0,0)),{selection:[],target:null});
});

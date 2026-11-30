(function(root,factory){
  'use strict';
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.FlowSketchLayerPick=api;
})(typeof window!=='undefined'?window:typeof globalThis!=='undefined'?globalThis:null,function(){
  'use strict';
  // Element IDs under a point, topmost first. `nodes` is document.elementsFromPoint() output;
  // `resolve(node)` returns the pickable element ID a node belongs to, or null.
  function stackFromNodes(nodes,resolve){
    const ids=[];
    for(const node of nodes||[]){const id=resolve(node);if(id&&!ids.includes(id))ids.push(id)}
    return ids;
  }
  const sameStack=(a,b)=>a.length===b.length&&a.every((id,i)=>id===b[i]);
  const intersects=(ids,selection)=>ids.some(id=>selection.includes(id));
  // Layered picking in the style of PowerPoint's click-through: the first click picks the topmost
  // element, repeated clicks at the same spot walk down the stack and wrap, and pressing on a
  // selected element keeps the whole selection so it can be dragged.
  function createPicker({tolerance=5,doubleClickMs=450,expand=id=>[id]}={}){
    let last=null;
    // Group members expand to the whole group; a group is visited once while cycling.
    function targets(stack){
      const seen=new Set(),out=[];
      for(const id of stack){const ids=expand(id),key=ids.slice().sort().join('\n');if(!seen.has(key)){seen.add(key);out.push(ids.slice())}}
      return out;
    }
    const near=(point,base)=>!!base&&Math.hypot(point.x-base.x,point.y-base.y)<=tolerance;
    return{
      press(stack,selection){
        if(!stack.length)return selection.slice();
        return intersects(stack,selection)?selection.slice():targets(stack)[0];
      },
      // A click without dragging. `point` is {x,y} in screen pixels plus `time` in milliseconds.
      click(stack,selection,point){
        const options=targets(stack);
        if(!options.length){last=null;return selection.slice()}
        const same=near(point,last)&&sameStack(last.stack,stack),quick=same&&point.time-last.time<doubleClickMs;
        let next;
        if(quick)next=selection.slice();
        else if(same){const index=options.findIndex(ids=>intersects(ids,selection));next=options[(index+1)%options.length]}
        else next=options[0];
        last={x:point.x,y:point.y,time:point.time,stack:stack.slice(),origin:quick?last.origin:selection.slice()};
        return next.slice();
      },
      // Double click: its first click may have cycled one layer down or jumped to the topmost, so if the
      // selection it started from lies under the pointer, restore it; report which element to edit.
      doubleClick(stack,selection,point){
        const chained=near(point,last)&&sameStack(last.stack,stack)&&point.time-last.time<doubleClickMs*2;
        const restored=chained&&intersects(stack,last.origin)?last.origin.slice():selection.slice();
        return{selection:restored,target:stack.find(id=>restored.includes(id))||stack[0]||null};
      },
      reset(){last=null}
    };
  }
  return{stackFromNodes,createPicker};
});

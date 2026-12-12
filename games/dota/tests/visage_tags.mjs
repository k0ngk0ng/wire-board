import assert from "node:assert/strict";
import {mkdir,writeFile}from "node:fs/promises";

const out=new URL("../../../.local/dota/validation/visage/",import.meta.url);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Visage Z15 projection and owner boundaries with isolated DOM sink",nativeRuntimeObserved:false,browserObserved:false,cases:[]};
try{
 const {VisageTags}=await import("../web/visage-tags.mjs");
 const children=[];
 const doc={createElement(tag){
  assert.equal(tag,"span");
  return {style:{},dataset:{},setAttribute(){},replaceChildren(...values){this.children=values;},remove(){const i=children.indexOf(this);if(i!==-1)children.splice(i,1);}};
 }};
 const root={ownerDocument:doc,append(node){children.push(node);}};
 const world={canvas:{clientHeight:960,clientWidth:1280},frameWidth:1280,frameHeight:960,hero:{battleId:2,x:10,y:30,flyHeight:100},project(unit,z){return [unit.x*5,unit.y+unit.flyHeight+z];}};
 const tags=new VisageTags(root,world);
 const hero={id:2,key:"visage",actor:1,team:0,skills:[0,3,0,0],hp:100,skillState:{visage:{soul:{charges:3}}}};
 const tag={fontSizeMillionths:23000,height:0,activeRgb:[0,204,0],symbol:"|",separator:" "};
 const match={phase:"playing",round:1,data:{abilities:{A1NA:{tag,levels:[3,4,5,6].map(cap=>({cap}))}}},hero:actor=>actor===1?hero:null};
 for(const actor of [-1,0,2]){tags.update(match,actor);assert.equal(children.length,0);}
 const before=JSON.stringify(hero);
 tags.update(match,1);
 assert.equal(children.length,1);
 const element=children[0];
 assert.equal(element.style.left,"50px");assert.equal(element.style.top,"130px");
 assert.equal(Math.round(Number.parseFloat(element.style.fontSize)*1000),22080);
 assert.equal(element.children.map(entry=>entry.textContent).join(""),"| | | | |");
 assert.equal(element.children[0].style.color,"rgb(0,204,0)");assert.equal(element.style.pointerEvents,"none");
 assert.equal(tags.inspect().charges,3);assert.equal(tags.inspect().cap,5);
 assert.equal(JSON.stringify(hero),before);
 tags.update(match,1);assert.equal(children.length,1);assert.equal(children[0],element);
 world.frameHeight=480;world.frameWidth=640;world.hero.x=14;tags.update(match,1);
 assert.equal(element.style.left,"70px");assert.equal(Math.round(Number.parseFloat(element.style.fontSize)*1000),11040);
 report.cases.push("Owner seat, one element, projection, exact symbol/spacing/color and proportional font size");
 hero.skillState.visage.soul.charges=0;tags.update(match,1);assert.equal(children.length,0);
 hero.skillState.visage.soul.charges=5;tags.update(match,1);assert.equal(children.length,1);assert.equal(tags.inspect().charges,5);
 world.hero.x=-12;tags.update(match,1);assert.equal(children.length,0);
 world.hero.x=12;hero.hp=0;tags.update(match,1);assert.equal(children.length,0);
 hero.hp=100;hero.hidden=true;tags.update(match,1);assert.equal(children.length,0);
 hero.hidden=false;tags.update(match,1);assert.equal(children.length,1);
 tags.update(match,-1);assert.equal(children.length,0);
 tags.update(match,1);tags.clear();tags.clear();assert.equal(children.length,0);assert.equal(tags.inspect(),null);
 report.cases.push("Zero, maximum, camera, death, hidden actor, observer switch and idempotent disposal");
 report.passed=true;
}finally{await writeFile(new URL("tags.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));

import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {spellTarget}from "../shared/ability-commands.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/feedback-64/interface/",base);
await mkdir(out,{recursive:true});
const read=name=>readFile(new URL("assets/"+name,base));
const raw=await read("combat.json"),data=JSON.parse(raw),scene=JSON.parse(await read("scene.json")),manifest=JSON.parse(await read("manifest.json"));
const grid=new Uint8Array(await read(manifest.assets["dota-pathing.bin"].file));
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),heroes:0,skills:0,items:0,orders:0,owned:0,failures:[],slots:{}};
const scope=registerHooks({resolve(specifier,context,next){
 if(!specifier.startsWith(".")&&!specifier.includes(":"))return next(specifier,{...context,parentURL:new URL("../../../web/package.json",import.meta.url).href});
 return next(specifier,context);
}});
function element(){
 return {dataset:{},style:{},children:[],attributes:{},setAttribute(key,value){this.attributes[key]=value;},replaceChildren(...nodes){this.children=nodes;},
  append(node){node.parent=this;this.children.push(node);},remove(){if(this.parent)this.parent.children=this.parent.children.filter(v=>v!==this);},
  insertBefore(node,next){node.parent=this;this.children.splice(this.children.indexOf(next),0,node);},click(){if(!this.disabled)this.onclick?.();},
  getContext(){return {drawImage:image=>{this.image=image;}};}};
}
const {DotaHUD}=await import("../web/hud.mjs");
globalThis.document={createElement:element};
function setup(key){
 const m=new DotaMatch(grid,data,"duel",{playerTeams:[1,0]});
 assert(m.pick(0,heroes.indexOf(key)));assert(m.pick(1,heroes.indexOf(key==="sven"?"sniper":"sven")));
 m.advance();
 const h=m.hero(0);
 m.giveExperience(h,15200);
 for(let arg=0;arg<4;arg++)m.command({actor:0,type:"learn",arg});
 h.mana=h.maxMana;
 const hud=Object.assign(Object.create(DotaHUD.prototype),{
  root:{...element(),querySelector:element},details:element(),bag:element(),name:element(),portraitFocus:element(),commands:element(),
  iconKey:key,assets:{urls:new Set(Object.keys(manifest.assets)),image:path=>path},selectionCommands:scene.commands,timeIndicator:{update(){}},
  cooldownOverlay:{update(){},sync(){}},autocastOverlay:{sync(){}},abilityInputs:{update(){}}
 });
 let intent=null,back=0;
 const controls={intent:()=>intent,back(){intent=null;back++;},send(){throw Error("cancel issued an operation");}};
 let unit=h;
 const render=()=>hud.update(m,0,{id:unit.id,battleId:unit.id,unit},"",controls);
 const observe=()=>[...hud.commands.children,...hud.bag.children].map(button=>({
  action:button.dataset.command??"item-"+button.dataset.item,slot:button.dataset.item,area:button.style.gridArea,icon:button.children[0]?.image,button,
 }));
 const check=(entry,order)=>{
  const before=back;intent=order;render();
  const buttons=observe(),cancels=buttons.filter(v=>v.action==="cancel");
  assert.equal(cancels.length,1);
  const cancel=cancels[0];
  assert.equal(cancel.area,entry.area);assert.equal(cancel.slot,entry.slot);
  assert.equal(cancel.icon,scene.commands.CmdCancel.icon);
  assert.equal(buttons.filter(v=>v.area===entry.area&&(v.slot===undefined)===(entry.slot===undefined)).length,1);
  cancel.button.click();assert.equal(back,before+1);render();
  const restored=observe().find(v=>v.action===entry.action);
  assert.equal(restored?.icon,entry.icon);
  assert(!observe().some(v=>v.action==="cancel"));
 };
 return {m,h,hud,render,observe,check,select(value){unit=value;intent=null;render();}};
}
function run(label,check){
 try{check();}
 catch(error){report.failures.push({label,error:error.stack.slice(0,420)});}
}
for(const key of heroes)run(key,()=>{
 const {m,h,render,observe,check}=setup(key);
 render();const before=observe();report.heroes++;report.slots[key]=[];
 for(const row of before){
  if(!row.action?.startsWith("cast-")||row.button.disabled)continue;
  const arg=Number(row.action.slice(5)),mode=spellTarget(m,h,arg);
  if(!["unit","point","unit-or-point"].includes(mode))continue;
  const type=mode==="point"?"groundCast":mode==="unit"?"cast":"mixedCast";
  run(key+"-"+arg,()=>check(row,{type,arg}));
  report.slots[key].push({arg,mode,area:row.area});report.skills++;
 }
});
for(const slot of [0,1,2,3,4,5])run("item-"+slot,()=>{
 const {m,h,render,observe,check}=setup("phantomAssassin");
 h.inventory[slot]=m.itemRules.newEntry(slot%2?"I05I":"I04H",0);m.syncInventory(h);render();
 const item=observe().find(v=>v.slot===String(slot));assert(item);
 check(item,{type:"item",arg:slot,itemId:h.inventory[slot].id});report.items++;
});
for(const type of ["attack","move","patrol"])run("command-"+type,()=>{
 const {render,observe,check}=setup("sven");render();
 check(observe().find(v=>v.action===type),{type});report.orders++;
});
run("owned-remapped",()=>{
 const {m,h,observe,select,check}=setup("sven");
 const unit=m.spawnSummoned(h,data.creeps.scourge.melee,[-960,832],{controllable:true});
 const descriptor={command:13,abilityId:"A190",button:[0,0],target:"unit",rank:1};
 m.ownedAbilities=()=>[descriptor];
 select(unit);
 const entry=observe().find(v=>v.action==="unit-cast-13");assert(entry);assert.notEqual(entry.area,"1 / 1");
 check(entry,{type:"owned",arg:13,unit:unit.id,abilityId:descriptor.abilityId});report.owned++;
});
run("owned-item",()=>{
 const {m,h,observe,select,check}=setup("sven");
 const unit=m.spawnSummoned(h,data.creeps.scourge.melee,[-960,832],{controllable:true});
 const descriptor={command:11,itemSlot:3,itemId:"I04H",target:"point"};
 unit.inventory=Array(6).fill(null);unit.inventory[3]=m.itemRules.newEntry(descriptor.itemId,0);
 m.ownedAbilities=()=>[descriptor];
 select(unit);
 const entry=observe().find(v=>v.slot==="3");assert(entry);
 check(entry,{type:"owned",arg:11,unit:unit.id,itemId:descriptor.itemId});report.owned++;
});
scope.deregister();
report.passed=report.heroes===112&&report.skills>200&&report.items===6&&report.orders===3&&report.owned===2&&!report.failures.length;
await writeFile(new URL("commands.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,heroes:report.heroes,skills:report.skills,items:report.items,orders:report.orders,owned:report.owned,failures:report.failures.length,first:report.failures[0]}));
assert(report.passed);

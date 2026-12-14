import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {abilityAvailable,autocastState,spellCommands,spellTarget}from "../shared/ability-commands.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const root=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/command-tips/model/",root);
await mkdir(out,{recursive:true});
const raw=JSON.parse(await readFile(new URL("assets/combat.json",root)));
const registered=Boolean(raw.commandTips&&raw.tooltipFrame);
const data=registered?raw:{...raw,commandTips:JSON.parse(await readFile(new URL("../source/data.json",out))),tooltipFrame:JSON.parse(await readFile(new URL("../frame/data.json",out)))};
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",root)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,root)));
const report={passed:false,registered,heroes:0,learn:0,cast:0,shop:0,items:0,examples:{},keyCases:[],invoked:0,visible:0};
try{
 const {tipRuns,commandTip}=await import("../web/command-tip-model.mjs");
 const {skillActions}=await import("../web/command-keys.mjs");
 const plain=text=>tipRuns(text).map(v=>v.text).join("");
 const original=data.commandTips.abilities;
 const keyRuns=model=>tipRuns(model.heading).filter(run=>run.color&&run.text.length===1);
 const rebound=(command,primary="KeyU",alternate=["KeyI"])=>({keyboard:{[command]:primary},keyboardAlt:{[command]:alternate}});
 const gold=(model,label)=>assert.deepEqual(tipRuns(model.heading).filter(run=>run.color==="#fed312").map(run=>run.text),[label]);
 function show(key){
  const m=new DotaMatch(grid,data,"duel");
  assert(m.pick(0,heroes.indexOf(key)));
  const unit=m.hero(0);
  unit.skills=[1,1,1,1];
  const slots=()=>skillActions(m,unit);
  const tip=(action,bindings,fields={})=>{
   const before=m.checksum();
   const result=commandTip(m,{unit,actor:0,object:{unit},bindings},{action,...fields});
   assert.equal(m.checksum(),before,key+" "+action+" changed the match");
   return result;
  };
  return {m,unit,tip,slots};
 }
 const text=model=>plain([model.heading,model.requirements,model.body].filter(Boolean).join("\n"));
 const clean=(model,key)=>{
  assert(plain(model.heading).trim(),key);
  assert(!/\|[cnr]|%d|<[A-Za-z0-9]{4},[A-Za-z0-9]+/i.test(text(model)),key+" "+text(model).slice(0,240));
 };
 assert.equal(plain("a|n|C00FFFF00<b>|R|n中文"),"a\n<b>\n中文");
 assert.equal(tipRuns("|c00FF0303A|rB")[0].color,"#ff0303");
 for(const [index,key]of heroes.entries()){
  const m=new DotaMatch(grid,data,"duel");
  assert(m.pick(0,index));
  const unit=m.hero(0),context={unit,actor:0,object:{unit}};
  const model=(action,fields={})=>commandTip(m,context,{action,...fields});
  const pick=model("pick-"+key);
  clean(pick,key);
  if(key==="sven"){
   assert.match(text(pick),/A follower of the great God/);
   assert.equal(pick.gold,250);
   const bolt=model("learn-0");
   assert.match(text(bolt),/Storm Bolt.+Level 1/);
   assert.match(text(bolt),/325 damage/);
   assert.match(text(model("learn-3")),/英雄等级：\s*6/);
   assert.match(text(model("attack")),/目标区域/);
   report.examples.bolt=bolt;
  }
  for(const [i,id]of data.heroes[key].abilities.entries()){
   const def=data.abilities[id];
   for(let rank=0;rank<def.levels.length;rank++){
    unit.skills[i]=rank;
    const before=m.checksum();
    const desc=model("learn-"+i);
    clean(desc,key+" learn "+i+" rank "+rank);
    assert.equal(m.checksum(),before);
    report.learn++;
    unit.skills[i]++;
    const spell=model("cast-"+i);
    clean(spell,key+" cast "+id+" rank "+rank);
    report.cast++;
   }
   unit.skills[i]=1;
  }
  for(const {command}of spellCommands(m,unit).slice(4))clean(model("cast-"+command),key+" extra "+command);
  const actions=skillActions(m,unit);
  for(const {command,abilityId}of spellCommands(m,unit)){
   const index=actions.indexOf(command);
   if(index<0||!abilityAvailable(m,unit,command))continue;
   const ability=data.abilities[abilityId],presentation=m.kit(key)?.abilityPresentation?.(m,unit,command);
   const passive=ability.kind==="passive"||spellTarget(m,unit,command)==="passive";
   const fields={action:"cast-"+command,displayName:presentation?.name,description:presentation?.description,active:presentation?.active,passive,autocast:autocastState(m,unit,command)};
   const changed=commandTip(m,{...context,bindings:rebound("skill"+(index+1))},fields);
   clean(changed,key+" dynamic "+command);
   if(!passive){
    gold(changed,"U / I");
    assert(!keyRuns(changed).some(v=>v.color==="#ffcc00"),key+" "+changed.heading);
   }
   report.visible++;
  }
  if(key==="sven"){
   const learned=model("cast-2"),next=model("learn-2");
   assert.equal(learned.mana,25);
   assert.match(plain(next.heading),/Level 2/);
   assert.match(plain(learned.heading),/Level 1/);
   assert.match(text(learned),/\+4 bonus armor/);
   context.bindings={keyboard:{skill3:"KeyU",item1:"KeyJ"},keyboardAlt:{skill3:["KeyI"],item1:["KeyK"]}};
   const bound=model("cast-2");
   assert(plain(bound.heading).includes("(U / I)"));
   assert(!tipRuns(bound.heading).some(run=>run.color&&run.text==="W"));
   assert(tipRuns(bound.heading).some(run=>run.color&&run.text.includes("Level 1")));
   report.examples.bound=bound;
   for(const shop of m.shops){
    context.object={shop};
    for(const offer of shop.offers){
     const cmd=model("buy-"+offer.itemId);
     clean(cmd,offer.proxyId);
     assert.equal(cmd.gold,offer.cost);
     report.shop++;
    }
   }
   context.object={unit};
   for(const [id,item]of Object.entries(data.itemCatalog)){
    unit.inventory[0]=m.itemRules.newEntry(id,0);
    const tip=model("item-0");
    clean(tip,id);
    assert(plain(tip.heading).includes("(J / K)"));
    report.items++;
   }
   unit.inventory[0]=m.itemRules.newEntry("I05G",0);
   context.bindings=undefined;
   assert.match(plain(model("item-0").heading),/小键盘7/);
   context.bindings={keyboard:{item1:""}};
   assert(!plain(model("item-0").heading).includes("小键盘"));
   context.object={shop:m.shops[0]};
   assert.equal(model("item-0").gold,75);
   unit.inventory[0].charges=1;
   assert.equal(model("item-0").gold,37);
   unit.inventory[0]=m.itemRules.newEntry("I0AW",0);
   assert(!model("item-0").gold);
  }
  if(key==="sniper")for(const n of [0,1,2,3]){
   unit.charges=n;
   assert.match(text(model("cast-0")),new RegExp("Charges: *"+n));
  }
  report.heroes++;
 }
 assert.equal(report.heroes,112);assert.equal(report.items,313);assert.equal(report.shop,252);
 {
  const {tip}=show("juggernaut");
  const action="cast-3";
  assert.equal(tip(action).heading,original.A0M1.tip[0]);
  assert.equal(tip(action,rebound("skill4","",[])).heading,original.A0M1.tip[0]);
  assert.equal(tip(action,rebound("skill4","KeyE",[])).heading,original.A0M1.tip[0]);
  for(const [primary,alternate,label]of [["KeyU",["KeyI"],"U / I"],["",["KeyP"],"P"],["KeyU",["KeyU","KeyI"],"U / I"],["Space",[],"空格"]]){
   const bindings=rebound("skill4",primary,alternate),cast=tip(action,bindings),learn=tip("learn-3",bindings);
   assert.equal(plain(cast.heading),"Omnislash ["+label+"] - [Level 1]");
   assert.equal(plain(learn.heading),"Learn Omnislash ["+label+"] - [Level 2]");
   gold(cast,label);gold(learn,label);
   assert(!cast.heading.includes("[E]")&&!cast.heading.includes("|cffffcc00E|r"));
   assert(cast.heading.endsWith("[|cffffcc00Level 1|r]"));
  }
  assert.equal(tip(action).heading,original.A0M1.tip[0]);
  report.examples.omnislash=tip(action,rebound("skill4"));
  report.keyCases.push("Omnislash replaces the standalone key in its own brackets, including next-rank research, only alternate and restoration");
 }
 {
  const {slots,tip}=show("shadowFiend");
  assert.deepEqual(slots(),[0,1,2,3,5,6]);
  for(const [command,slot,key]of [[0,1,"Z"],[5,5,"X"],[6,6,"C"]]){
   const action="cast-"+command,normal=tip(action),custom=tip(action,rebound("skill"+slot));
   assert.equal(plain(normal.heading),"Shadowraze ("+key+") - [Level 1]");
   assert.equal(plain(custom.heading),"Shadowraze (U / I) - [Level 1]");
   gold(custom,"U / I");
  }
  assert.equal(plain(tip("learn-0",rebound("skill1")).heading),"Learn Shadowraze - [Level 2] (U / I)");
  report.keyCases.push("All three Shadowrazes use their own parenthesized action key");
 }
 {
  const {tip,slots}=show("morphling");
  assert.deepEqual(slots(),[0,1,5,3,6]);
  const bindings={keyboard:{skill3:"KeyJ",skill5:"KeyY"},keyboardAlt:{skill3:["KeyK"],skill5:["KeyZ"]}};
  for(const [action,heading,label]of [["cast-5","Agility Morph - [Level 1]","J / K"],["cast-6","Strength Morph - [Level 1]","Y / Z"],["learn-2","Learn Morph - [Level 2]","J / K"]]){
   const model=tip(action,bindings);
   assert.equal(plain(model.heading),heading+"    ["+label+"]");
   gold(model,label);
  }
  assert(tip("cast-6",bindings,{autocast:{enabled:false}}).body.includes("Right-click to activate auto-casting"));
  assert(tip("cast-6",bindings,{autocast:{enabled:true}}).body.includes("Right-click to deactivate auto-casting"));
  report.examples.morph=tip("cast-6",bindings);
  report.keyCases.push("Both replaced Morph slots and research preserve the level before the key, autocast follows the selected state");
 }
 {
  const {tip,slots,unit}=show("invoker"),entries=data.heroes.invoker.auxiliaryAbilities;
  const bindings={keyboard:{skill4:"KeyY",skill5:"KeyE",skill6:"KeyQ"},keyboardAlt:{skill5:["KeyW"]}};
  assert.equal(plain(tip("cast-3",bindings).heading),"Invoke [Y] - [Level 1]");
  assert.equal(plain(tip("learn-3",bindings).heading),"Learn Invoke [Y] - Level 2");
  for(let i=0;i<entries.length;i++){
   const current=entries[i],next=entries[(i+1)%entries.length];
   unit.skillState.invoker={slots:[current.abilityId,next.abilityId]};
   assert.deepEqual(slots().slice(-2),[current.command,next.command]);
   for(const [native,label]of [[current,"E / W"],[next,"Q"]]){
    const action="cast-"+native.command,head=original[native.abilityId].tip[0];
    const model=tip(action,bindings);
    const formula=head.slice(0,head.lastIndexOf(" - ["));
    assert.equal(model.heading,formula+" - [|cfffed312"+label+"|r]");
    assert.equal(tip(action).heading,head);
    const colors=tipRuns(model.heading).filter(r=>["#0000ff","#00ffff","#ff0000"].includes(r.color));
    assert.equal(colors.length,3);
    assert.deepEqual(colors,tipRuns(formula).filter(r=>r.color));
    gold(model,label);
    report.invoked++;
    if(native.abilityId==="A0VM")report.examples.deafeningBlast=model;
   }
  }
  assert.equal(report.invoked,20);
  report.keyCases.push("Invoker rotates every formula through both slots without recoloring Q, W or E");
 }
 {
  const {tip,unit}=show("sven");
  const fallback=tip("cast-0"),remapped=tip("cast-0",rebound("skill1"));
  assert.equal(fallback.heading,original.A190.tip[0]);
  assert.equal(plain(remapped.heading),"Storm Bolt - [Level 1] (U / I)");
  assert.equal(keyRuns(remapped).length,0);
  assert.equal(plain(tip("learn-0",rebound("skill1")).heading),"Learn Storm Bolt - [Level 2] (U / I)");
  assert.equal(tip("cast-1",rebound("skill2"),{passive:true}).heading,original.A01K.tip[0]);
  assert.equal(plain(tip("learn-1",rebound("skill2")).heading),"Learn Great Cleave - [Level 2] (U / I)");
  assert.equal(tip("learn-4").heading,original.Aamk.researchTip.replace("%d","1"));
  for(const keys of [rebound("skill2","KeyU",[]),rebound("item1","KeyJ",["KeyU"])]){
   const attr=tip("learn-4",keys);
   assert.equal(plain(attr.heading),"Learn Attribute Bonus - [Level 1]");
   assert(!keyRuns(attr).length);
  }
  unit.attributeRank=3;
  const attr=tip("attribute-bonus",rebound("skill5"),{passive:true,description:data.heroes.sven.attributeAbility.description});
  assert.equal(attr.heading,original.Aamk.tip[2]);assert.equal(attr.body,original.Aamk.ubertip[2]);
  assert.equal(tip("learn-4",rebound("skill5","KeyG",[])).heading,original.Aamk.researchTip.replace("%d","4"));
  assert.equal(plain(tip("cast-0",rebound("item1","KeyT",[])).heading),"Storm Bolt - [Level 1]");
  assert(!keyRuns(tip("cast-0",rebound("item1","KeyT",[]))).length);
  assert.equal(plain(show("juggernaut").tip("cast-3",rebound("skill1","KeyE",[])).heading),"Omnislash - [Level 1]");
  assert.equal(plain(show("kunkka").tip("cast-2",rebound("skill3")).heading),"X Marks The Spot - [Level 1] (U / I)");
  assert.equal(plain(show("drowRanger").tip("cast-1",rebound("skill2")).heading),"Gust [U / I] - [Level 1]");
  report.keyCases.push("Embedded letters, untouched passives, mapped-away fallback keys and rank-specific attributes");
 }
 {
  const {m,unit,tip}=show("clinkz");
  unit.skills[1]=2;
  const presentation=m.kit("clinkz").abilityPresentation(m,unit,1);
  const fields={displayName:presentation.name,description:presentation.description,autocast:{enabled:true}};
  const arrow=tip("cast-1",undefined,fields);
  assert.equal(arrow.heading,original.AHfa.tip[1]);
  assert(arrow.body.startsWith(original.AHfa.ubertip[1]));
  assert.equal(arrow.body.split("Right-click to deactivate auto-casting").length,2);
  assert.equal(plain(tip("cast-1",rebound("skill2"),fields).heading),"Searing Arrows - [Level 2] (U / I)");
  const {tip:witch}=show("witchDoctor");
  const off=witch("cast-1",rebound("skill2"),{active:true,displayName:"Deactivate Voodoo Restoration"});
  assert.equal(plain(off.heading),"Deactivate Voodoo Restoration (U / I)");
  assert.equal(off.body,original.A0NE.unUbertip[0]);
  const dynamic=show("shadowFiend").tip("cast-1",undefined,{displayName:"Necromastery",description:original.A0CQ.ubertip[11],passive:true});
  assert.equal(dynamic.body,original.A0CQ.ubertip[11]);
  report.keyCases.push("Runtime variant, same-name presentation, toggled state and live soul count");
 }
 {
  const {m,unit,tip}=show("trollWarlord");
  unit.skillState.trollWarlord={melee:true,mode:6};
  const stance=m.kit("trollWarlord").abilityPresentation(m,unit,0);
  const fields={displayName:stance.name,description:stance.description};
  assert.equal(tip("cast-0",undefined,fields).heading,original.A0BE.unTip[0]);
  assert.equal(plain(tip("cast-0",rebound("skill1"),fields).heading),"Ranged Form - (U / I)");
  assert.equal(plain(tip("cast-6",rebound("skill2")).heading),"Whirling Axes - [Level 1] (U / I)");
  report.keyCases.push("Troll keeps the native return-to-ranged badge and substitutes the real melee slot");
 }
 {
  const {m,unit}=show("invoker");
  assert(m.pick(1,heroes.indexOf("sven")));
  unit.skills=[3,1,4,2];unit.level=16;m.updateVitals(unit);
  unit.mana=unit.maxMana;
  const send=(type,arg,fields={})=>{
   const packet=encodeOperation({type,arg,actor:0,frame:m.frame+1,sequence:m.sequences[0]+1,...fields});
   assert(m.apply(decodeOperation(packet)));
   m.advance();
  };
  for(const slot of [0,2,2,3,11]){
   const before=m.eventId;
   send("cast",slot);
   const ready=()=>m.events.some(v=>v.n>before&&v.kind==="cast"&&v.skill===slot);
   for(let i=0;i<12&&!ready();i++)m.advance();
   assert(ready(),"Invoker cast "+slot);
  }
  const spirit=[...m.units.values()].find(v=>v.key==="n027"&&v.ownerActor===0);
  assert(spirit);
  const context={unit:spirit,actor:0,object:{unit:spirit},bindings:rebound("skill1")};
  for(const enabled of [true,false]){
   const spec=m.ownedAbility(0,spirit.id);
   assert.equal(spec.autocast,enabled);
   const cast=commandTip(m,context,{action:"unit-cast-0",autocast:{enabled:spec.autocast}});
   assert.equal(cast.heading,original.A0VV.tip[0]);
   assert.equal(cast.mana,40);
   assert.equal(cast.body,original.A0VV.ubertip[0]+"|n|n"+(enabled?original.A0VV.unUbertip:original.A0VV.unTip)[0]);
   send("unitAbilityOrder",0,{unit:spirit.id});
  }
  report.keyCases.push("QEE, Invoke and Forge Spirit through real packets, active and inactive summoned autocast notices");
 }
 report.passed=true;
}catch(error){
 report.failure=error.stack;
 throw error;
}finally{
 await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({...report,examples:undefined}));
}

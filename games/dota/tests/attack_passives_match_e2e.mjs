import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint,armorDamage}from "../shared/combat-rules.mjs";
import {fixed}from "../shared/navigation.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {heroVisuals}from "../shared/hero-kits/registry.mjs";
import {speedModifiers,slowModifiers}from "../shared/skill-modifiers.mjs";
import {applyBlind}from "../shared/blind.mjs";
import {visibleBuffs}from "../web/unit-buffs.mjs";

const root=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/feedback-64/items/",root);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",root)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",root)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,root)));
const digest=value=>createHash("sha256").update(value).digest("hex");
const report={passed:false,ruleVersion,fixture:process.argv.includes("--fixture"),nativeRuntimeObserved:false,combat:digest(raw),grid:digest(grid),cases:[],failures:[],operations:0,maxBytes:0,checkpoints:0,peerFrames:0};
if(report.fixture){
 const patch=await readFile(new URL("data.json",out));
 report.patch=digest(patch);
 for(const [id,value]of Object.entries(JSON.parse(patch)))Object.assign(data.itemCatalog[id],value);
}
const before=digest(JSON.stringify(data.itemCatalog));
const fresh=()=>new DotaMatch(grid,data,"duel",{playerTeams:[0,1,0,1]});
const base=worldPoint(-960,832);
const slashes=match=>heroVisuals(match).filter(row=>row.itemId==="I099");
const effect=(match,unit,model)=>heroVisuals(match).find(entry=>entry.target===unit.id&&entry.model?.endsWith(model));
function test(name,run){
 try{report.cases.push({name,...run()});}
 catch(error){report.failures.push({name,error:error.stack.slice(0,760)});}
}
function send(m,type,fields={},actor=0){
 const packet=encodeOperation({type,actor,frame:m.frame+1,sequence:m.sequences[actor]+1,...fields});
 assert(m.apply(decodeOperation(packet)));
 report.operations++;
 report.maxBytes=Math.max(report.maxBytes,packet.byteLength);
 assert(packet.byteLength<=20);
 m.advance();
 assert(!m.events.some(e=>e.kind==="rejected"&&e.frame===m.frame&&e.actor===actor),type);
}
function place(m,u,x,y=0){
 m.clearOrder(u);
 Object.assign(u,{x:base.x+x*fixed,y:base.y+y*fixed,nextAttack:100000,idleAggro:false,order:{type:"hold"},route:[],cursor:0,facing:0});
 m.unitBodies.invalidate();
 m.vision.update(m,true);
}
function arena(key="sven",enemy="sniper"){
 const m=fresh();
 for(const [actor,name]of [key,enemy,"lina","axe"].entries())send(m,"pick",{arg:heroes.indexOf(name)},actor);
 for(const u of m.units.values())if(u.kind!=="hero")u.hp=0;
 for(const u of m.players){
  m.giveExperience(u,15200);
  m.updateVitals(u);
  u.hp=u.maxHp;
  u.mana=u.maxMana;
  place(m,u,[0,120,-155,320][u.actor]);
 }
 return {m,h:m.hero(0),main:m.hero(1),ally:m.hero(2),other:m.hero(3)};
}
function equip(m,h,...ids){
 h.inventory.fill(null);
 for(const [slot,id]of ids.entries())if(id)h.inventory[slot]=m.itemRules.newEntry(id,(m.frame-m.started)*50);
 m.syncInventory(h);
 m.updateVitals(h);
}
function extra(m,owner,x,y=0,fields={}){
 const def={...data.creeps.sentinel.melee,hp:5000,collision:24,...fields};
 const unit=m.spawnSummoned(owner,def,[-630,832]);
 place(m,unit,x,y);
 return unit;
}
function peer(m,frames){
 const other=fresh();
 other.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(other.checksum(),m.checksum());
 report.checkpoints++;
 for(let n=0;n<frames;n++){
  const before=m.eventId;
  m.advance();
  other.advance();
  assert.deepEqual(m.events.filter(e=>e.n>before),other.events.filter(e=>e.n>before));
  assert.equal(other.checksum(),m.checksum());
  report.peerFrames++;
 }
 assert.deepEqual(JSON.parse(JSON.stringify(m.checkpoint())),JSON.parse(JSON.stringify(other.checkpoint())));
}
function attack(m,h,target){
 h.nextAttack=0;
 send(m,"attack",{target:target.id});
 assert(h.windup?.at>m.frame);
 peer(m,h.windup.at-m.frame);
 h.nextAttack=100000;
 assert(m.events.some(e=>e.kind==="strike"&&e.source===h.id));
}
test("Encoded shop purchases combine Perseverance and Battle Fury, then cleave with no learned skill",()=>{
 const {m,h,main,other}=arena();
 h.gold=12000;
 for(const id of ["I04T","I054","I046","I048"]){
  const shop=m.shops.find(value=>value.team!==1&&value.stock.includes(id));
  assert(shop,id);
  Object.assign(h,{x:shop.x,y:shop.y});
  send(m,"buy",{arg:m.itemIds.indexOf(id),target:shop.orderId});
  assert(m.events.some(event=>event.kind==="buy"&&event.itemId===id),id);
 }
 for(const id of ["I062","I099"])assert(m.events.some(event=>event.kind==="combine"&&event.result===id));
 assert.equal(h.inventory.filter(Boolean).length,1);
 assert.equal(h.inventory.find(Boolean).id,"I099");
 assert(!h.skills.some(Boolean));
 place(m,h,0);
 const edge=extra(m,main,250,274),miss=extra(m,main,250,-274);
 miss.y--;
 const neutral=extra(m,main,190,-128),immune=extra(m,main,410,140);
 neutral.team=-1;
 immune.magicImmune=true;
 const targets=[edge,neutral,immune,other];
 const denied=[miss,extra(m,main,-100),extra(m,main,250,64,{movementType:"fly",targetTypes:["air"]}),extra(m,h,380,80),extra(m,main,250,-96),extra(m,main,220,130)];
 denied.at(-2).ward=true;
 denied.at(-1).invulnerable=true;
 attack(m,h,main);
 const amount=other.maxHp-other.hp;
 assert(amount>0,"Secondary target took no cleave damage");
 const {min,max}=m.stats(h);
 assert(amount%35===0&&amount>=min*35&&amount<=max*35);
 assert.equal(main.maxHp-main.hp,armorDamage(amount*100/35,m.stats(main).armor100));
 for(const u of targets)assert.equal(u.maxHp-u.hp,amount);
 for(const u of denied)assert.equal(u.hp,u.maxHp);
 const rows=slashes(m);
 assert.deepEqual(rows.map(row=>row.target).sort(),targets.map(unit=>unit.id).sort());
 assert(rows.every(row=>row.model.endsWith("cleavedamagetarget.mdx")&&row.attachment==="chest"&&row.sequence.toLowerCase()==="birth"&&!row.loop&&row.until-row.begin===10));
 peer(m,9);
 assert.equal(slashes(m).length,4);
 peer(m,1);
 assert.equal(slashes(m).length,0);
 return {damage:amount,targets:rows.length,checksum:m.checksum()};
});
test("Turned melee, lethal primary, duplicate Battle Fury and Sven's own cleave",()=>{
 const {m,h,main,other}=arena();
 place(m,main,80,80);
 place(m,other,340,340);
 const offAxis=extra(m,main,500);
 send(m,"learn",{arg:1});
 equip(m,h,"I099",null,null,null,null,"I099");
 main.hp=1;
 attack(m,h,main);
 assert.equal(main.hp,0);
 assert.equal(offAxis.hp,offAxis.maxHp);
 const damage=other.maxHp-other.hp;
 const {min,max}=m.stats(h);
 assert(damage%90===0&&damage>=min*90&&damage<=max*90);
 assert.equal(m.events.filter(event=>event.phase==="cleave").length,1);
 assert.equal(slashes(m).length,2);
 peer(m,6);
 return {damage};
});
test("Dropped item, disabled shared form, illusion, blind, allied, structure and ranged attacks do not cleave",()=>{
 for(const mode of ["dropped","shared","illusion","miss","ally","tower","ranged"]){
  const {m,h,main,ally,other}=arena();
  const source=mode==="ranged"?ally:h;
  equip(m,source,"I099");
  if(mode==="dropped")equip(m,source);
  if(mode==="shared"){
   source.inventory[0]={...source.inventory[0],originalId:"I099",id:data.inventoryOrders.profiles.I099.sharedId,owner:ally.id};
   m.syncInventory(source);
  }
  if(mode==="illusion")source.illusion=true;
  if(mode==="miss")assert(applyBlind(m,source,3000,"B02P",{source:main.id,ability:"A049",missBasisPoints:10000}));
  if(mode==="ally")main.team=h.team;
  const target=mode==="tower"?[...m.units.values()].find(u=>u.team===1&&u.role==="tower"):main;
  if(mode==="tower"){target.hp=target.maxHp;target.invulnerable=false;place(m,target,120);}
  const hit=m.launchAttack(source,target);
  if(mode==="ranged")peer(m,hit.at-m.frame);
  if(mode==="miss")assert(hit.miss);
  assert.equal(other.hp,other.maxHp,mode);
  assert.equal(slashes(m).length,0,mode);
 }
});
for(const [id,chance,multiplier]of [["I09C",2000,17500],["I0A3",2500,24000]])test("Critical damage and secondary raw cleave "+id,()=>{
 const {m,h,main,other}=arena();
 equip(m,h,id,"I099");
 let critical;
 for(let i=0;i<60&&!critical;i++){
  main.hp=main.maxHp;
  other.hp=other.maxHp;
  const hit=m.launchAttack(h,main);
  if(hit.critical)critical=hit;
 }
 assert(critical);
 const event=m.events.find(event=>event.kind==="critical"&&event.itemId===id);
 assert.equal(event.multiplierBasisPoints,multiplier);
 assert.equal(event.amount,Math.floor(event.baseAmount*multiplier/10000));
 assert.equal(critical.amount,event.amount);
 assert.equal(other.maxHp-other.hp,Math.round(critical.amount*35/100));
 assert.equal(data.itemCatalog[id].passives[0].chanceBasisPoints,chance);
 peer(m,11);
 return {critical:critical.amount,base:event.baseAmount};
});
test("Maelstrom four jumps, damage and cooldown",()=>{
 const {m,h,main}=arena();
 equip(m,h,"I08P");
 for(let i=0;i<5;i++)extra(m,main,250+i*100,90);
 let hit;
 for(let i=0;i<40&&!hit?.chainLightning;i++){
  main.hp=main.maxHp;
  hit=m.launchAttack(h,main);
 }
 assert.equal(hit?.chainLightning,"I08P");
 for(let i=0;i<12;i++){main.hp=main.maxHp;assert(!m.launchAttack(h,main).chainLightning);}
 const targets=new Set();
 const collect=()=>heroVisuals(m).filter(row=>row.itemId==="I08P"&&row.kind==="lightning").forEach(row=>targets.add(row.target));
 collect();
 const initial=main.hp;
 peer(m,5);
 assert.equal(initial-main.hp,9000);
 collect();
 for(let i=0;i<4;i++){peer(m,5);collect();}
 assert.equal(targets.size,4);
 assert(!h.skillState.attackItems?.chains.length);
 return {targets:targets.size};
});
for(const [key,id,mode]of [["sven","I0M9","I0M9"],["sniper","I0M9","I0ME"],["sven","I0AE","I0AE"],["sniper","I0AE","I0AF"]])test("Aven "+mode,()=>{
 const {m,h,main}=arena(key,"pudge"),venom=id==="I0M9",ranged=key==="sniper";
 equip(m,h,id);
 assert.equal(h.inventory[0].id,mode);
 const hit=m.launchAttack(h,main);
 if(ranged){
  assert(!slowModifiers(main,m.frame).movement.length);
  peer(m,hit.at-m.frame);
 }
 const slow=slowModifiers(main,m.frame);
 assert.deepEqual(slow,{movement:[venom?ranged?400:1200:4500],attack:venom?0:3500});
 assert(effect(m,main,venom?"poisonstingtarget.mdx":"frostdamage.mdx"));
 const duration=venom?80:ranged?60:100;
 if(venom){
  const hp=main.hp;
  peer(m,1);
  assert.equal(hp+((m.frame-m.started)%20===0?m.stats(main).hpRegen:0)-main.hp,225);
  peer(m,78);
 }else peer(m,duration-1);
 assert(slowModifiers(main,m.frame).movement.length);
 peer(m,1);
 assert.deepEqual(slowModifiers(main,m.frame),{movement:[],attack:0});
 return {mode,slow,duration};
});
test("Poison refresh retains the next tick, avoids duplicate damage and rejects immune units",()=>{
 const {m,h,main,other}=arena();
 equip(m,h,"I0M9");
 m.launchAttack(h,main);
 peer(m,10);
 m.launchAttack(h,main);
 peer(m,10);
 const prior=main.hp;
 peer(m,1);
 assert.equal(prior+((m.frame-m.started)%20===0?m.stats(main).hpRegen:0)-main.hp,225);
 assert.equal(main.skillState.slows.filter(row=>row.buff==="B0DM").length,1);
 place(m,other,125,90);
 other.magicImmune=true;
 assert(m.launchAttack(h,other));
 assert(!slowModifiers(other,m.frame).movement.length);
 m.damage(h,main,main.hp+1,"pure");
 peer(m,1);
 assert(!slowModifiers(main,m.frame).movement.length);
});
test("AIcb first hit armor, refresh, building, projectile and impact",()=>{
 const {m,h,main,ally}=arena();
 equip(m,h,"I097");
 assert(effect(m,h,"orbcorruption.mdx"));
 const armor=m.stats(main).armor100;
 const hit=m.launchAttack(h,main);
 assert.equal(m.stats(main).armor100,armor-700);
 assert.equal(main.maxHp-main.hp,armorDamage(hit.amount,armor-700));
 assert(effect(m,main,"orbcorruptionspecialart.mdx"));
 m.launchAttack(h,main);
 assert.equal(m.stats(main).armor100,armor-700);
 const tower=[...m.units.values()].find(u=>u.team===1&&u.role==="tower");
 tower.hp=tower.maxHp;
 tower.invulnerable=false;
 place(m,tower,125);
 const defense=m.stats(tower).armor100;
 m.launchAttack(h,tower);
 assert.equal(m.stats(tower).armor100,defense-700);
 tower.hp=0;
 equip(m,ally,"I097");
 const ranged=m.launchAttack(ally,main);
 assert(ranged.projectile.model.endsWith("orbcorruptionmissile.mdx"));
 peer(m,ranged.at-m.frame);
 equip(m,h);
 assert(!effect(m,h,"orbcorruption.mdx"));
 m.advance(299);
 assert.equal(m.stats(main).armor100,armor-700);
 peer(m,1);
 assert.equal(m.stats(main).armor100,armor);
});
for(const [id,melee,ranged]of [["I051",2000,"I0KA"],["I0JF",2000,"I0KF"],["I0BA",4000,"I0LC"]])test("Assk pre-armor block "+id,()=>{
 const {m,h,main,other}=arena();
 place(m,other,120,60);
 for(const target of [main,other]){
  equip(m,target,id);
  const mode=target===main?ranged:id;
  assert.equal(target.inventory[0].id,mode);
  let count=0;
  for(let n=0;n<30;n++){
   target.hp=target.maxHp;
   const hit=m.launchAttack(h,target);
   if(hit.itemBlock){
    count++;
    assert.equal(hit.itemBlock,target===main?melee/2:melee);
    assert.equal(target.maxHp-target.hp,armorDamage(hit.amount-hit.itemBlock,m.stats(target).armor100));
   }
  }
  assert(id==="I0JF"?count===30:count>0&&count<30,mode);
 }
 peer(m,2);
});
for(const [id,move,attack]of [["I08G",1000,1500],["I09F",1000,1500],["I095",1600,1600]])test("AOae self speed and non-stacking "+id,()=>{
 const {m,h}=arena();
 const normal=m.stats(h);
 equip(m,h,id,"I08G");
 const boosted=m.stats(h);
 assert.deepEqual(speedModifiers(h,m.frame),{move,attack});
 assert.equal(boosted.speed,Math.round(normal.speed*(10000+move)/10000));
 assert(boosted.interval<normal.interval);
 equip(m,h);
 assert.deepEqual(speedModifiers(h,m.frame),{move:0,attack:0});
 assert.equal(m.stats(h).speed,normal.speed);
});
for(const [id,pct,frames]of [["I08H",2000,81],["I095",3200,101],["I0OV",2000,81]])test("Maim on real attack "+id,()=>{
 const {m,h,main}=arena();
 equip(m,h,id);
 let slow;
 for(let n=0;n<55&&!slow;n++){
  main.hp=main.maxHp;
  h.nextAttack=0;
  send(m,"attack",{target:main.id});
  m.advance(h.windup.at-m.frame);
  h.nextAttack=100000;
  slow=main.skillState.slows?.find(e=>e.moveBasisPoints===pct);
 }
 assert(slow);
 assert.equal(slow.until,m.frame+frames);
 assert.equal(slow.attackBasisPoints,pct);
 assert(effect(m,main,"humanbloodknight.mdx"));
 m.advance(frames-1);
 peer(m,1);
 assert(!slowModifiers(main,m.frame).movement.length);
});
for(const [key,id]of [["sven","I08K"],["sniper","I0OX"]])test("A02 ZZO real attack stun "+id,()=>{
 const {m,h,main}=arena(key,"pudge");
 equip(m,h,id);
 for(let n=0;n<75&&!(main.stunUntil>m.frame);n++){
  main.hp=main.maxHp;
  h.nextAttack=0;
  send(m,"attack",{target:main.id});
  m.advance(h.windup.at-m.frame);
  h.nextAttack=100000;
  if(key==="sniper"){
   assert(!(main.stunUntil>m.frame));
   const hit=m.effects.find(row=>row.kind==="attack"&&row.source===h.id);
   m.advance(hit.at-m.frame);
  }
 }
 assert.equal(main.stunUntil,m.frame+28);
 assert.equal(main.stunBuff,"BPSE");
 peer(m,28);
});
test("ZZO excludes Slardar's learned bash",()=>{
 const {m,h,main}=arena("slardar");
 equip(m,h,"I08K");
 send(m,"learn",{arg:2});
 for(let n=0;n<35;n++){
  main.hp=main.maxHp;
  h.nextAttack=0;
  send(m,"attack",{target:main.id});
  m.advance(h.windup.at-m.frame);
  assert.notEqual(main.stunBuff,"BPSE");
  m.advance(36);
 }
});
test("Javelin Z3O physical proc at attack start",()=>{
 const {m,h,main}=arena();
 equip(m,h,"I055");
 let proc=0;
 for(let i=0;i<90&&!proc;i++){
  h.nextAttack=0;
  main.hp=main.maxHp;
  send(m,"attack",{target:main.id});
  assert(h.windup);
  proc=main.maxHp-main.hp;
  send(m,"stop");
 }
 assert.equal(proc,armorDamage(4000,m.stats(main).armor100));
 return {proc};
});
test("Heart HWO melee and ranged cooldowns, normal creeps ignored",()=>{
 const {m,h,main}=arena();
 m.advance(140);
 for(const hero of [h,main]){
  const foe=hero===h?main:h;
  equip(m,hero,"I0A9");
  const normal=data.heroes[hero.key].hpRegenHundredths+m.stats(hero).STR*3;
  const regen=normal+Math.round(hero.maxHp*2/100);
  assert.equal(m.stats(hero).hpRegen,regen);
  m.damage(foe,hero,200,"pure");
  m.advance(7);
  assert.equal(m.stats(hero).hpRegen,regen);
  m.damage(foe,hero,201,"pure");
  peer(m,7);
  assert.equal(hero.inventory[0].id,"I0KL");
  assert.equal(m.stats(hero).hpRegen,normal);
  m.advance((hero===h?80:120)-8);
  assert.equal(m.stats(hero).hpRegen,normal);
  peer(m,8);
  assert.equal(hero.inventory[0].id,"I0A9");
  assert.equal(m.stats(hero).hpRegen,regen);
 }
});
test("Ordinary creep attacks do not disable Heart",()=>{
 const {m,h}=arena();
 m.advance(140);
 equip(m,h,"I0A9");
 const creep=[...m.units.values()].find(u=>u.kind==="creep"&&u.team===1);
 if(!creep)m.spawnWave();
 const source=creep??[...m.units.values()].find(u=>u.kind==="creep"&&u.team===1);
 m.damage(source,h,301,"pure");
 peer(m,7);
 assert.equal(h.inventory[0].id,"I0A9");
});
function icons(m,unit,expected){
 if(report.fixture)return;
 const rows=visibleBuffs(m,unit,unit.actor??0);
 for(const [buff,tail]of Object.entries(expected)){
  const row=rows.find(entry=>entry.id===buff);
  assert(row?.name&&row.icon.endsWith(tail)&&manifest.assets[row.icon],buff);
 }
}
for(const [id,buff,tail]of [["I0M9","B0DM","btnorbofvenom.blp"],["I095","B08N","btnspell_holy_blessingofstrength.blp"],["I097","BIcb","btnability_gouge.blp"]])test("Original status icon "+buff,()=>{
 const {m,h,main}=arena();
 equip(m,h,id);
 for(let n=0;n<55&&!main.skillState.buffs?.includes(buff);n++){
  main.hp=main.maxHp;
  h.nextAttack=0;
  send(m,"attack",{target:main.id});
  m.advance(h.windup.at-m.frame);
  h.nextAttack=100000;
 }
 assert(main.skillState.buffs?.includes(buff));
 icons(m,main,{[buff]:tail});
 m.advance(305);
 assert(!visibleBuffs(m,main,main.actor).some(row=>row.id===buff));
});
test("Headdress aura 750 and owner death",()=>{
 const {m,h,main,ally}=arena();
 place(m,ally,750);
 const outside=extra(m,h,750),ancient=extra(m,h,250,25,{unitTypes:["ancient"]});
 outside.x++;
 const before=m.stats(ally).hpRegen,foe=m.stats(main).hpRegen,creep=m.stats(outside).hpRegen;
 equip(m,h,"I063","I063");
 assert.equal(m.stats(ally).hpRegen,before+300);
 assert.equal(m.stats(main).hpRegen,foe);
 assert.equal(m.stats(outside).hpRegen,creep);
 assert.equal(m.stats(ancient).hpRegen,creep);
 icons(m,ally,{B023:"btninv_helmet_17.blp"});
 ally.hp-=3000;
 peer(m,20);
 assert.equal(ally.hp,ally.maxHp-3000+before+300);
 m.damage(main,h,h.hp+1,"pure");
 assert.equal(m.stats(ally).hpRegen,before);
 peer(m,3);
});
test("Vladmir melee lifesteal and ranged damage, best of shared aura buffs",()=>{
 const {m,h,main,ally}=arena();
 const base=m.stats(ally);
 equip(m,h,"I067");
 assert.equal(m.stats(ally).armor100,base.armor100+200);
 equip(m,h,"I067","I0BG","I0BG");
 const raised=m.stats(ally);
 assert.equal(raised.armor100,base.armor100+500);
 assert.equal(raised.manaRegen,base.manaRegen+80);
 const added=Math.round((base.min+base.max)*15/200);
 assert.equal(raised.min,base.min+added);
 assert.equal(raised.max,base.max+added);
 icons(m,h,{B075:"btncloakofflames.blp",B07O:"btncloakofflames.blp"});
 assert(effect(m,h,"brilliance.mdx")&&effect(m,h,"devotionaura.mdx"));
 h.hp-=20000;
 const hp=h.hp;
 m.launchAttack(h,main);
 const damage=main.maxHp-main.hp;
 assert.equal(h.hp-hp,Math.floor(damage*16/100));
 assert(effect(m,h,"vampiricauratarget.mdx"));
 ally.hp-=10000;
 const prev=ally.hp;
 const shot=m.launchAttack(ally,main);
 peer(m,shot.at-m.frame);
 assert.equal(ally.hp,prev);
 assert(!effect(m,ally,"vampiricauratarget.mdx"));
 equip(m,h,"I067");
 assert.equal(m.stats(ally).armor100,base.armor100+200);
 assert.equal(m.stats(ally).manaRegen,base.manaRegen+65);
 assert.equal(m.stats(ally).min,base.min);
 peer(m,40);
 assert(!effect(m,h,"vampiricauratarget.mdx"));
 return {damage,added};
});
test("Assault Cuirass positive and negative armor on buildings, speed, edge and owner art",()=>{
 const {m,h,main,ally,other}=arena();
 const towers=[0,1].map(team=>[...m.units.values()].find(u=>u.team===team&&u.role==="tower"));
 for(const [i,tower]of towers.entries()){
  tower.hp=tower.maxHp;
  tower.invulnerable=false;
  place(m,tower,600,200*i);
 }
 place(m,ally,900);
 place(m,other,900,-1);
 const defenses=[h,main,ally,other,...towers].map(u=>m.stats(u).armor100);
 equip(m,h,"I0BJ");
 const compare=values=>assert.deepEqual([h,main,ally,other,...towers].map((unit,n)=>m.stats(unit).armor100-defenses[n]),values);
 compare([1500,-500,500,0,500,-500]);
 assert.equal(speedModifiers(ally,m.frame).attack,2000);
 assert.equal(speedModifiers(towers[0],m.frame).attack,0);
 assert.equal(speedModifiers(main,m.frame).attack,0);
 assert(effect(m,h,"swiftnessaura.mdx"));
 assert(effect(m,main,"generalauratarget.mdx"));
 icons(m,main,{B03E:"btninv_chest_chain_14.blp"});
 icons(m,ally,{B07Q:"btninv_chest_chain_14.blp",B0GP:"btninv_chest_chain_14.blp"});
 peer(m,2);
 ally.x++;
 peer(m,1);
 compare([1500,-500,0,0,500,-500]);
 equip(m,h);
 compare([0,0,0,0,0,0]);
 assert(!effect(m,h,"swiftnessaura.mdx"));
});
test("Registered assets and immutable item catalog",()=>{
 if(!report.fixture)for(const item of Object.values(data.itemCatalog))for(const path of item.attack?.effects??[])assert(manifest.assets[path],item.name+" "+path);
 assert.equal(before,digest(JSON.stringify(data.itemCatalog)));
});
report.passed=report.failures.length===0;
await writeFile(new URL(report.fixture?"fixture.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,failures:report.failures.map(f=>[f.name,f.error.slice(0,115)]),checkpoints:report.checkpoints,frames:report.peerFrames,operations:report.operations,maxBytes:report.maxBytes}));
if(!report.passed)process.exitCode=1;

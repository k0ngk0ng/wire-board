import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/templar-assassin/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated"),key="templarAssassin",actor=2,playerTeams=[0,1,0,1,1];
const report={passed:false,isolatedRegistration:isolated,nativeRuntimeObserved:false,playerTeams,actor,replayFrames:0,maxOperationBytes:0,commands:0,cases:[],failures:[]};
function run(name,fn){
 try{fn();report.cases.push(name);}
 catch(error){report.failures.push({name,stack:error.stack});}
}
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==registry)return result;
   const source=Buffer.from(result.source).toString();
   if(/\btemplarAssassin\s*:\s*templarAssassinKit\b/.test(source))return result;
   assert(source.includes("export const heroKeys="));
   return {...result,source:'import {templarAssassinKit}from "./templar-assassin.mjs";\n'+source.replace("export const heroKeys=","kits.templarAssassin=templarAssassinKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes,armorDamage}=await import("../shared/combat-rules.mjs");
 const {heroKit,heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 const {canIssueAbilityOrder}=await import("../shared/ability-orders.mjs");
 const {slowModifiers}=await import("../shared/skill-modifiers.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 Object.assign(report,{ruleVersion,combatSha256:createHash("sha256").update(raw).digest("hex"),heroCount:Object.keys(data.heroes).length});
 if(isolated){
  const candidate=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes[key]=candidate.hero;
  Object.assign(data.abilities,candidate.abilities);
  Object.assign(data.summonedUnits,candidate.summonedUnits);
 }
 assert(heroes.includes(key)&&data.heroes[key]?.id==="E01Y","E01Y missing from the real roster or combat archive");
 assert.equal(heroKit(key),(await import("../shared/hero-kits/templar-assassin.mjs")).templarAssassinKit);
 function send(match,type,fields={}){
  const seat=fields.actor??actor;
  const bytes=encodeOperation({actor:seat,type,...fields,frame:match.frame+1,sequence:match.sequences[seat]+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)));
  report.commands++;
  match.advance();
 }
 function fixture(ranks){
  const match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [seat,name]of ["sven","sniper",key,"lina","zeus"].entries())send(match,"pick",{actor:seat,arg:heroes.indexOf(name)});
  const hero=match.hero(actor),target=match.hero(1),ally=match.hero(0),line=match.hero(3),side=match.hero(4);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const [unit,x,y]of [[hero,-960,832],[target,-850,832],[line,-650,832],[side,-520,1100],[ally,-570,832]]){
   Object.assign(unit,worldPoint(x,y),{level:16,points:15,order:{type:"hold"},idleAggro:false,nextAttack:unit===hero?0:100000});
   match.updateVitals(unit);
   unit.hp=unit.maxHp;
   unit.mana=unit.maxMana;
  }
  match.unitBodies.invalidate();match.vision.update(match,true);
  for(const [slot,count]of ranks.entries())for(let i=0;i<count;i++)send(match,"learn",{arg:slot});
  assert.deepEqual(hero.skills,ranks);
  match.advance(21-match.frame+match.started);
  return {match,hero,ally,target,line,side};
 }
 function replay(match,frames){
  assert(Number.isSafeInteger(frames)&&frames>=0);
  const peer=new DotaMatch(grid,data,"duel");peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(match.checksum(),peer.checksum());
  for(let n=0;n<frames;n++){
   match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());
   report.replayFrames++;
  }
 }
 function cast(match,hero,slot,xy){
  const prior=match.eventId;
  send(match,xy?"groundCast":"cast",xy?{arg:slot,x:xy[0],y:xy[1]}:{arg:slot,target:0});
  for(let i=0;i<30;i++){
   const event=match.events.find(value=>value.n>prior&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);
   if(event)return event;
   match.advance();
  }
  assert.fail("cast did not reach effect: "+slot);
 }
 function launch(match,hero,target){
  send(match,"attack",{target:target.id});
  assert.equal(hero.windup?.type,"attack");
  replay(match,hero.windup.at-match.frame);
  const shot=match.effects.find(hit=>hit.kind==="attack"&&hit.source===hero.id&&hit.target===target.id);
  assert(shot?.projectile?.speed===900,"missing original ranged attack");
  return shot;
 }
 function deploy(match,hero,xy){
  const event=cast(match,hero,3,xy),id=hero.skillState.templarAssassin.traps.at(-1);
  const trap=match.units.get(id);
  assert.equal(trap.key,"e020");
  assert.equal(trap.ownerActor,actor);
  assert.equal(trap.ownerHeroId,hero.id);
  assert.equal(trap.bornAt,event.frame);
  assert.deepEqual([trap.x,trap.y],xy.map(value=>value*256));
  assert.equal(match.stats(trap).max,0);
  assert.equal(match.stats(trap).speed,0);
  return trap;
 }
 run("seat two, all fifteen ranks and separate T command",()=>{
  const {match,hero}=fixture([4,4,4,3]);
  assert.equal(hero.points,0);assert.equal(hero.properName,"Lanaya");
  assert.equal(match.stats(hero).range,380);
  assert.equal(match.rank(hero,5).rank,1);
  assert(canIssueAbilityOrder(match,hero,5));
  assert(!match.canCast(hero,2));
  assert(!match.canCast(hero,5));
  const fresh=fixture([0,0,0,0]);
  assert(!canIssueAbilityOrder(fresh.match,fresh.hero,5));
  replay(match,8);
 });
 run("four Refraction ranks, separate bonus and defense pools, QGI and expiration",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target}=fixture([rank,0,0,0]),baseStats=match.stats(hero),mana=hero.mana;
   const event=cast(match,hero,0),shield=hero.skillState.templarAssassin.refraction;
   assert.equal(hero.cooldowns[0]-event.frame,340);
   assert.equal(mana-hero.mana,10000);
   assert.deepEqual([shield.prevention,shield.attacks],[rank+2,rank+2]);
   assert.equal(match.stats(hero).min-baseStats.min,20*rank);
   assert.equal(match.stats(hero).max-baseStats.max,20*rank);
   const hp=hero.hp;
   for(const amount of [499,500])match.damage(target,hero,amount,"pure");
   assert.equal(hero.hp,hp-999);assert.equal(shield.prevention,rank+2);
   match.damage(target,hero,501,"pure");
   assert.equal(hero.hp,hp-999);assert.equal(shield.prevention,rank+1);
   assert(heroVisuals(match).some(entry=>entry.attachment==="right hand"));
   hero.hp=hp;
   match.damage(target,hero,501,"pure");
   assert.equal(hero.hp,hp-501);replay(match,1);assert.equal(hero.hp,hp);
   assert.equal(shield.attacks,rank+2);
   const shot=launch(match,hero,target);
   assert(shot.amount>=(baseStats.min+20*rank)*100);
   assert.equal(shield.attacks,rank+1);assert.equal(shield.prevention,rank);
   send(match,"stop");
   hero.idleAggro=false;hero.target=0;
   replay(match,event.frame+340-match.frame);
   assert.equal(hero.skillState.templarAssassin.refraction,null);
   assert.equal(match.stats(hero).min,baseStats.min);
  }
 });
 run("Meld at each rank, break on attack and ten second physical armor penalty",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target}=fixture([0,rank,0,0]),mana=hero.mana,armor=match.stats(target).armor100;
   const event=cast(match,hero,1);
   assert.equal(hero.cooldowns[1]-event.frame,140);assert.equal(mana-hero.mana,5000);
   assert(match.isInvisible(hero));assert(!match.visibleTo(1,hero));
   assert(heroVisuals(match).some(entry=>entry.model.endsWith("purpleaura.mdx")));
   replay(match,2);
   const shot=launch(match,hero,target);
   assert(!match.isInvisible(hero));
   assert.equal(match.stats(target).armor100,armor);
   const hp=target.hp;
   replay(match,shot.at-match.frame);
   const first=armorDamage(shot.amount,armor),second=armorDamage(5000*rank,armor-200*rank);
   assert.equal(hp-target.hp,first+second);
   assert.equal(match.stats(target).armor100,armor-200*rank);
   assert(match.events.some(entry=>entry.kind==="meldStrike"&&entry.text===String(50*rank)));
   send(match,"stop");hero.idleAggro=false;hero.target=0;
   replay(match,shot.at+199-match.frame);assert.equal(match.stats(target).armor100,armor-200*rank);
   replay(match,1);assert.equal(match.stats(target).armor100,armor);
  }
 });
 run("Meld periodic movement and spell interruption remove the concealed attack",()=>{
  const {match,hero}=fixture([0,1,0,0]);
  const event=cast(match,hero,1);
  send(match,"move",{x:-1060,y:832});replay(match,event.frame+3-match.frame);assert(match.isInvisible(hero));
  replay(match,1);assert(!match.isInvisible(hero));
  const other=fixture([1,1,0,0]);
  cast(other.match,other.hero,1);send(other.match,"cast",{arg:0});
  assert(!other.match.isInvisible(other.hero));replay(other.match,8);
 });
 run("four Psi Blades ranks spill resolved damage behind the target but never onto allies",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target,line,side,ally}=fixture([0,0,rank,0]);
   assert.equal(match.stats(hero).range,140+rank*60);
   const shot=launch(match,hero,target),hp=line.hp,ordinary=target.hp;
   replay(match,shot.at-match.frame);
   assert(ordinary>target.hp);
   assert.equal(hp-line.hp,ordinary-target.hp);
   assert.equal(side.hp,side.maxHp);assert.equal(ally.hp,ally.maxHp);
   assert(heroVisuals(match).some(entry=>entry.attachment==="chest"&&entry.target===line.id));
  }
 });
 run("BO4 strict damage threshold, AW4 transverse fixed-point neighbors, disjoint and excluded units",()=>{
  for(const delta of [-1,0,1]){
   const {match,hero,target,line,side}=fixture([0,0,2,0]);
   line.y=target.y+105*128+delta;
   Object.assign(side,worldPoint(-690,832),{abilities:["A04R"]});
   send(match,"attack",{target:target.id});
   const hp=line.hp;
   for(const amount of [99,100])match.damage(hero,target,amount,"pure");
   assert.equal(line.hp,hp);
   match.damage(hero,target,101,"pure");
   assert.equal(hp-line.hp,delta>0?0:101);
   assert.equal(side.hp,side.maxHp);
   match.damage(hero,target,501,"pure");assert.equal(hp-line.hp,delta>0?0:101);
   replay(match,4);
  }
  const {match,hero,target,line}=fixture([0,1,1,0]);
  cast(match,hero,1);
  const shot=launch(match,hero,target);
  target.disjointGeneration++;
  send(match,"stop");hero.idleAggro=false;hero.target=0;
  replay(match,shot.at+40-match.frame);
  assert.equal(match.stats(target).armor100,match.blueprint(target).armorBaseHundredths+match.stats(target).AGI*match.blueprint(target).armorPerAgilityHundredths);
  assert.equal(line.hp,line.maxHp);
 });
 run("trap ranks and limits preserve oldest-live removal and owner identities",()=>{
  for(let rank=1;rank<=3;rank++){
   const {match,hero,target}=fixture([0,0,0,rank]),limit=3*rank+2,first=deploy(match,hero,[-870,832]);
   assert.equal(hero.cooldowns[3]-first.bornAt,[220,160,100][rank-1]);
   assert(!match.canAttack(first,target));
   replay(match,39);assert(!match.isInvisible(first));replay(match,1);assert(match.isInvisible(first));
   assert(!match.visibleTo(1,first));
   first.skillState.trueSightReveals=[{team:1,until:match.frame+2}];
   assert(match.visibleTo(1,first));replay(match,2);assert(!match.visibleTo(1,first));
   for(let n=1;n<=limit;n++){
    match.advance(hero.cooldowns[3]-match.frame);
    deploy(match,hero,[-870+n*32,832]);
    if(n<limit)assert(match.units.has(first.id));
   }
   const ids=hero.skillState.templarAssassin.traps;
   assert.equal(ids.length,limit);assert(!match.units.has(first.id));
   const killed=match.units.get(ids[0]);
   match.damage(target,killed,killed.hp+100,"pure");
   assert.equal(hero.skillState.templarAssassin.traps.length,limit-1);
   replay(match,8);
  }
 });
 run("strict one-to-four second trap thresholds, radius 400, no mana burn and independent T cooldown",()=>{
  for(const age of [1,19,20,21,39,40,41,59,60,61,79,80,81]){
   const {match,hero,target,line,side,ally}=fixture([0,0,0,1]),mana=hero.mana;
   const trap=deploy(match,hero,[-870,832]);
   assert.equal(mana-hero.mana,1500);
   Object.assign(line,worldPoint(-470,832));
   Object.assign(side,worldPoint(-470,832));side.x++;
   replay(match,age-1);
   const targetMana=target.mana;
   send(match,"abilityOrder",{arg:5});
   const amount=3000+[20,40,60,80].filter(n=>age>n).length*500;
   assert.equal(match.frame-trap.bornAt,age);
   assert.equal(hero.cooldowns[4],match.frame+10);
   assert(!match.units.has(trap.id));
   assert.equal(target.mana,targetMana);
   assert.deepEqual(slowModifiers(target,match.frame).movement,[amount]);
   assert.deepEqual(slowModifiers(line,match.frame).movement,[amount]);
   assert.deepEqual(slowModifiers(side,match.frame).movement,[]);
   assert.deepEqual(slowModifiers(ally,match.frame).movement,[]);
   assert(heroVisuals(match).some(entry=>entry.kind==="ground"&&entry.model.endsWith("tomeofretrainingcaster.mdx")));
   replay(match,99);assert.deepEqual(slowModifiers(target,match.frame).movement,[amount]);
   replay(match,1);assert.deepEqual(slowModifiers(target,match.frame).movement,[]);
  }
 });
 run("nearest owned trap only and legal computer action",()=>{
  const {match,hero}=fixture([4,4,4,3]);
  const far=deploy(match,hero,[-600,832]);
  match.advance(hero.cooldowns[3]-match.frame);
  const near=deploy(match,hero,[-870,832]);
  send(match,"abilityOrder",{arg:5});
  assert(match.units.has(far.id)&&!match.units.has(near.id));
  assert(!canIssueAbilityOrder(match,hero,5));
  replay(match,10);assert(canIssueAbilityOrder(match,hero,5));
  const op=computerOrder(match,actor);
  assert.equal(op.actor,actor);
  assert(["abilityOrder","cast","groundCast"].includes(op.type));
  send(match,op.type,op);replay(match,8);
 });
 run("owner-only A0RQ targets one exact trap and leaves the hero T cooldown untouched",()=>{
  const {match,hero,ally}=fixture([0,0,0,3]),kit=heroKit(key);
  const far=deploy(match,hero,[-600,832]);
  match.advance(hero.cooldowns[3]-match.frame);
  const near=deploy(match,hero,[-870,832]);
  assert.deepEqual(kit.ownedAbility(match,hero,far),{abilityId:"A0RQ",command:0});
  assert.equal(kit.ownedAbility(match,hero,structuredClone(far)),null);
  assert.equal(kit.ownedAbility(match,ally,far),null);
  assert.equal(kit.onOwnedAbilityOrder(match,hero,near,1),false);
  assert.equal(kit.onOwnedAbilityOrder(match,ally,far,0),false);
  if(isolated&&!process.argv.includes("--transport")){
   assert(kit.onOwnedAbilityOrder(match,hero,far,0));
   report.unitCommandVerified=false;
  }else{
   const encoded=encodeOperation({type:"unitAbilityOrder",arg:0,unit:far.id,actor:0,frame:match.frame+1,sequence:match.sequences[0]+1});
   assert.equal(encoded.byteLength,16);
   assert(!match.apply(decodeOperation(encoded)));
   send(match,"unitAbilityOrder",{unit:far.id,arg:0});
   report.unitCommandVerified=true;
  }
  assert(match.units.has(near.id)&&!match.units.has(far.id));
  assert.equal(kit.onOwnedAbilityOrder(match,hero,far,0),false);
  assert.equal(hero.cooldowns[4],0);
  send(match,"abilityOrder",{arg:5});
  assert(!match.units.has(near.id));
  replay(match,8);
 });
 run("persistent original defense and trap slow visuals restore at their stand boundaries",()=>{
  const {match,hero}=fixture([1,0,0,1]);
  const shield=data.abilities.A1EA.shieldBuff.model,slow=data.abilities.A0RP.slow.buff.model;
  const sequence=path=>heroVisuals(match).find(entry=>entry.model===path)?.sequence;
  cast(match,hero,0);
  replay(match,15);assert.equal(sequence(shield),"birth");
  replay(match,1);assert.equal(sequence(shield),"stand");
  deploy(match,hero,[-870,832]);send(match,"abilityOrder",{arg:5});
  replay(match,2);assert.equal(sequence(slow),"birth");
  replay(match,1);assert.equal(sequence(slow),"stand");
 });
 report.passed=!report.failures.length&&report.maxOperationBytes<=20;
}finally{
 const filename=isolated?(process.argv.includes("--transport")?"match-isolated-transport.json":"match-isolated.json"):"match.json";
 await writeFile(new URL(filename,out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
assert(report.passed);

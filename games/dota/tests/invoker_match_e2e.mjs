import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/invoker/",base);
const isolated=process.argv.includes("--isolated");
const name=isolated?"match-isolated":"match";
await mkdir(out,{recursive:true});
const report={passed:false,isolatedRegistration:isolated,nativeRuntimeObserved:false,scope:"Original ability data, encoded Match operations, hero AI, ability effects and JSON replay with arranged level, health and positions",cases:[],ranks:[],maxOperationBytes:0,replayFrames:0};
try {
  if(isolated){
    const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
    registerHooks({load(url,context,next){
      const result=next(url,context);
      if(url!==registry)return result;
      const source=Buffer.from(result.source).toString();
      if(source.includes("invoker:"))return result;
      assert(source.includes("export const heroKeys="));
      return {...result,source:'import {invokerKit} from "./invoker.mjs";\n'+source.replace("export const heroKeys=","kits.invoker=invokerKit;\nexport const heroKeys=")};
    }});
  }
  const {DotaMatch}=await import("../shared/match.mjs");
  const {heroes}=await import("../shared/combat-rules.mjs");
  const {heroKit}=await import("../shared/hero-kits/registry.mjs");
  const {computerOrder}=await import("../shared/opponent.mjs");
  const {ticks,worldPoint}=await import("../shared/simulation-units.mjs");
  const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
  const {isDisarmed}=await import("../shared/disarm.mjs");
  const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
  const {isPaused}=await import("../shared/status.mjs");
  const {abilityAvailable,spellCommands,spellTarget}=await import("../shared/ability-commands.mjs");
  const {clearAbilityCooldown}=await import("../shared/cooldowns.mjs");
  const {slowModifiers,speedModifiers}=await import("../shared/skill-modifiers.mjs");
  const input=process.argv.find(value=>value.endsWith("combat.json"));
  const combat=await readFile(input?pathToFileURL(input):new URL("assets/combat.json",base));
  const data=JSON.parse(combat),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  report.combatSha256=createHash("sha256").update(combat).digest("hex");
  if(isolated){
    const kit=JSON.parse(await readFile(new URL("data.json",out)));
    data.heroes.invoker=kit.hero;
    Object.assign(data.abilities,kit.abilities);
    for(const [id,unit] of Object.entries(kit.summonedUnits)){
      data.summonedUnits[id]={...data.summonedUnits[id],...unit};
    }
  }
  const teams=[0,0,1,1];
  let capture=null;
  function send(match,actor,type,fields={}){
    const packet=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    report.maxOperationBytes=Math.max(report.maxOperationBytes,packet.byteLength);
    if(capture)capture.push(Buffer.from(packet).toString("base64"));
    assert(match.apply(decodeOperation(packet)));
  }
  function fixture(skills=[7,7,7,4],mage="invoker"){
    const match=new DotaMatch(grid,data,"duel",{playerTeams:teams});
    for(const [actor,key] of ["sven",mage,"sniper","lina"].entries()){
      assert(heroes.includes(key),"unregistered "+key);
      send(match,actor,"pick",{arg:heroes.indexOf(key)});
      match.advance();
    }
    for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
    for(const unit of match.players){
      Object.assign(unit,worldPoint([-1080,-960,-750,-420][unit.actor],832),{level:25,points:0,gold:0,order:{type:"hold"},idleAggro:false});
      match.updateVitals(unit);
      unit.hp=unit.maxHp=2000000;
      unit.mana=unit.maxMana=1000000;
    }
    const [ally,hero,target,other]=match.players;
    hero.skills=[...skills];
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    return {match,hero,target,ally,other};
  }
  function replay(match,count){
    const peer=new DotaMatch(grid,data,"duel",{playerTeams:teams});
    peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
    let previous=match.eventId;
    const events=[];
    for(let step=0;step<count;step++){
      match.advance();
      peer.advance();
      assert.equal(match.checksum(),peer.checksum());
      events.push(...match.events.filter(event=>event.n>previous));
      previous=match.eventId;
      report.replayFrames++;
    }
    return events;
  }
  const {commandButtons}=await import("./invoker_hud_fixture.mjs");
  const scene=JSON.parse(await readFile(new URL("assets/scene.json",base)));
  const kit=heroKit("invoker");
  const spells=["WWW","QWW","WWE","QQW","QWE","WEE","QEE","QQE","EEE","QQQ"];
  const ids=["A0VS","A0VK","A0VQ","A0XL","A0VM","A0VN","A0VO","A0VP","A0VG","A0VZ"];
  assert(kit&&data.heroes.invoker);
  function ready(match,hero){
    return spellCommands(match,hero).filter(entry=>entry.command>=5&&abilityAvailable(match,hero,entry.command)).sort((a,b)=>kit.abilityPresentation(match,hero,a.command).button[0]-kit.abilityPresentation(match,hero,b.command).button[0]).map(entry=>entry.command);
  }
  function cast(match,hero,slot,target=null){
    const mode=spellTarget(match,hero,slot);
    if(mode==="point")send(match,hero.actor,"groundCast",{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)});
    else send(match,hero.actor,"cast",{arg:slot,target:mode==="unit"?target.id:0});
    for(let step=0;step<5;step++){
      const event=replay(match,1).find(e=>e.kind==="cast"&&e.skill===slot&&e.source===hero.id);
      if(event){if(!capture)hero.idleAggro=false;return event.frame;}
    }
    assert.fail("cast did not fire "+JSON.stringify({slot,frame:match.frame,hp:hero.hp,mana:hero.mana,ready:ready(match,hero),order:hero.order,windup:hero.windup,events:match.events.slice(-4)}));
  }
  function invoke(match,hero,combo){
    for(const letter of combo)cast(match,hero,"QWE".indexOf(letter));
    return cast(match,hero,3);
  }
  function setup(combo,skills=[7,7,7,4]){
    const game=fixture(skills);
    invoke(game.match,game.hero,combo);
    assert.equal(ready(game.match,game.hero)[0],5+spells.indexOf(combo));
    return game;
  }
  for(let slot=0;slot<4;slot++){
    const {match,hero}=fixture([0,0,0,0]);
    hero.points=25;
    assert(!match.command({actor:1,type:"learn",arg:4}));
    const buttons=await commandButtons(match,hero,scene,()=>{},"learn");
    assert(!buttons.some(button=>button.dataset.command==="learn-4"));
    for(const [index,level] of (slot===3?[2,7,12,17]:[1,3,5,7,9,11,13]).entries()){
      hero.level=level-1;
      assert(!match.command({actor:1,type:"learn",arg:slot}));
      hero.level=level;
      const attr=["STR","AGI","INT"][slot],before=match.stats(hero);
      send(match,1,"learn",{arg:slot});
      replay(match,1);
      assert.equal(hero.skills[slot],index+1);
      if(attr)assert.equal(match.stats(hero)[attr],before[attr]+2);
    }
    assert(!match.command({actor:1,type:"learn",arg:slot}));
  }
  report.cases.push("all 25 rank restrictions, permanent stat grants, no attribute command or extra HUD button");
  {
    const {match,hero}=fixture();
    cast(match,hero,3);
    assert.deepEqual(ready(match,hero),[]);
    send(match,1,"move",{x:-1460,y:832});
    replay(match,1);
    for(const slot of [0,0,0])cast(match,hero,slot);
    assert.equal(hero.order?.type,"move");
    match.clearOrder(hero);
    hero.hp=hero.maxHp-50000;
    const pulse=replay(match,20).filter(e=>e.kind==="invokerQuas");
    assert.equal(pulse.length,1);
    assert.equal(pulse[0].amount,2100);
    const base=match.stats(hero);
    for(const slot of [1,1,1])cast(match,hero,slot);
    assert.deepEqual(speedModifiers(hero,match.frame),{move:2100,attack:4200});
    assert(match.stats(hero).speed>base.speed&&match.stats(hero).interval<base.interval);
    for(const slot of [2,2,2])cast(match,hero,slot);
    assert.equal(match.stats(hero).min,base.min+63);
    assert.equal(match.stats(hero).max,base.max+63);
    for(const slot of [0,1,2])cast(match,hero,slot);
    assert.equal(match.stats(hero).min,base.min+21);
    const keys=hero.skillState.nativeIntegers;
    assert.deepEqual([keys[3010],keys[3011],keys[3012]],[1093808471,1093808472,1093808470]);
    assert.deepEqual([keys[3013],keys[3014],keys[3015]],[1,1,1]);
    assert.deepEqual(speedModifiers(hero,match.frame),{move:700,attack:1400});
    const visuals=kit.visuals(match,hero).filter(v=>v.attachment?.startsWith("sprite,"));
    assert.deepEqual(visuals.map(v=>v.attachment),["sprite,first","sprite,second","sprite,third"]);
    assert.equal(new Set(visuals.map(v=>v.model)).size,3);
    hero.inventory[0]=match.itemRules.newEntry("I0LV",0);
    match.syncInventory(hero);
    const enhanced=kit.visuals(match,hero).filter(v=>v.attachment?.startsWith("sprite,"));
    assert.equal(enhanced.length,3);
    assert(enhanced.every(v=>v.model.includes("scepter")));
  }
  report.cases.push("non-interrupting orbs, resettable Quas pulses, 21-level Wex and Exort, mixed sprite attachment swap");
  for(const enhanced of [false,true])for(let rank=1;rank<=4;rank++){
    const {match,hero}=fixture([1,1,1,rank]);
    if(enhanced){
      hero.inventory[0]=match.itemRules.newEntry("I0LV",0);
      match.syncInventory(hero);
    }
    const mana=hero.mana,at=invoke(match,hero,"QWE");
    assert.equal(mana-hero.mana,enhanced?0:rank*2000);
    assert.equal(hero.cooldowns[3]-at,20*(enhanced?[16,8,4,2]:[22,17,12,5])[rank-1]);
    assert.deepEqual(ready(match,hero),[9]);
    assert(!match.canCast(hero,3));
    report.ranks.push({rank,enhanced});
  }
  for(const [index,combo] of spells.entries()){
    const {match,hero}=fixture();
    invoke(match,hero,[...combo].reverse().join(""));
    assert.deepEqual(ready(match,hero),[5+index]);
    assert.equal(spellCommands(match,hero).find(value=>value.command===index+5).abilityId,ids[index]);
  }
  report.cases.push("normal and A1GU invocation costs, duplicate counts and all ten reversed recipes");
  for(const rank of [1,7]){
    const {match,hero,target,other}=setup("WWW",[1,rank,1,4]);
    other.magicImmune=true;
    hero.mana=500000;
    const point={x:target.x,y:target.y};
    const at=cast(match,hero,5,point);
    const unit=[...match.units.values()].find(u=>u.key==="e01M");
    const previous=target.mana;
    assert(!replay(match,58).some(e=>e.kind==="invokerEmpHit"));
    assert.equal(Number(unit.definition.modelScale),4);
    const hits=replay(match,1).filter(e=>e.kind==="invokerEmpHit");
    assert.equal(hits.length,1);
    assert.equal(hits[0].frame,at+59);
    assert.equal(hits[0].target,target.id);
    assert.equal(previous-target.mana,rank*7500+2500);
    assert.equal(target.maxHp-target.hp,(rank*7500+2500)/2);
    assert.equal(hits[0].restored,(rank*7500+2500)/2);
    assert(!match.units.has(unit.id));
    assert(kit.visuals(match,hero).some(e=>e.model===data.summonedUnits.e01O.model));
  }
  report.cases.push("EMP charge through strict 2.9 seconds and current mana, life and caster refund");
  for(const rank of [1,7]){
    const {match,hero,target}=setup("QWW",[rank,rank,1,4]);
    const at=cast(match,hero,6,target);
    replay(match,1);
    assert(isPaused(match,target)&&target.invulnerable);
    assert(hasUnitAbility(match,target,"Bcyc"));
    assert.equal(match.damage(hero,target,1000,"pure"),0);
    replay(match,4);
    assert.equal(target.skillState.nativeFlyHeightFixed,18470);
    const events=replay(match,60);
    const land=events.find(e=>e.kind==="invokerLand"&&e.target===target.id);
    assert.equal(land.sourceAtUs,at*50000+25000+(rank===1?800000:2500000));
    assert.equal(land.amount,(70+45*rank)*75);
    assert(!isPaused(match,target)&&!target.invulnerable);
    assert.equal(target.skillState.nativeFlyHeightFixed,0);
    assert.equal(events.filter(e=>e.kind==="invokerLand"&&e.target===target.id).length,1);
  }
  report.cases.push("Tornado single airborne hit, native flight track, landing damage, invulnerability and cleanup");
  {
    const {match,hero,ally,target}=setup("WWE",[1,3,6,4]);
    const stats=match.stats(ally);
    assert(!match.canCast(hero,7,target)&&match.canCast(hero,7,hero));
    cast(match,hero,7,ally);
    assert.equal(match.stats(ally).min,stats.min+70);
    assert.equal(speedModifiers(ally,match.frame).attack,4000);
    assert(kit.visuals(match,hero).some(e=>e.skill===7&&e.target===ally.id));
    replay(match,179);
    assert.equal(match.stats(ally).min,stats.min+70);
    replay(match,1);
    assert.equal(match.stats(ally).min,stats.min);
  }
  report.cases.push("Alacrity allied Wex speed and Exort attack for nine seconds");
  for(const wex of [1,7]){
    const {match,hero,target,other}=setup("QQW",[7,wex,1,4]);
    const base=match.stats(hero).speed;
    assert.equal(match.rank(hero,8).nativeRank,wex);
    cast(match,hero,8);
    replay(match,1);
    assert(match.isInvisible(hero));
    assert(wex===1?match.stats(hero).speed<base:match.stats(hero).speed>base);
    assert.deepEqual(slowModifiers(target,match.frame).movement,[5000]);
    assert.deepEqual(slowModifiers(other,match.frame).movement,[]);
    send(match,hero.actor,"attack",{target:target.id});
    replay(match,13);
    assert(!match.isInvisible(hero));
    assert(![...match.units.values()].some(unit=>unit.key==="e01V"&&unit.hp>0));
  }
  report.cases.push("Ghost Walk self-speed sign, following aura, invisibility and attack reveal");
  {
    const {match,hero,target,other}=setup("QWE",[3,4,5,4]);
    other.magicImmune=true;
    const start=target.x;
    const at=cast(match,hero,9,target);
    const hits=replay(match,1).filter(e=>e.kind==="invokerBlastHit");
    assert.equal(hits.length,1);
    assert.equal(hits[0].amount,15000);
    assert.equal(hits[0].sourceAtUs,at*50000+30000);
    replay(match,14);
    assert(target.x>start);
    assert(!isDisarmed(match,target));
    replay(match,2);
    assert(isDisarmed(match,target)&&!isDisarmed(match,other));
    assert(hasUnitAbility(match,target,"B033"));
    assert(kit.visuals(match,hero).some(e=>e.skill===9&&e.attachment==="overhead"));
    replay(match,50);
    assert(!isDisarmed(match,target));
  }
  report.cases.push("Blast wave, timed decaying push and delayed Wex disarm");
  {
    const {match,hero,target}=setup("WEE",[1,1,7,4]);
    const at=cast(match,hero,10,target);
    assert(!replay(match,26).some(e=>e.kind==="invokerMeteorHit"));
    const events=replay(match,110);
    const hits=events.filter(e=>e.kind==="invokerMeteorHit"&&e.target===target.id);
    assert.deepEqual(hits.map(e=>e.frame-at),[27,36,46]);
    assert(hits.every(e=>e.amount===12187));
    const burns=events.filter(e=>e.kind==="invokerBurn"&&e.target===target.id);
    assert.equal(burns.length,hits.length*3);
    assert(burns.every(e=>e.amount===2437));
  }
  report.cases.push("Chaos Meteor first roll, every tenth step and overlapping three-pulse burns");
  for(const [quas,exort,count] of [[3,4,1],[4,3,1],[4,4,2],[7,7,2]]){
    const {match,hero,target}=setup("QEE",[quas,1,exort,4]);
    const at=cast(match,hero,11);
    const spirits=[...match.units.values()].filter(u=>u.key==="n027"&&u.hp>0);
    assert.equal(spirits.length,count);
    const unit=spirits[0];
    assert.equal(unit.expires,at+20*(10+10*quas));
    assert.equal(unit.ownerActor,hero.actor);
    assert.equal(unit.maxHp,100*(200+100*exort));
    assert.equal(unit.maxMana,100*(50+50*quas));
    assert.equal(match.stats(unit).range,235+65*quas);
    assert.equal(match.stats(unit).min,20+9*exort);
    assert.equal(match.stats(unit).armor100,(exort-1)*100);
    assert.equal(match.ownedAbility(hero.actor,unit.id).abilityId,"A0VV");
    assert(!match.ownedAbility(0,unit.id));
    if(quas===3){
      send(match,1,"unitAbilityOrder",{unit:unit.id,arg:0});
      replay(match,1);
      assert(!match.ownedAbility(1,unit.id).autocast);
      send(match,1,"unitAbilityOrder",{unit:unit.id,arg:0});
      replay(match,1);
      assert(match.ownedAbility(1,unit.id).autocast);
      const armor=match.stats(target).armor100;
      unit.nextAttack=0;
      match.clearOrder(unit);
      send(match,1,"unitAttack",{unit:unit.id,target:target.id});
      replay(match,5);
      const hit=match.effects.find(e=>e.source===unit.id&&e.kind==="attack");
      assert.equal(hit.projectile.model,data.abilities.A0VO.projectile.model);
      assert.equal(hit.projectile.speed,1500);
      assert.equal(unit.maxMana-unit.mana,4000);
      replay(match,5);
      assert.equal(match.stats(target).armor100,armor-100);
      replay(match,32);
      assert.equal(match.stats(target).armor100,armor-200);
      match.killNoReward(null,unit,"test");
      replay(match,102);
      assert.equal(match.stats(target).armor100,armor);
    }else{
      clearAbilityCooldown(hero,11,0);
      cast(match,hero,11);
      assert(spirits.every(spirit=>spirit.hp===0));
      assert.equal([...match.units.values()].filter(u=>u.key==="n027"&&u.hp>0).length,count);
    }
  }
  report.cases.push("Forge Spirit 4/4 threshold, owner commands, native stat upgrades, autocast arrows, armor stacking and refresh");
  {
    const {match,hero,target}=setup("QQE",[5,1,6,4]);
    hero.facing=0;
    const x=hero.x,y=hero.y;
    const at=cast(match,hero,12);
    const ice=[...match.units.values()].filter(u=>u.key==="u00O"&&u.hp>0);
    assert.equal(ice.length,14);
    assert(ice.every(unit=>unit.x===x+225*256&&unit.expires===at+180));
    assert.equal(new Set(ice.map(unit=>unit.y)).size,14);
    assert(ice.some(unit=>unit.y===y-560*256));
    assert(ice.some(unit=>unit.y===y+560*256));
    const events=replay(match,20);
    assert.deepEqual(slowModifiers(target,match.frame).movement,[10000]);
    assert.equal(events.find(e=>e.kind==="invokerIceHit"&&e.target===target.id).amount,2700);
    target.x+=1000*256;
    replay(match,40);
    assert(hasUnitAbility(match,target,"B08Z"));
    replay(match,1);
    assert(!hasUnitAbility(match,target,"B08Z"));
    replay(match,120);
    assert(ice.every(unit=>unit.hp===0));
  }
  report.cases.push("Ice Wall facing, 14 segments, overlapping coverage, native damage and 2.01 second delayed cleanup");
  {
    const {match,hero,target,other}=setup("EEE");
    other.x=target.x+200*256;
    other.magicImmune=true;
    const at=cast(match,hero,13,target);
    assert(match.reveals.some(entry=>entry.source===hero.id&&entry.radius===400&&entry.until===at+114));
    assert(kit.visuals(match,hero).some(v=>v.skill===13&&v.audienceTeams?.[0]===hero.team&&v.observers));
    assert(!replay(match,33).some(e=>e.kind==="invokerSunHit"));
    const hits=replay(match,1).filter(e=>e.kind==="invokerSunHit");
    assert.deepEqual(hits.map(e=>e.target),[target.id,other.id]);
    assert(hits.every(e=>e.amount===23750));
    assert(!kit.visuals(match,hero).some(v=>v.skill===13&&v.audienceTeams));
    replay(match,80);
    assert(!match.reveals.some(entry=>entry.source===hero.id&&entry.radius===400));
  }
  report.cases.push("Sun Strike ally-only preview, reveal timer, 1.7 second delay and equal pure split");
  for(const quas of [1,7]){
    const {match,hero,target}=setup("QQQ",[quas,1,1,4]);
    const hp=target.hp;
    const at=cast(match,hero,14,target);
    assert.equal(hp-target.hp,quas*525*(quas===1?1:2));
    assert.equal(target.stunUntil,at+7);
    const delay=Math.ceil((800000-quas*28500)/50000);
    if(quas===7)replay(match,delay);
    const before=target.hp;
    match.damage(target,target,1200,"pure");
    match.damage(hero,target,1000,"pure");
    assert.equal(before-target.hp,2200);
    match.damage(hero,target,1001,"pure");
    assert.equal(before-target.hp,3201+quas*525);
    match.damage(hero,target,1200,"pure");
    assert.equal(before-target.hp,4401+quas*525);
    replay(match,delay);
    const second=target.hp;
    match.damage(hero,target,1200,"pure");
    assert.equal(second-target.hp,1200+quas*525);
    replay(match,at+50+10*quas-match.frame);
    const after=target.hp;
    match.damage(hero,target,1200,"pure");
    assert.equal(after-target.hp,1200);
  }
  report.cases.push("Cold Snap immediate event registration, strict ten threshold, same-owner exclusion and per-rank rearm");
  {
    const {match,hero}=fixture();
    const commands=[];
    for(let i=0;i<16;i++){
      const order=computerOrder(match,hero.actor);
      if(order){
        const {type,...fields}=order;
        send(match,hero.actor,type,fields);
        commands.push([type,order.arg]);
      }
      replay(match,3);
      if(commands.some(([type,slot])=>["cast","groundCast"].includes(type)&&slot>=5))break;
    }
    assert(commands.some(([type,slot])=>type==="cast"&&slot===3));
    assert(commands.some(([type,slot])=>["cast","groundCast"].includes(type)&&slot>=5));
    const checksum=match.checksum();
    kit.visuals(match,hero);
    assert.equal(match.checksum(),checksum);
    report.ai=commands;
  }
  report.cases.push("ordinary AI builds, invokes and casts a real combination without auxiliary state packets");
  {
    const {match,hero,ally,target}=fixture([0,0,0,0]);
    const home=worldPoint(...data.fountains.find(fountain=>fountain.team==="sentinel").xy);
    Object.assign(hero,{x:home.x+200*256,y:home.y+180*256,points:25});
    Object.assign(ally,{x:hero.x-180*256,y:hero.y});
    Object.assign(target,{x:hero.x+180*256,y:hero.y});
    match.updateVitals(hero);
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    const start=JSON.parse(JSON.stringify(match.checkpoint())),operations=[],casts=[];
    capture=operations;
    for(const [slot,count] of [7,7,7,4].entries())for(let index=0;index<count;index++){
      send(match,1,"learn",{arg:slot});
      replay(match,1);
    }
    assert.deepEqual(hero.skills,[7,7,7,4]);
    assert.equal(hero.points,0);
    for(const [index,combo] of spells.entries()){
      if(hero.cooldowns[3]>match.frame)replay(match,hero.cooldowns[3]-match.frame);
      const at=invoke(match,hero,combo),slot=5+index;
      assert.equal(ready(match,hero)[0],slot);
      const fired=cast(match,hero,slot,slot===7?ally:target);
      assert.equal(hero.cooldowns[slot],fired+ticks(match.rank(hero,slot).cooldownMs));
      casts.push({combo,slot,at,fired,mana:hero.mana});
    }
    replay(match,100);
    capture=null;
    const peer=new DotaMatch(grid,data,"duel",{playerTeams:teams});
    peer.restore(start);
    for(const encoded of operations){
      const bytes=Uint8Array.from(Buffer.from(encoded,"base64"));
      const op=decodeOperation(bytes.buffer);
      peer.advance(op.frame-peer.frame-1);
      assert(peer.apply(op));
      peer.advance();
    }
    peer.advance(match.frame-peer.frame);
    assert.equal(peer.checksum(),match.checksum());
    const result={frames:match.frame-start.frame,commands:operations.length,bytes:operations.reduce((total,word)=>total+Buffer.from(word,"base64").length,0),checksum:match.checksum(),casts};
    await writeFile(new URL(name+"-rotation.json",out),JSON.stringify({start,operations,...result})+"\n");
    report.rotation=result;
  }
  report.cases.push("uninterrupted 25 learned ranks and all ten actual spells with natural Invoke cooldown and a second operation-only replay");
  {
    const {match,hero,target}=setup("QQQ");
    replay(match,hero.cooldowns[3]-match.frame);
    invoke(match,hero,"WWW");
    assert.deepEqual(ready(match,hero),[5,14]);
    const keys=hero.skillState.nativeIntegers;
    assert.equal(keys[3016],Buffer.from("A0VZ").readUInt32BE());
    assert.equal(keys[3017],Buffer.from("A0VS").readUInt32BE());
    let selected=0;
    const buttons=await commandButtons(match,hero,scene,slot=>selected=slot);
    const first=buttons.find(button=>button.dataset.command==="cast-5"),second=buttons.find(button=>button.dataset.command==="cast-14");
    assert.equal(first.style.gridArea,"2 / 2");
    assert.equal(second.style.gridArea,"2 / 3");
    assert.equal(new Set(buttons.map(button=>button.style.gridArea)).size,buttons.length);
    second.click();
    assert.equal(selected,14);
    const at=cast(match,hero,selected,target);
    assert.equal(hero.cooldowns[14],at+400);
    assert.equal(hero.cooldowns[5],0);
    report.hud={method:"DotaHUD update and setCommands with lightweight DOM, no GPU",first:first.dataset.command,second:second.dataset.command,clicked:selected,gridAreas:[first.style.gridArea,second.style.gridArea]};
    clearAbilityCooldown(hero,3,0);
    cast(match,hero,3);
    assert.deepEqual(ready(match,hero),[5,14]);
    clearAbilityCooldown(hero,3,0);
    invoke(match,hero,"QQQ");
    assert.deepEqual(ready(match,hero),[14,5]);
    assert(!match.canCast(hero,14,target));
    clearAbilityCooldown(hero,3,0);
    invoke(match,hero,"EEE");
    assert.deepEqual(ready(match,hero),[13,14]);
    assert(!match.canCast(hero,5));
    assert.equal(hero.cooldowns[14],at+400);
    replay(match,6);
  }
  report.cases.push("real two-command HUD callbacks, slot swap and independent persistent cooldown");
  assert(report.maxOperationBytes<=20);
  report.passed=true;
}finally{
  await writeFile(new URL(name+".json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));

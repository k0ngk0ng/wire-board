import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/protection-items/",base);
const isolated=process.argv.includes("--isolated");
const name=isolated?"match-isolated":"match";
const report={passed:false,isolatedRegistration:isolated,nativeRuntimeObserved:false,cases:[],ranks:[],operations:0,maxOperationBytes:0,replayFrames:0};
const packets=[];
await mkdir(out,{recursive:true});
try{
  const {protectionItems}=await import("../shared/protection-items.mjs");
  const {DotaMatch}=await import("../shared/match.mjs");
  const {heroes}=await import("../shared/combat-rules.mjs");
  const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
  const {worldPoint,ticks}=await import("../shared/simulation-units.mjs");
  const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
  const {isMagicImmune,hasUnitAbility,captureSpellBlock}=await import("../shared/spell-protection.mjs");
  const {setAbilityCooldown,abilityCooldownWindow,setItemCooldown,itemCooldownWindow}=await import("../shared/cooldowns.mjs");
  const raw=await readFile(new URL("assets/combat.json",base));
  const data=JSON.parse(raw),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  const input=JSON.parse(await readFile(new URL("data.json",out)));
  report.combatSha256=createHash("sha256").update(raw).digest("hex");
  for(const [id,active] of Object.entries(input)){
    if(isolated)data.itemCatalog[id].active={...active,family:"protection"};
    const actual=data.itemCatalog[id].active;
    assert(actual&&actual.abilityId===active.abilityId,id);
    if(!isolated)for(const path of active.effects)assert(manifest.assets[path],path);
  }
  const teams=[0,1,0,1];
  const stages=["I0FZ","I0G0","I0FY","I0FS","I09D","I0G1","I0P8"];
  const now=match=>(match.frame-match.started)*50;
  function send(match,actor,type,fields={},accepted=true){
    const packet=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    report.maxOperationBytes=Math.max(report.maxOperationBytes,packet.byteLength);
    report.operations++;
    packets.push(Buffer.from(packet).toString("base64"));
    const old=match.eventId;
    const queued=match.apply(decodeOperation(packet));
    if(queued)match.advance();
    const events=match.events.filter(entry=>entry.n>old);
    assert.equal(queued&&!events.some(entry=>entry.kind==="rejected"&&entry.actor===actor),accepted,type+" slot "+fields.arg);
    return events;
  }
  function replay(match,count){
    const other=new DotaMatch(grid,data,"duel",{playerTeams:teams});
    other.restore(JSON.parse(JSON.stringify(match.checkpoint())));
    assert.equal(match.checksum(),other.checksum());
    const old=match.eventId;
    for(let index=0;index<count;index++){
      match.advance();
      other.advance();
      assert.equal(match.checksum(),other.checksum(),"frame "+match.frame);
      report.replayFrames++;
    }
    return match.events.filter(event=>event.n>old);
  }
  function equip(match,hero,entries){
    hero.inventory=Array.from({length:6},(_,slot)=>entries[slot]?match.itemRules.newEntry(entries[slot],now(match)):null);
    match.syncInventory(hero);
    match.updateVitals(hero);
    hero.hp=hero.maxHp;
    hero.mana=hero.maxMana;
  }
  function fixture(entries,owner="lina"){
    const match=new DotaMatch(grid,data,"duel",{playerTeams:teams});
    for(const [actor,key] of ["sniper","sven",owner,"zeus"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
    for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
    for(const hero of match.players){
      Object.assign(hero,worldPoint([-1120,-580,-960,-380][hero.actor],832),{level:25,points:0,idleAggro:false,order:{type:"hold"},nextAttack:999999});
      match.updateVitals(hero);
      hero.hp=hero.maxHp;
      hero.mana=hero.maxMana;
    }
    const [ally,enemy,hero,other]=match.players;
    enemy.skills[0]=1;
    equip(match,hero,entries);
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    return {match,hero,ally,enemy,other};
  }
  function hammer(match,enemy,target){
    const previous=match.eventId;
    send(match,enemy.actor,"cast",{arg:0,target:target.id});
    for(let i=0;i<18;i++){
      const event=match.events.find(e=>e.kind==="cast"&&e.n>previous&&e.source===enemy.id&&e.skill===0);
      if(event)return event;
      match.advance();
    }
    assert.fail("hammer did not fire");
  }
  report.crafts=[];
  for(const result of ["I0FZ","I09Z","I0AJ"]){
    const {match,hero,ally}=fixture([]);
    hero.gold=50000;
    const purchases=[];
    function buy(id){
      const shop=match.shops.find(entry=>entry.stock.includes(id));
      if(!shop){
        const recipe=match.data.recipes.find(entry=>entry.result===id);
        assert(recipe,"recipe for "+id);
        for(const component of recipe.effectiveComponents)buy(component);
        return;
      }
      hero.x=shop.x;
      hero.y=shop.y;
      const arg=match.itemIds.indexOf(id);
      assert(arg>=0);
      send(match,2,"buy",{arg,target:shop.orderId});
      purchases.push(id);
    }
    buy(result);
    const slot=hero.inventory.findIndex(entry=>entry?.id===result);
    assert(slot>=0,result);
    assert.deepEqual(hero.bag,[match.itemIds.indexOf(result)]);
    assert(hero.bag[0]>=0);
    ally.x=hero.x+100*256;
    ally.y=hero.y;
    const events=result==="I09Z"?send(match,2,"useTarget",{arg:slot,target:ally.id}):send(match,2,"use",{arg:slot});
    assert(events.some(event=>event.kind==="item"&&event.itemId===result));
    report.crafts.push({result,purchases,slot});
    replay(match,3);
  }
  report.cases.push("live shop IDs, ordinary encoded buys, nested component recipes, full inventory identity and activation");
  for(const [index,id] of stages.entries()){
    const {match,hero,enemy}=fixture([null,id]);
    const active=input[id],entry=hero.inventory[1],before=hero.mana;
    entry.ownerActor=2;
    hero.skillState.buffs=["BHtc","B02U","other"];
    hero.skillState.slows=[{buff:"BHtc",until:9999,moveBasisPoints:2000}];
    const events=send(match,2,"use",{arg:1});
    const cast=events.find(e=>e.kind==="item"&&e.itemId===id);
    assert(cast&&cast.effect.abilityId===active.abilityId&&cast.paths.length===0);
    assert.equal(hero.mana,before);
    assert.equal(hero.inventory[1].id,active.nextItem??id);
    assert.equal(hero.inventory[1].ownerActor,2);
    assert.equal(hero.inventory[1].acquiredAtMs,entry.acquiredAtMs);
    assert.deepEqual(hero.bag,[match.itemIds.indexOf(hero.inventory[1].id)]);
    assert.equal(hero.itemCooldowns.A0S3,now(match)+active.cooldownMs);
    assert.equal(itemCooldownWindow(hero,"A0S3").beginMs,now(match));
    assert(isMagicImmune(match,hero)&&hasUnitAbility(match,hero,"A0FY")&&hasUnitAbility(match,hero,"B041"));
    assert(!hasUnitAbility(match,hero,"B02U")&&!hasUnitAbility(match,hero,"BHtc")&&hasUnitAbility(match,hero,"other"));
    assert.equal(hero.skillState.slows.length,0);
    assert.equal(match.damage(enemy,hero,10000,"magic"),0);
    assert(match.damage(enemy,hero,10000,"physical")>0);
    assert(!match.canCast(enemy,0,hero));
    const graphics=heroVisuals(match);
    assert(graphics.some(e=>e.target===hero.id&&e.sequence==="spell"&&e.model===active.avatarEffect.model));
    replay(match,10);
    assert.equal(match.stats(hero).modelScaleBasisPoints,12000);
    replay(match,10);
    assert.equal(match.stats(hero).modelScaleBasisPoints,14000);
    send(match,2,"use",{arg:1},false);
    replay(match,cast.frame+ticks(active.durationMs)-1-match.frame);
    assert(isMagicImmune(match,hero));
    replay(match,1);
    assert(!isMagicImmune(match,hero));
    assert(!hasUnitAbility(match,hero,"A0FY")&&!hasUnitAbility(match,hero,"B041"));
    assert.equal(match.damage(enemy,hero,10000,"magic"),7500);
    replay(match,10);
    assert.equal(match.stats(hero).modelScaleBasisPoints,12000);
    replay(match,10);
    assert.equal(match.stats(hero).modelScaleBasisPoints??10000,10000);
    report.ranks.push({id,durationMs:active.durationMs,cooldownMs:active.cooldownMs,next:hero.inventory[1].id});
  }
  report.cases.push("Avatar all seven mapped stages, scripted transitions, exact immunity duration, cleanse, owner slot and scale");
  {
    const {match,hero,enemy,ally}=fixture(["I0FZ"]);
    hammer(match,enemy,hero);
    assert(match.effects.some(e=>e.target===hero.id));
    const hp=hero.hp;
    send(match,2,"use",{arg:0});
    replay(match,20);
    assert.equal(hero.hp,hp);
    assert.equal(hero.stunUntil,0);
    equip(match,hero,["I0FZ"]);
    assert.equal(hero.inventory[0].id,"I0G0");
    equip(match,ally,["I0FZ"]);
    assert.equal(ally.inventory[0].id,"I0FZ");
    match.killNoReward(null,hero,"test");
    assert(!isMagicImmune(match,hero));
    assert.equal(match.stats(hero).modelScaleBasisPoints??10000,10000);
  }
  {
    const {match,hero}=fixture(["I0G1"]);
    hero.abilities=["A0S6"];
    send(match,2,"use",{arg:0});
    replay(match,101);
    assert(isMagicImmune(match,hero)&&hero.abilities.includes("A0S6"));
    assert.equal(hero.inventory[0].id,"I0G1");
  }
  report.cases.push("mid-flight hammer blocked, persistent per-actor purchase cap, death and independent immunity");
  {
    const {match,hero,ally}=fixture(["I0AJ","I0FZ"],"invoker");
    hero.skills=[7,7,7,4];
    send(match,2,"use",{arg:1});
    setAbilityCooldown(hero,0,match.frame,match.frame+45);
    setAbilityCooldown(hero,14,match.frame,match.frame+400);
    setAbilityCooldown(ally,0,match.frame,match.frame+40);
    setItemCooldown(hero,"absent",now(match),now(match)+9000);
    const hp=hero.hp;
    hero.mana=37499;
    send(match,2,"use",{arg:0},false);
    assert(hero.cooldowns[14]>match.frame);
    hero.mana=37500;
    const events=send(match,2,"use",{arg:0});
    assert(events.some(e=>e.kind==="item"&&e.itemId==="I0AJ"));
    assert.equal(hero.hp,hp);
    assert.equal(hero.mana,0);
    assert(hero.cooldowns.every(deadline=>!deadline));
    assert(!abilityCooldownWindow(hero,0)&&!abilityCooldownWindow(hero,14));
    assert(!hero.itemCooldowns.A0S3&&!itemCooldownWindow(hero,"A0S3"));
    assert.equal(hero.itemCooldowns.A02W,now(match)+195000);
    assert(hero.itemCooldowns.absent>now(match));
    assert(ally.cooldowns[0]>match.frame);
    assert(heroVisuals(match).some(e=>e.model===input.I0AJ.refreshEffect.model));
    assert(isMagicImmune(match,hero));
    hero.mana=hero.maxMana;
    send(match,2,"use",{arg:0},false);
    send(match,2,"use",{arg:1});
    assert.equal(hero.inventory[1].id,"I0FY");
    replay(match,200);
    assert(!isMagicImmune(match,hero));
  }
  report.cases.push("Refresher real mana and cooldown, auxiliary ability masks, inventory-only reset, own cooldown preserved");
  {
    const {match,hero,enemy,other}=fixture(["I09Z"]);
    assert(hasUnitAbility(match,hero,"B0BI"));
    const hp=hero.hp;
    hammer(match,enemy,hero);
    assert(match.effects.some(e=>e.target===hero.id&&e.blocked));
    assert(!hasUnitAbility(match,hero,"B0BI"));
    assert(!captureSpellBlock(match,other,hero,0));
    replay(match,10);
    assert.equal(hero.inventory[0].id,"I0HJ");
    assert.equal(hero.hp,hp);
    assert.equal(hero.stunUntil,0);
    const window=itemCooldownWindow(hero,"A1A4");
    assert.equal(window.untilMs-window.beginMs,17000);
    send(match,2,"use",{arg:0},false);
    replay(match,(window.untilMs-now(match))/50-1);
    assert(!hasUnitAbility(match,hero,"B0BI"));
    replay(match,1);
    assert(hasUnitAbility(match,hero,"B0BI"));
    assert.equal(hero.inventory[0].id,"I09Z");
    assert(!itemCooldownWindow(hero,"A1A4"));
    equip(match,hero,[]);
    assert(!hasUnitAbility(match,hero,"B0BI"));
    hero.buffs=["B0BI","BNss","B0EV"];
    assert(captureSpellBlock(match,enemy,hero,0));
    assert.deepEqual(hero.buffs,["B0BI","BNss","B0EV"]);
  }
  report.cases.push("Linken passive catches a single real Storm Bolt, identity-checked absorption, dummy recharge and removal");
  {
    const {match,hero,ally,enemy}=fixture([null,"I09Z"]);
    send(match,2,"use",{arg:1},false);
    send(match,2,"useTarget",{arg:1,target:hero.id},false);
    send(match,2,"useTarget",{arg:1,target:enemy.id},false);
    ally.illusion=true;
    send(match,2,"useTarget",{arg:1,target:ally.id},false);
    ally.illusion=false;
    assert(hasUnitAbility(match,hero,"B0BI"));
    const stats=match.stats(hero);
    const events=send(match,2,"useTarget",{arg:1,target:ally.id});
    const at=events.find(e=>e.kind==="item").frame;
    assert(hasUnitAbility(match,ally,"B0BI")&&!hasUnitAbility(match,hero,"B0BI"));
    assert.equal(hero.inventory[1].id,"I0HJ");
    assert.deepEqual(match.stats(hero),stats);
    const before=match.checksum();
    assert(heroVisuals(match).some(e=>e.target===ally.id&&e.model===input.I09Z.linkEffect.model&&e.attachment==="chest"));
    assert.equal(match.checksum(),before);
    replay(match,339);
    assert(hasUnitAbility(match,ally,"B0BI"));
    replay(match,1);
    assert.equal(match.frame,at+340);
    assert(!hasUnitAbility(match,ally,"B0BI")&&hasUnitAbility(match,hero,"B0BI"));
    assert.equal(hero.inventory[1].id,"I09Z");
  }
  report.cases.push("valid allied transfer, invalid targets rejected, original recipient attachment, 17-second unconsumed return");
  for(const reason of ["blocked","death"]){
    const {match,hero,ally,enemy}=fixture(["I09Z","I0AJ"]);
    send(match,2,"useTarget",{arg:0,target:ally.id});
    replay(match,22);
    if(reason==="blocked"){
      hammer(match,enemy,ally);
      assert(match.effects.some(e=>e.target===ally.id&&e.blocked));
    }else{
      ally.respawn=match.frame+500;
      match.killNoReward(null,ally,"test");
    }
    replay(match,2);
    assert(!hasUnitAbility(match,ally,"B0BI"));
    assert(!hasUnitAbility(match,hero,"B0BI"));
    assert(!heroVisuals(match).some(e=>e.model===input.I09Z.linkEffect.model));
    assert(heroVisuals(match).some(e=>e.model===input.I09Z.breakEffect.model&&e.target===hero.id));
    const window=itemCooldownWindow(hero,"A1A4");
    assert.equal(window.untilMs-window.beginMs,17000);
    send(match,2,"use",{arg:1});
    assert.equal(hero.itemCooldowns.A1A4,window.untilMs);
    replay(match,(window.untilMs-now(match))/50);
    assert(hasUnitAbility(match,hero,"B0BI"));
    assert.equal(hero.inventory[0].id,"I09Z");
  }
  report.cases.push("gift absorbs one spell or ends on target death, owner starts independent timed recovery");
  {
    const {match,hero,ally}=fixture(["I0HJ"]);
    assert(!hasUnitAbility(match,hero,"B0BI"));
    assert(!protectionItems.canUse(match,hero,ally,input.I0HJ,{type:"useTarget",arg:0,target:ally.id}));
    replay(match,340);
    assert.equal(hero.inventory[0].id,"I09Z");
    assert(hasUnitAbility(match,hero,"B0BI"));
  }
  report.cases.push("locked-only initial inventory restores the original active item");
  for(const mode of ["owner","gift","removed","unshielded","disjoint"]){
    const {match,ally,enemy,other}=fixture([]);
    ally.skills[3]=3;
    const shielded=["owner","removed","disjoint"].includes(mode);
    if(shielded)equip(match,enemy,["I09Z"]);
    if(mode==="gift")equip(match,other,["I09Z"]);
    send(match,0,"cast",{arg:3,target:enemy.id});
    for(let i=0;i<50&&!match.effects.some(e=>e.ability==="A04P");i++)match.advance();
    const shot=match.effects.find(e=>e.ability==="A04P");
    assert(shot&&shot.at>match.frame+1);
    assert.equal(hasUnitAbility(match,enemy,"B0BI"),shielded);
    if(mode==="gift")send(match,3,"useTarget",{arg:0,target:enemy.id});
    if(mode==="removed")equip(match,enemy,[]);
    if(mode==="disjoint")match.disjoint(enemy);
    replay(match,shot.at-match.frame-1);
    const blocked=mode==="owner"||mode==="gift";
    assert.equal(hasUnitAbility(match,enemy,"B0BI"),blocked||mode==="disjoint");
    const before=enemy.hp;
    const events=replay(match,1);
    assert.equal(events.filter(e=>e.kind==="spellBlock"&&e.target===enemy.id).length,Number(blocked),mode);
    assert.equal(hasUnitAbility(match,enemy,"B0BI"),mode==="disjoint");
    const applied=!blocked&&mode!=="disjoint";
    assert.equal(before-enemy.hp,applied?shot.amount*0.75:0);
    assert.equal(enemy.stunUntil>match.frame,applied);
  }
  report.cases.push("Assassinate shield evaluated only on impact, including mid-flight gift, removal, disjoint and naked target");
  {
    const {match,hero,enemy}=fixture([],"abaddon");
    hero.skills[0]=1;
    equip(match,enemy,["I09Z"]);
    const first=enemy.hp;
    send(match,hero.actor,"cast",{arg:0,target:enemy.id});
    const blocked=replay(match,16);
    assert.equal(enemy.hp,first);
    assert(blocked.some(event=>event.kind==="abaddonCoilBlocked"));
    assert.equal(blocked.filter(event=>event.kind==="spellBlock"&&event.target===enemy.id).length,1);
    assert(!hasUnitAbility(match,enemy,"B0BI"));
    assert.equal(blocked.filter(event=>event.kind==="linkenAbsorbed"&&event.target===enemy.id).length,1);
    replay(match,ticks(data.itemCatalog.I09Z.active.watchMs));
    assert(enemy.itemCooldowns[data.itemCatalog.I09Z.cooldownGroup]>now(match));
    replay(match,hero.cooldowns[0]-match.frame);
    const before=enemy.hp;
    send(match,hero.actor,"cast",{arg:0,target:enemy.id});
    const applied=replay(match,16);
    assert.equal(applied.filter(event=>event.kind==="abaddonCoil").length,1);
    assert(!applied.some(event=>event.kind==="spellBlock"));
    assert(enemy.hp<before);
  }
  report.cases.push("Death Coil consumes the enemy sphere once and the second cast lands during cooldown");
  assert(report.maxOperationBytes<=20);
  report.passed=true;
}finally{
  await writeFile(new URL(name+".json",out),JSON.stringify(report,null,2)+"\n");
  await writeFile(new URL(name+"-packets.json",out),JSON.stringify(packets)+"\n");
}
console.log(JSON.stringify(report));

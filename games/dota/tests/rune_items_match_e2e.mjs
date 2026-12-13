import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {worldPoint} from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation} from "../shared/movement.mjs";
import {hasUnitAbility} from "../shared/spell-protection.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/rune-items/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated");
const report={passed:false,isolated,nativeRuntimeObserved:false,frames:0,orders:[],cases:[],spawns:[],proof:[]};
try {
  if(isolated) {
    const urls=["match","item-effects","item-events"].map(name=>new URL("../shared/"+name+".mjs",import.meta.url).href);
    registerHooks({load(url,context,next) {
      const loaded=next(url,context);
      if(!urls.includes(url))return loaded;
      let source=Buffer.from(loaded.source).toString();
      if(source.includes("runeItems"))return loaded;
      const statement='import {runeItems} from "./rune-items.mjs";\n';
      if(url===urls[0])source=source.replace("const elapsed = this.frame - this.started;","const elapsed = this.frame - this.started;\n      runeItems.tick(this);");
      if(url===urls[1])source=source.replace("consumePowerup(match,hero,drop,context=>","runeItems.consume(match,hero,drop,context=>");
      if(url===urls[2])source=source.replace("const modules={","const modules={rune:runeItems,");
      return {...loaded,source:statement+source};
    }});
  }
  const {runeItems}=await import("../shared/rune-items.mjs");
  const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
  const {heroes}=await import("../shared/combat-rules.mjs");
  const {getNativeRoar}=await import("../shared/powerups.mjs");
  const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
  if(isolated) {
    const built=JSON.parse(await readFile(new URL("data.json",out)));
    data.powerups=built.powerups;
    data.runeRules=built.rules;
    for(const [family,definitions] of [["rune",built.items],["mirror",built.mirror]])for(const [id,item] of Object.entries(definitions)) {
      const {explicitSounds,abilities,summonedUnits,...active}=item;
      Object.assign(data.explicitSounds,explicitSounds);
      Object.assign(data.abilities,abilities);
      Object.assign(data.summonedUnits,summonedUnits);
      data.itemCatalog[id].active={...active,family};
    }
  }
  const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  report.ruleVersion=ruleVersion;
  const producer=data.powerups.runeProducer;
  assert(producer.enabled);
  const send=(match,actor,type,fields)=>{
    const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    assert(bytes.byteLength<=20&&match.apply(decodeOperation(bytes)));
    if(type!=="pick")report.orders.push({actor,type,bytes:bytes.byteLength,...fields});
    match.advance();
  };
  function fixture(key="sven",easy=false) {
    const match=new DotaMatch(grid,data,"duel",{easy});
    assert.equal(match.drops.length,0);
    send(match,0,"pick",{arg:heroes.indexOf(key)});
    assert.equal(match.drops.length,0);
    send(match,1,"pick",{arg:heroes.indexOf("sniper")});
    for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
    const hero=match.hero(0),enemy=match.hero(1);
    for(const unit of match.players){
      Object.assign(unit,worldPoint(unit===hero?-960:-760,832),{level:1,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"},nextAttack:5000});
      match.updateVitals(unit);
      unit.hp=1000000;
      unit.maxHp=2000000;
      unit.mana=100000;
      unit.maxMana=500000;
    }
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    return {match,hero,enemy};
  }
  function replay(match,count) {
    const peer=new DotaMatch(grid,data,"duel");
    peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
    for(let index=0;index<count;index++) {
      match.advance();
      peer.advance();
      if(index%10===0||index===count-1)assert.equal(match.checksum(),peer.checksum(),"Replay mismatch at "+match.frame);
      report.frames++;
    }
    report.proof.push([match.frame,match.checksum()]);
  }
  const drops=match=>match.drops.filter(drop=>producer.itemIds.includes(drop.itemId));
  const events=(match,kind)=>match.events.filter(e=>e.kind===kind);
  function drop(f,id,fields={}) {
    const value={id:f.match.nextId++,itemId:id,charges:1,x:f.hero.x+48*256,y:f.hero.y,...fields};
    f.match.drops.push(value);
    return value;
  }
  function pickup(f,id,fields={}) {
    const value=drop(f,id,fields);
    send(f.match,0,"pickup",{target:value.id});
    assert(!f.match.drops.includes(value));
    assert.equal(events(f.match,"pickup").at(-1).itemId,id);
    return value;
  }
  function put(f,id,slot=2) {
    const {match,hero}=f;
    hero.inventory[slot]=match.itemRules.newEntry(id,37);
    match.syncInventory(hero);
    return hero.inventory[slot];
  }
  function storeRune(f,id,fields={}) {
    const {match,hero}=f;
    put(f,"I0AM");
    const value=drop(f,id,fields);
    send(match,0,"usePoint",{arg:2,x:value.x/256,y:value.y/256});
    assert(!match.drops.includes(value));
    const bottle=hero.inventory[2];
    assert.equal(bottle.id,data.runeRules.bottle.forms[id]);
    assert.equal(bottle.acquiredAtMs,37);
    assert.equal(bottle.storedRune.owner,hero.id);
    assert.equal(bottle.storedRune.slot,2);
    assert.equal(bottle.storedRune.until,match.frame+2400);
    assert(!match.command({actor:0,type:"use",arg:2}));
    return bottle;
  }
  {
    const f=fixture(),{match}=f;
    const first=drops(match);
    assert.equal(first.length,2);
    assert(first.every(value=>value.itemId==="I0RC"&&value.nativeBooleans[835]));
    const positions=producer.positions.map(([x,y])=>worldPoint(x,y));
    assert(positions.every(point=>first.some(value=>value.x===point.x&&value.y===point.y)));
    const unrelated=drop(f,"I0B1",positions[0]),outside=drop(f,"I006");
    replay(match,2399);
    assert(first.every(value=>match.drops.includes(value)));
    replay(match,1);
    assert(first.every(value=>!match.drops.includes(value)));
    assert(match.drops.includes(unrelated)&&match.drops.includes(outside));
    const latest=()=>drops(match).filter(value=>value!==outside);
    let previous=null;
    for(let index=1;index<=12;index++){
      if(index>1) {
        match.frame=match.started+index*2400-1;
        replay(match,1);
      }
      const pair=latest();
      assert.equal(pair.length,2);
      const bounty=pair.find(value=>value.itemId==="I0RC"),other=pair.find(value=>value!==bounty);
      assert(bounty&&!bounty.nativeBooleans[835]);
      assert(producer.selection.powerItems.includes(other.itemId)&&other.itemId!==previous);
      previous=other.itemId;
      report.spawns.push(pair.map(value=>[value.itemId,value.x/256,value.y/256]));
    }
    const stale=drop(f,"I007",positions[1]);
    const prior=latest().find(value=>value!==stale&&value.x===stale.x&&value.y===stale.y);
    match.frame=match.started+13*2400-1;
    replay(match,1);
    assert(match.drops.includes(prior)&&!match.drops.includes(stale));
    match.reset();
    assert.equal(match.drops.length,0);
    assert.equal(match.phase,"picking");
  }
  report.cases.push("Original first game frame, two-minute boundary, twelve nonrepeating draws, per-rect retirement and reset");
  for(const easy of [false,true])for(const first of [true,false]) {
    const f=fixture("sven",easy),{match,hero}=f;
    match.frame=1200*3+3;
    for(let slot=0;slot<6;slot++)put(f,"I0B1",slot);
    const before=hero.gold;
    const value=pickup(f,"I0RC",{nativeBooleans:{835:first}});
    assert.equal(hero.gold-before,first?100:56);
    assert.equal(hero.xp,first?100:65);
    assert(hero.inventory.every(item=>item.id==="I0B1"));
    assert(!runeItems.consume(match,hero,value,()=>assert.fail("Duplicate pickup")).ok);
    const event=events(match,"runeBounty")[0];
    assert.equal(event.audienceActor,0);
    const credit=events(match,"bountyGold")[0];
    assert.equal(credit.x,hero.x/256);
    assert.equal(credit.y,hero.y/256);
    assert.equal(credit.recipient,hero.id);
    assert.equal(credit.audienceActor,0);
    assert.equal(credit.observers,false);
    assert.equal(credit.effect.attachment,"overhead");
    assert.equal(credit.floatingText.colorRgba[1],220);
    assert.equal(credit.text,"+"+event.gold);
    assert.equal(match.events.filter(item=>item.floatingText).length,1);
    assert(events(match,"skillSound").some(e=>e.key==="runeBounty"));
    replay(match,2);
  }
  {
    const f=fixture(),{match,hero}=f;
    const value=drop(f,"I0RC");
    hero.hp=50;
    assert(runeItems.consume(match,hero,value,()=>{}).ok);
    const credits=events(match,"bountyGold");
    assert.equal(credits.length,1);
    assert.equal(credits[0].text,"+50");
    assert.deepEqual(credits[0].floatingText,data.runeRules.bounty.floatingText);
    assert(!credits[0].effect);
  }
  {
    const f=fixture(),{match,hero}=f;
    const value=drop(f,"I006");
    hero.illusion=true;
    assert(!match.command({actor:0,type:"pickup",target:value.id}));
    hero.illusion=false;
    let calls=0;
    assert(runeItems.consume(match,hero,value,context=>{
      calls++;
      assert(Object.isFrozen(context));
      assert(match.drops.includes(value)&&value.powerupCollector===hero.id);
      assert(!runeItems.consume(match,hero,value,()=>calls++).ok);
    }).ok);
    assert.equal(calls,1);
    assert(!match.drops.includes(value));
  }
  report.cases.push("FUO handle-local opening flag, M-minute rewards, full inventory and exactly-once pickup");
  {
    const f=fixture(),{match,hero}=f;
    hero.slowUntil=match.frame+1000;
    hero.slowPercent=80;
    pickup(f,"I006");
    assert.equal(match.stats(hero).speed,522);
    assert(hasUnitAbility(match,hero,"B01R"));
    assert(runeItems.visuals(match).some(v=>v.model.endsWith("hastefx.mdx")));
    replay(match,599);
    assert.equal(match.stats(hero).speed,522);
    replay(match,1);
    assert(!hasUnitAbility(match,hero,"B01R"));
    assert(match.stats(hero).speed<522);
  }
  {
    const f=fixture(),{match,hero,enemy}=f;
    pickup(f,"I008");
    const hp=hero.hp,mp=hero.mana;
    replay(match,6);
    assert.equal(hero.hp-hp,3000);
    assert.equal(hero.mana-mp,2000);
    match.damage(enemy,hero,100,"pure");
    assert(!hasUnitAbility(match,hero,"B01S"));
    pickup(f,"I008");
    hero.hp=hero.maxHp;
    hero.mana=hero.maxMana;
    replay(match,2);
    assert(!hasUnitAbility(match,hero,"B01S"));
  }
  {
    const f=fixture(),{match,hero,enemy}=f;
    hero.skillState.buffs=["B09Y"];
    pickup(f,"I00J");
    assert(!hasUnitAbility(match,hero,"B09Y"));
    assert(match.isInvisible(hero));
    assert(!match.visibleTo(enemy.team,hero));
    enemy.trueSightRadius=900;
    assert(match.visibleTo(enemy.team,hero));
    hero.nextAttack=0;
    match.forcePosition(enemy,hero.x+95*256,hero.y);
    send(match,0,"attack",{target:enemy.id});
    replay(match,1);
    assert(!match.isInvisible(hero));
    hero.nextAttack=5000;
    pickup(f,"I00J");
    hero.skills[0]=1;
    send(match,0,"cast",{arg:0,target:enemy.id});
    replay(match,12);
    assert(!match.isInvisible(hero));
  }
  {
    const f=fixture(),control=fixture(),{match,hero}=f;
    pickup(f,"I008");
    control.match.advance();
    replay(match,599);
    assert(hasUnitAbility(match,hero,"B01S"));
    replay(match,1);
    replay(control.match,600);
    assert(!hasUnitAbility(match,hero,"B01S"));
    assert.equal(hero.hp-control.hero.hp,300000);
    assert.equal(hero.mana-control.hero.mana,200000);
  }
  for(const id of ["I0AP","I0AO","I0AN","I05F","I05D"]) {
    const f=fixture(),{match,hero}=f,active=data.itemCatalog[id].active;
    put(f,id);
    send(match,0,"use",{arg:2});
    assert(hero.itemRegeneration);
    if(active.transformTo)assert.equal(hero.inventory[2].id,active.transformTo);
    pickup(f,"I008");
    hero.hp=hero.maxHp;
    hero.mana=hero.maxMana;
    replay(match,2);
    assert(!hasUnitAbility(match,hero,"B01S"));
    assert.equal(Boolean(hero.itemRegeneration),active.abilityId!=="A0FO",id);
    hero.hp-=10000;
    hero.mana-=10000;
    const control=fixture();
    control.match.frame=match.frame;
    control.hero.hp=hero.hp;
    control.hero.mana=hero.mana;
    replay(match,20);
    replay(control.match,20);
    const recovered=hero.hp-control.hero.hp+hero.mana-control.hero.mana;
    if(active.abilityId==="A0FO")assert.equal(recovered,0);
    else assert(recovered>0);
  }
  report.cases.push("FPO removal of Bottle B04A only, independent salve and clarity, full native regeneration totals");
  {
    const f=fixture(),{match,hero}=f;
    pickup(f,"I00K");
    assert.equal(getNativeRoar(match,hero).ability,"AIrr");
    assert.equal(events(match,"pickup").length,1);
  }
  report.cases.push("Haste, regeneration, invisibility, detection, attack and spell break, original I00K handling");
  function images(match,hero) {
    return [...match.units.values()].filter(unit=>unit!==hero&&unit.hp>0&&(unit.illusion||unit.isIllusion)&&unit.ownerHeroId===hero.id);
  }
  for(const key of ["sven","lina"]) {
    const f=fixture(key),{match,hero}=f;
    pickup(f,"I007");
    assert.equal(images(match,hero).length,2);
    replay(match,10);
    assert.equal(images(match,hero).length,2);
  }
  report.cases.push("G1O deploys two real melee or ranged replicas through the mirror item module");
  for(const id of producer.itemIds) {
    const f=fixture(),{match,hero}=f;
    const before=hero.gold;
    const bottle=storeRune(f,id,{nativeBooleans:{835:true}});
    assert.equal(hero.gold,before);
    assert(!events(match,"pickup").length);
    assert(!getNativeRoar(match,hero));
    assert(!match.isInvisible(hero));
    assert(!images(match,hero).length);
    replay(match,9);
    assert.equal(hero.inventory[2].id,bottle.id);
    send(match,0,"use",{arg:2});
    assert.equal(hero.inventory[2].id,"I0AP");
    assert.equal(hero.inventory[2].acquiredAtMs,37);
    assert.equal(events(match,"pickup").filter(e=>e.itemId===id).length,1);
    if(id==="I0RC")assert.equal(hero.xp,50);
    if(id==="I00K")assert.equal(getNativeRoar(match,hero).ability,"AIrr");
    if(id==="I007")assert.equal(images(match,hero).length,2);
    if(id==="I006")assert.equal(match.stats(hero).speed,522);
    if(id==="I00J")assert(match.isInvisible(hero));
    if(id==="I008")assert(hasUnitAbility(match,hero,"B01S"));
    replay(match,3);
  }
  {
    const f=fixture("earthshaker"), {match,hero}=f;
    storeRune(f,"I00K");
    replay(match,2399);
    assert.equal(hero.inventory[2].id,"I0H0");
    replay(match,1);
    assert.equal(hero.inventory[2].id,"I0AP");
    assert.equal(events(match,"pickup").filter(e=>e.itemId==="I00K").length,1);
    replay(match,3);
    assert.equal(getNativeRoar(match,hero)?.ability,"AIrr");
  }
  for(const reason of ["differentSlot","sold","dead"]) {
    const f=fixture(),{match,hero}=f;
    const bottle=storeRune(f,"I0RC");
    if(reason==="differentSlot") {
      hero.inventory[3]=hero.inventory[2];
      hero.inventory[2]=null;
      assert(!match.command({actor:0,type:"use",arg:3}));
    }
    if(reason==="sold")put(f,"I0B1");
    if(reason==="dead") {
      hero.hp=0;
      hero.respawn=bottle.storedRune.until+100;
    }
    match.frame=bottle.storedRune.until-1;
    replay(match,1);
    assert(!events(match,"runeBounty").length);
    if(reason==="dead") {
      assert.equal(hero.inventory[2].id,"I0RE");
      assert.equal(hero.inventory[2].storedRune.until,match.frame+2400);
    }
  }
  report.cases.push("All six Bottle forms, explicit and timed release, fresh handle flag, native repair, identity and death");
  {
    const f=fixture(),{match,hero}=f;
    put(f,"I0AM");
    assert(!match.command({actor:0,type:"usePoint",arg:2,x:-960,y:832}));
    assert(!hero.itemCooldowns.A0FO);
    const fountain=match.structures.find(unit=>unit.role==="fountain"&&unit.team===hero.team);
    fountain.hp=fountain.maxHp;
    match.forcePosition(hero,fountain.x+750*256+1,fountain.y);
    replay(match,15);
    assert.equal(hero.inventory[2].id,"I0AM");
    match.forcePosition(hero,fountain.x+750*256,fountain.y);
    replay(match,15);
    assert.equal(hero.inventory[2].id,"I0AP");
    put(f,"I0AM");
    match.forcePosition(hero,fountain.x+100*256,fountain.y);
    send(match,0,"usePoint",{arg:2,x:Math.round(fountain.x/256),y:Math.round(fountain.y/256)});
    assert.equal(hero.inventory[2].id,"I0AP");
    assert(events(match,"bottleRefill").length>=2);
  }
  report.cases.push("Fountain 750 boundary, periodic and manually targeted refill, invalid target no charge");
  report.passed=true;
} finally {
  await writeFile(new URL(isolated?"isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,frames:report.frames,orders:report.orders.length,cases:report.cases}));

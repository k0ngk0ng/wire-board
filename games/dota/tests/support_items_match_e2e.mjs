import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {worldPoint} from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation} from "../shared/movement.mjs";
import {slowModifiers,speedModifiers} from "../shared/skill-modifiers.mjs";
import {hasUnitAbility} from "../shared/spell-protection.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/support-items/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated");
const report={passed:false,isolated,nativeRuntimeObserved:false,cases:[],frames:0,orders:[],proof:[]};
try {
  const moduleURL=new URL("../shared/support-items.mjs",import.meta.url);
  const {supportItems}=await import(moduleURL);
  if(isolated) {
    const matchURL=new URL("../shared/match.mjs",import.meta.url),inventoryURL=new URL("../shared/item-effects.mjs",import.meta.url);
    const statement='import {supportItems} from "./support-items.mjs";\n';
    registerHooks({load(url,context,next) {
      const loaded=next(url,context);
      if(url!==matchURL.href&&url!==inventoryURL.href)return loaded;
      let source=Buffer.from(loaded.source).toString();
      if(source.includes("supportItems")||source.includes("itemModules")||source.includes("item-abilities.mjs"))return loaded;
      function inject(marker,value) {
        assert(source.includes(marker),"Fixture hook no longer matches "+marker);
        source=source.replace(marker,value);
      }
      if(url===matchURL.href) {
        inject("unitStats(unit,stats){","unitStats(unit,stats){stats=supportItems.modifyStats(this,unit,stats);");
        inject('broadcastHeroKits(this,"onInventorySync",hero);','broadcastHeroKits(this,"onInventorySync",hero);supportItems.onInventorySync(this,hero);');
        inject('    if(!Number.isSafeInteger(amount)||amount<0)throw Error("Incoming damage', '    amount=supportItems.modifyDamage(this,source,target,amount,type,options);\n    if(!Number.isSafeInteger(amount)||amount<0)throw Error("Incoming damage');
        inject('    broadcastHeroKits(this,"onUnitDeath",killer,unit,','    supportItems.onDeath(this,killer,unit);\n    broadcastHeroKits(this,"onUnitDeath",killer,unit,');
        inject("updateItemEffects(this,hero);","updateItemEffects(this,hero);supportItems.onTick(this,hero);");
      } else {
        inject(' const result=match.itemRules.use(hero,slot,',' if(!supportItems.canUse(match,hero,target,active,order))return false;\n const result=match.itemRules.use(hero,slot,');
        inject('  applyItemEffect(match,hero,target,event.effect,event.point,entry.id);','  if(!supportItems.use(match,hero,target,event))applyItemEffect(match,hero,target,event.effect,event.point,entry.id);');
      }
      return {...loaded,source:statement+source};
    }});
  }
  const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
  const {heroes,armorDamage}=await import("../shared/combat-rules.mjs");
  const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
  const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  if(isolated) {
    const active=JSON.parse(await readFile(new URL("data.json",out)));
    for(const [id,value] of Object.entries(active)) {
      data.itemCatalog[id].active=value;
      Object.assign(data.explicitSounds,value.explicitSounds);
    }
  }
  report.ruleVersion=ruleVersion;
  const send=(match,actor,type,fields)=>{
    const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    assert(bytes.byteLength<=20&&match.apply(decodeOperation(bytes)));
    if(type!=="pick")report.orders.push({actor,type,bytes:bytes.byteLength,fields});
    match.advance();
  };
  function fixture() {
    const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1,0]});
    for(const [actor,key] of ["sven","lina","sniper","crystalMaiden"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
    for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
    const [hero,ally,enemy,other]=match.players;
    for(const unit of match.players) {
      Object.assign(unit,worldPoint([-960,-660,-380,-1160][unit.actor],832),{level:16,points:0,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"},nextAttack:5000});
      match.updateVitals(unit);
      unit.hp=1000000;
      unit.maxHp=2000000;
      unit.mana=unit.maxMana=100000;
    }
    const creep=[...match.units.values()].find(value=>value.kind==="creep"&&value.team===hero.team);
    Object.assign(creep,worldPoint(-750,832),{hp:50000,maxHp:100000,idleAggro:false,order:{type:"hold"},stunUntil:5000});
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    return {match,hero,ally,enemy,other,creep};
  }
  function replay(match,count) {
    const peer=new DotaMatch(grid,data,"duel");
    peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
    for(let n=0;n<count;n++) {
      match.advance();
      peer.advance();
      assert.equal(match.checksum(),peer.checksum(),"Replay mismatch at "+match.frame);
      report.frames++;
    }
    report.proof.push([match.frame,match.checksum()]);
  }
  function put(match,holder,id,slot=0,acquired=0) {
    holder.inventory[slot]=id?match.itemRules.newEntry(id,acquired):null;
    match.syncInventory(holder);
    return holder.inventory[slot];
  }
  function use(match,holder,slot=0) {
    const id=holder.inventory[slot].id,active=data.itemCatalog[id].active,mana=holder.mana;
    const regen=(match.frame+1-match.started)%20===0?match.stats(holder).manaRegen:0;
    send(match,holder.actor,"use",{arg:slot});
    assert.equal(holder.mana,Math.min(holder.maxMana,mana+regen)-active.manaCostHundredths);
    assert.equal(holder.itemCooldowns[data.itemCatalog[id].cooldownGroup],(match.frame-match.started)*50+active.cooldownMs);
    assert(match.events.some(e=>e.kind==="item"&&e.source===holder.id&&e.itemId===id));
    holder.idleAggro=false;
    holder.nextAttack=5000;
    return match.frame;
  }
  const armor=(match,unit)=>match.stats(unit).armor100;
  const speed=(match,unit)=>speedModifiers(unit,match.frame);
  const marker=(unit,id)=>unit.skillState?.nativeIntegers?.[id]??0;
  const slow=(match,unit)=>slowModifiers(unit,match.frame);
  const weapon={origin:"weapon",attack:true,attackType:"hero",damageType:"DAMAGE_TYPE_NORMAL",ranged:true};
  const visuals=match=>{
    const before=match.checksum();
    const result=supportItems.visuals(match);
    assert.equal(match.checksum(),before);
    return result;
  };
  {
    const {match,hero,ally,enemy,other,creep}=fixture();
    ally.x=hero.x+750*256;
    other.x=hero.x+750*256+1;
    const base=armor(match,ally),outside=armor(match,other),ordinary=armor(match,creep);
    put(match,hero,"I066");
    const at=use(match,hero);
    assert.equal(armor(match,ally),base+200);
    assert.equal(armor(match,other),outside);
    assert.equal(armor(match,creep),ordinary+200);
    assert(!hasUnitAbility(match,enemy,"Bdef"));
    assert(!match.command({actor:0,type:"use",arg:0}));
    replay(match,499);
    assert.equal(armor(match,ally),base+200);
    replay(match,1);
    assert.equal(match.frame,at+500);
    assert.equal(armor(match,ally),base);
    assert.equal(armor(match,creep),ordinary+200);
    replay(match,100);
    assert.equal(armor(match,creep),ordinary);
  }
  {
    const {match,hero,ally,other,enemy,creep}=fixture();
    const regen=match.stats(ally).hpRegen;
    put(match,hero,"I093");
    assert.equal(match.stats(ally).hpRegen,regen+400);
    const base=armor(match,ally);
    ally.x=hero.x+775*256;
    other.x=hero.x+775*256+1;
    hero.hp=hero.maxHp-20;
    use(match,hero);
    assert.equal(hero.hp,hero.maxHp);
    assert.equal(ally.hp,1025000);
    assert.equal(armor(match,ally),base);
    assert.equal(other.hp,1000000);
    assert.equal(creep.hp,75000);
    assert.equal(enemy.hp,1000000);
    assert.equal(marker(ally,4258),1);
    assert.equal(marker(creep,4258),0);
    ally.x=hero.x+200*256;
    put(match,ally,"I093");
    use(match,ally);
    assert.equal(ally.hp,1025000);
    assert.equal(creep.hp,100000);
    assert(match.events.some(event=>event.kind==="interfaceError"&&event.audienceActor===1));
    replay(match,499);
    assert.equal(marker(ally,4258),2);
  }
  report.cases.push("Buckler hero/nonhero durations, Mekansm two radii, regeneration, capped healing and hero lockout");
  {
    const {match,hero,ally,other,enemy,creep}=fixture();
    put(match,hero,"I0K6");
    ally.x=hero.x+925*256;
    other.x=ally.x+1;
    const at=use(match,hero);
    assert(hasUnitAbility(match,ally,"B0BT")&&hasUnitAbility(match,creep,"B0BT"));
    assert(!hasUnitAbility(match,other,"B0BT"));
    assert(visuals(match).some(item=>item.target===hero.id&&item.model.endsWith("gaiashield.mdx")));
    assert.equal(match.damage(enemy,ally,40000,"magic"),0);
    assert.equal(match.damage(enemy,ally,2000,"pure"),2000);
    assert(match.damage(enemy,ally,2000,"physical",weapon)>0);
    assert.equal(match.damage(enemy,ally,20000,"magic"),5000);
    assert(!hasUnitAbility(match,ally,"B0BT"));
    assert.equal(marker(ally,4278),1);
    assert.equal(match.damage(enemy,hero,40000,"magic"),0);
    assert.equal(match.damage(enemy,hero,40000,"magic"),2000);
    put(match,ally,"I0K6");
    use(match,ally);
    assert(!hasUnitAbility(match,ally,"B0BT"));
    replay(match,at+240-match.frame);
    assert(!hasUnitAbility(match,creep,"B0BT"));
    assert.equal(marker(hero,4278),1);
    replay(match,760);
    assert.equal(marker(hero,4278),2);
  }
  report.cases.push("Pipe after resistance, magic depletion and overflow, pure and physical bypass, lane unit and lockout");
  {
    const {match,hero,ally,enemy,other}=fixture();
    for(const [unit,reduction] of [[hero,4000],[ally,2000]]) {
      const before=armor(match,unit);
      put(match,unit,"I0QY");
      const expected=before+500+2*match.blueprint(unit).armorPerAgilityHundredths;
      assert.equal(armor(match,unit),expected);
      const normal=armorDamage(20000,expected),seen=new Set();
      for(let i=0;i<40;i++)seen.add(match.damage(enemy,unit,20000,"physical",weapon));
      assert.deepEqual([...seen].sort((a,b)=>a-b),[normal-reduction,normal]);
    }
    const prior=armor(match,ally);
    use(match,hero);
    assert.equal(armor(match,ally),prior+200);
    assert.equal(marker(ally,4346),1);
    assert.equal(match.damage(enemy,ally,20000,"physical",weapon),armorDamage(20000,prior+200)-5000);
    assert.equal(match.damage(enemy,other,1000,"physical",weapon),0);
    assert.equal(match.damage(enemy,ally,10000,"magic"),7500);
    assert(match.events.some(event=>event.kind==="skillSound"&&event.key==="supportCrimson"));
    replay(match,200);
    assert.equal(armor(match,ally),prior);
    use(match,ally);
    assert.equal(armor(match,ally),prior);
    replay(match,1200);
    assert.equal(marker(ally,4346),2);
  }
  report.cases.push("Crimson native ranged and melee passive blocks, armor and active block priority, cooldown and independent marker");
  {
    const {match,hero,ally,creep,other}=fixture();
    const item=put(match,hero,"I0NE",2,75);
    assert.equal(item.charges,6);
    assert.deepEqual(speed(match,ally),{move:500,attack:500});
    other.x=hero.x+925*256;
    use(match,hero,2);
    assert.equal(item.charges,5);
    assert.deepEqual(speed(match,ally),{move:1500,attack:1500});
    assert.deepEqual(speed(match,other),{move:1000,attack:1000});
    assert.deepEqual(speed(match,creep),{move:500,attack:500});
    replay(match,120);
    assert.deepEqual(speed(match,ally),{move:500,attack:500});
    replay(match,480);
    item.charges=0;
    assert(!match.command({actor:0,type:"use",arg:2}));
    item.charges=1;
    use(match,hero,2);
    assert.deepEqual(hero.inventory[2],{id:"I0NK",charges:0,acquiredAtMs:75});
    assert.deepEqual(speed(match,ally),{move:1500,attack:1500});
  }
  report.cases.push("Drum player-controlled versus lane filters, charged and empty item, 5% aura retained");
  for(const [normal,limited] of [["I067","I06A"],["I0P1","I0P4"]]) {
    const {match,hero,ally,other,creep}=fixture();
    const baseline=armor(match,creep),heroArmor=armor(match,ally),mp=match.stats(ally).manaRegen,creepMp=match.stats(creep).manaRegen;
    put(match,hero,normal,4,31);
    const self=match.stats(hero);
    assert.equal(armor(match,creep),baseline+200);
    assert.equal(match.stats(ally).manaRegen,mp+65);
    use(match,hero,4);
    assert.deepEqual(hero.inventory[4],{id:limited,charges:0,acquiredAtMs:31});
    assert.equal(armor(match,creep),baseline);
    assert.equal(armor(match,ally),heroArmor+200);
    assert.equal(match.stats(creep).manaRegen,creepMp+65);
    assert.equal(match.stats(hero).max,self.max);
    put(match,other,normal);
    assert.equal(armor(match,creep),baseline+200);
    assert.equal(armor(match,ally),heroArmor+200);
    assert.equal(match.stats(ally).manaRegen,mp+65);
    use(match,hero,4);
    assert.equal(hero.inventory[4].id,normal);
    put(match,hero,null,4);
    put(match,other,null);
    assert.equal(armor(match,creep),baseline);
    assert.equal(match.stats(ally).manaRegen,mp);
    replay(match,4);
  }
  report.cases.push("Basilius and Aquila bidirectional armor-only toggle and non-stacking mana recovery");
  {
    const {match,hero,enemy}=fixture();
    enemy.x=hero.x+171*256;
    put(match,hero,"I00Z");
    assert.equal(slow(match,enemy).attack,4000);
    const at=use(match,hero);
    assert(visuals(match).some(item=>item.model.endsWith("shiva's_guard_fx.mdx")));
    replay(match,1);
    assert.equal(enemy.hp,1000000);
    replay(match,1);
    assert.equal(enemy.hp,985000);
    assert.deepEqual(slow(match,enemy).movement,[4000]);
    assert(match.reveals.some(point=>point.ability==="A0T9"&&point.radius===800));
    replay(match,44);
    assert.equal(match.events.filter(event=>event.kind==="shivaImpact"&&event.target===enemy.id).length,1);
    assert(!match.reveals.some(point=>point.ability==="A0T9"));
    assert.equal(match.frame,at+46);
    replay(match,36);
    assert.equal(slow(match,enemy).movement.length,0);
  }
  for(const variant of ["edge","outside","invisible","moving"]) {
    const {match,hero,enemy}=fixture();
    put(match,hero,"I00Z");
    enemy.x=hero.x+927*256+Number(variant==="outside");
    enemy.invisible=variant==="invisible";
    match.vision.update(match,true);
    use(match,hero);
    replay(match,10);
    if(variant==="moving")match.forcePosition(hero,hero.x+350*256,hero.y);
    replay(match,36);
    const hit=match.events.find(event=>event.kind==="shivaImpact"&&event.target===enemy.id);
    assert.equal(Boolean(hit),["edge","moving"].includes(variant));
    if(variant==="edge")assert.equal(hit.evaluation,37);
    if(variant==="moving")assert(hit.evaluation<37);
  }
  report.cases.push("Shiva moving ring, first and last exact edges, visibility, one hit, original model and aura");
  {
    const {match,hero,enemy}=fixture();
    enemy.x=hero.x+1050*256;
    put(match,hero,"I0GH");
    use(match,hero);
    assert(hasUnitAbility(match,enemy,"Bdet"));
    assert(!slow(match,enemy).movement.length);
    assert.equal(hero.inventory[0].charges,1);
    assert(!match.reveals.some(point=>point.ability==="AItb"));
    enemy.invisible=true;
    enemy.x=hero.x+1250*256;
    replay(match,1);
    assert(match.detectedTo(hero.team,enemy));
    assert.deepEqual(slow(match,enemy).movement,[1500]);
    enemy.invisible=false;
    replay(match,1);
    assert.equal(slow(match,enemy).movement.length,0);
    enemy.invisible=true;
    match.damage(enemy,hero,hero.hp,"pure");
    replay(match,1);
    assert(match.detectedTo(hero.team,enemy));
    replay(match,237);
    assert(!match.detectedTo(hero.team,enemy));
    assert(!hasUnitAbility(match,enemy,"Bdet"));
  }
  {
    const {match,hero,enemy}=fixture();
    enemy.x=hero.x+1050*256+1;
    enemy.invisible=true;
    put(match,hero,"I0GH");
    use(match,hero);
    enemy.x=hero.x+100*256;
    replay(match,1);
    assert(!match.detectedTo(hero.team,enemy));
    put(match,hero,"I04D");
    enemy.x=hero.x+1100*256;
    assert(match.detectedTo(hero.team,enemy));
    enemy.x++;
    assert(!match.detectedTo(hero.team,enemy));
    enemy.x--;
    assert(visuals(match).some(e=>e.target===hero.id&&e.audienceTeams?.includes(hero.team)&&e.observers));
    put(match,hero,null);
    assert(!match.detectedTo(hero.team,enemy));
    put(match,hero,"I04D");
    match.damage(enemy,hero,hero.hp,"pure");
    assert(!hero.inventory[0]);
    assert(match.drops.some(drop=>drop.itemId==="I04D"&&drop.x===hero.x&&drop.y===hero.y));
    assert(!match.detectedTo(hero.team,enemy));
    replay(match,3);
  }
  {
    const {match,hero,enemy}=fixture();
    put(match,hero,"I05H");
    send(match,0,"usePoint",{arg:0,x:-880,y:832});
    replay(match,1);
    const ward=[...match.units.values()].find(unit=>unit.kind==="summoned"&&unit.key==="oeye");
    assert(ward&&ward.trueSightRadius===850);
    assert.equal(match.sight(ward),75);
    enemy.invisible=true;
    enemy.x=ward.x+850*256;
    assert(match.detectedTo(hero.team,enemy));
    enemy.x++;
    assert(!match.detectedTo(hero.team,enemy));
    ward.expires=match.frame+1;
    replay(match,2);
    assert(!match.units.get(ward.id)?.hp);
  }
  report.cases.push("Dust follows targets through movement and source death, Gem acquisition and death drop, sentry detector and natural sight separation");
  report.passed=true;
} finally {
  await writeFile(new URL(isolated?"isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,frames:report.frames,orders:report.orders.length,cases:report.cases}));

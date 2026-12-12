import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/rubick/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated");
const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url);
const source=await readFile(registry,"utf8"),registered=/\brubick\s*:\s*rubickKit\b/.test(source);
const report={passed:false,isolated,registered,nativeRuntimeObserved:false,releaseReady:false,maxOperationBytes:0,replayedFrames:0,cases:[]};
try{
  if(!isolated)assert(registered,"Grand Magus must be centrally registered");
  if(isolated&&!registered)registerHooks({load(url,context,next){
    const module=next(url,context);
    if(url!==registry.href)return module;
    const marker="export const heroKeys=";
    assert(source.includes(marker));
    return {...module,source:source.replace(marker,'import {rubickKit} from "./rubick.mjs";\nkits.rubick=rubickKit;\n'+marker)};
  }});
  const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
  const {heroes,worldPoint}=await import("../shared/combat-rules.mjs");
  const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
  const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
  const {isPaused}=await import("../shared/status.mjs");
  const {abilityAvailable,spellTarget,spellCommands,abilityCommand,abilityRank}=await import("../shared/ability-commands.mjs");
  const {heroKit}=await import("../shared/hero-kits/registry.mjs");
  const {skillAttackBonus}=await import("../shared/skill-modifiers.mjs");
  const {blindMissBasisPoints}=await import("../shared/blind.mjs");
  const {isSilenced}=await import("../shared/silence.mjs");
  const {decodeOperation,encodeOperation}=await import("../shared/movement.mjs");
  const {computerOrder}=await import("../shared/opponent.mjs");
  assert(heroes.includes("rubick"));
  const candidate=process.argv.slice(2).find(value=>!value.startsWith("--"));
  const raw=await readFile(candidate?pathToFileURL(candidate):new URL("assets/combat.json",base));
  const data=JSON.parse(raw),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
  const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
  report.ruleVersion=ruleVersion;
  report.combatSha256=digest(raw);
  report.gridSha256=digest(grid);
  if(isolated){
    const prepared=JSON.parse(await readFile(new URL("data.json",out)));
    data.heroes.rubick=JSON.parse(await readFile(new URL("source.json",out))).hero;
    Object.assign(data.abilities,prepared.abilities);
    Object.assign(data.summonedUnits,prepared.summonedUnits);
    Object.assign(data.explicitSounds,prepared.explicitSounds);
    data.heroKits.rubick=prepared;
  }
  assert.equal(data.heroes.rubick.id,"E02X");
  report.heroCount=Object.keys(data.heroes).length;
  if(!isolated)assert.deepEqual([...heroes].sort(),Object.keys(data.heroes).sort());
  function send(match,unit,type,fields={}){
    const actor=typeof unit==="number"?unit:unit.actor;
    const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
    assert(match.apply(decodeOperation(bytes)));
    match.advance();
    return bytes.byteLength;
  }
  function fixture(picks=["sniper","rubick","sven","lina"]){
    const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1,1]});
    for(const [actor,key] of picks.entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
    assert.equal(match.phase,"playing");
    for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
    const [ally,hero,enemy,other]=match.players;
    for(const [unit,x] of [[ally,-1400],[hero,-960],[enemy,-860],[other,-200]]){
      Object.assign(unit,worldPoint(x,832),{level:16,points:20,idleAggro:false,order:{type:"hold"},nextAttack:1000000,gold:0});
      match.updateVitals(unit);
      unit.hp=unit.maxHp=2000000;
      unit.mana=unit.maxMana=1000000;
    }
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    return {match,hero,ally,enemy,other};
  }
  function replay(match,count){
    const peer=new DotaMatch(grid,data,match.mode);
    const encoded=JSON.stringify(match.checkpoint());
    report.maxCheckpointBytes=Math.max(report.maxCheckpointBytes??0,Buffer.byteLength(encoded));
    peer.restore(JSON.parse(encoded));
    assert.equal(match.checksum(),peer.checksum());
    for(let i=0;i<count;i++){
      const previous=match.eventId;
      match.advance();
      peer.advance();
      assert.equal(match.checksum(),peer.checksum());
      assert.deepEqual(match.events.filter(event=>event.n>previous),peer.events.filter(event=>event.n>previous));
      report.replayedFrames++;
    }
  }
  function learn(match,hero,slot,rank=1){
    for(let i=1;i<=rank;i++){
      send(match,hero,"learn",{arg:slot});
      assert.equal(hero.skills[slot],i);
    }
  }
  function cast(match,hero,slot,target){
    const before=match.eventId;
    if(Array.isArray(target))send(match,hero,"groundCast",{arg:slot,x:target[0],y:target[1]});
    else send(match,hero,"cast",{arg:slot,target:target?.id??0});
    for(let i=0;i<40;i++){
      const event=match.events.find(value=>value.n>before&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);
      if(event){
        hero.idleAggro=false;
        return event.frame;
      }
      match.advance();
    }
    assert.fail("Cast failed for "+slot);
  }
  const tests=[];
  function check(name,test){tests.push([name,test]);}
  function freeze(match,unit){
    match.clearOrder(unit);
    unit.nextAttack=1000000;
    unit.idleAggro=false;
    unit.order={type:"hold"};
  }
  function nextEvent(match,kind,limit=40){
    for(let i=0;i<=limit;i++){
      const event=match.events.find(value=>value.kind===kind);
      if(event)return event;
      match.advance();
    }
    assert.fail("Missing "+kind);
  }
  function position(match,unit,x,y=832){
    Object.assign(unit,worldPoint(x,y));
    match.unitBodies.invalidate();
    match.vision.update(match,true);
  }
  function playUntil(match,predicate,limit=80){
    for(let i=0;i<=limit;i++){
      if(predicate())return;
      match.advance();
    }
    assert.fail("Timed out at frame "+match.frame);
  }
  const rawcode=id=>Buffer.from(id,"ascii").readUInt32BE();
  const learned=hero=>hero.skillState?.rubick?.stolen;
  const sample=(match,hero)=>({rank:abilityRank(match,hero,6),target:spellTarget(match,hero,6),id:abilityCommand(match,hero,6)?.abilityId});
  const learnAll=(match,hero)=>{for(let slot=0;slot<4;slot++)learn(match,hero,slot);};
  function steal(match,hero,enemy){
    const at=cast(match,hero,3,enemy);
    assert(!abilityAvailable(match,hero,6));
    playUntil(match,()=>learned(hero));
    return at;
  }
  check("levels-placeholders-and-hidden-commands",()=>{
    const {match,hero}=fixture();
    assert(hero.cooldowns.length>=8);
    assert(!abilityAvailable(match,hero,5)&&!abilityAvailable(match,hero,6)&&!abilityAvailable(match,hero,7));
    for(const id of ["A27I","A27K","A27J"])assert(hasUnitAbility(match,hero,id));
    for(let slot=0;slot<4;slot++){
      for(const [index,level] of (slot===3?[6,11,16]:[1,3,5,7]).entries()){
        hero.level=level-1;
        assert(!match.command({actor:hero.actor,type:"learn",arg:slot}));
        hero.level=level;
        send(match,hero,"learn",{arg:slot});
        assert.equal(hero.skills[slot],index+1);
      }
      if(slot<3)assert(!hasUnitAbility(match,hero,["A27I","A27K","A27J"][slot]));
    }
    assert(!match.canCast(hero,2));
    assert(!match.canCast(hero,5)&&!match.canCast(hero,6));
    replay(match,5);
  });
  for(let rank=1;rank<=4;rank++){
    check("telekinesis-lift-select-and-land-"+rank,()=>{
      const {match,hero,enemy,other,ally}=fixture();
      learn(match,hero,0,rank);
      position(match,other,-135);
      assert(!match.canCast(hero,0,ally));
      const at=cast(match,hero,0,enemy);
      assert.equal(hero.maxMana-hero.mana,12000);
      assert.equal(hero.cooldowns[0],at+440);
      assert(abilityAvailable(match,hero,5)&&!abilityAvailable(match,hero,0));
      assert(hasUnitAbility(match,hero,"A27X"));
      assert.equal(enemy.stunBuff,"B00Q");
      assert.equal(enemy.stunUntil,at+25+5*rank);
      assert(enemy.pathingDisabled);
      assert(heroVisuals(match).some(row=>row.target===enemy.id&&row.model.endsWith("antigravitytarget.mdx")));
      assert([...match.units.values()].some(unit=>unit.key==="e00E"&&unit.ownerActor===enemy.actor&&unit.ability==="A282"));
      replay(match,1);
      assert.equal(enemy.skillState.nativeFlyHeightFixed,40*256);
      cast(match,hero,5,[-950,1200]);
      cast(match,hero,5,[-200,832]);
      assert.equal(hero.cooldowns[0],at+440);
      assert(heroVisuals(match).some(row=>row.kind==="ground"&&row.model.endsWith("generalauratarget.mdx")&&row.x===-485*256));
      replay(match,at+25+5*rank-match.frame);
      assert(enemy.pathingDisabled&&!abilityAvailable(match,hero,5));
      replay(match,1);
      assert.equal(enemy.x,-485*256);
      assert.equal(enemy.y,832*256);
      assert(!enemy.pathingDisabled&&enemy.skillState.nativeFlyHeightFixed===0);
      assert.equal(other.stunUntil,match.frame+15+5*rank);
      assert.equal(other.stunBuff,"BPSE");
      assert(enemy.stunUntil<=match.frame);
      assert(heroVisuals(match).some(row=>row.model.endsWith("warstompcaster.mdx")));
      replay(match,3);
    });
    check("fade-bolt-native-damage-and-delayed-script-"+rank,()=>{
      const {match,hero,enemy,other}=fixture();
      learn(match,hero,1,rank);
      position(match,other,-420);
      const begin=cast(match,hero,1,enemy);
      assert.equal(hero.maxMana-hero.mana,11000+1000*rank);
      assert.equal(hero.cooldowns[1],begin+20*(18-2*rank));
      assert.equal(skillAttackBonus(enemy,match.frame),0);
      replay(match,4);
      assert.equal(enemy.maxHp-enemy.hp,5250*rank);
      assert.equal(skillAttackBonus(enemy,match.frame),0);
      assert(heroVisuals(match).some(row=>row.type==="FADE"&&row.kind==="lightning"));
      replay(match,1);
      const decrease=800+600*rank;
      assert.equal(skillAttackBonus(enemy,match.frame),-decrease);
      replay(match,5);
      assert.equal(skillAttackBonus(other,match.frame),-decrease);
      assert.equal(other.maxHp-other.hp,5040*rank);
      assert.equal(match.events.filter(event=>event.kind==="rubickBoltDamage").length,2);
      assert.equal(match.events.filter(event=>event.kind==="skillSound"&&event.key==="rubickBolt").length,3);
      replay(match,195);
      assert.equal(skillAttackBonus(enemy,match.frame),0);
      assert.equal(skillAttackBonus(other,match.frame),-decrease);
      replay(match,5);
      assert.equal(skillAttackBonus(other,match.frame),0);
    });
    check("null-field-aura-and-925-radius-"+rank,()=>{
      const {match,hero,ally,enemy}=fixture();
      position(match,ally,-1885);
      learn(match,hero,2,rank);
      const spell=data.abilities.A27V,level=spell.levels[rank-1];
      assert(!hasUnitAbility(match,ally,level.book));
      replay(match,7-rank);
      assert(hasUnitAbility(match,ally,level.book)&&hasUnitAbility(match,ally,level.resistance));
      assert(!hasUnitAbility(match,ally,"B0EO"));
      assert(hasUnitAbility(match,hero,"B0EO"));
      assert(!hasUnitAbility(match,enemy,level.book));
      assert.equal(match.damage(enemy,ally,10000,"magic"),7500-rank*375);
      assert.equal(match.damage(enemy,hero,10000,"magic"),7500-rank*375);
      assert(heroVisuals(match).some(row=>row.model.endsWith("mageaura_3.mdx")));
      ally.x--;
      replay(match,6);
      assert(!hasUnitAbility(match,ally,level.book));
      assert.equal(match.damage(enemy,ally,10000,"magic"),7500);
      position(match,ally,-1120);
      replay(match,6);
      assert(hasUnitAbility(match,ally,level.book));
      match.damage(enemy,hero,hero.hp,"pure");
      replay(match,6);
      assert(!hasUnitAbility(match,ally,level.book));
    });
  }
  check("fade-script-only-shell-and-live-rank",()=>{
    const {match,hero,enemy,other}=fixture();
    learn(match,hero,1);
    position(match,other,1050);
    const victim=match.spawnSummoned(enemy,data.creeps.scourge.melee,[-395,832]);
    freeze(match,victim);
    cast(match,hero,1,enemy);
    send(match,hero,"learn",{arg:1});
    replay(match,10);
    assert.equal(skillAttackBonus(enemy,match.frame),-2000);
    assert.equal(skillAttackBonus(victim,match.frame),-1000);
    assert.equal(victim.hp,victim.maxHp);
    assert.equal(enemy.maxHp-enemy.hp,5250);
  });
  check("shield-and-no-spell",()=>{
    for(const slot of [0,1,3]){
      const {match,hero,enemy}=fixture();
      learn(match,hero,slot);
      enemy.skillState.buffs=["B0BI"];
      cast(match,hero,slot,enemy);
      assert(match.events.some(event=>event.kind==="spellBlock"));
      assert(!enemy.pathingDisabled&&!learned(hero));
      replay(match,8);
      assert(!heroVisuals(match).length);
    }
    const {match,hero,enemy}=fixture();
    learn(match,hero,3);
    cast(match,hero,3,enemy);
    replay(match,8);
    assert(!learned(hero)&&!abilityAvailable(match,hero,6));
  });
  check("telekinesis-purged-early-descent",()=>{
    const {match,hero,enemy}=fixture();
    learn(match,hero,0,4);
    cast(match,hero,0,enemy);
    replay(match,4);
    enemy.stunUntil=enemy.stunBuffUntil=0;
    delete enemy.stunBuff;
    replay(match,1);
    assert(!abilityAvailable(match,hero,5));
    replay(match,10);
    assert(!enemy.pathingDisabled&&!enemy.skillState.nativeFlyHeightFixed);
  });
  check("steal-sven-original-projectile-and-death",()=>{
    const {match,hero,enemy,ally,other}=fixture();
    learnAll(match,hero);
    learn(match,enemy,0,2);
    learn(match,enemy,3);
    cast(match,enemy,0,ally);
    assert.equal(enemy.skillState.nativeIntegers[705],rawcode("A190"));
    assert.equal(enemy.skillState.nativeIntegers[712],2);
    cast(match,enemy,3);
    assert.equal(enemy.skillState.nativeIntegers[705],rawcode("A190"));
    send(match,enemy,"learn",{arg:0});
    enemy.skillState.nativeIntegers[3000]=4;
    enemy.skillState.nativeIntegers[710]=2;
    const before=hero.mana,at=cast(match,hero,3,enemy);
    assert.equal(before-hero.mana,2500);
    assert.equal(hero.cooldowns[3],at+400);
    const projectile=[...match.units.values()].find(unit=>unit.key==="h0DB");
    assert(projectile&&projectile.ownerActor===enemy.actor&&projectile.x===enemy.x);
    assert(!abilityAvailable(match,hero,6));
    replay(match,1);
    assert.equal(projectile.x,enemy.x-27*256);
    replay(match,1);
    assert.equal(projectile.hp,0);
    assert.deepEqual(sample(match,hero),{rank:2,target:"unit",id:"A190"});
    assert.equal(hero.skillState.nativeIntegers[704],rawcode("A190"));
    assert.equal(hero.skillState.nativeIntegers[3000],4);
    assert.equal(hero.skillState.nativeIntegers[710],2);
    assert.equal(heroKit(hero.key).abilityPresentation(match,hero,6).icon,data.abilities.A190.icon);
    assert.deepEqual(heroKit(hero.key).abilityPresentation(match,hero,6).button,[1,1]);
    assert(match.events.some(value=>value.kind==="skillSound"&&value.key==="rubickLaunch"));
    assert(match.events.some(value=>value.kind==="skillSound"&&value.key==="rubickReceive"));
    const donor=[...enemy.skills],rank=data.abilities.A190.levels[1];
    const use=cast(match,hero,6,enemy);
    assert.equal(hero.cooldowns[6],use+Math.ceil(rank.cooldownMs/50));
    assert.equal(hero.cooldowns[0],0);
    assert.equal(hero.key,"rubick");
    assert.deepEqual(hero.skills,[1,1,1,1]);
    assert.deepEqual(enemy.skills,donor);
    assert(match.effects.some(effect=>effect.source===hero.id&&effect.ability==="A190"&&effect.skill===6));
    match.damage(other,hero,hero.hp,"pure");
    assert(!abilityAvailable(match,hero,6)&&!learned(hero));
    replay(match,8);
    assert.equal(enemy.stunBuff,"BPSE");
    assert.equal(enemy.maxHp-enemy.hp,rank.damage*75);
    assert.equal(hero.skillState.nativeIntegers[704],-1);
  });
  check("steal-delayed-ground-cast-and-replacement",()=>{
    const {match,hero,enemy,other,ally}=fixture();
    learn(match,hero,3);
    learn(match,other,1);
    position(match,other,-600);
    cast(match,other,1,[-1100,1200]);
    steal(match,hero,other);
    assert.deepEqual(sample(match,hero),{rank:1,target:"point",id:"A027"});
    const at=cast(match,hero,6,[-860,832]);
    assert.equal(enemy.hp,enemy.maxHp);
    replay(match,Math.ceil(data.abilities.A027.impactDelayMs/50));
    assert.equal(enemy.maxHp-enemy.hp,9000);
    assert.equal(enemy.stunBuff,data.abilities.A027.stunBuff.id);
    assert(heroVisuals(match).some(value=>value.source===hero.id&&value.model===data.abilities.A027.effect.model));
    replay(match,40);
    learn(match,enemy,0);
    cast(match,enemy,0,ally);
    hero.cooldowns[3]=0;
    steal(match,hero,enemy);
    assert.equal(abilityCommand(match,hero,6).abilityId,"A190");
    assert.equal(hero.cooldowns[6],0);
    assert(at+140>match.frame);
    assert.equal(enemy.key,"sven");
  });
  check("steal-no-target-and-no-passive-leak",()=>{
    const {match,hero,enemy}=fixture(["sniper","rubick","queenOfPain","lina"]);
    learn(match,hero,3);
    learn(match,enemy,2,2);
    cast(match,enemy,2);
    steal(match,hero,enemy);
    assert.deepEqual(sample(match,hero),{rank:2,target:"none",id:"A04A"});
    const before=enemy.hp;
    cast(match,hero,6);
    replay(match,15);
    assert(enemy.hp<before);
    assert.equal(hero.skills[2],0);
    assert(!hero.skillState.rubick.field);
  });
  check("steal-scepter-upgrade-and-downgrade",()=>{
    for(const upgraded of [false,true]){
      const {match,hero,other,ally}=fixture();
      position(match,other,-860);
      learn(match,hero,3);
      learn(match,other,3);
      const wearer=upgraded?hero:other;
      wearer.inventory[0]={id:"I0Q3",charges:0,acquiredAtMs:0};
      match.syncInventory(wearer);
      cast(match,other,3,ally);
      const at=steal(match,hero,other);
      assert.equal(learned(hero).id,upgraded?"A09Z":"A01P");
      assert.equal(match.rank(hero,3).castRange,upgraded?1400:1000);
      assert.equal(hero.cooldowns[3],at+(upgraded?40:400));
      const before=other.hp;
      cast(match,hero,6,other);
      playUntil(match,()=>other.hp<before);
      assert.equal(before-other.hp,upgraded?45000:33750);
      replay(match,20);
    }
  });
  check("steal-haunt-and-real-reality-auxiliary",()=>{
    const {match,hero,enemy}=fixture(["sniper","rubick","spectre","lina"]);
    learn(match,hero,3);
    learn(match,enemy,3);
    cast(match,enemy,3);
    steal(match,hero,enemy);
    assert.deepEqual(sample(match,hero),{rank:1,target:"none",id:"A0H9"});
    cast(match,hero,6);
    assert.equal(abilityCommand(match,hero,7).abilityId,"A0HA");
    assert.equal(spellTarget(match,hero,7),"point");
    assert(abilityAvailable(match,hero,7));
    assert.equal(hero.skillState.spectre.images.length,4);
    assert(hero.skillState.spectre.images.every(value=>match.units.get(value.id).ownerHeroId===hero.id));
    cast(match,hero,7,[-860,832]);
    assert.equal(hero.skillState.spectre.images.length,3);
    assert.equal(hero.order?.target,enemy.id);
    replay(match,7);
  });
  for(const night of [false,true])check("steal-fear-"+(night?"night":"day"),()=>{
    const {match,hero,enemy,ally}=fixture(["sniper","rubick","nightStalker","lina"]);
    match.frame=match.started+(night?4910:10);
    match.vision.update(match,true);
    learn(match,hero,3);
    learn(match,enemy,1,2);
    cast(match,enemy,1,ally);
    assert.equal(enemy.skillState.nativeIntegers[705],rawcode("A08C"));
    assert.equal(enemy.skillState.nativeIntegers[712],night?2:5);
    steal(match,hero,enemy);
    const rank=match.rank(hero,6);
    assert.equal(rank.nativeAbility,"A08C");
    assert.equal(rank.nativeRank,night?2:5);
    assert.equal(hero.skillState.nativeAbilityLevels.A08C,night?2:5);
    const mana=hero.mana,deadline=hero.cooldowns[3];
    const at=cast(match,hero,6,enemy);
    assert.equal(mana-hero.mana,5000);
    assert.equal(hero.cooldowns[6],at+240);
    assert.equal(hero.cooldowns[3],deadline);
    assert(!hero.skillState.nightStalker?.shadow);
    replay(match,1);
    assert(isSilenced(match,enemy));
    assert.equal(blindMissBasisPoints(match,enemy),night?5000:1000);
    assert.equal(enemy.skillState.silences.at(-1).until,match.frame+(night?6:3)*20);
    replay(match,3);
  });
  check("steal-nova-keeps-independent-cooldowns",()=>{
    const {match,hero,enemy}=fixture(["sniper","rubick","leshrac","lina"]);
    learn(match,hero,3);
    learn(match,enemy,3);
    cast(match,enemy,3);
    steal(match,hero,enemy);
    const deadline=hero.cooldowns[3],mana=hero.mana;
    const at=cast(match,hero,6);
    assert.equal(hero.cooldowns[3],deadline);
    assert.equal(hero.cooldowns[6],0);
    assert.equal(mana-hero.mana,9000);
    assert(hero.skillState.leshrac.nova.active);
    assert.equal(heroKit(hero.key).abilityPresentation(match,hero,6).icon,data.abilities.A21F.off.icon);
    cast(match,hero,6);
    assert(!hero.skillState.leshrac.nova.active);
    assert.equal(hero.cooldowns[3],deadline);
    assert.equal(hero.cooldowns[6],at+20);
    const offMana=hero.mana;
    replay(match,23);
    assert(hero.mana>=offMana&&match.canCast(hero,6));
  });
  check("steal-dark-rift-immediate-cancel",()=>{
    const {match,hero,enemy}=fixture(["sniper","rubick","pitLord","lina"]);
    const structures=[0,1].map(team=>match.structures.find(unit=>unit.team===team&&unit.role==="ancient"));
    for(const building of structures)building.hp=building.maxHp;
    match.vision.update(match,true);
    learn(match,hero,3);
    learn(match,enemy,3);
    cast(match,enemy,3,structures[1]);
    steal(match,hero,enemy);
    assert(!abilityAvailable(match,hero,7));
    cast(match,hero,6,structures[0]);
    assert(hero.skillState.pitLord.rift);
    assert(!abilityAvailable(match,hero,6));
    assert(abilityAvailable(match,hero,7));
    const command=abilityCommand(match,hero,7);
    assert.equal(command.abilityId,"A2MB");
    assert(command.immediateOrder);
    assert(!match.canCast(hero,7));
    const until=hero.cooldowns[6];
    send(match,hero,"abilityOrder",{arg:7});
    assert(!hero.skillState.pitLord.rift);
    assert.equal(hero.cooldowns[6],until);
    assert(!abilityAvailable(match,hero,7)&&abilityAvailable(match,hero,6));
    replay(match,10);
  });
  check("interrupted-stolen-teleport",()=>{
    const {match,hero,enemy}=fixture(["sniper","rubick","naturesProphet","lina"]);
    learn(match,hero,3);
    learn(match,enemy,1);
    send(match,enemy,"groundCast",{arg:1,x:-500,y:832});
    playUntil(match,()=>enemy.skillState?.rubickTrace?.id==="A01O",100);
    steal(match,hero,enemy);
    const initial=[hero.x,hero.y];
    send(match,hero,"groundCast",{arg:6,x:-600,y:832});
    assert(hero.skillState.naturesProphet.teleport);
    send(match,hero,"stop");
    assert(!hero.skillState.naturesProphet.teleport);
    assert.equal(hero.cooldowns[6],0);
    replay(match,70);
    assert.deepEqual([hero.x,hero.y],initial);
    assert(!match.events.some(event=>event.kind==="prophetTeleport"&&event.source===hero.id));
  });
  if(data.heroes.arcWarden)check("stolen-flux-and-field-same-source-lookup",()=>{
    const {match,hero,enemy,other,ally}=fixture(["sniper","rubick","arcWarden","lina"]);
    position(match,other,400);
    position(match,ally,-1190);
    learn(match,hero,3);
    learn(match,enemy,0,2);
    learn(match,enemy,1,3);
    cast(match,enemy,0,ally);
    steal(match,hero,enemy);
    cast(match,hero,6,enemy);
    replay(match,10);
    const flux=()=>match.events.filter(event=>event.kind==="arcFlux"&&event.source===hero.id);
    assert(flux().length&&flux().every(row=>row.raw===1500&&row.rank===2));
    cast(match,enemy,1,[-400,832]);
    hero.cooldowns[3]=0;
    steal(match,hero,enemy);
    cast(match,hero,6,[-960,832]);
    const count=flux().length;
    replay(match,12);
    assert(flux().length>count&&flux().every(row=>row.raw===1500&&row.rank===2));
    const book=data.abilities.A2LM.levels[2].book;
    assert(hasUnitAbility(match,hero,book));
    assert.deepEqual(hero.skills,[0,0,0,1]);
    replay(match,130);
    assert(!hasUnitAbility(match,hero,book));
  });
  if(data.heroes.techies){
    check("stolen-land-mine-original-death-trigger",()=>{
      const {match,hero,enemy}=fixture(["sniper","rubick","techies","lina"]);
      position(match,enemy,-715);
      learn(match,hero,3);
      learn(match,enemy,0);
      cast(match,enemy,0,[-640,832]);
      steal(match,hero,enemy);
      cast(match,hero,6,[-900,832]);
      const mine=[...match.units.values()].find(unit=>unit.key==="n00O"&&unit.ownerHeroId===hero.id);
      assert(mine);
      replay(match,36);
      const hits=match.events.filter(event=>event.kind==="techiesLandBurst"&&event.source===hero.id&&event.unit===mine.id);
      assert.equal(hits.length,1);
      assert(hits[0].hits.some(value=>value.id===enemy.id&&value.raw===30000));
      assert(enemy.hp<enemy.maxHp);
    });
    for(const focused of [false,true])check("stolen-remote-owned-command-"+(focused?"focus":"after-death"),()=>{
      const {match,hero,enemy}=fixture(["sniper","rubick","techies","lina"]);
      learn(match,hero,3);
      learn(match,enemy,3);
      cast(match,enemy,3,[-710,832]);
      steal(match,hero,enemy);
      cast(match,hero,6,[-760,832]);
      const mines=[...match.units.values()].filter(unit=>unit.key==="o018");
      assert.equal(mines.length,2);
      const placed=mines.find(unit=>unit.ownerHeroId===hero.id),original=mines.find(unit=>unit.ownerHeroId===enemy.id);
      assert(placed&&original);
      assert.equal(abilityCommand(match,hero,7).abilityId,"A1WF");
      assert(abilityAvailable(match,hero,7));
      assert.deepEqual(match.ownedAbility(hero.actor,placed.id),{command:0,abilityId:"A0AM"});
      assert(!match.ownedAbility(hero.actor,original.id)&&!match.ownedAbility(enemy.actor,placed.id));
      if(focused)cast(match,hero,7,[-760,832]);
      else{
        match.damage(enemy,hero,hero.hp,"pure");
        assert(!abilityAvailable(match,hero,7)&&!abilityAvailable(match,hero,6));
        replay(match,3);
        const checkpoint=JSON.parse(JSON.stringify(match.checkpoint()));
        match.restore(checkpoint);
        assert.equal(send(match,hero,"unitAbilityOrder",{unit:placed.id,arg:0}),16);
      }
      assert(!match.units.has(placed.id)&&match.units.has(original.id));
      assert(!match.command({actor:hero.actor,type:"unitAbilityOrder",unit:placed.id,arg:0}));
      const hits=match.events.filter(event=>event.kind==="techiesRemoteBurst"&&event.source===hero.id&&event.unit===placed.id);
      assert.equal(hits.length,1);
      assert(hits[0].manual&&hits[0].hits.some(value=>value.id===enemy.id));
      replay(match,4);
    });
  }
  for(let rank=1;rank<=3;rank++)check("spell-lifetime-"+rank,()=>{
    const {match,hero,enemy,ally}=fixture();
    learn(match,hero,3,rank);
    learn(match,enemy,0);
    cast(match,enemy,0,ally);
    steal(match,hero,enemy);
    const end=match.frame+1200*(2+rank);
    assert.equal(learned(hero).until,end);
    if(rank===1){
      while(match.frame<end-401)match.advance();
      assert(abilityAvailable(match,hero,6));
      replay(match,1);
      assert(match.events.some(event=>event.kind==="interfaceError"&&event.text==="20 seconds remaining for your stolen spell"&&event.audienceActor===hero.actor));
      replay(match,400);
      assert(!learned(hero)&&!abilityAvailable(match,hero,6));
      assert(!match.command({actor:hero.actor,type:"cast",arg:6,target:enemy.id}));
      replay(match,20);
      assert(!hasUnitAbility(match,hero,"A190"));
    }else replay(match,5);
  });
  check("steal-projectile-owner-death-aborts",()=>{
    const {match,hero,enemy,ally}=fixture();
    learn(match,hero,3);
    learn(match,enemy,0);
    cast(match,enemy,0,ally);
    cast(match,hero,3,enemy);
    match.damage(enemy,hero,hero.hp,"pure");
    replay(match,5);
    assert(!learned(hero)&&!abilityAvailable(match,hero,6));
    assert.equal(hero.skillState.rubick.flights.length,0);
  });
  check("ai-only-visible-spell-choices",()=>{
    const {match,hero,enemy,other,ally}=fixture();
    learn(match,hero,3);
    learn(match,enemy,0);
    hero.points=0;
    assert.notEqual(computerOrder(match,hero.actor)?.type,"cast");
    cast(match,enemy,0,ally);
    const op=computerOrder(match,hero.actor);
    assert.equal(op.arg,3);
    assert.equal(op.target,enemy.id);
    enemy.invisible=other.invisible=true;
    assert(!["cast","groundCast"].includes(computerOrder(match,hero.actor)?.type));
  });
  const audit=process.argv.includes("--audit-donors")||process.argv.includes("--audit-specials");
  if(process.argv.includes("--audit-specials")){
    const {auditRubickSpecials}=await import("./rubick_specials_e2e.mjs");
    await auditRubickSpecials({abilityCommand,spellCommands,spellTarget,abilityAvailable,report,data,out,isolated,fixture,cast,position,playUntil,send,learn,steal,learned,replay});
  }
  if(process.argv.includes("--audit-donors")){
    const {auditRubickDonors}=await import("./rubick_donors_e2e.mjs");
    await auditRubickDonors({heroes,heroKit,heroVisuals,abilityCommand,spellTarget,abilityAvailable,abilityRank,report,data,out,isolated,fixture,freeze,send,learn,steal,learned,replay});
  }
  for(const [name,operation] of audit?[]:tests){
    try{
      operation();
      report.cases.push({name,passed:true});
    }catch(error){
      report.cases.push({name,passed:false,error:error.stack});
    }
  }
  assert(report.maxOperationBytes<=20);
  assert(report.cases.every(item=>item.passed),JSON.stringify(report.cases.filter(item=>!item.passed)));
  report.passed=true;
}finally{
  if(!process.argv.includes("--audit-donors")&&!process.argv.includes("--audit-specials"))await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
if(report.cases.length)console.log(JSON.stringify({passed:true,isolated,groups:report.cases.length,frames:report.replayedFrames,bytes:report.maxOperationBytes}));

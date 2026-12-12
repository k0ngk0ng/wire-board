import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/legion-commander/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated");
const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url);
const source=await readFile(registry,"utf8"),registered=/\blegionCommander\s*:\s*legionCommanderKit\b/.test(source);
const report={passed:false,isolated,registered,nativeRuntimeObserved:false,releaseReady:false,maxOperationBytes:0,replayedFrames:0,cases:[]};
try{
  if(!isolated)assert(registered,"Legion Commander must be centrally registered");
  if(isolated&&!registered)registerHooks({load(url,context,next){
    const module=next(url,context);
    if(url!==registry.href)return module;
    const marker="export const heroKeys=";
    assert(source.includes(marker));
    return {...module,source:source.replace(marker,'import {legionCommanderKit} from "./legion-commander.mjs";\nkits.legionCommander=legionCommanderKit;\n'+marker)};
  }});
  const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
  const {heroes,worldPoint}=await import("../shared/combat-rules.mjs");
  const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
  const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
  const {isSilenced,applySilence}=await import("../shared/silence.mjs");
  const {applyStun,isHexed}=await import("../shared/status.mjs");
  const {skillAttackBonus,speedModifiers}=await import("../shared/skill-modifiers.mjs");
  const {decodeOperation,encodeOperation}=await import("../shared/movement.mjs");
  const {computerOrder}=await import("../shared/opponent.mjs");
  assert(heroes.includes("legionCommander"));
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
    data.heroes.legionCommander=JSON.parse(await readFile(new URL("source.json",out))).hero;
    Object.assign(data.abilities,prepared.abilities);
    data.heroKits.legionCommander=prepared;
  }
  assert.equal(data.heroes.legionCommander.id,"E02K");
  report.heroCount=Object.keys(data.heroes).length;
  if(!isolated)assert.deepEqual([...heroes].sort(),Object.keys(data.heroes).sort());
  function send(match,unit,type,fields={}){
    const actor=typeof unit==="number"?unit:unit.actor;
    const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
    assert(match.apply(decodeOperation(bytes)));
    match.advance();
  }
  function fixture(picks=["sven","legionCommander","sniper","lina"]){
    const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1,1]});
    for(const [actor,key] of picks.entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
    assert.equal(match.phase,"playing");
    for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
    const [ally,hero,enemy,other]=match.players;
    for(const [unit,x] of [[ally,-1110],[hero,-960],[enemy,-860],[other,-200]]){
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
    peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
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
    if(slot===0)send(match,hero,"groundCast",{arg:slot,x:-860,y:832});
    else send(match,hero,"cast",{arg:slot,target:target.id});
    for(let i=0;i<50;i++){
      const event=match.events.find(value=>value.n>before&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);
      if(event){
        hero.idleAggro=false;
        return event.frame;
      }
      match.advance();
    }
    assert.fail("Legion Commander cast rejected at slot "+slot);
  }
  const tests=[];
  function check(name,test){tests.push([name,test]);}
  check("all-15-learns",()=>{
    for(let slot=0;slot<4;slot++){
      const {match,hero}=fixture();
      for(const [index,level] of (slot===3?[6,11,16]:[1,3,5,7]).entries()){
        hero.level=level-1;
        assert(!match.command({type:"learn",actor:hero.actor,arg:slot}));
        hero.level=level;
        send(match,hero,"learn",{arg:slot});
        assert.equal(hero.skills[slot],index+1);
      }
      assert(!match.command({type:"learn",actor:hero.actor,arg:slot}));
      assert(!match.canCast(hero,2));
      replay(match,1);
    }
  });
  for(let rank=1;rank<=4;rank++){
    check("odds-rank-"+rank,()=>{
      const {match,hero,enemy,other}=fixture();
      learn(match,hero,0,rank);
      other.x=enemy.x+355*256;
      const definition={...data.creeps.scourge.melee,id:"test",hp:10000,moveSpeed:0};
      const summon=match.spawnSummoned(enemy,definition,[-860,992]);
      const outOfRange=match.spawnSummoned(enemy,definition,[-860,477]);
      outOfRange.y--;
      for(const unit of [summon,outOfRange]){unit.idleAggro=false;unit.nextAttack=1000000;}
      const before=hero.mana;
      const frame=cast(match,hero,0);
      const event=match.events.find(value=>value.kind==="legionOdds");
      const raw=100*(rank*40+2*(5+15*rank)+(12+2*rank));
      assert.equal(event.raw,raw);
      assert.deepEqual([event.heroes,event.units,event.speedLevel],[2,1,7]);
      assert.equal(before-hero.mana,10000);
      assert.equal(hero.cooldowns[0],frame+360);
      assert.equal(enemy.maxHp-enemy.hp,Math.floor(raw*75/100));
      assert.equal(other.maxHp-other.hp,Math.floor(raw*75/100));
      assert.equal(summon.maxHp-summon.hp,250000+raw);
      assert.equal(outOfRange.hp,outOfRange.maxHp);
      assert.equal(speedModifiers(hero,match.frame).move,2100);
      assert(heroVisuals(match).some(value=>value.sequence==="death"&&value.model.endsWith("overwhelmingodds.mdx")));
      const proxy=match.units.get(event.proxy);
      assert(proxy.hidden&&proxy.invulnerable&&proxy.pathingDisabled&&proxy.ownerActor===hero.actor&&proxy.expires===frame+400);
      replay(match,139);
      assert(hasUnitAbility(match,hero,"B0FW"));
      replay(match,1);
      assert(!hasUnitAbility(match,hero,"B0FW"));
      assert.equal(speedModifiers(hero,match.frame).move,0);
    });
    check("press-rank-"+rank,()=>{
      const {match,hero,ally,enemy}=fixture();
      learn(match,hero,1,rank);
      assert(!match.canCast(hero,1,enemy));
      assert(match.canCast(hero,1,hero));
      const target=rank===4?hero:ally;
      target.hp=10000;
      target.skillState.buffs=["B777"];
      target.skillState.speedBonuses=[{ability:"A777",stackGroup:"A777",attackBasisPoints:10,until:999}];
      if(target!==hero){
        applyStun(match,target,5000,"BPSE");
        applySilence(match,target,5000,"B08O",{source:enemy.id,ability:"A30A"});
      }
      const at=cast(match,hero,1,target);
      assert.equal(hero.cooldowns[1],at+20*(17-rank));
      assert.equal(hero.maxMana-hero.mana,11000);
      assert.equal(target.stunUntil,0);
      assert(!isSilenced(match,target));
      assert(hasUnitAbility(match,target,"B777"));
      assert.equal(target.hp,10000+2000+1000*rank);
      assert.equal(speedModifiers(target,match.frame).attack,10+4000+2000*rank);
      assert(heroVisuals(match).some(value=>value.attachment==="overhead"&&value.model.endsWith("innerfiretarget.mdx")));
      assert(heroVisuals(match).some(value=>value.attachment==="chest"&&value.model.endsWith("spiritlinkzaptarget.mdx")));
      replay(match,99);
      const pulses=match.events.filter(value=>value.kind==="legionPressHeal");
      assert.deepEqual(pulses.map(value=>value.frame-at),[0,20,40,60,80]);
      assert(pulses.every(value=>value.healed===2000+1000*rank));
      replay(match,1);
      assert.equal(speedModifiers(target,match.frame).attack,10);
      assert.equal(hero.skillState.legionCommander.presses.length,0);
    });
    check("courage-rank-"+rank,()=>{
      const seeds=[[1879933,8194114,6119687],[3238469,1164042,7478223],[1707910,8022091,5947664],[8173245,6098818,4024391]][rank-1];
      for(const [index,seed] of seeds.entries()){
        const {match,hero,enemy}=fixture();
        learn(match,hero,2,rank);
        hero.hp=40000;
        enemy.nextAttack=0;
        match.seed=seed;
        send(match,enemy,"attack",{target:hero.id});
        const event=match.events.find(value=>value.kind==="legionCourageRoll");
        assert(event);
        assert.equal(event.draw-event.threshold,index-1);
        assert.equal(event.success,index===0);
        if(index){
          assert.equal(hero.skillState.legionCommander.failures,1);
          assert(!hasUnitAbility(match,hero,"B0FK"));
          continue;
        }
        assert.equal(hero.skillState.nativeIntegers[4316],1);
        assert(hasUnitAbility(match,hero,"B0FK"));
        assert(hasUnitAbility(match,hero,"B0FJ"));
        assert.equal(speedModifiers(hero,match.frame).attack,100000);
        assert(heroVisuals(match).some(value=>value.attachment==="weapon"));
        hero.nextAttack=0;
        send(match,hero,"attack",{target:enemy.id});
        replay(match,3);
        const heal=match.events.find(value=>value.kind==="legionCourageHeal");
        assert(heal&&heal.healed===Math.floor(heal.damage*rank/5));
        send(match,hero,"stop");
        hero.idleAggro=false;
        replay(match,heal.frame+6-match.frame);
        assert(!hasUnitAbility(match,hero,"B0FK"));
        assert.equal(speedModifiers(hero,match.frame).attack,0);
        replay(match,event.frame+17-match.frame);
        assert.equal(hero.skillState.nativeIntegers[4316],1);
        replay(match,1);
        assert.equal(hero.skillState.nativeIntegers[4316],2);
      }
    });
  }
  check("courage-no-hit-timeout",()=>{
    const {match,hero,enemy}=fixture();
    learn(match,hero,2);
    enemy.nextAttack=0;
    match.seed=1879933;
    send(match,enemy,"attack",{target:hero.id});
    replay(match,19);
    assert(hasUnitAbility(match,hero,"B0FK"));
    replay(match,1);
    assert(!hasUnitAbility(match,hero,"B0FK"));
  });
  check("odds-group-admission",()=>{
    const {match,hero,enemy,other}=fixture();
    learn(match,hero,0);
    other.illusion=true;
    Object.assign(other,worldPoint(-860,950));
    const blocked=[];
    for(const change of [{ancient:true},{abilities:["A04R"]},{structure:true}]){
      const unit=match.spawnSummoned(enemy,{...data.creeps.scourge.melee,id:"test",hp:10000,moveSpeed:0},[-860,992]);
      Object.assign(unit,change,{idleAggro:false,nextAttack:1000000});
      blocked.push(unit);
    }
    cast(match,hero,0);
    const event=match.events.find(value=>value.kind==="legionOdds");
    assert.deepEqual([event.heroes,event.units,event.speedLevel],[2,0,6]);
    assert.equal(enemy.maxHp-enemy.hp,6000);
    assert.equal(other.maxHp-other.hp,375000+6000);
    assert(blocked.every(unit=>unit.hp===unit.maxHp));
    replay(match,9);
  });
  check("press-target-death-cleans-leases",()=>{
    const {match,hero,ally,enemy}=fixture();
    learn(match,hero,1);
    cast(match,hero,1,ally);
    replay(match,19);
    match.damage(enemy,ally,ally.hp,"pure");
    assert.equal(hero.skillState.legionCommander.presses.length,0);
    assert.equal(speedModifiers(ally,match.frame).attack,0);
    replay(match,20);
    assert.equal(match.events.filter(value=>value.kind==="legionPressHeal").length,1);
  });
  check("press-lion-hex-and-sven-storm-bolt",()=>{
    const {match,hero,ally,enemy:lion,other:sven}=fixture(["sniper","legionCommander","lion","sven"]);
    Object.assign(sven,worldPoint(-1350,832));
    Object.assign(hero,worldPoint(-645,832));
    match.vision.update(match,true);
    learn(match,hero,1);
    learn(match,lion,1,4);
    learn(match,sven,0);
    cast(match,lion,1,ally);
    assert(isHexed(match,ally));
    send(match,sven,"cast",{arg:0,target:ally.id});
    for(let i=0;i<40&&ally.stunUntil<=match.frame;i++)match.advance();
    assert.equal(ally.stunBuff,"BPSE");
    assert(isHexed(match,ally)&&ally.stunUntil>match.frame);
    cast(match,hero,1,ally);
    assert(!isHexed(match,ally)&&!hasUnitAbility(match,ally,"B00H"));
    assert(!ally.stunUntil&&!ally.stunBuffUntil);
    assert(match.command({actor:ally.actor,type:"attack",target:lion.id}));
    replay(match,25);
    assert.equal(lion.skillState.lion.hexes.length,0);
  });
  check("press-sustains-after-caster-death",()=>{
    const {match,hero,ally,enemy}=fixture();
    learn(match,hero,1);
    ally.hp=1000;
    cast(match,hero,1,ally);
    match.damage(enemy,hero,hero.hp,"pure");
    replay(match,100);
    assert.equal(match.events.filter(value=>value.kind==="legionPressHeal").length,5);
    assert.equal(hero.skillState.legionCommander.presses.length,0);
    assert.equal(speedModifiers(ally,match.frame).attack,0);
  });
  check("courage-owner-death",()=>{
    const {match,hero,enemy}=fixture();
    learn(match,hero,2);
    enemy.nextAttack=0;
    match.seed=1879933;
    send(match,enemy,"attack",{target:hero.id});
    match.damage(enemy,hero,hero.hp,"pure");
    assert(!hasUnitAbility(match,hero,"B0FK"));
    assert.equal(speedModifiers(hero,match.frame).attack,0);
    replay(match,20);
  });
  check("courage-accumulates-and-blocks-retrigger",()=>{
    const {match,hero,enemy,other}=fixture();
    Object.assign(other,worldPoint(-960,975));
    match.vision.update(match,true);
    learn(match,hero,2);
    enemy.nextAttack=other.nextAttack=0;
    match.seed=8194114;
    send(match,enemy,"attack",{target:hero.id});
    const previous=match.events.find(value=>value.kind==="legionCourageRoll");
    assert(!previous.success);
    match.seed=8194114;
    send(match,other,"attack",{target:hero.id});
    const next=match.events.find(value=>value.kind==="legionCourageRoll"&&value.n>previous.n);
    assert(next.success&&next.threshold>previous.threshold);
    assert.equal(hero.skillState.legionCommander.failures,0);
    enemy.nextAttack=0;
    send(match,enemy,"stop");
    send(match,enemy,"attack",{target:hero.id});
    assert.equal(match.events.filter(value=>value.kind==="legionCourageRoll").length,2);
    replay(match,23);
  });
  for(let rank=1;rank<=3;rank++){
    check("duel-timeout-rank-"+rank,()=>{
      const {match,hero,enemy,ally,other}=fixture();
      learn(match,hero,3,rank);
      learn(match,hero,0);
      assert(!match.canCast(hero,3,ally));
      assert(!match.canCast(hero,3,hero));
      enemy.magicImmune=true;
      assert(match.canCast(hero,3,enemy));
      const at=cast(match,hero,3,enemy);
      assert.equal(hero.maxMana-hero.mana,7500);
      assert.equal(hero.cooldowns[3],at+1000);
      assert(hero.pathingDisabled&&enemy.pathingDisabled);
      assert.equal(hero.order.target,enemy.id);
      assert.equal(enemy.order.target,hero.id);
      assert.equal(heroVisuals(match).filter(value=>value.model.endsWith("duelfx.mdx")).length,2);
      assert(!match.canCast(hero,0));
      assert(!match.command({actor:hero.actor,type:"attack",target:other.id}));
      assert(!match.command({actor:enemy.actor,type:"move",x:0,y:0}));
      assert(!match.command({actor:hero.actor,type:"stop"}));
      assert(!match.command({actor:enemy.actor,type:"use",arg:0}));
      replay(match,1);
      assert([hero,enemy].every(value=>hasUnitAbility(match,value,"B0FG")));
      assert.equal([...match.units.values()].filter(value=>value.ability==="A2G5").length,2);
      replay(match,65+15*rank-1);
      assert(hero.pathingDisabled&&enemy.pathingDisabled);
      replay(match,1);
      assert(!hero.pathingDisabled&&!enemy.pathingDisabled);
      assert(!isSilenced(match,hero)&&!isSilenced(match,enemy));
      assert.equal(skillAttackBonus(hero,match.frame),0);
      assert(!hasUnitAbility(match,enemy,"B0FG"));
      assert(match.command({actor:hero.actor,type:"hold"}));
    });
    check("duel-reward-rank-"+rank,()=>{
      for(const loses of [false,true]){
        const {match,hero,enemy,ally,other}=fixture();
        learn(match,hero,3,rank);
        cast(match,hero,3,enemy);
        replay(match,2);
        const victor=loses?enemy:hero,victim=loses?hero:enemy,killer=loses?other:ally;
        const next=6+4*rank;
        victim.hp=100;
        match.damage(killer,victim,500,"pure");
        assert.equal(victor.skillState.nativeIntegers[739],next);
        assert.equal(skillAttackBonus(victor,match.frame),next*100);
        assert.equal(match.events.filter(value=>value.kind==="legionDuelReward").length,1);
        assert.equal(hero.skillState.legionCommander.duels.length,0);
        assert(!victor.pathingDisabled&&!victim.pathingDisabled);
        assert(!hasUnitAbility(match,victor,"B0FG"));
        replay(match,8);
        assert.equal(skillAttackBonus(victor,match.frame),next*100);
      }
    });
  }
  check("duel-real-attack-and-9-bit-wrap",()=>{
    const {match,hero,enemy}=fixture();
    learn(match,hero,3,3);
    hero.skillState.nativeIntegers={739:494};
    enemy.hp=100;
    hero.nextAttack=0;
    cast(match,hero,3,enemy);
    replay(match,20);
    assert.equal(enemy.hp,0);
    assert.equal(hero.kills,1);
    assert.equal(hero.skillState.nativeIntegers[739],512);
    assert.equal(skillAttackBonus(hero,match.frame),0);
  });
  check("duel-shield-and-cyclone",()=>{
    const {match,hero,enemy}=fixture();
    learn(match,hero,3);
    enemy.skillState.buffs=["B0BI"];
    cast(match,hero,3,enemy);
    assert(match.events.some(value=>value.kind==="spellBlock"));
    assert(!hero.pathingDisabled);
    const second=fixture();
    learn(second.match,second.hero,3);
    cast(second.match,second.hero,3,second.enemy);
    second.enemy.skillState.buffs=["Bcy2"];
    replay(second.match,2);
    assert(second.hero.pathingDisabled);
    second.enemy.skillState.buffs.push("Bcyc");
    replay(second.match,1);
    assert(!second.hero.pathingDisabled);
    assert.equal(skillAttackBonus(second.hero,second.match.frame),0);
  });
  check("duel-ends-preserving-an-unrelated-silence",()=>{
    const {match,hero,enemy,other}=fixture();
    learn(match,hero,3);
    enemy.nativeAbilities=["Abun"];
    enemy.skillState.nativeIntegers={790:2};
    cast(match,hero,3,enemy);
    replay(match,1);
    assert.equal(enemy.skillState.nativeIntegers[790],1);
    replay(match,1);
    assert.equal(enemy.skillState.nativeIntegers[790],0);
    assert(!hasUnitAbility(match,enemy,"Abun"));
    applySilence(match,hero,1500,"B08O",{source:other.id,ability:"A30A"});
    match.damage(hero,enemy,enemy.hp,"pure");
    assert(!hasUnitAbility(match,hero,"B0FG"));
    assert(hasUnitAbility(match,hero,"B08O")&&isSilenced(match,hero));
    assert(match.events.some(event=>event.kind==="legionDuelReward"&&event.text==="Legion Commander Won The Duel!!"));
    replay(match,30);
    assert(!isSilenced(match,hero));
  });
  check("ai-visible-commands",()=>{
    for(const slot of [0,1,3]){
      const {match,hero,enemy,ally,other}=fixture();
      learn(match,hero,slot);
      hero.points=0;
      ally.hp=ally.maxHp/4;
      const op=computerOrder(match,hero.actor);
      assert.equal(op?.arg,slot);
      assert.equal(op.type,slot===0?"groundCast":"cast");
      assert(match.command(op));
      match.clearOrder(hero);
      enemy.invisible=true;
      other.invisible=true;
      if(slot!==1)assert(!["cast","groundCast"].includes(computerOrder(match,hero.actor)?.type));
    }
  });
  check("ai-self-press-before-retreat",()=>{
    const {match,hero,ally}=fixture();
    learn(match,hero,1);
    hero.points=0;
    hero.hp=Math.floor(hero.maxHp/10);
    ally.hp=1;
    const operation=computerOrder(match,hero.actor);
    assert.deepEqual(operation,{actor:hero.actor,type:"cast",arg:1,target:hero.id});
    cast(match,hero,operation.arg,hero);
    assert.equal(computerOrder(match,hero.actor)?.type,"move");
    replay(match,5);
  });
  for(const [name,operation] of tests){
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
  await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:true,isolated,groups:report.cases.length,frames:report.replayedFrames,bytes:report.maxOperationBytes}));

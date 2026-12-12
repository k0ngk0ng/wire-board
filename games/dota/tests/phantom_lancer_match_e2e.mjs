import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/phantom-lancer/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated");
const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url);
const source=await readFile(registry,"utf8"),registered=/\bphantomLancer\s*:\s*phantomLancerKit\b/.test(source);
const report={passed:false,isolated,registered,nativeRuntimeObserved:false,releaseReady:false,maxOperationBytes:0,replayedFrames:0,cases:[]};
try{
  if(!isolated)assert(registered,"Phantom Lancer must be centrally registered");
  if(isolated&&!registered)registerHooks({load(url,context,next){
    const module=next(url,context);
    if(url!==registry.href)return module;
    const marker="export const heroKeys=";
    assert(source.includes(marker));
    return {...module,source:source.replace(marker,'import {phantomLancerKit} from "./phantom-lancer.mjs";\nkits.phantomLancer=phantomLancerKit;\n'+marker)};
  }});
  const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
  const {heroes,worldPoint}=await import("../shared/combat-rules.mjs");
  const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
  const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
  const {isPaused}=await import("../shared/status.mjs");
  const {abilityCooldownWindow}=await import("../shared/cooldowns.mjs");
  const {heroKit}=await import("../shared/hero-kits/registry.mjs");
  const {slowModifiers}=await import("../shared/skill-modifiers.mjs");
  const {decodeOperation,encodeOperation}=await import("../shared/movement.mjs");
  const {computerOrder}=await import("../shared/opponent.mjs");
  assert(heroes.includes("phantomLancer"));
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
    data.heroes.phantomLancer=JSON.parse(await readFile(new URL("source.json",out))).hero;
    Object.assign(data.abilities,prepared.abilities);
    Object.assign(data.summonedUnits,prepared.summonedUnits);
    data.heroKits.phantomLancer=prepared;
  }
  assert.equal(data.heroes.phantomLancer.id,"Ogrh");
  report.heroCount=Object.keys(data.heroes).length;
  if(!isolated)assert.deepEqual([...heroes].sort(),Object.keys(data.heroes).sort());
  function send(match,unit,type,fields={}){
    const actor=typeof unit==="number"?unit:unit.actor;
    const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
    assert(match.apply(decodeOperation(bytes)));
    match.advance();
  }
  function fixture(picks=["sven","phantomLancer","sniper","lina"]){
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
  const images=match=>[...match.units.values()].filter(unit=>unit.hp>0&&unit.key==="Ogrh"&&unit.illusion);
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
  check("all-15-level-gates",()=>{
    for(let slot=0;slot<4;slot++){
      const {match,hero}=fixture();
      for(const [index,level] of (slot===3?[6,11,16]:[1,3,5,7]).entries()){
        hero.level=level-1;
        assert(!match.command({actor:hero.actor,type:"learn",arg:slot}));
        hero.level=level;
        send(match,hero,"learn",{arg:slot});
        assert.equal(hero.skills[slot],index+1);
      }
      assert(!match.command({actor:hero.actor,type:"learn",arg:slot}));
      assert(!match.canCast(hero,2)&&!match.canCast(hero,3));
      replay(match,1);
    }
  });
  for(let rank=1;rank<=4;rank++){
    check("lance-flight-and-original-slow-"+rank,()=>{
      const {match,hero,ally,enemy}=fixture();
      learn(match,hero,0,rank);
      position(match,enemy,-560);
      assert(!match.canCast(hero,0,ally));
      for(const marker of ["magicImmune","invisible","mechanical","structure"]){
        enemy[marker]=true;
        assert(!match.canCast(hero,0,enemy));
        enemy[marker]=false;
      }
      const before=match.frame,begin=cast(match,hero,0,enemy);
      assert.equal(begin-before,7);
      assert.equal(hero.maxMana-hero.mana,12000+500*rank);
      assert.equal(hero.cooldowns[0],begin+140);
      const missile=[...match.units.values()].find(unit=>unit.key==="h06L");
      assert(missile&&missile.idleAggro===false&&missile.pathingDisabled);
      assert.equal(match.stats(missile).speed,1000);
      assert.equal(match.blueprint(missile).defaultFlyHeight,65);
      assert(match.scriptUnitReferences.some(value=>value.unitId===enemy.id));
      replay(match,1);
      assert.equal(missile.x,hero.x+35*256);
      replay(match,6);
      assert.equal(enemy.hp,enemy.maxHp);
      replay(match,1);
      const hit=nextEvent(match,"phantomLanceImpact",0);
      assert.equal(hit.atUs,begin*50000+385000);
      assert.equal(hit.frame,begin+8);
      assert.equal(hit.amount,3750+3750*rank);
      assert.equal(enemy.maxHp-enemy.hp,hit.amount);
      assert.equal(missile.hp,0);
      assert(!match.scriptUnitReferences.some(value=>value.unitId===enemy.id));
      const [image]=images(match);
      assert(image&&image.ownerActor===hero.actor&&image.controllable&&image.order.target===enemy.id);
      assert.equal(image.expires,hit.frame+rank*40);
      assert.equal(image.x,enemy.x);
      assert(hasUnitAbility(match,image,"B098"));
      freeze(match,image);
      assert.equal([...match.units.values()].find(unit=>unit.ability==="A10C").ownerActor,enemy.actor);
      assert(hasUnitAbility(match,enemy,"B03C"));
      assert.deepEqual(slowModifiers(enemy,match.frame),{movement:[1000*rank],attack:1000*rank});
      assert(heroVisuals(match).some(value=>value.model.endsWith("illidanmissile.mdx")&&value.sequence==="death"));
      assert(heroVisuals(match).some(value=>value.model.endsWith("banishtarget.mdx")));
      assert.equal(heroKit(hero.key).audioLoops(match,hero).length,1);
      replay(match,64);
      assert(hasUnitAbility(match,enemy,"B03C"));
      replay(match,1);
      assert(!hasUnitAbility(match,enemy,"B03C"));
      assert.deepEqual(slowModifiers(enemy,match.frame),{movement:[],attack:0});
      assert.equal(heroKit(hero.key).audioLoops(match,hero).length,0);
      replay(match,Math.max(0,image.expires-match.frame));
      assert.equal(images(match).length,0);
    });
    check("doppel-hidden-shuffle-and-duration-"+rank,()=>{
      const {match,hero,ally,enemy}=fixture();
      learn(match,hero,1,rank);
      const at=cast(match,hero,1,[-860,832]);
      assert.equal(hero.maxMana-hero.mana,5000);
      assert.equal(hero.cooldowns[1],at+20*(30-5*rank));
      assert(!hero.hidden&&!isPaused(match,hero));
      replay(match,1);
      assert(hero.hidden&&hero.invulnerable&&isPaused(match,hero));
      assert(!ally.hidden&&!enemy.hidden&&!match.visibleTo(enemy.team,hero));
      assert(!match.command({actor:hero.actor,type:"move",x:0,y:0}));
      assert.equal(match.damage(enemy,hero,10000,"pure"),0);
      assert(heroVisuals(match).some(value=>value.model.endsWith("dg_disappear.mdx")&&value.kind==="ground"));
      replay(match,19);
      assert(hero.hidden&&isPaused(match,hero));
      replay(match,1);
      assert(!hero.hidden&&!hero.invulnerable&&!isPaused(match,hero));
      const pair=images(match);
      assert.equal(pair.length,2);
      assert(pair.every(value=>value.controllable&&value.ownerActor===hero.actor&&value.expires===at+181));
      assert.deepEqual(pair.map(value=>value.ability),["A30E","A30D"]);
      for(const unit of [...pair,hero]){
        assert(Math.abs(unit.x+860*256)<=250*256&&Math.abs(unit.y-832*256)<=250*256);
        freeze(match,unit);
      }
      assert.equal(heroVisuals(match).filter(value=>value.model.endsWith("dg_reappear.mdx")&&value.attachment==="chest").length,3);
      const vision=match.reveals.find(value=>value.ability==="A30C");
      assert(vision&&vision.radius===925&&vision.until===at+41&&vision.fly);
      assert.equal(match.damage(enemy,pair[0],300,"pure"),1500);
      assert.equal(match.damage(enemy,pair[1],300,"pure"),300);
      assert.equal(match.damage(enemy,pair[0],400,"magic"),1500);
      assert.equal(match.damage(enemy,pair[1],400,"magic"),300);
      replay(match,160);
      assert.equal(images(match).length,0);
      assert.equal(heroVisuals(match).filter(value=>value.model.endsWith("mirrorimagedeathcaster.mdx")).length,2);
    });
    check("rush-strict-distance-and-cooldown-"+rank,()=>{
      const {match,hero,enemy}=fixture();
      learn(match,hero,2,rank);
      const delay=20*(20-4*rank),maximum=500+100*rank;
      position(match,enemy,-560);
      send(match,hero,"attack",{target:enemy.id});
      assert(!match.events.some(value=>value.kind==="phantomRush"));
      send(match,hero,"stop");
      freeze(match,hero);
      while(match.frame<delay+10)match.advance();
      for(const gap of [300*256,maximum*256,maximum*256-1]){
        position(match,hero,-960);
        enemy.x=hero.x+gap;
        send(match,hero,"attack",{target:enemy.id});
        if(gap===maximum*256-1)break;
        assert(!match.events.some(value=>value.kind==="phantomRush"));
        send(match,hero,"stop");
        freeze(match,hero);
      }
      const event=nextEvent(match,"phantomRush",0);
      const window=abilityCooldownWindow(hero,2);
      assert(window&&window.untilFrame-window.beginFrame===delay);
      assert.equal(event.target,enemy.id);
      assert.equal(event.source,hero.id);
      replay(match,4);
      assert(hero.x>-960*256+130*256);
      replay(match,25);
      assert.equal(hero.skillState.phantomLancer.rush.active,null);
      assert(hero.x>enemy.x-180*256);
      position(match,hero,-960);
      position(match,enemy,-520);
      send(match,hero,"stop");
      send(match,hero,"attack",{target:enemy.id});
      assert.equal(match.events.filter(value=>value.kind==="phantomRush").length,1);
    });
  }
  check("lance-shield-and-dodge",()=>{
    for(const shield of [true,false]){
      const {match,hero,enemy}=fixture();
      learn(match,hero,0);
      position(match,enemy,-485);
      if(shield)enemy.skillState.buffs=["B0BI"];
      cast(match,hero,0,enemy);
      if(!shield)enemy.skillState.nativeIntegers={4422:1};
      replay(match,1);
      if(!shield)enemy.skillState.nativeIntegers[4422]=2;
      replay(match,11);
      assert.equal(enemy.hp,enemy.maxHp);
      assert.equal(images(match).length,0);
      assert(!hasUnitAbility(match,enemy,"B03C"));
      assert.equal(Boolean(match.events.find(value=>value.kind==="spellBlock")),shield);
      assert.equal(heroVisuals(match).some(value=>value.model.endsWith("illidanmissile.mdx")),shield);
    }
  });
  check("doppel-captures-and-shuffles-existing-image",()=>{
    const {match,hero,enemy}=fixture();
    learn(match,hero,0,4);
    learn(match,hero,1);
    cast(match,hero,0,enemy);
    nextEvent(match,"phantomLanceImpact");
    const [original]=images(match);
    freeze(match,original);
    cast(match,hero,1,[-860,832]);
    replay(match,1);
    assert(original.hidden&&original.invulnerable&&isPaused(match,original));
    replay(match,20);
    assert(!original.hidden&&!original.invulnerable&&!isPaused(match,original));
    assert.equal(images(match).length,3);
    assert.equal(heroVisuals(match).filter(value=>value.model.endsWith("dg_reappear.mdx")).length,4);
  });
  check("doppel-square-tree-destruction",()=>{
    const {match,hero}=fixture();
    const tree=match.destructibles.livingTrees().find(value=>Math.abs(value.x)<3500*256&&Math.abs(value.y)<3500*256);
    assert(tree);
    const x=Math.round(tree.x/256)-200,y=Math.round(tree.y/256)-200;
    position(match,hero,x-50,y);
    learn(match,hero,1);
    cast(match,hero,1,[x,y]);
    replay(match,21);
    assert(!match.destructibles.alive(tree.id));
    assert(match.destroyedTrees.some(value=>value.id===tree.id));
  });
  check("lance-owned-copies-cast-but-only-real-impact-damages",()=>{
    const {match,hero,enemy}=fixture();
    learn(match,hero,0);
    learn(match,hero,1);
    cast(match,hero,1,[-860,832]);
    replay(match,21);
    const pair=images(match);
    for(const unit of pair)freeze(match,unit);
    position(match,hero,-960);
    position(match,pair[0],-890);
    position(match,pair[1],-990);
    position(match,enemy,-560);
    send(match,hero,"cast",{arg:0,target:enemy.id});
    assert(pair.every(unit=>unit.animationOverride?.sequence==="spell"));
    replay(match,6);
    assert.equal([...match.units.values()].filter(unit=>unit.key==="h06L"&&unit.hp>0).length,3);
    replay(match,10);
    const hits=match.events.filter(value=>value.kind==="phantomLanceImpact");
    assert.equal(hits.length,3);
    assert.equal(hits.reduce((total,hit)=>total+hit.amount,0),7500);
    assert.equal(images(match).length,3);
    assert.equal(heroVisuals(match).filter(value=>value.model.endsWith("illidanmissile.mdx")).length,3);
  });
  check("doppel-player-controlled-damage-split",()=>{
    for(const index of [0,1]){
      const {match,hero,enemy}=fixture();
      learn(match,hero,1);
      cast(match,hero,1,[-860,832]);
      replay(match,21);
      const pair=images(match);
      for(const unit of pair)freeze(match,unit);
      const attacker=pair[index];
      position(match,attacker,-970);
      attacker.nextAttack=0;
      send(match,hero,"unitAttack",{unit:attacker.id,target:enemy.id});
      assert.equal(attacker.windup?.type,"attack");
      const event=nextEvent(match,"phantomImageRoll");
      assert.equal(event.source,attacker.id);
      assert.equal(event.amount,index?0:Math.floor(event.base/5));
      if(index)assert.equal(enemy.hp,enemy.maxHp);
      else assert(enemy.hp<enemy.maxHp);
      replay(match,3);
    }
  });
  for(let rank=1;rank<=3;rank++){
    check("juxtapose-rank-"+rank,()=>{
      const seeds=[[9716,58741],[61321,45838],[48418,32935]][rank-1];
      for(const [index,seed] of seeds.entries()){
        const {match,hero,enemy}=fixture();
        learn(match,hero,3,rank);
        assert(hasUnitAbility(match,hero,"B03B"));
        hero.nextAttack=0;
        match.seed=seed;
        send(match,hero,"attack",{target:enemy.id});
        const event=nextEvent(match,"phantomJuxtapose",0);
        assert.equal(event.roll,35+5*rank+index);
        assert.equal(event.spawned,index===0);
        assert.equal(images(match).length,index?0:1);
        if(!index){
          const [unit]=images(match);
          assert.equal(unit.expires,match.frame+160);
          assert.equal(unit.ability,"A0DD");
          assert(hasUnitAbility(match,unit,"B03B"));
          assert(heroVisuals(match).some(value=>value.model.endsWith("aiiltarget.mdx")));
          replay(match,2);
        }
      }
    });
    check("juxtapose-cap-"+rank,()=>{
      const {match,hero,enemy}=fixture();
      learn(match,hero,3,rank);
      const cap=4+2*rank;
      for(let i=0;i<=cap;i++){
        hero.nextAttack=0;
        match.seed=32937;
        send(match,hero,"attack",{target:enemy.id});
        for(const image of images(match))freeze(match,image);
        assert.equal(images(match).length,Math.min(i+1,cap));
        send(match,hero,"stop");
        freeze(match,hero);
      }
      const last=match.events.filter(event=>event.kind==="phantomJuxtapose").at(-1);
      assert(last&&last.roll===1&&last.count===cap&&!last.spawned);
      replay(match,5);
    });
  }
  check("juxtapose-image-and-doom",()=>{
    for(const [index,seed] of [53580,38097].entries()){
      const {match,hero,enemy}=fixture();
      learn(match,hero,3);
      hero.nextAttack=0;
      match.seed=32937;
      send(match,hero,"attack",{target:enemy.id});
      const [parent]=images(match);
      freeze(match,parent);
      send(match,hero,"stop");
      freeze(match,hero);
      parent.nextAttack=0;
      match.seed=seed;
      send(match,hero,"unitAttack",{unit:parent.id,target:enemy.id});
      const event=match.events.find(value=>value.kind==="phantomJuxtapose"&&value.source===parent.id);
      assert.equal(event.roll,8+index);
      assert.equal(event.spawned,index===0);
      if(!index){
        const child=images(match)[1];
        assert.equal(child.expires,match.frame+80);
        assert.equal(child.ability,"A30B");
        assert.equal(match.stats(parent).min,match.stats(child).min);
      }
      for(const unit of images(match))freeze(match,unit);
      hero.skillState.buffs.push("BNdo");
      hero.nextAttack=0;
      const count=images(match).length;
      match.seed=32937;
      send(match,hero,"attack",{target:enemy.id});
      assert.equal(images(match).length,count);
      replay(match,4);
    }
  });
  check("computer-visible-lance",()=>{
    const {match,hero,enemy,other}=fixture();
    learn(match,hero,0);
    hero.points=0;
    const op=computerOrder(match,hero.actor);
    assert.equal(op.type,"cast");
    assert.equal(op.target,enemy.id);
    enemy.invisible=other.invisible=true;
    assert(!["cast","groundCast"].includes(computerOrder(match,hero.actor)?.type));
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

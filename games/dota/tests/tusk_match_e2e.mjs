import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/tusk/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated");
const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url);
const source=await readFile(registry,"utf8"),registered=/\btusk\s*:\s*tuskKit\b/.test(source);
const report={passed:false,isolated,registered,nativeRuntimeObserved:false,releaseReady:false,maxOperationBytes:0,replayedFrames:0,cases:[]};
try{
  if(!isolated)assert(registered,"Tuskarr must be centrally registered");
  if(isolated&&!registered)registerHooks({load(url,context,next){
    const module=next(url,context);
    if(url!==registry.href)return module;
    const marker="export const heroKeys=";
    assert(source.includes(marker));
    return {...module,source:source.replace(marker,'import {tuskKit} from "./tusk.mjs";\nkits.tusk=tuskKit;\n'+marker)};
  }});
  const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
  const {heroes,worldPoint}=await import("../shared/combat-rules.mjs");
  const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
  const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
  const {isPaused}=await import("../shared/status.mjs");
  const {abilityAvailable}=await import("../shared/ability-commands.mjs");
  const {heroKit}=await import("../shared/hero-kits/registry.mjs");
  const {slowModifiers}=await import("../shared/skill-modifiers.mjs");
  const {decodeOperation,encodeOperation}=await import("../shared/movement.mjs");
  const {computerOrder}=await import("../shared/opponent.mjs");
  assert(heroes.includes("tusk"));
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
    data.heroes.tusk=JSON.parse(await readFile(new URL("source.json",out))).hero;
    Object.assign(data.abilities,prepared.abilities);
    Object.assign(data.summonedUnits,prepared.summonedUnits);
    data.heroKits.tusk=prepared;
  }
  assert.equal(data.heroes.tusk.id,"E02I");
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
  function fixture(picks=["sven","tusk","sniper","lina"]){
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
      assert(!abilityAvailable(match,hero,5)&&!match.canCast(hero,5));
      replay(match,1);
    }
  });
  function playUntil(match,predicate,limit=300){
    for(let i=0;i<=limit;i++){
      if(predicate())return;
      match.advance();
    }
    assert.fail("Timed out at frame "+match.frame);
  }
  for(let rank=1;rank<=4;rank++){
    check("ice-shards-physical-wall-"+rank,()=>{
      const {match,hero,enemy,other}=fixture();
      learn(match,hero,0,rank);
      position(match,enemy,-800);
      position(match,other,-960+22*22,832+225);
      const outside=match.spawnSummoned(enemy,data.creeps.scourge.melee,[-960+22*22,832+225]);
      outside.y++;
      freeze(match,outside);
      const baseline=Buffer.from(match.nav.cells);
      const begin=cast(match,hero,0,[-300,832]);
      assert.equal(hero.maxMana-hero.mana,12000);
      assert.equal(hero.cooldowns[0],begin+20*(20-2*rank));
      const missile=[...match.units.values()].find(unit=>unit.key==="h0CS");
      assert(missile&&missile.pathingDisabled&&missile.ownerActor===hero.actor);
      assert.equal(match.stats(missile).speed,1100);
      replay(match,1);
      assert.equal(missile.x,hero.x+44*256);
      assert.equal(enemy.maxHp-enemy.hp,5250*rank);
      assert.equal(match.destructibles.temporary.size,0);
      assert.equal(heroVisuals(match).filter(value=>value.attachment==="chest").length,2);
      replay(match,10);
      assert.equal(match.destructibles.temporary.size,0);
      replay(match,1);
      assert.equal(missile.hp,0);
      assert(missile.hidden);
      assert.equal(match.events.filter(event=>event.kind==="tuskShardHit"&&event.target===enemy.id).length,1);
      assert(match.events.some(event=>event.kind==="tuskShardHit"&&event.target===other.id));
      assert.equal(outside.hp,outside.maxHp);
      const walls=[...match.destructibles.temporary.values()];
      assert.equal(walls.length,5);
      assert.equal(walls[0].x,(-960+29*22+50+200)*256);
      assert.deepEqual(walls.map(wall=>wall.facingMilliDegrees),[0,40000,80000,-40000,-80000]);
      for(const wall of walls){
        assert.equal(wall.type,"B006");
        assert.deepEqual(wall.vertexColor,[150,150,255]);
        assert.equal(wall.cells.length,64);
        assert.equal(wall.scaleBasisPoints,6000);
        assert.equal(wall.variation,1);
        assert.equal(wall.until,begin+152);
      }
      assert(!Buffer.from(match.nav.cells).equals(baseline));
      replay(match,139);
      assert.equal(match.destructibles.temporary.size,5);
      replay(match,1);
      assert.equal(match.destructibles.temporary.size,0);
      assert(Buffer.from(match.nav.cells).equals(baseline));
    });
    check("snowball-passenger-target-packet-and-release-"+rank,()=>{
      const {match,hero,enemy,other,ally}=fixture();
      position(match,enemy,-385);
      position(match,other,-790);
      position(match,ally,-1385);
      learn(match,hero,0);
      learn(match,hero,1,rank);
      const kit=heroKit(hero.key);
      assert(!kit.smartTargetOrder(match,hero,ally));
      assert(!match.canCast(hero,1,ally)&&match.canCast(hero,1,enemy));
      assert(!match.command({actor:hero.actor,type:"cast",arg:5,target:ally.id}));
      const start=cast(match,hero,1,enemy);
      assert.equal(hero.maxMana-hero.mana,7500);
      assert.equal(hero.cooldowns[1],start+20*(22-rank));
      const ball=[...match.units.values()].find(unit=>unit.key==="h0C3");
      assert(ball&&ball.ownerActor===hero.actor&&ball.skillState.nativeTimeScaleMilli===2000);
      assert.equal(heroVisuals(match).filter(value=>value.skill===1&&value.kind==="ground").length,2);
      assert(hero.invulnerable&&hasUnitAbility(match,hero,"Abun"));
      assert(abilityAvailable(match,hero,5)&&match.canCast(hero,5));
      assert(!abilityAvailable(match,hero,0)&&!match.canCast(hero,0));
      assert(!kit.smartTargetOrder(match,hero,ally));
      assert(!match.command({actor:hero.actor,type:"cast",arg:5,target:ally.id}));
      ally.x++;
      const op=kit.smartTargetOrder(match,hero,ally);
      assert.deepEqual(op,{type:"cast",arg:5,target:ally.id});
      assert(!match.command({...op,actor:other.actor}));
      const bytes=send(match,hero,op.type,op);
      report.manualLoadPackets??=[];
      report.manualLoadPackets.push({rank,bytes,actor:hero.actor,target:op.target});
      assert.equal(bytes,16);
      assert(ally.hidden&&isPaused(match,ally)&&ally.invulnerable&&hasUnitAbility(match,ally,"A04R"));
      assert(!kit.smartTargetOrder(match,hero,ally));
      assert(!match.command({actor:ally.actor,type:"move",x:0,y:0}));
      assert(!match.command({actor:hero.actor,type:"move",x:0,y:0}));
      const at=cast(match,hero,5);
      const release=nextEvent(match,"tuskSnowLaunch",0);
      assert.equal(release.passengers,1);
      assert.equal(release.speedMilli,557500);
      assert.equal(hero.skillState.nativeOpacityByte,0);
      assert(!abilityAvailable(match,hero,5));
      replay(match,4);
      assert(hero.x>-960*256&&hero.x===ally.x&&hero.y===ally.y);
      assert(match.stats(ball).modelScaleBasisPoints>10000);
      playUntil(match,()=>!hero.skillState.tusk.snowball);
      const end=nextEvent(match,"tuskSnowEnd",0);
      assert(end.frame-at<60);
      assert(!hero.invulnerable&&!hasUnitAbility(match,hero,"Abun"));
      assert(!ally.hidden&&!isPaused(match,ally)&&!ally.invulnerable&&!hasUnitAbility(match,ally,"A04R"));
      assert.equal(hero.skillState.nativeOpacityByte,255);
      assert(abilityAvailable(match,hero,0)&&!abilityAvailable(match,hero,5));
      assert.equal(hero.order?.target,enemy.id);
      const hits=match.events.filter(value=>value.kind==="tuskSnowHit");
      assert.deepEqual(hits.map(value=>value.target).sort(),[enemy.id,other.id].sort());
      assert(hits.every(value=>value.amount===(40+40*rank+10+10*rank)*75&&value.stunMs===250*(rank+1)));
      const hit=hits.find(value=>value.target===enemy.id);
      assert.equal(enemy.stunUntil,hit.frame+5*(rank+1));
      assert.equal(enemy.stunBuff,"BPSE");
      assert.equal(ball.hp,0);
      replay(match,12);
    });
    check("frozen-sigil-aura-and-skin-"+rank,()=>{
      const {match,hero,ally,enemy,other}=fixture();
      learn(match,hero,2,rank);
      const at=cast(match,hero,2);
      assert.equal(hero.maxMana-hero.mana,7500);
      assert.equal(hero.cooldowns[2],at+1000);
      const sigil=[...match.units.values()].find(unit=>unit.ability==="A1YR");
      assert(sigil&&sigil.controllable&&sigil.ownerActor===hero.actor);
      assert.equal(sigil.key,["o01J","o01K","o01L","o01M"][rank-1]);
      assert.equal(sigil.expires,at+600);
      assert.equal(sigil.maxHp,rank<3?300:400);
      assert.equal(match.blueprint(sigil).defaultFlyHeight,200);
      assert.equal(match.stats(sigil).speed,310);
      position(match,enemy,sigil.x/256+600);
      position(match,other,sigil.x/256+600);
      other.y=enemy.y=sigil.y;
      other.x++;
      replay(match,1);
      assert.deepEqual(slowModifiers(enemy,match.frame),{movement:[500+500*rank],attack:2000+1000*rank});
      assert.deepEqual(slowModifiers(ally,match.frame),{movement:[],attack:0});
      assert.deepEqual(slowModifiers(other,match.frame),{movement:[],attack:0});
      assert(heroVisuals(match).some(value=>value.model.endsWith("snowflakes_base.mdx")));
      assert(heroVisuals(match).some(value=>value.model.endsWith("generalauratarget.mdx")&&value.target===enemy.id));
      replay(match,3);
      assert(match.events.some(event=>event.kind==="tuskSigilFollow"&&event.frame===at+4));
      const unit=match.spawnSummoned(enemy,data.creeps.scourge.melee,[-400,832]);
      freeze(match,unit);
      assert.equal(match.damage(unit,sigil,5000,"physical"),25);
      const before=sigil.x;
      send(match,hero,"unitMove",{unit:sigil.id,x:-1250,y:832});
      replay(match,5);
      assert.notEqual(sigil.x,before);
      assert.deepEqual(slowModifiers(enemy,match.frame).movement,[]);
      const hp=sigil.hp;
      assert.equal(match.damage(enemy,sigil,5000,"physical"),100);
      assert.equal(sigil.hp,hp-100);
      while(sigil.hp>0)match.damage(enemy,sigil,5000,"physical");
      assert.equal(hero.skillState.tusk.sigils.length,0);
      replay(match,3);
    });
  }
  check("snowball-automatic-load-and-four-second-release",()=>{
    const {match,hero,enemy,ally}=fixture();
    learn(match,hero,1);
    position(match,enemy,-500);
    position(match,ally,-1085);
    const own=match.spawnSummoned(hero,data.creeps.sentinel.melee,[-850,832]);
    const friend=match.spawnSummoned(ally,data.creeps.sentinel.melee,[-850,832]);
    for(const unit of [own,friend])freeze(match,unit);
    const begin=cast(match,hero,1,enemy);
    assert(ally.hidden&&own.hidden&&!friend.hidden);
    replay(match,79);
    assert(!match.events.some(event=>event.kind==="tuskSnowLaunch"));
    replay(match,1);
    const release=nextEvent(match,"tuskSnowLaunch",0);
    assert.equal(release.frame,begin+80);
    assert.equal(release.passengers,2);
    assert.equal(release.speedMilli,657500);
    replay(match,22);
    assert(!ally.hidden&&!own.hidden&&!hero.invulnerable);
  });
  check("snowball-disable-help-and-max-travel",()=>{
    const {match,hero,enemy,ally}=fixture();
    learn(match,hero,1);
    position(match,ally,-1010);
    ally.disableHelp=true;
    cast(match,hero,1,enemy);
    assert(!ally.hidden);
    const at=cast(match,hero,5);
    position(match,enemy,4000);
    replay(match,59);
    assert(hero.skillState.tusk.snowball);
    replay(match,1);
    assert.equal(nextEvent(match,"tuskSnowEnd",0).frame,at+60);
    assert(!hero.invulnerable);
  });
  check("sigil-full-thirty-second-expiry",()=>{
    const {match,hero}=fixture();
    learn(match,hero,2);
    cast(match,hero,2);
    const sigil=[...match.units.values()].find(unit=>unit.ability==="A1YR");
    replay(match,599);
    assert(sigil.hp>0);
    replay(match,1);
    assert.equal(sigil.hp,0);
    assert.equal(hero.skillState.tusk.sigils.length,0);
  });
  check("sigil-stop-ends-owner-follow",()=>{
    const {match,hero}=fixture();
    learn(match,hero,2);
    cast(match,hero,2);
    const sigil=[...match.units.values()].find(unit=>unit.ability==="A1YR");
    replay(match,5);
    send(match,hero,"unitStop",{unit:sigil.id});
    const location=[sigil.x,sigil.y];
    position(match,hero,-1475);
    replay(match,10);
    assert.deepEqual([sigil.x,sigil.y],location);
  });
  for(let rank=1;rank<=3;rank++){
    check("walrus-punch-rank-"+rank,()=>{
      for(const low of [false,true]){
        const {match,hero,enemy}=fixture();
        learn(match,hero,3,rank);
        const at=cast(match,hero,3);
        assert.equal(hero.maxMana-hero.mana,2500+2500*rank);
        assert.equal(hero.cooldowns[3],at+20*(24-4*rank));
        assert(heroVisuals(match).some(value=>value.model.endsWith("walruspunchweaponfx.mdx")&&value.attachment==="weapon"));
        enemy.hp=enemy.maxHp/2+Number(!low);
        hero.nextAttack=0;
        send(match,hero,"attack",{target:enemy.id});
        assert(hasUnitAbility(match,hero,low?"A1UI":"A1UH"));
        const punch=nextEvent(match,"tuskPunch");
        const critical=match.events.find(value=>value.kind==="critical");
        assert.equal(critical.amount,critical.baseAmount*3.5);
        const tags=match.events.filter(e=>e.kind==="criticalStrike"&&e.source===hero.id);
        assert.deepEqual(tags.map(e=>e.text),[Math.trunc(critical.amount/100)+"!"]);
        assert.equal(punch.text,"WALRUS PUNCH !!");
        assert.equal(punch.floatingText.lifetimeMs,3500);
        assert(match.events.some(value=>value.kind==="skillSound"&&value.key==="tuskPunch"&&value.x===-860));
        assert.equal(enemy.stunUntil,punch.frame+20);
        assert.equal(heroVisuals(match).filter(value=>value.model.endsWith("frostboltmissile.mdx")).length,6);
        assert(heroVisuals(match).some(value=>value.model.endsWith("freezingbreathmissile.mdx")));
        hero.nextAttack=1000000;
        replay(match,2);
        assert(!hasUnitAbility(match,hero,"A1UH")&&!hasUnitAbility(match,hero,"A1UI"));
        replay(match,8);
        assert.equal(enemy.skillState.nativeFlyHeightFixed,700*256);
        replay(match,9);
        assert.equal(enemy.skillState.nativeFlyHeightFixed,70*256);
        replay(match,1);
        assert.equal(enemy.skillState.nativeFlyHeightFixed,0);
        assert(hasUnitAbility(match,enemy,"B0DY"));
        assert.deepEqual(slowModifiers(enemy,match.frame).movement,[4000]);
        replay(match,(1+rank)*20);
        assert(!hasUnitAbility(match,enemy,"B0DY"));
        assert.deepEqual(slowModifiers(enemy,match.frame).movement,[]);
      }
    });
  }
  check("walrus-30-point-gate-and-ten-second-timeout",()=>{
    const {match,hero,enemy}=fixture();
    learn(match,hero,3);
    const at=cast(match,hero,3);
    hero.nextAttack=0;
    send(match,hero,"attack",{target:enemy.id});
    freeze(match,hero);
    match.damage(hero,enemy,3000,"pure");
    assert(!match.events.some(event=>event.kind==="tuskPunch"));
    replay(match,40);
    assert(!hasUnitAbility(match,hero,"A1UH"));
    match.damage(hero,enemy,3001,"pure");
    assert(!match.events.some(event=>event.kind==="tuskPunch"));
    replay(match,at+200-match.frame);
    assert.equal(hero.skillState.tusk.punch,null);
    const second=fixture();
    learn(second.match,second.hero,3);
    cast(second.match,second.hero,3);
    second.hero.nextAttack=0;
    send(second.match,second.hero,"attack",{target:second.enemy.id});
    second.match.damage(second.hero,second.enemy,3001,"pure");
    assert(second.match.events.some(event=>event.kind==="tuskPunch"));
  });
  check("ai-legal-commands",()=>{
    for(const slot of [0,1,2,3]){
      const {match,hero,enemy,other}=fixture();
      learn(match,hero,slot);
      hero.points=0;
      const op=computerOrder(match,hero.actor);
      assert.equal(op.arg,slot);
      assert.equal(op.type,slot===0?"groundCast":"cast");
      assert(match.command(op));
      match.clearOrder(hero);
      enemy.invisible=other.invisible=true;
      assert(!["cast","groundCast"].includes(computerOrder(match,hero.actor)?.type));
    }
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

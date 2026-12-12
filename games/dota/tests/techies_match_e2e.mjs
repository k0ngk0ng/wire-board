import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/techies/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated");
const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url);
const source=await readFile(registry,"utf8"),registered=/\btechies\s*:\s*techiesKit\b/.test(source);
const report={passed:false,isolated,registered,nativeRuntimeObserved:false,releaseReady:false,maxOperationBytes:0,replayedFrames:0,cases:[]};
try{
  if(!isolated)assert(registered,"Goblin Techies must be centrally registered");
  if(isolated&&!registered)registerHooks({load(url,context,next){
    const module=next(url,context);
    if(url!==registry.href)return module;
    const marker="export const heroKeys=";
    assert(source.includes(marker));
    return {...module,source:source.replace(marker,'import {techiesKit} from "./techies.mjs";\nkits.techies=techiesKit;\n'+marker)};
  }});
  const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
  const {heroes,worldPoint}=await import("../shared/combat-rules.mjs");
  const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
  const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
  const {isPaused}=await import("../shared/status.mjs");
  const {abilityAvailable}=await import("../shared/ability-commands.mjs");
  const {armorDamage}=await import("../shared/combat-rules.mjs");
  const {decodeOperation,encodeOperation}=await import("../shared/movement.mjs");
  const {computerOrder}=await import("../shared/opponent.mjs");
  assert(heroes.includes("techies"));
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
    data.heroes.techies=JSON.parse(await readFile(new URL("source.json",out))).hero;
    Object.assign(data.abilities,prepared.abilities);
    Object.assign(data.summonedUnits,prepared.summonedUnits);
    Object.assign(data.explicitSounds,prepared.explicitSounds);
    data.heroKits.techies=prepared;
  }
  assert.equal(data.heroes.techies.id,"H00K");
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
  function fixture(picks=["sven","techies","sniper","lina"]){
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
    const previous=hero.skills[slot];
    for(let i=1;i<=rank;i++){
      send(match,hero,"learn",{arg:slot});
      assert.equal(hero.skills[slot],previous+i);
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
      assert.equal(abilityAvailable(match,hero,5),slot===3);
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
  const planted=(match,slot)=>[...match.units.values()].filter(unit=>unit.hp>0&&unit.skillState?.techiesWard?.slot===slot);
  function far(match,enemy,other){
    position(match,enemy,500);
    position(match,other,1150);
  }
  function damage(match,target,raw){
    return armorDamage(raw,match.stats(target).armor100);
  }
  for(let rank=1;rank<=4;rank++){
    check("land-trigger-and-physical-damage-"+rank,()=>{
      const {match,hero,ally,enemy,other}=fixture();
      learn(match,hero,0,rank);
      position(match,enemy,-700);
      position(match,other,-375);
      const begin=cast(match,hero,0,[-900,832]);
      const [ward]=planted(match,0);
      assert.equal(ward.key,["n00O","n00P","n00Q","n00N"][rank-1]);
      assert.equal(ward.ownerActor,hero.actor);
      assert.equal(ward.x,-900*256);
      assert.equal(hero.maxMana-hero.mana,[12500,15000,17500,20500][rank-1]);
      assert.equal(hero.cooldowns[0],begin+20*(22-3*rank));
      const before=enemy.hp,amount=(225+75*rank)*100;
      replay(match,34);
      assert(ward.hp>0&&enemy.hp===before);
      replay(match,1);
      assert.equal(ward.hp,0);
      assert.equal(before-enemy.hp,damage(match,enemy,amount));
      assert.equal(other.maxHp-other.hp,damage(match,other,amount/2));
      assert.equal(ally.hp,ally.maxHp);
      assert.equal(match.events.filter(event=>event.kind==="techiesLandBurst").length,1);
      assert(heroVisuals(match).some(row=>row.model.endsWith("newgroundex.mdx")));
      replay(match,4);
    });
    check("stasis-rank-"+rank,()=>{
      const {match,hero,ally,enemy,other}=fixture();
      learn(match,hero,1,rank);
      position(match,enemy,-450);
      position(match,other,-450);
      other.x++;
      const before=match.frame,at=cast(match,hero,1,[-900,832]);
      const [ward]=planted(match,1);
      assert.equal(at-before,21);
      assert.equal(ward.key,"otot");
      assert.equal(ward.expires,at+7200);
      assert.equal(hero.maxMana-hero.mana,[8000,11000,14000,16000][rank-1]);
      assert.equal(hero.cooldowns[1],at+[400,320,260,200][rank-1]);
      replay(match,39);
      assert(ward.hp>0&&!enemy.stunUntil);
      replay(match,1);
      assert.equal(ward.hp,0);
      assert.equal(enemy.stunBuff,"Bsta");
      assert.equal(enemy.stunUntil,match.frame+40+10*rank);
      assert(!ally.stunUntil&&!other.stunUntil);
      assert(heroVisuals(match).some(row=>row.target===enemy.id&&row.attachment==="overhead"&&row.model.endsWith("thunderclaptarget.mdx")));
      replay(match,40+10*rank);
      assert(enemy.stunUntil<=match.frame);
    });
    check("squad-point-and-target-"+rank,()=>{
      const {match,hero,ally,enemy,other}=fixture();
      learn(match,hero,2,rank);
      position(match,enemy,-735);
      position(match,other,-735);
      other.x++;
      const before=hero.mana,at=cast(match,hero,2,rank%2?hero:[-960,832]);
      assert.equal(before-hero.mana,7500+2500*rank);
      assert.equal(hero.cooldowns[2],at+20*(190-10*rank));
      assert.equal(hero.hp,0);
      assert.equal(hero.deaths,1);
      assert.equal(hero.denies,0);
      assert.equal(enemy.kills,0);
      assert.equal(ally.hp,ally.maxHp);
      assert.equal(enemy.maxHp-enemy.hp,damage(match,enemy,[50000,65000,85000,115000][rank-1]));
      assert.equal(other.maxHp-other.hp,damage(match,other,[26000,30000,34000,38000][rank-1]));
      assert.equal(hero.respawn,at+20*Math.floor((hero.level*38+50)/20));
      assert(match.events.some(event=>event.kind==="skillSound"&&event.key==="techiesSquadOrder"&&event.x===-960));
      assert(heroVisuals(match).some(value=>value.model.endsWith("neutralbuildingexplosion.mdx")));
      replay(match,5);
    });
  }
  check("mine-visibility-captured-rank-and-buildings",()=>{
    const {match,hero,enemy,other}=fixture();
    learn(match,hero,0);
    far(match,enemy,other);
    cast(match,hero,0,[-900,832]);
    const [mine]=planted(match,0);
    learn(match,hero,0,3);
    replay(match,36);
    assert(!mine.invisible);
    replay(match,1);
    assert(mine.invisible&&match.visibleTo(hero.team,mine)&&!match.visibleTo(enemy.team,mine));
    const targets=[];
    for(const distance of [440*256,440*256+1,525*256+1]){
      const target=match.spawnSummoned(enemy,{...data.creeps.scourge.melee,id:"sim",hp:25000,armorType:"hero",moveSpeed:0},[-900,832]);
      target.structure=true;
      target.x+=distance;
      freeze(match,target);
      targets.push(target);
    }
    match.damage(enemy,mine,mine.hp,"pure");
    assert.equal(targets[0].maxHp-targets[0].hp,damage(match,targets[0],30000));
    assert.equal(targets[1].maxHp-targets[1].hp,damage(match,targets[1],15000));
    assert.equal(targets[2].maxHp-targets[2].hp,0);
    replay(match,5);
  });
  check("owner-cap-on-twenty-first-land-mine",()=>{
    const {match,hero,enemy,other}=fixture();
    learn(match,hero,0);
    far(match,enemy,other);
    let oldest;
    for(let i=0;i<21;i++){
      hero.cooldowns[0]=0;
      cast(match,hero,0,[-900,832]);
      if(i===0)oldest=planted(match,0)[0];
    }
    assert.equal(oldest.hp,0);
    assert.equal(planted(match,0).length,20);
    assert.equal(match.events.filter(event=>event.kind==="techiesLandBurst").length,1);
    replay(match,7);
  });
  check("stasis-death-before-activation-and-immunity",()=>{
    const {match,hero,enemy}=fixture();
    learn(match,hero,1);
    cast(match,hero,1,[-900,832]);
    const [ward]=planted(match,1);
    match.damage(enemy,ward,ward.hp,"pure");
    replay(match,50);
    assert(!enemy.stunUntil);
    hero.cooldowns[1]=0;
    enemy.magicImmune=true;
    cast(match,hero,1,[-900,832]);
    replay(match,41);
    assert(!enemy.stunUntil);
  });
  check("ordinary-death-and-self-order-range",()=>{
    const {match,hero,enemy}=fixture();
    learn(match,hero,2);
    send(match,hero,"groundCast",{arg:2,x:-260,y:832});
    assert(!match.events.some(event=>event.kind==="skillSound"&&event.key==="techiesSquadOrder"));
    match.damage(enemy,hero,hero.hp,"pure");
    assert.equal(hero.respawn,match.frame+data.rules.heroRespawn.secondsAtLevel[hero.level-1]*20);
    assert.equal(enemy.kills,1);
    replay(match,3);
  });
  for(let rank=1;rank<=3;rank++){
    for(const upgraded of [false,true]){
      check("remote-unit-order-"+rank+"-"+upgraded,()=>{
        const {match,hero,ally,enemy,other}=fixture();
        learn(match,hero,3,rank);
        if(upgraded){
          hero.inventory[0]={id:"I0KH",charges:0,acquiredAtMs:0};
          match.syncInventory(hero);
        }
        assert.equal(match.rank(hero,3).castRange,upgraded?700:500);
        assert(hasUnitAbility(match,hero,"A1WF")&&abilityAvailable(match,hero,5));
        position(match,enemy,-450);
        position(match,other,-450);
        other.x++;
        const before=match.frame,at=cast(match,hero,3,[-900,832]);
        assert.equal(at-before,31);
        assert.equal(hero.maxMana-hero.mana,[20000,24000,30000][rank-1]);
        assert.equal(hero.cooldowns[3],at+200);
        const [mine]=planted(match,3);
        const index=rank-1+Number(upgraded);
        assert.equal(mine.key,["o018","o002","o00B","o01B"][index]);
        assert.equal(mine.expires,at+12000);
        assert.equal(mine.ownerActor,hero.actor);
        assert.deepEqual(match.ownedAbility(hero.actor,mine.id),{command:0,abilityId:["A0AM","A0A3","A0A4","A1FZ"][index]});
        assert(!match.ownedAbility(ally.actor,mine.id));
        assert(!match.command({actor:hero.actor,type:"unitAbilityOrder",unit:mine.id,arg:1}));
        replay(match,40);
        assert(mine.invisible);
        const packet=send(match,hero,"unitAbilityOrder",{unit:mine.id,arg:0});
        assert.equal(packet,16);
        report.directPackets??=[];
        report.directPackets.push({rank,upgraded,slot:hero.actor,packet});
        assert(!match.units.has(mine.id));
        assert(!match.command({actor:hero.actor,type:"unitAbilityOrder",unit:mine.id,arg:0}));
        assert.equal(enemy.maxHp-enemy.hp,(300+150*index)*75);
        assert.equal(other.maxHp-other.hp,0);
        assert.equal(match.events.filter(event=>event.kind==="techiesRemoteBurst").length,1);
        assert(match.reveals.some(value=>value.radius===500&&value.until===match.frame+60&&value.team===hero.team));
        assert(heroVisuals(match).some(value=>value.model.endsWith("flamestrike1.mdx")));
        replay(match,60);
        assert(!match.reveals.some(value=>value.radius===500&&value.until>match.frame));
      });
    }
  }
  check("focused-detonate-radius-owner-and-nonbuilding",()=>{
    const {match,hero,ally,enemy,other}=fixture();
    learn(match,hero,3);
    far(match,enemy,other);
    for(const x of [-1000,-999]){
      hero.cooldowns[3]=0;
      cast(match,hero,3,[x,832]);
    }
    const [inside,outside]=planted(match,3);
    const foreign=match.spawnSummoned(ally,data.summonedUnits.o018,[-1000,832],{ability:"A0AK",controllable:true});
    const building=match.spawnSummoned(enemy,{...data.creeps.scourge.melee,id:"sim",hp:25000,moveSpeed:0},[-990,832]);
    building.structure=true;
    freeze(match,building);
    position(match,enemy,-800);
    const at=cast(match,hero,5,[-1716,832]);
    assert.equal(hero.cooldowns[5],at+20);
    assert(!match.units.has(inside.id)&&match.units.has(outside.id)&&match.units.has(foreign.id));
    assert.equal(building.hp,building.maxHp);
    assert.equal(enemy.maxHp-enemy.hp,22500);
    replay(match,6);
  });
  check("remote-destroyed-not-manual",()=>{
    const {match,hero,enemy}=fixture();
    learn(match,hero,3);
    cast(match,hero,3,[-900,832]);
    const [mine]=planted(match,3);
    match.damage(enemy,mine,mine.hp,"pure");
    assert.equal(enemy.maxHp-enemy.hp,22500);
    assert.equal(match.events.filter(value=>value.kind==="techiesRemoteBurst").length,1);
    assert(!match.reveals.some(value=>value.radius===500));
    replay(match,5);
  });
  check("remote-owner-can-command-while-dead",()=>{
    const {match,hero,enemy}=fixture();
    learn(match,hero,3);
    cast(match,hero,3,[-900,832]);
    const [mine]=planted(match,3);
    match.damage(enemy,hero,hero.hp,"pure");
    assert.equal(send(match,hero,"unitAbilityOrder",{unit:mine.id,arg:0}),16);
    assert(!match.units.has(mine.id));
    assert.equal(enemy.maxHp-enemy.hp,22500);
    replay(match,6);
  });
  check("computer-visible-ground-casts",()=>{
    for(const slot of [0,1,3]){
      const {match,hero,enemy,other}=fixture();
      learn(match,hero,slot);
      hero.points=0;
      const op=computerOrder(match,hero.actor);
      assert.equal(op.type,"groundCast");
      assert.equal(op.arg,slot);
      enemy.invisible=other.invisible=true;
      assert(!["groundCast","cast"].includes(computerOrder(match,hero.actor)?.type));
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

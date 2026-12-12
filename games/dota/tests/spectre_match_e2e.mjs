import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/spectre/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated");
const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url);
const source=await readFile(registry,"utf8"),registered=/\bspectre\s*:\s*spectreKit\b/.test(source);
const report={passed:false,isolated,registered,nativeRuntimeObserved:false,releaseReady:false,maxOperationBytes:0,replayedFrames:0,cases:[]};
try{
  if(!isolated)assert(registered,"Spectre must be centrally registered");
  if(isolated&&!registered)registerHooks({load(url,context,next){
    const module=next(url,context);
    if(url!==registry.href)return module;
    const marker="export const heroKeys=";
    assert(source.includes(marker));
    return {...module,source:source.replace(marker,'import {spectreKit} from "./spectre.mjs";\nkits.spectre=spectreKit;\n'+marker)};
  }});
  const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
  const {heroes,worldPoint}=await import("../shared/combat-rules.mjs");
  const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
  const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
  const {abilityAvailable}=await import("../shared/ability-commands.mjs");
  const {speedModifiers,slowModifiers}=await import("../shared/skill-modifiers.mjs");
  const {decodeOperation,encodeOperation}=await import("../shared/movement.mjs");
  const {computerOrder}=await import("../shared/opponent.mjs");
  assert(heroes.includes("spectre"));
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
    data.heroes.spectre=JSON.parse(await readFile(new URL("source.json",out))).hero;
    Object.assign(data.abilities,prepared.abilities);
    Object.assign(data.summonedUnits,prepared.summonedUnits);
    data.heroKits.spectre=prepared;
  }
  assert.equal(data.heroes.spectre.id,"E01B");
  report.heroCount=Object.keys(data.heroes).length;
  if(!isolated)assert.deepEqual([...heroes].sort(),Object.keys(data.heroes).sort());
  function send(match,unit,type,fields={}){
    const actor=typeof unit==="number"?unit:unit.actor;
    const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
    report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
    assert(match.apply(decodeOperation(bytes)));
    match.advance();
  }
  function fixture(picks=["sven","spectre","sniper","lina"]){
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
  const images=match=>[...match.units.values()].filter(unit=>unit.hp>0&&unit.illusion&&hasUnitAbility(match,unit,"B06L"));
  const paths=match=>[...match.units.values()].filter(unit=>unit.key==="h002"&&unit.hp>0);
  check("all-learns-reality-and-error",()=>{
    const {match,hero}=fixture();
    assert(!abilityAvailable(match,hero,5)&&!match.canCast(hero,5));
    for(let slot=0;slot<4;slot++){
      for(const [index,level] of (slot===3?[6,11,16]:[1,3,5,7]).entries()){
        hero.level=level-1;
        assert(!match.command({type:"learn",actor:hero.actor,arg:slot}));
        hero.level=level;
        send(match,hero,"learn",{arg:slot});
        assert.equal(hero.skills[slot],index+1);
      }
      assert(!match.command({type:"learn",actor:hero.actor,arg:slot}));
    }
    assert(!match.canCast(hero,1)&&!match.canCast(hero,2));
    assert(hasUnitAbility(match,hero,"A0HA")&&abilityAvailable(match,hero,5));
    assert.equal(match.rank(hero,5).rank,1);
    const before=hero.mana;
    send(match,hero,"groundCast",{arg:5,x:200,y:832});
    const event=match.events.find(value=>value.kind==="interfaceError");
    assert(event&&event.frame===match.frame&&event.audienceActor===hero.actor);
    assert.equal(event.text,"Cannot find any of your Haunting illusions");
    assert(match.events.some(value=>value.kind==="skillSound"&&value.audienceActor===hero.actor));
    assert.equal(hero.mana,before);
    assert(!hero.cooldowns[3]);
    replay(match,8);
  });
  for(let rank=1;rank<=4;rank++){
    check("dagger-guided-"+rank,()=>{
      const {match,hero,ally,enemy}=fixture();
      learn(match,hero,0,rank);
      assert(!match.canCast(hero,0,ally));
      enemy.invisible=true;
      assert(!match.canCast(hero,0,enemy));
      enemy.invisible=false;
      const before=hero.mana,frame=cast(match,hero,0,enemy);
      assert.equal(before-hero.mana,12000+1000*rank);
      assert.equal(hero.cooldowns[0],frame+320);
      assert(hero.pathingDisabled);
      const missile=[...match.units.values()].find(unit=>unit.key==="h003");
      assert(missile&&missile.pathingDisabled&&!missile.controllable&&!missile.hidden);
      assert.equal(missile.x,hero.x);
      assert.equal(match.stats(missile).speed,800);
      replay(match,1);
      assert.equal(missile.x,hero.x+30*256);
      assert.equal(enemy.maxHp-enemy.hp,3750*rank);
      assert.equal(paths(match).length,0);
      assert(match.events.some(event=>event.kind==="skillSound"&&event.key==="spectreDagger"&&event.x===-860));
      replay(match,1);
      assert.equal(paths(match).length,1);
      const path=paths(match)[0];
      assert.equal(path.x,hero.x+30*256);
      assert.equal(path.expires,frame+2+240);
      assert.equal(path.skillState.nativeAbilityLevels.A0HY,rank);
      assert(hasUnitAbility(match,path,"BTLF"));
      assert(hasUnitAbility(match,hero,"B047"));
      assert(hasUnitAbility(match,enemy,"B03W"));
      assert.equal(speedModifiers(hero,match.frame).move,400+400*rank);
      assert.deepEqual(slowModifiers(enemy,match.frame).movement,[400+400*rank]);
      assert.equal(speedModifiers(ally,match.frame).move,0);
      replay(match,1);
      assert.equal(missile.hp,0);
      assert.equal(enemy.maxHp-enemy.hp,3750*rank);
      const hit=match.events.find(value=>value.kind==="spectreDaggerHit");
      assert.equal(hit.atUs,frame*50000+37500);
      enemy.x+=30*256;
      replay(match,2);
      assert.equal(paths(match).length,1);
      enemy.x++;
      replay(match,4);
      assert.equal(paths(match).length,2);
      assert.equal(paths(match)[1].expires,match.frame+140);
      replay(match,10);
    });
    check("desolate-attack-start-"+rank,()=>{
      const {match,hero,enemy,other}=fixture();
      learn(match,hero,1,rank);
      other.x=enemy.x+350*256;
      hero.nextAttack=0;
      send(match,hero,"attack",{target:enemy.id});
      assert.equal(enemy.hp,enemy.maxHp);
      send(match,hero,"stop");
      other.x++;
      hero.nextAttack=0;
      send(match,hero,"attack",{target:enemy.id});
      const amount=500+1500*rank;
      assert.equal(enemy.maxHp-enemy.hp,amount);
      assert.equal(hero.skillState.nativeIntegers[4275],1);
      assert(heroVisuals(match).some(row=>row.attachment==="overhead"&&row.model.endsWith("deathanddecaytarget.mdx")));
      send(match,hero,"stop");
      hero.nextAttack=0;
      send(match,hero,"attack",{target:enemy.id});
      assert.equal(enemy.maxHp-enemy.hp,amount);
      send(match,hero,"stop");
      hero.idleAggro=false;
      replay(match,3);
      assert.equal(hero.skillState.nativeIntegers[4275],2);
    });
    check("dispersion-falloff-"+rank,()=>{
      const {match,hero,enemy,other}=fixture();
      learn(match,hero,2,rank);
      enemy.x=hero.x+325*256;
      other.x=hero.x+675*256;
      const raw=10000,portion=600+400*rank;
      const before=hero.hp;
      match.damage(enemy,hero,raw,"pure");
      assert.equal(before-hero.hp,raw-portion);
      assert.equal(enemy.maxHp-enemy.hp,portion);
      assert.equal(other.maxHp-other.hp,portion/2);
      assert.equal(heroVisuals(match).filter(row=>row.attachment==="chest"&&row.model.endsWith("deathanddecaydamage.mdx")).length,2);
      other.x=hero.x+1025*256;
      match.damage(enemy,hero,raw,"pure");
      assert.equal(other.maxHp-other.hp,portion/2);
      assert.equal(before-hero.hp,2*(raw-portion));
      replay(match,5);
    });
  }
  check("dagger-ground-live-rank-and-lifetime",()=>{
    const {match,hero,enemy,other}=fixture();
    learn(match,hero,0);
    Object.assign(enemy,worldPoint(-870,982));
    Object.assign(other,worldPoint(-870,982));
    other.y++;
    const frame=cast(match,hero,0,[-900,832]);
    const missile=[...match.units.values()].find(unit=>unit.key==="h003");
    assert.equal(match.stats(missile).speed,857);
    send(match,hero,"learn",{arg:0});
    replay(match,2);
    const hit=match.events.find(value=>value.kind==="spectreDaggerHit");
    assert.equal(hit.atUs,frame*50000+3*35000);
    assert.equal(hit.rank,2);
    assert.equal(enemy.maxHp-enemy.hp,7500);
    assert.equal(other.hp,other.maxHp);
    replay(match,45);
    assert.equal(hero.skillState.spectre.daggers.length,1);
    replay(match,1);
    assert.equal(hero.skillState.spectre.daggers.length,0);
    assert.equal(paths(match).length,34);
    assert.equal(paths(match).at(-1).x,hero.x+2010*256);
    assert.equal(match.events.filter(event=>event.kind==="spectreDaggerHit").length,1);
    replay(match,245);
    assert.equal(paths(match).length,0);
    assert(!hasUnitAbility(match,hero,"B047"));
    assert(!hero.pathingDisabled);
    assert.equal(speedModifiers(hero,match.frame).move,0);
    assert.deepEqual(slowModifiers(enemy,match.frame).movement,[]);
  });
  check("dagger-only-admitted-live-hostiles",()=>{
    const {match,hero,ally,enemy,other}=fixture();
    learn(match,hero,0);
    enemy.hp=100;
    Object.assign(other,worldPoint(-875,832));
    other.nativeAbilities=["A04R"];
    const building=match.spawnSummoned(enemy,{...data.creeps.scourge.melee,id:"test",hp:2000,moveSpeed:0},[-865,832]);
    Object.assign(building,{structure:true,idleAggro:false});
    cast(match,hero,0,[-500,832]);
    replay(match,7);
    assert.equal(enemy.hp,100);
    for(const unit of [ally,other,building])assert.equal(unit.hp,unit.maxHp);
  });
  check("dagger-phase-through-real-blocked-map-cells",()=>{
    const {match,hero}=fixture();
    Object.assign(hero,worldPoint(-2528,-1632));
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    assert(match.nav.walkable(-2528,-1632)&&!match.nav.walkable(-2368,-1632)&&match.nav.walkable(-2176,-1632));
    learn(match,hero,0);
    cast(match,hero,0,[-2176,-1632]);
    send(match,hero,"move",{x:-2176,y:-1632});
    assert.equal(hero.route.length,1);
    replay(match,9);
    assert(hero.pathingDisabled&&hasUnitAbility(match,hero,"B047"));
    assert(!match.nav.walkable(hero.x/256,hero.y/256));
    replay(match,16);
    assert.equal(hero.x,-2176*256);
    assert.equal(hero.y,-1632*256);
  });
  check("dagger-retains-and-tracks-a-moving-target",()=>{
    const {match,hero,enemy}=fixture();
    Object.assign(enemy,worldPoint(-430,832));
    match.vision.update(match,true);
    learn(match,hero,0);
    cast(match,hero,0,enemy);
    assert(match.scriptUnitReferences.some(entry=>entry.unitId===enemy.id));
    const missile=[...match.units.values()].find(unit=>unit.key==="h003");
    send(match,enemy,"move",{x:-430,y:1152});
    replay(match,7);
    assert(missile.y>hero.y);
    replay(match,25);
    assert.equal(missile.hp,0);
    assert(!match.scriptUnitReferences.some(entry=>entry.unitId===enemy.id));
    assert.equal(match.events.filter(event=>event.kind==="spectreDaggerHit"&&event.target===enemy.id).length,1);
  });
  check("dagger-clamps-eastern-edge",()=>{
    const {match,hero}=fixture();
    Object.assign(hero,worldPoint(7472,832));
    match.vision.update(match,true);
    learn(match,hero,0);
    cast(match,hero,0,[8000,832]);
    const missile=[...match.units.values()].find(unit=>unit.key==="h003");
    replay(match,1);
    assert.equal(missile.x,7502*256);
    assert.equal(missile.hp,0);
    assert.equal(hero.skillState.spectre.daggers.length,0);
  });
  check("desolate-one-hp-and-locust-marker",()=>{
    for(const mode of ["low","excluded"]){
      const {match,hero,enemy,other}=fixture();
      learn(match,hero,1);
      other.x=enemy.x+200*256;
      if(mode==="low")other.hp=100;
      else other.nativeAbilities=["A04R"];
      hero.nextAttack=0;
      send(match,hero,"attack",{target:enemy.id});
      assert.equal(enemy.maxHp-enemy.hp,2000);
    }
  });
  check("dispersion-strict-rsi-and-doom",()=>{
    const {match,hero,enemy}=fixture();
    learn(match,hero,2);
    for(const amount of [200,300000]){
      const before=hero.hp;
      match.damage(enemy,hero,amount,"pure");
      assert.equal(before-hero.hp,amount);
      assert.equal(enemy.hp,enemy.maxHp);
    }
    hero.skillState.buffs=["BNdo"];
    match.damage(enemy,hero,10000,"pure");
    assert.equal(enemy.hp,enemy.maxHp);
    hero.skillState.buffs=[];
    match.damage(enemy,hero,201,"pure");
    assert.equal(enemy.maxHp-enemy.hp,20);
    hero.hp=500;
    match.damage(enemy,hero,550,"pure");
    assert.equal(hero.hp,5);
    match.damage(enemy,hero,10000,"pure");
    assert.equal(hero.hp,0);
    replay(match,5);
  });
  for(let rank=1;rank<=3;rank++){
    check("haunt-original-lifetime-"+rank,()=>{
      const {match,hero,enemy,other}=fixture();
      learn(match,hero,3,rank);
      learn(match,hero,1);
      Object.assign(other,worldPoint(3600,2400));
      match.vision.update(match,true);
      assert(!match.visibleTo(hero.team,other));
      const start=cast(match,hero,3);
      assert.equal(hero.maxMana-hero.mana,15000);
      assert.equal(hero.cooldowns[3],start+2400);
      const pair=images(match);
      assert.equal(pair.length,2);
      assert.equal([...match.units.values()].filter(unit=>unit.ability==="A0N9"&&unit.key==="e00E").length,2);
      assert(match.events.some(event=>event.kind==="skillSound"&&event.key==="spectreHaunt"&&event.global));
      assert.equal(heroVisuals(match).filter(row=>row.model===data.heroes.spectre.model).length,2);
      for(const [index,image] of pair.entries()){
        const target=[enemy,other][index];
        assert.equal(image.x,target.x);
        assert.equal(image.y,target.y);
        assert.equal(image.ownerActor,hero.actor);
        assert(!image.controllable&&image.pathingDisabled);
        assert.equal(match.stats(image).speed,400);
        assert.equal(image.skillState.nativeOpacityByte,50);
        assert.equal(image.expires,start+80+rank*20);
        assert(!match.command({actor:hero.actor,type:"unitMove",unit:image.id,x:-1200,y:300}));
      }
      const before=pair[0].hp;
      match.damage(enemy,pair[0],200,"pure");
      assert.equal(before-pair[0].hp,400);
      assert.equal(match.damage(enemy,pair[0],200,"magic"),300);
      replay(match,19);
      assert.equal(enemy.hp,enemy.maxHp);
      assert.equal(pair[0].skillState.nativeOpacityByte,50);
      replay(match,1);
      assert.equal(pair[0].skillState.nativeOpacityByte,255);
      assert.equal(pair[0].order.target,enemy.id);
      assert.equal(pair[1].order.target,other.id);
      assert.equal(match.events.filter(event=>event.kind==="spectreDesolate"&&pair.some(unit=>unit.id===event.source)).length,2);
      assert.equal(enemy.maxHp-enemy.hp,2000);
      const original=match.stats(hero);
      assert.equal(match.stats(pair[0]).min,Math.floor(original.min*4/10));
      replay(match,6);
      assert(enemy.maxHp-enemy.hp>2000);
      replay(match,start+80+rank*20-match.frame-1);
      assert.equal(images(match).length,2);
      replay(match,1);
      assert.equal(images(match).length,0);
      assert.equal(hero.skillState.spectre.images.length,0);
    });
  }
  check("reality-nearest-only-and-pair-death",()=>{
    const {match,hero,enemy,other}=fixture();
    learn(match,hero,3);
    Object.assign(other,worldPoint(3600,2400));
    cast(match,hero,3);
    replay(match,8);
    const [near,far]=images(match),before=hero.mana;
    send(match,hero,"groundCast",{arg:5,x:3711,y:2400});
    assert.equal(far.hp,0);
    assert(near.hp>0);
    assert.equal(hero.x,far.x);
    assert.equal(hero.y,far.y);
    assert.equal(hero.order.target,other.id);
    assert.equal(hero.mana,before);
    assert.equal(images(match).length,1);
    const camera=match.events.find(event=>event.kind==="cameraPan");
    assert(camera&&camera.x===3600&&camera.y===2400&&camera.minimumDistance===1400&&camera.audienceActor===hero.actor);
    match.damage(hero,enemy,enemy.hp,"pure");
    assert.equal(near.hp,0);
    assert.equal(images(match).length,0);
    replay(match,15);
  });
  check("haunt-immediate-follow-and-hidden-target",()=>{
    const {match,hero,enemy,other}=fixture();
    learn(match,hero,3);
    other.invisible=true;
    const start=cast(match,hero,3);
    const [visible,hidden]=images(match);
    const x=visible.x,hiddenX=hidden.x;
    send(match,enemy,"move",{x:-450,y:832});
    send(match,other,"move",{x:200,y:832});
    replay(match,6);
    assert(visible.x>x&&match.frame-start<10);
    assert.equal(hidden.x,hiddenX);
    replay(match,20);
    assert.equal(hidden.x,hiddenX);
    assert.equal(other.hp,other.maxHp);
    assert.notEqual(hidden.order?.type,"attack");
    other.invisible=false;
    match.vision.update(match,true);
    replay(match,5);
    assert.equal(hidden.order?.target,other.id);
  });
  check("computer-reality-uses-visible-pair",()=>{
    const {match,hero,enemy,other}=fixture();
    learn(match,hero,3);
    hero.points=0;
    Object.assign(enemy,worldPoint(-400,832));
    other.invisible=true;
    cast(match,hero,3);
    const op=computerOrder(match,hero.actor);
    assert.deepEqual(op,{type:"groundCast",actor:hero.actor,arg:5,x:-400,y:832});
    enemy.invisible=true;
    assert(!["cast","groundCast"].includes(computerOrder(match,hero.actor)?.type));
    enemy.invisible=false;
    send(match,hero,op.type,op);
    assert.equal(hero.order?.target,enemy.id);
    assert.equal(hero.x,enemy.x);
    replay(match,5);
  });
  check("computer-uses-visible-target",()=>{
    const {match,hero,enemy,other}=fixture();
    learn(match,hero,0);
    hero.points=0;
    const op=computerOrder(match,hero.actor);
    assert.equal(op?.type,"cast");
    assert.equal(op?.target,enemy.id);
    assert.equal(op?.actor,hero.actor);
    enemy.invisible=other.invisible=true;
    assert(!["cast","groundCast"].includes(computerOrder(match,hero.actor)?.type));
  });
  check("haunt-and-five-realities-from-seat-nine",()=>{
    const keys=["sven","sniper","lina","lion","axe","dazzle","bloodseeker","viper","legionCommander","spectre"];
    const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,0,0,0,1,1,1,1,1]});
    for(const [actor,key] of keys.entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
    assert.equal(match.phase,"playing");
    for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
    const hero=match.hero(9);
    for(const unit of match.players){
      Object.assign(unit,worldPoint(-2400+unit.actor*450,832),{level:16,points:20,idleAggro:false,order:{type:"hold"},nextAttack:1000000,gold:0});
      match.updateVitals(unit);
      unit.hp=unit.maxHp=2000000;
      unit.mana=unit.maxMana=1000000;
    }
    match.unitBodies.invalidate();
    match.vision.update(match,true);
    learn(match,hero,3);
    cast(match,hero,3);
    const all=images(match),proxies=[...match.units.values()].filter(value=>value.ability==="A0N9");
    assert.equal(all.length,5);
    assert.equal(proxies.length,5);
    assert([...all,...proxies].every(unit=>unit.ownerActor===9&&unit.ownerHeroId===hero.id&&unit.playerColor===hero.playerColor));
    replay(match,5);
    let remaining=5;
    for(const actor of [1,4,2,0,3]){
      const target=match.hero(actor);
      send(match,hero,"groundCast",{arg:5,x:Math.round(target.x/256),y:Math.round(target.y/256)});
      assert.equal(images(match).length,--remaining);
      assert.deepEqual([hero.x,hero.y,hero.order.target],[target.x,target.y,target.id]);
      assert.equal(match.events.filter(value=>value.kind==="cameraPan"&&value.audienceActor===9).length,5-remaining);
      replay(match,1);
    }
    send(match,hero,"groundCast",{arg:5,x:0,y:0});
    assert(match.events.some(value=>value.kind==="interfaceError"&&value.audienceActor===9));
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

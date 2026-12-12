import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {bloodseekerKit} from "../shared/hero-kits/bloodseeker.mjs";
import {DotaMatch, ruleVersion} from "../shared/match.mjs";
import {heroes, worldPoint} from "../shared/combat-rules.mjs";
import {encodeOperation, decodeOperation} from "../shared/movement.mjs";
import {hasUnitAbility} from "../shared/spell-protection.mjs";
import {heroKit,heroVisuals} from "../shared/hero-kits/registry.mjs";
import {applySilence,isSilenced} from "../shared/silence.mjs";

const base = new URL("../../../.local/dota/", import.meta.url);
const out = new URL("validation/bloodseeker/", base);
await mkdir(out,{recursive:true});
const registry = await readFile(new URL("../shared/hero-kits/registry.mjs",import.meta.url),"utf8");
const registered = /\bbloodseeker\s*:\s*bloodseekerKit\b/.test(registry);
const input = process.argv[2] ? pathToFileURL(process.argv[2]) : new URL("assets/combat.json",base);
const manifest = JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const combat = await readFile(input);
const grid = new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const data = JSON.parse(combat);
const sha = raw => createHash("sha256").update(raw).digest("hex");
const formal = registered && input.href === new URL("assets/combat.json",base).href;
const report = {passed:false,registered,formal,ruleVersion,nativeRuntimeObserved:false,combatSha256:sha(combat),gridSha256:sha(grid),cases:[],replayedFrames:0,maxOperationBytes:0};

function send(match,hero,type,fields={}){
  const actor = typeof hero==="number" ? hero : hero.actor;
  const bytes = encodeOperation({actor,type,...fields,sequence:match.sequences[actor]+1,frame:match.frame+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)));
  match.advance();
}

function fixture(enemy="sniper"){
  const match = new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1,1]});
  for(const [actor,key] of ["sven","bloodseeker",enemy,"dazzle"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
  assert.equal(match.phase,"playing");
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const [actor,unit] of match.players.entries()){
    Object.assign(unit,worldPoint(-1160+actor*200,832),{level:16,points:16,idleAggro:false,order:{type:"hold"}});
    match.updateVitals(unit);
    unit.hp=unit.maxHp=2000000;
    unit.mana=unit.maxMana=1000000;
  }
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  const [ally,hero,target,dazzle]=match.players;
  return {match,ally,hero,target,dazzle};
}

function learn(match,hero,slot){
  const before=hero.skills[slot];
  send(match,hero,"learn",{arg:slot});
  assert.equal(hero.skills[slot],before+1);
}

function cast(match,hero,slot,target){
  const previous=match.eventId;
  if(slot===1&&hero.key==="bloodseeker")send(match,hero,"groundCast",{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)});
  else send(match,hero,"cast",{arg:slot,target:target.id});
  for(let i=0;i<50;i++){
    const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);
    if(event){
      match.clearOrder(hero);
      hero.idleAggro=false;
      return event.frame;
    }
    match.advance();
  }
  assert.fail("Missing cast of slot "+slot+" by "+hero.key);
}

function replay(match,count,check){
  const peer=new DotaMatch(grid,data,match.mode);
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let i=0;i<count;i++){
    const previous=match.eventId;
    match.advance();
    peer.advance();
    assert.equal(peer.checksum(),match.checksum());
    assert.deepEqual(peer.events.filter(value=>value.n>previous),match.events.filter(value=>value.n>previous));
    check?.(match);
    report.replayedFrames++;
  }
}

function carrier(match,owner,slot){
  const event=match.events.findLast(value=>value.kind==="bloodseekerProxy"&&value.skill===slot);
  assert(event,"proxy creation must be visible in the operation replay");
  const unit=match.units.get(event.proxy);
  assert(unit,"e00E must use the shared unit lifecycle");
  assert.equal(unit.key,"e00E");
  assert.equal(unit.team,owner.team);
  assert.equal(unit.ownerActor,owner.actor);
  assert.equal(unit.ownerHeroId,owner.id);
  assert(unit.hidden&&unit.invulnerable&&unit.pathingDisabled);
  assert(!unit.idleAggro&&!unit.controllable);
  assert(hasUnitAbility(match,unit,"A04R"));
  assert.equal(unit.expires,event.frame+400);
  return unit;
}

const cases=[
  ["thirst-fog-viewer",()=>{
    const {match,hero,target}=fixture();
    Object.assign(target,worldPoint(3808,1376));
    match.vision.update(match,true);
    assert(!match.visibleTo(hero.team,target));
    learn(match,hero,2);
    target.hp=400000;
    replay(match,6);
    const visible=()=>{
      assert.equal(match.vision.stateAt(hero.team,target.x,target.y),2,"tracked enemy cell remains fogged");
      assert(match.visibleTo(hero.team,target));
    };
    visible();
    replay(match,7,visible);
    const old={x:target.x,y:target.y};
    target.x+=512*256;
    replay(match,1);
    visible();
    assert.notEqual(match.vision.stateAt(hero.team,old.x,old.y),2);
    target.hp=700000;
    replay(match,6);
    assert(!match.visibleTo(hero.team,target));
    assert.notEqual(match.vision.stateAt(hero.team,target.x,target.y),2);
    assert(!match.reveals.some(value=>value.ability==="A0I8"));
    replay(match,5);
    assert.notEqual(match.vision.updated,-1,"an idle Thirst pulse must not dirty all visibility");
  }],
  ["thirst-invisible-riki",()=>{
    const {match,hero,target}=fixture("riki");
    Object.assign(target,worldPoint(3808,1376));
    match.vision.update(match,true);
    learn(match,target,1);
    learn(match,hero,2);
    replay(match,164);
    assert(match.isInvisible(target));
    assert(!match.visibleTo(hero.team,target));
    target.hp=target.maxHp*15/100;
    replay(match,2);
    assert(hasUnitAbility(match,target,"Bdet"));
    assert(match.detectedTo(hero.team,target));
    assert(match.visibleTo(hero.team,target));
    carrier(match,hero,2);
    target.skillState.trueSightReveals.push({source:99000,team:1,ability:"independent",until:match.frame+40});
    target.skillState.buffs=target.skillState.buffs.filter(value=>value!=="Bdet");
    target.skillState.buffs.push("B00T");
    replay(match,1);
    assert(!match.detectedTo(hero.team,target),"dispelled Bdet still exposes Riki");
    assert(!match.visibleTo(hero.team,target));
    target.skillState.buffs=target.skillState.buffs.filter(value=>value!=="B00T");
    target.hp=200000;
    replay(match,5);
    assert(match.visibleTo(hero.team,target));
    target.hp=target.maxHp*15/100+1;
    replay(match,6);
    assert(!match.detectedTo(hero.team,target));
    assert(!match.visibleTo(hero.team,target));
    assert(target.skillState.trueSightReveals.some(entry=>entry.source===99000));
  }],
  ["bloodrage-sustained-hand-model",()=>{
    const {match,hero,ally}=fixture();
    learn(match,hero,0);
    const began=cast(match,hero,0,ally);
    const hands=()=>heroVisuals(match).filter(value=>value.source===hero.id&&value.target===ally.id&&value.skill===0);
    const birth=hands();
    assert.deepEqual(birth.map(item=>item.attachment),["hand,right","hand,left"]);
    assert(birth.every(item=>item.sequence==="birth"&&!item.loop&&item.begin===began));
    replay(match,6);
    assert.deepEqual(hands(),birth);
    replay(match,1);
    const stand=hands();
    assert.equal(stand.length,2);
    assert(stand.every((item,index)=>item.sequence==="stand - 2"&&item.loop&&item.begin===began+7&&item.key!==birth[index].key));
    replay(match,173);
    const death=hands();
    assert.equal(death.length,2);
    assert(death.every((item,index)=>item.sequence==="death"&&!item.loop&&item.begin===began+180&&item.key!==stand[index].key));
    replay(match,4);
    assert.equal(hands().length,0);
  }],
  ["thirst-overhead-aura-loop",()=>{
    const {match,hero,target}=fixture();
    learn(match,hero,2);
    target.hp=target.maxHp/4;
    replay(match,5);
    const aura=()=>heroVisuals(match).find(value=>value.source===hero.id&&value.skill===2);
    const birth=aura();
    assert.equal(birth.sequence,"birth");
    replay(match,7);
    const stand=aura();
    assert.equal(stand.sequence,"stand - 2");
    assert.equal(stand.attachment,"overhead");
    assert(stand.loop&&stand.key!==birth.key);
    target.hp=target.maxHp;
    replay(match,3);
    assert.equal(aura().sequence,"death");
    replay(match,4);
    assert(!aura());
  }],
  ["blood-rite-dispel-overlapping-silence",()=>{
    const {match,hero,target,ally}=fixture();
    learn(match,hero,1);
    cast(match,hero,1,target);
    replay(match,60);
    const visual=()=>heroVisuals(match).find(value=>value.source===hero.id&&value.target===target.id&&value.attachment==="overhead");
    const birth=visual();
    assert.equal(birth.sequence,"birth");
    replay(match,7);
    assert.equal(visual().sequence,"stand");
    assert.notEqual(birth.key,visual().key);
    assert(applySilence(match,target,3000,"B777",{source:ally.id,ability:"A777"}));
    target.skillState.buffs=target.skillState.buffs.filter(value=>value!=="B08O");
    replay(match,1);
    assert(isSilenced(match,target));
    assert.equal(visual().sequence,"death");
    replay(match,7);
    assert(!visual());
    assert(isSilenced(match,target));
  }],
  ["bloodrage-owner-and-heal",()=>{
    const {match,hero,target,ally}=fixture();
    learn(match,hero,0);
    cast(match,hero,0,ally);
    const proxy=carrier(match,ally,0);
    assert(!hero.skillState.bloodseeker.rages[0].watched.includes(proxy.id));
    ally.hp=100000;
    target.hp=5000;
    match.damage(ally,target,4500,"pure");
    assert.equal(target.hp,0);
    assert.equal(ally.hp,600000);
    assert.equal(ally.kills,1);
    assert.equal(hero.kills,0);
    assert.equal(match.events.filter(event=>event.kind==="death"&&event.target===target.id).length,1);
    replay(match,proxy.expires-match.frame);
    assert(!match.units.get(proxy.id)?.hp);
  }],
  ["blood-rite-origin-and-proxy",()=>{
    const {match,hero,target}=fixture();
    learn(match,hero,1);
    cast(match,hero,1,target);
    replay(match,60);
    const proxy=carrier(match,hero,1);
    const sounds=match.events.filter(event=>event.kind==="skillSound"&&event.source===hero.id&&event.skill===1);
    assert.deepEqual(sounds.map(event=>[event.key,event.z,event.volume]),[["bloodseekerRiteCast",0,127],["bloodseekerRiteImpact",0,127]]);
    assert(hasUnitAbility(match,proxy,"A30A"));
    assert.equal(proxy.x,target.x);
    assert.equal(proxy.y,target.y);
    assert(hasUnitAbility(match,target,"B08O"));
    assert.equal(match.events.filter(value=>value.kind==="bloodRiteResolve").length,1);
  }],
  ["rupture-shallow-grave-execution",()=>{
    const {match,hero,target,dazzle}=fixture();
    learn(match,dazzle,1);
    learn(match,hero,3);
    cast(match,dazzle,1,target);
    const until=dazzle.skillState.dazzle.graves[0].until;
    cast(match,hero,3,target);
    target.hp=300;
    target.x+=200*256;
    replay(match,5);
    assert.equal(target.hp,200);
    assert.equal(target.deaths,0);
    replay(match,until+1-match.frame);
    assert.equal(target.skillState.nativeIntegers[2485],2);
    target.hp=300;
    target.x+=200*256;
    replay(match,5);
    const proxy=carrier(match,hero,3);
    assert.equal(target.hp,0);
    assert.equal(target.deaths,1);
    assert.equal(hero.kills,1);
    assert(!hasUnitAbility(match,target,"A0IH"));
    const deaths=match.events.filter(event=>event.kind==="death"&&event.target===target.id);
    assert.equal(deaths.length,1);
    assert.equal(deaths[0].source,proxy.id);
    assert.equal(deaths[0].creditHero,hero.id);
    assert.equal(hero.skillState.bloodseeker.ruptures.length,0);
  }],
];

try{
  assert.equal(heroKit("bloodseeker"),bloodseekerKit);
  assert(heroes.includes("bloodseeker")&&data.heroes.bloodseeker?.id==="Hvsh");
  for(const [name,operation] of cases){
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
  await writeFile(new URL(formal?"integration.json":"integration-isolated.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));

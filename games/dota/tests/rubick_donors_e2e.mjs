import assert from "node:assert/strict";
import {writeFile}from "node:fs/promises";

export async function auditRubickDonors(input){
  const {spellSource}=await import("../shared/ability-commands.mjs");
  const {heroes,heroKit,heroVisuals,abilityCommand,spellTarget,abilityAvailable,abilityRank,report,data,out,isolated,fixture,freeze,send,learn,steal,learned,replay}=input;
  const selected=process.argv.find(value=>value.startsWith("--donors="))?.slice("--donors=".length).split(",");
  const maximum=process.argv.includes("--audit-max");
  const equipped=process.argv.find(value=>value.startsWith("--audit-scepter="))?.slice("--audit-scepter=".length)??"none";
  const frames=Number(process.argv.find(value=>value.startsWith("--audit-frames="))?.slice("--audit-frames=".length)??10);
  assert(["none","rubick","donor","both"].includes(equipped));
  assert(Number.isInteger(frames)&&frames>0&&frames<=600);
  const cases=[],summary={passed:false,isolated,registered:report.registered,combatSha256:report.combatSha256,heroCount:report.heroCount,ruleVersion:report.ruleVersion,selected,
    sourceEvent:"One simulated spell-effect notification following a real level-up",scope:"Base skills. Dispatch, state isolation and checkpoint recovery only.",maximum,equipped,frames,cases};
  const spell=data.abilities[data.heroes.rubick.abilities[3]];
  const definition=JSON.stringify(data.heroes.rubick);
  function run(test){
    const {key,slot,id}=test,kit=heroKit(key);
    if((kit.target(slot)??data.abilities[id].target)==="passive")return "passive";
    const picks=["sniper","lina","sven"].filter(value=>value!==key);
    const {match,hero,ally,enemy,other}=fixture([picks[0],"rubick",key,picks[1]]);
    test.stage="learn";
    learn(match,hero,3);
    if(maximum)enemy.level=25;
    const learnedRank=maximum?data.abilities[id].levels.length:1;
    learn(match,enemy,slot,learnedRank);
    test.learnedRank=learnedRank;
    for(const [role,unit] of [["rubick",hero],["donor",enemy]]){
      if(equipped!==role&&equipped!=="both")continue;
      unit.inventory[0]={id:"I0Q3",charges:0,acquiredAtMs:0};
      match.syncInventory(unit);
    }
    if(!abilityAvailable(match,enemy,slot))return "hidden-base-command";
    test.stage="source-notification";
    const resolved=spellSource(match,enemy,slot);
    test.nativeId=resolved.ability.id;
    test.nativeRank=resolved.nativeRank;
    match.notifySpellEffect(enemy,{kind:"hero",slot,ability:test.nativeId,nativeRank:test.nativeRank,target:ally.id});
    if(spell.excluded.includes(test.nativeId)){
      assert(!enemy.skillState?.rubickTrace);
      return "excluded";
    }
    assert.equal(enemy.skillState?.rubickTrace?.baseId,id);
    assert.equal(enemy.skillState.nativeIntegers[712],test.nativeRank);
    if(!kit.onCast)return "no-cast-hook";
    test.stage="steal";
    steal(match,hero,enemy);
    assert.equal(learned(hero).baseId,id);
    assert.equal(abilityRank(match,hero,6),Math.min(test.nativeRank,data.abilities[id].levels.length));
    assert(abilityAvailable(match,hero,6));
    const used=abilityCommand(match,hero,6);
    test.received=used.abilityId;
    test.target=spellTarget(match,hero,6);
    const ownCooldowns=hero.cooldowns.slice(0,6);
    test.stage="aim";
    let aim;
    const point={x:-860,y:832};
    if(id==="AEfn"){
      const tree=match.destructibles.queryNativeCircle(hero,650*256,{targetMask:64,alive:true})[0];
      assert(tree);
      point.x=Math.round(tree.x/256);
      point.y=Math.round(tree.y/256);
    }
    if(["unit","unit-or-point"].includes(test.target)){
      aim=[enemy,ally,hero,other].find(unit=>match.canCast(hero,6,unit));
      if(id==="A0R0"){
        aim=match.structures.find(unit=>unit.team===hero.team&&unit.role==="ancient");
        aim.hp=aim.maxHp;
        match.vision.update(match,true);
        assert(match.canCast(hero,6,aim));
      }
      if(!aim&&test.target==="unit"){
        const friendly=match.spawnSummoned(hero,data.creeps.sentinel.melee,[-1070,825]);
        const hostile=match.spawnSummoned(enemy,data.creeps.scourge.melee,[-835,825]);
        freeze(match,friendly);
        freeze(match,hostile);
        match.vision.update(match,true);
        aim=[friendly,hostile].find(unit=>match.canCast(hero,6,unit));
      }
    }
    if(!aim&&(test.target==="unit"||!match.canCast(hero,6)))return "no-valid-aim";
    test.aim=aim?.kind??test.target;
    test.stage="cast";
    const before=match.eventId,mana=hero.mana;
    if(!aim&&["point","unit-or-point"].includes(test.target))send(match,hero,"groundCast",{arg:6,...point});
    else send(match,hero,"cast",{arg:6,target:aim?.id??0});
    const borrowed=()=>match.events.find(event=>event.n>before&&event.kind==="rubickBorrowedCast"&&event.source===hero.id&&event.skill===6);
    for(let step=0;step<105&&!borrowed();step++)match.advance();
    if(!borrowed())return "cast-not-observed";
    test.manaSpent=mana-hero.mana;
    test.frame=match.frame;
    test.stage="validate";
    assert.equal(borrowed().ability,learned(hero)?.id??test.received);
    assert.equal(hero.key,"rubick");
    assert.equal(enemy.key,key);
    assert.deepEqual(hero.skills,[0,0,0,1]);
    assert.deepEqual(hero.cooldowns.slice(0,6),ownCooldowns);
    assert.equal(JSON.stringify(data.heroes.rubick),definition);
    structuredClone(match.checkpoint());
    test.stage="replay";
    replay(match,frames);
    test.stage="visuals";
    test.visuals=heroVisuals(match).filter(row=>row.source===hero.id).length;
    test.events=[...new Set(match.events.filter(value=>value.n>before&&value.source===hero.id).map(row=>row.kind))];
    test.state=Object.keys(hero.skillState).filter(value=>value===key);
    delete test.stage;
    return "dispatched";
  }
  try{
    assert.equal(heroKit("rubick").target(6),null);
    for(const key of heroes){
      if(key==="rubick"||!data.heroes[key]||selected&&!selected.includes(key))continue;
      for(const [slot,id] of data.heroes[key].abilities.entries()){
        const test={key,slot,id};
        cases.push(test);
        try{test.status=run(test);}
        catch(error){test.status="error";test.error=error.stack;}
      }
    }
    assert(cases.length);
    summary.totals=Object.fromEntries(Object.entries(Object.groupBy(cases,item=>item.status)).map(([key,rows])=>[key,rows.length]));
    summary.replayedFrames=report.replayedFrames;
    summary.maxOperationBytes=report.maxOperationBytes;
    console.log(JSON.stringify({totals:summary.totals,frames:summary.replayedFrames,bytes:summary.maxOperationBytes}));
    assert(summary.maxOperationBytes<=20);
    const errors=cases.filter(test=>test.status==="error");
    assert.equal(errors.length,0,JSON.stringify(errors.map(test=>[test.key,test.id,test.stage,test.error.split("\n")[0]])));
    assert(summary.totals.dispatched>0);
    summary.passed=true;
  }finally{
    const name="donors"+(selected?"-sample":"")+(isolated?"-isolated":"")+(maximum?"-max":"")+(equipped==="none"?"":"-scepter-"+equipped)+(frames===10?"":"-"+frames)+".json";
    await writeFile(new URL(name,out),JSON.stringify(summary,null,2)+"\n");
  }
}

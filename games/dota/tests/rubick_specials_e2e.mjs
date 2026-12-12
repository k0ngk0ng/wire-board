import assert from "node:assert/strict";
import {writeFile}from "node:fs/promises";

export async function auditRubickSpecials(input){
  const {abilityCommand,spellCommands,spellTarget,abilityAvailable,report,data,out,isolated,fixture,cast,playUntil,send,learn,steal,learned,replay}=input;
  const results={passed:false,isolated,registered:report.registered,combatSha256:report.combatSha256,heroCount:report.heroCount,ruleVersion:report.ruleVersion,cases:[]};
  function check(name,execute){
    const sample={name,passed:false};
    results.cases.push(sample);
    try{execute(sample);sample.passed=true;}
    catch(error){sample.error=error.stack;}
  }
  function equip(match,unit){
    unit.inventory[0]=match.itemRules.newEntry("I0Q3",0);
    match.syncInventory(unit);
  }
  function supernova(sample,donorUpgraded,rubickUpgraded,reverse=false){
    const group=fixture(reverse?["sniper","phoenix","rubick","lina"]:["sniper","rubick","phoenix","lina"]);
    const {match}=group,hero=reverse?group.enemy:group.hero,enemy=reverse?group.hero:group.enemy,ally=reverse?group.other:group.ally;
    learn(match,hero,3);
    learn(match,enemy,3);
    if(donorUpgraded)equip(match,enemy);
    if(rubickUpgraded)equip(match,hero);
    const slot=donorUpgraded?9:3,expected=donorUpgraded?"A2YR":"A1RK";
    assert(!data.abilities.A27H.pairs.some(row=>row.includes(expected)));
    const begin=cast(match,enemy,slot,donorUpgraded?enemy:undefined);
    assert(enemy.hidden&&enemy.invulnerable);
    assert.equal(enemy.skillState.rubickTrace.id,expected);
    replay(match,120);
    assert(!enemy.hidden&&!enemy.invulnerable);
    playUntil(match,()=>match.canCast(hero,3,enemy));
    steal(match,hero,enemy);
    const captured=learned(hero);
    sample.donor={begin,slot,expected,id:captured.id,command:captured.slot,available:abilityAvailable(match,hero,6),target:spellTarget(match,hero,6)};
    assert.equal(captured.id,expected);
    assert.equal(abilityCommand(match,hero,6).abilityId,expected);
    assert.equal(spellTarget(match,hero,6),donorUpgraded?"unit":"none");
    assert(abilityAvailable(match,hero,6));
    const at=cast(match,hero,6,donorUpgraded?ally:undefined);
    assert(hero.hidden&&hero.invulnerable);
    assert.equal(Boolean(ally.hidden),donorUpgraded);
    const egg=match.units.get(hero.skillState.phoenix.egg.unit);
    assert.equal(egg.key,"h0CV");
    assert.equal(egg.ownerHeroId,hero.id);
    sample.egg={at,id:egg.id,key:egg.key,owner:egg.ownerHeroId,initialHp:egg.hp};
    return {match,hero,enemy,ally,egg,at};
  }
  for(const donorUpgraded of [false,true])for(const rubickUpgraded of [false,true]){
    check("supernova-donor-"+Number(donorUpgraded)+"-rubick-"+Number(rubickUpgraded),sample=>{
      const {match,hero,enemy,ally,egg,at}=supernova(sample,donorUpgraded,rubickUpgraded);
      const hp=enemy.hp;
      replay(match,20);
      assert(enemy.hp<hp);
      replay(match,100);
      assert(!hero.hidden&&!hero.invulnerable&&hero.hp===hero.maxHp);
      assert(!ally.hidden&&!ally.invulnerable);
      assert.equal(hero.cooldowns[6],at+2200);
      assert(match.events.some(row=>row.kind==="supernovaRebirth"&&row.source===hero.id&&row.target===egg.id));
      assert(!hero.skillState.phoenix.egg);
    });
  }
  for(const reverse of [false,true])check("supernova-destroyed-by-hostile-hero-"+Number(reverse),sample=>{
    const {match,hero,enemy,ally,egg}=supernova(sample,reverse,reverse,reverse);
    const amount=match.damage(enemy,egg,1000000,"magic");
    sample.magicDamage=amount;
    sample.hpAfterMagic=egg.hp;
    const outcomes=[];
    for(let i=0;i<5&&egg.hp>0;i++)outcomes.push(match.damage(enemy,egg,100000,"physical",{origin:"weapon",attack:true,attackType:"hero",damageType:"DAMAGE_TYPE_NORMAL",ranged:true}));
    sample.physicalHits=outcomes;
    replay(match,130);
    sample.after={hidden:hero.hidden,hp:hero.hp,egg:hero.skillState.phoenix.egg?.unit??null};
    assert.equal(amount,0);
    assert.deepEqual(outcomes,[100,100,100,100,100]);
    assert(!hero.hidden&&!hero.invulnerable&&hero.hp===0);
    assert(!hero.skillState.phoenix.egg);
    assert.equal(hero.deaths,1);
    assert.equal(match.events.filter(row=>row.kind==="supernovaBroken"&&row.source===hero.id).length,1);
    assert.equal(match.events.filter(row=>row.kind==="death"&&row.target===hero.id).length,1);
    assert(!learned(hero)&&!abilityAvailable(match,hero,6));
    assert.equal(ally.deaths,Number(reverse));
    assert(!ally.hidden&&!ally.invulnerable);
    const deadline=hero.respawn;
    assert(deadline>match.frame);
    while(match.frame<deadline-2)match.advance();
    replay(match,24);
    assert(hero.hp>0&&!hero.hidden&&!hero.invulnerable);
    assert(match.events.some(row=>row.kind==="respawn"&&row.source===hero.id));
    assert(!hero.skillState.phoenix.egg);
    assert(match.canCast(hero,3,enemy)||hero.cooldowns[3]<=match.frame);
    sample.respawn={deadline,hp:hero.hp,frame:match.frame};
  });
  function sunRay(sample){
    const {match,hero,enemy,other}=fixture(["sniper","rubick","phoenix","lina"]);
    learn(match,hero,3);
    learn(match,enemy,2);
    cast(match,enemy,2,[-300,832]);
    steal(match,hero,enemy);
    assert.equal(learned(hero).id,"A1YY");
    cast(match,hero,6,[-700,832]);
    assert(hero.skillState.phoenix.ray);
    sample.enabled=spellCommands(match,hero).filter(row=>abilityAvailable(match,hero,row.command)).map(row=>[row.command,row.abilityId]);
    return {match,hero,enemy,other};
  }
  check("sun-ray-movement-and-release",sample=>{
    const {match,hero}=sunRay(sample);
    const release=sample.enabled.find(entry=>entry[1]==="A1Z3");
    const moving=sample.enabled.find(entry=>entry[1]==="A205");
    assert(release&&moving);
    send(match,hero,"abilityOrder",{arg:moving[0]});
    assert(hero.skillState.phoenix.ray.moving);
    const start=hero.x;
    replay(match,8);
    assert(hero.x>start);
    send(match,hero,"move",{x:Math.round(hero.x/256),y:1200});
    assert.equal(hero.skillState.phoenix.ray.desired,90000);
    cast(match,hero,release[0]);
    assert(!hero.skillState.phoenix.ray);
    assert(!hero.pathingDisabled);
    assert(!abilityAvailable(match,hero,moving[0]));
  });
  check("sun-ray-interrupted-by-subsequent-steal",sample=>{
    const {match,hero,other}=sunRay(sample);
    learn(match,other,1);
    cast(match,other,1,[-125,1100]);
    hero.cooldowns[3]=0;
    cast(match,hero,3,other);
    assert(!hero.skillState.phoenix.ray);
    assert(!hero.pathingDisabled);
    playUntil(match,()=>learned(hero));
    assert.equal(learned(hero).id,"A027");
    replay(match,8);
  });
  results.replayedFrames=report.replayedFrames;
  results.maxOperationBytes=report.maxOperationBytes;
  results.passed=results.maxOperationBytes<=20&&results.cases.every(row=>row.passed);
  await writeFile(new URL(isolated?"specials-isolated.json":"specials.json",out),JSON.stringify(results,null,2)+"\n");
  const failures=results.cases.filter(item=>!item.passed).map(item=>[item.name,item.error.split("\n")[0]]);
  console.log(JSON.stringify({passed:results.passed,groups:results.cases.length,frames:results.replayedFrames,bytes:results.maxOperationBytes,failures}));
  assert(results.passed);
}

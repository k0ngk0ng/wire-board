import {armorDamage,spawn,worldPoint}from "./combat-rules.mjs";
import {attackTargetId}from "./creep-aggro.mjs";
import {distance,fixed}from "./navigation.mjs";
import {isLocustUnit}from "./spell-protection.mjs";
import {isAttackDisabled}from "./status.mjs";

function near(a,b,range){
 return Math.abs(a.x-b.x)<=range*fixed&&Math.abs(a.y-b.y)<=range*fixed&&
  (a.x-b.x)**2+(a.y-b.y)**2<=(range*fixed)**2;
}

function threatenedPath(unit,goal,stop,tower,range){
 const length=distance(unit,goal);
 if(length<=stop)return near(unit,tower,range);
 const dx=goal.x-unit.x,dy=goal.y-unit.y;
 const travel=Math.min(length-stop,Math.max(0,Math.round(((tower.x-unit.x)*dx+(tower.y-unit.y)*dy)/(length*fixed*fixed))));
 return near(tower,{x:unit.x+Math.round(dx*travel/length),y:unit.y+Math.round(dy*travel/length)},range);
}

function pushCovered(match,hero,tower){
 if(tower.role!=="tower"||!match.wave||tower.invulnerable||!match.visibleTo(hero.team,tower))return false;
 const front=match.units.get(attackTargetId(tower));
 if(!front||front.team!==hero.team||front===hero||front.hp<=0||front.hidden)return false;
 const weapon=match.blueprint(tower);
 if(!near(front,tower,weapon.range+front.radius)||front.hp<=weapon.attackMax*100)return false;
 let support=0;
 for(const u of match.units.values()){
  if(u===hero||u.team!==hero.team||u.hp<=0||u.hidden||u.invulnerable||!["creep","hero","summoned"].includes(u.kind))continue;
  if(!near(u,tower,weapon.range+u.radius)||isLocustUnit(match,u))continue;
  support++;
 }
 const needed=hero.hp<(400+30*hero.level)*100?3:hero.level<10&&tower.hp*10>3*tower.maxHp?2:1;
 return support>=needed;
}

function defenses(match,hero){
 const result=[];
 for(const tower of match.structures){
  if(tower.team===hero.team||tower.hp<=0||tower.role!=="tower"&&tower.role!=="fountain"||!near(tower,hero,2450))continue;
  const range=match.blueprint(tower).range+hero.radius;
  const covered=pushCovered(match,hero,tower);
  result.push({tower,range,covered});
 }
 return result;
}

function strength(match,unit,stats,own=false){
 const hp=Math.min(unit.hp,stats.hp);
 const effective=Math.floor(hp*10000/Math.max(1,armorDamage(10000,stats.armor100)));
 const dps=Math.max(1,Math.floor(10*(stats.min+stats.max)/stats.interval));
 const power=Math.round(Math.sqrt(effective*dps));
 if(unit.stunUntil>match.frame+20)return Math.floor(power/2);
 if(isAttackDisabled(match,unit)){
  const spells=own?unit.skills?.some((rank,slot)=>rank>0&&match.canCast(unit,slot)):unit.mana>0;
  if(!spells)return Math.floor(power/2);
 }
 return power;
}

function canFinish(hero,target){
 return target.hp*100<target.maxHp*40&&target.hp<(300+target.level*30)*100&&hero.hp>target.hp-1000*hero.level;
}

function losingFight(match,hero,stats,enemies){
 const opponents=enemies.filter(u=>u.kind==="hero"&&match.canAttack(u,hero)&&!u.illusion&&!u.isIllusion);
 if(!opponents.length)return false;
 const own=strength(match,hero,stats,true);
 let friendly=own,hostile=0,focus=0;
 for(const u of opponents){
  const threat=match.stats(u);
  const attacking=attackTargetId(u)===hero.id;
  if(attacking)focus++;
  const power=strength(match,u,threat);
  hostile+=attacking||near(hero,u,Math.max(650,threat.range+200))?power:Math.floor(power*3/4);
 }
 for(const ally of match.players){
  if(!ally||ally===hero||ally.team!==hero.team||ally.hp<=0||ally.hidden||!near(hero,ally,950))continue;
  if(!opponents.some(enemy=>near(ally,enemy,950)))continue;
  friendly+=Math.floor(strength(match,ally,match.stats(ally))*4/5);
 }
 for(const u of match.structures){
  if(u.team!==hero.team||u.hp<=0||!["tower","fountain"].includes(u.role))continue;
  if(opponents.some(enemy=>near(u,enemy,match.blueprint(u).range)))friendly+=own;
 }
 let pressure=0;
 for(const u of enemies){
  if(u.kind!=="creep"&&u.kind!=="summoned")continue;
  if(attackTargetId(u)===hero.id&&near(hero,u,650))pressure++;
 }
 hostile+=Math.floor(own*Math.min(pressure,5)/6);
 if(opponents.some(u=>canFinish(hero,u)&&u.hp<=stats.min*100&&near(hero,u,stats.range+u.radius+320))&&focus<2)return false;
 return hostile*100>friendly*(focus?126:152);
}

export function battlePlan(match,hero,waiting){
 const stats=match.stats(hero);
 const towers=defenses(match,hero);
 const unsafe=towers.filter(t=>!t.covered);
 const retreat=unsafe.some(({tower,range})=>near(hero,tower,range+135));
 const enemies=match.enemies(hero,1250).filter(u=>u.team>=0&&!u.hidden&&(!waiting||u.kind!=="structure")&&
  !isLocustUnit(match,u)&&!match.protected(u)&&match.visibleTo(hero.team,u));
 const healing=hero.itemRegeneration?.nativeBuff==="B02Z"&&hero.itemRegeneration.until>match.frame;
 const low=hero.hp<(300+hero.level*25)*100&&(hero.hp*100<hero.maxHp*35||hero.mana*100<hero.maxMana*8);
 const recover=hero.hp*5<hero.maxHp||low&&enemies.length>0;
 if(recover||retreat||healing&&enemies.length&&hero.hp*5<hero.maxHp*4)return {withdraw:true,recover};
 function canEngage(target){
  for(const {tower,range,covered}of towers){
   if(covered&&target.kind!=="hero")continue;
   if(target.kind==="hero"&&near(tower,target,range+80))return false;
   if(threatenedPath(hero,target,Math.max(0,stats.range+(target.radius??0)-18),tower,range+75))return false;
  }
  return true;
 }
 const targets=enemies.filter(canEngage);
 if(losingFight(match,hero,stats,targets))return {withdraw:true,recover:false};
 if(hero.order?.type==="move"&&targets.some(u=>u.kind==="hero"&&near(hero,u,785)&&!canFinish(hero,u))){
  const home=worldPoint(...spawn[hero.team]);
  if(distance(home,worldPoint(hero.order.x,hero.order.y))+350<distance(hero,home))return {fallingBack:true};
 }
 const priority=unit=>{
  if(unit.kind==="hero"&&canFinish(hero,unit))return 0;
  if(unit.kind==="creep"&&unit.hp<=stats.min*100&&near(hero,unit,stats.range+unit.radius))return 1;
  if(unit.kind==="hero")return 2;
  if(unit.kind==="creep")return 3;
  return 4;
 };
 targets.sort((a,b)=>priority(a)-priority(b)||distance(hero,a)-distance(hero,b)||a.id-b.id);
 return {targets,canEngage,blocked:goal=>unsafe.some(({tower,range})=>near(hero,tower,range+400)&&threatenedPath(hero,goal,0,tower,range+150))};
}

export function withdrawal(match,hero,recover){
 const home=spawn[hero.team],fountain=worldPoint(...home);
 if(recover||hero.hp*2<hero.maxHp)return home;
 const here=distance(hero,fountain);
 let best=null,score=Infinity;
 for(const unit of match.structures){
  if(unit.team!==hero.team||unit.hp<=0||unit.role!=="tower"||distance(unit,fountain)>=here-350)continue;
  const gap=distance(hero,unit);
  if(gap<score){best=unit;score=gap;}
 }
 if(!best)return home;
 const length=Math.max(1,distance(best,fountain));
 return ["x","y"].map(axis=>Math.round((best[axis]+(fountain[axis]-best[axis])*240/length)/fixed));
}

import {openingGold,prepareOpening}from "./opening.mjs";
import {heroKeys}from "./hero-kits/registry.mjs";
import {validPreparation}from "./preparation.mjs";

function normalize(options={}){
 if(!options||typeof options!=="object"||Array.isArray(options))throw Error("DotA 开局模式无效");
 const {selection="ap",easy=false,preparationSeconds=60}=options;
 if(!["ap","normal","ar","sd"].includes(selection)||typeof easy!=="boolean")throw Error("DotA 开局模式无效");
 if(!validPreparation(preparationSeconds))throw Error("DotA 准备时间无效");
 return Object.freeze(preparationSeconds===60?{selection,easy}:{selection,easy,preparationSeconds});
}

function definition(match){
 const data=match.data.rules.setupModes;
 if(!data||data.schema!==1)throw Error("DotA 缺少原图开局规则");
 return data;
}

function seatOrder(teams,alternate){
 const groups=[[],[]];
 for(const [actor,team]of teams.entries())groups[team].push(actor);
 if(!alternate)return groups.flat();
 const order=[];
 for(let i=0;i<Math.max(groups[0].length,groups[1].length);i++){
  for(const group of groups)if(group[i]!==undefined)order.push(group[i]);
 }
 return order;
}

function candidates(match,ids){
 const index=new Map();
 for(const [slot,key]of heroKeys.entries()){
  const hero=match.data.heroes[key];
  if(hero)index.set(hero.id,slot);
 }
 return ids.map(id=>index.get(id)).filter(Number.isInteger);
}

function drawAll(match,slots,rule){
 const pool=candidates(match,rule.heroes);
 const seats=seatOrder(match.playerTeams,false);
 if(pool.length<seats.length)throw Error("DotA 全随机英雄不足");
 for(const actor of seats){
  const index=match.random(0,pool.length-1);
  slots[actor]=[pool[index]];
  pool[index]=pool.at(-1);pool.pop();
 }
 if(match.draft.opening)return;
 for(const actor of seats){
  if(!match.pick(actor,slots[actor][0],true))throw Error("DotA 全随机选人失败");
 }
}

function drawThree(match,slots,rule){
 const pools=rule.pools.map(ids=>candidates(match,ids)),used=new Set();
 if(pools.length!==3||pools.some(pool=>pool.length<slots.length))throw Error("DotA 三选一英雄不足");
 for(const actor of seatOrder(match.playerTeams,true)){
  for(const pool of pools){
   let hero;
   do hero=pool[match.random(0,pool.length-1)];
   while(used.has(hero));
   slots[actor].push(hero);used.add(hero);
  }
 }
}

function apply(match,options=match.options,timed=false){
 if(match.phase!=="picking"||match.draft?.round===match.round||match.players.some(Boolean))return false;
 const settings=normalize(options);
 if(match.options&&(match.options.selection!==settings.selection||match.options.easy!==settings.easy||match.options.preparationSeconds!==settings.preparationSeconds))return false;
 const slots=match.playerTeams.map(()=>[]);
 match.draft={round:match.round,slots};
 if(timed)match.draft.opening=prepareOpening(match);
 if(settings.selection==="ar")drawAll(match,slots,definition(match));
 if(settings.selection==="sd")drawThree(match,slots,definition(match));
 return true;
}

function offered(match,actor,index){
 if(match.phase!=="picking"||!Number.isInteger(actor)||actor<0||actor>=match.players.length||match.players[actor])return false;
 if(!Number.isInteger(index)||index<0||index>=heroKeys.length)return false;
 const key=heroKeys[index],hero=match.data.heroes[key];
 if(!hero||match.players.some(other=>other?.key===key))return false;
 const selection=match.options.selection;
 if(selection==="ar")return false;
 if(selection==="ap")return true;
 if(selection==="normal"){
  const rule=definition(match),position=rule.heroes.indexOf(hero.id);
  return position>=0&&match.playerTeams[actor]===(position<rule.sentinelCount?0:1);
 }
 return Boolean(match.draft?.slots?.[actor]?.includes(index));
}

function allowPick(match,actor,index,frame=match.frame){
 return frame>=(match.draft?.opening?.stockAt??0)&&offered(match,actor,index);
}

function choices(match,actor){
 if(match.options.selection==="sd"||match.options.selection==="ar")return (match.draft?.slots?.[actor]??[]).filter(index=>allowPick(match,actor,index));
 const available=[];
 for(let index=0;index<heroKeys.length;index++)if(allowPick(match,actor,index))available.push(index);
 return available;
}

function startingGold(match,actor){
 const gold=match.data.rules.setupModes?.gold??{team:4375};
 const share=openingGold(match,actor);
 if(match.options.selection==="ap")return share-(gold.apDebit??gold.price??0);
 if(match.options.selection==="sd")return share-gold.price;
 if(match.options.selection==="normal")return share-gold.price+gold.normalRefund;
 return share;
}

function experience(match,amount){
 return match.options.easy?Math.floor(amount*definition(match).easy.experienceBasisPoints/10000):amount;
}

function passiveGold(match){
 return match.options.easy?definition(match).easy.passive:match.data.rules.passiveGold.normal;
}

function buildings(match,base){
 if(!match.options.easy)return base;
 const rule=definition(match).easy;
 return base.map(unit=>{
  if(unit.role!=="tower"||!rule.towerTypes.includes(unit.type))return unit;
  return {...unit,hp:unit.hp+rule.hpDelta,attackMin:unit.attackMin+rule.attackDelta,attackMax:unit.attackMax+rule.attackDelta};
 });
}

export const setupModes=Object.freeze({normalize,apply,offered,allowPick,choices,startingGold,experience,passiveGold,buildings});

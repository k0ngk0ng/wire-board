import {catalog,fixedScale,tileSize,isFlying} from "./catalog.mjs";
import {footprint,tileIndex} from "./pathing.mjs";
import {randomInteger} from "./random.mjs";

const powerRows=[8,8,7,6,3],recedeTimers=[1,3,5,6,7,8,9,9,9];
export function initializeEcology(game){
 const size=game.map.width*game.map.height;game.ecology={creep:game.map.initialCreep?.slice()??Array(size).fill(0),providers:[],receding:[],pending:[],timer:0};game.knownCreep=game.players.map(()=>Array(size).fill(0));
}
export function poweredAt(game,actor,point){
 return game.owned(actor,"pylon").some(pylon=>{
  if(pylon.remaining)return false;
  const dx=Math.floor(point.x/fixedScale)-Math.floor(pylon.x/fixedScale),dy=Math.floor(point.y/fixedScale)-Math.floor(pylon.y/fixedScale),x=Math.abs(dx),y=Math.abs(dy);
  return x<256&&y<160&&Math.floor((x-Number(dx<0))/32)<powerRows[Math.floor((y-Number(dy<0))/32)];
 });
}
export function advanceVitals(game,unit){
 const spec=catalog[unit.kind];
 if(spec.shields)unit.shields=Math.min(spec.shields*fixedScale,unit.shields+7);
 if(unit.remaining)return;
 if(spec.flags&128)unit.hp=Math.min(spec.hp*fixedScale,unit.hp+4);
 if(spec.building&&spec.race==="terran"&&Math.floor(Math.ceil(unit.hp/fixedScale)*100/spec.hp)<=33){unit.hp=Math.max(0,unit.hp-20);if(!unit.hp)game.destroy(unit);}
}
export function creepAt(game,point,actor=null){
 const at=tileIndex(game.map,point.x,point.y);if(point.x<0||point.y<0||point.x>=game.map.width*tileSize||point.y>=game.map.height*tileSize)return false;
 return Boolean(actor===null?game.ecology.creep[at]:game.knownCreep[actor][at]);
}
function spreads(unit){return ["lair","hive","sunken-colony","spore-colony"].includes(unit.kind)||["hatchery","creep-colony"].includes(unit.kind)&&!unit.remaining;}
function cells(game,unit,expanded=false){
 const box=footprint(unit),apron=expanded&&Boolean(catalog[unit.kind].flags&2147483648),left=Math.floor(box.left/tileSize)-(apron?2:0),top=Math.floor(box.top/tileSize)-(apron?1:0),right=Math.ceil(box.right/tileSize)+(apron?2:0),bottom=Math.ceil(box.bottom/tileSize)+(apron?1:0),result=[];
 for(let y=Math.max(0,top);y<Math.min(game.map.height,bottom);y++)for(let x=Math.max(0,left);x<Math.min(game.map.width,right);x++){if(apron&&(x===left||x===right-1)&&(y===top||y===bottom-1))continue;result.push(y*game.map.width+x);}
 return result;
}
function range(game,provider){
 if(!provider.spread)return cells(game,provider);
 const result=[],left=Math.max(0,Math.floor(provider.x/tileSize)-10),right=Math.min(game.map.width-1,Math.floor(provider.x/tileSize)+10),top=Math.max(0,Math.floor(provider.y/tileSize)-7),bottom=Math.min(game.map.height-1,Math.floor(provider.y/tileSize)+7);
 for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){const dx=x*tileSize+tileSize/2-provider.x,dy=y*tileSize+tileSize/2-provider.y;if(dx*dx*25+dy*dy*64<=(320*fixedScale)**2*25)result.push(y*game.map.width+x);}
 return result;
}
function supported(game,at){
 const point={x:at%game.map.width*tileSize+tileSize/2,y:Math.floor(at/game.map.width)*tileSize+tileSize/2};
 return game.ecology.providers.some(provider=>{
  if(provider.spread){const dx=point.x-provider.x,dy=point.y-provider.y;return dx*dx*25+dy*dy*64<=(320*fixedScale)**2*25;}
  const box=footprint(provider);return point.x>=box.left&&point.x<box.right&&point.y>=box.top&&point.y<box.bottom;
 });
}
function occupied(game,at,except=null){
 const x=at%game.map.width*tileSize+tileSize/2,y=Math.floor(at/game.map.width)*tileSize+tileSize/2,gas=game.get(except)?.gasNode;
 return game.objects.some(unit=>unit.hp>0&&unit.id!==except&&unit.id!==gas&&catalog[unit.kind].w&&!isFlying(unit)&&(unit.kind!=="mineral"||unit.amount>0)&&(()=>{const box=footprint(unit);return x>=box.left&&x<box.right&&y>=box.top&&y<box.bottom;})());
}
function eligible(game,at){return Boolean(game.map.creepEligible?.[at]??game.map.build[at]);}
function neighbors(game,at){
 const x=at%game.map.width,y=Math.floor(at/game.map.width),result=[];
 for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)if((dx||dy)&&x+dx>=0&&y+dy>=0&&x+dx<game.map.width&&y+dy<game.map.height)result.push((y+dy)*game.map.width+x+dx);
 return result;
}
function neighborCount(game,at){return neighbors(game,at).reduce((sum,index)=>sum+game.ecology.creep[index],0);}
function seed(game,provider,expanded=false){
 if(catalog[provider.kind].requiresCreep&&!provider.spread)return;
 for(const at of cells(game,provider,expanded))if(eligible(game,at)&&!occupied(game,at,provider.id))game.ecology.creep[at]=1;
}
function grow(game,provider){
 let best=0,candidates=[];
 for(const at of range(game,{...provider,spread:true})){
  if(game.ecology.creep[at]||!eligible(game,at)||occupied(game,at))continue;
  const count=neighborCount(game,at);if(count>best){best=count;candidates=[at];}else if(count&&count===best)candidates.push(at);
 }
 if(!candidates.length)return false;
 game.ecology.creep[candidates[randomInteger(game,candidates.length)]]=1;return true;
}
export function synchronizeEcology(game){
 const state=game.ecology,previous=new Map(state.providers.map(provider=>[provider.id,provider])),current=[];
 for(const unit of game.objects){
  if(unit.hp<=0||!catalog[unit.kind].building||catalog[unit.kind].race!=="zerg"||isFlying(unit)||unit.remaining&&!unit.started&&!unit.morphFrom)continue;
  const before=previous.get(unit.id),provider={id:unit.id,kind:unit.kind,x:unit.x,y:unit.y,spread:spreads(unit),seeded:before?.seeded??false,next:before?.next??game.frame};current.push(provider);
  if(!before&&!unit.remaining){seed(game,provider);if(provider.spread)while(grow(game,provider));provider.seeded=true;}
  else if(!unit.remaining&&!provider.seeded){seed(game,provider,true);provider.seeded=true;provider.next=game.frame;}
 }
 state.providers=current;
 const affected=[];
 for(const before of previous.values()){
  const after=current.find(provider=>provider.id===before.id);
  if(after&&after.kind===before.kind&&after.x===before.x&&after.y===before.y&&after.spread===before.spread)continue;
  if(after&&after.x===before.x&&after.y===before.y&&after.spread)continue;
  if(before.kind==="extractor"&&!after){for(const at of cells(game,before))state.creep[at]=0;continue;}
  affected.push(...range(game,before));
 }
 const candidates=[...new Set([...state.receding,...state.pending,...affected])].filter(at=>state.creep[at]&&!supported(game,at)&&!occupied(game,at));state.receding=candidates.slice(0,1024);state.pending=candidates.slice(1024);
}
export function advanceEcology(game){
 synchronizeEcology(game);
 const state=game.ecology;
 for(const provider of state.providers)if(provider.spread&&game.frame>=provider.next){grow(game,provider);provider.next=game.frame+16;}
 if(state.timer>0){state.timer--;return;}
 state.timer=recedeTimers[Math.floor((1024-state.receding.length)/128)];
 if(!state.receding.length)return;
 let lowest=9,candidates=[];
 for(const at of state.receding){const count=neighborCount(game,at);if(count<lowest){lowest=count;candidates=[at];}else if(count===lowest)candidates.push(at);}
 const at=candidates[randomInteger(game,candidates.length)];state.creep[at]=0;state.receding=state.receding.filter(index=>index!==at);
 if(state.pending.length)state.receding.push(state.pending.shift());
}
export function rememberCreep(game){for(const {actor}of game.players)for(const at of game.visibility[actor])game.knownCreep[actor][at]=game.ecology.creep[at];}

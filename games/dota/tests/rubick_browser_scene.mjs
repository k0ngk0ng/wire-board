import {createHeroEffectsAudio}from "./hero_effects_audio.mjs";
import {decodeOperation,encodeOperation}from "../shared/movement.mjs";
import {abilityCommand,spellTarget}from "../shared/ability-commands.mjs";

const audio=createHeroEffectsAudio(document.querySelector(".dota-game"));
const receipts=new Map();
window.dotaPreviewAudio={
  prepareSound:audio.platform.prepareSound,
  async send(type,value){
    const accepted=await audio.platform.send(type,value);
    if(type==="sound")receipts.set(value.sequence,accepted===true);
    return accepted;
  },
};

function compareIcon(world,ability,command){
  const button=document.querySelector('[data-command="'+command+'"]');
  if(!button)return null;
  const actual=button.querySelector("canvas"),image=world.assets.image(ability.icon),expected=document.createElement("canvas");
  expected.width=image.width;
  expected.height=image.height;
  expected.getContext("2d").drawImage(image,0,0);
  if(actual.width!==expected.width||actual.height!==expected.height)throw Error("Original icon dimensions changed");
  const read=canvas=>canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data;
  const a=read(expected),b=read(actual);
  let different=0,painted=0;
  for(let i=0;i<a.length;i++){
    if(a[i]!==b[i])different++;
    if(i%4===3&&a[i])painted++;
  }
  return {command,id:ability.id,icon:ability.icon,different,painted,disabled:button.disabled,row:button.style.gridRowStart,column:button.style.gridColumnStart};
}

export function setupRubick(current,pixels,clickable,advance,point){
  const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  let soundStart=0;
  window.rubickBrowser={
    prepare(){
      const {match,world}=current();
      for(const hero of match.players)hero.nextAttack=1000000;
      if(match.hero(1).key!=="sven")throw Error("Expected an actual Sven opponent");
      soundStart=world.sound.played;
      receipts.clear();
      return true;
    },
    initial(){
      const {match,world,field}=current(),hero=match.hero(0),body=field.dynamic.get(hero.id).instance;
      const icons=match.data.heroes[hero.key].abilities.map((id,slot)=>compareIcon(world,match.data.abilities[id],"cast-"+slot));
      return {source:hero.id,target:match.hero(1).id,skills:hero.skills,body:body.source.path,portrait:world.portrait.source.path,icons,bodyPixels:pixels([{kind:"hero",mesh:body}])};
    },
    icon(slot){
      const {match,world}=current(),hero=match.hero(0);
      const cmd=abilityCommand(match,hero,slot);
      return cmd?compareIcon(world,match.data.abilities[cmd.abilityId],"cast-"+slot):null;
    },
    mineIcon(){
      const {match,world}=current();
      return compareIcon(world,match.data.abilities.A0AM,"unit-cast-0");
    },
    state(){
      const {match,world,field}=current(),hero=match.hero(0),target=match.hero(1);
      const sounds=world.sound.recent.filter(row=>row.sequence>soundStart&&row.key.startsWith(hero.key)).map(row=>({...row,accepted:receipts.get(row.sequence)}));
      const commands=Array.from(document.querySelectorAll("[data-command]"),button=>button.dataset.command);
      return {commands,source:hero.id,target:target.id,skills:hero.skills,frame:match.frame,heroHp:hero.hp,heroStun:hero.stunUntil,targetHp:target.hp,
        targetStun:target.stunUntil,buff:target.stunBuff,fly:target.skillState?.nativeFlyHeightFixed??0,renderFly:field.dynamic.get(target.id)?.flyHeight,
        x:target.x,y:target.y,cooldowns:hero.cooldowns,stolen:hero.skillState.rubick?.stolen?.id,mode:spellTarget(match,hero,6),
        sounds,errors:audio.inspect().errors,events:match.events.slice(-24).map(row=>[row.kind,row.n,row.source,row.skill,row.frame]),
        eventId:match.eventId};
    },
    until(kind,after=0,max=100){
      const {match}=current(),hero=match.hero(0);
      for(let i=0;i<=max;i++){
        const event=match.events.find(entry=>entry.kind===kind&&entry.source===hero.id&&entry.n>after);
        if(event)return event;
        if(i<max)advance();
      }
      throw Error("Missing "+kind+" "+JSON.stringify(this.state()));
    },
    aim(type){
      const {match,field}=current(),hero=match.hero(0);
      if(type==="self")return clickable(field.dynamic.get(hero.id));
      if(type==="mine"){
        const mine=[...match.units.values()].find(unit=>unit.ownerHeroId===hero.id&&unit.key==="o018"&&unit.hp>0);
        return clickable(field.dynamic.get(mine.id));
      }
      if(type==="ground")return point(-880,832);
      if(type==="remote")return point(-650,960);
      if(type==="land")return point(-505,832);
      return clickable(field.dynamic.get(match.hero(1).id));
    },
    sven(){
      const {match}=current(),hero=match.hero(0),enemy=match.hero(1),operations=[];
      for(const type of ["learn","cast"]){
        const bytes=encodeOperation({actor:1,type,arg:0,sequence:match.sequences[1]+1,frame:match.frame+1,target:hero.id});
        const operation=decodeOperation(bytes);
        if(!match.apply(operation))throw Error("Sven source order was rejected");
        operations.push({...operation,bytes:bytes.byteLength});
        advance();
      }
      for(let i=0;i<125;i++){
        if(enemy.skillState.rubickTrace?.id==="A190"&&hero.stunUntil>0&&hero.stunUntil<=match.frame)return {operations,trace:enemy.skillState.rubickTrace,stun:hero.stunUntil,frame:match.frame};
        advance();
      }
      throw Error("Original A190 did not resolve before stealing");
    },
    async unit(key){
      const {match,field}=current(),unit=[...match.units.values()].find(value=>value.hp>0&&value.key===key);
      const entry=field.dynamic.get(unit?.id);
      if(!entry)throw Error("Missing visible unit "+key);
      let sample;
      for(let i=0;i<10;i++){
        await nextFrame();
        sample={...pixels([{kind:"unit",mesh:entry.instance}]),path:entry.instance.source.path,id:unit.id,key:unit.key,x:unit.x,y:unit.y};
        if(sample.pixels>=4&&sample.maximum>12)break;
      }
      return sample;
    },
    async lightning(){
      const {field}=current();
      await nextFrame();
      await nextFrame();
      return field.visuals.lightnings.inspect().find(value=>value.type==="FADE")??null;
    },
  };
}

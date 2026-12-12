import {createHeroEffectsAudio} from "./hero_effects_audio.mjs";
import {skillAttackBonus,speedModifiers} from "../shared/skill-modifiers.mjs";
import {legionCommanderKit} from "../shared/hero-kits/legion-commander.mjs";
import {isSilenced} from "../shared/silence.mjs";
import {decodeOperation,encodeOperation} from "../shared/movement.mjs";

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

function checkIcon(world,ability,slot){
  const button=document.querySelector('[data-command="cast-'+slot+'"]');
  const actual=button.querySelector("canvas"),source=world.assets.image(ability.icon);
  const original=document.createElement("canvas");
  original.width=source.width;
  original.height=source.height;
  original.getContext("2d").drawImage(source,0,0);
  if(actual.width!==original.width||actual.height!==original.height)throw Error("Unexpected icon size");
  const read=element=>element.getContext("2d").getImageData(0,0,element.width,element.height).data;
  const left=read(original),right=read(actual);
  let different=0,painted=0;
  for(let i=0;i<left.length;i++){
    if(left[i]!==right[i])different++;
    if(i%4===3&&left[i])painted++;
  }
  return {path:ability.icon,different,painted,disabled:button.disabled,row:button.style.gridRowStart,column:button.style.gridColumnStart};
}

export function setupLegionCommander(current,pixels,clickable,advance){
  let soundStart=0;
  const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  window.legionCommanderBrowser={
    prepare(){
      const {match,world}=current();
      for(const hero of match.players)hero.nextAttack=1000000;
      match.hero(0).hp-=30000;
      soundStart=world.sound.played;
      receipts.clear();
      return true;
    },
    initial(){
      const {match,world,field}=current(),hero=match.hero(0);
      const body=field.dynamic.get(hero.id).instance;
      const icons=match.data.heroes.legionCommander.abilities.map((id,index)=>checkIcon(world,match.data.abilities[id],index));
      return {skills:hero.skills,source:hero.id,target:match.hero(1).id,body:body.source.path,portrait:world.portrait.source.path,icons,bodyPixels:pixels([{kind:"body",mesh:body}])};
    },
    self(){
      const {match,field}=current();
      return clickable(field.dynamic.get(match.hero(0).id));
    },

    state(){
      const {match,world}=current(),hero=match.hero(0),target=match.hero(1),units=[hero,target];
      const sounds=world.sound.recent.filter(row=>row.sequence>soundStart&&["model:AIVS","model:AINF"].includes(row.key)).map(row=>({...row,accepted:receipts.get(row.sequence)}));
      const {prepared,errors}=audio.inspect(),bonus=speedModifiers(hero,match.frame);
      const label=match.data.abilities.A2CI.winnerText;
      const rewards=[...document.querySelectorAll(".dota-miss-text")].filter(item=>item.textContent.endsWith(label)).map(item=>({
        text:item.textContent,color:getComputedStyle(item).color,visible:!item.hidden&&item.getBoundingClientRect().width>0&&Number(getComputedStyle(item).opacity)>0,
      }));
      return {frame:match.frame,sounds,prepared,audioErrors:errors,targetHp:target.hp,bonusDamage:skillAttackBonus(hero,match.frame),
        moveSpeedBonus:bonus.move,attackSpeedBonus:bonus.attack,silenced:units.map(unit=>isSilenced(match,unit)),noCollision:units.map(unit=>Boolean(unit.pathingDisabled)),
        locked:units.every(unit=>unit.order?.type==="attack"&&unit.order.target===(unit===hero?target.id:hero.id)),rewards};
    },
    async sameFrame(key){
      const {match,install,sync}=current();
      const sample=()=>this.state().sounds.filter(event=>event.key===key).map(event=>event.identity);
      const before=sample(),checksum=match.checksum();
      install(JSON.parse(JSON.stringify(match.checkpoint())));
      sync();
      for(let n=0;n<4;n++)await nextFrame();
      return {frame:match.frame,before,after:sample(),checksum,restored:current().match.checksum()};
    },
    async cast(slot,path){
      const event=window.registeredEffects.awaitEvent("cast",slot);
      const sample=await this.measure(slot,path);
      return {event,sample};
    },
    async measure(slot,path){
      const {match,field}=current(),hero=match.hero(0);
      let latest;
      for(let i=0;i<=16;i++){
        const keys=new Set(legionCommanderKit.visuals(match,hero).filter(row=>row.skill===slot&&row.model===path).map(row=>row.key));
        const rows=[...field.visuals.attachments.values()].filter(row=>keys.has(row.key)&&row.mesh?.visible&&row.mesh.source.path===path);
        if(rows.length){
          for(let sample=0;sample<8;sample++){
            await nextFrame();
            const record=rows.map(row=>({kind:row.kind,mesh:row.mesh,attachedTo:row.target,attachment:row.point}));
            latest={...pixels(record),frame:match.frame,nativeAttachments:rows.map(row=>row.attachment??null),sequences:rows.map(row=>row.mesh.source.model.sequences[row.mesh.sequenceIndex].name)};
            if(latest.pixels>=4&&latest.maximum>12)return latest;
          }
        }
        if(i<16)advance();
      }
      if(latest)return latest;
      throw Error("No visible Legion Commander effect for "+path);
    },

    attack(){
      const {match}=current(),target=match.hero(1);
      target.nextAttack=0;
      match.seed=1879933;
      const bytes=encodeOperation({actor:1,type:"attack",sequence:match.sequences[1]+1,frame:match.frame+1,target:match.hero(0).id});
      if(!match.apply(decodeOperation(bytes)))throw Error("Enemy attack rejected");
      advance();
      return {bytes:bytes.byteLength,frame:match.frame};
    },
    pauseOpponent(){
      const {match}=current();
      match.hero(1).nextAttack=1000000;
      return match.frame;
    },
    finishDuel(){
      const {match}=current();
      match.hero(1).hp=100;
      match.hero(0).nextAttack=0;
      return match.frame;
    },
  };
}

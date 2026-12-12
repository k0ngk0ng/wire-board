import {createHeroEffectsAudio} from "./hero_effects_audio.mjs";
import {bloodseekerKit} from "../shared/hero-kits/bloodseeker.mjs";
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

export function setupBloodseeker(current,pixels,clickable,advance){
  let soundStart=0;
  const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  window.bloodseekerBrowser={
    prepare(){
      const {match,world}=current();
      for(const hero of match.players)hero.nextAttack=1000000;
      soundStart=world.sound.played;
      receipts.clear();
      return true;
    },
    initial(){
      const {match,world,field}=current(),hero=match.hero(0);
      const body=field.dynamic.get(hero.id).instance;
      const icons=match.data.heroes.bloodseeker.abilities.map((id,index)=>checkIcon(world,match.data.abilities[id],index));
      return {skills:hero.skills,source:hero.id,target:match.hero(1).id,body:body.source.path,portrait:world.portrait.source.path,icons,bodyPixels:pixels([{kind:"body",mesh:body}])};
    },
    self(){
      const {match,field}=current();
      return clickable(field.dynamic.get(match.hero(0).id));
    },
    state(){
      const {match,world}=current(),hero=match.hero(0),target=match.hero(1),state=hero.skillState.bloodseeker;
      const sounds=world.sound.recent.filter(row=>row.sequence>soundStart&&row.key.startsWith("bloodseekerRite")).map(row=>({...row,accepted:receipts.get(row.sequence)}));
      const {prepared,errors}=audio.inspect();
      return {frame:match.frame,stacks:state.thirst?.stacks,tracked:state.thirst?.tracked.includes(target.id),
        sight:match.reveals.some(row=>row.ability==="A0I8"&&row.target===target.id&&row.radius===100),
        silenced:isSilenced(match,target),targetHp:target.hp,sounds,prepared,audioErrors:errors};
    },
    async measure(slot,path){
      const {match,field}=current(),hero=match.hero(0);
      let latest;
      for(let i=0;i<=16;i++){
        const keys=new Set(bloodseekerKit.visuals(match,hero).filter(row=>row.skill===slot&&row.model===path).map(row=>row.key));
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
      throw Error("No visible Bloodseeker effect for "+path);
    },
    lowerHp(){
      const {match}=current(),target=match.hero(1);
      target.hp=Math.floor(target.maxHp/4);
      return target.hp;
    },
    moveTarget(){
      const {match}=current(),target=match.hero(1);
      const startX=target.x,previous=match.eventId;
      const bytes=encodeOperation({actor:1,type:"move",sequence:match.sequences[1]+1,frame:match.frame+1,x:-250,y:832});
      if(!match.apply(decodeOperation(bytes)))throw Error("Enemy movement rejected");
      for(let i=0;i<20;i++){
        advance();
        const sample=match.events.find(event=>event.n>previous&&event.kind==="ruptureSample"&&event.lifeLossHundredths>0);
        if(sample)return {bytes:bytes.byteLength,startX,endX:target.x,lost:sample.lifeLossHundredths,sample};
      }
      throw Error("Movement caused no Rupture sample");
    },
  };
}

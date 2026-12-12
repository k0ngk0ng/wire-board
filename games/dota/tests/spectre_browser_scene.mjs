import {createHeroEffectsAudio} from "./hero_effects_audio.mjs";
import {heroKit} from "../shared/hero-kits/registry.mjs";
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

export function setupSpectre(current,pixels,clickable,advance){
  let soundStart=0;
  const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  window.spectreBrowser={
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
      const icons=[...match.data.heroes.spectre.abilities,"A0HA"].map((id,index)=>checkIcon(world,match.data.abilities[id],index===4?5:index));
      return {skills:hero.skills,source:hero.id,target:match.hero(1).id,body:body.source.path,portrait:world.portrait.source.path,icons,bodyPixels:pixels([{kind:"body",mesh:body}])};
    },
    state(){
      const {match,world,field}=current(),hero=match.hero(0),target=match.hero(1),image=[...match.units.values()].find(unit=>unit.hp>0&&unit.illusion);
      const sounds=world.sound.recent.filter(row=>row.sequence>soundStart&&row.key.startsWith("spectre")).map(row=>({...row,accepted:receipts.get(row.sequence)}));
      const {prepared,errors}=audio.inspect(),clip=world.sound.clips.get("spectreDagger")?.[0];
      return {frame:match.frame,sounds,prepared,audioErrors:errors,targetHp:target.hp,heroHp:hero.hp,daggerAudio:clip?.ready,
        image:image?{id:image.id,x:image.x,y:image.y,target:image.order?.target,opacity:field.dynamic.get(image.id)?.instance?.nativeOpacityByte}:null,
        hero:{x:hero.x,y:hero.y,target:hero.order?.target,phased:hero.pathingDisabled},reality:match.events.find(event=>event.kind==="spectreReality")};
    },
    async unit(key){
      const {match,field}=current();
      const unit=[...match.units.values()].find(unit=>unit.hp>0&&unit.key===key);
      if(!unit)throw Error("Missing unit "+key);
      const entry=field.dynamic.get(unit.id);
      if(!entry)throw Error("Missing visible unit "+key);
      let latest;
      for(let n=0;n<8;n++){
        await nextFrame();
        latest={...pixels([{mesh:entry.instance,kind:"unit",attachedTo:unit.id}]),frame:match.frame,path:entry.instance.source.path,x:entry.x,y:entry.y,speed:entry.motionSpeed,height:entry.flyHeight};
        if(latest.pixels>=4&&latest.maximum>12)break;
      }
      return latest;
    },
    async shadows(){
      const {world}=current();
      await nextFrame();
      const records=world.unitShadows.records.filter(entry=>entry.key==="h002");
      const batch=world.unitShadows.batches.get(records[0]?.batchKey);
      if(!batch)throw Error("Original ShadowFlyer batch missing");
      return {...pixels([{mesh:batch.mesh,kind:"shadow"}]),records};
    },
    ready(){
      const {match}=current();
      const hero=match.hero(0);
      hero.nextAttack=0;
      return hero.id;
    },
    reply(){
      const {match}=current(),hero=match.hero(0),enemy=match.hero(1);
      hero.nextAttack=1000000;
      enemy.nextAttack=0;
      const bytes=encodeOperation({actor:1,type:"attack",sequence:match.sequences[1]+1,frame:match.frame+1,target:hero.id});
      if(!match.apply(decodeOperation(bytes)))throw Error("Sniper attack rejected");
      advance();
      enemy.nextAttack=1000000;
      return {bytes:bytes.byteLength,frame:match.frame};
    },
    async measure(slot,path){
      const {match,field}=current(),hero=match.hero(0);
      let latest;
      for(let i=0;i<=16;i++){
        const keys=new Set(heroKit(hero.key).visuals(match,hero).filter(row=>row.skill===slot&&row.model===path).map(row=>row.key));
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
      throw Error("No visible Spectre effect for "+path);
    },

  };
}

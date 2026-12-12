import {createHeroEffectsAudio}from "./hero_effects_audio.mjs";
import {isPaused}from "../shared/status.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";

const audio=createHeroEffectsAudio(document.querySelector(".dota-game"));
window.dotaPreviewAudio=audio.platform;
const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));

export function setupTusk(current,pixels,clickable,advance){
  window.tuskBrowser={
    arrange(){
      const {match}=current();
      for(const [unit,x] of [[match.hero(0),-960],[match.hero(1),-500],[match.hero(2),-1250]]){
        Object.assign(unit,worldPoint(x,832),{hp:2000000,maxHp:2000000,idleAggro:false,order:{type:"hold"},nextAttack:1000000});
      }
      match.unitBodies.invalidate();
      match.vision.update(match,true);
      advance();
      return this.state();
    },
    ally(){
      const {field,match}=current();
      return clickable(field.dynamic.get(match.hero(2).id));
    },
    state(){
      const {match,world,field}=current(),hero=match.hero(0),enemy=match.hero(1),ally=match.hero(2),snow=hero.skillState.tusk?.snowball;
      const visibleButton=id=>Boolean(document.querySelector('[data-command="cast-'+id+'"]'));
      return {
        frame:match.frame,source:hero.id,ally:ally.id,target:enemy.id,skills:hero.skills,snow:snow?.rolling?"rolling":snow?"loading":"idle",
        x:hero.x,y:hero.y,enemyStun:enemy.stunUntil,hidden:!!ally.hidden,paused:isPaused(match,ally),allyDrawn:field.dynamic.has(ally.id),
        buttons:[visibleButton(1),visibleButton(5)],punchAudio:world.sound.clips.get("tuskPunch")?.[0]?.ready,errors:audio.inspect().errors,
      };
    },
    async ball(){
      const {field,match}=current(),unit=match.units.get(match.hero(0).skillState.tusk.snowball.ball);
      const mesh=field.dynamic.get(unit.id).instance;
      await frame();
      return {...pixels([{kind:"unit",mesh}]),path:mesh.source.path,scale:mesh.scale.x,timeScaleMilli:mesh.timeScaleMilli};
    },
    async crystals(){
      const {field}=current();
      await frame();
      const entries=[...field.dynamicDestructibles.records.values()].filter(record=>record.entry.type==="B006");
      const values=pixels(entries.map(record=>({kind:"wall",mesh:record.mesh})));
      return {...values,records:entries.map(({entry,mesh})=>({id:entry.id,scale:mesh.scale.x,color:mesh.nativeTint.toArray().map(value=>Math.round(value*255)),path:mesh.source.path}))};
    },
  };
}

import {catalog} from "../shared/catalog.mjs";
import {initializeAnimation,enterAnimation,advanceAnimation,watchAnimation} from "../shared/animation.mjs";
import {createFormationFixture} from "./formation-fixture.mjs";

export function collectAnimationTrace(map){
 const rows=[],requests=[...Object.keys(catalog).map(kind=>[kind,null]),...[['marine',11],['marine',5],['marine',6],['scv',11],['scv',15],['drone',11],['drone',15],['overlord',11],['probe',11],['hydralisk',11],['hydralisk',5],['hydralisk',6],['firebat',5],['zergling',5]]];
 for(const [kind,animation]of requests){const {game,units:[unit]}=createFormationFixture(map,[kind]),events=[];unit.animation=null;const stop=watchAnimation(unit,event=>events.push(event));initializeAnimation(game,unit);if(animation!==null)enterAnimation(game,unit,animation,"trace",1);for(let frame=0;frame<96;frame++){game.frame++;advanceAnimation(game,unit);}stop();rows.push({kind,animation,events,state:unit.animation});}
 return rows;
}

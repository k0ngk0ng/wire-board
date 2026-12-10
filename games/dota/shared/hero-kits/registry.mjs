import {svenKit}from "./sven.mjs";
import {sniperKit}from "./sniper.mjs";
import {skeletonKingKit}from "./skeleton-king.mjs";
import {lichKit}from "./lich.mjs";
import {lunaKit}from "./luna.mjs";

const kits={sven:svenKit,sniper:sniperKit,skeletonKing:skeletonKingKit,lich:lichKit,luna:lunaKit};
export const heroKeys=Object.freeze(Object.keys(kits));

export function heroKit(key){return kits[key];}

export function broadcastHeroKits(match,hook,...args){
 const selected=new Set();
 for(const hero of match.players){
  if(!hero||selected.has(hero.key))continue;
  selected.add(hero.key);heroKit(hero.key)?.[hook]?.(match,...args);
 }
}

export function heroVisuals(match){
 return match.players.flatMap(hero=>hero?heroKit(hero.key)?.visuals?.(match,hero)??[]:[]);
}

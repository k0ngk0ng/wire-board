import {mergeDotaStreamData}from "./stream-delta";
export {dotaViewsSince}from "./stream-delta";
export default {
 id:"dota",name:"DotA",category:"realtime",description:"在经典三路战场选出英雄，补刀升级、购买和合成装备，与队友推塔并摧毁敌方遗迹。",
 minPlayers:2,maxPlayers:10,playerCounts:[2,3,4,5,6,7,8,9,10],supportsBots:true,realtime:true,streamInputOnly:true,ownsSounds:true,
 mergeStreamData:mergeDotaStreamData,mergeStreamDataOnState:true,
} as const;

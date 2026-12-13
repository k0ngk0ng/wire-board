import {mergeDotaStreamData}from "./stream-delta";
export {dotaViewsSince}from "./stream-delta";
export default {
 id:"dota",name:"DotA",category:"realtime",description:"在经典三路战场选出英雄，补刀升级、购买和合成装备，与队友推塔并摧毁敌方遗迹。",
 minPlayers:2,maxPlayers:10,playerCounts:[2,3,4,5,6,7,8,9,10],supportsBots:true,realtime:true,streamInputOnly:true,ownsSounds:true,
 controllerLayout:[
  {name:"物品栏",columns:2,slots:["item1","item2","item3","item4","item5","item6"]},
  {name:"技能栏",columns:4,slots:["","","","","","skill5","skill6","","skill1","skill2","skill3","skill4"]},
 ],
 isHostControl:(action:Record<string,unknown>)=>["hostFrame","hostClaim","hostResult"].includes(String(action.type)),
 mergeStreamData:mergeDotaStreamData,mergeStreamDataOnState:true,
} as const;

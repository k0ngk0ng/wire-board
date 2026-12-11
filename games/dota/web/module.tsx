import {defineGame}from "../../../web/src/game-api/module";
import catalog from "./catalog";
import {Board}from "./board";
import {deliveryResources}from "./delivery";
function Rules(){return <div><p>支持二至十人，前半席位为近卫，后半席位为天灾，每方最多五人。全部玩家选好英雄后开始出兵。通过击杀单位、补刀和推塔获取经验及金钱，在泉水商人处购买装备并自动合成。</p><p>先摧毁同路外塔与高地塔，再拆两座基地塔，最终摧毁敌方遗迹获胜。可在平台添加电脑或开启托管。</p><p>右键行走或攻击，A 选择攻击目标，S 停止，H 原地不动，P 巡逻，O 学习技能。点击已学习的技能图标或使用原版快捷键，再选有效目标；Esc 取消目标选择。手机轻点下令、单指拖动、双指缩放。</p><p>选中自己的召唤物后可单独下令；蛇棒可以攻击、停止和原地不动，无法移动；地狱火可以单独行走和攻击。英雄死亡后仍可控制存活的召唤物。</p><p>眩晕期间无法行动，受到嘲讽时会追打施法者。定身期间不能移动或攻击，仍可施法和使用物品。妖术期间可以移动，不能攻击、施法和使用物品。移动、停止或施放其他技能会中断持续施法。</p><p>守卫仍可被普通攻击，妖术等技能无法指定；魔法免疫会抵挡魔法伤害。薄葬保护友方英雄五秒，暗影波会从自己和友方单位分别治疗并伤害附近敌人，编织持续改变范围内英雄的护甲。</p><p>巫医的巫毒恢复可点击同一技能开关，关闭不需要魔法；移动、停止或其他施法会结束死亡守卫引导。</p><p>驱逐提供魔法免疫；守护天使提升友方护甲并持续恢复生命。</p><p>半人马的双刃剑会同时伤害自己与目标附近的敌人；反击在敌人发起攻击时生效。奔袭让己方玩家单位短时间加速并穿过碰撞，每个敌人在同一标记期间只承受一次冲撞。</p><p>低地远程攻击高地可能落空；失去视野后，已探索的区域显示迷雾。</p></div>;}
export default defineGame({...catalog,Board,Rules,resources:()=>[],residentResources:(room)=>deliveryResources(room.id+":"+room.matchId),assetLoading:"board",asyncBoard:true,fullscreenToolbarOverlay:true});

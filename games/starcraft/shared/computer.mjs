import {computerContext} from "./computer-context.mjs";
import {maintainComputer,developEconomy,harvestComputer} from "./computer-economy.mjs";
import {developTechnology} from "./computer-technology.mjs";
import {directComputer} from "./computer-combat.mjs";

export function computerOrders(game,actor){
 if(game.players[actor].defeated)return [];
 const context=computerContext(game,actor);maintainComputer(context);developEconomy(context);developTechnology(context);directComputer(context);harvestComputer(context);return context.commands;
}

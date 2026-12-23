export function allied(game,first,second){return first>=0&&second>=0&&Boolean(game.players[first]&&game.players[second])&&game.players[first].team===game.players[second].team;}
export function hostile(game,first,second){return first>=0&&second>=0&&first!==second&&!allied(game,first,second);}
export function visionMask(game,actor){return game.players.reduce((mask,player)=>allied(game,actor,player.actor)&&!player.defeated?mask|1<<player.actor:mask,0);}

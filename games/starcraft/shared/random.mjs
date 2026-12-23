export function randomInteger(game,limit){
 if(!Number.isSafeInteger(limit)||limit<=0)throw Error("无效随机范围");
 game.seed=(Math.imul(game.seed,22695477)+1)>>>0;
 return (game.seed>>>16&32767)%limit;
}

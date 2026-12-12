export const preparationChoices=[
 [30,"30 秒"],[60,"1 分钟"],[90,"1 分 30 秒"],[120,"2 分钟"],[180,"3 分钟"],[0,"原版"],
];

export function validPreparation(value){
 return Number.isSafeInteger(value)&&preparationChoices.some(([seconds])=>seconds===value);
}

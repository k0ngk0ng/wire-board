export function attributeAbility(match,hero){const definition=match.data.heroes[hero?.key];return definition?.attributeAbility===undefined?match.data.attributeBonus:definition.attributeAbility;}

export function canLearnAttributes(match,hero){const definition=hero&&attributeAbility(match,hero);return Boolean(definition&&hero.points>0&&hero.attributeRank<definition.levels&&hero.level>=(definition.minHeroLevel??1)+hero.attributeRank*(definition.levelSkip??2));}

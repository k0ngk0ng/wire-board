export function visibleTarget(match,hero,object){
 const unit=object?.unit;
 return unit&&hero&&unit.team!==hero.team&&!match.visibleTo(hero.team,unit)?null:object;
}

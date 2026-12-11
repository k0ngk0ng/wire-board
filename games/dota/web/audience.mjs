export function audienceAllows(event,actor,team,observer=false){
 const restricted=event.audienceActor!==undefined||event.audienceTeam!==undefined||event.audienceTeams!==undefined;
 if(observer&&(restricted||event.observers===false))return event.observers===true;
 if(event.audienceActor!==undefined&&event.audienceActor!==actor)return false;
 if(event.audienceTeam!==undefined&&event.audienceTeam!==team)return false;
 if(event.audienceTeams!==undefined&&(!Array.isArray(event.audienceTeams)||!event.audienceTeams.includes(team)))return false;
 return true;
}

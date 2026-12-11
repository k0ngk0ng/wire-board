export const nativeVolumeGroups=Object.freeze(["SOUND_VOLUMEGROUP_UNITMOVEMENT","SOUND_VOLUMEGROUP_UNITSOUNDS","SOUND_VOLUMEGROUP_COMBAT","SOUND_VOLUMEGROUP_SPELLS","SOUND_VOLUMEGROUP_UI","SOUND_VOLUMEGROUP_MUSIC","SOUND_VOLUMEGROUP_AMBIENTSOUNDS","SOUND_VOLUMEGROUP_FIRE"]);

export function createNativeAudioState(){return {schema:1,groups:nativeVolumeGroups.map(()=>({fromBasisPoints:10000,toBasisPoints:10000,beginUs:0,durationUs:0}))};}

function groups(match){return match.nativeAudio?.schema===1&&Array.isArray(match.nativeAudio.groups)&&match.nativeAudio.groups.length===nativeVolumeGroups.length?match.nativeAudio.groups:createNativeAudioState().groups;}
function level(entry,atUs){const elapsedUs=Math.max(0,atUs-entry.beginUs);return elapsedUs>=entry.durationUs?entry.toBasisPoints:entry.fromBasisPoints+Math.trunc((entry.toBasisPoints-entry.fromBasisPoints)*elapsedUs/entry.durationUs);}

export function nativeVolumeLevels(match){const values=groups(match),atUs=match.frame*50000;return Object.fromEntries(nativeVolumeGroups.map((group,index)=>[group,level(values[index],atUs)]));}

export function setNativeVolumeGroup(match,group,volumeBasisPoints){
 const index=nativeVolumeGroups.indexOf(group),beginUs=match.frame*50000;if(index<0||!Number.isSafeInteger(volumeBasisPoints)||volumeBasisPoints<0||volumeBasisPoints>10000||!Number.isSafeInteger(beginUs)||beginUs<0)return false;const values=groups(match).map(entry=>({...entry}));values[index]={fromBasisPoints:level(values[index],beginUs),toBasisPoints:volumeBasisPoints,beginUs,durationUs:1000000};match.nativeAudio={schema:1,groups:values};return true;
}

export function resetNativeVolumeGroups(match){
 const beginUs=match.frame*50000;if(!Number.isSafeInteger(beginUs)||beginUs<0)return false;const values=groups(match).map(entry=>{const fromBasisPoints=level(entry,beginUs);return fromBasisPoints!==10000||beginUs<entry.beginUs+entry.durationUs?{fromBasisPoints,toBasisPoints:10000,beginUs,durationUs:1000000}:{...entry};});match.nativeAudio={schema:1,groups:values};return true;
}

const fixed=256,minimum=-8192*fixed,maximum=8192*fixed-1,cell=32*fixed;

function integer(value,minimumValue=0,maximumValue=Number.MAX_SAFE_INTEGER){return Number.isSafeInteger(value)&&value>=minimumValue&&value<=maximumValue;}
function vertexColor(data){
 if(!Object.hasOwn(data,"vertexColor"))return {};
 const color=data.vertexColor;
 if(!Array.isArray(color)||color.length!==3||!Array.from(color).every(value=>integer(value,0,255)))throw Error("Temporary destructible vertexColor must contain three RGB bytes");
 return {vertexColor:[...color]};
}
function textures(value){return Boolean(value&&typeof value==="object"&&!Array.isArray(value)&&Object.entries(value).every(([key,path])=>/^(?:0|[1-9]\d*)$/.test(key)&&integer(Number(key),0,65535)&&typeof path==="string"&&path.length>0));}

export function temporaryFootprint(definition,options){
 const pathing=definition?.pathing,rows=pathing?.rows;
 if(!integer(options?.x,minimum,maximum)||!integer(options?.y,minimum,maximum)||!Number.isSafeInteger(options?.facingMilliDegrees))throw Error("Temporary destructible placement requires bounded fixed256 coordinates and integer facing");
 if(pathing?.cellWorld!==32||!integer(pathing.width,1,512)||!integer(pathing.height,1,512)||!Array.isArray(rows)||rows.length!==pathing.height||Array.from(rows).some(row=>!Array.isArray(row)||row.length!==pathing.width||Array.from(row).some(flags=>!integer(flags,0,255))))throw Error("Temporary destructible requires an original rectangular32-unit pathing bitmap");
 const height=definition.occlusionHeight??0;if(!integer(height,0,8192))throw Error("Temporary destructible requires an integer original occlusion height");
 const facing=((options.facingMilliDegrees%360000)+360000)%360000,quarter=((Math.floor((facing-270000+45000)/90000)%4)+4)%4,cells=new Map();
 for(let row=0;row<pathing.height;row++)for(let column=0;column<pathing.width;column++){
  const flags=rows[row][column];if(!flags)continue;let dx=2*column+1-pathing.width,dy=2*row+1-pathing.height;for(let turn=0;turn<quarter;turn++)[dx,dy]=[-dy,dx];
  const x=Math.floor((options.x+dx*16*fixed-minimum)/cell),y=Math.floor((options.y+dy*16*fixed-minimum)/cell);if(x<0||x>=512||y<0||y>=512)continue;const index=y*512+x;cells.set(index,(cells.get(index)??0)|flags);
 }
 const entries=[...cells].sort((a,b)=>a[0]-b[0]);return {cells:entries,occlusionCells:height?[...new Set(entries.map(([index])=>Math.floor(Math.floor(index/512)/2)*256+Math.floor(index%512/2)))].sort((a,b)=>a-b):[],occlusionHeight:height};
}

export function temporaryRecord(definition,options,id,frame){
 const footprint=temporaryFootprint(definition,options);
 if(typeof definition.id!=="string"||definition.id.length!==4||!integer(definition.hpHundredths,1)||!textures(definition.replaceableTextures??{})||!integer(options.source)||!integer(options.durationMs,1)||!integer(options.scaleBasisPoints,1)||!integer(options.variation)||!integer(id,1,Number.MAX_SAFE_INTEGER-1)||!integer(frame))throw Error("Temporary destructible requires original HP/type/texture metadata and integer identity, source, lifetime, scale and variation");
 const until=frame+Math.ceil(options.durationMs/50);if(!integer(until,frame+1))throw Error("Temporary destructible deadline exceeds the fixed frame range");
 return {id,type:definition.id,model:definition.model??null,source:options.source,x:options.x,y:options.y,facingMilliDegrees:options.facingMilliDegrees,scaleBasisPoints:options.scaleBasisPoints,variation:options.variation,created:frame,until,removal:"RemoveDestructable",hp:definition.hpHundredths,maxHp:definition.hpHundredths,tree:String(definition.nativeFields?.targType??"").split(",").includes("tree"),diedAt:null,killedBy:null,replaceableTextures:structuredClone(definition.replaceableTextures??{}),...vertexColor(definition),...footprint};
}

export function temporaryState(state){
 if(state===undefined||state===null)return {schema:2,epoch:0,entries:[]};
 if(state.schema===1&&integer(state.epoch)&&Array.isArray(state.entries)&&state.entries.length===0)return {schema:2,epoch:state.epoch,entries:[]};
 if(state.schema!==2||!integer(state.epoch)||!Array.isArray(state.entries))throw Error("Temporary destructible schema2 requires original HP/type metadata; only empty legacy schema1 is supported");
 const ids=new Set(),entries=[];
 for(const value of state.entries){
  if(!value||!integer(value.id,1)||ids.has(value.id)||typeof value.type!=="string"||value.type.length!==4||value.model!==null&&typeof value.model!=="string"||!integer(value.source)||!integer(value.x,minimum,maximum)||!integer(value.y,minimum,maximum)||!Number.isSafeInteger(value.facingMilliDegrees)||!integer(value.scaleBasisPoints,1)||!integer(value.variation)||!integer(value.created)||!integer(value.until,value.created+1)||value.removal!=="RemoveDestructable"||!integer(value.occlusionHeight,0,8192)||!integer(value.maxHp,1)||!integer(value.hp,0,value.maxHp)||typeof value.tree!=="boolean"||!textures(value.replaceableTextures)||!Array.isArray(value.cells)||!Array.isArray(value.occlusionCells))throw Error("Invalid or duplicate temporary destructible checkpoint entry");
  if(value.hp===0?!integer(value.diedAt,value.created,value.until)||!integer(value.killedBy):value.diedAt!==null||value.killedBy!==null)throw Error("Temporary destructible HP/death metadata differs");
  let previous=-1;for(const pair of value.cells){if(!Array.isArray(pair)||pair.length!==2||!integer(pair[0],previous+1,512*512-1)||!integer(pair[1],1,255))throw Error("Invalid temporary destructible checkpoint footprint");previous=pair[0];}
  previous=-1;for(const index of value.occlusionCells){if(!integer(index,previous+1,256*256-1))throw Error("Invalid temporary destructible checkpoint occlusion");previous=index;}
  vertexColor(value);
  ids.add(value.id);entries.push(structuredClone(value));
 }
 return {schema:2,epoch:state.epoch,entries:entries.sort((a,b)=>a.id-b.id)};
}

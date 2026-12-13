import {hasScoreboard,openingGold,openingSeconds}from "../shared/opening.mjs";

const frameMs=50;
const family='"DotA Master","Warcraft",serif';
const pixels=value=>value+"px";
const number=value=>Number.isFinite(value)?Math.max(0,Math.trunc(value)):0;
const seconds=frames=>Math.floor(Math.max(0,frames)*frameMs/1000);
const timer=(unit,frame)=>unit?.hp===0?seconds((unit.respawn??0)-frame):0;

function clockSeconds(match,clock){
 if(match.draft?.opening)return openingSeconds(match);
 if(match.phase!=="picking")return seconds(match.frame-match.started);
 const elapsed=match.frame*frameMs;
 if(elapsed<clock.initialPeriodMs)return 0;
 const lobby=elapsed-clock.modeSeconds*1000;
 if(lobby<0)return number(clock.initialSeconds-Math.floor(elapsed/clock.initialPeriodMs)*clock.initialPeriodMs/1000);
 if(lobby<clock.lobbyPeriodMs)return 0;
 return number(clock.lobbySeconds-Math.floor(lobby/clock.lobbyPeriodMs)*clock.lobbyPeriodMs/1000);
}

function resourceValues(match,actor,panel){
 const local=Number.isInteger(actor)&&actor>=0&&actor<match.players.length;
 const elapsed=clockSeconds(match,panel.clock);
 const timed=match.draft?.opening;
 const showBoard=local&&(timed?hasScoreboard(match):match.phase!=="picking"||match.frame*frameMs>=panel.clock.modeSeconds*1000);
 const gold=local?(timed?openingGold(match,actor):number(match.hero(actor)?.gold??panel.goldPool)):null;
 return {minutes:Math.floor(elapsed/panel.clock.minuteSeconds),seconds:elapsed%panel.clock.minuteSeconds,version:panel.version,
  gold,showBoard};
}

function scoreboard(match,actor,expanded,values){
 if(!values.showBoard)return {...values,title:[],teams:[]};
 const team=match.teamOf(actor),board=match.data.topPanel.board;
 return {...values,title:titleParts(match,match.hero(actor),team,board,values.gold),teams:expanded?teamRows(match,team,board):[]};
}

function teamOrder(match,team){
 return match.players.filter(player=>player&&player.team===team).sort((a,b)=>a.playerColor-b.playerColor||a.actor-b.actor);
}

function titleParts(match,hero,team,board,gold){
 const parts=[],colors=board.colors;
 for(const side of [1-team,team]){
  const waiting=teamOrder(match,side).filter(unit=>timer(unit,match.frame)>0);
  if(!waiting.length)continue;
  const identity=side===team?"allied":"enemy",color=colors[identity];
  parts.push({text:"["+board[identity]+" ",color});
  for(const [index,unit]of waiting.entries()){
   if(index)parts.push({text:"| ",color:colors.allied});
   parts.push({text:String(timer(unit,match.frame)).padStart(2,"0")+" ",color:board.playerColors[unit.playerColor]});
  }
  parts.push({text:"] ",color});
 }
 const [kills,deaths,assists,lastHits,denies,reliable]=board.fields.map(field=>number(field==="reliableGold"?hero?.skillState?.buyback?.reliableGold:hero?.[field]));
 parts.push({text:" ("+kills+"/"+deaths+"/"+assists+" - "+lastHits+"/"+denies+" - ",color:colors.title});
 parts.push({text:String(Math.min(reliable,gold)),color:colors.reliable});
 parts.push({text:" )",color:colors.title});
 return parts;
}

function teamRows(match,team,board){
 return board.teams.map((name,side)=>{
  const members=teamOrder(match,side).map(unit=>{
   const native=match.data.heroes[unit.key];
   const privateStats=team===unit.team;
   return {actor:unit.actor,name:unit.playerName??unit.properName??native.name,icon:native.icon,color:board.playerColors[unit.playerColor],
    kills:number(unit.kills),deaths:number(unit.deaths),assists:number(unit.assists),level:unit.level,respawn:timer(unit,match.frame),
    gold:privateStats?(match.draft?.opening?openingGold(match,unit.actor):number(unit.gold)):null,cooldown:privateStats?seconds((unit.cooldowns?.[3]??0)-match.frame):null};
  });
  const sum=field=>members.reduce((value,member)=>value+member[field],0);
  return {name,color:board.playerColors[side*6],kills:match.factionKills?.[side]??sum("kills"),deaths:match.factionKills?.[1-side]??sum("deaths"),members};
 });
}

function element(parent,tag,style){
 const node=document.createElement(tag);
 Object.assign(node.style,style);
 parent.append(node);
 return node;
}

function texture(assets,path){
 return assets.bytes.has(path)?assets.image(path):null;
}

export function drawBackdrop(assets,board,canvas,width,height,path){
 const border=texture(assets,board.border),background=texture(assets,path);
 canvas.width=Math.round(width);canvas.height=Math.round(height);
 if(!background||!border)return;
 const context=canvas.getContext("2d");
 const inset=board.inset,size=border.height,corner=Math.min(board.corner,width/2,height/2);
 context.drawImage(background,inset,inset,width-inset*2,height-inset*2);
 const w=width-corner*2,h=height-corner*2;
 for(const [slice,x,y,dx,dy]of [[4,0,0,corner,corner],[5,width-corner,0,corner,corner],[6,0,height-corner,corner,corner],[7,width-corner,height-corner,corner,corner],[0,0,corner,corner,h],[1,width-corner,corner,corner,h]]){
  if(dy>0)context.drawImage(border,slice*size,0,size,size,x,y,dx,dy);
 }
 if(w>0)for(const [slice,x]of [[2,0],[3,height-corner]]){
  context.save();
  context.translate(width-corner,x);context.rotate(Math.PI/2);
  context.drawImage(border,slice*size,0,size,size,0,0,corner,w);
  context.restore();
 }
}

function backdrop(parent,assets,board,width,height,path){
 const node=element(parent,"canvas",{position:"absolute",inset:"0",width:"100%",height:"100%",pointerEvents:"none"});
 node.setAttribute("aria-hidden","true");
 drawBackdrop(assets,board,node,width,height,path);
 return node;
}

function placeIcon(parent,assets,path,size,styles={}){
 const source=texture(assets,path);
 if(!source)return;
 const node=element(parent,"canvas",{width:pixels(size),height:pixels(size),...styles});
 node.width=source.width;node.height=source.height;
 node.dataset.source=path;node.setAttribute("aria-hidden","true");
 node.getContext("2d").drawImage(source,0,0);
}

function label(parent,text,color,style={}){
 const node=element(parent,"span",{color,...style});
 node.textContent=text;
 return node;
}

function renderTable(parent,assets,panel,teams){
 const board=panel.board,columns=board.columns,colors=board.colors;
 const rowHeight=board.fontSize+board.inset/2,rows=1+teams.reduce((count,team)=>count+1+team.members.length,0);
 const height=rowHeight*rows+2*board.inset;
 const width=columns.reduce((total,value)=>total+value,0)+board.inset*4;
 const table=element(parent,"div",{position:"absolute",right:"0",top:pixels(board.buttonSize-board.overlap),width:pixels(width),height:pixels(height),fontSize:pixels(panel.bar.fontSize),lineHeight:pixels(rowHeight)});
 backdrop(table,assets,board,width,height,board.background);
 const grid=element(table,"div",{position:"absolute",top:pixels(board.inset),left:pixels(board.inset*2),display:"grid",gridTemplateColumns:columns.map(pixels).join(" "),gridAutoRows:pixels(rowHeight),whiteSpace:"nowrap"});
 const cell=(text,color,align="center")=>label(grid,String(text),color,{textAlign:align,overflow:"hidden",textOverflow:"ellipsis"});
 const costs=[colors.allied,colors.title,colors.kills,colors.deaths,colors.assists];
 cell("",colors.allied);
 for(const [index,text]of board.headers.entries())cell(text,costs[index]);
 placeIcon(cell("",colors.reliable),assets,panel.icons[0].path,rowHeight);
 for(const team of teams){
  cell(team.name,team.color,"left");cell("",team.color);cell("",team.color);
  cell(team.kills,colors.kills);cell(team.deaths,colors.deaths);cell("",team.color);cell("",team.color);
  for(const player of team.members){
   const name=cell("",player.color,"left");
   placeIcon(name,assets,player.icon,rowHeight,{verticalAlign:"top"});
   label(name," "+player.name,player.color);
   if(player.respawn)label(name," ("+player.respawn+")",player.gold===null?colors.enemy:colors.allied);
   cell(player.cooldown||"",player.color);cell(player.level,colors.title);
   cell(player.kills,colors.kills);cell(player.deaths,colors.deaths);cell(player.assists,colors.assists);
   cell(player.gold??"",colors.reliable,"right");
  }
 }
 return width;
}

export class TopPanel{
 constructor(root,assets){
  this.assets=assets;
  this.resources=root.querySelector(".dota-resources");
  this.time=root.querySelector(".dota-match-time");
  this.score=root.querySelector(".dota-score");
  this.expanded=false;
 }

 static view(match,actor,expanded=false){
  return scoreboard(match,actor,expanded,resourceValues(match,actor,match.data.topPanel));
 }

 mount(panel){
  if(this.font)document.fonts.delete(this.font);
  this.boardKey=null;this.signature=null;
  this.panel=panel;
  const bar=panel.bar;
  const bytes=this.assets.bytes.get(panel.font.file);
  if(bytes){
   this.font=new FontFace("DotA Master",bytes);
   document.fonts.add(this.font);
   this.font.load().catch(error=>{this.fontError=String(error);});
  }
  for(const node of [this.resources,this.time]){
   node.replaceChildren();
   Object.assign(node.style,{position:"absolute",top:"0",left:"0",width:"0",height:"0",pointerEvents:"none",fontFamily:family,fontSize:pixels(bar.fontSize),lineHeight:pixels(bar.textHeight),whiteSpace:"pre"});
  }
  this.score.replaceChildren();
  this.score.setAttribute("aria-label","对局统计");
  Object.assign(this.score.style,{position:"absolute",top:pixels(bar.height),right:"0",pointerEvents:"none",whiteSpace:"pre",fontFamily:family,fontSize:pixels(panel.board.fontSize)});
  for(const [index,icon]of panel.icons.entries())placeIcon(this.resources,this.assets,icon.path,icon.size,{position:"absolute",top:pixels(icon.top),left:"calc("+pixels(icon.left)+" + var(--dota-extra, 0px) * "+(4+index)+" / 8)"});
  this.labels=bar.right.map((right,index)=>{
   const target=index===1||index===2?this.time:this.resources;
   const node=label(target,"","#fff",{position:"absolute",top:pixels(bar.top),right:"calc("+pixels(right-1600)+" - var(--dota-extra, 0px) * "+(index===3?15:10+index*2)+" / 16)",textAlign:index===3?"center":"right",width:pixels(bar.versionWidth)});
   node.dataset.resource=["gold","minutes","seconds","version"][index];
   return node;
  });
 }

 drawBoard(view){
  const {score,panel,assets,expanded}=this,board=panel.board;
  score.replaceChildren();
  score.hidden=!view.showBoard;
  if(!view.showBoard)return;
  const total=view.title.reduce((count,part)=>count+part.text.length,0);
  const titleWidth=total*board.fontSize/2+2*board.inset;
  const tableWidth=expanded?renderTable(score,assets,panel,view.teams):0;
  const width=Math.max(tableWidth,titleWidth+board.buttonSize-board.overlap);
  score.style.width=pixels(width);score.style.height=pixels(board.buttonSize);
  const head=element(score,"div",{position:"absolute",inset:"0 "+pixels(board.buttonSize-board.overlap)+" 0 0",textAlign:"center",lineHeight:pixels(board.buttonSize)});
  backdrop(head,assets,board,width-board.buttonSize+board.overlap,board.buttonSize,board.background);
  for(const part of view.title)label(head,part.text,part.color,{position:"relative"});
  const arrow=element(score,"button",{position:"absolute",top:"0",right:"0",width:pixels(board.buttonSize),height:pixels(board.buttonSize),background:"none",border:"0",padding:"0",pointerEvents:"auto"});
  arrow.type="button";
  arrow.setAttribute("aria-label",expanded?"收起计分板":"展开计分板");
  arrow.setAttribute("aria-expanded",String(expanded));
  backdrop(arrow,assets,board,board.buttonSize,board.buttonSize,expanded?board.up:board.down);
  arrow.onclick=event=>{
   event.stopPropagation();
   this.expanded=!this.expanded;
   this.boardKey=null;
   this.update(this.match,this.actor);
   score.querySelector("button")?.focus({preventScroll:true});
  };
 }

 update(match,actor){
  const panel=match.data?.topPanel;
  if(!panel)return;
  if(this.panel!==panel)this.mount(panel);
  if(this.round!==match.round||this.actor!==actor){
   this.expanded=false;this.boardKey=null;this.round=match.round;
  }
  this.match=match;this.actor=actor;
  const current=resourceValues(match,actor,panel);
  const values=[current.gold??"",current.minutes,current.seconds,current.version];
  for(const [index,node]of this.labels.entries()){
   const value=String(values[index]);
   if(node.textContent!==value)node.textContent=value;
  }
  const timeLabel=values[1]+" 分 "+values[2]+" 秒";
  if(timeLabel!==this.timeLabel){this.time.setAttribute("aria-label",timeLabel);this.timeLabel=timeLabel;}
  const boardKey=match.phase+":"+current.showBoard+":"+Math.floor(match.frame*frameMs/panel.board.intervalMs);
  if(this.boardKey===boardKey)return;
  this.boardKey=boardKey;
  const view=scoreboard(match,actor,this.expanded,current);
  const signature=JSON.stringify([view.showBoard,this.expanded,view.title,view.teams]);
  if(signature===this.signature)return;
  this.signature=signature;
  this.drawBoard(view);
 }

 destroy(){
  if(this.font)document.fonts.delete(this.font);
  this.resources.replaceChildren();this.time.replaceChildren();this.score.replaceChildren();
  this.match=null;this.panel=null;this.font=null;
 }
}

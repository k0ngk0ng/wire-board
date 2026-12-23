import {createElement,useEffect,useRef,useState} from "react";
import {defineGame} from "../../../web/src/game-api/module";
import {api} from "../../../web/src/ui/board-host";
import {deliveryManifest,deliveryResources} from "./delivery.mjs";
import {mergeRoomViews,roomViewsSince} from "./hosted-session.mjs";
import catalog from "./room-catalog.mjs";
import maps from "../shared/maps.json" with {type:"json"};
import publishedImages from "../../../web/src/ui/published-images.json" with {type:"json"};
import html from "./index.html?raw";
import "./room.css";

function roomBoard(props){
 const latest=useRef(props);latest.current=props;const frame=useRef(null),active=useRef(false),serial=useRef(-1),channel=useRef(""),[page,setPage]=useState(""),[failure,setFailure]=useState(""),[protectedAreas,setProtectedAreas]=useState([]);
 function send(type,value,id,error){frame.current?.contentWindow?.postMessage({starcraft:channel.current,type,value,id,error},location.origin);}
 function forward(){const {room,data,inputWindow,audioEnabled}=latest.current;send("transport",{connected:active.current&&(inputWindow??0)>0&&!room.loading&&room.status==="playing",enabled:audioEnabled!==false,fullscreen:Boolean(frame.current?.closest("[data-room-fullscreen]"))});for(const view of roomViewsSince(data,serial.current)){send("view",view);serial.current=view.serial;}}
 useEffect(()=>{
  let mounted=true;const id=crypto.randomUUID();channel.current=id;active.current=false;serial.current=-1;setFailure("");const key=props.room.id+":"+props.room.matchId,delivery=deliveryManifest(key,props.room.options?.map??"heartbreak-ridge");
  const handler=async event=>{
   if(!mounted||event.source!==frame.current?.contentWindow||event.origin!==location.origin||event.data?.starcraft!==id)return;
   const {type,value,id:requestId}=event.data;
   try{
    let result;
    if(type==="config")result={...await delivery,actor:latest.current.room.spectating?-1:latest.current.room.you};
    else if(type==="sync")result=(await api("/rooms/"+encodeURIComponent(latest.current.room.id)+"/sync")).data;
    else if(type==="operation")result=await latest.current.act(value);
    else if(type==="command")result=await latest.current.command(value.type,{enabled:value.enabled});
    else if(type==="audio"){
     if(!["prepare","transient","effect","stop"].includes(value?.method)||!Array.isArray(value.args))throw Error("音频消息无效");result=await latest.current.audio[value.method](...value.args);
    }else if(type==="progress"){latest.current.onLoadProgress?.(Math.min(99,Math.floor(value.loaded*100/Math.max(1,value.total))),"星际争霸原版资源",value);}
    else if(type==="layout"){if(!Array.isArray(value)||value.length>12||value.some(rect=>!Array.isArray(rect)||rect.length!==4||rect.some(number=>!Number.isSafeInteger(number)||number<0||number>1000000)))throw Error("战场控件布局无效");setProtectedAreas(value);}
    else if(type==="ready"){active.current=true;forward();latest.current.onLoadProgress?.(100,"战场已就绪",{loaded:(await delivery).assetBytes,total:(await delivery).assetBytes});latest.current.onReady?.();}
    else if(type==="escape")document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));
    else if(type==="error"){setFailure(String(value));latest.current.onLoadError?.(String(value));}
    if(requestId!==undefined&&mounted)send("reply",result??true,requestId);
   }catch(error){if(mounted)send("reply",null,requestId,error instanceof Error?error.message:String(error));}
  };
  window.addEventListener("message",handler);
  void delivery.then(data=>{if(!mounted)return;const attribute=value=>String(value).replaceAll("&","&amp;").replaceAll('"',"&quot;");let document=html.replace(/<link[^>]+stylesheet[^>]*>/g,"").replace(/<script[^>]*>[\s\S]*?<\/script>/g,"");document=document.replace("</head>",'<link rel="stylesheet" href="'+attribute(data.runtime.css.url)+'" crossorigin="anonymous"></head>').replace("<body>",'<body data-sc-channel="'+id+'" data-sc-parent-origin="'+attribute(location.origin)+'">').replace("</body>",'<script type="module" crossorigin="anonymous" src="'+attribute(data.runtime.bootstrap.url)+'"></script></body>');setPage(document);}).catch(error=>{if(mounted){setFailure(String(error));props.onLoadError?.(String(error));}});
  return()=>{mounted=false;active.current=false;window.removeEventListener("message",handler);latest.current.audio.stop();};
 },[props.room.id,props.data?.epoch,props.room.you,props.room.spectating]);
 useEffect(forward,[props.data,props.inputWindow,props.busy,props.room.loading,props.room.status,props.room.seats,props.audioEnabled]);
 useEffect(()=>{if(!page)return;const observer=new MutationObserver(forward),surface=frame.current?.closest("[data-game-fullscreen-surface]");if(surface)observer.observe(surface,{attributes:true,attributeFilter:["data-room-fullscreen"]});forward();return()=>observer.disconnect();},[page]);
 return createElement("div",{className:"sc-room"},failure?createElement("div",{role:"alert"},failure):page?createElement("iframe",{ref:frame,srcDoc:page,className:"sc-room-frame",title:"星际争霸战场",allow:"fullscreen; autoplay","data-game-focus":true}):null,...protectedAreas.map((rect,index)=>createElement("div",{key:index+":"+rect.join(","),className:"sc-room-protected","aria-hidden":true,"data-chat-protected":true,"data-fullscreen-protected":true,style:{left:rect[0]/64,top:rect[1]/64,width:rect[2]/64,height:rect[3]/64}})));
}
function rules(){return createElement("div",null,createElement("p",null,"按地图开放 2 至 8 席。Big Game Hunters 支持 8 席，Lost Temple（iCCup 2.4）支持 4 席。开局前选择种族与同盟，同队共享视野，分别控制单位与经济。建立矿物和瓦斯经济，生产部队，摧毁敌方建筑。失去全部建筑或投降的席位败北，最后存活的同盟获胜。选择工人后右键水晶采矿，B／V 打开建造页。人族由 SCV 施工，神族需要水晶塔供能，探机启动折跃后可继续其他操作；虫族使用工蜂和幼虫。"),createElement("p",null,"PC 左键选择与拖框，右键下令，Shift 追加，Ctrl 加数字保存编队。全屏时贴边移屏。手机轻点选择再点目标，单指平移，双指缩放。快捷键显示在命令提示中。F10 或右上角菜单可以投降。电脑与托管管理采矿、扩张、科技和作战，按己方视野侦察；取消托管后继续手动操作。托管、音量、全屏和结算使用平台入口。"));}
function resizeOptions(value,capacity){const selected=maps[value?.map]?.slots>=capacity?value.map:Object.keys(maps).find(id=>maps[id].slots>=capacity);return {map:selected,races:Array.from({length:capacity},(entry,index)=>["terran","protoss","zerg"].includes(value?.races?.[index])?value.races[index]:"terran"),teams:Array.from({length:capacity},(entry,index)=>Number.isSafeInteger(value?.teams?.[index])&&value.teams[index]>=0&&value.teams[index]<8?value.teams[index]:index)};}
function mapChoice(value,capacity,disabled,onChange){return createElement("div",{className:"sc-room-options"},createElement("label",null,"地图",createElement("select",{"aria-label":"地图",value:value.map,disabled,onChange:event=>onChange(event.target.value)},...Object.entries(maps).filter(([id,entry])=>entry.slots>=capacity).map(([id,entry])=>createElement("option",{key:id,value:id},entry.name+" · "+entry.slots+" 人")))));}
function options(props){const value=resizeOptions(props.value,props.capacity);return mapChoice(value,props.capacity,props.disabled,map=>props.onChange({...value,map}));}
function preparation(props){return mapChoice(props.options,props.room.capacity,props.busy||!props.host,map=>props.prepare({type:"map",map}));}
function waitingSeats(props){return createElement("div",{className:"sc-room-seats"},...Array.from({length:props.room.capacity},(value,index)=>{const seat=props.room.seats[index],editable=!props.busy&&(index===props.room.you&&!props.room.spectating||props.host&&seat?.bot),choices=seat?createElement("div",{className:"sc-room-choices"},createElement("select",{"aria-label":"种族",value:props.options.races[index],disabled:!editable,onChange:event=>props.prepare({type:"race",seat:index,race:event.target.value})},...[["terran","人族"],["protoss","神族"],["zerg","虫族"]].map(([value,label])=>createElement("option",{key:value,value},label))),createElement("select",{"aria-label":"同盟",value:props.options.teams?.[index]??index,disabled:!editable,onChange:event=>props.prepare({type:"team",seat:index,team:Number(event.target.value)})},...Array.from({length:8},(value,team)=>createElement("option",{key:team,value:team},team+1+" 队")))):null;return createElement("div",{key:index},props.renderSeat(index,choices));}));}
function startBlockReason(room,value){if(new Set(room.seats.map((seat,index)=>value.teams?.[index]??index)).size<2)return "至少需要两个敌对阵营";}
export default defineGame({...catalog,Board:roomBoard,Rules:rules,Options:options,Preparation:preparation,WaitingSeats:waitingSeats,resizeOptions,startBlockReason,preparationOwnsOptions:true,defaultOptions:{map:"heartbreak-ridge",races:["terran","terran"],teams:[0,1]},mergeStreamData:mergeRoomViews,mergeStreamDataOnState:true,isHostControl:action=>["hostFrame","hostClaim","hostResult"].includes(action.type),resources:()=>["/"+publishedImages["/game-covers/starcraft.png"].replace(/^bga[/]/,"")],residentResources:room=>deliveryResources(room.id+":"+room.matchId,room.options?.map??"heartbreak-ridge"),assetLoading:"board",asyncBoard:true,viewportFit:true,fullscreenToolbarOverlay:true});

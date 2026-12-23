import {BroodWarMatch} from "../shared/match.mjs";
import {BrowserHost} from "../shared/hosting.mjs";
import {tickMillis} from "../shared/catalog.mjs";

let host,timer;
self.onmessage=event=>{
 try{
  if(event.data.type==="open"){
   clearInterval(timer);const {map,state,view}=event.data;host=new BrowserHost(BroodWarMatch.restore(map,state),view);self.postMessage({type:"ready"});timer=setInterval(()=>{if(host.game.winner!==null){clearInterval(timer);return;}self.postMessage(host.step(2));},2*tickMillis);
  }else if(event.data.type==="order")host.order(event.data.request);
 }catch(error){self.postMessage({type:"error",error:error instanceof Error?error.message:String(error)});}
};

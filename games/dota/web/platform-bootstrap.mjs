const id=document.body.dataset.dotaChannel;
const hostOrigin=document.body.dataset.dotaParentOrigin;
const queue=[];
let listener,configured=false;
window.dotaPlatform={
 manifestURL:"",
 send(type,value){parent.postMessage({dota:id,type,value},hostOrigin);},
 listen(callback){listener=callback;while(queue.length)callback(queue.shift());},
 blocked(){return !window.dotaPlatform.enabled;},
};
window.addEventListener("message",event=>{
 if(event.source!==parent||event.origin!==hostOrigin||event.data?.dota!==id)return;
 const message=event.data;
 if(message.type==="config"){
  if(configured)return;configured=true;
  Object.assign(window.dotaPlatform,message.value);
  import(message.value.manifest.runtime.js.url).catch(error=>window.dotaPlatform.send("error",String(error)));
  return;
 }
 if(message.type==="enabled"){window.dotaPlatform.enabled=message.value;return;}
 if(listener)listener(message);else queue.push(message);
});
window.dotaPlatform.send("hello");

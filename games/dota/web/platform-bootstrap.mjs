const id=document.body.dataset.dotaChannel;
const hostOrigin=document.body.dataset.dotaParentOrigin;
const queue=[];
const soundPreparations=new Map();
let listener,configured=false;
window.dotaPlatform={
 manifestURL:"",
 send(type,value){parent.postMessage({dota:id,type,value},hostOrigin);},
 listen(callback){listener=callback;while(queue.length)callback(queue.shift());},
 blocked(){return !window.dotaPlatform.enabled;},
 prepareSound(key,source){
  if(soundPreparations.has(key))return soundPreparations.get(key).promise;
  let resolve;const promise=new Promise(done=>{resolve=done;});
  const timeout=setTimeout(()=>{resolve(false);soundPreparations.delete(key);},30000);
  soundPreparations.set(key,{promise,resolve,timeout});window.dotaPlatform.send("sound-register",{key,source});return promise;
 },
};
window.addEventListener("message",event=>{
 if(event.source!==parent||event.origin!==hostOrigin||event.data?.dota!==id)return;
 const message=event.data;
 if(message.type==="sound-prepared"){
  const task=soundPreparations.get(message.value?.key);
  if(task){clearTimeout(task.timeout);task.resolve(message.value.ready===true);}return;
 }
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

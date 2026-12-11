import {OperationStream}from "./synchronization.mjs";
import {encodeOperation,decodeOperation,decodeOperations}from "../shared/movement.mjs";

export class PlatformStream extends OperationStream {
  connect() {
    this.platform=window.dotaPlatform;
    this.queue=[];
    this.socket={readyState:1,send:(bytes)=>{
      if(typeof bytes==="string"){
        if(bytes==="checkpoint")this.platform.send("sync");
        else if(bytes==="control")this.onRejected?.("当前页面没有该席位的操作权限");
      }else{
        const op=decodeOperation(bytes);
        this.platform.send("operation",{type:"operation",epoch:this.epoch,sequence:op.sequence,command:op.type,arg:op.arg,target:op.target,x:op.x,y:op.y,...(op.unit?{unit:op.unit}:{})});
      }
    }};
    this.platform.listen((message)=>{
      if(message.type==="checkpoint"){
        const data=message.value;
        this.epoch=data.epoch;
        this.installCheckpoint({actor:data.actor,state:data.state,mode:"duel",tickMs:50,identity:data.identity,token:""});
        const pending=this.queue;this.queue=[];
        for(const view of pending)this.receiveView(view);
      }
      if(message.type==="view")this.receiveView(message.value);
      if(message.type==="error"){if(!this.state)this.reject(Error(message.value));else this.onRejected?.(message.value);}
      if(message.type==="rejected"){
        this.unconfirmed=[];this.prediction=null;
        this.sequence=this.state?.sequences[this.actor]??0;
        this.onRejected?.(message.value);
      }
    });
    this.platform.send("sync");
  }

  receiveView(view) {
    if(!this.state){if(this.queue.length<512)this.queue.push(view);return;}
    if(view.epoch!==this.epoch || view.recover){this.recover();return;}
    for(const op of decodeOperations(Uint8Array.from(atob(view.operations??""),c=>c.charCodeAt(0)))){
      if(op.sequence<=this.state.sequences[op.actor])continue;
      this.receive(encodeOperation(op));
      if(op.actor===this.actor)this.sequence=Math.max(this.sequence,op.sequence);
    }
    if(view.frame<this.anchor.frame)return;
    this.receive(encodeOperation({type:"clock",actor:255,frame:view.frame,sequence:parseInt(view.checksum,16)}));
    this.automated=view.automated??[];
  }

  send(type,fields={}) {
    if(this.platform.blocked() || this.automated?.[this.actor]){
      this.onRejected?.(this.automated?.[this.actor]?"当前由电脑托管，请先取消托管":"实时连接尚未就绪");
      return false;
    }
    return super.send(type,fields);
  }
}

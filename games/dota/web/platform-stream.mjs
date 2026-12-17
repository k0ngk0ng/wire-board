import {HostedSession}from "./hosted-session.mjs";
import { OperationStream } from "./synchronization.mjs";
import {
  encodeOperation,
  decodeOperation,
  decodeOperations,
} from "../shared/movement.mjs";

const maxBufferedViews = 512;

function platformAction(epoch, op) {
  const action = {
    type: "operation",
    epoch,
    sequence: op.sequence,
    command: op.type,
  };
  for (const field of ["arg", "target", "unit", "x", "y"]) {
    if (op[field]) action[field] = op[field];
  }
  if (op.queue) action.queue = true;
  return action;
}

function pendingOperations(view, count, sequences) {
  if (count === 0) return [];
  if (view.recover || !view.operations || count > maxBufferedViews) return null;

  let operations;
  try {
    const bytes = Uint8Array.from(atob(view.operations), (c) =>
      c.charCodeAt(0),
    );
    operations = decodeOperations(bytes);
  } catch {
    return null;
  }
  if (operations.length < count) return null;
  const missing = operations.slice(-count);
  const expected = [...sequences];
  for (const op of missing) {
    if (op.actor >= expected.length || op.sequence !== expected[op.actor] + 1)
      return null;
    expected[op.actor] = op.sequence;
  }
  return missing;
}

export class PlatformStream extends OperationStream {
  connect() {
    this.platform = window.dotaPlatform;
    this.queue = [];
    this.socket = {
      readyState: WebSocket.OPEN,
      send: (bytes) => {
        if (bytes === "checkpoint") {
          this.platform.send("sync");
        } else if (bytes === "control") {
          this.onRejected?.("当前页面没有该席位的操作权限");
        } else {
          this.platform.send(
            "operation",
            platformAction(this.epoch, decodeOperation(bytes)),
          );
        }
      },
    };
    this.platform.listen(({ type, value }) => {
      if(type==="transport"){
       this.transport=value;
       if(this.hosted){
        this.hosted.latency=value.latency;
        this.hosted.transport(value.connected);
       }
      }
      if (type === "checkpoint") this.restoreView(value);
      if (type === "view") this.receiveView(value);
      if (type === "error") {
        if (!this.state) this.reject(Error(value));
        else {
          this.retrySync = this.recovering;
          this.onRejected?.(value);
        }
      }
      if (type === "rejected") {
        if(this.hosted){this.hosted.resync("rejected-input",true);return;}
        this.unconfirmed = [];
        this.prediction = null;
        this.recover("rejected-input");
        this.onRejected?.(value);
      }
    });
    this.platform.send("sync");
  }

  restoreView(data) {
    if(data.hosted){
      if(this.hosted?.resume(data))return;
      this.hosted=new HostedSession(this);
      this.hosted.connected=this.transport?.connected===true;
      this.hosted.latency=this.transport?.latency;
      this.hosted.restore(data).catch(error=>{
       if(!this.state)this.reject(error);
       else{this.onRejected?.(error.message);this.retrySync=true;}
      });
      return;
    }
    this.installCheckpoint({
      actor: data.actor,
      state: data.state,
      mode: "duel",
      tickMs: 50,
      identity: data.identity,
      token: "",
    });
    this.epoch = data.epoch;
    this.revision = data.revision;
    this.retrySync = false;
    const buffered = this.queue;
    this.queue = [];
    for (const view of buffered) {
      if (view.epoch === this.epoch) this.receiveView(view);
    }
  }

  receiveView(view) {
    if (!this.state || this.recovering) {
      if (this.queue.length === maxBufferedViews) this.queue.shift();
      this.queue.push(view);
      if (this.retrySync) {
        this.retrySync = false;
        this.platform.send("sync");
      }
      return;
    }
    if(this.hosted){
      try{this.hosted.accept(view);}
      catch{this.recover("invalid-relay",view.frame);}
      return;
    }
    if (view.epoch !== this.epoch) {
      this.recover("epoch-change");
      return;
    }
    const current = this.revision ?? 0;
    const revision = view.revision ?? current;
    if (revision < current) return;
    const missing = pendingOperations(
      view,
      revision - current,
      this.state.sequences,
    );
    if (!Number.isSafeInteger(revision) || !missing) {
      this.recover("revision-gap",view.frame);
      return;
    }
    for (const op of missing) {
      this.receive(encodeOperation(op));
      if (this.recovering) return;
      if (op.actor === this.actor)
        this.sequence = Math.max(this.sequence, op.sequence);
    }
    this.revision = revision;
    if (view.frame < this.anchor.frame) return;
    this.receive(
      encodeOperation({
        type: "clock",
        actor: 255,
        frame: view.frame,
        sequence: parseInt(view.checksum, 16),
      }),
    );
    this.automated = view.automated ?? [];
  }

  send(type, fields = {}) {
    if (this.platform.blocked() || this.automated?.[this.actor]) {
      this.onRejected?.(
        this.automated?.[this.actor]
          ? "当前由电脑托管，请先取消托管"
          : "实时连接尚未就绪",
      );
      return false;
    }
    if(this.hosted)return this.hosted.order(type,fields,platformAction);
    return super.send(type, fields);
  }

  update(time){
   if(this.hosted)return this.hosted.tick(time);
   super.update(time);
  }

  inspect(){
   const current=super.inspect();
   if(this.hosted)Object.assign(current,{host:this.hosted.host,term:this.hosted.term,revision:this.revision,confirmedChecksum:this.hosted.view?.checksum});
   return current;
  }
}

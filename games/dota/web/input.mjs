export class DotaInput {
  constructor(root, world, handlers) {
    this.root = root;
    this.world = world;
    this.canvas = world.canvas;
    this.viewport=world.viewport??root;
    this.handlers = handlers;
    this.points = new Map();
    this.keys = new Set();
    this.pointer = { x: 0, y: 0 };
    this.virtual = {
      x: this.canvas.clientWidth / 2,
      y: this.canvas.clientHeight / 2,
    };
    this.overGame = false;
    this.gestureUsed = false;
    this.pinch = null;
    this.hoverRevision = -1;
    this.touchTip = null;
    this.cursor = root.querySelector(".dota-cursor");
    this.installCursor();
    this.canvas.addEventListener("pointerdown", (event) => this.down(event));
    this.canvas.addEventListener("pointermove", (event) => this.move(event));
    this.canvas.addEventListener("pointerup", (event) => this.up(event));
    this.canvas.addEventListener("pointercancel", () => this.release());
    this.canvas.addEventListener("pointerleave", () => {
      if (!this.locked()) {
        this.overGame = false;
        this.handlers.hover(null);
      }
    });
    this.canvas.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        const point = this.coordinates(event);
        if(!this.inside(point))return;
        world.zoomAt(point.x, point.y, Math.exp(event.deltaY * 0.001));
      },
      { passive: false },
    );
    root.addEventListener("contextmenu", (event) => event.preventDefault());
    document.addEventListener("pointerlockchange", () => {
      root.dataset.pointerLocked = String(this.locked());
      this.cursor.hidden = !this.locked();
      this.release();
      this.placeCursor();
    });
    window.addEventListener("blur", () => this.release());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.release();
    });
    window.addEventListener("keydown", (event) => this.keydown(event));
    window.addEventListener("keyup", (event) => this.keys.delete(event.key));
    root.querySelector('[data-command="fullscreen"]').onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await this.viewport.requestFullscreen();
      } catch {
        handlers.feedback("浏览器未允许全屏");
      }
    };
    root.querySelector('[data-command="pointer-lock"]').onclick = async (
      event,
    ) => {
      try {
        if (this.locked()) document.exitPointerLock();
        else {
          this.virtual = event.detail
            ? this.coordinates(event)
            : {
                x: this.canvas.clientWidth / 2,
                y: this.canvas.clientHeight / 2,
              };
          await this.canvas.requestPointerLock();
        }
      } catch {
        handlers.feedback("浏览器未允许锁定鼠标");
      }
    };
    for (const [command, factor] of [
      ["zoom-in", 0.85],
      ["zoom-out", 1 / 0.85],
    ]) {
      root.querySelector('[data-command="' + command + '"]').onclick = () =>
        world.zoomAt(
          this.canvas.clientWidth / 2,
          this.canvas.clientHeight / 2,
          factor,
        );
    }
    root.querySelector('[data-command="camera-reset"]').onclick = () => {
      world.distance = 1650;
      world.resetCamera();
    };
    this.bindMinimap(root.querySelector(".dota-minimap"));
  }

  installCursor() {
    const image = this.world.assets.image("ui\\cursor\\nightelfcursor.blp");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    canvas.getContext("2d").drawImage(image, 0, 96, 32, 32, 0, 0, 32, 32);
    const url = canvas.toDataURL("image/png");
    this.root.style.setProperty(
      "--dota-cursor",
      'url("' + url + '") 8 0, default',
    );
    this.cursor.width = this.cursor.height = 32;
    this.cursor.getContext("2d").drawImage(canvas, 0, 0);
  }

  locked() {
    return document.pointerLockElement === this.canvas;
  }

  placeCursor() {
    const [x,y]=this.targeting?.hotspot??[8,0];
    this.cursor.style.left = this.virtual.x - x + "px";
    this.cursor.style.top = this.virtual.y - y + "px";
  }

  pinchPosition() {
    const [first, second] = this.points.values();
    return {
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
      distance: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y)),
    };
  }

  coordinates(event) {
    if (this.locked()) return { ...this.virtual };
    return this.world.framePoint(event.clientX,event.clientY);
  }

  inside(point){return this.world.containsFramePoint(point);}

  down(event) {
    const point = this.coordinates(event);
    if(!this.inside(point))return;
    if(this.points.size===0)this.gestureUsed=false;
    if(!this.locked())this.clientPointer={clientX:event.clientX,clientY:event.clientY};
    this.touchTip = null;
    this.pointer = point;
    this.overGame = event.pointerType !== "touch";
    this.points.set(event.pointerId, {
      ...point,
      start: point,
      button: event.button,
      type: event.pointerType,
    });
    if (!this.locked()) this.canvas.setPointerCapture(event.pointerId);
    if (this.points.size === 2) {
      this.pinch = this.pinchPosition();
      this.gestureUsed = true;
    }
  }

  move(event) {
    if (this.locked()) {
      const rect=this.canvas.getBoundingClientRect(),sx=rect.width?this.canvas.clientWidth/rect.width:0,sy=rect.height?this.canvas.clientHeight/rect.height:0;
      this.virtual.x = Math.max(
        0,
        Math.min(this.canvas.clientWidth - 1, Math.round((this.virtual.x + event.movementX*sx)*256)/256),
      );
      this.virtual.y = Math.max(
        0,
        Math.min(
          this.canvas.clientHeight - 1,
          Math.round((this.virtual.y + event.movementY*sy)*256)/256,
        ),
      );
      this.placeCursor();
    }
    else this.clientPointer={clientX:event.clientX,clientY:event.clientY};
    const point = this.coordinates(event);
    this.pointer = point;
    this.hoverRevision = -1;
    this.overGame = event.pointerType !== "touch";
    const previous = this.points.get(event.pointerId);
    if(!this.inside(point)){this.overGame=false;this.points.delete(event.pointerId);this.pinch=null;this.gestureUsed=this.points.size>0;this.handlers?.hover?.(null);return;}
    if (!previous) return;
    const dx = point.x - previous.x;
    const dy = point.y - previous.y;
    const scale=this.world.layout?.scale??this.canvas.getBoundingClientRect().width/this.canvas.clientWidth;
    const distance = Math.round(
      Math.hypot(point.x - previous.start.x, point.y - previous.start.y)*scale,
    );
    this.points.set(event.pointerId, { ...previous, ...point });
    if (this.points.size > 1) {
      const current = this.pinchPosition();
      if (this.pinch) {
        this.world.panByPixels(
          current.x - this.pinch.x,
          current.y - this.pinch.y,
        );
        this.world.zoomAt(
          current.x,
          current.y,
          this.pinch.distance / current.distance,
        );
      }
      this.pinch = current;
      this.gestureUsed = true;
      return;
    }
    if (previous.button !== 2 && (distance > 6 || this.gestureUsed)) {
      this.gestureUsed = true;
      this.world.panByPixels(dx, dy);
    }
  }

  up(event) {
    const previous = this.points.get(event.pointerId);
    const point = this.coordinates(event);
    this.points.delete(event.pointerId);
    this.pinch = null;
    if (!previous) return;
    if(!this.inside(point)){this.overGame=false;if(this.points.size===0)this.gestureUsed=false;return;}
    const clicked = !this.gestureUsed;
    if (this.points.size === 0) this.gestureUsed = false;
    if (!clicked) return;
    if (this.locked()) {
      const client=this.world.clientPoint(point.x,point.y);
      const button = document
        .elementFromPoint(client.x,client.y)
        ?.closest("button");
      if (button && this.root.contains(button)) {
        if (button.classList.contains("dota-minimap"))
          this.locateMinimap(client.x,client.y);
        else button.click();
        return;
      }
    }
    if (point.y >= this.canvas.clientHeight * 0.75) return;
    const object = this.world.pick(point.x, point.y);
    if (
      (event.button === 2 ||
        this.handlers.targetRequested() ||
        (event.pointerType === "touch" &&
          (!object ||
            object.groundItem ||
            (object.unit && object.unit.team !== this.world.battle?.actor)))) &&
      this.world.hero
    ) {
      const target = this.world.groundAt(point.x, point.y);
      if (target)
        this.handlers.move(target, event.timeStamp, object, event.button === 2);
    } else {
      this.handlers.select(object);
      if (event.pointerType === "touch" && object?.isTavern)
        this.touchTip = object;
      this.hoverRevision = -1;
    }
  }

  keydown(event) {
    if (event.target.closest?.("input,textarea,[contenteditable]")) return;
    if (
      ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
    ) {
      this.keys.add(event.key);
      event.preventDefault();
    }
    if (event.key === "Home" || event.key === " ") {
      if (event.key === " ") this.keys.add(" ");
      this.world.resetCamera();
      event.preventDefault();
    }
    if (!event.repeat && this.handlers.shortcut(event.key))
      event.preventDefault();
    if (event.key === "Escape") {
      this.handlers.cancelTarget();
      if (this.locked()) document.exitPointerLock();
      else if (document.fullscreenElement === this.viewport)
        document.exitFullscreen().catch(() => {});
    }
  }

  update(elapsed) {
    if(!this.locked()&&this.clientPointer&&this.points.size===0){this.pointer=this.coordinates(this.clientPointer);if(!this.inside(this.pointer))this.overGame=false;}
    const hero = this.world.hero;
    if (
      this.keys.has(" ") &&
      hero &&
      (this.world.cameraTarget[0] !== hero.x ||
        this.world.cameraTarget[1] !== hero.y)
    )
      this.world.resetCamera();
    let dx =
      (this.keys.has("ArrowLeft") ? 1 : 0) -
      (this.keys.has("ArrowRight") ? 1 : 0);
    let dy =
      (this.keys.has("ArrowUp") ? 1 : 0) - (this.keys.has("ArrowDown") ? 1 : 0);
    if (this.overGame && this.points.size === 0&&this.inside(this.pointer)) {
      const edge = 16;
      if (this.pointer.x < edge) dx++;
      if (this.pointer.x >= this.canvas.clientWidth - edge) dx--;
      if (this.pointer.y < edge) dy++;
      const fieldBottom = Math.round((this.canvas.clientHeight * 848) / 1200);
      if (
        (this.pointer.y >= fieldBottom - edge &&
          this.pointer.y < fieldBottom) ||
        this.pointer.y >= this.canvas.clientHeight - edge
      )
        dy--;
    }
    if (dx || dy)
      this.world.panByPixels(dx * elapsed * 0.45, dy * elapsed * 0.45);
    if (this.hoverRevision !== this.world.cameraRevision) {
      this.hoverRevision = this.world.cameraRevision;
      const point = this.pointer;
      const object =
        this.overGame &&
        this.points.size === 0 &&
        point.y < this.canvas.clientHeight * 0.71
          ? this.world.pick(point.x, point.y)
          : this.touchTip;
      this.handlers.hover(object);
    }
  }

  release() {
    this.points.clear();
    this.keys.clear();
    this.pinch = null;
    this.gestureUsed = false;
    this.overGame = false;
    this.touchTip = null;
    this.clientPointer=null;
    this.pointer={x:-1,y:-1};
    this.handlers.hover(null);
  }

  locateMinimap(x, y) {
    const rect = this.minimap.getBoundingClientRect();
    const dx=Math.round((x-rect.left)*256),dy=Math.round((y-rect.top)*256);if(dx<0||dy<0||dx>=Math.round(rect.width*256)||dy>=Math.round(rect.height*256))return false;
    this.world.cameraTarget = [
      -8192 + ((x - rect.left) * 16384) / rect.width,
      8192 - ((y - rect.top) * 16384) / rect.height,
    ];
    this.world.updateCamera();
    return true;
  }

  bindMinimap(element) {
    this.minimap = element;
    let pointer = null;
    element.addEventListener("pointerdown", (event) => {
      if (pointer !== null) return;
      if (
        this.world.hero &&
        (event.button === 2 || this.handlers.targetRequested())
      ) {
        const rect = element.getBoundingClientRect();
        const x = -8192 + ((event.clientX - rect.left) * 16384) / rect.width;
        const y = 8192 - ((event.clientY - rect.top) * 16384) / rect.height;
        this.handlers.move({ x, y }, event.timeStamp, null, event.button === 2);
        event.preventDefault();
        return;
      }
      pointer = event.pointerId;
      this.touchTip = null;
      element.setPointerCapture(event.pointerId);
      this.locateMinimap(event.clientX, event.clientY);
    });
    element.addEventListener("pointermove", (event) => {
      if (pointer === event.pointerId)
        this.locateMinimap(event.clientX, event.clientY);
    });
    element.addEventListener("lostpointercapture", () => {
      pointer = null;
    });
  }
}

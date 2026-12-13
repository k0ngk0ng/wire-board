import {
  FS_STAGE_PROC,
  FS_SPRITE_XBRZ,
  FS_SPRITE_CEL,
  FS_BLOOM_EXTRACT,
  FS_BLOOM_BLUR,
  FS_BLIT,
  VS_FULLSCREEN,
  VS_FULLSCREEN_FBO,
} from "./modern-shaders";
import { FightHUD } from "./modern-hud";
import type { NetworkView } from "./types";
import type { RuntimeView } from "./wasm";

type Surface = {
  texture: WebGLTexture;
  target: WebGLFramebuffer | null;
  width: number;
  height: number;
};
const nativeWidth = 320,
  nativeHeight = 224;
export async function createPainter(
  canvas: HTMLCanvasElement,
  restore: () => void,
) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    failIfMajorPerformanceCaveat: false,
  });
  if (!gl) return;
  const cleanup: Array<() => void> = [];
  const dispose = () => {
    for (const release of cleanup.splice(0)) release();
  };
  try {
    let scale = 4;
    let width = nativeWidth * scale,
      height = nativeHeight * scale;
    canvas.width = width;
    canvas.height = height;
    const hud = new FightHUD();
    const shader = (type: number, src: string) => {
      const object = gl.createShader(type);
      if (!object) throw Error("无法建立着色器");
      cleanup.push(() => gl.deleteShader(object));
      gl.shaderSource(object, src);
      gl.compileShader(object);
      if (!gl.getShaderParameter(object, gl.COMPILE_STATUS))
        throw Error(gl.getShaderInfoLog(object) ?? "着色器编译失败");
      return object;
    };
    const vertex = shader(gl.VERTEX_SHADER, VS_FULLSCREEN);
    const flipped = shader(gl.VERTEX_SHADER, VS_FULLSCREEN_FBO);
    const link = (src: string, framebuffer = false) => {
      const p = gl.createProgram();
      if (!p) throw Error("无法建立渲染程序");
      cleanup.push(() => gl.deleteProgram(p));
      gl.attachShader(p, framebuffer ? flipped : vertex);
      gl.attachShader(p, shader(gl.FRAGMENT_SHADER, src));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS))
        throw Error(gl.getProgramInfoLog(p) ?? "着色器链接失败");
      const locations = new Map<string, WebGLUniformLocation | null>();
      const uniform = (name: string) => {
        if (!locations.has(name))
          locations.set(name, gl.getUniformLocation(p, name));
        return locations.get(name) ?? null;
      };
      const use = (source: Surface, dest?: Surface) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, dest?.target ?? null);
        gl.viewport(0, 0, dest?.width ?? width, dest?.height ?? height);
        gl.useProgram(p);
        gl.bindTexture(gl.TEXTURE_2D, source.texture);
      };
      return { uniform, use };
    };
    const stage = link(FS_STAGE_PROC);
    const actors = link(FS_SPRITE_XBRZ);
    const finish = link(FS_SPRITE_CEL, true);
    const energy = link(FS_BLOOM_EXTRACT);
    const blur = link(FS_BLOOM_BLUR, true);
    const glow = link(FS_BLIT, true);
    const overlay = link(FS_BLIT);
    const surface = (
      w: number,
      h: number,
      output = false,
      linear = false,
    ): Surface => {
      const texture = gl.createTexture();
      if (!texture) throw Error("无法创建纹理");
      cleanup.push(() => gl.deleteTexture(texture));
      gl.bindTexture(gl.TEXTURE_2D, texture);
      for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE);
      for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
        gl.texParameteri(gl.TEXTURE_2D, key, linear ? gl.LINEAR : gl.NEAREST);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        w,
        h,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
      const target = output ? gl.createFramebuffer() : null;
      if (output) {
        if (!target) throw Error("无法创建图层");
        cleanup.push(() => gl.deleteFramebuffer(target));
        gl.bindFramebuffer(gl.FRAMEBUFFER, target);
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          gl.TEXTURE_2D,
          texture,
          0,
        );
        if (
          gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
        )
          throw Error("图层不可用");
      }
      return { texture, target, width: w, height: h };
    };
    const scene = surface(320, 224),
      sprite = surface(320, 224),
      ink = surface(width, height, true, true);
    const bars = surface(1280, 192, false, true);
    const light = surface(320, 224, true, true),
      soft = surface(320, 224, true, true);
    const foreground = new Uint8Array(320 * 224 * 4);
    const foregroundWords = new Uint32Array(foreground.buffer);
    const bound = new Int32Array(12);
    const shadows = new Float32Array(16);
    const strengths = new Float32Array(4);
    const upload = (layer: Surface, pixels: Uint8Array) => {
      gl.bindTexture(gl.TEXTURE_2D, layer.texture);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        320,
        224,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixels,
      );
    };
    const draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
    await hud.ready((packed) => {
      gl.bindTexture(gl.TEXTURE_2D, sprite.texture);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        packed,
      );
      actors.use(sprite, ink);
      draw();
      finish.use(ink);
      gl.uniform3f(finish.uniform("uStageGain"), 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      draw();
      return canvas;
    });
    const maxScale = Math.min(
      8,
      Math.floor(gl.getParameter(gl.MAX_TEXTURE_SIZE) / nativeWidth),
    );
    const host = canvas.parentElement ?? canvas;
    let measured = false;
    let ratio = 0;
    const observer = new ResizeObserver(() => {
      measured = false;
    });
    observer.observe(host);
    cleanup.push(() => observer.disconnect());
    const resize = (layer: Surface, w: number, h: number) => {
      gl.bindTexture(gl.TEXTURE_2D, layer.texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        w,
        h,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
      layer.width = w;
      layer.height = h;
    };
    const fit = () => {
      if (measured && ratio === devicePixelRatio) return;
      measured = true;
      ratio = devicePixelRatio;
      const visible = Math.min(
        host.clientWidth / nativeWidth,
        host.clientHeight / nativeHeight,
      );
      const next = Math.min(maxScale, Math.max(4, Math.ceil(visible * ratio)));
      if (next === scale) return;
      scale = next;
      width = canvas.width = nativeWidth * scale;
      height = canvas.height = nativeHeight * scale;
      hud.resize(scale);
      resize(bars, width, hud.canvas.height);
      resize(ink, width, height);
      if (gl.getError() !== gl.NO_ERROR) throw Error("高清画面尺寸不可用");
    };
    let ready = false;
    const paint = (
      pixels: Uint8Array,
      plane: Uint8Array,
      view: RuntimeView,
      authority: NetworkView,
    ) => {
      if (gl.isContextLost()) throw Error("绘图环境已重置");
      fit();
      const words = new Uint32Array(
        pixels.buffer,
        pixels.byteOffset,
        320 * 224,
      );
      for (let i = 0; i < 4; i++) {
        bound[3 * i] = 320;
        bound[3 * i + 1] = 0;
        bound[3 * i + 2] = 0;
      }
      const showHUD = view.players.some((p) => p.active) && !view.completed;
      let effects = false;
      for (let i = 0; i < words.length; i++) {
        const owner = plane[4 * i + 3];
        foregroundWords[i] =
          owner && owner !== 6 && !(showHUD && owner === 5 && i < 320 * 48)
            ? words[i]
            : 0;
        if (!owner || owner === 6) continue;
        if (owner > 4) {
          if (i >= 320 * 48) effects = true;
          continue;
        }
        const j = (owner - 1) * 3;
        const x = i % 320;
        bound[j] = Math.min(bound[j], x);
        bound[j + 1] = Math.max(bound[j + 1], x);
        bound[j + 2] = Math.floor(i / 320);
      }
      let count = 0;
      for (let i = 0; i < 4; i++) {
        const start = bound[3 * i],
          end = bound[3 * i + 1],
          foot = bound[3 * i + 2];
        const person = view.players.find((player) => player.slot === i);
        if (start >= end || !person?.active) continue;
        const lift = Math.max(0, 304 - person.Y);
        const ground = Math.min(204, foot + lift + 1);
        if (ground < 136) continue;
        shadows.set(
          [
            (start + end) * 2,
            ground * 4,
            Math.min(102, Math.max(64, (end - start) * 2)),
            23,
          ],
          count * 4,
        );
        strengths[count++] = Math.max(0.25, 0.7 - lift / 180);
      }
      upload(scene, plane);
      upload(sprite, foreground);
      actors.use(sprite, ink);
      draw();
      stage.use(scene);
      gl.uniform1i(stage.uniform("uShadowEnable"), 1);
      gl.uniform1i(stage.uniform("uShadowCount"), count);
      gl.uniform4fv(stage.uniform("uShadows[0]"), shadows);
      gl.uniform1fv(stage.uniform("uShadowStr[0]"), strengths);
      draw();
      if (showHUD) {
        overlay.use(bars);
        if (hud.draw(view, authority))
          gl.texSubImage2D(
            gl.TEXTURE_2D,
            0,
            0,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            hud.canvas,
          );
        gl.viewport(0, height - 48 * scale, width, 48 * scale);
        gl.uniform1f(overlay.uniform("uScale"), 1);
        draw();
      }
      finish.use(ink);
      gl.uniform3f(finish.uniform("uStageGain"), 1, 1, 1);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      draw();
      gl.disable(gl.BLEND);
      if (effects || !ready) {
        energy.use(sprite, light);
        draw();
        blur.use(light, soft);
        gl.uniform2f(blur.uniform("uDir"), 1.7 / 320, 0);
        draw();
        blur.use(soft, light);
        gl.uniform2f(blur.uniform("uDir"), 0, 1.7 / 224);
        draw();
        glow.use(light);
        gl.uniform1f(glow.uniform("uScale"), 0.33);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        draw();
        gl.disable(gl.BLEND);
      }
      if (!ready) {
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        if (gl.getError() !== gl.NO_ERROR || gl.isContextLost())
          throw Error("画面初始化未完成");
        ready = true;
      }
    };
    if (gl.getError() !== gl.NO_ERROR) throw Error("图形资源不可用");
    canvas.addEventListener("webglcontextlost", restore);
    cleanup.push(() => canvas.removeEventListener("webglcontextlost", restore));
    return { paint, dispose };
  } catch (e) {
    dispose();
    throw e;
  }
}

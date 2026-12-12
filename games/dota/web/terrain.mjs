import * as THREE from "three";
import mapModule from "mdx-m3-viewer/dist/cjs/parsers/w3x/map.js";
import environmentModule from "mdx-m3-viewer/dist/cjs/parsers/w3x/w3e/file.js";
import dooModule from "mdx-m3-viewer/dist/cjs/parsers/w3x/doo/file.js";
import { MappedData } from "mdx-m3-viewer/dist/cjs/utils/mappeddata.js";
import variationsModule from "mdx-m3-viewer/dist/cjs/viewer/handlers/w3x/variations.js";

const War3Map = mapModule.default ?? mapModule;
const Environment = environmentModule.default ?? environmentModule;
const Doodads = dooModule.default ?? dooModule;
const variationFor = variationsModule.default ?? variationsModule;
const cliffProfiles=[[],[[64,17],[81,110]],[[64,17],[64,128],[81,238]]];

function cliffPoint(terrain,x,y,w,h,base,lx,ly,lz){
  const [left,bottom]=terrain.environment.centerOffset;
  const localX=Math.round(lx),localY=Math.round(ly);
  const edgeX=localX===0||localX===w*128;
  const edgeY=localY===0||localY===h*128;
  let wx=left+x*128+lx,wy=bottom+y*128+ly;
  let rise=(base-2)*128+lz;
  if(edgeX||edgeY){
    const column=x+Math.floor(localX/128),row=y+Math.floor(localY/128);
    const stride=terrain.columns+1,index=row*stride+column;
    wx=left+x*128+localX;
    wy=bottom+y*128+localY;
    if(localX%128===0&&localY%128===0)return [wx,wy,terrain.surfaceZ[index]];
    const adjacentX=edgeX?column+(localX===0?-1:0):column;
    const adjacentY=edgeY?row+(localY===0?-1:0):row;
    const next=index+(edgeX?stride:1);
    const along=(edgeX?localY:localX)%128;
    if(adjacentX>=0&&adjacentY>=0&&adjacentX<terrain.columns&&adjacentY<terrain.rows&&!terrain.isCliff(adjacentX,adjacentY)){
      const start=terrain.surfaceZ[index];
      return [wx,wy,start+(terrain.surfaceZ[next]-start)*along/128];
    }
    const corners=terrain.environment.corners;
    const first=corners[row][column].layerHeight;
    const last=corners[row+(edgeX?1:0)][column+(edgeY?1:0)].layerHeight;
    const floor=(Math.min(first,last)-2)*128;
    const anchor=cliffProfiles[Math.abs(first-last)]?.[Math.round((rise-floor)/128)];
    if(anchor){
      const [location,height]=anchor;
      const offset=last>first?location:128-location;
      if(edgeX)wy+=offset-along;
      else wx+=offset-along;
      rise=floor+height;
    }
  }
  return [wx,wy,rise+terrain.baseHeight(wx,wy)];
}

export class DotaTerrain {
  constructor(assets, models, bytes, layout) {
    this.assets = assets;
    this.models = models;
    const map = new War3Map();
    map.load(bytes, true);
    this.map = map;
    this.environment = new Environment();
    this.environment.load(map.get("war3map.w3e").bytes());
    const decoder = new TextDecoder();
    this.groundRows = new MappedData(
      decoder.decode(assets.bytes.get("terrainart\\terrain.slk")),
    );
    this.cliffRows = new MappedData(
      decoder.decode(assets.bytes.get("terrainart\\clifftypes.slk")),
    );
    this.grounds = this.environment.groundTilesets.map((id) =>
      this.groundRows.getRow(id),
    );
    this.cliffs = this.environment.cliffTilesets.map((id) =>
      this.cliffRows.getRow(id),
    );
    this.textures = this.grounds.map((row) =>
      models.texture(row.string("dir") + "\\" + row.string("file") + ".blp"),
    );
    const blight = {
      A: "Ashen",
      B: "Barrens",
      C: "Felwood",
      D: "Cave",
      L: "Lords",
      F: "Lordf",
      N: "North",
    }[this.environment.tileset];
    this.blightIndex = this.textures.length;
    this.textures.push(
      models.texture("TerrainArt\\Blight\\" + blight + "_Blight.blp"),
    );
    this.columns = this.environment.mapSize[0] - 1;
    this.rows = this.environment.mapSize[1] - 1;
    this.group = new THREE.Group();
    this.prepareSurface(layout);
    this.buildGround();
    this.buildCliffs();
    this.doodads = new Doodads();
    this.doodads.load(map.get("war3map.doo").bytes(), 0);
  }

  prepareSurface(layout) {
    if (!layout?.transitions) throw Error("缺少原图坡道布局，请重新提取地形");
    const width = this.columns + 1;
    const count = this.columns * this.rows;
    this.steps = new Uint8Array(count);
    this.entrances = new Uint8Array(count);
    this.borders = new Uint8Array(count);
    this.surfaceZ = new Float32Array(width * (this.rows + 1));
    this.rockFaces = new Array(count);
    this.transitions = layout.transitions;
    const corners = this.environment.corners;
    for (let y = 0; y <= this.rows; y++)
      for (let x = 0; x <= this.columns; x++) {
        const c = corners[y][x];
        this.surfaceZ[y * width + x] =
          (c.groundHeight + c.layerHeight - 2) * 128;
      }
    for (let y = 0; y < this.rows; y++)
      for (let x = 0; x < this.columns; x++) {
        const idx = y * this.columns + x;
        const points = [
          corners[y][x],
          corners[y][x + 1],
          corners[y + 1][x],
          corners[y + 1][x + 1],
        ];
        const levels = points.map((c) => c.layerHeight);
        if (levels.some((h) => h !== levels[0]))
          this.steps[idx] = 1;
        if (
          !points.every((c) => c.ramp) ||
          (levels[0] === levels[3] && levels[1] === levels[2])
        )
          continue;
        this.entrances[idx] = 1;
        const base = Math.min(...levels);
        for (let n = 0; n < 4; n++)
          if (levels[n] === base) {
            const key = (y + (n >> 1)) * width + x + (n & 1);
            this.surfaceZ[key] = (points[n].groundHeight + base - 2) * 128 + 64;
          }
      }
    for (const [x, y, w, h] of this.transitions) {
      const c = this.steps[y * this.columns + x]
        ? corners[y][x]
        : corners[y + h - 1][x + w - 1];
      const material = c.cliffTexture === 15 ? 1 : c.cliffTexture;
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++)
          this.borders[(y + j) * this.columns + x + i] = material + 1;
    }
    const light = this.models
      .load(layout.light)
      .model.lights.find((l) => l.type === 1);
    const sun = new THREE.Vector3(0, 0, 1);
    const rotation = light.animations.find((a) => a.name === "KGRT")?.values[0];
    if (rotation)
      sun.applyQuaternion(
        new THREE.Quaternion().fromArray(rotation).normalize(),
      );
    const ambient = light.ambientIntensity,
      direct = light.intensity;
    const flat = ambient + direct * Math.max(0, sun.z);
    this.shade = new Float32Array(this.surfaceZ.length);
    const normal = new THREE.Vector3();
    for (let y = 0; y <= this.rows; y++)
      for (let x = 0; x <= this.columns; x++) {
        const center = corners[y][x];
        const nearby = (i, j) => {
          i = THREE.MathUtils.clamp(i, 0, this.columns);
          j = THREE.MathUtils.clamp(j, 0, this.rows);
          const c = corners[j][i];
          if (c.layerHeight !== center.layerHeight && !(c.ramp && center.ramp))
            return (
              this.surfaceZ[y * width + x] +
              (c.groundHeight - center.groundHeight) * 128
            );
          return this.surfaceZ[j * width + i];
        };
        normal
          .set(
            nearby(x - 1, y) - nearby(x + 1, y),
            nearby(x, y - 1) - nearby(x, y + 1),
            256,
          )
          .normalize();
        this.shade[y * width + x] =
          (ambient + direct * Math.max(0, normal.dot(sun))) / flat;
      }
  }

  isCliff(x, y) {
    if (x < 0 || y < 0 || x >= this.columns || y >= this.rows) return false;
    const index = y * this.columns + x;
    return Boolean(
      this.borders[index] || (this.steps[index] && !this.entrances[index]),
    );
  }

  cornerTexture(x, y) {
    const corner = this.environment.corners[y][x];
    let wall = -1,
      border = -1;
    for (let j = Math.max(0, y - 1); j <= Math.min(this.rows - 1, y); j++)
      for (
        let i = Math.max(0, x - 1);
        i <= Math.min(this.columns - 1, x);
        i++
      ) {
        const k = j * this.columns + i;
        if (this.borders[k]) border = this.borders[k] - 1;
        if (this.steps[k] && !this.entrances[k]) {
          const actual = this.environment.corners[j][i].cliffTexture;
          wall = actual === 15 ? 1 : actual;
        }
      }
    const surface = border >= 0 ? border : corner.ramp ? -1 : wall;
    if (surface >= 0) {
      const tile = this.cliffs[surface].string("groundTile");
      return Math.max(
        0,
        this.grounds.findIndex((g) => g.string("tileID") === tile),
      );
    }
    return corner.blight ? this.blightIndex : corner.groundTexture;
  }

  lattice(x, y) {
    const gx = THREE.MathUtils.clamp(
      (x - this.environment.centerOffset[0]) / 128,
      0,
      this.columns,
    );
    const gy = THREE.MathUtils.clamp(
      (y - this.environment.centerOffset[1]) / 128,
      0,
      this.rows,
    );
    const ix = Math.min(this.columns - 1, Math.floor(gx)),
      iy = Math.min(this.rows - 1, Math.floor(gy));
    return [ix, iy, gx - ix, gy - iy];
  }

  baseHeight(x, y) {
    const [i, j, tx, ty] = this.lattice(x, y);
    const c = this.environment.corners;
    return (
      128 *
      ((1 - ty) *
        ((1 - tx) * c[j][i].groundHeight + tx * c[j][i + 1].groundHeight) +
        ty *
          ((1 - tx) * c[j + 1][i].groundHeight +
            tx * c[j + 1][i + 1].groundHeight))
    );
  }

  height(x, y) {
    const [i, j, tx, ty] = this.lattice(x, y);
    const faces = this.rockFaces[j * this.columns + i];
    if (faces) {
      let highest = -Infinity;
      for (const [vertices, a, b, c] of faces) {
        const ax = vertices[a],
          ay = vertices[a + 1];
        const bx = vertices[b] - ax,
          by = vertices[b + 1] - ay,
          cx = vertices[c] - ax,
          cy = vertices[c + 1] - ay;
        const det = bx * cy - by * cx;
        if (Math.abs(det) < 0.00001) continue;
        const u = ((x - ax) * cy - (y - ay) * cx) / det,
          v = (bx * (y - ay) - by * (x - ax)) / det;
        if (u >= -0.00001 && v >= -0.00001 && u + v <= 1.00001)
          highest = Math.max(
            highest,
            vertices[a + 2] +
              u * (vertices[b + 2] - vertices[a + 2]) +
              v * (vertices[c + 2] - vertices[a + 2]),
          );
      }
      if (Number.isFinite(highest)) return highest;
    }
    const w = this.columns + 1,
      k = j * w + i,
      h = this.surfaceZ;
    return tx + ty <= 1
      ? h[k] + tx * (h[k + 1] - h[k]) + ty * (h[k + w] - h[k])
      : h[k + w + 1] +
          (1 - tx) * (h[k + w] - h[k + w + 1]) +
          (1 - ty) * (h[k + 1] - h[k + w + 1]);
  }

  variation(texture, value) {
    const image = this.textures[texture]?.image;
    if (image && image.width > image.height)
      return value < 16 ? 16 + value : value === 16 ? 15 : 0;
    return value === 0 ? 0 : 15;
  }

  buildGround() {
    const positions = [];
    const ids = [];
    const variants = [];
    const cells = [];
    const shade = [];
    const indices = [];
    const environment = this.environment;
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.columns; x++) {
        if (this.isCliff(x, y)) continue;
        const textures = [
          this.cornerTexture(x, y),
          this.cornerTexture(x + 1, y),
          this.cornerTexture(x, y + 1),
          this.cornerTexture(x + 1, y + 1),
        ];
        const distinct = [...new Set(textures)].sort((a, b) => a - b);
        const names = [0, 0, 0, 0];
        const variation = [0, 0, 0, 0];
        names[0] = distinct[0] + 1;
        variation[0] = this.variation(
          distinct[0],
          environment.corners[y][x].groundVariation,
        );
        for (let index = 1; index < distinct.length; index++) {
          names[index] = distinct[index] + 1;
          variation[index] =
            (textures[1] === distinct[index] ? 1 : 0) |
            (textures[0] === distinct[index] ? 2 : 0) |
            (textures[3] === distinct[index] ? 4 : 0) |
            (textures[2] === distinct[index] ? 8 : 0);
        }
        const start = positions.length / 3;
        for (const [dx, dy] of [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ]) {
          const corner = environment.corners[y + dy][x + dx];
          positions.push(
            (x + dx) * 128 + environment.centerOffset[0],
            (y + dy) * 128 + environment.centerOffset[1],
            this.surfaceZ[(y + dy) * (this.columns + 1) + x + dx],
          );
          ids.push(...names);
          variants.push(...variation);
          cells.push(dx, dy);
          shade.push(this.shade[(y + dy) * (this.columns + 1) + x + dx]);
        }
        indices.push(
          start,
          start + 1,
          start + 2,
          start + 1,
          start + 3,
          start + 2,
        );
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3),
    );
    geometry.setAttribute("tileIds", new THREE.Float32BufferAttribute(ids, 4));
    geometry.setAttribute(
      "variants",
      new THREE.Float32BufferAttribute(variants, 4),
    );
    geometry.setAttribute(
      "terrainLight",
      new THREE.Float32BufferAttribute(shade, 1),
    );
    geometry.setAttribute("cell", new THREE.Float32BufferAttribute(cells, 2));
    geometry.setIndex(indices);
    const count = this.textures.length;
    const sampleCases = this.textures
      .map(
        (texture, index) =>
          "if(id == " + index + ") return texture2D(tiles[" + index + "], uv);",
      )
      .join("\n");
    const material = new THREE.ShaderMaterial({
      uniforms: {
        tiles: { value: this.textures },
        extended: {
          value: this.textures.map((texture) =>
            texture?.image.width > texture?.image.height ? 1 : 0,
          ),
        },
      },
      vertexShader: `
attribute float terrainLight;
varying float lightFactor;
attribute vec4 tileIds;
attribute vec4 variants;
attribute vec2 cell;
uniform float extended[${count}];
varying vec4 ids;
varying vec2 uv0;
varying vec2 uv1;
varying vec2 uv2;
varying vec2 uv3;
vec2 atlas(float id, float variant) {
  if(id < 0.5) return vec2(0.0);
  float ext = extended[int(id - 0.5)];
  vec2 size = vec2(ext > 0.5 ? 0.125 : 0.25, 0.25);
  float v = mod(variant, 16.0);
  vec2 part = vec2(mod(v, 4.0) + (variant > 15.5 ? 4.0 : 0.0), floor(v / 4.0));
  vec2 value = vec2(cell.x, 1.0-cell.y);
  return clamp((part + value)*size,part*size+vec2(0.001953125,0.00390625),(part+1.0)*size-vec2(0.001953125,0.00390625));
}
void main() {
  lightFactor=terrainLight;
  ids=tileIds;
  uv0=atlas(tileIds.x,variants.x);
  uv1=atlas(tileIds.y,variants.y);
  uv2=atlas(tileIds.z,variants.z);
  uv3=atlas(tileIds.w,variants.w);
  gl_Position=projectionMatrix*(modelViewMatrix*vec4(position,1.0));
}`,
      fragmentShader: `
varying float lightFactor;
uniform sampler2D tiles[${count}];
varying vec4 ids;
varying vec2 uv0;
varying vec2 uv1;
varying vec2 uv2;
varying vec2 uv3;
vec4 sampleTile(float number,vec2 uv) {
 int id=int(number-0.6);
 ${sampleCases}
 return vec4(0.0);
}
void main() {
 vec4 c=sampleTile(ids.x,uv0);
 if(ids.y>0.5){vec4 t=sampleTile(ids.y,uv1);c=mix(c,t,t.a);}
 if(ids.z>0.5){vec4 t=sampleTile(ids.z,uv2);c=mix(c,t,t.a);}
 if(ids.w>0.5){vec4 t=sampleTile(ids.w,uv3);c=mix(c,t,t.a);}
 gl_FragColor=vec4(c.rgb*lightFactor,1.0);
 #include <colorspace_fragment>
}`,
    });
    this.surfaceMesh=new THREE.Mesh(geometry,material);
    this.group.add(this.surfaceMesh);
  }

  waterCells(offset) {
    const { corners } = this.environment;
    const covered = new Uint8Array(this.columns * this.rows);
    const submerged = corners.map((row, y) =>
      row.map(
        (corner, x) =>
          Math.round(
            ((corner.waterHeight + offset) * 128 -
              this.surfaceZ[y * (this.columns + 1) + x]) *
              256,
          ) > 0,
      ),
    );
    const queue = [];
    const visit = (x, y) => {
      if (x < 0 || x >= this.columns || y < 0 || y >= this.rows) return;
      const index = y * this.columns + x;
      if (!covered[index]) {
        covered[index] = 1;
        queue.push(index);
      }
    };
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.columns; x++) {
        if (
          corners[y][x].water ||
          corners[y][x + 1].water ||
          corners[y + 1][x].water ||
          corners[y + 1][x + 1].water
        )
          visit(x, y);
      }
    }
    for (let i = 0; i < queue.length; i++) {
      const x = queue[i] % this.columns;
      const y = Math.floor(queue[i] / this.columns);
      const bottom = submerged[y];
      const top = submerged[y + 1];
      if (bottom[x] || top[x]) visit(x - 1, y);
      if (bottom[x + 1] || top[x + 1]) visit(x + 1, y);
      if (bottom[x] || bottom[x + 1]) visit(x, y - 1);
      if (top[x] || top[x + 1]) visit(x, y + 1);
    }
    return covered;
  }

  buildWater(definition) {
    if (!definition?.frames.length) return;
    const positions = [];
    const coordinates = [];
    const colors = [];
    const indices = [];
    const environment = this.environment;
    const offset = Number(definition.height);
    this.waterOffset=offset;
    const covered = this.waterCells(offset);
    this.waterCovered=covered;
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.columns; x++) {
        if (!covered[y * this.columns + x]) continue;
        const corners = [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ].map(([dx, dy]) => environment.corners[y + dy][x + dx]);
        const start = positions.length / 3;
        for (let index = 0; index < 4; index++) {
          const dx = index % 2;
          const dy = Math.floor(index / 2);
          const corner = corners[index];
          const water = (corner.waterHeight + offset) * 128;
          const ground = this.surfaceZ[(y + dy) * (this.columns + 1) + x + dx];
          const depth = Math.max(0, water - ground);
          const fade = Math.min(1, depth / 128);
          const channels = ["R", "G", "B", "A"].map(
            (channel) =>
              (Number(definition["Smin_" + channel]) +
                (Number(definition["Smax_" + channel]) -
                  Number(definition["Smin_" + channel])) *
                  fade) /
              255,
          );
          positions.push(
            (x + dx) * 128 + environment.centerOffset[0],
            (y + dy) * 128 + environment.centerOffset[1],
            water,
          );
          coordinates.push((x + dx) / 4, (y + dy) / 4);
          colors.push(...channels);
        }
        indices.push(
          start,
          start + 1,
          start + 2,
          start + 1,
          start + 3,
          start + 2,
        );
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3),
    );
    geometry.setAttribute(
      "uv",
      new THREE.Float32BufferAttribute(coordinates, 2),
    );
    geometry.setAttribute(
      "waterColor",
      new THREE.Float32BufferAttribute(colors, 4),
    );
    geometry.setIndex(indices);
    this.waterFrames = definition.frames.map((path) =>
      this.models.texture(path, 3),
    );
    this.waterRate = Number(definition.texRate);
    this.waterMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { water: { value: this.waterFrames[0] } },
      vertexShader: `
attribute vec4 waterColor;
varying vec4 tint;
varying vec2 vUv;
void main(){tint=waterColor;vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}
`,
      fragmentShader: `
uniform sampler2D water;
varying vec4 tint;
varying vec2 vUv;
void main(){gl_FragColor=texture2D(water,vUv)*tint;}
`,
    });
    const mesh = new THREE.Mesh(geometry, this.waterMaterial);
    mesh.renderOrder = 2;
    this.group.add(mesh);
  }

  updateWater(time) {
    if (this.waterMaterial)
      this.waterMaterial.uniforms.water.value =
        this.waterFrames[
          Math.floor((time * this.waterRate) / 1000) % this.waterFrames.length
        ];
  }

  waterHeight(x,y){
    const [i,j,tx,ty]=this.lattice(x,y);
    if(!this.waterCovered?.[j*this.columns+i])return -Infinity;
    const c=this.environment.corners;
    return 128*((1-ty)*((1-tx)*c[j][i].waterHeight+tx*c[j][i+1].waterHeight)+ty*((1-tx)*c[j+1][i].waterHeight+tx*c[j+1][i+1].waterHeight)+this.waterOffset);
  }

  buildCliffs() {
    const corners = this.environment.corners;
    const batches = new Map();
    const add = (x, y, base, path, fixedMaterial, width=1, height=1) => {
      const index = fixedMaterial ?? corners[y][x].cliffTexture;
      const row = this.cliffs[index === 15 ? 1 : index];
      const source = this.models.load(path);
      if (!source) throw Error("缺少原版地形模型 " + path);
      const dir = row.string("texDir") + "\\",
        file = row.string("texFile") + ".blp";
      const specific = dir + this.environment.tileset + "_" + file;
      const texture = this.assets.bytes.has(specific.toLowerCase())
        ? specific
        : dir + file;
      if (!batches.has(texture))
        batches.set(texture, {
          positions: [],
          normals: [],
          uvs: [],
          colors: [],
          indices: [],
          tiles: 0,
        });
      const batch = batches.get(texture);
      for (const geometry of source.geometries) {
        const vertices = geometry.getAttribute("position"),
          normals = geometry.getAttribute("normal"),
          uv = geometry.getAttribute("uv");
        const start = batch.positions.length / 3;
        for (let i = 0; i < vertices.count; i++) {
          const [wx,wy,wz]=cliffPoint(this,x,y,width,height,base,vertices.getY(i),-vertices.getX(i),vertices.getZ(i));
          batch.positions.push(wx,wy,wz);
          batch.normals.push(
            normals.getY(i),
            -normals.getX(i),
            normals.getZ(i),
          );
          batch.uvs.push(uv.getX(i), uv.getY(i));
          const [cx, cy, tx, ty] = this.lattice(wx, wy),
            w = this.columns + 1,
            k = cx + cy * w;
          const light =
            (1 - ty) * ((1 - tx) * this.shade[k] + tx * this.shade[k + 1]) +
            ty * ((1 - tx) * this.shade[k + w] + tx * this.shade[k + w + 1]);
          batch.colors.push(light, light, light);
        }
        for (const n of geometry.index.array) batch.indices.push(start + n);
      }
      batch.tiles++;
    };
    for (const [x, y, width, height, base, path] of this.transitions)
      add(x, y, base, path, this.borders[y * this.columns + x] - 1,width,height);
    for (let y = 0; y < this.rows; y++)
      for (let x = 0; x < this.columns; x++) {
        const k = y * this.columns + x;
        if (!this.steps[k] || this.entrances[k] || this.borders[k]) continue;
        const c = corners[y][x],
          levels = [
            corners[y + 1][x],
            corners[y + 1][x + 1],
            corners[y][x + 1],
            c,
          ].map((p) => p.layerHeight);
        const base = Math.min(...levels);
        const tag = levels
          .map((l) => String.fromCharCode(65 + l - base))
          .join("");
        const row = this.cliffs[c.cliffTexture === 15 ? 1 : c.cliffTexture],
          dir = row.string("cliffModelDir");
        const prefix = "doodads\\terrain\\" + dir + "\\" + dir + tag;
        const variation = variationFor(dir, tag, c.cliffVariation);
        add(x, y, base, prefix + variation + ".mdx");
      }
    for (const [path, batch] of batches) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(batch.positions, 3),
      );
      geometry.setAttribute(
        "normal",
        new THREE.Float32BufferAttribute(batch.normals, 3),
      );
      geometry.setAttribute(
        "uv",
        new THREE.Float32BufferAttribute(batch.uvs, 2),
      );
      geometry.setAttribute(
        "color",
        new THREE.Float32BufferAttribute(batch.colors, 3),
      );
      geometry.setIndex(batch.indices);
      geometry.computeBoundingSphere();
      const v = geometry.attributes.position.array,
        idx = geometry.index.array;
      for (let n = 0; n < idx.length; n += 3) {
        const a = 3 * idx[n],
          b = 3 * idx[n + 1],
          c = 3 * idx[n + 2];
        const [x0, y0] = this.lattice(
          Math.min(v[a], v[b], v[c]),
          Math.min(v[a + 1], v[b + 1], v[c + 1]),
        );
        const [x1, y1] = this.lattice(
          Math.max(v[a], v[b], v[c]),
          Math.max(v[a + 1], v[b + 1], v[c + 1]),
        );
        for (let j = y0; j <= y1; j++)
          for (let i = x0; i <= x1; i++)
            if (this.isCliff(i, j)) {
              const k = j * this.columns + i;
              (this.rockFaces[k] ??= []).push([v, a, b, c]);
            }
      }
      const material = new THREE.MeshBasicMaterial({
        map: this.models.texture(path),
        vertexColors: true,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = "dota-cliffs-" + path;
      mesh.userData.sourceTiles = batch.tiles;
      this.group.add(mesh);
    }
  }
}

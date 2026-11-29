import * as THREE from "three";
import type { GameOptions, PlayerState, View } from "./types";

type PlayerRig = {
  root: THREE.Group;
  body: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  marker: THREE.Group;
  localRing: THREE.Mesh;
  aimArrow: THREE.Mesh;
  shadow: THREE.Mesh;
  side: number;
  role: string;
};

type StadiumTheme = {
  sky: string;
  fogNear: number;
  fogFar: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  sunColor: string;
  sunIntensity: number;
  sunPos: [number, number, number];
  exposure: number;
  lampColor: string;
};

const THEMES: Record<GameOptions["stadium"], StadiumTheme> = {
  day: {
    sky: "#91acbd",
    fogNear: 120,
    fogFar: 260,
    hemiSky: "#e8f4ff",
    hemiGround: "#557147",
    hemiIntensity: 2.3,
    sunColor: "#fff5d6",
    sunIntensity: 3.2,
    sunPos: [-25, 65, 20],
    exposure: 1.1,
    lampColor: "#c8d5dc",
  },
  sunset: {
    sky: "#c99b82",
    fogNear: 110,
    fogFar: 245,
    hemiSky: "#ffe2be",
    hemiGround: "#4f6240",
    hemiIntensity: 1.95,
    sunColor: "#ffb86e",
    sunIntensity: 3.4,
    sunPos: [-55, 36, 26],
    exposure: 1.05,
    lampColor: "#ffe4a8",
  },
  night: {
    sky: "#152536",
    fogNear: 115,
    fogFar: 255,
    hemiSky: "#7ba7d4",
    hemiGround: "#284632",
    hemiIntensity: 1.45,
    sunColor: "#eef6ff",
    sunIntensity: 3.1,
    sunPos: [15, 70, 28],
    exposure: 1.18,
    lampColor: "#f7fbff",
  },
};

export class FootballRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 0.1, 350);
  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly materials = new Set<THREE.Material>();
  private readonly rigs = new Map<number, PlayerRig>();
  private readonly boxGeo: THREE.BoxGeometry;
  private readonly sphereGeo: THREE.SphereGeometry;
  private readonly shadowGeo: THREE.CircleGeometry;
  private readonly ringGeo: THREE.RingGeometry;
  private readonly outerRingGeo: THREE.RingGeometry;
  private readonly chevronGeo: THREE.ShapeGeometry;
  private readonly aimGeo: THREE.ShapeGeometry;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly crowdMesh: THREE.InstancedMesh;
  private readonly crowdBaseY: Float32Array;
  private readonly crowdMatrix = new THREE.Object3D();
  private readonly ballGroup = new THREE.Group();
  private readonly ballShadow: THREE.Mesh;
  private readonly ballShadowMat: THREE.MeshBasicMaterial;
  private readonly shotHalo: THREE.Mesh;
  private readonly shotHaloMat: THREE.MeshBasicMaterial;
  private readonly camTarget = new THREE.Vector3(0, 0, 0);
  private readonly desiredTarget = new THREE.Vector3(0, 0, 0);
  private readonly kitHome: THREE.MeshStandardMaterial;
  private readonly kitAway: THREE.MeshStandardMaterial;
  private readonly kitKeeperHome: THREE.MeshStandardMaterial;
  private readonly kitKeeperAway: THREE.MeshStandardMaterial;
  private readonly shortsHome: THREE.MeshStandardMaterial;
  private readonly shortsAway: THREE.MeshStandardMaterial;
  private readonly socksHome: THREE.MeshStandardMaterial;
  private readonly socksAway: THREE.MeshStandardMaterial;
  private readonly bootsMat: THREE.MeshStandardMaterial;
  private readonly hairMat: THREE.MeshStandardMaterial;
  private readonly gloveMat: THREE.MeshStandardMaterial;
  private readonly skinMats: THREE.MeshStandardMaterial[];
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly markerMats: [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
  private readonly localRingMat: THREE.MeshBasicMaterial;
  private readonly aimMat: THREE.MeshBasicMaterial;
  private ballRotX = 0;
  private ballRotZ = 0;
  private lastBallX = 0;
  private lastBallY = 0;
  private cameraInitialized = false;
  private width = 1;
  private height = 1;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, stadium: GameOptions["stadium"]) {
    const theme = THEMES[stadium] ?? THEMES.day;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = theme.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene.background = new THREE.Color(theme.sky);
    this.scene.fog = new THREE.Fog(theme.sky, theme.fogNear, theme.fogFar);

    const hemi = new THREE.HemisphereLight(theme.hemiSky, theme.hemiGround, theme.hemiIntensity);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(theme.sunColor, theme.sunIntensity);
    this.sunLight.position.set(theme.sunPos[0], theme.sunPos[1], theme.sunPos[2]);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.left = -70;
    this.sunLight.shadow.camera.right = 70;
    this.sunLight.shadow.camera.top = 65;
    this.sunLight.shadow.camera.bottom = -65;
    this.sunLight.shadow.camera.far = 160;
    this.sunLight.shadow.normalBias = 0.025;
    this.sunLight.shadow.bias = -0.0001;
    this.scene.add(this.sunLight);

    this.boxGeo = this.trackGeo(new THREE.BoxGeometry(1, 1, 1));
    this.sphereGeo = this.trackGeo(new THREE.SphereGeometry(1, 12, 8));
    this.shadowGeo = this.trackGeo(new THREE.CircleGeometry(0.6, 24));
    this.ringGeo = this.trackGeo(new THREE.RingGeometry(0.7, 0.78, 36));
    this.outerRingGeo = this.trackGeo(new THREE.RingGeometry(0.86, 0.94, 36));

    const chevronShape = new THREE.Shape();
    chevronShape.moveTo(0, 0.3);
    chevronShape.lineTo(-0.19, 0);
    chevronShape.lineTo(0.19, 0);
    chevronShape.closePath();
    this.chevronGeo = this.trackGeo(new THREE.ShapeGeometry(chevronShape));

    const aimShape = new THREE.Shape();
    aimShape.moveTo(0, 0.45);
    aimShape.lineTo(-0.22, 0);
    aimShape.lineTo(0.22, 0);
    aimShape.closePath();
    this.aimGeo = this.trackGeo(new THREE.ShapeGeometry(aimShape));

    this.kitHome = this.stdMat("#1c5dbb");
    this.kitAway = this.stdMat("#bd3b41");
    this.kitKeeperHome = this.stdMat("#e6b439");
    this.kitKeeperAway = this.stdMat("#28a57a");
    this.shortsHome = this.stdMat("#ece9dc");
    this.shortsAway = this.stdMat("#203b5c");
    this.socksHome = this.stdMat("#2e5eae");
    this.socksAway = this.stdMat("#eee8d8");
    this.bootsMat = this.stdMat("#18252a", 0.55);
    this.hairMat = this.stdMat("#292622");
    this.gloveMat = this.stdMat("#e7e7c8");
    this.skinMats = [
      this.stdMat("#bd8262"),
      this.stdMat("#d8a980"),
      this.stdMat("#785442"),
      this.stdMat("#e2ba98"),
    ];
    this.shadowMat = this.basicMat("#132a21", 0.22);
    this.markerMats = [this.basicMat("#70e9f8"), this.basicMat("#ffc56e")];
    this.localRingMat = this.basicMat("#e8ff9c", 0.85);
    this.aimMat = this.basicMat("#ffe36e", 0.92);

    this.buildPitch();
    const crowd = this.buildStadium(theme.lampColor, stadium === "night");
    this.crowdMesh = crowd.mesh;
    this.crowdBaseY = crowd.baseY;

    const ballMat = this.stdMat("#fff9e8", 0.6);
    this.addSphere(this.ballGroup, ballMat, 0.115, 0, 0, 0);
    const patchMat = this.stdMat("#21303c", 0.65);
    const patchGeo = this.trackGeo(new THREE.CircleGeometry(0.043, 5));
    const dirs = [
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, -1, 0),
      new THREE.Vector3(1, 0.15, 0),
      new THREE.Vector3(-1, 0.15, 0),
      new THREE.Vector3(0, 0.15, 1),
      new THREE.Vector3(0, 0.15, -1),
    ];
    for (const d of dirs) {
      d.normalize();
      const patch = new THREE.Mesh(patchGeo, patchMat);
      patch.position.copy(d.clone().multiplyScalar(0.116));
      patch.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
      this.ballGroup.add(patch);
    }
    this.scene.add(this.ballGroup);

    this.ballShadowMat = this.basicMat("#132a21", 0.35);
    this.ballShadow = new THREE.Mesh(this.trackGeo(new THREE.CircleGeometry(0.18, 24)), this.ballShadowMat);
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.scene.add(this.ballShadow);

    this.shotHaloMat = this.basicMat("#ffdf6e", 0.65);
    this.shotHalo = new THREE.Mesh(this.trackGeo(new THREE.RingGeometry(0.16, 0.28, 20)), this.shotHaloMat);
    this.shotHalo.rotation.x = -Math.PI / 2;
    this.shotHalo.visible = false;
    this.scene.add(this.shotHalo);

    this.resize(canvas.clientWidth || 1, canvas.clientHeight || 1);
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.add(geo);
    return geo;
  }

  private stdMat(color: string, roughness = 0.85): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
    this.materials.add(mat);
    return mat;
  }

  private basicMat(color: string, opacity = 1): THREE.MeshBasicMaterial {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: opacity < 1,
      opacity,
      depthWrite: opacity === 1,
      side: THREE.DoubleSide,
    });
    this.materials.add(mat);
    return mat;
  }

  private addBox(
    parent: THREE.Object3D,
    mat: THREE.Material,
    sx: number,
    sy: number,
    sz: number,
    px: number,
    py: number,
    pz: number,
    castShadow = false,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(this.boxGeo, mat);
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(px, py, pz);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  private addSphere(
    parent: THREE.Object3D,
    mat: THREE.Material,
    radius: number,
    px: number,
    py: number,
    pz: number,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(this.sphereGeo, mat);
    mesh.scale.setScalar(radius);
    mesh.position.set(px, py, pz);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  }

  private buildPitch() {
    const lineMat = this.basicMat("#f5f2d9");
    const addLine = (x1: number, z1: number, x2: number, z2: number, width = 0.12) => {
      const length = Math.hypot(x2 - x1, z2 - z1);
      const mesh = this.addBox(this.scene, lineMat, length, 0.015, width, (x1 + x2) / 2, 0.023, (z1 + z2) / 2);
      mesh.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
    };
    const addArc = (cx: number, cz: number, radius: number, start: number, end: number) => {
      const positions: number[] = [];
      for (let i = 0; i < 64; i += 1) {
        const a0 = start + ((end - start) * i) / 64;
        const a1 = start + ((end - start) * (i + 1)) / 64;
        const pt = (a: number, off: number) => [cx + Math.cos(a) * (radius + off), 0.03, cz + Math.sin(a) * (radius + off)];
        positions.push(...pt(a0, 0.06), ...pt(a0, -0.06), ...pt(a1, 0.06), ...pt(a0, -0.06), ...pt(a1, -0.06), ...pt(a1, 0.06));
      }
      const geo = this.trackGeo(new THREE.BufferGeometry());
      geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      this.scene.add(new THREE.Mesh(geo, lineMat));
    };
    const addNetLine = (pts: THREE.Vector3[], mat: THREE.Material) => {
      const geo = this.trackGeo(new THREE.BufferGeometry().setFromPoints(pts));
      this.scene.add(new THREE.Line(geo, mat));
    };

    this.addBox(this.scene, this.stdMat("#1c4534"), 150, 0.18, 108, 0, -0.15, 0);
    const stripeEven = this.stdMat("#448752");
    const stripeOdd = this.stdMat("#3d7e49");
    for (let i = 0; i < 18; i += 1) {
      this.addBox(this.scene, i % 2 === 0 ? stripeEven : stripeOdd, 105 / 18, 0.04, 68, -52.5 + ((i + 0.5) * 105) / 18, -0.02, 0);
    }
    for (const z of [-34, 34]) addLine(-52.5, z, 52.5, z);
    for (const x of [-52.5, 0, 52.5]) addLine(x, -34, x, 34);
    addArc(0, 0, 9.15, 0, Math.PI * 2);
    this.addSphere(this.scene, lineMat, 0.14, 0, 0.03, 0).scale.y = 0.015;

    const poleMat = this.stdMat("#e5e4d3");
    const postMat = this.stdMat("#f1f3eb", 0.4);
    const netMat = this.basicMat("#e9f1f1", 0.42);
    for (const side of [-1, 1]) {
      const x = side * 52.5;
      const penX = side * 36;
      const boxX = side * 47;
      for (const z of [-20.16, 20.16]) addLine(x, z, penX, z);
      addLine(penX, -20.16, penX, 20.16);
      for (const z of [-9.16, 9.16]) addLine(x, z, boxX, z);
      addLine(boxX, -9.16, boxX, 9.16);
      this.addSphere(this.scene, lineMat, 0.14, side * 41.5, 0.03, 0).scale.y = 0.015;
      const arcAngle = Math.acos(5.5 / 9.15);
      addArc(side * 41.5, 0, 9.15, side === 1 ? Math.PI - arcAngle : -arcAngle, side === 1 ? Math.PI + arcAngle : arcAngle);
      for (const z of [-34, 34]) {
        const start = side === 1 ? (z === 34 ? Math.PI : Math.PI / 2) : z === 34 ? Math.PI * 1.5 : 0;
        addArc(x, z, 1, start, start + Math.PI / 2);
        this.addBox(this.scene, poleMat, 0.045, 1.45, 0.045, x, 0.72, z, true);
        this.addBox(this.scene, this.stdMat(side === 1 ? "#e9ac3d" : "#ca3e45"), 0.52, 0.34, 0.025, x + side * 0.25, 1.28, z);
      }
      for (const z of [-3.66, 3.66]) {
        this.addBox(this.scene, postMat, 0.12, 2.44, 0.12, x, 1.22, z, true);
        this.addBox(this.scene, postMat, 2.2, 0.07, 0.07, x + side * 1.1, 0.06, z);
      }
      this.addBox(this.scene, postMat, 0.12, 0.12, 7.44, x, 2.44, 0, true);
      const backX = x + side * 2.2;
      for (let i = 0; i <= 10; i += 1) {
        const h = (i * 2.44) / 10;
        addNetLine([new THREE.Vector3(backX, h, -3.66), new THREE.Vector3(backX, h, 3.66)], netMat);
        for (const z of [-3.66, 3.66]) addNetLine([new THREE.Vector3(x, h, z), new THREE.Vector3(backX, h, z)], netMat);
      }
      for (let i = 0; i <= 30; i += 1) {
        const z = -3.66 + (i * 7.32) / 30;
        addNetLine([new THREE.Vector3(backX, 0.04, z), new THREE.Vector3(backX, 2.44, z), new THREE.Vector3(x, 2.44, z)], netMat);
      }
    }
  }

  private buildStadium(lampColor: string, isNight: boolean): { mesh: THREE.InstancedMesh; baseY: Float32Array } {
    const concrete = this.stdMat("#334a5c");
    const rail = this.stdMat("#b7c5c9", 0.45);
    const tierMats = [this.stdMat("#446d89"), this.stdMat("#49667c"), this.stdMat("#678c9b"), this.stdMat("#a5b3ba")];

    for (const side of [-1, 1]) {
      for (let tier = 0; tier < 12; tier += 1) {
        this.addBox(this.scene, concrete, 126, 0.5, 1.1, 0, tier * 0.6 + 0.6, side * (43 + tier * 0.95));
        this.addBox(this.scene, tierMats[tier % tierMats.length], 125, 0.35, 0.6, 0, tier * 0.6 + 0.94, side * (43 + tier * 0.95));
        this.addBox(this.scene, concrete, 1.1, 0.5, 82, side * (62 + tier * 0.95), tier * 0.6 + 0.6, 0);
        this.addBox(this.scene, tierMats[tier % tierMats.length], 0.6, 0.35, 81, side * (62 + tier * 0.95), tier * 0.6 + 0.94, 0);
      }
      this.addBox(this.scene, rail, 126, 0.11, 0.11, 0, 1.4, side * 41.5);
      this.addBox(this.scene, concrete, 130, 0.6, 16, 0, 10, side * 51);
      this.addBox(this.scene, rail, 130, 0.12, 0.12, 0, 9.65, side * 43);
      for (let x = -60; x <= 60; x += 20) {
        this.addBox(this.scene, concrete, 0.4, 10, 0.4, x, 5, side * 55);
      }
    }

    const towerMat = this.stdMat("#2a3c4a", 0.6);
    const lampMat = isNight ? this.basicMat(lampColor) : this.stdMat(lampColor, 0.35);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const tx = sx * 68;
        const tz = sz * 46;
        this.addBox(this.scene, towerMat, 0.7, 24, 0.7, tx, 12, tz);
        const head = this.addBox(this.scene, lampMat, 4.4, 2.2, 0.6, tx - sx * 1.1, 23.2, tz - sz * 1.1);
        head.lookAt(0, 0, 0);
      }
    }

    const adColors = ["#193b58", "#e6dcc6", "#346864", "#a54e3f"];
    const adMats = adColors.map(color => this.stdMat(color));
    for (const side of [-1, 1]) {
      for (let i = 0; i < 14; i += 1) {
        this.addBox(this.scene, adMats[i % adMats.length], 7.1, 1.1, 0.2, -48.1 + i * 7.4, 0.55, side * 39);
        this.addBox(this.scene, rail, 7.1, 0.05, 0.22, -48.1 + i * 7.4, 1.12, side * 39);
      }
    }

    const northSouthCount = 2 * 12 * 120;
    const eastWestCount = 2 * 10 * 52;
    const totalCount = northSouthCount + eastWestCount;
    const fanGeo = this.trackGeo(new THREE.BoxGeometry(0.34, 0.52, 0.3));
    const fanMat = this.stdMat("#ffffff");
    const mesh = new THREE.InstancedMesh(fanGeo, fanMat, totalCount);
    const baseY = new Float32Array(totalCount);
    const palette = ["#e8ded0", "#1b344a", "#cf655b", "#7d9fa5", "#e2be70", "#396693"];
    const dummy = new THREE.Object3D();
    let idx = 0;
    for (const side of [-1, 1]) {
      for (let tier = 0; tier < 12; tier += 1) {
        for (let col = 0; col < 120; col += 1) {
          const y = tier * 0.6 + 1.3;
          dummy.position.set(-60 + col, y, side * (43 + tier * 0.95));
          dummy.scale.set(1, 0.8 + (col % 4) * 0.12, 1);
          dummy.updateMatrix();
          mesh.setMatrixAt(idx, dummy.matrix);
          mesh.setColorAt(idx, new THREE.Color(palette[(col * 7 + tier * 3) % palette.length]));
          baseY[idx] = y;
          idx += 1;
        }
      }
    }
    for (const side of [-1, 1]) {
      for (let tier = 0; tier < 10; tier += 1) {
        for (let col = 0; col < 52; col += 1) {
          const y = tier * 0.6 + 1.3;
          dummy.position.set(side * (62 + tier * 0.95), y, -38 + col * 1.5);
          dummy.scale.set(1, 0.8 + (col % 4) * 0.12, 1);
          dummy.updateMatrix();
          mesh.setMatrixAt(idx, dummy.matrix);
          mesh.setColorAt(idx, new THREE.Color(palette[(col * 5 + tier * 7 + 2) % palette.length]));
          baseY[idx] = y;
          idx += 1;
        }
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.scene.add(mesh);
    return { mesh, baseY };
  }

  private createRig(player: PlayerState): PlayerRig {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    const isKeeper = player.role === "keeper";
    const jersey = isKeeper
      ? player.side === 0
        ? this.kitKeeperHome
        : this.kitKeeperAway
      : player.side === 0
        ? this.kitHome
        : this.kitAway;
    const shorts = player.side === 0 ? this.shortsHome : this.shortsAway;
    const socks = player.side === 0 ? this.socksHome : this.socksAway;
    const skin = this.skinMats[player.id % this.skinMats.length];

    this.addBox(body, jersey, 0.52, 0.58, 0.29, 0, 1.24, 0, true);
    this.addBox(body, shorts, 0.45, 0.25, 0.29, 0, 0.91, 0, true);
    this.addBox(body, this.shortsHome, 0.14, 0.06, 0.3, 0, 1.5, 0.01);
    this.addSphere(body, skin, 0.185, 0, 1.72, 0.01).scale.multiply(new THREE.Vector3(0.92, 1.1, 0.92));
    this.addSphere(body, this.hairMat, 0.174, 0, 1.82, -0.025).scale.multiply(new THREE.Vector3(1, 0.55, 0.96));

    const leftLeg = new THREE.Group();
    const rightLeg = new THREE.Group();
    for (const [leg, dir] of [[leftLeg, -1], [rightLeg, 1]] as const) {
      leg.position.set(dir * 0.135, 0.88, 0);
      this.addBox(leg, skin, 0.16, 0.43, 0.17, 0, -0.23, 0, true);
      this.addBox(leg, socks, 0.145, 0.34, 0.15, 0, -0.59, 0, true);
      this.addBox(leg, this.bootsMat, 0.18, 0.12, 0.29, 0, -0.78, 0.065, true);
      this.addBox(leg, this.shortsHome, 0.18, 0.035, 0.29, 0, -0.83, 0.065);
      body.add(leg);
    }

    const leftArm = new THREE.Group();
    const rightArm = new THREE.Group();
    for (const [arm, dir] of [[leftArm, -1], [rightArm, 1]] as const) {
      arm.position.set(dir * 0.29, 1.43, 0);
      this.addBox(arm, jersey, 0.19, 0.23, 0.23, dir * 0.02, -0.12, 0, true);
      this.addBox(arm, skin, 0.13, 0.4, 0.14, dir * 0.025, -0.38, 0, true);
      this.addSphere(arm, isKeeper ? this.gloveMat : skin, isKeeper ? 0.1 : 0.075, dir * 0.025, -0.61, 0);
      body.add(arm);
    }

    const marker = new THREE.Group();
    const ring = new THREE.Mesh(this.ringGeo, this.markerMats[player.side === 0 ? 0 : 1]);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.055;
    marker.add(ring);

    const localRing = new THREE.Mesh(this.outerRingGeo, this.localRingMat);
    localRing.rotation.x = -Math.PI / 2;
    localRing.position.y = 0.052;
    localRing.visible = false;
    marker.add(localRing);

    const chevron = new THREE.Mesh(this.chevronGeo, this.markerMats[player.side === 0 ? 0 : 1]);
    chevron.rotation.z = Math.PI;
    chevron.position.y = 2.52;
    chevron.rotation.y = Math.PI / 2;
    marker.add(chevron);
    root.add(marker);

    const aimArrow = new THREE.Mesh(this.aimGeo, this.aimMat);
    aimArrow.rotation.x = -Math.PI / 2;
    aimArrow.position.y = 0.062;
    aimArrow.visible = false;
    root.add(aimArrow);

    const shadow = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.038;
    root.add(shadow);

    this.scene.add(root);
    return {
      root,
      body,
      leftLeg,
      rightLeg,
      leftArm,
      rightArm,
      marker,
      localRing,
      aimArrow,
      shadow,
      side: player.side,
      role: player.role,
    };
  }

  resize(width: number, height: number) {
    if (this.disposed) return;
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
  }

  render(view: View, localSeat: number) {
    if (this.disposed) return;
    const activeIds = new Set(view.players.map(p => p.id));
    for (const [id, rig] of this.rigs) {
      if (!activeIds.has(id)) {
        this.scene.remove(rig.root);
        this.rigs.delete(id);
      }
    }

    for (const p of view.players) {
      let rig = this.rigs.get(p.id);
      if (!rig || rig.side !== p.side || rig.role !== p.role) {
        if (rig) this.scene.remove(rig.root);
        rig = this.createRig(p);
        this.rigs.set(p.id, rig);
      }
      rig.root.position.set(p.x / 1000, 0, p.y / 1000);
      const yaw = Math.atan2(p.facingX, p.facingY);
      rig.body.rotation.set(0, yaw, 0);

      const running = p.action === "run";
      const wave = Math.sin(view.frame * 0.55 + p.id * 2.1);
      const speedNorm = running ? Math.min(0.85, Math.hypot(p.vx, p.vy) / 170) : 0;
      rig.leftLeg.rotation.set(wave * speedNorm, 0, -0.035);
      rig.rightLeg.rotation.set(-wave * speedNorm, 0, 0.035);
      rig.leftArm.rotation.set(-wave * speedNorm * 0.8, 0, -0.13);
      rig.rightArm.rotation.set(wave * speedNorm * 0.8, 0, 0.13);
      rig.body.position.y = running ? Math.abs(wave) * 0.045 : 0;
      rig.body.rotation.x = running ? 0.1 : 0;

      if (["pass", "through", "loft", "shot"].includes(p.action) && p.actionTick > 0) {
        const kickWave = Math.sin((Math.min(p.actionTick, 20) * Math.PI) / 20);
        rig.rightLeg.rotation.x = -kickWave * 1.55;
        rig.leftArm.rotation.x = -kickWave * 0.55;
        rig.leftArm.rotation.z = -0.3 - kickWave * 0.5;
        rig.rightArm.rotation.z = 0.3 + kickWave * 0.3;
        rig.body.rotation.x = -kickWave * 0.12;
      }

      if (p.charge > 0 && p.actionTick < 0) {
        const ratio = Math.min(p.charge / 60, 1);
        rig.rightLeg.rotation.x = ratio * 0.95;
        rig.body.rotation.x = ratio * 0.16;
        rig.aimArrow.visible = true;
        const arrowLen = 1.05 + ratio * 1.4;
        rig.aimArrow.position.set((p.facingX / 1000) * arrowLen, 0.062, (p.facingY / 1000) * arrowLen);
        rig.aimArrow.rotation.z = yaw - Math.PI;
      } else {
        rig.aimArrow.visible = false;
      }

      if (p.action === "tackle") {
        rig.body.rotation.x = -0.62;
        rig.body.position.y = -0.45;
        rig.rightLeg.rotation.x = -1.35;
        rig.leftLeg.rotation.x = -0.55;
      }

      if (p.role === "keeper") {
        rig.leftArm.rotation.z -= 0.35;
        rig.rightArm.rotation.z += 0.35;
        rig.body.position.y -= 0.08;
        if (p.diveDir !== 0) {
          rig.body.rotation.z = p.diveDir * 0.78;
          rig.body.position.y = -0.28;
          rig.leftArm.rotation.x = -1.1;
          rig.rightArm.rotation.x = -1.1;
        }
      }

      if (view.phase === "goal" && p.side === view.lastScorer) {
        rig.body.position.y += Math.abs(Math.sin(view.frame * 0.35 + p.id)) * 0.42;
        rig.leftArm.rotation.z = -2.2;
        rig.rightArm.rotation.z = 2.2;
      }

      const isControlled = view.controlled[0] === p.id || view.controlled[1] === p.id;
      rig.marker.visible = isControlled;
      rig.localRing.visible = localSeat >= 0 && localSeat < 2 && view.controlled[localSeat] === p.id;
      rig.marker.rotation.y = Math.atan2(this.camera.position.x - rig.root.position.x, this.camera.position.z - rig.root.position.z) - Math.PI / 2;
    }

    const bx = view.ball.x / 1000;
    const by = Math.max(0.115, view.ball.z / 1000);
    const bz = view.ball.y / 1000;
    this.ballRotZ -= (bx - this.lastBallX) / 0.115;
    this.ballRotX += (bz - this.lastBallY) / 0.115;
    this.lastBallX = bx;
    this.lastBallY = bz;
    this.ballGroup.position.set(bx, by, bz);
    this.ballGroup.rotation.set(this.ballRotX, 0, this.ballRotZ);

    this.ballShadow.position.set(bx, 0.05, bz);
    this.ballShadow.scale.setScalar(1 + by * 0.09);
    this.ballShadowMat.opacity = 0.38 / (1 + by * 0.16);

    const ballSpeed = Math.hypot(view.ball.vx, view.ball.vy);
    this.shotHalo.visible = view.ball.owner === -1 && ballSpeed > 720;
    if (this.shotHalo.visible) {
      this.shotHalo.position.set(bx, by, bz);
      this.shotHaloMat.opacity = Math.min(0.75, (ballSpeed - 720) / 500);
    }

    if (view.phase === "goal") {
      const bounce = Math.abs(Math.sin(view.frame * 0.3)) * 0.22;
      const limit = Math.min(this.crowdMesh.count, 360);
      for (let i = 0; i < limit; i += 1) {
        this.crowdMesh.getMatrixAt(i * 8 % this.crowdMesh.count, this.crowdMatrix.matrix);
        this.crowdMatrix.matrix.decompose(this.crowdMatrix.position, this.crowdMatrix.quaternion, this.crowdMatrix.scale);
        const idx = (i * 8) % this.crowdMesh.count;
        this.crowdMatrix.position.y = this.crowdBaseY[idx] + bounce;
        this.crowdMatrix.updateMatrix();
        this.crowdMesh.setMatrixAt(idx, this.crowdMatrix.matrix);
      }
      this.crowdMesh.instanceMatrix.needsUpdate = true;
    }

    const focusSeat = localSeat >= 0 && localSeat < 2 ? localSeat : 0;
    const focusPlayer = view.players.find(p => p.id === view.controlled[focusSeat]);
    const mixX = (view.ball.x * 0.68 + (focusPlayer?.x ?? view.ball.x) * 0.32) / 1000;
    const mixZ = (view.ball.y * 0.68 + (focusPlayer?.y ?? view.ball.y) * 0.32) / 1000;
    const leadX = (view.attackDir[focusSeat] ?? 1) * 2.5;
    this.desiredTarget.set(
      THREE.MathUtils.clamp(mixX + leadX, -39, 39),
      0,
      THREE.MathUtils.clamp(mixZ, -19, 19),
    );
    if (!this.cameraInitialized) {
      this.camTarget.copy(this.desiredTarget);
      this.cameraInitialized = true;
    } else {
      this.camTarget.lerp(this.desiredTarget, 0.14);
    }
    const aspectZoom = Math.max(1, Math.min(1.85, 1.25 / Math.max(0.4, this.camera.aspect)));
    this.camera.position.set(this.camTarget.x - 3.5, 31 * aspectZoom, this.camTarget.z + 37 * aspectZoom);
    this.camera.lookAt(this.camTarget);
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const geo of this.geometries) geo.dispose();
    for (const mat of this.materials) mat.dispose();
    this.sunLight.shadow.map?.dispose();
    this.crowdMesh.dispose();
    this.rigs.clear();
    this.scene.clear();
    this.renderer.dispose();
  }
}

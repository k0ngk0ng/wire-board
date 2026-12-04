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
  passRing: THREE.Mesh;
  aimArrow: THREE.Mesh;
  staminaGroup: THREE.Group;
  staminaFill: THREE.Mesh;
  cardBadge: THREE.Group;
  cardBadgeFace: THREE.Mesh;
  shadow: THREE.Mesh;
  side: number;
  role: string;
  visX: number;
  visZ: number;
  initialized: boolean;
};

type OfficialRig = {
  root: THREE.Group;
  body: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  yellowCard?: THREE.Mesh;
  redCard?: THREE.Mesh;
  flag?: THREE.Group;
};

type CrowdInfo = {
  torso: THREE.InstancedMesh;
  head: THREE.InstancedMesh;
  baseX: Float32Array;
  baseY: Float32Array;
  baseZ: Float32Array;
  scaleY: Float32Array;
  phase: Float32Array;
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
    sky: "#8cb0ca",
    fogNear: 135,
    fogFar: 290,
    hemiSky: "#ebf6ff",
    hemiGround: "#537246",
    hemiIntensity: 2.35,
    sunColor: "#fff6d8",
    sunIntensity: 3.2,
    sunPos: [-25, 68, 22],
    exposure: 1.12,
    lampColor: "#dce6ec",
  },
  sunset: {
    sky: "#d19b7d",
    fogNear: 120,
    fogFar: 270,
    hemiSky: "#ffe4c2",
    hemiGround: "#4f6240",
    hemiIntensity: 2.0,
    sunColor: "#ffb768",
    sunIntensity: 3.45,
    sunPos: [-55, 36, 26],
    exposure: 1.06,
    lampColor: "#ffe5a8",
  },
  night: {
    sky: "#142437",
    fogNear: 125,
    fogFar: 275,
    hemiSky: "#7faad8",
    hemiGround: "#284833",
    hemiIntensity: 1.5,
    sunColor: "#eef7ff",
    sunIntensity: 3.15,
    sunPos: [15, 70, 28],
    exposure: 1.2,
    lampColor: "#f7fbff",
  },
};

export class FootballRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(43, 1, 0.1, 360);
  private readonly geometries = new Set<THREE.BufferGeometry>();
  private readonly materials = new Set<THREE.Material>();
  private readonly rigs = new Map<number, PlayerRig>();
  private readonly boxGeo: THREE.BoxGeometry;
  private readonly sphereGeo: THREE.SphereGeometry;
  private readonly shadowGeo: THREE.CircleGeometry;
  private readonly ringGeo: THREE.RingGeometry;
  private readonly outerRingGeo: THREE.RingGeometry;
  private readonly passRingGeo: THREE.RingGeometry;
  private readonly chevronGeo: THREE.ShapeGeometry;
  private readonly aimGeo: THREE.ShapeGeometry;
  private readonly staminaTrackGeo: THREE.PlaneGeometry;
  private readonly staminaFillGeo: THREE.PlaneGeometry;
  private readonly cardBadgeBorderGeo: THREE.PlaneGeometry;
  private readonly cardBadgeFaceGeo: THREE.PlaneGeometry;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly crowd: CrowdInfo;
  private readonly crowdDummy = new THREE.Object3D();
  private readonly refereeRig: OfficialRig;
  private readonly linesmen: [OfficialRig, OfficialRig];
  private readonly ballGroup = new THREE.Group();
  private readonly ballShadow: THREE.Mesh;
  private readonly ballShadowMat: THREE.MeshBasicMaterial;
  private readonly shotHalo: THREE.Mesh;
  private readonly shotHaloMat: THREE.MeshBasicMaterial;
  private readonly trailMeshes: THREE.Mesh[] = [];
  private readonly trailMats: THREE.MeshBasicMaterial[] = [];
  private readonly trailHistory: THREE.Vector3[] = [];
  private readonly camTarget = new THREE.Vector3(0, 0, 0);
  private readonly desiredTarget = new THREE.Vector3(0, 0, 0);
  private readonly camPos = new THREE.Vector3(-2.6, 26.8, 39.5);
  private readonly desiredCamPos = new THREE.Vector3(-2.6, 26.8, 39.5);
  private readonly kitHome: THREE.MeshStandardMaterial;
  private readonly kitAway: THREE.MeshStandardMaterial;
  private readonly kitKeeperHome: THREE.MeshStandardMaterial;
  private readonly kitKeeperAway: THREE.MeshStandardMaterial;
  private readonly kitRef: THREE.MeshStandardMaterial;
  private readonly shortsHome: THREE.MeshStandardMaterial;
  private readonly shortsAway: THREE.MeshStandardMaterial;
  private readonly shortsBlack: THREE.MeshStandardMaterial;
  private readonly socksHome: THREE.MeshStandardMaterial;
  private readonly socksAway: THREE.MeshStandardMaterial;
  private readonly bootsMat: THREE.MeshStandardMaterial;
  private readonly hairMat: THREE.MeshStandardMaterial;
  private readonly gloveMat: THREE.MeshStandardMaterial;
  private readonly skinMats: THREE.MeshStandardMaterial[];
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly markerMats: [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
  private readonly localRingMat: THREE.MeshBasicMaterial;
  private readonly passRingMat: THREE.MeshBasicMaterial;
  private readonly aimMat: THREE.MeshBasicMaterial;
  private readonly staminaTrackMat: THREE.MeshBasicMaterial;
  private readonly staminaHighMat: THREE.MeshBasicMaterial;
  private readonly staminaMidMat: THREE.MeshBasicMaterial;
  private readonly staminaLowMat: THREE.MeshBasicMaterial;
  private readonly cardBorderMat: THREE.MeshBasicMaterial;
  private readonly yellowCardBadgeMat: THREE.MeshBasicMaterial;
  private readonly redCardBadgeMat: THREE.MeshBasicMaterial;
  private ballRotX = 0;
  private ballRotZ = 0;
  private lastBallX = 0;
  private lastBallY = 0;
  private ballVisX = 0;
  private ballVisY = 0.12;
  private ballVisZ = 0;
  private ballVisInit = false;
  private refVisX = 0;
  private refVisZ = -9.8;
  private refVisInit = false;
  private cameraInitialized = false;
  private closeUpActive = false;
  private width = 1;
  private height = 1;
  private renderCount = 0;
  private lastRenderAt = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, stadium: GameOptions["stadium"]) {
    const theme = THEMES[stadium] ?? THEMES.day;
    const lowPower = typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)").matches);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !lowPower,
      alpha: false,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.5 : 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = theme.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = lowPower ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;

    this.scene.background = new THREE.Color(theme.sky);
    this.scene.fog = new THREE.Fog(theme.sky, theme.fogNear, theme.fogFar);

    const hemi = new THREE.HemisphereLight(theme.hemiSky, theme.hemiGround, theme.hemiIntensity);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(theme.sunColor, theme.sunIntensity);
    this.sunLight.position.set(theme.sunPos[0], theme.sunPos[1], theme.sunPos[2]);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(lowPower ? 1024 : 2048, lowPower ? 1024 : 2048);
    this.sunLight.shadow.camera.left = -72;
    this.sunLight.shadow.camera.right = 72;
    this.sunLight.shadow.camera.top = 66;
    this.sunLight.shadow.camera.bottom = -66;
    this.sunLight.shadow.camera.far = 165;
    this.sunLight.shadow.normalBias = 0.025;
    this.sunLight.shadow.bias = -0.0001;
    this.scene.add(this.sunLight);

    this.boxGeo = this.trackGeo(new THREE.BoxGeometry(1, 1, 1));
    this.sphereGeo = this.trackGeo(new THREE.SphereGeometry(1, 12, 8));
    this.shadowGeo = this.trackGeo(new THREE.CircleGeometry(0.6, 24));
    this.ringGeo = this.trackGeo(new THREE.RingGeometry(0.7, 0.78, 36));
    this.outerRingGeo = this.trackGeo(new THREE.RingGeometry(0.86, 0.94, 36));
    this.passRingGeo = this.trackGeo(new THREE.RingGeometry(0.95, 1.12, 32));

    const chevronShape = new THREE.Shape();
    chevronShape.moveTo(0, 0.3);
    chevronShape.lineTo(-0.19, 0);
    chevronShape.lineTo(0.19, 0);
    chevronShape.closePath();
    this.chevronGeo = this.trackGeo(new THREE.ShapeGeometry(chevronShape));

    const aimShape = new THREE.Shape();
    aimShape.moveTo(0, 0.48);
    aimShape.lineTo(-0.24, 0);
    aimShape.lineTo(0.24, 0);
    aimShape.closePath();
    this.aimGeo = this.trackGeo(new THREE.ShapeGeometry(aimShape));
    this.staminaTrackGeo = this.trackGeo(new THREE.PlaneGeometry(1.18, 0.22));
    this.staminaFillGeo = this.trackGeo(new THREE.PlaneGeometry(1.06, 0.13));
    this.cardBadgeBorderGeo = this.trackGeo(new THREE.PlaneGeometry(0.36, 0.5));
    this.cardBadgeFaceGeo = this.trackGeo(new THREE.PlaneGeometry(0.28, 0.42));

    this.kitHome = this.stdMat("#1c5dbb");
    this.kitAway = this.stdMat("#bd3b41");
    this.kitKeeperHome = this.stdMat("#e6b439");
    this.kitKeeperAway = this.stdMat("#28a57a");
    this.kitRef = this.stdMat("#eed634", 0.65);
    this.shortsHome = this.stdMat("#ece9dc");
    this.shortsAway = this.stdMat("#203b5c");
    this.shortsBlack = this.stdMat("#1b2024");
    this.socksHome = this.stdMat("#2e5eae");
    this.socksAway = this.stdMat("#eee8d8");
    this.bootsMat = this.stdMat("#18252a", 0.55);
    this.hairMat = this.stdMat("#292622");
    this.gloveMat = this.stdMat("#f2f4d8");
    this.skinMats = [
      this.stdMat("#bd8262"),
      this.stdMat("#d8a980"),
      this.stdMat("#785442"),
      this.stdMat("#e2ba98"),
    ];
    this.shadowMat = this.basicMat("#132a21", 0.24);
    this.markerMats = [this.basicMat("#70e9f8"), this.basicMat("#ffc56e")];
    this.localRingMat = this.basicMat("#e8ff9c", 0.9);
    this.passRingMat = this.basicMat("#5ef5ff", 0.85);
    this.aimMat = this.basicMat("#ffe36e", 0.94);
    this.staminaTrackMat = this.basicMat("#0d1e19", 0.82);
    this.staminaHighMat = this.basicMat("#4ef078", 0.98);
    this.staminaMidMat = this.basicMat("#f7cf48", 0.98);
    this.staminaLowMat = this.basicMat("#ff5247", 0.98);
    this.cardBorderMat = this.basicMat("#141914", 0.96);
    this.yellowCardBadgeMat = this.basicMat("#ffe32b", 1);
    this.redCardBadgeMat = this.basicMat("#ff2c2c", 1);

    this.buildPitch();
    this.crowd = this.buildStadium(theme.lampColor, stadium === "night");
    this.refereeRig = this.createOfficialRig(false);
    this.linesmen = [this.createOfficialRig(true), this.createOfficialRig(true)];

    const ballMat = this.stdMat("#fff9e8", 0.6);
    this.addSphere(this.ballGroup, ballMat, 0.12, 0, 0, 0);
    const patchMat = this.stdMat("#21303c", 0.65);
    const patchGeo = this.trackGeo(new THREE.CircleGeometry(0.045, 5));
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
      patch.position.copy(d.clone().multiplyScalar(0.121));
      patch.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
      this.ballGroup.add(patch);
    }
    this.scene.add(this.ballGroup);

    this.ballShadowMat = this.basicMat("#132a21", 0.35);
    this.ballShadow = new THREE.Mesh(this.trackGeo(new THREE.CircleGeometry(0.19, 24)), this.ballShadowMat);
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.scene.add(this.ballShadow);

    this.shotHaloMat = this.basicMat("#ffdf6e", 0.72);
    this.shotHalo = new THREE.Mesh(this.trackGeo(new THREE.RingGeometry(0.17, 0.32, 20)), this.shotHaloMat);
    this.shotHalo.rotation.x = -Math.PI / 2;
    this.shotHalo.visible = false;
    this.scene.add(this.shotHalo);

    const trailColors = ["#ffdf66", "#ff9b42", "#f55a3b", "#64b6ff", "#4995f0", "#3a7bd5"];
    for (let i = 0; i < trailColors.length; i += 1) {
      const mat = this.basicMat(trailColors[i], 0.55 - i * 0.08);
      const mesh = new THREE.Mesh(this.sphereGeo, mat);
      mesh.scale.setScalar(0.13 - i * 0.015);
      mesh.visible = false;
      this.scene.add(mesh);
      this.trailMats.push(mat);
      this.trailMeshes.push(mesh);
    }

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

    this.addBox(this.scene, this.stdMat("#26593b"), 148, 0.18, 104, 0, -0.15, 0);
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
    const netMat = this.basicMat("#e9f1f1", 0.45);
    for (const side of [-1, 1]) {
      const x = side * 52.5;
      const penX = side * 36;
      const boxX = side * 47;
      for (const z of [-20.16, 20.16]) addLine(x, z, penX, z);
      addLine(penX, -20.16, penX, 20.16);
      for (const z of [-9.16, 9.16]) addLine(x, z, boxX, z);
      addLine(boxX, -9.16, boxX, 9.16);
      this.addSphere(this.scene, lineMat, 0.15, side * 41.5, 0.03, 0).scale.y = 0.015;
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

  private buildStadium(lampColor: string, isNight: boolean): CrowdInfo {
    const concrete = this.stdMat("#34495a");
    const stepDark = this.stdMat("#263948");
    const rail = this.stdMat("#d4dfe2", 0.45);
    const tierMats = [this.stdMat("#3d5a73"), this.stdMat("#365066")];

    for (const side of [-1, 1]) {
      this.addBox(this.scene, concrete, 118, 1.25, 0.6, 0, 0.62, side * 37.3);
      this.addBox(this.scene, rail, 118, 0.12, 0.12, 0, 1.32, side * 37.1);
      this.addBox(this.scene, concrete, 0.6, 1.25, 76, side * 56.3, 0.62, 0);
      this.addBox(this.scene, rail, 0.12, 0.12, 76, side * 56.1, 1.32, 0);

      for (let tier = 0; tier < 10; tier += 1) {
        const y = 1.25 + tier * 0.72;
        const zPos = side * (38.1 + tier * 1.05);
        const xPos = side * (57.1 + tier * 1.05);
        this.addBox(this.scene, concrete, 118, 0.72, 1.15, 0, y, zPos);
        this.addBox(this.scene, tierMats[tier % 2], 117, 0.16, 0.65, 0, y + 0.38, zPos);
        this.addBox(this.scene, concrete, 1.15, 0.72, 76, xPos, y, 0);
        this.addBox(this.scene, tierMats[tier % 2], 0.65, 0.16, 75, xPos, y + 0.38, 0);
      }

      if (side === -1) {
        this.addBox(this.scene, stepDark, 122, 0.55, 13.5, 0, 10.6, side * 44.5);
        this.addBox(this.scene, rail, 122, 0.15, 0.15, 0, 10.2, side * 38.0);
        for (let x = -56; x <= 56; x += 18.6) {
          this.addBox(this.scene, concrete, 0.42, 10.5, 0.42, x, 5.2, side * 49.2);
        }
      }
      this.addBox(this.scene, stepDark, 13.5, 0.55, 80, side * 63.5, 10.6, 0);
      this.addBox(this.scene, rail, 0.15, 0.15, 80, side * 57.0, 10.2, 0);
    }

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const corner = new THREE.Group();
        corner.position.set(sx * 57.5, 0, sz * 38.5);
        corner.rotation.y = Math.atan2(-sx, -sz);
        for (let tier = 0; tier < 10; tier += 1) {
          this.addBox(corner, concrete, 18, 0.72, 1.15, 0, 1.25 + tier * 0.72, -tier * 1.05 - 1.2);
        }
        this.scene.add(corner);
      }
    }

    const bannerColors = ["#1c5dbb", "#f5f2e6", "#d94348", "#f1c446", "#2c89c9", "#bd3b41"];
    const bannerMats = bannerColors.map(color => this.stdMat(color, 0.6));
    for (const side of [-1, 1]) {
      for (let i = 0; i < 16; i += 1) {
        this.addBox(this.scene, bannerMats[i % bannerMats.length], 6.4, 0.72, 0.08, -50.2 + i * 6.7, 0.84, side * 36.95);
      }
      for (let i = 0; i < 10; i += 1) {
        const mat = side < 0 ? bannerMats[i % 2 === 0 ? 0 : 1] : bannerMats[i % 2 === 0 ? 2 : 3];
        this.addBox(this.scene, mat, 0.08, 0.72, 6.4, side * 55.95, 0.84, -31.5 + i * 7.0);
      }
    }

    const adColors = ["#153c61", "#f0e6cc", "#1d6e56", "#b84038", "#e8b93c"];
    const adMats = adColors.map(color => this.stdMat(color, 0.55));
    for (const side of [-1, 1]) {
      for (let i = 0; i < 16; i += 1) {
        this.addBox(this.scene, adMats[i % adMats.length], 6.3, 0.95, 0.18, -48.5 + i * 6.5, 0.48, side * 35.8);
      }
      for (let i = 0; i < 10; i += 1) {
        this.addBox(this.scene, adMats[(i + 2) % adMats.length], 0.18, 0.95, 6.4, side * 54.8, 0.48, -30.5 + i * 6.8);
      }
    }

    const glassMat = this.basicMat("#c9e5ef", 0.35);
    const benchMat = this.stdMat("#263746");
    for (const bx of [-12, 12]) {
      this.addBox(this.scene, benchMat, 7.6, 0.14, 1.5, bx, 2.05, -35.2);
      this.addBox(this.scene, glassMat, 7.6, 1.9, 0.08, bx, 1.05, -35.9);
      this.addBox(this.scene, benchMat, 7.2, 0.42, 0.55, bx, 0.35, -35.4);
      const subJersey = bx < 0 ? this.kitHome : this.kitAway;
      for (let k = 0; k < 5; k += 1) {
        const sx = bx - 2.6 + k * 1.3;
        this.addBox(this.scene, subJersey, 0.42, 0.52, 0.28, sx, 0.82, -35.3);
        this.addSphere(this.scene, this.skinMats[k % this.skinMats.length], 0.16, sx, 1.24, -35.3);
      }
    }

    const towerMat = this.stdMat("#2a3c4a", 0.6);
    const lampMat = isNight ? this.basicMat(lampColor) : this.stdMat(lampColor, 0.35);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const tx = sx * 64;
        const tz = sz * 44;
        this.addBox(this.scene, towerMat, 0.72, 25, 0.72, tx, 12.5, tz);
        const head = this.addBox(this.scene, lampMat, 4.6, 2.3, 0.6, tx - sx * 1.1, 24.2, tz - sz * 1.1);
        head.lookAt(0, 0, 0);
      }
    }

    type FanSpot = { x: number; y: number; z: number; color: string; headColor: string; scaleY: number; phase: number };
    const spots: FanSpot[] = [];
    const mixedPalette = ["#2875e3", "#e2474b", "#f4f1e4", "#f5c842", "#47c4df", "#ef7a48", "#35a474", "#ffffff"];
    const homePalette = ["#1f6be0", "#4db2ff", "#f4f1e4", "#ffd24d", "#184ca8"];
    const awayPalette = ["#d93c42", "#ff7766", "#f4f1e4", "#ffd24d", "#9e252c"];
    const headPalette = ["#d9a982", "#bd8262", "#f0c8a4", "#7e5946", "#2a241f", "#e8c24a"];

    for (const side of [-1, 1]) {
      for (let tier = 0; tier < 10; tier += 1) {
        for (let col = 0; col < 108; col += 1) {
          const hash = (col * 17 + tier * 31 + (side > 0 ? 7 : 3)) % 97;
          if (hash % 13 === 0) continue;
          const x = -56 + col * 1.05 + ((tier % 2) * 0.38);
          const y = 1.92 + tier * 0.72;
          const z = side * (38.1 + tier * 1.05);
          const pal = x < -14 ? homePalette : x > 14 ? awayPalette : mixedPalette;
          spots.push({
            x,
            y,
            z,
            color: pal[(col * 5 + tier * 3) % pal.length],
            headColor: headPalette[(col * 7 + tier * 11) % headPalette.length],
            scaleY: 0.88 + (hash % 5) * 0.08,
            phase: (col * 0.37 + tier * 0.9) % (Math.PI * 2),
          });
        }
      }
    }
    for (const side of [-1, 1]) {
      for (let tier = 0; tier < 10; tier += 1) {
        for (let col = 0; col < 66; col += 1) {
          const hash = (col * 19 + tier * 29 + (side > 0 ? 11 : 5)) % 89;
          if (hash % 14 === 0) continue;
          const x = side * (57.1 + tier * 1.05);
          const y = 1.92 + tier * 0.72;
          const z = -35 + col * 1.08 + ((tier % 2) * 0.35);
          const pal = side < 0 ? homePalette : awayPalette;
          spots.push({
            x,
            y,
            z,
            color: pal[(col * 3 + tier * 7) % pal.length],
            headColor: headPalette[(col * 11 + tier * 5) % headPalette.length],
            scaleY: 0.88 + (hash % 5) * 0.08,
            phase: (col * 0.41 + tier * 0.7) % (Math.PI * 2),
          });
        }
      }
    }
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const angle = Math.atan2(-sx, -sz);
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        for (let tier = 0; tier < 9; tier += 1) {
          for (let col = 0; col < 14; col += 1) {
            const lx = -7.2 + col * 1.1;
            const lz = -tier * 1.05 - 1.2;
            const wx = sx * 57.5 + lx * cosA + lz * sinA;
            const wz = sz * 38.5 - lx * sinA + lz * cosA;
            const pal = sx < 0 ? homePalette : awayPalette;
            spots.push({
              x: wx,
              y: 1.92 + tier * 0.72,
              z: wz,
              color: pal[(col * 5 + tier * 3) % pal.length],
              headColor: headPalette[(col * 3 + tier * 7) % headPalette.length],
              scaleY: 0.92 + ((col + tier) % 3) * 0.08,
              phase: (col * 0.5 + tier * 0.8) % (Math.PI * 2),
            });
          }
        }
      }
    }

    const total = spots.length;
    const torsoGeo = this.trackGeo(new THREE.BoxGeometry(0.52, 0.62, 0.36));
    const headGeo = this.trackGeo(new THREE.SphereGeometry(0.21, 7, 5));
    const fanMat = this.stdMat("#ffffff", 0.75);
    const torso = new THREE.InstancedMesh(torsoGeo, fanMat, total);
    const head = new THREE.InstancedMesh(headGeo, fanMat, total);
    const baseX = new Float32Array(total);
    const baseY = new Float32Array(total);
    const baseZ = new Float32Array(total);
    const scaleY = new Float32Array(total);
    const phase = new Float32Array(total);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < total; i += 1) {
      const sp = spots[i];
      baseX[i] = sp.x;
      baseY[i] = sp.y;
      baseZ[i] = sp.z;
      scaleY[i] = sp.scaleY;
      phase[i] = sp.phase;

      dummy.position.set(sp.x, sp.y, sp.z);
      dummy.scale.set(1, sp.scaleY, 1);
      dummy.updateMatrix();
      torso.setMatrixAt(i, dummy.matrix);
      torso.setColorAt(i, new THREE.Color(sp.color));

      dummy.position.set(sp.x, sp.y + 0.44 * sp.scaleY, sp.z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      head.setMatrixAt(i, dummy.matrix);
      head.setColorAt(i, new THREE.Color(sp.headColor));
    }
    torso.instanceMatrix.needsUpdate = true;
    head.instanceMatrix.needsUpdate = true;
    if (torso.instanceColor) torso.instanceColor.needsUpdate = true;
    if (head.instanceColor) head.instanceColor.needsUpdate = true;
    this.scene.add(torso);
    this.scene.add(head);
    return { torso, head, baseX, baseY, baseZ, scaleY, phase };
  }

  private createOfficialRig(isLinesman: boolean): OfficialRig {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    const skin = this.skinMats[isLinesman ? 1 : 3];

    this.addBox(body, this.kitRef, 0.5, 0.58, 0.28, 0, 1.24, 0, true);
    this.addBox(body, this.shortsBlack, 0.16, 0.08, 0.3, 0, 1.5, 0.01);
    this.addBox(body, this.shortsBlack, 0.1, 0.12, 0.02, 0.12, 1.3, 0.15);
    this.addBox(body, this.shortsBlack, 0.44, 0.25, 0.28, 0, 0.91, 0, true);
    this.addSphere(body, skin, 0.18, 0, 1.72, 0.01).scale.multiply(new THREE.Vector3(0.92, 1.1, 0.92));
    this.addSphere(body, this.hairMat, 0.17, 0, 1.82, -0.025).scale.multiply(new THREE.Vector3(1, 0.55, 0.96));

    const leftLeg = new THREE.Group();
    const rightLeg = new THREE.Group();
    for (const [leg, dir] of [[leftLeg, -1], [rightLeg, 1]] as const) {
      leg.position.set(dir * 0.13, 0.88, 0);
      this.addBox(leg, skin, 0.15, 0.43, 0.16, 0, -0.23, 0, true);
      this.addBox(leg, this.shortsBlack, 0.14, 0.34, 0.15, 0, -0.59, 0, true);
      this.addBox(leg, this.bootsMat, 0.17, 0.12, 0.28, 0, -0.78, 0.06, true);
      body.add(leg);
    }

    const leftArm = new THREE.Group();
    const rightArm = new THREE.Group();
    for (const [arm, dir] of [[leftArm, -1], [rightArm, 1]] as const) {
      arm.position.set(dir * 0.28, 1.43, 0);
      this.addBox(arm, this.kitRef, 0.18, 0.23, 0.22, dir * 0.02, -0.12, 0, true);
      this.addBox(arm, skin, 0.12, 0.38, 0.13, dir * 0.025, -0.37, 0, true);
      this.addSphere(arm, skin, 0.075, dir * 0.025, -0.59, 0);
      body.add(arm);
    }

    let yellowCard: THREE.Mesh | undefined;
    let redCard: THREE.Mesh | undefined;
    let flag: THREE.Group | undefined;

    if (!isLinesman) {
      const yMat = this.basicMat("#ffe42e");
      const rMat = this.basicMat("#ff2828");
      yellowCard = this.addBox(rightArm, yMat, 0.24, 0.34, 0.03, 0.03, -0.78, 0.04);
      redCard = this.addBox(rightArm, rMat, 0.24, 0.34, 0.03, 0.03, -0.78, 0.04);
      yellowCard.visible = false;
      redCard.visible = false;
    } else {
      flag = new THREE.Group();
      flag.position.set(0.03, -0.58, 0.04);
      this.addBox(flag, this.stdMat("#eceae0"), 0.035, 0.65, 0.035, 0, -0.28, 0);
      this.addBox(flag, this.basicMat("#ff8b22"), 0.34, 0.24, 0.02, 0.17, -0.48, 0);
      this.addBox(flag, this.basicMat("#ffe340"), 0.17, 0.12, 0.025, 0.25, -0.42, 0);
      rightArm.add(flag);
    }

    const shadow = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.038;
    root.add(shadow);

    this.scene.add(root);
    return { root, body, leftLeg, rightLeg, leftArm, rightArm, yellowCard, redCard, flag };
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
      this.addSphere(arm, isKeeper ? this.gloveMat : skin, isKeeper ? 0.11 : 0.075, dir * 0.025, -0.61, 0);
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

    const passRing = new THREE.Mesh(this.passRingGeo, this.passRingMat);
    passRing.rotation.x = -Math.PI / 2;
    passRing.position.y = 0.058;
    passRing.visible = false;
    root.add(passRing);

    const aimArrow = new THREE.Mesh(this.aimGeo, this.aimMat);
    aimArrow.rotation.x = -Math.PI / 2;
    aimArrow.position.y = 0.064;
    aimArrow.visible = false;
    root.add(aimArrow);

    const staminaGroup = new THREE.Group();
    staminaGroup.position.set(0, 2.26, 0);
    const staminaTrack = new THREE.Mesh(this.staminaTrackGeo, this.staminaTrackMat);
    staminaTrack.renderOrder = 10;
    staminaGroup.add(staminaTrack);
    const staminaFill = new THREE.Mesh(this.staminaFillGeo, this.staminaHighMat);
    staminaFill.position.z = 0.04;
    staminaFill.renderOrder = 11;
    staminaGroup.add(staminaFill);

    const cardBadge = new THREE.Group();
    cardBadge.position.set(0.84, 0.08, 0.04);
    const cardBorder = new THREE.Mesh(this.cardBadgeBorderGeo, this.cardBorderMat);
    cardBorder.renderOrder = 12;
    cardBadge.add(cardBorder);
    const cardBadgeFace = new THREE.Mesh(this.cardBadgeFaceGeo, this.yellowCardBadgeMat);
    cardBadgeFace.position.z = 0.02;
    cardBadgeFace.renderOrder = 13;
    cardBadge.add(cardBadgeFace);
    cardBadge.visible = false;
    staminaGroup.add(cardBadge);
    root.add(staminaGroup);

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
      passRing,
      aimArrow,
      staminaGroup,
      staminaFill,
      cardBadge,
      cardBadgeFace,
      shadow,
      side: player.side,
      role: player.role,
      visX: player.x / 1000,
      visZ: player.y / 1000,
      initialized: false,
    };
  }

  getStaminaBarCount(): number {
    let count = 0;
    for (const rig of this.rigs.values()) {
      if (rig.root.visible && rig.staminaGroup.visible) count += 1;
    }
    return count;
  }

  getYellowCardBadgeCount(): number {
    let count = 0;
    for (const rig of this.rigs.values()) {
      if (rig.root.visible && rig.cardBadge.visible && rig.cardBadgeFace.material === this.yellowCardBadgeMat) count += 1;
    }
    return count;
  }

  isRefereeCloseUp(): boolean {
    return this.closeUpActive;
  }

  resize(width: number, height: number) {
    if (this.disposed) return;
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
  }

  private animateCrowd(view: View) {
    const step = view.phase === "goal" ? 3 : 6;
    if (this.renderCount % step !== 0) return;
    const count = this.crowd.torso.count;
    const ballSpeed = Math.hypot(view.ball.vx, view.ball.vy);
    const inDangerZone = Math.abs(view.ball.x) > 33000;
    const excited = view.phase === "goal" || view.phase === "foul" || view.phase === "penalty" || ballSpeed > 780 || inDangerZone;
    const amp = view.phase === "goal" ? 0.42 : excited ? 0.2 : 0.075;
    const freq = view.phase === "goal" ? 0.34 : excited ? 0.22 : 0.1;
    const batch = view.phase === "goal" ? 650 : 320;
    const stride = Math.max(1, Math.floor(count / batch));
    const offset = view.frame % stride;

    for (let idx = offset; idx < count; idx += stride) {
      const sy = this.crowd.scaleY[idx];
      const bounce = Math.abs(Math.sin(view.frame * freq + this.crowd.phase[idx])) * amp;
      const x = this.crowd.baseX[idx];
      const y = this.crowd.baseY[idx] + bounce;
      const z = this.crowd.baseZ[idx];

      this.crowdDummy.position.set(x, y, z);
      this.crowdDummy.scale.set(1, sy, 1);
      this.crowdDummy.updateMatrix();
      this.crowd.torso.setMatrixAt(idx, this.crowdDummy.matrix);

      this.crowdDummy.position.set(x, y + 0.44 * sy, z);
      this.crowdDummy.scale.set(1, 1, 1);
      this.crowdDummy.updateMatrix();
      this.crowd.head.setMatrixAt(idx, this.crowdDummy.matrix);
    }
    this.crowd.torso.instanceMatrix.needsUpdate = true;
    this.crowd.head.instanceMatrix.needsUpdate = true;
  }

  private renderOfficials(view: View, refAlpha: number, lmAlpha: number) {
    const ref = view.referee;
    if (ref) {
      const tx = ref.x / 1000;
      const tz = ref.y / 1000;
      if (!this.refVisInit || Math.hypot(tx - this.refVisX, tz - this.refVisZ) > 3.5) {
        this.refVisX = tx;
        this.refVisZ = tz;
        this.refVisInit = true;
      } else {
        this.refVisX = THREE.MathUtils.lerp(this.refVisX, tx, refAlpha);
        this.refVisZ = THREE.MathUtils.lerp(this.refVisZ, tz, refAlpha);
      }
      this.refereeRig.root.position.set(this.refVisX, 0, this.refVisZ);
      const yaw = Math.atan2(ref.facingX, ref.facingY);
      this.refereeRig.body.rotation.set(0, yaw, 0);
      const running = ref.action === "run" || Math.hypot(ref.vx, ref.vy) > 15;
      const wave = Math.sin(view.frame * 0.5);
      const speedNorm = running ? Math.min(0.75, Math.hypot(ref.vx, ref.vy) / 140) : 0;
      this.refereeRig.leftLeg.rotation.set(wave * speedNorm, 0, -0.03);
      this.refereeRig.rightLeg.rotation.set(-wave * speedNorm, 0, 0.03);
      this.refereeRig.leftArm.rotation.set(-wave * speedNorm * 0.7, 0, -0.14);
      this.refereeRig.rightArm.rotation.set(wave * speedNorm * 0.7, 0, 0.14);
      this.refereeRig.body.position.y = running ? Math.abs(wave) * 0.04 : 0;

      const showYellow = ref.card === "yellow";
      const showRed = ref.card === "red";
      if (this.refereeRig.yellowCard) this.refereeRig.yellowCard.visible = showYellow;
      if (this.refereeRig.redCard) this.refereeRig.redCard.visible = showRed;

      if (showYellow || showRed) {
        this.refereeRig.rightArm.rotation.set(-Math.PI + 0.22, 0, 0.18);
        this.refereeRig.leftArm.rotation.set(-0.2, 0, -0.25);
      } else if (ref.action === "whistle") {
        this.refereeRig.rightArm.rotation.set(-2.15, 0, -0.35);
      }
    }

    const bx = THREE.MathUtils.clamp(view.ball.x / 1000, -48, 48);
    const raiseFlag =
      view.phase === "throw_in" ||
      view.phase === "corner" ||
      view.phase === "foul" ||
      view.phase === "offside" ||
      view.phase === "backpass" ||
      view.phase === "goal";
    for (let i = 0; i < 2; i += 1) {
      const lm = this.linesmen[i];
      const sideSign = i === 0 ? -1 : 1;
      const targetX = i === 0 ? Math.min(0, bx) : Math.max(0, bx);
      const nextX = THREE.MathUtils.lerp(lm.root.position.x, targetX, lmAlpha);
      const vx = nextX - lm.root.position.x;
      lm.root.position.set(nextX, 0, sideSign * 34.9);
      lm.body.rotation.set(0, sideSign < 0 ? 0 : Math.PI, 0);
      const moving = Math.abs(vx) > 0.02;
      const w = Math.sin(view.frame * 0.55 + i * 3);
      lm.leftLeg.rotation.set(moving ? w * 0.55 : 0, 0, 0);
      lm.rightLeg.rotation.set(moving ? -w * 0.55 : 0, 0, 0);
      lm.leftArm.rotation.set(moving ? -w * 0.4 : 0, 0, -0.12);
      lm.rightArm.rotation.set(raiseFlag ? -2.75 : moving ? w * 0.35 : -0.25, 0, 0.15);
    }
  }

  render(view: View, localSeat: number) {
    if (this.disposed) return;
    const now = performance.now();
    const dt = this.lastRenderAt > 0 ? Math.min(0.05, Math.max(0.004, (now - this.lastRenderAt) / 1000)) : 1 / 60;
    this.lastRenderAt = now;
    this.renderCount += 1;
    const playerAlpha = 1 - Math.exp(-dt * 22);
    const ballAlpha = 1 - Math.exp(-dt * 28);
    const refAlpha = 1 - Math.exp(-dt * 20);
    const lmAlpha = 1 - Math.exp(-dt * 8);
    const camAlpha = 1 - Math.exp(-dt * 9);
    const activeIds = new Set(view.players.map(p => p.id));
    for (const [id, rig] of this.rigs) {
      if (!activeIds.has(id)) {
        this.scene.remove(rig.root);
        this.rigs.delete(id);
      }
    }

    const isCardCloseUp =
      view.phase === "foul" &&
      Boolean(
        view.referee &&
          (view.referee.card === "yellow" ||
            view.referee.card === "red" ||
            view.foulCard === "yellow" ||
            view.foulCard === "red" ||
            view.foulCard === "second_yellow"),
      );
    this.closeUpActive = isCardCloseUp;

    for (const p of view.players) {
      let rig = this.rigs.get(p.id);
      if (!rig || rig.side !== p.side || rig.role !== p.role) {
        if (rig) this.scene.remove(rig.root);
        rig = this.createRig(p);
        this.rigs.set(p.id, rig);
      }
      const showingSendOff = p.sentOff && isCardCloseUp && view.foulActor === p.id;
      if (p.sentOff && !showingSendOff) {
        rig.root.visible = false;
        continue;
      }
      rig.root.visible = true;
      const px = p.x / 1000;
      const pz = p.y / 1000;
      if (!rig.initialized || Math.hypot(px - rig.visX, pz - rig.visZ) > 3.5) {
        rig.visX = px;
        rig.visZ = pz;
        rig.initialized = true;
      } else {
        rig.visX = THREE.MathUtils.lerp(rig.visX, px, playerAlpha);
        rig.visZ = THREE.MathUtils.lerp(rig.visZ, pz, playerAlpha);
      }
      rig.root.position.set(rig.visX, 0, rig.visZ);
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

      const holdingThrowIn = (view.phase === "throw_in" && view.setPieceReady && view.ball.owner === p.id) || p.action === "throw_in";
      if (holdingThrowIn) {
        rig.leftLeg.rotation.set(0, 0, -0.035);
        rig.rightLeg.rotation.set(0, 0, 0.035);
        if (p.action === "throw_in" && p.actionTick > 0) {
          const throwT = Math.min(p.actionTick, 14) / 14;
          const armPitch = -3.05 + throwT * 1.9;
          rig.leftArm.rotation.set(armPitch, 0, 0.16);
          rig.rightArm.rotation.set(armPitch, 0, -0.16);
          rig.body.rotation.x = -0.18 + throwT * 0.36;
        } else {
          rig.leftArm.rotation.set(-2.9, 0, 0.16);
          rig.rightArm.rotation.set(-2.9, 0, -0.16);
          rig.body.rotation.x = -0.14;
        }
      } else if (["pass", "through", "loft", "shot"].includes(p.action) && p.actionTick > 0) {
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
        const arrowLen = 1.05 + ratio * 1.65;
        rig.aimArrow.position.set((p.facingX / 1000) * arrowLen, 0.064, (p.facingY / 1000) * arrowLen);
        rig.aimArrow.rotation.z = yaw - Math.PI;
      } else {
        rig.aimArrow.visible = false;
      }

      if (p.action === "header" && p.actionTick > 0) {
        const t = Math.min(p.actionTick, 22) / 22;
        const lift = Math.sin(t * Math.PI);
        rig.body.position.y = lift * 0.78;
        const snap = t < 0.35 ? -0.26 * (t / 0.35) : 0.36 * Math.sin(Math.min(1, (t - 0.35) / 0.45) * Math.PI);
        rig.body.rotation.x = snap;
        rig.leftLeg.rotation.x = lift * 0.32;
        rig.rightLeg.rotation.x = -lift * 0.24;
        rig.leftArm.rotation.z = -0.35 - lift * 0.85;
        rig.rightArm.rotation.z = 0.35 + lift * 0.85;
        rig.shadow.scale.setScalar(Math.max(0.55, 1 - lift * 0.35));
      } else {
        rig.shadow.scale.setScalar(1);
      }

      if (p.action === "tackle") {
        rig.body.rotation.x = -1.12;
        rig.body.position.y = -0.52;
        rig.rightLeg.rotation.x = -1.45;
        rig.leftLeg.rotation.x = -0.4;
        rig.leftArm.rotation.z = -0.85;
        rig.rightArm.rotation.z = 0.65;
      }

      if (p.action === "fallen") {
        const t = p.actionTick;
        let tilt = 1;
        if (t <= 10) tilt = t / 10;
        else if (t >= 38) tilt = Math.max(0, (50 - t) / 12);
        rig.body.rotation.x = -1.52 * tilt;
        rig.body.rotation.z = 0.35 * tilt * (p.id % 2 === 0 ? 1 : -1);
        rig.body.position.y = 0.2 * tilt;
        rig.leftLeg.rotation.x = -0.4 * tilt;
        rig.rightLeg.rotation.x = 0.35 * tilt;
        rig.leftArm.rotation.z = -1.15 * tilt;
        rig.rightArm.rotation.z = 1.15 * tilt;
        rig.leftArm.rotation.x = -0.6 * tilt;
        rig.rightArm.rotation.x = -0.5 * tilt;
      }

      if (p.role === "keeper") {
        rig.leftArm.rotation.z -= 0.35;
        rig.rightArm.rotation.z += 0.35;
        rig.body.position.y -= 0.06;
        if (p.keeperHold > 0 && view.ball.owner === p.id) {
          rig.leftArm.rotation.set(-1.15, 0, 0.25);
          rig.rightArm.rotation.set(-1.15, 0, -0.25);
        }
        if (p.action === "dive" && p.diveDir !== 0) {
          const arc = Math.sin((Math.min(p.actionTick, 24) * Math.PI) / 24);
          rig.body.rotation.z = p.diveDir * 1.38;
          rig.body.position.y = 0.22 + arc * 0.42;
          rig.leftArm.rotation.set(-Math.PI + 0.15, 0, -0.15);
          rig.rightArm.rotation.set(-Math.PI + 0.15, 0, 0.15);
          rig.leftLeg.rotation.x = 0.25;
          rig.rightLeg.rotation.x = -0.15;
        }
      }

      if (view.phase === "goal" && p.side === view.lastScorer) {
        rig.body.position.y += Math.abs(Math.sin(view.frame * 0.35 + p.id)) * 0.44;
        rig.leftArm.rotation.z = -2.2;
        rig.rightArm.rotation.z = 2.2;
      }

      const isControlled = view.controlled[0] === p.id || view.controlled[1] === p.id;
      rig.marker.visible = isControlled;
      rig.localRing.visible = localSeat >= 0 && localSeat < 2 && view.controlled[localSeat] === p.id;
      rig.passRing.visible = view.ball.owner === -1 && view.ball.passTarget === p.id;
      if (rig.passRing.visible) {
        const pulse = 1 + Math.sin(view.frame * 0.45) * 0.16;
        rig.passRing.scale.setScalar(pulse);
      }
      rig.marker.rotation.y = Math.atan2(this.camera.position.x - rig.root.position.x, this.camera.position.z - rig.root.position.z) - Math.PI / 2;

      const stamRatio = Math.max(0.03, Math.min(1, p.stamina / 1000));
      rig.staminaGroup.visible = true;
      rig.staminaFill.scale.x = stamRatio;
      rig.staminaFill.position.x = -0.53 * (1 - stamRatio);
      rig.staminaFill.material = p.exhausted || p.stamina < 200 ? this.staminaLowMat : p.stamina < 500 ? this.staminaMidMat : this.staminaHighMat;
      const showRedBadge = p.sentOff && isCardCloseUp && view.foulActor === p.id && view.referee?.card === "red";
      const showYellowBadge = !showRedBadge && p.yellowCards >= 1;
      rig.cardBadge.visible = showRedBadge || showYellowBadge;
      rig.cardBadgeFace.material = showRedBadge ? this.redCardBadgeMat : this.yellowCardBadgeMat;
    }

    this.renderOfficials(view, refAlpha, lmAlpha);

    const rawBx = view.ball.x / 1000;
    const rawBy = Math.max(0.12, view.ball.z / 1000);
    const rawBz = view.ball.y / 1000;
    if (!this.ballVisInit || Math.hypot(rawBx - this.ballVisX, rawBz - this.ballVisZ) > 4.0) {
      this.ballVisX = rawBx;
      this.ballVisY = rawBy;
      this.ballVisZ = rawBz;
      this.ballVisInit = true;
    } else {
      this.ballVisX = THREE.MathUtils.lerp(this.ballVisX, rawBx, ballAlpha);
      this.ballVisY = THREE.MathUtils.lerp(this.ballVisY, rawBy, ballAlpha);
      this.ballVisZ = THREE.MathUtils.lerp(this.ballVisZ, rawBz, ballAlpha);
    }
    const bx = this.ballVisX;
    const by = this.ballVisY;
    const bz = this.ballVisZ;
    this.ballRotZ -= (bx - this.lastBallX) / 0.12;
    this.ballRotX += (bz - this.lastBallY) / 0.12;
    this.lastBallX = bx;
    this.lastBallY = bz;
    this.ballGroup.position.set(bx, by, bz);
    this.ballGroup.rotation.set(this.ballRotX, 0, this.ballRotZ);

    this.ballShadow.position.set(bx, 0.05, bz);
    this.ballShadow.scale.setScalar(1 + by * 0.09);
    this.ballShadowMat.opacity = 0.38 / (1 + by * 0.16);

    const ballSpeed = Math.hypot(view.ball.vx, view.ball.vy);
    const blazing = view.ball.owner === -1 && ballSpeed > 740;
    this.shotHalo.visible = blazing;
    if (blazing) {
      this.shotHalo.position.set(bx, by, bz);
      this.shotHaloMat.opacity = Math.min(0.82, (ballSpeed - 700) / 480);
      this.trailHistory.unshift(new THREE.Vector3(bx, by, bz));
      if (this.trailHistory.length > this.trailMeshes.length) this.trailHistory.pop();
      for (let i = 0; i < this.trailMeshes.length; i += 1) {
        const pt = this.trailHistory[i];
        if (pt) {
          this.trailMeshes[i].visible = true;
          this.trailMeshes[i].position.copy(pt);
        } else {
          this.trailMeshes[i].visible = false;
        }
      }
    } else {
      this.trailHistory.length = 0;
      for (const m of this.trailMeshes) m.visible = false;
    }

    this.animateCrowd(view);

    const isShootout = view.phase === "shootout_aim" || view.phase === "shootout_live" || view.phase === "shootout_pause";
    const aspectZoom = Math.max(1, Math.min(1.85, 1.25 / Math.max(0.4, this.camera.aspect)));
    if (isCardCloseUp && view.referee) {
      const fLen = Math.hypot(view.referee.facingX, view.referee.facingY) || 1;
      const fx = view.referee.facingX / fLen;
      const fz = view.referee.facingY / fLen;
      const sx = -fz;
      const sz = fx;
      this.desiredTarget.set(this.refVisX + fx * 0.45, 1.48, this.refVisZ + fz * 0.45);
      const camX = THREE.MathUtils.clamp(this.refVisX + fx * 4.4 + sx * 2.5, -50, 50);
      const camZ = THREE.MathUtils.clamp(this.refVisZ + fz * 4.4 + sz * 2.5, -32, 32);
      this.desiredCamPos.set(camX, 2.55, camZ);
      const closeUpAlpha = 1 - Math.exp(-dt * 12);
      if (!this.cameraInitialized) {
        this.camTarget.copy(this.desiredTarget);
        this.camPos.copy(this.desiredCamPos);
        this.cameraInitialized = true;
      } else {
        this.camTarget.lerp(this.desiredTarget, closeUpAlpha);
        this.camPos.lerp(this.desiredCamPos, closeUpAlpha);
      }
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camTarget);
    } else if (isShootout) {
      this.desiredTarget.set(45.5, 0.6, 0);
      this.desiredCamPos.set(this.desiredTarget.x - 14.5, 14.5 * aspectZoom, this.desiredTarget.z + 23.5 * aspectZoom);
      if (!this.cameraInitialized) {
        this.camTarget.copy(this.desiredTarget);
        this.camPos.copy(this.desiredCamPos);
        this.cameraInitialized = true;
      } else {
        this.camTarget.lerp(this.desiredTarget, camAlpha);
        this.camPos.lerp(this.desiredCamPos, camAlpha);
      }
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camTarget);
    } else {
      const focusSeat = localSeat >= 0 && localSeat < 2 ? localSeat : 0;
      const focusPlayer = view.players.find(p => p.id === view.controlled[focusSeat]);
      const mixX = (view.ball.x * 0.68 + (focusPlayer?.x ?? view.ball.x) * 0.32) / 1000;
      const mixZ = (view.ball.y * 0.68 + (focusPlayer?.y ?? view.ball.y) * 0.32) / 1000;
      const leadX = (view.attackDir[focusSeat] ?? 1) * 2.4;
      this.desiredTarget.set(
        THREE.MathUtils.clamp(mixX + leadX, -41, 41),
        0,
        THREE.MathUtils.clamp(mixZ, -22, 16),
      );
      this.desiredCamPos.set(this.desiredTarget.x - 2.6, 26.8 * aspectZoom, this.desiredTarget.z + 39.5 * aspectZoom);
      if (!this.cameraInitialized) {
        this.camTarget.copy(this.desiredTarget);
        this.camPos.copy(this.desiredCamPos);
        this.cameraInitialized = true;
      } else {
        this.camTarget.lerp(this.desiredTarget, camAlpha);
        this.camPos.lerp(this.desiredCamPos, camAlpha);
      }
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camTarget);
    }

    for (const rig of this.rigs.values()) {
      if (rig.root.visible) {
        rig.staminaGroup.quaternion.copy(this.camera.quaternion);
      }
    }

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const geo of this.geometries) geo.dispose();
    for (const mat of this.materials) mat.dispose();
    this.sunLight.shadow.map?.dispose();
    this.crowd.torso.dispose();
    this.crowd.head.dispose();
    this.rigs.clear();
    this.scene.clear();
    this.renderer.dispose();
  }
}

/** Draws the simulation. Reads state only; never writes to the sim. */
import * as THREE from 'three';
import type { Sim } from '../sim/sim';
import { config } from '../config';
import { NO_FORCE, type ForceFrame, type ForceLight } from './force';
import { setForceLight } from './forceShader';
import { MAX_GROUND_LIGHTS, MAX_LIGHTS } from './pressure';
import { addStudio, type BlobSpec, CONTACT_BODIES, ContactShadows, Hall, ITEM_BLOBS, makeFloor, makeMirrorUniforms, WindStreaks, windShape } from './lab';
import { QUALITY_STEPS, QualityGovernor, TOUCH_STEP, type QualityStep } from './quality';
import { SHADOW_TIERS, SunShadow } from './shadows';
import { createItemModel, itemKindOf, prepareItemModel, type ItemKind } from './itemModels';
import { buildRobot, loadRobotVisual, robotMaterials, robotVisualIfLoaded, type RobotMeshes, type RobotVisualData } from './robotVisual';
import { ROBOT_PREFIX, robotOf } from '../sim/world';

const MJ_PLANE = 0;
const MJ_SPHERE = 2;
const MJ_CAPSULE = 3;
const MJ_ELLIPSOID = 4;
const MJ_CYLINDER = 5;
const MJ_BOX = 6;
/** Unused items are parked 50 m above the world; anything higher than this is not drawn. */
const HIDE_ABOVE_Z = 20;

/** Optional settings for an offscreen viewer (video export). Without them the viewer fills its host and follows its size. */
export interface ViewerOptions {
  /** Fixed drawing-buffer size in pixels: pixel ratio 1, the aspect is width/height, no resize listener. */
  fixedSize?: { width: number; height: number };
  /** Multiplies the camera distance (default 1; below 1 moves the camera closer). */
  cameraScale?: number;
  /** Also follow the pelvis sideways (default: only along x, as the game does). Keeps a robot that falls sideways centred. */
  followY?: boolean;
}

/** Pixels at each screen edge that the UI covers (CSS pixels). */
export interface Insets { top: number; right: number; bottom: number; left: number }
/** Pixels the live picture may have at most: about a full-HD screen and a quarter. */
const MAX_PIXELS = 2.6e6;
const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
/** Distance from the camera to its target at `back = 1` (the offset (1.1, -3.7, 0.7) below), and what 45 degrees of view then span. */
const BASE_DIST = Math.sqrt(1.1 * 1.1 + 3.7 * 3.7 + 0.7 * 0.7);
const VIEW_M = 2 * BASE_DIST * Math.tan((45 / 2) * (Math.PI / 180));
/** The robot is 1.3 m tall; with room for a lean and a push it should fit this many metres of the free band. */
const FIT_HEIGHT_M = 1.8;
/** Metres of floor the free band should show across: the robot (0.5 m) plus what it is about to walk onto. */
const FIT_WIDTH_M = 1.6;
/** Room for every further robot in a row, metres. */
const ROW_M = 1;
/** On a narrow screen the robot stands this far from the left edge of the free band, so the floor ahead is in view. */
const ROBOT_X_FRACTION = 0.26;

export class Viewer {
  /** Offscreen viewers alive (a video export): they share the main thread, so the live viewer's frame times say nothing about its own look then. */
  private static offscreen = 0;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
  private readonly bodies: THREE.Bone[] = [];
  private readonly robots: (RobotMeshes & { pelvis: number })[] = [];
  /** Pelvis body of every robot of the model, and how many of them are in the round. */
  private readonly pelvises: number[] = [];
  private group = 1;
  /** The canvas on the page; read once per resize, not once per point. */
  private rect = { left: 0, top: 0, width: 1, height: 1 };
  private prev: Float64Array;
  private curr: Float64Array;
  private target = new THREE.Vector3(0, 0, 0.8);
  private readonly pelvisIdx: number;
  private readonly itemBody = new Set<number>();
  /** The detailed robot-vacuum models by body: they turn to face the way the vacuum drives. */
  private readonly vacuumModels = new Map<number, THREE.Object3D>();
  /** Pixels of the screen covered by the UI on each side. The picture is shifted and zoomed so the robot stays in the free part. */
  private insetTarget: Insets = { ...NO_INSETS };
  private inset: Insets = { ...NO_INSETS };
  private resizeObserver: ResizeObserver | null = null;
  /** 1: look ahead of the robot on a narrow screen (play); 0: centre on it (a fall in replay can go either way). */
  private aheadTarget = 1;
  private aheadK = 1;
  private readonly fixedSize: { width: number; height: number } | null;
  private readonly cameraScale: number;
  private readonly followY: boolean;
  private readonly onResize = () => this.resize();
  /** Capsule stand-ins of the robot's own bodies; replaced by the real meshes once they have loaded. */
  private readonly capsules: THREE.Mesh[] = [];
  private readonly sun: SunShadow;
  private readonly governor: QualityGovernor | null;
  private tier = 0;
  private readonly floorMesh: THREE.Mesh;
  private readonly wind = new WindStreaks();
  /** Soft blob shadows under the robot's main bodies; `contactIds` are their body indices (-1: not in this model). */
  private readonly contact: ContactShadows;
  private readonly contactIds: number[] = [];
  private readonly contactPos: (THREE.Vector3 | null)[] = [];
  /** The gust being drawn, as last seen in the live sim. */
  private windState: { dir: readonly [number, number]; age: number; total: number } | null = null;
  private readonly shadowFocus = new THREE.Vector3();
  private readonly force: ReturnType<typeof robotMaterials>['force'];
  private forceFrame: ForceFrame = NO_FORCE;
  private readonly tmp = new THREE.Vector3();
  private lastDraw = 0;
  private readonly qa = new THREE.Quaternion();
  private readonly qb = new THREE.Quaternion();
  private readonly focus = new THREE.Vector3();
  private readonly hall = new Hall();
  /** The robot and the props seen from under the floor: what the polished concrete mirrors. */
  private readonly mirror = makeMirrorUniforms();
  private mirrorTarget: THREE.WebGLRenderTarget | null = null;
  private readonly mirrorCam = new THREE.PerspectiveCamera();
  private disposed = false;
  /** A phone or a tablet. */
  readonly touch = matchMedia('(pointer: coarse)').matches;
  /**
   * Trailer hooks (offline rendering, never set by the game). `cameraRig` replaces the follow camera: it gets the pelvis
   * position and must set the camera's position, look-at and field of view, and the focus point (`target`) the floor and
   * the shadow box follow. `drawDt` replaces the wall clock for the wind streaks (seconds per drawn frame).
   */
  cameraRig: ((pelvis: THREE.Vector3, camera: THREE.PerspectiveCamera, focus: THREE.Vector3) => void) | null = null;
  drawDt: number | null = null;

  constructor(private readonly host: HTMLElement, sim: Sim, opts: ViewerOptions = {}) {
    this.fixedSize = opts.fixedSize ?? null;
    if (this.fixedSize) Viewer.offscreen++;
    this.cameraScale = opts.cameraScale ?? 1;
    this.followY = opts.followY ?? true;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
    // quality: the offscreen video viewer always draws at full quality; the live one starts there and steps down if frames run long
    const forced = this.fixedSize ? null : new URLSearchParams(location.search).get('quality');
    // a phone or a tablet starts lower and may climb; everything else starts at the top
    const first = !this.fixedSize && forced === null && this.touch ? TOUCH_STEP : 0;
    const startTier = forced !== null && /^[0-2]$/.test(forced) ? Number(forced) : QUALITY_STEPS[first]!.tier;
    this.scale = QUALITY_STEPS[first]!.scale;
    this.renderer.setPixelRatio(this.fixedSize ? 1 : this.ratio(startTier, this.scale));
    host.appendChild(this.renderer.domElement);
    this.camera.up.set(0, 0, 1);
    addStudio(this.scene, this.renderer);
    this.sun = new SunShadow(SHADOW_TIERS[startTier]!);
    this.scene.add(this.sun.light, this.sun.light.target);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.tier = startTier;
    this.governor = this.fixedSize || forced !== null ? null : new QualityGovernor((q) => this.setQuality(q), first);
    this.renderer.shadowMap.autoUpdate = false; // drawn together with the mirror, from the coarse robot
    this.force = robotMaterials(this.renderer).force;
    this.floorMesh = makeFloor(this.force, this.mirror);
    this.setLite(SHADOW_TIERS[startTier]!.lite);
    this.pelvisIdx = sim.pelvisBody;
    for (let b = 0; b < sim.bodyCount; b++) {
      const o = new THREE.Bone();
      this.bodies.push(o);
      this.scene.add(o);
    }
    for (let b = 0; b < sim.bodyCount; b++) {
      let name = '';
      try {
        name = sim.model.body(b).name;
      } catch {
        /* unnamed body */
      }
      if (name.startsWith('item_')) this.itemBody.add(b);
      if (robotOf(name) >= 0 && name.endsWith('/pelvis')) this.pelvises.push(b);
    }
    const specs: (BlobSpec & { fallback?: boolean })[] = [];
    for (const c of CONTACT_BODIES) {
      try {
        this.contactIds.push(sim.model.body(c.name).id);
        specs.push(c);
      } catch {
        /* a body this model does not have */
      }
    }
    for (const b of this.itemBody) {
      const spec = ITEM_BLOBS[itemKindOf(sim.model.body(b).name) ?? ''];
      if (!spec) continue;
      this.contactIds.push(b);
      specs.push(spec);
    }
    this.contact = new ContactShadows(specs);
    this.contact.setShadowMap(this.sun.enabled);
    this.contactPos.length = specs.length;
    this.scene.add(this.hall.object, this.floorMesh, this.wind.object, this.contact.object);
    const mat = new THREE.MeshStandardMaterial({ color: config.colors.steel, roughness: 0.6 });
    const itemMat = new THREE.MeshStandardMaterial({ color: config.colors.muted, roughness: 0.55 });
    for (const g of sim.geoms()) {
      if (g.type === MJ_PLANE) continue;
      const isItem = this.itemBody.has(g.body);
      let geo: THREE.BufferGeometry | null = null;
      const [s0, s1, s2] = g.size;
      if (g.type === MJ_CAPSULE) {
        geo = new THREE.CapsuleGeometry(s0, s1 * 2, 4, 10);
        geo.rotateX(Math.PI / 2); // MuJoCo capsules run along local z
      } else if (g.type === MJ_SPHERE) geo = new THREE.SphereGeometry(s0, 16, 12);
      else if (g.type === MJ_ELLIPSOID) {
        geo = new THREE.SphereGeometry(1, 20, 12);
        geo.scale(s0, s1, s2);
      } else if (g.type === MJ_CYLINDER) {
        geo = new THREE.CylinderGeometry(s0, s0, s1 * 2, 28);
        geo.rotateX(Math.PI / 2); // MuJoCo cylinders run along local z
      } else if (g.type === MJ_BOX) geo = new THREE.BoxGeometry(s0 * 2, s1 * 2, s2 * 2);
      if (!geo) continue;
      let material: THREE.Material = mat;
      if (isItem) {
        material = itemMat;
      }
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(...g.pos);
      mesh.quaternion.set(g.quat[1], g.quat[2], g.quat[3], g.quat[0]);
      this.bodies[g.body]!.add(mesh);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (!isItem) this.capsules.push(mesh);
      if (isItem) {
        mesh.userData.itemPrimitive = true;
      }
    }
    this.useItemModels(sim);
    this.prev = new Float64Array(7 * sim.bodyCount);
    this.curr = new Float64Array(7 * sim.bodyCount);
    sim.bodyPoses(this.prev);
    sim.bodyPoses(this.curr);
    if (!this.fixedSize) {
      // follows the host box (window resize, rotation, the phone's address bar sliding away) and falls back to the window events
      addEventListener('resize', this.onResize);
      addEventListener('orientationchange', this.onResize);
      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(this.onResize);
        this.resizeObserver.observe(host);
      }
    }
    this.resize();
    // the real meshes: at once if an earlier viewer has loaded them, else when the fetch is done (capsules until then)
    const ready = robotVisualIfLoaded();
    if (ready) this.useRobotMeshes(sim, ready);
    else void loadRobotVisual().then((data) => data && !this.disposed && this.useRobotMeshes(sim, data));
  }

  /** The cheaper shaders on or off, for what fills the screen: the floor and the robot. */
  private setLite(on: boolean): void {
    const { force: _, ...robot } = robotMaterials(this.renderer);
    for (const m of [this.floorMesh.material as THREE.Material, ...Object.values(robot)]) {
      if (m.defines && 'LITE' in m.defines === on) continue;
      const { LITE: __, ...rest } = m.defines ?? {};
      m.defines = on ? { ...rest, LITE: '' } : rest;
      m.needsUpdate = true;
    }
  }

  /** Swap the primitive shapes of an item kind for its detailed model; if it cannot be built the primitives stay. */
  private useItemModel(kind: string): void {
    const bodies = this.waitingItems.get(kind);
    if (!bodies) return;
    this.waitingItems.delete(kind);
    try {
      for (const b of bodies) {
        const model = createItemModel(kind as ItemKind);
        const holder = this.bodies[b]!;
        for (const c of [...holder.children]) if (c.userData.itemPrimitive) holder.remove(c);
        holder.add(model);
        if (kind === 'vacuum') this.vacuumModels.set(b, model);
      }
      prepareItemModel(kind as ItemKind, this.bodies[bodies[0]!]!, this.renderer, this.scene, this.camera);
    } catch (e) {
      console.warn('item model failed, keeping the primitives:', e);
    }
  }

  /** The models are made one kind at a time once the robot already walks (making them all first held up the start: 1.6 s with a CPU slowed down four times). */
  private useItemModels(sim: Sim): void {
    for (const b of this.itemBody) {
      const kind = itemKindOf(sim.model.body(b).name);
      if (kind) this.waitingItems.set(kind, [...(this.waitingItems.get(kind) ?? []), b]);
    }
    const next = () => {
      const [kind] = this.waitingItems.keys();
      if (!kind || this.disposed) return;
      this.useItemModel(kind);
      if (!this.fixedSize) setTimeout(next, 60);
    };
    if (this.fixedSize) for (const kind of [...this.waitingItems.keys()]) this.useItemModel(kind);
    else setTimeout(next, 400);
  }
  private readonly waitingItems = new Map<string, number[]>();

  /** Swap the capsule stand-ins for the real meshes. Bodies are found by name; if any name is unknown the capsules stay. */
  private useRobotMeshes(sim: Sim, data: RobotVisualData): void {
    if (this.capsules.length === 0) return;
    const materials = robotMaterials(this.renderer);
    try {
      for (const [k, pelvis] of this.pelvises.entries()) {
        const r = buildRobot(data, (name) => this.bodies[sim.model.body(ROBOT_PREFIX[k]! + name).id]!, materials);
        this.robots.push({ ...r, pelvis });
      }
    } catch (e) {
      console.warn('robot meshes do not match the model, keeping capsules:', e);
      this.robots.length = 0;
      return;
    }
    for (const r of this.robots) this.scene.add(...r.full, r.coarse);
    for (const c of this.capsules) {
      c.parent?.remove(c);
      c.geometry.dispose();
    }
    this.capsules.length = 0;
  }

  /** World point under a screen position, on the horizontal plane z = planeZ. Null if the ray misses it. */
  screenToGround(clientX: number, clientY: number, planeZ: number): THREE.Vector3 | null {
    const rect = this.rect;
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -(((clientY - rect.top) / rect.height) * 2 - 1));
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -planeZ);
    return ray.ray.intersectPlane(plane, new THREE.Vector3());
  }

  /** Where a world point is on screen, in CSS pixels relative to the viewport. */
  worldScreen(x: number, y: number, z: number): { x: number; y: number } {
    const rect = this.rect;
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
  }

  /** Tell the viewer how many pixels at each edge of the screen the UI covers (the picture eases to the new framing). */
  setInsets(i: Partial<Insets>): void {
    const v = (n: number | undefined) => Math.max(0, n ?? 0);
    this.insetTarget = { top: v(i.top), right: v(i.right), bottom: v(i.bottom), left: v(i.left) };
  }

  /** On a narrow screen the robot stands near the left edge so the floor ahead shows. Off: it stays centred (replay of a fall). */
  setLookAhead(on: boolean): void {
    this.aheadTarget = on ? 1 : 0;
  }

  /** Tell the viewer how many pixels at the bottom of the screen the UI covers. */
  setBottomInset(px: number): void {
    this.setInsets({ bottom: px });
  }

  private dims(): { w: number; h: number } {
    return this.fixedSize ? { w: this.fixedSize.width, h: this.fixedSize.height } : { w: this.host.clientWidth, h: this.host.clientHeight };
  }

  private applyInset(): void {
    const { w, h } = this.dims();
    const { top, right, bottom, left } = this.inset;
    if (top === 0 && right === 0 && bottom === 0 && left === 0) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w, h, (right - left) / 2, (bottom - top) / 2, w, h);
    this.camera.updateProjectionMatrix();
  }

  /**
   * How far to pull the camera back (1 = the desktop framing) so the robot fits the free part of the screen and
   * enough floor shows ahead of it, and how far to look ahead of the robot (metres) on a narrow screen.
   */
  private framing(): { back: number; ahead: number } {
    const { w, h } = this.dims();
    const freeW = Math.max(120, w - this.inset.left - this.inset.right);
    const freeH = Math.max(120, h - this.inset.top - this.inset.bottom);
    // pixels per metre must not exceed what lets the robot fit the band and the floor ahead fit the width
    const maxPxPerM = Math.min(freeH / FIT_HEIGHT_M, freeW / (FIT_WIDTH_M + ROW_M * (this.group - 1)));
    const back = Math.min(2.4, Math.max(1, h / (VIEW_M * maxPxPerM)));
    const widthM = (w / h) * VIEW_M * back * (freeW / w);
    const narrow = Math.min(1, Math.max(0, (4 - widthM) / 1.2));
    return { back, ahead: ((0.5 - ROBOT_X_FRACTION) * widthM) * narrow };
  }

  /** Where a body is on screen, in CSS pixels relative to the viewport. */
  bodyScreen(body: number): { x: number; y: number } {
    const rect = this.rect;
    const v = this.bodies[body]!.position.clone().project(this.camera);
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
  }

  /** The share of the way to go in this frame, for a motion that goes `perFrame` of it at 60 fps: the same pace at any frame rate. */
  private pace(perFrame: number): number {
    if (this.fixedSize) return perFrame; // the video draws a fixed number of frames per second
    return 1 - Math.pow(1 - perFrame, Math.min(20, (performance.now() - this.lastDraw) / 16.7));
  }

  private easeInsets(): void {
    const k60 = this.pace(0.2);
    const keys = ['top', 'right', 'bottom', 'left'] as const;
    let changed = false;
    for (const k of keys) {
      const d = this.insetTarget[k] - this.inset[k];
      if (d === 0) continue;
      this.inset[k] = Math.abs(d) > 0.5 ? this.inset[k] + d * k60 : this.insetTarget[k];
      changed = true;
    }
    if (changed) this.applyInset();
  }

  /**
   * Draw the scene without the hall from the camera's mirror image under the floor. The world is flipped (z → −z) instead of the
   * camera, by the view matrix; that turns the winding round, which three.js corrects from the sign of the matrix below.
   */
  private drawMirror(): void {
    const share = SHADOW_TIERS[this.tier]!.mirror;
    this.mirror.uMirrorOn.value = share > 0 ? 1 : 0;
    if (share <= 0) {
      this.mirrorTarget?.dispose();
      this.mirrorTarget = null;
      this.mirror.uMirror.value = null;
      if (this.sun.enabled) this.renderer.shadowMap.needsUpdate = true;
      return;
    }
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2()).multiplyScalar(share).round();
    if (!this.mirrorTarget) {
      this.mirrorTarget = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType });
      this.mirror.uMirror.value = this.mirrorTarget.texture;
    } else if (this.mirrorTarget.width !== size.x || this.mirrorTarget.height !== size.y) this.mirrorTarget.setSize(size.x, size.y);
    const { camera, mirrorCam: m, renderer: r } = this;
    camera.updateMatrixWorld();
    // a camera below the floor looking up along the mirrored line of sight; its picture is the reflection upside down
    const dir = new THREE.Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
    m.position.copy(camera.position).setZ(-camera.position.z);
    m.up.set(0, 0, -1);
    m.lookAt(m.position.x + dir.x, m.position.y + dir.y, m.position.z - dir.z);
    m.updateMatrixWorld();
    // mirrored left to right against the real picture, and with the same shift for the panels over the scene
    m.projectionMatrix.copy(camera.projectionMatrix);
    const e = m.projectionMatrix.elements;
    e[8] = -e[8]!;
    m.projectionMatrixInverse.copy(m.projectionMatrix).invert();
    this.mirror.uMirrorM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(m.projectionMatrix).multiply(m.matrixWorldInverse);
    const hidden = [this.floorMesh, this.contact.object, this.hall.object, this.wind.object];
    const was = hidden.map((o) => o.visible);
    for (const o of hidden) o.visible = false;
    const bg = this.scene.background;
    this.scene.background = null;
    const alpha = r.getClearAlpha();
    r.setClearAlpha(0);
    this.showCoarse(true);
    r.shadowMap.needsUpdate = true;
    r.setRenderTarget(this.mirrorTarget);
    r.render(this.scene, m);
    this.showCoarse(false);
    r.setRenderTarget(null);
    r.setClearAlpha(alpha);
    this.scene.background = bg;
    hidden.forEach((o, i) => (o.visible = was[i]!));
  }

  private showCoarse(on: boolean): void {
    for (const r of this.robots) {
      const here = this.bodies[r.pelvis]!.visible;
      for (const m of r.full) m.visible = here && !on;
      r.coarse.visible = here && on;
    }
  }

  /** The floor plane follows the robot; its marks stay where they are in the world. */
  private floorFollow(): void {
    this.floorMesh.position.set(this.target.x, this.target.y, -0.001);
    ((this.floorMesh.material as THREE.Material).userData['uFocus'].value as THREE.Vector2).set(this.target.x, this.target.y);
    this.hall.follow(this.target);
    // the light and its shadow box ride along with the robot
    this.sun.follow(this.shadowFocus.set(this.target.x, this.target.y, 0.4));
  }

  /** Pixels per CSS pixel at a tier: what the screen has, within the tier's limit and within a budget for the whole picture. */
  private ratio(tier: number, scale: number): number {
    const { w, h } = this.dims();
    const budget = Math.sqrt(MAX_PIXELS / Math.max(1, w * h));
    return Math.max(0.6, Math.min(devicePixelRatio, SHADOW_TIERS[tier]!.pixelRatio, budget) * scale);
  }

  private setQuality(q: QualityStep): void {
    console.info(`render quality: tier ${q.tier}, scale ${q.scale}`);
    this.scale = q.scale;
    if (q.tier !== this.tier) {
      this.tier = q.tier;
      this.sun.setTier(SHADOW_TIERS[q.tier]!);
      this.contact.setShadowMap(this.sun.enabled);
      this.setLite(SHADOW_TIERS[q.tier]!.lite);
    }
    this.resize();
  }
  private scale = 1;

  /** The look in use: 0 full (2048 shadow map), 1 smaller map and pixel ratio, 2 no shadow map (blobs only). */
  get qualityTier(): number {
    return this.tier;
  }

  resize(): void {
    const { w, h } = this.dims();
    if (!this.fixedSize) {
      this.renderer.setPixelRatio(this.ratio(this.tier, this.scale));
      const b = this.host.getBoundingClientRect();
      this.rect = { left: b.left, top: b.top, width: w, height: h };
    } else this.rect = { left: 0, top: 0, width: w, height: h };
    this.renderer.setSize(w, h, !this.fixedSize);
    this.camera.aspect = w / h;
    this.applyInset();
  }

  /** Snap to the sim's current pose (new round), with no interpolation from the old one. */
  reset(sim: Sim): void {
    sim.bodyPoses(this.prev);
    sim.bodyPoses(this.curr);
    this.group = sim.robotCount;
    this.target.set(this.middle(this.curr)[0], 0, 0.8);
    this.forceFrame = NO_FORCE;
  }

  /**
   * Show poses taken from elsewhere (a recorded replay) instead of a live sim: `prev` and `curr` are two
   * consecutive control steps in `Sim.bodyPoses` layout; `draw(alpha)` then blends between them.
   */
  setPoseFrame(prev: Float64Array, curr: Float64Array): void {
    this.prev.set(prev);
    this.curr.set(curr);
  }

  /** Put the follow camera on the pelvis at once (first frame of a clip), with no easing. */
  snapCamera(): void {
    const [x, y] = this.middle(this.curr);
    this.target.set(x, this.followY ? y : 0, 0.8);
  }

  /** Paint a line across the floor at `x` metres, or take it away. */
  setLine(x: number | null): void {
    if (x !== null && !this.lineMesh) {
      this.lineMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 7), new THREE.MeshBasicMaterial({ color: config.colors.white, transparent: true, opacity: 0.85, depthWrite: false }));
      this.lineMesh.position.z = 0.0016;
      this.lineMesh.renderOrder = 1;
      this.scene.add(this.lineMesh);
    }
    if (this.lineMesh) {
      this.lineMesh.visible = x !== null;
      this.lineMesh.position.x = x ?? 0;
    }
  }
  private lineMesh: THREE.Mesh | null = null;

  /** How many robots the camera keeps in view. */
  setGroup(n: number): void {
    this.group = Math.max(1, Math.min(this.pelvises.length, n));
  }

  /** The middle of the robots of the round, in poses of `Sim.bodyPoses` layout: of those that still stand, while any does. */
  private middle(poses: ArrayLike<number>): [number, number] {
    let n = 0;
    let x = 0;
    let y = 0;
    for (const least of [0.45, -Infinity]) {
      for (let i = 0; i < this.group; i++) {
        const at = 7 * this.pelvises[i]!;
        if (poses[at + 2]! < least) continue;
        x += poses[at]!;
        y += poses[at + 1]!;
        n++;
      }
      if (n) break;
    }
    return [x / n, y / n];
  }

  /** Release the GL context and the canvas (an offscreen viewer is not needed any more). */
  dispose(): void {
    if (!this.disposed && this.fixedSize) Viewer.offscreen--;
    this.disposed = true;
    removeEventListener('resize', this.onResize);
    removeEventListener('orientationchange', this.onResize);
    this.resizeObserver?.disconnect();
    this.sun.dispose();
    this.mirrorTarget?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  /** The force on the robot at the pose last pushed. Kept apart from the poses, so a replay can show it too. */
  setForce(f: ForceFrame): void {
    this.forceFrame = f;
  }

  /** Where a light is in the world now (it is pinned to the body it landed on). */
  lightPosition(l: ForceLight, out = new THREE.Vector3()): THREE.Vector3 {
    const o = this.bodies[l.body]!;
    return out.set(...l.local).applyQuaternion(o.quaternion).add(o.position);
  }

  private updateForce(): void {
    const ground = this.forceFrame.lights.filter((l) => l.ground);
    const player = this.forceFrame.lights.filter((l) => !l.ground);
    for (let i = 0; i < MAX_LIGHTS; i++) {
      const l = i < MAX_GROUND_LIGHTS ? ground[i] : player[i - MAX_GROUND_LIGHTS];
      setForceLight(this.force, i, l ? this.lightPosition(l, this.tmp) : null, l?.p ?? 0, l?.ground ?? false);
    }
  }

  /** Call once per physics/control step with the fresh state. */
  push(sim: Sim): void {
    [this.prev, this.curr] = [this.curr, this.prev];
    sim.bodyPoses(this.curr);
    // a wind gust has no body: read it from the live sim (replayed frames have none, so a replay shows no wind)
    const w = sim.wind;
    this.windState = w ? { dir: w.dir, age: w.age, total: w.total } : null;
  }

  /**
   * Whether it is too early for the next picture. A phone draws at most every 10 ms (a 120 Hz screen gets 60 pictures a second),
   * and half as many while nothing but the replay moves: the rest would only be heat, and heat makes it slow.
   */
  early(resting: boolean): boolean {
    if (!this.touch) return false;
    if (resting) this.governor?.hold();
    return performance.now() - this.lastDraw < (resting ? 24 : 10);
  }

  /** alpha in [0, 1): how far between the previous and the current control step to draw. */
  draw(alpha: number): void {
    const p = this.prev;
    const c = this.curr;
    const { qa, qb } = this;
    // something is used before its model is ready: now, then
    for (const [kind, bodies] of this.waitingItems) if (bodies.some((b) => c[7 * b + 2]! < HIDE_ABOVE_Z)) this.useItemModel(kind);
    for (let b = 0; b < this.bodies.length; b++) {
      const o = this.bodies[b]!;
      const i = 7 * b;
      o.position.set(
        p[i]! + (c[i]! - p[i]!) * alpha,
        p[i + 1]! + (c[i + 1]! - p[i + 1]!) * alpha,
        p[i + 2]! + (c[i + 2]! - p[i + 2]!) * alpha,
      );
      qa.set(p[i + 4]!, p[i + 5]!, p[i + 6]!, p[i + 3]!);
      qb.set(c[i + 4]!, c[i + 5]!, c[i + 6]!, c[i + 3]!);
      o.quaternion.copy(qa.slerp(qb, alpha));
      o.visible = o.position.z < HIDE_ABOVE_Z;
      const vac = this.vacuumModels.get(b);
      if (vac && o.visible) {
        // face the direction of travel (a short, smooth turn); a jump (launch, new round) is not travel
        const dx = c[i]! - p[i]!, dy = c[i + 1]! - p[i + 1]!;
        const d2 = dx * dx + dy * dy;
        if (d2 > 1e-6 && d2 < 0.04) {
          const turn = Math.atan2(dy, dx) - vac.rotation.z;
          vac.rotation.z += Math.atan2(Math.sin(turn), Math.cos(turn)) * 0.15;
        }
      }
    }
    for (let i = 0; i < this.contactIds.length; i++) this.contactPos[i] = this.bodies[this.contactIds[i]!]!.position;
    this.contact.update(this.contactPos);
    this.updateForce();
    this.easeInsets();
    // follow the pelvis from the side
    const pelvis = this.bodies[this.pelvisIdx]!.position;
    const [mx, my] = this.middle(p);
    const [nx, ny] = this.middle(c);
    const rig = this.cameraRig;
    if (rig) rig(pelvis, this.camera, this.target);
    else this.target.lerp(this.focus.set(mx + (nx - mx) * alpha, this.followY ? my + (ny - my) * alpha : 0, 0.8), this.pace(0.08));
    // a narrow or covered screen sees little of the floor ahead: pull the camera back, and look a little ahead of the robot
    // (the offscreen video viewer keeps its fixed framing: pulled back by the aspect only)
    const { back, ahead } = this.fixedSize ? { back: Math.min(1.6, Math.max(1, 1.2 / this.camera.aspect)), ahead: 0 } : this.framing();
    const k = this.cameraScale;
    this.aheadK += (this.aheadTarget - this.aheadK) * this.pace(0.08);
    const lookX = this.target.x + ahead * this.aheadK;
    if (!rig) {
      this.camera.position.set(lookX + 1.1 * back * k, this.target.y - 3.7 * back * k, 1.5 + 0.4 * (back - 1));
      this.camera.lookAt(lookX, this.target.y, this.target.z);
    }
    this.floorFollow();
    const now = performance.now();
    if (Viewer.offscreen > 0) this.governor?.hold();
    else this.governor?.sample(now - this.lastDraw);
    const dt = this.drawDt ?? Math.min(0.1, (now - this.lastDraw) / 1000);
    this.lastDraw = now;
    const ws = this.windState;
    this.wind.update(dt, ws?.dir ?? [1, 0], ws ? windShape(ws.age + alpha, ws.total) : 0, this.target);
    this.showCoarse(false);
    this.drawMirror();
    this.renderer.render(this.scene, this.camera);
  }
}

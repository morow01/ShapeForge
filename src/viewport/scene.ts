import { createInfiniteGrid } from "./infiniteGrid";
import { MeasuringTape } from "./MeasuringTape";
import { mergedRenderGroups } from "./renderGroups";
import { edgeInteriorAnchor } from "./edgeAnchor";
import { readViewportQuality, viewportQualitySettings, type ViewportQuality } from "./quality";
import * as THREE from "three";
import { MeshBVH, acceleratedRaycast } from "three-mesh-bvh";

// Meshes WITH a bounds tree (built on demand by ensureBVH, for dense imports
// only) raycast through it; every other mesh falls straight back to three's
// own raycast, so nothing else changes behaviour.
THREE.Mesh.prototype.raycast = acceleratedRaycast;
import type { BlueprintGeometry } from "../document/blueprint";
import { cellColour, DEFAULT_CELL_DISPLAY, type CellDisplay } from "./cellColours";
import { FaceResizeHandles, type FaceBounds, type FaceResizeFrame } from "./FaceResizeHandles";
import { binLayout, hookLayout } from "../geometry/skadisBin";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { SimplifyModifier } from "three/examples/jsm/modifiers/SimplifyModifier.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { clearHighlights, getEdgeIndex, getFaceIndex, highlightInGeometry, syncGeometries } from "replicad-threejs-helper";
import type { ReplicadMesh, ThreeGeometry } from "replicad-threejs-helper";
import type { CellPart, FaceInfo, KernelMesh, PreviewBuild, ScenePart } from "../kernel/types";
import type { CameraMode, GroupNode, PrimitiveKind, SceneNode, Vec3 } from "../document/types";
import { DEFAULT_OBJECT_COLOR, isGroup, MIN_PUSH_PULL_MM, TRI_BY_SIDE_ANGLE } from "../document/types";
import { findNode, lockedIds, resolveNodeColor, resolveNodeHideLines, resolveNodeTransparent } from "../document/tree";
import { getActiveProjectId, loadCameraState, saveCameraState } from "../document/persist";
import { getEffectiveDefaults } from "../document/store";
import { snapBounds, snapFace } from "../snapping/snap";
import type { Bounds3, SnapResult, SnapTarget } from "../snapping/snap";
import { SmartGuides } from "./guides";
import { CUBE_MARGIN_PX, CUBE_PX, NavCube } from "./navcube";
import { surfaceOrientation } from "./surfaceOrientation";
import { findApex, solveScaledTriangle } from "../geometry/triangle";
import { displayStep, formatLength, toMillimetres } from "../measurement";
import type { DisplayUnit } from "../measurement";
import { evaluateMathExpression } from "../utils/mathExpr";

export type { CameraMode } from "../document/types";
export type ToolMode = "measure" | "select" | "face" | "edge" | "place" | "move" | "rotate" | "align" | "build" | "join" | "cut";
export type AlignAxis = 0 | 1 | 2;
/** Where a new sketch is drawn: "auto" picks the face under the pointer or the
 *  build plate; the rest pin it to an origin plane. */
export type SketchPlaneChoice = "auto" | "top" | "front" | "right";
export type AlignAnchor = "min" | "center" | "max";
export type AlignSubMode = "box" | "points";
export type WireframeMode = "off" | "outlined" | "edges" | "mesh" | "xray" | "transparent";
export type CollisionHighlightStyle = "outline" | "face" | "both";

export interface CutPlanePreviewData {
  center: Vec3;
  normal: Vec3;
  size: [number, number];
  visible: boolean;
  /** Keep modes: the object whose half on `side` of the plane (+1 along the
   *  normal, -1 against it) will be thrown away. It is tinted so that it is
   *  visible which half stays. */
  discard?: { id: string; side: 1 | -1 } | null;
}

export interface JoineryPreviewItem {
  position: Vec3;
  rotationDeg: Vec3;
  plugRotationDeg?: Vec3;
  shape: number;
  params: Record<string, number>;
  style?: "both_holes" | "integrated";
}

export interface JoineryPreviewData {
  plugId: string;
  socketId: string;
  items: JoineryPreviewItem[];
}

/** How far the pointer may move between down and up and still count as a click
 *  rather than an orbit drag. */
// A mouse rarely stays within four physical pixels during a deliberate click,
// especially on a high-DPI display or when zoomed closely into a face. Seven
// pixels still makes drags engage promptly while preventing ordinary face
// clicks from being misclassified as tiny body moves.
const CLICK_SLOP_PX = 7;
const SNAP_TOLERANCE_PX = 10;
const DEG = Math.PI / 180;

/** Shapes whose width and depth must scale together: a triangle with locked
 *  angles would change them otherwise. */
function keepsXYRatio(node: SceneNode): boolean {
  if (node.type !== "object") return false;
  return node.kind === "triangle" &&
    !!(node.params.lockAngleLeft || node.params.lockAngleRight || node.params.lockAngleApex);
}
/** How much a resize/align dot grows on hover — same modest pop the
 *  push/pull arrow's own hover already uses. A colour change alone read as
 *  too subtle to notice; the earlier 1.35x read as too much. */
const HOVER_GROW = 1.18;
/** Floor under a handle's world-space size — guards only the degenerate
 *  case (camera sitting on top of its own target), not a "don't get too
 *  small" minimum. worldSnapTolerance already converts a fixed on-screen
 *  size into whatever world size currently maps to it, which is what keeps
 *  a handle the same number of pixels at any zoom; a real minimum here
 *  would defeat that the moment zooming in pushed the true size below it,
 *  and the handle would stop shrinking while the model kept growing around
 *  it — reported as handles "zooming in too" when the camera zoomed in. */
const MIN_HANDLE_WORLD = 0.02;
/** Most align-by-points nodes shown on one object; past this they get too
 *  crowded to pick between and are thinned out (see thinPoints). */
const MAX_ALIGN_POINTS = 160;

/**
 * Keeps at most `limit` of `points`, spread evenly: points are bucketed into
 * a grid, one kept per cell, and the cells grow until few enough remain.
 * Earlier points win their cell, so callers put the most useful ones first.
 */
function thinPoints(points: THREE.Vector3[], limit: number): THREE.Vector3[] {
  if (points.length <= limit) return points;
  const box = new THREE.Box3().setFromPoints(points);
  let cell = Math.max(box.getSize(new THREE.Vector3()).length(), 1e-6) / 200;
  for (;;) {
    const kept = new Map<string, THREE.Vector3>();
    for (const p of points) {
      const key = `${Math.floor(p.x / cell)}|${Math.floor(p.y / cell)}|${Math.floor(p.z / cell)}`;
      if (!kept.has(key)) kept.set(key, p);
    }
    if (kept.size <= limit) return [...kept.values()];
    cell *= 1.3;
  }
}
/** Minimum gap between live push/pull preview rebuilds during a drag — each
 *  one is a real OCCT/manifold call, not free, so this bounds how often a
 *  fast mouse-move can ask for a new one. Short enough to read as live. */
const PUSH_PULL_PREVIEW_MS = 120;
/** A push/pull drag snaps in steps of this many mm. */
const PUSH_PULL_DRAG_STEP_MM = 0.1;
const PUSH_PULL_HANDLE_SCALE = 1.7;

/**
 * One colour per axis, indexed X, Y, Z, shared by every measurement readout
 * and by the edge each one measures. Red/green/blue is the convention the
 * scene's own AxesHelper already establishes, so a reader who has seen the
 * axes needs nothing further explained; these are muted versions of it so
 * three of them can sit over a model without shouting.
 */
// Mirrored as --axis-x/-y/-z in style.css, which colours the Properties panel's
// matching fields. Change both together or the panel stops matching the view.
const AXIS_COLOR = ["#d2544c", "#3f9a55", "#4079d0"] as const;
const AXIS_COLOR_HEX = [0xd2544c, 0x3f9a55, 0x4079d0] as const;

interface GrabItem {
  id: string;
  startGroupPos: THREE.Vector3;
  pivot: THREE.Vector3;
  rotation: THREE.Euler;
}

interface BodyGrab {
  id: string;
  downScreen: { x: number; y: number };
  /** False until the pointer moves past the click threshold — before that it
   *  might still turn out to be a plain click, handled entirely by pick(). */
  active: boolean;
  /** Horizontal plane at the object's own height, so a body-drag slides it
   *  under the cursor at constant Z rather than dragging it down to Z=0. */
  plane: THREE.Plane;
  grabPoint: THREE.Vector3;
  /** Looking nearly level (a front or side view), the horizontal plane is edge-on
   *  and the pointer never meets it, so the drag uses an upright plane facing
   *  the camera instead and moves the object sideways and up/down. */
  vertical: boolean;
  /** The horizontal direction lying in that upright plane (screen "right"). */
  tangent: THREE.Vector3;
  startPos: THREE.Vector3;
  items: GrabItem[];
}

interface NavDrag {
  downScreen: { x: number; y: number };
  /** False until the pointer clears the click threshold — before that it
   *  might still turn out to be a plain click on a face (see onPointerUp). */
  active: boolean;
  target: THREE.Vector3;
  /** Aligns the world's actual up axis to +Y and back, so orbiting here uses
   *  the same up-agnostic spherical math OrbitControls itself relies on. */
  quat: THREE.Quaternion;
  quatInverse: THREE.Quaternion;
  startSpherical: THREE.Spherical;
}

interface Marquee {
  downScreen: { x: number; y: number };
  active: boolean;
  /** Shift/Ctrl held: toggle each caught object instead of replacing the selection. */
  additive: boolean;
}

interface AlignPointDrag {
  sourceId: string;
  sourcePoint: THREE.Vector3;
  targetId: string | null;
  targetPoint: THREE.Vector3 | null;
}

interface PushPullDrag {
  id: string;
  /** The target face, in the kernel's ORIGINAL local frame (see
   *  kernelLocalPoint()) — what actually gets sent as the PushPullOp. */
  localPoint: Vec3;
  localNormal: Vec3;
  /** How a 2D mouse delta becomes a signed 1D distance: the screen-space
   *  (pixel) direction one world unit along the face normal projects to,
   *  and how many of those pixels correspond to that one world unit. */
  screenDir: { x: number; y: number };
  pixelsPerUnit: number;
  downScreen: { x: number; y: number };
  active: boolean;
  handle: THREE.Object3D;
  handleBasePosition: THREE.Vector3;
  /** The gripped face is curved: found again by position, never by plane. */
  curved: boolean;
  /** World mm already dragged when this drag picked up an open push/pull on
   *  the same face (see continuePushPull); 0 for a fresh drag. */
  baseDistance: number;
  worldNormal: THREE.Vector3;
  /** True when `handle` was spawned just for this one drag (a direct click
   *  on a hovered face, not a pooled arrow from updatePushPullOverlay) —
   *  onPointerUp must remove and dispose it rather than just repositioning
   *  it back, or it would be left behind as an orphan floating arrow. */
  ephemeral: boolean;
  /** The part being dragged, so the live preview (see requestPushPullPreview)
   *  can update its actual geometry, not just the arrow. */
  view: PartView;
  /** A clone of the part's geometry (and its matching pivot) as it stood
   *  before any preview update — restored exactly if the drag/pill is
   *  abandoned (Escape, or nothing ends up applied), since nothing else
   *  would otherwise revert a live preview back to the real, committed
   *  shape. Disposed once no longer needed either way (see
   *  restoreOriginalGeom/commitOrAbandonPushPull). */
  originalGeom: ThreeGeometry[];
  originalPivot: THREE.Vector3;
  /** The part's face list before the drag — see PushPullPending. */
  originalFaces: FaceInfo[] | undefined;
  /** performance.now() of the last previewLocal() call sent, so a fast drag
   *  samples at most every PUSH_PULL_PREVIEW_MS instead of on every single
   *  pointermove — each sample is a real OCCT/manifold rebuild. */
  lastPreviewAt: number;
  /** Only one expensive kernel preview may run at a time. While it is busy,
   *  pointer moves replace this value so the next rebuild jumps straight to
   *  the newest distance instead of replaying a backlog of stale positions. */
  previewInFlight: boolean;
  queuedPreviewDistance: number | null;
  /** The last preview could not be built (a curved face pushed past what
   *  it can take): the distance box shows red, and on release the reason is
   *  fetched and shown rather than waiting for Apply. */
  previewBlocked?: boolean;
  /** How far the drag has reached, in WORLD millimetres — what the arrow,
   *  the pill and the user all deal in. Divide by worldPerLocal for anything
   *  the kernel sees. */
  currentDistance: number;
  /** World millimetres of face travel per millimetre of push/pull in the
   *  kernel's own frame. The two are only equal on an unscaled part — see
   *  worldPerLocalAlong(). */
  worldPerLocal: number;
}

/** What the typed-input pill would apply to while it is open. Named (rather
 *  than inlined on the field) so applyPushPull() can take one. */
interface PushPullPending {
  id: string;
  localPoint: Vec3;
  localNormal: Vec3;
  view: PartView;
  originalGeom: ThreeGeometry[];
  originalPivot: THREE.Vector3;
  /** The part's face list before the drag; previews replace it. */
  originalFaces: FaceInfo[] | undefined;
  worldPerLocal: number;
}

/** What a push/pull preview needs to draw its result on a part. */
type PushPullPreviewTarget = Pick<PushPullDrag, "id" | "view" | "curved" | "currentDistance" | "localPoint" | "localNormal" | "worldPerLocal">;

/**
 * A push/pull shown from a TYPED distance — in the side panel's Distance
 * field, or in the pill beside the arrow — so the part shows the result
 * while the number is being typed, as it does during a drag. Nothing is
 * written to the document until Apply/Enter.
 */
interface TypedPushPullPreview extends PushPullPreviewTarget {
  /** The shape to put back when the preview is dropped. Null when the pill
   *  is previewing: its own pushPullPending snapshot already covers that. */
  snapshot: {
    originalGeom: ThreeGeometry[];
    originalPivot: THREE.Vector3;
    originalFaces: FaceInfo[] | undefined;
    groupIndex: number | null;
  } | null;
  queued: number | null;
  inFlight: boolean;
  waiting: ((ok: boolean) => void)[];
}

interface ResizeTarget {
  id: string;
  startScale: Vec3;
  startPosition: Vec3;
  startGroupPosition: THREE.Vector3;
  rawSize: Vec3;
  rotation: THREE.Quaternion;
  /** Centre of this part's world box when the drag began. A part scales about
   *  its own centre, which is not where its position sits. */
  startCentre: Vec3;
}

interface ResizeDrag {
  id: string;
  targets: ResizeTarget[];
  startScale: Vec3;
  axis: 0 | 1 | 2 | null;
  lockAspectXY?: boolean;
  /** The undo batch has been (re)opened by this drag's first move. */
  batchOpened?: boolean;
  centreX: number;
  centreY: number;
  /** Where the dragged handle, and the handle opposite it (the point that
   *  stays still), were on screen when the press began. */
  handleScreen: [number, number];
  anchorScreen: [number, number];
  startDistance: number;
  startX: number;
  startY: number;
  startSize: Vec3;
  startBoxCentre: THREE.Vector3;
  cornerSigns: [number, number] | null;
  basisX: [number, number];
  basisY: [number, number];
  basisZ: [number, number];
  startPosition: Vec3;
  startGroupPosition: THREE.Vector3;
  rawSize: Vec3;
  handleSigns: Vec3;
  rotation: THREE.Quaternion;
  handleIndex: number;
  /** Set when the thing being resized is a plain Group: its container object and
   *  the extent of its contents in the Group's own (unscaled) frame. A Group
   *  scales about its own origin, not its centre, so the opposite side has to be
   *  held still with this rather than with the centre shift a single part uses. */
  group?: { obj: THREE.Object3D; localMin: Vec3; localMax: Vec3 };
}

/**
 * The face in `faces` lying in the same plane as `target` (same facing, its
 * point on that plane), nearest to target's point; -1 if there is none.
 * Rounding or bevelling a face's border shrinks the face but leaves its plane.
 */
function matchingFaceIndex(faces: FaceInfo[] | undefined, target: FaceInfo): number {
  if (!faces) return -1;
  const [nx, ny, nz] = target.normal;
  const nl = Math.hypot(nx, ny, nz) || 1;
  let best = -1;
  let bestDistance = Infinity;
  faces.forEach((face, index) => {
    const [fx, fy, fz] = face.normal;
    const facing = (fx * nx + fy * ny + fz * nz) / ((Math.hypot(fx, fy, fz) || 1) * nl);
    if (facing < 0.9999) return;
    const dx = face.point[0] - target.point[0];
    const dy = face.point[1] - target.point[1];
    const dz = face.point[2] - target.point[2];
    if (Math.abs((dx * nx + dy * ny + dz * nz) / nl) > 1e-3) return;
    const distance = Math.hypot(dx, dy, dz);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  });
  return best;
}

interface PartView {
  group: THREE.Group;
  mesh: THREE.Mesh;
  wire: THREE.LineSegments;
  /** Wireframe view only: an invisible copy of the solid that fills the depth
   *  buffer, so lines on the far side are hidden by the near side. */
  occluder: THREE.Mesh;
  geom: ThreeGeometry[];
  /** Centre of the kernel geometry before it is shifted around the visual
   * pivot. Document positions still refer to the kernel's original origin. */
  pivot: THREE.Vector3;
  isHole: boolean;
  /** Planar faces, in the kernel's ORIGINAL (pre-pivot-shift) local frame —
   *  see kernelLocalPoint(). Undefined for a part with no OCCT topology. */
  faces?: FaceInfo[];
  /** How this part last resolved its appearance, from back when its node was
   *  still in the document. A part can briefly outlive its node — ungroup
   *  swaps a group for its children, and the children's meshes only arrive a
   *  rebuild later — and resolving a MISSING node hands back the default
   *  colour, so the object visibly flicked to blue for the whole wait.
   *  Reported as "when I start ungrouping the bracket it changes colour to
   *  blue". */
  lastColor?: string;
  lastTransparent?: boolean;
  /** Draft display quality only: a decimated stand-in for `mesh`'s geometry,
   *  shown instead of it to cut GPU cost. `mesh` itself is left untouched and
   *  merely hidden — it stays exactly as raycasting (face pick, push/pull,
   *  hover) already expects it, so none of that code needs to know this
   *  exists. Null outside draft quality, or when the part was too small to
   *  bother simplifying. */
  displayMesh: THREE.Mesh | null;
}

interface EdgePreviewState {
  id: string;
  originalGeom: ThreeGeometry[];
  originalPivot: THREE.Vector3;
  originalFaces?: FaceInfo[];
}

/** Straight down and straight up — the only directions gravity cares about. */
const DOWN = new THREE.Vector3(0, 0, -1);
const UP = new THREE.Vector3(0, 0, 1);

const MATERIALS = {
  wire: new THREE.LineBasicMaterial({ color: 0x38505f, transparent: true, opacity: 0.7 }),
  wireSelected: new THREE.LineBasicMaterial({ color: 0x00c4cc, transparent: true, opacity: 0.95 }),
  edgeHighlight: new THREE.LineBasicMaterial({ color: 0xff761a, depthTest: false }),
  solid: new THREE.MeshStandardMaterial({ color: 0x43aede, metalness: 0.04, roughness: 0.6 }),
  solidSelected: new THREE.MeshStandardMaterial({
    color: 0xf2a33a,
    metalness: 0.04,
    roughness: 0.45,
  }),
  // Holes are translucent but still participate in depth testing, so they are
  // properly occluded by opaque geometry in front of them.
  //
  // side is FrontSide (the default — matching `solid` below), not DoubleSide.
  // These primitives tessellate as closed, consistently-wound solids (every
  // triangle's winding faces outward — verified: see the browser diagnostic
  // in the commit that fixed this), so DoubleSide draws no faces FrontSide
  // does not already show. What it DOES do, combined with transparent +
  // depthWrite:false, is let a mesh's own back-facing (far side) triangles
  // compete with its front-facing (near side) triangles for the same pixels
  // with no per-triangle depth sort — WebGL only sorts transparent draws by
  // whole object, not by triangle. The two sides then alpha-blend in
  // arbitrary geometry order, and which one "wins" shifts with the camera
  // angle: as you orbit, the shading/silhouette warps, which reads as the
  // solid moving even though its transform never changes. FrontSide removes
  // the competing back faces entirely, so there is nothing left to mis-sort.
  hole: new THREE.MeshStandardMaterial({
    color: 0xe06a72,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
    depthTest: true,
    roughness: 0.6,
  }),
  holeSelected: new THREE.MeshStandardMaterial({
    color: 0xf2a33a,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    depthTest: true,
    roughness: 0.5,
  }),
  result: new THREE.MeshStandardMaterial({ color: 0x5bbf87, metalness: 0.04, roughness: 0.55 }),
  /** Used for individual parts while "Show merged result" is active — they
   *  show as faint translucent ghosts so the user can see the difference
   *  between the editable pieces and the final merged solid. */
  resultGhost: new THREE.MeshStandardMaterial({
    color: 0x8ab8cc,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    depthTest: true,
    roughness: 0.6,
    side: THREE.FrontSide,
  }),
  /** TinkerCAD-style amber preview of where hovering an align dot would
   *  send an object — warmer and more visible than resultGhost since this
   *  is an active preview a person is meant to read, not a background
   *  dimming. */
  alignPreview: new THREE.MeshBasicMaterial({
    color: 0xff9f1a,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
  }),
  // Material index 1 on every part's geometry (see applyMaterials) — painted
  // over whichever face group is currently hovered/clicked.
  // Using vibrant amber ensures high visibility across all solid colors
  // and prevents visual confusion with the default blue object color.
  faceHighlight: new THREE.MeshBasicMaterial({ color: 0xff9f1a, depthTest: true }),
  /** The face under the pointer in the face tools: a paler amber than the
   *  selected face, and material index 2 rather than 1, so hovering never
   *  looks like — or paints over — the face that was actually clicked. */
  faceHover: new THREE.MeshBasicMaterial({ color: 0xffd79a, depthTest: true }),
  /** Shape Builder regions. Kept is ordinary solid; removed stays visible as
   *  a ghost so it can be clicked back rather than vanishing irretrievably;
   *  hovered is the same amber the face tool uses, so "the thing under your
   *  cursor" looks the same everywhere in the app. */
  // See-through for the whole session: every region has to be visible while
  // you decide about it, including the ones buried inside the overlap.
  // Kept and hovered regions each get their own material (see setCells), so
  // every region can carry its own colour. Only the removed looks are shared.
  cellRemoved: new THREE.MeshStandardMaterial({
    color: 0x9fb0bb,
    transparent: true,
    opacity: 0.1,
    depthWrite: false,
    roughness: 0.6,
  }),
  // A removed region under the pointer reads as a preview of what clicking
  // would add back.
  cellHoverRemoved: new THREE.MeshStandardMaterial({
    color: 0xffc46b,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    roughness: 0.5,
  }),
  // Wireframe view: the actual tessellation, every triangle edge drawn and
  // nothing filled, so the far side of a shape shows through the near side.
  // The mesh stays a normal drawn object — making it invisible would take it
  // out of raycasting and leave nothing clickable.
  wireMesh: new THREE.MeshBasicMaterial({
    color: 0x8d9ba6,
    wireframe: true,
    transparent: true,
    // The tessellation is texture, not information — it says "this is a
    // wireframe" without competing with the edges that say what the shape is.
    opacity: 0.35,
  }),
  wireMeshSelected: new THREE.MeshBasicMaterial({
    color: 0x2bb3ba,
    wireframe: true,
    transparent: true,
    opacity: 0.5,
  }),
  /** Draws no colour, only depth — see PartView.occluder. The polygon offset
   *  pushes it a hair away from the camera so a shape's own lines, which sit
   *  exactly on its surface, still win the depth test against it. */
  wireOccluder: new THREE.MeshBasicMaterial({
    colorWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  }),
  /** Camera-facing silhouette for line-only mode. A sphere has only a seam as
   * a real B-Rep edge, so CAD edge lines alone make it nearly disappear. This
   * shader discards every face pixel except a roughly two-pixel band where
   * the surface normal is perpendicular to the view direction. */
  outlineSurface: new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec3 vViewNormal;
      varying vec3 vViewPosition;
      void main() {
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        vViewPosition = viewPosition.xyz;
        vViewNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * viewPosition;
      }
    `,
    fragmentShader: `
      varying vec3 vViewNormal;
      varying vec3 vViewPosition;
      void main() {
        float facing = abs(dot(normalize(vViewNormal), normalize(-vViewPosition)));
        float pixel = max(fwidth(facing), 0.002);
        float contour = 1.0 - smoothstep(0.0, pixel * 1.8, facing);
        if (contour < 0.02) discard;
        gl_FragColor = vec4(0.22, 0.31, 0.37, contour * 0.85);
      }
    `,
  }),
  outlineInvisible: new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
  }),
  // The shape's own edges ride on top of the triangles, darker and at full
  // strength (no half-transparency, unlike over a shaded solid), so the real
  // silhouette still reads through the mesh behind it.
  wireOnly: new THREE.LineBasicMaterial({ color: 0x25313b }),
  wireOnlySelected: new THREE.LineBasicMaterial({ color: 0x00a9b7 }),
};

/**
 * Replicad's helper expects triangle indices as a plain number[]. Fast STL
 * previews deliberately use typed arrays to avoid ballooning a large scan in
 * memory, so build their Three.js buffers directly. Ordinary CAD meshes keep
 * using the helper unchanged.
 */
function syncKernelGeometry(mesh: KernelMesh, previous: ThreeGeometry[] = []): ThreeGeometry[] {
  if (Array.isArray(mesh.faces.triangles)) {
    return syncGeometries([mesh as unknown as ReplicadMesh], previous);
  }

  for (const geometry of previous) {
    geometry.faces.dispose();
    geometry.lines.dispose();
  }

  const faces = new THREE.BufferGeometry();
  const vertices =
    mesh.faces.vertices instanceof Float32Array
      ? mesh.faces.vertices.slice()
      : Float32Array.from(mesh.faces.vertices);
  const triangles =
    mesh.faces.triangles instanceof Uint32Array
      ? mesh.faces.triangles.slice()
      : Uint32Array.from(mesh.faces.triangles);
  faces.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  faces.setIndex(new THREE.BufferAttribute(triangles, 1));

  if (mesh.faces.normals.length) {
    const normals =
      mesh.faces.normals instanceof Float32Array
        ? mesh.faces.normals.slice()
        : Float32Array.from(mesh.faces.normals);
    faces.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  } else {
    faces.computeVertexNormals();
  }
  for (const group of mesh.faces.faceGroups) faces.addGroup(group.start, group.count, 0);
  faces.computeBoundingBox();

  const lines = new THREE.BufferGeometry();
  const linePositions =
    mesh.edges.lines instanceof Float32Array
      ? mesh.edges.lines.slice()
      : Float32Array.from(mesh.edges.lines);
  lines.setAttribute("position", new THREE.BufferAttribute(linePositions, 3));
  for (const group of mesh.edges.edgeGroups) lines.addGroup(group.start, group.count, 0);
  return [{ faces, lines }];
}

/** The material a mesh's slot `index` would show, whether `material` is a
 *  single material or the array form used for multi-group geometry. */
function materialAt(material: THREE.Material | THREE.Material[], index: number): THREE.Material {
  return Array.isArray(material) ? material[index] : material;
}

/** A part made of this many separate faces or edges is drawn with one material, not a list of three.
 *  three.js draws one call per geometry group when the material is a list, and a revolved or lofted
 *  curve can come out of the kernel as tens of thousands of tiny faces: measured on a scene of five
 *  revolved bowls, about 91,000 draw calls every frame, which made orbiting crawl. One material draws the
 *  whole part in one call. The groups stay on the geometry, so picking a face still works; only the
 *  per-face hover/selection colour is given up on parts this fragmented. */
const MANY_GROUPS = 400;

function drawHeavyPartsInOneCall(mesh: THREE.Mesh, wire: THREE.LineSegments) {
  if (Array.isArray(mesh.material) && (mesh.geometry as THREE.BufferGeometry).groups.length > MANY_GROUPS) {
    mesh.material = mesh.material[0];
  }
  if (Array.isArray(wire.material) && (wire.geometry as THREE.BufferGeometry).groups.length > MANY_GROUPS) {
    wire.material = wire.material[0];
  }
}

const simplifyModifier = new SimplifyModifier();
/** Below this the part is already cheap enough that decimating it would only
 *  visibly round it off for no real GPU saving. */
const DRAFT_SIMPLIFY_MIN_TRIANGLES = 800;
/** SimplifyModifier's own cost grows fast with vertex count; a scanned STL
 *  import can be large enough that running it synchronously here would
 *  visibly stall the toggle — better to leave those at full detail than
 *  freeze the UI for it. */
const DRAFT_SIMPLIFY_MAX_TRIANGLES = 60_000;
/** Roughly how much of the surface to keep — aggressive, since this is only
 *  ever shown small/far or mid-interaction, never for judging a design. */
const DRAFT_SIMPLIFY_KEEP_RATIO = 0.25;

/** A decimated stand-in for `faces`, for draft display quality — or null if
 *  it is out of the size range worth bothering with, or comes back
 *  degenerate (SimplifyModifier can collapse a thin/tricky shape to nothing;
 *  the caller falls back to full detail rather than show that). */
function buildDraftFaces(faces: THREE.BufferGeometry): THREE.BufferGeometry | null {
  const triangleCount = (faces.index ? faces.index.count : faces.attributes.position.count) / 3;
  if (triangleCount < DRAFT_SIMPLIFY_MIN_TRIANGLES || triangleCount > DRAFT_SIMPLIFY_MAX_TRIANGLES) return null;
  const vertexCount = faces.attributes.position.count;
  const removeCount = Math.floor(vertexCount * (1 - DRAFT_SIMPLIFY_KEEP_RATIO));
  if (removeCount <= 0) return null;
  try {
    const simplified = simplifyModifier.modify(faces, removeCount);
    const resultTriangles = simplified.attributes.position.count / 3;
    if (!(resultTriangles > 0)) { simplified.dispose(); return null; }
    simplified.computeBoundingBox();
    return simplified;
  } catch {
    // A handful of edge-case topologies (near-degenerate triangles, open
    // shells) make the reference implementation throw outright.
    return null;
  }
}

/** One push/pull grip: a stubby arrow (shaft + cone) built pointing along
 *  +Y, so a single setFromUnitVectors aims it down any face normal. Drawn
 *  without depth testing so a face's own arrow is never buried in it. */
/** The centre of a kernel mesh's bounding box — the very point
 *  centreGeometry() derives a part's pivot from, read straight off a preview
 *  build without having to put it on screen first. Null for an empty mesh. */
function meshCentre(mesh: KernelMesh): THREE.Vector3 | null {
  const v = mesh.faces.vertices;
  if (!v.length) return null;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < v.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const c = v[i + k];
      if (c < min[k]) min[k] = c;
      if (c > max[k]) max[k] = c;
    }
  }
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) return null;
  return new THREE.Vector3(
    (min[0] + max[0]) / 2,
    (min[1] + max[1]) / 2,
    (min[2] + max[2]) / 2,
  );
}

function makeArrow(): THREE.Object3D {
  const material = new THREE.MeshBasicMaterial({ color: 0x2457ff, depthTest: false });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 1.3, 12), material);
  shaft.position.y = 0.65;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.48, 0.85, 16), material);
  head.position.y = 1.72;
  // When a face points nearly at the camera, its normal-direction arrow is
  // foreshortened to a dot. This round grab target remains clearly visible
  // and clickable from that head-on view while still travelling on the same
  // push/pull axis.
  // Large but invisible: the old blue grab sphere covered most of the cone
  // from oblique views, making the control read as a blob pointing the wrong
  // way. Raycasting still sees this transparent mesh, so the arrow becomes
  // easier to grab without compromising its silhouette.
  const grabMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
    depthTest: false,
  });
  const grab = new THREE.Mesh(new THREE.SphereGeometry(0.62, 16, 12), grabMaterial);
  grab.position.y = 1.45;
  const group = new THREE.Group();
  group.add(shaft, head, grab);
  group.renderOrder = 26;
  shaft.renderOrder = 26;
  head.renderOrder = 26;
  grab.renderOrder = 27;
  return group;
}

function disposeArrow(handle: THREE.Object3D) {
  handle.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  });
}

function mergeConnectorPreviewGeometries(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (geoms.length === 1) return geoms[0];
  const posArr: number[] = [];
  const normArr: number[] = [];
  for (const g of geoms) {
    const pos = g.getAttribute("position");
    const norm = g.getAttribute("normal");
    const idx = g.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++) {
        const index = idx.getX(i);
        posArr.push(pos.getX(index), pos.getY(index), pos.getZ(index));
        if (norm) normArr.push(norm.getX(index), norm.getY(index), norm.getZ(index));
      }
    } else {
      for (let i = 0; i < pos.count; i++) {
        posArr.push(pos.getX(i), pos.getY(i), pos.getZ(i));
        if (norm) normArr.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      }
    }
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(posArr), 3));
  if (normArr.length === posArr.length) {
    merged.setAttribute("normal", new THREE.BufferAttribute(Float32Array.from(normArr), 3));
  } else {
    merged.computeVertexNormals();
  }
  return merged;
}

export function buildConnectorPreviewGeometry(p: Record<string, number>): THREE.BufferGeometry {
  const shapeType = Math.round(p.shape ?? 0);
  const fit = Math.round(p.fit ?? 0);
  const clearance = fit === 1 || fit === 2 || fit === 3 ? Math.max(0.01, Math.min(5, p.clearance ?? 0.2)) : 0;
  const seamBleed = fit === 1 || fit === 2 || fit === 3 ? 1.0 : 0;

  if (shapeType === 0) {
    // Dovetail
    const baseW = Math.max(1, p.width ?? 14);
    const angleDeg = Math.min(45, Math.max(2, p.taperAngle ?? 20));
    const angleRad = (angleDeg * Math.PI) / 180;
    const H = Math.max(0.5, p.height ?? 6);
    const L = Math.max(1, p.length ?? 12);
    const stopped = Math.round(p.stopped ?? 1) === 1;
    const stopEnd = Math.round(p.stopEnd ?? 0); // 0 = bottom, 1 = top
    const entryExtension = Math.max(0, p.entryExtension ?? 0);

    const c = fit === 1
      ? Math.max(0.01, Math.min(2, clearance <= 0.10 ? 0.05 : (clearance <= 0.16 ? 0.10 : 0.15)))
      : 0;

    let effL: number;
    let yShift = 0;

    if (!stopped) {
      effL = fit === 1 ? L + 2 * c + 2.0 + entryExtension : L;
      yShift = 0;
    } else {
      if (fit === 1) {
        effL = L + 2.0 + c + entryExtension;
        yShift = stopEnd === 0 ? (2.0 - c + entryExtension) / 2 : -(2.0 - c + entryExtension) / 2;
      } else {
        effL = L;
        yShift = 0;
      }
    }

    const shape = new THREE.Shape();
    if (fit === 1) {
      const deltaX = c / Math.cos(angleRad);
      const halfB_sock = baseW / 2 + deltaX;
      const halfT_sock = halfB_sock + (H + c) * Math.tan(angleRad);

      shape.moveTo(-halfB_sock, -seamBleed);
      shape.lineTo(halfB_sock, -seamBleed);
      shape.lineTo(halfT_sock, H + c);
      shape.lineTo(-halfT_sock, H + c);
    } else {
      const flare = H * Math.tan(angleRad);
      const halfB = baseW / 2;
      const halfT = halfB + flare;

      shape.moveTo(-halfB, 0);
      shape.lineTo(halfB, 0);
      shape.lineTo(halfT, H);
      shape.lineTo(-halfT, H);
    }
    shape.closePath();

    const extrude = new THREE.ExtrudeGeometry(shape, { depth: effL, bevelEnabled: false });
    extrude.rotateX(Math.PI / 2).translate(0, effL / 2 + yShift, 0);
    return extrude;
  } else if (shapeType === 1) {
    // Round Pin
    const r = Math.max(0.5, p.radius ?? 5) + (fit === 1 ? clearance : 0);
    const len = Math.max(1, p.length ?? 12) + (fit === 1 ? clearance + seamBleed : 0);
    const geom = new THREE.CylinderGeometry(r, r, len, 24);
    geom.rotateX(Math.PI / 2).translate(0, 0, len / 2 - (fit === 1 ? seamBleed : 0));
    return geom;
  } else if (shapeType === 2) {
    // Square Pin / Key
    const w = Math.max(1, p.width ?? 10) + (fit === 1 ? 2 * clearance : 0);
    const len = Math.max(1, p.length ?? 12) + (fit === 1 ? clearance + seamBleed : 0);
    return new THREE.BoxGeometry(w, w, len).translate(0, 0, len / 2 - (fit === 1 ? seamBleed : 0));
  } else if (shapeType === 3) {
    // 3: Tenon & Mortise: classic rounded Domino / bullnose flat tab
    const w = Math.max(2, p.width ?? 20) + (fit === 1 ? 2 * clearance : 0);
    const t = Math.max(1, p.thickness ?? 6) + (fit === 1 ? 2 * clearance : 0);
    const len = Math.max(1, p.length ?? 15) + (fit === 1 ? clearance + seamBleed : 0);
    const rad = Math.min(t / 2, w / 2);
    const hw = w / 2;
    const ht = t / 2;

    const shape = new THREE.Shape();
    shape.moveTo(-hw + rad, -ht);
    shape.lineTo(hw - rad, -ht);
    shape.absarc(hw - rad, -ht + rad, rad, -Math.PI / 2, 0, false);
    shape.lineTo(hw, ht - rad);
    shape.absarc(hw - rad, ht - rad, rad, 0, Math.PI / 2, false);
    shape.lineTo(-hw + rad, ht);
    shape.absarc(-hw + rad, ht - rad, rad, Math.PI / 2, Math.PI, false);
    shape.lineTo(-hw, -ht + rad);
    shape.absarc(-hw + rad, -ht + rad, rad, Math.PI, (3 * Math.PI) / 2, false);
    shape.closePath();

    const extrude = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false, curveSegments: 16 });
    extrude.translate(0, 0, fit === 1 ? -seamBleed : 0);
    return extrude;
  } else if (shapeType === 5) {
    // 5: Print-in-Place Hinge: 45° self-supporting conical pivots
    const L = Math.max(8, p.length ?? 30);
    const Rk = Math.max(1.5, p.radius ?? 4);
    const rawN = Math.max(3, Math.min(15, Math.round(p.knuckleCount ?? 3)));
    const effN = rawN % 2 === 0 ? rawN + 1 : rawN;
    const c = Math.max(0.15, Math.min(1.0, clearance || 0.40));
    const totalGaps = (effN - 1) * c;
    const kLen = Math.max(1.5, (L - totalGaps) / effN);
    const yStartAll = -L / 2;

    const Rcone = Math.max(0.8, Math.min(Rk * 0.62, kLen * 0.55));
    const rTip = Math.max(0.3, Rcone * 0.22);
    const Hcone = Rcone - rTip;

    const geoms: THREE.BufferGeometry[] = [];

    const indices = fit === 0
      ? Array.from({ length: Math.ceil(effN / 2) }, (_, k) => k * 2)
      : Array.from({ length: Math.floor(effN / 2) }, (_, k) => k * 2 + 1);

    const radialSegs = Math.max(32, Math.min(96, Math.round(p.sides ?? 64)));

    for (const i of indices) {
      const yB = yStartAll + i * (kLen + c);
      const kGeom = new THREE.CylinderGeometry(Rk, Rk, kLen, radialSegs);
      kGeom.translate(0, yB + kLen / 2, 0);
      geoms.push(kGeom);

      if (i < effN - 1) {
        // Upward male cone
        const coneGeom = new THREE.CylinderGeometry(rTip, Rcone, Hcone, radialSegs);
        coneGeom.translate(0, yB + kLen + Hcone / 2, 0);
        geoms.push(coneGeom);
      }
    }

    return mergeConnectorPreviewGeometries(geoms);
  } else if (shapeType === 6) {
    // 6: Split-Prong Snap Pin (Collet / Dowel Snap Joint)
    const baseD = Math.max(3.5, p.thickness ?? (p.width ? Math.min(p.width, 12) : 6.0));
    const R = baseD / 2;
    const L = Math.max(8.0, p.length ?? 14.0);
    const hookH = Math.max(0.25, Math.min(0.60, p.hookDepth ?? 0.40));
    const c = fit === 1 ? Math.max(0.15, Math.min(1.0, clearance || 0.25)) : 0;
    const slotW = Math.max(1.0, Math.min(2.0, R * 0.50));
    const beadLen = Math.max(3.2, hookH * 4.5);
    const zBeadStart = L - beadLen;

    const geoms: THREE.BufferGeometry[] = [];

    if (fit === 0) {
      // Male Split-Prong Pin: two compliant prongs separated by slotW with tip bead
      const prong1 = new THREE.CylinderGeometry(R, R, L, 16, 1, false, 0, Math.PI);
      prong1.rotateX(Math.PI / 2).translate(slotW / 2, 0, L / 2);
      geoms.push(prong1);

      const prong2 = new THREE.CylinderGeometry(R, R, L, 16, 1, false, Math.PI, Math.PI);
      prong2.rotateX(Math.PI / 2).translate(-slotW / 2, 0, L / 2);
      geoms.push(prong2);

      // Tip retention bead rings on prongs with gentle 18° lead-in cone
      const bead1 = new THREE.CylinderGeometry(Math.max(0.5, R - 0.5), R + hookH, beadLen, 16, 1, false, 0, Math.PI);
      bead1.rotateX(Math.PI / 2).translate(slotW / 2, 0, zBeadStart + beadLen / 2);
      geoms.push(bead1);

      const bead2 = new THREE.CylinderGeometry(Math.max(0.5, R - 0.5), R + hookH, beadLen, 16, 1, false, Math.PI, Math.PI);
      bead2.rotateX(Math.PI / 2).translate(-slotW / 2, 0, zBeadStart + beadLen / 2);
      geoms.push(bead2);

      return mergeConnectorPreviewGeometries(geoms);
    } else {
      // Female Socket: cylindrical hole with internal retention groove ring
      const effR = R + c;
      const effL = L + c + seamBleed;
      const holeGeom = new THREE.CylinderGeometry(effR, effR, effL, 24);
      holeGeom.rotateX(Math.PI / 2).translate(0, 0, effL / 2 - seamBleed);
      geoms.push(holeGeom);

      // Internal retention groove ring
      const grooveR = effR + hookH + c;
      const grooveGeom = new THREE.CylinderGeometry(grooveR, grooveR, beadLen, 24);
      grooveGeom.rotateX(Math.PI / 2).translate(0, 0, zBeadStart + beadLen / 2);
      geoms.push(grooveGeom);

      return mergeConnectorPreviewGeometries(geoms);
    }
  } else {
    // Screw Boss / Standoff
    const rOut = Math.max(1, p.outerRadius ?? 4) + (fit === 1 ? clearance : 0);
    const len = Math.max(1, p.length ?? 10) + (fit === 1 ? clearance : 0);
    const geom = new THREE.CylinderGeometry(rOut, rOut, len, 24);
    geom.rotateX(Math.PI / 2).translate(0, 0, len / 2);
    return geom;
  }
}

export interface DuplicateCopyInfo {
  origId: string;
  copyId: string;
  childMap?: Record<string, string>;
}

export interface DuplicateResult {
  copyId: string;
  childMap?: Record<string, string>;
  copies: DuplicateCopyInfo[];
  nodes?: SceneNode[];
}

/** Shapes that support drag-to-size placement. Footprint mechanics:
 *  - corner-drag rectangle (box-like)
 *  - center-and-drag ellipse (ellipsoid)
 *  - center-and-drag radius (cylinder/dome/capsule-like)
 *  Sphere and hemisphere finalize on release since footprint radius is their whole shape. */
type ShapeDragKind =
  | "box"
  | "wedge"
  | "triangle"
  | "cylinder"
  | "cone"
  | "pyramid"
  | "sphere"
  | "hemisphere"
  | "capsule"
  | "ellipsoid"
  | "paraboloid"
  | "torus"
  | "tube"
  | "spring";
const SHAPE_DRAG_RECT_KINDS: readonly ShapeDragKind[] = ["box", "wedge", "triangle"];
const SHAPE_DRAG_ELLIPSE_KINDS: readonly ShapeDragKind[] = ["ellipsoid"];
const SHAPE_DRAG_RADIUS_KINDS: readonly ShapeDragKind[] = [
  "cylinder",
  "cone",
  "pyramid",
  "sphere",
  "hemisphere",
  "capsule",
  "paraboloid",
  "torus",
  "tube",
  "spring",
];
const SHAPE_DRAG_NO_HEIGHT_KINDS: readonly ShapeDragKind[] = ["sphere", "hemisphere"];
function isShapeDragKind(kind: string | null): kind is ShapeDragKind {
  return (
    !!kind &&
    ((SHAPE_DRAG_RECT_KINDS as string[]).includes(kind) ||
      (SHAPE_DRAG_ELLIPSE_KINDS as string[]).includes(kind) ||
      (SHAPE_DRAG_RADIUS_KINDS as string[]).includes(kind))
  );
}

/** A multi-selection whose contacts are drawn together: who is in it, who owns the patch, and whether this member adds to what is already drawn. */
interface CollisionGroup {
  ids: Set<string>;
  firstId: string;
  append: boolean;
}

export class Scene {
  // Keep teardown writes attached to the project this viewport was opened for.
  private readonly cameraProjectId = getActiveProjectId();
  private solidMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
  private placementPreview: THREE.Mesh | null = null;
  /** Armed on pointerdown for a drag-sizable placement, before it's known
   *  whether this will turn into a click (default size) or a drag (custom
   *  size) — mirrors the passive-then-active pattern used by body-drag. */
  private shapeDragCandidate: {
    kind: ShapeDragKind;
    anchor: THREE.Vector3;
    normal: THREE.Vector3;
    targetId?: string;
  } | null = null;
  /** An active drag-to-size placement. "footprint" tracks the held-button
   *  drag that sets width/depth (rect kinds) or radius (radius kinds); once
   *  released it becomes "height" — with no button held, mouse movement sets
   *  the height and a follow-up click confirms it. Sphere has no height
   *  phase: its footprint drag finalizes the moment the button is released. */
  private shapeDrag: {
    kind: ShapeDragKind;
    phase: "footprint" | "height";
    anchor: THREE.Vector3;
    normal: THREE.Vector3;
    targetId?: string;
    plane: THREE.Plane;
    right: THREE.Vector3;
    forward: THREE.Vector3;
    width: number;
    depth: number;
    radius: number;
    height: number;
    heightScreenY: number;
    mesh: THREE.Mesh;
    secondaryParam?: number;
    ctrlAnchorDist?: number;
    ctrlBaseParam?: number;
    ctrlWasUsed?: boolean;
    /** Where the pointer last was on the plane, and its last screen y — what
     *  the shape is carried by while Space is held (see moveShapeDragWithSpace). */
    lastHit?: THREE.Vector3;
    lastClientY?: number;
  } | null = null;
  /** Space is down. Mid-placement it moves the shape instead of sizing it. */
  private spaceDown = false;

  private getSolidMaterial(
    colorHex: string = DEFAULT_OBJECT_COLOR,
    isSelected: boolean,
    transparent?: boolean,
  ): THREE.MeshStandardMaterial {
    const hex = (colorHex.startsWith("#") ? colorHex : `#${colorHex}`).toLowerCase();
    const key = `${hex}:${isSelected ? "1" : "0"}:${transparent ? "1" : "0"}`;
    let mat = this.solidMaterialCache.get(key);
    if (!mat) {
      const baseColor = new THREE.Color(hex);
      mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        metalness: 0.04,
        roughness: 0.55,
        transparent: !!transparent,
        opacity: transparent ? 0.55 : 1,
        depthWrite: !transparent,
        depthTest: true,
      });
      this.solidMaterialCache.set(key, mat);
    }
    return mat;
  }

  private host: HTMLElement;
  /**
   * Model edges lying in a sketch plane, as 2D segments in that plane's own
   * frame (origin and XYZ Euler rotation in degrees, local Z its normal) —
   * the outline of the face a sketch was started on, for the sketch editor to
   * show and snap to.
   */
  sketchPlaneEdges(origin: Vec3, rotation: Vec3, excludeId?: string, tolerance = 0.05): [[number, number], [number, number]][] {
    const toPlane = new THREE.Matrix4().compose(
      new THREE.Vector3(...origin),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation.map((d) => d * Math.PI / 180) as Vec3, "XYZ")),
      new THREE.Vector3(1, 1, 1),
    ).invert();
    const out: [[number, number], [number, number]][] = [];
    for (const [id, view] of this.parts) {
      if (id === excludeId || !view.group.visible) continue;
      view.group.updateWorldMatrix(true, true);
      const edges = new THREE.EdgesGeometry(view.mesh.geometry as THREE.BufferGeometry, 30);
      const position = edges.getAttribute("position");
      const matrix = new THREE.Matrix4().multiplyMatrices(toPlane, view.mesh.matrixWorld);
      const a = new THREE.Vector3(), b = new THREE.Vector3();
      for (let i = 0; i + 1 < position.count; i += 2) {
        a.fromBufferAttribute(position, i).applyMatrix4(matrix);
        b.fromBufferAttribute(position, i + 1).applyMatrix4(matrix);
        if (Math.abs(a.z) <= tolerance && Math.abs(b.z) <= tolerance) out.push([[a.x, a.y], [b.x, b.y]]);
      }
      edges.dispose();
    }
    return out;
  }

  /**
   * The outline of every visible object as seen straight down onto a sketch
   * plane (same frame as sketchPlaneEdges), for tracing: edges where the
   * surface turns from facing the plane to facing away, plus open boundaries.
   */
  sketchPlaneOutline(origin: Vec3, rotation: Vec3, excludeId?: string): [[number, number], [number, number]][] {
    const toPlane = new THREE.Matrix4().compose(
      new THREE.Vector3(...origin),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation.map((d) => d * Math.PI / 180) as Vec3, "XYZ")),
      new THREE.Vector3(1, 1, 1),
    ).invert();
    const out: [[number, number], [number, number]][] = [];
    for (const [id, view] of this.parts) {
      if (id === excludeId || !view.group.visible) continue;
      view.group.updateWorldMatrix(true, true);
      const geometry = view.mesh.geometry as THREE.BufferGeometry;
      const position = geometry.getAttribute("position");
      if (!position) continue;
      const index = geometry.getIndex();
      const matrix = new THREE.Matrix4().multiplyMatrices(toPlane, view.mesh.matrixWorld);
      // Keyed on the untransformed vertex, so a mesh split into separate
      // vertices along a seam still pairs its edges up.
      const key = (i: number) => `${Math.round(position.getX(i) * 1e4)},${Math.round(position.getY(i) * 1e4)},${Math.round(position.getZ(i) * 1e4)}`;
      const at = (i: number) => new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(matrix);
      const count = index ? index.count : position.count;
      const edges = new Map<string, { a: THREE.Vector3; b: THREE.Vector3; side: number; seen: number; open: boolean }>();
      for (let t = 0; t + 2 < count; t += 3) {
        const ids = [0, 1, 2].map((k) => (index ? index.getX(t + k) : t + k));
        const p = ids.map(at);
        const nz = new THREE.Vector3().subVectors(p[1], p[0]).cross(new THREE.Vector3().subVectors(p[2], p[0])).normalize().z;
        const side = nz > 1e-4 ? 1 : nz < -1e-4 ? -1 : 0;
        for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) {
          const ka = key(ids[i]), kb = key(ids[j]);
          if (ka === kb) continue;
          const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
          const known = edges.get(k);
          if (!known) edges.set(k, { a: p[i], b: p[j], side, seen: 1, open: true });
          else if (known.seen === 1) { known.seen = 2; known.open = known.side !== side; }
        }
      }
      for (const e of edges.values()) {
        if (e.seen === 1 || e.open) out.push([[e.a.x, e.a.y], [e.b.x, e.b.y]]);
      }
    }
    return out;
  }

  /** Every visible object's triangles flattened onto a sketch plane: x, y pairs, three per triangle. */
  sketchPlaneTriangles(origin: Vec3, rotation: Vec3, excludeId?: string): Float32Array {
    const toPlane = new THREE.Matrix4().compose(
      new THREE.Vector3(...origin),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation.map((d) => d * Math.PI / 180) as Vec3, "XYZ")),
      new THREE.Vector3(1, 1, 1),
    ).invert();
    const chunks: Float32Array[] = [];
    for (const [id, view] of this.parts) {
      if (id === excludeId || !view.group.visible) continue;
      view.group.updateWorldMatrix(true, true);
      const geometry = view.mesh.geometry as THREE.BufferGeometry;
      const position = geometry.getAttribute("position");
      if (!position) continue;
      const index = geometry.getIndex();
      const matrix = new THREE.Matrix4().multiplyMatrices(toPlane, view.mesh.matrixWorld);
      const count = index ? index.count : position.count;
      const flat = new Float32Array(Math.floor(count / 3) * 6);
      const p = new THREE.Vector3();
      for (let i = 0, o = 0; o < flat.length; i++, o += 2) {
        p.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(matrix);
        flat[o] = p.x; flat[o + 1] = p.y;
      }
      chunks.push(flat);
    }
    const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) { all.set(c, at); at += c.length; }
    return all;
  }

  captureBlueprintGeometry(): BlueprintGeometry[] {
    const result:BlueprintGeometry[]=[];
    for(const [id,view] of this.parts) {
      if(!view.group.visible) continue;
      view.group.updateWorldMatrix(true,true);
      const geometry=view.mesh.geometry as THREE.BufferGeometry;
      const position=geometry.getAttribute("position");
      if(!position) continue;
      geometry.computeBoundingBox();
      const matrix=view.mesh.matrixWorld;
      const localSize=geometry.boundingBox!.getSize(new THREE.Vector3());
      localSize.multiply(new THREE.Vector3(
        new THREE.Vector3().setFromMatrixColumn(matrix,0).length(),
        new THREE.Vector3().setFromMatrixColumn(matrix,1).length(),
        new THREE.Vector3().setFromMatrixColumn(matrix,2).length()));
      const vertices:Vec3[]=[];
      for(let i=0;i<position.count;i++) vertices.push(new THREE.Vector3().fromBufferAttribute(position,i).applyMatrix4(matrix).toArray() as Vec3);
      const edgeGeometry=new THREE.EdgesGeometry(geometry,1);
      const edgePositions=edgeGeometry.getAttribute("position");
      const edges:[Vec3,Vec3][]=[];
      for(let i=0;i<edgePositions.count;i+=2) edges.push([
        new THREE.Vector3().fromBufferAttribute(edgePositions,i).applyMatrix4(matrix).toArray() as Vec3,
        new THREE.Vector3().fromBufferAttribute(edgePositions,i+1).applyMatrix4(matrix).toArray() as Vec3]);
      edgeGeometry.dispose();
      // Every mesh edge with the facing of the triangles either side of it, so
      // each blueprint view can draw only what a drawing shows: sharp edges and
      // that view's silhouette. Measured in world space, where a non-uniform
      // scale has already bent the normals the way the drawing will see them.
      const creases=new Map<string,[Vec3,Vec3,Vec3,Vec3|null]>();
      const index=geometry.getIndex();
      const corner=(i:number)=>new THREE.Vector3().fromBufferAttribute(position,index?index.getX(i):i).applyMatrix4(matrix);
      const key=(v:THREE.Vector3)=>`${Math.round(v.x*1e4)},${Math.round(v.y*1e4)},${Math.round(v.z*1e4)}`;
      const count=index?index.count:position.count;
      for(let t=0;t+2<count;t+=3) {
        const p=[corner(t),corner(t+1),corner(t+2)];
        const normal=new THREE.Vector3().subVectors(p[1],p[0]).cross(new THREE.Vector3().subVectors(p[2],p[0]));
        if(normal.lengthSq()<1e-12) continue;
        const n=normal.normalize().toArray() as Vec3;
        for(const [i,j] of [[0,1],[1,2],[2,0]]) {
          const ka=key(p[i]),kb=key(p[j]);
          if(ka===kb) continue;
          const k=ka<kb?`${ka}|${kb}`:`${kb}|${ka}`;
          const known=creases.get(k);
          if(known) { if(!known[3]) known[3]=n; }
          else creases.set(k,[p[i].toArray() as Vec3,p[j].toArray() as Vec3,n,null]);
        }
      }
      result.push({id,vertices,edges,creases:[...creases.values()],localSize:localSize.toArray() as Vec3});
    }
    return result;
  }
  private faceResizeHandles: FaceResizeHandles | null = null;
  /** Set while a resize handle is actively being dragged, so the object
   *  being reshaped goes translucent — its own crease-line edges still draw
   *  on top — and the new outline stays visible from every side instead of
   *  being hidden behind the solid it is replacing. Mirrors hollowTransparentId. */
  private faceResizeDragPartId: string | null = null;

  clearFaceResizeHandles() {
    this.faceResizeHandles?.dispose();
    this.faceResizeHandles = null;
    if (this.faceResizeDragPartId) {
      this.faceResizeDragPartId = null;
      this.applyMaterials();
    }
  }

  setFaceResizeBounds(bounds: FaceBounds) { this.faceResizeHandles?.setBounds(bounds); }

  beginFaceResize(onChange: (bounds: FaceBounds) => void): FaceResizeFrame | null {
    this.clearFaceResizeHandles();
    const selected=this.selectedFace;
    const view=selected ? this.parts.get(selected.partId) : undefined;
    if(!selected || !view) return null;
    const saved=this.edgePreview?.id === selected.partId ? this.edgePreview : null;
    const face=(saved?.originalFaces ?? view.faces)?.[selected.groupIndex];
    if(!face?.planar) return null;
    const geometry=saved?.originalGeom[0].faces ?? view.mesh.geometry as THREE.BufferGeometry;
    const pivot=saved?.originalPivot ?? view.pivot;
    const group=geometry.groups[selected.groupIndex];
    const positions=geometry.getAttribute("position"), indices=geometry.getIndex();
    if(!group || !positions) return null;
    const n=new THREE.Vector3(...face.normal).normalize();
    const x=new THREE.Vector3().crossVectors(Math.abs(n.z)<0.9?new THREE.Vector3(0,0,1):new THREE.Vector3(1,0,0),n).normalize();
    const y=new THREE.Vector3().crossVectors(n,x);
    const origin=new THREE.Vector3(...face.point);
    const bounds:FaceBounds=[Infinity,-Infinity,Infinity,-Infinity];
    for(let i=group.start;i<group.start+group.count;i++) {
      const p=new THREE.Vector3().fromBufferAttribute(positions,indices?indices.getX(i):i).add(pivot).sub(origin);
      const u=p.dot(x),v=p.dot(y);
      bounds[0]=Math.min(bounds[0],u); bounds[1]=Math.max(bounds[1],u);
      bounds[2]=Math.min(bounds[2],v); bounds[3]=Math.max(bounds[3],v);
    }
    if(!bounds.every(Number.isFinite) || bounds[1]-bounds[0]<1e-6 || bounds[3]-bounds[2]<1e-6) return null;
    view.group.updateWorldMatrix(true,false);
    const local=new THREE.Matrix4().makeBasis(x,y,n).setPosition(origin.sub(pivot));
    const matrix=view.group.matrixWorld.clone().multiply(local);
    const units:[number,number]=[new THREE.Vector3().setFromMatrixColumn(matrix,0).length(),new THREE.Vector3().setFromMatrixColumn(matrix,1).length()];
    this.faceResizeHandles=new FaceResizeHandles(this.host,this.scene,()=>this.camera,matrix,bounds,onChange,active=>{
      this.controls.enabled=!active;
      // A handle drag is intercepted before it ever reaches this.onPointerDown
      // (see FaceResizeHandles' own doc comment), which is normally what
      // clears a stale hover highlight at the start of every other drag.
      // Without this, whatever face happened to be hover-lit right as the
      // handle was grabbed stayed lit — motionless — for the entire drag.
      if (active) this.clearFaceHover();
      this.faceResizeDragPartId = active ? selected.partId : null;
      this.applyMaterials();
      this.onDragChange?.(active);
    });
    return {bounds,units};
  }
  private renderer: THREE.WebGLRenderer;
  private surfacePlacement: {
    source: string; target: string | null; ghost: THREE.Mesh; angle: number; depth: number;
    tiltX: number; tiltY: number; base: THREE.Vector3; localRotation: THREE.Quaternion;
    attachment: {point: THREE.Vector3; normal: THREE.Vector3} | null;
    patch: { position: Vec3; rotation: Vec3 } | null;
    lastHit: { point: THREE.Vector3; normal: THREE.Vector3 } | null;
  } | null = null;
  onSurfaceObjectPlaced: ((id: string, patch: { position: Vec3; rotation: Vec3 }) => void) | null = null;
  onSurfaceTargetPicked: ((id: string | null) => void) | null = null;
  onSurfaceSourceFacePicked: (() => void) | null = null;
  applySurfaceObjectPlacement() {
    const s = this.surfacePlacement;
    if (s?.target && s.patch) this.onSurfaceObjectPlaced?.(s.source,s.patch);
  }

  setSurfaceObjectPlacement(source: string | null, angle = 0, depth = 0, tiltX = 0, tiltY = 0) {
    if (this.surfacePlacement?.source === source) {
      this.surfacePlacement.angle = angle;
      this.surfacePlacement.depth = depth;
      this.surfacePlacement.tiltX = tiltX;
      this.surfacePlacement.tiltY = tiltY;
      this.updateSurfaceAttachment();
      this.updateSurfaceGhost();
      return;
    }
    if (this.surfacePlacement) {
      this.surfacePlacement.ghost.removeFromParent();
      this.surfacePlacement.ghost.geometry.dispose();
      (this.surfacePlacement.ghost.material as THREE.Material).dispose();
      this.surfacePlacement = null;
    }
    const view = source ? this.parts.get(source) : undefined;
    if (!view || !source) {
      this.renderer.domElement.style.cursor = "";
      this.applyMaterials();
      return;
    }
    const ghost = new THREE.Mesh(view.mesh.geometry.clone(), new THREE.MeshStandardMaterial({color:0x29b8bb,transparent:true,opacity:0.5,depthWrite:false,side:THREE.DoubleSide}));
    ghost.scale.copy(view.group.scale);
    ghost.visible = false;
    this.scene.add(ghost);
    this.surfacePlacement = {source,target:null,ghost,angle,depth,tiltX,tiltY,attachment:null,base:new THREE.Vector3(),localRotation:new THREE.Quaternion(),patch:null,lastHit:null};
    this.updateSurfaceAttachment();
    // Keep the chosen source unmistakably active while the user is being
    // asked to pick its attachment face, even when that object's own edge
    // lines are normally hidden.
    this.applyMaterials();
  }

  /** Recompute support only when controls change, not on each pointer move. */
  private updateSurfaceAttachment() {
    const s = this.surfacePlacement;
    if (!s) return;
    s.localRotation.setFromAxisAngle(new THREE.Vector3(0,0,1),s.angle*DEG)
      .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(s.tiltX*DEG,s.tiltY*DEG,0)));
    // With a face picked, the rotation and the contact point depend on the
    // surface it is being placed on, so they are worked out per target in
    // updateSurfaceGhost().
    if (s.attachment) return;
    const bounds = new THREE.Box3();
    const vertex = new THREE.Vector3();
    const positions = s.ghost.geometry.getAttribute("position");
    for (let i=0;i<positions.count;i++) bounds.expandByPoint(vertex.fromBufferAttribute(positions,i).multiply(s.ghost.scale).applyQuaternion(s.localRotation));
    bounds.getCenter(s.base);
    s.base.z = bounds.min.z;
  }

  private updateSurfaceGhost() {
    const session = this.surfacePlacement;
    if (!session?.lastHit) return;
    const view = this.parts.get(session.source);
    if (!view) return;
    const {point,normal} = session.lastHit;
    let q: THREE.Quaternion;
    let base: THREE.Vector3;
    if (session.attachment) {
      // Lay the picked face against the surface with the smallest turn from
      // how the object is oriented now — see surfaceOrientation().
      q = surfaceOrientation({
        current: view.group.getWorldQuaternion(new THREE.Quaternion()),
        face: session.attachment.normal,
        targetNormal: normal,
        angle: session.angle, tiltX: session.tiltX, tiltY: session.tiltY,
      });
      base = session.attachment.point.clone().multiply(session.ghost.scale).applyQuaternion(q);
    } else {
      const alignment = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
      q = alignment.clone().multiply(session.localRotation);
      base = session.base.clone().applyQuaternion(alignment);
    }
    session.ghost.quaternion.copy(q);
    session.ghost.position.copy(point).addScaledVector(normal,-session.depth).sub(base);
    session.ghost.visible = true;
    const origin = session.ghost.position.clone().sub(view.pivot.clone().applyQuaternion(q));
    const e = new THREE.Euler().setFromQuaternion(q,"XYZ");
    session.patch = {position:origin.toArray() as Vec3,rotation:[e.x/DEG,e.y/DEG,e.z/DEG]};
  }

  private surfaceObjectPointer(e: PointerEvent, commit: boolean) {
    const session = this.surfacePlacement;
    if (!session) return;
    // A pinned ghost stays put while the pointer moves (e.g. over to the
    // panel); only a click releases it.
    if (session.target && !commit) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1);
    this.raycaster.setFromCamera(this.pointer,this.camera);
    // Clicks toggle: an unpinned ghost follows the pointer over any object
    // other than the source and a click pins it there; a click on any object
    // while pinned moves the ghost there and releases it to follow again.
    // Clicking used to only consider the pinned target, so another object
    // could never be reached once one had been picked.
    const candidates = [...this.parts.entries()].filter(([id,v]) => v.group.visible && (session.attachment ? id !== session.source : id === session.source));
    const hit = this.raycaster.intersectObjects(candidates.map(([,v])=>v.mesh),false)[0];
    if (!hit?.face) return;
    if (!session.attachment) {
      if (!commit) return;
      const point = hit.object.worldToLocal(hit.point.clone());
      const scaleNormal = new THREE.Matrix3().getNormalMatrix(new THREE.Matrix4().makeScale(...session.ghost.scale.toArray() as Vec3));
      session.attachment = {point,normal:hit.face.normal.clone().applyMatrix3(scaleNormal).normalize()};
      this.updateSurfaceAttachment();
      this.renderer.domElement.style.cursor = "";
      this.applyMaterials();
      this.onSurfaceSourceFacePicked?.();
      return;
    }
    const id = candidates.find(([,v])=>v.mesh===hit.object)![0];
    const normal = hit.face.normal.clone().applyMatrix3(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();
    session.lastHit={point:hit.point.clone(),normal};
    if (commit) {
      session.target = session.target ? null : this.findRootOwner(id);
      this.onSurfaceTargetPicked?.(session.target);
    }
    this.updateSurfaceGhost();
    // Apply in the panel commits; canvas clicks only choose an attachment point.
  }
  private pathPreview: THREE.Group | null = null;
  private pathPreviewSource: { group: THREE.Group; visible: boolean } | null = null;

  setPathPatternPreview(source: { id: string; position: Vec3; rotation: Vec3 }, placements: { position: Vec3; rotation: Vec3 }[]) {
    this.pathPreview?.removeFromParent();
    this.pathPreview = null;
    if (this.pathPreviewSource) this.pathPreviewSource.group.visible = this.pathPreviewSource.visible;
    this.pathPreviewSource = null;
    const view = this.parts.get(source.id);
    if (!view || !placements.length) return;
    const rotation = (v: Vec3) => new THREE.Quaternion().setFromEuler(new THREE.Euler(v[0]*DEG,v[1]*DEG,v[2]*DEG));
    const oldFrame = new THREE.Matrix4().compose(new THREE.Vector3(...source.position), rotation(source.rotation), new THREE.Vector3(1,1,1)).invert();
    view.group.updateWorldMatrix(true,true);
    const relative = oldFrame.multiply(view.group.matrixWorld);
    const preview = new THREE.Group();
    for (const placement of placements) {
      const copy = view.group.clone(true);
      copy.visible = true;
      const matrix = new THREE.Matrix4().compose(new THREE.Vector3(...placement.position),rotation(placement.rotation),new THREE.Vector3(1,1,1)).multiply(relative);
      copy.matrixAutoUpdate = false;
      copy.matrix.copy(matrix);
      preview.add(copy);
    }
    this.pathPreviewSource = { group: view.group, visible: view.group.visible };
    view.group.visible = false;
    this.pathPreview = preview;
    this.scene.add(preview);
  }
  private displayQuality = readViewportQuality();
  private lastRenderTime = 0;
  /** Rendered-frame timestamps from roughly the last second, purely so
   *  Settings can show a live fps readout — lets a "does this setting do
   *  anything" question be answered by looking at a number instead of by
   *  feel. Not read anywhere performance-sensitive. */
  private recentFrameTimes: number[] = [];

  /** A small JPEG of the current view for the Home page card. The canvas does not
   *  keep its pixels between frames, so a frame is drawn and read in the same call.
   *  The view cube is left out of the picture. */
  captureThumbnail(width = 480, height = 320): string | null {
    // Nothing drawn yet (a design still building, or one whose objects are all set aside): a picture of the
    // empty plate would replace a good one, on this computer and, through sync, on every other.
    if (![...this.parts.values()].some((view) => view.group.visible)) return null;
    const cubeWasVisible = this.navCubeVisible;
    // Frame the whole model for the picture, then put the camera back exactly as it was.
    const savedPosition = this.camera.position.clone();
    const savedTarget = this.controls.target.clone();
    const savedZoom = this.camera.zoom;
    const dampingWasEnabled = this.controls.enableDamping;
    // Thumbnail framing must never be persisted as the editor view.
    this.controls.removeEventListener("change", this.onCameraChange);
    this.controls.enableDamping = false;
    const savedFrustum = this.camera instanceof THREE.OrthographicCamera
      ? { left: this.camera.left, right: this.camera.right, top: this.camera.top, bottom: this.camera.bottom }
      : null;
    const savedAspect = this.camera instanceof THREE.PerspectiveCamera ? this.camera.aspect : null;
    const savedPixelRatio = this.renderer.getPixelRatio();
    try {
      this.navCubeVisible = false;
      // Draw the picture at the card's own shape (3:2), whatever shape the editor window is. Taking it from the
      // window's own canvas gave a tall picture in a tall window, framed for that window and then cut down to
      // the card: far too zoomed in, and different on every computer.
      const shapeAspect = width / height;
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(width * 2, height * 2, false);
      this.aspectOverride = shapeAspect;
      if (this.camera instanceof THREE.PerspectiveCamera) {
        this.camera.aspect = shapeAspect;
      } else {
        const halfH = (this.camera.top - this.camera.bottom) / 2;
        this.camera.left = -halfH * shapeAspect;
        this.camera.right = halfH * shapeAspect;
      }
      this.camera.updateProjectionMatrix();
      const visibleIds = [...this.parts.entries()].filter(([, view]) => view.group.visible).map(([id]) => id);
      // Always the standard isometric corner view (the same one Home resets to),
      // not whichever angle the editor happens to be at. The card used to be a
      // snapshot of the live camera, so a design last left in a front, side or
      // orbited view got a card that looked sideways, and no two cards agreed.
      const isoDirection = new THREE.Vector3(150, -150, 115).normalize();
      const distance = Math.max(1, savedPosition.distanceTo(savedTarget));
      this.camera.position.copy(this.controls.target).addScaledVector(isoDirection, distance);
      if (visibleIds.length) this.zoomToFit(visibleIds, true);
      this.renderFrame();
      const source = this.renderer.domElement;
      if (!source.width || !source.height) return null;
      // Shrinking a big canvas to a small one in a single step leaves jagged edges:
      // the browser samples only a few of the source pixels. Halving repeatedly
      // averages them, which is what makes the picture look smooth.
      const scale = Math.min(width / source.width, height / source.height);
      const targetW = Math.max(1, Math.round(source.width * scale));
      const targetH = Math.max(1, Math.round(source.height * scale));
      let current: HTMLCanvasElement = document.createElement("canvas");
      current.width = source.width;
      current.height = source.height;
      const first = current.getContext("2d");
      if (!first) return null;
      first.drawImage(source, 0, 0);
      while (current.width / 2 >= targetW && current.height / 2 >= targetH) {
        const half = document.createElement("canvas");
        half.width = Math.max(1, Math.floor(current.width / 2));
        half.height = Math.max(1, Math.floor(current.height / 2));
        const hctx = half.getContext("2d");
        if (!hctx) return null;
        hctx.imageSmoothingEnabled = true;
        hctx.imageSmoothingQuality = "high";
        hctx.drawImage(current, 0, 0, half.width, half.height);
        current = half;
      }
      const out = document.createElement("canvas");
      out.width = width;
      out.height = height;
      const ctx = out.getContext("2d");
      if (!ctx) return null;
      ctx.fillStyle = "#eef2f5";
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(current, (width - targetW) / 2, (height - targetH) / 2, targetW, targetH);
      return out.toDataURL("image/jpeg", 0.86);
    } catch {
      return null;
    } finally {
      this.aspectOverride = null;
      this.renderer.setPixelRatio(savedPixelRatio);
      this.renderer.setSize(this.host.clientWidth, this.host.clientHeight);
      if (savedAspect !== null && this.camera instanceof THREE.PerspectiveCamera) {
        this.camera.aspect = savedAspect;
        this.camera.updateProjectionMatrix();
      }
      this.navCubeVisible = cubeWasVisible;
      this.camera.position.copy(savedPosition);
      this.controls.target.copy(savedTarget);
      if (savedFrustum && this.camera instanceof THREE.OrthographicCamera) {
        Object.assign(this.camera, savedFrustum);
        this.camera.updateProjectionMatrix();
      }
      this.camera.zoom = savedZoom;
      this.camera.updateProjectionMatrix();
      this.controls.update();
      this.controls.enableDamping = dampingWasEnabled;
      this.controls.addEventListener("change", this.onCameraChange);
    }
  }

  getFps(): number {
    const now = performance.now();
    this.recentFrameTimes = this.recentFrameTimes.filter((t) => now - t <= 1000);
    return this.recentFrameTimes.length;
  }

  setDisplayQuality(quality: ViewportQuality) {
    this.displayQuality = quality;
    this.renderer.setPixelRatio(viewportQualitySettings(quality, window.devicePixelRatio).pixelRatio);
    this.lastRenderTime = 0;
    for (const view of this.parts.values()) this.applyDraftGeometry(view);
  }

  /**
   * Builds, refreshes or drops a part's decimated stand-in mesh to match the
   * current display quality. `view.mesh` — the one raycasting, face-pick,
   * push/pull and hover already hit-test against — is never re-geometried,
   * only hidden; a THREE.Raycaster does not consult `.visible`, so every
   * existing hit-test keeps working against full detail without knowing
   * this exists. Only the thing actually drawn to the screen changes.
   */
  private applyDraftGeometry(view: PartView) {
    if (view.displayMesh) {
      view.group.remove(view.displayMesh);
      view.displayMesh.geometry.dispose();
      view.displayMesh = null;
    }
    if (this.displayQuality === "draft") {
      const draftFaces = buildDraftFaces(view.geom[0].faces);
      if (draftFaces) {
        // A single material, not the full mesh's array: its groups (per-face
        // highlight/hover slots) don't exist on this simplified geometry,
        // and an array material with no matching geometry groups renders
        // nothing at all rather than falling back to the first entry.
        const displayMesh = new THREE.Mesh(draftFaces, materialAt(view.mesh.material, 0));
        displayMesh.renderOrder = view.mesh.renderOrder;
        view.group.add(displayMesh);
        view.displayMesh = displayMesh;
      }
    }
    view.mesh.visible = !view.displayMesh;
    view.occluder.geometry = view.displayMesh?.geometry ?? view.geom[0].faces;
  }

  /** Global performance override: forces every part's edge lines off,
   *  regardless of each one's own "Hide lines on this object" setting — see
   *  applyMaterials(), which ORs this into that per-node flag rather than
   *  replacing it, so turning this back off restores whatever each object
   *  already had. */
  private hideAllLines = false;

  setHideAllLines(hide: boolean) {
    this.hideAllLines = hide;
    this.applyMaterials();
  }

  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private controls: OrbitControls;
  private gizmo: TransformControls;
  private resizeBox = new THREE.Box3Helper(new THREE.Box3(), 0x00a9b7);
  private plateGroup = new THREE.Group();
  private plateVisible = true;
  /** The plate is an endless grid that fades out toward the horizon instead of a bed of fixed size. */
  private plateInfinite = false;
  private infiniteGrid: ReturnType<typeof createInfiniteGrid> | null = null;
  private plateWidth = 256;
  private plateDepth = 256;
  private resizeHandles = new THREE.Group();
  private resizeHandleMeshes: THREE.Mesh[] = [];
  private resizeHoverIndex = -1;
  private resizeHoverMaterial = new THREE.MeshBasicMaterial({ color: 0xff9f1a, depthTest: false });
  /** Floating reminder shown only while a resize handle is actually being
   *  dragged — Shift/Alt are otherwise undiscoverable modifiers with no
   *  visible affordance anywhere else in the UI. The Shift/Alt keycaps
   *  light up live as each key is actually held (see updateScaleHint),
   *  not just statically listed, so it doubles as confirmation the
   *  modifier registered. */
  private scaleHintEl!: HTMLDivElement;
  private scaleHintShiftEl!: HTMLSpanElement;
  private scaleHintAltEl!: HTMLSpanElement;
  /** The align cage — always the union of every selected object, exactly
   *  like resizeBox in plain select mode (see updateResizeOverlay). Earlier
   *  attempts drew a second, separate outline per "moving" object to make
   *  the pairing legible, first amber then teal — asked back for plain: no
   *  new visual language, just the same selection cage select mode already
   *  draws, kept on screen while align is active. Depth-tested-off Box3
   *  edges over an unselected object in between read faintly rather than
   *  invisibly (see setupResizeOverlay's boxMaterial.depthTest = false) —
   *  that's the same look select mode already has with a gap between two
   *  selected objects, not a new trap. */
  private alignBox = new THREE.Box3Helper(new THREE.Box3(), 0x00a9b7);
  private alignHandles = new THREE.Group();
  private alignHandleMeshes: THREE.Mesh[] = [];
  private alignHandleGeometry: THREE.SphereGeometry | null = null;
  private alignHoverIndex = -1;
  private alignHoverMaterial = new THREE.MeshBasicMaterial({ color: 0xffe04b, depthTest: false });
  /** Faint ghosts of wherever hovering the current align dot would actually
   *  move things — shown instead of a person having to click it to find
   *  out, and cleared the instant the hover moves off. */
  private alignPreviewGroup = new THREE.Group();
  private alignPreviewMeshes: THREE.Mesh[] = [];
  private alignSubMode: AlignSubMode = "box";
  private alignFixedId: string | null = null;
  onSelectAnchor: ((id: string | null) => void) | null = null;
  private alignPointDrag: AlignPointDrag | null = null;
  private alignDragArrow = new THREE.ArrowHelper(
    new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, 0xff5b13, 0.8, 0.35,
  );
  /** One arrow on the explicitly selected planar face — push/pull. */
  private pushPullHandles = new THREE.Group();
  private pushPullHandleMeshes: THREE.Object3D[] = [];
  /** id+face-count the handle pool was last built for, so it is only rebuilt
   *  when that actually changes (every other frame just repositions them). */
  private pushPullPoolKey = "";
  private pushPullDrag: PushPullDrag | null = null;
  /** Bumped whenever a push/pull drag starts, or whenever the pill actually
   *  resolves (commit or abandon) — see applyFinalPushPullPreview(). A
   *  preview response captures this at request time and checks it again on
   *  arrival: if it moved on, something newer already decided what this
   *  part's geometry should be, and a late response must not clobber that. */
  private pushPullGeneration = 0;
  /** The live push/pull readout — a real input, not just a label, so a plain
   *  click on a face (no drag) can show it ready to type an exact distance
   *  into, the same way the resize handles' dimension inputs work. See
   *  showPushPullInput()/commitOrAbandonPushPull(). */
  private pushPullLabelEl: HTMLInputElement;
  /** What the typed-input pill would apply to, while it's open — set by
   *  showPushPullInput(), read by commitOrAbandonPushPull(), cleared once it
   *  closes (blur/Enter/Escape). Carries the pre-drag geometry snapshot too,
   *  so abandoning can revert a live preview exactly. */
  private pushPullPending: PushPullPending | null = null;
  /** A push/pull previewed from a typed distance — see TypedPushPullPreview. */
  private typedPreview: TypedPushPullPreview | null = null;
  /** The push/pull distance showing in the panel and not yet applied —
   *  typed there, typed in the pill, or dragged. Clicking another face
   *  carries it over (see carriedTypedDistance), however many faces are
   *  clicked in a row, so the number in the panel is always what the
   *  selected face previews. Only Apply, Esc, Cancel, leaving the tool or
   *  clicking empty space clear it. */
  private unappliedDistance: number | null = null;
  /** unappliedDistance as it stood when the current press began; the pill
   *  that press opens starts from it. */
  private carriedTypedDistance: number | null = null;
  /**
   * The face a TYPED edit should act on, held independently of the pill.
   *
   * pushPullPending is torn down the moment the pill loses focus — and the
   * pill loses focus as soon as the user touches any other control, which
   * includes the operation dropdown and the distance field they have to use
   * to describe the edit in the first place. Anything driven from the bar
   * therefore cannot rely on it: by the time the button is pressed, the
   * face it was going to act on is already gone. Reported as "SIZE doesn't
   * do anything". Only originalGeom/originalPivot belong to the pill's own
   * undo snapshot; everything applyPushPull() needs is here.
   */
  private armedFace: {
    id: string;
    localPoint: Vec3;
    localNormal: Vec3;
    view: PartView;
    worldPerLocal: number;
  } | null = null;
  /** Whichever face the pointer is directly over right now — Shapr3D-style
   *  hover, independent of object selection: any face of any visible part,
   *  planar or curved, not just the arrows on a pre-selected object's own
   *  faces. Painted via faceHighlight (material index 1, see applyMaterials)
   *  on the group getFaceIndex() resolves the hit triangle to. */
  private hoverFace: { view: PartView; groupIndex: number } | null = null;
  /** A face stays selected after a click, Shapr3D-style. Only this face gets
   * the push/pull arrow; hovering no longer fills the canvas with grips. */
  private selectedFace: { partId: string; groupIndex: number } | null = null;
  private selectedEdges: { partId: string; groupIndex: number; point: Vec3; line: LineSegments2 }[] = [];
  private edgePreview: EdgePreviewState | null = null;
  private hoverEdgeLine: LineSegments2 | null = null;
  private pushPullHandleHovered = false;
  private dimensionInputs: HTMLInputElement[] = [];
  /** Floating corner labels for selected triangles (Left, Right, Apex). */
  private cornerBadges: HTMLDivElement[] = [];
  /** The positioned wrapper around each dimension input — the input itself no
   *  longer carries the layout, since it now sits beside an axis badge. */
  private dimensionPills: HTMLDivElement[] = [];
  /** A click (without a drag) on a resize handle pins its relevant dimension
   *  input open for direct Tinkercad-style numeric entry. */
  private dimensionPinnedHandleIndex = -1;
  /** Whether the edge tool was active at the last tool change, so leaving it
   *  re-applies any object's hidden lines. */
  private lastEdgeToolMode = false;
  /** Three dimension shafts plus four arrowhead strokes per axis. */
  private dimensionEdges = new THREE.LineSegments(
    new THREE.BufferGeometry()
      .setAttribute("position", new THREE.BufferAttribute(new Float32Array(90), 3))
      .setAttribute("color", new THREE.BufferAttribute(new Float32Array(90), 3)),
    new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true }),
  );
  /** Editable X/Y readouts of how far the object has moved from where the
   *  current move began — TinkerCAD's offset display. */
  private moveInputs: HTMLInputElement[] = [];
  private movePills: HTMLDivElement[] = [];
  /** Independent X/Y dimension legs on the build plate. Both terminate at
   *  the moved object, so their values never drift into empty space. */
  private moveGuide = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(18), 3),
    ),
    // depthTest stays ON, unlike the selection overlays: this leader lies on
    // the build plate, so letting the object occlude the stretch that runs
    // underneath it is what makes it read as measured along the floor rather
    // than painted across the model.
    new THREE.LineBasicMaterial({ color: 0x25313b, transparent: true, opacity: 0.7 }),
  );
  /** Where the object sat when the current move started, so the readout can
   *  show a delta rather than an absolute position. Survives the drag itself
   *  so the values stay on screen and editable afterwards, the way the
   *  push/pull pill does. Cleared by anything that makes "from there" stop
   *  meaning what it said — see clearMoveReadout. */
  private moveReadout: { id: string; startPos: THREE.Vector3 } | null = null;
  private resizeDrag: ResizeDrag | null = null;
  private resizeConstrained = true;
  private tape: MeasuringTape;
  private toolMode: ToolMode = "select";
  /** The face tool can select faces for several independent operations; only
   * Push/Pull is allowed to expose or drag the normal-direction arrow. */
  private facePushPullEnabled = true;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private downAt: { x: number; y: number } | null = null;
  private frame = 0;
  private altDown = false;
  private guides = new SmartGuides();
  private collisionContacts = new THREE.Group();
  /** Separate pass so no transparent model overlay can cover the gizmo. */
  private gizmoScene = new THREE.Scene();
  private collisionContactOwnerId: string | null = null;
  /** The owner's bounds when its contact patches were last drawn, so a typed size or position change can be told from no change. */
  private collisionContactBounds: Bounds3 | null = null;
  private collisionContactCache = new Map<string, import("../snapping/snap").ActiveSnap[]>();
  private showSelectedCollisionContacts = true;
  /** Only meaningful for a coincident flat face, which can be shown as a
   *  translucent fill, an outline, or both. A curved or angled contact (e.g.
   *  a cylinder's side plunging into a box) has no flat area to fill — it's
   *  only ever a traced curve — so this setting doesn't affect those; they
   *  keep showing regardless, since hiding them would silence a real
   *  collision with no fill to show in its place. */
  private collisionHighlightStyle: CollisionHighlightStyle = "both";
  /** Edge and point contact markers: thin, so drawn over everything. */
  private collisionContactMaterial = new THREE.MeshBasicMaterial({
    color: 0xff6b35,
    transparent: true,
    opacity: 0.55,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  /**
   * A shared contact face, filled, drawn over everything like the outline.
   * An earlier depth-tested version hid itself behind two ordinary touching
   * solids entirely — that internal plane sits behind both parts' own
   * outward faces from every outside angle, by definition — which made the
   * fill effectively invisible for the common case. Depth-testing it was
   * originally meant to avoid a different glitch (an always-on-top fill for
   * the selected part's FRONT face, while really sitting at its back, slid
   * across that face as the camera turned — a thin part like an extruded
   * sketch looked as though it twisted while orbiting), but showing nothing
   * at all is worse, so this trades that risk back in.
   */
  private collisionFaceMaterial = new THREE.MeshBasicMaterial({
    color: 0xff6b35,
    transparent: true,
    opacity: 0.35,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  /**
   * The outline of a contact face, drawn over everything so the contact is
   * always visible. A line lies along the part's own edges where it meets the
   * other part, so it moves with the part as the camera turns instead of
   * covering it the way a fill does.
   */
  private collisionOutlineMaterial = new LineMaterial({
    color: 0xff6b35,
    linewidth: 3,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
  private collisionRafId: number | null = null;
  private pendingCollisionId: string | null = null;
  private pendingCollisionSnaps: import("../snapping/snap").ActiveSnap[] = [];
  private worldTrianglesCache = new Map<string, {
    pos: THREE.Vector3;
    rot: THREE.Euler;
    scale: THREE.Vector3;
    triangles: THREE.Vector3[][];
  }>();

  private parts = new Map<string, PartView>();
  private displayUnit: DisplayUnit = "mm";
  private decimalPlaces = 1;
  /**
   * A resize release folds a primitive's temporary display scale into its
   * real parameters.  The document update reaches the viewport before the
   * asynchronously rebuilt mesh does.  Keep the already-correct dragged
   * transform on screen during that short gap; otherwise the old mesh is
   * briefly drawn at unit scale and flashes back to its original size.
   */
  private pendingScaleBake = new Set<string>();
  private resultView: PartView | null = null;
  private showResult = false;
  /** Wireframe display mode: off, clean edges, full tessellated mesh, or xray. */
  private wireframe: WireframeMode = "off";
  /** Exploded assembly view displacement factor (0.0 to 1.0). */
  private explodeAmount = 0;
  /** Smart Guides. Off means a drag goes exactly where the pointer goes. */
  private snapEnabled = true;
  /** Independent 1 mm workplane grid snapping. */
  private gridSnapEnabled = false;
  /** Shape Builder: one view per region of the selection's arrangement, keyed
   *  by cell mask. Empty whenever the tool is not active. */
  private cellViews = new Map<number, {
    group: THREE.Group;
    mesh: THREE.Mesh;
    /** Every mesh line the kernel produced — facets of curved faces included. */
    wire: THREE.LineSegments;
    /** Only the real edges: box corners, circle rims. What "Outline" draws. */
    outline: THREE.LineSegments;
    /** This region's own look while kept, and while hovered. */
    body: THREE.MeshStandardMaterial;
    hover: THREE.MeshStandardMaterial;
    index: number;
    kept: boolean;
  }>();
  private cellDisplay: CellDisplay = DEFAULT_CELL_DISPLAY;
  private hoverCell: number | null = null;
  /** Every region the current gesture would act on. Clicking a region that
   *  belongs to ONE shape acts on that whole shape — see cellGroup(). */
  private hoverGroup = new Set<number>();
  /** Set while the pointer is down in the builder: every region swept over
   *  takes this state, so a drag paints regions the way Illustrator's does. */
  private cellPaint: boolean | null = null;
  /** "+" or "−" next to the pointer while the builder is running: which of
   *  the two gestures a click would perform is otherwise invisible until
   *  after you have already done it. */
  private cellCursorEl: HTMLDivElement;
  /** Last pointer position over the canvas, so the badge can follow a change
   *  of modifier key without waiting for the mouse to move. */
  private cellCursorAt: { x: number; y: number } | null = null;
  private selectedIds: string[] = [];
  /** Most recent nodes passed to setPlacements, so a part that is (re)created
   *  by setParts — which runs on its own async schedule from the kernel and
   *  has no node data of its own — can be placed correctly the moment it
   *  exists, instead of sitting at the origin until some unrelated state
   *  change happens to call setPlacements again. */
  private lastNodes: SceneNode[] = [];
  /** Hierarchical containers for assembly groups so all children transform together. */
  private assemblyGroups: Map<string, THREE.Group> = new Map();
  /** Visual bounding-box center pivots for assembly groups so gizmos sit exactly on the objects. */
  private assemblyPivots: Map<string, THREE.Object3D> = new Map();
  private assemblyDragStart: { center: THREE.Vector3; position: Vec3; rotation: Vec3 } | null = null;
  private multiGizmoPivot = new THREE.Object3D();
  /** True while the Move gizmo of ONE selected object is parked on a visible
   *  point of it (through multiGizmoPivot) because its own origin is off screen. */
  private singleProxy = false;

  /**
   * Where the Move gizmo should sit so it can be grabbed. Normally on the
   * object's own origin — but zoomed in on a big board that origin is far off
   * screen and the gizmo went with it. Then it goes INSIDE the object, in the
   * middle of the part of it that is visible: not at its edge or corner, where
   * neighbouring objects meet it and you cannot tell which one the gizmo
   * belongs to. Null when the origin is already comfortably in view (nothing
   * to change).
   */
  private visibleGizmoPoint(): THREE.Vector3 | null {
    if (this.selectedIds.length !== 1) return null;
    const id = this.selectedIds[0];
    const obj = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
    if (!obj || !obj.visible) return null;
    obj.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(obj);
    if (box.isEmpty()) return null;
    const margin = 0.8;
    const ndc = new THREE.Vector3();
    const inView = (p: THREE.Vector3) => {
      ndc.copy(p).project(this.camera);
      return Math.abs(ndc.x) < margin && Math.abs(ndc.y) < margin && ndc.z > -1 && ndc.z < 1;
    };
    const centre = box.getCenter(new THREE.Vector3());
    if (inView(obj.position) && inView(centre)) return null;

    // Interior points only (never on a face, edge or corner of the bounds), kept
    // when they are on screen. The visible part of the object is the spread of
    // those; the gizmo goes to the point nearest the middle of that spread.
    const steps = 10;
    const visible: { point: THREE.Vector3; x: number; y: number }[] = [];
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < steps; j++) {
        for (let k = 0; k < steps; k++) {
          const point = new THREE.Vector3(
            box.min.x + ((box.max.x - box.min.x) * (i + 0.5)) / steps,
            box.min.y + ((box.max.y - box.min.y) * (j + 0.5)) / steps,
            box.min.z + ((box.max.z - box.min.z) * (k + 0.5)) / steps,
          );
          if (inView(point)) visible.push({ point, x: ndc.x, y: ndc.y });
        }
      }
    }
    if (!visible.length) return null;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const v of visible) {
      minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
      minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    }
    const targetX = (minX + maxX) / 2;
    const targetY = (minY + maxY) / 2;
    let best: THREE.Vector3 | null = null;
    let bestScore = Infinity;
    for (const v of visible) {
      // Nearest the middle of the visible part on screen; among points that
      // look the same (depth in an orthographic view) prefer the object's middle.
      const score = (v.x - targetX) ** 2 + (v.y - targetY) ** 2 + 1e-9 * v.point.distanceToSquared(centre);
      if (score < bestScore) { bestScore = score; best = v.point; }
    }
    return best;
  }

  private multiGizmoDrag: {
    center: THREE.Vector3;
    startGizmoPos: THREE.Vector3;
    startGizmoQuat: THREE.Quaternion;
    items: Array<{
      id: string;
      isAssembly: boolean;
      obj: THREE.Object3D;
      startPos: THREE.Vector3;
      startRot: THREE.Quaternion;
      pivot: THREE.Vector3;
    }>;
  } | null = null;
  /** In-progress click-and-drag-the-body move, TinkerCAD style — separate
   *  from the gizmo's own arrow-drag. See onPointerDown/onPointerMove. */
  private grab: BodyGrab | null = null;
  /** In-progress rubber-band select, started by dragging from empty space —
   *  TinkerCAD's way of selecting several objects at once. */
  private marquee: Marquee | null = null;
  private marqueeEl: HTMLDivElement;
  /** CAD-style view cube, rendered into a corner of this same canvas — see
   *  renderNavCube(). Click a face, edge or corner to snap to that view; drag
   *  to orbit freely. */
  private navCube = new NavCube();
  private navCubeVisible = true;
  private navHovering = false;
  private navCursorSet = false;
  private navDrag: NavDrag | null = null;
  private navAnimFrame = 0;
  private joineryPreviewGroup = new THREE.Group();
  private cutPreviewGroup = new THREE.Group();
  private spacingGhostGroup = new THREE.Group();
  /** Keep modes: the parts whose discarded half is being previewed, and the
   *  planes that hide it on the real part / limit the ghost to it. */
  private cutDiscard: { ids: string[]; hide: THREE.Plane; ghost: THREE.Plane } | null = null;
  /** Clipped copies of the shared materials, made only for that preview. */
  private cutClipClones = new Map<THREE.Material, THREE.Material>();
  private joineryTransparentIds = new Set<string>();
  private hollowPreviewId: string | null = null;
  private hollowTransparentId: string | null = null;

  setHollowTransparency(id: string | null) {
    this.hollowTransparentId = id;
    this.applyMaterials();
  }

  setHollowPreview(id: string | null, preview: PreviewBuild | null) {
    this.hollowPreviewId = id;
    this.setEdgePreview(id, preview);
    this.applyMaterials();
  }
  private placementTransparentId: string | null = null;
  private placementKind: PrimitiveKind | null = null;

  private computeSelectionCenter(ids: string[]): THREE.Vector3 {
    const box = new THREE.Box3();
    for (const id of ids) {
      const obj = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
      if (obj) {
        obj.updateWorldMatrix(true, true);
        const objBox = new THREE.Box3().setFromObject(obj);
        if (!objBox.isEmpty()) {
          box.union(objBox);
        } else {
          box.expandByPoint(obj.position);
        }
      }
    }
    return box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
  }

  private computeAssemblyCenter(gId: string): THREE.Vector3 {
    const gObj = this.assemblyGroups.get(gId);
    if (!gObj) return new THREE.Vector3();
    gObj.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(gObj);
    return box.isEmpty() ? gObj.position.clone() : box.getCenter(new THREE.Vector3());
  }

  getObjectBounds(id: string): { min: Vec3; max: Vec3 } | null {
    const obj = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
    if (!obj) return null;
    obj.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(obj);
    if (box.isEmpty()) return null;
    return {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
    };
  }

  private findRootOwner(targetId: string): string {
    const check = (list: SceneNode[]): string | null => {
      for (const node of list) {
        if (node.id === targetId) return node.id;
        if (isGroup(node) && node.op === "assembly") {
          const found = check(node.children);
          if (found) return node.id;
        }
      }
      return null;
    };
    return check(this.lastNodes) ?? targetId;
  }

  /**
   * What an Alt-drag copy should actually duplicate. A part inside a plain
   * Group is moved together with that whole Group, so copying it must copy the
   * Group too: duplicating just the part lifted it out into a loose copy that
   * had lost the Group's position, scale and transform — a copied AMS came
   * out of the walls' selection with its lid and body in the wrong place.
   */
  private duplicateTargets(ids: string[]): string[] {
    return [...new Set(ids.map((id) => this.findRootOwner(id)))];
  }

  /**
   * The objects Align treats as ONE object each. A part inside a plain Group
   * moves with that whole Group (see the gizmo and body drag), so aligning it
   * means aligning the Group: with the parts of a Group in the selection, each
   * part used to be its own align target — measured and shifted on its own, so
   * a grouped object came apart in Align.
   */
  private alignTargets(): string[] {
    return [...new Set(this.selectedIds.map((id) => this.findRootOwner(id)))];
  }

  onSelectObject: ((id: string | null, additive: boolean) => void) | null = null;
  /** Marquee release: every id whose screen-space bounds landed fully inside
   *  the drawn rectangle, in no particular order. */
  onSelectMany: ((ids: string[], additive: boolean) => void) | null = null;
  onTransformObject:
    | ((id: string, patch: { position?: Vec3; rotation?: Vec3; scale?: Vec3 }) => void)
    | null = null;
  onAlignObjects: ((updates: { id: string; position: Vec3 }[]) => void) | null = null;
  /** The Exact Spacing panel's "stays fixed" object, when exactly two are
   *  selected. alignSelection() honours it: with a fixed object designated,
   *  a clicked align dot targets THAT object's own edge/centre rather than
   *  the pair's combined bounding box, so it is the one that actually never
   *  moves — matching what the panel's own label already promises, instead
   *  of the dot aligning both objects to a shared line that generally sits
   *  somewhere between them. */
  /** Shape Builder: every region and whether it is currently in the shape.
   *  The panel needs the whole list, not a count: a region enclosed inside
   *  another — a sphere's overlap with the box around it — has no visible
   *  surface to click, so the list is the only way to reach it. */
  onCellsChanged: ((cells: { mask: number; kept: boolean }[]) => void) | null = null;
  /** Fires as a gizmo drag begins and ends, so the whole drag can become a
   *  single undo step instead of one per frame. */
  onDragChange: ((dragging: boolean) => void) | null = null;
  onDuplicateObject:
    | ((target: string | string[]) => DuplicateResult | null)
    | null = null;
  /** Push/pull: a face on `id` was pushed or pulled by `distance` (mm, along
   *  the face's own outward normal — see PushPullOp in document/types.ts). */
  onPushPullFace:
    | ((
      id: string,
      op: { point: Vec3; normal: Vec3; distance: number },
      positionDelta: Vec3,
    ) => void)
    | null = null;
  /** Live preview during a push/pull drag — a real (throttled) kernel
   *  rebuild of just that one node with the dragged distance tentatively
   *  applied, NOT committed to the document; see requestPushPullPreview.
   *  Returns null on failure (a mid-drag distance can transiently describe
   *  something unbuildable) or if superseded by a newer request. */
  onPreviewPushPull:
    | ((id: string, op: { point: Vec3; normal: Vec3; distance: number }) => Promise<PreviewBuild | null>)
    | null = null;
  /** Live world-mm distance shown by both Push/Pull numeric controls. */
  onPushPullDistanceChange: ((distanceMm: number) => void) | null = null;
  /** Asks the kernel whether a push/pull can be built; resolves to the
   *  reason it cannot, or null when it can. Curved faces have real limits
   *  (they cannot be pushed through their own centre), so they are checked
   *  before anything is written to the document. */
  onCheckPushPull: ((id: string, op: { point: Vec3; normal: Vec3; distance: number }) => Promise<string | null>) | null = null;
  /** A checked push/pull was refused; the reason is for the user. */
  onPushPullRefused: ((reason: string) => void) | null = null;
  onSelectEdges: ((id: string | null, points: Vec3[]) => void) | null = null;
  /** The face currently selected, and the kernel-local point that anchors it,
   *  so a whole-body edit driven by a face — Hollow — knows what it applies
   *  to. `point` is the same anchor push/pull stores, and it lies ON the
   *  face, which is what a FaceFinder needs to re-find it after a rebuild. */
  onSelectFace: ((id: string | null, point: Vec3 | null, normal: Vec3 | null, size: number, edges: Vec3[]) => void) | null = null;
  onPlaceSurface: ((point: Vec3, normal: Vec3, targetId?: string) => void) | null = null;
  /** Fired instead of onPlaceSurface when a box/cylinder placement was
   *  dragged (footprint, then height) rather than clicked at default size. */
  onPlaceSurfaceSized:
    | ((point: Vec3, normal: Vec3, targetId: string | undefined, sizeOverride: Record<string, number>) => void)
    | null = null;

  constructor(host: HTMLElement) {
    this.host = host;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(viewportQualitySettings(this.displayQuality, window.devicePixelRatio).pixelRatio);
    this.renderer.setSize(host.clientWidth, host.clientHeight);
    host.appendChild(this.renderer.domElement);

    // The marquee rectangle is inherently a 2D screen-space overlay, so it is
    // plain DOM/CSS rather than a projected 3D object — simpler and pixel-exact.
    this.marqueeEl = document.createElement("div");
    this.marqueeEl.style.cssText =
      "position:absolute;display:none;pointer-events:none;" +
      "border:1px solid #ffa53d;background:rgba(255,165,61,0.15);";
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    host.appendChild(this.marqueeEl);

    // The live push/pull readout ("12.5 mm") — plain DOM/CSS, same reasoning
    // as the marquee rectangle: a 2D overlay is simpler and pixel-exact here.
    // A real number input, styled like the resize handles' own dimension
    // pills (same white/teal look), not just a label: a plain click on a
    // face with no drag opens it ready to type an exact distance into,
    // same as typing an exact width/height there already works.
    this.cellCursorEl = document.createElement("div");
    this.cellCursorEl.className = "cell-cursor";
    this.cellCursorEl.setAttribute("aria-hidden", "true");
    host.appendChild(this.cellCursorEl);

    this.pushPullLabelEl = document.createElement("input");
    this.pushPullLabelEl.type = "text";
    this.pushPullLabelEl.inputMode = "decimal";
    this.pushPullLabelEl.className = "push-pull-measure";
    this.pushPullLabelEl.step = "0.5";
    this.pushPullLabelEl.title = "Push/pull distance in millimetres";
    this.pushPullLabelEl.setAttribute("aria-label", "Push/pull distance in millimetres");
    this.pushPullLabelEl.style.display = "none";
    this.pushPullLabelEl.addEventListener("input", () => {
      this.pushPullLabelEl.style.width = `${Math.max(4.2, this.pushPullLabelEl.value.length + 1.6)}ch`;
      const displayed = evaluateMathExpression(this.pushPullLabelEl.value);
      if (displayed !== null && Number.isFinite(displayed)) {
        const mm = toMillimetres(displayed, this.displayUnit);
        this.reportPushPullDistance(mm);
        this.previewPendingTyped(mm);
      }
    });
    this.pushPullLabelEl.addEventListener("focus", () => {
      this.onDragChange?.(true);
      this.pushPullLabelEl.select();
    });
    // Moving to the settings panel must never silently apply a preview.
    // The panel retains the distance and Apply can explicitly use it.
    this.pushPullLabelEl.addEventListener("blur", () => {
      const open = !!this.pushPullPending;
      this.commitOrAbandonPushPull(false, true);
      // Still the same face and the same number: the panel previews it now.
      if (open && this.unappliedDistance !== null) void this.previewTypedPushPull(this.unappliedDistance);
    });
    this.pushPullLabelEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        this.commitOrAbandonPushPull(true);
        this.pushPullLabelEl.blur();
      } else if (event.key === "Escape") {
        // Explicit abandon (reverts any live preview) before blur — blur's
        // own commitOrAbandonPushPull(true) call then finds pending already
        // cleared and no-ops, so this never double-applies or double-reverts.
        this.commitOrAbandonPushPull(false);
        this.pushPullLabelEl.blur();
      }
    });
    host.appendChild(this.pushPullLabelEl);

    this.setupResizeOverlay();
    this.setupAlignOverlay();
    this.setupScaleHint();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xedf1f4);
    // After the scene exists — this one adds itself to it, unlike the purely
    // DOM-side overlays set up above.
    this.setupMoveReadout();
    this.scene.add(this.joineryPreviewGroup);
    this.scene.add(this.cutPreviewGroup);
    this.scene.add(this.spacingGhostGroup);

    const savedCam = loadCameraState(this.cameraProjectId);
    const mode = savedCam?.mode ?? "perspective";
    const pos = savedCam?.position ?? [150, -150, 115];
    const tgt = savedCam?.target ?? [0, 0, 0];
    const posVec = new THREE.Vector3(...pos);
    const tgtVec = new THREE.Vector3(...tgt);
    const distance = posVec.distanceTo(tgtVec);

    if (mode === "orthographic") {
      const halfH = savedCam?.orthoHeight
        ? savedCam.orthoHeight / 2
        : Math.tan(THREE.MathUtils.degToRad(45 / 2)) * distance;
      const halfW = halfH * this.aspect();
      const cam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 50000);
      cam.up.set(0, 0, 1);
      const dir = posVec.clone().sub(tgtVec).normalize();
      if (dir.lengthSq() < 0.001) dir.set(1, -1, 0.8).normalize();
      cam.position.copy(tgtVec).addScaledVector(dir, Math.max(3000, distance));
      cam.lookAt(tgtVec);
      if (savedCam?.zoom) cam.zoom = savedCam.zoom;
      cam.updateProjectionMatrix();
      this.camera = cam;
    } else {
      const cam = this.makePerspective();
      cam.position.copy(posVec);
      cam.lookAt(tgtVec);
      if (savedCam?.zoom) cam.zoom = savedCam.zoom;
      cam.updateProjectionMatrix();
      this.camera = cam;
    }

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.applyControlBindings();
    this.controls.target.copy(tgtVec);
    this.controls.update();
    this.controls.addEventListener("change", this.onCameraChange);
    window.addEventListener("beforeunload", this.onBeforeUnload);

    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    // Translation snapping follows the user's grid preference. It starts
    // free and is configured by setGridSnapEnabled after Scene creation.
    this.gizmo.setTranslationSnap(null);
    this.gizmo.setRotationSnap(15 * DEG);
    this.gizmo.showE = false;
    this.removeNegativeMoveArrowheads();
    this.gizmo.addEventListener("dragging-changed", this.onDraggingChanged);
    this.gizmo.addEventListener("objectChange", this.onGizmoChange);
    this.gizmoScene.add(this.gizmo.getHelper());
    this.multiGizmoPivot.name = "MultiGizmoPivot";
    this.scene.add(this.multiGizmoPivot);
    this.scene.add(this.guides.group);
    // A Group's renderOrder sorts all its children ahead of their own, so
    // this stays 0: the depth-tested fill must draw before a see-through
    // part (1). Lines and markers ignore depth and need no late slot.
    this.collisionContacts.renderOrder = 0;
    this.scene.add(this.collisionContacts);
    this.scene.add(
      this.resizeBox,
      this.resizeHandles,
      this.alignBox,
      this.alignHandles,
      this.alignPreviewGroup,
      this.alignDragArrow,
    );
    this.scene.add(this.pushPullHandles);

    this.tape = new MeasuringTape(host, this.scene, () => this.camera, () => this.showResult ? [] : [...this.parts.entries()].map(([id, view]) => ({ id, mesh: view.mesh, wire: view.wire, group: view.group, faces: view.faces })), () => ({ unit: this.displayUnit, decimals: this.decimalPlaces }));
    this.addLights();
    this.scene.add(this.plateGroup);
    this.rebuildPlate();

    this.installPalmRejection();
    this.renderer.domElement.addEventListener("pointerdown", this.onPointerDown);
    this.renderer.domElement.addEventListener("pointermove", this.onPointerMove);
    // Registered right after onPointerMove so it fires after it.
    this.renderer.domElement.addEventListener("pointermove", () => this.syncNavCursor());
    this.renderer.domElement.addEventListener("pointerup", this.onPointerUp);
    this.renderer.domElement.addEventListener("pointercancel", this.onPointerCancel);
    this.renderer.domElement.addEventListener("pointerleave", () => {
      this.updateNavHover(null);
      if (this.placementPreview) this.placementPreview.visible = false;
      this.setPlacementTarget(null);
    });
    // Right-click drives the camera (orbit), never the browser's menu.
    this.renderer.domElement.addEventListener("contextmenu", this.onContextMenu);
    this.renderer.domElement.addEventListener("dblclick", this.onEdgeDoubleClick);
    this.renderer.domElement.addEventListener("pointerdown", this.onRightDown, true);
    this.renderer.domElement.addEventListener("pointermove", this.onOrbitMove, true);
    // Capture phase on an ANCESTOR of the canvas — this is what lets it run
    // before TransformControls' own pointerdown listener (registered on the
    // canvas itself, and with no button check of its own) regardless of
    // which of the two was constructed first. See onGlobalPointerDown.
    this.host.addEventListener("pointerdown", this.onGlobalPointerDown, { capture: true });
    this.host.addEventListener("pointerup", this.onGlobalPointerUp, { capture: true });
    window.addEventListener("pointerup", this.onWindowPointerUp);
    window.addEventListener("pointercancel", this.onPointerCancel);
    window.addEventListener("blur", this.onWindowBlur);
    window.addEventListener("keydown", this.onModifierChange);
    window.addEventListener("keyup", this.onModifierChange);
    window.addEventListener("keydown", this.onSpaceKey);
    window.addEventListener("keyup", this.onSpaceKey);

    this.animate();
  }

  public setPlateVisible(visible: boolean) {
    this.plateVisible = visible;
    this.plateGroup.visible = visible;
  }

  public setPlateSize(width: number, depth: number) {
    const w = Math.max(10, Math.round(width));
    const d = Math.max(10, Math.round(depth));
    if (this.plateWidth === w && this.plateDepth === d) return;
    this.plateWidth = w;
    this.plateDepth = d;
    this.rebuildPlate();
  }

  public setPlateInfinite(infinite: boolean) {
    if (this.plateInfinite === infinite) return;
    this.plateInfinite = infinite;
    this.rebuildPlate();
  }

  public getPlateVisible(): boolean {
    return this.plateVisible;
  }

  public getPlateSize(): { width: number; depth: number } {
    return { width: this.plateWidth, depth: this.plateDepth };
  }

  private makePerspective(): THREE.PerspectiveCamera {
    const cam = new THREE.PerspectiveCamera(45, this.aspect(), 0.1, 50000);
    cam.up.set(0, 0, 1);
    return cam;
  }

  /** Set while a thumbnail is drawn, so "fit to view" frames the picture's own shape, not the editor window's. */
  private aspectOverride: number | null = null;

  private aspect(): number {
    if (this.aspectOverride) return this.aspectOverride;
    return this.host.clientWidth / Math.max(1, this.host.clientHeight);
  }

  private addLights() {
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(50, -80, 100);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.8);
    fill.position.set(-70, 40, -30);
    this.scene.add(fill);
  }

  private rebuildPlate() {
    while (this.plateGroup.children.length > 0) {
      const child = this.plateGroup.children[0];
      this.plateGroup.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments || child instanceof THREE.Line) {
        child.geometry?.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material?.dispose();
        }
      }
    }

    const w = this.plateWidth;
    const d = this.plateDepth;

    this.infiniteGrid = null;
    if (this.plateInfinite) {
      this.infiniteGrid = createInfiniteGrid();
      this.plateGroup.add(this.infiniteGrid);
    } else if (w === d) {
      const divisions = Math.max(2, Math.round(w / 8));
      const grid = new THREE.GridHelper(w, divisions, 0xd8e0e5, 0xd8e0e5);
      grid.rotation.x = Math.PI / 2;
      this.plateGroup.add(grid);
    } else {
      const base = Math.max(w, d);
      const divisions = Math.max(2, Math.round(base / 8));
      const grid = new THREE.GridHelper(base, divisions, 0xd8e0e5, 0xd8e0e5);
      grid.rotation.x = Math.PI / 2;
      grid.scale.set(w / base, 1, d / base);
      this.plateGroup.add(grid);
    }

    const axes = new THREE.AxesHelper(25);
    this.plateGroup.add(axes);

    this.plateGroup.visible = this.plateVisible;
  }

  private setupResizeOverlay() {
    this.resizeBox.visible = false;
    const boxMaterial = Array.isArray(this.resizeBox.material)
      ? this.resizeBox.material[0]
      : this.resizeBox.material;
    boxMaterial.depthTest = false;
    this.resizeBox.renderOrder = 20;

    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const cornerMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false });
    const axisMaterial = new THREE.MeshBasicMaterial({ color: 0x00a9b7, depthTest: false });
    for (let i = 0; i < 14; i++) {
      const handle = new THREE.Mesh(geometry, i < 8 ? cornerMaterial : axisMaterial);
      handle.userData.baseMaterial = handle.material;
      handle.renderOrder = 21;
      this.resizeHandles.add(handle);
      this.resizeHandleMeshes.push(handle);
    }
    this.resizeHandles.visible = false;

    const labels = ["Width", "Depth", "Height"] as const;
    for (let axis = 0; axis < labels.length; axis++) {
      const name = labels[axis];
      const { pill, input } = this.makeMeasurePill(name[0], AXIS_COLOR[axis], `${name} in millimetres`);
      pill.classList.add("dimension-pill");
      input.min = "0.01";
      input.step = "0.1";
      this.dimensionPills.push(pill);
      input.addEventListener("focus", () => this.onDragChange?.(true));
      input.addEventListener("blur", (event) => {
        this.applyTypedDimension(input);
        this.onDragChange?.(false);
        if (!this.dimensionInputs.includes(event.relatedTarget as HTMLInputElement)) {
          this.dimensionPinnedHandleIndex = -1;
          this.updateDimensionVisibility(this.resizeHoverIndex);
        }
      });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          input.blur();
        } else if (event.key === "Escape") {
          this.updateResizeOverlay();
          input.blur();
        }
      });
      this.host.appendChild(pill);
      this.dimensionInputs.push(input);
    }

    for (let i = 0; i < 3; i++) {
      const badge = document.createElement("div");
      badge.className = "triangle-corner-badge";
      badge.style.display = "none";
      this.host.appendChild(badge);
      this.cornerBadges.push(badge);
    }
  }

  /**
   * One floating measurement readout: a colour-coded axis badge next to an
   * editable value. The badge and border carry the axis's own colour, the same
   * one its edge is drawn in, which is what lets three numbers float over a
   * model without any of them being ambiguous about what they measure.
   */
  private makeMeasurePill(badge: string, color: string, title: string) {
    const pill = document.createElement("div");
    pill.className = "measure-pill";
    pill.style.setProperty("--axis", color);

    const axisLabel = document.createElement("span");
    axisLabel.className = "measure-axis";
    axisLabel.textContent = badge;
    pill.appendChild(axisLabel);

    const input = document.createElement("input");
    input.type = "text";
    input.inputMode = "decimal";
    input.title = title;
    input.setAttribute("aria-label", title);
    input.addEventListener("input", () => {
      input.style.width = `${Math.max(3.2, input.value.length + 0.6)}ch`;
    });
    input.addEventListener("focus", () => {
      input.select();
    });
    pill.appendChild(input);
    return { pill, input };
  }

  /** The offset readout: one editable field per ground axis, plus the leader
   *  drawn between where the move started and where the object is now. */
  private setupMoveReadout() {
    this.moveGuide.visible = false;
    this.moveGuide.renderOrder = 21;
    this.moveGuide.frustumCulled = false;
    this.scene.add(this.moveGuide);
    this.dimensionEdges.visible = false;
    this.dimensionEdges.renderOrder = 22;
    this.dimensionEdges.frustumCulled = false;
    this.scene.add(this.dimensionEdges);

    for (let axis = 0; axis < 3; axis++) {
      const name = axis === 0 ? "X" : axis === 1 ? "Y" : "Z";
      // Same axis colour as the matching size readout, so the axis is never in
      // question — the dashed border (is-offset) is what says this one is a
      // distance travelled rather than a dimension.
      const { pill, input } = this.makeMeasurePill(
        `→${name}`,
        AXIS_COLOR[axis],
        `Moved along ${name} in millimetres`,
      );
      pill.classList.add("is-offset");
      this.movePills.push(pill);
      input.step = "0.5";
      input.addEventListener("focus", () => this.onDragChange?.(true));
      input.addEventListener("blur", () => {
        this.applyTypedMove(input);
        this.onDragChange?.(false);
      });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") input.blur();
        else if (event.key === "Escape") {
          // Put back what it was showing, then let it close without applying.
          this.updateMoveReadout();
          input.blur();
        }
      });
      this.host.appendChild(pill);
      this.moveInputs.push(input);
    }
  }

  /** Starts (or restarts) the offset readout for a move of `id`. */
  private beginMoveReadout(id: string, startPos: THREE.Vector3) {
    this.moveReadout = { id, startPos: startPos.clone() };
  }

  private clearMoveReadout() {
    if (!this.moveReadout) return;
    this.moveReadout = null;
    this.moveGuide.visible = false;
    for (const pill of this.movePills) pill.style.display = "none";
  }

  /**
   * Positions the offset readout. Runs every frame alongside the other
   * overlays, so it follows the object and the camera without needing anything
   * to remember to refresh it.
   */
  private updateMoveReadout() {
    const readout = this.moveReadout;
    const view = readout ? this.parts.get(readout.id) : undefined;
    const obj = readout ? (this.assemblyGroups.get(readout.id) ?? view?.group) : undefined;
    const visible =
      !!readout && !!obj && (this.toolMode === "select" || this.toolMode === "move") && !this.showResult &&
      obj.visible && this.selectedIds.includes(readout.id);
    this.moveGuide.visible = !!visible;
    if (!visible || !readout || !obj) {
      for (const pill of this.movePills) pill.style.display = "none";
      return;
    }

    obj.updateWorldMatrix(true, true);
    const now = obj.position;
    const dx = now.x - readout.startPos.x;
    const dy = now.y - readout.startPos.y;
    const dz = now.z - readout.startPos.z;

    // Draw on the build plate under the object rather than through it, so the
    // leader reads as a measurement on the ground the way TinkerCAD's does.
    // Lifted a hair off the object's base so it cannot z-fight the grid when
    // the object is sitting flat on the plate.
    const z = new THREE.Box3().setFromObject(obj).min.z + 0.02;
    const to = new THREE.Vector3(now.x, now.y, z);
    const xFrom = new THREE.Vector3(readout.startPos.x, now.y, z);
    const yFrom = new THREE.Vector3(now.x, readout.startPos.y, z);
    const zFrom = new THREE.Vector3(now.x, now.y, z - dz);
    const zTo = new THREE.Vector3(now.x, now.y, z);
    const position = this.moveGuide.geometry.getAttribute("position") as THREE.BufferAttribute;
    position.setXYZ(0, xFrom.x, xFrom.y, xFrom.z);
    position.setXYZ(1, to.x, to.y, to.z);
    position.setXYZ(2, yFrom.x, yFrom.y, yFrom.z);
    position.setXYZ(3, to.x, to.y, to.z);
    position.setXYZ(4, zFrom.x, zFrom.y, zFrom.z);
    position.setXYZ(5, zTo.x, zTo.y, zTo.z);
    position.needsUpdate = true;
    this.moveGuide.geometry.computeBoundingSphere();

    const rect = this.renderer.domElement.getBoundingClientRect();
    const legs = [
      { value: dx, from: xFrom, to },
      { value: dy, from: yFrom, to },
      { value: dz, from: zFrom, to: zTo },
    ];
    const toScreen = (point: THREE.Vector3) => {
      const projected = point.clone().project(this.camera);
      return new THREE.Vector2(
        ((projected.x + 1) / 2) * rect.width,
        ((1 - projected.y) / 2) * rect.height,
      );
    };
    const legScreens = legs.map((leg) => ({ from: toScreen(leg.from), to: toScreen(leg.to) }));
    const labelPositions = legScreens.map(({ from, to: end }) => {
      const towardStart = from.clone().sub(end);
      const distance = Math.min(towardStart.length() / 2, 68);
      return towardStart.lengthSq() > 1e-6
        ? end.clone().addScaledVector(towardStart.normalize(), distance)
        : end.clone();
    });
    // Short moves still converge at the common object endpoint. Put the two
    // values into opposite narrow lanes instead of sending either one far
    // down its measurement line.
    if (Math.abs(dx) >= 0.005 && Math.abs(dy) >= 0.005 && labelPositions[0].distanceTo(labelPositions[1]) < 96) {
      const xDir = legScreens[0].to.clone().sub(legScreens[0].from).normalize();
      const yDir = legScreens[1].to.clone().sub(legScreens[1].from).normalize();
      labelPositions[0].add(new THREE.Vector2(-xDir.y, xDir.x).multiplyScalar(26));
      labelPositions[1].add(new THREE.Vector2(yDir.y, -yDir.x).multiplyScalar(26));
      if (labelPositions[0].distanceTo(labelPositions[1]) < 72) {
        labelPositions[1].addScaledVector(yDir.clone().negate(), 40);
      }
    }
    if (Math.abs(dz) >= 0.005 && (Math.abs(dx) >= 0.005 || Math.abs(dy) >= 0.005)) {
      if (labelPositions[2].distanceTo(labelPositions[0]) < 48 || labelPositions[2].distanceTo(labelPositions[1]) < 48) {
        labelPositions[2].x += 32;
      }
    }
    for (let i = 0; i < this.moveInputs.length; i++) {
      const input = this.moveInputs[i];
      const pill = this.movePills[i];
      const leg = legs[i];
      // A leg of zero length has no arrow to label and nowhere sensible to sit.
      if (!leg || Math.abs(leg.value) < 0.005) {
        pill.style.display = "none";
        continue;
      }
      const projectedFrom = leg.from.clone().project(this.camera);
      const projectedTo = leg.to.clone().project(this.camera);
      const fromScreen = new THREE.Vector2(
        ((projectedFrom.x + 1) / 2) * rect.width,
        ((1 - projectedFrom.y) / 2) * rect.height,
      );
      const toScreen = new THREE.Vector2(
        ((projectedTo.x + 1) / 2) * rect.width,
        ((1 - projectedTo.y) / 2) * rect.height,
      );
      let angle = Math.atan2(toScreen.y - fromScreen.y, toScreen.x - fromScreen.x) / DEG;
      if (angle > 90) angle -= 180;
      else if (angle < -90) angle += 180;
      pill.style.display = "flex";
      if (document.activeElement !== input) {
        input.value = formatLength(leg.value, this.displayUnit, this.decimalPlaces);
        input.style.width = `${Math.max(3.2, input.value.length + 0.6)}ch`;
      }
      pill.style.left = `${labelPositions[i].x}px`;
      pill.style.top = `${labelPositions[i].y}px`;
      pill.style.transform = `translate(-50%, -50%) rotate(${angle}deg)`;
    }
  }

  /** Moves the object so its offset along one axis equals the typed value,
   *  leaving the other axis (and its height) exactly where they are. */
  private applyTypedMove(input: HTMLInputElement) {
    const readout = this.moveReadout;
    const isAssembly = readout ? this.assemblyGroups.has(readout.id) : false;
    const asmGroup = readout ? this.assemblyGroups.get(readout.id) : undefined;
    const view = readout ? this.parts.get(readout.id) : undefined;
    const obj = asmGroup ?? view?.group;
    const parsed = evaluateMathExpression(input.value);
    const typed = parsed !== null ? toMillimetres(parsed, this.displayUnit) : NaN;
    if (!readout || !obj || !Number.isFinite(typed)) {
      this.updateMoveReadout();
      return;
    }
    const axis = this.moveInputs.indexOf(input);
    const target = obj.position.clone();
    if (axis === 0) target.x = readout.startPos.x + typed;
    else if (axis === 1) target.y = readout.startPos.y + typed;
    else target.z = readout.startPos.z + typed;
    if (target.equals(obj.position)) return;

    const deltaX = target.x - obj.position.x;
    const deltaY = target.y - obj.position.y;
    const deltaZ = target.z - obj.position.z;

    if (this.selectedIds.length > 1 && this.selectedIds.includes(readout.id)) {
      const effectiveIds = this.selectedIds.filter((id) => {
        const root = this.findRootOwner(id);
        return id === root || !this.selectedIds.includes(root);
      });
      for (const id of effectiveIds) {
        const isAsm = this.assemblyGroups.has(id);
        const itemObj = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
        const itemView = this.parts.get(id);
        if (!itemObj) continue;
        itemObj.position.x += deltaX;
        itemObj.position.y += deltaY;
        itemObj.position.z += deltaZ;
        itemObj.updateWorldMatrix(true, true);
        if (isAsm) {
          this.onTransformObject?.(id, {
            position: [itemObj.position.x, itemObj.position.y, itemObj.position.z],
          });
        } else {
          const rotPivot = itemView ? itemView.pivot.clone().applyEuler(itemObj.rotation) : new THREE.Vector3();
          this.onTransformObject?.(id, {
            position: [
              itemObj.position.x - rotPivot.x,
              itemObj.position.y - rotPivot.y,
              itemObj.position.z - rotPivot.z,
            ],
          });
        }
      }
      const center = this.computeSelectionCenter(this.selectedIds);
      this.multiGizmoPivot.position.copy(center);
      this.multiGizmoPivot.updateMatrixWorld(true);
    } else {
      obj.position.copy(target);
      obj.updateWorldMatrix(true, true);
      if (isAssembly) {
        this.onTransformObject?.(readout.id, {
          position: [target.x, target.y, target.z],
        });
      } else {
        const rotatedPivot = view ? view.pivot.clone().applyEuler(obj.rotation) : new THREE.Vector3();
        this.onTransformObject?.(readout.id, {
          position: [
            target.x - rotatedPivot.x,
            target.y - rotatedPivot.y,
            target.z - rotatedPivot.z,
          ],
        });
      }
    }
    this.attachGizmo();
    this.updateResizeOverlay();
    this.updateMoveReadout();
  }

  private setupAlignOverlay() {
    this.alignBox.visible = false;
    const boxMaterial = Array.isArray(this.alignBox.material)
      ? this.alignBox.material[0]
      : this.alignBox.material;
    boxMaterial.depthTest = false;
    boxMaterial.transparent = true;
    boxMaterial.opacity = 0.8;
    this.alignBox.renderOrder = 24;

    const geometry = new THREE.SphereGeometry(1, 20, 14);
    this.alignHandleGeometry = geometry;
    // Two sets of eight corner nodes. The first eight belong to the first
    // selected object and the second eight to the other object.
    for (let objectIndex = 0; objectIndex < 2; objectIndex++) {
      for (let corner = 0; corner < 8; corner++) {
        const handle = new THREE.Mesh(
          geometry,
          new THREE.MeshBasicMaterial({
            color: objectIndex === 0 ? 0xff8a4c : 0x7c68ee,
            depthTest: false,
          }),
        );
        handle.userData.alignObjectIndex = objectIndex;
        handle.userData.alignCorner = corner;
        handle.userData.baseMaterial = handle.material;
        handle.renderOrder = 25;
        this.alignHandles.add(handle);
        this.alignHandleMeshes.push(handle);
      }
    }
    this.alignHandles.visible = false;
    this.alignDragArrow.visible = false;
    (this.alignDragArrow.line.material as THREE.Material).depthTest = false;
    (this.alignDragArrow.cone.material as THREE.Material).depthTest = false;
    this.alignDragArrow.line.renderOrder = 26;
    this.alignDragArrow.cone.renderOrder = 26;
  }

  private ensureAlignHandleCount(count: number) {
    const geometry = this.alignHandleGeometry;
    if (!geometry) return;
    while (this.alignHandleMeshes.length < count) {
      const handle = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({ color: 0xffa066, depthTest: false }),
      );
      handle.userData.baseMaterial = handle.material;
      handle.renderOrder = 25;
      this.alignHandles.add(handle);
      this.alignHandleMeshes.push(handle);
    }
  }

  /** Real solid vertices from the CAD edge network. Long straight edges and
   * sampled curves contain many intermediate render points, so retain graph
   * junctions and genuine direction changes rather than rejecting the whole
   * object once it happens to contain more than a fixed number of points. */
  private alignFeaturePoints(obj: THREE.Object3D, view?: PartView): THREE.Vector3[] {
    if (view) {
      view.group.updateWorldMatrix(true, true);
      const position = view.geom[0]?.lines?.getAttribute("position");
      const vertices = new Map<string, { point: THREE.Vector3; count: number; neighbours: Set<string> }>();
      const topologyEndpoints = new Set<string>();
      const keyFor = (point: THREE.Vector3) =>
        [point.x, point.y, point.z].map((value) => Math.round(value * 100) / 100).join("|");
      if (position) {
        for (let index = 0; index + 1 < position.count; index += 2) {
          const points = [index, index + 1].map((offset) =>
            new THREE.Vector3().fromBufferAttribute(position, offset).applyMatrix4(view.group.matrixWorld));
          const keys = points.map(keyFor);
          for (let endpoint = 0; endpoint < 2; endpoint++) {
            const key = keys[endpoint];
            const existing = vertices.get(key);
            if (existing) existing.count++;
            else vertices.set(key, { point: points[endpoint], count: 1, neighbours: new Set() });
            if (keys[0] !== keys[1]) vertices.get(key)!.neighbours.add(keys[1 - endpoint]);
          }
        }
        // Buffer groups mirror Replicad's topological CAD edges. Their first
        // and last rendered vertices are stable feature points even when the
        // edge between them is sampled into dozens of curve segments.
        for (const group of view.geom[0]?.lines?.groups ?? []) {
          if (group.count < 1) continue;
          const firstIndex = group.start;
          const lastIndex = Math.min(position.count - 1, group.start + group.count - 1);
          topologyEndpoints.add(keyFor(
            new THREE.Vector3().fromBufferAttribute(position, firstIndex).applyMatrix4(view.group.matrixWorld),
          ));
          topologyEndpoints.add(keyFor(
            new THREE.Vector3().fromBufferAttribute(position, lastIndex).applyMatrix4(view.group.matrixWorld),
          ));
        }
      }
      const graphVertices = [...vertices.values()];
      // Junctions (three or more edges meeting, like a box corner) first, so
      // they are the ones kept when crowded points are thinned out below.
      const primaryPoints = [...vertices.entries()]
        .filter(([key, entry]) => topologyEndpoints.has(key) || entry.count >= 3 || entry.neighbours.size !== 2)
        .sort(([, a], [, b]) => b.neighbours.size - a.neighbours.size)
        .map(([, entry]) => entry.point);
      const featurePoints = graphVertices
        .filter((entry) => {
          if (entry.count >= 3 || entry.neighbours.size !== 2) return true;
          const [firstKey, secondKey] = [...entry.neighbours];
          const first = vertices.get(firstKey)?.point;
          const second = vertices.get(secondKey)?.point;
          if (!first || !second) return true;
          const a = first.clone().sub(entry.point).normalize();
          const b = second.clone().sub(entry.point).normalize();
          // A straight/smooth sample approaches 180 degrees. Keep a point only
          // when the edge changes direction by more than six degrees.
          return a.angleTo(b) < Math.PI - THREE.MathUtils.degToRad(6);
        })
        .map((entry) => entry.point);
      if (featurePoints.length >= 4 && featurePoints.length <= MAX_ALIGN_POINTS) return featurePoints;
      // Detailed booleans can contain hundreds of curve samples. In that case
      // keep their true edge endpoints/junctions rather than throwing every
      // feature away and reverting to an eight-corner bounding box.
      if (primaryPoints.length >= 4 && primaryPoints.length <= MAX_ALIGN_POINTS) return primaryPoints;
      // Still too many (an Organizer Bin with a few dividers and finger
      // cut-outs passed the old limit and lost every node but the box
      // corners): thin them out evenly instead of dropping them all.
      const source = primaryPoints.length >= 4 ? primaryPoints : featurePoints;
      if (source.length >= 4) return thinPoints(source, MAX_ALIGN_POINTS);
    }
    obj.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(obj);
    const fallback: THREE.Vector3[] = [];
    for (let corner = 0; corner < 8; corner++) {
      fallback.push(new THREE.Vector3(
        corner & 1 ? box.max.x : box.min.x,
        corner & 2 ? box.max.y : box.min.y,
        corner & 4 ? box.max.z : box.min.z,
      ));
    }
    fallback.push(box.getCenter(new THREE.Vector3()));
    return fallback;
  }

  private setupScaleHint() {
    const el = document.createElement("div");
    el.className = "scale-hint";
    const shift = document.createElement("kbd");
    shift.textContent = "Shift";
    const alt = document.createElement("kbd");
    alt.textContent = "Alt";
    el.append(
      "Hold ",
      shift,
      " for uniform scale. ",
      alt,
      " to scale from centre",
    );
    el.style.display = "none";
    this.host.appendChild(el);
    this.scaleHintEl = el;
    this.scaleHintShiftEl = shift;
    this.scaleHintAltEl = alt;
  }

  /** Live-highlights whichever of Shift/Alt is actually held right now, so
   *  the hint doubles as confirmation a modifier registered rather than
   *  just a static legend. */
  private updateScaleHint(e: PointerEvent) {
    this.scaleHintShiftEl.classList.toggle("active", e.shiftKey);
    this.scaleHintAltEl.classList.toggle("active", e.altKey);
  }

  setResizeConstrained(value: boolean) {
    this.resizeConstrained = value;
  }

  setAlignFixedId(id: string | null) {
    if (this.alignFixedId === id) return;
    this.alignFixedId = id;
    this.updateAlignOverlay();
  }

  setAlignSubMode(mode: AlignSubMode) {
    if (this.alignSubMode === mode) return;
    this.alignSubMode = mode;
    this.clearAlignPreview();
    if (this.alignPointDrag) {
      this.alignPointDrag = null;
      this.alignDragArrow.visible = false;
      this.controls.enabled = true;
      this.gizmo.enabled = true;
      this.onDragChange?.(false);
    }
    this.updateAlignOverlay();
  }

  /** Shares the part's own face geometry — never its own copy, so it stays in
   *  step when setParts() swaps the geometry out from under a rebuilt part.
   *  Drawn first (renderOrder -1) so the depth it lays down is already there
   *  when the lines are tested against it. */
  private makeOccluder(faces: ThreeGeometry["faces"]): THREE.Mesh {
    const occluder = new THREE.Mesh(faces, MATERIALS.wireOccluder);
    occluder.renderOrder = -1;
    occluder.visible = this.wireframe === "edges" || this.wireframe === "mesh";
    return occluder;
  }

  private makeView(mesh: KernelMesh, isHole: boolean, faces?: FaceInfo[], id?: string): PartView {
    const geom = syncKernelGeometry(mesh);
    const pivot = this.centreGeometry(geom);
    const group = new THREE.Group();
    const node = id ? findNode(this.lastNodes, id) : undefined;
    const color = resolveNodeColor(node);
    const transparent = resolveNodeTransparent(node);
    const isSelected = id ? this.selectedIds.includes(id) : false;
    const remembered = { lastColor: color, lastTransparent: transparent };

    const m = new THREE.Mesh(geom[0].faces, [
      isHole ? (isSelected ? MATERIALS.holeSelected : MATERIALS.hole) : this.getSolidMaterial(color, isSelected, transparent),
      MATERIALS.faceHighlight,
      MATERIALS.faceHover,
    ]);
    const wire = new THREE.LineSegments(
      geom[0].lines,
      isSelected ? MATERIALS.wireSelected : MATERIALS.wire,
    );
    const occluder = this.makeOccluder(geom[0].faces);
    group.add(m, wire, occluder);
    this.scene.add(group);
    drawHeavyPartsInOneCall(m, wire);
    const view: PartView = { group, mesh: m, wire, occluder, geom, pivot, isHole, faces, displayMesh: null, ...remembered };
    this.applyDraftGeometry(view);
    return view;
  }

  /** Alt-drag needs a real Object3D to drag the instant the gesture starts —
   *  long before a document-side duplicate could round-trip through the
   *  kernel and arrive via setParts(). Cloning the source view's geometry
   *  stands in perfectly until then. The geometry buffers are deep-cloned
   *  (not shared) since setParts() later mutates a part's own geom in place
   *  as its shape changes — sharing them would let an edit to either node
   *  corrupt the other's mesh. Materials ARE shared: they are static
   *  singletons already (see MATERIALS), swapped by applyMaterials(), never
   *  owned by one part. setParts() will happily adopt this entry — reusing
   *  the id — once the duplicate's own build finally lands. */
  private cloneView(source: PartView): PartView {
    const faces = source.geom[0].faces.clone();
    const lines = source.geom[0].lines.clone();
    const geom: ThreeGeometry[] = [{ faces, lines }];
    const mesh = new THREE.Mesh(faces, Array.isArray(source.mesh.material) ? [...source.mesh.material] : source.mesh.material);
    const wire = new THREE.LineSegments(lines, source.wire.material);
    const occluder = this.makeOccluder(faces);
    const group = new THREE.Group();
    group.position.copy(source.group.position);
    group.rotation.copy(source.group.rotation);
    group.scale.copy(source.group.scale);
    group.add(mesh, wire, occluder);
    this.scene.add(group);
    const view: PartView = {
      group,
      mesh,
      wire,
      occluder,
      geom,
      pivot: source.pivot.clone(),
      isHole: source.isHole,
      lastColor: source.lastColor,
      lastTransparent: source.lastTransparent,
      displayMesh: null,
    };
    this.applyDraftGeometry(view);
    return view;
  }

  /** Centres both render geometries around their visible bounds. The outer
   * group can then be used as a true centre pivot for the transform gizmo. */
  private centreGeometry(geom: ThreeGeometry[]): THREE.Vector3 {
    const faces = geom[0].faces;
    faces.computeBoundingBox();
    const pivot = faces.boundingBox?.getCenter(new THREE.Vector3()) ?? new THREE.Vector3();
    faces.translate(-pivot.x, -pivot.y, -pivot.z);
    geom[0].lines.translate(-pivot.x, -pivot.y, -pivot.z);
    return pivot;
  }

  /** Replace the meshed parts. Only called when geometry actually changes. */
  setParts(parts: ScenePart[]) {
    const seen = new Set<string>();

    for (const part of parts) {
      seen.add(part.id);
      const existing = this.parts.get(part.id);
      if (existing) {
        if (this.selectedEdges.some((edge) => edge.partId === part.id)) this.clearEdgeSelection(true);
        if (this.typedPreview?.id === part.id) this.dropTypedPushPullPreview();
        existing.geom = syncKernelGeometry(part.mesh, existing.geom);
        existing.pivot = this.centreGeometry(existing.geom);
        existing.mesh.geometry = existing.geom[0].faces;
        existing.wire.geometry = existing.geom[0].lines;
        existing.occluder.geometry = existing.geom[0].faces;
        this.applyDraftGeometry(existing);
        existing.isHole = part.isHole;
        // Whether the selected face was curved, judged on the OLD face list.
        const selectedWasCurved = this.selectedFace?.partId === part.id &&
          existing.faces?.[this.selectedFace.groupIndex]?.planar === false;
        existing.faces = part.faces;
        // A rebuild may return the same topological faces in a different
        // array order. Keep Push/Pull attached to the face's expected moved
        // position instead of blindly reusing the old group index, which can
        // highlight and arm an unrelated neighbouring face after Apply.
        if (selectedWasCurved && this.selectedFace && this.armedFace?.id === part.id) {
          // Curved: found again by position; the armed point already moved
          // with the edit, so it stays as it is.
          const index = this.faceGroupNear(existing, this.armedFace.localPoint);
          if (index >= 0) this.selectedFace.groupIndex = index;
          this.armedFace = { ...this.armedFace, view: existing };
        } else if (
          this.selectedFace?.partId === part.id &&
          this.armedFace?.id === part.id &&
          part.faces?.length
        ) {
          const target = this.armedFace;
          let bestIndex = -1;
          let bestDistance = Infinity;
          for (let i = 0; i < part.faces.length; i++) {
            const candidate = part.faces[i];
            if (!candidate.planar || candidate.pushPullable === false) continue;
            const facing = candidate.normal[0] * target.localNormal[0] +
              candidate.normal[1] * target.localNormal[1] +
              candidate.normal[2] * target.localNormal[2];
            if (facing < 0.9) continue;
            const distance = Math.hypot(
              candidate.point[0] - target.localPoint[0],
              candidate.point[1] - target.localPoint[1],
              candidate.point[2] - target.localPoint[2],
            );
            if (distance < bestDistance) {
              bestDistance = distance;
              bestIndex = i;
            }
          }
          if (bestIndex >= 0) {
            this.selectedFace.groupIndex = bestIndex;
            this.armedFace = {
              ...target,
              localPoint: part.faces[bestIndex].point,
              localNormal: part.faces[bestIndex].normal,
              view: existing,
              worldPerLocal: this.worldPerLocalAlong(existing, part.faces[bestIndex].normal),
            };
          }
        }
      } else {
        this.parts.set(part.id, this.makeView(part.mesh, part.isHole, part.faces, part.id));
      }
      // This mesh now represents the baked dimensions, so its document
      // transform can safely replace the held live-drag transform.
      this.pendingScaleBake.delete(part.id);
      this.worldTrianglesCache.delete(part.id);
    }

    for (const [id, view] of [...this.parts]) {
      if (seen.has(id)) continue;
      // removeFromParent, not scene.remove: a part inside a plain Group is
      // drawn inside that Group's container, which scene.remove never touches
      // — the deleted part stayed on screen as a ghost nothing could select.
      view.group.removeFromParent();
      this.parts.delete(id);
      this.worldTrianglesCache.delete(id);
    }
    // A part that was just created above has never had a node transform
    // applied to it (that is setPlacements' job, and nothing guarantees it
    // runs again just because the kernel finished) — apply the last-known
    // transforms now so it never renders at the origin, even momentarily.
    this.applyPlacements();
    this.applyMaterials();
    this.attachGizmo();
    // A snap against a recessed face cannot be rediscovered from the whole
    // object's outer bounds. Keep the already verified real-surface patch
    // while its owner remains selected instead of replacing it here.
    if (!this.collisionContactOwnerId || !this.selectedIds.includes(this.collisionContactOwnerId) || !this.collisionContacts.children.length || this.collisionBoundsChanged()) {
      this.refreshSelectedCollisionContacts();
    }
  }

  /** Shows a kernel-built fillet/chamfer without changing the document. */
  setEdgePreview(id: string | null, preview: PreviewBuild | null) {
    if (this.edgePreview && (id !== this.edgePreview.id || !preview)) {
      const saved = this.edgePreview;
      this.edgePreview = null;
      const view = this.parts.get(saved.id);
      if (view) {
        view.faces = saved.originalFaces;
        this.restoreGeom(view, saved.originalGeom, saved.originalPivot);
      } else {
        this.disposeGeom(saved.originalGeom);
      }
      if (!id || !preview) this.restoreSelectedFaceHighlight();
    }
    if (!id || !preview) return;
    const view = this.parts.get(id);
    if (!view) return;
    if (!this.edgePreview) {
      this.edgePreview = {
        id,
        originalGeom: this.cloneGeom(view.geom),
        originalPivot: view.pivot.clone(),
        originalFaces: view.faces,
      };
    }
    view.geom = syncKernelGeometry(preview.mesh, view.geom);
    view.pivot = this.centreGeometry(view.geom);
    view.mesh.geometry = view.geom[0].faces;
    view.wire.geometry = view.geom[0].lines;
    view.occluder.geometry = view.geom[0].faces;
    view.faces = preview.faces;
    this.applyPlacements();
    this.applyMaterials();
    this.restoreSelectedFaceHighlight();
  }

  setJoineryPreview(preview: JoineryPreviewData | null) {
    while (this.joineryPreviewGroup.children.length > 0) {
      const child = this.joineryPreviewGroup.children[0];
      this.joineryPreviewGroup.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
        child.geometry?.dispose();
      }
    }

    this.joineryTransparentIds.clear();

    if (preview && preview.items.length > 0) {
      if (preview.plugId) this.joineryTransparentIds.add(preview.plugId);
      if (preview.socketId) this.joineryTransparentIds.add(preview.socketId);

      for (const item of preview.items) {
        if (item.style === "both_holes") {
          // Socket cutter volume for Part B (translucent red cutter with clearance)
          const socketGeomB = buildConnectorPreviewGeometry({ ...item.params, shape: item.shape, fit: 1 });
          const socketMat = new THREE.MeshBasicMaterial({
            color: 0xff6b6b,
            transparent: true,
            opacity: 0.35,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
          const socketMeshB = new THREE.Mesh(socketGeomB, socketMat);
          socketMeshB.position.set(...item.position);
          socketMeshB.rotation.set(
            (item.rotationDeg[0] * Math.PI) / 180,
            (item.rotationDeg[1] * Math.PI) / 180,
            (item.rotationDeg[2] * Math.PI) / 180,
            "XYZ"
          );
          const socketWireB = new THREE.LineSegments(
            new THREE.EdgesGeometry(socketGeomB),
            new THREE.LineBasicMaterial({ color: 0xd63031, transparent: true, opacity: 0.7 })
          );
          socketMeshB.add(socketWireB);
          this.joineryPreviewGroup.add(socketMeshB);

          // Mortise cutter volume for Part A (translucent red cutter pointing into Part A)
          const plugRot = item.plugRotationDeg ?? item.rotationDeg;
          const socketGeomA = buildConnectorPreviewGeometry({ ...item.params, shape: item.shape, fit: 1 });
          const socketMeshA = new THREE.Mesh(socketGeomA, socketMat);
          socketMeshA.position.set(...item.position);
          socketMeshA.rotation.set(
            (plugRot[0] * Math.PI) / 180,
            (plugRot[1] * Math.PI) / 180,
            (plugRot[2] * Math.PI) / 180,
            "XYZ"
          );
          const socketWireA = new THREE.LineSegments(
            new THREE.EdgesGeometry(socketGeomA),
            new THREE.LineBasicMaterial({ color: 0xd63031, transparent: true, opacity: 0.7 })
          );
          socketMeshA.add(socketWireA);
          this.joineryPreviewGroup.add(socketMeshA);

          // Loose Domino / Dowel insert ghost (amber loose insert bridging the joint)
          const looseGeomB = buildConnectorPreviewGeometry({ ...item.params, shape: item.shape, fit: 0 });
          const looseGeomA = buildConnectorPreviewGeometry({ ...item.params, shape: item.shape, fit: 0 });
          const looseMat = new THREE.MeshStandardMaterial({
            color: 0xf59e0b,
            transparent: true,
            opacity: 0.65,
            roughness: 0.4,
            metalness: 0.05,
            depthWrite: true,
            side: THREE.DoubleSide,
          });
          const looseMeshB = new THREE.Mesh(looseGeomB, looseMat);
          looseMeshB.position.set(...item.position);
          looseMeshB.rotation.set(
            (item.rotationDeg[0] * Math.PI) / 180,
            (item.rotationDeg[1] * Math.PI) / 180,
            (item.rotationDeg[2] * Math.PI) / 180,
            "XYZ"
          );
          const looseMeshA = new THREE.Mesh(looseGeomA, looseMat);
          looseMeshA.position.set(...item.position);
          looseMeshA.rotation.set(
            (plugRot[0] * Math.PI) / 180,
            (plugRot[1] * Math.PI) / 180,
            (plugRot[2] * Math.PI) / 180,
            "XYZ"
          );
          const looseWireB = new THREE.LineSegments(
            new THREE.EdgesGeometry(looseGeomB),
            new THREE.LineBasicMaterial({ color: 0xb45309, transparent: true, opacity: 0.85 })
          );
          looseMeshB.add(looseWireB);
          const looseWireA = new THREE.LineSegments(
            new THREE.EdgesGeometry(looseGeomA),
            new THREE.LineBasicMaterial({ color: 0xb45309, transparent: true, opacity: 0.85 })
          );
          looseMeshA.add(looseWireA);
          this.joineryPreviewGroup.add(looseMeshB);
          this.joineryPreviewGroup.add(looseMeshA);
        } else {
          // Integrated tenon/pin: Plug geometry (cyan semi-transparent solid with edge wire)
          const plugGeom = buildConnectorPreviewGeometry({ ...item.params, shape: item.shape, fit: 0 });
          const plugMat = new THREE.MeshStandardMaterial({
            color: 0x00d2d3,
            transparent: true,
            opacity: 0.85,
            roughness: 0.35,
            metalness: 0.1,
            depthWrite: true,
            side: THREE.DoubleSide,
          });
          const plugMesh = new THREE.Mesh(plugGeom, plugMat);
          plugMesh.position.set(...item.position);
          plugMesh.rotation.set(
            (item.rotationDeg[0] * Math.PI) / 180,
            (item.rotationDeg[1] * Math.PI) / 180,
            (item.rotationDeg[2] * Math.PI) / 180,
            "XYZ"
          );
          const plugWire = new THREE.LineSegments(
            new THREE.EdgesGeometry(plugGeom),
            new THREE.LineBasicMaterial({ color: 0x01579b, transparent: true, opacity: 0.9 })
          );
          plugMesh.add(plugWire);
          this.joineryPreviewGroup.add(plugMesh);

          // Socket cutter volume (translucent red/orange cutter with clearance)
          const socketGeom = buildConnectorPreviewGeometry({ ...item.params, shape: item.shape, fit: 1 });
          const socketMat = new THREE.MeshBasicMaterial({
            color: 0xff6b6b,
            transparent: true,
            opacity: 0.35,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
          const socketMesh = new THREE.Mesh(socketGeom, socketMat);
          socketMesh.position.set(...item.position);
          socketMesh.rotation.set(
            (item.rotationDeg[0] * Math.PI) / 180,
            (item.rotationDeg[1] * Math.PI) / 180,
            (item.rotationDeg[2] * Math.PI) / 180,
            "XYZ"
          );
          const socketWire = new THREE.LineSegments(
            new THREE.EdgesGeometry(socketGeom),
            new THREE.LineBasicMaterial({ color: 0xd63031, transparent: true, opacity: 0.7 })
          );
          socketMesh.add(socketWire);
          this.joineryPreviewGroup.add(socketMesh);
        }
      }
    }

    this.applyMaterials();
  }

  private spacingGhostSource: { id: string; view: PartView; originalVisible: boolean } | null = null;

  setSpacingGhostPreview(preview: { movingId: string; targetPosition: Vec3; color?: string } | null) {
    while (this.spacingGhostGroup.children.length > 0) {
      const child = this.spacingGhostGroup.children[0];
      this.spacingGhostGroup.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
        child.geometry?.dispose();
      }
    }

    if (this.spacingGhostSource && (!preview || this.spacingGhostSource.id !== preview.movingId)) {
      this.spacingGhostSource.view.group.visible = this.spacingGhostSource.originalVisible;
      this.spacingGhostSource = null;
    }

    if (!preview) return;
    const view = this.parts.get(preview.movingId);
    if (!view || !view.geom[0]?.faces) return;

    if (!this.spacingGhostSource) {
      this.spacingGhostSource = {
        id: preview.movingId,
        view,
        originalVisible: view.group.visible,
      };
    }
    view.group.visible = false;

    const baseColor = preview.color ? new THREE.Color(preview.color) : new THREE.Color(0x00d2d3);
    const edgeColor = preview.color
      ? new THREE.Color(preview.color).multiplyScalar(0.7)
      : new THREE.Color(0x008e8c);

    const ghostMat = new THREE.MeshStandardMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.65,
      roughness: 0.35,
      metalness: 0.05,
      depthWrite: true,
      side: THREE.DoubleSide,
    });

    const ghostMesh = new THREE.Mesh(view.geom[0].faces.clone(), ghostMat);
    const rotatedPivot = view.pivot.clone().applyEuler(view.group.rotation);
    ghostMesh.position.set(
      preview.targetPosition[0] + rotatedPivot.x,
      preview.targetPosition[1] + rotatedPivot.y,
      preview.targetPosition[2] + rotatedPivot.z,
    );
    ghostMesh.rotation.copy(view.group.rotation);

    const ghostWire = new THREE.LineSegments(
      new THREE.EdgesGeometry(view.geom[0].faces),
      new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: 0.9 })
    );
    ghostMesh.add(ghostWire);
    this.spacingGhostGroup.add(ghostMesh);
  }

  /** The materials are shared singletons, so clipping one would clip every
   *  part that uses it. Give the previewed parts clipped copies instead. */
  private clippedClone(src: THREE.Material, plane: THREE.Plane): THREE.Material {
    let clone = this.cutClipClones.get(src);
    if (!clone) {
      clone = src.clone();
      clone.clippingPlanes = [plane];
      this.cutClipClones.set(src, clone);
    }
    return clone;
  }

  /** Runs at the end of applyMaterials(), which assigns the shared materials
   *  afresh on every selection or hover change. */
  private applyCutDiscardClipping() {
    if (!this.cutDiscard) return;
    for (const id of this.cutDiscard.ids) {
      const view = this.parts.get(id);
      if (!view) continue;
      for (const obj of [view.mesh, view.wire]) {
        const m = obj.material;
        obj.material = Array.isArray(m)
          ? m.map((x) => this.clippedClone(x, this.cutDiscard!.hide))
          : this.clippedClone(m, this.cutDiscard!.hide);
      }
    }
  }

  private clearCutDiscard() {
    if (!this.cutDiscard) return;
    this.cutDiscard = null;
    for (const clone of this.cutClipClones.values()) clone.dispose();
    this.cutClipClones.clear();
    this.applyMaterials();
  }

  setCutPlanePreview(preview: CutPlanePreviewData | null) {
    while (this.cutPreviewGroup.children.length > 0) {
      const child = this.cutPreviewGroup.children[0];
      this.cutPreviewGroup.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments || child instanceof THREE.Line || child instanceof THREE.Group) {
        child.traverse((c) => {
          if (c instanceof THREE.Mesh || c instanceof THREE.LineSegments || c instanceof THREE.Line) {
            // A tint overlay draws the object's own geometry — not ours to free.
            if (!c.userData.sharedGeometry) c.geometry?.dispose();
            if (Array.isArray(c.material)) c.material.forEach((m) => m.dispose());
            else c.material?.dispose();
          }
        });
      }
    }

    if (!preview || !preview.visible || !preview.discard) this.clearCutDiscard();
    if (!preview || !preview.visible) return;

    const [cx, cy, cz] = preview.center;
    const [nx, ny, nz] = preview.normal;
    let norm = new THREE.Vector3(nx, ny, nz);
    if (norm.lengthSq() < 0.0001) norm.set(0, 0, 1);
    else norm.normalize();

    const [w, h] = preview.size;
    const planeGeom = new THREE.PlaneGeometry(w, h);
    
    // Vibrant translucent cutting plane
    const planeMat = new THREE.MeshBasicMaterial({
      color: 0xff761a,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const planeMesh = new THREE.Mesh(planeGeom, planeMat);

    // Glowing border outline
    const edgesGeom = new THREE.EdgesGeometry(planeGeom);
    const edgesMat = new THREE.LineBasicMaterial({
      color: 0xffa040,
      transparent: true,
      opacity: 0.95,
    });
    const edgesMesh = new THREE.LineSegments(edgesGeom, edgesMat);
    planeMesh.add(edgesMesh);

    // Grid markings on the cutting plane
    const gridDivs = Math.max(4, Math.min(24, Math.round(Math.max(w, h) / 10)));
    const gridHelper = new THREE.GridHelper(Math.max(w, h), gridDivs, 0xff761a, 0xffaa55);
    gridHelper.rotation.x = Math.PI / 2;
    if (gridHelper.material instanceof THREE.Material) {
      gridHelper.material.transparent = true;
      gridHelper.material.opacity = 0.35;
      gridHelper.material.depthWrite = false;
    }
    planeMesh.add(gridHelper);

    // Normal arrow pointing in positive cut direction
    const arrowDir = new THREE.Vector3(0, 0, 1);
    const arrowLen = Math.min(w, h) * 0.35 + 10;
    const arrowHelper = new THREE.ArrowHelper(arrowDir, new THREE.Vector3(0, 0, 0), arrowLen, 0x00c4cc, arrowLen * 0.25, arrowLen * 0.15);
    planeMesh.add(arrowHelper);

    // Orient plane: PlaneGeometry faces +Z by default
    const defaultNormal = new THREE.Vector3(0, 0, 1);
    const q = new THREE.Quaternion().setFromUnitVectors(defaultNormal, norm);
    planeMesh.quaternion.copy(q);
    planeMesh.position.set(cx, cy, cz);

    this.cutPreviewGroup.add(planeMesh);

    if (!preview.discard) return;

    // The half being thrown away: hidden on the real part, and drawn instead
    // as a faint see-through ghost with just its outline, so it reads as gone
    // but you can still see what it was.
    const { id, side } = preview.discard;
    const leaves = (n: SceneNode): string[] => (isGroup(n) ? n.children.flatMap(leaves) : [n.id]);
    const node = findNode(this.lastNodes, id);
    const ids = this.parts.has(id) ? [id] : node ? leaves(node) : [];
    const centre = new THREE.Vector3(cx, cy, cz);
    const d = norm.dot(centre);
    // Clipping keeps the points at a non-negative distance from the plane:
    // `ghost` keeps the discarded side, `hide` keeps everything else.
    const ghost = new THREE.Plane(norm.clone().multiplyScalar(side), -side * d);
    const hide = new THREE.Plane(norm.clone().multiplyScalar(-side), side * d);
    if (this.cutDiscard && this.cutDiscard.ids.join() === ids.join()) {
      // Same part, plane moved: the clipped materials hold these very planes.
      this.cutDiscard.hide.copy(hide);
      this.cutDiscard.ghost.copy(ghost);
    } else {
      this.clearCutDiscard();
      this.renderer.localClippingEnabled = true;
      this.cutDiscard = { ids, hide, ghost };
      this.applyMaterials();
    }

    const ghostFaces = new THREE.MeshBasicMaterial({
      color: 0x8aa0b8,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.DoubleSide,
      clippingPlanes: [this.cutDiscard.ghost],
    });
    const ghostLines = new THREE.LineBasicMaterial({
      color: 0x5b7088,
      transparent: true,
      opacity: 0.6,
      clippingPlanes: [this.cutDiscard.ghost],
    });
    for (const partId of ids) {
      const view = this.parts.get(partId);
      if (!view || !view.group.visible) continue;
      const copies: THREE.Object3D[] = [
        new THREE.Mesh(view.mesh.geometry, ghostFaces),
        new THREE.LineSegments(view.wire.geometry, ghostLines),
      ];
      const sources = [view.mesh, view.wire];
      copies.forEach((copy, i) => {
        sources[i].updateWorldMatrix(true, false);
        copy.matrixAutoUpdate = false;
        copy.matrix.copy(sources[i].matrixWorld);
        copy.userData.sharedGeometry = true;
        copy.renderOrder = 2;
        this.cutPreviewGroup.add(copy);
      });
    }
  }

  setMeasurementFormat(unit: DisplayUnit, decimalPlaces: number) {
    this.displayUnit = unit;
    this.decimalPlaces = Math.max(0, Math.min(3, decimalPlaces));
    for (const input of this.dimensionInputs) {
      input.step = String(displayStep(unit, this.decimalPlaces));
      input.setAttribute("aria-label", `Dimension in ${unit}`);
    }
    for (const input of this.moveInputs) {
      input.step = String(displayStep(unit, this.decimalPlaces));
      input.setAttribute("aria-label", `Movement in ${unit}`);
    }
    this.pushPullLabelEl.step = String(displayStep(unit, this.decimalPlaces));
    this.pushPullLabelEl.title = `Push/pull distance in ${unit}`;
    this.pushPullLabelEl.setAttribute("aria-label", `Push/pull distance in ${unit}`);
    this.updateResizeOverlay();
  }

  setExplodeAmount(amount: number) {
    this.explodeAmount = Math.max(0, Math.min(1, amount));
    this.applyPlacements();
  }

  private isOwnerOrAncestorSelected(partId: string): boolean {
    if (this.selectedIds.includes(partId)) return true;
    return this.selectedIds.some((sId) => {
      const p = findNode(this.lastNodes, sId);
      if (!p || !isGroup(p)) return false;
      const containsChild = (g: GroupNode): boolean =>
        g.children.some((c) => c.id === partId || (isGroup(c) && containsChild(c)));
      return containsChild(p);
    });
  }

  /** Cheap: placement and selection only, no kernel involvement. */
  setPlacements(objects: SceneNode[], selectedIds: string[]) {
    const previous = this.lastNodes;
    for (const id of selectedIds) {
      const before = findNode(previous, id);
      const after = findNode(objects, id);
      if (
        before?.type === "object" && after?.type === "object" &&
        before.scale.some((value) => Math.abs(value - 1) > 1e-4) &&
        after.scale.every((value) => Math.abs(value - 1) <= 1e-4)
      ) {
        this.pendingScaleBake.add(id);
      }
    }
    this.lastNodes = objects;
    this.dropDeletedParts(previous, objects);
    this.selectedIds = selectedIds;
    if (this.collisionContactOwnerId && !selectedIds.includes(this.collisionContactOwnerId)) {
      this.clearCollisionContacts();
    }
    if (this.selectedFace && !this.isOwnerOrAncestorSelected(this.selectedFace.partId)) {
      // Take the orange paint off too: dropping only the reference left the
      // face looking selected after a click on empty space.
      const held = this.parts.get(this.selectedFace.partId);
      this.selectedFace = null;
      if (held) clearHighlights(held.mesh.geometry as THREE.BufferGeometry);
    }
    if (this.selectedEdges.length && !this.isOwnerOrAncestorSelected(this.selectedEdges[0].partId)) {
      this.clearEdgeSelection(true);
      this.clearEdgeHover();
    }
    // "Moved this far from there" stops meaning anything once the object it
    // described is no longer the one selected.
    if (this.moveReadout && !selectedIds.includes(this.moveReadout.id)) {
      this.clearMoveReadout();
    }
    this.applyPlacements();
    this.applyMaterials();
    this.attachGizmo();
    if (!this.collisionContactOwnerId || !selectedIds.includes(this.collisionContactOwnerId) || !this.collisionContacts.children.length || this.collisionBoundsChanged()) {
      this.refreshSelectedCollisionContacts();
    }
  }

  /**
   * Takes deleted objects off screen at once, without waiting for the kernel.
   *
   * The document alone decides what EXISTS; the kernel only says what those
   * things look like. Leaving a deleted part up until the next rebuild landed
   * meant that on a heavy model Delete appeared to do nothing for as long as
   * the rebuild took — and the doomed part, having no node left to read a
   * colour from, sat there in the default blue while it waited.
   *
   * Re-parenting is not deletion. A child moved into a new group is still in
   * the tree, so grouping keeps showing the children until the group's own
   * mesh arrives, exactly as before.
   */
  private dropDeletedParts(previous: SceneNode[], objects: SceneNode[]) {
    const alive = new Set<string>();
    const walk = (nodes: SceneNode[]) => {
      for (const node of nodes) {
        alive.add(node.id);
        if (node.type === "group") walk(node.children);
        else if (node.type === "edit") walk([node.base]);
        else if (node.type === "build") walk(node.sources);
      }
    };
    walk(objects);

    for (const [id, view] of [...this.parts]) {
      if (alive.has(id)) continue;
      // Mid-gesture geometry belongs to that gesture until it resolves.
      if (this.pushPullDrag?.id === id || this.pushPullPending?.id === id) continue;
      // Restructuring is not deletion. Ungroup takes a group's id out of the
      // tree but every child it was made of is still there, and the parts
      // that replace it are already being built — so keep showing it until
      // they land, rather than blinking the object out of existence for the
      // length of a rebuild.
      if (this.beingReplaced(previous, id, alive)) continue;
      if (this.selectedFace?.partId === id) this.selectedFace = null;
      if (this.hoverFace?.view === view) this.hoverFace = null;
      // Matches setParts()' own removal: the geometry is not disposed here,
      // since a rebuild may hand the very same buffers straight back.
      view.group.removeFromParent();
      this.parts.delete(id);
    }
  }

  /** Whether an id that has left the document was dismantled into pieces
   *  that are still in it (ungroup, or a build coming apart) rather than
   *  actually deleted. */
  private beingReplaced(previous: SceneNode[], id: string, alive: Set<string>): boolean {
    const was = findNode(previous, id);
    if (!was) return false;
    const pieces = was.type === "group" ? was.children : was.type === "build" ? was.sources : [];
    return pieces.length > 0 && pieces.every((piece) => alive.has(piece.id));
  }

  /**
   * Turns where a part is DRAWN (group position X, orientation Q) back into the
   * position and rotation the document stores for it.
   *
   * With no hinge that is just "take off the pivot offset". A part that is
   * swung open is drawn at its closed placement turned about the hinge line,
   * so writing the drawn position straight back baked the swing into the
   * document and then swung it AGAIN — moving a selection with an open lid in
   * it sent the lid flying. Here the swing is undone first:
   *   drawn X = N + pt + H (rp - pt)   =>   N = X - pt - H (rp - pt)
   * where H is the hinge turn, pt the hinge point, rp the part's pivot offset
   * under its own (closed) rotation, and N the stored position.
   */
  private nodeTransformFromDrawn(
    id: string,
    X: THREE.Vector3,
    Q: THREE.Quaternion,
    pivot: THREE.Vector3 | null,
  ): { position: Vec3; rotation: Vec3 } {
    const hinge = findNode(this.lastNodes, id)?.hinge;
    const swung = !!hinge && Math.abs(hinge.angle) > 1e-6 && new THREE.Vector3(...hinge.axis).lengthSq() > 1e-12;
    let closed = Q;
    let turn: THREE.Quaternion | null = null;
    if (swung && hinge) {
      turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...hinge.axis).normalize(), hinge.angle * DEG);
      closed = turn.clone().invert().multiply(Q);
    }
    const euler = new THREE.Euler().setFromQuaternion(closed, "XYZ");
    const rp = pivot ? pivot.clone().applyEuler(euler) : new THREE.Vector3();
    let position: THREE.Vector3;
    if (swung && hinge && turn) {
      const pt = new THREE.Vector3(...hinge.point);
      position = X.clone().sub(pt).sub(rp.clone().sub(pt).applyQuaternion(turn));
    } else {
      position = X.clone().sub(rp);
    }
    return {
      position: [position.x, position.y, position.z],
      rotation: [euler.x / DEG, euler.y / DEG, euler.z / DEG],
    };
  }

  /** Swings a placed part open about its hinge line (see Hinge). Runs right
   *  after the normal placement, so it only ever turns the part from where
   *  the document put it; at 0 degrees it does nothing at all. */
  private applyHinge(group: THREE.Object3D, node: SceneNode) {
    const hinge = node.hinge;
    if (!hinge || Math.abs(hinge.angle) < 1e-6) return;
    const axis = new THREE.Vector3(...hinge.axis);
    if (axis.lengthSq() < 1e-12) return;
    const turn = new THREE.Quaternion().setFromAxisAngle(axis.normalize(), hinge.angle * DEG);
    const pivot = new THREE.Vector3(
      node.position[0] + hinge.point[0],
      node.position[1] + hinge.point[1],
      node.position[2] + hinge.point[2],
    );
    group.position.sub(pivot).applyQuaternion(turn).add(pivot);
    group.quaternion.premultiply(turn);
  }

  /**
   * Where a hinge would go along one edge of a part, for the Hinge panel: the
   * line runs along the chosen side of the part's own box, at its bottom or top,
   * with the axis signed so a positive angle swings the part up. Measured from
   * the part as it stands CLOSED, so it ignores any swing already applied.
   */
  suggestHinge(
    id: string,
    side: "back" | "front" | "left" | "right" | "back-left" | "back-right" | "front-left" | "front-right",
    level: "bottom" | "top",
  ): { point: Vec3; axis: Vec3 } | null {
    const node = findNode(this.lastNodes, id);
    const view = this.parts.get(id);
    // A plain Group has no part of its own; its container object is what moves.
    const obj: THREE.Object3D | undefined = this.assemblyGroups.get(id) ?? view?.group;
    if (!node || !obj) return null;
    const saved = node.hinge;
    // Measure closed: undo any current swing on the live object first.
    obj.updateWorldMatrix(true, true);
    const parent = obj.parent ?? this.scene;
    const box = new THREE.Box3();
    const corners = [] as THREE.Vector3[];
    const closed = saved && Math.abs(saved.angle) > 1e-6;
    let restore: (() => void) | null = null;
    if (closed) {
      const pos = obj.position.clone();
      const quat = obj.quaternion.clone();
      obj.rotation.set(node.rotation[0] * DEG, node.rotation[1] * DEG, node.rotation[2] * DEG);
      const rotatedPivot = (view?.pivot ?? new THREE.Vector3()).clone().applyEuler(obj.rotation);
      obj.position.set(node.position[0] + rotatedPivot.x, node.position[1] + rotatedPivot.y, node.position[2] + rotatedPivot.z);
      restore = () => { obj.position.copy(pos); obj.quaternion.copy(quat); };
    }
    obj.updateWorldMatrix(true, true);
    parent.updateWorldMatrix(true, false);
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const g = mesh.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      const b = g.boundingBox!;
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
        corners.push(parent.worldToLocal(new THREE.Vector3(x, y, z).applyMatrix4(mesh.matrixWorld)));
      }
    });
    restore?.();
    if (!corners.length) return null;
    for (const c of corners) box.expandByPoint(c);
    const centre = box.getCenter(new THREE.Vector3());
    const z = level === "bottom" ? box.min.z : box.max.z;
    let world: Vec3;
    let axis: Vec3;
    if (side === "back") { world = [centre.x, box.max.y, z]; axis = [-1, 0, 0]; }
    else if (side === "front") { world = [centre.x, box.min.y, z]; axis = [1, 0, 0]; }
    else if (side === "right") { world = [box.max.x, centre.y, z]; axis = [0, 1, 0]; }
    else if (side === "left") { world = [box.min.x, centre.y, z]; axis = [0, -1, 0]; }
    else {
      // A vertical edge (a door's hinge): the line stands up at one corner of
      // the part's box, halfway up it.
      const zMid = (box.min.z + box.max.z) / 2;
      world = [side.endsWith("left") ? box.min.x : box.max.x, side.startsWith("back") ? box.max.y : box.min.y, zMid];
      axis = [0, 0, 1];
    }
    return {
      point: [world[0] - node.position[0], world[1] - node.position[1], world[2] - node.position[2]],
      axis,
    };
  }

  /** Overall height (mm) of the whole top-level object this part belongs to —
   *  the Group a lid sits in, or the part itself — with every part posed as
   *  it is drawn right now. This is the figure that says how much headroom an
   *  open lid needs. */
  poseHeight(id: string): { name: string; height: number; top: number } | null {
    const root = this.lastNodes.find((n) => n.id === id || findNode([n], id));
    if (!root) return null;
    const entry = this.movingEntry(root.id);
    if (!entry) return null;
    entry.obj.updateWorldMatrix(true, true);
    const box = new THREE.Box3();
    for (const { view } of entry.leaves) {
      view.group.updateWorldMatrix(true, true);
      box.expandByObject(view.group);
    }
    if (box.isEmpty()) return null;
    return { name: root.name, height: box.max.z - box.min.z, top: box.max.z };
  }

  /** The hinge line itself, drawn across the selected part so you can see
   *  exactly what it swings about. Only exists while a hinged part is the
   *  single selection. */
  private hingeLine: THREE.Line | null = null;

  /** While set, the next click on the model chooses the hinge pivot instead
   *  of selecting anything. See beginHingePick. */
  private hingePick: { id: string; done: (point: Vec3 | null) => void } | null = null;

  /**
   * "Pick pivot on model": the next left click on any visible surface hands
   * back that point, as an offset from the part's position in its parent
   * frame (the form a Hinge stores). Call cancelHingePick to give up; a click
   * on empty space also ends it with null.
   */
  beginHingePick(id: string, done: (point: Vec3 | null) => void) {
    this.cancelHingePick();
    this.hingePick = { id, done };
    this.renderer.domElement.style.cursor = "crosshair";
  }

  cancelHingePick() {
    const pick = this.hingePick;
    this.hingePick = null;
    this.renderer.domElement.style.cursor = "";
    pick?.done(null);
  }

  /** Reports a hinge pivot being dragged with the pivot gizmo: the new pivot
   *  as an offset from the part's position (the form a Hinge stores). */
  onHingePivotChange: ((id: string, point: Vec3, phase: "start" | "move" | "end") => void) | null = null;

  /** The little translate gizmo that sits ON the hinge pivot so it can be
   *  dragged. Separate from the main gizmo, which keeps moving the part. */
  private pivotGizmo: TransformControls | null = null;
  private pivotMarker = new THREE.Object3D();
  private pivotGizmoTarget: string | null = null;
  private hingeGizmoEnabled = true;

  /** Whether a hinged part shows the pivot gizmo (and hides its normal move
   *  gizmo) — the "Move pivot with gizmo" switch in the Hinge panel. */
  setHingeGizmo(enabled: boolean) {
    if (this.hingeGizmoEnabled === enabled) return;
    this.hingeGizmoEnabled = enabled;
    this.updateHingeLine();
    this.attachGizmo();
  }

  private ensurePivotGizmo(): TransformControls {
    if (this.pivotGizmo) return this.pivotGizmo;
    const gizmo = new TransformControls(this.camera, this.renderer.domElement);
    gizmo.setMode("translate");
    gizmo.setSize(0.75);
    gizmo.showE = false;
    gizmo.addEventListener("dragging-changed", (e: { value: unknown }) => {
      const dragging = !!e.value;
      this.controls.enabled = !dragging;
      const id = this.pivotGizmoTarget;
      if (id) this.emitPivotMove(id, dragging ? "start" : "end");
    });
    gizmo.addEventListener("objectChange", () => {
      const id = this.pivotGizmoTarget;
      if (id) this.emitPivotMove(id, "move");
    });
    this.scene.add(this.pivotMarker);
    this.gizmoScene.add(gizmo.getHelper());
    this.pivotGizmo = gizmo;
    return gizmo;
  }

  private emitPivotMove(id: string, phase: "start" | "move" | "end") {
    const node = findNode(this.lastNodes, id);
    const obj = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
    if (!node || !obj) return;
    const parent = obj.parent ?? this.scene;
    parent.updateWorldMatrix(true, false);
    this.pivotMarker.updateWorldMatrix(true, false);
    const local = parent.worldToLocal(this.pivotMarker.getWorldPosition(new THREE.Vector3()));
    this.onHingePivotChange?.(id, [
      local.x - node.position[0],
      local.y - node.position[1],
      local.z - node.position[2],
    ], phase);
  }

  private finishHingePick(e: PointerEvent) {
    const pick = this.hingePick;
    if (!pick) return;
    this.hingePick = null;
    this.renderer.domElement.style.cursor = "";
    const node = findNode(this.lastNodes, pick.id);
    const obj = this.assemblyGroups.get(pick.id) ?? this.parts.get(pick.id)?.group;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const meshes = [...this.parts.values()].filter((v) => v.group.visible).map((v) => v.mesh);
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    if (!hit || !node || !obj) { pick.done(null); return; }
    const parent = obj.parent ?? this.scene;
    parent.updateWorldMatrix(true, false);
    const local = parent.worldToLocal(hit.point.clone());
    pick.done([local.x - node.position[0], local.y - node.position[1], local.z - node.position[2]]);
  }

  /** Puts the pivot gizmo on the selected part's hinge pivot, or takes it
   *  away. Never moves it while it is being dragged. */
  private syncPivotGizmo(id: string | null, node: SceneNode | null, obj: THREE.Object3D | null) {
    const wanted = !!(id && node?.hinge && obj && this.hingeGizmoEnabled);
    if (!wanted) {
      if (this.pivotGizmo?.object) this.pivotGizmo.detach();
      this.pivotGizmoTarget = null;
    } else if (!this.pivotGizmo?.dragging) {
      const hinge = node!.hinge!;
      const parent = obj!.parent ?? this.scene;
      parent.updateWorldMatrix(true, false);
      const world = parent.localToWorld(new THREE.Vector3(
        node!.position[0] + hinge.point[0],
        node!.position[1] + hinge.point[1],
        node!.position[2] + hinge.point[2],
      ));
      this.pivotMarker.position.copy(world);
      this.pivotMarker.updateMatrixWorld(true);
      const gizmo = this.ensurePivotGizmo();
      this.pivotGizmoTarget = id;
      if (gizmo.object !== this.pivotMarker) gizmo.attach(this.pivotMarker);
    }
    // The part's own gizmo steps aside while the pivot gizmo is in use, or
    // the two would sit on top of each other.
    const suppress = wanted;
    if (this.mainGizmoSuppressed !== suppress) {
      this.mainGizmoSuppressed = suppress;
      this.attachGizmo();
    }
  }

  private mainGizmoSuppressed = false;

  private updateHingeLine() {
    const id = this.selectedIds.length === 1 ? this.selectedIds[0] : null;
    const node = id ? findNode(this.lastNodes, id) : null;
    const obj = id ? (this.assemblyGroups.get(id) ?? this.parts.get(id)?.group) : null;
    const hinge = node?.hinge;
    this.syncPivotGizmo(id, node ?? null, obj ?? null);
    if (!node || !obj || !hinge) {
      if (this.hingeLine) {
        this.scene.remove(this.hingeLine);
        this.hingeLine.geometry.dispose();
        (this.hingeLine.material as THREE.Material).dispose();
        this.hingeLine = null;
      }
      return;
    }
    const parent = obj.parent ?? this.scene;
    parent.updateWorldMatrix(true, false);
    const pivotLocal = new THREE.Vector3(
      node.position[0] + hinge.point[0],
      node.position[1] + hinge.point[1],
      node.position[2] + hinge.point[2],
    );
    const axis = new THREE.Vector3(...hinge.axis).normalize();
    // Long enough to read against the part, short enough not to dominate.
    obj.updateWorldMatrix(true, true);
    const size = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
    const half = Math.max(20, Math.max(size.x, size.y, size.z) * 0.6);
    const a = parent.localToWorld(pivotLocal.clone().addScaledVector(axis, -half));
    const b = parent.localToWorld(pivotLocal.clone().addScaledVector(axis, half));
    if (!this.hingeLine) {
      const material = new THREE.LineBasicMaterial({ color: 0xf59e0b, depthTest: false, transparent: true });
      this.hingeLine = new THREE.Line(new THREE.BufferGeometry(), material);
      this.hingeLine.renderOrder = 50;
      this.hingeLine.frustumCulled = false;
      this.scene.add(this.hingeLine);
    }
    this.hingeLine.geometry.setFromPoints([a, b]);
  }

  private applyPlacements() {
    const activeAssemblyIds = new Set<string>();

    // Compute overall scene centroid for free-standing parts explosion
    const sceneCentroid = new THREE.Vector3();
    let scenePartCount = 0;
    for (const node of this.lastNodes) {
      sceneCentroid.add(new THREE.Vector3(...node.position));
      scenePartCount++;
    }
    if (scenePartCount > 0) {
      sceneCentroid.divideScalar(scenePartCount);
    }

    for (const node of this.lastNodes) {
      if (isGroup(node) && node.op === "assembly") {
        activeAssemblyIds.add(node.id);
        let groupObj = this.assemblyGroups.get(node.id);
        if (!groupObj) {
          groupObj = new THREE.Group();
          groupObj.name = `Assembly-${node.id}`;
          this.scene.add(groupObj);
          this.assemblyGroups.set(node.id, groupObj);
        }

        // Only update transform if gizmo isn't actively dragging this group
        const isGizmoDraggingGroup = this.gizmo.dragging && (
          this.gizmo.object === groupObj ||
          (this.multiGizmoDrag !== null && this.selectedIds.includes(node.id))
        );
        if (!isGizmoDraggingGroup) {
          if (!this.grab?.active || !this.grab.items.some((item) => item.id === node.id)) {
            groupObj.position.set(...node.position);
            groupObj.rotation.set(node.rotation[0] * DEG, node.rotation[1] * DEG, node.rotation[2] * DEG);
            groupObj.scale.set(...node.scale);
            this.applyHinge(groupObj, node);
          }
        }

        // Compute assembly local centroid for child explosion
        const childCentroid = new THREE.Vector3();
        if (node.children.length > 0) {
          for (const child of node.children) {
            childCentroid.add(new THREE.Vector3(...child.position));
          }
          childCentroid.divideScalar(node.children.length);
        }

        let childIdx = 0;
        for (const child of node.children) {
          const childView = this.parts.get(child.id);
          if (!childView) continue;
          if (childView.group.parent !== groupObj) {
            groupObj.add(childView.group);
          }
          childView.group.rotation.set(child.rotation[0] * DEG, child.rotation[1] * DEG, child.rotation[2] * DEG);
          childView.group.scale.fromArray(child.scale);
          const rotatedPivot = childView.pivot.clone().applyEuler(childView.group.rotation);
          childView.group.position.set(
            child.position[0] + rotatedPivot.x,
            child.position[1] + rotatedPivot.y,
            child.position[2] + rotatedPivot.z,
          );
          this.applyHinge(childView.group, child);

          // Apply assembly explode displacement outward from childCentroid
          if (this.explodeAmount > 0 && node.children.length > 1) {
            const childPos = new THREE.Vector3(...child.position);
            const disp = childPos.clone().sub(childCentroid);
            if (disp.lengthSq() < 1e-4) {
              const sign = childIdx % 2 === 0 ? 1 : -1;
              disp.set(0, 0, sign * 25 * (Math.floor(childIdx / 2) + 1));
            }
            const dist = disp.length();
            const dir = disp.normalize();
            const explodeOffset = dir.multiplyScalar(Math.max(35, dist * 1.6) * this.explodeAmount);
            childView.group.position.add(explodeOffset);
          }

          childView.isHole = child.isHole;
          childIdx++;
        }
      } else {
        const view = this.parts.get(node.id);
        if (!view) continue;
        if (view.group.parent !== this.scene) {
          this.scene.add(view.group);
        }
        const isGizmoDraggingView = this.gizmo.dragging && (
          this.gizmo.object === view.group ||
          (this.multiGizmoDrag !== null && this.selectedIds.includes(node.id))
        );
        if (isGizmoDraggingView) continue;
        if (this.grab?.active && this.grab.items.some((item) => item.id === node.id)) continue;
        if (this.pendingScaleBake.has(node.id)) continue;

        view.group.rotation.set(node.rotation[0] * DEG, node.rotation[1] * DEG, node.rotation[2] * DEG);
        view.group.scale.fromArray(node.scale);
        const rotatedPivot = view.pivot.clone().applyEuler(view.group.rotation);
        view.group.position.set(
          node.position[0] + rotatedPivot.x,
          node.position[1] + rotatedPivot.y,
          node.position[2] + rotatedPivot.z,
        );
        this.applyHinge(view.group, node);
        const previewing = this.pushPullDrag ?? this.pushPullPending ??
          (this.typedPreview?.snapshot ? { id: this.typedPreview.id, originalPivot: this.typedPreview.snapshot.originalPivot } : null);
        if (previewing?.id === node.id) {
          view.group.position.sub(this.pivotDrift(view, previewing.originalPivot, view.pivot));
        }

        // Apply scene explode displacement outward from sceneCentroid
        if (this.explodeAmount > 0 && this.lastNodes.length > 1) {
          const nodePos = new THREE.Vector3(...node.position);
          const disp = nodePos.clone().sub(sceneCentroid);
          if (disp.lengthSq() < 1e-4) {
            disp.set(0, 0, 30);
          }
          const dist = disp.length();
          const dir = disp.normalize();
          const explodeOffset = dir.multiplyScalar(Math.max(40, dist * 1.5) * this.explodeAmount);
          view.group.position.add(explodeOffset);
        }

        view.isHole = node.isHole;
      }
    }

    // Clean up dismantled assembly groups and pivots
    for (const [id, groupObj] of this.assemblyGroups) {
      if (!activeAssemblyIds.has(id)) {
        this.scene.remove(groupObj);
        this.assemblyGroups.delete(id);
        const pivot = this.assemblyPivots.get(id);
        if (pivot) {
          this.scene.remove(pivot);
          this.assemblyPivots.delete(id);
        }
      }
    }

    this.updateHingeLine();
  }

  /** Ids hidden with the eye icon, counting every node inside a hidden Group: a
   *  Group is hidden by switching off its container, which says nothing about
   *  the visibility flags of the parts drawn inside it. */
  private hiddenIds(): Set<string> {
    const hidden = new Set<string>();
    const visit = (nodes: SceneNode[], inherited: boolean) => {
      for (const node of nodes) {
        const isHidden = inherited || !!node.hidden;
        if (isHidden) hidden.add(node.id);
        if (isGroup(node)) visit(node.children, isHidden);
      }
    };
    visit(this.lastNodes, false);
    return hidden;
  }

  private applyMaterials() {
    const hiddenByTree = this.hiddenIds();
    for (const [id, view] of this.parts) {
      const isDirectlySelected = this.selectedIds.includes(id);
      const isPlacementSource = this.surfacePlacement?.source === id && !this.surfacePlacement.attachment;
      const node = findNode(this.lastNodes, id);
      const isParentGroupSelected = this.selectedIds.some((sId) => {
        const p = findNode(this.lastNodes, sId);
        if (!p || !isGroup(p)) return false;
        const containsChild = (g: GroupNode): boolean =>
          g.children.some((c) => c.id === id || (isGroup(c) && containsChild(c)));
        return containsChild(p);
      });
      const isChildSelected = !!(node && isGroup(node) && node.children.some((c) => this.selectedIds.includes(c.id)));
      const sel = isDirectlySelected || isParentGroupSelected || isChildSelected || isPlacementSource;

      if (node) {
        view.lastColor = resolveNodeColor(node);
        view.lastTransparent = resolveNodeTransparent(node);
      }
      // Fall back to how it last looked, not to the default: see lastColor.
      const color = view.lastColor ?? resolveNodeColor(node);
      const transparent = view.lastTransparent ?? resolveNodeTransparent(node);

      // Index 1 (faceHighlight) is picked per-triangle-group by the geometry's
      // own .groups, set via highlightFace()/clearFaceHover() below — this
      // array is what makes that actually render as anything other than the
      // base material (a BufferGeometry's .groups are ignored entirely unless
      // .material is an array).
      const isOutlined = this.wireframe === "outlined";
      const isWire = isOutlined || this.wireframe === "edges" || this.wireframe === "mesh" || this.wireframe === "xray";
      const isEdgesOnly = this.wireframe === "edges";
      const isMesh = this.wireframe === "mesh";
      const isXray = this.wireframe === "xray";
      const isTransparentMode = this.wireframe === "transparent";

      if (isOutlined) {
        // Exactly Transparent view's clean CAD lines, with face opacity
        // reduced all the way to zero and no depth mask hiding rear lines.
        const sphereBase = node?.type === "object"
          ? node.kind === "sphere"
          : node?.type === "edit" && node.base.type === "object" && node.base.kind === "sphere";
        // The contour shader is only needed for a sphere, whose B-Rep has no
        // silhouette edge. On planar faces viewed edge-on it can become a
        // broad band, so ordinary edged solids keep a fully invisible mesh.
        view.mesh.material = [sphereBase ? MATERIALS.outlineSurface : MATERIALS.outlineInvisible, MATERIALS.faceHighlight];
        view.mesh.renderOrder = 0;
      } else if (isEdgesOnly) {
        // Clean CAD B-Rep edges: occluder hides back lines, mesh is invisible to color (writes depth/raycasts)
        view.mesh.material = [
          MATERIALS.wireOccluder,
          MATERIALS.faceHighlight,
        ];
        view.mesh.renderOrder = 0;
      } else if (isMesh || isXray) {
        // Tessellated mesh: triangle edges drawn
        view.mesh.material = [
          sel ? MATERIALS.wireMeshSelected : MATERIALS.wireMesh,
          MATERIALS.faceHighlight,
        ];
        view.mesh.renderOrder = 0;
      } else if (view.isHole) {
        view.mesh.material = [sel ? MATERIALS.holeSelected : MATERIALS.hole, MATERIALS.faceHighlight];
        // Draw after opaque solids while still respecting their depth.
        view.mesh.renderOrder = 2;
      } else {
        const isPlacementTarget = Boolean(
          this.placementTransparentId && (
            id === this.placementTransparentId ||
            (() => {
              const p = findNode(this.lastNodes, this.placementTransparentId);
              if (!p || !isGroup(p)) return false;
              const containsChild = (g: GroupNode): boolean =>
                g.children.some((c) => c.id === id || (isGroup(c) && containsChild(c)));
              return containsChild(p);
            })()
          )
        );
        const isTrans = isTransparentMode || transparent || this.joineryTransparentIds.has(id) || this.hollowTransparentId === id || this.faceResizeDragPartId === id || isPlacementTarget;
        const mat = this.getSolidMaterial(color, sel, isTrans);
        view.mesh.material = [mat, this.hollowPreviewId === id ? mat : MATERIALS.faceHighlight];
        view.mesh.renderOrder = isTrans ? 1 : 0;
      }
      const wireBase = isOutlined
        ? sel
          ? MATERIALS.wireSelected
          : MATERIALS.wire
        : isWire
        ? sel
          ? MATERIALS.wireOnlySelected
          : MATERIALS.wireOnly
        : sel
          ? MATERIALS.wireSelected
          : MATERIALS.wire;
      view.wire.material = [wireBase, MATERIALS.edgeHighlight];
      // A crease line sits exactly on the surface it borders. For an OCCT
      // part its edge tessellation comes from an independent pass over the
      // analytic curve, so it rarely lands on the exact same float as the
      // face mesh and depth-tests past it by accident. A manifold-tessellated
      // part's edge is built from the very same vertices as its faces —
      // truly coincident — and at equal depth, WHICHEVER of the two draws
      // second simply overwrites the other; the tie is otherwise decided by
      // material/object id, not by which one a person would want on top.
      // Ordering the wire strictly after its own mesh, every time, makes
      // "the line wins" the rule instead of an accident of the OCCT case.
      view.wire.renderOrder = view.mesh.renderOrder + 1;

      const hasActiveResult = this.showResult && !!this.resultView;
      view.occluder.visible = (isEdgesOnly || isMesh) && !hasActiveResult;
      // The eye icon in the Objects panel. A node nested in a group has no
      // ScenePart of its own (see toSpec in App.tsx), so this only ever
      // fires for a TOP-LEVEL id — exactly the case where hiding can be a
      // free visibility toggle rather than a kernel rebuild.
      // Hidden itself, or inside a hidden Group: the part inside a hidden Group
      // is drawn through its container, so it stayed pickable (clickable,
      // draggable, a snap target) while nothing of it showed.
      const hiddenByUser = hiddenByTree.has(id);
      if (hasActiveResult) {
        // Ghost the original part — still visible as a faint translucent
        // silhouette so the user can see what the merged result was built from.
        view.mesh.material = [MATERIALS.resultGhost, MATERIALS.faceHighlight];
        view.mesh.renderOrder = 3; // draw after the solid result
        view.wire.visible = false;
        view.group.visible = !hiddenByUser;
      } else {
        // A Shape Builder session replaces the sources with their regions;
        // leaving the sources drawn would z-fight the very geometry that came
        // out of them, and the two coincident surfaces stripe against each
        // other as the camera moves.
        view.group.visible = !this.cellViews.size && !hiddenByUser;
        // Every material list above is [surface, selected face]; the hover
        // colour rides along as the third entry (see updateFaceHover).
        if (Array.isArray(view.mesh.material) && view.mesh.material.length === 2) {
          view.mesh.material = [...view.mesh.material, MATERIALS.faceHover];
        }
        // "Hide lines" is for the shaded view only. The wireframe styles are
        // nothing but lines, and the edge tool needs them to pick from.
        const hideLines = this.hideAllLines || (!!node && resolveNodeHideLines(node));
        view.wire.visible = isPlacementSource || !(hideLines && !isWire && !isEdgesOnly && this.toolMode !== "edge");
        view.mesh.visible = view.displayMesh === null || this.displayQuality !== "draft";
        if (view.displayMesh) view.displayMesh.visible = this.displayQuality === "draft";
      }
      drawHeavyPartsInOneCall(view.mesh, view.wire);
    }
    this.applyCutDiscardClipping();
    for (const [id, groupObj] of this.assemblyGroups) {
      const node = findNode(this.lastNodes, id);
      groupObj.visible = !node?.hidden;
    }
    if (this.resultView) {
      this.resultView.group.visible = this.showResult;
      if (this.wireframe === "outlined") {
        this.resultView.mesh.material = [MATERIALS.outlineInvisible, MATERIALS.faceHighlight];
        this.resultView.wire.material = MATERIALS.wire;
        this.resultView.wire.visible = true;
        this.resultView.occluder.visible = false;
      } else if (this.wireframe === "edges") {
        this.resultView.mesh.material = [MATERIALS.wireOccluder, MATERIALS.faceHighlight];
        this.resultView.wire.material = MATERIALS.wireOnly;
        this.resultView.wire.visible = true;
        this.resultView.occluder.visible = true;
      } else if (this.wireframe === "mesh" || this.wireframe === "xray") {
        this.resultView.mesh.material = [MATERIALS.wireMesh, MATERIALS.faceHighlight];
        this.resultView.wire.material = MATERIALS.wireOnly;
        this.resultView.wire.visible = true;
        this.resultView.occluder.visible = this.wireframe === "mesh";
      } else if (this.wireframe === "transparent") {
        this.resultView.mesh.material = [MATERIALS.resultGhost, MATERIALS.faceHighlight];
        this.resultView.wire.material = MATERIALS.wire;
        this.resultView.wire.visible = true;
        this.resultView.occluder.visible = false;
      } else {
        this.resultView.mesh.material = [MATERIALS.result, MATERIALS.faceHighlight];
        this.resultView.wire.material = MATERIALS.wire;
        this.resultView.wire.visible = true;
        this.resultView.occluder.visible = false;
      }
      drawHeavyPartsInOneCall(this.resultView.mesh, this.resultView.wire);
    }
    this.restoreSelectedFaceHighlight();
    this.updateResizeOverlay();
    this.updateAlignOverlay();
    this.updatePushPullOverlay();
    this.updateMoveReadout();
  }

  /** Draws a TinkerCAD-style bounds cage, eight corner handles, and editable
   * world-size readouts around the actively selected object(s). */
  private updateResizeOverlay() {
    const selectedObjects: THREE.Object3D[] = [];
    for (const id of this.selectedIds) {
      const g = this.assemblyGroups.get(id);
      if (g) {
        selectedObjects.push(g);
      } else {
        const v = this.parts.get(id);
        if (v && v.group.visible) selectedObjects.push(v.group);
      }
    }
    const visible =
      this.toolMode === "select" && !this.selectedFace && selectedObjects.length > 0 &&
      !this.showResult && !this.selectionLocked();
    this.resizeBox.visible = visible;
    this.resizeHandles.visible = visible;
    this.dimensionEdges.visible = false;
    for (const pill of this.dimensionPills) pill.style.display = "none";
    if (!visible) {
      if (this.resizeHoverIndex >= 0) {
        const handle = this.resizeHandleMeshes[this.resizeHoverIndex];
        handle.material = handle.userData.baseMaterial as THREE.Material;
        this.resizeHoverIndex = -1;
        for (const pill of this.dimensionPills) pill.classList.remove("hover");
      }
      for (const badge of this.cornerBadges) badge.style.display = "none";
      return;
    }

    const box = new THREE.Box3();
    for (const obj of selectedObjects) {
      obj.updateWorldMatrix(true, true);
      box.expandByObject(obj);
    }
    this.resizeBox.box.copy(box);
    this.resizeBox.updateMatrixWorld(true);

    const { min, max } = box;
    const centre = box.getCenter(new THREE.Vector3());
    let at = 0;
    for (const x of [min.x, max.x]) {
      for (const y of [min.y, max.y]) {
        for (const z of [min.z, max.z]) this.resizeHandleMeshes[at++].position.set(x, y, z);
      }
    }
    // Black one-axis handles sit at the middle of the four bottom edges,
    // matching TinkerCAD's resize controls. The final pair controls height.
    // The left/right (width) pair stands at mid-height on the side faces
    // instead: in a front or back view the bottom-edge spot is exactly where
    // the bottom corners are, so the corner took every grab and there was no
    // handle to stretch the width on its own.
    this.resizeHandleMeshes[8].position.set(min.x, centre.y, centre.z);
    this.resizeHandleMeshes[9].position.set(max.x, centre.y, centre.z);
    // The depth (Y) pair sits on the middle of the two bottom edges — unless the
    // view looks along X (a side or right/left view). There those edge middles
    // land exactly on the bottom corners, the corner handles take every grab,
    // and nothing is left to stretch the depth on its own: a flat board seen
    // from the side showed no handle at either end. Then they stand at
    // mid-height on the ±Y faces instead, the same fix the width pair got.
    const lookDirection = centre.clone().sub(this.camera.position).normalize();
    const depthHandleZ = Math.abs(lookDirection.x) > 0.85 ? centre.z : min.z;
    this.resizeHandleMeshes[10].position.set(centre.x, min.y, depthHandleZ);
    this.resizeHandleMeshes[11].position.set(centre.x, max.y, depthHandleZ);
    this.resizeHandleMeshes[12].position.set(centre.x, centre.y, min.z);
    this.resizeHandleMeshes[13].position.set(centre.x, centre.y, max.z);
    // worldSnapTolerance already converts a fixed SCREEN size into whatever
    // world size currently maps to it — that's what keeps the dot the same
    // number of pixels at any zoom. A `Math.max(0.6, …)` floor used to sit
    // here as a "never too small" guard, but a floor is a WORLD-space
    // minimum: once zoomed in close enough that the true constant-pixel
    // size drops under it, the dot stops shrinking while everything else on
    // screen keeps growing, so it visibly balloons the closer the camera
    // gets. MIN_HANDLE_WORLD only guards the literal-zero case (camera at
    // the target), not a "keep it visible" floor.
    const handleSize = Math.max(MIN_HANDLE_WORLD, this.screenWorldSize(centre, 0.9));
    for (let i = 0; i < this.resizeHandleMeshes.length; i++) {
      const handle = this.resizeHandleMeshes[i];
      handle.userData.baseScale = handleSize;
      handle.scale.setScalar(handleSize * (i === this.resizeHoverIndex ? HOVER_GROW : 1));
    }

    const size = box.getSize(new THREE.Vector3());
    // Each readout measures ONE specific edge; drawing that edge in the same
    // colour as its pill is what makes three numbers over one model readable.
    // The three chosen edges meet end to end at two corners, so together they
    // trace a single path across the cage rather than looking scattered.
    // Stood off the cage rather than drawn along it. Laid on top of the teal
    // edge a 1px coloured line is nearly invisible (WebGL will not thicken
    // it), and it reads as part of the selection box instead of as a
    // measurement. Offsetting turns each into a dimension line clear of the
    // model, and takes its pill off the object with it. The gap is derived
    // from the same screen-space helper the handles size themselves by, so it
    // stays constant on screen at any zoom.
    const gap = Math.max(1, this.screenWorldSize(centre, 2.1));
    // The lines go on whichever sides of the cage face the camera, re-chosen
    // every frame as it orbits. Fixed to the -Y and +X sides, they were only
    // in front from the default view; from anywhere else the width and depth
    // lines ran along the back of the object, behind the thing they measure.
    // The path still runs end to end: width along the near Y side, depth up
    // the near X side, height at the far end of that — a silhouette corner, so
    // the height line never crosses the object either.
    const eye = this.camera.position;
    const nearX = eye.x >= centre.x ? max.x + gap : min.x - gap;
    const nearY = eye.y >= centre.y ? max.y + gap : min.y - gap;
    const farY = eye.y >= centre.y ? min.y - gap : max.y + gap;
    const edges: [THREE.Vector3, THREE.Vector3][] = [
      [new THREE.Vector3(min.x, nearY, min.z), new THREE.Vector3(max.x, nearY, min.z)],
      [new THREE.Vector3(nearX, min.y, min.z), new THREE.Vector3(nearX, max.y, min.z)],
      [new THREE.Vector3(nearX, farY, min.z), new THREE.Vector3(nearX, farY, max.z)],
    ];
    const edgePos = this.dimensionEdges.geometry.getAttribute("position") as THREE.BufferAttribute;
    const edgeCol = this.dimensionEdges.geometry.getAttribute("color") as THREE.BufferAttribute;
    const tint = new THREE.Color();
    let vertex = 0;
    for (let i = 0; i < edges.length; i++) {
      const [a, b] = edges[i];
      const direction = b.clone().sub(a).normalize();
      const perpendicular = i === 0
        ? new THREE.Vector3(0, 1, 0)
        : i === 1
          ? new THREE.Vector3(1, 0, 0)
          : new THREE.Vector3(1, 1, 0).normalize();
      const arrowLength = Math.min(a.distanceTo(b) * 0.12, gap * 0.75);
      const arrowWidth = arrowLength * 0.55;
      const segments: [THREE.Vector3, THREE.Vector3][] = [
        [a, b],
        [a, a.clone().addScaledVector(direction, arrowLength).addScaledVector(perpendicular, arrowWidth)],
        [a, a.clone().addScaledVector(direction, arrowLength).addScaledVector(perpendicular, -arrowWidth)],
        [b, b.clone().addScaledVector(direction, -arrowLength).addScaledVector(perpendicular, arrowWidth)],
        [b, b.clone().addScaledVector(direction, -arrowLength).addScaledVector(perpendicular, -arrowWidth)],
      ];
      tint.setHex(AXIS_COLOR_HEX[i]);
      for (const [from, to] of segments) {
        edgePos.setXYZ(vertex, from.x, from.y, from.z);
        edgeCol.setXYZ(vertex++, tint.r, tint.g, tint.b);
        edgePos.setXYZ(vertex, to.x, to.y, to.z);
        edgeCol.setXYZ(vertex++, tint.r, tint.g, tint.b);
      }
    }
    edgePos.needsUpdate = true;
    edgeCol.needsUpdate = true;
    this.dimensionEdges.geometry.computeBoundingSphere();

    const rect = this.renderer.domElement.getBoundingClientRect();
    const values = [size.x, size.y, size.z];
    const isSingle = this.selectedIds.length === 1;
    const singleNode = isSingle ? findNode(this.lastNodes, this.selectedIds[0]) : null;

    for (let i = 0; i < this.dimensionInputs.length; i++) {
      // Treat the value as part of the dimension line: exactly centred on its
      // midpoint, with the label's flat background creating a clean break in
      // the line. The line itself is already stood clear of the resize cage,
      // so this stays away from handles without looking like a floating card.
      const projectedA = edges[i][0].clone().project(this.camera);
      const projectedB = edges[i][1].clone().project(this.camera);
      const p = projectedA.clone().lerp(projectedB, 0.5);
      const labelPosition = new THREE.Vector2(
        ((p.x + 1) / 2) * rect.width,
        ((1 - p.y) / 2) * rect.height,
      );
      const aScreen = new THREE.Vector2(
        ((projectedA.x + 1) / 2) * rect.width,
        ((1 - projectedA.y) / 2) * rect.height,
      );
      const bScreen = new THREE.Vector2(
        ((projectedB.x + 1) / 2) * rect.width,
        ((1 - projectedB.y) / 2) * rect.height,
      );
      let labelAngle = Math.atan2(bScreen.y - aScreen.y, bScreen.x - aScreen.x) / DEG;
      // Dimension text follows the projected measurement line, but is always
      // read left-to-right/upward rather than being allowed to turn upside
      // down as the camera passes around the opposite side of the object.
      if (labelAngle > 90) labelAngle -= 180;
      else if (labelAngle < -90) labelAngle += 180;
      const input = this.dimensionInputs[i];
      if (document.activeElement !== input) {
        input.value = formatLength(values[i], this.displayUnit, this.decimalPlaces);
        input.style.width = `${Math.max(3.2, input.value.length + 0.6)}ch`;
      }
      input.dataset.nodeId = singleNode ? singleNode.id : "multi";
      input.dataset.currentSize = String(values[i]);
      const pill = this.dimensionPills[i];
      pill.style.left = `${labelPosition.x}px`;
      pill.style.top = `${labelPosition.y}px`;
      pill.style.transform = `translate(-50%, -50%) rotate(${labelAngle}deg)`;
    }

    // Position corner badges for selected triangle
    const isSingleTriangle =
      isSingle &&
      singleNode?.type === "object" &&
      singleNode?.kind === "triangle";

    if (!isSingleTriangle || !singleNode || singleNode.type !== "object") {
      for (const badge of this.cornerBadges) badge.style.display = "none";
    } else {
      const view = this.parts.get(singleNode.id);
      if (view) {
        try {
          const solved = solveScaledTriangle(singleNode.params, singleNode.scale);
          const rawApex = findApex(singleNode.params, singleNode.params.base ?? 0);
          const b = singleNode.params.base ?? 0;
          const ax = rawApex.x;
          const ay = rawApex.y;
          const thickness = singleNode.params.thickness ?? 5;
          // The kernel re-bases a triangle so the centre of its sharp
          // construction triangle's bounds is the local origin (see
          // fixedXYCentre in kernel/shape.ts). The corners must be shifted the
          // same way, or every badge floats off by half the triangle's size.
          const centre = new THREE.Vector3(
            (Math.min(0, b, ax) + Math.max(0, b, ax)) / 2,
            ay / 2,
            0,
          );
          const localCorners = [
            new THREE.Vector3(0, 0, thickness),
            new THREE.Vector3(b, 0, thickness),
            new THREE.Vector3(ax, ay, thickness),
          ].map((corner) => corner.sub(centre).sub(view.pivot));

          const lockFlags = [
            !!singleNode.params.lockAngleLeft,
            !!singleNode.params.lockAngleRight,
            !!singleNode.params.lockAngleApex,
          ];
          const angleValues = [
            solved.angles.left,
            solved.angles.right,
            solved.angles.apex,
          ];
          const names = ["Left", "Right", "Apex"];

          view.group.updateWorldMatrix(true, true);

          for (let i = 0; i < 3; i++) {
            const worldPoint = localCorners[i].clone().applyMatrix4(view.group.matrixWorld);
            const screenP = worldPoint.project(this.camera);

            if (screenP.z > 1) {
              this.cornerBadges[i].style.display = "none";
              continue;
            }

            const badge = this.cornerBadges[i];
            const isLocked = lockFlags[i];
            badge.innerHTML = `
              <span class="corner-dot dot-${i}"></span>
              <span class="corner-name">${names[i]}</span>
              <span class="corner-angle">${angleValues[i].toFixed(1)}°</span>
              ${isLocked ? '<span class="corner-lock">🔒</span>' : ""}
            `;
            badge.className = `triangle-corner-badge ${isLocked ? "locked" : ""}`;
            badge.style.display = "flex";
            badge.style.left = `${((screenP.x + 1) / 2) * rect.width}px`;
            badge.style.top = `${((1 - screenP.y) / 2) * rect.height}px`;
          }
        } catch {
          for (const badge of this.cornerBadges) badge.style.display = "none";
        }
      } else {
        for (const badge of this.cornerBadges) badge.style.display = "none";
      }
    }
    this.updateDimensionVisibility(
      this.resizeDrag?.handleIndex ??
      (this.dimensionPinnedHandleIndex >= 0 ? this.dimensionPinnedHandleIndex : this.resizeHoverIndex),
    );
  }

  private updateDimensionVisibility(handleIndex: number) {
    const active = this.resizeHandles.visible && handleIndex >= 0;
    this.dimensionEdges.visible = active;
    if (!active) {
      this.dimensionEdges.geometry.setDrawRange(0, 0);
      for (const pill of this.dimensionPills) pill.style.display = "none";
      return;
    }
    // The three readouts and their lines are laid out on the WORLD axes
    // (the cage is a world box and the pills read its world size), so the one
    // to show is the one along the handle's own world direction: left/right
    // = width, front/back = depth, bottom/top = height. It used to be worked
    // out from the part's LOCAL axes, which only agrees with the world while
    // the part is unrotated — on a turned board the drag showed some other
    // dimension, and dragging the bottom handle did not show the height.
    let axis: number | null = null;
    if (handleIndex >= 8) axis = Math.floor((handleIndex - 8) / 2);
    this.dimensionEdges.geometry.setDrawRange(axis === null ? 0 : axis * 10, axis === null ? 30 : 10);
    for (let i = 0; i < this.dimensionPills.length; i++) {
      this.dimensionPills[i].style.display = axis === null || axis === i ? "flex" : "none";
    }
  }

  /**
   * The resize handle under a screen point, by screen distance. Handles that
   * land on the same spot in the current view are told apart by which one can
   * actually MOVE there: in an orthographic front view the height handle (bottom
   * centre) and both depth handles (front and back bottom edge) all project to
   * one pixel, and the depth handle, which slides along the view direction and
   * so does nothing on screen, used to win, so the bottom point "did not work".
   * A handle's reach is how far a step along its own direction travels on
   * screen; the largest wins, and corners (free in every direction) win ties.
   */
  private pickResizeHandle(clientX: number, clientY: number): { index: number; distance: number } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const distances: number[] = [];
    let best = Infinity;
    for (let i = 0; i < this.resizeHandleMeshes.length; i++) {
      const p = this.resizeHandleMeshes[i].position.clone().project(this.camera);
      const x = rect.left + ((p.x + 1) / 2) * rect.width;
      const y = rect.top + ((1 - p.y) / 2) * rect.height;
      const d = Math.hypot(clientX - x, clientY - y);
      distances.push(d);
      if (d < best) best = d;
    }
    if (!Number.isFinite(best)) return { index: -1, distance: Infinity };
    let index = -1;
    let bestReach = -Infinity;
    for (let i = 0; i < distances.length; i++) {
      if (distances[i] > best + 2) continue;
      let reach = Infinity;
      if (i >= 8) {
        const dir = new THREE.Vector3(
          i === 8 ? -1 : i === 9 ? 1 : 0,
          i === 10 ? -1 : i === 11 ? 1 : 0,
          i === 12 ? -1 : i === 13 ? 1 : 0,
        );
        const from = this.resizeHandleMeshes[i].position;
        const a = from.clone().project(this.camera);
        const b = from.clone().addScaledVector(dir, 100).project(this.camera);
        reach = Math.hypot((b.x - a.x) * rect.width, (b.y - a.y) * rect.height);
      }
      if (reach > bestReach) { bestReach = reach; index = i; }
    }
    return { index, distance: distances[index] };
  }

  /** TinkerCAD-style hover state for the eight corner resize points. Besides
   * making the active point unmistakable, it calls attention to the three
   * live size readouts without starting a resize gesture. Applies to both
   * corner points and the six dark-blue single-axis handles. */
  private updateResizeHover(e: PointerEvent) {
    let next = -1;
    if (this.resizeHandles.visible && this.toolMode === "select") {
      const hit = this.pickResizeHandle(e.clientX, e.clientY);
      if (hit.distance < 16) next = hit.index;
    }
    if (next === this.resizeHoverIndex) return;
    if (this.resizeHoverIndex >= 0) {
      const old = this.resizeHandleMeshes[this.resizeHoverIndex];
      old.material = old.userData.baseMaterial as THREE.Material;
      old.scale.setScalar(old.userData.baseScale ?? 1);
    }
    this.resizeHoverIndex = next;
    if (next >= 0) {
      const handle = this.resizeHandleMeshes[next];
      handle.material = this.resizeHoverMaterial;
      handle.scale.setScalar((handle.userData.baseScale ?? 1) * HOVER_GROW);
    }
    for (const pill of this.dimensionPills) pill.classList.toggle("hover", next >= 0);
    this.updateDimensionVisibility(
      this.resizeDrag?.handleIndex ??
      (this.dimensionPinnedHandleIndex >= 0 ? this.dimensionPinnedHandleIndex : next),
    );
    this.renderer.domElement.style.cursor = next < 0 ? "" : next < 8 ? "nwse-resize" : "pointer";
  }

  /** Cage with TinkerCAD-style min/centre/max dots — around the pair's
   *  combined extent normally, but around just the Exact Spacing panel's
   *  fixed object when one is designated. Dots positioned off the combined
   *  box put "align to this object's own edge" out of reach the moment the
   *  OTHER object happened to stick out further — there was no dot left
   *  sitting on the fixed object at all for that axis, only on whichever
   *  object was currently the extreme. Since a fixed object is exactly what
   *  alignMoves already targets instead of the union, the dots now show
   *  where that reference actually is, not the union's own extent. */
  private updateAlignOverlay() {
    const entries = this.alignTargets()
      .map((id): { id: string; obj: THREE.Group | undefined; view: PartView | undefined } => {
        const g = this.assemblyGroups.get(id);
        if (g) return { id, obj: g, view: undefined };
        const v = this.parts.get(id);
        return { id, obj: v?.group, view: v };
      })
      .filter((item): item is { id: string; obj: THREE.Group; view: PartView | undefined } =>
        !!item.obj && item.obj.visible && !this.isLocked(item.id)
      );
    const visible = this.toolMode === "align" && entries.length >= 2 && !this.showResult;
    this.alignBox.visible = visible;
    this.alignHandles.visible = visible;
    if (!visible) {
      if (this.alignHoverIndex >= 0 && this.alignHandleMeshes[this.alignHoverIndex]) {
        const handle = this.alignHandleMeshes[this.alignHoverIndex];
        handle.material = handle.userData.baseMaterial as THREE.Material;
        this.alignHoverIndex = -1;
      }
      this.clearAlignPreview();
      return;
    }

    for (const { obj } of entries) obj.updateWorldMatrix(true, true);
    const union = new THREE.Box3();
    for (const { obj } of entries) union.expandByObject(obj);

    if (this.alignSubMode === "box") {
      this.alignDragArrow.visible = false;
      const fixedEntry = entries.find((e) => e.id === this.alignFixedId);
      const box = fixedEntry ? new THREE.Box3().setFromObject(fixedEntry.obj) : union;
      this.alignBox.box.copy(box);
      this.alignBox.updateMatrixWorld(true);

      this.ensureAlignHandleCount(9);
      const centre = box.getCenter(new THREE.Vector3());
      const offset = Math.max(2, this.screenWorldSize(centre, 3.2));
      const anchors = (min: number, mid: number, max: number) => [min, mid, max];
      const xs = anchors(box.min.x, centre.x, box.max.x);
      const ys = anchors(box.min.y, centre.y, box.max.y);
      const zs = anchors(box.min.z, centre.z, box.max.z);

      let idx = 0;
      for (let i = 0; i < 3; i++) {
        const h = this.alignHandleMeshes[idx++];
        h.visible = true;
        h.position.set(xs[i], box.min.y - offset, box.min.z);
        h.userData.alignType = "box";
        h.userData.alignAxis = 0;
        h.userData.alignAnchor = i === 0 ? "min" : i === 1 ? "center" : "max";
        (h.userData.baseMaterial as THREE.MeshBasicMaterial).color.setHex(i === 1 ? 0x222a30 : 0x87939a);
      }
      for (let i = 0; i < 3; i++) {
        const h = this.alignHandleMeshes[idx++];
        h.visible = true;
        h.position.set(box.min.x - offset, ys[i], box.min.z);
        h.userData.alignType = "box";
        h.userData.alignAxis = 1;
        h.userData.alignAnchor = i === 0 ? "min" : i === 1 ? "center" : "max";
        (h.userData.baseMaterial as THREE.MeshBasicMaterial).color.setHex(i === 1 ? 0x222a30 : 0x87939a);
      }
      for (let i = 0; i < 3; i++) {
        const h = this.alignHandleMeshes[idx++];
        h.visible = true;
        h.position.set(box.max.x + offset, box.max.y, zs[i]);
        h.userData.alignType = "box";
        h.userData.alignAxis = 2;
        h.userData.alignAnchor = i === 0 ? "min" : i === 1 ? "center" : "max";
        (h.userData.baseMaterial as THREE.MeshBasicMaterial).color.setHex(i === 1 ? 0x222a30 : 0x87939a);
      }
      for (; idx < this.alignHandleMeshes.length; idx++) {
        this.alignHandleMeshes[idx].visible = false;
      }

      const handleSize = Math.max(MIN_HANDLE_WORLD, this.screenWorldSize(centre, 0.75));
      for (let i = 0; i < 9; i++) {
        const handle = this.alignHandleMeshes[i];
        handle.userData.baseScale = handleSize;
        handle.scale.setScalar(handleSize * (i === this.alignHoverIndex ? HOVER_GROW : 1));
      }
    } else {
      this.alignBox.box.copy(union);
      this.alignBox.updateMatrixWorld(true);

      const featurePoints = entries.slice(0, 2).map(({ obj, view }) => this.alignFeaturePoints(obj, view));
      const totalHandles = featurePoints.reduce((sum, points) => sum + points.length, 0);
      this.ensureAlignHandleCount(totalHandles);
      let handleIndex = 0;
      for (let objectIndex = 0; objectIndex < 2 && objectIndex < entries.length; objectIndex++) {
        for (let pointIndex = 0; pointIndex < featurePoints[objectIndex].length; pointIndex++) {
          const handle = this.alignHandleMeshes[handleIndex++];
          handle.visible = true;
          handle.position.copy(featurePoints[objectIndex][pointIndex]);
          handle.userData.alignType = "points";
          handle.userData.alignObjectIndex = objectIndex;
          handle.userData.alignPointIndex = pointIndex;
          (handle.userData.baseMaterial as THREE.MeshBasicMaterial).color.setHex(
            objectIndex === 0 ? 0xff8a4c : 0x7c68ee,
          );
        }
      }
      for (; handleIndex < this.alignHandleMeshes.length; handleIndex++) this.alignHandleMeshes[handleIndex].visible = false;

      const handleSize = Math.max(MIN_HANDLE_WORLD, this.screenWorldSize(union.getCenter(new THREE.Vector3()), 0.62));
      for (let i = 0; i < this.alignHandleMeshes.length; i++) {
        const handle = this.alignHandleMeshes[i];
        handle.userData.baseScale = handleSize;
        handle.scale.setScalar(handleSize * (i === this.alignHoverIndex ? HOVER_GROW : 1));
      }
    }
  }

  /** Highlights whichever align dot the pointer is closest to. */
  private updateAlignHover(e: PointerEvent) {
    if (this.alignSubMode === "points" && this.alignPointDrag) {
      this.updateAlignPointDrag(e);
      return;
    }
    let next = -1;
    if (this.alignHandles.visible) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      let nearest = 16;
      const count = this.alignSubMode === "box" ? 9 : this.alignHandleMeshes.length;
      for (let i = 0; i < count && i < this.alignHandleMeshes.length; i++) {
        if (!this.alignHandleMeshes[i].visible) continue;
        const p = this.alignHandleMeshes[i].position.clone().project(this.camera);
        const x = rect.left + ((p.x + 1) / 2) * rect.width;
        const y = rect.top + ((1 - p.y) / 2) * rect.height;
        const distance = Math.hypot(e.clientX - x, e.clientY - y);
        if (distance < nearest) { nearest = distance; next = i; }
      }
    }
    if (next === this.alignHoverIndex) return;
    if (this.alignHoverIndex >= 0 && this.alignHandleMeshes[this.alignHoverIndex]) {
      const old = this.alignHandleMeshes[this.alignHoverIndex];
      old.material = old.userData.baseMaterial as THREE.Material;
      old.scale.setScalar(old.userData.baseScale ?? 1);
    }
    this.alignHoverIndex = next;
    if (next >= 0) {
      const handle = this.alignHandleMeshes[next];
      handle.material = this.alignHoverMaterial;
      handle.scale.setScalar((handle.userData.baseScale ?? 1) * HOVER_GROW);
      if (this.alignSubMode === "box") {
        this.showAlignPreview(handle.userData.alignAxis as AlignAxis, handle.userData.alignAnchor as AlignAnchor);
      }
    } else {
      this.clearAlignPreview();
    }
    if (this.alignHandles.visible) {
      this.renderer.domElement.style.cursor = next < 0 ? "" : "pointer";
    }
  }

  private beginAlign(e: PointerEvent): boolean {
    if (!this.alignHandles.visible) return false;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.alignHandleMeshes, false)[0]?.object as THREE.Mesh | undefined;
    if (!hit || !hit.visible) return false;

    if (this.alignSubMode === "box") {
      this.alignSelection(hit.userData.alignAxis as AlignAxis, hit.userData.alignAnchor as AlignAnchor);
      e.preventDefault();
      return true;
    }

    const objectIndex = hit.userData.alignObjectIndex as number;
    const sourceId = this.selectedIds[objectIndex];
    if (!sourceId) return false;
    this.alignPointDrag = {
      sourceId,
      sourcePoint: hit.position.clone(),
      targetId: null,
      targetPoint: null,
    };
    this.controls.enabled = false;
    this.gizmo.enabled = false;
    this.alignDragArrow.position.copy(hit.position);
    this.alignDragArrow.setLength(0.001, 0.001, 0.001);
    this.alignDragArrow.visible = true;
    this.onDragChange?.(true);
    e.preventDefault();
    return true;
  }

  private updateAlignPointDrag(e: PointerEvent) {
    const drag = this.alignPointDrag;
    if (!drag) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    let nearest: THREE.Mesh | null = null;
    let nearestDistance = 28;
    for (const handle of this.alignHandleMeshes) {
      if (!handle.visible) continue;
      const objectIndex = handle.userData.alignObjectIndex as number;
      if (this.selectedIds[objectIndex] === drag.sourceId) continue;
      const projected = handle.position.clone().project(this.camera);
      const x = rect.left + ((projected.x + 1) / 2) * rect.width;
      const y = rect.top + ((1 - projected.y) / 2) * rect.height;
      const distance = Math.hypot(e.clientX - x, e.clientY - y);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = handle;
      }
    }
    const targetObjectIndex = nearest?.userData.alignObjectIndex as number | undefined;
    drag.targetId = targetObjectIndex === undefined ? null : this.selectedIds[targetObjectIndex] ?? null;
    drag.targetPoint = nearest?.position.clone() ?? null;
    const end = drag.targetPoint ?? this.pointerWorldAtDepth(e, drag.sourcePoint);
    const direction = end.clone().sub(drag.sourcePoint);
    const length = direction.length();
    this.alignDragArrow.position.copy(drag.sourcePoint);
    if (length > 1e-6) {
      this.alignDragArrow.setDirection(direction.normalize());
      this.alignDragArrow.setLength(length, Math.min(length * 0.22, 1.2), Math.min(length * 0.12, 0.55));
    }
    this.clearAlignPreview();
    if (drag.targetPoint) this.showAlignPointPreview(drag.sourceId, drag.targetPoint.clone().sub(drag.sourcePoint));
    for (let index = 0; index < this.alignHandleMeshes.length; index++) {
      const handle = this.alignHandleMeshes[index];
      handle.material = handle === nearest ? this.alignHoverMaterial : handle.userData.baseMaterial as THREE.Material;
    }
  }

  private pointerWorldAtDepth(e: PointerEvent, reference: THREE.Vector3) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const projected = reference.clone().project(this.camera);
    return new THREE.Vector3(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
      projected.z,
    ).unproject(this.camera);
  }

  private showAlignPointPreview(id: string, delta: THREE.Vector3) {
    const view = this.parts.get(id);
    const obj = this.assemblyGroups.get(id) ?? view?.group;
    if (!obj) return;
    if (view?.geom[0]?.faces) {
      const ghost = new THREE.Mesh(view.geom[0].faces, MATERIALS.alignPreview);
      ghost.position.copy(view.group.position).add(delta);
      ghost.rotation.copy(view.group.rotation);
      ghost.scale.copy(view.group.scale);
      ghost.renderOrder = 30;
      this.alignPreviewGroup.add(ghost);
      this.alignPreviewMeshes.push(ghost);
    } else {
      obj.traverse((child) => {
        if ((child as THREE.Mesh).isMesh && child !== this.alignBox) {
          const mesh = child as THREE.Mesh;
          const ghost = new THREE.Mesh(mesh.geometry, MATERIALS.alignPreview);
          ghost.matrixAutoUpdate = false;
          ghost.matrix.copy(mesh.matrixWorld);
          const translation = new THREE.Matrix4().makeTranslation(delta.x, delta.y, delta.z);
          ghost.matrix.premultiply(translation);
          ghost.matrixWorld.copy(ghost.matrix);
          ghost.renderOrder = 30;
          this.alignPreviewGroup.add(ghost);
          this.alignPreviewMeshes.push(ghost);
        }
      });
    }
  }

  private finishAlignPointDrag() {
    const drag = this.alignPointDrag;
    this.alignPointDrag = null;
    this.alignDragArrow.visible = false;
    this.controls.enabled = true;
    this.gizmo.enabled = true;
    this.clearAlignPreview();
    this.onDragChange?.(false);
    if (!drag?.targetId || !drag.targetPoint) return;
    const node = findNode(this.lastNodes, drag.sourceId);
    const obj = this.assemblyGroups.get(drag.sourceId) ?? this.parts.get(drag.sourceId)?.group;
    if (!node || !obj) return;
    const delta = drag.targetPoint.clone().sub(drag.sourcePoint);
    const position: Vec3 = [
      node.position[0] + delta.x,
      node.position[1] + delta.y,
      node.position[2] + delta.z,
    ];
    obj.position.add(delta);
    obj.updateMatrixWorld(true);
    this.onAlignObjects?.([{ id: drag.sourceId, position }]);
    this.updateAlignOverlay();
  }

  private clearAlignPreview() {
    if (!this.alignPreviewMeshes.length) return;
    for (const mesh of this.alignPreviewMeshes) this.alignPreviewGroup.remove(mesh);
    this.alignPreviewMeshes = [];
  }

  /** The move each selected object needs to land on the given align dot —
   *  shared by alignSelection (which applies it) and showAlignPreview
   *  (which only draws it). Only ever returns entries for objects that
   *  would actually move: an object already sitting on the target, or the
   *  fixed anchor object, contributes exactly zero delta and is left out. */
  private alignMoves(axis: AlignAxis, anchor: AlignAnchor): { id: string; obj: THREE.Group; delta: number }[] {
    const selected = this.alignTargets()
      .map((id): { id: string; obj: THREE.Group | undefined; node: SceneNode | null } => ({
        id,
        obj: this.assemblyGroups.get(id) ?? this.parts.get(id)?.group,
        node: findNode(this.lastNodes, id),
      }))
      .filter((item): item is { id: string; obj: THREE.Group; node: SceneNode } => !!item.obj && item.obj.visible && !!item.node);
    if (selected.length < 2) return [];

    for (const { obj } of selected) obj.updateWorldMatrix(true, true);
    const boxes = selected.map(({ obj }) => new THREE.Box3().setFromObject(obj));
    const fixedIndex = this.alignFixedId
      ? selected.findIndex((s) => s.id === this.alignFixedId)
      : -1;
    const reference = fixedIndex >= 0 ? boxes[fixedIndex] : boxes.reduce((all, box) => all.union(box.clone()), new THREE.Box3());
    const target = anchor === "min"
      ? reference.min.getComponent(axis)
      : anchor === "max"
        ? reference.max.getComponent(axis)
        : reference.getCenter(new THREE.Vector3()).getComponent(axis);

    const moves: { id: string; obj: THREE.Group; delta: number }[] = [];
    selected.forEach(({ id, obj }, index) => {
      if (fixedIndex >= 0 && index === fixedIndex) return;
      const box = boxes[index];
      const current = anchor === "min"
        ? box.min.getComponent(axis)
        : anchor === "max"
          ? box.max.getComponent(axis)
          : box.getCenter(new THREE.Vector3()).getComponent(axis);
      const delta = target - current;
      if (Math.abs(delta) < 1e-9) return;
      moves.push({ id, obj, delta });
    });
    return moves;
  }

  alignSelection(axis: AlignAxis, anchor: AlignAnchor) {
    const moves = this.alignMoves(axis, anchor);
    if (!moves.length) return;
    const updates: { id: string; position: Vec3 }[] = [];
    for (const { id, obj, delta } of moves) {
      const node = findNode(this.lastNodes, id);
      if (!node) continue;
      const position = [...node.position] as Vec3;
      position[axis] = Math.round((position[axis] + delta) * 1e6) / 1e6;
      obj.position.setComponent(axis, obj.position.getComponent(axis) + delta);
      obj.updateMatrixWorld(true);
      updates.push({ id, position });
    }
    if (updates.length) this.onAlignObjects?.(updates);
    this.updateAlignOverlay();
  }

  /** Ghosts where the selection would land for one of the panel's Min / Mid /
   *  Max buttons, the way hovering the matching dot does — or clears the
   *  ghost, with `null`. */
  previewAlignSelection(axis: AlignAxis, anchor: AlignAnchor | null) {
    if (anchor === null) this.clearAlignPreview();
    else this.showAlignPreview(axis, anchor);
  }

  private showAlignPreview(axis: AlignAxis, anchor: AlignAnchor) {
    this.clearAlignPreview();
    for (const { id, obj, delta } of this.alignMoves(axis, anchor)) {
      const view = this.parts.get(id);
      if (view?.geom[0]?.faces) {
        const ghost = new THREE.Mesh(view.geom[0].faces, MATERIALS.alignPreview);
        ghost.position.copy(view.group.position).setComponent(axis, view.group.position.getComponent(axis) + delta);
        ghost.rotation.copy(view.group.rotation);
        ghost.scale.copy(view.group.scale);
        ghost.renderOrder = 30;
        this.alignPreviewGroup.add(ghost);
        this.alignPreviewMeshes.push(ghost);
      } else {
        obj.traverse((child) => {
          if ((child as THREE.Mesh).isMesh && child !== this.alignBox) {
            const mesh = child as THREE.Mesh;
            const ghost = new THREE.Mesh(mesh.geometry, MATERIALS.alignPreview);
            ghost.matrixAutoUpdate = false;
            ghost.matrix.copy(mesh.matrixWorld);
            const translation = new THREE.Matrix4().makeTranslation(
              axis === 0 ? delta : 0,
              axis === 1 ? delta : 0,
              axis === 2 ? delta : 0,
            );
            ghost.matrix.premultiply(translation);
            ghost.matrixWorld.copy(ghost.matrix);
            ghost.renderOrder = 30;
            this.alignPreviewGroup.add(ghost);
            this.alignPreviewMeshes.push(ghost);
          }
        });
      }
    }
  }

  /**
   * A point in the kernel's ORIGINAL local frame (what FaceInfo/PushPullOp
   * use) converted to world space, and back. centreGeometry() shifts each
   * part's render geometry by -pivot and compensates on the group, so a
   * kernel-local point p sits at group.matrixWorld * (p - pivot).
   */
  private kernelLocalToWorld(view: PartView, p: Vec3): THREE.Vector3 {
    return new THREE.Vector3(p[0], p[1], p[2]).sub(view.pivot).applyMatrix4(view.group.matrixWorld);
  }

  /** Inverse of kernelLocalToWorld. */
  private worldToKernelLocal(view: PartView, p: Vec3): Vec3 {
    view.group.updateWorldMatrix(true, false);
    const inverse = view.group.matrixWorld.clone().invert();
    return new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(inverse).add(view.pivot).toArray() as Vec3;
  }

  /** Inverse of kernelNormalToWorld. */
  private worldNormalToKernel(view: PartView, n: Vec3): Vec3 {
    const s = view.group.scale;
    const local = new THREE.Vector3(n[0], n[1], n[2])
      .applyQuaternion(view.group.getWorldQuaternion(new THREE.Quaternion()).invert());
    return local.set(local.x * (s.x || 1), local.y * (s.y || 1), local.z * (s.z || 1)).normalize().toArray() as Vec3;
  }

  /**
   * Where push/pull grips a face, in the kernel's local frame. A flat face
   * has one point and one normal for all of it. A curved face (a hole wall,
   * a cylinder side) does not: its FaceInfo point is just some display
   * triangle's centre and its normal belongs to one corner, which pointed
   * the arrow off in a random direction - and for a hole, put it on the
   * axis in mid-air. So a curved face is gripped where it was clicked, with
   * the normal there; that is what armedFace holds for it.
   */
  private pushPullAnchor(partId: string, face: FaceInfo): { point: Vec3; normal: Vec3 } | null {
    if (face.planar) return { point: face.point, normal: face.normal };
    const armed = this.armedFace;
    return armed?.id === partId ? { point: armed.localPoint, normal: armed.localNormal } : null;
  }

  /** The anchor for a curved face at a raycast hit, in the kernel frame. */
  private curvedAnchorAt(view: PartView, hit: { point: Vec3; normal: Vec3 }): { point: Vec3; normal: Vec3 } {
    return { point: this.worldToKernelLocal(view, hit.point), normal: this.worldNormalToKernel(view, hit.normal) };
  }

  /** The display face group nearest a kernel-local point - how a curved
   *  face is found again after a rebuild or preview renumbers the groups. */
  private faceGroupNear(view: PartView, localPoint: Vec3): number {
    const geometry = view.mesh.geometry as THREE.BufferGeometry;
    const position = geometry.getAttribute("position");
    const index = geometry.getIndex();
    if (!position) return -1;
    const target = new THREE.Vector3(localPoint[0], localPoint[1], localPoint[2]).sub(view.pivot);
    const triangles = (index ? index.count : position.count) / 3;
    // Distance to the nearest point ON each triangle, not to its centre: a
    // hole wall is drawn as tall strips whose centres sit halfway down, so a
    // grip near the rim matched the top face's small triangles instead.
    const triangle = new THREE.Triangle();
    const closest = new THREE.Vector3();
    let best = -1;
    let bestDistance = Infinity;
    for (let t = 0; t < triangles; t++) {
      const i = t * 3;
      triangle.a.fromBufferAttribute(position, index ? index.getX(i) : i);
      triangle.b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1);
      triangle.c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2);
      const distance = triangle.closestPointToPoint(target, closest).distanceToSquared(target);
      if (distance < bestDistance) { bestDistance = distance; best = t; }
    }
    return best < 0 ? -1 : getFaceIndex(best, geometry);
  }

  /** Rotation and scale, never translation. A plane's normal transforms by
   *  the inverse transpose (n / s, not n * s), so on a non-uniformly scaled
   *  part this is what keeps the arrow square to the face actually on
   *  screen. Axis-aligned faces — every box face — come out the same either
   *  way; only slanted ones change. */
  private kernelNormalToWorld(view: PartView, n: Vec3): THREE.Vector3 {
    const s = view.group.scale;
    return new THREE.Vector3(n[0] / (s.x || 1), n[1] / (s.y || 1), n[2] / (s.z || 1))
      .applyQuaternion(view.group.getWorldQuaternion(new THREE.Quaternion()))
      .normalize();
  }

  /** A face point and normal as onSelectFace reports them — in the part's own
   *  kernel-local frame — in world space, where a cutting plane lives. Using
   *  them raw put the plane at the wrong spot for any part that is not
   *  sitting at the origin, and pointed it wrong for a rotated one. */
  faceToWorld(id: string, point: Vec3, normal: Vec3): { point: Vec3; normal: Vec3 } | null {
    const view = this.parts.get(id);
    if (!view) return null;
    view.group.updateWorldMatrix(true, false);
    return {
      point: this.kernelLocalToWorld(view, point).toArray() as Vec3,
      normal: this.kernelNormalToWorld(view, normal).toArray() as Vec3,
    };
  }

  /** Visual centre of the exact triangle group the user clicked. CAD face
   * anchors are ideal for replaying an edit, but after earlier modifiers an
   * interior topology point can lie close to another visible side. Handles
   * should follow the rendered face, not expose that implementation detail. */
  private renderedFaceCenter(view: PartView, groupIndex: number, fallback: Vec3): THREE.Vector3 {
    const geometry = view.mesh.geometry as THREE.BufferGeometry;
    const group = geometry.groups[groupIndex];
    const position = geometry.getAttribute("position");
    if (!group || !position || group.count < 1) return this.kernelLocalToWorld(view, fallback);
    const index = geometry.getIndex();
    const centre = new THREE.Vector3();
    let count = 0;
    for (let offset = group.start; offset < group.start + group.count; offset++) {
      const vertex = index ? index.getX(offset) : offset;
      centre.x += position.getX(vertex);
      centre.y += position.getY(vertex);
      centre.z += position.getZ(vertex);
      count++;
    }
    return count ? centre.multiplyScalar(1 / count).applyMatrix4(view.group.matrixWorld) : this.kernelLocalToWorld(view, fallback);
  }

  /**
   * How far a face moves on screen, in world millimetres, per millimetre of
   * push/pull in the kernel's own frame.
   *
   * A node's scale is NOT baked into its solid: place() applies it at the
   * end, about the solid's own bounding-box centre. So a 10 mm pull on a
   * part scaled 0.3 across that axis only moved the face 3 mm — and, because
   * the centre it scales about had moved too, slid the whole REST of the
   * object the other way to make up the difference. That was the reported
   * "the whole object is moving when pulling a face": measured on a part
   * scaled 0.3025, a 40 mm drag moved the pulled face 26.05 mm and the
   * untouched far side 13.95 mm. Dividing by this puts the drag back into
   * the kernel's units; pivotDrift() cancels what is left of the slide.
   */
  private worldPerLocalAlong(view: PartView, n: Vec3): number {
    const s = view.group.scale;
    const inverse = Math.hypot(n[0] / (s.x || 1), n[1] / (s.y || 1), n[2] / (s.z || 1));
    return inverse > 1e-9 ? 1 / inverse : 1;
  }

  /** The kernel-frame distance that shows up as `world` mm on screen. */
  private toLocalDistance(world: number, worldPerLocal: number): number {
    return worldPerLocal > 1e-9 ? world / worldPerLocal : world;
  }

  /**
   * How far a part's UNTOUCHED geometry slides when an edit moves the
   * solid's bounding-box centre from `from` to `to`. place() scales about
   * that centre, so a centre that moves by dC carries everything else along
   * by (1 - s) * dC. Zero on an unscaled part; on a scaled one this is what
   * has to be cancelled — live while previewing (applyPlacements) and for
   * real in the document (applyPushPull) — to keep the far side of the
   * object still while one face is pulled.
   */
  private pivotDrift(view: PartView, from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3 {
    const s = view.group.scale;
    return new THREE.Vector3(
      (to.x - from.x) * (1 - s.x),
      (to.y - from.y) * (1 - s.y),
      (to.z - from.z) * (1 - s.z),
    ).applyEuler(view.group.rotation);
  }

  /**
   * One small arrow per planar face of the single selected part, sitting on
   * the face and pointing out along its normal — Shapr3D's push/pull grips.
   * Only in Select mode, and only for a part the kernel gave face topology
   * for (never an import — see faceInfoOf() in kernel/worker.ts).
   */
  private updatePushPullOverlay() {
    // Pointer movement owns the handle for the duration of a drag. Live
    // geometry previews can reorder face indices, so recalculating from the
    // transient face list here would teleport the arrow elsewhere.
    if (this.pushPullDrag) {
      this.pushPullHandles.visible = this.facePushPullEnabled;
      return;
    }
    const id = this.selectedFace?.partId ?? null;
    const view = id ? this.parts.get(id) : undefined;
    const faces = view?.faces;
    const faceIndex = this.selectedFace?.groupIndex ?? -1;
    const face = faces?.[faceIndex];
    const anchor = id && face ? this.pushPullAnchor(id, face) : null;
    const visible =
      this.toolMode === "face" && this.facePushPullEnabled && !!view && !!anchor && face?.pushPullable !== false && this.isOwnerOrAncestorSelected(id ?? "") &&
      !this.showResult && view.group.visible && !this.isLocked(id ?? "");
    this.pushPullHandles.visible = visible;
    if (!visible || !view || !face || !id || !anchor) {
      this.pushPullPoolKey = "";
      this.pushPullHandleHovered = false;
      if (!this.gizmo.dragging) this.renderer.domElement.style.cursor = "";
      return;
    }

    // Rebuilding the arrows every frame would churn geometry for nothing —
    // only their placement actually changes as the camera or object moves.
    const key = `${id}:${faceIndex}`;
    if (this.pushPullPoolKey !== key) {
      this.rebuildPushPullPool(1);
      this.pushPullPoolKey = key;
    }

    view.group.updateWorldMatrix(true, true);
    const handle = this.pushPullHandleMeshes[0];
    const at = face.planar ? this.renderedFaceCenter(view, faceIndex, face.point) : this.kernelLocalToWorld(view, anchor.point);
    const normal = this.kernelNormalToWorld(view, anchor.normal);
    const scale = Math.max(MIN_HANDLE_WORLD, this.screenWorldSize(at, PUSH_PULL_HANDLE_SCALE));
    handle.position.copy(at).addScaledVector(normal, scale * 0.2);
    handle.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
    handle.scale.setScalar(scale * (this.pushPullHandleHovered ? 1.18 : 1));
    handle.traverse((child) => {
      const mesh = child as THREE.Mesh;
      const material = mesh.material as THREE.MeshBasicMaterial | undefined;
      if (mesh.isMesh && material?.color) {
        material.color.setHex(this.pushPullHandleHovered ? 0x43c7ff : 0x2457ff);
      }
    });
    handle.userData.faceIndex = faceIndex;
    handle.userData.partId = id;
  }

  /** Grows/shrinks the arrow pool to exactly `count`, reusing what exists. */
  private rebuildPushPullPool(count: number) {
    while (this.pushPullHandleMeshes.length > count) {
      const handle = this.pushPullHandleMeshes.pop()!;
      this.pushPullHandles.remove(handle);
      disposeArrow(handle);
    }
    while (this.pushPullHandleMeshes.length < count) {
      const handle = makeArrow();
      this.pushPullHandles.add(handle);
      this.pushPullHandleMeshes.push(handle);
    }
  }

  /** Paints material index 1 onto exactly one triangle group of a geometry —
   *  highlightInGeometry's own type declaration says it wants the {faces,
   *  lines} wrapper, but the actual implementation (see node_modules;
   *  geometry.groups.forEach(...)) operates on the raw BufferGeometry, same
   *  as clearHighlights/getFaceIndex/getFaceId right next to it — a mismatch
   *  in the package's own .d.ts, not a mistake here. */
  private highlightFace(groupIndex: number, geometry: THREE.BufferGeometry) {
    highlightInGeometry([groupIndex], geometry as unknown as Parameters<typeof highlightInGeometry>[1]);
  }

  private clearFaceHover() {
    if (!this.hoverFace) return;
    clearHighlights(this.hoverFace.view.mesh.geometry as THREE.BufferGeometry);
    this.hoverFace = null;
    this.restoreSelectedFaceHighlight();
  }

  private restoreSelectedFaceHighlight() {
    const selected = this.selectedFace;
    const view = selected ? this.parts.get(selected.partId) : undefined;
    if (!view) return;
    const geometry = view.mesh.geometry as THREE.BufferGeometry;
    let groupIndex = selected!.groupIndex;
    // A live preview (Wall, Round, Bevel) swaps in a rebuilt mesh whose faces
    // are numbered differently, so the stored index painted some other face —
    // the front of a block lit up while its top was the one being rounded.
    // Find the same face in the preview by its plane instead.
    if (this.edgePreview?.id === selected!.partId) {
      const original = this.edgePreview.originalFaces?.[groupIndex];
      groupIndex = original ? matchingFaceIndex(view.faces, original) : -1;
    }
    if (groupIndex >= 0) this.highlightFace(groupIndex, geometry);
    else clearHighlights(geometry);
  }

  /** Makes the face under a plain click persistent and shows its sole arrow.
   * Returns false for empty/curved faces so ordinary object picking continues. */
  /**
   * The face index to store as the selection for a face hit on a part's mesh.
   *
   * With a live preview (Round, Bevel, Wall) showing on the part, the hit is
   * on the PREVIEW mesh, whose faces are numbered differently, while the
   * selection belongs to the unedited shape — emitFaceSelection reads it
   * against the original faces. Storing the raw index picked some other face:
   * clicking the front face beside a bevelled one did nothing, the next click
   * selected a hidden back face, and only a third got the front. The clicked
   * preview face is mapped back to the original face in the same plane; -1
   * when there is none (a face only the preview has, like the bevel strip).
   */
  private selectableFaceIndex(partId: string, groupIndex: number, face: FaceInfo): number {
    if (this.edgePreview?.id !== partId) return groupIndex;
    return matchingFaceIndex(this.edgePreview.originalFaces, face);
  }

  private selectFaceAt(e: PointerEvent): boolean {
    const found = this.raycastFace(e);
    if (!found) return false;
    const partId = [...this.parts.entries()].find(([, view]) => view === found.view)?.[0];
    const face = found.view.faces?.[found.groupIndex];
    if (!partId || !face) return false;
    const groupIndex = this.selectableFaceIndex(partId, found.groupIndex, face);
    // A face the preview created (the bevel strip itself) has no original to
    // select; leave the current selection alone.
    if (groupIndex < 0) return true;
    this.clearFaceHover();
    this.selectedFace = { partId, groupIndex };
    this.selectedIds = [partId];
    this.onSelectObject?.(partId, false);
    this.restoreSelectedFaceHighlight();
    const anchor = face.planar ? { point: face.point, normal: face.normal } : this.curvedAnchorAt(found.view, found);
    if (!face.planar) {
      this.armedFace = { id: partId, localPoint: anchor.point, localNormal: anchor.normal, view: found.view, worldPerLocal: this.worldPerLocalAlong(found.view, anchor.normal) };
    }
    this.updatePushPullOverlay();
    const handle = this.facePushPullEnabled && face.pushPullable !== false
      ? this.pushPullHandleMeshes[0]
      : undefined;
    if (handle) {
      this.showPushPullInputForFace(
        partId,
        anchor.point,
        anchor.normal,
        found.view,
        this.cloneGeom(found.view.geom),
        found.view.pivot.clone(),
        found.view.faces,
        this.worldPerLocalAlong(found.view, anchor.normal),
        handle.position,
        0,
      );
    }
    return true;
  }

  /**
   * Whatever face (planar or curved) sits directly under the pointer RIGHT
   * NOW, on any visible part — a fresh raycast against the actual meshes,
   * not a cached lookup. beginPushPullFromHover deliberately calls this
   * itself rather than trusting this.hoverFace: that field is only updated
   * by pointermove, so it can go stale between a face-hover and a LATER,
   * unrelated pointerdown elsewhere (a synthetic/fast click sequence with no
   * intervening move event over the new spot, a marquee started far from
   * the last-hovered face, etc.) — confirmed live: without this re-check, a
   * marquee-select started well away from a previously-hovered face still
   * read the old hoverFace and began a push/pull nowhere near the click.
   */
  private raycastFace(e: PointerEvent): { view: PartView; groupIndex: number; point: Vec3; normal: Vec3 } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const candidates = [...this.parts.values()].filter((v) => v.group.visible);
    const hit = this.raycaster.intersectObjects(candidates.map((v) => v.mesh), false)[0];
    const faceIndex = hit?.faceIndex;
    if (faceIndex == null) return null;

    const view = candidates.find((v) => v.mesh === hit.object);
    const geometry = view?.mesh.geometry as THREE.BufferGeometry | undefined;
    if (!view || !geometry) return null;
    const groupIndex = getFaceIndex(faceIndex, geometry);
    if (groupIndex < 0 || !hit.face) return null;
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    return { view, groupIndex, point: hit.point.toArray() as Vec3, normal: normal.toArray() as Vec3 };
  }

  /**
   * Shapr3D-style face hover: whatever flat OR curved face the pointer is
   * directly over — on any visible part, selected or not — is painted red
   * (see MATERIALS.faceHighlight), so a face is something you can literally
   * see and click, not just something that appears once its parent object is
   * already selected. Skipped whenever some other gesture (an existing drag,
   * the gizmo, a marquee) already owns the pointer, so it never fights them.
   */
  private updateFaceHover(e: PointerEvent) {
    if (
      (this.toolMode !== "face" && this.toolMode !== "place") || this.showResult || this.gizmo.dragging ||
      this.pushPullDrag || this.navDrag || this.resizeDrag ||
      this.grab?.active || this.marquee?.active
    ) {
      if (!this.pushPullDrag) {
        this.pushPullHandleHovered = false;
        this.renderer.domElement.style.cursor = "";
      }
      this.clearFaceHover();
      return;
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const overHandle = this.toolMode === "face" && this.pushPullHandleAt(e) !== null;
    if (overHandle !== this.pushPullHandleHovered) {
      this.pushPullHandleHovered = overHandle;
      this.renderer.domElement.style.cursor = overHandle ? "pointer" : "";
      this.updatePushPullOverlay();
    }
    if (overHandle) {
      this.clearFaceHover();
      return;
    }

    const found = this.raycastFace(e);
    if (!found) {
      if (this.surfacePlacement && !this.surfacePlacement.attachment) this.renderer.domElement.style.cursor = "";
      this.clearFaceHover();
      return;
    }
    // Step 1 of Place on object accepts only the source. Highlighting faces
    // on every other object suggested that they were clickable even though
    // the placement raycast correctly ignored them.
    if (this.surfacePlacement && !this.surfacePlacement.attachment) {
      const sourceView = this.parts.get(this.surfacePlacement.source);
      if (found.view !== sourceView) {
        this.renderer.domElement.style.cursor = "";
        this.clearFaceHover();
        return;
      }
      this.renderer.domElement.style.cursor = "crosshair";
    }
    if (this.hoverFace && this.hoverFace.view === found.view && this.hoverFace.groupIndex === found.groupIndex) {
      return; // same face as last frame — nothing to change
    }
    this.clearFaceHover();
    // Hover is a paler amber on its own material slot, and never lands on the
    // selected face. It used to repaint the selection colour onto whatever was
    // under the pointer and take it off the clicked face, so simply moving
    // across a part looked like selecting each face in turn — while the panel
    // and preview stayed on the face actually clicked.
    const geometry = found.view.mesh.geometry as THREE.BufferGeometry;
    const group = geometry.groups[found.groupIndex];
    // three.js reads groups afresh every frame, so no update flag is needed.
    if (group && group.materialIndex !== 1) group.materialIndex = 2;
    this.hoverFace = found;
  }

  /** Which plane the sketch tool draws on: "auto" is the face under the
   *  pointer or else the build plate; the others pin it to an origin plane. */
  private sketchPlane: SketchPlaneChoice = "auto";

  /** The three origin planes drawn as outlined tiles while the sketch tool is armed. */
  private sketchPlaneFrame: THREE.Group | null = null;
  /** The tiles' fill meshes, so a click or hover can find which plane it is on. */
  private sketchTiles: { mesh: THREE.Mesh; plane: "top" | "front" | "right" }[] = [];
  private hoveredSketchPlane: "top" | "front" | "right" | null = null;

  setSketchPlane(choice: SketchPlaneChoice) {
    this.sketchPlane = choice;
    this.refreshSketchPlaneFrame();
  }

  private refreshSketchPlaneFrame() {
    if (this.sketchPlaneFrame) {
      this.sketchPlaneFrame.removeFromParent();
      this.sketchPlaneFrame.traverse((child) => {
        const m = child as THREE.Mesh;
        m.geometry?.dispose();
        (m.material as THREE.Material | undefined)?.dispose();
      });
      this.sketchPlaneFrame = null;
    }
    this.sketchTiles = [];
    if (this.placementKind !== "sketch") {
      this.hoveredSketchPlane = null;
      return;
    }
    // The three origin planes form the inside corner of a cube at the origin:
    // the floor plus two walls that meet it and each other along the axes.
    // They are drawn as thin outlined tiles; the chosen one is brighter and
    // tinted, the others stay faint reference. The corner flips toward the far
    // side of the origin as the camera orbits, so you always look into it.
    const size = 80;
    const root = new THREE.Group();
    for (const plane of ["top", "front", "right"] as const) {
      const color = plane === "front" ? 0x3f9a55 : plane === "right" ? 0xd2544c : 0x0a8f8d;
      const hovered = this.hoveredSketchPlane === plane;
      const chosen = this.sketchPlane === plane || hovered;
      const group = new THREE.Group();
      const outline = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 0, 0), new THREE.Vector3(size, 0, 0),
          new THREE.Vector3(size, size, 0), new THREE.Vector3(0, size, 0),
        ]),
        new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: chosen ? 0.95 : 0.4 }),
      );
      const fill = new THREE.Mesh(
        new THREE.PlaneGeometry(size, size).translate(size / 2, size / 2, 0),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: hovered ? 0.3 : chosen ? 0.14 : 0.04, depthWrite: false, side: THREE.DoubleSide }),
      );
      outline.renderOrder = 18;
      fill.renderOrder = 17;
      group.add(fill, outline);
      // The tile lies in XY; stand it up for Front (XZ, turn about X) and, for
      // Right (YZ), turn a third of a turn about the cube's diagonal so its
      // two edges run along Y and Z.
      if (plane === "front") group.rotation.x = Math.PI / 2;
      else if (plane === "right") group.quaternion.setFromAxisAngle(new THREE.Vector3(1, 1, 1).normalize(), (2 * Math.PI) / 3);
      root.add(group);
      this.sketchTiles.push({ mesh: fill, plane });
    }
    this.sketchPlaneFrame = root;
    this.scene.add(root);
    this.orientSketchCorner();
  }

  /** Mirrors the corner so its walls stand on the far side of the origin from the camera. */
  private orientSketchCorner() {
    const root = this.sketchPlaneFrame;
    if (!root) return;
    const sx = this.camera.position.x > 0 ? 1 : -1;
    const sy = this.camera.position.y > 0 ? 1 : -1;
    if (root.scale.x !== sx || root.scale.y !== sy) root.scale.set(sx, sy, 1);
    root.updateMatrixWorld(true);
  }

  /** The nearest origin-plane tile under the ray, if any. */
  private sketchTileAt(): { plane: "top" | "front" | "right"; point: THREE.Vector3; normal: THREE.Vector3; dist: number } | null {
    if (this.placementKind !== "sketch" || this.sketchTiles.length === 0) return null;
    const hit = this.raycaster.intersectObjects(this.sketchTiles.map((t) => t.mesh), false)[0];
    if (!hit) return null;
    const plane = this.sketchTiles.find((t) => t.mesh === hit.object)!.plane;
    const normal = new THREE.Vector3(plane === "right" ? 1 : 0, plane === "front" ? 1 : 0, plane === "top" ? 1 : 0);
    // Upright planes face the camera, so the sketch reads the right way round.
    if (plane !== "top" && normal.dot(this.raycaster.ray.direction) > 0) normal.negate();
    return { plane, point: hit.point.clone(), normal, dist: hit.distance };
  }

  private setHoveredSketchPlane(plane: "top" | "front" | "right" | null) {
    if (this.hoveredSketchPlane === plane) return;
    this.hoveredSketchPlane = plane;
    this.refreshSketchPlaneFrame();
  }

  private placementAt(e: PointerEvent): { point: THREE.Vector3; normal: THREE.Vector3; targetId?: string } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    this.orientSketchCorner();
    // A tile under the pointer is the plane being picked: it lights up, and a
    // click on it starts the sketch there. With a plane pinned in the bar, the
    // tiles still win where they are, and the pinned plane takes the rest.
    const tile = this.sketchTileAt();
    this.setHoveredSketchPlane(tile ? tile.plane : null);
    if (tile) {
      const face = this.sketchPlane === "auto" ? this.raycastFace(e) : null;
      const faceDist = face ? this.raycaster.ray.origin.distanceTo(new THREE.Vector3(...face.point)) : Infinity;
      if (tile.dist <= faceDist) return { point: tile.point, normal: tile.normal };
    }
    if (this.placementKind === "sketch" && this.sketchPlane !== "auto") {
      const axis = this.sketchPlane === "front" ? new THREE.Vector3(0, 1, 0)
        : this.sketchPlane === "right" ? new THREE.Vector3(1, 0, 0)
        : new THREE.Vector3(0, 0, 1);
      const normal = axis.clone();
      if (this.sketchPlane !== "top" && normal.dot(this.raycaster.ray.direction) > 0) normal.negate();
      const point = new THREE.Vector3();
      return this.raycaster.ray.intersectPlane(new THREE.Plane(axis, 0), point) ? { point, normal } : null;
    }
    const face = this.raycastFace(e);
    if (face) {
      const hitId = [...this.parts.entries()].find(([, v]) => v === face.view)?.[0];
      const targetId = hitId ? this.findRootOwner(hitId) : undefined;
      return { point: new THREE.Vector3(...face.point), normal: new THREE.Vector3(...face.normal), targetId };
    }
    const point = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), point)
      ? { point, normal: new THREE.Vector3(0, 0, 1) }
      : null;
  }

  private setPlacementTarget(targetId: string | null) {
    const nextId = ((this.placementKind === "screwHole" || this.placementKind === "domino") && targetId) ? targetId : null;
    if (this.placementTransparentId === nextId) return;
    this.placementTransparentId = nextId;
    this.applyMaterials();
  }

  private placeAt(e: PointerEvent) {
    if (this.surfacePlacement) {this.surfaceObjectPointer(e,true);return;}
    const placement = this.placementAt(e);
    if (placement) {
      if (this.placementPreview) this.placementPreview.visible = false;
      this.setPlacementTarget(null);
      this.onPlaceSurface?.(
        placement.point.toArray() as Vec3,
        placement.normal.toArray() as Vec3,
        placement.targetId,
      );
    }
  }

  /** How many screen pixels correspond to one world-space mm along `axis`,
   *  measured at `worldPoint` — lets a 2D mouse delta drive a 3D dimension
   *  (the height drag) the same way a resize-handle drag already does. */
  private pixelsPerWorldUnit(worldPoint: THREE.Vector3, axis: THREE.Vector3): number {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const toScreen = (p: THREE.Vector3) => {
      const v = p.clone().project(this.camera);
      return { x: (v.x + 1) / 2 * rect.width, y: (1 - v.y) / 2 * rect.height };
    };
    const a = toScreen(worldPoint);
    const b = toScreen(worldPoint.clone().addScaledVector(axis, 1));
    return Math.max(1e-6, Math.hypot(b.x - a.x, b.y - a.y));
  }

  /** Pointer moved past the click threshold while a box/cylinder placement
   *  was armed: turn it into a footprint drag, replacing the static hover
   *  preview with a live-sized one. */
  /** A unit-scale (1mm) version of the kind's real shape, built with the same
   *  construction math as the hover-preview geometry below, so the drag
   *  preview scales into an accurate cone/pyramid/wedge/triangle rather than
   *  a generic box or cylinder standing in for the whole family. */
  private buildShapeDragGeometry(kind: ShapeDragKind): THREE.BufferGeometry {
    switch (kind) {
      case "box":
        return new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
      case "wedge": {
        const w = 0.5, l = 0.5, h = 1;
        const v0 = [-w, -l, 0], v1 = [w, -l, 0], v2 = [w, l, 0], v3 = [-w, l, 0];
        const v4 = [-w, l, h], v5 = [w, l, h];
        const positions = new Float32Array([
          ...v0, ...v3, ...v2, ...v0, ...v2, ...v1,
          ...v2, ...v3, ...v4, ...v2, ...v4, ...v5,
          ...v0, ...v1, ...v5, ...v0, ...v5, ...v4,
          ...v0, ...v4, ...v3,
          ...v1, ...v2, ...v5,
        ]);
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        g.computeVertexNormals();
        return g;
      }
      case "triangle": {
        // A right-triangle prism: base along local X, sideLeft along local Y,
        // thickness along local Z — matches shapeDragOverrides' param mapping.
        // The mesh's own position represents the *center* of the triangle's
        // XY bounding box (matching the kernel's fixedXYCentre convention,
        // same as box/wedge), so the geometry is shifted by (-0.5,-0.5) —
        // it does not sit corner-at-origin like the box/cylinder unit shapes.
        const positions = new Float32Array([
          0, 0, 0, 1, 0, 0, 0, 1, 0,
          0, 0, 1, 0, 1, 1, 1, 0, 1,
          0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1,
          1, 0, 0, 0, 1, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 1, 0, 1,
          0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 1,
        ]);
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        g.translate(-0.5, -0.5, 0);
        g.computeVertexNormals();
        return g;
      }
      case "cylinder":
        return new THREE.CylinderGeometry(1, 1, 1, 32).rotateX(Math.PI / 2).translate(0, 0, 0.5);
      case "cone": {
        const sides = Math.max(8, Math.round(getEffectiveDefaults("cone").sides ?? 48));
        return new THREE.CylinderGeometry(0, 1, 1, sides).rotateX(Math.PI / 2).translate(0, 0, 0.5);
      }
      case "pyramid": {
        const sides = Math.max(3, Math.round(getEffectiveDefaults("pyramid").sides ?? 4));
        const g = new THREE.ConeGeometry(1, 1, sides);
        if (sides === 4) g.rotateY(Math.PI / 4);
        g.rotateX(Math.PI / 2).translate(0, 0, 0.5);
        return g;
      }
      case "sphere":
        // Base-anchored like every other kind (and the real sphere solid,
        // which sits with its base at its node position): translating by its
        // own radius (1, pre-scale) puts the bottom at local Z=0 instead of
        // straddling it.
        return new THREE.SphereGeometry(1, 24, 16).translate(0, 0, 1);
      case "hemisphere":
        return new THREE.SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2);
      case "capsule":
        return new THREE.CapsuleGeometry(1, 0.001, 16, 32).rotateX(Math.PI / 2).scale(1, 1, 0.5).translate(0, 0, 0.5);
      case "ellipsoid":
        return new THREE.SphereGeometry(1, 24, 16).translate(0, 0, 1);
      case "paraboloid": {
        const segs = 32;
        const rings = 16;
        const positions: number[] = [];
        for (let k = 0; k < segs; k++) {
          const a1 = (k * 2 * Math.PI) / segs;
          const a2 = ((k + 1) * 2 * Math.PI) / segs;
          positions.push(0, 0, 0, Math.cos(a2), Math.sin(a2), 0, Math.cos(a1), Math.sin(a1), 0);
        }
        for (let ring = 0; ring < rings; ring++) {
          const t0 = ring / rings;
          const t1 = (ring + 1) / rings;
          const r0 = 1 - t0;
          const r1 = 1 - t1;
          const z0 = 1 - r0 * r0;
          const z1 = 1 - r1 * r1;
          for (let k = 0; k < segs; k++) {
            const a1 = (k * 2 * Math.PI) / segs;
            const a2 = ((k + 1) * 2 * Math.PI) / segs;
            const c1 = Math.cos(a1), s1 = Math.sin(a1);
            const c2 = Math.cos(a2), s2 = Math.sin(a2);
            positions.push(
              r0 * c1, r0 * s1, z0,
              r0 * c2, r0 * s2, z0,
              r1 * c1, r1 * s1, z1,
              r1 * c1, r1 * s1, z1,
              r0 * c2, r0 * s2, z0,
              r1 * c2, r1 * s2, z1,
            );
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
        g.computeVertexNormals();
        return g;
      }
      case "tube": {
        const shape = new THREE.Shape();
        shape.absarc(0, 0, 1, 0, Math.PI * 2, false);
        const hole = new THREE.Path();
        hole.absarc(0, 0, 0.7, 0, Math.PI * 2, true);
        shape.holes = [hole];
        return new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, curveSegments: 32 });
      }
      case "torus":
        return new THREE.TorusGeometry(1, 0.3, 24, 48).translate(0, 0, 0.3);
      case "spring": {
        const turns = 5;
        const segments = 120;
        const positions: number[] = [];
        const wireR = 0.08;
        const tubeSides = 6;
        const dTheta = (turns * 2 * Math.PI) / segments;
        const dZ = 1 / segments;
        for (let i = 0; i < segments; i++) {
          const z0 = i * dZ;
          const z1 = (i + 1) * dZ;
          const th0 = i * dTheta;
          const th1 = (i + 1) * dTheta;
          for (let j = 0; j < tubeSides; j++) {
            const phi0 = (j * 2 * Math.PI) / tubeSides;
            const phi1 = ((j + 1) * 2 * Math.PI) / tubeSides;
            const nr0 = wireR * Math.cos(phi0), nz0 = wireR * Math.sin(phi0);
            const nr1 = wireR * Math.cos(phi1), nz1 = wireR * Math.sin(phi1);
            const v00 = [(1 + nr0) * Math.cos(th0), (1 + nr0) * Math.sin(th0), z0 + nz0];
            const v01 = [(1 + nr1) * Math.cos(th0), (1 + nr1) * Math.sin(th0), z0 + nz1];
            const v10 = [(1 + nr0) * Math.cos(th1), (1 + nr0) * Math.sin(th1), z1 + nz0];
            const v11 = [(1 + nr1) * Math.cos(th1), (1 + nr1) * Math.sin(th1), z1 + nz1];
            positions.push(...v00, ...v10, ...v11, ...v00, ...v11, ...v01);
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
        g.computeVertexNormals();
        return g;
      }
    }
  }

  private beginShapeDrag(e: PointerEvent) {
    const c = this.shapeDragCandidate;
    if (!c) return;
    this.shapeDragCandidate = null;
    if (this.placementPreview) this.placementPreview.visible = false;
    this.setPlacementTarget(null);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), c.normal);
    const geometry = this.buildShapeDragGeometry(c.kind);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      color: 0x4a90e2,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      side: THREE.DoubleSide,
    }));
    mesh.renderOrder = 20;
    mesh.position.copy(c.anchor);
    mesh.quaternion.copy(q);
    mesh.scale.set(0.5, 0.5, 0.01);
    this.scene.add(mesh);
    this.shapeDrag = {
      kind: c.kind,
      phase: "footprint",
      anchor: c.anchor,
      normal: c.normal,
      targetId: c.targetId,
      plane: new THREE.Plane().setFromNormalAndCoplanarPoint(c.normal, c.anchor),
      right: new THREE.Vector3(1, 0, 0).applyQuaternion(q),
      forward: new THREE.Vector3(0, 1, 0).applyQuaternion(q),
      width: 0.5,
      depth: 0.5,
      radius: 0.5,
      height: 0.01,
      heightScreenY: 0,
      mesh,
    };
    this.updateShapeDragFootprint(e);
  }

  /** Live-updates width/depth (rect kinds) or radius (radius kinds) from the
   *  pointer while the footprint-drag button is still held.
   *  Holding Ctrl allows dynamically adjusting secondary parameters (e.g. tube wall thickness,
   *  cone top radius/frustum, spring taper) relative to their last set values without jumping or resetting. */
  private updateShapeDragFootprint(e: PointerEvent) {
    const d = this.shapeDrag;
    if (!d) return;
    if (this.moveShapeDragWithSpace(e)) return;
    const cur = this.rayPlaneHit(e, d.plane);
    if (!cur) return;
    d.lastHit = cur.clone();
    d.lastClientY = e.clientY;
    const delta = cur.clone().sub(d.anchor);
    const dist = delta.length();
    if (e.ctrlKey) {
      d.ctrlWasUsed = true;
      if (d.ctrlAnchorDist === undefined) {
        d.ctrlAnchorDist = dist;
        d.ctrlBaseParam =
          d.secondaryParam ??
          (d.kind === "tube"
            ? Math.min(3, Math.max(0.5, d.radius * 0.2))
            : d.kind === "cone"
              ? 0
              : d.kind === "pyramid"
                ? (getEffectiveDefaults("pyramid").sides ?? 4)
                : d.radius);
      }
      const deltaDist = dist - d.ctrlAnchorDist;
      if (d.kind === "tube") {
        // Moving inward (cursor closer to center) increases wall thickness;
        // moving outward decreases wall thickness.
        const wall = (d.ctrlBaseParam ?? 3) - deltaDist;
        d.secondaryParam = Math.max(0.2, Math.min(d.radius - 0.2, wall));
      } else if (d.kind === "cone") {
        // Moving outward increases top radius, moving inward decreases top radius
        const topR = (d.ctrlBaseParam ?? 0) + deltaDist;
        d.secondaryParam = Math.max(0, topR);
      } else if (d.kind === "spring") {
        // Moving outward increases top radius (taper), moving inward decreases top radius
        const topR = (d.ctrlBaseParam ?? d.radius) + deltaDist;
        d.secondaryParam = Math.max(0.5, topR);
      } else if (d.kind === "pyramid") {
        // Moving outward increases base sides (3, 4, 5, 6, ...), moving inward decreases
        const step = Math.round(deltaDist / 6);
        const sides = Math.max(3, Math.min(24, Math.round((d.ctrlBaseParam ?? 4) + step)));
        d.secondaryParam = sides;
      }
    } else {
      d.ctrlAnchorDist = undefined;
      d.ctrlBaseParam = undefined;
      if (!d.ctrlWasUsed) {
        if ((SHAPE_DRAG_RECT_KINDS as string[]).includes(d.kind)) {
          // Box, wedge, and triangle (via TRI_BY_SIDE_ANGLE + a fixed 90° angle)
          // all place their kernel-normalized origin at the center of their own
          // unrounded construction bounding box — confirmed for triangle by
          // kernel/shape.ts's `fixedXYCentre`, which is the *midpoint* of its
          // base/apex points, not a corner. So all three use the same center
          // math: the signed half-delta keeps the mesh centered on the anchor
          // regardless of which direction the drag went, while width/depth stay
          // magnitudes.
          let dx = delta.dot(d.right);
          let dy = delta.dot(d.forward);
          if (e.shiftKey) {
            const side = Math.max(Math.abs(dx), Math.abs(dy));
            dx = (dx < 0 ? -1 : 1) * side;
            dy = (dy < 0 ? -1 : 1) * side;
          }
          d.width = Math.max(Math.abs(dx), 1);
          d.depth = Math.max(Math.abs(dy), 1);
          d.mesh.position.copy(d.anchor).addScaledVector(d.right, dx / 2).addScaledVector(d.forward, dy / 2);
        } else if ((SHAPE_DRAG_ELLIPSE_KINDS as string[]).includes(d.kind)) {
          let dx = delta.dot(d.right);
          let dy = delta.dot(d.forward);
          if (e.shiftKey) {
            const side = Math.max(Math.abs(dx), Math.abs(dy));
            dx = (dx < 0 ? -1 : 1) * side;
            dy = (dy < 0 ? -1 : 1) * side;
          }
          d.width = Math.max(Math.abs(dx), 1);
          d.depth = Math.max(Math.abs(dy), 1);
          d.mesh.position.copy(d.anchor);
        } else {
          d.radius = Math.max(dist, 1);
          d.mesh.position.copy(d.anchor);
          if (d.kind === "cone" && d.phase === "footprint") {
            d.height = d.radius * 2;
          }
          if (d.kind === "tube" && d.secondaryParam === undefined) {
            d.secondaryParam = Math.min(3, Math.max(0.5, d.radius * 0.2));
          } else if (d.kind === "tube" && d.secondaryParam !== undefined) {
            // Clamp customized wall thickness if outer radius is shrunk below wall thickness + 0.2
            d.secondaryParam = Math.min(d.secondaryParam, Math.max(0.2, d.radius - 0.2));
          }
        }
      }
    }
    this.updateShapeDragMesh();
  }

  /** Live-updates height (or secondary parameters when holding Ctrl) while no button is
   *  held — the second phase of the drag, after the footprint was released.
   *  Never runs for a no-height kind (sphere, hemisphere), which finalizes on release. */
  private updateShapeDragHeight(e: PointerEvent) {
    const d = this.shapeDrag;
    if (!d) return;
    if (this.moveShapeDragWithSpace(e)) return;
    const pxPerUnit = this.pixelsPerWorldUnit(d.anchor, d.normal);
    const dyPixels = d.heightScreenY - e.clientY;
    if (e.ctrlKey) {
      if (d.ctrlAnchorDist === undefined) {
        d.ctrlAnchorDist = e.clientY;
        d.ctrlBaseParam =
          d.secondaryParam ??
          (d.kind === "tube"
            ? Math.min(3, Math.max(0.5, d.radius * 0.2))
            : d.kind === "cone"
              ? 0
              : d.kind === "pyramid"
                ? (getEffectiveDefaults("pyramid").sides ?? 4)
                : d.radius);
      }
      const dy = (d.ctrlAnchorDist - e.clientY) / pxPerUnit;
      if (d.kind === "tube") {
        const wall = (d.ctrlBaseParam ?? 3) + dy;
        d.secondaryParam = Math.max(0.2, Math.min(d.radius - 0.2, wall));
      } else if (d.kind === "cone") {
        const topR = (d.ctrlBaseParam ?? 0) + dy;
        d.secondaryParam = Math.max(0, topR);
      } else if (d.kind === "spring") {
        const topR = (d.ctrlBaseParam ?? d.radius) + dy;
        d.secondaryParam = Math.max(0.5, topR);
      } else if (d.kind === "pyramid") {
        const step = Math.round(dy / 6);
        const sides = Math.max(3, Math.min(24, Math.round((d.ctrlBaseParam ?? 4) + step)));
        d.secondaryParam = sides;
      }
    } else {
      d.ctrlAnchorDist = undefined;
      d.ctrlBaseParam = undefined;
      if (d.kind === "capsule" || d.kind === "cone") {
        const baseH = d.radius * 2;
        d.height = Math.max(1, baseH + dyPixels / pxPerUnit);
      } else if (d.kind === "tube") {
        const baseH = Math.max(d.radius * 0.6, 5);
        d.height = Math.max(1, baseH + dyPixels / pxPerUnit);
      } else if (d.kind === "torus") {
        const cur = this.rayPlaneHit(e, d.plane);
        const maxTube = Math.max(0.5, d.radius * 0.85);
        if (cur) {
          const dist = cur.clone().sub(d.anchor).length();
          const deltaDist = dist - d.radius;
          const baseTube = Math.max(0.5, d.radius / 3);
          d.height = Math.max(0.5, Math.min(maxTube, baseTube + deltaDist));
        } else {
          const baseTube = Math.max(0.5, d.radius / 3);
          d.height = Math.max(0.5, Math.min(maxTube, baseTube + dyPixels / pxPerUnit));
        }
      } else {
        d.height = Math.max(1, dyPixels / pxPerUnit);
      }
    }
    d.lastClientY = e.clientY;
    d.lastHit = this.rayPlaneHit(e, d.plane) ?? d.lastHit;
    this.updateShapeDragMesh();
  }

  /**
   * Space held during a drag-to-size placement: the shape is carried with the
   * pointer, keeping its size, the way Space repositions a shape mid-drag in
   * Illustrator. The anchor and the preview move together along the plane the
   * shape sits on, so once Space is let go, sizing carries on from where the
   * shape now is — nothing jumps. Returns whether it took the move over.
   */
  private moveShapeDragWithSpace(e: PointerEvent): boolean {
    const d = this.shapeDrag;
    if (!d || !this.spaceDown) return false;
    const cur = this.rayPlaneHit(e, d.plane);
    if (cur && d.lastHit) {
      const shift = cur.clone().sub(d.lastHit);
      d.anchor.add(shift);
      d.mesh.position.add(shift);
      d.plane.setFromNormalAndCoplanarPoint(d.normal, d.anchor);
    }
    if (cur) d.lastHit = cur;
    // The height is measured from a screen row; carry that along too, or the
    // height would jump the moment Space is let go.
    if (d.phase === "height" && d.lastClientY !== undefined) {
      d.heightScreenY += e.clientY - d.lastClientY;
    }
    d.lastClientY = e.clientY;
    return true;
  }

  private onSpaceKey = (e: KeyboardEvent) => {
    if (e.code !== "Space") return;
    const target = e.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
    const down = e.type === "keydown";
    // Only means something mid-placement; anywhere else Space is left alone.
    if (down ? !this.shapeDrag : !this.spaceDown) return;
    this.spaceDown = down;
    if (down) e.preventDefault();
    this.renderer.domElement.style.cursor = down ? "move" : "crosshair";
  };

  private updateShapeDragMesh() {
    const d = this.shapeDrag;
    if (!d) return;
    if (d.kind === "capsule") {
      // Rebuild true capsule geometry with exact hemispherical ends rather than
      // stretching a unit mesh along Z (which distorts spherical caps into ellipsoids).
      const r = Math.max(d.radius, 0.1);
      const totalH = Math.max(d.height, r * 2);
      const cylinderH = Math.max(totalH - 2 * r, 0.001);
      const nextGeo = new THREE.CapsuleGeometry(r, cylinderH, 12, 24);
      nextGeo.rotateX(Math.PI / 2).translate(0, 0, totalH / 2);
      d.mesh.geometry.dispose();
      d.mesh.geometry = nextGeo;
      d.mesh.scale.set(1, 1, 1);
    } else if (d.kind === "torus") {
      // Rebuild true torus with circular tube cross-section instead of affine scale
      const ringR = Math.max(d.radius, 0.5);
      const defaultTube = Math.max(0.5, ringR / 3);
      const tubeR = Math.min(
        Math.max(d.phase === "footprint" ? (d.secondaryParam ?? defaultTube) : d.height, 0.5),
        ringR * 0.85
      );
      const nextGeo = new THREE.TorusGeometry(ringR, tubeR, 24, 48).translate(0, 0, tubeR);
      d.mesh.geometry.dispose();
      d.mesh.geometry = nextGeo;
      d.mesh.scale.set(1, 1, 1);
    } else if (d.kind === "tube") {
      // Rebuild tube with clean ExtrudeGeometry (outer ring with inner circular hole)
      const rOut = Math.max(d.radius, 0.5);
      const wall = Math.min(Math.max(d.secondaryParam ?? Math.min(3, rOut * 0.2), 0.2), rOut - 0.2);
      const rIn = Math.max(rOut - wall, 0.1);
      const h = d.phase === "footprint" ? Math.max(d.radius * 0.6, 2) : Math.max(d.height, 0.5);
      const shape = new THREE.Shape();
      shape.absarc(0, 0, rOut, 0, Math.PI * 2, false);
      const hole = new THREE.Path();
      hole.absarc(0, 0, rIn, 0, Math.PI * 2, true);
      shape.holes = [hole];
      const nextGeo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 32 });
      d.mesh.geometry.dispose();
      d.mesh.geometry = nextGeo;
      d.mesh.scale.set(1, 1, 1);
    } else if (d.kind === "cone") {
      // Rebuild cone with live top radius, bottom radius, and height
      const rBottom = Math.max(d.radius, 0.5);
      const rTop = Math.max(d.secondaryParam ?? 0, 0);
      const h = Math.max(d.height, 0.5);
      const sides = Math.max(8, Math.round(getEffectiveDefaults("cone").sides ?? 48));
      const nextGeo = new THREE.CylinderGeometry(rTop, rBottom, h, sides);
      nextGeo.rotateX(Math.PI / 2).translate(0, 0, h / 2);
      d.mesh.geometry.dispose();
      d.mesh.geometry = nextGeo;
      d.mesh.scale.set(1, 1, 1);
    } else if (d.kind === "spring") {
      // Rebuild spring with live top radius taper
      const rBottom = Math.max(d.radius, 0.5);
      const rTop = Math.max(d.secondaryParam ?? d.radius, 0.5);
      const h = Math.max(d.height, 0.5);
      const turns = 5;
      const segments = 120;
      const positions: number[] = [];
      const wireR = Math.max(0.2, Math.min(rBottom, rTop) * 0.08);
      const tubeSides = 6;
      const dTheta = (turns * 2 * Math.PI) / segments;
      const dZ = h / segments;
      for (let i = 0; i < segments; i++) {
        const t0 = i / segments;
        const t1 = (i + 1) / segments;
        const r0 = rBottom + (rTop - rBottom) * t0;
        const r1 = rBottom + (rTop - rBottom) * t1;
        const z0 = i * dZ;
        const z1 = (i + 1) * dZ;
        const th0 = i * dTheta;
        const th1 = (i + 1) * dTheta;
        for (let j = 0; j < tubeSides; j++) {
          const phi0 = (j * 2 * Math.PI) / tubeSides;
          const phi1 = ((j + 1) * 2 * Math.PI) / tubeSides;
          const nr0 = wireR * Math.cos(phi0), nz0 = wireR * Math.sin(phi0);
          const nr1 = wireR * Math.cos(phi1), nz1 = wireR * Math.sin(phi1);
          const v00 = [(r0 + nr0) * Math.cos(th0), (r0 + nr0) * Math.sin(th0), z0 + nz0];
          const v01 = [(r0 + nr1) * Math.cos(th0), (r0 + nr1) * Math.sin(th0), z0 + nz1];
          const v10 = [(r1 + nr0) * Math.cos(th1), (r1 + nr0) * Math.sin(th1), z1 + nz0];
          const v11 = [(r1 + nr1) * Math.cos(th1), (r1 + nr1) * Math.sin(th1), z1 + nz1];
          positions.push(...v00, ...v10, ...v11, ...v00, ...v11, ...v01);
        }
      }
      const nextGeo = new THREE.BufferGeometry();
      nextGeo.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
      nextGeo.computeVertexNormals();
      d.mesh.geometry.dispose();
      d.mesh.geometry = nextGeo;
      d.mesh.scale.set(1, 1, 1);
    } else if (d.kind === "pyramid") {
      const sides = Math.max(3, Math.round(d.secondaryParam ?? getEffectiveDefaults("pyramid").sides ?? 4));
      const r = Math.max(d.radius, 0.5);
      const h = Math.max(d.height, 0.5);
      const nextGeo = new THREE.ConeGeometry(r, h, sides);
      if (sides === 4) nextGeo.rotateY(Math.PI / 4);
      nextGeo.rotateX(Math.PI / 2).translate(0, 0, h / 2);
      d.mesh.geometry.dispose();
      d.mesh.geometry = nextGeo;
      d.mesh.scale.set(1, 1, 1);
    } else if (d.kind === "sphere" || d.kind === "hemisphere") {
      d.mesh.scale.set(d.radius, d.radius, d.radius);
    } else if (d.kind === "ellipsoid") {
      d.mesh.scale.set(d.width, d.depth, Math.max(d.height, 0.01));
    } else if ((SHAPE_DRAG_RECT_KINDS as string[]).includes(d.kind)) {
      d.mesh.scale.set(d.width, d.depth, Math.max(d.height, 0.01));
    } else {
      d.mesh.scale.set(d.radius, d.radius, Math.max(d.height, 0.01));
    }
  }

  /** The footprint-drag button was released: for no-height kinds (sphere, hemisphere)
   *  the footprint radius IS the whole shape, so finalize immediately.
   *  Everything else locks in width/depth or radius and switches to the
   *  height phase, which tracks the pointer with no button held until a
   *  follow-up click confirms it. */
  private finishFootprintDrag(e: PointerEvent) {
    const d = this.shapeDrag;
    if (!d) return;
    this.updateShapeDragFootprint(e);
    if ((SHAPE_DRAG_NO_HEIGHT_KINDS as string[]).includes(d.kind)) {
      this.finalizeShapeDrag();
      return;
    }
    d.phase = "height";
    d.heightScreenY = e.clientY;
    d.lastClientY = e.clientY;
    d.height = (d.kind === "capsule" || d.kind === "cone" || d.kind === "pyramid")
      ? d.radius * 2
      : d.kind === "torus"
        ? Math.max(0.5, d.radius / 3)
        : 0.5;
    this.updateShapeDragMesh();
  }

  /** Per-kind parameter names for the finished shape, rounded to 0.1mm. */
  private shapeDragOverrides(d: NonNullable<Scene["shapeDrag"]>): Record<string, number> {
    const round = (n: number) => Math.round(n * 10) / 10;
    switch (d.kind) {
      case "box": return { width: round(d.width), depth: round(d.depth), height: round(d.height) };
      case "wedge": return { width: round(d.width), length: round(d.depth), height: round(d.height) };
      case "triangle": return {
        mode: TRI_BY_SIDE_ANGLE, angleLeft: 90,
        base: round(d.width), sideLeft: round(d.depth), thickness: round(d.height),
      };
      case "cylinder": return { radius: round(d.radius), height: round(d.height) };
      case "cone": return {
        bottomRadius: round(d.radius),
        topRadius: round(d.secondaryParam ?? 0),
        height: round(d.height),
      };
      case "pyramid": return {
        radius: round(d.radius),
        height: round(d.height),
        sides: Math.round(d.secondaryParam ?? getEffectiveDefaults("pyramid").sides ?? 4),
      };
      case "sphere": return { radius: round(d.radius) };
      case "hemisphere": return { radius: round(d.radius) };
      case "capsule": return { radius: round(d.radius), height: round(Math.max(d.height, d.radius * 2)) };
      case "ellipsoid": return { radiusX: round(d.width), radiusY: round(d.depth), radiusZ: round(d.height) };
      case "paraboloid": return { radius: round(d.radius), height: round(d.height) };
      case "tube": return {
        radius: round(d.radius),
        wallThickness: round(d.secondaryParam ?? Math.min(3, Math.max(0.5, d.radius * 0.2))),
        height: round(d.height),
      };
      case "torus": {
        const ringR = round(d.radius);
        const tubeR = Math.min(Math.max(round(d.height), 0.5), Math.max(0.5, round(ringR * 0.85)));
        return { radius: ringR, tubeRadius: tubeR };
      }
      case "spring": return {
        radius: round(d.radius),
        topRadius: round(d.secondaryParam ?? d.radius),
        height: round(d.height),
      };
    }
  }

  /** Reads the finished drag, hands its params off to the placement
   *  callback, and frees the preview mesh. Shared by the sphere's
   *  finalize-on-release path and every other kind's finalize-on-click. */
  private finalizeShapeDrag() {
    const d = this.shapeDrag;
    if (!d) return;
    const overrides = this.shapeDragOverrides(d);
    // The preview mesh's own position is the footprint's true center (for a
    // rect kind, that's offset from the drag's start corner) — placing at
    // d.anchor instead would snap the finished part to that corner.
    const center = d.mesh.position.toArray() as Vec3;
    const normal = d.normal.toArray() as Vec3;
    const targetId = d.targetId;
    this.disposeShapeDrag();
    this.onPlaceSurfaceSized?.(center, normal, targetId, overrides);
  }

  /** Cancels or completes an in-progress shape drag and frees its preview
   *  mesh. Called both when finalizing a placement and when the place tool
   *  is left (mode switch, Escape) with a drag still in progress. */
  private disposeShapeDrag() {
    this.shapeDragCandidate = null;
    if (this.shapeDrag) {
      this.shapeDrag.mesh.removeFromParent();
      this.shapeDrag.mesh.geometry.dispose();
      (this.shapeDrag.mesh.material as THREE.Material).dispose();
      this.shapeDrag = null;
    }
  }

  private updatePlacementPreview(e: PointerEvent) {
    if (this.surfacePlacement) {this.surfaceObjectPointer(e,false);return;}
    if (!this.placementPreview) {
      this.setPlacementTarget(null);
      return;
    }
    const placement = this.placementAt(e);
    this.placementPreview.visible = !!placement;
    if (!placement) {
      this.setPlacementTarget(null);
      return;
    }
    const normal = placement.normal.normalize();
    this.placementPreview.position.copy(placement.point).addScaledVector(normal, 0.001);
    this.placementPreview.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    this.setPlacementTarget(placement.targetId ?? null);
  }

  setPlacementPreview(kind: PrimitiveKind | null) {
    this.placementKind = kind;
    this.refreshSketchPlaneFrame();
    this.setPlacementTarget(null);
    this.disposeShapeDrag();
    if (this.placementPreview) {
      this.placementPreview.removeFromParent();
      this.placementPreview.traverse((child) => {
        const mesh = child as THREE.Mesh;
        mesh.geometry?.dispose();
        (mesh.material as THREE.Material | undefined)?.dispose();
      });
      this.placementPreview = null;
    }
    if (!kind) return;
    const p = getEffectiveDefaults(kind);
    let geometry: THREE.BufferGeometry;
    // A sketch has no shape yet: preview the plane it will be drawn on.
    if (kind === "sketch") geometry = new THREE.PlaneGeometry(60, 60).translate(0, 0, 0.05);
    else if (kind === "box") geometry = new THREE.BoxGeometry(p.width, p.depth, p.height).translate(0, 0, p.height / 2);
    else if (kind === "sphere") geometry = new THREE.SphereGeometry(p.radius, 32, 20).translate(0, 0, p.radius);
    else if (kind === "cylinder" || kind === "cone") {
      geometry = new THREE.CylinderGeometry(kind === "cone" ? p.topRadius : p.radius, kind === "cone" ? p.bottomRadius : p.radius, p.height, 32);
      geometry.rotateX(Math.PI / 2).translate(0, 0, p.height / 2);
    } else if (kind === "torus") {
      geometry = new THREE.TorusGeometry(p.radius, p.tubeRadius, 24, 48).translate(0, 0, p.tubeRadius);
    } else if (kind === "pyramid") {
      const sides = p.sides ?? 4;
      geometry = new THREE.ConeGeometry(p.radius ?? 10, p.height, sides);
      if (sides === 4) geometry.rotateY(Math.PI / 4);
      geometry.rotateX(Math.PI / 2).translate(0, 0, p.height / 2);
    } else if (kind === "wedge") {
      const w = p.width / 2;
      const l = p.length / 2;
      const h = p.height;
      const v0 = [-w, -l, 0], v1 = [w, -l, 0], v2 = [w, l, 0], v3 = [-w, l, 0];
      const v4 = [-w, l, h], v5 = [w, l, h];
      const positions = new Float32Array([
        // Bottom:
        ...v0, ...v3, ...v2,  ...v0, ...v2, ...v1,
        // Back:
        ...v2, ...v3, ...v4,  ...v2, ...v4, ...v5,
        // Sloped ramp:
        ...v0, ...v1, ...v5,  ...v0, ...v5, ...v4,
        // Left side:
        ...v0, ...v4, ...v3,
        // Right side:
        ...v1, ...v2, ...v5,
      ]);
      geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.computeVertexNormals();
    } else if (kind === "polygonPrism") {
      const sides = Math.max(3, Math.min(32, Math.round(p.sides ?? 6)));
      geometry = new THREE.CylinderGeometry(p.radius, p.radius, p.height, sides);
      geometry.rotateX(Math.PI / 2).translate(0, 0, p.height / 2);
    } else if (kind === "hemisphere") {
      geometry = new THREE.SphereGeometry(p.radius, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2);
      geometry.rotateX(Math.PI / 2);
    } else if (kind === "capsule") {
      const r = p.radius ?? 5;
      const totalH = p.height ?? 20;
      const cylinderH = Math.max(totalH - 2 * r, 0.001);
      geometry = new THREE.CapsuleGeometry(r, cylinderH, 16, 32);
      geometry.rotateX(Math.PI / 2).translate(0, 0, totalH / 2);
    } else if (kind === "tube") {
      const rOut = Math.max(p.radius ?? 15, 0.1);
      const wall = Math.min(Math.max(p.wallThickness ?? 3, 0.05), rOut - 0.05);
      const rIn = Math.max(rOut - wall, 0.01);
      const h = Math.max(p.height ?? 10, 0.1);
      const shape = new THREE.Shape();
      shape.absarc(0, 0, rOut, 0, Math.PI * 2, false);
      const hole = new THREE.Path();
      hole.absarc(0, 0, rIn, 0, Math.PI * 2, true);
      shape.holes = [hole];
      geometry = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 32 });
    } else if (kind === "paraboloid") {
      const R = p.radius ?? 10;
      const h = p.height ?? 20;
      const rings = 16;
      const segs = 32;
      const positions: number[] = [];

      // 1. Bottom flat base disk (Z = 0):
      for (let k = 0; k < segs; k++) {
        const a1 = (k * 2 * Math.PI) / segs;
        const a2 = ((k + 1) * 2 * Math.PI) / segs;
        positions.push(
          0, 0, 0,
          R * Math.cos(a2), R * Math.sin(a2), 0,
          R * Math.cos(a1), R * Math.sin(a1), 0,
        );
      }

      // 2. Parabolic dome surface from rim (Z=0, r=R) to apex (Z=h, r=0):
      for (let j = 0; j < rings; j++) {
        const t1 = j / rings;
        const t2 = (j + 1) / rings;
        const r1 = R * (1 - t1);
        const z1 = h * (1 - (r1 / R) ** 2);
        const r2 = R * (1 - t2);
        const z2 = h * (1 - (r2 / R) ** 2);

        for (let k = 0; k < segs; k++) {
          const a1 = (k * 2 * Math.PI) / segs;
          const a2 = ((k + 1) * 2 * Math.PI) / segs;
          const cos1 = Math.cos(a1), sin1 = Math.sin(a1);
          const cos2 = Math.cos(a2), sin2 = Math.sin(a2);

          const p1 = [r1 * cos1, r1 * sin1, z1];
          const p2 = [r1 * cos2, r1 * sin2, z1];
          const p3 = [r2 * cos2, r2 * sin2, z2];
          const p4 = [r2 * cos1, r2 * sin1, z2];

          if (j === rings - 1) {
            positions.push(...p1, ...p2, ...p3);
          } else {
            positions.push(...p1, ...p2, ...p3, ...p1, ...p3, ...p4);
          }
        }
      }

      geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
      geometry.computeVertexNormals();
    } else if (kind === "text") {
      const size = p.size ?? 20;
      const thickness = p.thickness ?? 4;
      geometry = new THREE.BoxGeometry(size * 2.5, size * 0.7, thickness).translate(0, 0, thickness / 2);
    } else if (kind === "connector") {
      geometry = buildConnectorPreviewGeometry(p);
    } else if (kind === "threadedRod") {
      const dia = p.diameter ?? 8;
      const len = p.length ?? 30;
      const headType = p.headType ?? 1;
      const headH = p.headHeight ?? 5.5;
      const headS = p.headSize ?? 13;
      const hasHead = headType !== 0;
      const isHex = headType === 1;

      const positions: number[] = [];

      // 1. Head (if any) at z = [0, headH]
      let shaftZ0 = 0;
      if (hasHead) {
        shaftZ0 = headH;
        const sides = isHex ? 6 : 24;
        const rHead = isHex ? headS / Math.sqrt(3) : headS / 2;
        const pts: [number, number][] = [];
        for (let i = 0; i < sides; i++) {
          const a = (i * 2 * Math.PI) / sides + (isHex ? Math.PI / 6 : 0);
          pts.push([rHead * Math.cos(a), rHead * Math.sin(a)]);
        }
        // Head bottom cap at z = 0
        for (let i = 0; i < sides; i++) {
          const next = (i + 1) % sides;
          positions.push(0, 0, 0, pts[next][0], pts[next][1], 0, pts[i][0], pts[i][1], 0);
        }
        // Head top cap at z = headH
        for (let i = 0; i < sides; i++) {
          const next = (i + 1) % sides;
          positions.push(0, 0, headH, pts[i][0], pts[i][1], headH, pts[next][0], pts[next][1], headH);
        }
        // Head sides
        for (let i = 0; i < sides; i++) {
          const next = (i + 1) % sides;
          const x0 = pts[i][0], y0 = pts[i][1];
          const x1 = pts[next][0], y1 = pts[next][1];
          positions.push(x0, y0, 0, x1, y1, 0, x1, y1, headH);
          positions.push(x0, y0, 0, x1, y1, headH, x0, y0, headH);
        }
      }

      // 2. Shaft with ridged threaded rings from z = shaftZ0 to z = shaftZ0 + len
      const S = 24;
      const rCrest = dia / 2;
      const rRoot = (dia / 2) * 0.88;
      const numRings = Math.max(4, Math.round(len / 2.5));
      for (let ring = 0; ring < numRings; ring++) {
        const z0 = shaftZ0 + (ring / numRings) * len;
        const z1 = shaftZ0 + ((ring + 0.5) / numRings) * len;
        const z2 = shaftZ0 + ((ring + 1) / numRings) * len;

        for (let i = 0; i < S; i++) {
          const a0 = (i * 2 * Math.PI) / S;
          const a1 = ((i + 1) * 2 * Math.PI) / S;
          const c0 = Math.cos(a0), s0 = Math.sin(a0);
          const c1 = Math.cos(a1), s1 = Math.sin(a1);

          // Flank to crest
          positions.push(rRoot * c0, rRoot * s0, z0, rRoot * c1, rRoot * s1, z0, rCrest * c1, rCrest * s1, z1);
          positions.push(rRoot * c0, rRoot * s0, z0, rCrest * c1, rCrest * s1, z1, rCrest * c0, rCrest * s0, z1);

          // Flank to root
          positions.push(rCrest * c0, rCrest * s0, z1, rCrest * c1, rCrest * s1, z1, rRoot * c1, rRoot * s1, z2);
          positions.push(rCrest * c0, rCrest * s0, z1, rRoot * c1, rRoot * s1, z2, rRoot * c0, rRoot * s0, z2);
        }
      }

      // Shaft top cap at z = shaftZ0 + len
      const topZ = shaftZ0 + len;
      for (let i = 0; i < S; i++) {
        const a0 = (i * 2 * Math.PI) / S;
        const a1 = ((i + 1) * 2 * Math.PI) / S;
        positions.push(0, 0, topZ, rRoot * Math.cos(a0), rRoot * Math.sin(a0), topZ, rRoot * Math.cos(a1), rRoot * Math.sin(a1), topZ);
      }

      geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
      geometry.computeVertexNormals();
    } else if (kind === "threadedNut") {
      const outerW = p.outerWidth ?? 13;
      const nutH = p.height ?? 6.5;
      const dia = p.diameter ?? 8;
      const isHex = (p.shape ?? 0) === 0;
      const isSq = (p.shape ?? 0) === 1;
      const shape = new THREE.Shape();
      const sides = isHex ? 6 : isSq ? 4 : 32;
      const rOuter = isHex ? outerW / Math.sqrt(3) : outerW / 2;
      for (let i = 0; i < sides; i++) {
        const a = (i * 2 * Math.PI) / sides + (isSq ? Math.PI / 4 : Math.PI / 6);
        const x = rOuter * Math.cos(a);
        const y = rOuter * Math.sin(a);
        if (i === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
      }
      shape.closePath();
      const hole = new THREE.Path();
      hole.absarc(0, 0, dia / 2, 0, Math.PI * 2, true);
      shape.holes.push(hole);
      geometry = new THREE.ExtrudeGeometry(shape, { depth: nutH, bevelEnabled: false, curveSegments: 24 });
    } else if (kind === "star") {
      const numPoints = Math.max(3, Math.min(32, Math.round(p.points ?? 5)));
      const rOut = Math.max(p.outerRadius ?? 15, 0.1);
      const rIn = Math.max(p.innerRadius ?? 7.5, 0.1);
      const h = Math.max(p.height ?? 10, 0.1);
      const N = numPoints * 2;
      const dTheta = Math.PI / numPoints;

      const positions: number[] = [];
      const pts: [number, number][] = [];
      for (let i = 0; i < N; i++) {
        const r = i % 2 === 0 ? rOut : rIn;
        const a = i * dTheta - Math.PI / 2;
        pts.push([r * Math.cos(a), r * Math.sin(a)]);
      }

      // Bottom cap (facing -Z)
      for (let i = 0; i < N; i++) {
        const next = (i + 1) % N;
        positions.push(0, 0, 0, pts[next][0], pts[next][1], 0, pts[i][0], pts[i][1], 0);
      }
      // Top cap (facing +Z)
      for (let i = 0; i < N; i++) {
        const next = (i + 1) % N;
        positions.push(0, 0, h, pts[i][0], pts[i][1], h, pts[next][0], pts[next][1], h);
      }
      // Lateral sides
      for (let i = 0; i < N; i++) {
        const next = (i + 1) % N;
        const x0 = pts[i][0], y0 = pts[i][1];
        const x1 = pts[next][0], y1 = pts[next][1];
        positions.push(x0, y0, 0, x1, y1, 0, x1, y1, h);
        positions.push(x0, y0, 0, x1, y1, h, x0, y0, h);
      }

      geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
      geometry.computeVertexNormals();
    } else if (kind === "gear") {
      const z = Math.max(5, Math.min(100, Math.round(p.teeth ?? 16)));
      const h = Math.max(p.height ?? 6, 0.1);
      const sizeBy = p.sizeBy ?? 0;

      let m: number;
      let rp: number;
      if (sizeBy === 1) {
        m = Math.max(0.2, p.module ?? 1.5);
        rp = (m * z) / 2;
      } else {
        rp = Math.max(1, p.radius ?? 15);
        m = (2 * rp) / z;
      }

      // Stub factor prevents teeth from becoming gigantic spikes that cut through the hub at very low tooth counts
      const kStub = Math.min(1.0, 0.45 + z / 22);
      const ha = m * 0.88 * kStub;
      const hf = m * 1.08 * kStub;
      const ra = rp + ha;
      const rf = Math.max(rp * 0.35, rp - hf);
      const rootRadius = rf;

      const toothPitch = (2 * Math.PI) / z;
      // Pitch half-angle with 6% backlash for smooth 3D print clearance
      const psiPitch = (toothPitch / 4) * 0.94;
      // Root half-angle flares out smoothly, strictly capped so valley bottom stays wide
      const psiRoot = Math.min(toothPitch * 0.31, psiPitch * 1.32);
      // Tip half-angle tapers inward
      const psiTip = psiPitch * 0.40;
      const rMid = (rp + ra) / 2;
      const psiMid = ((psiPitch + psiTip) / 2) * 1.03;
      const rLow = (rf + rp) / 2;
      const psiLow = ((psiRoot + psiPitch) / 2) * 0.98;

      const pts: [number, number][] = [];
      for (let i = 0; i < z; i++) {
        const ca = i * toothPitch;
        // Tooth profile (strictly CCW ascending angles)
        pts.push([rf * Math.cos(ca - psiRoot), rf * Math.sin(ca - psiRoot)]);
        pts.push([rLow * Math.cos(ca - psiLow), rLow * Math.sin(ca - psiLow)]);
        pts.push([rp * Math.cos(ca - psiPitch), rp * Math.sin(ca - psiPitch)]);
        pts.push([rMid * Math.cos(ca - psiMid), rMid * Math.sin(ca - psiMid)]);
        pts.push([ra * Math.cos(ca - psiTip), ra * Math.sin(ca - psiTip)]);
        pts.push([ra * Math.cos(ca + psiTip), ra * Math.sin(ca + psiTip)]);
        pts.push([rMid * Math.cos(ca + psiMid), rMid * Math.sin(ca + psiMid)]);
        pts.push([rp * Math.cos(ca + psiPitch), rp * Math.sin(ca + psiPitch)]);
        pts.push([rLow * Math.cos(ca + psiLow), rLow * Math.sin(ca + psiLow)]);
        pts.push([rf * Math.cos(ca + psiRoot), rf * Math.sin(ca + psiRoot)]);
        // Valley bottom (root trough) between teeth
        const vMid = ca + toothPitch * 0.5;
        const v1 = ca + psiRoot + (vMid - (ca + psiRoot)) * 0.45;
        const v2 = vMid + ((ca + toothPitch - psiRoot) - vMid) * 0.55;
        pts.push([rf * Math.cos(v1), rf * Math.sin(v1)]);
        pts.push([rf * Math.cos(v2), rf * Math.sin(v2)]);
      }

      const shape = new THREE.Shape();
      shape.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        shape.lineTo(pts[i][0], pts[i][1]);
      }
      shape.closePath();

      const shaft = p.shaftType ?? 0;
      const maxBore = shaft === 2 ? (rootRadius - 0.5) / Math.SQRT2 : rootRadius - 0.5;
      const boreRadius = Math.min(Math.max(p.boreRadius ?? 0, 0), Math.max(0, maxBore));
      if (boreRadius > 0) {
        const hole = new THREE.Path();
        if (shaft === 1) {
          const flatDist = boreRadius * 0.75;
          const halfChord = Math.sqrt(Math.max(0, boreRadius * boreRadius - flatDist * flatDist));
          const aLeft = Math.atan2(flatDist, -halfChord);
          const aRight = Math.atan2(flatDist, halfChord);
          hole.moveTo(halfChord, flatDist);
          hole.lineTo(-halfChord, flatDist);
          hole.absarc(0, 0, boreRadius, aLeft, aRight + Math.PI * 2, false);
          hole.closePath();
        } else if (shaft === 2) {
          const b = boreRadius;
          hole.moveTo(-b, -b);
          hole.lineTo(b, -b);
          hole.lineTo(b, b);
          hole.lineTo(-b, b);
          hole.closePath();
        } else {
          hole.absarc(0, 0, boreRadius, 0, Math.PI * 2, true);
        }
        shape.holes.push(hole);
      }
      geometry = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 3 });
    } else if (kind === "washer") {
      const outerRadius = Math.max(p.outerRadius ?? 10, 0.1);
      const innerRadius = Math.min(Math.max(p.innerRadius ?? 4, 0.01), outerRadius - 0.05);
      const h = Math.max(p.height ?? 2, 0.1);
      const shape = new THREE.Shape();
      shape.absarc(0, 0, outerRadius, 0, Math.PI * 2, false);
      const hole = new THREE.Path();
      hole.absarc(0, 0, innerRadius, 0, Math.PI * 2, true);
      shape.holes.push(hole);
      geometry = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 24 });
    } else if (kind === "bearing") {
      const R = Math.max(p.outerRadius ?? 11, 0.5);
      const r = Math.min(Math.max(p.innerRadius ?? 4, 0.2), R - 0.5);
      const h = Math.max(p.height ?? 7, 0.5);
      const span = R - r;
      const tOut = Math.max(0.6, Math.min(span * 0.28, 4));
      const tIn = Math.max(0.6, Math.min(span * 0.28, 4));
      const rInnerOuter = r + tIn;
      const rOuterInner = R - tOut;
      const ch = Math.max(0, Math.min(p.chamfer ?? 0.5, Math.min(tIn, tOut) * 0.65, h * 0.3));
      const chRace = Math.min(ch * 0.6, Math.min(tIn, tOut) * 0.3);
      const isOpen = (p.style ?? 0) === 1;

      const positions: number[] = [];

      if (!isOpen) {
        const rec = Math.max(0.1, Math.min(p.shieldRecess ?? 0.6, h * 0.25));
        const profile: [number, number][] = [];
        if (ch > 0) {
          profile.push([r + ch, 0]);
        } else {
          profile.push([r, 0]);
        }
        profile.push([rInnerOuter, 0]);
        profile.push([rInnerOuter, rec]);
        profile.push([rOuterInner, rec]);
        profile.push([rOuterInner, 0]);
        if (ch > 0) {
          profile.push([R - ch, 0], [R, ch], [R, h - ch], [R - ch, h]);
        } else {
          profile.push([R, 0], [R, h]);
        }
        profile.push([rOuterInner, h]);
        profile.push([rOuterInner, h - rec]);
        profile.push([rInnerOuter, h - rec]);
        profile.push([rInnerOuter, h]);
        if (ch > 0) {
          profile.push([r + ch, h], [r, h - ch], [r, ch]);
        } else {
          profile.push([r, h]);
        }

        const sides = 32;
        for (let i = 0; i < sides; i++) {
          const a1 = (i * 2 * Math.PI) / sides;
          const a2 = ((i + 1) * 2 * Math.PI) / sides;
          const cos1 = Math.cos(a1), sin1 = Math.sin(a1);
          const cos2 = Math.cos(a2), sin2 = Math.sin(a2);

          for (let j = 0; j < profile.length; j++) {
            const nextJ = (j + 1) % profile.length;
            const [rA, zA] = profile[j];
            const [rB, zB] = profile[nextJ];

            const v1x = rA * cos1, v1y = rA * sin1, v1z = zA;
            const v2x = rA * cos2, v2y = rA * sin2, v2z = zA;
            const v3x = rB * cos2, v3y = rB * sin2, v3z = zB;
            const v4x = rB * cos1, v4y = rB * sin1, v4z = zB;

            positions.push(v1x, v1y, v1z, v2x, v2y, v2z, v3x, v3y, v3z);
            positions.push(v1x, v1y, v1z, v3x, v3y, v3z, v4x, v4y, v4z);
          }
        }
      } else {
        const rPitch = (rInnerOuter + rOuterInner) / 2;
        const channelWidth = rOuterInner - rInnerOuter;
        const rawBallRadius = Math.min(channelWidth / 2 * 0.92, h * 0.42);
        const clearance = Math.max(0.1, Math.min(p.clearance ?? 0.35, 1.0));
        const ballRadius = Math.max(0.2, rawBallRadius - clearance / 2);
        const grooveDepth = Math.max(0.1, Math.min(ballRadius * 0.35, 1.0));
        const grooveHalfH = Math.min(ballRadius * 0.8, h * 0.35);

        const revolveLoop = (profile: [number, number][], sides = 32) => {
          for (let i = 0; i < sides; i++) {
            const a1 = (i * 2 * Math.PI) / sides;
            const a2 = ((i + 1) * 2 * Math.PI) / sides;
            const cos1 = Math.cos(a1), sin1 = Math.sin(a1);
            const cos2 = Math.cos(a2), sin2 = Math.sin(a2);
            for (let j = 0; j < profile.length; j++) {
              const nextJ = (j + 1) % profile.length;
              const [rA, zA] = profile[j];
              const [rB, zB] = profile[nextJ];
              const v1x = rA * cos1, v1y = rA * sin1, v1z = zA;
              const v2x = rA * cos2, v2y = rA * sin2, v2z = zA;
              const v3x = rB * cos2, v3y = rB * sin2, v3z = zB;
              const v4x = rB * cos1, v4y = rB * sin1, v4z = zB;
              positions.push(v1x, v1y, v1z, v2x, v2y, v2z, v3x, v3y, v3z);
              positions.push(v1x, v1y, v1z, v3x, v3y, v3z, v4x, v4y, v4z);
            }
          }
        };

        const outerProfile: [number, number][] = [];
        if (chRace > 0) {
          outerProfile.push([rOuterInner + chRace, 0]);
        } else {
          outerProfile.push([rOuterInner, 0]);
        }
        if (ch > 0) {
          outerProfile.push([R - ch, 0], [R, ch], [R, h - ch], [R - ch, h]);
        } else {
          outerProfile.push([R, 0], [R, h]);
        }
        if (chRace > 0) {
          outerProfile.push([rOuterInner + chRace, h], [rOuterInner, h - chRace]);
        } else {
          outerProfile.push([rOuterInner, h]);
        }
        outerProfile.push([rOuterInner, h / 2 + grooveHalfH]);
        outerProfile.push([rOuterInner + grooveDepth, h / 2]);
        outerProfile.push([rOuterInner, h / 2 - grooveHalfH]);
        if (chRace > 0) {
          outerProfile.push([rOuterInner, chRace]);
        }

        const innerProfile: [number, number][] = [];
        if (ch > 0) {
          innerProfile.push([r + ch, 0]);
        } else {
          innerProfile.push([r, 0]);
        }
        if (chRace > 0) {
          innerProfile.push([rInnerOuter - chRace, 0], [rInnerOuter, chRace]);
        } else {
          innerProfile.push([rInnerOuter, 0]);
        }
        innerProfile.push([rInnerOuter, h / 2 - grooveHalfH]);
        innerProfile.push([rInnerOuter - grooveDepth, h / 2]);
        innerProfile.push([rInnerOuter, h / 2 + grooveHalfH]);
        if (chRace > 0) {
          innerProfile.push([rInnerOuter, h - chRace], [rInnerOuter - chRace, h]);
        } else {
          innerProfile.push([rInnerOuter, h]);
        }
        if (ch > 0) {
          innerProfile.push([r + ch, h], [r, h - ch], [r, ch]);
        } else {
          innerProfile.push([r, h]);
        }

        // Outer race ring
        revolveLoop(outerProfile);
        // Inner race ring
        revolveLoop(innerProfile);

        // Spherical balls
        const count = Math.max(5, Math.min(16, Math.round(p.ballCount ?? 8)));
        const sphereGeom = new THREE.SphereGeometry(ballRadius, 12, 8);
        const sPos = sphereGeom.getAttribute("position");
        const sIdx = sphereGeom.getIndex();

        for (let i = 0; i < count; i++) {
          const theta = i * (2 * Math.PI / count);
          const bx = rPitch * Math.cos(theta);
          const by = rPitch * Math.sin(theta);
          const bz = h / 2;

          if (sIdx) {
            for (let k = 0; k < sIdx.count; k++) {
              const idx = sIdx.getX(k);
              positions.push(sPos.getX(idx) + bx, sPos.getY(idx) + by, sPos.getZ(idx) + bz);
            }
          }
        }

        const showCage = (p.cage ?? 1) === 1;
        if (showCage) {
          const cageHalfWidth = Math.min(channelWidth * 0.32, ballRadius * 0.75);
          const cageRIn = rPitch - cageHalfWidth;
          const cageROut = rPitch + cageHalfWidth;
          const baseH = Math.max(0.3, Math.min(ballRadius * 0.38, h * 0.14));
          const zBase0 = Math.max(0.15, h / 2 - ballRadius * 0.92);
          const zBase1 = zBase0 + baseH;

          // Revolve cage base ring
          revolveLoop([[cageRIn, zBase0], [cageROut, zBase0], [cageROut, zBase1], [cageRIn, zBase1]], 24);

          // Crown pillars
          const dBall = 2 * rPitch * Math.sin(Math.PI / count);
          const gap = Math.max(0.1, dBall - 2 * ballRadius);
          const pillarR = Math.max(0.15, Math.min(gap * 0.35, cageHalfWidth * 0.85));
          const pillarH = (h / 2 + ballRadius * 0.45) - zBase0;

          const pillarGeom = new THREE.CylinderGeometry(pillarR, pillarR, pillarH, 8);
          pillarGeom.rotateX(Math.PI / 2);
          const pPos = pillarGeom.getAttribute("position");
          const pIdx = pillarGeom.getIndex();

          for (let i = 0; i < count; i++) {
            const midTheta = (i + 0.5) * (2 * Math.PI / count);
            const px = rPitch * Math.cos(midTheta);
            const py = rPitch * Math.sin(midTheta);
            const pz = zBase0 + pillarH / 2;

            if (pIdx) {
              for (let k = 0; k < pIdx.count; k++) {
                const idx = pIdx.getX(k);
                positions.push(pPos.getX(idx) + px, pPos.getY(idx) + py, pPos.getZ(idx) + pz);
              }
            }
          }
        }
      }

      geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
      geometry.computeVertexNormals();
    } else if (kind === "tray") {
      const w = Math.max(p.width ?? 60, 2);
      const d = Math.max(p.depth ?? 30, 2);
      const h = Math.max(p.height ?? 20, 1);
      const wall = Math.min(Math.max(p.wallThickness ?? 2, 0.4), Math.min(w, d) / 2 - 0.2);
      const floor = Math.min(Math.max(p.floorThickness ?? 2, 0.4), h - 0.5);
      const cr = Math.min(Math.max(p.cornerRadius ?? 4, 0), Math.min(w, d) / 2 - 0.01);
      const inCr = Math.max(0, cr - wall);

      const segmentsPerCorner = 6;
      const getRoundedRectPts = (hw: number, hd: number, r: number): [number, number][] => {
        const pts: [number, number][] = [];
        const effR = Math.min(r, hw, hd);
        if (effR <= 0.01) {
          return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
        }
        const centers: [number, number, number][] = [
          [hw - effR, -hd + effR, -Math.PI / 2],
          [hw - effR, hd - effR, 0],
          [-hw + effR, hd - effR, Math.PI / 2],
          [-hw + effR, -hd + effR, Math.PI],
        ];
        for (const [cx, cy, startAngle] of centers) {
          for (let s = 0; s <= segmentsPerCorner; s++) {
            const a = startAngle + (s / segmentsPerCorner) * (Math.PI / 2);
            pts.push([cx + effR * Math.cos(a), cy + effR * Math.sin(a)]);
          }
        }
        return pts;
      };

      const outerPts = getRoundedRectPts(w / 2, d / 2, cr);
      const innerPts = getRoundedRectPts(w / 2 - wall, d / 2 - wall, inCr);
      const numOuter = outerPts.length;
      const numInner = innerPts.length;

      const positions: number[] = [];

      // 1. Bottom floor solid base at z = 0
      for (let i = 0; i < numOuter; i++) {
        const next = (i + 1) % numOuter;
        positions.push(0, 0, 0, outerPts[next][0], outerPts[next][1], 0, outerPts[i][0], outerPts[i][1], 0);
      }

      // 2. Outer side walls (z = 0 to z = h)
      for (let i = 0; i < numOuter; i++) {
        const next = (i + 1) % numOuter;
        const x0 = outerPts[i][0], y0 = outerPts[i][1];
        const x1 = outerPts[next][0], y1 = outerPts[next][1];
        positions.push(x0, y0, 0, x1, y1, 0, x1, y1, h);
        positions.push(x0, y0, 0, x1, y1, h, x0, y0, h);
      }

      // 3. Inner cavity floor at z = floor
      for (let i = 0; i < numInner; i++) {
        const next = (i + 1) % numInner;
        positions.push(0, 0, floor, innerPts[i][0], innerPts[i][1], floor, innerPts[next][0], innerPts[next][1], floor);
      }

      // 4. Inner side walls (z = floor to z = h, facing inward)
      for (let i = 0; i < numInner; i++) {
        const next = (i + 1) % numInner;
        const x0 = innerPts[i][0], y0 = innerPts[i][1];
        const x1 = innerPts[next][0], y1 = innerPts[next][1];
        positions.push(x0, y0, floor, x1, y1, h, x1, y1, floor);
        positions.push(x0, y0, floor, x0, y0, h, x1, y1, h);
      }

      // 5. Top rim connecting outer and inner boundary at z = h
      for (let i = 0; i < numOuter; i++) {
        const next = (i + 1) % numOuter;
        const o0 = outerPts[i], o1 = outerPts[next];
        const inIdx0 = Math.floor((i / numOuter) * numInner);
        const inIdx1 = Math.floor((next / numOuter) * numInner);
        const i0 = innerPts[inIdx0], i1 = innerPts[inIdx1];
        positions.push(o0[0], o0[1], h, i0[0], i0[1], h, o1[0], o1[1], h);
        positions.push(o1[0], o1[1], h, i0[0], i0[1], h, i1[0], i1[1], h);
      }

      geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
      geometry.computeVertexNormals();
    } else if (kind === "ellipsoid") {
      const rx = Math.max(p.radiusX ?? 15, 0.1);
      const ry = Math.max(p.radiusY ?? 10, 0.1);
      const rz = Math.max(p.radiusZ ?? 10, 0.1);
      geometry = new THREE.SphereGeometry(1, 32, 20).scale(rx, ry, rz).translate(0, 0, rz);
    } else if (kind === "spring") {
      const R_bot = Math.max(p.radius ?? 12, 0.5);
      const R_top = Math.max(p.topRadius ?? p.radius ?? 12, 0.5);
      const rWire = Math.max(p.wireRadius ?? 1.5, 0.1);
      const H = Math.max(p.height ?? 40, 1);
      const turns = Math.max(p.turns ?? 6, 0.5);
      const endStyle = p.endStyle ?? 0;
      const wireShape = p.wireShape ?? 0;

      const Theta = 2 * Math.PI * turns;
      const K = Math.max(16, Math.min(600, Math.round(turns * 28)));
      const M = wireShape === 1 ? 4 : 12;
      const positions: number[] = [];
      const ringPts: [number, number, number][][] = [];

      for (let k = 0; k <= K; k++) {
        const u = k / K;
        const t = u * Theta;
        const Ru = R_bot + (R_top - R_bot) * u;
        const cx = Ru * Math.cos(t);
        const cy = Ru * Math.sin(t);
        const cz = u * H;

        const dR_du = R_top - R_bot;
        const dR_dt = Theta > 0 ? dR_du / Theta : 0;
        const tx = dR_dt * Math.cos(t) - Ru * Math.sin(t);
        const ty = dR_dt * Math.sin(t) + Ru * Math.cos(t);
        const tz = Theta > 0 ? H / Theta : 0;
        const tLen = Math.hypot(tx, ty, tz) || 1;
        const Tx = tx / tLen, Ty = ty / tLen, Tz = tz / tLen;

        const nx = ty;
        const ny = -tx;
        const nLen = Math.hypot(nx, ny) || 1;
        const Nx = nx / nLen, Ny = ny / nLen, Nz = 0;

        const Bx = Ty * Nz - Tz * Ny;
        const By = Tz * Nx - Tx * Nz;
        const Bz = Tx * Ny - Ty * Nx;

        const currentRing: [number, number, number][] = [];
        for (let j = 0; j < M; j++) {
          let px: number, py: number, pz: number;
          if (wireShape === 1) {
            const sx = (j === 0 || j === 3 ? -1 : 1) * rWire;
            const sy = (j === 0 || j === 1 ? -1 : 1) * rWire;
            px = cx + sx * Nx + sy * Bx;
            py = cy + sx * Ny + sy * By;
            pz = cz + sx * Nz + sy * Bz;
          } else {
            const phi = (j * 2 * Math.PI) / M;
            const cosPhi = Math.cos(phi);
            const sinPhi = Math.sin(phi);
            px = cx + rWire * (cosPhi * Nx + sinPhi * Bx);
            py = cy + rWire * (cosPhi * Ny + sinPhi * By);
            pz = cz + rWire * (cosPhi * Nz + sinPhi * Bz);
          }
          if (endStyle === 1) {
            if (pz < 0) pz = 0;
            if (pz > H) pz = H;
          }
          currentRing.push([px, py, pz]);
        }
        ringPts.push(currentRing);
      }

      for (let k = 0; k < K; k++) {
        const r0 = ringPts[k];
        const r1 = ringPts[k + 1];
        for (let j = 0; j < M; j++) {
          const jNext = (j + 1) % M;
          const p00 = r0[j];
          const p10 = r0[jNext];
          const p01 = r1[j];
          const p11 = r1[jNext];

          positions.push(...p00, ...p10, ...p11);
          positions.push(...p00, ...p11, ...p01);
        }
      }

      const pStart = ringPts[0];
      const cStartX = R_bot, cStartY = 0, cStartZ = 0;
      for (let j = 0; j < M; j++) {
        const jNext = (j + 1) % M;
        positions.push(cStartX, cStartY, cStartZ, ...pStart[jNext], ...pStart[j]);
      }

      const pEnd = ringPts[K];
      const cEndX = R_top * Math.cos(Theta), cEndY = R_top * Math.sin(Theta), cEndZ = H;
      for (let j = 0; j < M; j++) {
        const jNext = (j + 1) % M;
        positions.push(cEndX, cEndY, cEndZ, ...pEnd[j], ...pEnd[jNext]);
      }

      geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(positions), 3));
      geometry.computeVertexNormals();
    } else if (kind === "hinge") {
      const L = Math.max(10, p.length ?? 40);
      const W = Math.max(5, p.leafWidth ?? 15);
      const T = Math.max(1.2, p.leafThickness ?? 3.0);
      const pinDia = Math.max(3.0, p.pinDiameter ?? 7.0);
      const Rk = Math.max(T * 0.65, pinDia / 2);
      const rawN = Math.max(3, Math.min(15, Math.round(p.knuckleCount ?? 3)));
      const N = rawN % 2 === 0 ? rawN + 1 : rawN;
      const c = Math.max(0.05, Math.min(2.0, p.clearance ?? 0.30));
      const kLen = Math.max(1.0, (L - (N - 1) * c) / N);
      const yStartAll = -L / 2;

      const leftGeom = new THREE.BoxGeometry(W, L, T).translate(-(Rk + c + W / 2), 0, T / 2);
      const rightGeom = new THREE.BoxGeometry(W, L, T).translate(+(Rk + c + W / 2), 0, T / 2);
      const knuckleGeoms: THREE.BufferGeometry[] = [];
      for (let i = 0; i < N; i++) {
        const yK = yStartAll + i * (kLen + c) + kLen / 2;
        const kGeom = new THREE.CylinderGeometry(Rk, Rk, kLen, 20).translate(0, yK, Rk);
        knuckleGeoms.push(kGeom);
        if (i % 2 === 0) {
          // Leaf 1 (left) connecting finger
          const finger = new THREE.BoxGeometry(Rk + c, kLen, T).translate(-(Rk + c) / 2, yK, T / 2);
          knuckleGeoms.push(finger);
        } else {
          // Leaf 2 (right) connecting finger
          const finger = new THREE.BoxGeometry(Rk + c, kLen, T).translate(+(Rk + c) / 2, yK, T / 2);
          knuckleGeoms.push(finger);
        }
      }

      const allGeoms = [leftGeom, rightGeom, ...knuckleGeoms];
      const posArr: number[] = [];
      for (const g of allGeoms) {
        const pos = g.getAttribute("position");
        const idx = g.getIndex();
        if (idx) {
          for (let i = 0; i < idx.count; i++) {
            const index = idx.getX(i);
            posArr.push(pos.getX(index), pos.getY(index), pos.getZ(index));
          }
        } else {
          for (let i = 0; i < pos.count; i++) {
            posArr.push(pos.getX(i), pos.getY(i), pos.getZ(i));
          }
        }
        g.dispose();
      }
      geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(posArr), 3));
      geometry.computeVertexNormals();
    } else if (kind === "triangle") {
      const x = ((p.sideLeft ?? 20) ** 2 + (p.base ?? 20) ** 2 - (p.sideRight ?? 20) ** 2) / (2 * (p.base ?? 20));
      const y = Math.sqrt(Math.max(0, (p.sideLeft ?? 20) ** 2 - x ** 2));
      const b = p.base ?? 20;
      const shape = new THREE.Shape().moveTo(-b / 2, -y / 2).lineTo(b / 2, -y / 2).lineTo(x - b / 2, y / 2).closePath();
      geometry = new THREE.ExtrudeGeometry(shape, { depth: p.thickness ?? 10, bevelEnabled: false });
    } else if (kind === "screwHole") {
      const holeR = Math.max(0.2, (p.holeDia ?? 3.4) / 2);
      const style = Math.round(p.headStyle ?? 0);
      const headR = style === 2 ? holeR : Math.max(holeR + 0.1, (p.headDia ?? 6.5) / 2);
      const pocketDepth = Math.max(0, p.pocketDepth ?? p.recess ?? 0);
      const topZ = pocketDepth;
      let pts: THREE.Vector2[];
      if (style === 1) {
        const headDepth = Math.max(0.2, p.headDepth ?? 3.4);
        const depth = Math.max(headDepth + 0.5, p.depth ?? 15);
        pts = [
          new THREE.Vector2(0, topZ),
          new THREE.Vector2(headR, topZ),
          new THREE.Vector2(headR, 0),
          new THREE.Vector2(headR, -headDepth),
          new THREE.Vector2(holeR, -headDepth),
          new THREE.Vector2(holeR, -depth),
          new THREE.Vector2(0, -depth),
        ];
      } else if (style === 0) {
        const angle = Math.max(30, Math.min(150, p.headAngle ?? 90)) * (Math.PI / 180);
        const coneH = (headR - holeR) / Math.tan(angle / 2);
        const depth = Math.max(coneH + 0.5, p.depth ?? 15);
        pts = [
          new THREE.Vector2(0, topZ),
          new THREE.Vector2(headR, topZ),
          new THREE.Vector2(headR, 0),
          new THREE.Vector2(holeR, -coneH),
          new THREE.Vector2(holeR, -depth),
          new THREE.Vector2(0, -depth),
        ];
      } else {
        const depth = Math.max(1, p.depth ?? 15);
        pts = [
          new THREE.Vector2(0, topZ),
          new THREE.Vector2(holeR, topZ),
          new THREE.Vector2(holeR, -depth),
          new THREE.Vector2(0, -depth),
        ];
      }
      geometry = new THREE.LatheGeometry(pts, 24);
      geometry.rotateX(Math.PI / 2);
    } else if (kind === "skadisHook") {
      const hook = hookLayout(p);
      const r = hook.hookWidth / 2;
      const half = hook.hookHeight / 2 - r;
      const cap = new THREE.Shape();
      cap.absarc(0, -half, r, Math.PI, 2 * Math.PI, false);
      cap.absarc(0, half, r, 0, Math.PI, false);
      geometry = new THREE.ExtrudeGeometry(cap, { depth: hook.reach, bevelEnabled: false });
    } else if (kind === "skadisBin") {
      const bin = binLayout(p);
      const profile = new THREE.Shape(bin.side.map(([y, z]) => new THREE.Vector2(y, z)));
      geometry = new THREE.ExtrudeGeometry(profile, { depth: bin.width, bevelEnabled: false });
      geometry.rotateX(Math.PI / 2).rotateZ(Math.PI / 2)
        .translate(-bin.width / 2, -(bin.depth + bin.reach) / 2, 0);
    } else if (kind === "skadisPlug") {
      const cap = new THREE.Shape();
      cap.absarc(0, -5, 4, Math.PI, 2 * Math.PI, false);
      cap.absarc(0, 5, 4, 0, Math.PI, false);
      geometry = new THREE.ExtrudeGeometry(cap, { depth: p.capThickness ?? 1.2, bevelEnabled: false });
    } else if (kind === "domino") {
      const isMortise = (p.type ?? 0) === 0;
      const th = p.thickness ?? 8;
      const w = p.width ?? 28;
      if (isMortise) {
        const depth = p.depth ?? 25;
        geometry = new THREE.BoxGeometry(w, th, depth).translate(0, 0, -depth / 2);
      } else {
        const len = p.length ?? 50;
        geometry = new THREE.BoxGeometry(w, th, len).translate(0, 0, len / 2);
      }
    } else {
      geometry = new THREE.BoxGeometry(20, 20, 20).translate(0, 0, 10);
    }
    const isHolePreview = kind === "screwHole" || (kind === "domino" && (p.type ?? 0) === 0);
    this.placementPreview = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      color: isHolePreview ? 0xff4433 : 0x25b7bd,
      transparent: true,
      opacity: isHolePreview ? 0.55 : 0.42,
      depthWrite: false,
      roughness: 0.45,
      side: THREE.DoubleSide,
    }));
    this.placementPreview.renderOrder = 20;
    this.placementPreview.visible = false;
    if (kind === "sketch") {
      // Which way the drawing runs on the plane, and which way it extrudes:
      // red X and green Y along the plane, teal out of it.
      const length = 18;
      for (const [direction, color, scale] of [
        [new THREE.Vector3(1, 0, 0), 0xd2544c, 1],
        [new THREE.Vector3(0, 1, 0), 0x3f9a55, 1],
        [new THREE.Vector3(0, 0, 1), 0x0a8f8d, 1.3],
      ] as const) {
        const arrow = new THREE.ArrowHelper(direction, new THREE.Vector3(), length * scale, color, length * 0.2 * scale, length * 0.11 * scale);
        arrow.traverse((child) => {
          const material = (child as THREE.Mesh).material as THREE.Material | undefined;
          if (material) { material.depthTest = false; material.transparent = true; }
          child.renderOrder = 21;
        });
        this.placementPreview.add(arrow);
      }
    }
    this.scene.add(this.placementPreview);
  }

  /**
   * The face arrow under the pointer, if any. An exact hit wins; otherwise the
   * arrow whose on-screen box (grown by a grab margin) holds the pointer, so a
   * fingertip or stylus does not have to land on the arrow's few pixels, and
   * a press near it is never read as a click on the face behind it.
   */
  private pushPullHandleAt(e: PointerEvent): THREE.Object3D | null {
    if (!this.pushPullHandles.visible) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.pushPullHandleMeshes, true)[0];
    if (hit) return hit.object;
    const margin = e.pointerType === "mouse" ? 8 : 30;
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    let best: THREE.Object3D | null = null;
    let bestDist = Infinity;
    for (const handle of this.pushPullHandleMeshes) {
      handle.updateWorldMatrix(true, true);
      const box = new THREE.Box3().setFromObject(handle);
      if (box.isEmpty()) continue;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i < 8; i++) {
        const v = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(this.camera);
        const x = ((v.x + 1) / 2) * rect.width;
        const y = ((1 - v.y) / 2) * rect.height;
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
      if (px < minX - margin || px > maxX + margin || py < minY - margin || py > maxY + margin) continue;
      const dist = Math.hypot(px - (minX + maxX) / 2, py - (minY + maxY) / 2);
      if (dist < bestDist) { bestDist = dist; best = handle; }
    }
    return best;
  }

  /**
   * Starts a push/pull if the pointer went down on one of the face arrows.
   * The whole gesture resolves to a signed distance along the face normal,
   * so the projected screen direction of that normal is computed once here
   * rather than re-derived every move.
   */
  private beginPushPull(e: PointerEvent): boolean {
    if (!this.pushPullHandles.visible) return false;
    const id = (this.selectedFace && this.isOwnerOrAncestorSelected(this.selectedFace.partId))
      ? this.selectedFace.partId
      : (this.selectedIds.length === 1 ? this.selectedIds[0] : null);
    const view = id ? this.parts.get(id) : undefined;
    const faces = view?.faces;
    if (!id || !view || !faces) return false;

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hitObject = this.pushPullHandleAt(e);
    if (!hitObject) return false;

    // intersectObjects(recursive) can report a child cone/shaft, so walk up
    // to whichever ancestor actually carries the face index.
    let handle: THREE.Object3D | null = hitObject;
    while (handle && handle.userData.faceIndex === undefined) handle = handle.parent;
    if (!handle || handle.userData.partId !== id) return false;
    const face = faces[handle.userData.faceIndex as number];
    const anchor = face ? this.pushPullAnchor(id, face) : null;
    if (!face || !anchor) return false;

    const at = face.planar
      ? this.renderedFaceCenter(view, handle.userData.faceIndex as number, face.point)
      : this.kernelLocalToWorld(view, anchor.point);
    const worldNormal = this.kernelNormalToWorld(view, anchor.normal);
    const project = (p: THREE.Vector3) => {
      const v = p.clone().project(this.camera);
      return { x: ((v.x + 1) / 2) * rect.width, y: ((1 - v.y) / 2) * rect.height };
    };
    const origin = project(at);
    const along = project(at.clone().add(worldNormal));
    const dx = along.x - origin.x;
    const dy = along.y - origin.y;
    const pixelsPerUnit = Math.hypot(dx, dy);
    // Face pointing (almost) straight at or away from the camera: its normal
    // barely projects to any screen direction, so a drag cannot express a
    // distance along it. Orbit slightly and try again.
    if (pixelsPerUnit < 1e-3) return false;

    const carried = this.continuePushPull(id, anchor.normal, !face.planar);
    this.pushPullDrag = {
      id,
      localPoint: carried?.localPoint ?? anchor.point,
      localNormal: carried?.localNormal ?? anchor.normal,
      screenDir: { x: dx / pixelsPerUnit, y: dy / pixelsPerUnit },
      pixelsPerUnit,
      downScreen: { x: e.clientX, y: e.clientY },
      active: false,
      handle,
      handleBasePosition: handle.position.clone().addScaledVector(worldNormal, -(carried?.distance ?? 0)),
      baseDistance: carried?.distance ?? 0,
      curved: !face.planar,
      worldNormal,
      ephemeral: false,
      view,
      originalGeom: carried?.originalGeom ?? this.cloneGeom(view.geom),
      originalPivot: carried?.originalPivot ?? view.pivot.clone(),
      originalFaces: carried ? carried.originalFaces : view.faces,
      lastPreviewAt: 0,
      previewInFlight: false,
      queuedPreviewDistance: null,
      currentDistance: 0,
      worldPerLocal: this.worldPerLocalAlong(view, anchor.normal),
    };
    this.pushPullGeneration++;
    this.controls.enabled = false;
    this.gizmo.enabled = false;
    e.preventDefault();
    return true;
  }

  /**
   * Starts the same push/pull gesture from anywhere on a planar face while the
   * Face tool is active. Requiring a precise hit on the small arrow made an
   * ordinary face drag fall through to the object's body-move gesture.
   */
  private beginPushPullFromFace(e: PointerEvent): boolean {
    if (
      this.toolMode !== "face" || this.showResult ||
      e.ctrlKey || e.metaKey || e.shiftKey
    ) return false;

    const found = this.raycastFace(e);
    if (!found) return false;
    const { view, groupIndex } = found;
    const partId = [...this.parts.entries()].find(([, candidate]) => candidate === view)?.[0];
    const face = view.faces?.[groupIndex];
    if (!partId || !face || face.pushPullable === false) return false;
    // A curved face is gripped where it was pressed (see pushPullAnchor).
    const anchor = face.planar ? { point: face.point, normal: face.normal } : this.curvedAnchorAt(view, found);

    const rect = this.renderer.domElement.getBoundingClientRect();
    view.group.updateWorldMatrix(true, true);
    const at = face.planar ? this.renderedFaceCenter(view, groupIndex, face.point) : new THREE.Vector3(...found.point);
    const worldNormal = this.kernelNormalToWorld(view, anchor.normal);
    const project = (point: THREE.Vector3) => {
      const projected = point.clone().project(this.camera);
      return {
        x: ((projected.x + 1) / 2) * rect.width,
        y: ((1 - projected.y) / 2) * rect.height,
      };
    };
    const origin = project(at);
    const along = project(at.clone().add(worldNormal));
    const dx = along.x - origin.x;
    const dy = along.y - origin.y;
    const pixelsPerUnit = Math.hypot(dx, dy);
    if (pixelsPerUnit < 1e-3) return false;

    // This temporary arrow follows the drag even when it started away from the
    // selected face's centre. The normal pooled arrow is restored on release.
    const scale = Math.max(MIN_HANDLE_WORLD, this.screenWorldSize(at, PUSH_PULL_HANDLE_SCALE));
    const handle = makeArrow();
    handle.position.copy(at).addScaledVector(worldNormal, scale * 0.2);
    handle.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), worldNormal);
    handle.scale.setScalar(scale);
    this.pushPullHandles.add(handle);

    // This press is also how a face gets selected in every face tool, so it
    // needs the same preview-to-original mapping as a click (see
    // selectableFaceIndex). The arrow above stays on the mesh as drawn.
    const selectedIndex = this.selectableFaceIndex(partId, groupIndex, face);
    if (selectedIndex >= 0) this.selectedFace = { partId, groupIndex: selectedIndex };
    this.selectedIds = [partId];
    this.onSelectObject?.(partId, false);
    this.restoreSelectedFaceHighlight();
    const carried = this.continuePushPull(partId, anchor.normal, !face.planar);
    this.pushPullDrag = {
      id: partId,
      localPoint: carried?.localPoint ?? anchor.point,
      localNormal: carried?.localNormal ?? anchor.normal,
      screenDir: { x: dx / pixelsPerUnit, y: dy / pixelsPerUnit },
      pixelsPerUnit,
      downScreen: { x: e.clientX, y: e.clientY },
      active: false,
      handle,
      handleBasePosition: handle.position.clone().addScaledVector(worldNormal, -(carried?.distance ?? 0)),
      baseDistance: carried?.distance ?? 0,
      curved: !face.planar,
      worldNormal,
      ephemeral: true,
      view,
      originalGeom: carried?.originalGeom ?? this.cloneGeom(view.geom),
      originalPivot: carried?.originalPivot ?? view.pivot.clone(),
      originalFaces: carried ? carried.originalFaces : view.faces,
      lastPreviewAt: 0,
      previewInFlight: false,
      queuedPreviewDistance: null,
      currentDistance: 0,
      worldPerLocal: this.worldPerLocalAlong(view, anchor.normal),
    };
    this.pushPullGeneration++;
    this.controls.enabled = false;
    this.gizmo.enabled = false;
    e.preventDefault();
    return true;
  }

  /**
   * Grabbing the arrow again while a push/pull is still open (dragged, not yet
   * applied) must carry on from that push/pull, not start a new one. The
   * shape on screen is only a preview then: its face sits where the drag left
   * it, which is not a face of the real, saved shape, so a fresh drag asked
   * the kernel to push a face that does not exist — every preview came back
   * empty and nothing moved. Instead, keep the original face and shape and
   * start from the distance already dragged.
   *
   * Taking the open push/pull over also stops the distance box's blur (which
   * abandons it) from reverting the shape underneath the new drag.
   */
  private continuePushPull(id: string, localNormal: Vec3, curved = false) {
    const pending = this.pushPullPending;
    if (!pending || pending.id !== id) return null;
    const n = pending.localNormal;
    // A curved face's normal differs from spot to spot, so gripping it again
    // somewhere else is still the same face (settlePendingPushPull has
    // already dropped the push/pull if it was a different one).
    const sameDirection = n[0] * localNormal[0] + n[1] * localNormal[1] + n[2] * localNormal[2] > 0.999;
    if (!curved && !sameDirection) return null;
    const typed = toMillimetres(Number(this.pushPullLabelEl.value), this.displayUnit);
    this.pushPullPending = null;
    return {
      localPoint: pending.localPoint,
      localNormal: pending.localNormal,
      originalGeom: pending.originalGeom,
      originalPivot: pending.originalPivot,
      originalFaces: pending.originalFaces,
      distance: Number.isFinite(typed) ? typed : 0,
    };
  }

  /** A deep copy of a part's current render geometry — used to snapshot the
   *  pre-drag shape so a live push/pull preview can be reverted exactly if
   *  the drag/pill is abandoned. Mirrors cloneView()'s own geometry clone. */
  private cloneGeom(geom: ThreeGeometry[]): ThreeGeometry[] {
    return geom.map((g) => ({ faces: g.faces.clone(), lines: g.lines.clone() }));
  }

  /** Distance (mm) the pointer currently represents, snapped to PUSH_PULL_DRAG_STEP_MM. */
  private pushPullDistance(e: PointerEvent, drag: PushPullDrag): number {
    const dx = e.clientX - drag.downScreen.x;
    const dy = e.clientY - drag.downScreen.y;
    const along = dx * drag.screenDir.x + dy * drag.screenDir.y;
    return Math.round((drag.baseDistance + along / drag.pixelsPerUnit) / PUSH_PULL_DRAG_STEP_MM) * PUSH_PULL_DRAG_STEP_MM;
  }

  /**
   * Opens the push/pull pill for typing an exact distance, at the same
   * screen position the live-drag readout uses — either from a plain click
   * (no drag) on a face's arrow/hover-highlight, pre-filled at 0, or right
   * after a real drag ends, pre-filled with the distance it dragged to, so
   * that value stays reviewable/adjustable for one more correction instead
   * of vanishing the instant the mouse comes up (as it used to — a drag and
   * a plain click ending in two different states was the actual complaint).
   */
  private showPushPullInput(drag: PushPullDrag, initialValueMm = 0) {
    this.showPushPullInputForFace(
      drag.id,
      drag.localPoint,
      drag.localNormal,
      drag.view,
      drag.originalGeom,
      drag.originalPivot,
      drag.originalFaces,
      drag.worldPerLocal,
      drag.handleBasePosition,
      initialValueMm,
    );
  }

  private showPushPullInputForFace(
    id: string,
    localPoint: Vec3,
    localNormal: Vec3,
    view: PartView,
    originalGeom: ThreeGeometry[],
    originalPivot: THREE.Vector3,
    originalFaces: FaceInfo[] | undefined,
    worldPerLocal: number,
    labelWorldPosition: THREE.Vector3,
    initialValueMm = 0,
  ) {
    // This floating editor belongs only to Push/Pull. Face selection is
    // shared by Wall and the other face tools, so guard here as well as at
    // the caller against a same-frame toolbar switch followed by a click.
    if (!this.facePushPullEnabled) {
      this.pushPullLabelEl.style.display = "none";
      this.pushPullPending = null;
      return;
    }
    this.pushPullPending = {
      id,
      localPoint,
      localNormal,
      view,
      originalGeom,
      originalPivot,
      originalFaces,
      worldPerLocal,
    };
    this.armedFace = { id, localPoint, localNormal, view, worldPerLocal };
    this.pushPullLabelEl.style.display = "block";
    this.positionPushPullLabel(labelWorldPosition, this.kernelNormalToWorld(view, localNormal));
    this.pushPullLabelEl.value = formatLength(initialValueMm, this.displayUnit, this.decimalPlaces);
    this.pushPullLabelEl.style.width = `${Math.max(4.2, this.pushPullLabelEl.value.length + 1.6)}ch`;
    this.pushPullLabelEl.focus();
    this.pushPullLabelEl.select();
    const carried = initialValueMm === 0 ? this.carriedTypedDistance : null;
    this.carriedTypedDistance = null;
    if (carried !== null) {
      this.pushPullLabelEl.value = formatLength(carried, this.displayUnit, this.decimalPlaces);
      this.pushPullLabelEl.style.width = `${Math.max(4.2, this.pushPullLabelEl.value.length + 1.6)}ch`;
      this.pushPullLabelEl.select();
      this.reportPushPullDistance(carried);
      this.previewPendingTyped(carried);
    }
  }

  /** Keeps the value pill beside, never on top of, the arrow. The offset is
   * perpendicular to the face normal's current screen projection and biased
   * upward, so it remains stable and readable as the camera orbits. */
  private positionPushPullLabel(at: THREE.Vector3, worldNormal: THREE.Vector3) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const project = (p: THREE.Vector3) => {
      const v = p.clone().project(this.camera);
      return { x: ((v.x + 1) / 2) * rect.width, y: ((1 - v.y) / 2) * rect.height };
    };
    const base = project(at);
    const along = project(at.clone().add(worldNormal));
    const dx = along.x - base.x;
    const dy = along.y - base.y;
    const length = Math.hypot(dx, dy);
    let px = length > 1e-3 ? -dy / length : -1;
    let py = length > 1e-3 ? dx / length : -1;
    if (py > 0) { px = -px; py = -py; }
    this.pushPullLabelEl.style.left = `${base.x + px * 58}px`;
    this.pushPullLabelEl.style.top = `${base.y + py * 58}px`;
  }

  /**
   * Resolves whatever is in the push/pull pill, on blur/Enter/Escape.
   * `apply` is false only for an explicit Escape — everything else (blur
   * from clicking away, or Enter, which just blurs) tries to apply, but
   * still reverts if the value doesn't clear the same 0.5mm floor a drag
   * itself uses (a typed/dragged-to 0 is not an edit — never turn a
   * parametric node into a baked one for that).
   *
   * Either way ends with the part's geometry in a CORRECT state: applying
   * discards the pre-drag snapshot (the live preview already showing is
   * close enough until the real committed rebuild replaces it shortly);
   * reverting restores that snapshot exactly, since nothing else would
   * otherwise put an abandoned live-preview shape back to what is actually
   * still the document's real, committed state.
   */
  /**
   * Lets go of the selected face entirely.
   *
   * Push/pull can keep its face across an edit because the face survives — it
   * only moves, and pushSelectedFace advances the anchor to match. Hollow,
   * Offset & extrude and Resize face cannot: they SPLIT or remove the face
   * they act on (an offset turns one top face into a ring plus a new face on
   * top of the boss), so the anchor stops matching anything. Holding on to it
   * meant the next edit wrote an op whose face no longer existed, and every
   * rebuild from then on reported "could not be found after rebuilding".
   */
  releaseFace() {
    this.clearTypedPushPullPreview();
    this.unappliedDistance = null;
    if (this.pushPullPending) this.commitOrAbandonPushPull(false);
    else this.pushPullLabelEl.style.display = "none";
    const held = this.selectedFace ? this.parts.get(this.selectedFace.partId) : undefined;
    this.armedFace = null;
    this.selectedFace = null;
    if (held) clearHighlights(held.mesh.geometry as THREE.BufferGeometry);
    this.pushPullHandles.visible = false;
    this.pushPullHandleHovered = false;
  }

  /** Closes the face's typed-distance pill without applying anything, putting
   *  the previewed geometry back. Call this BEFORE committing some other edit
   *  to the same face: left open, the pill resolves later and restores its
   *  pre-edit snapshot over the top of the new shape — which looked like the
   *  wall vanishing again until the face was pushed or pulled. */
  dismissFaceInput() {
    if (this.pushPullPending) this.commitOrAbandonPushPull(false);
  }

  /** Pushes or pulls the selected face by a distance in WORLD millimetres,
   *  through the same path (and the same scale conversion and position
   *  correction) a drag would take. Returns false when no face is armed, or
   *  when the distance is below the MIN_PUSH_PULL_MM floor a drag uses. */
  pushSelectedFace(worldDistance: number): boolean {
    const armed = this.armedFace;
    if (!armed || !Number.isFinite(worldDistance) || Math.abs(worldDistance) < MIN_PUSH_PULL_MM) return false;
    this.unappliedDistance = null;
    // Back to the saved shape first: the edit is measured from it, and its
    // pivot is what keeps the rest of the part in place (applyPushPull).
    this.clearTypedPushPullPreview();
    // Close the pill first if it is still open, so it cannot resolve later
    // and restore its snapshot over the top of this edit.
    this.dismissFaceInput();
    const selectedFace = this.selectedFace?.partId === armed.id ? armed.view.faces?.[this.selectedFace.groupIndex] : undefined;
    if (selectedFace && !selectedFace.planar) {
      void (async () => {
        const reason = await this.onCheckPushPull?.(armed.id, {
          point: armed.localPoint,
          normal: armed.localNormal,
          distance: this.toLocalDistance(worldDistance, armed.worldPerLocal),
        }) ?? null;
        if (reason) {
          this.onPushPullRefused?.(reason);
          return;
        }
        this.pushArmedFace(armed, worldDistance);
      })();
      return true;
    }
    this.pushArmedFace(armed, worldDistance);
    return true;
  }

  private pushArmedFace(armed: NonNullable<Scene["armedFace"]>, worldDistance: number) {
    void this.applyPushPull({
      ...armed,
      // Only the pill's revert path reads these; applyPushPull does not touch
      // originalGeom, and takes the pivot as it stands right now.
      originalGeom: [],
      originalPivot: armed.view.pivot.clone(),
      originalFaces: undefined,
    }, worldDistance);
    // The face is still there — it has simply moved. Keeping it armed, at
    // where it now is, means a second edit does not need the face clicking
    // again (which said "Click the face again, then set the distance." and
    // left a stale size behind, so a Size typed after one edit measured
    // against the shape BEFORE it).
    const travel = this.toLocalDistance(worldDistance, armed.worldPerLocal);
    this.armedFace = {
      ...armed,
      localPoint: [
        armed.localPoint[0] + armed.localNormal[0] * travel,
        armed.localPoint[1] + armed.localNormal[1] * travel,
        armed.localPoint[2] + armed.localNormal[2] * travel,
      ],
    };
  }

  private commitOrAbandonPushPull(apply: boolean, keepDistance = false) {
    // The pill's own preview stops here; its snapshot is pending's.
    if (this.typedPreview && !this.typedPreview.snapshot) this.typedPreview = null;
    this.pushPullLabelEl.classList.remove("blocked");
    const pending = this.pushPullPending;
    this.pushPullPending = null;
    this.pushPullGeneration++; // invalidates any still-in-flight preview — see applyFinalPushPullPreview
    this.pushPullLabelEl.style.display = "none";
    this.onDragChange?.(false);
    if (!pending) return;

    const distance = toMillimetres(Number(this.pushPullLabelEl.value), this.displayUnit);
    const valid = apply && Number.isFinite(distance) && Math.abs(distance) >= MIN_PUSH_PULL_MM;
    if (valid) this.unappliedDistance = null;
    if (valid && this.pendingIsCurved(pending)) {
      void this.commitCheckedPushPull(pending, distance);
    } else if (valid) {
      this.commitPushPull(pending, distance);
    } else {
      this.revertPushPull(pending, keepDistance);
    }
  }

  /** A pending push/pull on a curved face: the saved face list has no flat
   *  face at its grip point. */
  private pendingIsCurved(pending: PushPullPending): boolean {
    return !!pending.originalFaces && this.faceIndexAt(pending.originalFaces, pending.localPoint, pending.localNormal) < 0;
  }

  /** Writes the push/pull and keeps the face armed where it now is. */
  private commitPushPull(pending: PushPullPending, distance: number) {
    this.disposeGeom(pending.originalGeom);
    const travelled = this.toLocalDistance(distance, pending.worldPerLocal);
    this.armedFace = {
      id: pending.id,
      localPoint: [
        pending.localPoint[0] + pending.localNormal[0] * travelled,
        pending.localPoint[1] + pending.localNormal[1] * travelled,
        pending.localPoint[2] + pending.localNormal[2] * travelled,
      ],
      localNormal: pending.localNormal,
      view: pending.view,
      worldPerLocal: pending.worldPerLocal,
    };
    void this.applyPushPull(pending, distance);
  }

  /** Curved faces are checked before the document changes: a refused one
   *  used to be written, fail silently in the rebuild, then get pruned —
   *  no message, but a stray Undo step and another face left selected. */
  private async commitCheckedPushPull(pending: PushPullPending, distance: number) {
    const reason = await this.onCheckPushPull?.(pending.id, {
      point: pending.localPoint,
      normal: pending.localNormal,
      distance: this.toLocalDistance(distance, pending.worldPerLocal),
    }) ?? null;
    if (reason) {
      this.revertPushPull(pending);
      this.onPushPullRefused?.(reason);
      return;
    }
    this.commitPushPull(pending, distance);
  }

  /** Puts the part back exactly as it was before the push/pull. */
  private revertPushPull(pending: PushPullPending, keepDistance = false) {
    this.restoreGeom(pending.view, pending.originalGeom, pending.originalPivot);
    // Previews replace the part's face list (and re-point the selected face
    // into it) so the arrow can follow the drag. Put both back as well, or
    // the arrow and the next drag keep working from faces of a shape that
    // was never saved: the arrow pointed the wrong way and the next pull
    // could not find its face.
    if (pending.originalFaces) {
      pending.view.faces = pending.originalFaces;
      if (this.selectedFace?.partId === pending.id) {
        // A flat face by its plane; a curved one by where it is.
        let index = this.faceIndexAt(pending.originalFaces, pending.localPoint, pending.localNormal);
        if (index < 0) index = this.faceGroupNear(pending.view, pending.localPoint);
        if (index >= 0) this.selectedFace.groupIndex = index;
      }
    }
    this.restoreSelectedFaceHighlight();
    // Nothing was applied, so nothing is left in the panel to apply later —
    // unless the push/pull only moved on to another face, which takes the
    // same number with it.
    if (!keepDistance) this.reportPushPullDistance(0);
  }

  /** Tells the panel the distance, and remembers it for the next face. */
  private reportPushPullDistance(worldDistance: number) {
    this.unappliedDistance = Number.isFinite(worldDistance) && Math.abs(worldDistance) >= MIN_PUSH_PULL_MM ? worldDistance : null;
    this.onPushPullDistanceChange?.(worldDistance);
  }

  /**
   * Writes a finished push/pull to the document: the distance converted back
   * into the kernel's own frame, plus whatever position change keeps the
   * rest of the object exactly where it was.
   *
   * That correction needs the edited solid's NEW bounding-box centre, which
   * only the kernel knows, so this asks for one more local preview build
   * first — cheap, and the shape already on screen covers the wait. An
   * unscaled part never needs it (pivotDrift is identically zero there), so
   * the common case skips the round trip entirely. If the build fails the op
   * still goes through uncorrected: the shape is what matters, and the real
   * rebuild has its own retries.
   */
  private async applyPushPull(pending: PushPullPending, world: number) {
    const op = {
      point: pending.localPoint,
      normal: pending.localNormal,
      distance: this.toLocalDistance(world, pending.worldPerLocal),
    };
    let shift: Vec3 = [0, 0, 0];
    const scale = pending.view.group.scale;
    if (scale.x !== 1 || scale.y !== 1 || scale.z !== 1) {
      const preview = await this.onPreviewPushPull?.(pending.id, op);
      const centre = preview ? meshCentre(preview.mesh) : null;
      if (centre) {
        const drift = this.pivotDrift(pending.view, pending.originalPivot, centre);
        shift = [-drift.x, -drift.y, -drift.z];
      }
    }
    this.onPushPullFace?.(pending.id, op, shift);
  }

  /**
   * A press anywhere but the open push/pull's own face (or its arrow) drops
   * that unapplied push/pull BEFORE anything reads the part's shape. Left
   * open, the next face's drag snapshotted the shape with the first pull
   * still previewed in it, so cancelling the second pull put the first one
   * back instead of the saved shape — the first pull looked remembered.
   */
  private settlePendingPushPull(e: PointerEvent) {
    const pending = this.pushPullPending;
    if (!pending || this.toolMode !== "face" || e.button !== 0) return;
    // Its own arrow carries on with it (see continuePushPull).
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    if (this.pushPullHandleAt(e)) return;
    // So does the face itself, where the drag has moved it to. The preview
    // keeps the selected face pointed at that moved face (applyPreviewMesh),
    // so a hit on exactly that face of that part is the same face.
    const found = this.raycastFace(e);
    const hitId = found ? [...this.parts.entries()].find(([, view]) => view === found.view)?.[0] : undefined;
    if (found && hitId === pending.id && this.selectedFace?.partId === pending.id &&
      found.groupIndex === this.selectedFace.groupIndex) return;
    this.commitOrAbandonPushPull(false, !!found);
  }

  /** Index of the planar face that has this normal and whose plane holds
   *  this point (nearest centre wins); -1 if none. */
  private faceIndexAt(faces: FaceInfo[], point: Vec3, normal: Vec3): number {
    let best = -1;
    let bestDistance = Infinity;
    faces.forEach((face, i) => {
      if (!face.planar) return;
      const facing = face.normal[0] * normal[0] + face.normal[1] * normal[1] + face.normal[2] * normal[2];
      if (facing < 0.999) return;
      const offset = [point[0] - face.point[0], point[1] - face.point[1], point[2] - face.point[2]];
      if (Math.abs(offset[0] * normal[0] + offset[1] * normal[1] + offset[2] * normal[2]) > 1e-3) return;
      const distance = Math.hypot(offset[0], offset[1], offset[2]);
      if (distance < bestDistance) { bestDistance = distance; best = i; }
    });
    return best;
  }

  /** Puts a part's render geometry (and its matching pivot) back to a saved
   *  snapshot, disposing whatever was showing before the restore. Used to
   *  revert an abandoned push/pull's live preview — see
   *  commitOrAbandonPushPull. */
  private restoreGeom(view: PartView, geom: ThreeGeometry[], pivot: THREE.Vector3) {
    const stale = view.geom;
    view.geom = geom;
    view.pivot = pivot;
    view.mesh.geometry = geom[0].faces;
    view.wire.geometry = geom[0].lines;
    clearHighlights(view.mesh.geometry as THREE.BufferGeometry);
    this.applyPlacements();
    this.applyMaterials();
    this.disposeGeom(stale);
  }

  private disposeGeom(geom: ThreeGeometry[]) {
    for (const g of geom) {
      g.faces.dispose();
      g.lines.dispose();
    }
  }

  /**
   * One live preview sample during a push/pull drag: a real (throttled, see
   * PUSH_PULL_PREVIEW_MS) kernel rebuild of just this node with `distance`
   * tentatively applied, swapped into the part's actual Three.js geometry —
   * not just the arrow sliding, the shape itself growing/shrinking, the way
   * every other drag in this app already shows its result live. Nothing is
   * written to the document; the real edit only happens once the drag ends
   * and the pill is committed (see commitOrAbandonPushPull).
   */
  private requestPushPullPreview(drag: PushPullDrag, distance: number) {
    drag.queuedPreviewDistance = distance;
    if (drag.previewInFlight) return;
    drag.previewInFlight = true;

    void (async () => {
      while (this.pushPullDrag === drag && drag.queuedPreviewDistance !== null) {
        const nextDistance = drag.queuedPreviewDistance;
        drag.queuedPreviewDistance = null;
        const preview = await this.onPreviewPushPull?.(drag.id, {
          point: drag.localPoint,
          normal: drag.localNormal,
          distance: this.toLocalDistance(nextDistance, drag.worldPerLocal),
        });
        // The drag may have ended (or a newer one started) while this was in
        // flight. Never let that stale result overwrite the current scene.
        if (this.pushPullDrag !== drag) break;
        if (preview) this.applyPreviewMesh(drag, preview);
        if (drag.curved) {
          drag.previewBlocked = !preview;
          this.pushPullLabelEl.classList.toggle("blocked", !preview);
        }
      }
      drag.previewInFlight = false;
    })();
  }

  /**
   * Shows the selected face pushed/pulled by a distance typed in the side
   * panel, without writing anything; null (or under the 0.5 mm floor) puts
   * the saved shape back. Resolves to null when shown, or to the reason the
   * kernel cannot build it (the saved shape is then shown instead).
   */
  async previewTypedPushPull(worldDistance: number | null): Promise<string | null> {
    const armed = this.armedFace;
    const valid = worldDistance !== null && Number.isFinite(worldDistance) && Math.abs(worldDistance) >= MIN_PUSH_PULL_MM;
    // null only ends the preview; a number (even 0) is what the panel holds.
    if (worldDistance !== null) this.unappliedDistance = valid ? worldDistance : null;
    if (!valid || !armed || !this.facePushPullEnabled || this.pushPullDrag || this.pushPullPending) {
      // Only the panel's own preview: the pill's belongs to the pill.
      if (this.typedPreview?.snapshot) this.clearTypedPushPullPreview();
      return null;
    }
    if (this.typedPreview && (this.typedPreview.id !== armed.id || !this.typedPreview.snapshot)) this.clearTypedPushPullPreview();
    let preview = this.typedPreview;
    if (!preview) {
      const groupIndex = this.selectedFace?.partId === armed.id ? this.selectedFace.groupIndex : null;
      const face = groupIndex !== null ? armed.view.faces?.[groupIndex] : undefined;
      preview = this.typedPreview = {
        id: armed.id,
        view: armed.view,
        localPoint: armed.localPoint,
        localNormal: armed.localNormal,
        worldPerLocal: armed.worldPerLocal,
        curved: !!face && !face.planar,
        currentDistance: 0,
        snapshot: {
          originalGeom: this.cloneGeom(armed.view.geom),
          originalPivot: armed.view.pivot.clone(),
          originalFaces: armed.view.faces,
          groupIndex,
        },
        queued: null,
        inFlight: false,
        waiting: [],
      };
    }
    if (await this.runTypedPreview(preview, worldDistance!)) return null;
    const reason = await this.onCheckPushPull?.(armed.id, {
      point: armed.localPoint,
      normal: armed.localNormal,
      distance: this.toLocalDistance(worldDistance!, armed.worldPerLocal),
    }).catch(() => null) ?? null;
    return reason ?? "This face cannot be moved that far. Try a smaller distance.";
  }

  /** The pill's typed number, previewed on the part (see TypedPushPullPreview). */
  private previewPendingTyped(worldDistance: number) {
    const pending = this.pushPullPending;
    if (!pending || this.pushPullDrag) return;
    let preview = this.typedPreview;
    if (!preview || preview.snapshot || preview.id !== pending.id) {
      this.clearTypedPushPullPreview();
      preview = this.typedPreview = {
        id: pending.id,
        view: pending.view,
        localPoint: pending.localPoint,
        localNormal: pending.localNormal,
        worldPerLocal: pending.worldPerLocal,
        curved: this.pendingIsCurved(pending),
        currentDistance: 0,
        snapshot: null,
        queued: null,
        inFlight: false,
        waiting: [],
      };
    }
    // Under 0.5 mm the kernel leaves the face alone, so that previews as
    // the saved shape — which is right for a cleared or zero pill.
    void this.runTypedPreview(preview, worldDistance);
  }

  /** One build at a time; typing faster than the kernel skips straight to
   *  the newest number. Resolves true when the newest number was shown. */
  private runTypedPreview(preview: TypedPushPullPreview, worldDistance: number): Promise<boolean> {
    preview.queued = worldDistance;
    const done = new Promise<boolean>((resolve) => preview.waiting.push(resolve));
    if (preview.inFlight) return done;
    preview.inFlight = true;
    void (async () => {
      let ok = true;
      while (this.typedPreview === preview && preview.queued !== null) {
        const distance = preview.queued;
        preview.queued = null;
        let build: PreviewBuild | null = null;
        try {
          build = await this.onPreviewPushPull?.(preview.id, {
            point: preview.localPoint,
            normal: preview.localNormal,
            distance: this.toLocalDistance(distance, preview.worldPerLocal),
          }) ?? null;
        } catch {
          build = null;
        }
        if (this.typedPreview !== preview) { ok = true; break; }
        ok = !!build;
        if (!preview.snapshot) this.pushPullLabelEl.classList.toggle("blocked", !build);
        if (build) {
          preview.currentDistance = distance;
          this.applyPreviewMesh(preview, build);
        } else if (preview.snapshot && preview.queued === null) {
          // Show the real shape rather than a stale result for an older number.
          this.clearTypedPushPullPreview();
        }
      }
      preview.inFlight = false;
      for (const resolve of preview.waiting.splice(0)) resolve(ok);
    })();
    return done;
  }

  /** Ends a panel-typed preview and puts the saved shape back. */
  private clearTypedPushPullPreview() {
    const preview = this.typedPreview;
    if (!preview) return;
    this.typedPreview = null;
    const saved = preview.snapshot;
    if (!saved) return; // the pill's pushPullPending snapshot reverts it
    preview.view.faces = saved.originalFaces;
    this.restoreGeom(preview.view, saved.originalGeom, saved.originalPivot);
    if (saved.groupIndex !== null && this.selectedFace?.partId === preview.id) this.selectedFace.groupIndex = saved.groupIndex;
    this.restoreSelectedFaceHighlight();
  }

  /** A rebuild is replacing the previewed part: drop the saved shape without
   *  putting it back, since the rebuild is the newer truth. */
  private dropTypedPushPullPreview() {
    const saved = this.typedPreview?.snapshot;
    const id = this.typedPreview?.id;
    this.typedPreview = null;
    if (!saved) return;
    if (saved.groupIndex !== null && this.selectedFace && this.selectedFace.partId === id) this.selectedFace.groupIndex = saved.groupIndex;
    this.disposeGeom(saved.originalGeom);
  }

  private applyPreviewMesh(drag: PushPullPreviewTarget, preview: PreviewBuild) {
    // syncKernelGeometry reuses/mutates drag.view.geom's existing
    // BufferGeometry objects in place whenever the array length already
    // matches (always true here — one mesh in, one geometry pair out), so
    // the returned array IS (by reference) the same one passed in. Nothing
    // new is allocated on an ordinary preview frame, so there is nothing to
    // dispose here — disposing what this returns would destroy buffers the
    // mesh is still actively using. drag.originalGeom (a separate CLONE
    // taken before the drag began) is what preserves the true pre-drag
    // state; it is untouched by any of this and is what gets disposed or
    // restored once the drag actually ends — see commitOrAbandonPushPull.
    drag.view.geom = syncKernelGeometry(preview.mesh, drag.view.geom);
    drag.view.pivot = this.centreGeometry(drag.view.geom);
    drag.view.mesh.geometry = drag.view.geom[0].faces;
    drag.view.wire.geometry = drag.view.geom[0].lines;
    // Faces too, not just geometry — this is what the push/pull arrow (and
    // findFace/beginPushPullFromHover, for starting the NEXT drag) reads.
    // Without updating this too, the arrow stayed at its pre-drag position
    // until the next real, committed rebuild eventually corrected it —
    // visibly snapping a second or so later even though the shape itself
    // was already right. updatePushPullOverlay() runs every frame (see
    // renderFrame), so this alone is enough to move the arrow immediately;
    // no extra call needed here.
    if (preview.faces) {
      drag.view.faces = preview.faces;
      if (this.selectedFace?.partId === drag.id && drag.curved) {
        // A curved face has no plane to match; find it at where it now is.
        const travelled = this.toLocalDistance(drag.currentDistance, drag.worldPerLocal);
        const index = this.faceGroupNear(drag.view, [
          drag.localPoint[0] + drag.localNormal[0] * travelled,
          drag.localPoint[1] + drag.localNormal[1] * travelled,
          drag.localPoint[2] + drag.localNormal[2] * travelled,
        ]);
        if (index >= 0) this.selectedFace.groupIndex = index;
      } else if (this.selectedFace?.partId === drag.id) {
        const travelled = this.toLocalDistance(drag.currentDistance, drag.worldPerLocal);
        const expected: Vec3 = [
          drag.localPoint[0] + drag.localNormal[0] * travelled,
          drag.localPoint[1] + drag.localNormal[1] * travelled,
          drag.localPoint[2] + drag.localNormal[2] * travelled,
        ];
        let bestIndex = this.selectedFace.groupIndex;
        let bestDistance = Infinity;
        for (let i = 0; i < preview.faces.length; i++) {
          const candidate = preview.faces[i];
          if (!candidate.planar) continue;
          const facing = candidate.normal[0] * drag.localNormal[0] +
            candidate.normal[1] * drag.localNormal[1] +
            candidate.normal[2] * drag.localNormal[2];
          if (facing < 0.9) continue;
          const distance = Math.hypot(
            candidate.point[0] - expected[0],
            candidate.point[1] - expected[1],
            candidate.point[2] - expected[2],
          );
          if (distance < bestDistance) {
            bestDistance = distance;
            bestIndex = i;
          }
        }
        this.selectedFace.groupIndex = bestIndex;
      }
    }
    this.applyPlacements();
    this.applyMaterials();
    this.restoreSelectedFaceHighlight();
  }

  private applyTypedDimension(input: HTMLInputElement) {
    const id = input.dataset.nodeId;
    const current = Number(input.dataset.currentSize);
    const parsed = evaluateMathExpression(input.value);
    const desired = parsed !== null ? toMillimetres(parsed, this.displayUnit) : NaN;
    if (!Number.isFinite(current) || current <= 0 || !Number.isFinite(desired) || desired <= 0) {
      this.updateResizeOverlay();
      return;
    }
    const ratio = desired / current;
    const worldAxis = this.dimensionInputs.indexOf(input) as 0 | 1 | 2;
    let axis = worldAxis;

    if (id !== "multi") {
      // The readouts measure the world-space box, but scale lives on the
      // object's own axes. Once it is rotated (say 90° about Z) the world
      // width is the local depth, so typing a width must scale whichever
      // local axis currently points most nearly along that world axis.
      const rotated = id ? findNode(this.lastNodes, id) : undefined;
      if (rotated) {
        const m = new THREE.Matrix4().makeRotationFromEuler(
          new THREE.Euler(rotated.rotation[0] * DEG, rotated.rotation[1] * DEG, rotated.rotation[2] * DEG, "XYZ"),
        );
        let best = 0;
        for (let local = 0; local < 3; local++) {
          // Column `local` of the rotation is that local axis in world space.
          if (Math.abs(m.elements[local * 4 + worldAxis]) > best) {
            best = Math.abs(m.elements[local * 4 + worldAxis]);
            axis = local as 0 | 1 | 2;
          }
        }
      }
    }

    if (id === "multi") {
      const selectedViews = this.selectedIds
        .map((sId) => ({ id: sId, view: this.parts.get(sId), node: findNode(this.lastNodes, sId) }))
        .filter((item): item is { id: string; view: PartView; node: SceneNode } => !!item.view && !!item.node);
      if (!selectedViews.length) return;

      const box = new THREE.Box3();
      for (const { view } of selectedViews) {
        box.expandByObject(view.group);
      }
      const centre = box.getCenter(new THREE.Vector3());

      const hasLocks = selectedViews.some(({ node }) => keepsXYRatio(node));

      for (const { id: sId, node } of selectedViews) {
        const scale = [...node.scale] as Vec3;
        const position = [...node.position] as Vec3;
        if (this.resizeConstrained || (hasLocks && (axis === 0 || axis === 1))) {
          if (hasLocks && !this.resizeConstrained) {
            for (let i = 0; i < 2; i++) {
              scale[i] = Math.max(0.01, scale[i] * ratio);
              position[i] = centre.getComponent(i) + (position[i] - centre.getComponent(i)) * ratio;
            }
          } else {
            for (let i = 0; i < 3; i++) {
              scale[i] = Math.max(0.01, scale[i] * ratio);
              position[i] = centre.getComponent(i) + (position[i] - centre.getComponent(i)) * ratio;
            }
          }
        } else {
          scale[axis] = Math.max(0.01, scale[axis] * ratio);
          position[axis] = centre.getComponent(axis) + (position[axis] - centre.getComponent(axis)) * ratio;
        }
        this.onTransformObject?.(sId, { scale, position });
      }
      return;
    }

    const node = id ? findNode(this.lastNodes, id) : undefined;
    if (!node) {
      this.updateResizeOverlay();
      return;
    }
    const scale = [...node.scale] as Vec3;
    const hasLocks = keepsXYRatio(node);

    if (this.resizeConstrained || (hasLocks && (axis === 0 || axis === 1))) {
      if (hasLocks && !this.resizeConstrained) {
        scale[0] = Math.max(0.01, scale[0] * ratio);
        scale[1] = Math.max(0.01, scale[1] * ratio);
      } else {
        for (let i = 0; i < 3; i++) scale[i] = Math.max(0.01, scale[i] * ratio);
      }
    } else {
      scale[axis] = Math.max(0.01, scale[axis] * ratio);
    }
    this.onTransformObject?.(node.id, { scale });
  }

  setResult(mesh: KernelMesh | null) {
    if (this.resultView) {
      this.scene.remove(this.resultView.group);
      this.resultView = null;
    }
    if (mesh) {
      const view = this.makeView(mesh, false);
      // Result geometry has no document node/placement pass, so restore the
      // offset removed while centring its render geometry.
      view.group.position.copy(view.pivot);
      view.mesh.material = [MATERIALS.result, MATERIALS.faceHighlight];
      this.resultView = view;
    }
    this.applyMaterials();
  }

  setShowResult(v: boolean) {
    this.showResult = v;
    this.applyMaterials();
    this.attachGizmo();
  }

  /** How close counts as "already touching", in mm. Well under the display
   *  mesh's own 0.05mm tessellation, so it only ever absorbs float noise. */
  private static readonly DROP_EPS = 1e-4;

  /** Rays cast per direction, per part. A box needs 8; an imported scan has
   *  tens of thousands of vertices and does not deserve a ray each. */
  private static readonly DROP_SAMPLES = 400;

  /** Columns per axis across the footprint two parts share. 12x12 resolves a
   *  contact a millimetre or two across on a part the size of a bracket,
   *  which is the scale at which a wrong landing is visible. */
  private static readonly DROP_GRID = 12;

  /**
   * Gravity, one step at a time — the D shortcut. Each selected top-level part
   * falls straight down until it meets the nearest upward-facing surface below
   * it, or the ground plane.
   *
   * There is no stored notion of "which level am I on". Pressing D again just
   * runs this from the new position: the surface now underfoot is at distance
   * ~0 and is skipped, undersides never count (see below), so the next press
   * naturally finds the next real level down and the plane is where it ends.
   *
   * Selected parts are dropped bottom-up and each one's view is moved as it
   * lands, so a stack dropped together closes up instead of every part
   * measuring against where the others used to be.
   */
  dropSelected(): { id: string; position: Vec3 }[] {
    this.scene.updateMatrixWorld(true);
    this.ensureBVH();
    const falling = this.selectedIds
      .map((id) => this.movingEntry(id))
      .filter((entry): entry is NonNullable<typeof entry> => !!entry)
      .map((entry) => ({ ...entry, minZ: new THREE.Box3().setFromObject(entry.obj).min.z }))
      .sort((a, b) => a.minZ - b.minZ);

    const updates: { id: string; position: Vec3 }[] = [];
    for (const { id, obj, node, leaves } of falling) {
      // A Group moves as one rigid piece: it falls until its FIRST part
      // lands, each part measured against everything except its siblings.
      const own = new Set(leaves.map((l) => l.id));
      let drop: number | null = null;
      for (const leaf of leaves) {
        const d = this.dropDistance(leaf.id, leaf.view, own);
        if (d === null) continue;
        drop = drop === null ? d : Math.min(drop, d);
      }
      if (drop === null || drop <= Scene.DROP_EPS) continue;
      // Move the view now so anything still to fall measures against where
      // this part actually ended up. setPlacements() re-applies the document's
      // own numbers moments later either way.
      obj.position.z -= drop;
      obj.updateMatrixWorld(true);
      // Rounded so a landing reads as the round number it visually is (10, not
      // 9.999999999999998) — the raw distance comes off float matrix maths.
      const landed = Math.round((node.position[2] - drop) * 1e6) / 1e6;
      updates.push({ id, position: [node.position[0], node.position[1], landed] });
    }
    return updates;
  }

  /** Gives every dense part a bounds tree, once. The drop tools fire hundreds
   *  of rays per part; against a 300k-triangle import each ray tested every
   *  triangle, which froze the page for ~18 s on a real AMS model. The tree
   *  lives on the geometry, so a rebuilt part (new geometry) simply gets a
   *  fresh one on its next drop. */
  private ensureBVH() {
    for (const view of this.parts.values()) {
      const geometry = view.mesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
      if (geometry.boundsTree) continue;
      const position = geometry.getAttribute("position");
      const triangles = geometry.index ? geometry.index.count / 3 : (position?.count ?? 0) / 3;
      if (triangles < 20000) continue;
      geometry.boundsTree = new MeshBVH(geometry);
    }
  }

  /** Where a part's bounds centre sits in its parent's frame (the assembly
   *  group's own frame for a child of a Group) — position plus the part's
   *  pivot, exactly as the viewport places it. Ungrouping a scaled Group needs
   *  this to move each child without it jumping. Null while parts are
   *  exploded, since the explode offset is not part of the document. */
  partCentreInParent(id: string): Vec3 | null {
    const view = this.parts.get(id);
    if (!view || this.explodeAmount > 0) return null;
    // A swung-open part is not where the document puts it.
    const hinge = findNode(this.lastNodes, id)?.hinge;
    if (hinge && Math.abs(hinge.angle) > 1e-6) return null;
    return view.group.position.toArray() as Vec3;
  }

  /** What the drop tools move for one selected id: the object to translate
   *  and the built parts whose geometry it carries. A plain Group has no part
   *  of its own — its children are the parts, inside its assembly container —
   *  so looking the id up in `parts` alone found nothing and dropped nothing. */
  private movingEntry(id: string): { id: string; node: SceneNode; obj: THREE.Object3D; leaves: { id: string; view: PartView }[] } | null {
    const node = findNode(this.lastNodes, id);
    if (!node) return null;
    const leaves: { id: string; view: PartView }[] = [];
    const collect = (n: SceneNode) => {
      if (isGroup(n) && n.op === "assembly") {
        for (const child of n.children) collect(child);
        return;
      }
      const view = this.parts.get(n.id);
      if (view && view.group.visible) leaves.push({ id: n.id, view });
    };
    collect(node);
    const obj = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
    if (!obj || !leaves.length) return null;
    return { id, node, obj, leaves };
  }

  /**
   * Moves the selected parts as one rigid set along a world axis until their
   * shared bounds first meet another visible solid. Unlike downward gravity,
   * the other five directions have no infinite workplane, so no target means
   * no movement — an object can never be launched out of view.
   */
  dropSelectedDirection(direction: Vec3): { id: string; position: Vec3 }[] {
    const axis = direction.findIndex((value) => Math.abs(value) > 0.5);
    if (axis < 0) return [];
    const sign = Math.sign(direction[axis]);
    if (axis === 2 && sign < 0) return this.dropSelected();

    this.scene.updateMatrixWorld(true);
    this.ensureBVH();
    const moving = this.selectedIds
      .map((id) => this.movingEntry(id))
      .filter((entry): entry is NonNullable<typeof entry> => !!entry);
    if (!moving.length) return [];
    const selected = new Set<string>(this.selectedIds);
    for (const { leaves } of moving) for (const leaf of leaves) selected.add(leaf.id);

    const movingBox = new THREE.Box3();
    for (const { obj } of moving) movingBox.expandByObject(obj);
    const perpendicular = [0, 1, 2].filter((candidate) => candidate !== axis);
    let distance = Infinity;
    const travel = new THREE.Vector3(direction[0], direction[1], direction[2]).normalize();
    const targetMeshes = [...this.parts]
      .filter(([id, target]) => !selected.has(id) && target.group.visible && !target.isHole)
      .map(([, target]) => target.mesh);
    const movingMeshes = moving.flatMap(({ leaves }) => leaves.map(({ view }) => view.mesh));
    const normalMatrix = new THREE.Matrix3();
    const hitNormal = new THREE.Vector3();
    const rayOrigins: THREE.Vector3[] = [];

    for (const { leaves } of moving) {
      for (const { view } of leaves) {
        rayOrigins.push(...this.sampleDirectionalFacePoints(view, travel, Scene.DROP_SAMPLES));
      }
    }

    // Vertices alone miss a recess whose opening lies in the middle of a
    // broad face. Fill the selection's leading face with probe columns, then
    // cast backwards into the selected geometry so only columns that truly
    // belong to the moving shape are retained.
    const steps = Scene.DROP_GRID - 1;
    const [uAxis, vAxis] = perpendicular;
    const leading = sign > 0
      ? movingBox.max.getComponent(axis)
      : movingBox.min.getComponent(axis);
    const reverse = travel.clone().negate();
    for (let u = 0; u <= steps; u++) {
      for (let v = 0; v <= steps; v++) {
        const probe = movingBox.getCenter(new THREE.Vector3());
        probe.setComponent(axis, leading + sign);
        probe.setComponent(
          uAxis,
          movingBox.min.getComponent(uAxis) +
            (movingBox.max.getComponent(uAxis) - movingBox.min.getComponent(uAxis)) * u / steps,
        );
        probe.setComponent(
          vAxis,
          movingBox.min.getComponent(vAxis) +
            (movingBox.max.getComponent(vAxis) - movingBox.min.getComponent(vAxis)) * v / steps,
        );
        this.raycaster.set(probe, reverse);
        for (const hit of this.raycaster.intersectObjects(movingMeshes, false)) {
          if (!hit.face) continue;
          normalMatrix.getNormalMatrix(hit.object.matrixWorld);
          hitNormal.copy(hit.face.normal).applyNormalMatrix(normalMatrix);
          if (hitNormal.dot(travel) <= 0.05) continue;
          rayOrigins.push(hit.point.clone());
          break;
        }
      }
    }

    // Probe the actual rendered faces, not only each object's outer box. This
    // lets a second directional drop see a recess, ledge, or internal wall in
    // the same compound object after its outermost face is already touching.
    //
    // Same two modes as downward gravity (see dropDistance). In open space the
    // selection moves until it touches something. Once it is touching — or has
    // been pushed into something by an earlier press — it steps to the next
    // face lying ENTIRELY ahead of its leading side and facing back at it
    // within 60 degrees. Measured by contact alone, every press found the
    // same sloped or drafted wall a little further on and crept along it.
    const leadingAlong = leading * sign;
    const span = movingBox.max.getComponent(axis) - movingBox.min.getComponent(axis);
    const faceReach = new Map<THREE.Object3D, { regionOf: Int32Array; nearest: Map<number, number> }>();
    const measure = (stepping: boolean): { distance: number; resting: boolean } => {
      let nearest = Infinity;
      let resting = false;
      for (const origin of rayOrigins) {
        this.raycaster.set(origin, travel);
        for (const hit of this.raycaster.intersectObjects(targetMeshes, false)) {
          if (!hit.face) continue;
          normalMatrix.getNormalMatrix(hit.object.matrixWorld);
          hitNormal.copy(hit.face.normal).applyNormalMatrix(normalMatrix);
          const facing = -hitNormal.dot(travel) / hitNormal.length();
          if (hit.distance <= Scene.DROP_EPS) {
            if (facing > 0.05) resting = true;
            continue;
          }
          if (facing <= 0.05) continue;
          if (stepping) {
            if (facing < Scene.DROP_LEVEL_MIN_NZ) continue;
            if (this.faceNearestAlong(hit, travel, faceReach) <= leadingAlong + Scene.DROP_EPS) continue;
          }
          nearest = Math.min(nearest, hit.distance);
          break;
        }
        // Looking back from the selection's leading surface: a target face
        // turned the way the selection is travelling, within the selection's
        // own depth, means the two already overlap there.
        if (!stepping && !resting) {
          this.raycaster.set(origin, reverse);
          for (const hit of this.raycaster.intersectObjects(targetMeshes, false)) {
            if (!hit.face || hit.distance > span + Scene.DROP_EPS) break;
            normalMatrix.getNormalMatrix(hit.object.matrixWorld);
            hitNormal.copy(hit.face.normal).applyNormalMatrix(normalMatrix);
            if (hitNormal.dot(travel) > 0.05) { resting = true; break; }
          }
        }
      }

      for (const [id, target] of this.parts) {
        if (selected.has(id) || !target.group.visible || target.isHole) continue;
        const targetBox = new THREE.Box3().setFromObject(target.group);
        const overlapsPath = perpendicular.every((otherAxis) =>
          movingBox.max.getComponent(otherAxis) >= targetBox.min.getComponent(otherAxis) - Scene.DROP_EPS &&
          movingBox.min.getComponent(otherAxis) <= targetBox.max.getComponent(otherAxis) + Scene.DROP_EPS);
        if (!overlapsPath) continue;

        const gap = sign > 0
          ? targetBox.min.getComponent(axis) - movingBox.max.getComponent(axis)
          : movingBox.min.getComponent(axis) - targetBox.max.getComponent(axis);
        // Match normal gravity: a face already touching the selection is the
        // layer we are leaving, not a permanent lock. Ignore it and search for
        // the next object farther along the chosen direction. If there is no
        // farther target, the selection stays where it is.
        if (gap > Scene.DROP_EPS) nearest = Math.min(nearest, gap);
        // The selection's box touches or overlaps this part's box along the
        // travel axis: resting against it, or already pushed into it. Rays
        // alone miss this against a drafted wall, which touches along a single
        // edge line that no probe ray happens to lie on.
        else if (
          targetBox.min.getComponent(axis) <= movingBox.max.getComponent(axis) + Scene.DROP_EPS &&
          targetBox.max.getComponent(axis) >= movingBox.min.getComponent(axis) - Scene.DROP_EPS
        ) resting = true;
      }
      return { distance: nearest, resting };
    };

    const contact = measure(false);
    if (contact.resting) distance = measure(true).distance;
    else distance = contact.distance;

    if (!Number.isFinite(distance)) return [];
    const delta = sign * distance;
    const updates = moving.map(({ id, obj, node }) => {
      obj.position.setComponent(axis, obj.position.getComponent(axis) + delta);
      obj.updateMatrixWorld(true);
      const position = [...node.position] as Vec3;
      position[axis] = Math.round((position[axis] + delta) * 1e6) / 1e6;
      return { id, position };
    });
    return updates;
  }

  /** Live world bounding box of the current selection (visible parts only),
   *  or null with nothing selected/visible — the same box the resize cage
   *  itself draws (see updateResizeOverlay), exposed so the Inspector can
   *  show real Size/Position numbers for a multi-object selection instead
   *  of nothing at all. A single node already has its own position/size to
   *  show; this is only useful once there is no single node to ask. */
  getSelectionBounds(): { min: Vec3; max: Vec3 } | null {
    const box = new THREE.Box3();
    let count = 0;
    for (const id of this.selectedIds) {
      const view = this.parts.get(id);
      if (!view || !view.group.visible) continue;
      view.group.updateWorldMatrix(true, true);
      box.expandByObject(view.group);
      count++;
    }
    if (count === 0 || box.isEmpty()) return null;
    return { min: box.min.toArray() as Vec3, max: box.max.toArray() as Vec3 };
  }

  /** Resizes every selected object together along one world axis, scaling
   *  each about the selection's own shared box centre — exactly the maths
   *  the multi-target resize DRAG already applies every frame (see the
   *  `resizeDrag.targets.length > 1` branch above), just solved for and
   *  committed once instead of live per pointer move. `constrained` mirrors
   *  the Lock Proportions checkbox: true scales all three axes by the same
   *  ratio the requested axis needed, not just that one axis. Returns the
   *  per-object updates for the caller to commit as a single undo step —
   *  this method touches no document state itself. */
  resizeSelectionAxis(
    axis: 0 | 1 | 2,
    newSizeMm: number,
    constrained: boolean,
  ): { id: string; scale: Vec3; position: Vec3 }[] {
    const entries = this.selectedIds
      .map((id) => ({ id, view: this.parts.get(id), node: findNode(this.lastNodes, id) }))
      .filter(
        (e): e is { id: string; view: PartView; node: SceneNode } =>
          !!e.view && e.view.group.visible && !!e.node,
      );
    if (!entries.length || !(newSizeMm > 0)) return [];

    const box = new THREE.Box3();
    for (const { view } of entries) {
      view.group.updateWorldMatrix(true, true);
      box.expandByObject(view.group);
    }
    if (box.isEmpty()) return [];
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    if (!(size.getComponent(axis) > 1e-6)) return [];

    const ratio = Math.max(0.01, newSizeMm / size.getComponent(axis));
    const factors: Vec3 = constrained ? [ratio, ratio, ratio] : [1, 1, 1];
    if (!constrained) factors[axis] = ratio;

    return entries.map(({ id, node }) => {
      const scale: Vec3 = [
        Math.max(0.01, node.scale[0] * factors[0]),
        Math.max(0.01, node.scale[1] * factors[1]),
        Math.max(0.01, node.scale[2] * factors[2]),
      ];
      const position: Vec3 = [
        centre.x + (node.position[0] - centre.x) * factors[0],
        centre.y + (node.position[1] - centre.y) * factors[1],
        centre.z + (node.position[2] - centre.z) * factors[2],
      ];
      return { id, scale, position };
    });
  }

  /** Moves every selected object together so the selection's shared box
   *  centre lands on `newValueMm` along one world axis — everything keeps
   *  its own size and its position relative to the rest of the selection,
   *  the whole group just translates as one rigid body. Same
   *  commit-not-mutate contract as resizeSelectionAxis. */
  moveSelectionAxis(axis: 0 | 1 | 2, newValueMm: number): { id: string; position: Vec3 }[] {
    const entries = this.selectedIds
      .map((id) => ({ id, view: this.parts.get(id), node: findNode(this.lastNodes, id) }))
      .filter(
        (e): e is { id: string; view: PartView; node: SceneNode } =>
          !!e.view && e.view.group.visible && !!e.node,
      );
    if (!entries.length) return [];

    const box = new THREE.Box3();
    for (const { view } of entries) {
      view.group.updateWorldMatrix(true, true);
      box.expandByObject(view.group);
    }
    if (box.isEmpty()) return [];
    const centre = box.getCenter(new THREE.Vector3());
    const delta = newValueMm - centre.getComponent(axis);
    if (!Number.isFinite(delta) || Math.abs(delta) < 1e-9) return [];

    return entries.map(({ id, node }) => {
      const position = [...node.position] as Vec3;
      position[axis] += delta;
      return { id, position };
    });
  }

  /** Steepest surface (as the z of its unit normal) a repeated drop may land
   *  on — 60 degrees from level. Steeper ones are walls, not levels. The same
   *  limit, measured against the travel direction, applies to sideways drops. */
  private static readonly DROP_LEVEL_MIN_NZ = 0.5;

  /** Faces meeting at less than this angle (as a normal dot) count as one
   *  continuous surface for a repeated drop — about 25 degrees. */
  private static readonly DROP_SMOOTH_JOIN = 0.9;

  /**
   * The nearest point, measured along `direction`, of the whole surface a hit
   * triangle belongs to — min over its vertices of p · direction. A repeated
   * drop uses it to ask whether an entire surface lies ahead of the part,
   * rather than just the point a ray happened to strike.
   *
   * A surface is the hit's face (geometry group) plus every face joined to it
   * smoothly. On a solid from the CAD kernel a curved face is already one
   * group, but a mesh result — anything combined — splits a curved surface
   * into dozens of flat facets, and judged one facet at a time a drop crept
   * across a rounded cavity a facet per press.
   */
  private faceNearestAlong(
    hit: THREE.Intersection,
    direction: THREE.Vector3,
    cache: Map<THREE.Object3D, { regionOf: Int32Array; nearest: Map<number, number> }>,
  ): number {
    const mesh = hit.object as THREE.Mesh;
    const geometry = mesh.geometry as THREE.BufferGeometry;
    const group = hit.faceIndex == null
      ? -1
      : getFaceIndex(hit.faceIndex, geometry as unknown as Parameters<typeof getFaceIndex>[1]);
    if (group < 0) return hit.point.dot(direction);

    const index = geometry.getIndex();
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const groups = geometry.groups;
    let entry = cache.get(mesh);
    if (!entry) {
      // Union groups that share a vertex position with near-equal normals
      // there. Keyed by position because CAD faces do not share vertices.
      const parent = Int32Array.from(groups, (_, i) => i);
      const find = (i: number): number => {
        while (parent[i] !== i) i = parent[i] = parent[parent[i]];
        return i;
      };
      const atPoint = new Map<string, { group: number; nx: number; ny: number; nz: number }[]>();
      for (let g = 0; g < groups.length; g++) {
        const { start, count } = groups[g];
        for (let i = start; i < start + count; i++) {
          const v = index ? index.getX(i) : i;
          const key = `${Math.round(position.getX(v) * 1e4)},${Math.round(position.getY(v) * 1e4)},${Math.round(position.getZ(v) * 1e4)}`;
          const nx = normal ? normal.getX(v) : 0;
          const ny = normal ? normal.getY(v) : 0;
          const nz = normal ? normal.getZ(v) : 0;
          const here = atPoint.get(key);
          if (!here) {
            atPoint.set(key, [{ group: g, nx, ny, nz }]);
            continue;
          }
          for (const other of here) {
            if (other.group === g || !normal) continue;
            const length = Math.hypot(nx, ny, nz) * Math.hypot(other.nx, other.ny, other.nz);
            if (length > 0 && (nx * other.nx + ny * other.ny + nz * other.nz) / length >= Scene.DROP_SMOOTH_JOIN) {
              parent[find(g)] = find(other.group);
            }
          }
          if (!here.some((other) => other.group === g)) here.push({ group: g, nx, ny, nz });
        }
      }
      const regionOf = Int32Array.from(groups, (_, i) => find(i));
      entry = { regionOf, nearest: new Map() };
      cache.set(mesh, entry);
    }

    const region = entry.regionOf[group];
    const cached = entry.nearest.get(region);
    if (cached !== undefined) return cached;
    const point = new THREE.Vector3();
    let nearest = Infinity;
    for (let g = 0; g < groups.length; g++) {
      if (entry.regionOf[g] !== region) continue;
      const { start, count } = groups[g];
      for (let i = start; i < start + count; i++) {
        point.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(mesh.matrixWorld);
        nearest = Math.min(nearest, point.dot(direction));
      }
    }
    entry.nearest.set(region, nearest);
    return nearest;
  }

  /**
   * How far this part can fall before something stops it, or null if nothing
   * does (it is already resting).
   *
   * A part in open air falls until it really touches something. A part that is
   * already resting on something (or has been sunk into it by an earlier press)
   * instead steps to the next LEVEL: the highest reasonably flat surface lying
   * entirely below its current bottom. Measured by contact alone, a second press
   * crept down whatever sloped surface ran under the part — a cone's side, a
   * tilted ledge — a few hundredths of a millimetre at a time, because each
   * press found that same surface again just below. Dropping a box that had
   * landed on a cone took dozens of presses and stalled on the ledge beneath
   * instead of ever reaching the plate.
   */
  private dropDistance(movingId: string, view: PartView, ignore?: Set<string>): number | null {
    const contact = this.measureDrop(movingId, view, null, ignore);
    if (!contact.resting) return contact.distance;
    const bottom = new THREE.Box3().setFromObject(view.group).min.z;
    return this.measureDrop(movingId, view, bottom, ignore).distance;
  }

  /**
   * One drop measurement. With `levelBelow` null it is plain contact; with a
   * height, only flat-enough surfaces whose whole face lies below that height
   * can hold the part up. Also reports whether the part is resting now: some
   * upward surface already touches or reaches into it.
   */
  private measureDrop(
    movingId: string,
    view: PartView,
    levelBelow: number | null,
    ignore?: Set<string>,
  ): { distance: number | null; resting: boolean } {
    let resting = false;
    const faceReach = new Map<THREE.Object3D, { regionOf: Int32Array; nearest: Map<number, number> }>();
    const targets = [...this.parts]
      // A hole is subtractive: landing on one would be landing on nothing.
      .filter(([id, v]) => id !== movingId && !ignore?.has(id) && v.group.visible && !v.isHole)
      .map(([, v]) => v);
    const meshes = targets.map((t) => t.mesh);
    const movingBox = new THREE.Box3().setFromObject(view.group);
    const normalMatrix = new THREE.Matrix3();
    const worldNormal = new THREE.Vector3();
    let best = Infinity;

    const upwardHit = (hit: THREE.Intersection, wantUp: boolean): boolean => {
      if (!hit.face) return false;
      normalMatrix.getNormalMatrix(hit.object.matrixWorld);
      worldNormal.copy(hit.face.normal).applyNormalMatrix(normalMatrix);
      return wantUp ? worldNormal.z > 0 : worldNormal.z < 0;
    };
    /** Can this upward hit hold the part up, for this kind of measurement? */
    const holds = (hit: THREE.Intersection): boolean => {
      if (!upwardHit(hit, true)) return false;
      if (levelBelow === null) return true;
      if (worldNormal.z / worldNormal.length() < Scene.DROP_LEVEL_MIN_NZ) return false;
      // The whole face below the part's bottom: its NEAREST point along DOWN
      // is -(its highest z).
      return -this.faceNearestAlong(hit, DOWN, faceReach) < levelBelow - Scene.DROP_EPS;
    };

    // Rays down from this part: where does its own geometry first meet a face
    // that points up? An underside cannot hold anything up, so those are
    // skipped — which is also what makes a second press sink through a step
    // rather than catching on its bottom face.
    for (const origin of this.sampleFacePoints(view, true, Scene.DROP_SAMPLES)) {
      this.raycaster.set(origin, DOWN);
      for (const hit of this.raycaster.intersectObjects(meshes, false)) {
        if (hit.distance <= Scene.DROP_EPS) {
          if (upwardHit(hit, true)) resting = true;
          continue;
        }
        if (!holds(hit)) continue;
        best = Math.min(best, hit.distance);
        break;
      }
    }

    // Rays up from what is underneath. Sampling only the falling part would
    // let a cone tip or sphere pole slip between its own sample points and be
    // sunk straight through; every point below gets to push back too.
    //
    // Not when stepping to a level: these start from vertices, which carry no
    // face to judge, so a tilted ledge the part has already passed would push
    // back from its low corner and the part would creep again.
    for (const target of levelBelow === null ? targets : []) {
      const box = new THREE.Box3().setFromObject(target.group);
      if (box.min.x > movingBox.max.x || box.max.x < movingBox.min.x) continue;
      if (box.min.y > movingBox.max.y || box.max.y < movingBox.min.y) continue;
      if (box.min.z > movingBox.max.z) continue;
      for (const origin of this.sampleFacePoints(target, false, Scene.DROP_SAMPLES)) {
        if (origin.x < movingBox.min.x || origin.x > movingBox.max.x) continue;
        if (origin.y < movingBox.min.y || origin.y > movingBox.max.y) continue;
        if (origin.z > movingBox.max.z) continue;
        this.raycaster.set(origin, UP);
        for (const hit of this.raycaster.intersectObject(view.mesh, false)) {
          if (hit.distance <= Scene.DROP_EPS) {
            if (upwardHit(hit, false)) resting = true;
            continue;
          }
          if (!upwardHit(hit, false)) continue;
          best = Math.min(best, hit.distance);
          break;
        }
      }
    }

    // Neither part's corners need lie over the other. Two bars crossing in
    // plan — a panel spanning a deck narrower than itself — overlap only
    // where their EDGES cross, so every vertex of each sits outside the
    // other's footprint and both passes above come back empty. The part then
    // has nothing to stand on and falls clean through to the plate, which is
    // exactly what a bracket's upright did.
    //
    // So the overlap itself gets sampled. Down each column of the shared
    // footprint: how low does this part reach, and what is the highest thing
    // under it there.
    for (const target of targets) {
      const box = new THREE.Box3().setFromObject(target.group);
      const minX = Math.max(box.min.x, movingBox.min.x);
      const maxX = Math.min(box.max.x, movingBox.max.x);
      const minY = Math.max(box.min.y, movingBox.min.y);
      const maxY = Math.min(box.max.y, movingBox.max.y);
      if (minX > maxX || minY > maxY) continue;
      if (box.min.z > movingBox.max.z) continue;

      const above = movingBox.max.z + 1;
      const steps = Scene.DROP_GRID - 1;
      for (let ix = 0; ix <= steps; ix++) {
        for (let iy = 0; iy <= steps; iy++) {
          const x = steps ? minX + ((maxX - minX) * ix) / steps : minX;
          const y = steps ? minY + ((maxY - minY) * iy) / steps : minY;
          // The underside is found from BELOW, not by taking the last hit of a
          // downward ray. Materials here are FrontSide, and the raycaster
          // honours that: a ray travelling down never reports the faces
          // pointing down, so "the last hit" is really the part's TOP surface
          // — which measured the drop from the wrong face and buried the part
          // below the plate. A ray coming up meets that underside head on.
          const fromBelow = new THREE.Vector3(x, y, movingBox.min.z - 1);
          this.raycaster.set(fromBelow, UP);
          const mine = this.raycaster.intersectObject(view.mesh, false)[0];
          if (!mine) continue;
          const underside = mine.point.z;

          // Highest upward-facing surface of the target below that.
          const from = new THREE.Vector3(x, y, above);
          this.raycaster.set(from, DOWN);
          let support = -Infinity;
          for (const hit of this.raycaster.intersectObject(target.mesh, false)) {
            if (hit.point.z > underside - Scene.DROP_EPS) {
              // An upward surface at or inside the part, within its height:
              // the part is standing on it or has been sunk into it.
              if (hit.point.z <= movingBox.max.z + Scene.DROP_EPS && upwardHit(hit, true)) resting = true;
              continue;
            }
            if (!holds(hit)) continue;
            support = Math.max(support, hit.point.z);
            break;
          }
          if (support === -Infinity) continue;
          best = Math.min(best, underside - support);
        }
      }
    }

    // The build plate always catches whatever nothing else did — and nothing
    // may sink through it, however the probes above vote.
    if (movingBox.min.z > Scene.DROP_EPS) best = Math.min(best, movingBox.min.z);
    if (best > movingBox.min.z) best = Math.max(0, movingBox.min.z);

    return { distance: Number.isFinite(best) ? best : null, resting };
  }

  /**
   * Up to `max` world-space vertices from the faces of a part that point down
   * (`wantDown`) or up.
   *
   * Which half matters: only a part's UNDERSIDE can land on something. Casting
   * from every vertex measures the top face's distance to the surface below it
   * too, and the moment a part is level with something — exactly the state a
   * second D press starts from — that spurious distance is the shortest one,
   * and the part sinks by its own height instead of to the next level.
   */
  private sampleFacePoints(view: PartView, wantDown: boolean, max: number): THREE.Vector3[] {
    const geometry = view.mesh.geometry;
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const matrix = view.mesh.matrixWorld;
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
    const facing = new THREE.Vector3();

    // Collect the whole half FIRST, then thin it out. Thinning first and
    // filtering after loses the underside entirely on a dense mesh: an
    // extruded import is mostly wall, so a stride that keeps one vertex in
    // twenty can step over every one of the few that face down — and a part
    // with no underside samples has nothing to stand on, so it falls straight
    // through whatever it was above, all the way to the plate.
    const facingHalf: number[] = [];
    for (let i = 0; i < position.count; i++) {
      if (normal) {
        facing.fromBufferAttribute(normal, i).applyNormalMatrix(normalMatrix);
        // A vertical wall (z ~ 0) belongs to neither half and is skipped: its
        // top and bottom rims already come from the caps they join.
        if (wantDown ? facing.z >= 0 : facing.z <= 0) continue;
      }
      facingHalf.push(i);
    }

    // No normals at all — a mesh from the manifold side can arrive without
    // them — so every vertex is a candidate rather than none.
    const indices = facingHalf.length
      ? facingHalf
      : Array.from({ length: position.count }, (_, i) => i);

    const stride = Math.max(1, Math.ceil(indices.length / max));
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < indices.length; i += stride) {
      points.push(new THREE.Vector3().fromBufferAttribute(position, indices[i]).applyMatrix4(matrix));
    }
    return points;
  }

  /** World-space samples from the side of a part facing the travel direction. */
  private sampleDirectionalFacePoints(
    view: PartView,
    direction: THREE.Vector3,
    max: number,
  ): THREE.Vector3[] {
    const geometry = view.mesh.geometry;
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const matrix = view.mesh.matrixWorld;
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
    const facing = new THREE.Vector3();
    const indices: number[] = [];
    for (let index = 0; index < position.count; index++) {
      if (normal) {
        facing.fromBufferAttribute(normal, index).applyNormalMatrix(normalMatrix);
        if (facing.dot(direction) <= 0.05) continue;
      }
      indices.push(index);
    }
    const candidates = indices.length
      ? indices
      : Array.from({ length: position.count }, (_, index) => index);
    const stride = Math.max(1, Math.ceil(candidates.length / max));
    const points: THREE.Vector3[] = [];
    for (let index = 0; index < candidates.length; index += stride) {
      points.push(new THREE.Vector3()
        .fromBufferAttribute(position, candidates[index])
        .applyMatrix4(matrix));
    }
    return points;
  }

  /**
   * Shows one clickable body per region of the selection's arrangement, and
   * hides the shapes they came from — from here on the regions ARE the model
   * as far as this tool is concerned. Every region starts kept, so a builder
   * session that touches nothing commits a plain union.
   *
   * Passing null ends the session and puts the original parts back.
   */
  setCells(cells: CellPart[] | null) {
    for (const view of this.cellViews.values()) {
      this.scene.remove(view.group);
      view.mesh.geometry.dispose();
      view.wire.geometry.dispose();
      view.outline.geometry.dispose();
      view.body.dispose();
      view.hover.dispose();
    }
    this.cellViews.clear();
    this.hoverCell = null;
    this.hoverGroup.clear();
    this.cellCursorEl.style.display = "none";

    if (cells) {
      cells.forEach((cell, index) => {
        const geom = syncKernelGeometry(cell.mesh);
        const body = new THREE.MeshStandardMaterial({ metalness: 0.04, roughness: 0.55 });
        const hover = new THREE.MeshStandardMaterial({ metalness: 0.04, roughness: 0.5 });
        const mesh = new THREE.Mesh(geom[0].faces, body);
        const wire = new THREE.LineSegments(geom[0].lines, MATERIALS.wire);
        // The kernel's own lines trace every facet of a curved face, which on
        // a torus or cylinder is a dense hatch that hides the shape. A bend
        // of 30° or more is a real edge; the facets of a smooth surface fall
        // well under it.
        const outline = new THREE.LineSegments(new THREE.EdgesGeometry(geom[0].faces, 30), MATERIALS.wire);
        const group = new THREE.Group();
        group.add(mesh, wire, outline);
        this.scene.add(group);
        // Regions start IN, so alt-click — "take this one out", the gesture
        // subtract is made of — does something the moment the tool opens.
        this.cellViews.set(cell.mask, { group, mesh, wire, outline, body, hover, index, kept: true });
      });
    }
    // The sources would otherwise sit exactly on top of their own regions,
    // z-fighting them and swallowing every click.
    for (const view of this.parts.values()) view.group.visible = !cells;
    this.applyCellMaterials();
    this.applyMaterials();
    this.reportCells();
  }

  /** The faint outline of what a clearance leaves a gap around — see
   *  setClearanceOutline. */
  private clearanceOutline: THREE.Group | null = null;

  /**
   * Draws the exact-size shapes a group or built shape cuts away as a faint
   * amber ghost, over the finished result. Inside a hole that was cut bigger by
   * the clearance, the ghost is the part that fits there, so the gap shows as
   * the space between it and the wall. Not part of the document, never
   * pickable (hitTest only looks at `parts`). Null removes it.
   */
  setClearanceOutline(cells: CellPart[] | null) {
    if (this.clearanceOutline) {
      this.scene.remove(this.clearanceOutline);
      this.clearanceOutline.traverse((o) => {
        const m = o as THREE.Mesh | THREE.LineSegments;
        m.geometry?.dispose();
      });
      this.clearanceOutline = null;
    }
    if (!cells?.length) return;
    const group = new THREE.Group();
    const body = new THREE.MeshBasicMaterial({
      color: 0xff9f1a,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.DoubleSide,
      // At a clearance of 0 the ghost's faces land exactly on the walls of
      // the hole it cut, and the two meshes are tessellated separately, so
      // their facets cross: -1 still left the curved wall striped. This is
      // enough to settle it, and a ghost this faint can afford to sit a
      // little proud of what is behind it.
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
    });
    const line = new THREE.LineBasicMaterial({ color: 0xe08a00, transparent: true, opacity: 0.75 });
    for (const cell of cells) {
      const geom = syncKernelGeometry(cell.mesh);
      group.add(new THREE.Mesh(geom[0].faces, body));
      group.add(new THREE.LineSegments(new THREE.EdgesGeometry(geom[0].faces, 30), line));
    }
    for (const child of group.children) {
      child.raycast = () => {};
      child.renderOrder = 15;
    }
    this.clearanceOutline = group;
    this.scene.add(group);
  }

  private reportCells() {
    this.onCellsChanged?.(
      [...this.cellViews].map(([mask, view]) => ({ mask, kept: view.kept })),
    );
  }

  /** Put a region in or take it out from outside the viewport — the panel's
   *  way in, and the only way to reach a region with no visible surface. */
  setCellKept(mask: number, kept: boolean) {
    const view = this.cellViews.get(mask);
    if (!view || view.kept === kept) return;
    view.kept = kept;
    this.applyCellMaterials();
    this.reportCells();
  }

  /** Highlights a region without clicking it, so hovering its entry in the
   *  panel shows which part of the model it actually is. */
  previewCell(mask: number | null) {
    if (this.hoverCell === mask) return;
    this.hoverCell = mask;
    // The panel names one region, so it highlights exactly that one.
    this.hoverGroup = new Set(mask === null ? [] : [mask]);
    this.applyCellMaterials();
  }

  /** Which regions are currently kept — what a commit turns into a BuildNode. */
  keptCells(): number[] {
    return [...this.cellViews]
      .filter(([, view]) => view.kept)
      .map(([mask]) => mask)
      .sort((a, b) => a - b);
  }

  get hasCells(): boolean {
    return this.cellViews.size > 0;
  }

  /** How the builder's regions are drawn — see CellDisplay. */
  setCellDisplay(display: CellDisplay) {
    this.cellDisplay = display;
    this.applyCellMaterials();
  }

  private applyCellMaterials() {
    const { style, lines, colours, showRemoved } = this.cellDisplay;
    const solid = style === "solid";
    for (const [mask, view] of this.cellViews) {
      const hovered = this.hoverGroup.has(mask);
      const colour = cellColour(view.index, colours);

      view.body.color.set(colour);
      view.body.transparent = !solid;
      view.body.opacity = solid ? 1 : 0.5;
      view.body.depthWrite = solid;
      view.body.needsUpdate = true;

      // Hovering lifts a region above everything else. In solid view that is
      // the only way to see a region buried inside another while pointing at
      // it in the list; the viewport alone cannot show it.
      view.hover.color.set(colour).offsetHSL(0, 0.08, 0.1);
      view.hover.transparent = true;
      view.hover.opacity = 0.9;
      view.hover.depthTest = !solid;
      view.hover.depthWrite = false;
      view.hover.needsUpdate = true;

      view.mesh.material = view.kept
        ? hovered ? view.hover : view.body
        : hovered ? MATERIALS.cellHoverRemoved : MATERIALS.cellRemoved;
      // Removed regions draw after the kept ones so their ghost reads as
      // "in front of, but not part of" the solid; a hovered region draws last.
      view.mesh.renderOrder = hovered && solid ? 5 : view.kept ? 0 : 2;
      // A hidden ghost stays hidden until pointed at in the list.
      view.mesh.visible = view.kept || showRemoved || hovered;

      const lined = view.kept || hovered;
      view.wire.visible = lined && lines === "all";
      view.outline.visible = lined && lines === "outline";
    }
  }

  /** Moves the +/− badge to the pointer, or hides it when there is nothing
   *  under it to act on. */
  private updateCellCursor(alt: boolean) {
    const at = this.cellCursorAt;
    const over = this.toolMode === "build" && this.cellViews.size > 0 && this.hoverCell !== null;
    if (!over || !at) {
      this.cellCursorEl.style.display = "none";
      return;
    }
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.cellCursorEl.textContent = alt ? "−" : "+";
    this.cellCursorEl.classList.toggle("is-remove", alt);
    this.cellCursorEl.style.left = `${at.x - rect.left + 16}px`;
    this.cellCursorEl.style.top = `${at.y - rect.top + 16}px`;
    this.cellCursorEl.style.display = "flex";
  }

  /**
   * What a click on `mask` acts on.
   *
   * A region belonging to exactly one shape stands for that whole shape: the
   * visible bulge of a sphere sunk into a box is "the sphere" to anyone
   * looking at it, and alt-clicking it has to subtract the sphere — all of
   * it, including the half buried inside the box that no click can reach.
   * Removing only the part sticking out leaves box-plus-overlap, which is
   * the box, which is exactly the "nothing happened" this kept producing.
   *
   * A region shared by several shapes is already a deliberate choice — the
   * overlap itself — so that one acts alone.
   */
  private cellGroup(mask: number): number[] {
    const single = (mask & (mask - 1)) === 0;
    if (!single) return [mask];
    return [...this.cellViews.keys()].filter((m) => m & mask);
  }

  /** The region under the pointer, or null. */
  private raycastCell(e: PointerEvent): number | null {
    if (!this.cellViews.size) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    // A raycast does not care whether a mesh is drawn, so a removed region
    // hidden from view would still catch clicks aimed at empty space and
    // quietly put itself back. Only what can be seen can be clicked.
    const meshes = [...this.cellViews.values()].filter((v) => v.mesh.visible).map((v) => v.mesh);
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (!hits.length) return null;

    const maskOf = (object: THREE.Object3D): number | null => {
      for (const [mask, view] of this.cellViews) if (view.mesh === object) return mask;
      return null;
    };

    // A region still in the shape wins over any ghost in front of it. Without
    // this, removing one region walls off everything behind it: the ghost is
    // still solid geometry to a raycast, so it keeps swallowing the clicks
    // meant for the regions it is now merely a shell around.
    for (const hit of hits) {
      const mask = maskOf(hit.object);
      if (mask !== null && this.cellViews.get(mask)?.kept) return mask;
    }
    // Nothing kept along the ray — then the frontmost ghost is what you meant,
    // which is how a removed region gets clicked back in.
    return maskOf(hits[0].object);
  }

  /** Click adds what is under the pointer, alt-click takes it back out —
   *  a whole shape at a time when that is what was clicked (see cellGroup). */
  private paintCell(e: PointerEvent, keep: boolean): boolean {
    const mask = this.raycastCell(e);
    if (mask === null) return false;
    let changed = false;
    for (const m of this.cellGroup(mask)) {
      const view = this.cellViews.get(m);
      if (!view || view.kept === keep) continue;
      view.kept = keep;
      changed = true;
    }
    if (changed) {
      this.applyCellMaterials();
      this.reportCells();
    }
    return true;
  }

  setSnapEnabled(v: boolean) {
    if (this.snapEnabled === v) return;
    this.snapEnabled = v;
    if (!v) {
      this.guides.clear();
      this.clearCollisionContacts();
    }
  }

  setGridSnapEnabled(v: boolean) {
    this.gridSnapEnabled = v;
    this.gizmo.setTranslationSnap(v && !this.altDown ? 1 : null);
  }

  setShowSelectedCollisionContacts(v: boolean) {
    this.showSelectedCollisionContacts = v;
    if (v) this.refreshSelectedCollisionContacts();
    else if (!this.grab?.active) this.clearCollisionContacts();
  }

  setCollisionHighlightStyle(style: CollisionHighlightStyle) {
    this.collisionHighlightStyle = style;
    if (this.showSelectedCollisionContacts) this.refreshSelectedCollisionContacts();
  }

  setWireframe(v: WireframeMode | boolean) {
    const mode: WireframeMode = typeof v === "boolean" ? (v ? "edges" : "off") : v;
    if (this.wireframe === mode) return;
    this.wireframe = mode;
    this.applyMaterials();
  }

  /** Smoothly pans and zooms the camera to frame either the selected objects
   *  or all objects in the scene if nothing is selected, filling the screen. */
  zoomToFit(ids?: string[], instant = false) {
    cancelAnimationFrame(this.navAnimFrame);
    const targetIds = ids && ids.length > 0 ? ids : this.selectedIds;
    const box = new THREE.Box3();
    let count = 0;

    if (targetIds && targetIds.length > 0) {
      for (const id of targetIds) {
        // A plain Group has no part of its own — its children live inside
        // its assembly container — so look there first, or selecting a
        // group fell through to "frame everything".
        const obj = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
        if (obj) {
          obj.updateWorldMatrix(true, true);
          const b = new THREE.Box3().setFromObject(obj);
          if (!b.isEmpty()) {
            box.union(b);
            count++;
          }
        }
      }
    }

    // If nothing selected or selected not found, frame the entire (visible)
    // scene — a part hidden via the eye icon should not pull the camera out
    // to make room for something the user just asked not to see.
    if (count === 0) {
      for (const view of this.parts.values()) {
        if (!view.group.visible) continue;
        box.union(new THREE.Box3().setFromObject(view.group));
        count++;
      }
    }

    // If scene is completely empty, frame a default volume around origin
    if (count === 0 || box.isEmpty()) {
      box.set(new THREE.Vector3(-20, -20, 0), new THREE.Vector3(20, 20, 20));
    }

    const center = box.getCenter(new THREE.Vector3());
    const startPos = this.camera.position.clone();
    const startTarget = this.controls.target.clone();

    // Direction vector from target to camera (view direction)
    let camZ = startPos.clone().sub(startTarget);
    if (camZ.lengthSq() < 1e-4) {
      camZ.set(1, -1, 0.8).normalize();
    } else {
      camZ.normalize();
    }

    // Camera X and Y axes in world space
    const camX = new THREE.Vector3().crossVectors(this.camera.up, camZ).normalize();
    const camY = new THREE.Vector3().crossVectors(camZ, camX).normalize();

    // 8 corners of the selection bounding box
    const corners = [
      new THREE.Vector3(box.min.x, box.min.y, box.min.z),
      new THREE.Vector3(box.min.x, box.min.y, box.max.z),
      new THREE.Vector3(box.min.x, box.max.y, box.min.z),
      new THREE.Vector3(box.min.x, box.max.y, box.max.z),
      new THREE.Vector3(box.max.x, box.min.y, box.min.z),
      new THREE.Vector3(box.max.x, box.min.y, box.max.z),
      new THREE.Vector3(box.max.x, box.max.y, box.min.z),
      new THREE.Vector3(box.max.x, box.max.y, box.max.z),
    ];

    const aspect = Math.max(this.aspect(), 0.1);
    let endPos: THREE.Vector3;
    // Orthographic only: the camera's zoom to finish on (see below).
    let endZoom: number | null = null;

    if (this.camera instanceof THREE.PerspectiveCamera) {
      const tanHalfFovV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
      const tanHalfFovH = tanHalfFovV * aspect;

      let maxRequiredDist = 0;
      for (const corner of corners) {
        const rel = corner.clone().sub(center);
        const x = Math.abs(rel.dot(camX));
        const y = Math.abs(rel.dot(camY));
        const z = rel.dot(camZ);

        const reqV = z + y / tanHalfFovV;
        const reqH = z + x / tanHalfFovH;
        maxRequiredDist = Math.max(maxRequiredDist, reqV, reqH);
      }

      // 10% padding so selection cleanly fills the screen with room for handles
      const dist = Math.max(maxRequiredDist * 1.10, 10);
      endPos = center.clone().add(camZ.clone().multiplyScalar(dist));
    } else {
      let maxHalfW = 0;
      let maxHalfH = 0;
      for (const corner of corners) {
        const rel = corner.clone().sub(center);
        maxHalfW = Math.max(maxHalfW, Math.abs(rel.dot(camX)));
        maxHalfH = Math.max(maxHalfH, Math.abs(rel.dot(camY)));
      }
      const fitHalfH = Math.max(maxHalfH, maxHalfW / aspect) * 1.10;
      // An orthographic view is zoomed by the camera's own `zoom` (that is
      // what the wheel and pinch change), and what is drawn is the view box
      // divided by it. Rewriting the box to the fitted size while leaving
      // `zoom` at whatever the user had scrolled to meant the fit only came out
      // right at zoom 1: zoomed out first, Z stopped short of filling the
      // screen. Keep the box and finish on the zoom that fits instead.
      const boxHalfH = Math.max(1e-6, (this.camera.top - this.camera.bottom) / 2);
      endZoom = boxHalfH / Math.max(1e-6, fitHalfH);

      const orthoDist = Math.max(3000, fitHalfH * 3);
      endPos = center.clone().add(camZ.clone().multiplyScalar(orthoDist));
    }

    // Jump straight there, without the animation or the camera save that follows it.
    if (instant) {
      this.camera.position.copy(endPos);
      if (endZoom !== null && this.camera instanceof THREE.OrthographicCamera) {
        this.camera.zoom = endZoom;
        this.camera.updateProjectionMatrix();
      }
      this.controls.target.copy(center);
      this.controls.update();
      return;
    }

    const duration = 350;
    const startTime = performance.now();
    const startZoom = this.camera.zoom;

    const step = () => {
      const t = Math.min(1, (performance.now() - startTime) / duration);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      if (endZoom !== null && this.camera instanceof THREE.OrthographicCamera) {
        this.camera.zoom = startZoom + (endZoom - startZoom) * eased;
        this.camera.updateProjectionMatrix();
      }
      this.camera.position.lerpVectors(startPos, endPos, eased);
      this.controls.target.lerpVectors(startTarget, center, eased);
      this.controls.update();

      if (t < 1) {
        this.navAnimFrame = requestAnimationFrame(step);
      } else {
        this.saveCameraNow();
      }
    };
    step();
  }

  /** Resets camera position, target, and zoom to the default comfortable TinkerCAD home view. */
  resetView() {
    cancelAnimationFrame(this.navAnimFrame);
    const startPos = this.camera.position.clone();
    const startTarget = this.controls.target.clone();

    // Classic ISO 3D view: 45° corner azimuth with 35° isometric elevation
    const defaultTarget = new THREE.Vector3(0, 0, 0);
    const defaultDir = new THREE.Vector3(150, -150, 115).normalize();
    const defaultPos = this.camera instanceof THREE.OrthographicCamera
      ? defaultDir.clone().multiplyScalar(3000)
      : new THREE.Vector3(150, -150, 115);

    if (this.camera instanceof THREE.OrthographicCamera) {
      const halfH = 105;
      const halfW = halfH * Math.max(this.aspect(), 0.1);
      this.camera.left = -halfW;
      this.camera.right = halfW;
      this.camera.top = halfH;
      this.camera.bottom = -halfH;
      this.camera.zoom = 1;
      this.camera.updateProjectionMatrix();
    } else if (this.camera instanceof THREE.PerspectiveCamera) {
      this.camera.zoom = 1;
      this.camera.updateProjectionMatrix();
    }

    const duration = 350;
    const startTime = performance.now();

    const step = () => {
      const t = Math.min(1, (performance.now() - startTime) / duration);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      this.camera.position.lerpVectors(startPos, defaultPos, eased);
      this.controls.target.lerpVectors(startTarget, defaultTarget, eased);
      this.controls.update();

      if (t < 1) {
        this.navAnimFrame = requestAnimationFrame(step);
      } else {
        this.saveCameraNow();
      }
    };
    step();
  }

  // ---- gizmo ------------------------------------------------------------

  /**
   * Three.js draws a second, detached arrowhead on the negative end of every
   * translation axis. Keep its generous invisible pickers (so an axis remains
   * easy to grab from either side), but simplify the visible control to the
   * conventional three complete positive-axis arrows.
   */
  private removeNegativeMoveArrowheads() {
    const helper = this.gizmo.getHelper();
    const transformGizmo = helper.children.find(
      (child) => child.type === "TransformControlsGizmo",
    );
    const translateGizmo = transformGizmo?.children[0];
    if (!translateGizmo) return;

    const negativeArrowheads = translateGizmo.children.filter((handle) => {
      if (!(handle instanceof THREE.Mesh) || !["X", "Y", "Z"].includes(handle.name)) return false;
      const geometry = handle.geometry;
      geometry.computeBoundingBox();
      const center = geometry.boundingBox?.getCenter(new THREE.Vector3());
      if (!center) return false;
      return (
        (handle.name === "X" && center.x < -0.4) ||
        (handle.name === "Y" && center.y < -0.4) ||
        (handle.name === "Z" && center.z < -0.4)
      );
    });

    for (const arrowhead of negativeArrowheads) translateGizmo.remove(arrowhead);
  }

  setTapePanelHost(host: HTMLElement) { this.tape.mountPanel(host); }
  setTapeMode(mode: "points" | "faces" | "edge") { this.tape.setMode(mode); }
  clearTape() { this.tape.clear(); }
  cancelTape() { this.tape.cancel(); }

  setToolMode(mode: ToolMode) {
    if (mode !== "face") this.armedFace = null;
    const leavingFace = (this.toolMode === "face" || this.toolMode === "place") && mode !== this.toolMode;
    // The offset readout belongs to select-tool and move-tool dragging; leaving
    // would strand a start point that the next return has no reason to honour.
    if (mode !== "select" && mode !== "move") this.clearMoveReadout();
    if (this.toolMode === "build" && mode !== "build") this.setCells(null);
    this.toolMode = mode;
    this.tape.setActive(mode === "measure");
    if (mode !== "align" && this.alignPointDrag) {
      this.alignPointDrag = null;
      this.alignDragArrow.visible = false;
      this.controls.enabled = true;
      this.gizmo.enabled = true;
      this.clearAlignPreview();
      this.onDragChange?.(false);
    }
    if (mode !== "place") {
      if (this.placementPreview) this.placementPreview.visible = false;
      this.setPlacementTarget(null);
      this.disposeShapeDrag();
    }
    if (mode !== "edge") {
      this.clearEdgeSelection(true);
      this.clearEdgeHover();
    }
    // Hidden lines come back while the edge tool is picking edges.
    if (mode === "edge" || this.lastEdgeToolMode) this.applyMaterials();
    this.lastEdgeToolMode = mode === "edge";
    if (leavingFace) {
      // A half-finished push/pull must not survive the tool switch — abandon
      // it rather than leaving its preview geometry and open distance pill
      // behind with no tool left that could resolve them.
      if (this.pushPullPending) this.commitOrAbandonPushPull(false);
      this.clearFaceHover();
      // Drop the red face highlight itself, not just the reference to it:
      // clearFaceHover only removes a HOVER highlight and then repaints
      // whichever face is selected, so clearing the selection alone would
      // leave the last face painted with no tool active that explains it.
      const held = this.selectedFace ? this.parts.get(this.selectedFace.partId) : undefined;
      this.selectedFace = null;
      if (held) clearHighlights(held.mesh.geometry as THREE.BufferGeometry);
    }
    if (mode === "move" || mode === "rotate") {
      this.gizmo.setMode(mode === "move" ? "translate" : "rotate");
      // Three.js defaults to a very large presentation-sized control. Keep
      // Move compact enough that it does not cover a medium part; Rotate gets
      // a touch more room because its circular rings need separation.
      this.gizmo.setSize(mode === "move" ? 0.7 : 0.82);
    }
    this.attachGizmo();
    this.updateResizeOverlay();
    this.updateAlignOverlay();
    this.updatePushPullOverlay();
    this.updateMoveReadout();
  }

  setFacePushPullEnabled(enabled: boolean) {
    this.facePushPullEnabled = enabled;
    if (!enabled) {
      this.clearTypedPushPullPreview();
      if (this.pushPullPending) this.commitOrAbandonPushPull(false);
      else this.pushPullLabelEl.style.display = "none";
      this.pushPullLabelEl.style.display = "none";
      // A face can remain selected while switching tools. Hide the complete
      // Push/Pull affordance immediately, including any handle retained by a
      // stale drag state; Wall only needs the orange face highlight.
      this.pushPullHandles.visible = false;
    }
    this.pushPullHandleHovered = false;
    this.updatePushPullOverlay();
  }

  /** The gizmo drives one node at a time — the most recently selected. */
  private gizmoTarget(): string | null {
    return this.selectedIds.length ? this.selectedIds[this.selectedIds.length - 1] : null;
  }

  private attachGizmo() {
    if (this.gizmo.dragging) return;
    if (this.mainGizmoSuppressed || this.selectedIds.length === 0 || this.showResult || (this.toolMode !== "move" && this.toolMode !== "rotate") || this.selectionLocked()) {
      if (this.gizmo.object) this.gizmo.detach();
      return;
    }

    // One object whose gizmo would be off screen is driven through the same
    // movable pivot a multi-selection uses, parked where it can be seen.
    const proxyPoint = this.gizmo.getMode() === "translate" ? this.visibleGizmoPoint() : null;
    this.singleProxy = !!proxyPoint;

    if (this.selectedIds.length > 1 || proxyPoint) {
      const center = proxyPoint ?? this.computeSelectionCenter(this.selectedIds);
      this.multiGizmoPivot.position.copy(center);
      this.multiGizmoPivot.rotation.set(0, 0, 0);
      this.multiGizmoPivot.quaternion.identity();
      this.multiGizmoPivot.scale.set(1, 1, 1);
      this.multiGizmoPivot.updateMatrixWorld(true);
      if (this.gizmo.object !== this.multiGizmoPivot) {
        this.gizmo.attach(this.multiGizmoPivot);
      }
      return;
    }

    const id = this.gizmoTarget();
    if (!id) {
      if (this.gizmo.object) this.gizmo.detach();
      return;
    }

    if (this.assemblyGroups.has(id)) {
      let pivotObj = this.assemblyPivots.get(id);
      if (!pivotObj) {
        pivotObj = new THREE.Object3D();
        pivotObj.name = `AssemblyPivot-${id}`;
        this.scene.add(pivotObj);
        this.assemblyPivots.set(id, pivotObj);
      }
      const center = this.computeAssemblyCenter(id);
      const node = findNode(this.lastNodes, id);
      pivotObj.position.copy(center);
      if (node) {
        pivotObj.rotation.set(node.rotation[0] * DEG, node.rotation[1] * DEG, node.rotation[2] * DEG);
      }
      if (this.gizmo.object !== pivotObj) this.gizmo.attach(pivotObj);
      return;
    }

    const view = this.parts.get(id);
    if (view) {
      if (this.gizmo.object !== view.group) this.gizmo.attach(view.group);
    } else if (this.gizmo.object) {
      this.gizmo.detach();
    }
  }

  private onDraggingChanged = (e: { value: unknown }) => {
    const dragging = !!e.value;
    this.controls.enabled = !dragging;
    if (dragging && this.gizmo.mode === "rotate") {
      this.beginRotateSpeedFix();
    } else if (!dragging) {
      this.endRotateSpeedFix();
    }
    if (!dragging) {
      this.guides.clear();
      this.assemblyDragStart = null;
      this.multiGizmoDrag = null;
      if (this.selectedIds.length > 1) {
        const center = this.computeSelectionCenter(this.selectedIds);
        this.multiGizmoPivot.position.copy(center);
        this.multiGizmoPivot.rotation.set(0, 0, 0);
        this.multiGizmoPivot.quaternion.identity();
        this.multiGizmoPivot.scale.set(1, 1, 1);
        this.multiGizmoPivot.updateMatrixWorld(true);
      } else if (this.singleProxy) {
        this.attachGizmo();
      }
      this.flushCollisionRefresh();
    } else {
      this.clearCollisionContacts();

      // ── Alt-drag duplication for gizmo (move/rotate tool) ──
      // Same Adobe-style alt-drag as the body-grab path: the originals stay
      // put, freshly duplicated copies become the drag targets.  The
      // duplication and the drag that follows land in the same undo batch
      // because onDragChange(true) fires first.
      if (this.altDown) {
        const idsToDuplicate = this.duplicateTargets([...this.selectedIds]);
        this.onDragChange?.(true);                     // open undo batch early
        const res = this.onDuplicateObject?.(idsToDuplicate);
        if (res && res.copies && res.copies.length > 0) {
          const { copies, nodes } = res;
          if (nodes) this.lastNodes = nodes;

          const newSelectedIds: string[] = [];
          for (const copyInfo of copies) {
            const { origId, copyId, childMap } = copyInfo;
            newSelectedIds.push(copyId);

            const isAssembly = this.assemblyGroups.has(origId);
            if (isAssembly) {
              const origAssembly = this.assemblyGroups.get(origId)!;
              const newAssembly = new THREE.Group();
              newAssembly.name = `Assembly-${copyId}`;
              newAssembly.position.copy(origAssembly.position);
              newAssembly.rotation.copy(origAssembly.rotation);
              newAssembly.scale.copy(origAssembly.scale);

              if (childMap) {
                for (const [origChildId, clonedChildId] of Object.entries(childMap)) {
                  const origChildView = this.parts.get(origChildId);
                  if (origChildView) {
                    const clonedChildView = this.cloneView(origChildView);
                    this.parts.set(clonedChildId, clonedChildView);
                    newAssembly.add(clonedChildView.group);
                  }
                }
              }
              this.scene.add(newAssembly);
              this.assemblyGroups.set(copyId, newAssembly);
            } else {
              const sourcePart = this.parts.get(origId);
              if (sourcePart) {
                this.parts.set(copyId, this.cloneView(sourcePart));
              }
            }
          }

          // Switch selection to the copies so the gizmo drives them.
          this.selectedIds = newSelectedIds;
          this.applyMaterials();

          // Re-attach the gizmo to the newly created copies.
          if (newSelectedIds.length > 1) {
            const center = this.computeSelectionCenter(newSelectedIds);
            this.multiGizmoPivot.position.copy(center);
            this.multiGizmoPivot.rotation.set(0, 0, 0);
            this.multiGizmoPivot.quaternion.identity();
            this.multiGizmoPivot.scale.set(1, 1, 1);
            this.multiGizmoPivot.updateMatrixWorld(true);
            // Rebuild multiGizmoDrag for the copies
            const effectiveIds = newSelectedIds.filter((id) => {
              const root = this.findRootOwner(id);
              return id === root || !newSelectedIds.includes(root);
            });
            const items: Array<{
              id: string;
              isAssembly: boolean;
              obj: THREE.Object3D;
              startPos: THREE.Vector3;
              startRot: THREE.Quaternion;
              pivot: THREE.Vector3;
            }> = [];
            for (const id of effectiveIds) {
              const isAssembly = this.assemblyGroups.has(id);
              const obj = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
              const view = this.parts.get(id);
              if (!obj) continue;
              items.push({
                id,
                isAssembly,
                obj,
                startPos: obj.position.clone(),
                startRot: obj.quaternion.clone(),
                pivot: isAssembly ? new THREE.Vector3() : (view?.pivot.clone() ?? new THREE.Vector3()),
              });
            }
            this.multiGizmoDrag = {
              center,
              startGizmoPos: this.multiGizmoPivot.position.clone(),
              startGizmoQuat: this.multiGizmoPivot.quaternion.clone(),
              items,
            };
          } else {
            // Single object: re-attach gizmo to the copy
            const copyId = newSelectedIds[0];
            if (copyId) {
              if (this.assemblyGroups.has(copyId)) {
                // A Group is dragged through a pivot object at its CENTRE, never by
                // its container, whose origin is somewhere else. The copy has no
                // pivot yet, so make one; the gizmo then rides on it and the drag
                // record starts from it. Attaching the container instead made the
                // gizmo drag it to the centre's position: the copy jumped by the
                // gap between its origin and its centre, and the document was never
                // updated, so the copy ended up drawn in one place and saved in
                // another.
                let pivotObj = this.assemblyPivots.get(copyId);
                if (!pivotObj) {
                  pivotObj = new THREE.Object3D();
                  pivotObj.name = `AssemblyPivot-${copyId}`;
                  this.scene.add(pivotObj);
                  this.assemblyPivots.set(copyId, pivotObj);
                }
                const node = findNode(this.lastNodes, copyId);
                // Start exactly where the gizmo being dragged started (the original's
                // pivot): the drag's movement is measured from there, so the copy
                // moves by precisely what the gizmo moved. The copy's own measured
                // centre does not agree to the last millimetre while its parts are
                // still being placed, which shifted the copy sideways.
                pivotObj.position.copy(this.gizmo.object?.position ?? this.computeAssemblyCenter(copyId));
                if (node) {
                  pivotObj.rotation.set(node.rotation[0] * DEG, node.rotation[1] * DEG, node.rotation[2] * DEG);
                }
                pivotObj.updateMatrixWorld(true);
                if (node) {
                  this.assemblyDragStart = {
                    center: pivotObj.position.clone(),
                    position: [...node.position],
                    rotation: [...node.rotation],
                  };
                }
                this.gizmo.attach(pivotObj);
              } else {
                const view = this.parts.get(copyId);
                if (view) this.gizmo.attach(view.group);
              }
            }
          }
          // Notify React so the tree/selection updates.
          this.onSelectObject?.(newSelectedIds[0], false);
          for (let i = 1; i < newSelectedIds.length; i++) {
            this.onSelectObject?.(newSelectedIds[i], true);
          }
          if (this.gizmo.getMode() === "translate") {
            const leadId = newSelectedIds[0];
            const leadObj = leadId ? (this.assemblyGroups.get(leadId) ?? this.parts.get(leadId)?.group) : undefined;
            if (leadId && leadObj) {
              this.beginMoveReadout(leadId, leadObj.position);
            }
          }
          return;  // onDragChange was already called above
        }
      }

      if (this.gizmo.getMode() === "translate") {
        const id = this.gizmoTarget();
        const obj = id ? (this.assemblyGroups.get(id) ?? this.parts.get(id)?.group) : undefined;
        if (id && obj) {
          this.beginMoveReadout(id, obj.position);
        }
      } else {
        this.clearMoveReadout();
      }

      if (this.selectedIds.length > 1 || this.singleProxy) {
        const center = this.multiGizmoPivot.position.clone();
        const effectiveIds = this.selectedIds.filter((id) => {
          const root = this.findRootOwner(id);
          return id === root || !this.selectedIds.includes(root);
        });
        const items: Array<{
          id: string;
          isAssembly: boolean;
          obj: THREE.Object3D;
          startPos: THREE.Vector3;
          startRot: THREE.Quaternion;
          pivot: THREE.Vector3;
        }> = [];
        for (const id of effectiveIds) {
          const isAssembly = this.assemblyGroups.has(id);
          const obj = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
          const view = this.parts.get(id);
          if (!obj) continue;
          items.push({
            id,
            isAssembly,
            obj,
            startPos: obj.position.clone(),
            startRot: obj.quaternion.clone(),
            pivot: isAssembly ? new THREE.Vector3() : (view?.pivot.clone() ?? new THREE.Vector3()),
          });
        }
        this.multiGizmoDrag = {
          center,
          startGizmoPos: this.multiGizmoPivot.position.clone(),
          startGizmoQuat: this.multiGizmoPivot.quaternion.clone(),
          items,
        };
      } else {
        const id = this.gizmoTarget();
        // TransformControls captures its handle before the canvas pointerdown
        // path runs. Clear any marker left by the previously selected object
        // here, at the authoritative start of every gizmo drag. Fresh contact
        // for the object being moved is rebuilt by onGizmoChange.
        if (id && this.assemblyGroups.has(id)) {
          const node = findNode(this.lastNodes, id);
          const pivotObj = this.assemblyPivots.get(id);
          if (pivotObj && node) {
            this.assemblyDragStart = {
              center: pivotObj.position.clone(),
              position: [...node.position],
              rotation: [...node.rotation],
            };
          }
        }
      }
    }
    this.onDragChange?.(dragging);
  };

  private onGizmoChange = () => {
    // TransformControls can emit objectChange while it is being attached or
    // refreshed programmatically. Only a real pointer drag may alter document
    // transforms or invoke smart snapping.
    if (!this.gizmo.dragging) return;
    const obj = this.gizmo.object;
    if (!obj) return;

    if (this.multiGizmoDrag && (this.selectedIds.length > 1 || this.singleProxy)) {
      const drag = this.multiGizmoDrag;
      const deltaPos = this.multiGizmoPivot.position.clone().sub(drag.startGizmoPos);
      const deltaQuat = this.multiGizmoPivot.quaternion.clone().multiply(drag.startGizmoQuat.clone().invert());

      for (const item of drag.items) {
        const offset = item.startPos.clone().sub(drag.center);
        offset.applyQuaternion(deltaQuat);
        item.obj.position.copy(drag.center.clone().add(deltaPos).add(offset));
        item.obj.quaternion.copy(deltaQuat.clone().multiply(item.startRot));
        item.obj.updateWorldMatrix(true, true);
      }
      // A move snaps the selection as one body, by its combined bounds, the same way a single object snaps.
      if (this.gizmo.getMode() === "translate") {
        const snap = this.snapGroup(drag.items.map((item) => item.id));
        if (snap[0] || snap[1] || snap[2]) {
          const shift = new THREE.Vector3(...snap);
          this.multiGizmoPivot.position.add(shift);
          for (const item of drag.items) {
            item.obj.position.add(shift);
            item.obj.updateWorldMatrix(true, true);
          }
        }
      }
      for (const item of drag.items) {
        this.onTransformObject?.(
          item.id,
          this.nodeTransformFromDrawn(item.id, item.obj.position, item.obj.quaternion, item.isAssembly ? null : item.pivot),
        );
      }
      this.refreshGroupCollisionContacts();
      this.updateResizeOverlay();
      return;
    }

    const id = this.gizmoTarget();
    if (!id) return;
    if (this.gizmo.getMode() === "translate") this.applySmartSnap(id, obj);
    if (this.assemblyGroups.has(id)) {
      const start = this.assemblyDragStart;
      if (start) {
        const delta = obj.position.clone().sub(start.center);
        const newPos: Vec3 = [
          start.position[0] + delta.x,
          start.position[1] + delta.y,
          start.position[2] + delta.z,
        ];
        const newRot: Vec3 = [
          obj.rotation.x / DEG,
          obj.rotation.y / DEG,
          obj.rotation.z / DEG,
        ];
        this.onTransformObject?.(id, {
          position: newPos,
          rotation: newRot,
        });
      }
      return;
    }
    const view = this.parts.get(id);
    this.onTransformObject?.(id, this.nodeTransformFromDrawn(id, obj.position, obj.quaternion, view?.pivot ?? null));
  };

  /** What the object `id` — at `moving` bounds — can snap to: the surfaces of
   *  every other visible object near it. `travelling` are the ids that are
   *  moving with it, which are never targets. */
  private collectSnapTargets(id: string, travelling: Set<string>, moving: Bounds3): SnapTarget[] {
    const targets: SnapTarget[] = [];
    const movingRoot = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
    for (const [targetId, view] of this.parts) {
      if (
        travelling.has(targetId) || !view.group.visible ||
        (movingRoot && movingRoot !== view.group && !!movingRoot.getObjectById(view.group.id))
      ) continue;
      const targetBounds = this.boundsOf(view.group);
      const surfaces = this.surfaceSnapTargets(targetId, view.group, moving);
      if (surfaces.length) targets.push(...surfaces);
      else {
        // Curved meshes may have no axis-aligned surface triangles. They can
        // still use their bounds as a fallback, but only when the two 3D
        // boxes are genuinely nearby. Previously a matching X or Y value
        // could magnetise objects that were far apart on another axis.
        const gapSquared = [0, 1, 2].reduce((sum, axis) => {
          const gap = moving.max[axis] < targetBounds.min[axis]
            ? targetBounds.min[axis] - moving.max[axis]
            : targetBounds.max[axis] < moving.min[axis]
              ? moving.min[axis] - targetBounds.max[axis]
              : 0;
          return sum + gap * gap;
        }, 0);
        if (gapSquared <= 4) targets.push({ id: targetId, bounds: targetBounds });
      }
    }
    return targets;
  }

  /**
   * Snaps the face(s) a resize handle is dragging onto nearby objects, the way
   * a move snaps: the dragged face stops on another object's face, edge line or
   * centre. `factors` is adjusted in place, and `apply` puts the object at
   * those factors (snapping is solved against the bounds it really has).
   * Returns the alignments that ended up active.
   *
   * Only a face that looks along a world axis has a coordinate to snap; a
   * tilted object is left alone, as is a uniform scale, where no single face
   * is being dragged.
   */
  private snapResizeFaces(
    drag: ResizeDrag,
    view: { group: THREE.Object3D },
    faceAxes: number[],
    factors: Vec3,
    apply: (factors: Vec3) => void,
    fromCentre: boolean,
  ): import("../snapping/snap").ActiveSnap[] {
    const active: import("../snapping/snap").ActiveSnap[] = [];
    const worldAxes = ["x", "y", "z"] as const;
    const targets = this.collectSnapTargets(drag.id, new Set([drag.id]), this.boundsOf(view.group));
    if (!targets.length) return active;
    const tolerance = this.worldSnapTolerance(view.group.position);
    for (const a of faceAxes) {
      if (!drag.handleSigns[a]) continue;
      const normal = new THREE.Vector3();
      normal.setComponent(a, drag.handleSigns[a]);
      normal.applyQuaternion(drag.rotation);
      const w = [0, 1, 2].find((i) => Math.abs(normal.getComponent(i)) > 0.999);
      if (w === undefined) continue;
      const outward = Math.sign(normal.getComponent(w));
      const bounds = this.boundsOf(view.group);
      const hit = snapFace(
        outward > 0 ? bounds.max[w] : bounds.min[w],
        worldAxes[w],
        outward > 0 ? "max" : "min",
        targets,
        tolerance,
      );
      if (!hit) continue;
      // The opposite face stays put, so the length changes by exactly how far
      // this one moves; scaling about the centre moves both faces by that much.
      const startLength = Math.max(0.01, drag.rawSize[a] * drag.startScale[a]);
      const length = startLength * factors[a] + hit.distance * outward * (fromCentre ? 2 : 1);
      factors[a] = Math.max(0.01, length) / startLength;
      apply(factors);
      active.push(hit.snap);
    }
    return active;
  }

  /**
   * The same, for a scale that moves every face at once (proportions locked, or
   * Shift): snaps whichever face is nearest to another object.
   *
   * With a single factor `u`, every face's coordinate is a straight line in
   * `u`, so two measurements give each face's slope and the factor that
   * lands it on a target follows directly. `build` turns `u` into the three
   * factors; `apply` puts the object at them. Only an object whose axes lie
   * along the world's has faces with a coordinate to snap.
   */
  private snapUniformResize(
    drag: ResizeDrag,
    view: { group: THREE.Object3D },
    u0: number,
    build: (u: number) => Vec3,
    apply: (factors: Vec3) => void,
  ): import("../snapping/snap").ActiveSnap[] {
    const worldAxes = ["x", "y", "z"] as const;
    const along = [0, 1, 2].map((a) => {
      const axis = new THREE.Vector3();
      axis.setComponent(a, 1);
      axis.applyQuaternion(drag.rotation);
      return [0, 1, 2].find((i) => Math.abs(axis.getComponent(i)) > 0.999);
    });
    if (along.some((w) => w === undefined) || new Set(along).size !== 3) return [];

    const targets = this.collectSnapTargets(drag.id, new Set([drag.id]), this.boundsOf(view.group));
    if (!targets.length) return [];
    const tolerance = this.worldSnapTolerance(view.group.position);

    const boundsAt = (u: number) => {
      apply(build(u));
      return this.boundsOf(view.group);
    };
    const step = Math.max(0.05, u0 * 0.05);
    const here = boundsAt(u0);
    const ahead = boundsAt(u0 + step);

    let best: { distance: number; slope: number; snap: import("../snapping/snap").ActiveSnap } | null = null;
    for (let w = 0; w < 3; w++) {
      for (const side of ["min", "max"] as const) {
        const slope = (ahead[side][w] - here[side][w]) / step;
        // A face on the fixed side does not move as the scale changes.
        if (Math.abs(slope) < 1e-6) continue;
        const hit = snapFace(here[side][w], worldAxes[w], side, targets, tolerance);
        if (hit && (!best || Math.abs(hit.distance) < Math.abs(best.distance))) {
          best = { distance: hit.distance, slope, snap: hit.snap };
        }
      }
    }
    if (!best) {
      apply(build(u0));
      return [];
    }
    apply(build(Math.max(0.01, u0 + best.distance / best.slope)));
    return [best.snap];
  }

  /** Draws whatever contact a finished collision refresh was still waiting to. */
  private flushCollisionRefresh() {
    if (!this.pendingCollisionId) return;
    if (this.collisionRafId !== null) {
      cancelAnimationFrame(this.collisionRafId);
      this.collisionRafId = null;
    }
    const pendingId = this.pendingCollisionId;
    const pendingSnaps = this.pendingCollisionSnaps;
    this.pendingCollisionId = null;
    this.pendingCollisionSnaps = [];
    if (this.showSelectedCollisionContacts) {
      this.doRefreshCollisionContactsFor(pendingId, pendingSnaps);
    }
  }

  /**
   * Snaps several objects that move together, treating them as one body: their combined bounds are matched against
   * everything else, and the answer is the amount the whole selection has to shift by. Returns [0,0,0] when snapping
   * is off (or held off with Alt) or nothing is close enough.
   */
  private snapGroup(ids: string[]): Vec3 {
    if (!this.snapEnabled || this.altDown) {
      this.guides.clear();
      this.clearCollisionContacts();
      return [0, 0, 0];
    }
    const members: { id: string; bounds: Bounds3 }[] = [];
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const id of ids) {
      const bounds = this.rootBounds(id);
      if (!bounds) continue;
      members.push({ id, bounds });
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis], bounds.min[axis]);
        max[axis] = Math.max(max[axis], bounds.max[axis]);
      }
    }
    if (!members.length) return [0, 0, 0];
    const travelling = new Set(ids);
    const whole: Bounds3 = { min, max };
    const centre = new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    const tolerance = this.worldSnapTolerance(centre);

    // Every selected object snaps on its own faces (its top, bottom, sides and middle), and so does the selection as
    // a whole. On each axis the closest snap of any of them wins, and the whole selection shifts by that amount.
    const candidates: { bounds: Bounds3; result: SnapResult }[] = [];
    for (const candidate of [{ id: ids[0], bounds: whole }, ...members]) {
      const targets = this.collectSnapTargets(candidate.id, travelling, candidate.bounds);
      candidates.push({ bounds: candidate.bounds, result: snapBounds(candidate.bounds, targets, tolerance) });
    }
    const delta: Vec3 = [0, 0, 0];
    const active: import("../snapping/snap").ActiveSnap[] = [];
    let guideBounds: Bounds3 | null = null;
    const axisNames = ["x", "y", "z"] as const;
    for (let axis = 0; axis < 3; axis++) {
      let best: { distance: number; snap: import("../snapping/snap").ActiveSnap; bounds: Bounds3 } | null = null;
      for (const candidate of candidates) {
        const snap = candidate.result.active.find((entry) => entry.axis === axisNames[axis]);
        if (!snap) continue;
        const distance = candidate.result.delta[axis];
        if (!best || Math.abs(distance) < Math.abs(best.distance)) best = { distance, snap, bounds: candidate.bounds };
      }
      if (!best) continue;
      delta[axis] = best.distance;
      active.push(best.snap);
      guideBounds ??= best.bounds;
    }
    if (!active.length || !guideBounds) {
      this.guides.clear();
      return [0, 0, 0];
    }
    this.guides.show(active, {
      min: [guideBounds.min[0] + delta[0], guideBounds.min[1] + delta[1], guideBounds.min[2] + delta[2]],
      max: [guideBounds.max[0] + delta[0], guideBounds.max[1] + delta[1], guideBounds.max[2] + delta[2]],
    });
    return delta;
  }

  /** Snaps `obj` to the guides around it and returns how far that moved it,
   *  so a multi-object drag can carry the rest of the selection along by the
   *  same amount instead of leaving them behind. */
  private applySmartSnap(id: string, obj: THREE.Object3D): Vec3 {
    // Alt bypasses snapping so a free-placed copy never gets pulled onto a
    // guide. Shift does NOT bypass it — shift-constrain only locks the drag
    // to a straight line; Smart Guides still snap along that line exactly
    // as they would without shift, matching Illustrator.
    // Off entirely, or held off for this one drag by Alt. Alt stays a
    // bypass rather than a toggle: reaching for it is how you place one
    // object freely without giving up snapping for everything after it.
    if (!this.snapEnabled || this.altDown) {
      this.guides.clear();
      this.collisionContactCache.delete(id);
      this.clearCollisionContacts();
      return [0, 0, 0];
    }

    // Everything travelling with the pointer is excluded, not just the one
    // object under it. A companion in the same drag is a moving target: the
    // dragged object snaps to it, it moves, the snap re-solves against its
    // new position, and the two chase each other frame after frame — which
    // is exactly the jitter this produced on a multi-object drag.
    const travelling = new Set(
      this.grab?.active ? this.grab.items.map((item) => item.id) : [id],
    );
    const moving = this.boundsOf(obj);
    const targets = this.collectSnapTargets(id, travelling, moving);

    const result = snapBounds(moving, targets, this.worldSnapTolerance(obj.position));
    const featureDelta = this.meshFeatureSnap(id, travelling, this.worldSnapTolerance(obj.position));
    // On a gizmo-axis drag, a corner-to-sloped-edge match is the meaningful
    // snap for that axis. Bounds may simultaneously report a zero-distance
    // centre alignment on another axis; that must not suppress this contact.
    const featureDistance = featureDelta ? Math.hypot(...featureDelta) : Infinity;
    const boundsDistance = Math.hypot(...result.delta);
    // A contact that needs NO movement (two boards already touching along an
    // edge reports a zero delta) has nothing to offer, yet "zero is closer than
    // the alignment snap" let it win — and the edge alignment, such as the
    // bottoms lining up, never happened for objects that touched. It only wins
    // when it actually moves the object.
    const featureWins = !!featureDelta && featureDistance > 1e-6 && (
      (this.gizmo.dragging && !!this.gizmo.axis) ||
      boundsDistance <= 1e-6 || featureDistance < boundsDistance
    );
    if (featureWins && featureDelta) {
      obj.position.add(new THREE.Vector3(...featureDelta));
      obj.updateWorldMatrix(true, true);
      this.guides.clear();
      if (this.showSelectedCollisionContacts) this.refreshCollisionContactsFor(id);
      return featureDelta;
    }
    if (!result.active.length) {
      if (featureDelta) {
        obj.position.add(new THREE.Vector3(...featureDelta));
        obj.updateWorldMatrix(true, true);
        this.guides.clear();
        if (this.showSelectedCollisionContacts) this.refreshCollisionContactsFor(id);
        return featureDelta;
      }
      this.guides.clear();
      this.collisionContactCache.delete(id);
      this.clearCollisionContacts();
      return [0, 0, 0];
    }

    obj.position.x += result.delta[0];
    obj.position.y += result.delta[1];
    obj.position.z += result.delta[2];
    obj.updateWorldMatrix(true, true);
    const snappedBounds = this.boundsOf(obj);
    this.guides.show(result.active, snappedBounds);
    if (this.showSelectedCollisionContacts) this.refreshCollisionContactsFor(id, result.active);
    return result.delta;
  }

  /** Magnetic corner/edge snapping for contacts that cannot be represented by
   * axis-aligned bounds, such as a box corner meeting a chamfered edge. */
  private meshFeatureSnap(id: string, travelling: Set<string>, tolerance: number): Vec3 | null {
    const movingRoot = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
    if (!movingRoot) return null;
    const bestLengthInit = Math.min(tolerance, 2);
    let bestLength = bestLengthInit;
    const movingBounds = this.boundsOf(movingRoot);

    // Fast broadphase: find nearby visible targets within bestLength
    const nearbyTargets: Array<{ id: string; view: PartView; bounds: Bounds3 }> = [];
    for (const [targetId, view] of this.parts) {
      if (
        travelling.has(targetId) || !view.group.visible ||
        (movingRoot !== view.group && !!movingRoot.getObjectById(view.group.id))
      ) continue;
      const targetBounds = this.boundsOf(view.group);
      const gapX = Math.max(0, Math.max(movingBounds.min[0] - targetBounds.max[0], targetBounds.min[0] - movingBounds.max[0]));
      const gapY = Math.max(0, Math.max(movingBounds.min[1] - targetBounds.max[1], targetBounds.min[1] - movingBounds.max[1]));
      const gapZ = Math.max(0, Math.max(movingBounds.min[2] - targetBounds.max[2], targetBounds.min[2] - movingBounds.max[2]));
      if (gapX <= bestLengthInit && gapY <= bestLengthInit && gapZ <= bestLengthInit) {
        nearbyTargets.push({ id: targetId, view, bounds: targetBounds });
      }
    }
    if (!nearbyTargets.length) return null;

    const movingTriangles = this.worldTriangles(id);
    if (!movingTriangles.length) return null;
    const pointMap = new Map<string, THREE.Vector3>();
    const edgeMap = new Map<string, [THREE.Vector3, THREE.Vector3]>();
    const collect = (
      triangles: THREE.Vector3[][],
      points: Map<string, THREE.Vector3>,
      edges: Map<string, [THREE.Vector3, THREE.Vector3]>,
    ) => {
      for (const triangle of triangles) {
        for (let index = 0; index < 3; index++) {
          const a = triangle[index];
          const b = triangle[(index + 1) % 3];
          const aKey = this.contactPointKey(a);
          const bKey = this.contactPointKey(b);
          points.set(aKey, a);
          const keys = [aKey, bKey].sort();
          edges.set(`${keys[0]}|${keys[1]}`, [a, b]);
        }
      }
    };
    collect(movingTriangles, pointMap, edgeMap);

    const axis = this.gizmo.dragging ? this.gizmo.axis : null;
    const allowed = axis === "X" ? [0] : axis === "Y" ? [1] : axis === "Z" ? [2] : [0, 1];
    const contactTolerance = 0.06;
    let best: Vec3 | null = null;
    let comparisons = 0;
    const consider = (delta: THREE.Vector3) => {
      for (let component = 0; component < 3; component++) {
        if (!allowed.includes(component) && Math.abs(delta.getComponent(component)) > contactTolerance) return;
        if (!allowed.includes(component)) delta.setComponent(component, 0);
      }
      const length = delta.length();
      if (length <= bestLength) {
        best = [delta.x, delta.y, delta.z];
        bestLength = length;
      }
    };
    const constrainedPointDelta = (
      point: THREE.Vector3,
      segmentA: THREE.Vector3,
      segmentB: THREE.Vector3,
      movingPoint: boolean,
    ) => {
      if (allowed.length !== 1) {
        const closest = new THREE.Line3(segmentA, segmentB)
          .closestPointToPoint(point, true, new THREE.Vector3());
        return movingPoint ? closest.sub(point) : point.clone().sub(closest);
      }
      const moveAxis = allowed[0];
      const fixedAxes = [0, 1, 2].filter((component) => component !== moveAxis);
      const estimates: number[] = [];
      for (const component of fixedAxes) {
        const span = segmentB.getComponent(component) - segmentA.getComponent(component);
        if (Math.abs(span) > 1e-8) {
          estimates.push((point.getComponent(component) - segmentA.getComponent(component)) / span);
        } else if (Math.abs(point.getComponent(component) - segmentA.getComponent(component)) > contactTolerance) {
          return null;
        }
      }
      const t = estimates.length ? estimates.reduce((sum, value) => sum + value, 0) / estimates.length : 0.5;
      if (t < -1e-6 || t > 1 + 1e-6 || estimates.some((value) => Math.abs(value - t) > 0.01)) return null;
      const crossing = segmentA.clone().lerp(segmentB, Math.max(0, Math.min(1, t)));
      for (const component of fixedAxes) {
        if (Math.abs(crossing.getComponent(component) - point.getComponent(component)) > contactTolerance) return null;
      }
      const delta = new THREE.Vector3();
      delta.setComponent(
        moveAxis,
        movingPoint
          ? crossing.getComponent(moveAxis) - point.getComponent(moveAxis)
          : point.getComponent(moveAxis) - crossing.getComponent(moveAxis),
      );
      return delta;
    };

    for (const { id: targetId, bounds: targetBounds } of nearbyTargets) {
      const targetTriangles = this.worldTriangles(targetId);
      const targetPoints = new Map<string, THREE.Vector3>();
      const targetEdges = new Map<string, [THREE.Vector3, THREE.Vector3]>();
      collect(targetTriangles, targetPoints, targetEdges);

      const targetBoxExpanded = new THREE.Box3(
        new THREE.Vector3(...targetBounds.min),
        new THREE.Vector3(...targetBounds.max),
      ).expandByScalar(bestLength);

      const nearbyMovingPoints = [...pointMap.values()].filter((p) => targetBoxExpanded.containsPoint(p));
      if (!nearbyMovingPoints.length) continue;

      const movingBoxExpanded = new THREE.Box3(
        new THREE.Vector3(...movingBounds.min),
        new THREE.Vector3(...movingBounds.max),
      ).expandByScalar(bestLength);

      for (const point of nearbyMovingPoints) {
        for (const vertices of targetTriangles) {
          if (++comparisons > 5000) break;
          const triangle = new THREE.Triangle(vertices[0], vertices[1], vertices[2]);
          if (allowed.length === 1) {
            const moveAxis = allowed[0];
            const normal = triangle.getNormal(new THREE.Vector3());
            const along = normal.getComponent(moveAxis);
            if (Math.abs(along) <= 1e-8) continue;
            const distance = normal.dot(point.clone().sub(vertices[0]));
            const amount = -distance / along;
            if (Math.abs(amount) > bestLength) continue;
            const contact = point.clone();
            contact.setComponent(moveAxis, contact.getComponent(moveAxis) + amount);
            if (!triangle.containsPoint(contact)) continue;
            const delta = new THREE.Vector3();
            delta.setComponent(moveAxis, amount);
            consider(delta);
          } else {
            const contact = triangle.closestPointToPoint(point, new THREE.Vector3());
            consider(contact.sub(point));
          }
        }
        if (comparisons > 5000) break;
      }
      for (const point of nearbyMovingPoints) {
        for (const [a, b] of targetEdges.values()) {
          if (++comparisons > 5000) break;
          const delta = constrainedPointDelta(point, a, b, true);
          if (delta) consider(delta);
        }
        if (comparisons > 5000) break;
      }
      for (const point of targetPoints.values()) {
        if (!movingBoxExpanded.containsPoint(point)) continue;
        for (const [a, b] of edgeMap.values()) {
          if (++comparisons > 5000) break;
          const delta = constrainedPointDelta(point, a, b, false);
          if (delta) consider(delta);
        }
        if (comparisons > 5000) break;
      }
      if (comparisons > 5000) break;
    }
    return best;
  }

  /** Produces snap targets from real axis-aligned surface triangles. Concave
   * and compound shapes can therefore expose recessed faces instead of being
   * represented by one oversized outer bounding box. */
  private surfaceSnapTargets(id: string, root: THREE.Object3D, moving: Bounds3): SnapTarget[] {
    root.updateWorldMatrix(true, true);
    const targetBounds = this.boundsOf(root);
    let overlapAxes = 0;
    for (let axis = 0; axis < 3; axis++) {
      if (Math.min(moving.max[axis], targetBounds.max[axis]) - Math.max(moving.min[axis], targetBounds.min[axis]) > 0.01) {
        overlapAxes++;
      }
    }
    if (overlapAxes < 2) return [];

    const targetMap = new Map<string, SnapTarget>();
    const points = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    let processed = 0;

    root.traverse((child) => {
      if (processed > 2000) return;
      if (!(child instanceof THREE.Mesh) || !(child.geometry instanceof THREE.BufferGeometry)) return;
      const position = child.geometry.getAttribute("position");
      if (!position) return;
      const index = child.geometry.getIndex();
      const count = index ? index.count : position.count;
      for (let offset = 0; offset + 2 < count && processed < 2000; offset += 3) {
        processed++;
        for (let corner = 0; corner < 3; corner++) {
          const vertexIndex = index ? index.getX(offset + corner) : offset + corner;
          points[corner].fromBufferAttribute(position, vertexIndex).applyMatrix4(child.matrixWorld);
        }
        for (let axis = 0; axis < 3; axis++) {
          const coordinates = points.map((point) => point.getComponent(axis));
          const planeMin = Math.min(...coordinates);
          const planeMax = Math.max(...coordinates);
          if (planeMax - planeMin > 0.03) continue;
          const others = [0, 1, 2].filter((value) => value !== axis);
          const mins = [0, 0, 0] as [number, number, number];
          const maxs = [0, 0, 0] as [number, number, number];
          for (let component = 0; component < 3; component++) {
            const values = points.map((point) => point.getComponent(component));
            mins[component] = Math.min(...values);
            maxs[component] = Math.max(...values);
          }
          // Touching counts (>= -0.01, not > 0.01). Two objects standing side by
          // side share no area along the axis between them, so requiring real
          // overlap there threw away every face parallel to that axis — you
          // could not snap one board's bottom to its neighbour's bottom, or
          // the tops together, unless the two overlapped.
          const overlaps = others.every((component) =>
            Math.min(moving.max[component], maxs[component]) -
              Math.max(moving.min[component], mins[component]) > -0.01
          );
          if (!overlaps) continue;
          const plane = (planeMin + planeMax) / 2;
          mins[axis] = plane;
          maxs[axis] = plane;
          const key = `${axis}:${plane.toFixed(2)}`;
          const existing = targetMap.get(key);
          if (existing) {
            for (const c of others) {
              existing.bounds.min[c] = Math.min(existing.bounds.min[c], mins[c]);
              existing.bounds.max[c] = Math.max(existing.bounds.max[c], maxs[c]);
            }
          } else {
            targetMap.set(key, { id, bounds: { min: mins, max: maxs } });
          }
          break;
        }
      }
    });
    return Array.from(targetMap.values());
  }

  /** Highlights the shared patch only for opposing min/max faces that truly
   * overlap across both remaining axes. Centre/edge guide alignment is not a
   * collision and deliberately gets no orange contact surface. */
  private showCollisionContacts(
    id: string,
    moving: Bounds3,
    snaps: import("../snapping/snap").ActiveSnap[],
    group?: CollisionGroup,
  ) {
    // A multi-selection draws every member's contacts into the same set, so only the first one starts it afresh.
    if (!group?.append) {
      this.clearCollisionContacts();
      this.collisionContactBounds = { min: [...moving.min] as Vec3, max: [...moving.max] as Vec3 };
    }
    const axisIndex = { x: 0, y: 1, z: 2 } as const;
    const faceTargets = new Set<string>();
    const selectedRoot = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
    const movingBox = new THREE.Box3(
      new THREE.Vector3(...moving.min),
      new THREE.Vector3(...moving.max),
    ).expandByScalar(0.08);
    // Smart Guides can align objects across empty space. They are useful for
    // positioning but are not collisions, so never let those distant snaps
    // create either a face patch or an edge marker.
    const contactSnaps = snaps.filter((snap) => {
      const target = this.parts.get(snap.targetId)?.group;
      return !!target && target.visible && movingBox.intersectsBox(new THREE.Box3().setFromObject(target));
    });
    for (const snap of contactSnaps) {
      const axis = axisIndex[snap.axis];
      const others = [0, 1, 2].filter((value) => value !== axis);
      // The selected object's contact may itself be a recessed/internal
      // surface, so the actual shared plane comes from the matched surface,
      // not necessarily from the selected object's outer min/max bounds.
      const plane = snap.value;
      const movingTriangles = this.planarContactTriangles(id, axis, plane);
      const targetTriangles = this.planarContactTriangles(snap.targetId, axis, plane);
      const vertices: number[] = [];
      for (const subject of movingTriangles) {
        for (const clip of targetTriangles) {
          const polygon = this.clipContactPolygon(subject, clip);
          for (let i = 1; i + 1 < polygon.length; i++) {
            for (const [a, b] of [polygon[0], polygon[i], polygon[i + 1]]) {
              const point = [0, 0, 0];
              point[axis] = plane;
              point[others[0]] = a;
              point[others[1]] = b;
              vertices.push(point[0], point[1], point[2]);
            }
          }
        }
      }
      // Never substitute the selected object's outer footprint when its real
      // mesh has no surface here. Concave objects can have a large empty area
      // inside their bounds; painting the target through that empty area is a
      // false collision. Both meshes must contribute overlapping triangles.
      if (!vertices.length) continue;
      if (this.collisionHighlightStyle !== "outline") {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
        const patch = new THREE.Mesh(geometry, this.collisionFaceMaterial);
        patch.renderOrder = 10;
        patch.frustumCulled = false;
        this.collisionContacts.add(patch);
      }

      // Outline of the shared area: each part's own face boundary, kept where
      // it lies on the other part's face.
      if (this.collisionHighlightStyle !== "face") {
        const outline: number[] = [];
        const addSegment = (p: [number, number], q: [number, number]) => {
          for (const [u, w] of [p, q]) {
            const point = [0, 0, 0];
            point[axis] = plane;
            point[others[0]] = u;
            point[others[1]] = w;
            outline.push(point[0], point[1], point[2]);
          }
        };
        for (const [a, b] of this.boundaryEdges(movingTriangles)) {
          for (const [p, q] of this.clipSegmentToTriangles(a, b, targetTriangles)) addSegment(p, q);
        }
        for (const [a, b] of this.boundaryEdges(targetTriangles)) {
          for (const [p, q] of this.clipSegmentToTriangles(a, b, movingTriangles)) addSegment(p, q);
        }
        if (outline.length) {
          const lineGeometry = new LineSegmentsGeometry();
          lineGeometry.setPositions(outline);
          this.collisionOutlineMaterial.resolution.set(this.host.clientWidth, this.host.clientHeight);
          const lines = new LineSegments2(lineGeometry, this.collisionOutlineMaterial);
          lines.renderOrder = 10;
          lines.frustumCulled = false;
          this.collisionContacts.add(lines);
        }
      }
      faceTargets.add(snap.targetId);
    }
    // Edge contact is independent from axis-aligned snapping. A box can touch
    // a sloped face without producing any ActiveSnap at all, so also inspect
    // every visible object whose bounds are genuinely at the moving object.
    const edgeTargets = new Set(contactSnaps.map((snap) => snap.targetId));
    for (const [targetId, view] of this.parts) {
      if (targetId === id || group?.ids.has(targetId) || !view.group.visible || selectedRoot?.getObjectById(view.group.id)) continue;
      if (movingBox.intersectsBox(new THREE.Box3().setFromObject(view.group))) edgeTargets.add(targetId);
    }
    for (const targetId of edgeTargets) {
      if (!faceTargets.has(targetId)) this.showMeshEdgeContacts(id, targetId);
    }
    if (this.collisionContacts.children.length) {
      this.collisionContactOwnerId = group ? group.firstId : id;
      this.collisionContactCache.set(id, contactSnaps);
    }
  }

  /** Highlights real edge-to-face contact when there is no shared face area. */
  private showMeshEdgeContacts(id: string, targetId: string) {
    const movingRoot = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
    const targetRoot = this.assemblyGroups.get(targetId) ?? this.parts.get(targetId)?.group;
    if (!movingRoot || !targetRoot) return;
    const movingBounds = this.boundsOf(movingRoot);
    const targetBounds = this.boundsOf(targetRoot);
    const tolerance = 0.06;
    for (let axis = 0; axis < 3; axis++) {
      if (movingBounds.min[axis] > targetBounds.max[axis] + tolerance || targetBounds.min[axis] > movingBounds.max[axis] + tolerance) {
        return;
      }
    }

    const movingTriangles = this.worldTriangles(id);
    const targetTriangles = this.worldTriangles(targetId);
    if (!movingTriangles.length || !targetTriangles.length) return;

    const movingBox = new THREE.Box3(new THREE.Vector3(...movingBounds.min), new THREE.Vector3(...movingBounds.max)).expandByScalar(tolerance);
    const targetBox = new THREE.Box3(new THREE.Vector3(...targetBounds.min), new THREE.Vector3(...targetBounds.max)).expandByScalar(tolerance);

    const filteredMoving: Array<{ tri: THREE.Vector3[]; box: THREE.Box3 }> = [];
    for (const tri of movingTriangles) {
      const box = new THREE.Box3().setFromPoints(tri);
      if (box.intersectsBox(targetBox)) {
        box.expandByScalar(tolerance);
        filteredMoving.push({ tri, box });
      }
    }
    if (!filteredMoving.length) return;

    const filteredTarget: Array<{ tri: THREE.Vector3[]; box: THREE.Box3 }> = [];
    for (const tri of targetTriangles) {
      const box = new THREE.Box3().setFromPoints(tri);
      if (box.intersectsBox(movingBox)) {
        filteredTarget.push({ tri, box });
      }
    }
    if (!filteredTarget.length) return;

    const segments = new Map<string, [THREE.Vector3, THREE.Vector3]>();
    const points = new Map<string, THREE.Vector3>();
    let comparisons = 0;

    const inspectEdges = (source: THREE.Vector3[], target: THREE.Vector3[]) => {
      const triangle = new THREE.Triangle(target[0], target[1], target[2]);
      const normal = triangle.getNormal(new THREE.Vector3());
      if (normal.lengthSq() < 1e-10) return;
      for (let edge = 0; edge < 3; edge++) {
        const next = (edge + 1) % 3;
        const da = Math.abs(normal.dot(source[edge].clone().sub(target[0])));
        const db = Math.abs(normal.dot(source[next].clone().sub(target[0])));
        if (da <= tolerance && db <= tolerance) {
          const clipped = this.clipCoplanarEdgeToTriangle(source[edge], source[next], target, normal);
          if (!clipped) continue;
          const [a, b] = clipped;
          if (a.distanceToSquared(b) <= 0.0009) {
            points.set(this.contactPointKey(a), a);
            continue;
          }
          const keys = [this.contactPointKey(a), this.contactPointKey(b)].sort();
          segments.set(`${keys[0]}|${keys[1]}`, [a, b]);
        }
      }
    };

    for (const m of filteredMoving) {
      for (const t of filteredTarget) {
        if (++comparisons > 5000) break;
        if (!m.box.intersectsBox(t.box)) continue;
        inspectEdges(m.tri, t.tri);
        inspectEdges(t.tri, m.tri);
      }
      if (comparisons > 5000) break;
    }

    for (const [a, b] of segments.values()) {
      const direction = b.clone().sub(a);
      const length = direction.length();
      if (length <= 0.03) continue;
      const geometry = new THREE.CylinderGeometry(0.05, 0.05, length, 8);
      const marker = new THREE.Mesh(geometry, this.collisionContactMaterial);
      marker.position.copy(a).add(b).multiplyScalar(0.5);
      marker.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
      marker.renderOrder = 10;
      marker.frustumCulled = false;
      this.collisionContacts.add(marker);
    }
    if (!segments.size) {
      for (const point of points.values()) {
        const marker = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), this.collisionContactMaterial);
        marker.position.copy(point);
        marker.renderOrder = 10;
        marker.frustumCulled = false;
        this.collisionContacts.add(marker);
      }
    }
  }

  private contactPointKey(point: THREE.Vector3) {
    return [point.x, point.y, point.z].map((value) => Math.round(value / 0.05)).join(",");
  }

  /** Clips a coplanar 3D edge to a triangle by projecting onto the triangle's
   * strongest 2D plane. This finds partial edge contact, not just cases where
   * both original edge endpoints happen to fall inside one mesh triangle. */
  private clipCoplanarEdgeToTriangle(
    a: THREE.Vector3,
    b: THREE.Vector3,
    triangle: THREE.Vector3[],
    normal: THREE.Vector3,
  ): [THREE.Vector3, THREE.Vector3] | null {
    const absolute = [Math.abs(normal.x), Math.abs(normal.y), Math.abs(normal.z)];
    const drop = absolute.indexOf(Math.max(...absolute));
    const components = [0, 1, 2].filter((axis) => axis !== drop);
    const point2 = (point: THREE.Vector3): [number, number] => [
      point.getComponent(components[0]), point.getComponent(components[1]),
    ];
    const a2 = point2(a);
    const b2 = point2(b);
    const triangle2 = triangle.map(point2);
    const cross = (u: [number, number], v: [number, number]) => u[0] * v[1] - u[1] * v[0];
    const subtract = (u: [number, number], v: [number, number]): [number, number] => [u[0] - v[0], u[1] - v[1]];
    const parameters: number[] = [];
    const threeTriangle = new THREE.Triangle(triangle[0], triangle[1], triangle[2]);
    if (threeTriangle.containsPoint(a)) parameters.push(0);
    if (threeTriangle.containsPoint(b)) parameters.push(1);
    const direction = subtract(b2, a2);
    for (let index = 0; index < 3; index++) {
      const c = triangle2[index];
      const d = triangle2[(index + 1) % 3];
      const targetDirection = subtract(d, c);
      const denominator = cross(direction, targetDirection);
      if (Math.abs(denominator) <= 1e-9) continue;
      const offset = subtract(c, a2);
      const t = cross(offset, targetDirection) / denominator;
      const u = cross(offset, direction) / denominator;
      if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
        parameters.push(Math.max(0, Math.min(1, t)));
      }
    }
    if (!parameters.length) return null;
    parameters.sort((left, right) => left - right);
    const start = a.clone().lerp(b, parameters[0]);
    const end = a.clone().lerp(b, parameters[parameters.length - 1]);
    return [start, end];
  }

  private worldTriangles(id: string): THREE.Vector3[][] {
    const root = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
    if (!root) return [];
    root.updateWorldMatrix(true, true);

    const cached = this.worldTrianglesCache.get(id);
    if (
      cached &&
      cached.pos.equals(root.position) &&
      cached.rot.equals(root.rotation) &&
      cached.scale.equals(root.scale)
    ) {
      return cached.triangles;
    }

    const triangles: THREE.Vector3[][] = [];
    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !(child.geometry instanceof THREE.BufferGeometry)) return;
      const position = child.geometry.getAttribute("position");
      if (!position) return;
      const index = child.geometry.getIndex();
      const count = index ? index.count : position.count;
      for (let offset = 0; offset + 2 < count && triangles.length < 1500; offset += 3) {
        const triangle: THREE.Vector3[] = [];
        for (let corner = 0; corner < 3; corner++) {
          const vertexIndex = index ? index.getX(offset + corner) : offset + corner;
          triangle.push(new THREE.Vector3().fromBufferAttribute(position, vertexIndex).applyMatrix4(child.matrixWorld));
        }
        triangles.push(triangle);
      }
    });

    this.worldTrianglesCache.set(id, {
      pos: root.position.clone(),
      rot: root.rotation.clone(),
      scale: root.scale.clone(),
      triangles,
    });
    return triangles;
  }

  /** Actual coplanar mesh triangles at a contact plane, projected to 2D. */
  private planarContactTriangles(id: string, axis: number, plane: number): [number, number][][] {
    const root = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
    if (!root) return [];
    root.updateWorldMatrix(true, true);
    const others = [0, 1, 2].filter((value) => value !== axis);
    const triangles: [number, number][][] = [];
    const points = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !(child.geometry instanceof THREE.BufferGeometry)) return;
      // A hidden occluder copy would count every triangle twice and use up
      // the triangle budget below on duplicates.
      if (!child.visible) return;
      if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
      if (child.geometry.boundingBox) {
        const childBox = child.geometry.boundingBox.clone().applyMatrix4(child.matrixWorld);
        const minVal = axis === 0 ? childBox.min.x : axis === 1 ? childBox.min.y : childBox.min.z;
        const maxVal = axis === 0 ? childBox.max.x : axis === 1 ? childBox.max.y : childBox.max.z;
        if (plane < minVal - 0.05 || plane > maxVal + 0.05) return;
      }
      const position = child.geometry.getAttribute("position");
      if (!position) return;
      const index = child.geometry.getIndex();
      const count = index ? index.count : position.count;
      for (let offset = 0; offset + 2 < count && triangles.length < 500; offset += 3) {
        let coplanar = true;
        for (let corner = 0; corner < 3; corner++) {
          const vertexIndex = index ? index.getX(offset + corner) : offset + corner;
          points[corner].fromBufferAttribute(position, vertexIndex).applyMatrix4(child.matrixWorld);
          if (Math.abs(points[corner].getComponent(axis) - plane) > 0.03) {
            coplanar = false;
            break;
          }
        }
        if (!coplanar) continue;
        triangles.push(points.map((point) => [
          point.getComponent(others[0]), point.getComponent(others[1]),
        ] as [number, number]));
      }
    });
    return triangles;
  }

  /** Edges used by only one of the triangles: the outline of a flat patch.
   *  A part's triangles share exact vertices, so matching by value works. */
  private boundaryEdges(triangles: [number, number][][]): [[number, number], [number, number]][] {
    const key = (p: [number, number]) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`;
    const edges = new Map<string, { a: [number, number]; b: [number, number]; count: number }>();
    // A part's hidden-line occluder repeats its mesh exactly; counted twice,
    // every edge would look shared and no outline would be left.
    const seen = new Set<string>();
    for (const triangle of triangles) {
      const id = triangle.map(key).sort().join("|");
      if (seen.has(id)) continue;
      seen.add(id);
      for (let i = 0; i < 3; i++) {
        const a = triangle[i], b = triangle[(i + 1) % 3];
        const ka = key(a), kb = key(b);
        if (ka === kb) continue;
        const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        const entry = edges.get(k);
        if (entry) entry.count++;
        else edges.set(k, { a, b, count: 1 });
      }
    }
    return [...edges.values()].filter((e) => e.count === 1).map((e) => [e.a, e.b]);
  }

  /** The pieces of segment a→b lying inside any of the triangles. */
  private clipSegmentToTriangles(a: [number, number], b: [number, number], triangles: [number, number][][]): [[number, number], [number, number]][] {
    const intervals: [number, number][] = [];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const length = Math.hypot(dx, dy);
    if (length < 1e-9) return [];
    for (const triangle of triangles) {
      const area = (triangle[1][0] - triangle[0][0]) * (triangle[2][1] - triangle[0][1])
        - (triangle[1][1] - triangle[0][1]) * (triangle[2][0] - triangle[0][0]);
      if (Math.abs(area) < 1e-12) continue;
      const orientation = area > 0 ? 1 : -1;
      let t0 = 0, t1 = 1;
      for (let i = 0; i < 3 && t0 <= t1; i++) {
        const p = triangle[i], q = triangle[(i + 1) % 3];
        const ex = q[0] - p[0], ey = q[1] - p[1];
        const edgeLength = Math.hypot(ex, ey) || 1;
        // Signed distance inside this edge, with a little slack so a boundary
        // running exactly along the other part's edge still counts as inside.
        const side = (x: number, y: number) => orientation * (ex * (y - p[1]) - ey * (x - p[0])) / edgeLength + 1e-4;
        const f0 = side(a[0], a[1]), f1 = side(b[0], b[1]);
        if (f0 < 0 && f1 < 0) { t1 = -1; break; }
        if (f0 >= 0 && f1 >= 0) continue;
        const t = f0 / (f0 - f1);
        if (f0 < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
      }
      if (t1 - t0 > 1e-6) intervals.push([t0, t1]);
    }
    intervals.sort((u, v) => u[0] - v[0]);
    const pieces: [[number, number], [number, number]][] = [];
    const at = (t: number): [number, number] => [a[0] + dx * t, a[1] + dy * t];
    let current: [number, number] | null = null;
    for (const interval of intervals) {
      if (current && interval[0] <= current[1] + 1e-6) current[1] = Math.max(current[1], interval[1]);
      else {
        if (current) pieces.push([at(current[0]), at(current[1])]);
        current = [interval[0], interval[1]];
      }
    }
    if (current) pieces.push([at(current[0]), at(current[1])]);
    return pieces;
  }

  /** Intersects one projected triangle with another (Sutherland-Hodgman). */
  private clipContactPolygon(subject: [number, number][], clip: [number, number][]) {
    let polygon = subject.map((point) => [...point] as [number, number]);
    const area = clip.reduce((sum, point, index) => {
      const next = clip[(index + 1) % clip.length];
      return sum + point[0] * next[1] - next[0] * point[1];
    }, 0);
    const orientation = area >= 0 ? 1 : -1;
    for (let edge = 0; edge < clip.length && polygon.length; edge++) {
      const a = clip[edge];
      const b = clip[(edge + 1) % clip.length];
      const input = polygon;
      polygon = [];
      const side = (point: [number, number]) => orientation * (
        (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0])
      );
      for (let i = 0; i < input.length; i++) {
        const current = input[i];
        const previous = input[(i + input.length - 1) % input.length];
        const currentSide = side(current);
        const previousSide = side(previous);
        if ((currentSide >= -1e-6) !== (previousSide >= -1e-6)) {
          const ratio = previousSide / (previousSide - currentSide);
          polygon.push([
            previous[0] + (current[0] - previous[0]) * ratio,
            previous[1] + (current[1] - previous[1]) * ratio,
          ]);
        }
        if (currentSide >= -1e-6) polygon.push(current);
      }
    }
    return polygon;
  }

  /** Rebuilds the display-only contact patches from the current scene when an
   * object is selected. This reads rendered bounds only and never asks the
   * geometry kernel to rebuild the shape. */
  private refreshSelectedCollisionContacts() {
    if (!this.showSelectedCollisionContacts) {
      this.clearCollisionContacts();
      return;
    }
    if (this.selectedIds.length < 1) {
      this.clearCollisionContacts();
      return;
    }
    if (this.selectedIds.length === 1) {
      this.refreshCollisionContactsFor(this.selectedIds[0]);
      return;
    }
    // Several selected: every member's contact with anything outside the selection is shown.
    const ids = new Set(this.selectedIds);
    this.selectedIds.forEach((memberId, index) => {
      this.doRefreshCollisionContactsFor(memberId, [], { ids, firstId: this.selectedIds[0], append: index > 0 });
    });
    // Remember the whole selection's box, so a change to any member (not only the first) redraws the patches.
    const whole = this.unionBoundsOf(this.selectedIds);
    if (whole && this.collisionContactOwnerId) this.collisionContactBounds = whole;
  }

  private collisionGroupRaf: number | null = null;

  /** While a multi-selection is being dragged: redraw its contacts once per frame. */
  private refreshGroupCollisionContacts() {
    if (!this.showSelectedCollisionContacts || this.selectedIds.length < 2 || this.collisionGroupRaf !== null) return;
    this.collisionGroupRaf = requestAnimationFrame(() => {
      this.collisionGroupRaf = null;
      if (this.showSelectedCollisionContacts && this.selectedIds.length > 1) this.refreshSelectedCollisionContacts();
    });
  }

  private refreshCollisionContactsFor(
    id: string,
    activeSnaps: import("../snapping/snap").ActiveSnap[] = [],
  ) {
    if (!this.showSelectedCollisionContacts) {
      this.clearCollisionContacts();
      return;
    }
    if (this.grab?.active || this.gizmo.dragging || this.resizeDrag) {
      this.pendingCollisionId = id;
      this.pendingCollisionSnaps = activeSnaps;
      if (this.collisionRafId === null) {
        this.collisionRafId = requestAnimationFrame(() => {
          this.collisionRafId = null;
          if (this.pendingCollisionId && this.showSelectedCollisionContacts) {
            this.doRefreshCollisionContactsFor(this.pendingCollisionId, this.pendingCollisionSnaps);
          }
        });
      }
      return;
    }
    this.doRefreshCollisionContactsFor(id, activeSnaps);
  }

  private doRefreshCollisionContactsFor(
    id: string,
    activeSnaps: import("../snapping/snap").ActiveSnap[] = [],
    group?: CollisionGroup,
  ) {
    if (!this.showSelectedCollisionContacts) {
      this.clearCollisionContacts();
      return;
    }
    const selected = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
    if (!selected) {
      this.clearCollisionContacts();
      return;
    }
    const moving = this.boundsOf(selected);
    const axes = ["x", "y", "z"] as const;
    const cached = (this.collisionContactCache.get(id) ?? []).filter((contact) => {
      if (!this.parts.has(contact.targetId)) return false;
      const axis = { x: 0, y: 1, z: 2 }[contact.axis];
      const coordinate = contact.movingAnchor === "min"
        ? moving.min[axis]
        : contact.movingAnchor === "max"
          ? moving.max[axis]
          : (moving.min[axis] + moving.max[axis]) / 2;
      return Math.abs(coordinate - contact.value) <= 0.05;
    });
    if (!cached.length) this.collisionContactCache.delete(id);
    const contacts: import("../snapping/snap").ActiveSnap[] = [...cached, ...activeSnaps];
    const tolerance = 0.05;
    for (const [targetId, view] of this.parts) {
      if (targetId === id || group?.ids.has(targetId) || !view.group.visible || selected.getObjectById(view.group.id)) continue;
      const targetBounds = this.boundsOf(view.group);
      const gapX = Math.max(0, Math.max(moving.min[0] - targetBounds.max[0], targetBounds.min[0] - moving.max[0]));
      const gapY = Math.max(0, Math.max(moving.min[1] - targetBounds.max[1], targetBounds.min[1] - moving.max[1]));
      const gapZ = Math.max(0, Math.max(moving.min[2] - targetBounds.max[2], targetBounds.min[2] - moving.max[2]));
      if (gapX > tolerance || gapY > tolerance || gapZ > tolerance) continue;

      const selectedSurfaces = this.surfaceSnapTargets(id, selected, targetBounds);
      const targetSurfaces = this.surfaceSnapTargets(targetId, view.group, moving);
      const targetBuckets = new Map<string, SnapTarget[]>();
      for (const surface of targetSurfaces) {
        const axis = [0, 1, 2].find((candidate) =>
          Math.abs(surface.bounds.max[candidate] - surface.bounds.min[candidate]) <= 1e-4
        );
        if (axis === undefined) continue;
        const plane = surface.bounds.min[axis];
        const key = `${axis}:${Math.round(plane / tolerance)}`;
        const bucket = targetBuckets.get(key) ?? [];
        bucket.push(surface);
        targetBuckets.set(key, bucket);
      }
      for (const surface of selectedSurfaces) {
        const axis = [0, 1, 2].find((candidate) =>
          Math.abs(surface.bounds.max[candidate] - surface.bounds.min[candidate]) <= 1e-4
        );
        if (axis === undefined) continue;
        const plane = surface.bounds.min[axis];
        const bucket = Math.round(plane / tolerance);
        for (const offset of [-1, 0, 1]) {
          for (const targetSurface of targetBuckets.get(`${axis}:${bucket + offset}`) ?? []) {
            const targetPlane = targetSurface.bounds.min[axis];
            if (Math.abs(plane - targetPlane) > tolerance) continue;
            contacts.push({
              axis: axes[axis], movingAnchor: "center", targetAnchor: "center",
              value: (plane + targetPlane) / 2, targetId,
              targetBounds: targetSurface.bounds,
            });
          }
        }
      }
      for (const surface of targetSurfaces) {
        for (let axis = 0; axis < axes.length; axis++) {
          if (Math.abs(surface.bounds.max[axis] - surface.bounds.min[axis]) > 1e-4) continue;
          const plane = surface.bounds.min[axis];
          if (Math.abs(moving.min[axis] - plane) <= tolerance) {
            contacts.push({
              axis: axes[axis], movingAnchor: "min", targetAnchor: "max",
              value: plane, targetId, targetBounds: surface.bounds,
            });
          }
          if (Math.abs(moving.max[axis] - plane) <= tolerance) {
            contacts.push({
              axis: axes[axis], movingAnchor: "max", targetAnchor: "min",
              value: plane, targetId, targetBounds: surface.bounds,
            });
          }
          break;
        }
      }
      for (let axis = 0; axis < axes.length; axis++) {
        if (Math.abs(moving.min[axis] - targetBounds.max[axis]) <= tolerance) {
          contacts.push({
            axis: axes[axis], movingAnchor: "min", targetAnchor: "max",
            value: targetBounds.max[axis], targetId, targetBounds,
          });
        }
        if (Math.abs(moving.max[axis] - targetBounds.min[axis]) <= tolerance) {
          contacts.push({
            axis: axes[axis], movingAnchor: "max", targetAnchor: "min",
            value: targetBounds.min[axis], targetId, targetBounds,
          });
        }
        if (Math.abs(moving.min[axis] - targetBounds.min[axis]) <= tolerance) {
          contacts.push({
            axis: axes[axis], movingAnchor: "min", targetAnchor: "min",
            value: targetBounds.min[axis], targetId, targetBounds,
          });
        }
        if (Math.abs(moving.max[axis] - targetBounds.max[axis]) <= tolerance) {
          contacts.push({
            axis: axes[axis], movingAnchor: "max", targetAnchor: "max",
            value: targetBounds.max[axis], targetId, targetBounds,
          });
        }
      }
    }
    const unique = [...new Map(contacts.map((contact) => [
      `${contact.targetId}|${contact.axis}|${contact.movingAnchor}|${contact.targetAnchor}|${contact.value.toFixed(4)}`,
      contact,
    ])).values()];
    this.showCollisionContacts(id, moving, unique, group);
  }

  private clearCollisionContacts() {
    if (this.collisionRafId !== null) {
      cancelAnimationFrame(this.collisionRafId);
      this.collisionRafId = null;
    }
    this.pendingCollisionId = null;
    this.pendingCollisionSnaps = [];
    for (const child of [...this.collisionContacts.children]) {
      this.collisionContacts.remove(child);
      (child as THREE.Mesh).geometry.dispose();
    }
    this.collisionContactOwnerId = null;
    this.collisionContactBounds = null;
  }

  /** True when the object whose contact patches are showing has since been resized or moved (typed in the panel, say). */
  private collisionBoundsChanged(): boolean {
    const owner = this.collisionContactOwnerId;
    const drawnFor = this.collisionContactBounds;
    if (!owner || !drawnFor) return false;
    // With several selected, any member changing (not just the first) means the patches are out of date.
    const now = this.selectedIds.length > 1 ? this.unionBoundsOf(this.selectedIds) : this.rootBounds(owner);
    if (!now) return true;
    for (let axis = 0; axis < 3; axis++) {
      if (Math.abs(now.min[axis] - drawnFor.min[axis]) > 1e-4 || Math.abs(now.max[axis] - drawnFor.max[axis]) > 1e-4) return true;
    }
    return false;
  }

  private rootBounds(id: string): Bounds3 | null {
    const root = this.assemblyGroups.get(id) ?? this.parts.get(id)?.group;
    return root ? this.boundsOf(root) : null;
  }

  /** The box around several objects together; null when none of them is in the scene. */
  private unionBoundsOf(ids: string[]): Bounds3 | null {
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    let any = false;
    for (const id of ids) {
      const b = this.rootBounds(id);
      if (!b) continue;
      any = true;
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis], b.min[axis]);
        max[axis] = Math.max(max[axis], b.max[axis]);
      }
    }
    return any ? { min, max } : null;
  }

  private boundsOf(object: THREE.Object3D): Bounds3 {
    object.updateWorldMatrix(true, true);
    const box = new THREE.Box3();
    let hasMesh = false;
    object.traverse((child) => {
      if (child instanceof THREE.Mesh && child.geometry instanceof THREE.BufferGeometry && child.visible) {
        if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
        if (child.geometry.boundingBox) {
          const meshBox = child.geometry.boundingBox.clone().applyMatrix4(child.matrixWorld);
          box.union(meshBox);
          hasMesh = true;
        }
      }
    });
    if (!hasMesh) {
      box.setFromObject(object);
    }
    return {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
    };
  }

  /** Converts a stable screen-space snap radius into world millimetres. */
  /**
   * The world size that covers `factor` x the usual handle size ON SCREEN at
   * point `at`, at any distance. worldSnapTolerance below is NOT this: it caps
   * at 2 mm because magnetic snapping must never reach across more than that.
   * Sizing the resize handles from it made them shrink to a pixel or two once
   * an object was big enough to need the camera far away, leaving a huge
   * object with handles nobody could see or grab.
   */
  private screenWorldSize(at: THREE.Vector3, factor: number): number {
    const height = Math.max(1, this.renderer.domElement.clientHeight);
    let worldHeight: number;
    if (this.camera instanceof THREE.PerspectiveCamera) {
      const distance = this.camera.position.distanceTo(at);
      worldHeight = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * distance;
    } else {
      worldHeight = (this.camera.top - this.camera.bottom) / this.camera.zoom;
    }
    return (worldHeight / height) * SNAP_TOLERANCE_PX * factor;
  }

  private worldSnapTolerance(at: THREE.Vector3): number {
    const height = Math.max(1, this.renderer.domElement.clientHeight);
    let worldHeight: number;
    if (this.camera instanceof THREE.PerspectiveCamera) {
      const distance = this.camera.position.distanceTo(at);
      worldHeight = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * distance;
    } else {
      worldHeight = (this.camera.top - this.camera.bottom) / this.camera.zoom;
    }
    // A screen-only radius grows without limit when zooming out: eight
    // pixels could become tens of millimetres and pull in a distant object.
    // Keep the visual usability, but never magnetise across more than 2 mm.
    return Math.min(2, (worldHeight / height) * SNAP_TOLERANCE_PX);
  }

  private onModifierChange = (e: KeyboardEvent) => {
    this.altDown = e.altKey;
    // TransformControls performs its own axis-handle quantization, so its
    // snap value must also follow the temporary Alt bypass.
    this.gizmo.setTranslationSnap(this.gridSnapEnabled && !this.altDown ? 1 : null);
    if (this.altDown) {
      this.guides.clear();
      this.clearCollisionContacts();
    }
    if (this.toolMode === "build") this.updateCellCursor(e.altKey);
  };

  /** The view cube's square viewport, top-right corner, in CSS pixels
   *  (top-left origin, matching pointer events) — independent of the
   *  decorative navCubeFrame div, which CSS positions the same way. */
  private navRect() {
    const w = this.renderer.domElement.clientWidth;
    return { x: w - CUBE_PX - CUBE_MARGIN_PX, y: CUBE_MARGIN_PX, w: CUBE_PX, h: CUBE_PX };
  }

  /** `e`'s position as clip-space [-1, 1] coordinates within the view cube's
   *  own viewport, or null when it falls outside that corner entirely. */
  private navNdc(e: PointerEvent): { x: number; y: number } | null {
    if (!this.navCubeVisible) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const nav = this.navRect();
    const px = e.clientX - rect.left - nav.x;
    const py = e.clientY - rect.top - nav.y;
    if (px < 0 || py < 0 || px > nav.w || py > nav.h) return null;
    return { x: (px / nav.w) * 2 - 1, y: -(py / nav.h) * 2 + 1 };
  }

  /** Eases the camera around to look straight at `dir` (one of
   *  FACE_DIRECTIONS, world-space, from the target) along the shortest arc,
   *  at whatever distance/zoom it is already at — a click on the view cube. */
  private snapToDirection(dir: THREE.Vector3) {
    cancelAnimationFrame(this.navAnimFrame);
    const target = this.controls.target.clone();
    const isOrtho = this.camera instanceof THREE.OrthographicCamera;
    const distance = isOrtho
      ? Math.max(3000, this.camera.position.distanceTo(target))
      : this.camera.position.distanceTo(target);
    const startDir = this.camera.position.clone().sub(target).normalize();
    const endDir = dir.clone().normalize();
    const rotation = new THREE.Quaternion().setFromUnitVectors(startDir, endDir);
    const duration = 350;
    const start = performance.now();
    const step = () => {
      const t = Math.min(1, (performance.now() - start) / duration);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const q = new THREE.Quaternion().slerp(rotation, eased);
      this.camera.position.copy(target).add(startDir.clone().applyQuaternion(q).multiplyScalar(distance));
      this.controls.update();
      if (t < 1) this.navAnimFrame = requestAnimationFrame(step);
    };
    step();
  }

  // ---- picking ------------------------------------------------------------

  /** When a stylus last reported anything, hovering included. */
  private lastPenAt = 0;
  /** Touches ignored as a resting palm, so their move/up are ignored too. */
  private palmKeys = new Set<string>();

  /**
   * Palm rejection. A tablet reports a palm or knuckle resting on the screen as
   * an ordinary touch, and OrbitControls turns a one-finger touch into an orbit —
   * so the scene spun while the stylus was resizing something. A touch that
   * starts while the stylus is on or hovering just above the screen is dropped
   * before anything (orbit, picking, gizmo) sees it. Fingers work as before
   * whenever the stylus is not in use. Moving and zooming the scene is for fingers
   * (and mouse) only; the stylus is for working on the objects.
   */
  private installPalmRejection() {
    const key = (e: PointerEvent) => `${e.pointerType}:${e.pointerId}`;
    const guard = (ev: Event) => {
      const e = ev as PointerEvent;
      if (e.pointerType === "pen") {
        this.lastPenAt = performance.now();
        // The stylus never moves the camera. Its tip is already ignored by the orbit
        // controls (left button is unmapped); its side button reports as a right/middle
        // click, which would orbit/pan, so that press is dropped before they see it.
        if (e.type === "pointerdown" && e.button !== 0) e.stopPropagation();
        return;
      }
      if (e.pointerType !== "touch") return;
      if (e.type === "pointerdown") {
        if (performance.now() - this.lastPenAt > 800) { this.palmKeys.delete(key(e)); return; }
        this.palmKeys.add(key(e));
      }
      if (this.palmKeys.has(key(e))) {
        e.stopPropagation();
        if (e.type === "pointerup" || e.type === "pointercancel") this.palmKeys.delete(key(e));
      }
    };
    for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) {
      this.host.addEventListener(type, guard, true);
    }
  }

  private onPointerDown = (e: PointerEvent) => {
    if (this.hingePick && e.button === 0) { this.finishHingePick(e); return; }
    // A press that lands on the pivot gizmo's handle belongs to that drag, not
    // to selection.
    if (e.button === 0 && this.pivotGizmo?.object && this.pivotGizmo.axis) return;
    if (this.toolMode === "measure" && e.button === 0) { this.tape.click(e); return; }
    // Only the left button ever selects/drags — right/middle are reserved
    // for orbit/pan and must never be misread as a click on release.
    if (e.button !== 0) return;
    // A press is owned by the one pointer that started it. A second touch (a palm
    // resting beside a stylus, a second finger) must not replace it — and its own
    // up/cancel must not end it (see onPointerUp). A stylus may take over from a touch.
    if (this.activePointerId !== null && `${e.pointerType}:${e.pointerId}` !== this.activePointerId && e.pointerType !== "pen"
      && performance.now() - this.activePointerAt < 8000) return;
    this.activePointerId = `${e.pointerType}:${e.pointerId}`;
    this.activePointerAt = performance.now();
    this.capturePointer(e);
    this.downAt = { x: e.clientX, y: e.clientY };
    // Shape Builder owns every left click while it is running: the regions
    // are what is on screen, and selecting the (hidden) sources underneath
    // them would mean nothing.
    if (this.toolMode === "build" && this.cellViews.size) {
      this.cellPaint = !e.altKey;
      this.paintCell(e, this.cellPaint);
      return;
    }
    if (this.toolMode === "edge") {
      this.pickEdge(e);
      this.downAt = null;
      return;
    }
    if (this.toolMode === "place") {
      e.preventDefault();
      if (this.shapeDrag?.phase === "height") {
        this.finalizeShapeDrag();
        return;
      }
      this.shapeDragCandidate = null;
      if (isShapeDragKind(this.placementKind)) {
        const hit = this.placementAt(e);
        if (hit) {
          this.shapeDragCandidate = {
            kind: this.placementKind,
            anchor: hit.point.clone(),
            normal: hit.normal.clone().normalize(),
            targetId: hit.targetId,
          };
        }
      }
      return;
    }
    // Whatever gesture starts here owns the pointer until it ends — none of
    // them re-run updateFaceHover while active (see its own guard), so any
    // highlight left over from before would otherwise just sit there stale
    // for the whole gesture. beginPushPullFromHover below re-raycasts fresh
    // regardless, so clearing this first is purely cosmetic, not load-bearing.
    this.clearFaceHover();

    const navNdc = this.navNdc(e);
    // The cube floats over the model with no panel behind it, so only a press
    // on the cube itself belongs to it; anywhere else in that corner is the
    // scene underneath.
    if (navNdc && this.navCube.hitTest(navNdc.x, navNdc.y)) {
      // A click vs. a drag is only distinguishable in onPointerUp/Move (see
      // the resize/align/body-drag patterns above) — start passive here,
      // same as everything else that begins on the canvas.
      const target = this.controls.target.clone();
      const quat = new THREE.Quaternion().setFromUnitVectors(this.camera.up, new THREE.Vector3(0, 1, 0));
      this.navDrag = {
        downScreen: { x: e.clientX, y: e.clientY },
        active: false,
        target,
        quat,
        quatInverse: quat.clone().invert(),
        startSpherical: new THREE.Spherical().setFromVector3(
          this.camera.position.clone().sub(target).applyQuaternion(quat),
        ),
      };
      this.downAt = null;
      return;
    }

    if (this.beginAlign(e)) {
      this.downAt = null;
      return;
    }
    // Before beginResize: the face arrows sit outside the bounds cage, but
    // an arrow near a corner could otherwise fall inside beginResize's own
    // screen-space grab radius and be swallowed by it.
    // A left press in the view ends a panel-typed preview, putting the saved
    // shape back before anything below hit-tests or snapshots it.
    if (e.button === 0) {
      this.carriedTypedDistance = this.unappliedDistance;
      this.clearTypedPushPullPreview();
    }
    this.settlePendingPushPull(e);
    if (this.beginPushPull(e) || this.beginPushPullFromFace(e)) {
      this.downAt = null;
      return;
    }
    if (this.beginResize(e)) return;
    this.dimensionPinnedHandleIndex = -1;

    // A gizmo-handle drag claims the event first: its own pointerdown
    // listener is registered on this same canvas before this one, so by the
    // time this runs, gizmo.dragging already reflects whether the click hit
    // an arrow. Do not ALSO start a body-drag on top of that.
    if (this.showResult || this.gizmo.dragging) return;

    const hitId = this.hitTest(e);
    if (!hitId) {
      // Empty space: this might turn out to be a rubber-band select, once the
      // pointer clears the click threshold (see onPointerMove). If it never
      // does, onPointerUp's existing pick()-on-empty-space path (deselect)
      // still runs exactly as before.
      this.marquee = {
        downScreen: { x: e.clientX, y: e.clientY },
        active: false,
        // Shift/Ctrl toggle what the box catches, as they do for a click.
        additive: e.ctrlKey || e.metaKey || e.shiftKey,
      };
      return;
    }

    // Face mode owns face drags. If a curved/non-editable face was hit, leave
    // the object in place instead of silently changing the gesture into Move.
    if (this.toolMode === "face") return;

    const rootOwner = this.findRootOwner(hitId);
    const targetId = this.selectedIds.includes(hitId) && !this.selectedIds.includes(rootOwner)
      ? hitId
      : rootOwner;
    const targetObj = this.assemblyGroups.get(targetId) ?? this.parts.get(targetId)?.group;
    if (!targetObj) return;
    // Collision markers live in world space and belong to the object that
    // produced them. Remove the previous owner's markers as soon as another
    // object begins a gesture; waiting for React's selection round-trip lets
    // the old marker linger while the new object is already moving.
    if (this.collisionContactOwnerId && this.collisionContactOwnerId !== targetId) {
      this.clearCollisionContacts();
    }

    const planeZ = targetObj.position.z;
    let plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -planeZ);
    // How level is the view? Looking down at the ground the object slides on a
    // horizontal plane (constant height). Looking nearly horizontally that
    // plane is seen edge-on: the ray runs parallel to it, never hits, and the
    // drag silently did nothing — the orthographic front and side views.
    const rayDown = this.pointerRayDirection(e);
    const vertical = Math.abs(rayDown.z) < 0.3;
    let tangent = new THREE.Vector3(1, 0, 0);
    if (vertical) {
      const normal = new THREE.Vector3(rayDown.x, rayDown.y, 0);
      if (normal.lengthSq() < 1e-8) normal.set(0, 1, 0);
      normal.normalize();
      plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, targetObj.position);
      tangent = new THREE.Vector3(-normal.y, normal.x, 0);
    }
    const grabPoint = this.rayPlaneHit(e, plane);
    if (!grabPoint) return;

    this.grab = {
      id: targetId,
      downScreen: { x: e.clientX, y: e.clientY },
      active: false,
      plane,
      grabPoint,
      vertical,
      tangent,
      startPos: targetObj.position.clone(),
      items: (this.selectedIds.includes(targetId) ? this.selectedIds : [targetId]).filter((gId) => !this.isLocked(gId)).map((gId) => {
        const isAssembly = this.assemblyGroups.has(gId);
        const obj = this.assemblyGroups.get(gId) ?? this.parts.get(gId)?.group;
        const v = this.parts.get(gId);
        return {
          id: gId,
          startGroupPos: obj?.position.clone() ?? new THREE.Vector3(),
          pivot: isAssembly ? new THREE.Vector3() : (v?.pivot.clone() ?? new THREE.Vector3()),
          rotation: obj?.rotation.clone() ?? new THREE.Euler(),
        };
      }),
    };
  };

  private pickEdge(e: PointerEvent) {
    const selectedIndex = this.selectedEdgeAtScreen(e);
    if (selectedIndex >= 0) {
      const selected = this.selectedEdges[selectedIndex];
      selected.line.removeFromParent();
      selected.line.geometry.dispose();
      selected.line.material.dispose();
      this.selectedEdges.splice(selectedIndex, 1);
      this.clearEdgeHover();
      this.onSelectEdges?.(
        this.selectedEdges[0]?.partId ?? null,
        this.selectedEdges.map((edge) => edge.point),
      );
      return;
    }
    const picked = this.edgeAt(e);
    if (!picked) return;
    const existing = this.selectedEdges.findIndex(
      (edge) => edge.partId === picked.id && edge.groupIndex === picked.groupIndex,
    );
    if (existing >= 0) {
      this.selectedEdges[existing].line.removeFromParent();
      this.selectedEdges[existing].line.geometry.dispose();
      this.selectedEdges[existing].line.material.dispose();
      this.selectedEdges.splice(existing, 1);
    } else {
      if (this.selectedEdges.length && this.selectedEdges[0].partId !== picked.id) this.clearEdgeSelection(false);
      const line = this.edgeLine(picked.view, picked.groupIndex, 0xff5b13);
      if (!line) return;
      this.selectedEdges.push({ partId: picked.id, groupIndex: picked.groupIndex, point: picked.point, line });
    }
    this.clearEdgeHover();
    this.onSelectObject?.(picked.id, false);
    this.onSelectEdges?.(
      this.selectedEdges[0]?.partId ?? null,
      this.selectedEdges.map((edge) => edge.point),
    );
  }

  /** The preview removes the original topological edge from the part mesh,
   * but its orange selection stroke remains visible. Hit-test that stroke in
   * screen space first so clicking it can still toggle the edge off. */
  private selectedEdgeAtScreen(e: PointerEvent): number {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    (this.raycaster.params as THREE.RaycasterParameters & { Line2?: { threshold: number } }).Line2 = {
      threshold: 1,
    };
    const renderedHit = this.raycaster.intersectObjects(
      this.selectedEdges.map((edge) => edge.line),
      false,
    )[0];
    if (renderedHit) {
      const index = this.selectedEdges.findIndex((edge) => edge.line === renderedHit.object);
      if (index >= 0) return index;
    }
    const distanceToSegment = (
      px: number, py: number,
      ax: number, ay: number,
      bx: number, by: number,
    ) => {
      const dx = bx - ax;
      const dy = by - ay;
      const lengthSquared = dx * dx + dy * dy;
      const t = lengthSquared
        ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared))
        : 0;
      return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    };
    let nearest = -1;
    let nearestDistance = 11;
    for (let edgeIndex = 0; edgeIndex < this.selectedEdges.length; edgeIndex++) {
      const line = this.selectedEdges[edgeIndex].line;
      line.updateWorldMatrix(true, false);
      const starts = line.geometry.getAttribute("instanceStart");
      const ends = line.geometry.getAttribute("instanceEnd");
      if (!starts || !ends) continue;
      for (let segment = 0; segment < starts.count; segment++) {
        const start = new THREE.Vector3().fromBufferAttribute(starts, segment)
          .applyMatrix4(line.matrixWorld).project(this.camera);
        const end = new THREE.Vector3().fromBufferAttribute(ends, segment)
          .applyMatrix4(line.matrixWorld).project(this.camera);
        const ax = rect.left + (start.x + 1) * rect.width / 2;
        const ay = rect.top + (1 - start.y) * rect.height / 2;
        const bx = rect.left + (end.x + 1) * rect.width / 2;
        const by = rect.top + (1 - end.y) * rect.height / 2;
        const distance = distanceToSegment(e.clientX, e.clientY, ax, ay, bx, by);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearest = edgeIndex;
        }
      }
    }
    return nearest;
  }

  private edgeAt(e: MouseEvent): { id: string; view: PartView; groupIndex: number; point: Vec3 } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    this.raycaster.params.Line = { threshold: 0.8 };
    const wires: THREE.LineSegments[] = [];
    for (const [id, view] of this.parts) {
      if (!view.group.visible) continue; // hidden via the eye icon: not pickable
      view.wire.userData.partId = id;
      wires.push(view.wire);
    }
    const hit = this.raycaster.intersectObjects(wires, false)[0];
    if (!hit) return null;
    const id = hit.object.userData.partId as string;
    const view = this.parts.get(id);
    if (!view) return null;
    const groupIndex = getEdgeIndex(hit.index ?? 0, view.wire.geometry);
    const point = this.edgeMidpoint(view, groupIndex);
    return point ? { id, view, groupIndex, point } : null;
  }

  /** The two ends of each selected edge, in the kernel's frame (the same one
   *  edge ops store their anchors in). Lets the app tell which existing
   *  round or bevel a clicked border edge belongs to by its whole line, not
   *  just its midpoint — a neighbouring finish trims an edge and moves the
   *  midpoint, but not the line. */
  selectedEdgeSegments(): { start: Vec3; end: Vec3 }[] {
    return this.selectedEdges.flatMap((edge) => {
      const view = this.parts.get(edge.partId);
      const group = view?.wire.geometry.groups[edge.groupIndex];
      const positions = view?.wire.geometry.getAttribute("position");
      if (!view || !group || !positions || group.count < 2) return [];
      const at = (i: number): Vec3 => [
        positions.getX(i) + view.pivot.x,
        positions.getY(i) + view.pivot.y,
        positions.getZ(i) + view.pivot.z,
      ];
      return [{ start: at(group.start), end: at(group.start + group.count - 1) }];
    });
  }

  /** A point in the middle of one of a part's edges, in the kernel's frame —
   *  what an edge op stores to find that edge again. */
  private edgeMidpoint(view: PartView, groupIndex: number): Vec3 | null {
    const group = view.wire.geometry.groups[groupIndex];
    const positions = view.wire.geometry.getAttribute("position");
    if (!group || !positions) return null;
    const anchor = edgeInteriorAnchor(positions, group.start, group.count);
    if (!anchor) return null;
    const displayPoint = new THREE.Vector3(...anchor);
    const local = displayPoint.add(view.pivot);
    return [local.x, local.y, local.z];
  }

  /**
   * Double-click in edge mode selects the whole run of edges the clicked one
   * belongs to: from each end it carries on into whichever connected edge
   * continues most nearly straight on, and stops at a real corner. So the
   * inside edge of a bent strip is one double-click rather than one click per
   * straight piece, while a box's top edges (90 degree corners) stay separate.
   */
  private onEdgeDoubleClick = (e: MouseEvent) => {
    if (this.toolMode !== "edge" || e.button !== 0) return;
    // The two clicks of the double-click have already selected and then
    // deselected this edge, and a preview may be showing: pick from the
    // real, unedited shape. The app rebuilds the preview for the new set.
    this.setEdgePreview(null, null);
    const picked = this.edgeAt(e);
    if (!picked) return;
    if (this.selectedEdges.length && this.selectedEdges[0].partId !== picked.id) this.clearEdgeSelection(false);
    for (const groupIndex of this.edgeChain(picked.view, picked.groupIndex)) {
      if (this.selectedEdges.some((edge) => edge.partId === picked.id && edge.groupIndex === groupIndex)) continue;
      const point = this.edgeMidpoint(picked.view, groupIndex);
      const line = point ? this.edgeLine(picked.view, groupIndex, 0xff5b13) : null;
      if (point && line) this.selectedEdges.push({ partId: picked.id, groupIndex, point, line });
    }
    this.clearEdgeHover();
    this.onSelectObject?.(picked.id, false);
    this.onSelectEdges?.(
      this.selectedEdges[0]?.partId ?? null,
      this.selectedEdges.map((edge) => edge.point),
    );
  };

  /** The clicked edge plus every edge that continues it without a sharp turn
   *  (see onEdgeDoubleClick), as wire group indices. */
  private edgeChain(view: PartView, start: number): number[] {
    const geometry = view.wire.geometry;
    const positions = geometry.getAttribute("position");
    const groups = geometry.groups;
    if (!positions || !groups[start]) return [start];
    const at = (i: number) => new THREE.Vector3().fromBufferAttribute(positions, i);
    // Each edge's two ends, with the direction it leaves each end in.
    const ends = groups.map((group) => {
      if (group.count < 2) return null;
      const first = at(group.start);
      const last = at(group.start + group.count - 1);
      return [
        { point: first, out: at(group.start + 1).sub(first).normalize() },
        { point: last, out: at(group.start + group.count - 2).sub(last).normalize() },
      ];
    });
    const box = new THREE.Box3().setFromBufferAttribute(positions as THREE.BufferAttribute);
    const tolerance = Math.max(1e-4, box.getSize(new THREE.Vector3()).length() * 1e-5);
    // At most this much turn still counts as the same run; the next best
    // option must turn clearly more, or the choice is ambiguous and it stops.
    const MAX_TURN = Math.cos((50 * Math.PI) / 180);
    const chain = new Set<number>([start]);
    const walk = (edge: number, endIndex: 0 | 1) => {
      let current = edge;
      let end = endIndex;
      for (;;) {
        const here = ends[current]?.[end];
        if (!here) return;
        const heading = here.out.clone().negate();
        let best = -1;
        let bestEnd: 0 | 1 = 0;
        let bestCos = -Infinity;
        let secondCos = -Infinity;
        ends.forEach((candidate, index) => {
          if (!candidate || index === current) return;
          candidate.forEach((side, sideIndex) => {
            if (side.point.distanceTo(here.point) > tolerance) return;
            const cos = heading.dot(side.out);
            if (cos > bestCos) {
              secondCos = bestCos;
              bestCos = cos;
              best = index;
              bestEnd = (1 - sideIndex) as 0 | 1;
            } else if (cos > secondCos) {
              secondCos = cos;
            }
          });
        });
        if (best < 0 || bestCos < MAX_TURN || secondCos > bestCos - 0.15 || chain.has(best)) return;
        chain.add(best);
        current = best;
        end = bestEnd;
      }
    };
    walk(start, 0);
    walk(start, 1);
    return [...chain];
  }

  private edgeLine(view: PartView, groupIndex: number, color: number): LineSegments2 | null {
    const group = view.wire.geometry.groups[groupIndex];
    const positions = view.wire.geometry.getAttribute("position");
    if (!group || !positions) return null;
    const edgePositions = new Float32Array(group.count * 3);
    for (let i = 0; i < group.count; i++) {
      edgePositions[i * 3] = positions.getX(group.start + i);
      edgePositions[i * 3 + 1] = positions.getY(group.start + i);
      edgePositions[i * 3 + 2] = positions.getZ(group.start + i);
    }
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(edgePositions);
    const material = new LineMaterial({ color, linewidth: color === 0xff5b13 ? 4 : 3, depthTest: false });
    material.resolution.set(this.host.clientWidth, this.host.clientHeight);
    const line = new LineSegments2(geometry, material);
    line.renderOrder = 39;
    view.group.add(line);
    return line;
  }

  private clearEdgeHover() {
    if (!this.hoverEdgeLine) return;
    this.hoverEdgeLine.removeFromParent();
    this.hoverEdgeLine.geometry.dispose();
    this.hoverEdgeLine.material.dispose();
    this.hoverEdgeLine = null;
  }

  private clearEdgeSelection(report: boolean) {
    for (const edge of this.selectedEdges) {
      edge.line.removeFromParent();
      edge.line.geometry.dispose();
      (edge.line.material as THREE.Material).dispose();
    }
    this.selectedEdges = [];
    if (report) this.onSelectEdges?.(null, []);
  }

  clearSelectedEdges() {
    this.clearEdgeSelection(true);
  }

  /**
   * Click-and-drag an object's BODY to move it — TinkerCAD's primary way of
   * repositioning something, distinct from the gizmo's small arrow handles.
   * Slides the object under the cursor at constant height (X/Y only); lifting
   * it in Z is still the gizmo's job. Only engages once the pointer clears the
   * click threshold, so a plain click still falls through to pick() exactly
   * as before — this never changes what a non-dragging click does.
   */
  /** Lights up the cube region under the pointer, and shows it is clickable. */
  private updateNavHover(e: PointerEvent | null) {
    let id: string | null = null;
    if (e && this.navCubeVisible && !this.navDrag && (e.buttons & 1) === 0) {
      const ndc = this.navNdc(e);
      const hit = ndc && this.navCube.hitTest(ndc.x, ndc.y);
      id = hit ? hit.id : null;
    }
    this.navCube.setHover(id);
    this.navHovering = id !== null;
    if (!this.navHovering) this.syncNavCursor();
  }

  /** The cube shows a pointer cursor. onPointerMove sets the cursor its own
   *  way on most of its branches, so this also runs once it has finished. */
  private syncNavCursor() {
    const canvas = this.renderer.domElement;
    if (this.navHovering) {
      canvas.style.cursor = "pointer";
      this.navCursorSet = true;
    } else if (this.navCursorSet) {
      canvas.style.cursor = "";
      this.navCursorSet = false;
    }
  }

  /** Shows or hides the view cube. */
  setNavCubeVisible(visible: boolean) {
    this.navCubeVisible = visible;
    if (!visible) {
      this.navDrag = null;
      this.updateNavHover(null);
    }
  }

  private onPointerMove = (e: PointerEvent) => {
    if (this.toolMode === "measure") { this.updateNavHover(null); this.tape.move(e); return; }
    this.updateNavHover(e);
    // Resize Face's own handles are on screen: the face being resized is
    // already shown selected (solid fill), and clicking a handle — not a
    // different face — is the only thing to do here now, so a hover
    // highlight sweeping over some other face as the cursor crosses it
    // (reaching for a corner handle, say) is just noise, drag or no drag.
    // FaceResizeHandles' own capture-phase listener on `host` should
    // already keep this handler from ever seeing the event during an
    // actual drag — this bail covers the plain-hover case that isn't one,
    // and is belt and braces for the drag case regardless of why.
    if (this.faceResizeHandles) return;
    // If the left mouse button is no longer pressed, any active drag gesture must finish immediately.
    // This guards against missed pointerup events on Windows (e.g. while holding Alt or dragging off-canvas).
    // Mouse only: a stylus/finger always ends with pointerup or pointercancel, and a
    // stylus does not always report the "primary button" bit while it is touching.
    if (e.pointerType === "mouse" && (e.buttons & 1) === 0) {
      if (this.grab || this.resizeDrag || this.pushPullDrag || this.marquee || this.alignPointDrag || this.navDrag || this.downAt) {
        this.onPointerUp(e);
        return;
      }
    }

    if (this.toolMode === "place") {
      if (this.shapeDrag?.phase === "height") {
        this.updateShapeDragHeight(e);
        return;
      }
      if (this.shapeDrag?.phase === "footprint") {
        this.updateShapeDragFootprint(e);
        return;
      }
      if (this.shapeDragCandidate && (e.pointerType !== "mouse" || (e.buttons & 1) === 1) && this.downAt) {
        if (Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > CLICK_SLOP_PX) {
          this.beginShapeDrag(e);
          return;
        }
      }
      this.updateFaceHover(e);
      this.updatePlacementPreview(e);
      return;
    }
    if (this.toolMode === "edge") {
      const picked = this.edgeAt(e);
      this.clearEdgeHover();
      if (picked && !this.selectedEdges.some((edge) => edge.partId === picked.id && edge.groupIndex === picked.groupIndex)) {
        const hover = this.edgeLine(picked.view, picked.groupIndex, 0xffb04a);
        if (hover) {
          this.hoverEdgeLine = hover;
        }
      }
      return;
    }
    if (this.toolMode === "build" && this.cellViews.size) {
      if (this.cellPaint !== null) {
        this.paintCell(e, this.cellPaint);
        return;
      }
      const mask = this.raycastCell(e);
      if (mask !== this.hoverCell) {
        this.hoverCell = mask;
        this.hoverGroup = new Set(mask === null ? [] : this.cellGroup(mask));
        this.applyCellMaterials();
      }
      this.cellCursorAt = { x: e.clientX, y: e.clientY };
      this.updateCellCursor(e.altKey);
      return;
    }
    if (this.pushPullDrag) {
      const drag = this.pushPullDrag;
      if (!this.facePushPullEnabled) {
        this.pushPullLabelEl.style.display = "none";
        return;
      }
      if (!drag.active) {
        if (Math.hypot(e.clientX - drag.downScreen.x, e.clientY - drag.downScreen.y) <= CLICK_SLOP_PX) {
          return;
        }
        drag.active = true;
        this.onDragChange?.(true);
      }
      const distance = this.pushPullDistance(e, drag);
      drag.currentDistance = distance;
      this.reportPushPullDistance(distance);
      // Immediate feedback: the arrow slides along the face's normal on every
      // frame with no debounce or lag. The mesh rebuild itself is throttled
      // live — every step is a real OCCT boolean — so it updates once, on
      // release, and the readout carries the value in the meantime.
      drag.handle.position.copy(drag.handleBasePosition).addScaledVector(drag.worldNormal, distance);
      this.pushPullLabelEl.style.display = "block";
      this.positionPushPullLabel(drag.handle.position, drag.worldNormal);
      // Not focused during a live drag (the mouse button is down over the
      // canvas, not this input) — just reflecting the value, same as before
      // this became a real <input>. blur() below only fires from an actual
      // focused edit, so this never races with commitPushPullInput().
      this.pushPullLabelEl.value = formatLength(distance, this.displayUnit, this.decimalPlaces);
      this.pushPullLabelEl.style.width = `${Math.max(4.2, this.pushPullLabelEl.value.length + 1.6)}ch`;

      // The actual shape, not just the arrow — throttled, since each sample
      // is a real kernel rebuild (see previewLocal's doc comment).
      const now = performance.now();
      if (this.onPreviewPushPull && now - drag.lastPreviewAt >= PUSH_PULL_PREVIEW_MS) {
        drag.lastPreviewAt = now;
        this.requestPushPullPreview(drag, distance);
      }
      return;
    }

    if (this.navDrag) {
      const d = this.navDrag;
      const dx = e.clientX - d.downScreen.x;
      const dy = e.clientY - d.downScreen.y;
      if (!d.active) {
        if (Math.hypot(dx, dy) <= CLICK_SLOP_PX) return;
        d.active = true;
        cancelAnimationFrame(this.navAnimFrame); // a drag interrupts any in-flight snap
      }
      // Same up-agnostic spherical math OrbitControls itself uses to turn a
      // screen-space drag into an orbit — see NavDrag's quat/quatInverse.
      const h = this.renderer.domElement.clientHeight;
      const theta = d.startSpherical.theta - (2 * Math.PI * dx) / h;
      const phi = THREE.MathUtils.clamp(d.startSpherical.phi - (2 * Math.PI * dy) / h, 1e-3, Math.PI - 1e-3);
      const offset = new THREE.Vector3()
        .setFromSpherical(new THREE.Spherical(d.startSpherical.radius, phi, theta))
        .applyQuaternion(d.quatInverse);
      this.camera.position.copy(d.target).add(offset);
      this.controls.update();
      return;
    }

    if (this.resizeDrag) {
      // The undo batch is opened on the press, but pressing a handle also takes
      // focus away from whatever field was being edited, and that field's blur
      // ends the batch right after it opened. Every later frame of the drag
      // then became its own history step — 40+ "Resize" entries for one drag.
      // Opening it again here, on the first move, is after that blur.
      if (!this.resizeDrag.batchOpened) {
        this.resizeDrag.batchOpened = true;
        this.onDragChange?.(true);
      }
      this.updateScaleHint(e);
      // Scale factor that keeps the dragged handle under the cursor: how far the
      // cursor is along the line from the point that stays still (the opposite
      // handle, or the centre with Alt) through the handle's starting spot.
      // Measuring from the box centre while the opposite corner stayed put made
      // the handle run away from the cursor.
      const fixedScreen: [number, number] = e.altKey
        ? [this.resizeDrag.centreX, this.resizeDrag.centreY]
        : this.resizeDrag.anchorScreen;
      const lineX = this.resizeDrag.handleScreen[0] - fixedScreen[0];
      const lineY = this.resizeDrag.handleScreen[1] - fixedScreen[1];
      const lineLengthSq = lineX * lineX + lineY * lineY;
      let ratio: number;
      if (lineLengthSq > 4) {
        ratio = ((e.clientX - fixedScreen[0]) * lineX + (e.clientY - fixedScreen[1]) * lineY) / lineLengthSq;
      } else {
        const d = Math.hypot(e.clientX - this.resizeDrag.centreX, e.clientY - this.resizeDrag.centreY);
        ratio = d / this.resizeDrag.startDistance;
      }
      // Free (unlocked) drags change a size by the cursor's travel; with the
      // opposite side fixed that travel is the handle's, with Alt (growing from
      // the centre) both sides move, so the size changes twice as much.
      const growth = e.altKey ? 2 : 1;
      const factors: Vec3 = [1, 1, 1];
      // Shift flips whichever way proportions currently lock, for exactly
      // the length of the drag — free resize for a quick one-off uniform
      // scale without unlocking the padlock, or the reverse when it is
      // already unlocked. Never mutates resizeConstrained itself, so it
      // reverts the instant the key is released or the drag ends.
      const constrainedNow = e.shiftKey ? !this.resizeConstrained : this.resizeConstrained;

      if (constrainedNow) {
        factors[0] = Math.max(0.01, ratio);
        factors[1] = Math.max(0.01, ratio);
        factors[2] = Math.max(0.01, ratio);
      } else if (this.resizeDrag.lockAspectXY) {
        // When triangle angles are locked, preserve them by scaling uniformly in XY.
        if (this.resizeDrag.axis === 2) {
          factors[2] = Math.max(0.01, ratio);
        } else {
          const uniformRatio = Math.max(0.01, ratio);
          factors[0] = uniformRatio;
          factors[1] = uniformRatio;
        }
      } else if (this.resizeDrag.cornerSigns) {
        // Resolve the pointer movement into the selected object's projected
        // local X/Y axes. This lets an unlocked corner follow an asymmetric
        // drag instead of collapsing both dimensions into one radial ratio.
        const dx = e.clientX - this.resizeDrag.startX;
        const dy = e.clientY - this.resizeDrag.startY;
        const bases = [this.resizeDrag.basisX, this.resizeDrag.basisY, this.resizeDrag.basisZ];
        // A corner resizes the object's width and depth — unless the view looks
        // straight along one of them (an orthographic front/side view), where that
        // axis has no length on screen and the corner did nothing at all. Then
        // it resizes the two axes that can be seen, e.g. width and height.
        let axisA = 0;
        let axisB = 1;
        const length = (axis: number) => Math.hypot(bases[axis][0], bases[axis][1]);
        if (Math.abs(bases[0][0] * bases[1][1] - bases[0][1] * bases[1][0]) <= 1e-6 * Math.max(1, length(0) * length(1))
          || length(0) < 1e-3 || length(1) < 1e-3) {
          const seen = [0, 1, 2].sort((p, q) => length(q) - length(p));
          axisA = Math.min(seen[0], seen[1]);
          axisB = Math.max(seen[0], seen[1]);
        }
        const [ax, ay] = bases[axisA];
        const [bx, by] = bases[axisB];
        const determinant = ax * by - ay * bx;
        if (Math.abs(determinant) > 1e-6) {
          const worldA = (dx * by - dy * bx) / determinant;
          const worldB = (dy * ax - dx * ay) / determinant;
          const signs = this.resizeDrag.handleSigns;
          // The sizes being changed are along the object's OWN axes (that is
          // what bases and signs describe), so start from its own lengths. The
          // world-box size used here before only agrees with them while the
          // object is unrotated, and put the corner off its cursor when turned.
          const own = this.resizeDrag.targets.length === 1;
          const startA = Math.max(0.01, own
            ? this.resizeDrag.rawSize[axisA] * this.resizeDrag.startScale[axisA]
            : this.resizeDrag.startSize[axisA]);
          const startB = Math.max(0.01, own
            ? this.resizeDrag.rawSize[axisB] * this.resizeDrag.startScale[axisB]
            : this.resizeDrag.startSize[axisB]);
          const nextA = Math.max(0.01, startA + growth * worldA * signs[axisA]);
          const nextB = Math.max(0.01, startB + growth * worldB * signs[axisB]);
          factors[axisA] = Math.max(0.01, nextA / startA);
          factors[axisB] = Math.max(0.01, nextB / startB);
        }
      } else if (this.resizeDrag.axis !== null) {
        const axis = this.resizeDrag.axis;
        // A face handle changes its axis by an absolute world distance. Using
        // the radial ratio above makes recovery from a very thin dimension
        // depend on multiplying that tiny size (1 mm -> 20 mm needs an
        // enormous 20x radial drag). Projecting pointer travel onto the
        // selected local axis gives the same mm-per-pixel response whether
        // the part starts 1 mm or 100 mm thick.
        const basis = axis === 0
          ? this.resizeDrag.basisX
          : axis === 1
            ? this.resizeDrag.basisY
            : this.resizeDrag.basisZ;
        const dx = e.clientX - this.resizeDrag.startX;
        const dy = e.clientY - this.resizeDrag.startY;
        const basisLengthSq = basis[0] * basis[0] + basis[1] * basis[1];
        if (basisLengthSq > 1e-6) {
          const travelled = (dx * basis[0] + dy * basis[1]) / basisLengthSq;
          // Several objects: the length being dragged is the combined box's,
          // not the first object's.
          const startLength = Math.max(
            0.01,
            this.resizeDrag.targets.length > 1
              ? this.resizeDrag.startSize[axis]
              : this.resizeDrag.rawSize[axis] * this.resizeDrag.startScale[axis],
          );
          const nextLength = Math.max(
            0.01,
            startLength + growth * travelled * this.resizeDrag.handleSigns[axis],
          );
          factors[axis] = nextLength / startLength;
        }
      } else {
        factors[0] = Math.max(0.01, ratio);
        factors[1] = Math.max(0.01, ratio);
        factors[2] = Math.max(0.01, ratio);
      }

      if (this.resizeDrag.targets.length > 1) {
        const drag = this.resizeDrag;
        // A face handle stretches the combined box along one world axis with
        // the opposite face held still (Alt: about the centre), so the handle
        // stays under the cursor.
        const faceAxis = drag.axis !== null && !constrainedNow && !drag.lockAspectXY ? drag.axis : null;
        const centreOf = [drag.startBoxCentre.x, drag.startBoxCentre.y, drag.startBoxCentre.z];
        const anchor = centreOf.map((c, i) =>
          faceAxis === i && !e.altKey ? c - drag.handleSigns[i] * drag.startSize[i] / 2 : c,
        );
        const applyMulti = (factors: Vec3, emit: boolean) => {
        for (const target of drag.targets) {
          const targetView = this.parts.get(target.id);
          // The world axis being stretched is, for a rotated object, one of
          // its other local axes: scale the one that lies along it.
          const targetFactors: Vec3 = [...factors] as Vec3;
          if (faceAxis !== null) {
            const world = new THREE.Vector3();
            let local = faceAxis as number;
            let best = -1;
            for (let i = 0; i < 3; i++) {
              world.set(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0).applyQuaternion(target.rotation);
              const along = Math.abs(world.getComponent(faceAxis));
              if (along > best) {
                best = along;
                local = i;
              }
            }
            targetFactors[0] = targetFactors[1] = targetFactors[2] = 1;
            targetFactors[local] = factors[faceAxis];
          }
          const targetScale: Vec3 = [
            Math.max(0.01, target.startScale[0] * targetFactors[0]),
            Math.max(0.01, target.startScale[1] * targetFactors[1]),
            Math.max(0.01, target.startScale[2] * targetFactors[2]),
          ];
          // Each part's centre moves out from the anchor by the stretch; its
          // position moves by the same amount.
          const targetPosition: Vec3 = [
            target.startPosition[0] + (target.startCentre[0] - anchor[0]) * (factors[0] - 1),
            target.startPosition[1] + (target.startCentre[1] - anchor[1]) * (factors[1] - 1),
            target.startPosition[2] + (target.startCentre[2] - anchor[2]) * (factors[2] - 1),
          ];
          if (targetView) {
            targetView.group.scale.fromArray(targetScale);
            const offset = new THREE.Vector3(
              targetPosition[0] - target.startPosition[0],
              targetPosition[1] - target.startPosition[1],
              targetPosition[2] - target.startPosition[2],
            );
            targetView.group.position.copy(target.startGroupPosition).add(offset);
          }
          if (emit) this.onTransformObject?.(target.id, { scale: targetScale, position: targetPosition });
        }
        };

        // Snap the face being dragged — on the combined box of everything
        // selected — onto other objects, as a single object's resize does.
        // Only a face (or an unlocked corner) has one coordinate to snap; a
        // uniform scale moves every face and is left alone.
        applyMulti(factors, false);
        if (this.snapEnabled) {
          const faceAxes = faceAxis !== null
            ? [faceAxis as number]
            : drag.cornerSigns
              ? [0, 1, 2].filter((i) => Math.abs(factors[i] - 1) > 1e-9 && drag.handleSigns[i] !== 0)
              : [];
          const ids = new Set(drag.targets.map((t) => t.id));
          const combined = (): Bounds3 | null => {
            const min: Vec3 = [Infinity, Infinity, Infinity];
            const max: Vec3 = [-Infinity, -Infinity, -Infinity];
            for (const id of ids) {
              const v = this.parts.get(id);
              if (!v) continue;
              const b = this.boundsOf(v.group);
              for (let i = 0; i < 3; i++) {
                min[i] = Math.min(min[i], b.min[i]);
                max[i] = Math.max(max[i], b.max[i]);
              }
            }
            return min.every(Number.isFinite) ? { min, max } : null;
          };
          let bounds = faceAxes.length ? combined() : null;
          const active: import("../snapping/snap").ActiveSnap[] = [];
          if (bounds) {
            const targets = this.collectSnapTargets(drag.id, ids, bounds);
            const tolerance = this.worldSnapTolerance(
              new THREE.Vector3(...bounds.min).add(new THREE.Vector3(...bounds.max)).multiplyScalar(0.5),
            );
            const worldAxes = ["x", "y", "z"] as const;
            for (const a of faceAxes) {
              if (!bounds || !targets.length) break;
              const outward = Math.sign(drag.handleSigns[a]);
              const hit = snapFace(
                outward > 0 ? bounds.max[a] : bounds.min[a],
                worldAxes[a],
                outward > 0 ? "max" : "min",
                targets,
                tolerance,
              );
              if (!hit) continue;
              const startLength = Math.max(0.01, drag.startSize[a]);
              factors[a] = Math.max(
                0.01,
                startLength * factors[a] + hit.distance * outward * (e.altKey ? 2 : 1),
              ) / startLength;
              applyMulti(factors, false);
              bounds = combined();
              active.push(hit.snap);
            }
          }
          if (active.length && bounds) this.guides.show(active, bounds);
          else this.guides.clear();
        } else {
          this.guides.clear();
        }
        applyMulti(factors, true);
      } else {
        const drag = this.resizeDrag;
        const view = this.parts.get(drag.id);
        // Puts the object at these factors and returns what that is in the
        // document. Kept as a function so a snap can re-solve it.
        const place = (f: Vec3): { scale: Vec3; position: Vec3 } => {
          const scale = [...drag.startScale] as Vec3;
          for (let i = 0; i < 3; i++) scale[i] = Math.max(0.01, drag.startScale[i] * f[i]);
          const localShift = new THREE.Vector3();
          // Alt held: keep the object's own centre fixed instead of the
          // opposite handle — every axis grows/shrinks symmetrically about
          // where it already is, rather than anchoring on whichever corner
          // or face is diagonally/directly opposite the one being dragged.
          // A zero shift IS "scale from centre": the shift below exists
          // specifically to slide the centre so the OPPOSITE handle stays
          // put, so skipping it is the whole change.
          if (!e.altKey) {
            for (let i = 0; i < 3; i++) {
              localShift.setComponent(
                i,
                drag.handleSigns[i] * drag.rawSize[i] * (scale[i] - drag.startScale[i]) / 2,
              );
            }
          }
          // A Group scales about its own origin. Keep the side opposite the handle
          // where it was: its position in the Group's frame is held fixed by
          // moving the origin by (old scale - new scale) x that position.
          if (drag.group) {
            const { localMin, localMax, obj } = drag.group;
            const shift = new THREE.Vector3();
            for (let i = 0; i < 3; i++) {
              const anchor = e.altKey || drag.handleSigns[i] === 0
                ? (localMin[i] + localMax[i]) / 2
                : drag.handleSigns[i] > 0 ? localMin[i] : localMax[i];
              shift.setComponent(i, (drag.startScale[i] - scale[i]) * anchor);
            }
            const groupShift = shift.applyQuaternion(drag.rotation);
            obj.scale.fromArray(scale);
            obj.position.copy(drag.startGroupPosition).add(groupShift);
            return {
              scale,
              position: [
                drag.startPosition[0] + groupShift.x,
                drag.startPosition[1] + groupShift.y,
                drag.startPosition[2] + groupShift.z,
              ],
            };
          }
          const worldShift = localShift.applyQuaternion(drag.rotation);
          const position: Vec3 = [
            drag.startPosition[0] + worldShift.x,
            drag.startPosition[1] + worldShift.y,
            drag.startPosition[2] + worldShift.z,
          ];
          if (view) {
            view.group.scale.fromArray(scale);
            view.group.position.copy(drag.startGroupPosition).add(worldShift);
          }
          return { scale, position };
        };
        let placed = place(factors);

        // Snap the face being dragged onto other objects, and light up the
        // contact when it lands, exactly as a move does. A resize that drags
        // one face (or an unlocked corner) snaps that face; a uniform scale
        // moves every face at once, so it snaps whichever one is nearest.
        // A Group snaps exactly like a part: both helpers only look at the bounds
        // of the object being resized, so its container stands in for `view`.
        const snapView: { group: THREE.Object3D } | null = view ?? (drag.group ? { group: drag.group.obj } : null);
        if (snapView) {
          if (this.snapEnabled) {
            let faceAxes: number[] = [];
            let uniform: ((u: number) => Vec3) | null = null;
            if (constrainedNow) uniform = (u) => [u, u, u];
            else if (drag.lockAspectXY) {
              if (drag.axis === 2) faceAxes = [2];
              else uniform = (u) => [u, u, 1];
            } else if (drag.cornerSigns) {
              // Width and depth, or whichever two axes the view shows when it
              // looks straight along one of them.
              const moved = [0, 1, 2].filter((i) => Math.abs(factors[i] - 1) > 1e-9);
              faceAxes = moved.length ? moved : [0, 1];
            }
            else if (drag.axis !== null) faceAxes = [drag.axis];
            else uniform = (u) => [u, u, u];
            const apply = (f: Vec3) => { placed = place(f); };
            const active = faceAxes.length
              ? this.snapResizeFaces(drag, snapView, faceAxes, factors, apply, e.altKey)
              : uniform
                ? this.snapUniformResize(drag, snapView, factors[0], uniform, apply)
                : [];
            if (active.length) this.guides.show(active, this.boundsOf(snapView.group));
            else this.guides.clear();
            if (view && this.showSelectedCollisionContacts) this.refreshCollisionContactsFor(drag.id, active);
          } else {
            this.guides.clear();
            this.collisionContactCache.delete(drag.id);
            this.clearCollisionContacts();
          }
        }
        this.onTransformObject?.(drag.id, placed);
      }
      this.updateResizeOverlay();
      return;
    }

    if (this.marquee) {
      this.updateMarquee(e);
      return;
    }

    const g = this.grab;
    if (!g) {
      this.updateFaceHover(e);
      this.updateResizeHover(e);
      this.updateAlignHover(e);
      return;
    }

    if (!g.active) {
      if (Math.hypot(e.clientX - g.downScreen.x, e.clientY - g.downScreen.y) <= CLICK_SLOP_PX) {
        return;
      }
      g.active = true;
      // Adobe-style alt-drag: the object under the cursor is left in place
      // and a copy of it is what actually gets dragged. onDragChange fires
      // FIRST so the duplication and the drag that follows land in the same
      // undo batch — one alt-drag, one undo step, exactly like an ordinary
      // move. this.selectedIds is set directly (not through onSelectObject)
      // so the new id reads as selected immediately, without waiting for a
      // render round-trip back through setPlacements().
      if (e.altKey) {
        this.onDragChange?.(true);
        const idsToDuplicate = this.duplicateTargets(g.items.map((item) => item.id));
        const res = this.onDuplicateObject?.(idsToDuplicate);
        if (res && res.copies && res.copies.length > 0) {
          const { copies, nodes } = res;
          if (nodes) this.lastNodes = nodes;

          const newSelectedIds: string[] = [];
          for (const copyInfo of copies) {
            const { origId, copyId, childMap } = copyInfo;
            newSelectedIds.push(copyId);

            const isAssembly = this.assemblyGroups.has(origId);
            if (isAssembly) {
              const origAssembly = this.assemblyGroups.get(origId)!;
              const newAssembly = new THREE.Group();
              newAssembly.name = `Assembly-${copyId}`;
              newAssembly.position.copy(origAssembly.position);
              newAssembly.rotation.copy(origAssembly.rotation);
              newAssembly.scale.copy(origAssembly.scale);

              if (childMap) {
                for (const [origChildId, clonedChildId] of Object.entries(childMap)) {
                  const origChildView = this.parts.get(origChildId);
                  if (origChildView) {
                    const clonedChildView = this.cloneView(origChildView);
                    this.parts.set(clonedChildId, clonedChildView);
                    newAssembly.add(clonedChildView.group);
                  }
                }
              }
              this.scene.add(newAssembly);
              this.assemblyGroups.set(copyId, newAssembly);
            } else {
              const sourcePart = this.parts.get(origId);
              if (sourcePart) {
                this.parts.set(copyId, this.cloneView(sourcePart));
              }
            }

            const item = g.items.find((it) => it.id === origId);
            if (item) {
              item.id = copyId;
            }
            if (g.id === origId) {
              g.id = copyId;
            }
          }

          this.selectedIds = newSelectedIds;
          this.applyMaterials();
        } else {
          if (g.items.length <= 1) {
            this.onSelectObject?.(g.id, false);
          }
        }
      } else {
        if (g.items.length <= 1) {
          this.onSelectObject?.(g.id, false);
        }
        this.onDragChange?.(true);
      }
      // Measure from where THIS drag began — after the alt-drag branch above,
      // so a duplicate measures from its own start rather than the original's.
      this.beginMoveReadout(g.id, g.startPos);
    }

    const hit = this.rayPlaneHit(e, g.plane);
    if (!hit) return;

    // Adobe-style shift-constrain: lock the body-drag (plain move, or an
    // alt-drag copy — this runs after that branch has already retargeted
    // g.id) to the nearest horizontal/vertical/45° line through its start
    // point, exactly like Illustrator. Smart-snap sits back down for the
    // rest of the drag once shift releases.
    let dx = hit.x - g.grabPoint.x;
    let dy = hit.y - g.grabPoint.y;
    let dz = 0;
    if (g.vertical) {
      // Upright plane: the move is along the screen's horizontal direction
      // (across the plane) plus straight up or down.
      let across = dx * g.tangent.x + dy * g.tangent.y;
      dz = hit.z - g.grabPoint.z;
      if (e.shiftKey) {
        const step = Math.PI / 4;
        const angle = Math.round(Math.atan2(dz, across) / step) * step;
        const dist = Math.hypot(across, dz);
        across = Math.cos(angle) * dist;
        dz = Math.sin(angle) * dist;
      }
      dx = g.tangent.x * across;
      dy = g.tangent.y * across;
    } else if (e.shiftKey) {
      const step = Math.PI / 4;
      const angle = Math.round(Math.atan2(dy, dx) / step) * step;
      const dist = Math.hypot(dx, dy);
      dx = Math.cos(angle) * dist;
      dy = Math.sin(angle) * dist;
    }

    // Grid and object snapping are independent. Grid snapping quantizes the
    // lead object's origin first; Smart Guides may then align it to a nearby
    // object's edge. Alt bypasses both for one precise free drag.
    const leadForGrid = g.items.find((item) => item.id === g.id);
    if (this.gridSnapEnabled && !this.altDown && leadForGrid) {
      dx = Math.round(leadForGrid.startGroupPos.x + dx) - leadForGrid.startGroupPos.x;
      dy = Math.round(leadForGrid.startGroupPos.y + dy) - leadForGrid.startGroupPos.y;
      if (g.vertical) dz = Math.round(leadForGrid.startGroupPos.z + dz) - leadForGrid.startGroupPos.z;
    }

    // Snap is resolved once, on the object under the cursor, and the answer
    // becomes part of the delta every item moves by. Snapping inside the loop
    // moved only that one object, so the selection quietly deformed as the
    // guides engaged and released — the object under the cursor jiggling
    // against companions that glided straight past.
    let snap: Vec3 = [0, 0, 0];
    const leadItem = g.items.find((item) => item.id === g.id);
    const leadObj = leadItem && (this.assemblyGroups.get(leadItem.id) ?? this.parts.get(leadItem.id)?.group);
    if (leadItem && leadObj) {
      if (g.items.length > 1) {
        // Several objects travel together: put them all where the pointer says, then snap them as one body.
        for (const item of g.items) {
          const obj = this.assemblyGroups.get(item.id) ?? this.parts.get(item.id)?.group;
          if (!obj) continue;
          obj.position.set(item.startGroupPos.x + dx, item.startGroupPos.y + dy, item.startGroupPos.z + dz);
          obj.updateWorldMatrix(true, true);
        }
        snap = this.snapGroup(g.items.map((item) => item.id));
      } else {
        leadObj.position.set(
          leadItem.startGroupPos.x + dx,
          leadItem.startGroupPos.y + dy,
          leadItem.startGroupPos.z + dz,
        );
        leadObj.updateWorldMatrix(true, true);
        snap = this.applySmartSnap(g.id, leadObj);
      }
    }

    for (const item of g.items) {
      const obj = this.assemblyGroups.get(item.id) ?? this.parts.get(item.id)?.group;
      if (!obj) continue;
      obj.position.set(
        item.startGroupPos.x + dx + snap[0],
        item.startGroupPos.y + dy + snap[1],
        item.startGroupPos.z + dz + snap[2],
      );
      obj.updateWorldMatrix(true, true);
      const isAssembly = this.assemblyGroups.has(item.id);
      // Position only: a body drag never turns the part.
      const { position } = this.nodeTransformFromDrawn(item.id, obj.position, obj.quaternion, isAssembly ? null : item.pivot);
      this.onTransformObject?.(item.id, { position });
    }
    if (g.items.length > 1) this.refreshGroupCollisionContacts();
    this.updateResizeOverlay();
  };

  /** The pointer that owns the current press ("pen:0"), or null between presses. Some tablets give the pen, a finger and a phantom mouse the same numeric id, so the type is part of the key. */
  private activePointerId: string | null = null;
  /** When it went down: a lost pointerup must not lock out new presses for long. */
  private activePointerAt = 0;

  private onPointerUp = (e: PointerEvent) => {
    if (this.toolMode === "measure") return;
    if (this.activePointerId !== null && `${e.pointerType}:${e.pointerId}` !== this.activePointerId) return;
    this.activePointerId = null;
    this.releasePointer(e);
    const down = this.downAt;
    this.downAt = null;
    if (this.pendingCollisionId) {
      if (this.collisionRafId !== null) {
        cancelAnimationFrame(this.collisionRafId);
        this.collisionRafId = null;
      }
      const pendingId = this.pendingCollisionId;
      const pendingSnaps = this.pendingCollisionSnaps;
      this.pendingCollisionId = null;
      this.pendingCollisionSnaps = [];
      if (this.showSelectedCollisionContacts) {
        this.doRefreshCollisionContactsFor(pendingId, pendingSnaps);
      }
    }
    if (this.showSelectedCollisionContacts && this.selectedIds.length > 1) this.refreshSelectedCollisionContacts();
    if (!this.showSelectedCollisionContacts || !this.collisionContactOwnerId || !this.selectedIds.includes(this.collisionContactOwnerId)) {
      this.clearCollisionContacts();
    }

    if (this.alignPointDrag) {
      this.finishAlignPointDrag();
      return;
    }

    // The region click was already handled on pointerdown. Selection is
    // resolved here, though, so without this the same click would also pick
    // the (hidden) source underneath and change what the session is building.
    if (this.toolMode === "build" && this.cellViews.size) {
      this.cellPaint = null;
      return;
    }

    if (this.pushPullDrag) {
      const drag = this.pushPullDrag;
      this.pushPullDrag = null;
      this.controls.enabled = true;
      this.gizmo.enabled = true;
      if (drag.ephemeral) {
        this.pushPullHandles.remove(drag.handle);
        disposeArrow(drag.handle);
      } else {
        drag.handle.position.copy(drag.handleBasePosition);
      }
      const distance = drag.active ? this.pushPullDistance(e, drag) : drag.baseDistance;
      drag.currentDistance = distance;
      // Keep the drag reviewable until Apply/Enter or Cancel resolves it.
      this.showPushPullInput(drag, distance);
      this.pushPullLabelEl.classList.remove("blocked");
      if (drag.curved && drag.active && Math.abs(distance) >= MIN_PUSH_PULL_MM) {
        // Say why now, not only after Apply, if the drag went further than
        // this curved face can move. Checked on every release, not only when
        // a preview failed: a quick drag can end before any preview ran.
        void this.onCheckPushPull?.(drag.id, {
          point: drag.localPoint,
          normal: drag.localNormal,
          distance: this.toLocalDistance(distance, drag.worldPerLocal),
        })?.then((reason) => { if (reason) this.onPushPullRefused?.(reason); });
      }
      return;
    }

    if (this.navDrag) {
      const wasClick = !this.navDrag.active;
      this.navDrag = null;
      if (wasClick) {
        const ndc = this.navNdc(e);
        const hit = ndc && this.navCube.hitTest(ndc.x, ndc.y);
        if (hit) this.snapToDirection(hit.dir);
      }
      return;
    }

    if (this.resizeDrag) {
      const drag = this.resizeDrag;
      const wasClick = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) <= CLICK_SLOP_PX;
      this.resizeDrag = null;
      this.controls.enabled = true;
      this.gizmo.enabled = true;
      this.onDragChange?.(false);
      if (wasClick) {
        this.dimensionPinnedHandleIndex = drag.handleIndex;
        this.updateDimensionVisibility(drag.handleIndex);
        // A side handle unambiguously owns one dimension, so take the user
        // straight into typing. Corner handles expose all three values and
        // leave focus alone so the user can choose which one to edit.
        if (drag.axis !== null) {
          const input = this.dimensionInputs[drag.axis];
          requestAnimationFrame(() => {
            input.focus();
            input.select();
          });
        }
      } else {
        this.dimensionPinnedHandleIndex = -1;
        this.updateDimensionVisibility(this.resizeHoverIndex);
      }
      this.scaleHintEl.style.display = "none";
      // The alignment guide goes with the drag; the contact highlight stays
      // if the resized face is touching something.
      this.guides.clear();
      this.flushCollisionRefresh();
      return;
    }

    const m = this.marquee;
    this.marquee = null;
    if (m) {
      if (m.active) {
        this.finishMarquee(e, m);
        this.marqueeEl.style.display = "none";
        return; // a rubber-band select happened; this was not a click.
      }
      // Never activated (pointer stayed within the click threshold) — fall
      // through to the normal empty-space click below, unchanged.
    }

    const g = this.grab;
    this.grab = null;
    if (g?.active) {
      this.guides.clear();
      this.onDragChange?.(false);
      return; // a body-drag happened; this was not a click.
    }

    if (this.shapeDrag?.phase === "footprint") {
      this.finishFootprintDrag(e);
      return; // a footprint drag happened; this was not a click.
    }
    this.shapeDragCandidate = null;

    if (!down || this.gizmo.dragging) return;
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_SLOP_PX) return;
    if (this.toolMode === "place") {
      this.placeAt(e);
      return;
    }
    // Face mode and Cut mode allow clicking a face to select it / align cut plane.
    if ((this.toolMode === "face" || this.toolMode === "cut") && !(e.ctrlKey || e.metaKey || e.shiftKey) && this.selectFaceAt(e)) return;
    if (this.toolMode === "align" && this.alignSubMode === "box" && !(e.ctrlKey || e.metaKey || e.shiftKey)) {
      const hitId = this.hitTest(e);
      const rootId = hitId ? this.findRootOwner(hitId) : null;
      if (rootId && this.selectedIds.includes(rootId)) {
        const nextAnchor = this.alignFixedId === rootId ? null : rootId;
        this.setAlignFixedId(nextAnchor);
        this.onSelectAnchor?.(nextAnchor);
        this.updateAlignOverlay();
        return;
      }
    }
    this.pick(e, e.ctrlKey || e.metaKey || e.shiftKey);
  };

  /** Extent of a Group's contents in the Group's OWN frame (before its scale
   *  and rotation), which is what a resize scales. */
  private groupLocalBounds(obj: THREE.Object3D): { min: Vec3; max: Vec3 } {
    obj.updateWorldMatrix(true, true);
    const inverse = obj.matrixWorld.clone().invert();
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    const corner = new THREE.Vector3();
    obj.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      const geometry = mesh.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const b = geometry.boundingBox;
      if (!b) return;
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
        corner.set(x, y, z).applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse);
        for (let i = 0; i < 3; i++) {
          min[i] = Math.min(min[i], corner.getComponent(i));
          max[i] = Math.max(max[i], corner.getComponent(i));
        }
      }
    });
    if (!min.every(Number.isFinite)) return { min: [0, 0, 0], max: [1, 1, 1] };
    return { min, max };
  }

  private beginResize(e: PointerEvent): boolean {
    if (!this.resizeHandles.visible || this.selectedIds.length === 0) return false;
    const rect = this.renderer.domElement.getBoundingClientRect();
    // Screen-space hit testing keeps the grab target comfortably clickable at
    // every zoom level; raycasting a tiny 3D cube made near-edge clicks fall
    // through to the object's body drag.
    const picked = this.pickResizeHandle(e.clientX, e.clientY);
    const nearest = picked.distance;
    const nearestIndex = picked.index;
    if (nearest > 16) return false;

    // A lone Group can be resized too; it has no part of its own, only its
    // container object, so it is carried as `assembly` next to `view`.
    type ResizeItem = { id: string; view: PartView | undefined; assembly: THREE.Group | undefined; node: SceneNode };
    const selectedViews: ResizeItem[] = this.selectedIds
      .map((id) => ({
        id,
        view: this.parts.get(id),
        assembly: this.selectedIds.length === 1 ? this.assemblyGroups.get(id) : undefined,
        node: findNode(this.lastNodes, id),
      }))
      .filter((item): item is ResizeItem =>
        !!item.node && ((!!item.view && item.view.group.visible) || (!!item.assembly && item.assembly.visible)));
    if (!selectedViews.length) return false;
    const objOf = (item: ResizeItem): THREE.Object3D => (item.assembly ?? item.view!.group);

    const box = new THREE.Box3();
    for (const item of selectedViews) {
      objOf(item).updateWorldMatrix(true, true);
      box.expandByObject(objOf(item));
    }
    const worldCentre = box.getCenter(new THREE.Vector3());
    const project = (point: THREE.Vector3): [number, number] => {
      const p = point.project(this.camera);
      return [
        rect.left + ((p.x + 1) / 2) * rect.width,
        rect.top + ((1 - p.y) / 2) * rect.height,
      ];
    };
    const [centreX, centreY] = project(worldCentre.clone());
    const first = selectedViews[0];
    // A selection of several objects is resized by its combined world box, so
    // its handles follow the world axes, not whichever object came first.
    const quaternion = selectedViews.length > 1
      ? new THREE.Quaternion()
      : objOf(first).getWorldQuaternion(new THREE.Quaternion());
    const invQuat = quaternion.clone().invert();
    const [xPixelX, xPixelY] = project(worldCentre.clone().add(new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion)));
    const [yPixelX, yPixelY] = project(worldCentre.clone().add(new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion)));
    const [zPixelX, zPixelY] = project(worldCentre.clone().add(new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion)));

    let localAxis: 0 | 1 | 2 | null = null;
    let handleSigns: Vec3 = [0, 0, 0];
    let cornerSigns: [number, number] | null = null;

    if (nearestIndex < 8) {
      const worldSignX = nearestIndex >= 4 ? 1 : -1;
      const worldSignY = Math.floor(nearestIndex / 2) % 2 ? 1 : -1;
      const worldSignZ = nearestIndex % 2 ? 1 : -1;
      const localCorner = new THREE.Vector3(worldSignX, worldSignY, worldSignZ).applyQuaternion(invQuat);
      handleSigns = [
        Math.sign(localCorner.x) || (worldSignX as 1 | -1),
        Math.sign(localCorner.y) || (worldSignY as 1 | -1),
        Math.sign(localCorner.z) || (worldSignZ as 1 | -1),
      ];
      cornerSigns = [handleSigns[0], handleSigns[1]];
    } else {
      const worldDir = new THREE.Vector3(
        nearestIndex === 8 ? -1 : nearestIndex === 9 ? 1 : 0,
        nearestIndex === 10 ? -1 : nearestIndex === 11 ? 1 : 0,
        nearestIndex === 12 ? -1 : nearestIndex === 13 ? 1 : 0,
      );
      const localDir = worldDir.clone().applyQuaternion(invQuat);
      const ax = Math.abs(localDir.x);
      const ay = Math.abs(localDir.y);
      const az = Math.abs(localDir.z);
      if (ax >= ay && ax >= az) {
        localAxis = 0;
        handleSigns[0] = Math.sign(localDir.x) || 1;
      } else if (ay >= ax && ay >= az) {
        localAxis = 1;
        handleSigns[1] = Math.sign(localDir.y) || 1;
      } else {
        localAxis = 2;
        handleSigns[2] = Math.sign(localDir.z) || 1;
      }
    }

    const groupBounds = first.assembly ? this.groupLocalBounds(first.assembly) : null;
    const sizeOf = (item: ResizeItem): Vec3 => {
      if (item.assembly) {
        const b = item === first && groupBounds ? groupBounds : this.groupLocalBounds(item.assembly);
        return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
      }
      item.view!.mesh.geometry.computeBoundingBox();
      return (item.view!.mesh.geometry.boundingBox?.getSize(new THREE.Vector3()) ?? new THREE.Vector3(1, 1, 1)).toArray() as Vec3;
    };
    const targets: ResizeTarget[] = selectedViews.map((item) => {
      const { id, node } = item;
      const obj = objOf(item);
      return {
        id,
        startScale: [...node.scale] as Vec3,
        startPosition: [...node.position] as Vec3,
        startGroupPosition: obj.position.clone(),
        rawSize: sizeOf(item),
        rotation: obj.getWorldQuaternion(new THREE.Quaternion()),
        startCentre: new THREE.Box3().expandByObject(obj).getCenter(new THREE.Vector3()).toArray() as Vec3,
      };
    });
    const rawSize = sizeOf(first);

    const lockAspectXY = selectedViews.some(({ node }) => keepsXYRatio(node));

    // The handle opposite this one stays still while it moves (corner i is
    // opposite 7 - i; the face handles come in pairs 8/9, 10/11, 12/13).
    const oppositeIndex = nearestIndex < 8 ? 7 - nearestIndex : nearestIndex ^ 1;
    const screenOf = (i: number): [number, number] => {
      const q = this.resizeHandleMeshes[i].position.clone().project(this.camera);
      return [rect.left + ((q.x + 1) / 2) * rect.width, rect.top + ((1 - q.y) / 2) * rect.height];
    };

    this.resizeDrag = {
      id: first.id,
      targets,
      startScale: [...first.node.scale] as Vec3,
      axis: localAxis,
      lockAspectXY,
      handleScreen: screenOf(nearestIndex),
      anchorScreen: screenOf(oppositeIndex),
      centreX,
      centreY,
      startDistance: Math.max(1, Math.hypot(e.clientX - centreX, e.clientY - centreY)),
      startX: e.clientX,
      startY: e.clientY,
      startSize: box.getSize(new THREE.Vector3()).toArray() as Vec3,
      startBoxCentre: worldCentre,
      cornerSigns,
      basisX: [xPixelX - centreX, xPixelY - centreY],
      basisY: [yPixelX - centreX, yPixelY - centreY],
      basisZ: [zPixelX - centreX, zPixelY - centreY],
      startPosition: [...first.node.position] as Vec3,
      startGroupPosition: objOf(first).position.clone(),
      rawSize,
      handleSigns,
      rotation: quaternion,
      handleIndex: nearestIndex,
      group: first.assembly && groupBounds
        ? { obj: first.assembly, localMin: groupBounds.min, localMax: groupBounds.max }
        : undefined,
    };
    this.updateDimensionVisibility(nearestIndex);
    this.controls.enabled = false;
    this.gizmo.enabled = false;
    this.onDragChange?.(true);
    this.scaleHintEl.style.display = "flex";
    this.updateScaleHint(e);
    e.preventDefault();
    return true;
  }

  /** Grows the rectangle live and, past the click threshold, shows it. */
  private updateMarquee(e: PointerEvent) {
    const m = this.marquee;
    if (!m) return;
    if (
      !m.active &&
      Math.hypot(e.clientX - m.downScreen.x, e.clientY - m.downScreen.y) <= CLICK_SLOP_PX
    ) {
      return;
    }
    m.active = true;

    const hostRect = this.host.getBoundingClientRect();
    const x0 = m.downScreen.x - hostRect.left;
    const y0 = m.downScreen.y - hostRect.top;
    const x1 = e.clientX - hostRect.left;
    const y1 = e.clientY - hostRect.top;

    this.marqueeEl.style.display = "block";
    this.marqueeEl.style.left = `${Math.min(x0, x1)}px`;
    this.marqueeEl.style.top = `${Math.min(y0, y1)}px`;
    this.marqueeEl.style.width = `${Math.abs(x1 - x0)}px`;
    this.marqueeEl.style.height = `${Math.abs(y1 - y0)}px`;
  }

  /**
   * Selects every visible part whose screen-space bounds land FULLY inside
   * the drawn rectangle — "dragging a rectangle around the objects", per
   * TinkerCAD's own description, i.e. containment rather than mere overlap.
   */
  private finishMarquee(e: PointerEvent, m: Marquee) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const rx0 = Math.min(m.downScreen.x, e.clientX) - rect.left;
    const ry0 = Math.min(m.downScreen.y, e.clientY) - rect.top;
    const rx1 = Math.max(m.downScreen.x, e.clientX) - rect.left;
    const ry1 = Math.max(m.downScreen.y, e.clientY) - rect.top;

    const caught: string[] = [];
    for (const [id, view] of this.parts) {
      if (!view.group.visible || this.isLocked(id)) continue;
      const b = this.screenBoundsOf(view, rect);
      if (!b) continue;
      if (b.minX >= rx0 && b.maxX <= rx1 && b.minY >= ry0 && b.maxY <= ry1) caught.push(id);
    }
    this.onSelectMany?.(caught, m.additive);
  }

  /**
   * Tight screen-space (canvas-relative pixel) bounding box of a part, by
   * projecting every vertex of its ACTUAL mesh rather than its 3D AABB's 8
   * corners. The AABB approach undercounted nothing geometrically, but for
   * any round or tapered shape it is a real over-estimate on screen: a
   * cone's box is exactly as wide as its base circle, so the box's corners
   * sit out past the visible edge by a factor of √2 — measured on a typical
   * cone, that inflated the required marquee by 83px horizontally and 55px
   * vertically beyond what was actually visible, so a rectangle drawn
   * snugly around the rendered shape (the natural thing to do) failed the
   * containment test. Only run at marquee-release, not per frame, so
   * walking every vertex (a few thousand, even for a sphere) costs nothing
   * noticeable.
   */
  private screenBoundsOf(
    view: PartView,
    rect: DOMRect,
  ): { minX: number; minY: number; maxX: number; maxY: number } | null {
    const pos = view.mesh.geometry.attributes.position;
    const m = view.group.matrixWorld;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const v = new THREE.Vector3();

    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m).project(this.camera);
      // Behind the camera: this vertex has no meaningful screen position.
      if (v.z > 1) return null;
      const px = ((v.x + 1) / 2) * rect.width;
      const py = ((1 - v.y) / 2) * rect.height;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    return { minX, minY, maxX, maxY };
  }

  private pick(e: PointerEvent, additive: boolean) {
    if (this.showResult) return;
    const hitId = this.hitTest(e);
    const rootId = hitId && !e.altKey ? this.findRootOwner(hitId) : hitId;
    if (!additive && this.collisionContactOwnerId !== rootId) {
      this.clearCollisionContacts();
    }
    this.onSelectObject?.(rootId, additive);
    // React records the click selection asynchronously. Refresh from the
    // object that was actually picked on the following frame, rather than
    // relying on the previous selectedIds value during this pointer event.
    if (rootId && !additive && this.showSelectedCollisionContacts) {
      requestAnimationFrame(() => this.refreshCollisionContactsFor(rootId));
    }
  }

  private lockedCache: { nodes: SceneNode[]; ids: Set<string> } | null = null;

  /** Whether this part (or a Group above it) is locked. */
  private isLocked(id: string): boolean {
    if (!this.lockedCache || this.lockedCache.nodes !== this.lastNodes) {
      this.lockedCache = { nodes: this.lastNodes, ids: lockedIds(this.lastNodes) };
    }
    return this.lockedCache.ids.has(id);
  }

  /** True when anything selected is locked, so no handle may act on it. */
  private selectionLocked(): boolean {
    return this.selectedIds.some((id) => this.isLocked(id));
  }

  private hitTest(e: { clientX: number; clientY: number }): string | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    // A hidden object's mesh is still in this.parts (see applyMaterials) —
    // only Group.visible says it is not there. THREE.Raycaster does not
    // check that on its own, so without this an object hidden via the eye
    // icon would stay clickable and draggable while invisible.
    // A locked object is not pickable: the click passes through to whatever
    // is behind it (a locked base plate never gets in the way). It is still
    // reachable from the Objects panel, which is where it is unlocked.
    const targets = [...this.parts].filter(([id, v]) => v.group.visible && !this.isLocked(id)).map(([, v]) => v.mesh);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (!hit) return null;
    for (const [id, view] of this.parts) {
      if (view.mesh === hit.object) return id;
    }
    return null;
  }

  /** The direction of the ray under the pointer (from the camera into the scene). */
  private pointerRayDirection(e: { clientX: number; clientY: number }): THREE.Vector3 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.ray.direction.clone();
  }

  private rayPlaneHit(
    e: { clientX: number; clientY: number },
    plane: THREE.Plane,
  ): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const out = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(plane, out) ? out : null;
  }

  // ---- camera -----------------------------------------------------------

  /**
   * TinkerCAD's scheme: left click selects/drags, right-drag orbits,
   * middle-drag pans, wheel zooms (wheel is wired into OrbitControls
   * already and is unaffected by this remap). Reapplied after
   * setCameraMode() swaps in a fresh OrbitControls instance, which would
   * otherwise reset to three.js's own default (left=rotate, right=pan).
   */
  private applyControlBindings() {
    this.controls.mouseButtons = {
      LEFT: null,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.ROTATE,
    };
  }

  /** A right-click that did not turn into an orbit drag: the page shows the
   *  tool menu for the selection at (clientX, clientY). */
  onContextClick: ((clientX: number, clientY: number) => void) | null = null;
  private rightDownAt: { x: number; y: number } | null = null;
  private onRightDown = (e: PointerEvent) => {
    // A touch has no right button: its long-press raises "contextmenu", so
    // remember where the finger went down to stand in for a right-click.
    if (e.button === 2 || e.pointerType === "touch") this.rightDownAt = { x: e.clientX, y: e.clientY };
    this.orbitRecentrePending = e.button === 2 && e.pointerType !== "touch";
  };

  /** A right-drag is about to orbit and nothing has set the pivot yet. */
  private orbitRecentrePending = false;
  /** While set, the orbit turns about `point` instead of the view's centre. */
  private orbitPivot: {
    point: THREE.Vector3;
    camera0: THREE.Vector3;
    target0: THREE.Vector3;
    quat0: THREE.Quaternion;
    /** After the button is released, the orbit's glide still runs on. */
    until: number;
  } | null = null;

  /**
   * Orbit around what is selected without the view ever jumping.
   *
   * OrbitControls can only turn about its target, and the target has to be
   * what the camera looks at, so moving it onto the selection would swing the
   * view. Instead the target is slid along the line of sight (which changes
   * nothing on screen) and, each frame, the camera and target are carried so
   * the whole pose is the one a rotation about the selection's centre would
   * give: the same turn, applied around a different point. The selection stays
   * exactly where it is on screen while the rest of the scene turns round it.
   * Starts on the first real movement, so a plain right-click never touches it.
   */
  private onOrbitMove = (e: PointerEvent) => {
    if (!this.orbitRecentrePending || !this.rightDownAt) return;
    if (Math.hypot(e.clientX - this.rightDownAt.x, e.clientY - this.rightDownAt.y) <= 4) return;
    this.orbitRecentrePending = false;
    if (!this.selectedIds.length) return;
    const bounds = this.unionBoundsOf(this.selectedIds);
    if (!bounds) return;
    const point = new THREE.Vector3(
      (bounds.min[0] + bounds.max[0]) / 2,
      (bounds.min[1] + bounds.max[1]) / 2,
      (bounds.min[2] + bounds.max[2]) / 2,
    );
    if (!Number.isFinite(point.x + point.y + point.z)) return;
    const forward = this.camera.getWorldDirection(new THREE.Vector3());
    const depth = point.clone().sub(this.camera.position).dot(forward);
    if (!(depth > 1e-3)) return;
    const target0 = this.camera.position.clone().addScaledVector(forward, depth);
    this.controls.target.copy(target0);
    this.controls.update();
    this.orbitPivot = {
      point,
      camera0: this.camera.position.clone(),
      target0,
      quat0: this.camera.quaternion.clone(),
      until: Infinity,
    };
  };

  private applyOrbitPivot() {
    const pivot = this.orbitPivot;
    if (!pivot) return;
    if (performance.now() > pivot.until) {
      this.orbitPivot = null;
      return;
    }
    // The turn the camera has made so far, applied about the pivot.
    const turn = this.camera.quaternion.clone().multiply(pivot.quat0.clone().invert());
    const place = (p: THREE.Vector3) =>
      p.clone().sub(pivot.point).applyQuaternion(turn).add(pivot.point);
    this.camera.position.copy(place(pivot.camera0));
    this.controls.target.copy(place(pivot.target0));
  }

  private onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    const down = this.rightDownAt;
    this.rightDownAt = null;
    // Right-drag orbits the camera; only a click (barely moved) opens a menu.
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 || !this.onContextClick) return;
    // Right-clicking an unselected object selects it first, so the menu is
    // about the thing under the pointer.
    const found = this.raycastFace(e as PointerEvent);
    const hitId = found ? [...this.parts.entries()].find(([, view]) => view === found.view)?.[0] : undefined;
    const rootId = hitId ? this.findRootOwner(hitId) : undefined;
    if (rootId && !this.selectedIds.includes(rootId)) this.onSelectObject?.(rootId, false);
    this.onContextClick(e.clientX, e.clientY);
  };

  /**
   * TransformControls has no concept of "ignore this button" — it hit-tests
   * and starts dragging a handle for ANY pointer button. Without this, a
   * right-click that happens to land on a gizmo arrow would try to drag it
   * instead of orbiting, which is exactly backwards from TinkerCAD's "right
   * mouse always orbits, everywhere" behaviour. Disabling the gizmo here
   * runs before its own pointerdown handler ever sees the event (ancestor
   * capture-phase always precedes the target phase, independent of
   * registration order), so it never starts a drag in the first place.
   */
  private onGlobalPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) {
      this.gizmo.enabled = false;
      if (this.pivotGizmo) this.pivotGizmo.enabled = false;
    }
  };

  private onGlobalPointerUp = () => {
    this.orbitRecentrePending = false;
    if (this.orbitPivot) this.orbitPivot.until = performance.now() + 700;
    this.gizmo.enabled = true;
    if (this.pivotGizmo) this.pivotGizmo.enabled = true;
  };

  /** How far from the target a rotate drag should feel calibrated for — see
   *  beginRotateSpeedFix. */
  private static readonly ROTATE_REFERENCE_DISTANCE = 300;
  /** The gizmo's own camera reference while beginRotateSpeedFix has swapped
   *  it out, so endRotateSpeedFix can put the real one back. */
  private rotateSpeedRealCamera: THREE.Camera | null = null;

  /**
   * TransformControls scales rotate-drag sensitivity by 20 / distance-to-
   * camera (see ROTATION_SPEED in its source) — a heuristic that assumes
   * camera distance tracks how "zoomed in" the view feels, which is true for
   * a perspective camera but not an orthographic one: our orthographic
   * camera's zoom (not its distance) controls framing, so scene.ts parks it
   * at least 3000 units from the target regardless of what the user is
   * actually looking at (see the `Math.max(3000, distance)` in the
   * orthographic camera setup) purely to keep it clear of the near plane.
   * TransformControls has no way to know that distance is arbitrary, so it
   * reads "camera very far away" and makes rotation drags barely respond —
   * requiring a large, unintuitive amount of cursor movement, regardless of
   * the browser or its window size.
   *
   * The fix hands TransformControls a stand-in camera for the duration of a
   * rotate drag: same orientation, zoom and frustum as the real one (so the
   * ring the user is looking at and the raycast hit-testing against it are
   * pixel-identical — for an orthographic camera, sliding the eye along its
   * own view axis changes neither), just moved to a reasonable reference
   * distance from the orbit target along that same axis. TransformControls
   * only reads the stand-in for its own internal math; the real camera never
   * moves and nothing else about the render is touched.
   */
  private beginRotateSpeedFix() {
    const real = this.camera;
    if (!(real instanceof THREE.OrthographicCamera)) return;
    const target = this.controls.target;
    const viewDir = real.position.clone().sub(target);
    if (viewDir.lengthSq() < 1e-6) return;
    viewDir.normalize();
    const proxy = real.clone();
    proxy.position.copy(target).addScaledVector(viewDir, Scene.ROTATE_REFERENCE_DISTANCE);
    proxy.updateMatrixWorld(true);
    this.rotateSpeedRealCamera = this.gizmo.camera;
    this.gizmo.camera = proxy;
  }

  private endRotateSpeedFix() {
    if (!this.rotateSpeedRealCamera) return;
    this.gizmo.camera = this.rotateSpeedRealCamera;
    this.rotateSpeedRealCamera = null;
  }

  private capturePointer(e: PointerEvent) {
    try {
      this.renderer.domElement.setPointerCapture(e.pointerId);
    } catch {}
  }

  private releasePointer(e: PointerEvent) {
    try {
      if (this.renderer.domElement.hasPointerCapture(e.pointerId)) {
        this.renderer.domElement.releasePointerCapture(e.pointerId);
      }
    } catch {}
  }

  private onWindowPointerUp = (e: PointerEvent) => {
    if (this.grab || this.resizeDrag || this.pushPullDrag || this.navDrag || this.marquee || this.alignPointDrag) {
      this.onPointerUp(e);
    }
  };

  private onPointerCancel = (e: PointerEvent) => {
    this.releasePointer(e);
    this.onPointerUp(e);
  };

  private onWindowBlur = () => {
    this.altDown = false;
    this.spaceDown = false;
    if (this.grab || this.resizeDrag || this.pushPullDrag || this.navDrag || this.marquee || this.alignPointDrag) {
      const g = this.grab;
      this.grab = null;
      if (g?.active) {
        this.guides.clear();
        this.onDragChange?.(false);
      }
      if (this.resizeDrag) {
        this.resizeDrag = null;
        this.controls.enabled = true;
        this.gizmo.enabled = true;
        this.onDragChange?.(false);
        this.scaleHintEl.style.display = "none";
        this.guides.clear();
        this.flushCollisionRefresh();
      }
      if (this.pushPullDrag) {
        const drag = this.pushPullDrag;
        this.pushPullDrag = null;
        this.controls.enabled = true;
        this.gizmo.enabled = true;
        if (drag.ephemeral) {
          this.pushPullHandles.remove(drag.handle);
          disposeArrow(drag.handle);
        } else {
          drag.handle.position.copy(drag.handleBasePosition);
        }
        this.pushPullLabelEl.style.display = "none";
        this.onDragChange?.(false);
      }
      if (this.navDrag) {
        this.navDrag = null;
      }
      if (this.marquee) {
        this.marquee = null;
        this.marqueeEl.style.display = "none";
      }
      if (this.alignPointDrag) {
        this.finishAlignPointDrag();
      }
      this.downAt = null;
    }
  };

  private cameraSaveTimeout: ReturnType<typeof setTimeout> | null = null;

  private onCameraChange = () => {
    this.applyOrbitPivot();
    this.orientSketchCorner();
    // The Move gizmo of a big object stays on a visible part of it as the
    // view pans and zooms.
    if (!this.gizmo.dragging && this.selectedIds.length === 1 && this.toolMode === "move") this.attachGizmo();
    if (this.cameraSaveTimeout) clearTimeout(this.cameraSaveTimeout);
    this.cameraSaveTimeout = setTimeout(() => {
      this.saveCameraNow();
    }, 200);
  };

  private onBeforeUnload = () => {
    this.saveCameraNow();
  };

  saveCameraNow() {
    const mode: CameraMode = this.camera instanceof THREE.OrthographicCamera ? "orthographic" : "perspective";
    const pos = this.camera.position;
    const tgt = this.controls.target;
    const roundCoord = (n: number) => Math.round(n * 100) / 100;
    saveCameraState({
      mode,
      position: [roundCoord(pos.x), roundCoord(pos.y), roundCoord(pos.z)],
      target: [roundCoord(tgt.x), roundCoord(tgt.y), roundCoord(tgt.z)],
      zoom: this.camera.zoom !== 1 ? this.camera.zoom : undefined,
      orthoHeight: this.camera instanceof THREE.OrthographicCamera
        ? this.camera.top - this.camera.bottom : undefined,
    }, this.cameraProjectId);
  }

  setCameraMode(mode: CameraMode) {
    const isOrtho = this.camera instanceof THREE.OrthographicCamera;
    if ((mode === "orthographic") === isOrtho) return;

    const target = this.controls.target.clone();
    const position = this.camera.position.clone();
    const distance = position.distanceTo(target);

    let next: THREE.PerspectiveCamera | THREE.OrthographicCamera;
    if (mode === "orthographic") {
      const halfH = Math.tan(THREE.MathUtils.degToRad(45 / 2)) * distance;
      const halfW = halfH * this.aspect();
      next = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 50000);
      const dir = position.clone().sub(target).normalize();
      if (dir.lengthSq() < 0.001) dir.set(1, -1, 0.8).normalize();
      next.position.copy(target).addScaledVector(dir, Math.max(3000, distance));
    } else {
      next = this.makePerspective();
      if (this.camera instanceof THREE.OrthographicCamera) {
        const currentOrtho = this.camera as THREE.OrthographicCamera;
        const halfH = (currentOrtho.top - currentOrtho.bottom) / (2 * (currentOrtho.zoom || 1));
        const perspDist = halfH / Math.tan(THREE.MathUtils.degToRad(45 / 2));
        const dir = position.clone().sub(target).normalize();
        if (dir.lengthSq() < 0.001) dir.set(1, -1, 0.8).normalize();
        next.position.copy(target).addScaledVector(dir, Math.max(50, perspDist));
      } else {
        next.position.copy(position);
      }
    }
    next.up.set(0, 0, 1);
    next.lookAt(target);

    this.controls.removeEventListener("change", this.onCameraChange);
    this.controls.dispose();
    this.camera = next;
    this.controls = new OrbitControls(next, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.applyControlBindings();
    this.controls.target.copy(target);
    this.controls.update();
    this.controls.addEventListener("change", this.onCameraChange);
    this.gizmo.camera = next;
    if (this.pivotGizmo) this.pivotGizmo.camera = next;
    this.saveCameraNow();
  }

  // ---- loop -------------------------------------------------------------

  /**
   * Checked every frame rather than driven by a ResizeObserver: the canvas can
   * be created while the container is still zero-sized (hidden pane, layout not
   * settled), and a one-shot observer reading that initial zero never corrects
   * itself. This is cheap and self-healing.
   */
  private syncSize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    const canvas = this.renderer.domElement;
    if (canvas.clientWidth === w && canvas.clientHeight === h) return;

    this.renderer.setSize(w, h);
    for (const edge of this.selectedEdges) edge.line.material.resolution.set(w, h);
    this.hoverEdgeLine?.material.resolution.set(w, h);
    this.collisionOutlineMaterial.resolution.set(w, h);
    if (this.camera instanceof THREE.PerspectiveCamera) {
      this.camera.aspect = w / h;
    } else {
      const halfH = (this.camera.top - this.camera.bottom) / 2;
      const halfW = halfH * (w / h);
      this.camera.left = -halfW;
      this.camera.right = halfW;
    }
    this.camera.updateProjectionMatrix();
  }

  /**
   * Tells the app which face is selected, when that changes.
   *
   * Driven from the frame loop with change detection rather than from each
   * assignment site: this.selectedFace is set and cleared from a dozen places
   * (a click, a push/pull starting, the selection changing, a rebuild
   * dropping the part), and any one of them left unhooked would strand the
   * app on a face the user can no longer see.
   */
  private lastFaceKey: string | null = null;
  private emitFaceSelection() {
    const selected = this.selectedFace;
    // A typed push/pull preview moves the selected face on screen, but the
    // selection is still the saved face until Apply — reporting the moved
    // one would make the panel measure (and restart) from the preview.
    if (this.typedPreview?.snapshot && this.typedPreview.id === selected?.partId) return;
    const view = selected ? this.parts.get(selected.partId) : undefined;
    // Preview faces have different indices and centres. Selection still
    // belongs to the unedited shape until Apply; publishing preview faces
    // here makes the app cancel and rebuild its own preview every frame.
    const faces = selected && this.edgePreview?.id === selected.partId
      ? this.edgePreview.originalFaces
      : view?.faces;
    const face = selected && view ? faces?.[selected.groupIndex] : undefined;
    const id = face ? selected!.partId : null;
    // A curved face is reported at its grip (see pushPullAnchor), not at a
    // display triangle's centre with one corner's normal.
    const grip = id && face ? this.pushPullAnchor(id, face) : null;
    const point = grip?.point ?? face?.point ?? null;
    // Deliberately NOT cleared just because selectedFace went null: applying
    // an edit clears that, and the bar is still pointed at the same face.
    const key = id && point ? `${id}|${point.join(",")}` : null;
    if (key === this.lastFaceKey) return;
    this.lastFaceKey = key;
    const normal = grip?.normal ?? face?.normal ?? null;
    this.onSelectFace?.(
      id,
      point,
      normal,
      id && view && normal ? this.sizeAcross(view, normal) : 0,
      face?.boundaryEdges ?? [],
    );
  }

  /** How thick the part is across a face, in world millimetres: its whole
   *  extent along that face's normal. This is the number the Size field
   *  edits — "make this dimension 40" — as opposed to push/pull's "move this
   *  face by 40". */
  private sizeAcross(view: PartView, normal: Vec3): number {
    const axis = this.kernelNormalToWorld(view, normal);
    const geometry = view.mesh.geometry as THREE.BufferGeometry;
    const position = geometry.getAttribute("position");
    if (!position) return 0;
    view.group.updateWorldMatrix(true, true);
    const point = new THREE.Vector3();
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(view.group.matrixWorld);
      const along = point.dot(axis);
      if (along < min) min = along;
      if (along > max) max = along;
    }
    return Number.isFinite(min) && Number.isFinite(max) ? max - min : 0;
  }

  private animate = () => {
    this.frame = requestAnimationFrame(this.animate);
    const now = performance.now();
    const interval = viewportQualitySettings(this.displayQuality, window.devicePixelRatio).frameInterval;
    const elapsed = now - this.lastRenderTime;
    if (elapsed < interval - 0.5) return;
    this.lastRenderTime = interval > 0 ? now - (Math.max(0, elapsed) % interval) : now;
    this.recentFrameTimes.push(now);
    this.renderFrame();
  };

  /** One frame, independent of rAF. rAF is suspended whenever the page is not
   *  being composited, so this is also the hook for headless verification. */
  renderFrame() {
    this.syncSize();
    this.controls.update();
    if (this.camera instanceof THREE.OrthographicCamera) {
      const target = this.controls.target;
      const dist = this.camera.position.distanceTo(target);
      if (dist < 2000) {
        const dir = this.camera.position.clone().sub(target).normalize();
        if (dir.lengthSq() < 0.001) dir.set(1, -1, 0.8).normalize();
        this.camera.position.copy(target).addScaledVector(dir, 3000);
        this.camera.updateMatrixWorld();
      }
    }
    if (this.infiniteGrid) {
      const uniforms = this.infiniteGrid.material.uniforms;
      uniforms.centre.value.set(this.controls.target.x, this.controls.target.y);
      // Visible height keeps the fade stable when orthographic cameras move back.
      uniforms.viewSpan.value = this.camera instanceof THREE.OrthographicCamera
        ? (this.camera.top - this.camera.bottom) / this.camera.zoom
        : 2 * this.camera.position.distanceTo(this.controls.target) / this.camera.projectionMatrix.elements[5];
    }
    this.updateResizeOverlay();
    this.updateAlignOverlay();
    this.updatePushPullOverlay();
    this.emitFaceSelection();
    this.tape.render();
    this.faceResizeHandles?.render();
    this.updateMoveReadout();
    // A draft-quality stand-in mesh is never touched by any of the ~15 call
    // sites that swap view.mesh.material for a new array (selection colour,
    // hollow/boolean previews, wireframe modes, cell kept/removed, …) — so
    // its own material would silently go stale the first time any of them
    // ran. Mirroring the reference here, once a frame, keeps it looking like
    // whatever view.mesh would show without those sites needing to know a
    // stand-in exists.
    for (const view of this.parts.values()) {
      if (view.displayMesh) view.displayMesh.material = materialAt(view.mesh.material, 0);
    }
    // Face groups are needed for picking, but identical neighbouring materials
    // do not need separate GPU submissions. Restore them before any input runs.
    const originals = new Map<THREE.BufferGeometry, THREE.BufferGeometry["groups"]>();
    this.scene.traverseVisible((object) => {
      if (!(object instanceof THREE.Mesh) || !Array.isArray(object.material)) return;
      const geometry = object.geometry;
      if (originals.has(geometry) || geometry.groups.length < 2) return;
      originals.set(geometry, geometry.groups);
      geometry.groups = mergedRenderGroups(geometry.groups);
    });
    try {
      this.renderer.render(this.scene, this.camera);
    } finally {
      for (const [geometry, groups] of originals) geometry.groups = groups;
    }
    this.renderer.autoClear = false;
    this.renderer.clearDepth();
    this.renderer.render(this.gizmoScene, this.camera);
    this.renderer.autoClear = true;
    this.renderNavCube();
  }

  /** Draws the view cube into its own small corner viewport of this same
   *  canvas, after the main render — a separate WebGL context/canvas would
   *  cost a whole extra renderer for one small overlay. Always mirrors
   *  whichever direction the main camera is currently looking from. */
  private renderNavCube() {
    if (!this.navCubeVisible) return;
    const offsetDir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.navCube.syncOrientation(offsetDir, this.camera.up);

    const w = this.renderer.domElement.clientWidth;
    const h = this.renderer.domElement.clientHeight;
    const nav = this.navRect();
    // WebGL's viewport/scissor origin is bottom-left; navRect() is top-left
    // (CSS/pointer-event space), so the y coordinate flips here.
    const glY = h - nav.y - nav.h;
    this.navCube.render(this.renderer, nav.x, glY, nav.w);
    this.renderer.setViewport(0, 0, w, h);
  }

  /** Canvas backing-store size, for tests and diagnostics. */
  get canvasSize(): [number, number] {
    return [this.renderer.domElement.width, this.renderer.domElement.height];
  }

  dispose() {
    this.setSurfaceObjectPlacement(null);
    this.tape.dispose();
    this.clearFaceResizeHandles();
    cancelAnimationFrame(this.frame);
    // Appended to the host, so it outlives the renderer unless removed here —
    // in dev that leaves one orphan badge behind on every remount.
    this.cellCursorEl.remove();
    cancelAnimationFrame(this.navAnimFrame);
    this.navCube.dispose();
    this.renderer.domElement.removeEventListener("pointerdown", this.onPointerDown);
    this.renderer.domElement.removeEventListener("pointermove", this.onPointerMove);
    this.renderer.domElement.removeEventListener("pointerup", this.onPointerUp);
    this.renderer.domElement.removeEventListener("pointercancel", this.onPointerCancel);
    this.renderer.domElement.removeEventListener("contextmenu", this.onContextMenu);
    this.renderer.domElement.removeEventListener("dblclick", this.onEdgeDoubleClick);
    this.renderer.domElement.removeEventListener("pointerdown", this.onRightDown, true);
    this.renderer.domElement.removeEventListener("pointermove", this.onOrbitMove, true);
    this.host.removeEventListener("pointerdown", this.onGlobalPointerDown, { capture: true });
    this.host.removeEventListener("pointerup", this.onGlobalPointerUp, { capture: true });
    window.removeEventListener("pointerup", this.onWindowPointerUp);
    window.removeEventListener("pointercancel", this.onPointerCancel);
    window.removeEventListener("blur", this.onWindowBlur);
    window.removeEventListener("keydown", this.onModifierChange);
    window.removeEventListener("keyup", this.onModifierChange);
    window.removeEventListener("keydown", this.onSpaceKey);
    window.removeEventListener("keyup", this.onSpaceKey);
    this.gizmo.removeEventListener("dragging-changed", this.onDraggingChanged);
    this.gizmo.removeEventListener("objectChange", this.onGizmoChange);
    this.gizmo.dispose();
    this.multiGizmoPivot.removeFromParent();
    this.controls.removeEventListener("change", this.onCameraChange);
    window.removeEventListener("beforeunload", this.onBeforeUnload);
    if (this.cameraSaveTimeout) clearTimeout(this.cameraSaveTimeout);
    this.saveCameraNow();
    this.controls.dispose();
    this.guides.dispose();
    this.clearCollisionContacts();
    this.collisionContactMaterial.dispose();
    this.collisionFaceMaterial.dispose();
    this.collisionOutlineMaterial.dispose();
    this.alignHandleMeshes[0]?.geometry.dispose();
    for (const handle of this.alignHandleMeshes) (handle.material as THREE.Material).dispose();
    this.alignDragArrow.line.geometry.dispose();
    (this.alignDragArrow.line.material as THREE.Material).dispose();
    this.alignDragArrow.cone.geometry.dispose();
    (this.alignDragArrow.cone.material as THREE.Material).dispose();
    for (const handle of this.pushPullHandleMeshes) disposeArrow(handle);
    this.infiniteGrid?.geometry.dispose();
    this.infiniteGrid?.material.dispose();
    this.infiniteGrid = null;
    this.renderer.dispose();
    for (const input of this.dimensionInputs) input.remove();
    for (const pill of this.movePills) pill.remove();
    for (const pill of this.dimensionPills) pill.remove();
    for (const badge of this.cornerBadges) badge.remove();
    this.scaleHintEl.remove();
    this.moveGuide.geometry.dispose();
    (this.moveGuide.material as THREE.Material).dispose();
    this.dimensionEdges.geometry.dispose();
    (this.dimensionEdges.material as THREE.Material).dispose();
    for (const mat of this.solidMaterialCache.values()) mat.dispose();
    this.solidMaterialCache.clear();
    this.host.removeChild(this.renderer.domElement);
    this.host.removeChild(this.marqueeEl);
    this.host.removeChild(this.pushPullLabelEl);
  }
}

import { create } from "zustand";
import { useStore } from "zustand";
import { temporal } from "zundo";
import type { TemporalState } from "zundo";
import { DEFAULT_OBJECT_COLOR, PRIMITIVES, TINKERCAD_COLORS, isGroup } from "./types";
import { extractNodes, lockedIds, findAssemblyOwner, findNode, firstRootIndex, removeNodesDeep as removeNodesDeepInTree, resolveNodeColor, updateNode, walk } from "./tree";
import { pocketOffset } from "../geometry/skadisBin";
import { bakeScale } from "./bake";
import { getDefaultClearance } from "./clearance";
import {
  applyMatrix,
  eulerToMatrix,
  matrixToEuler,
  multiplyMatrix,
  tidy,
} from "./transform";
import {
  createFolderEntry,
  deleteFolderEntry,
  deleteProjectStorage,
  exportProjectFile,
  getActiveProjectId,
  listFolders,
  listProjects,
  loadCameraState,
  loadProject,
  parseProjectFile,
  renameFolderEntry,
  restoreProjectFileBlobs,
  saveProject,
  setActiveProjectId,
  setProjectFolder,
  setProjectLocation,
  moveToBin,
  updateProjectMeta,
  collectFolderTree,
  moveFolderEntry,
  binFolderTree,
} from "./persist";
import {
  deleteHistory,
  loadHistory,
  saveHistory,
  trimHistoryWindow,
  type HistorySnapshot,
} from "./historyStore";
import { addToTagRegistry, sameTag, tagsFitDrive, uniqueTags } from "./tags";
import {
  TRI_BY_ANGLES,
  applyTriangleAngle,
  isTriangleAngleKey,
  normaliseTriangleAngles,
  solveScaledTriangle,
  solveTriangle,
} from "../geometry/triangle";
import type {
  BooleanOp,
  BuildNode,
  EditOp,
  EditNode,
  FolderMeta,
  GroupNode,
  Hinge,
  ImportNode,
  SketchData,
  LowPoly,
  ObjectNode,
  PrimitiveKind,
  ProjectData,
  ProjectLocation,
  ProjectMeta,
  PushPullOp,
  SceneNode,
  Vec3,
} from "./types";

/** Called after a change that Google Drive has to hear about. Set once by the Drive code, so this
 *  module never imports it. */
export type DriveHooks = {
  onProjectChanged?: (id: string) => void;
  onProjectDeleted?: (meta: ProjectMeta) => void;
  onFolderRenamed?: (folderId: string) => void;
  onFolderMoved?: (folderId: string) => void;
  onFolderDeleted?: (info: { folder: FolderMeta; designIds: string[]; subfolderIds: string[] }) => void;
};
export const driveHooks: DriveHooks = {};

/** A new design that was never touched and never given a home is just clutter once
 *  the person moves on, so it is dropped rather than left on the Home page. */
function dropEmptyDraft(id: string) {
  const meta = listProjects().find((p) => p.id === id);
  if (meta && meta.location === "draft" && meta.objectCount === 0) {
    deleteProjectStorage(id);
    void deleteHistory(id);
  }
}

// Restored synchronously at module load, so the first render already has the
// saved document — no hydration flash, and no bogus entry in the undo history.
const initialProjectList = listProjects();
const activeId = getActiveProjectId();
let activeProject = loadProject(activeId);
if (!activeProject && initialProjectList.length > 0) {
  activeProject = loadProject(initialProjectList[0].id);
}
if (!activeProject) {
  activeProject = {
    version: 1,
    id: `p-${Date.now()}`,
    name: "Untitled Project",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    nodes: [],
  };
  saveProject(activeProject);
}

const initialProjects = listProjects();

const isPushPullOp = (op: EditOp): op is PushPullOp =>
  op.kind === undefined || op.kind === "pushPull";

const scaledPoint = (point: Vec3, scale: Vec3): Vec3 => [
  point[0] * scale[0],
  point[1] * scale[1],
  point[2] * scale[2],
];

/** A plane normal under a component-wise scale uses the inverse transpose. */
function scaledNormal(normal: Vec3, scale: Vec3): Vec3 {
  const x = normal[0] / scale[0];
  const y = normal[1] / scale[1];
  const z = normal[2] / scale[2];
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

/**
 * The two scale factors in the plane of a face with this normal.
 *
 * A face op's IN-PLANE measurement (an offset's inset, a face resize) can only
 * be folded into a baked size when those two agree — otherwise one inset
 * becomes two different distances and there is no single number to rewrite it
 * to.
 */
function inPlaneScales(normal: Vec3, scale: Vec3): [number, number] {
  const axis = normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
  const others = [0, 1, 2].filter((i) => i !== axis);
  return [scale[others[0]], scale[others[1]]];
}

/** Whether this op's own measurements survive a scale bake exactly. */
function rebasable(op: EditOp, scale: Vec3): boolean {
  if (isPushPullOp(op)) return true; // one distance, along one normal
  if (op.kind === "offsetExtrude" || op.kind === "resizeFace") {
    // The height is along the normal (always exact); the inset is in the
    // face's plane, so it needs those two factors to match.
    const [a, b] = inPlaneScales(op.normal, scale);
    return Math.abs(a - b) < 1e-9;
  }
  // A fillet radius or a wall thickness is measured in every direction at
  // once. Under a non-uniform scale there is no factor that keeps it right,
  // so those histories are left alone rather than silently reshaped.
  return scale[0] === scale[1] && scale[1] === scale[2];
}

/** Perpendicular distance produced on screen by one local millimetre. */
function distanceScale(normal: Vec3, scale: Vec3): number {
  const inverse = Math.hypot(
    normal[0] / scale[0],
    normal[1] / scale[1],
    normal[2] / scale[2],
  );
  return inverse > 1e-9 ? 1 / inverse : 1;
}

/** Re-anchors a newly requested edit after a primitive's display scale has
 * been folded into its real dimensions. Metric tool values (wall thickness,
 * edge radius and face offset) are already world millimetres and stay as-is;
 * Push/Pull is the exception because the viewport deliberately reports its
 * distance in the old local frame. */
/**
 * The same re-anchoring for an op the user has only just asked for.
 *
 * Its ANCHOR still has to move into the baked frame — the point was picked on
 * the unbaked solid. Its measurements must not: a thickness or a height typed
 * into the toolbar is already in millimetres, whereas the ops already stored
 * on the node were recorded in the old local frame and do need converting.
 * Running both through the same function scaled the new one twice, so a
 * 2mm extrusion on a node scaled 1.5 came out 3mm.
 *
 * Push/Pull is the exception, as ever: the viewport hands its distance over in
 * the old local frame on purpose, so it converts like a stored op.
 */
function incomingAfterScaleBake(op: EditOp, scale: Vec3): EditOp {
  if (isPushPullOp(op)) return editAfterScaleBake(op, scale);
  if (op.kind === "shell") {
    return { ...op, points: op.points.map((point) => scaledPoint(point, scale)) };
  }
  // Only a face op (resizeFace/offsetExtrude) carries a normal — a fresh
  // Fillet/Chamfer's EdgeOp does not, so treating every remaining kind as
  // one unconditionally read a normal off an object that had none and threw,
  // which made Apply silently do nothing on any object whose display scale
  // actually needed baking (a plain object at scale [1,1,1] skips this
  // function entirely, which is what let that go unnoticed). Mirrors the
  // same kind split editAfterScaleBake below already makes for existing ops.
  if (op.kind === "resizeFace" || op.kind === "offsetExtrude") {
    return {
      ...op,
      point: scaledPoint(op.point, scale),
      normal: scaledNormal(op.normal, scale),
    };
  }
  return {
    ...op,
    point: scaledPoint((op as { point: Vec3 }).point, scale),
    points: (op as { points?: Vec3[] }).points?.map((point) => scaledPoint(point, scale)),
  } as EditOp;
}

function editAfterScaleBake(op: EditOp, scale: Vec3): EditOp {
  if (isPushPullOp(op)) {
    return {
      kind: "pushPull",
      point: scaledPoint(op.point, scale),
      normal: scaledNormal(op.normal, scale),
      distance: op.distance * distanceScale(op.normal, scale),
    };
  }
  if (op.kind === "shell") {
    return { ...op, points: op.points.map((point) => scaledPoint(point, scale)) };
  }
  if (op.kind === "offsetExtrude") {
    // Height is along the normal, inset is across it — different factors.
    return {
      ...op,
      point: scaledPoint(op.point, scale),
      normal: scaledNormal(op.normal, scale),
      inset: op.inset * inPlaneScales(op.normal, scale)[0],
      height: op.height * distanceScale(op.normal, scale),
    };
  }
  if (op.kind === "resizeFace") {
    return {
      ...op,
      point: scaledPoint(op.point, scale),
      normal: scaledNormal(op.normal, scale),
      offset: op.offset * inPlaneScales(op.normal, scale)[0],
    };
  }
  return {
    ...op,
    point: scaledPoint(op.point, scale),
    points: op.points?.map((point) => scaledPoint(point, scale)),
  };
}

/** Existing Push/Pull-only edits can be rebased exactly enough for ordinary
 * axis-aligned modelling. This is what lets a box be stretched long, pulled,
 * and then hollowed without the final display scale stretching its walls to
 * different thicknesses. More exotic edit histories are left untouched
 * rather than silently changing their geometry. */
function rebaseScaledPushPullEdit(node: EditNode): EditNode | null {
  const scale = node.scale;
  if (scale.every((value) => value === 1)) return node;
  if (node.base.type !== "object" || !node.ops.every((op) => rebasable(op, scale))) return null;
  const proxy: ObjectNode = {
    ...node.base,
    position: node.position,
    rotation: node.rotation,
    scale,
  };
  const baked = bakeScale(proxy);
  if (!baked || baked === proxy) return null;
  const base: ObjectNode = {
    ...baked,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };
  return {
    ...node,
    position: baked.position,
    rotation: baked.rotation,
    scale: [1, 1, 1],
    base,
    ops: node.ops.map((op) => editAfterScaleBake(op, scale)),
  };
}
const restored = activeProject.nodes;

// A numeric session counter is not safe for persisted projects. Live module
// reloads reset it, and opening/restoring a document can introduce IDs above
// its current value; the next Group then reuses an existing object's ID and
// the viewport updates that unrelated mesh. UUIDs remain unique across saved
// projects, reloads, undo restoration, and group/ungroup cycles.
const nextId = () => `n-${crypto.randomUUID()}`;

/* ---- undo batching -------------------------------------------------------
 * A gizmo drag fires a state change on every animation frame, and a slider
 * fires one per pixel. Recorded individually they bury the history under
 * hundreds of near-identical entries, so undo replays the drag frame by frame.
 *
 * A batch records the FIRST change of a burst — that is what captures the
 * pre-drag state to return to — then stops recording until the burst ends.
 * One drag, one undo step.
 */
let armed = false;

/** Call when a continuous interaction starts (drag, slider sweep, typing). */
export function beginHistoryBatch() {
  armed = true;
}

/** Call when it ends. Safe to call unpaired. */
export function endHistoryBatch() {
  armed = false;
  useDoc.temporal.getState().resume();
}

/* ---- history labels ------------------------------------------------------
 * The History panel lists the steps taken, so every state the undo stack
 * holds has to know which action produced it. Nothing downstream can work
 * that out — two node trees do not say whether a box was moved or resized —
 * so each action names its own step and `set` below stamps that name onto
 * the state it writes. The name travels with `nodes` through partialize, so
 * undo and redo carry each state's name back with it.
 */
let pendingLabel: string | null = null;

/** Names the step the next document change will appear as in History. A
 *  caller that wraps another action (paste wrapping duplicate) names it
 *  first, and the inner action's own name then does not replace it. */
export function labelStep(label: string) {
  pendingLabel = label;
}

/** An action naming its own step, yielding to a name a caller already set. */
function ownStep(label: string) {
  if (pendingLabel === null) pendingLabel = label;
}

/** Runs `fn` without recording a history step — for a write that touches the
 *  document but is not an edit of it. */
function withoutHistory(fn: () => void) {
  const tracking = useDoc.temporal.getState().isTracking;
  useDoc.temporal.getState().pause();
  try {
    fn();
  } finally {
    if (tracking) useDoc.temporal.getState().resume();
  }
}

/** A node's name, for a step label. */
const stepTarget = (nodes: SceneNode[], id: string) => findNode(nodes, id)?.name ?? "object";

/** "Delete Box 2" for one, "Delete 3 objects" for several. */
function deleteLabel(nodes: SceneNode[], ids: string[]): string {
  return ids.length === 1 ? `Delete ${stepTarget(nodes, ids[0])}` : `Delete ${ids.length} objects`;
}

/** What an edit op is called in History. */
function editOpLabel(op: EditOp): string {
  switch (op.kind) {
    case "fillet":
      return "Round edge";
    case "chamfer":
      return "Chamfer edge";
    case "shell":
      return "Hollow";
    case "resizeFace":
      return "Resize face";
    case "offsetExtrude":
      return "Rim face";
    default:
      return "Push/pull";
  }
}

/**
 * Every document write in the store below goes through this instead of the
 * `set` zustand hands the creator — deliberately taking that name, so the
 * actions read exactly as they did. zundo wraps `useDoc.setState` the same
 * way it wraps that `set`, so the undo stack records the write either way;
 * what this adds is the step's name.
 *
 * The name has to go on at the moment of the write. zundo snapshots the
 * outgoing state around the write, so a name applied any later would land on
 * the state that followed the action rather than the one it produced.
 */
function set(partial: Partial<DocState> | ((s: DocState) => Partial<DocState>)) {
  const named = pendingLabel;
  pendingLabel = null;
  useDoc.setState((s) => {
    const patch = typeof partial === "function" ? partial(s) : partial;
    if (!patch.nodes || patch.nodes === s.nodes) return patch;
    // While recording is paused the burst's first write is already in the
    // history and the rest are that same step carrying on (a gizmo drag, a
    // slider sweep), so they keep its name rather than each taking one.
    return {
      ...patch,
      historyLabel: named ?? (useDoc.temporal.getState().isTracking ? "Edit" : s.historyLabel),
    };
  });
}

/**
 * Whether a transform patch would change anything at all.
 *
 * Worth checking because a placement makes a round trip: the document moves a
 * node, the kernel rebuilds, the viewport re-applies the transform, and the
 * gizmo reports that same position back as if the user had dragged it. Written
 * blindly, that echo produces a second, identical `nodes` array a moment after
 * the real edit — which undo faithfully records, so one align or drop then took
 * two presses of Ctrl+Z to reverse, the first appearing to do nothing.
 */
function sameTransform(node: SceneNode, patch: { position?: Vec3; rotation?: Vec3; scale?: Vec3 }): boolean {
  // Not exact equality: the echo arrives having been through a Three.js
  // matrix and comes back a float ULP away (20 leaves, 20.000000000000004
  // returns), which an === test reads as a real edit. A nanometre is many
  // orders of magnitude below anything this app can model or display.
  const EPS = 1e-6;
  const same = (a: Vec3, b?: Vec3) =>
    !b || (Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS && Math.abs(a[2] - b[2]) < EPS);
  return (
    same(node.position, patch.position) &&
    same(node.rotation, patch.rotation) &&
    same(node.scale, patch.scale)
  );
}

/**
 * Rewrites a child of `group` into the world frame, so lifting it out of the
 * group leaves it exactly where it was drawn.
 *
 * Rotation composes as matrices and comes back as angles; the child's offset
 * is scaled and rotated by the group before being added to the group's own
 * position; scales multiply per axis.
 *
 * Exact for any combination of move and rotate, which is what a group picks
 * up in ordinary use. A group that has also been SCALED is right to within
 * where its scaling centre sat: the kernel scales a shape about its own
 * bounding-box centre, and the group's centre is not the child's, a
 * difference the document cannot resolve because it holds no bounds.
 */
/**
 * Rewrites a child of `group` into the group's own frame, so lifting it out
 * leaves it exactly where it was drawn.
 *
 * Moving and turning compose as matrices. Scaling cannot: the kernel scales a
 * shape about the centre of its own bounds, so where a child lands depends on
 * both the group's centre and the child's — geometry the document does not
 * hold. Given both (see the kernel's centresOf), the placement is exact:
 *
 *   P' = Gp + R(Cg + s(Cc - Cg)) - R(Cc - Cp)
 *
 * where Cg is the group's centre in its own frame, Cc the child's centre as
 * its own transform alone would place it. Without them, a scaled group is not
 * flattened at all — the caller keeps the frame instead of guessing.
 */
function liftOutOf(
  group: GroupNode,
  child: SceneNode,
  centres?: { group?: Vec3; child?: Vec3 },
): SceneNode {
  const rotation = eulerToMatrix(group.rotation);
  const scaledGroup = group.scale.some((value) => Math.abs(value - 1) > 1e-9);
  const scaled: Vec3 =
    scaledGroup && centres?.group && centres.child
      ? (() => {
          const [cg, cc] = [centres.group!, centres.child!];
          return [0, 1, 2].map(
            (i) => cg[i] + (cc[i] - cg[i]) * group.scale[i] - (cc[i] - child.position[i]),
          ) as Vec3;
        })()
      : scaledGroup
        ? ([
          child.position[0] * group.scale[0],
          child.position[1] * group.scale[1],
          child.position[2] * group.scale[2],
        ] as Vec3)
        // The overwhelmingly common group/ungroup path has unit scale. Its
        // child position is already the exact offset we need; involving
        // bounding centres here only introduces cancellation and lets one
        // unstable boolean bound fling a child across the scene.
        : ([...child.position] as Vec3);
  const offset = applyMatrix(rotation, scaled);
  // Never let a bad number reach the document: one non-finite centre would
  // otherwise turn a position into NaN, and a node with no position never
  // builds again — the whole model disappears rather than one part moving.
  if (!offset.every(Number.isFinite)) return child;

  // The group's scale acts along the GROUP's axes, but a child's scale acts
  // along the child's own (rotated) axes. A side panel turned 90 degrees to
  // stand upright has its thickness along the group's Y, so a group stretched
  // in Y must thicken that panel's local Z — multiplying component by
  // component put the stretch on the wrong axis and the sides came out bigger.
  // Rc^T S Rc is diagonal for any axis-aligned child (exact); for other angles
  // its diagonal is the closest a plain per-axis scale can get.
  const rc = eulerToMatrix(child.rotation);
  const carried = [0, 1, 2].map((i) =>
    [0, 1, 2].reduce((sum, k) => sum + rc[k * 3 + i] * rc[k * 3 + i] * group.scale[k], 0),
  );

  return {
    ...child,
    position: [
      group.position[0] + offset[0],
      group.position[1] + offset[1],
      group.position[2] + offset[2],
    ],
    rotation: tidy(matrixToEuler(multiplyMatrix(rotation, rc))),
    scale: [
      child.scale[0] * carried[0],
      child.scale[1] * carried[1],
      child.scale[2] * carried[2],
    ],
  };
}

/**
 * Rewrites a node into the world frame by folding in every group it sits
 * inside, innermost first.
 *
 * Taking a node OUT of a group has the same problem as ungrouping one: its
 * stored transform is relative to the group, so re-parenting it anywhere else
 * without composing the group's own transform makes it jump. Grouping a
 * selection that reaches inside an existing group does exactly that, which is
 * how a group could rearrange the model the moment it was made.
 */
function liftToWorld(
  roots: SceneNode[],
  node: SceneNode,
  centres?: Record<string, Vec3>,
): SceneNode {
  const chain: GroupNode[] = [];
  const find = (list: SceneNode[], ancestors: GroupNode[]): boolean => {
    for (const n of list) {
      if (n.id === node.id) {
        chain.push(...ancestors);
        return true;
      }
      if (isGroup(n) && find(n.children, [...ancestors, n])) return true;
    }
    return false;
  };
  find(roots, []);
  if (!chain.length) return node;

  // Flattening is exact for moving and turning, and only for those. A group
  // that has been SCALED scales about the centre of its own bounds, and the
  // child's share of that depends on where the child's own geometry sits
  // inside itself — which the document does not know, so the child lands off
  // by (scale - 1) x its own centre offset. That is 8mm for a 20mm box in a
  // group scaled 1.8, and it is why grouping sometimes nudged parts.
  //
  // So a scaled frame is not flattened, it is kept: the child is wrapped in a
  // group carrying that same transform, which reproduces where it stood by
  // construction rather than by arithmetic.
  const flattenable = (g: GroupNode, child: SceneNode) =>
    (g.scale[0] === 1 && g.scale[1] === 1 && g.scale[2] === 1) ||
    (!!centres?.[g.id] && !!centres?.[child.id]);

  // Innermost group first: each step lifts the node one frame outwards. A
  // scaled group whose centres are unknown keeps its frame as a wrapper
  // rather than being flattened with arithmetic that cannot be right.
  return chain.reduceRight<SceneNode>(
    (carried, group) =>
      flattenable(group, carried)
        ? liftOutOf(group, carried, { group: centres?.[group.id], child: centres?.[carried.id] })
        : { ...group, id: nextId(), children: [carried], collapsed: true },
    node,
  );
}

/** Runs after every mutation that can be part of a burst. */
function afterBatchedMutation() {
  if (!armed) return;
  armed = false;
  useDoc.temporal.getState().pause();
}

/**
 * Applies a parameter edit, honouring the couplings a primitive needs.
 * Only the triangle has any: in Angles mode its three corners must sum to 180.
 */
const METRIC_PRESETS: Record<number, { pitch: number; headSize: number; headHeight: number; socketSize: number; socketDepth: number; nutWidth: number; nutHeight: number }> = {
  3: { pitch: 0.5, headSize: 5.5, headHeight: 2.0, socketSize: 2.5, socketDepth: 1.3, nutWidth: 5.5, nutHeight: 2.4 },
  4: { pitch: 0.7, headSize: 7.0, headHeight: 2.8, socketSize: 3, socketDepth: 2, nutWidth: 7.0, nutHeight: 3.2 },
  5: { pitch: 0.8, headSize: 8.0, headHeight: 3.5, socketSize: 4, socketDepth: 2.5, nutWidth: 8.0, nutHeight: 4.7 },
  6: { pitch: 1.0, headSize: 10.0, headHeight: 4.0, socketSize: 5, socketDepth: 3, nutWidth: 10.0, nutHeight: 5.2 },
  8: { pitch: 1.25, headSize: 13.0, headHeight: 5.5, socketSize: 6, socketDepth: 4, nutWidth: 13.0, nutHeight: 6.8 },
  10: { pitch: 1.5, headSize: 16.0, headHeight: 6.5, socketSize: 8, socketDepth: 5, nutWidth: 16.0, nutHeight: 8.4 },
  12: { pitch: 1.75, headSize: 18.0, headHeight: 7.5, socketSize: 10, socketDepth: 6, nutWidth: 18.0, nutHeight: 10.8 },
  16: { pitch: 2.0, headSize: 24.0, headHeight: 10.0, socketSize: 14, socketDepth: 8, nutWidth: 24.0, nutHeight: 14.8 },
  20: { pitch: 2.5, headSize: 30.0, headHeight: 12.5, socketSize: 17, socketDepth: 10, nutWidth: 30.0, nutHeight: 18.0 },
};

const BEARING_PRESETS: Record<number, { outerRadius: number; innerRadius: number; height: number; shieldRecess: number }> = {
  608: { outerRadius: 11, innerRadius: 4, height: 7, shieldRecess: 0.6 },
  688: { outerRadius: 8, innerRadius: 4, height: 5, shieldRecess: 0.4 },
  624: { outerRadius: 6.5, innerRadius: 2, height: 5, shieldRecess: 0.4 },
  625: { outerRadius: 8, innerRadius: 2.5, height: 5, shieldRecess: 0.5 },
  6000: { outerRadius: 13, innerRadius: 5, height: 8, shieldRecess: 0.7 },
};

export const SCREW_HOLE_PRESETS: Record<number, {
  holeDia: number;
  csHeadDia: number;
  cbHeadDia: number;
  cbHeadDepth: number;
  headAngle: number;
}> = {
  2: { holeDia: 2.4, csHeadDia: 4.4, cbHeadDia: 4.2, cbHeadDepth: 2.2, headAngle: 90 },
  2.5: { holeDia: 2.9, csHeadDia: 5.5, cbHeadDia: 5.0, cbHeadDepth: 2.7, headAngle: 90 },
  3: { holeDia: 3.4, csHeadDia: 6.5, cbHeadDia: 6.0, cbHeadDepth: 3.4, headAngle: 90 },
  4: { holeDia: 4.5, csHeadDia: 8.5, cbHeadDia: 7.5, cbHeadDepth: 4.4, headAngle: 90 },
  5: { holeDia: 5.5, csHeadDia: 10.5, cbHeadDia: 9.0, cbHeadDepth: 5.4, headAngle: 90 },
  6: { holeDia: 6.6, csHeadDia: 12.5, cbHeadDia: 11.0, cbHeadDepth: 6.5, headAngle: 90 },
  8: { holeDia: 9.0, csHeadDia: 16.5, cbHeadDia: 14.5, cbHeadDepth: 8.6, headAngle: 90 },
  10: { holeDia: 11.0, csHeadDia: 20.5, cbHeadDia: 17.5, cbHeadDepth: 10.6, headAngle: 90 },
};

export const DOMINO_PRESETS: Record<number, { thickness: number; width: number; length: number; depth: number; label: string }> = {
  // DF 500
  1: { thickness: 4, width: 17, length: 20, depth: 10, label: "DF 500: D 4 × 20 mm" },
  2: { thickness: 5, width: 19, length: 30, depth: 15, label: "DF 500: D 5 × 30 mm" },
  3: { thickness: 6, width: 20, length: 40, depth: 20, label: "DF 500: D 6 × 40 mm" },
  4: { thickness: 8, width: 22, length: 40, depth: 20, label: "DF 500: D 8 × 40 mm" },
  5: { thickness: 8, width: 22, length: 50, depth: 25, label: "DF 500: D 8 × 50 mm" },
  6: { thickness: 10, width: 24, length: 50, depth: 25, label: "DF 500: D 10 × 50 mm" },
  // DF 700 / XL
  7: { thickness: 8, width: 22, length: 80, depth: 40, label: "DF 700: D 8 × 80 mm" },
  8: { thickness: 8, width: 22, length: 100, depth: 50, label: "DF 700: D 8 × 100 mm" },
  9: { thickness: 10, width: 24, length: 80, depth: 40, label: "DF 700: D 10 × 80 mm" },
  10: { thickness: 10, width: 24, length: 100, depth: 50, label: "DF 700: D 10 × 100 mm" },
  11: { thickness: 12, width: 26, length: 100, depth: 50, label: "DF 700: D 12 × 100 mm" },
  12: { thickness: 12, width: 26, length: 140, depth: 70, label: "DF 700: D 12 × 140 mm" },
  13: { thickness: 14, width: 28, length: 100, depth: 50, label: "DF 700: D 14 × 100 mm" },
  14: { thickness: 14, width: 28, length: 140, depth: 70, label: "DF 700: D 14 × 140 mm" },
};

/** Remembers customized parameters (e.g. corner radius, dimensions) across placements in a session. */
export const stickyParams: Partial<Record<PrimitiveKind, Record<string, number>>> = {};

export function getEffectiveDefaults(kind: PrimitiveKind): Record<string, number> {
  const defaults = { ...PRIMITIVES[kind].defaults };
  const sticky = stickyParams[kind] ?? {};
  const merged = { ...defaults, ...sticky };
  if (kind === "hinge") {
    if (!merged.clearance || merged.clearance < 0.05) {
      merged.clearance = 0.30;
    }
  }
  return merged;
}

// Compensate for the primitive being centered on its new overall bounds.
function anchoredParams(o: ObjectNode, params: Record<string, number>): ObjectNode {
  if (o.kind !== "skadisBin") return { ...o, params };
  const shift = (pocketOffset(params) - pocketOffset(o.params)) * o.scale[0];
  const delta = applyMatrix(eulerToMatrix(o.rotation), [shift, 0, 0]);
  return { ...o, params, position: o.position.map((v, i) => v + delta[i]) as Vec3 };
}

function nextParams(o: ObjectNode, key: string, value: number): Record<string, number> {
  if (o.kind === "skadisBin" && key === "q200Size") {
    return { ...o.params, width: 186 + 2 * o.params.wall,
      depth: 76 + o.params.wall + o.params.back, height: 145, rows: 2, hooks: 3,
      dividerLayout: 0, containerShape: 0, spread: 0, spacing: 40, hookStyle: 1, notch: 0, accessStyle: 0 };
  }
  if (o.kind === "threadedRod" && key === "preset") {
    const p = METRIC_PRESETS[value];
    if (p) {
      return {
        ...o.params,
        preset: value,
        diameter: value,
        pitch: p.pitch,
        headSize: p.headSize,
        headHeight: p.headHeight,
        socketSize: p.socketSize,
        socketDepth: p.socketDepth,
      };
    }
    return { ...o.params, preset: value };
  }

  if (o.kind === "threadedNut" && key === "preset") {
    const p = METRIC_PRESETS[value];
    if (p) {
      return {
        ...o.params,
        preset: value,
        diameter: value,
        pitch: p.pitch,
        outerWidth: p.nutWidth,
        height: p.nutHeight,
      };
    }
    return { ...o.params, preset: value };
  }

  if (o.kind === "bearing" && key === "preset") {
    const p = BEARING_PRESETS[value];
    if (p) {
      return {
        ...o.params,
        preset: value,
        outerRadius: p.outerRadius,
        innerRadius: p.innerRadius,
        height: p.height,
        shieldRecess: p.shieldRecess,
      };
    }
    return { ...o.params, preset: value };
  }

  if (o.kind === "screwHole" && key === "preset") {
    const p = SCREW_HOLE_PRESETS[value];
    if (p) {
      const isCB = (o.params.headStyle ?? 0) === 1;
      return {
        ...o.params,
        preset: value,
        holeDia: p.holeDia,
        headDia: isCB ? p.cbHeadDia : p.csHeadDia,
        headAngle: p.headAngle,
        headDepth: p.cbHeadDepth,
      };
    }
    return { ...o.params, preset: value };
  }

  if (o.kind === "screwHole" && key === "headStyle") {
    const presetVal = o.params.preset ?? 0;
    const p = SCREW_HOLE_PRESETS[presetVal];
    if (p) {
      const isCB = value === 1;
      return {
        ...o.params,
        headStyle: value,
        headDia: isCB ? p.cbHeadDia : p.csHeadDia,
        headDepth: p.cbHeadDepth,
      };
    }
    return { ...o.params, headStyle: value };
  }

  if (o.kind === "screwHole" && (key === "holeDia" || key === "headDia" || key === "headDepth" || key === "headAngle")) {
    return { ...o.params, [key]: value, preset: 0 };
  }

  if (o.kind === "screwHole" && (key === "pocketDepth" || key === "recess")) {
    return { ...o.params, pocketDepth: value, recess: value };
  }

  if (o.kind === "domino" && key === "preset") {
    const p = DOMINO_PRESETS[value];
    if (p) {
      return {
        ...o.params,
        preset: value,
        thickness: p.thickness,
        width: p.width,
        length: p.length,
        depth: p.depth,
      };
    }
    return { ...o.params, preset: value };
  }

  if (o.kind === "domino" && (key === "thickness" || key === "width" || key === "length" || key === "depth")) {
    return { ...o.params, [key]: value, preset: 0 };
  }

  if (o.kind !== "triangle") return { ...o.params, [key]: value };

  // Corner radii, tessellation, visibility and thickness do not redefine the
  // triangle's 2D construction. Re-solving the sides for every slider tick
  // rounded the stored dimensions repeatedly, which made Right and Apex
  // radius edits visibly walk the object across the workplane.
  const constructionKeys = new Set([
    "mode", "base", "sideLeft", "sideRight", "angleLeft", "angleRight", "angleApex",
  ]);
  if (!constructionKeys.has(key)) return { ...o.params, [key]: value };

  // Entering a new mode: sync all derived sides and angles first so switching
  // modes preserves the current triangle shape.
  if (key === "mode") {
    try {
      const solved = solveTriangle(o.params);
      const synced = {
        ...o.params,
        base: Math.round(solved.sides.base * 100) / 100,
        sideLeft: Math.round(solved.sides.left * 100) / 100,
        sideRight: Math.round(solved.sides.right * 100) / 100,
        angleLeft: Math.round(solved.angles.left * 100) / 100,
        angleRight: Math.round(solved.angles.right * 100) / 100,
        angleApex: Math.round(solved.angles.apex * 100) / 100,
        mode: value,
      };
      return value === TRI_BY_ANGLES ? normaliseTriangleAngles(synced) : synced;
    } catch {
      const params = { ...o.params, mode: value };
      return value === TRI_BY_ANGLES ? normaliseTriangleAngles(params) : params;
    }
  }

  let updated: Record<string, number>;
  if (o.params.mode === TRI_BY_ANGLES && isTriangleAngleKey(key)) {
    updated = applyTriangleAngle(o.params, key, value);
  } else {
    updated = { ...o.params, [key]: value };
  }

  try {
    const solved = solveTriangle(updated);
    return {
      ...updated,
      sideLeft: Math.round(solved.sides.left * 100) / 100,
      sideRight: Math.round(solved.sides.right * 100) / 100,
      angleLeft: Math.round(solved.angles.left * 100) / 100,
      angleRight: Math.round(solved.angles.right * 100) / 100,
      angleApex: Math.round(solved.angles.apex * 100) / 100,
    };
  } catch {
    return updated;
  }
}

/** Clones a node subtree with a fresh id at every level — a duplicated
 *  group's children get new ids too, not just the group itself, so the copy
 *  is fully independent of the original. Only the subtree's own root is
 *  offset; children keep their position relative to their parent group. */
function cloneSubtree(n: SceneNode, offset: Vec3): SceneNode {
  const position: Vec3 = [
    n.position[0] + offset[0],
    n.position[1] + offset[1],
    n.position[2] + offset[2],
  ];
  const clone = { ...n, id: nextId(), position };
  return isGroup(clone) ? { ...clone, children: clone.children.map((c) => cloneSubtree(c, [0, 0, 0])) } : clone;
}

/** A design's contents as one assembly group named after it, ready to add to
 *  another design. Fresh ids, because the originals could collide with objects
 *  already there (the same file imported twice, a copy of this very design). */
function groupFromProject(proj: ProjectData): GroupNode {
  return {
    id: nextId(), name: proj.name, type: "group", op: "assembly",
    children: proj.nodes.map((n) => cloneSubtree(n, [0, 0, 0])),
    position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], isHole: false,
  };
}

interface DocState {
  currentProjectId: string;
  projectName: string;
  projects: ProjectMeta[];
  /** Home page folders. */
  folders: FolderMeta[];
  nodes: SceneNode[];
  /** Multi-select, in click order. */
  selectedIds: string[];
  /** When true the viewport shows the fully booleaned result. */
  showResult: boolean;
  /** Timestamp of the last successful autosave. */
  savedAt: number | null;
  /** Set when localStorage refuses writes (quota, or private browsing). */
  storageBlocked: boolean;
  /** What the action that produced the current document state was called —
   *  the step the History panel highlights. Stamped by `set`, never by an
   *  action's own returned patch. */
  historyLabel: string;

  newProject: (name?: string) => string;
  openProject: (id: string) => boolean;
  renameProject: (name: string) => void;
  duplicateProject: (id: string) => string | null;
  deleteProject: (id: string, via?: { folderId: string; at: number }) => boolean;
  /** Renames any design, not just the open one. */
  renameProjectById: (id: string, name: string) => void;
  refreshFolders: () => void;
  createFolder: (name: string, parentId: string | null) => string;
  renameFolder: (id: string, name: string) => void;
  /** Deletes the folder only; its designs and folders move up one level. */
  /** withDesigns false removes only the folder; its designs and subfolders move up one level. */
  deleteFolder: (id: string, withDesigns?: boolean) => void;
  /** Puts a folder inside another (null = top level). False if that is not allowed. */
  moveFolder: (id: string, parentId: string | null) => boolean;
  moveProjectToFolder: (projectId: string, folderId: string | null) => void;
  /** Chooses where the open design is kept. A new design starts as a draft, which
   *  autosaves in this browser but has not been given a home. */
  saveCurrentTo: (location: ProjectLocation) => void;
  moveProjectsToLocation: (ids: string[], location: ProjectLocation) => void;
  /** Stars every design given, or removes the star when they all have one already. */
  toggleStar: (ids: string[]) => void;
  /** Records how many imported files a design is missing, so its card on the Home page can say so. */
  setMissingFiles: (id: string, count: number) => void;
  /** Adds and removes tags on several designs at once. False if a design could not hold them all. */
  editTags: (ids: string[], add: string[], remove: string[]) => boolean;
  exportCurrentProject: () => Promise<void>;
  importProjectFile: (file: File) => Promise<boolean>;
  /** Adds the contents of a .shapeforge file to the design that is open, as one
   *  group named after the file. Returns how many objects arrived, or null when
   *  the file could not be read. */
  mergeProjectFile: (file: File) => Promise<number | null>;
  /** Same, for another design stored in this app. Null when it is the open one or its
   *  contents are not on this computer. */
  mergeDesign: (id: string) => number | null;
  importProjectData: (data: ProjectData) => string;
  refreshProjectsList: () => void;

  addPrimitive: (kind: PrimitiveKind, position?: Vec3, rotation?: Vec3, paramsOverride?: Record<string, number>) => void;
  /** Adds a node for a file already written to blobStore — the caller reads
   *  and stores the bytes first (both are async), so this stays a plain
   *  synchronous mutation like every other store action. */
  addImport: (
    blobId: string,
    fileName: string,
    byteSize: number,
    svg?: { thickness: number; width: number; height: number },
    /** Where to put it. Omitted, imports fan out along X so several dropped at
     *  once do not stack. A 3MF passes the origin: its parts already carry
     *  their place in the model own coordinates, and fanning them out would
     *  take the assembly apart. */
    position?: Vec3,
  ) => void;
  /** Extrusion depth of an imported vector artwork, in mm. */
  setSvgThickness: (id: string, thickness: number) => void;
  /** Replace the underlying mesh blob for an imported STL (e.g. after simplification). */
  replaceImportBlob: (id: string, blobId: string, byteSize: number) => void;
  removeSelected: () => void;
  /** Deletes these nodes wherever they are (see removeNodesDeep). Goes through undo like any edit. */
  removeNodesDeep: (ids: string[]) => void;
  select: (id: string | null, additive?: boolean) => void;
  selectMany: (ids: string[], additive?: boolean) => void;
  setParam: (id: string, key: string, value: number) => void;
  resetParams: (id: string) => void;
  setText: (id: string, text: string) => void;
  /** Adds an extruded sketch whose local XY plane is the picked sketch plane. */
  addSketch: (sketch: SketchData, params: Record<string, number>, position: Vec3, rotation: Vec3) => void;
  /** Replaces a sketch's outlines, extrude height and curve quality. */
  setSketch: (id: string, sketch: SketchData, params: Record<string, number>, transform?: { position: Vec3; rotation: Vec3 }) => void;
  setFontName: (id: string, fontName: string) => void;
  setTransform: (id: string, patch: { position?: Vec3; rotation?: Vec3; scale?: Vec3 }) => void;
  setPositions: (updates: { id: string; position: Vec3 }[]) => void;
  /** Clones whole subtrees (fresh ids throughout, so a cloned group's
   *  children are independent of the originals) offset by `offset`, appends
   *  them, and selects the new copies. Returns the new top-level ids, in the
   *  same order as `source`. */
  duplicateNodes: (source: SceneNode[], offset: Vec3) => string[];
  createPathPattern: (sourceId: string, placements: { position: Vec3; rotation: Vec3 }[]) => void;
  /** Exact in-place duplicate (no offset) of one object node, with `params`
   *  merged into the copy's own params before it is ever built — atomic, so
   *  there is no window where the clone briefly exists with the source's
   *  original values. Built for the Connector's "Copy as Socket/Plug"
   *  button: position/rotation/scale carry over untouched (the whole point
   *  — the copy has to sit exactly where the original does), only `fit`
   *  differs. Returns the new id, or null if `id` is not an object node. */
  duplicateWithParams: (id: string, params: Record<string, number>, overrides?: Partial<ObjectNode>) => string | null;
  /** Push/pull: turns an ordinary object or group into an EditNode the first
   *  time it is called for that id (freezing its current definition as
   *  `base`), or appends another op if it already is one.
   *
   *  `positionDelta` (world mm) is the correction that keeps the untouched
   *  side of a SCALED part still: place() scales a node about its solid's
   *  bounding-box centre, so an edit that moves that centre would otherwise
   *  slide the whole object — see pivotDrift() in viewport/scene.ts. Zero,
   *  and omitted, for unscaled parts. */
  pushPullFace: (id: string, op: PushPullOp, positionDelta?: Vec3) => void;
  /** Replaces an edit node's ops wholesale — used to permanently drop an op
   *  that can never succeed again (see the kernel's pruneDeadOps/
   *  survivingOps), not to add one (pushPullFace does that). A no-op for
   *  any node that isn't an edit. */
  /** Replaces an edited shape's op list. `label` names the undo step; it
   *  defaults to the broken-edit cleanup's wording. */
  setOps: (id: string, ops: EditOp[], label?: string) => void;
  /** Appends one edit op to a node, turning an ordinary object or group into
   *  an EditNode the first time. Takes any EditOp — a fillet, a chamfer, or a
   *  hollow — since the node does not care which; only the kernel's replay
   *  does. */
  finishEdit: (id: string, op: EditOp) => void;
  setHole: (id: string, isHole: boolean) => void;
  setColor: (id: string, color: string) => void;
  setTransparent: (id: string, transparent: boolean) => void;
  setHideLines: (id: string, hideLines: boolean) => void;
  /** Faceted low-poly styling; undefined clears it back to full detail. */
  setLowPoly: (id: string, lowPoly: LowPoly | undefined) => void;
  /** Sets, changes or (undefined) removes a part's swing-open pose. */
  setHinge: (id: string, hinge: Hinge | undefined) => void;
  setGroupOp: (id: string, op: BooleanOp) => void;
  /** Millimetres the cut-away shapes of a group's boolean are grown by. */
  setGroupClearance: (id: string, clearance: number) => void;
  toggleCollapsed: (id: string) => void;
  /** Flips a node's `hidden` flag — the eye icon in the Objects panel. Works
   *  on any node type at any depth; see NodeBase.hidden for what hiding
   *  means at each depth. */
  toggleHidden: (id: string) => void;
  /** Flips a node's `locked` flag — the padlock in the Objects panel. */
  toggleLocked: (id: string) => void;
  rename: (id: string, name: string) => void;
  /** `centres` maps a group id to its world bounding-box centre — see
   *  ungroup(). Needed when a selection reaches inside a SCALED group, since
   *  the kernel scales about that point and the document holds no bounds. */
  group: (centres?: Record<string, Vec3>) => void;
  /** Solid CSG Boolean combine: merges volumes into a unified solid ("union", "subtract", "intersect"). */
  combine: (op?: "union" | "subtract" | "intersect", centres?: Record<string, Vec3>) => void;
  /** `centres` maps a group id to its world bounding-box centre, which only
   *  the viewport knows. Needed to undo a group's scaling, which the kernel
   *  applies about that point; without it a scaled group's children land
   *  wrong. Groups that were never scaled do not need it. */
  ungroup: (centres?: Record<string, Vec3>) => void;
  setShowResult: (v: boolean) => void;
  /** Clears the canvas of the active project. */
  /** Shape Builder: replaces `sourceIds` with a node holding them frozen and
   *  the chosen cell masks. Sources keep their relative placement.
   *  `owners` has one entry per separate solid the kept regions come to, each
   *  the index (into `sourceIds`) of the shape most of it is made of: several
   *  entries make several nodes, and every node takes its owner's colour. */
  shapeBuild: (
    sourceIds: string[],
    keep: number[],
    centres?: Record<string, Vec3>,
    owners?: number[],
    /** Millimetres the removed regions grow by, so kept parts pull back from them. */
    clearance?: number,
  ) => void;
  /** Puts the document back as it was — used to undo a grouping that turned
   *  out to change the model rather than just its arrangement. */
  restoreNodes: (nodes: SceneNode[], selectedIds: string[]) => void;
  /** Replaces a sliced node with the resulting split parts in an undoable history batch. */
  replaceNodeWithSplitParts: (targetId: string, partNodes: ImportNode[]) => void;
  clearAll: () => void;
}

export const useDoc = create<DocState>()(
  temporal(
    // `set` here is the module-level one above, which names the history step;
    // the one zustand passes in is deliberately left unused.
    (_set, get) => ({
      currentProjectId: activeProject.id,
      projectName: activeProject.name,
      projects: initialProjects,
      folders: listFolders(),
      nodes: restored,
      selectedIds: [],
      showResult: false,
      // A restored document is already on disk, so it counts as saved.
      savedAt: restored.length ? Date.now() : null,
      storageBlocked: false,
      // Photoshop's first history entry is the document as it was opened.
      historyLabel: restored.length ? "Open" : "New design",

      newProject: (name) => {
        flushSave();
        dropEmptyDraft(get().currentProjectId);
        const newId = `p-${Date.now()}`;
        const newProjName = name?.trim() || "Untitled Project";
        const newProj: ProjectData = {
          version: 1,
          id: newId,
          name: newProjName,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          nodes: [],
        };
        saveProject(newProj);
        setProjectLocation(newId, "draft");
        setActiveProjectId(newId);
        const updatedProjects = listProjects();

        useDoc.temporal.getState().clear();
        // Nothing to read back under an id that has never existed, but the
        // switch still has to stop a write meant for the design being left.
        switchHistory(newId, "none");
        ownStep("New design");
        // Putting a different design on screen is not an edit of either one.
        // Recorded it would be: the state it captures on the way out is the
        // design being LEFT, which then sits in this one's history as a step
        // above "New design" that undoes into the old document.
        withoutHistory(() =>
          set({
            currentProjectId: newId,
            projectName: newProjName,
            projects: updatedProjects,
            nodes: [],
            selectedIds: [],
            savedAt: Date.now(),
          }),
        );
        return newId;
      },

      openProject: (id) => {
        flushSave();
        const proj = loadProject(id);
        if (!proj) return false;
        if (id !== get().currentProjectId) dropEmptyDraft(get().currentProjectId);
        setActiveProjectId(proj.id);
        const updatedProjects = listProjects();

        useDoc.temporal.getState().clear();
        switchHistory(proj.id, "restore");
        ownStep("Open");
        // Not an edit of either design — see newProject. Here it did a second
        // kind of damage: the step it recorded left the stack non-empty, and
        // a stack with anything on it is what tells the restore above that
        // the person has started working and its window is no longer wanted.
        // So a design's own history was being discarded by the act of opening
        // it, whenever the read came back after this line — which, the read
        // being asynchronous and this being the rest of a synchronous
        // function, was every time.
        withoutHistory(() =>
          set({
            currentProjectId: proj.id,
            projectName: proj.name,
            projects: updatedProjects,
            nodes: proj.nodes,
            selectedIds: [],
            savedAt: Date.now(),
          }),
        );
        return true;
      },

      renameProject: (name) => {
        const trimmed = name.trim() || "Untitled Project";
        const s = get();
        const proj = loadProject(s.currentProjectId) ?? {
          version: 1,
          id: s.currentProjectId,
          name: trimmed,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          nodes: s.nodes,
        };
        proj.name = trimmed;
        proj.updatedAt = Date.now();
        proj.nodes = s.nodes;
        saveProject(proj);
        set({ projectName: trimmed, projects: listProjects() });
        driveHooks.onProjectChanged?.(s.currentProjectId);
      },

      duplicateProject: (id) => {
        flushSave();
        const source = loadProject(id);
        if (!source) return null;
        const newId = `p-${Date.now()}`;
        const newName = `${source.name} (Copy)`;
        const newProj: ProjectData = {
          ...source,
          id: newId,
          name: newName,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        saveProject(newProj);
        const sourceMeta = get().projects.find((p) => p.id === id);
        if (sourceMeta?.location) setProjectLocation(newId, sourceMeta.location);
        if (sourceMeta?.folderId) setProjectFolder(newId, sourceMeta.folderId);
        if (sourceMeta?.tags?.length) updateProjectMeta(newId, (m) => { m.tags = [...sourceMeta.tags!]; });
        set({ projects: listProjects() });
        driveHooks.onProjectChanged?.(newId);
        return newId;
      },

      deleteProject: (id, via) => {
        flushSave();
        const s = get();
        const deletedMeta = s.projects.find((p) => p.id === id);
        moveToBin(id, via);
        deleteProjectStorage(id);
        void deleteHistory(id);
        if (deletedMeta) driveHooks.onProjectDeleted?.(deletedMeta);
        const remaining = listProjects();
        if (s.currentProjectId === id) {
          if (remaining.length > 0) {
            s.openProject(remaining[0].id);
          } else {
            s.newProject("Untitled Project");
          }
        } else {
          set({ projects: remaining });
        }
        return true;
      },

      renameProjectById: (id, name) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        if (id === get().currentProjectId) {
          get().renameProject(trimmed);
          return;
        }
        flushSave();
        const proj = loadProject(id);
        if (!proj) return;
        proj.name = trimmed;
        saveProject(proj);
        set({ projects: listProjects() });
        driveHooks.onProjectChanged?.(id);
      },

      refreshFolders: () => set({ folders: listFolders() }),

      createFolder: (name, parentId) => {
        const folder = createFolderEntry(name, parentId);
        set({ folders: listFolders() });
        return folder.id;
      },

      renameFolder: (id, name) => {
        renameFolderEntry(id, name);
        set({ folders: listFolders() });
        driveHooks.onFolderRenamed?.(id);
      },

      moveFolder: (id, parentId) => {
        if (!moveFolderEntry(id, parentId)) return false;
        set({ folders: listFolders() });
        driveHooks.onFolderMoved?.(id);
        return true;
      },

      deleteFolder: (id, withDesigns = true) => {
        flushSave();
        const before = get();
        const folder = before.folders.find((f) => f.id === id);
        if (!folder) return;
        if (!withDesigns) {
          const designIds = before.projects.filter((p) => p.folderId === id).map((p) => p.id);
          const subfolderIds = before.folders.filter((f) => f.parentId === id).map((f) => f.id);
          deleteFolderEntry(id);
          set({ folders: listFolders(), projects: listProjects() });
          driveHooks.onFolderDeleted?.({ folder, designIds, subfolderIds });
          return;
        }
        // The folder and everything inside it go to the Bin together, and come back together.
        const at = Date.now();
        const tree = collectFolderTree(id);
        const designIds = before.projects.filter((p) => p.folderId && tree.includes(p.folderId)).map((p) => p.id);
        for (const designId of designIds) get().deleteProject(designId, { folderId: id, at });
        if (!binFolderTree(id, at)) deleteFolderEntry(id);
        set({ folders: listFolders(), projects: listProjects() });
        driveHooks.onFolderDeleted?.({ folder, designIds: [], subfolderIds: [] });
      },

      moveProjectToFolder: (projectId, folderId) => {
        flushSave();
        setProjectFolder(projectId, folderId);
        set({ projects: listProjects() });
        driveHooks.onProjectChanged?.(projectId);
      },

      setMissingFiles: (id, count) => {
        if ((listProjects().find((p) => p.id === id)?.missingFiles ?? 0) === count) return;
        updateProjectMeta(id, (m) => {
          if (count > 0) m.missingFiles = count;
          else delete m.missingFiles;
        });
        set({ projects: listProjects() });
      },

      toggleStar: (ids) => {
        const metas = listProjects().filter((p) => ids.includes(p.id));
        const star = !metas.every((p) => p.starred);
        for (const p of metas) {
          updateProjectMeta(p.id, (m) => {
            if (star) m.starred = true;
            else delete m.starred;
          });
          driveHooks.onProjectChanged?.(p.id);
        }
        set({ projects: listProjects() });
      },

      editTags: (ids, add, remove) => {
        let allFit = true;
        for (const p of listProjects().filter((x) => ids.includes(x.id))) {
          const kept = (p.tags ?? []).filter((t) => !remove.some((r) => sameTag(r, t)));
          const next = uniqueTags([...kept, ...add]);
          if (!tagsFitDrive(next)) {
            allFit = false;
            continue;
          }
          updateProjectMeta(p.id, (m) => {
            if (next.length) m.tags = next;
            else delete m.tags;
          });
          driveHooks.onProjectChanged?.(p.id);
        }
        addToTagRegistry(add);
        set({ projects: listProjects() });
        return allFit;
      },

      moveProjectsToLocation: (ids, location) => {
        flushSave();
        for (const id of ids) {
          if (!setProjectLocation(id, location)) continue;
          driveHooks.onProjectChanged?.(id);
        }
        set({ projects: listProjects() });
      },

      saveCurrentTo: (location) => {
        flushSave();
        const s = get();
        setProjectLocation(s.currentProjectId, location);
        set({ projects: listProjects(), savedAt: Date.now(), storageBlocked: false });
        driveHooks.onProjectChanged?.(s.currentProjectId);
      },

      exportCurrentProject: async () => {
        flushSave();
        const s = get();
        const proj: ProjectData = {
          version: 1,
          id: s.currentProjectId,
          name: s.projectName,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          nodes: s.nodes,
          camera: loadCameraState(),
        };
        await exportProjectFile(proj);
      },

      importProjectFile: async (file) => {
        try {
          const text = await file.text();
          const fallback = file.name.replace(/\.(shapeforge|json)$/i, "");
          const proj = parseProjectFile(text, fallback);
          if (!proj) return false;
          await restoreProjectFileBlobs(text);
          get().importProjectData(proj);
          return true;
        } catch {
          return false;
        }
      },

      mergeProjectFile: async (file) => {
        try {
          const text = await file.text();
          const fallback = file.name.replace(/\.(shapeforge|json)$/i, "");
          const proj = parseProjectFile(text, fallback);
          if (!proj || !proj.nodes.length) return proj ? 0 : null;
          await restoreProjectFileBlobs(text);
          ownStep(`Import ${proj.name}`);
          const group = groupFromProject(proj);
          set((s) => ({ nodes: [...s.nodes, group], selectedIds: [group.id] }));
          afterBatchedMutation();
          return group.children.length;
        } catch {
          return null;
        }
      },

      mergeDesign: (id) => {
        if (id === get().currentProjectId) return null;
        const proj = loadProject(id);
        // A design known only from Drive's listing has no contents on this computer yet.
        if (!proj) return null;
        if (!proj.nodes.length) return 0;
        ownStep(`Import ${proj.name}`);
        const group = groupFromProject(proj);
        set((s) => ({ nodes: [...s.nodes, group], selectedIds: [group.id] }));
        afterBatchedMutation();
        return group.children.length;
      },

      importProjectData: (proj) => {
        flushSave();
        saveProject(proj);
        // A file the person chose to open is a design they meant to keep.
        setProjectLocation(proj.id, "browser");
        setActiveProjectId(proj.id);
        const updatedProjects = listProjects();

        useDoc.temporal.getState().clear();
        // An imported file replaces whatever was under this id, so any window
        // stored against it belongs to a different design and has to go —
        // undo must never walk into someone else's states.
        switchHistory(proj.id, "drop");
        ownStep("Open");
        // Not an edit of either design — see newProject.
        withoutHistory(() =>
          set({
            currentProjectId: proj.id,
            projectName: proj.name,
            projects: updatedProjects,
            nodes: proj.nodes,
            selectedIds: [],
            savedAt: Date.now(),
          }),
        );
        return proj.id;
      },

      refreshProjectsList: () => {
        set({ projects: listProjects() });
      },

      addPrimitive: (kind, position, rotation, paramsOverride) => {
        ownStep(`Add ${PRIMITIVES[kind].label}`);
        set((s) => {
          const def = PRIMITIVES[kind];
          let randomColor: string | undefined;
          try {
            // Random colours are enabled by default; only an explicit "off"
            // preference disables them. This also covers first-run sessions
            // before the preference effect has persisted a value.
            if (localStorage.getItem("cad.randomNewObjectColors") !== "off") {
              randomColor = TINKERCAD_COLORS[Math.floor(Math.random() * TINKERCAD_COLORS.length)]?.hex;
            }
          } catch {
            // Storage can be blocked; creation simply keeps the default blue.
          }
          // Count the whole tree, not just the roots, so a part nested in a
          // group does not leave two "Box 1"s on screen.
          let n = 1;
          for (const node of walk(s.nodes)) {
            if (node.type === "object" && node.kind === kind) n++;
          }
          const node: ObjectNode = {
            type: "object",
            id: nextId(),
            kind,
            name: `${def.label} ${n}`,
            params: { ...getEffectiveDefaults(kind), ...paramsOverride },
            // Offset each new part so they do not stack invisibly.
            position: position ?? [s.nodes.length * 6, 0, 0],
            rotation: rotation ?? [0, 0, 0],
            scale: [1, 1, 1],
            isHole: kind === "screwHole" || (kind === "domino" && (getEffectiveDefaults(kind).type ?? 0) === 0),
            ...(randomColor ? { color: randomColor } : {}),
            ...(kind === "text" ? { text: "TEXT", fontName: "Default" } : {}),
          };
          return { nodes: [...s.nodes, node], selectedIds: [node.id] };
        });
        afterBatchedMutation();
      },

      addImport: (blobId, fileName, byteSize, svg, position) => {
        ownStep(`Import ${fileName.replace(/\.stl$/i, "")}`);
        set((s) => {
          const node: ImportNode = {
            type: "import",
            id: nextId(),
            blobId,
            fileName,
            byteSize,
            svg,
            // Strip a .stl extension for the display name; keep everything
            // else so two imports of similarly-named files stay distinct.
            name: fileName.replace(/\.stl$/i, ""),
            position: position ?? [s.nodes.length * 6, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            isHole: false,
          };
          return { nodes: [...s.nodes, node], selectedIds: [node.id] };
        });
      },

      removeSelected: () => {
        // A locked object survives Delete, like a locked Photoshop layer.
        const locked = lockedIds(get().nodes);
        const doomed = get().selectedIds.filter((id) => !locked.has(id));
        if (doomed.length === 0) return;
        ownStep(deleteLabel(get().nodes, doomed));
        set((s) => ({
          nodes: extractNodes(s.nodes, new Set(doomed)).remaining,
          selectedIds: s.selectedIds.filter((id) => locked.has(id)),
        }));
      },

      removeNodesDeep: (ids) => {
        ownStep(deleteLabel(get().nodes, ids));
        set((s) => {
          const gone = new Set(ids);
          return {
            nodes: removeNodesDeepInTree(s.nodes, gone),
            selectedIds: s.selectedIds.filter((id) => !gone.has(id)),
          };
        });
      },

      select: (id, additive = false) =>
        set((s) => {
          if (id === null) return { selectedIds: [] };
          if (!additive) return { selectedIds: [id] };
          return s.selectedIds.includes(id)
            ? { selectedIds: s.selectedIds.filter((x) => x !== id) }
            : { selectedIds: [...s.selectedIds, id] };
        }),

      /** Marquee (rubber-band) select — replaces the selection with `ids` in
       *  one atomic update, or toggles each of them when additive (shift/ctrl
       *  held): an object caught that was already selected comes out, one
       *  that was not goes in. The same rule shift-click follows for a single
       *  object, so dragging a box over something already selected is a way
       *  to deselect it. Order matters (the LAST id drives the gizmo), so
       *  newly-caught ids are appended after the ones kept. */
      selectMany: (ids, additive = false) =>
        set((s) => {
          if (!additive) return { selectedIds: ids };
          const caught = new Set(ids);
          const kept = s.selectedIds.filter((id) => !caught.has(id));
          const added = ids.filter((id) => !s.selectedIds.includes(id));
          return { selectedIds: [...kept, ...added] };
        }),

      setParam: (id, key, value) => {
        ownStep(`Set ${key}`);
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => {
            if (n.type === "edit" && n.base.type === "object") {
              const next = nextParams(n.base, key, value);
              if (!stickyParams[n.base.kind]) stickyParams[n.base.kind] = {};
              stickyParams[n.base.kind]![key] = next[key] ?? value;
              return { ...n, base: anchoredParams(n.base, next) };
            }
            if (n.type !== "object") return n;
            // Corner radius is a real millimetre value, not something that
            // should be stretched by the resize handles. A long box is often
            // still a 20 mm primitive carrying (say) scale [5, 1, 1]; applying
            // a radius before that scale turns its circular corners into
            // ellipses. Bake the visible box dimensions first, deliberately
            // without its old radius, then round the already-long box.
            if (
              (n.kind === "box" || n.kind === "tray") &&
              n.scale.some((component) => Math.abs(component - 1) > 1e-4)
            ) {
              const baked = bakeScale(n);
              if (baked && baked !== n) {
                return {
                  ...baked,
                  params: nextParams(baked, key, value),
                };
              }
            }
            if (
              n.kind === "triangle" &&
              (Math.abs(n.scale[0] - 1) > 1e-4 ||
                Math.abs(n.scale[1] - 1) > 1e-4 ||
                Math.abs(n.scale[2] - 1) > 1e-4)
            ) {
              try {
                const solved = solveScaledTriangle(n.params, n.scale);
                const bakedParams = {
                  ...n.params,
                  base: solved.sides.base,
                  sideLeft: solved.sides.left,
                  sideRight: solved.sides.right,
                  angleLeft: solved.angles.left,
                  angleRight: solved.angles.right,
                  angleApex: solved.angles.apex,
                  thickness: Math.round(n.params.thickness * n.scale[2] * 100) / 100,
                };
                const updated = nextParams({ ...n, params: bakedParams }, key, value);
                return { ...n, params: updated, scale: [1, 1, 1] as Vec3 };
              } catch {}
            }
            const next = nextParams(n, key, value);
            if (!stickyParams[n.kind]) stickyParams[n.kind] = {};
            stickyParams[n.kind]![key] = next[key] ?? value;
            return anchoredParams(n, next);
          }),
        }));
        afterBatchedMutation();
      },

      resetParams: (id) => {
        ownStep(`Reset ${stepTarget(get().nodes, id)}`);
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => {
            if (n.type === "edit" && n.base.type === "object") {
              delete stickyParams[n.base.kind];
              return { ...n, base: anchoredParams(n.base, { ...PRIMITIVES[n.base.kind].defaults }) };
            }
            if (n.type !== "object") return n;
            delete stickyParams[n.kind];
            return anchoredParams(n, { ...PRIMITIVES[n.kind].defaults });
          }),
        }));
      },

      addSketch: (sketch, sketchParams, position, rotation) => {
        // Created and filled in as one undo step: undoing half of it would
        // leave an empty sketch that cannot build. Naming it here keeps
        // addPrimitive's own "Add Sketch" out of History.
        labelStep("Add sketch");
        beginHistoryBatch();
        try {
          get().addPrimitive("sketch", position, rotation);
          const id = get().selectedIds[0];
          if (!id) return;
          set((s) => ({
            nodes: updateNode(s.nodes, id, (n) =>
              n.type === "object" && n.kind === "sketch" ? { ...n, sketch, params: { ...n.params, ...sketchParams } } : n),
          }));
        } finally {
          endHistoryBatch();
        }
      },

      setSketch: (id, sketch, sketchParams, transform) => {
        ownStep("Edit sketch");
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) =>
            n.type === "object" && n.kind === "sketch" ? { ...n, sketch, params: { ...n.params, ...sketchParams }, ...(transform ?? {}) } : n),
        }));
        afterBatchedMutation();
      },

      setText: (id, text) => {
        ownStep("Set text");
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => (n.type === "object" ? { ...n, text } : n)),
        }));
        afterBatchedMutation();
      },

      setFontName: (id, fontName) => {
        ownStep("Set font");
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => (n.type === "object" ? { ...n, fontName } : n)),
        }));
        afterBatchedMutation();
      },

      setTransform: (id, patch) => {
        // A resize drag sends a position correction along with the scale, so
        // the scale is what names the step.
        ownStep(
          `${patch.scale ? "Resize" : patch.rotation ? "Rotate" : "Move"} ${stepTarget(get().nodes, id)}`,
        );
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => (sameTransform(n, patch) ? n : { ...n, ...patch })),
        }));
        afterBatchedMutation();
      },

      // One alignment click may move several objects, but it is one user
      // action and therefore one immutable state transition / undo step.
      setPositions: (updates) => {
        ownStep(
          updates.length === 1
            ? `Move ${stepTarget(get().nodes, updates[0].id)}`
            : `Move ${updates.length} objects`,
        );
        const byId = new Map(updates.map((update) => [update.id, update.position]));
        const updateRecursive = (nodes: SceneNode[]): SceneNode[] =>
          nodes.map((node) => {
            const position = byId.get(node.id);
            const updated = position ? { ...node, position } : node;
            if (isGroup(updated)) {
              return { ...updated, children: updateRecursive(updated.children) };
            }
            return updated;
          });
        set((s) => ({
          nodes: updateRecursive(s.nodes),
        }));
        afterBatchedMutation();
      },

      duplicateNodes: (source, offset) => {
        ownStep(
          source.length === 1 ? `Duplicate ${source[0].name}` : `Duplicate ${source.length} objects`,
        );
        const clones = source.map((n) => cloneSubtree(n, offset));
        set((s) => ({ nodes: [...s.nodes, ...clones], selectedIds: clones.map((c) => c.id) }));
        afterBatchedMutation();
        return clones.map((c) => c.id);
      },

      createPathPattern: (sourceId, placements) => {
        const source = get().nodes.find(n => n.id === sourceId);
        if (!source || source.type === "group" || !placements.length || placements.length > 300) return;
        if (placements.some(p => [...p.position, ...p.rotation].some(v => !Number.isFinite(v)))) return;
        ownStep("Along path");
        const children = placements.map((p, i) => ({ ...(i === 0 ? source : cloneSubtree(source, [0,0,0])), position: p.position, rotation: p.rotation }));
        const group: GroupNode = { id: nextId(), name: `Along Path (${children.length})`, type: "group", op: "assembly", children,
          position: [0,0,0], rotation: [0,0,0], scale: [1,1,1], isHole: false };
        set(s => ({ nodes: s.nodes.map(n => n.id === sourceId ? group : n), selectedIds: [group.id] }));
        afterBatchedMutation();
      },

      duplicateWithParams: (id, params, overrides) => {
        const state = get();
        const source = findNode(state.nodes, id);
        if (!source || source.type !== "object") return null;
        ownStep(`Duplicate ${source.name}`);
        const clone = cloneSubtree(source, [0, 0, 0]) as ObjectNode;
        clone.params = { ...clone.params, ...params };
        if (overrides) Object.assign(clone, overrides);
        set((s) => ({ nodes: [...s.nodes, clone], selectedIds: [clone.id] }));
        afterBatchedMutation();
        return clone.id;
      },

      pushPullFace: (id, op, positionDelta) => {
        ownStep(`Push/pull ${stepTarget(get().nodes, id)}`);
        const moved = !!positionDelta &&
          positionDelta.every(Number.isFinite) &&
          positionDelta.some((d) => d !== 0);
        const shift = (p: Vec3): Vec3 =>
          moved
            ? [p[0] + positionDelta![0], p[1] + positionDelta![1], p[2] + positionDelta![2]]
            : p;
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => {
            if (n.type === "edit") {
              const rebased = rebaseScaledPushPullEdit(n);
              const source = rebased ?? n;
              const nextOp = rebased && rebased !== n
                ? editAfterScaleBake(op, n.scale)
                : op;
              const color = source.color || source.base.color;
              const transparent = source.transparent ?? source.base.transparent;
              return {
                ...source,
                // pivotDrift is only needed while the display scale remains.
                // A successful rebase has made that scale real and reset it.
                position: rebased && rebased !== n ? source.position : shift(source.position),
                color,
                transparent,
                base: { ...source.base, color, transparent },
                ops: [...source.ops, nextOp],
              };
            }
            // An import has no OCCT face topology to push or pull.
            if (n.type === "import") return n;
            const baked = n.type === "object" ? bakeScale(n) : null;
            const source = baked ?? n;
            const nextOp = baked && baked !== n
              ? editAfterScaleBake(op, n.scale)
              : op;
            const base: ObjectNode | GroupNode | BuildNode = {
              ...source,
              position: [0, 0, 0],
              rotation: [0, 0, 0],
              scale: [1, 1, 1],
            };
            const edit: EditNode = {
              type: "edit",
              id: source.id,
              name: source.name,
              position: baked && baked !== n ? source.position : shift(source.position),
              rotation: source.rotation,
              scale: source.scale,
              isHole: source.isHole,
              color: source.color,
              transparent: source.transparent,
              base,
              ops: [nextOp],
            };
            return edit;
          }),
        }));
        afterBatchedMutation();
      },

      finishEdit: (id, op) => {
        ownStep(editOpLabel(op));
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => {
            if (n.type === "edit") {
              const rebased = rebaseScaledPushPullEdit(n);
              if (!rebased || rebased === n) return { ...n, ops: [...n.ops, op] };
              return {
                ...rebased,
                ops: [...rebased.ops, incomingAfterScaleBake(op, n.scale)],
              };
            }
            // An import has no OCCT face topology to run these tools against
            // (see faceInfoOf in the kernel worker), so it stays excluded. A
            // Build result is already one frozen, resolved solid — exactly
            // like a Group's fused one, already allowed below — so editing
            // it further is just as meaningful.
            if (n.type === "import") return n;
            // Metric face tools have to run against the object's real size.
            // A node's scale is applied AFTER its ops, so a box stretched into
            // a rectangle and then hollowed in the old frame comes out with
            // different wall thicknesses on each axis. Fold a primitive's
            // display scale into its dimensions before its first geometry edit.
            // Existing Push/Pull-only histories take the rebase path above;
            // more exotic histories stay untouched rather than shifting old
            // geometry behind the user's back.
            const baked = n.type === "object" ? bakeScale(n) : null;
            const source = baked ?? n;
            // Baking moves the node's own frame, so an anchor captured against
            // the UNBAKED solid no longer lands on any face and the hollow
            // comes out sealed. The baked solid is the old one scaled about
            // its bounding-box centre and then re-normalised back onto z = 0;
            // work that through and the two shifts cancel exactly, leaving a
            // plain component-wise multiply.
            const placed = baked && baked !== n
              ? incomingAfterScaleBake(op, n.scale)
              : op;
            const base: ObjectNode | GroupNode | BuildNode = {
              ...source,
              position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
            };
            return {
              type: "edit", id: source.id, name: source.name,
              position: source.position, rotation: source.rotation, scale: source.scale,
              isHole: source.isHole, color: source.color, transparent: source.transparent,
              base, ops: [placed],
            } satisfies EditNode;
          }),
        }));
        afterBatchedMutation();
      },

      setOps: (id, ops, label) => {
        ownStep(label ?? (ops.length ? "Drop edit" : "Remove edits"));
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => {
            if (n.type !== "edit") return n;
            if (ops.length > 0) return { ...n, ops };
            // Removing the final broken edit should restore the original
            // parametric primitive rather than leave an empty Edit wrapper
            // whose Inspector can only offer Scale.
            return {
              ...n.base,
              id: n.id,
              name: n.name,
              position: n.position,
              rotation: n.rotation,
              scale: n.scale,
              isHole: n.isHole,
              color: n.color ?? n.base.color,
              transparent: n.transparent ?? n.base.transparent,
            };
          }),
        }));
        afterBatchedMutation();
      },

      setSvgThickness: (id, thickness) => {
        ownStep("Set thickness");
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) =>
            n.type === "import" && n.svg
              ? { ...n, svg: { ...n.svg, thickness: Math.max(0.1, thickness) } }
              : n,
          ),
        }));
        afterBatchedMutation();
      },

      replaceImportBlob: (id, blobId, byteSize) => {
        ownStep("Simplify mesh");
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) =>
            n.type === "import" ? { ...n, blobId, byteSize } : n,
          ),
        }));
        afterBatchedMutation();
      },

      setHole: (id, isHole) => {
        ownStep(isHole ? "Make hole" : "Make solid");
        set((s) => ({ nodes: updateNode(s.nodes, id, (n) => ({ ...n, isHole })) }));
        afterBatchedMutation();
      },

      setColor: (id, color) => {
        ownStep(`Colour ${stepTarget(get().nodes, id)}`);
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => {
            if (n.type === "edit") {
              return { ...n, color, base: { ...n.base, color } };
            }
            return { ...n, color };
          }),
        }));
        afterBatchedMutation();
      },

      setTransparent: (id, transparent) => {
        ownStep(transparent ? "Make transparent" : "Make opaque");
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => {
            if (n.type === "edit") {
              return { ...n, transparent, base: { ...n.base, transparent } };
            }
            return { ...n, transparent };
          }),
        }));
        afterBatchedMutation();
      },

      setHideLines: (id, hideLines) => {
        ownStep(hideLines ? "Hide edges" : "Show edges");
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => ({ ...n, hideLines: hideLines || undefined })),
        }));
        afterBatchedMutation();
      },

      setHinge: (id, hinge) => {
        ownStep(hinge ? "Hinge" : "Remove hinge");
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => ({ ...n, hinge })),
        }));
        afterBatchedMutation();
      },

      setLowPoly: (id, lowPoly) => {
        ownStep(lowPoly ? "Low poly" : "Full detail");
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => ({ ...n, lowPoly })),
        }));
        afterBatchedMutation();
      },

      setGroupOp: (id, op) => {
        ownStep(`Set ${op}`);
        set((s) => ({
          // Turning a group into a Subtract is asking for a cut a part has to
          // fit into, so it starts with the printer's usual clearance — unless
          // it already carries one.
          nodes: updateNode(s.nodes, id, (n) =>
            isGroup(n)
              ? { ...n, op, ...(op === "subtract" && n.clearance === undefined ? { clearance: getDefaultClearance() } : {}) }
              : n),
        }));
      },

      setGroupClearance: (id, clearance) => {
        ownStep("Set clearance");
        set((s) => ({
          // A built shape carries one too: what Shape Builder removed grows by it.
          nodes: updateNode(s.nodes, id, (n) =>
            isGroup(n) || n.type === "build" ? { ...n, clearance: clearance > 0 ? Math.min(clearance, 5) : 0 } : n),
        }));
        afterBatchedMutation();
      },

      toggleCollapsed: (id) =>
        // Folding a group in the Objects tree is a view affordance, not an
        // edit of the design: a History step for it is one Ctrl+Z would
        // appear to ignore.
        withoutHistory(() =>
          set((s) => ({
            nodes: updateNode(s.nodes, id, (n) =>
              isGroup(n) ? { ...n, collapsed: !n.collapsed } : n,
            ),
          })),
        ),

      toggleHidden: (id) => {
        ownStep(
          `${findNode(get().nodes, id)?.hidden ? "Show" : "Hide"} ${stepTarget(get().nodes, id)}`,
        );
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => ({ ...n, hidden: !n.hidden })),
        }));
      },

      toggleLocked: (id) => {
        ownStep(
          `${findNode(get().nodes, id)?.locked ? "Unlock" : "Lock"} ${stepTarget(get().nodes, id)}`,
        );
        set((s) => ({
          nodes: updateNode(s.nodes, id, (n) => ({ ...n, locked: !n.locked })),
        }));
      },

      rename: (id, name) => {
        ownStep(`Rename to ${name}`);
        set((s) => ({ nodes: updateNode(s.nodes, id, (n) => ({ ...n, name })) }));
        afterBatchedMutation();
      },

      /**
       * Wraps the selection in a new group, inserted where the first selected
       * node was. Children keep their world transforms; the group starts at the
       * origin so grouping never moves anything.
       */
      group: (centres) => {
        ownStep("Group");
        set((s) => {
          if (s.selectedIds.length < 2) return {};
          const ids = new Set(s.selectedIds);
          const at = firstRootIndex(s.nodes, ids);
          const { remaining, removed } = extractNodes(s.nodes, ids);
          if (removed.length < 2) return {};

          // Preserve the order the nodes appeared in, which matters for subtract.
          const order = new Map(s.selectedIds.map((id, i) => [id, i]));
          removed.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

          // A selection can reach inside an existing group. Those nodes are
          // stored relative to it, so they have to be rewritten into world
          // terms before joining a group that knows nothing about it.
          // A plain Group cannot sit inside another one: the viewport only
          // draws parts, so the inner group's children were never placed and
          // the whole model vanished, leaving just its bounding box. Grouping
          // groups therefore merges their parts into the new one, each lifted
          // out of its old group so it stays exactly where it was.
          const flatten = (n: SceneNode): SceneNode[] =>
            isGroup(n) && n.op === "assembly"
              ? n.children.flatMap((c) =>
                  flatten(liftOutOf(n, c, { group: centres?.[n.id], child: centres?.[c.id] })),
                )
              : [n];
          const lifted = removed
            .map((n) => liftToWorld(s.nodes, n, centres))
            .flatMap(flatten);

          // Calculate center of the grouped children so the group's origin & gizmo sits directly on the objects
          let minX = Infinity, minY = Infinity, minZ = Infinity;
          let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
          for (const child of lifted) {
            minX = Math.min(minX, child.position[0]);
            maxX = Math.max(maxX, child.position[0]);
            minY = Math.min(minY, child.position[1]);
            maxY = Math.max(maxY, child.position[1]);
            minZ = Math.min(minZ, child.position[2]);
            maxZ = Math.max(maxZ, child.position[2]);
          }
          const groupPos: Vec3 = [
            Number.isFinite(minX) ? (minX + maxX) / 2 : 0,
            Number.isFinite(minY) ? (minY + maxY) / 2 : 0,
            Number.isFinite(minZ) ? (minZ + maxZ) / 2 : 0,
          ];

          // Store children positions relative to group center
          const children = lifted.map((child) => ({
            ...child,
            position: [
              child.position[0] - groupPos[0],
              child.position[1] - groupPos[1],
              child.position[2] - groupPos[2],
            ] as Vec3,
          }));

          const groupCount = s.nodes.filter((n) => isGroup(n) && n.op === "assembly").length + 1;
          const node: GroupNode = {
            type: "group",
            id: nextId(),
            name: `Group ${groupCount}`,
            op: "assembly",
            children,
            position: groupPos,
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            isHole: false,
          };
          const nodes = [...remaining];
          nodes.splice(Math.min(at, nodes.length), 0, node);
          return { nodes, selectedIds: [node.id] };
        });
        afterBatchedMutation();
      },

      /**
       * Fuses the selection into a single solid Boolean combine (union, subtract, intersect).
       */
      combine: (op = "union", centres) => {
        ownStep(`${op[0].toUpperCase()}${op.slice(1)}`);
        set((s) => {
          if (!s.selectedIds.length) return {};
          let targetIds = [...s.selectedIds];
          if (targetIds.length === 1) {
            const owner = findAssemblyOwner(s.nodes, targetIds[0]);
            if (owner) targetIds = [owner.id];
          } else if (targetIds.length > 1) {
            const owners = targetIds.map((id) => findAssemblyOwner(s.nodes, id));
            if (owners[0] && owners.every((o) => o && o.id === owners[0]!.id)) {
              targetIds = [owners[0]!.id];
            }
          }
          const ids = new Set(targetIds);
          const at = firstRootIndex(s.nodes, ids);
          const { remaining, removed } = extractNodes(s.nodes, ids);
          if (!removed.length) return {};
          if (removed.length < 2 && (!isGroup(removed[0]) || removed[0].children.length < 2)) return {};

          const order = new Map(targetIds.map((id, i) => [id, i]));
          removed.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

          // Expand any assembly groups so their children are lifted and merged directly into the combined solid
          const flattenAssembly = (nodeList: SceneNode[]): SceneNode[] => {
            const out: SceneNode[] = [];
            for (const n of nodeList) {
              if (isGroup(n) && n.op === "assembly") {
                out.push(...flattenAssembly(n.children));
              } else {
                out.push(liftToWorld(s.nodes, n, centres));
              }
            }
            return out;
          };
          const expanded = flattenAssembly(removed);
          if (expanded.length < 2) return {};

          const combineCount = s.nodes.filter((n) => isGroup(n) && n.op !== "assembly").length + 1;
          const node: GroupNode = {
            type: "group",
            id: nextId(),
            name: `Combine ${combineCount}`,
            op,
            ...(op === "subtract" ? { clearance: getDefaultClearance() } : {}),
            children: expanded,
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            isHole: false,
          };
          const nodes = [...remaining];
          nodes.splice(Math.min(at, nodes.length), 0, node);
          return { nodes, selectedIds: [node.id] };
        });
        afterBatchedMutation();
      },

      /** Dissolves selected groups, lifting their children into their place. */
      ungroup: (centres) => {
        ownStep("Ungroup");
        set((s) => {
          let targetIds = [...s.selectedIds];
          if (targetIds.length === 1) {
            const owner = findAssemblyOwner(s.nodes, targetIds[0]);
            if (owner) targetIds = [owner.id];
          }
          const targets = targetIds
            .map((id) => findNode(s.nodes, id))
            .filter((n): n is GroupNode => !!n && isGroup(n));
          if (!targets.length) return {};

          const lifted: string[] = [];
          const expand = (list: SceneNode[]): SceneNode[] =>
            list.flatMap((n) => {
              if (isGroup(n)) {
                if (targets.some((t) => t.id === n.id)) {
                  lifted.push(...n.children.map((c) => c.id));
                  // Children live in the group's frame: what you see is the
                  // group's transform applied on top of each child's own (see
                  // place() in kernel/shape.ts). Handing them back untouched
                  // drops the group's half of that, so every child jumped by
                  // exactly however far the group had been moved, turned or
                  // scaled since it was made.
                  // Always lifted, even without centres: liftOutOf then falls
                  // back to scaling position and size by the group's scale.
                  // Returning the child untouched here dropped the group's
                  // scale altogether, so the model shrank to its unscaled size.
                  return n.children.map((child) =>
                    liftOutOf(n, child, { group: centres?.[n.id], child: centres?.[child.id] }),
                  );
                }
                return [{ ...n, children: expand(n.children) }];
              }
              return [n];
            });

          return { nodes: expand(s.nodes), selectedIds: lifted };
        });
      },

      setShowResult: (v) => set({ showResult: v }),

      shapeBuild: (sourceIds, keep, centres, owners = [], clearance = 0) => {
        ownStep("Build shape");
        set((s) => {
          if (sourceIds.length < 2 || !keep.length) return {};
          const ids = new Set(sourceIds);
          const at = firstRootIndex(s.nodes, ids);
          const { remaining, removed } = extractNodes(s.nodes, ids);
          if (removed.length < 2) return {};

          // Cell masks are bit positions over the sources IN ORDER, so the
          // order the caller decomposed in is the order that has to be stored.
          const order = new Map(sourceIds.map((id, i) => [id, i]));
          removed.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
          // Same as grouping: a source taken out of a group carries that
          // group's transform with it or it moves.
          const sources = removed.map((n) => liftToWorld(s.nodes, n, centres));

          const buildCount = s.nodes.filter((n) => n.type === "build").length;
          const count = Math.max(1, owners.length);
          // Every piece holds its own copy of the sources, so each stays
          // independent of the others; a single result keeps the originals.
          const made: BuildNode[] = Array.from({ length: count }, (_, i) => {
            // A piece keeps the colour of the shape it is mostly made of, so
            // the block that came from the green box stays green. A shape that
            // was never coloured has nothing to carry over.
            const owner = sources[owners[i] ?? 0];
            const colour = owner ? resolveNodeColor(owner) : DEFAULT_OBJECT_COLOR;
            return {
              type: "build",
              id: nextId(),
              name: `Built ${buildCount + i + 1}`,
              sources: i === 0 ? sources : sources.map((n) => cloneSubtree(n, [0, 0, 0])),
              keep: [...keep].sort((a, b) => a - b),
              ...(clearance > 0 ? { clearance: Math.min(clearance, 5) } : {}),
              ...(count > 1 ? { piece: i } : {}),
              ...(colour !== DEFAULT_OBJECT_COLOR ? { color: colour } : {}),
              position: [0, 0, 0],
              rotation: [0, 0, 0],
              scale: [1, 1, 1],
              isHole: false,
            };
          });
          const nodes = [...remaining];
          nodes.splice(Math.min(at, nodes.length), 0, ...made);
          return { nodes, selectedIds: made.map((n) => n.id) };
        });
      },

      restoreNodes: (nodes, selectedIds) => {
        ownStep("Restore");
        set({ nodes, selectedIds });
      },

      replaceNodeWithSplitParts: (targetId, partNodes) => {
        ownStep("Split");
        set((s) => {
          const replaceInList = (list: SceneNode[]): SceneNode[] => {
            const out: SceneNode[] = [];
            for (const n of list) {
              if (n.id === targetId) {
                out.push(...partNodes);
              } else if (isGroup(n)) {
                out.push({ ...n, children: replaceInList(n.children) });
              } else {
                out.push(n);
              }
            }
            return out;
          };
          const nodes = replaceInList(s.nodes);
          return { nodes, selectedIds: partNodes.map((p) => p.id) };
        });
        afterBatchedMutation();
      },

      clearAll: () => {
        ownStep("Clear all");
        set({ nodes: [], selectedIds: [] });
      },
    }),
    {
      // Only geometry belongs in the undo history — selection and view toggles
      // would otherwise make undo feel like it "does nothing".
      // historyLabel rides along so each state keeps the name of the action
      // that produced it, and undo/redo carry that name back with it.
      partialize: (s) => ({ nodes: s.nodes, historyLabel: s.historyLabel }),
      // partialize alone does not achieve that: it runs on every write and
      // hands zundo a brand-new { nodes } wrapper each time, which the default
      // Object.is comparison always reads as "changed". So a write that never
      // touched a node — the autosave stamping savedAt a second after an edit
      // is the common one — still recorded an undo step holding the identical
      // geometry, and the first Ctrl+Z after any edit visibly did nothing
      // because it was reversing that. Comparing the node list by reference is
      // what the intent above actually requires: every action here rebuilds
      // that array when, and only when, something in it really changed.
      equality: (a, b) => a.nodes === b.nodes,
      // A snapshot is one node tree, and an edit rebuilds only the nodes on
      // the path it touched — every other subtree is shared by reference with
      // the snapshot before it, so 200 of them cost far less than 200 copies
      // of the document. No geometry is in here; the kernel rebuilds that.
      limit: 200,
    },
  ),
);

export type { HistorySnapshot };

/** Subscribe to undo/redo state. zundo keeps its history in a separate store. */
export function useTemporal<T>(selector: (s: TemporalState<HistorySnapshot>) => T): T {
  return useStore(useDoc.temporal, selector);
}

/* ---- the History panel's view of that stack ------------------------------
 * zundo keeps the timeline as two stacks either side of the live state, and
 * its future stack runs backwards (redo pops from its end). The panel wants
 * one list, oldest first, so both are put back in order here.
 */

/** One state the document can be put back to. */
export type HistoryStep = {
  /** Where it sits in the timeline — what jumpToHistory takes. */
  index: number;
  label: string;
  /** The one state the document is at now. */
  current: boolean;
  /** Undone, and still ahead of the present until the next edit drops it. */
  undone: boolean;
};

export function historyTimeline(
  past: Partial<HistorySnapshot>[],
  future: Partial<HistorySnapshot>[],
  currentLabel: string,
): HistoryStep[] {
  const steps: HistoryStep[] = past.map((s, index) => ({
    index,
    label: s.historyLabel ?? "Edit",
    current: false,
    undone: false,
  }));
  steps.push({ index: past.length, label: currentLabel, current: true, undone: false });
  for (let i = future.length - 1; i >= 0; i--) {
    steps.push({
      index: steps.length,
      label: future[i].historyLabel ?? "Edit",
      current: false,
      undone: true,
    });
  }
  return steps;
}

/** Steps of redo (positive) or undo (negative) that reach `index` from a
 *  present sitting on top of `pastLength` earlier states. */
export function historyJump(index: number, pastLength: number): number {
  return index - pastLength;
}

/**
 * Puts the document at step `index` of historyTimeline. One state change
 * however many steps are skipped, so the kernel rebuilds once rather than
 * replaying every step on the way. Landing on a step is not itself a step,
 * as in Photoshop: it moves where the present sits in the history, and the
 * next edit from there drops whatever was ahead of it.
 */
export function jumpToHistory(index: number) {
  const temporal = useDoc.temporal.getState();
  const steps = historyJump(index, temporal.pastStates.length);
  if (steps < 0) temporal.undo(-steps);
  else if (steps > 0) temporal.redo(steps);
}

/* ---- clipboard -------------------------------------------------------
 * Lives outside the document itself: it is not part of any design, so it
 * must never enter undo history or get written to the autosave. A plain
 * module variable does that for free — it just lives for the tab's session.
 */
let clipboard: SceneNode[] | null = null;
/** How many times Ctrl+V has fired since the last Ctrl+C, so repeated pastes
 *  step further away from the original instead of stacking exactly on it. */
let pasteRun = 0;
const PASTE_STEP: Vec3 = [8, 8, 0];

/** Ctrl+C: snapshots the current selection. Copying again replaces it. */
export function copySelected() {
  const s = useDoc.getState();
  const ids = new Set(s.selectedIds);
  const picked = s.nodes.filter((n) => ids.has(n.id));
  if (!picked.length) return;
  clipboard = picked;
  pasteRun = 0;
}

/** Ctrl+X: snapshots the current selection into clipboard and removes them from the scene. */
export function cutSelected() {
  const s = useDoc.getState();
  const ids = new Set(s.selectedIds);
  const picked = s.nodes.filter((n) => ids.has(n.id));
  if (!picked.length) return;
  clipboard = picked;
  pasteRun = 0;
  labelStep("Cut");
  s.removeSelected();
}

/** Ctrl+V: pastes fresh copies of whatever was last copied, selecting them. */
export function pasteClipboard() {
  if (!clipboard?.length) return;
  pasteRun++;
  const offset: Vec3 = [PASTE_STEP[0] * pasteRun, PASTE_STEP[1] * pasteRun, PASTE_STEP[2] * pasteRun];
  labelStep("Paste");
  useDoc.getState().duplicateNodes(clipboard, offset);
}

/* ---- autosave ------------------------------------------------------------
 * Writes are debounced so a gizmo drag does not serialise the document on
 * every frame, and flushed on hide so the last edit is never lost.
 */
const SAVE_DEBOUNCE_MS = 400;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pending: SceneNode[] | null = null;

function flushSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!pending) return;
  const s = useDoc.getState();
  const proj: ProjectData = {
    version: 1,
    id: s.currentProjectId,
    name: s.projectName,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    nodes: pending,
    camera: loadCameraState(),
  };
  const ok = saveProject(proj);
  pending = null;
  useDoc.setState(
    ok
      ? { savedAt: Date.now(), storageBlocked: false, projects: listProjects() }
      : { storageBlocked: true },
  );
}

useDoc.subscribe((state, prev) => {
  if (state.nodes === prev.nodes) return;
  pending = state.nodes;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
});

/* ---- the history window across reloads -----------------------------------
 * The undo stack is in memory, so without this a reload left the design with
 * no way back — the History panel showed one step and Ctrl+Z did nothing,
 * however much work had gone in. A window of the most recent steps is kept
 * in IndexedDB instead (see historyStore.ts for why not localStorage, and
 * for how many), keyed by design, written on the same debounce idea as the
 * autosave so a drag does not serialise it frame by frame.
 */
const HISTORY_SAVE_DEBOUNCE_MS = 1200;
let historyTimer: ReturnType<typeof setTimeout> | null = null;
/** Set from the moment a design is opened until its stored window is back on
 *  the stack. Until then the stack is empty by construction, and writing it
 *  out would overwrite the very window being read. */
let historyRestoring = true;
/** Each switch takes the next number, and only the newest may act on what it
 *  reads or declare the switch finished. Checking the open design instead
 *  does not work: in "none" there is nothing to wait for, so the check would
 *  run before the caller had swapped documents at all. */
let historySwitch = 0;

function flushHistory() {
  if (historyTimer) {
    clearTimeout(historyTimer);
    historyTimer = null;
  }
  if (historyRestoring) return;
  const s = useDoc.getState();
  const t = useDoc.temporal.getState();
  void saveHistory(
    s.currentProjectId,
    trimHistoryWindow(t.pastStates, t.futureStates, s.historyLabel),
  ).catch(() => {
    // Out of quota, or private browsing: the design itself is still saved,
    // and the history simply will not outlive this tab.
  });
}

/**
 * Points the stored history at a different design. `restore` reads its window
 * back onto the stack, `drop` throws any stored window away, and `none` is
 * for an id that cannot have one yet. In every case a write still queued for
 * the design being left is cancelled first — it would land under the new id.
 */
function switchHistory(projectId: string, mode: "restore" | "drop" | "none") {
  const token = ++historySwitch;
  historyRestoring = true;
  if (historyTimer) {
    clearTimeout(historyTimer);
    historyTimer = null;
  }
  void (async () => {
    try {
      if (mode === "drop") await deleteHistory(projectId);
      if (mode !== "restore") return;
      const saved = await loadHistory(projectId);
      // Reading is asynchronous, so the person may have moved on to another
      // design, or started working on this one, while it was in flight.
      // Either way what is on screen wins.
      if (!saved || token !== historySwitch) return;
      if (useDoc.temporal.getState().pastStates.length) return;
      useDoc.temporal.setState({ pastStates: saved.past, futureStates: saved.future });
      useDoc.setState({ historyLabel: saved.label });
    } catch {
      // A window that will not load just means no history to walk back
      // through; the design opened from its own storage regardless.
    } finally {
      // Not "is this still the open design": with nothing awaited above, a
      // "none" switch reaches here before its caller has opened anything,
      // and the flag would then stay set for the rest of the session with
      // every write to storage blocked behind it.
      if (token === historySwitch) historyRestoring = false;
    }
  })();
}

useDoc.subscribe((state, prev) => {
  // Every move the history can make — an edit, an undo, a jump in the panel —
  // shows up as a new node list, so this one test covers them all.
  if (state.nodes === prev.nodes) return;
  if (historyTimer) clearTimeout(historyTimer);
  historyTimer = setTimeout(flushHistory, HISTORY_SAVE_DEBOUNCE_MS);
});

if (typeof indexedDB !== "undefined") {
  switchHistory(activeProject.id, "restore");
} else {
  historyRestoring = false;
}

if (typeof window !== "undefined") {
  // pagehide is the reliable one — beforeunload does not always fire, and
  // neither does unload on mobile. visibilitychange covers tab switches.
  window.addEventListener("pagehide", () => {
    flushSave();
    flushHistory();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushSave();
      flushHistory();
    }
  });
}

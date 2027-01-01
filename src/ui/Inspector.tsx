import { Fragment, useEffect, useRef, useState } from "react";
import { TransparencyIcon } from "./icons";
import { binLayout } from "../geometry/skadisBin";
import {
  BOOLEAN_OPS,
  PRIMITIVES,
  TINKERCAD_COLORS,
  isGroup,
  visibleFields,
} from "../document/types";
import { beginHistoryBatch, endHistoryBatch } from "../document/store";
import { ClearancePresets } from "./ClearancePresets";
import { getBlob, getAllStoredBlobs } from "../document/blobStore";
import { getStlTriangleCount } from "../mesh/simplify";
import type { SimplifyResult } from "../mesh/simplify";
import { resolveNodeColor, resolveNodeHideLines, resolveNodeTransparent } from "../document/tree";
import {
  TRI_BY_ANGLES,
  TRI_BY_SIDE_ANGLE,
  TRI_BY_SIDES,
  solveTriangle,
  solveScaledTriangle,
} from "../geometry/triangle";
import type { TriangleSolution } from "../geometry/triangle";
import type { BooleanOp, EditOp, Hinge, LowPoly, ObjectNode, ParamField, PrimitiveKind, SceneNode, Vec3 } from "../document/types";
import type { LocalFontData } from "../text/systemFonts";
import { displayStep, formatLength, fromMillimetres, toMillimetres } from "../measurement";
import type { DisplayUnit } from "../measurement";
import { evaluateMathExpression } from "../utils/mathExpr";
import { MathNumInput, StepperButtons } from "./MathNumInput";

/**
 * The largest corner radius a box can actually take: half its smallest side.
 *
 * Beyond that the rounds on opposite faces would have to overlap, OCCT
 * refuses the fillet, and the corners come back sharp with no explanation.
 * Rounded down to the field's own step so the end of the slider is a value
 * that works rather than one that fails.
 */
function filletLimit(
  node: { kind?: string; params: Record<string, number>; scale?: Vec3 },
  step: number,
  fieldKey = "fillet",
): number {
  const { width, depth, height, filletMode } = node.params;
  if (node.kind === "cylinder") {
    const radius = Math.max(0, node.params.radius ?? 0);
    const cylinderHeight = Math.max(0, height ?? 0);
    const otherRadius = fieldKey === "topFillet"
      ? Math.max(0, node.params.bottomFillet ?? 0)
      : Math.max(0, node.params.topFillet ?? 0);
    const limit = Math.min(radius, Math.max(0, cylinderHeight - otherRadius));
    return Math.max(0, Math.floor((Math.max(0, limit) + 1e-9) / step) * step);
  }
  if (node.kind === "cone" || node.kind === "pyramid") {
    const bottomRadius = Math.max(0, node.params.bottomRadius ?? node.params.radius ?? 0);
    const topRadius = node.kind === "pyramid" ? 0 : Math.max(0, node.params.topRadius ?? 0);
    const coneHeight = Math.max(0, height ?? 0);
    const slant = Math.hypot(bottomRadius, coneHeight);
    const radiusDelta = bottomRadius - topRadius;
    const tipLimit = topRadius === 0 && bottomRadius > 0 && coneHeight > 0
      ? coneHeight * bottomRadius / (slant + coneHeight)
      : 0;
    const bottomSlopeFactor = coneHeight > 0 ? (slant + radiusDelta) / coneHeight : Infinity;
    const topSlopeFactor = topRadius > 0 && coneHeight > 0
      ? (slant - radiusDelta) / coneHeight
      : 0;
    const bottomLimit = bottomSlopeFactor > 0
      ? Math.min(bottomRadius, slant) / bottomSlopeFactor
      : 0;
    const topLimit = topRadius > 0
      ? (topSlopeFactor > 0 ? Math.min(topRadius, slant) / topSlopeFactor : 0)
      : tipLimit;
    const otherTop = Math.max(0, node.params.topFillet ?? 0);
    const otherBottom = Math.max(0, node.params.bottomFillet ?? 0);
    const slopeBudget = Math.max(0, slant - 0.01);
    const limit = fieldKey === "topFillet"
      ? Math.min(
          topLimit,
          (slopeBudget - otherBottom * bottomSlopeFactor) /
            (topRadius > 0 ? topSlopeFactor : coneHeight / Math.max(bottomRadius, 1e-9)),
        )
      : Math.min(
          bottomLimit,
          (slopeBudget - otherTop * (topRadius > 0 ? topSlopeFactor : coneHeight / Math.max(bottomRadius, 1e-9))) /
            bottomSlopeFactor,
        );
    return Math.max(0, Math.floor(Math.max(0, limit - 0.01) / step) * step);
  }
  if (node.kind === "triangle") {
    try {
      const { apexPoint } = solveTriangle(node.params);
      const vertices: [number, number][] = [[0, 0], [node.params.base, 0], [apexPoint.x, apexPoint.y]];
      const cornerIndex = fieldKey === "leftFillet" ? 0 : fieldKey === "rightFillet" ? 1 : 2;
      const prev = vertices[(cornerIndex + 2) % 3];
      const curr = vertices[cornerIndex];
      const next = vertices[(cornerIndex + 1) % 3];
      const ax = prev[0] - curr[0];
      const ay = prev[1] - curr[1];
      const bx = next[0] - curr[0];
      const by = next[1] - curr[1];
      const lenA = Math.hypot(ax, ay);
      const lenB = Math.hypot(bx, by);
      if (!(lenA > 0 && lenB > 0)) return 0;
      const cosine = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (lenA * lenB)));
      const limit = Math.min(lenA, lenB) * 0.48 * Math.tan(Math.acos(cosine) / 2);
      return Math.max(0, Math.floor(Math.max(0, limit - 0.01) / step) * step);
    } catch {
      return 0;
    }
  }
  if (node.kind === "wedge") {
    const length = Math.max(0, node.params.length ?? 0);
    const wedgeHeight = Math.max(0, node.params.height ?? 0);
    const vertices: [number, number][] = [[0, 0], [length, 0], [length, wedgeHeight]];
    const limitAt = (cornerIndex: number) => {
      const prev = vertices[(cornerIndex + 2) % 3];
      const curr = vertices[cornerIndex];
      const next = vertices[(cornerIndex + 1) % 3];
      const ax = prev[0] - curr[0], ay = prev[1] - curr[1];
      const bx = next[0] - curr[0], by = next[1] - curr[1];
      const lenA = Math.hypot(ax, ay), lenB = Math.hypot(bx, by);
      if (!(lenA > 0 && lenB > 0)) return 0;
      const cosine = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (lenA * lenB)));
      return Math.min(lenA, lenB) * 0.48 * Math.tan(Math.acos(cosine) / 2);
    };
    const limit = fieldKey === "topFillet" ? limitAt(2) : Math.min(limitAt(0), limitAt(1));
    return Math.max(0, Math.floor(Math.max(0, limit - 0.01) / step) * step);
  }
  if (node.kind === "polygonPrism") {
    const sides = Math.max(3, Math.min(32, Math.round(node.params.sides ?? 6)));
    const radius = Math.max(0, node.params.radius ?? 0);
    if (fieldKey === "topFillet" || fieldKey === "bottomFillet") {
      const prismHeight = Math.max(0, node.params.height ?? 0);
      const otherRadius = fieldKey === "topFillet"
        ? Math.max(0, node.params.bottomFillet ?? 0)
        : Math.max(0, node.params.topFillet ?? 0);
      const limit = Math.min(radius, Math.max(0, prismHeight - otherRadius));
      return Math.max(0, Math.floor(Math.max(0, limit) / step) * step);
    }
    const sideLength = 2 * radius * Math.sin(Math.PI / sides);
    const interiorAngle = Math.PI - (2 * Math.PI / sides);
    const limit = sideLength * 0.48 * Math.tan(interiorAngle / 2);
    return Math.max(0, Math.floor(Math.max(0, limit - 0.01) / step) * step);
  }
  if (node.kind === "star" && (fieldKey === "outerFillet" || fieldKey === "innerFillet")) {
    const points = Math.max(3, Math.min(32, Math.round(node.params.points ?? 5)));
    const outerRadius = Math.max(0.1, node.params.outerRadius ?? 15);
    const innerRadius = Math.max(0.1, node.params.innerRadius ?? 7.5);
    const vertices: [number, number][] = Array.from({ length: points * 2 }, (_, i) => {
      const radius = i % 2 === 0 ? outerRadius : innerRadius;
      const angle = i * Math.PI / points - Math.PI / 2;
      return [radius * Math.cos(angle), radius * Math.sin(angle)];
    });
    const cornerIndex = fieldKey === "outerFillet" ? 0 : 1;
    const prev = vertices[(cornerIndex - 1 + vertices.length) % vertices.length];
    const curr = vertices[cornerIndex];
    const next = vertices[(cornerIndex + 1) % vertices.length];
    const ax = prev[0] - curr[0], ay = prev[1] - curr[1];
    const bx = next[0] - curr[0], by = next[1] - curr[1];
    const lenA = Math.hypot(ax, ay), lenB = Math.hypot(bx, by);
    const cosine = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (lenA * lenB)));
    const limit = Math.min(lenA, lenB) * 0.499 * Math.tan(Math.acos(cosine) / 2);
    return Math.max(0, Math.floor((Math.max(0, limit) + 1e-9) / step) * step);
  }
  if (node.kind === "star" && (fieldKey === "topFillet" || fieldKey === "bottomFillet")) {
    const outerRadius = Math.max(0, node.params.outerRadius ?? 15);
    return Math.max(0, Math.floor((outerRadius + 1e-9) / step) * step);
  }
  if (node.kind === "threadedNut" && (fieldKey === "topFillet" || fieldKey === "bottomFillet")) {
    const height = Math.max(0, node.params.height ?? 6.5);
    const outerWidth = Math.max(0, node.params.outerWidth ?? 13);
    const holeWidth = Math.max(0, (node.params.diameter ?? 8) + (node.params.clearance ?? 0.2) * 2);
    const limit = Math.max(0, Math.min(height / 2, (outerWidth - holeWidth) / 2) - 0.01);
    return Math.max(0, Math.floor((limit + 1e-9) / step) * step);
  }
  if (node.kind === "threadedRod" && (fieldKey === "topFillet" || fieldKey === "bottomFillet")) {
    const height = Math.max(0, node.params.headHeight ?? 5.5);
    const headRadius = Math.max(0, (node.params.headSize ?? 13) / 2);
    const shaftRadius = Math.max(0, (node.params.diameter ?? 8) / 2);
    const headType = Math.round(node.params.headType ?? 1);
    const styleFraction = headType === 2 ? 0.25 : 0.15;
    const other = fieldKey === "topFillet"
      ? Math.max(0, node.params.bottomFillet ?? 0)
      : Math.max(0, node.params.topFillet ?? 0);
    const limit = Math.max(0, Math.min(
      height * styleFraction,
      headRadius - shaftRadius,
      height - other,
    ) - 0.01);
    return Math.max(0, Math.floor((limit + 1e-9) / step) * step);
  }
  if (node.kind === "paraboloid" && fieldKey === "bottomFillet") {
    const limit = Math.min(
      Math.max(0, node.params.radius ?? 10),
      Math.max(0, (node.params.height ?? 20) - 0.01),
    );
    return Math.max(0, Math.floor((limit + 1e-9) / step) * step);
  }
  if (node.kind === "hemisphere" && fieldKey === "bottomFillet") {
    const limit = Math.max(0, (node.params.radius ?? 10) * 0.49);
    return Math.max(0, Math.floor((limit + 1e-9) / step) * step);
  }
  if (node.kind === "tube" && [
    "outerTopFillet", "outerBottomFillet", "innerTopFillet", "innerBottomFillet",
  ].includes(fieldKey)) {
    const wall = Math.max(0, node.params.wallThickness ?? 3);
    const height = Math.max(0, node.params.height ?? 10);
    const limit = Math.max(0, Math.min(wall / 2, height / 2) - 0.01);
    return Math.max(0, Math.floor((limit + 1e-9) / step) * step);
  }
  if (node.kind === "text" && (fieldKey === "topFillet" || fieldKey === "bottomFillet")) {
    const thickness = Math.max(0, node.params.thickness ?? 4);
    const limit = thickness / 2;
    return Math.max(0, Math.floor((limit + 1e-9) / step) * step);
  }
  // Triangle, Star, Wedge and Polygon Prism have their own profile-based
  // rounding rules; retain their declared range rather than applying the
  // Box-specific width/depth calculation below.
  if (node.kind !== "box") return 500;
  // The fillet's own limit has to track what Width/Depth/Height actually
  // DISPLAY, not the raw params underneath — a uniformly-scaled box (see
  // DIM_AXES: width/depth/height each ride their own scale axis) shows the
  // SCALED size in those fields, so a box resized well past its original
  // 20mm still measured its fillet limit off the original, unscaled 20,
  // capping the slider at a fraction of the room the kernel actually has.
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const effWidth = (width ?? 0) * sx;
  const effDepth = (depth ?? 0) * sy;
  const effHeight = (height ?? 0) * sz;
  // Mirrors makePrimitive's own maxR in kernel/shape.ts exactly — height
  // only bounds the radius in "Every edge" mode, which rounds the top and
  // bottom rims too. "Side edges" only rounds the four vertical edges (a
  // rounded rectangle extruded straight up), so a short box does not cap
  // it at all — a box with a small height and a wide footprint still had
  // its slider capped by that height, well under what the kernel would
  // actually build.
  const smallest = (filletMode ?? 0) === 1
    ? Math.min(effWidth, effDepth, effHeight)
    : Math.min(effWidth, effDepth);
  if (!(smallest > 0)) return 0;
  return Math.max(0, Math.floor(smallest / 2 / step) * step);
}

interface Props {
  node: SceneNode;
  /** The selected node's own measured extent (width/depth/height before its
   *  scale is applied), read from its evaluated mesh — a group, an edit, an
   *  import or a build has no size parameter of its own, only this. Null
   *  before the mesh has built, or if it built to nothing; the Size section
   *  falls back to a plain percentage in either case. Unused for a
   *  primitive, which already has a real Dimensions section of its own. */
  localSize: Vec3 | null;
  /** Triangles in the selected object's built mesh; null before it builds. */
  triangleCount?: number | null;
  selectedCount?: number;
  /** Combined WORLD bounding box of a multi-object selection — null below 2
   *  selected, or before any of them have a built mesh. The Size/Position
   *  sections below read Width/Depth/Height and centre position straight
   *  off this rather than off `node`, which for a multi-selection is just
   *  whichever object was selected last and does not speak for the rest. */
  selectionBounds?: { min: Vec3; max: Vec3 } | null;
  /** Multi-select only: scales every selected object about the selection's
   *  own shared box centre so its extent on one axis becomes the typed
   *  value. */
  onResizeSelectionAxis?: (axis: 0 | 1 | 2, mm: number) => void;
  /** Multi-select only: moves the whole selection as one rigid body so its
   *  shared box centre lands on the typed value along one axis. */
  onMoveSelectionAxis?: (axis: 0 | 1 | 2, mm: number) => void;
  error: string | null;
  onParam: (key: string, value: number) => void;
  onResetParams: () => void;
  onTransform: (patch: { position?: Vec3; rotation?: Vec3; scale?: Vec3 }) => void;
  resizeConstrained: boolean;
  onResizeConstrained: (value: boolean) => void;
  onHole: (isHole: boolean) => void;
  onColor: (color: string) => void;
  onTransparent: (transparent: boolean) => void;
  /** Display only: hide this object's edge lines in the shaded view. */
  onHideLines: (hideLines: boolean) => void;
  /** Global override: true when "Hide all lines" is enabled globally. */
  globalHideAllLines?: boolean;
  /** The selection is locked (itself or via a Group): fields are read-only. */
  locked?: boolean;
  /** Faceted low-poly styling; undefined restores full detail. */
  onLowPoly: (lowPoly: LowPoly | undefined) => void;
  /** Swing-open pose (see Hinge): set, change or clear it. */
  onHinge: (hinge: Hinge | undefined) => void;
  /** Start (or cancel) "click the model to set the pivot". */
  onPickPivot: () => void;
  pickingPivot: boolean;
  /** Show a draggable gizmo on the pivot. */
  hingeGizmo: boolean;
  onHingeGizmo: (on: boolean) => void;
  /** Where a hinge would go along an edge of this part, or null if it has no mesh yet. */
  onSuggestHinge: (side: HingeSide, level: "bottom" | "top") => { point: Vec3; axis: Vec3 } | null;
  /** Overall height of the whole object this part belongs to, as drawn now. */
  poseHeight: { name: string; height: number; top: number } | null;
  /** Imported artwork only: how far the outlines are extruded, in mm. */
  onSvgThickness: (mm: number) => void;
  /** Imported STL only: decimate mesh by given ratio. */
  onSimplifyMesh?: (id: string, ratio: number) => Promise<SimplifyResult | void>;
  onSmoothMesh?: (id: string, size: number) => Promise<SimplifyResult | void>;
  onReplaceFile?: (id: string, file: File) => Promise<void>;
  onRestoreBlob?: (id: string, blobId: string, byteSize: number) => void;
  onOp: (op: BooleanOp) => void;
  /** Groups only: millimetres the cut-away shapes are grown by. */
  onClearance?: (mm: number) => void;
  /** Groups and built shapes: whether the faint cutter ghost is drawn. */
  showCutterGhost?: boolean;
  onShowCutterGhost?: (on: boolean) => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  onRetryNode?: (id: string) => void;
  /** Edit nodes only: permanently drops whichever push/pull op(s) can no
   *  longer find their target face, instead of leaving them to keep
   *  re-failing (and re-showing `error`) on every future rebuild. */
  onPruneDeadOps: () => void;
  /** Edit nodes only: replaces the op list after one edit's value was changed
   *  or one edit removed; the app checks it rebuilds before keeping it. */
  onChangeOps?: (ops: EditOp[], label: string) => void;
  /** Edit nodes only: a changed op list is being checked. */
  opsPending?: boolean;
  /** Object nodes only: makes an exact in-place copy of the selected node
   *  (same position/rotation/scale) with `params` merged over its own —
   *  the Connector's "Copy as Socket/Plug" button, so the copy always sits
   *  exactly where the original does without the user positioning anything
   *  by hand. */
  onDuplicateWithParams?: (params: Record<string, number>, overrides?: Partial<ObjectNode>) => void;
  onCreateMatchingThreadPart?: () => void;
  onText?: (text: string) => void;
  /** Sketch objects only: reopen the sketch editor on this object. */
  onEditSketch?: () => void;
  onFontName?: (fontName: string) => void;
  fonts?: LocalFontData[] | null;
  onPickFontFile?: () => void;
  onRequestSystemFonts?: () => void;
  displayUnit: DisplayUnit;
  decimalPlaces: number;
}

const AXES = ["X", "Y", "Z"] as const;
/** Labels for the millimetre Size fields on a compound shape — the same
 *  words a Box primitive's own Dimensions fields already use for the same
 *  three axes. */
const WDH_LABELS = ["Width", "Depth", "Height"] as const;

/** The four combine modes drawn as the usual boolean diagrams: two circles,
 *  with whatever the operation keeps filled in. The cut-away circle in
 *  Subtract is painted in the button's own background (--op-icon-bg) so the
 *  bite reads the same on a pressed button as on an idle one. */
function OpIcon({ op }: { op: BooleanOp }) {
  const common = { width: 26, height: 17, viewBox: "0 0 24 16", "aria-hidden": true } as const;
  if (op === "assembly") {
    return (
      <svg {...common}>
        <rect x="0.75" y="1.75" width="22.5" height="12.5" rx="3" fill="none"
          stroke="currentColor" strokeWidth="1.2" strokeDasharray="2.5 2" opacity="0.6" />
        <rect x="4" y="5" width="6" height="6" rx="1.2" fill="currentColor" opacity="0.85" />
        <rect x="14" y="5" width="6" height="6" rx="1.2" fill="currentColor" opacity="0.85" />
      </svg>
    );
  }
  if (op === "union") {
    return (
      <svg {...common}>
        <circle cx="9" cy="8" r="6" fill="currentColor" opacity="0.85" />
        <circle cx="15" cy="8" r="6" fill="currentColor" opacity="0.85" />
      </svg>
    );
  }
  if (op === "subtract") {
    return (
      <svg {...common}>
        <circle cx="9" cy="8" r="6" fill="currentColor" opacity="0.85" />
        <circle cx="15" cy="8" r="6" fill="var(--op-icon-bg)" stroke="currentColor"
          strokeWidth="1.2" strokeDasharray="2.5 2" opacity="0.9" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="9" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.55" />
      <circle cx="15" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.55" />
      {/* The lens: the right bulge of the left circle, then the left bulge of
          the right one. Both arcs meet where the circles cross, at x = 12. */}
      <path d="M12 2.804 A6 6 0 0 1 12 13.196 A6 6 0 0 1 12 2.804" fill="currentColor" opacity="0.85" />
    </svg>
  );
}

/** "Group (Assembly)" is too long to sit under an icon; the rest already fit. */
const OP_ICON_LABEL: Record<BooleanOp, string> = {
  assembly: "Group",
  union: "Union",
  subtract: "Subtract",
  intersect: "Intersect",
};

function isLightColor(hex: string): boolean {
  const c = hex.replace("#", "");
  if (c.length !== 6) return false;
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 150;
}

export function Inspector({
  node,
  locked = false,
  localSize,
  triangleCount = null,
  selectedCount = 1,
  selectionBounds = null,
  onResizeSelectionAxis,
  onMoveSelectionAxis,
  error,
  onParam,
  onResetParams,
  onTransform,
  resizeConstrained,
  onResizeConstrained,
  onHole,
  onColor,
  onTransparent,
  onHideLines,
  globalHideAllLines = false,
  onLowPoly,
  onHinge,
  onPickPivot,
  pickingPivot,
  hingeGizmo,
  onHingeGizmo,
  onSuggestHinge,
  poseHeight,
  onSvgThickness,
  onSimplifyMesh,
  onSmoothMesh,
  onReplaceFile,
  onRestoreBlob,
  onOp,
  onClearance,
  showCutterGhost,
  onShowCutterGhost,
  onRename,
  onDelete,
  onRetryNode,
  onPruneDeadOps,
  onChangeOps,
  opsPending = false,
  onDuplicateWithParams,
  onCreateMatchingThreadPart,
  onText,
  onEditSketch,
  onFontName,
  fonts,
  onPickFontFile,
  onRequestSystemFonts,
  displayUnit,
  decimalPlaces,
}: Props) {
  const isMulti = selectedCount > 1;
  const group = isGroup(node);
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const activeColor = resolveNodeColor(node);
  const isTransparent = resolveNodeTransparent(node);
  const [localHex, setLocalHex] = useState(activeColor.toUpperCase());

  useEffect(() => {
    setLocalHex(activeColor.toUpperCase());
  }, [activeColor]);

  useEffect(() => {
    if (!colorPickerOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setColorPickerOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDocClick);
    return () => window.removeEventListener("pointerdown", onDocClick);
  }, [colorPickerOpen]);

  useEffect(() => {
    if (node.isHole) setColorPickerOpen(false);
  }, [node.isHole]);

  const setAxis = (which: "position" | "rotation", i: number, value: number) => {
    const next = [...node[which]] as Vec3;
    next[i] = value;
    onTransform({ [which]: next });
  };

  return (
    <div
      className={locked ? "inspector is-locked" : "inspector"}
      // `inert` makes every field below read-only at once, keyboard included.
      ref={(el) => {
        if (!el) return;
        if (locked) el.setAttribute("inert", "");
        else el.removeAttribute("inert");
      }}
    >
      {locked && <div className="lock-note">Locked — unlock it in the Objects panel to edit.</div>}
      {isMulti ? null : (
        <input
          className="name"
          value={node.name}
          onFocus={beginHistoryBatch}
          onBlur={endHistoryBatch}
          onChange={(e) => onRename(e.target.value)}
          aria-label="Object name"
        />
      )}

      <div className="shape-type-container">
        <div className="shape-type-toggle">
          <button
            type="button"
            className={`shape-type-btn ${!node.isHole ? "active" : ""}`}
            onClick={() => {
              if (node.isHole) {
                onHole(false);
                setColorPickerOpen(true);
              } else {
                setColorPickerOpen((v) => !v);
              }
            }}
            title="Solid object — click to choose color"
          >
            <span
              className="color-swatch-circle"
              style={{
                backgroundColor: activeColor,
                opacity: isTransparent ? 0.6 : 1,
              }}
            />
            <span className="shape-type-label">Solid</span>
            <span className="dropdown-caret">▾</span>
          </button>

          <button
            type="button"
            className={`shape-type-btn ${node.isHole ? "active" : ""}`}
            onClick={() => {
              onHole(true);
              setColorPickerOpen(false);
            }}
            title="Hole (subtracts from siblings)"
          >
            <span className="hole-swatch-circle" />
            <span className="shape-type-label">Hole</span>
          </button>
        </div>

        {colorPickerOpen && !node.isHole && (
          <div className="tinkercad-color-popover" ref={popoverRef}>
            <div className="color-popover-header">
              <span className="popover-title">Preset colors</span>
              <label
                className={`transparent-toggle ${isTransparent ? "on" : ""}`}
                title="Toggle translucency (Shortcut: T)"
              >
                <input
                  type="checkbox"
                  checked={isTransparent}
                  onChange={(e) => onTransparent(e.target.checked)}
                />
                <TransparencyIcon className="toggle-icon" />
                <span>Transparent (T)</span>
              </label>
            </div>

            <div className="color-palette-grid">
              {TINKERCAD_COLORS.map((c) => {
                const isSelected = activeColor.toLowerCase() === c.hex.toLowerCase();
                return (
                  <button
                    key={c.hex}
                    type="button"
                    className={`color-swatch-btn ${isSelected ? "selected" : ""}`}
                    style={{ backgroundColor: c.hex }}
                    onClick={() => {
                      onColor(c.hex);
                    }}
                    title={c.name}
                  >
                    {isSelected && (
                      <span
                        className="swatch-check"
                        style={{
                          color: isLightColor(c.hex) ? "#222" : "#fff",
                        }}
                      >
                        ✓
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="custom-color-bar">
              <label className="custom-color-btn" title="Pick any custom hex color">
                <input
                  type="color"
                  className="native-color-picker"
                  value={activeColor}
                  onChange={(e) => onColor(e.target.value)}
                />
                <span className="custom-color-swatch" style={{ backgroundColor: activeColor }} />
                <span>Custom…</span>
              </label>
              <input
                type="text"
                className="hex-input"
                value={localHex}
                maxLength={7}
                onFocus={beginHistoryBatch}
                onBlur={() => {
                  endHistoryBatch();
                  setLocalHex(activeColor.toUpperCase());
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  setLocalHex(val);
                  const formatted = val.startsWith("#") ? val : `#${val}`;
                  if (/^#[0-9a-fA-F]{6}$/.test(formatted)) {
                    onColor(formatted);
                  }
                }}
                title="Hex color code"
              />
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="invalid-box">
          <p className="invalid">{error}</p>
          {onRetryNode && (
            <button
              type="button"
              className="retry-build-btn"
              onClick={() => onRetryNode(node.id)}
              title="Clear timeout/skip state and retry building this shape"
            >
              🔄 Re-enable & Retry
            </button>
          )}
        </div>
      )}

      {!isMulti && (
        <>
          {group ? (
            <>
              <h2>Combine children by</h2>
              <div className="op-icons" role="radiogroup" aria-label="Combine children by">
                {BOOLEAN_OPS.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={node.op === o.value}
                    className={`op-icon-btn ${node.op === o.value ? "active" : ""}`}
                    onClick={() => onOp(o.value)}
                    title={`${o.label} — ${o.hint}`}
                  >
                    <OpIcon op={o.value} />
                    <span className="op-icon-name">{OP_ICON_LABEL[o.value]}</span>
                  </button>
                ))}
              </div>
              <p className="hint op-hint">
                {BOOLEAN_OPS.find((o) => o.value === node.op)?.hint}
              </p>
              {(node.op === "subtract" || node.op === "union") && onClearance && (
                <label className="field clearance-field">
                  <span className="field-label">Clearance (mm)</span>
                  <ClearancePresets
                    value={node.clearance ?? 0}
                    onPick={(mm) => onClearance(mm)}
                  />
                  <span className="clearance-custom">
                    <span className="field-label clearance-custom-label">Custom</span>
                    <MathNumInput
                      className="num"
                      min={0}
                      step={0.05}
                      value={Math.round((node.clearance ?? 0) * 1000) / 1000}
                      onFocus={beginHistoryBatch}
                      onBlur={endHistoryBatch}
                      onCommit={(v) => onClearance(Number.isFinite(v) ? Math.max(0, v) : 0)}
                    />
                  </span>
                  <span className="hint">
                    {node.op === "subtract"
                      ? "The shapes cut away grow by this much in every direction, so a printed part fits into the hole. 0 cuts the exact size."
                      : "Hole shapes in this union grow by this much in every direction, so a printed part fits. 0 cuts the exact size."}
                  </span>
                </label>
              )}
              {(node.op === "subtract" || node.op === "union") && onShowCutterGhost && (
                <CutterGhostToggle checked={!!showCutterGhost} onChange={onShowCutterGhost} />
              )}
              <p className="hint">
                {node.children.length} {node.children.length === 1 ? "child" : "children"}
              </p>
              {node.children.some((c) => c.type === "import" && !c.svg) && (
                <p className="hint" style={{ marginTop: "8px", color: "#0f766e" }}>
                  💡 Tip: This group contains an imported 3D mesh. If booleans or edits are slow, select the imported shape in the tree to simplify its triangles.
                </p>
              )}
            </>
          ) : node.type === "import" ? (
            <ImportInfo
              node={node}
              onSvgThickness={onSvgThickness}
              onSimplifyMesh={onSimplifyMesh}
              onSmoothMesh={onSmoothMesh}
              onReplaceFile={onReplaceFile}
              onRestoreBlob={onRestoreBlob}
              displayUnit={displayUnit}
              decimalPlaces={decimalPlaces}
            />
          ) : node.type === "edit" ? (
            <>
              <EditInfo node={node} error={error} onPruneDeadOps={onPruneDeadOps} />
              {onChangeOps && node.ops.length > 0 && (
                <EditOpsList
                  ops={node.ops}
                  pending={opsPending}
                  displayUnit={displayUnit}
                  decimalPlaces={decimalPlaces}
                  onChangeOps={onChangeOps}
                />
              )}
              {node.base.type === "object" && (
                <ObjectParams
                  node={node.base}
                  onResetParams={onResetParams}
                  resizeConstrained={resizeConstrained}
                  onResizeConstrained={onResizeConstrained}
                  onParam={onParam}
                  onTransform={onTransform}
                  onDuplicateWithParams={onDuplicateWithParams}
                  onCreateMatchingThreadPart={onCreateMatchingThreadPart}
                  onText={onText}
                  onFontName={onFontName}
                  fonts={fonts}
                  onPickFontFile={onPickFontFile}
                  onRequestSystemFonts={onRequestSystemFonts}
                  displayUnit={displayUnit}
                  decimalPlaces={decimalPlaces}
                />
              )}
            </>
          ) : node.type === "build" ? (
            <BuildInfo
              node={node}
              onClearance={onClearance}
              showCutterGhost={showCutterGhost}
              onShowCutterGhost={onShowCutterGhost}
            />
          ) : (
            <ObjectParams
              node={node}
              onResetParams={onResetParams}
              resizeConstrained={resizeConstrained}
              onResizeConstrained={onResizeConstrained}
              onParam={onParam}
              onTransform={onTransform}
              onDuplicateWithParams={onDuplicateWithParams}
              onCreateMatchingThreadPart={onCreateMatchingThreadPart}
              onText={onText}
              onEditSketch={onEditSketch}
              triangleCount={triangleCount}
              onFontName={onFontName}
              fonts={fonts}
              onPickFontFile={onPickFontFile}
              onRequestSystemFonts={onRequestSystemFonts}
              displayUnit={displayUnit}
              decimalPlaces={decimalPlaces}
            />
          )}
        </>
      )}

      {/* A primitive already has a real Width/Depth/Height in its own
          Dimensions section above — showing it again here as millimetres
          would just be the same number twice. Everything else (a group, an
          edited/combined shape, an import, a Shape Builder result) has no
          parameter to read a size from AT ALL, only this section — which,
          without localSize, could only ever offer a bare percentage of
          nothing in particular. localSize is the compound shape's own
          measured extent (see localMeshBounds in export/stl.ts), in exactly
          the frame a primitive's raw parameter already describes, so it can
          be shown and edited the SAME way: a millimetre field, scale solved
          backwards from what was typed. Falls back to the percentage view
          when there is no mesh yet to measure (still building, or a result
          that evaluated to nothing) — never leaves the section empty. */}
      {(() => {
        const showMm = node.type !== "object" && !!localSize;
        // A primitive already got its own lock toggle next to Dimensions,
        // above — this is the only sizing section anything else (a group,
        // an edit, an import, a Shape Builder result, or a multi-object
        // selection) has, so it needs its own copy there instead.
        const showLockHere = isMulti || node.type !== "object";
        return (
          <>
            <div className="h2-row">
              <h2>{isMulti || showMm ? `Size (${displayUnit})` : "Size (%)"}</h2>
              {showLockHere && (
                <button
                  type="button"
                  className={`lock-icon-btn size-lock ${resizeConstrained ? "locked" : ""}`}
                  onClick={() => onResizeConstrained(!resizeConstrained)}
                  title={resizeConstrained ? "Proportions locked — click to resize each dimension independently" : "Click to lock proportions"}
                >
                  {resizeConstrained ? "🔒" : "🔓"}
                </button>
              )}
            </div>
            {isMulti && selectionBounds && (
              // Same compact 3-column row Position (below) already uses —
              // no slider to give room to here anymore, so there is no
              // reason this needs 3x Position's height. The selection's own
              // combined world box stands in for `localSize`: there is no
              // single node's scale to solve backwards from here, so
              // onResizeSelectionAxis takes the plain millimetre value and
              // does the whole selection's worth of scale/position math
              // itself.
              <div className="triple">
                {WDH_LABELS.map((label, i) => {
                  const currentMm = selectionBounds.max[i] - selectionBounds.min[i];
                  const currentVal = formatLength(currentMm, displayUnit, decimalPlaces);
                  return (
                    <label key={label} className={`axis-${i}`}>
                      <span className="field-label">{label}</span>
                      <MathNumInput
                        className="num"
                        min={0.1}
                        step={displayStep(displayUnit, decimalPlaces)}
                        value={currentVal}
                        onFocus={beginHistoryBatch}
                        onBlur={endHistoryBatch}
                        onCommit={(v) => {
                          if (v <= 0) return;
                          onResizeSelectionAxis?.(i as 0 | 1 | 2, toMillimetres(v, displayUnit));
                        }}
                      />
                    </label>
                  );
                })}
              </div>
            )}
            {!isMulti && showMm && localSize && (
              // Same compact 3-column row Position (below) uses — no slider
              // to give room to anymore (see ParamField.noSlider's own doc
              // comment), so this has no more reason to be 3x Position's
              // height than the primitive Dimensions section or the
              // multi-select Size section do.
              <div className="triple">
                {WDH_LABELS.map((label, i) => {
                  const currentVal = formatLength(localSize[i] * node.scale[i], displayUnit, decimalPlaces);
                  return (
                    <label key={label} className={`axis-${i}`}>
                      <span className="field-label">{label}</span>
                      <MathNumInput
                        className="num"
                        min={0.1}
                        step={displayStep(displayUnit, decimalPlaces)}
                        value={currentVal}
                        onFocus={beginHistoryBatch}
                        onBlur={endHistoryBatch}
                        onCommit={(v) => {
                          if (v <= 0) return;
                          const nextFactor = Math.max(0.0001, toMillimetres(v, displayUnit) / localSize[i]);
                          const scale = resizeConstrained
                            ? ([nextFactor, nextFactor, nextFactor] as Vec3)
                            : (node.scale.map((val, at) => (at === i ? nextFactor : val)) as Vec3);
                          onTransform({ scale });
                        }}
                      />
                    </label>
                  );
                })}
              </div>
            )}
            {!isMulti && !showMm && (
              <div className="triple">
                {AXES.map((axis, i) => (
                  <label key={axis} className={`axis-${i}`}>
                    <span className="field-label">{axis} %</span>
                    <MathNumInput
                      className="num"
                      min={1}
                      max={1000}
                      step={1}
                      value={round(node.scale[i] * 100)}
                      onFocus={beginHistoryBatch}
                      onBlur={endHistoryBatch}
                      onCommit={(v) => {
                        const value = Math.max(0.01, v / 100);
                        const scale = resizeConstrained
                          ? ([value, value, value] as Vec3)
                          : (node.scale.map((v2, at) => (at === i ? value : v2)) as Vec3);
                        onTransform({ scale });
                      }}
                    />
                  </label>
                ))}
              </div>
            )}
          </>
        );
      })()}
      {!isMulti && (
        <>
          <p className="hint">
            {resizeConstrained
              ? "Corner and size edits preserve proportions."
              : "White corners resize width/depth freely; teal middle handles change one axis."}
          </p>

          <h2>Position ({displayUnit})</h2>
          <div className="triple">
            {AXES.map((axis, i) => (
              <label key={axis} className={`axis-${i}`}>
                <span className="field-label">{axis}</span>
                <MathNumInput
                  className="num"
                  step={displayStep(displayUnit, decimalPlaces)}
                  value={formatLength(node.position[i], displayUnit, decimalPlaces)}
                  onFocus={beginHistoryBatch}
                  onBlur={endHistoryBatch}
                  onCommit={(v) => setAxis("position", i, toMillimetres(v, displayUnit))}
                />
              </label>
            ))}
          </div>

          <h2>Rotation (deg)</h2>
          <div className="triple">
            {AXES.map((axis, i) => (
              <label key={axis} className={`axis-${i}`}>
                <span className="field-label">{axis}</span>
                <MathNumInput
                  className="num"
                  step={decimalPlaces === 0 ? 1 : 10 ** -decimalPlaces}
                  value={node.rotation[i].toFixed(decimalPlaces)}
                  onFocus={beginHistoryBatch}
                  onBlur={endHistoryBatch}
                  onCommit={(v) => setAxis("rotation", i, v)}
                />
              </label>
            ))}
          </div>

          <h2>Display</h2>
          <label
            className={`lowpoly-toggle ${globalHideAllLines ? "is-disabled" : ""}`}
            title={
              globalHideAllLines
                ? 'All lines are currently hidden by the global "Hide all lines" setting (top toolbar)'
                : undefined
            }
          >
            <input
              type="checkbox"
              disabled={globalHideAllLines}
              checked={globalHideAllLines || resolveNodeHideLines(node)}
              onChange={(e) => onHideLines(e.target.checked)}
            />
            <span>
              Hide lines on this object
              {globalHideAllLines && (
                <span style={{ opacity: 0.75, fontStyle: "italic", fontSize: "10px", marginLeft: 4 }}>
                  (Global override active)
                </span>
              )}
            </span>
          </label>

          <HingeSection hinge={node.hinge} position={node.position} onHinge={onHinge} onPickPivot={onPickPivot} pickingPivot={pickingPivot} hingeGizmo={hingeGizmo} onHingeGizmo={onHingeGizmo} onSuggestHinge={onSuggestHinge} poseHeight={poseHeight} displayUnit={displayUnit} decimalPlaces={decimalPlaces} />

          <LowPolySection lowPoly={node.lowPoly} onLowPoly={onLowPoly} decimalPlaces={decimalPlaces} />
        </>
      )}
      {isMulti && selectionBounds && (
        // No Rotation section here — a multi-selection has no single
        // rotation to show; each object keeps its own. Position is the
        // selection's shared box centre, editable the same way a single
        // object's is: typing a value moves the WHOLE selection as one
        // rigid body (see Scene.moveSelectionAxis) rather than setting any
        // one object's own position field.
        <>
          <h2>Position ({displayUnit})</h2>
          <div className="triple">
            {AXES.map((axis, i) => (
              <label key={axis} className={`axis-${i}`}>
                <span className="field-label">{axis}</span>
                <MathNumInput
                  className="num"
                  step={displayStep(displayUnit, decimalPlaces)}
                  value={formatLength((selectionBounds.min[i] + selectionBounds.max[i]) / 2, displayUnit, decimalPlaces)}
                  onFocus={beginHistoryBatch}
                  onBlur={endHistoryBatch}
                  onCommit={(v) => onMoveSelectionAxis?.(i as 0 | 1 | 2, toMillimetres(v, displayUnit))}
                />
              </label>
            ))}
          </div>
        </>
      )}

      <button className="danger" onClick={onDelete}>
        {isMulti ? `Delete ${selectedCount} shapes` : "Delete"}
      </button>
    </div>
  );
}

function ImportInfo({
  node,
  onSvgThickness,
  onSimplifyMesh,
  onSmoothMesh,
  onReplaceFile,
  onRestoreBlob,
  displayUnit,
  decimalPlaces,
}: {
  node: Extract<SceneNode, { type: "import" }>;
  onSvgThickness: (mm: number) => void;
  onSimplifyMesh?: (id: string, ratio: number) => Promise<SimplifyResult | void>;
  onSmoothMesh?: (id: string, size: number) => Promise<SimplifyResult | void>;
  onReplaceFile?: (id: string, file: File) => Promise<void>;
  onRestoreBlob?: (id: string, blobId: string, byteSize: number) => void;
  displayUnit: DisplayUnit;
  decimalPlaces: number;
}) {
  const [triangleCount, setTriangleCount] = useState<number | null>(null);
  const [simplifying, setSimplifying] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [largerBlob, setLargerBlob] = useState<{ id: string; byteLength: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    if (!node.svg) {
      getBlob(node.blobId)
        .then((buffer) => {
          if (!active || !buffer) return;
          const count = getStlTriangleCount(buffer);
          setTriangleCount(count);
        })
        .catch(() => {});

      getAllStoredBlobs()
        .then((blobs) => {
          if (!active) return;
          const candidate = blobs
            .filter((b) => b.id !== node.blobId && b.byteLength > node.byteSize * 1.05)
            .sort((a, b) => b.byteLength - a.byteLength)[0];
          setLargerBlob(candidate || null);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [node.blobId, node.byteSize, node.svg]);

  const handleSimplify = async (ratio: number) => {
    if (simplifying || !onSimplifyMesh) return;
    setSimplifying(true);
    setStatusMessage(null);
    try {
      const res = await onSimplifyMesh(node.id, ratio);
      if (res) {
        setTriangleCount(res.trianglesAfter);
        const pct = Math.round(ratio * 100);
        setStatusMessage(
          `✓ Reduced to ${res.trianglesAfter.toLocaleString()} triangles (-${pct}%)`,
        );
      }
    } catch (err: unknown) {
      const e = err as Error;
      setStatusMessage(`Error: ${e?.message || "Failed to simplify mesh"}`);
    } finally {
      setSimplifying(false);
    }
  };

  const handleSmooth = async (size: number) => {
    if (simplifying || !onSmoothMesh) return;
    setSimplifying(true);
    setStatusMessage(null);
    try {
      const res = await onSmoothMesh(node.id, size);
      if (res) {
        setTriangleCount(res.trianglesAfter);
        setStatusMessage(`✓ Smoothed, now ${res.trianglesAfter.toLocaleString()} triangles`);
      }
    } catch (err: unknown) {
      setStatusMessage(`Error: ${(err as Error)?.message || "Failed to smooth mesh"}`);
    } finally {
      setSimplifying(false);
    }
  };

  if (node.svg) {
    const shown = (v: number) => `${formatLength(v, displayUnit, decimalPlaces)} ${displayUnit}`;
    return (
      <>
        <h2>Imported artwork</h2>
        <dl className="readout">
          <dt>File</dt>
          <dd>{node.fileName}</dd>
          <dt>Artboard size</dt>
          <dd>
            {shown(node.svg.width)} × {shown(node.svg.height)}
          </dd>
        </dl>
        <div className="field-row">
          <span className="field-label">Thickness</span>
          <MathNumInput
            className="num"
            min={0.1}
            step={displayStep(displayUnit, decimalPlaces)}
            value={formatLength(node.svg.thickness, displayUnit, decimalPlaces)}
            onFocus={beginHistoryBatch}
            onBlur={endHistoryBatch}
            onCommit={(v) => onSvgThickness(toMillimetres(v, displayUnit))}
            aria-label={`Extrusion thickness in ${displayUnit}`}
          />
        </div>
        <p className="hint">
          Imported at the size its artboard reports, so it matches Illustrator
          1:1. Resize with the handles or Scale; thickness is how far it is
          extruded.
        </p>
      </>
    );
  }
  return (
    <>
      <h2>Imported file</h2>
      <dl className="readout">
        <dt>File</dt>
        <dd>{node.fileName}</dd>
        <dt>Size</dt>
        <dd>{formatBytes(node.byteSize)}</dd>
        {triangleCount !== null && (
          <>
            <dt>Triangles</dt>
            <dd>{triangleCount.toLocaleString()}</dd>
          </>
        )}
      </dl>

      <div className="import-file-actions" style={{ display: "flex", flexDirection: "column", gap: "6px", margin: "10px 0" }}>
        {largerBlob && onRestoreBlob && (
          <button
            type="button"
            className="simplify-btn"
            style={{ borderColor: "#0d9488", color: "#0d9488", background: "#f0fdfa" }}
            onClick={() => {
              onRestoreBlob(node.id, largerBlob.id, largerBlob.byteLength);
              setStatusMessage("✓ Restored original version from storage!");
            }}
            title="Restore original unsimplified mesh found in browser storage"
          >
            ↺ Restore Original Version ({formatBytes(largerBlob.byteLength)})
          </button>
        )}
        <input
          type="file"
          accept=".stl"
          ref={fileInputRef}
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f && onReplaceFile) {
              onReplaceFile(node.id, f);
              setStatusMessage(`✓ Loaded ${f.name}!`);
            }
          }}
        />
        <button
          type="button"
          className="simplify-btn"
          onClick={() => fileInputRef.current?.click()}
          title="Reload the original STL from disk — preserves position, scale and orientation"
        >
          📁 Replace / Reload STL File…
        </button>
      </div>

      <div className="simplify-mesh-card">
        <div className="simplify-mesh-title">
          <span>⚡ Simplify Mesh</span>
        </div>
        <p className="hint" style={{ margin: 0 }}>
          Reduce triangle count to speed up booleans, scene edits, and 3D printing export.
        </p>
        <div className="simplify-actions">
          <button
            type="button"
            className="simplify-btn primary"
            disabled={simplifying || !onSimplifyMesh}
            onClick={() => handleSimplify(0.5)}
            title="Halves the polygon count while preserving detail"
          >
            {simplifying ? "Simplifying…" : "Reduce 50%"}
          </button>
          <button
            type="button"
            className="simplify-btn"
            disabled={simplifying || !onSimplifyMesh}
            onClick={() => handleSimplify(0.75)}
            title="Aggressive reduction (4× fewer triangles), great for dense 3D scans"
          >
            {simplifying ? "Simplifying…" : "Reduce 75%"}
          </button>
        </div>
        <div className="simplify-mesh-title" style={{ marginTop: 8 }}>
          <span>〰 Smooth Mesh</span>
        </div>
        <p className="hint" style={{ margin: 0 }}>
          Rounds off facets and scan roughness, losing small details. Good for a rough shape to build around.
        </p>
        <div className="simplify-actions three">
          {([["Light", 1], ["Medium", 3], ["Strong", 6]] as const).map(([label, size]) => (
            <button
              key={label}
              type="button"
              className="simplify-btn"
              disabled={simplifying || !onSmoothMesh}
              onClick={() => handleSmooth(size)}
              title={`Wears away roughness and detail up to about ${size} mm across`}
            >
              {simplifying ? "Working…" : label}
            </button>
          ))}
        </div>
        {statusMessage && (
          <div className="simplify-status">
            <span>{statusMessage}</span>
          </div>
        )}
        <p className="hint" style={{ margin: "2px 0 0", fontSize: "10px" }}>
          Non-destructive: use Ctrl+Z to undo anytime.
        </p>
      </div>
      <p className="hint">Original geometry is preserved; use Scale to resize it proportionally.</p>
    </>
  );
}

/** Shows or hides the faint outline of the shapes a cut took away. */
function CutterGhostToggle({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="lowpoly-toggle" title="Draws the exact-size parts that were cut away, faintly, while this is selected">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>Show cutter ghost</span>
    </label>
  );
}

function BuildInfo({
  node,
  onClearance,
  showCutterGhost,
  onShowCutterGhost,
}: {
  node: Extract<SceneNode, { type: "build" }>;
  onClearance?: (mm: number) => void;
  showCutterGhost?: boolean;
  onShowCutterGhost?: (on: boolean) => void;
}) {
  const total = (1 << node.sources.length) - 1;
  return (
    <>
      <h2>Built shape</h2>
      <dl className="readout">
        <dt>Built from</dt>
        <dd>{node.sources.map((s) => s.name).join(", ")}</dd>
        <dt>Regions kept</dt>
        <dd>
          {node.keep.length} of {total}
        </dd>
      </dl>
      {onClearance && (
        <label className="field clearance-field">
          <span className="field-label">Clearance (mm)</span>
          <ClearancePresets value={node.clearance ?? 0} onPick={(mm) => onClearance(mm)} />
          <span className="clearance-custom">
            <span className="field-label clearance-custom-label">Custom</span>
            <MathNumInput
              className="num"
              min={0}
              step={0.05}
              value={Math.round((node.clearance ?? 0) * 1000) / 1000}
              onFocus={beginHistoryBatch}
              onBlur={endHistoryBatch}
              onCommit={(v) => onClearance(Number.isFinite(v) ? Math.max(0, v) : 0)}
            />
          </span>
          <span className="hint">
            The regions that were taken out grow by this much in every direction, so what was kept pulls back from them and a printed part fits. 0 cuts the exact region.
          </span>
        </label>
      )}
      {onShowCutterGhost && <CutterGhostToggle checked={!!showCutterGhost} onChange={onShowCutterGhost} />}
      <p className="hint">
        The shapes it was built from are frozen inside it, so its dimensions are
        no longer editable — move, rotate and scale still apply.
      </p>
    </>
  );
}

function EditInfo({
  node,
  error,
  onPruneDeadOps,
}: {
  node: Extract<SceneNode, { type: "edit" }>;
  error: string | null;
  onPruneDeadOps: () => void;
}) {
  const baseLabel = isGroup(node.base)
    ? "Combined shape"
    : node.base.type === "build"
    ? "Built shape"
    : PRIMITIVES[node.base.kind].label;
  return (
    <>
      <h2>Edited shape</h2>
      <dl className="readout">
        <dt>Built from</dt>
        <dd>{baseLabel}</dd>
        <dt>Geometry edits</dt>
        <dd>{node.ops.length}</dd>
      </dl>
      <p className="hint">
        Geometry modifiers are replayed after the original shape. Its dimensions remain editable;
        if a change makes a modifier invalid, the previous valid result is retained.
      </p>
      {error && !error.includes("could not be rebuilt reliably") && (
        <>
          <button className="danger" onClick={onPruneDeadOps}>
            Remove broken edit
          </button>
          <p className="hint">
            One or more edits can no longer find their face or edge, or would create invalid
            geometry. This removes only those broken edits; valid fillets, chamfers and push/pulls
            remain in place.
          </p>
        </>
      )}
    </>
  );
}

/** One editable number on an edit: which field, its label, and its limits. */
interface OpField {
  label: string;
  mm: number;
  min?: number;
  set: (mm: number) => EditOp;
}

/** A plain-language name for an edit, as the History panel would say it. */
function opTitle(op: EditOp): string {
  switch (op.kind) {
    case "fillet":
      return op.face ? "Round face border" : `Round ${op.points && op.points.length > 1 ? `${op.points.length} edges` : "edge"}`;
    case "chamfer":
      return op.face ? "Bevel face border" : `Bevel ${op.points && op.points.length > 1 ? `${op.points.length} edges` : "edge"}`;
    case "shell":
      return "Hollow";
    case "resizeFace":
      return "Resize face";
    case "offsetExtrude":
      return "Offset & extrude";
    default:
      return "Push/Pull";
  }
}

/** The numbers an edit was made with that can be changed afterwards. */
function opFields(op: EditOp): OpField[] {
  switch (op.kind) {
    case "fillet":
    case "chamfer":
      return [{ label: op.kind === "fillet" ? "Radius" : "Size", mm: op.distance, min: 0.1, set: (mm) => ({ ...op, distance: mm }) }];
    case "shell": {
      const fields: OpField[] = [
        { label: "Wall", mm: op.thickness, min: 0.1, set: (mm) => ({ ...op, thickness: mm }) },
        { label: "Bottom", mm: op.bottomThickness ?? op.thickness, min: 0, set: (mm) => ({ ...op, bottomThickness: mm }) },
      ];
      if (op.rim) {
        const rim = op.rim;
        fields.push(
          { label: rim.kind === "ledge" ? "Ledge width" : "Lip width", mm: rim.width, min: 0.1, set: (mm) => ({ ...op, rim: { ...rim, width: mm } }) },
          { label: rim.kind === "ledge" ? "Ledge depth" : "Lip depth", mm: rim.depth, min: 0.1, set: (mm) => ({ ...op, rim: { ...rim, depth: mm } }) },
        );
      }
      return fields;
    }
    case "resizeFace":
      // A handle-drag resize stores a 2D stretch, not one number.
      return op.stretch ? [] : [{ label: "Offset", mm: op.offset, set: (mm) => ({ ...op, offset: mm }) }];
    case "offsetExtrude":
      return [
        { label: "Inset", mm: op.inset, set: (mm) => ({ ...op, inset: mm }) },
        { label: "Height", mm: op.height, set: (mm) => ({ ...op, height: mm }) },
      ];
    default:
      return [{ label: "Distance", mm: op.distance, set: (mm) => ({ ...op, distance: mm }) }];
  }
}

/**
 * The edits on an edited shape, oldest first, each with the numbers it was
 * made with — so a fillet radius or a wall thickness can be changed after the
 * fact instead of undoing everything since. A change is checked by replaying
 * the whole list before it is kept (see onChangeOps in the app), because a
 * bigger radius can take away a face a later edit was anchored to.
 */
function EditOpsList({
  ops,
  pending,
  displayUnit,
  decimalPlaces,
  onChangeOps,
}: {
  ops: EditOp[];
  pending: boolean;
  displayUnit: DisplayUnit;
  decimalPlaces: number;
  onChangeOps: (ops: EditOp[], label: string) => void;
}) {
  return (
    <section className="edit-ops">
      <h2>Edits{pending && <span className="status-pill busy edit-ops-busy">Rebuilding…</span>}</h2>
      <ol className="edit-ops-list">
        {ops.map((op, index) => {
          const title = opTitle(op);
          const fields = opFields(op);
          return (
            <li key={index} className="edit-op">
              <div className="edit-op-head">
                <span className="edit-op-title">{index + 1}. {title}</span>
                <button
                  type="button"
                  className="edit-op-remove"
                  title={`Remove this ${title.toLowerCase()} edit`}
                  aria-label={`Remove edit ${index + 1}: ${title}`}
                  onClick={() => onChangeOps(ops.filter((_, i) => i !== index), `Remove ${title.toLowerCase()}`)}
                >×</button>
              </div>
              {fields.length > 0 ? (
                <div className="edit-op-fields">
                  {fields.map((field) => (
                    <label key={field.label}>
                      <span className="field-label">{field.label} ({displayUnit})</span>
                      <MathNumInput
                        className="num"
                        min={field.min === undefined ? undefined : fromMillimetres(field.min, displayUnit)}
                        step={displayStep(displayUnit, decimalPlaces)}
                        value={formatLength(field.mm, displayUnit, decimalPlaces)}
                        onCommit={(v) => {
                          const mm = toMillimetres(v, displayUnit);
                          if (Math.abs(mm - field.mm) < 1e-9) return;
                          const next = ops.slice();
                          next[index] = field.set(mm);
                          onChangeOps(next, `Change ${title.toLowerCase()} ${field.label.toLowerCase()}`);
                        }}
                      />
                    </label>
                  ))}
                </div>
              ) : (
                <p className="hint">Resized with the handles — no single value to change.</p>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Which scale axis (or axes) each dimension field draws its size along, in
 * world space — see makePrimitive() in kernel/shape.ts for the geometry this
 * mirrors. A field absent here (fillet, angles, triangle side lengths that
 * aren't axis-aligned) always reads/writes its raw base parameter, unchanged.
 *
 * Fields naming more than one axis (a radius shared by X and Y, or a
 * sphere's radius shared by all three) can only be shown/edited as a single
 * resolved size while those axes still match — once a shape has been
 * distorted non-uniformly along them, there is no one number that describes
 * it, so the field falls back to its raw base value.
 */
const DIM_AXES: Partial<Record<PrimitiveKind, Record<string, number[]>>> = {
  box: { width: [0], depth: [1], height: [2] },
  cylinder: { radius: [0, 1], height: [2] },
  sphere: { radius: [0, 1, 2] },
  cone: { bottomRadius: [0, 1], topRadius: [0, 1], height: [2] },
  triangle: { thickness: [2] },
  torus: { radius: [0, 1], tubeRadius: [0, 1, 2] },
  pyramid: { radius: [0, 1], height: [2] },
  wedge: { width: [0], length: [1], height: [2] },
  polygonPrism: { radius: [0, 1], height: [2] },
  hemisphere: { radius: [0, 1, 2] },
  capsule: { radius: [0, 1], height: [2] },
  tube: { radius: [0], radiusY: [1], height: [2] },
  paraboloid: { radius: [0, 1], height: [2] },
  text: { size: [0, 1] },
  connector: { width: [0], length: [1, 2], height: [2], thickness: [1], radius: [0, 1], outerRadius: [0, 1], innerRadius: [0, 1] },
  star: { outerRadius: [0, 1], height: [2] },
  tray: { width: [0], depth: [1], height: [2] },
  ellipsoid: { radiusX: [0], radiusY: [1], radiusZ: [2] },
  hinge: { leafWidth: [0], length: [1], leafThickness: [2] },
};

function ObjectParams({
  node,
  onResetParams,
  resizeConstrained = false,
  onResizeConstrained,
  onParam,
  onTransform,
  onDuplicateWithParams,
  onCreateMatchingThreadPart,
  onText,
  onEditSketch,
  triangleCount = null,
  onFontName,
  fonts,
  onPickFontFile,
  onRequestSystemFonts,
  displayUnit,
  decimalPlaces,
}: {
  node: Extract<SceneNode, { type: "object" }>;
  onEditSketch?: () => void;
  triangleCount?: number | null;
  onResetParams: () => void;
  resizeConstrained?: boolean;
  onResizeConstrained: (value: boolean) => void;
  onParam: (key: string, value: number) => void;
  onTransform: (patch: { position?: Vec3; rotation?: Vec3; scale?: Vec3 }) => void;
  onDuplicateWithParams?: (params: Record<string, number>, overrides?: Partial<ObjectNode>) => void;
  onCreateMatchingThreadPart?: () => void;
  onText?: (text: string) => void;
  onFontName?: (fontName: string) => void;
  fonts?: LocalFontData[] | null;
  onPickFontFile?: () => void;
  onRequestSystemFonts?: () => void;
  displayUnit: DisplayUnit;
  decimalPlaces: number;
}) {
  const def = PRIMITIVES[node.kind];
  const fields = visibleFields(def, node.params).filter((f) => f.key !== "mode" &&
    !(node.kind === "skadisBin" && ((f.key === "dividerHeight" && !node.params.dividerLayout) ||
      (f.key === "spacing" && node.params.hookStyle === 2))) &&
    !(node.kind === "skadisBin" && node.params.sideProfile === 0 &&
      ["frontMode", "frontHeight", "frontPercent"].includes(f.key)));
  const axesByKey = DIM_AXES[node.kind] ?? {};

  let solvedTriangle: TriangleSolution | null = null;
  if (node.kind === "triangle") {
    try {
      solvedTriangle = solveScaledTriangle(node.params, node.scale);
    } catch {
      solvedTriangle = null;
    }
  }

  return (
    <>
      {node.kind === "sketch" && (
        <div className="sketch-inspector-block">
          <h2>Sketch</h2>
          <p className="sketch-inspector-summary">
            {(node.sketch?.paths ?? []).filter((p) => p.closed).length} closed
            {" "}{(node.sketch?.paths ?? []).filter((p) => p.closed).length === 1 ? "shape" : "shapes"},
            {" "}{(node.sketch?.paths ?? []).reduce((n, p) => n + p.anchors.length, 0)} anchors
          </p>
          <button type="button" className="primary" onClick={() => onEditSketch?.()}>Edit sketch…</button>
          <SketchQuality
            value={node.params.curveSegments ?? 16}
            onChange={(segments) => onParam("curveSegments", segments)}
            revolveSegments={node.params.revolveSegments ?? 48}
            onRevolveSegments={(segs) => onParam("revolveSegments", segs)}
            triangles={triangleCount}
            isRevolve={(node.params.revolve ?? 0) >= 0.5}
          />
        </div>
      )}
      {node.kind === "text" && (
        <div className="text-inspector-block" style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "8px" }}>
          <h2>Text & Font</h2>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <span className="field-label">Text</span>
            <input
              className="name"
              style={{ width: "100%", boxSizing: "border-box" }}
              type="text"
              value={node.text ?? "TEXT"}
              onFocus={beginHistoryBatch}
              onBlur={endHistoryBatch}
              onChange={(e) => onText?.(e.target.value)}
              placeholder="Enter text…"
              aria-label="3D text string"
            />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <span className="field-label">Font</span>
            <select
              className="num"
              style={{ width: "100%", boxSizing: "border-box", textAlign: "left", padding: "6px 8px" }}
              value={node.fontName ?? "Default"}
              onFocus={() => onRequestSystemFonts?.()}
              onClick={() => onRequestSystemFonts?.()}
              onChange={(e) => {
                if (e.target.value === "__pick_file__") {
                  onPickFontFile?.();
                } else {
                  onFontName?.(e.target.value);
                }
              }}
            >
              <option value="Default">Default (Roboto Bold)</option>
              {fonts && fonts.map((f, i) => (
                <option key={`${f.postscriptName}-${i}`} value={f.fullName || f.family}>
                  {f.fullName || f.family}
                </option>
              ))}
              <option value="__pick_file__">+ Load font file (.ttf, .otf)…</option>
            </select>
          </div>
        </div>
      )}
      {node.kind === "triangle" && (
        <>
          <h2>Triangle definition</h2>
          <div className="triangle-mode" role="group" aria-label="Triangle definition method">
            {[
              [TRI_BY_SIDES, "3 sides"],
              [TRI_BY_SIDE_ANGLE, "2 sides + angle"],
              [TRI_BY_ANGLES, "Corner angles"],
            ].map(([value, label]) => (
              <button
                key={value}
                className={node.params.mode === value ? "on" : ""}
                onClick={() => onParam("mode", value as number)}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="hint triangle-hint">
            {node.params.mode === TRI_BY_SIDES
              ? "Set all three side lengths."
              : node.params.mode === TRI_BY_SIDE_ANGLE
                ? "Set the base, left side, and the angle between them."
                : "Set the base and corner angles; the total stays at 180°."}
          </p>
        </>
      )}
      {node.kind === "connector" && onDuplicateWithParams && (
        <div className="connector-pair">
          <button
            type="button"
            className="connector-pair-btn"
            onClick={() => {
              const nextFit = node.params.fit === 1 ? 0 : 1;
              onDuplicateWithParams(
                { fit: nextFit },
                nextFit === 1 ? { isHole: true } : { isHole: false },
              );
            }}
          >
            ⧉ Create matching {node.params.fit === 1 ? "Plug (Solid)" : "Socket (Hole Cut)"}
          </button>
          <p className="hint">
            {node.params.fit === 1
              ? "Creates a solid plug at this exact mating position."
              : "Creates an overlapping socket hole with print clearance, ready to subtract / cut into your mating part."}
          </p>
        </div>
      )}
      {(node.kind === "threadedRod" || node.kind === "threadedNut") && onCreateMatchingThreadPart && (
        <div className="connector-pair">
          <button type="button" className="connector-pair-btn" onClick={onCreateMatchingThreadPart}>
            ⧉ Create matching {node.kind === "threadedRod" ? "nut" : "bolt"}
          </button>
          <p className="hint">Copies the same standard size and pitch automatically.</p>
        </div>
      )}
      <div className="h2-row">
        {/* Length fields here carry no unit of their own (angles and counts
            label themselves), so the heading says which unit they are in —
            the same way Position and Rotation already do. */}
        <h2>Dimensions ({displayUnit})</h2>
        <div className="h2-actions">
          {node.kind === "tube" && (
            <button
              type="button"
              className="lock-icon-btn diameter-mode-btn"
              onClick={() => onParam("diameterMode", (node.params.diameterMode ?? 0) >= 0.5 ? 0 : 1)}
              title={(node.params.diameterMode ?? 0) >= 0.5
                ? "Diameters measure the hole. Click to measure the outside instead."
                : "Diameters measure the outside. Click to measure the hole instead."}
            >
              {(node.params.diameterMode ?? 0) >= 0.5 ? "Inner Ø" : "Outer Ø"}
            </button>
          )}
          <button
            type="button"
            className="lock-icon-btn reset-shape-btn"
            onClick={onResetParams}
            title="Reset shape settings"
            aria-label="Reset shape settings"
          >
            ↺
          </button>
          <button
            type="button"
            className={`lock-icon-btn size-lock ${resizeConstrained ? "locked" : ""}`}
            onClick={() => onResizeConstrained(!resizeConstrained)}
            title={resizeConstrained ? "Proportions locked — click to resize each dimension independently" : "Click to lock proportions"}
          >
            {resizeConstrained ? "🔒" : "🔓"}
          </button>
        </div>
      </div>
      {node.kind === "skadisBin" && (() => {
        const bin = binLayout(node.params);
        const scaled = node.scale.some((v) => Math.abs(v - 1) > 1e-6);
        return (
          <div className="skadis-summary">
            {bin.dividerLayout === 4 ? (
              <>
                <strong>Main opening {bin.compartment.toFixed(1)} x {bin.innerDepth.toFixed(1)} mm</strong>
                <span>Pocket {bin.pocketWidth} mm + divider {bin.wall} mm</span>
                <strong>Overall width {bin.width.toFixed(1)} mm</strong>
                {bin.width > 240 && <span>Check the build plate width before printing.</span>}
              </>
            ) : <strong>Inside {bin.innerWidth.toFixed(1)} x {bin.innerDepth.toFixed(1)} mm</strong>}
            <span>{bin.columns * bin.gridRows === 1 ? "Single compartment" : bin.columns + " across, " + bin.gridRows + " deep"}</span>
            <span>Front {bin.front.toFixed(1)} mm · Back {bin.height} mm</span>
            {bin.count ? (
              <>
                <span>{bin.rows} × {bin.count} = {bin.rows * bin.count} {bin.clip ? "T-clips" : bin.hookStyle === 1 ? "rounded hooks" : "classic hooks"}</span>
                <span>40 mm between rows · {bin.spacing} mm across</span>
              </>
            ) : <span>Flat back</span>}
            {bin.clip && <strong>Experimental T-clips print beside the container. Fit and load capacity are untested.</strong>}
            {bin.accessStyle === 1 && bin.lowFront >= bin.front && <span>Set Low front height below the profile front to open it.</span>}
            {bin.hookStyle === 0 && (
              <button type="button" onClick={() => onParam("hookStyle", 1)}
                title="Keep the container dimensions and hook positions">
                Switch classic hooks to rounded
              </button>
            )}
            {bin.count > 0 && (bin.count < bin.hooks || bin.rows < bin.rowsRequested) &&
              <span>Hook count limited to fit the back.</span>}
            {scaled && <strong>Scaled model. Reset scale to 100% for these dimensions and SKÅDIS fit.</strong>}
            <button type="button" disabled={scaled} onClick={() => onParam("q200Size", 1)}
              title="186 × 76 mm opening, 145 mm high, two rows of three hooks">
              Size for SkyRC Q200 · 6 hooks
            </button>
            <span>Edit dimensions here to keep the hook spacing. Test fit before loading.</span>
          </div>
        );
      })()}
      {groupDimensionFields(fields.map((f) => {
        if (node.kind === "skadisBin" && node.params.dividerLayout === 4 && f.key === "width") {
          f = { ...f, label: "Main width" };
        }
        if (node.kind === "skadisBin" && node.params.hookStyle === 3 && f.key === "hooks") {
          f = { ...f, label: "Clips per row" };
        }
        if (node.kind === "skadisBin" && f.key === "frontHeight") {
          f = { ...f, max: node.params.height };
        }
        if (node.kind === "skadisBin" && f.key === "rows") {
          const bin = binLayout(node.params);
          return {
            field: f,
            el: (
              <label key={f.key} className="skadis-rows">
                {bin.clip ? "Clip rows" : "Hook rows"}
                <select value={bin.rowsRequested} onChange={e => onParam("rows", Number(e.target.value))}>
                  {Array.from({ length: 6 }, (_, i) => (
                    <option key={i} value={i + 1} disabled={i >= bin.maxRows}>
                      {i + 1}{i >= bin.maxRows ? " (needs " + ((bin.clip ? 22 + bin.base : 24) + 40 * i) + " mm height)" : ""}
                    </option>
                  ))}
                </select>
              </label>
            ),
          };
        }
        let base = node.params[f.key] ?? 0;
        if (node.kind === "skadisBin" && f.key === "frontHeight") base = Math.min(base, f.max);
        const displayScale = f.displayScale ?? 1;
        // A round tube stores radiusY as 0 ("same as X"); show the real size.
        if (node.kind === "tube" && f.key === "radiusY" && !(base > 0)) base = node.params.radius ?? 0;
        if ((node.kind === "cylinder" || node.kind === "cone") && f.key === "sides" && node.params.sides == null) {
          base = 48;
        }
        // Bins saved before dividers and wall patterns existed lack those
        // params; show what the kernel builds them with, not 0.
        if (node.kind === "tray" && node.params[f.key] == null) base = def.defaults[f.key] ?? 0;
        if (node.kind === "triangle" && f.key === "cornerSteps" && node.params.cornerSteps == null) base = 32;
        if (node.kind === "pyramid" && f.key === "cornerSteps" && node.params.cornerSteps == null) base = 24;
        if (node.kind === "wedge" && f.key === "cornerSteps" && node.params.cornerSteps == null) base = 24;
        if (node.kind === "polygonPrism" && f.key === "cornerSteps" && node.params.cornerSteps == null) base = 24;
        if (node.kind === "star" && f.key === "cornerSteps" && node.params.cornerSteps == null) base = 24;
        if (node.kind === "threadedNut" && f.key === "cornerSteps" && node.params.cornerSteps == null) base = 16;
        if (node.kind === "threadedNut" && f.key === "fit" && node.params.fit == null) base = 1;
        if (node.kind === "threadedNut" && f.key === "clearance" && (node.params.fit ?? 1) < 3) {
          base = (node.params.fit ?? 1) === 0 ? 0.2 : (node.params.fit ?? 1) === 1 ? 0.3 : 0.4;
        }
        if (node.kind === "paraboloid" && f.key === "surfaceSteps" && node.params.surfaceSteps == null) base = 32;
        if (node.kind === "hemisphere" && f.key === "surfaceSteps" && node.params.surfaceSteps == null) base = 24;
        // Surface the old shared-radius value through the new independent
        // controls when opening a design saved before the split.
        if (node.params[f.key] == null && node.params.fillet != null) {
          if (node.kind === "triangle" && ["leftFillet", "rightFillet", "apexFillet"].includes(f.key)) {
            base = node.params.fillet;
          } else if (node.kind === "wedge" && (f.key === "topFillet" || f.key === "bottomFillet")) {
            base = node.params.fillet;
          } else if (node.kind === "star" && (f.key === "outerFillet" || f.key === "innerFillet")) {
            base = node.params.fillet;
          } else if (
            (node.kind === "cylinder" || node.kind === "cone") &&
            (f.key === "topFillet" || f.key === "bottomFillet")
          ) {
            const legacyPosition = node.params.filletPosition ?? (node.kind === "cylinder" ? 2 : 1);
            const applies = f.key === "topFillet" ? legacyPosition !== 1 : legacyPosition !== 0;
            if (applies) base = node.params.fillet;
          }
        }
        if (solvedTriangle) {
          if (f.key === "base") base = solvedTriangle.sides.base;
          else if (f.key === "sideLeft") base = solvedTriangle.sides.left;
          else if (f.key === "sideRight") base = solvedTriangle.sides.right;
          else if (f.key === "angleLeft") base = solvedTriangle.angles.left;
          else if (f.key === "angleRight") base = solvedTriangle.angles.right;
          else if (f.key === "angleApex") base = solvedTriangle.angles.apex;
        }

        const isAngleField =
          node.kind === "triangle" &&
          (f.key === "angleLeft" || f.key === "angleRight" || f.key === "angleApex");
        let lockKey: string | null = null;
        let dotColorClass: string | undefined;
        if (isAngleField) {
          if (f.key === "angleLeft") {
            lockKey = "lockAngleLeft";
            dotColorClass = "dot-0";
          } else if (f.key === "angleRight") {
            lockKey = "lockAngleRight";
            dotColorClass = "dot-1";
          } else if (f.key === "angleApex") {
            lockKey = "lockAngleApex";
            dotColorClass = "dot-2";
          }
        }
        if (node.kind === "triangle") {
          if (f.key === "leftFillet") dotColorClass = "dot-0";
          else if (f.key === "rightFillet") dotColorClass = "dot-1";
          else if (f.key === "apexFillet") dotColorClass = "dot-2";
        }

        const isLocked = lockKey ? !!node.params[lockKey] : false;
        const lockedCount =
          node.kind === "triangle"
            ? (node.params.lockAngleLeft ? 1 : 0) +
              (node.params.lockAngleRight ? 1 : 0) +
              (node.params.lockAngleApex ? 1 : 0)
            : 0;
        const lockDisabled = isAngleField && !isLocked && lockedCount >= 2;
        const isConstrained3rdAngle = isAngleField && !isLocked && lockedCount === 2;

        // Tube wall: locked (the default) keeps the wall when the tube is
        // resized; unlocked lets it grow with the tube.
        const isWallField = node.kind === "tube" && f.key === "wallThickness";
        const wallLocked = (node.params.wallGrows ?? 0) < 0.5;
        const fieldLockable = isAngleField || isWallField;
        const fieldLocked = isWallField ? wallLocked : isLocked;
        const onToggleLock = isWallField
          ? () => onParam("wallGrows", wallLocked ? 1 : 0)
          : lockKey
            ? () => onParam(lockKey!, isLocked ? 0 : 1)
            : undefined;
        const lockTitles = isWallField
          ? {
              locked: "Wall stays this thickness when the tube is resized. Click to let it grow with the tube.",
              unlocked: "Wall grows with the tube when it is resized. Click to keep it this thickness.",
            }
          : undefined;

        const axes = axesByKey[f.key];
        // Width, Depth, Height and the like each run along one axis and take
        // its colour. A radius spans two or three at once, so it takes none —
        // painting it one of them would claim a direction it does not have.
        const singleAxis = axes?.length === 1 ? (axes[0] as 0 | 1 | 2) : undefined;
        const uniform = !!axes && axes.every((a) => Math.abs(node.scale[a] - node.scale[axes[0]]) < 1e-9);
        // A corner radius has to turn through the shape, so it can never
        // exceed half the smallest side; past that OCCT refuses and the
        // corners simply stay sharp. The slider ran to a flat 500 whatever
        // the box was, so nearly all of its travel did nothing — reported as
        // "after about 50 the corners cannot be rounded anymore", which is
        // exactly half of a 100mm side.
        const isCornerRadius = [
          "fillet", "topFillet", "bottomFillet", "leftFillet", "rightFillet", "apexFillet",
          "outerFillet", "innerFillet",
          "outerTopFillet", "outerBottomFillet", "innerTopFillet", "innerBottomFillet",
        ].includes(f.key);
        const physicalCornerMax = isCornerRadius ? filletLimit(node, f.step, f.key) : 0;
        // Keep a slider's last stop on the same grid as the value shown to the
        // user. For example, a geometric limit of 0.45 cm with one decimal
        // place must end at 0.4 cm; otherwise the final sliver of track can
        // never be reached by its 0.1 cm steps.
        const visibleCornerStep = displayStep(displayUnit, decimalPlaces);
        const alignedCornerMax = isCornerRadius
          ? toMillimetres(
              Math.floor((fromMillimetres(physicalCornerMax, displayUnit) + 1e-9) / visibleCornerStep) *
                visibleCornerStep,
              displayUnit,
            )
          : 0;
        const shown = isCornerRadius ? { ...f, max: alignedCornerMax } : f;
        const displayField = displayScale === 1
          ? shown
          : {
              ...shown,
              min: shown.min * displayScale,
              max: shown.max * displayScale,
              step: shown.step * displayScale,
            };
        // The kernel caps a corner radius at what the current size can take
        // (filletLimit here, and makePrimitive's own clamp when it builds).
        // Resizing a box smaller therefore shrinks the radius it really uses
        // while the stored number stays where it was, so the panel ends up
        // claiming a 4 mm round on a shape that only has 3. Show the radius
        // the shape actually has. The stored value is deliberately left
        // alone: grow the box again and the radius originally asked for
        // comes back, which is what makes resizing non-destructive.
        const shownValue = (isCornerRadius ? Math.min(base, shown.max) : base) * displayScale;
        // A tube can have its diameters measure the hole instead of the
        // outside. The stored radius stays the outer one; only what the
        // fields show and accept is converted.
        const tubeInner = node.kind === "tube" && (node.params.diameterMode ?? 0) >= 0.5;
        const tubeWall = node.params.wallThickness ?? 3;
        if (tubeInner && (f.key === "radius" || f.key === "radiusY")) {
          const idx = f.key === "radius" ? 0 : 1;
          const k = node.scale[idx];
          return {
            field: displayField,
            el: (
              <Field
                key={f.key}
                field={{ ...displayField, label: `Inner diameter ${idx === 0 ? "X" : "Y"}` }}
                value={round(Math.max(0, 2 * (base - tubeWall) * k))}
                axis={singleAxis}
                onChange={(v) => {
                  if (!Number.isFinite(v) || v <= 0) return;
                  onParam(f.key, v / (2 * k) + tubeWall);
                  if (node.scale.some((s) => Math.abs(s - 1) > 1e-4)) onTransform({ scale: [1, 1, 1] });
                }}
                displayUnit={displayUnit}
                decimalPlaces={decimalPlaces}
                isLength
              />
            ),
          };
        }
        // In inner mode the hole is what the user set, so a thicker wall
        // grows outward instead of eating into it.
        const wallOnChange = tubeInner && f.key === "wallThickness"
          ? (v: number) => {
              const wall = Math.max(0.05, v);
              const delta = wall - tubeWall;
              onParam("wallThickness", wall);
              onParam("radius", node.params.radius + delta);
              if ((node.params.radiusY ?? 0) > 0) onParam("radiusY", node.params.radiusY + delta);
            }
          : null;
        if (!axes || !uniform || base <= 0) {
          return {
            field: displayField,
            el: (
              <Field
                key={f.key}
                field={displayField}
                value={shownValue}
                lockable={fieldLockable}
                locked={fieldLocked}
                lockTitles={lockTitles}
                onToggleLock={onToggleLock}
                lockDisabled={lockDisabled}
                disabled={isConstrained3rdAngle || (node.kind === "threadedNut" && f.key === "clearance" && (node.params.fit ?? 1) !== 3)}
                dotColorClass={dotColorClass}
                axis={singleAxis}
                onChange={wallOnChange ?? ((v) => onParam(f.key, Math.min(v / displayScale, shown.max)))}
                displayUnit={displayUnit}
                decimalPlaces={decimalPlaces}
                screwHoleIcon={node.kind === "screwHole" && SCREW_HOLE_COMPACT_KEYS.has(f.key)}
                springIcon={node.kind === "spring" && SPRING_COMPACT_KEYS.has(f.key)}
                isLength={!shown.options && shown.suffix !== "°" && shown.suffix !== "%" && !["sides", "points", "cornerSteps", "surfaceSteps", "teeth", "ballCount", "turns", "dividersX", "dividersY", "columns", "rows", "hooks", "profileSteps", "gridRows", "curveSegments"].includes(shown.key)}
              />
            ),
          };
        }
        const factor = node.scale[axes[0]];
        const currentVal = round(base * factor * displayScale);
        const maxVal = Math.max(displayField.max, Math.ceil(currentVal / 50) * 50);
        return {
          field: displayField,
          el: (
            <Field
              key={f.key}
              field={{
                ...displayField,
                min: displayField.min,
                max: maxVal,
                step: displayField.step,
              }}
              value={currentVal}
              lockable={fieldLockable}
              locked={fieldLocked}
              lockTitles={lockTitles}
              onToggleLock={onToggleLock}
              lockDisabled={lockDisabled}
              axis={singleAxis}
              onChange={(v) => {
                const internalValue = v / displayScale;
                if (!Number.isFinite(internalValue) || internalValue <= 0) return;
                if (node.kind === "triangle" && (node.params.lockAngleLeft || node.params.lockAngleRight || node.params.lockAngleApex)) {
                  const nextFactor = Math.max(0.0001, internalValue / base);
                  const scale = (resizeConstrained || f.key === "base")
                    ? ([nextFactor, nextFactor, resizeConstrained ? nextFactor : node.scale[2]] as Vec3)
                    : (node.scale.map((val, at) => (axes.includes(at) ? nextFactor : val)) as Vec3);
                  onTransform({ scale });
                  return;
                }
                if (resizeConstrained && axesByKey) {
                  const ratio = v / Math.max(0.001, currentVal);
                  for (const k of Object.keys(axesByKey)) {
                    if (k !== f.key && node.params[k] !== undefined) {
                      onParam(k, round(node.params[k] * ratio));
                    }
                  }
                }
                onParam(f.key, internalValue);
                if (node.scale.some((s) => Math.abs(s - 1) > 1e-4)) {
                  onTransform({ scale: [1, 1, 1] });
                }
              }}
              displayUnit={displayUnit}
              decimalPlaces={decimalPlaces}
              screwHoleIcon={node.kind === "screwHole" && SCREW_HOLE_COMPACT_KEYS.has(f.key)}
              springIcon={node.kind === "spring" && SPRING_COMPACT_KEYS.has(f.key)}
              isLength={!f.options && f.suffix !== "°" && f.suffix !== "%" && !["sides", "points", "cornerSteps", "surfaceSteps", "teeth", "ballCount", "turns", "dividersX", "dividersY", "columns", "rows", "hooks", "profileSteps", "gridRows", "curveSegments"].includes(f.key)}
            />
          ),
        };
      }), node.kind === "screwHole", node.kind === "spring", false,
        node.kind === "skadisBin" ? binLayout(node.params) : undefined)}
      {node.kind === "triangle" && (
        <TriangleReadout params={node.params} scale={node.scale} displayUnit={displayUnit} />
      )}
    </>
  );
}

/**
 * Shows whichever representation the current mode does not let you type
 * directly. For a gusset you usually need to read off the value you did not enter.
 */
function TriangleReadout({
  params,
  scale = [1, 1, 1],
  displayUnit,
}: {
  params: Record<string, number>;
  scale?: Vec3;
  displayUnit: DisplayUnit;
}) {
  let solved: TriangleSolution;
  try {
    solved = solveScaledTriangle(params, scale);
  } catch {
    return null; // the invalid-shape banner already explains why
  }

  const deg = (n: number) => `${fmt(n)}°`;
  // Read out in the unit the rest of the panel uses. These were always
  // labelled mm, so with inches selected the sides you did not type came back
  // in a different unit from the ones you did.
  const mm = (n: number) => `${fmt(fromMillimetres(n, displayUnit))} ${displayUnit}`;

  const isScaled =
    Math.abs((scale[0] ?? 1) - 1) > 1e-4 || Math.abs((scale[1] ?? 1) - 1) > 1e-4;

  let rows: [string, string][];
  if (params.mode === TRI_BY_ANGLES) {
    rows = isScaled
      ? [
          ["Left corner", deg(solved.angles.left)],
          ["Right corner", deg(solved.angles.right)],
          ["Apex corner", deg(solved.angles.apex)],
          ["Left side", mm(solved.sides.left)],
          ["Right side", mm(solved.sides.right)],
        ]
      : [
          ["Left side", mm(solved.sides.left)],
          ["Right side", mm(solved.sides.right)],
          ["Apex corner", deg(solved.angles.apex)],
        ];
  } else if (params.mode === TRI_BY_SIDE_ANGLE) {
    rows = isScaled
      ? [
          ["Left corner", deg(solved.angles.left)],
          ["Right corner", deg(solved.angles.right)],
          ["Apex corner", deg(solved.angles.apex)],
          ["Left side", mm(solved.sides.left)],
          ["Right side", mm(solved.sides.right)],
        ]
      : [
          ["Right side", mm(solved.sides.right)],
          ["Right corner", deg(solved.angles.right)],
          ["Apex corner", deg(solved.angles.apex)],
        ];
  } else {
    rows = [
      ["Left corner", deg(solved.angles.left)],
      ["Right corner", deg(solved.angles.right)],
      ["Apex corner", deg(solved.angles.apex)],
    ];
  }

  return (
    <>
      <h2>Derived</h2>
      <dl className="readout">
        {rows.map(([k, v]) => (
          <Fragment key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </Fragment>
        ))}
        <dt>Area</dt>
        <dd>{fmt(fromMillimetres(fromMillimetres(solved.area, displayUnit), displayUnit))} {displayUnit}²</dd>
      </dl>
    </>
  );
}

/**
 * Packs consecutive precise-dimension fields (noSlider — see ParamField's
 * own doc comment) into the same compact 3-column row Position/Rotation
 * already use, instead of each sitting in its own full-width, two-line
 * Field block. A run of one is left alone — a single lone box floating in
 * an otherwise-empty 3-column row reads worse than the plain full-width
 * field it already was (this is why Sphere, with just Radius, is
 * untouched). A slider field (corner radius) or a dropdown breaks the run
 * and renders on its own row exactly as before, since neither one fits
 * the compact layout — corner radius genuinely needs a slider's width, and
 * a dropdown is a different kind of control entirely.
 */
const SCREW_HOLE_COMPACT_KEYS = new Set(["holeDia", "depth", "headDia", "pocketDepth"]);
const SPRING_COMPACT_KEYS = new Set(["radius", "topRadius", "wireRadius", "height"]);

function groupDimensionFields(
  entries: { field: ParamField; el: React.ReactNode }[],
  compactScrewHole = false,
  compactSpring = false,
  insideSection = false,
  bin?: ReturnType<typeof binLayout>,
): React.ReactNode[] {
  if (!insideSection && entries.some(({ field }) => field.key === "hookStyle")) {
    const sections = [
      ["Container size", "width depth height"],
      ["Container Shape", "containerShape cornerRadius edgeSize curveSegments"],
      ["Side Profile", "sideProfile frontMode frontHeight frontPercent profileSteps"],
      ["Compartments & Dividers", "dividerLayout pocketSide pocketWidth columns gridRows dividerStyle dividerMode dividerHeight dividerGap"],
      ["Front Access", "accessStyle lowFront sideMargin notch"],
      ["Walls & base", "wall back base"],
      ["Wall Pattern", "pattern density patternFaces cell"],
      ["Pattern Border", "border topBrim bottomBrim"],
      ["Mounting", "hookStyle hooks rows spread spacing board clearance"],
      ["Rounded hook dimensions", "hookWidth hookHeight hookDrop lipThickness roundedClearance"],
    ];
    return sections.map(([title, keys], i) => {
      const fields = entries.filter(({ field }) => keys.split(" ").includes(field.key));
      return fields.length ? (
        <details className="skadis-section" key={title} open={i === 0}>
          <summary>{title}</summary>
          {bin && title === "Compartments & Dividers" && bin.dividerLayout === 4 && (
            <div className="skadis-summary">
              <div style={{ display: "flex", gap: 3 }} aria-label="Opening widths from left to right">
                {bin.bays.map(bay => <strong key={bay.x} style={{
                  flex: bay.width, background: "#0ea5e933", textAlign: "center", padding: "8px 0",
                }}>{Number(bay.width.toFixed(1))}</strong>)}
              </div>
              <span>Inside widths in mm. The pocket adds to the overall width.</span>
            </div>
          )}
          {bin && title === "Container Shape" && (
            <svg width="100%" height="100" viewBox={`-4 -4 ${bin.width+8} ${bin.depth+8}`}
              role="img" aria-label="Top view, front at bottom">
              <g transform={`translate(${bin.width/2} ${bin.depth}) scale(1 -1)`}>
                {[bin.outline, bin.inside].map((points, i) => <polygon key={i}
                  points={points.map(pt => pt.join(",")).join(" ")} fill={i ? "none" : "#0ea5e933"}
                  stroke="#159aca" strokeWidth={i ? 1 : 1.5} vectorEffect="non-scaling-stroke" />)}
              </g>
            </svg>
          )}
          {bin && title === "Side Profile" && (
            <svg width="100%" height="82" viewBox={`-4 -4 ${bin.depth + 8} ${bin.height + 8}`}
              role="img" aria-label="Side view with front on the left and mounting wall on the right">
              <polygon points={bin.side.map(([y, z]) => [y, bin.height - z].join(",")).join(" ")}
                fill="#0ea5e933" stroke="#159aca" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
              <rect x={bin.depth - bin.back} width={bin.back} height={bin.height} fill="#159aca" />
            </svg>
          )}
          {groupDimensionFields(fields, false, false, true)}
        </details>
      ) : null;
    });
  }
  if (compactScrewHole) {
    const compact = entries.filter(({ field }) => SCREW_HOLE_COMPACT_KEYS.has(field.key));
    if (compact.length >= 2) {
      const first = entries.findIndex(({ field }) => SCREW_HOLE_COMPACT_KEYS.has(field.key));
      const before = groupDimensionFields(entries.slice(0, first));
      const after = groupDimensionFields(entries.slice(first).filter(({ field }) => !SCREW_HOLE_COMPACT_KEYS.has(field.key)));
      return [
        ...before,
        <div
          className="screw-hole-dimensions"
          style={{ gridTemplateColumns: `repeat(${compact.length}, minmax(0, 1fr))` }}
          key="screw-hole-dimensions"
        >
          {compact.map(({ el }) => el)}
        </div>,
        ...after,
      ];
    }
  }
  if (compactSpring) {
    const compact = entries.filter(({ field }) => SPRING_COMPACT_KEYS.has(field.key));
    if (compact.length >= 2) {
      const first = entries.findIndex(({ field }) => SPRING_COMPACT_KEYS.has(field.key));
      const before = groupDimensionFields(entries.slice(0, first));
      const after = groupDimensionFields(entries.slice(first).filter(({ field }) => !SPRING_COMPACT_KEYS.has(field.key)));
      return [
        ...before,
        <div
          className="spring-dimensions"
          style={{ gridTemplateColumns: `repeat(${compact.length}, minmax(0, 1fr))` }}
          key="spring-dimensions"
        >
          {compact.map(({ el }) => el)}
        </div>,
        ...after,
      ];
    }
  }
  const rows: React.ReactNode[] = [];
  let run: React.ReactNode[] = [];
  let runFields: ParamField[] = [];
  const flushRun = () => {
    if (run.length >= 2) {
      // A pair that asked for it (a tube's two diameters) spans two equal
      // columns instead of leaving the third one empty and its labels wrapped.
      const pair = run.length === 2 && runFields.every((f) => f.pairRow);
      rows.push(
        <div
          className="triple"
          style={pair ? { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" } : undefined}
          key={`dim-row-${rows.length}`}
        >
          {run}
        </div>,
      );
    } else if (run.length === 1) rows.push(run[0]);
    run = [];
    runFields = [];
  };
  for (const { field, el } of entries) {
    if (!field.options && field.noSlider) {
      if (field.newRow) flushRun();
      run.push(el);
      runFields.push(field);
    } else {
      flushRun();
      rows.push(el);
    }
  }
  flushRun();
  return rows;
}

function ScrewHoleDimensionIcon({ kind }: { kind: string }) {
  if (kind === "holeDia") {
    return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6"/><path d="M3 12h18M3 12l3-2m-3 2 3 2m15-2-3-2m3 2-3 2"/></svg>;
  }
  if (kind === "depth") {
    return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16M7 5v14h10V5M12 7v10m0 0-2-3m2 3 2-3"/></svg>;
  }
  if (kind === "headDia") {
    return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M5 6l5 6v6h4v-6l5-6M3 9h18M3 9l3-2m-3 2 3 2m15-2-3-2m3 2-3 2"/></svg>;
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h6v5h6V5h6M9 10v9h6v-9M18 6v11m0 0-2-3m2 3 2-3"/></svg>;
}

function SpringDimensionIcon({ kind }: { kind: string }) {
  if (kind === "radius") {
    return (
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M9 5 L4 17 H24 L19 5" strokeDasharray="2 2" opacity="0.45" strokeWidth="1.8" />
        <path d="M2.5 22.5 H25.5" strokeWidth="2.2" />
        <path d="M6 19.5 L2.5 22.5 L6 25.5" strokeWidth="2.2" />
        <path d="M22 19.5 L25.5 22.5 L22 25.5" strokeWidth="2.2" />
      </svg>
    );
  }
  if (kind === "topRadius") {
    return (
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M9 11 L4 23 H24 L19 11" strokeDasharray="2 2" opacity="0.45" strokeWidth="1.8" />
        <path d="M4.5 5.5 H23.5" strokeWidth="2.2" />
        <path d="M8 2.5 L4.5 5.5 L8 8.5" strokeWidth="2.2" />
        <path d="M20 2.5 L23.5 5.5 L20 8.5" strokeWidth="2.2" />
      </svg>
    );
  }
  if (kind === "wireRadius") {
    return (
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <circle cx="14" cy="14" r="6.5" strokeWidth="2.2" />
        <path d="M2.5 14 H7" strokeWidth="2.2" />
        <path d="M5.5 11.5 L8 14 L5.5 16.5" strokeWidth="2.2" />
        <path d="M21 14 H25.5" strokeWidth="2.2" />
        <path d="M22.5 11.5 L20 14 L22.5 16.5" strokeWidth="2.2" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 28 28" aria-hidden="true">
      <path d="M5 4 H23" strokeWidth="2.2" />
      <path d="M5 24 H23" strokeWidth="2.2" />
      <path d="M14 4 V24" strokeWidth="2.2" />
      <path d="M10.5 8 L14 4 L17.5 8" strokeWidth="2.2" />
      <path d="M10.5 20 L14 24 L17.5 20" strokeWidth="2.2" />
    </svg>
  );
}

const WALL_PATTERN_SHORT = ["Solid", "Hexagons", "Round", "Diamonds", "Slots"];

const trayIconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
  focusable: false,
};

/** A patch of bin wall seen face-on, showing one Organizer Bin wall pattern.
 *  The holes are cut out of the tinted wall with an even-odd fill. */
function WallPatternIcon({ pattern }: { pattern: number }) {
  const wall = "M4.5 4h15a1.5 1.5 0 0 1 1.5 1.5v13a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-13A1.5 1.5 0 0 1 4.5 4Z";
  const hex = (cx: number, cy: number, r: number) =>
    "M" + Array.from({ length: 6 }, (_, k) => {
      const a = -Math.PI / 2 + (k * Math.PI) / 3;
      return `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
    }).join("L") + "Z";
  const circle = (cx: number, cy: number, r: number) =>
    `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
  const diamond = (cx: number, cy: number, r: number) =>
    `M${cx} ${cy - r}L${cx + r} ${cy}L${cx} ${cy + r}L${cx - r} ${cy}Z`;
  const slot = (cx: number) => "M" + `${cx - 1.2} 8.2v7.6a1.2 1.2 0 0 0 2.4 0v-7.6a1.2 1.2 0 0 0-2.4 0Z`;
  const honeycomb: [number, number][] = [[8.6, 9.3], [15.4, 9.3], [12, 15]];
  const holes =
    pattern === 1 ? honeycomb.map(([x, y]) => hex(x, y, 2.9)) :
    pattern === 2 ? honeycomb.map(([x, y]) => circle(x, y, 2.4)) :
    pattern === 3 ? [diamond(8, 9, 3), diamond(16, 9, 3), diamond(12, 15, 3)] :
    pattern === 4 ? [7.5, 12, 16.5].map(slot) :
    [];
  return (
    <svg {...trayIconProps}>
      <path d={[wall, ...holes].join("")} fill="currentColor" fillOpacity="0.15" fillRule="evenodd" />
    </svg>
  );
}

/** Bin seen from above: outer ring of walls plus a divider cross. */
const BIN_RING = "M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z"
  + "M7 5.5h10A1.5 1.5 0 0 1 18.5 7v10a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 17V7A1.5 1.5 0 0 1 7 5.5Z";

/** A bin wall seen face-on with each finger cut-out shape taken out of its top. */
function FingerShapeIcon({ shape }: { shape: number }) {
  const notch = [
    "M3 5H8V7A4 4 0 0 0 16 7V5H21", // round U
    "M3 5H6Q7 5 7.6 5.8L10 9.6Q10.6 10.5 11.6 10.5H12.4Q13.4 10.5 14 9.6L16.4 5.8Q17 5 18 5H21", // trapezoid
    "M3 5C8 5 8 11 12 11C16 11 16 5 21 5", // wave
    "M3 5H8V8.5Q8 11 10.5 11H13.5Q16 11 16 8.5V5H21", // square
  ][shape] ?? "M3 5H21";
  return (
    <svg {...trayIconProps}>
      <path d={`${notch}V19.5H3Z`} fill="currentColor" fillOpacity="0.15" />
    </svg>
  );
}

/** Bin seen from above with a label tab along one side (front at the bottom). */
function LabelTabIcon({ side }: { side: number }) {
  // Drawn along the front, then turned to the side it stands for.
  const turn = side === 2 ? 180 : side === 4 ? 90 : side === 8 ? -90 : 0;
  return (
    <svg {...trayIconProps}>
      <path d={BIN_RING} fill="currentColor" fillOpacity="0.06" fillRule="evenodd" opacity="0.5" />
      <g transform={`rotate(${turn} 12 12)`}>
        <rect x="5.5" y="13.5" width="13" height="5" rx="0.6" fill="currentColor" fillOpacity="0.35" />
        <path d="M8 16h5" strokeWidth="1" opacity="0.8" />
      </g>
    </svg>
  );
}

/** Where the wall pattern goes: the outer walls, or the dividers. */
function PatternTargetIcon({ target }: { target: number }) {
  const walls = target === 1;
  return (
    <svg {...trayIconProps}>
      <path d={BIN_RING} fill="currentColor" fillOpacity={walls ? 0.3 : 0.06} fillRule="evenodd" opacity={walls ? 1 : 0.5} />
      <path d="M12 5.5v13M5.5 12h13" strokeWidth={walls ? 1 : 2.2} opacity={walls ? 0.4 : 1} />
    </svg>
  );
}

/**
 * Bin seen from above with a finger scoop on one wall (front at the bottom,
 * as the default camera looks at it), or on the dividers.
 */
function FingerCutoutIcon({ side }: { side: number }) {
  if (side === 16) {
    return (
      <svg {...trayIconProps}>
        <path d={BIN_RING} fill="currentColor" fillOpacity="0.06" fillRule="evenodd" opacity="0.5" />
        <path d="M12 5.5v4M12 14.5v4M5.5 12h4M14.5 12h4" strokeWidth="2.2" />
        <path d="M9.5 12a2.5 2.5 0 0 1 5 0" strokeWidth="1.4" />
      </svg>
    );
  }
  // Drawn on the front wall, then turned to the wall it stands for.
  const turn = side === 2 ? 180 : side === 4 ? 90 : side === 8 ? -90 : 0;
  return (
    <svg {...trayIconProps}>
      <path d={BIN_RING} fill="currentColor" fillOpacity="0.06" fillRule="evenodd" opacity="0.5" />
      <g transform={`rotate(${turn} 12 12)`}>
        <path d="M6 19.75H9.4M14.6 19.75H18" strokeWidth="2.6" />
        <path d="M9.4 19.75a2.6 2.6 0 0 1 5.2 0" strokeWidth="1.4" fill="currentColor" fillOpacity="0.2" />
      </g>
    </svg>
  );
}

const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

function Field({
  field,
  value,
  onChange,
  lockable,
  locked,
  onToggleLock,
  lockTitles,
  lockDisabled,
  disabled,
  dotColorClass,
  axis,
  displayUnit,
  decimalPlaces,
  isLength = false,
  screwHoleIcon = false,
  springIcon = false,
}: {
  field: ParamField;
  value: number;
  onChange: (v: number) => void;
  lockable?: boolean;
  locked?: boolean;
  onToggleLock?: () => void;
  /** Overrides the angle-lock tooltips for a lock that means something else. */
  lockTitles?: { locked: string; unlocked: string };
  lockDisabled?: boolean;
  disabled?: boolean;
  dotColorClass?: string;
  /** The one axis this field measures along, if it measures along exactly
   *  one: it is then shown in that axis's viewport colour. */
  axis?: 0 | 1 | 2;
  displayUnit: DisplayUnit;
  decimalPlaces: number;
  isLength?: boolean;
  screwHoleIcon?: boolean;
  springIcon?: boolean;
}) {
  const radiusField = [
    "fillet", "topFillet", "bottomFillet", "leftFillet", "rightFillet", "apexFillet",
    "outerFillet", "innerFillet", "cornerRadius", "internalFillet",
    "outerTopFillet", "outerBottomFillet", "innerTopFillet", "innerBottomFillet",
  ].includes(field.key);
  if (field.key === "dividers" && field.options?.length === 2) {
    const on = value === 1;
    return (
      <div className="field field-switch-row">
        <span className="field-label">{field.label}</span>
        <button
          type="button"
          className={`settings-toggle ${on ? "on" : ""}`}
          role="switch"
          aria-checked={on}
          aria-label={field.label}
          onClick={() => onChange(on ? 0 : 1)}
        >
          <span className="settings-toggle-knob" />
        </button>
      </div>
    );
  }
  if ((field.key === "wallPattern" || field.key === "fingerShape") && field.options) {
    const isPattern = field.key === "wallPattern";
    return (
      <div className="field">
        <span className="field-label">{field.label}</span>
        <div className={`joint-type-grid tray-choice-grid ${isPattern ? "" : "four"}`} role="group" aria-label={field.label}>
          {field.options.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`joint-type-card ${value === option.value ? "active" : ""}`}
              title={option.label}
              aria-pressed={value === option.value}
              onClick={() => onChange(option.value)}
            >
              {isPattern ? <WallPatternIcon pattern={option.value} /> : <FingerShapeIcon shape={option.value} />}
              <span>{isPattern ? WALL_PATTERN_SHORT[option.value] : option.label}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }
  if ((field.key === "patternOn" || field.key === "fingerCutout" || field.key === "labelTab") && field.options) {
    // Independent on/off cards over bit flags. The wall pattern has to go
    // somewhere, so its last card stays on; finger cut-outs can all be off.
    const keepOne = field.key === "patternOn";
    const bits = Math.round(value) || (keepOne ? 3 : 0);
    return (
      <div className="field">
        <span className="field-label">{field.label}</span>
        <div
          className={`joint-type-grid tray-choice-grid ${field.options.length === 2 ? "two" : field.options.length === 4 ? "four" : ""}`}
          role="group"
          aria-label={field.label}
        >
          {field.options.map((option) => {
            const on = (bits & option.value) !== 0;
            const locked = keepOne && on && bits === option.value;
            return (
              <button
                key={option.value}
                type="button"
                className={`joint-type-card ${on ? "active" : ""}`}
                title={locked ? `${option.label} (at least one must stay on)` : option.label}
                aria-pressed={on}
                onClick={() => {
                  const next = bits ^ option.value;
                  if (next || !keepOne) onChange(next);
                }}
              >
                {field.key === "patternOn"
                  ? <PatternTargetIcon target={option.value} />
                  : field.key === "labelTab"
                    ? <LabelTabIcon side={option.value} />
                    : <FingerCutoutIcon side={option.value} />}
                <span>{option.label}</span>
              </button>
            );
          })}
        </div>
        {field.key === "fingerCutout" && (
          <p className="field-hint">A finger scoop in the middle of each one you pick. Click again to remove.</p>
        )}
        {field.key === "labelTab" && (
          <p className="field-hint">A shelf for a label on that side of every compartment, flush with the top.</p>
        )}
      </div>
    );
  }
  if (field.key === "wireShape" && field.options?.length === 2) {
    return (
      <div className="field">
        <span className="field-label">{field.label}</span>
        <div className="binary-choice icon-choice" role="group" aria-label={field.label}>
          {field.options.map((option) => (
            <button
              key={option.value}
              type="button"
              className={value === option.value ? "on" : ""}
              aria-label={option.label}
              title={option.label}
              aria-pressed={value === option.value}
              onClick={() => onChange(option.value)}
            >
              <svg viewBox="0 0 32 32" aria-hidden="true">
                {option.value === 0 ? (
                  <circle cx="16" cy="16" r="8.5" strokeWidth="2.2" />
                ) : (
                  <rect x="7.5" y="7.5" width="17" height="17" rx="2" strokeWidth="2.2" />
                )}
              </svg>
            </button>
          ))}
        </div>
      </div>
    );
  }
  if (field.key === "endStyle" && field.options?.length === 2) {
    return (
      <div className="field">
        <span className="field-label">{field.label}</span>
        <div className="binary-choice icon-choice" role="group" aria-label={field.label}>
          {field.options.map((option) => (
            <button
              key={option.value}
              type="button"
              className={value === option.value ? "on" : ""}
              aria-label={option.label}
              title={option.label}
              aria-pressed={value === option.value}
              onClick={() => onChange(option.value)}
            >
              <svg viewBox="0 0 32 32" aria-hidden="true">
                {option.value === 0 ? (
                  <>
                    <path
                      d="M6 10 C11 6, 21 6, 26 10 C20 16, 12 16, 6 22 C11 26, 21 26, 26 22"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                    <path d="M5 12 L7 8" strokeWidth="1.8" strokeLinecap="round" opacity="0.5" />
                    <path d="M25 24 L27 20" strokeWidth="1.8" strokeLinecap="round" opacity="0.5" />
                  </>
                ) : (
                  <>
                    <path d="M5 6 H27 M5 26 H27" strokeWidth="2.2" strokeLinecap="round" />
                    <path
                      d="M8 6 H21 C17 12, 13 12, 7 18 C11 22, 18 24, 24 26"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                  </>
                )}
              </svg>
            </button>
          ))}
        </div>
      </div>
    );
  }
  if (field.key === "chamfer" && field.options?.length === 2) {
    return (
      <div className="field">
        <span className="field-label">{field.label}</span>
        <div className="binary-choice icon-choice" role="group" aria-label={field.label}>
          {field.options.map((option) => (
            <button
              key={option.value}
              type="button"
              className={value === option.value ? "on" : ""}
              aria-label={option.label}
              title={option.label}
              aria-pressed={value === option.value}
              onClick={() => onChange(option.value)}
            >
              <svg viewBox="0 0 44 24" aria-hidden="true">
                {option.value === 0
                  ? <path d="M9 4h26v16H9z" />
                  : <path d="M9 4h18l8 8-8 8H9z" />}
              </svg>
            </button>
          ))}
        </div>
      </div>
    );
  }
  if (field.key === "density" && field.options?.length === 3) {
    return (
      <div className="field">
        <span className="field-label">{field.label}</span>
        <div className="binary-choice three icon-choice" role="group" aria-label={field.label}>
          {field.options.map((option) => {
            const spokes = option.value === 0 ? 6 : option.value === 1 ? 10 : 16;
            return (
              <button
                key={option.value}
                type="button"
                className={value === option.value ? "on" : ""}
                aria-label={option.label}
                title={option.label}
                aria-pressed={value === option.value}
                onClick={() => onChange(option.value)}
              >
                <svg viewBox="0 0 32 32" aria-hidden="true">
                  <polygon
                    points={Array.from({ length: spokes }, (_, index) => {
                      const angle = index * 2 * Math.PI / spokes - Math.PI / 2;
                      return `${16 + 11 * Math.cos(angle)},${16 + 11 * Math.sin(angle)}`;
                    }).join(" ")}
                  />
                </svg>
              </button>
            );
          })}
        </div>
      </div>
    );
  }
  const isNutShape = field.key === "shape" && field.label === "Nut Shape" && field.options?.length === 3;
  if (isNutShape) {
    return (
      <div className="field">
        <span className="field-label">{field.label}</span>
        <div className="binary-choice three icon-choice" role="group" aria-label={field.label}>
          {field.options!.map((option) => {
            const sides = option.value === 0 ? 6 : option.value === 1 ? 4 : 18;
            // A square described by its centre-to-corner radius looks much
            // smaller than a hexagon using the same radius. Compensate so all
            // three silhouettes occupy the same visual footprint.
            const radius = option.value === 1 ? 13.25 : 11;
            const rotation = option.value === 1 ? Math.PI / 4 : -Math.PI / 2;
            const points = Array.from({ length: sides }, (_, index) => {
              const angle = rotation + index * 2 * Math.PI / sides;
              const r = option.value === 2 && index % 2 ? radius - 2 : radius;
              return `${16 + r * Math.cos(angle)},${16 + r * Math.sin(angle)}`;
            }).join(" ");
            return (
              <button
                key={option.value}
                type="button"
                className={value === option.value ? "on" : ""}
                aria-label={option.label}
                title={option.label}
                aria-pressed={value === option.value}
                onClick={() => onChange(option.value)}
              >
                <svg viewBox="0 0 32 32" aria-hidden="true">
                  <polygon points={points} />
                  <circle cx="16" cy="16" r="4.5" />
                </svg>
              </button>
            );
          })}
        </div>
      </div>
    );
  }
  const isPrintFit = field.key === "fit" && field.label === "Print Fit" && field.options?.length === 4;
  if (isPrintFit) {
    return (
      <div className="field">
        <span className="field-label">{field.label}</span>
        <div className="binary-choice four icon-choice" role="group" aria-label={field.label}>
          {field.options!.map((option) => (
            <button
              key={option.value}
              type="button"
              className={value === option.value ? "on" : ""}
              aria-label={option.label}
              title={option.label}
              aria-pressed={value === option.value}
              onClick={() => onChange(option.value)}
            >
              <svg viewBox="0 0 32 32" aria-hidden="true">
                {option.value < 3 ? (
                  <>
                    <circle cx="16" cy="16" r="5" />
                    <circle cx="16" cy="16" r={option.value === 0 ? 8 : option.value === 1 ? 10 : 12} />
                  </>
                ) : (
                  <path d="M5 9h22M5 16h22M5 23h22M11 6v6M21 13v6M14 20v6" />
                )}
              </svg>
            </button>
          ))}
        </div>
      </div>
    );
  }
  if (field.options) {
    if (["filletMode", "sideEdges", "cornerEdges", "surfaceEdges", "edgeSmoothness"].includes(field.key) && field.options.length === 2) {
      return (
        <div className="field">
          <span className="field-label">{field.label}</span>
          <div className="binary-choice" role="group" aria-label={field.label}>
            {field.options.map((option) => (
              <button
                key={option.value}
                type="button"
                className={value === option.value ? "on" : ""}
                aria-pressed={value === option.value}
                onClick={() => onChange(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      );
    }
    if (field.key === "filletPosition" && field.options.length === 3) {
      return (
        <div className="field">
          <span className="field-label">{field.label}</span>
          <div className="binary-choice three" role="group" aria-label={field.label}>
            {field.options.map((option) => (
              <button
                key={option.value}
                type="button"
                className={value === option.value ? "on" : ""}
                aria-pressed={value === option.value}
                onClick={() => onChange(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      );
    }
    return (
      <label className="field">
        <span className="field-label">{field.label}</span>
        <select className="num" value={value} onChange={(e) => onChange(Number(e.target.value))}>
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    );
  }

  // Length display precision is a user preference. A 0-decimal setting must
  // show whole measurements even when the underlying edit step is fractional.
  const precision = decimalPlaces;
  const shownValue = isLength ? fromMillimetres(value, displayUnit) : value;
  const shownMin = isLength ? fromMillimetres(field.min, displayUnit) : field.min;
  const shownMax = isLength ? fromMillimetres(field.max, displayUnit) : field.max;
  const shownStep = field.step !== undefined
    ? (isLength ? Math.min(fromMillimetres(field.step, displayUnit), displayStep(displayUnit, decimalPlaces)) : field.step)
    : (isLength ? displayStep(displayUnit, decimalPlaces) : field.step);
  const commit = (shown: number) => onChange(isLength ? toMillimetres(shown, displayUnit) : shown);
  const formattedValue = isLength || field.suffix === "°" ? shownValue.toFixed(precision) : String(shownValue);
  const [draftValue, setDraftValue] = useState(formattedValue);
  const [editingValue, setEditingValue] = useState(false);
  const currentStepValRef = useRef(shownValue);

  useEffect(() => {
    currentStepValRef.current = shownValue;
    if (!editingValue) setDraftValue(formattedValue);
  }, [editingValue, formattedValue, shownValue]);

  const finishNumericEdit = () => {
    const parsed = evaluateMathExpression(draftValue);
    if (parsed !== null && Number.isFinite(parsed)) {
      // A multi-digit value must be treated as one edit. Rebuilding an
      // expensive threaded primitive after the first digit (typing 15 first
      // produced a complete 1 mm nut) can leave a long-running, visibly
      // malformed intermediate result ahead of the intended build.
      const val = Math.min(shownMax, Math.max(shownMin, parsed));
      currentStepValRef.current = val;
      commit(val);
    }
    else setDraftValue(formattedValue);
    setEditingValue(false);
    endHistoryBatch();
  };

  const doStep = (dir: 1 | -1, shift: boolean, alt: boolean) => {
    const stp = shownStep ?? 1;
    const delta = dir * (shift ? stp * 10 : alt ? stp / 10 : stp);
    const parsed = editingValue ? evaluateMathExpression(draftValue) : null;
    const current = parsed !== null && Number.isFinite(parsed) ? parsed : currentStepValRef.current;
    const next = Math.min(shownMax, Math.max(shownMin, Math.round((current + delta) * 1e6) / 1e6));
    currentStepValRef.current = next;
    setDraftValue(next.toFixed(precision));
    commit(next);
  };

  return (
    <div className={axis === undefined ? "field" : `field axis-${axis}`}>
      <div className="field-header">
        <span
          className={`field-label${screwHoleIcon ? " screw-hole-icon-label" : ""}${springIcon ? " spring-icon-label" : ""}`}
          title={screwHoleIcon || springIcon ? field.label : undefined}
        >
          {dotColorClass && <span className={`corner-dot ${dotColorClass}`}></span>}
          {screwHoleIcon ? (
            <ScrewHoleDimensionIcon kind={field.key} />
          ) : springIcon ? (
            <SpringDimensionIcon kind={field.key} />
          ) : (
            field.label
          )}
          {!screwHoleIcon && !springIcon && !isLength && !radiusField && field.suffix ? ` (${field.suffix})` : ""}
        </span>
        {lockable && (
          <button
            type="button"
            className={`lock-icon-btn ${locked ? "locked" : ""}`}
            onClick={(e) => {
              e.preventDefault();
              onToggleLock?.();
            }}
            disabled={!locked && lockDisabled}
            title={
              lockTitles
                ? (locked ? lockTitles.locked : lockTitles.unlocked)
                : locked
                ? "Angle is locked. Click to unlock."
                : lockDisabled
                  ? "At most 2 corners can be locked at the same time."
                  : "Lock this angle"
            }
          >
            {locked ? "🔒" : "🔓"}
          </button>
        )}
      </div>
      <div className={`field-row${field.noSlider ? " no-slider" : ""}`}>
        {/* A slider sweep and a typing session are each one undo step, not one
            per pixel or per keystroke. Skipped entirely for a precise
            structural dimension (width, radius, thickness, …) — see
            ParamField.noSlider's own doc comment for why a drag-to-
            approximate control actively fights typing the exact value a
            print needs, unlike a proportional/aesthetic field like corner
            radius, which keeps it. */}
        {!field.noSlider && (
          <input
            type="range"
            min={shownMin}
            max={shownMax}
            step={shownStep}
            value={shownValue}
            disabled={disabled}
            title={disabled ? (field.key === "clearance" ? "Choose Custom fit to edit this value" : "Constrained by the other 2 locked angles (sum is 180°)") : undefined}
            onPointerDown={beginHistoryBatch}
            onPointerUp={endHistoryBatch}
            onKeyDown={beginHistoryBatch}
            onKeyUp={endHistoryBatch}
            onChange={(e) => commit(Number(e.target.value))}
          />
        )}
        <div className="num-stepper-wrap">
          <input
            className="num"
            aria-label={field.label}
            type="text"
            inputMode="decimal"
            value={draftValue}
            disabled={disabled}
            title={disabled ? (field.key === "clearance" ? "Choose Custom fit to edit this value" : "Constrained by the other 2 locked angles (sum is 180°)") : undefined}
            onFocus={(e) => {
              beginHistoryBatch();
              setEditingValue(true);
              setDraftValue(formattedValue);
              e.currentTarget.select();
            }}
            onBlur={finishNumericEdit}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                setDraftValue(formattedValue);
                e.currentTarget.blur();
              }
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                beginHistoryBatch();
                doStep(e.key === "ArrowUp" ? 1 : -1, e.shiftKey, e.altKey);
                endHistoryBatch();
              }
            }}
            onChange={(e) => {
              setDraftValue(e.target.value);
            }}
          />
          {!disabled && (
            <StepperButtons
              onStep={doStep}
              onStart={beginHistoryBatch}
              onEnd={endHistoryBatch}
              disabled={disabled}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/** Gizmo drags produce long floats; keep the number inputs readable. */
const round = (n: number) => Math.round(n * 100) / 100;

/** Where the sliders start when low poly is first switched on: coarse enough
 *  to read as faceted on a typical 20-40 mm part without erasing it. */
const LOW_POLY_DEFAULT: LowPoly = { facet: 1.2, even: 3 };

/**
 * Faceted low-poly styling for the selected object.
 *
 * Both controls change real geometry — this is what exports and prints, not
 * a shading effect — so they live with the other shape settings rather than
 * with colour and transparency.
 */
/** Preset points for quick selection */
const SKETCH_QUALITY_PRESETS = [
  { label: "Low", segments: 6, desc: "Fast draft" },
  { label: "Med", segments: 16, desc: "Balanced" },
  { label: "High", segments: 32, desc: "Smooth" },
  { label: "Ultra", segments: 64, desc: "Fine detail" },
];

const REVOLVE_ROUNDNESS_PRESETS = [
  { label: "Faceted", segments: 16, desc: "16-sided polygon" },
  { label: "Standard", segments: 32, desc: "32 sides" },
  { label: "Smooth", segments: 64, desc: "64 sides (Round)" },
  { label: "Ultra", segments: 96, desc: "96 sides (Silky smooth)" },
];

/**
 * How finely a sketch's curves and revolved surfaces are turned into flat facets,
 * offering both a continuous linear slider / numeric stepper and quick presets.
 */
function SketchQuality({
  value,
  onChange,
  revolveSegments = 48,
  onRevolveSegments,
  triangles,
  isRevolve = false,
}: {
  value: number;
  onChange: (segments: number) => void;
  revolveSegments?: number;
  onRevolveSegments?: (segments: number) => void;
  triangles: number | null;
  isRevolve?: boolean;
}) {
  return (
    <div className="sketch-quality-card">
      {isRevolve ? (
        <>
          <div className="sketch-quality-header">
            <span className="field-label">Revolve Roundness</span>
            <span className="sketch-quality-val">{revolveSegments} sides</span>
          </div>

          <div className="sketch-quality-slider-row">
            <input
              type="range"
              min={8}
              max={128}
              step={1}
              value={revolveSegments}
              onPointerDown={beginHistoryBatch}
              onPointerUp={endHistoryBatch}
              onChange={(e) => onRevolveSegments?.(Number(e.target.value))}
              aria-label="Revolve sides / roundness"
            />
            <div className="num-stepper-wrap">
              <input
                className="num"
                type="number"
                min={8}
                max={128}
                step={1}
                value={revolveSegments}
                onFocus={beginHistoryBatch}
                onBlur={endHistoryBatch}
                onChange={(e) => {
                  const num = Number(e.target.value);
                  if (Number.isFinite(num) && num >= 4) {
                    onRevolveSegments?.(Math.min(128, Math.max(8, Math.round(num))));
                  }
                }}
              />
              <StepperButtons
                onStep={(dir, shift, alt) => {
                  const delta = dir * (shift ? 8 : alt ? 1 : 2);
                  const next = Math.min(128, Math.max(8, revolveSegments + delta));
                  onRevolveSegments?.(next);
                }}
                onStart={beginHistoryBatch}
                onEnd={endHistoryBatch}
              />
            </div>
          </div>

          <div className="sketch-quality-chips" role="radiogroup" aria-label="Revolve roundness presets">
            {REVOLVE_ROUNDNESS_PRESETS.map((q) => (
              <button
                key={q.label}
                type="button"
                role="radio"
                aria-checked={revolveSegments === q.segments}
                className={`sketch-quality-chip ${revolveSegments === q.segments ? "active" : ""}`}
                onClick={() => {
                  beginHistoryBatch();
                  onRevolveSegments?.(q.segments);
                  endHistoryBatch();
                }}
                title={`${q.segments} circular sides (${q.desc})`}
              >
                {q.label}
              </button>
            ))}
          </div>

          <div className="sketch-quality-header" style={{ marginTop: "6px" }}>
            <span className="field-label">Profile Curve Detail</span>
            <span className="sketch-quality-val">{value} segs / curve</span>
          </div>

          <div className="sketch-quality-slider-row">
            <input
              type="range"
              min={2}
              max={32}
              step={1}
              value={value}
              onPointerDown={beginHistoryBatch}
              onPointerUp={endHistoryBatch}
              onChange={(e) => onChange(Number(e.target.value))}
              aria-label="Profile curve segments"
            />
            <div className="num-stepper-wrap">
              <input
                className="num"
                type="number"
                min={2}
                max={64}
                step={1}
                value={value}
                onFocus={beginHistoryBatch}
                onBlur={endHistoryBatch}
                onChange={(e) => {
                  const num = Number(e.target.value);
                  if (Number.isFinite(num) && num >= 2) {
                    onChange(Math.min(64, Math.max(2, Math.round(num))));
                  }
                }}
              />
              <StepperButtons
                onStep={(dir, shift, alt) => {
                  const delta = dir * (shift ? 4 : alt ? 1 : 1);
                  const next = Math.min(64, Math.max(2, value + delta));
                  onChange(next);
                }}
                onStart={beginHistoryBatch}
                onEnd={endHistoryBatch}
              />
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="sketch-quality-header">
            <span className="field-label">Curve Resolution</span>
            <span className="sketch-quality-val">{value} segs / curve</span>
          </div>

          <div className="sketch-quality-slider-row">
            <input
              type="range"
              min={3}
              max={64}
              step={1}
              value={value}
              onPointerDown={beginHistoryBatch}
              onPointerUp={endHistoryBatch}
              onChange={(e) => onChange(Number(e.target.value))}
              aria-label="Curve segments resolution"
            />
            <div className="num-stepper-wrap">
              <input
                className="num"
                type="number"
                min={3}
                max={128}
                step={1}
                value={value}
                onFocus={beginHistoryBatch}
                onBlur={endHistoryBatch}
                onChange={(e) => {
                  const num = Number(e.target.value);
                  if (Number.isFinite(num) && num >= 2) {
                    onChange(Math.min(128, Math.max(3, Math.round(num))));
                  }
                }}
              />
              <StepperButtons
                onStep={(dir, shift, alt) => {
                  const delta = dir * (shift ? 4 : alt ? 1 : 1);
                  const next = Math.min(128, Math.max(3, value + delta));
                  onChange(next);
                }}
                onStart={beginHistoryBatch}
                onEnd={endHistoryBatch}
              />
            </div>
          </div>

          <div className="sketch-quality-chips" role="radiogroup" aria-label="Quality presets">
            {SKETCH_QUALITY_PRESETS.map((q) => (
              <button
                key={q.label}
                type="button"
                role="radio"
                aria-checked={value === q.segments}
                className={`sketch-quality-chip ${value === q.segments ? "active" : ""}`}
                onClick={() => {
                  beginHistoryBatch();
                  onChange(q.segments);
                  endHistoryBatch();
                }}
                title={`${q.segments} segments per curve (${q.desc})`}
              >
                {q.label}
              </button>
            ))}
          </div>
        </>
      )}

      <div className="sketch-quality-footer">
        <span className="sketch-quality-count">
          {triangles === null ? "Building…" : `${triangles.toLocaleString()} polygons`}
        </span>
        {triangles !== null && triangles > 35000 && (
          <span className="sketch-poly-warning" title="High polygon count. Lowering resolution will speed up scene rendering.">
            ⚠️ High density
          </span>
        )}
      </div>
    </div>
  );
}

type HingeSide = "back" | "front" | "left" | "right" | "back-left" | "back-right" | "front-left" | "front-right";
type HingeSuggest = (side: HingeSide, level: "bottom" | "top") => { point: Vec3; axis: Vec3 } | null;

const HINGE_ANGLE_CHIPS = [0, 90, 180, 270, 360];
const HINGE_EDGES: { side: HingeSide; label: string }[] = [
  { side: "back", label: "Back" },
  { side: "front", label: "Front" },
  { side: "left", label: "Left" },
  { side: "right", label: "Right" },
];
const HINGE_CORNERS: { side: HingeSide; label: string }[] = [
  { side: "back-left", label: "Back L" },
  { side: "back-right", label: "Back R" },
  { side: "front-left", label: "Front L" },
  { side: "front-right", label: "Front R" },
];

/** Which world axis the hinge line runs along: 0 = X, 1 = Y, 2 = Z. */
function hingeAxisIndex(axis: Vec3): 0 | 1 | 2 {
  const a = axis.map(Math.abs);
  return (a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2) as 0 | 1 | 2;
}

/**
 * Swing a part open about a line — a lid, a door, a flap — to see how much
 * room it needs. A viewing aid only: nothing in the model changes and the part
 * exports in its normal closed position.
 */
function HingeSection({
  hinge,
  position,
  onHinge,
  onPickPivot,
  pickingPivot,
  hingeGizmo,
  onHingeGizmo,
  onSuggestHinge,
  poseHeight,
  displayUnit,
  decimalPlaces,
}: {
  hinge?: Hinge;
  position: Vec3;
  onHinge: (hinge: Hinge | undefined) => void;
  onPickPivot: () => void;
  pickingPivot: boolean;
  hingeGizmo: boolean;
  onHingeGizmo: (on: boolean) => void;
  onSuggestHinge: HingeSuggest;
  poseHeight: { name: string; height: number; top: number } | null;
  displayUnit: DisplayUnit;
  decimalPlaces: number;
}) {
  const [level, setLevel] = useState<"bottom" | "top">("bottom");
  const [failed, setFailed] = useState(false);

  const snapTo = (side: HingeSide, angle = hinge?.angle ?? 0) => {
    const found = onSuggestHinge(side, level);
    setFailed(!found);
    if (found) onHinge({ point: found.point, axis: found.axis, angle });
  };

  if (!hinge) {
    return (
      <>
        <h2>Hinge (swing open)</h2>
        <div className="hinge-empty">
          <p>
            Swing this part open about a line, to see how much room a lid or
            door needs. It only changes the view — your model and export stay
            as they are.
          </p>
          <button type="button" className="hinge-add" onClick={() => snapTo("back", 0)}>
            + Add hinge
          </button>
          {failed && <p className="hinge-warn">This part has no shape yet, so there is nothing to hinge.</p>}
        </div>
      </>
    );
  }

  const axisIndex = hingeAxisIndex(hinge.axis);
  const sign = hinge.axis[axisIndex] < 0 ? -1 : 1;
  const unitAxis = (index: number, s: number): Vec3 => [0, 1, 2].map((i) => (i === index ? s : 0)) as Vec3;
  const pivot = hinge.point.map((v, i) => position[i] + v) as Vec3;
  const open = hinge.angle > 0;

  return (
    <>
      <div className="h2-row">
        <h2>Hinge (swing open)</h2>
        <button type="button" className="hinge-remove" onClick={() => onHinge(undefined)} title="Remove this hinge">
          Remove
        </button>
      </div>

      <div className="sketch-quality-card">
        <div className="sketch-quality-header">
          <span className="field-label">Open</span>
          <span className="sketch-quality-val">{Math.round(hinge.angle)}°</span>
        </div>
        <div className="sketch-quality-slider-row">
          <input
            type="range"
            min={0}
            max={360}
            step={1}
            value={Math.min(360, Math.max(0, hinge.angle))}
            onPointerDown={beginHistoryBatch}
            onPointerUp={endHistoryBatch}
            onChange={(e) => onHinge({ ...hinge, angle: Number(e.target.value) })}
            aria-label="Open angle"
          />
          <div className="num-stepper-wrap">
            <MathNumInput
              className="num"
              min={-360}
              max={360}
              step={1}
              value={Math.round(hinge.angle)}
              onFocus={beginHistoryBatch}
              onBlur={endHistoryBatch}
              onCommit={(v) => onHinge({ ...hinge, angle: Math.max(-360, Math.min(360, v)) })}
            />
          </div>
        </div>
        <div className="sketch-quality-chips hinge-angle-chips">
          {HINGE_ANGLE_CHIPS.map((deg) => (
            <button
              key={deg}
              type="button"
              className={`sketch-quality-chip ${Math.round(hinge.angle) === deg ? "active" : ""}`}
              onClick={() => onHinge({ ...hinge, angle: deg })}
            >
              {deg === 0 ? "Closed" : `${deg}°`}
            </button>
          ))}
        </div>
      </div>

      {poseHeight && (
        <div className="hinge-readout">
          <span className="hinge-readout-label">
            {poseHeight.name} height{open ? " (open)" : ""}
          </span>
          <span className="hinge-readout-value">
            {formatLength(poseHeight.height, displayUnit, decimalPlaces)} {displayUnit}
          </span>
        </div>
      )}

      <div className="sketch-quality-card">
        <div className="sketch-quality-header">
          <span className="field-label">Hinge line runs along</span>
        </div>
        <div className="sketch-quality-chips hinge-axis-row">
          {(["X", "Y", "Z"] as const).map((label, i) => (
            <button
              key={label}
              type="button"
              className={`sketch-quality-chip ${axisIndex === i ? "active" : ""}`}
              onClick={() => onHinge({ ...hinge, axis: unitAxis(i, sign) })}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            className="sketch-quality-chip"
            onClick={() => onHinge({ ...hinge, axis: unitAxis(axisIndex, -sign) })}
            title="Swing the other way"
          >
            ⇅ Flip
          </button>
        </div>

        <div className="sketch-quality-header">
          <span className="field-label">Pivot point ({displayUnit})</span>
        </div>
        <label className="hinge-gizmo-toggle">
          <input type="checkbox" checked={hingeGizmo} onChange={(e) => onHingeGizmo(e.target.checked)} />
          <span>Drag the pivot with a gizmo in the viewport</span>
        </label>
        <button
          type="button"
          className={`hinge-pick ${pickingPivot ? "active" : ""}`}
          onClick={onPickPivot}
          title="Click a spot on the model to put the hinge pivot exactly there"
        >
          {pickingPivot ? "Click the model… (click here to cancel)" : "◎ Pick pivot on model"}
        </button>
        <div className="triple">
          {["X", "Y", "Z"].map((label, i) => (
            <label key={label} className={`axis-${i}`}>
              <span className="field-label">{label}</span>
              <MathNumInput
                className="num"
                step={displayStep(displayUnit, decimalPlaces)}
                value={formatLength(pivot[i], displayUnit, decimalPlaces)}
                onFocus={beginHistoryBatch}
                onBlur={endHistoryBatch}
                onCommit={(v) => {
                  const point = [...hinge.point] as Vec3;
                  point[i] = toMillimetres(v, displayUnit) - position[i];
                  onHinge({ ...hinge, point });
                }}
              />
            </label>
          ))}
        </div>

        <details className="hinge-snap">
          <summary>Snap pivot to an edge of this part</summary>
          <div className="hinge-snap-body">
            <div className="sketch-quality-chips hinge-level-row">
              {(["bottom", "top"] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  className={`sketch-quality-chip ${level === l ? "active" : ""}`}
                  onClick={() => setLevel(l)}
                >
                  {l === "bottom" ? "Bottom edge" : "Top edge"}
                </button>
              ))}
            </div>
            <div className="sketch-quality-chips">
              {HINGE_EDGES.map(({ side, label }) => (
                <button key={side} type="button" className="sketch-quality-chip" onClick={() => snapTo(side)}>
                  {label}
                </button>
              ))}
            </div>
            <span className="field-label">Or a vertical edge (a door)</span>
            <div className="sketch-quality-chips">
              {HINGE_CORNERS.map(({ side, label }) => (
                <button key={side} type="button" className="sketch-quality-chip" onClick={() => snapTo(side)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        </details>
        {failed && <p className="hinge-warn">This part has no shape yet, so there is no edge to snap to.</p>}
      </div>

      <button type="button" className="hinge-remove-btn" onClick={() => onHinge(undefined)}>
        Remove hinge
      </button>
    </>
  );
}

function LowPolySection({
  lowPoly,
  onLowPoly,
  decimalPlaces,
}: {
  lowPoly?: LowPoly;
  onLowPoly: (lowPoly: LowPoly | undefined) => void;
  decimalPlaces: number;
}) {
  const on = !!lowPoly;
  const value = lowPoly ?? LOW_POLY_DEFAULT;
  const set = (patch: Partial<LowPoly>) => onLowPoly({ ...value, ...patch });

  return (
    <>
      <h2>Low poly</h2>
      <label className="lowpoly-toggle">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => onLowPoly(e.target.checked ? LOW_POLY_DEFAULT : undefined)}
        />
        <span>Faceted (affects the print)</span>
      </label>

      {on && (
        <>
          <div className="field">
            <div className="field-header">
              <span className="field-label">Facet size</span>
              <span className="field-value">{value.facet.toFixed(decimalPlaces)} mm</span>
            </div>
            <input
              type="range"
              min={0.1}
              max={6}
              step={0.1}
              value={value.facet}
              onPointerDown={beginHistoryBatch}
              onPointerUp={endHistoryBatch}
              onChange={(e) => set({ facet: Number(e.target.value) })}
            />
          </div>

          <div className="field">
            <div className="field-header">
              <span className="field-label">Evenness</span>
              <span className="field-value">{value.even > 0 ? `${value.even.toFixed(decimalPlaces)} mm` : "off"}</span>
            </div>
            <input
              type="range"
              min={0}
              max={10}
              step={0.5}
              value={value.even}
              onPointerDown={beginHistoryBatch}
              onPointerUp={endHistoryBatch}
              onChange={(e) => set({ even: Number(e.target.value) })}
            />
            <p className="hint">
              Spreads the mesh out evenly before faceting, so facets come out
              regular instead of stringy. Costs rebuild time — turn it down to
              0 if a shape is slow.
            </p>
          </div>
        </>
      )}
    </>
  );
}

import { SavedFileImportDialog } from './ui/SavedFileImportDialog';
import { savedFileForImport } from './import/savedFiles';
import type { Attachment } from './document/attachments';
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import { EXPORT_MESHES_WATCHDOG_MS, EXPORT_WATCHDOG_MS, kernel, KernelTimeoutError, SCENE_TOTAL_MS } from "./kernel/client";
import { Viewport } from "./viewport/Viewport";
import { PathPatternPanel } from "./ui/PathPatternPanel";
import { ToolPreviewLayer } from "./ui/ToolPreview";
import { AdaptiveToolRail, ToolContextMenu, type ToolItem, type ToolSuggestions } from "./ui/AdaptiveTools";
import type { PathPlacement } from "./geometry/pathPattern";
import { readViewportQuality, VIEWPORT_QUALITY_KEY, type ViewportQuality } from "./viewport/quality";
import type { FaceBounds, FaceResizeFrame } from "./viewport/FaceResizeHandles";
import { Inspector } from "./ui/Inspector";
import { Tree } from "./ui/Tree";
import { HistoryPanel } from "./ui/HistoryPanel";
import { HomePage } from "./ui/HomePage";
import { SaveDialog } from "./ui/SaveDialog";
import { VersionHistoryDialog } from "./ui/VersionHistoryDialog";
import { MissingFilesDialog } from "./ui/MissingFilesDialog";
import { useConfirm } from "./ui/ConfirmDialog";
import { confirmExportWithMissingFiles } from "./ui/exportWarning";
import type { MissingFile } from "./ui/MissingFilesDialog";
import { installDriveHooks, startAutoSync, syncNow } from "./drive/sync";
import { useDrive } from "./drive/state";
import { armQuietReconnect, restoreSession } from "./drive/auth";
import {
  AlignNodeIcon,
  AlignToolIcon,
  BuildPlateIcon,
  ViewCubeIcon,
  ChevronDownIcon,
  CollisionHighlightIcon,
  CombineIcon,
  CornerFlyoutMark,
  DirectionArrowIcon,
  DropIcon,
  EdgeToolIcon,
  ExportIcon,
  FaceModifierIcon,
  GridSnapIcon,
  GroupIcon,
  HideLinesIcon,
  HistoryIcon,
  ImportIcon,
  JoineryToolIcon,
  RoundPinIcon,
  SquarePinIcon,
  DominoJointIcon,
  MortiseHoleIcon,
  IntegratedTenonIcon,
  DovetailRailIcon,
  HingeJointIcon,
  SnapJointIcon,
  ToleranceTightIcon,
  ToleranceStandardIcon,
  ToleranceLooseIcon,
  MagnetIcon,
  MoveToolIcon,
  MirrorToolIcon,
  NewDesignIcon,
  ObjectsIcon,
  PencilIcon,
  PrimitiveShapeIcon,
  ProjectsIcon,
  RedoIcon,
  RotateToolIcon,
  SaveFileIcon,
  SelectIcon,
  SettingsIcon,
  ShapeBuilderIcon,
  SolidCubeIcon,
  SpacingToolIcon,
  TextToolIcon,
  SketchToolIcon,
  TransparencyIcon,
  UndoIcon,
  UngroupIcon,
  WireframeIcon,
  ZoomToFitIcon,
  BlueprintIcon,
  ExplodeIcon,
  CutToolIcon,
  SplitToolIcon,
  KeepHalfIcon,
  CutPlaneIcon,
  LayFlatIcon,
} from "./ui/icons";
import type { DropDirection } from "./ui/icons";
import { buildThreeMF } from "./export/threemf";
import { placeCutPieces } from "./document/cutPlacement";
import { SvgImportModal } from "./ui/SvgImportModal";
import { TextModal } from "./ui/TextModal";
import { SketchEditor, type SketchShape } from "./ui/SketchEditor";
import { SettingsModal } from "./ui/SettingsModal";
import type { BuildPlateSize } from "./ui/SettingsModal";
import { ExportModal } from "./ui/ExportModal";
import { BlueprintModal } from "./ui/BlueprintModal";
import { NewDesignModal } from "./ui/NewDesignModal";
import { NodeSwatch } from "./ui/NodeSwatch";
import { StepperButtons } from "./ui/MathNumInput";
import { formatLength, fromMillimetres, toMillimetres } from "./measurement";
import type { AppearancePreference, DisplayUnit } from "./measurement";
import type { TextConfig } from "./ui/TextModal";
import { NO_FONT_LISTING, getCachedTextPaths, resolveTextPaths } from "./text/systemFonts";
import { sketchCommands } from "./sketch/geometry";
import type { LocalFontData } from "./text/systemFonts";
import {
  beginHistoryBatch,
  copySelected,
  cutSelected,
  driveHooks,
  getEffectiveDefaults,
  endHistoryBatch,
  pasteClipboard,
  useDoc,
  useTemporal,
} from "./document/store";
import { MAX_BUILD_SOURCES, MIN_PUSH_PULL_MM, PRIMITIVES, PRIMITIVE_CATEGORIES, SKETCH_CURVE_SEGMENTS, isGroup } from "./document/types";
import { findAssemblyOwner, lockedIds, findNode, parentOf, resolveNodeTransparent, resolveNodeColor, updateNode, walk } from "./document/tree";
import { bakeScale } from "./document/bake";
import { getDefaultClearance } from "./document/clearance";
import { ClearancePresets } from "./ui/ClearancePresets";
import { missingBlobs, putBlob } from "./document/blobStore";
import { loadCameraState, loadThumbnail, locationOf, saveThumbnail } from "./document/persist";
import type { EdgeOp, EditOp, GroupNode, ImportNode, PrimitiveKind, SceneNode, ShellOp, HollowRim, ResizeFaceOp, SketchData, Vec3 } from "./document/types";
import { RETRYABLE_MESH_ERROR } from "./kernel/types";
import type { EditSpec, ExportQuality, NodeSpec, PreviewBuild, ScenePart } from "./kernel/types";
import type { CameraMode, CollisionHighlightStyle, DuplicateResult, Scene, SketchPlaneChoice, ToolMode, WireframeMode } from "./viewport/scene";
import { cellColour, DEFAULT_CELL_DISPLAY, type CellDisplay } from "./viewport/cellColours";
import { APP_NAME, APP_VERSION } from "./version";
import { CloudIcon, DownloadIcon, MonitorIcon } from "./ui/NavIcons";
import { FeedbackNotes } from "./ui/FeedbackNotes";

/** Shown when Hollow is pressed with nothing selected; cleared as soon as a
 *  face is. Named so the clearing effect can recognise its own message and
 *  leave any other error alone. */
const NEEDS_FACE = "Click a face first, then press Apply.";

const NEXT_WIREFRAME: Record<WireframeMode, WireframeMode> = {
  off: "outlined",
  outlined: "edges",
  edges: "mesh",
  mesh: "xray",
  xray: "transparent",
  transparent: "off",
};
import {
  displayedBoundsOverlap,
  displayedMeshBounds,
  displayedSceneSTL,
  localMeshBounds,
  mergeBinarySTLs,
} from "./export/stl";
import { findTouchingSeam, coordinate } from "./snapping/spacing";
import type { TouchingSeam } from "./snapping/spacing";
import { SpacingPanel, type SpacingSettings } from "./ui/SpacingPanel";

/** Only the fields the kernel cares about — so renaming or collapsing a node
 *  never triggers a rebuild. */
const toSpec = (n: SceneNode): NodeSpec => {
  if (isGroup(n)) {
    return {
      type: "group",
      id: n.id,
      op: n.op,
      clearance: n.clearance,
      // A hidden TOP-LEVEL node still builds normally (see NodeBase.hidden) —
      // only Scene.applyMaterials toggles its visibility, instantly, with no
      // rebuild. A hidden node NESTED in a group has no ScenePart of its own
      // to hide, since the group renders as one unioned solid; excluding it
      // here, from the boolean itself, is the only way "hidden" can mean
      // anything for it.
      children: n.children.filter((c) => !c.hidden).map(toSpec),
      position: n.position,
      rotation: n.rotation,
      scale: n.scale,
      isHole: n.isHole,
      lowPoly: n.lowPoly,
    };
  }
  if (n.type === "import") {
    return {
      type: "import",
      id: n.id,
      blobId: n.blobId,
      svg: n.svg ? { thickness: n.svg.thickness } : undefined,
      position: n.position,
      rotation: n.rotation,
      scale: n.scale,
      isHole: n.isHole,
      lowPoly: n.lowPoly,
    };
  }
  if (n.type === "build") {
    return {
      type: "build",
      id: n.id,
      sources: n.sources.map(toSpec),
      keep: n.keep,
      piece: n.piece,
      clearance: n.clearance,
      position: n.position,
      rotation: n.rotation,
      scale: n.scale,
      isHole: n.isHole,
      lowPoly: n.lowPoly,
    };
  }
  if (n.type === "edit") {
    return {
      type: "edit",
      id: n.id,
      base: toSpec(n.base),
      ops: n.ops,
      position: n.position,
      rotation: n.rotation,
      scale: n.scale,
      isHole: n.isHole,
      lowPoly: n.lowPoly,
    };
  }
  if (n.kind === "sketch") {
    return {
      type: "object",
      id: n.id,
      kind: n.kind,
      params: n.params,
      sketchPaths: sketchCommands(n.sketch),
      position: n.position,
      rotation: n.rotation,
      scale: n.scale,
      isHole: n.isHole,
      lowPoly: n.lowPoly,
    };
  }
  if (n.kind === "text") {
    const cachedPaths = getCachedTextPaths(n.fontName, n.text ?? "TEXT", n.params.size ?? 20);
    return {
      type: "object",
      id: n.id,
      kind: n.kind,
      params: n.params,
      text: n.text,
      fontName: n.fontName,
      textPaths: cachedPaths,
      position: n.position,
      rotation: n.rotation,
      scale: n.scale,
      isHole: n.isHole,
      lowPoly: n.lowPoly,
    };
  }
  return {
    type: "object",
    id: n.id,
    kind: n.kind,
    params: n.params,
    text: n.text,
    fontName: n.fontName,
    position: n.position,
    rotation: n.rotation,
    scale: n.scale,
    isHole: n.isHole,
    lowPoly: n.lowPoly,
  };
};

/** How many wedged nodes may be set aside automatically before the build
 *  stops and reports, rather than carrying on emptying the scene. */
const MAX_AUTO_SKIPS = 3;

/** Removes a skipped node from anywhere in the tree, not just the top level —
 *  a timed-out import nested inside a group must actually come out of that
 *  group's children, or the group (still top-level, so not itself excluded)
 *  keeps resending the exact same slow node on every rebuild. A group left
 *  with no children is dropped too, rather than sent to the kernel empty. */
function pruneSkipped(list: SceneNode[], skippedIds: Set<string>): SceneNode[] {
  const out: SceneNode[] = [];
  for (const n of list) {
    if (skippedIds.has(n.id)) continue;
    // An edit (chamfer, fillet…) wraps its base shape: a skipped node buried in that base has to come out
    // too, or the edit keeps resending the exact node that was set aside.
    if (n.type === "edit") {
      const base = pruneSkipped([n.base], skippedIds)[0] as typeof n.base | undefined;
      if (base) out.push(base === n.base ? n : { ...n, base });
      continue;
    }
    if (isGroup(n)) {
      const children = pruneSkipped(n.children, skippedIds);
      if (!children.length) continue;
      out.push(children === n.children ? n : { ...n, children });
    } else {
      out.push(n);
    }
  }
  return out;
}

/** Adds an id to a skip set without a spurious new reference when it is
 *  already there — this feeds a useEffect dependency array, so returning a
 *  fresh Set every time (even a content-identical one) would re-trigger the
 *  rebuild effect forever once a node is already skipped. */
function addSkip(prev: Set<string>, id: string): Set<string> {
  if (prev.has(id)) return prev;
  return new Set(prev).add(id);
}

/** Collects specs for the kernel, flattening assembly groups so their children build independently. */
function flattenSpecs(nodes: SceneNode[]): NodeSpec[] {
  const out: NodeSpec[] = [];
  for (const n of nodes) {
    if (isGroup(n) && n.op === "assembly") {
      out.push(...flattenSpecs(n.children.filter((c) => !c.hidden)));
    } else {
      out.push(toSpec(n));
    }
  }
  return out;
}

/** Geometry-defining shape of a node, ignoring its own placement. A group's
 *  shape does depend on where its children sit, so those stay included. */
const shapeOf = (n: SceneNode): unknown => {
  // Faceting rebuilds the solid (see applyLowPoly in kernel/shape.ts), so it
  // belongs in every signature below — leaving it out means changing a slider
  // updates the document but never asks the kernel for the new shape.
  const facets = n.lowPoly ? [n.lowPoly.facet, n.lowPoly.even] : null;
  if (isGroup(n)) {
    if (n.op === "assembly") {
      return [n.id, "assembly", n.children.filter((c) => !c.hidden).map(shapeOf)];
    }
    return [
      n.id,
      "g",
      n.op,
      // Clearance grows what the boolean cuts away, so it is shape-defining
      // in exactly the way faceting is: without it here, typing a new
      // clearance updated the document and the panel but never asked the
      // kernel for the new solid, so the hole kept its old size.
      n.clearance ?? 0,
      // A child's hole flag affects this group's boolean, while this group's
      // own hole flag only affects its parent (or root display material).
      // A child's HIDDEN flag is the same story: toSpec drops a hidden child
      // out of this group's boolean entirely (see toSpec in this file), so
      // toggling it changes what gets built here — even though a TOP-LEVEL
      // node's own hidden flag deliberately does not appear anywhere in
      // shapeOf, since hiding one of those is a free viewport toggle with
      // nothing for the kernel to redo.
      n.children.map((c) => [shapeOf(c), c.position, c.rotation, c.scale, c.isHole, c.hidden]),
      facets,
    ];
  }
  // blobId never changes for an import node, so this is stable — importSTL()
  // never re-runs just because the node moved.
  // Thickness is part of the shape for artwork, so a change to it rebuilds.
  if (n.type === "import") return [n.id, "import", n.blobId, n.svg?.thickness, facets];
  if (n.type === "edit") return [n.id, "edit", shapeOf(n.base), n.ops, facets];
  if (n.type === "build") return [n.id, "build", n.sources.map(shapeOf), n.keep, n.piece, n.clearance ?? 0, facets];
  return [n.id, n.kind, n.params, n.text, n.fontName, n.sketch, facets];
};

/** Safe to rebuild independently during an export fallback. Primitive-only
 * groups include the common box-with-sphere-Hole case, while imported scans,
 * SVG artwork, edited faces and Shape Builder results retain their already
 * verified displayed mesh instead of risking another long kernel call. */
const canRefineExportFallback = (n: SceneNode): boolean =>
  n.type === "object" || (isGroup(n) && n.children.every(canRefineExportFallback));

const EXPORT_QUALITY_KEY = "cad.exportQuality";
const EXPORT_FORMAT_KEY = "cad.exportFormat";
const SNAP_KEY = "cad.smartGuides";
const GRID_SNAP_KEY = "cad.gridSnap";
const SELECTED_COLLISIONS_KEY = "cad.showSelectedCollisions";
const CUTTER_GHOST_KEY = "cad.showCutterGhost";
const COLLISION_HIGHLIGHT_STYLE_KEY = "cad.collisionHighlightStyle";
const HIDE_ALL_LINES_KEY = "cad.hideAllLines";
const RANDOM_NEW_OBJECT_COLORS_KEY = "cad.randomNewObjectColors";
const RANDOM_NEW_OBJECT_COLORS_MIGRATED_KEY = "cad.randomNewObjectColors.v2";
const OBJECTS_PANEL_KEY = "cad.objectsPanelOpen";
const HISTORY_PANEL_KEY = "cad.historyPanelOpen";
const VIEW_STYLE_KEY = "cad.viewStyle";
const RESIZE_CONSTRAINED_KEY = "cad.resizeConstrained";
const DISPLAY_UNIT_KEY = "cad.displayUnit";
const CELL_DISPLAY_KEY = "cad.shapeBuilderDisplay";
const DECIMAL_PLACES_KEY = "cad.decimalPlaces.v2";
const APPEARANCE_KEY = "cad.appearance";
const BUILD_PLATE_VISIBLE_KEY = "cad.buildPlateVisible";
const VIEW_CUBE_VISIBLE_KEY = "cad.viewCubeVisible";
const BUILD_PLATE_SIZE_KEY = "cad.buildPlateSize";
const BUILD_PLATE_INFINITE_KEY = "cad.buildPlateInfinite";

/** What each preset costs, so the choice is not guesswork — measured on a
 *  40x30x15 box with a 10mm spherical bowl (see EXPORT_PRESETS in worker.ts). */
/** Round / Bevel Face Border: the slider's range and the quick-pick sizes, in
 *  mm. Larger values can still be typed into the field. */
const BORDER_SLIDER_MAX_MM = 10;
const BORDER_QUICK_SIZES_MM = [0.5, 1, 2, 3, 5] as const;

/** Session flag: the editor (not Home) was showing when the tab was last used. */
const EDITOR_OPEN_KEY = "cad.editorOpen";

/** A small cube with the chosen sketch plane filled in: top, left (Front) or right (Right) face. */
function PlaneGlyph({ plane }: { plane: SketchPlaneChoice }) {
  return (
    <svg className={`plane-glyph ${plane}`} viewBox="0 0 28 28" aria-hidden="true">
      <polygon className={plane === "top" ? "on" : ""} points="14,3 25,9 14,15 3,9" />
      <polygon className={plane === "front" ? "on" : ""} points="3,9 14,15 14,26 3,20" />
      <polygon className={plane === "right" ? "on" : ""} points="14,15 25,9 25,20 14,26" />
    </svg>
  );
}

function SignedMeasurementInput({
  valueMm,
  unit,
  decimals,
  onValue,
  onEnter,
  step = 0.5,
  min,
  max,
  disabled,
}: {
  valueMm: number;
  unit: DisplayUnit;
  decimals: number;
  onValue: (valueMm: number) => void;
  onEnter: () => void;
  step?: number;
  min?: number;
  max?: number;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState(() => formatLength(valueMm, unit, decimals));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(formatLength(valueMm, unit, decimals));
  }, [valueMm, unit, decimals]);

  const stepValue = useCallback((dir: 1 | -1, shift: boolean, alt: boolean) => {
    const parsed = Number(draft);
    const currentDisplay = Number.isFinite(parsed) ? parsed : fromMillimetres(valueMm, unit);
    const stp = step;
    const delta = dir * (shift ? stp * 10 : alt ? stp / 10 : stp);
    let nextDisplay = Math.round((currentDisplay + delta) * 1e6) / 1e6;
    if (min !== undefined) nextDisplay = Math.max(min, nextDisplay);
    if (max !== undefined) nextDisplay = Math.min(max, nextDisplay);
    const nextMm = toMillimetres(nextDisplay, unit);
    setDraft(formatLength(nextMm, unit, decimals));
    onValue(nextMm);
  }, [draft, valueMm, unit, decimals, step, min, max, onValue]);

  return (
    <div className="num-stepper-wrap edge-bar-stepper">
      <input
        type="text"
        inputMode="decimal"
        className="num"
        disabled={disabled}
        value={draft}
        onFocus={() => { focused.current = true; }}
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          if (["", "-", ".", "-."].includes(next.trim())) return;
          const parsed = Number(next);
          if (Number.isFinite(parsed)) {
            let clamped = parsed;
            if (min !== undefined) clamped = Math.max(min, clamped);
            if (max !== undefined) clamped = Math.min(max, clamped);
            onValue(toMillimetres(clamped, unit));
          }
        }}
        onBlur={() => {
          focused.current = false;
          setDraft(formatLength(valueMm, unit, decimals));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onEnter();
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            stepValue(1, e.shiftKey, e.altKey);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            stepValue(-1, e.shiftKey, e.altKey);
          }
        }}
      />
      {!disabled && (
        <StepperButtons
          onStep={stepValue}
          disabled={disabled}
        />
      )}
    </div>
  );
}

type FileOperation = {
  label: string;
  startedAt: number;
  /** False while the browser is still reading/parsing the selected file. */
  waitingForScene: boolean;
  /** Opening/importing is only finished after the rebuilt scene has appeared. */
  sawSceneBusy: boolean;
};

/** Tools the slim rail always has its own button for, so the suggestions
 *  inside the rail leave them out rather than show them twice. */
const RAIL_CORE_ARIA: ReadonlySet<string> = new Set([
  "Select tool",
  "Measuring tape tool",
  "Toggle transparency",
  "Zoom to selected",
]);

export function App() {
  const nodes = useDoc((s) => s.nodes);
  const selectedIds = useDoc((s) => s.selectedIds);
  const savedAt = useDoc((s) => s.savedAt);
  const storageBlocked = useDoc((s) => s.storageBlocked);
  const projectName = useDoc((s) => s.projectName);
  const sceneRef = useRef<Scene | null>(null);
  // The app opens on the Home page; the editor is already loaded behind it. A refresh while a
  // design was open in this tab goes straight back to that design (a new tab opens on Home).
  const [homeOpen, setHomeOpen] = useState(() => {
    try {
      return sessionStorage.getItem(EDITOR_OPEN_KEY) !== "1";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      if (homeOpen) sessionStorage.removeItem(EDITOR_OPEN_KEY);
      else sessionStorage.setItem(EDITOR_OPEN_KEY, "1");
    } catch {
      // Storage can be blocked; the app then simply opens on Home after a refresh.
    }
  }, [homeOpen]);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [thumbVersion, setThumbVersion] = useState(0);
  const driveBusy = useDrive((s) => s.busy);
  const driveError = useDrive((s) => s.lastError);
  const driveStatus = useDrive((s) => s.status);
  useEffect(() => {
    installDriveHooks();
    restoreSession();
    // The sign-in lives in memory, so after a refresh the first click anywhere quietly signs
    // back in (Google only allows its window to open from a click). Failures stay silent: the
    // Home page still offers Reconnect.
    if (useDrive.getState().status === "signedOut") armQuietReconnect();
    return startAutoSync();
  }, []);
  // Coming back online (or reconnecting) sends whatever changed while signed out.
  useEffect(() => {
    if (driveStatus === "signedIn" && !useDrive.getState().busy) void syncNow();
  }, [driveStatus]);
  // Looking at Home while connected brings it up to date with Drive.
  useEffect(() => {
    if (homeOpen && driveStatus === "signedIn" && !useDrive.getState().busy) void syncNow();
  }, [homeOpen, driveStatus]);
  const currentProjectId = useDoc((s) => s.currentProjectId);
  const projectList = useDoc((s) => s.projects);
  const currentLocation = locationOf(projectList.find((p) => p.id === currentProjectId) ?? {});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [surfaceSource, setSurfaceSource] = useState<string | null>(null);
  const [surfaceTarget, setSurfaceTarget] = useState<string | null>(null);
  const [surfaceFacePicked, setSurfaceFacePicked] = useState(false);
  const [surfaceAngle, setSurfaceAngle] = useState(0);
  const [surfaceTiltX, setSurfaceTiltX] = useState(0);
  const [surfaceTiltY, setSurfaceTiltY] = useState(0);
  const [surfaceDepth, setSurfaceDepth] = useState(0);
  const [pathPatternSource, setPathPatternSource] = useState<SceneNode | null>(null);
  const [viewportQuality, setViewportQuality] = useState<ViewportQuality>(readViewportQuality);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [newDesignPromptOpen, setNewDesignPromptOpen] = useState(false);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const fileMenuRef = useRef<HTMLDivElement>(null);
  const [displayUnit, setDisplayUnit] = useState<DisplayUnit>(() => {
    const saved = localStorage.getItem(DISPLAY_UNIT_KEY);
    return saved === "cm" || saved === "in" ? saved : "mm";
  });
  const [decimalPlaces, setDecimalPlaces] = useState(() => {
    const raw = localStorage.getItem(DECIMAL_PLACES_KEY);
    if (raw === null) return 1;
    const saved = Number(raw);
    return Number.isInteger(saved) && saved >= 0 && saved <= 3 ? saved : 1;
  });
  const [appearance, setAppearance] = useState<AppearancePreference>(() =>
    localStorage.getItem(APPEARANCE_KEY) === "dark" || localStorage.getItem(APPEARANCE_KEY) === "system"
      ? localStorage.getItem(APPEARANCE_KEY) as AppearancePreference
      : "light",
  );
  useEffect(() => localStorage.setItem(DISPLAY_UNIT_KEY, displayUnit), [displayUnit]);
  useEffect(() => localStorage.setItem(DECIMAL_PLACES_KEY, String(decimalPlaces)), [decimalPlaces]);
  useEffect(() => localStorage.setItem(APPEARANCE_KEY, appearance), [appearance]);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(projectName);
  useEffect(() => setTitleDraft(projectName), [projectName]);

  const {
    addPrimitive,
    addImport,
    removeSelected,
    select,
    selectMany,
    setParam,
    resetParams,
    setText,
    addSketch,
    setSketch,
    setFontName,
    setTransform,
    setPositions,
    duplicateNodes,
    duplicateWithParams,
    pushPullFace,
    finishEdit,
    setOps,
    setHole,
    setSvgThickness,
    replaceImportBlob,
    shapeBuild,
    setColor,
    setTransparent,
    setHideLines,
    setLowPoly,
    setHinge,
    setGroupOp,
    setGroupClearance,
    toggleCollapsed,
    toggleHidden,
    toggleLocked,
    rename,
    group,
    combine,
    ungroup,
    renameProject,
    newProject,
    exportCurrentProject,
    saveCurrentTo,
  } = useDoc.getState();

  // Ticks the "Saved 2m ago" label without re-rendering on every frame.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);

  const undo = useTemporal((s) => s.undo);
  const redo = useTemporal((s) => s.redo);
  const canUndo = useTemporal((s) => s.pastStates.length > 0);
  const canRedo = useTemporal((s) => s.futureStates.length > 0);

  const [parts, setParts] = useState<ScenePart[]>([]);
  const [exporting, setExporting] = useState(false);
  const [exportStartedAt, setExportStartedAt] = useState<number | null>(null);
  const [readyExportUrl, setReadyExportUrl] = useState<string | null>(null);
  const [exportFileName, setExportFileName] = useState<string>("model.stl");
  const [exportReadyNoticeOpen, setExportReadyNoticeOpen] = useState(false);
  /** Set when the full-detail export path ran out of time and a lower-
   *  quality fallback (viewport-resolution meshes, not the chosen Draft/
   *  Standard/Fine setting) was substituted instead — see the 3MF and STL
   *  export handlers below. The fallback exists so an export always
   *  finishes with SOMETHING rather than hanging forever, but it must never
   *  do that silently: this drives a visible warning alongside the ready
   *  notice instead of a quietly lower-quality file. */
  const [exportDowngraded, setExportDowngraded] = useState(false);
  const [fileOperation, setFileOperation] = useState<FileOperation | null>(null);
  const [pendingSvg, setPendingSvg] = useState<{
    file: File;
    art: import("./svg/parse").SvgOutlines;
  } | null>(null);
  const [textFonts, setTextFonts] = useState<LocalFontData[] | null>(null);
  const [textModalOpen, setTextModalOpen] = useState(false);
  /** The sketch being drawn: a new one on a picked plane, or an existing sketch object. */
  const [sketchSession, setSketchSession] = useState<{
    nodeId: string | null;
    title: string;
    sketch: SketchData;
    depth: number;
    curveSegments: number;
    shape: SketchShape;
    position: Vec3;
    rotation: Vec3;
    /** Model edges lying in the sketch plane, in its own 2D frame. */
    guides: [[number, number], [number, number]][];
  } | null>(null);

  useEffect(() => {
    if ("queryLocalFonts" in window) {
      import("./text/systemFonts")
        .then(({ systemFonts }) => systemFonts())
        .then((fonts) => {
          if (fonts && fonts.length) setTextFonts(fonts);
        })
        .catch(() => {});
    }
  }, []);
  /** Per-node failures, keyed by node id. */
  const [invalid, setInvalid] = useState<Record<string, string>>({});
  // A rare OCCT tessellation failure can succeed on a clean replay of the
  // exact same edit history. One automatic retry avoids leaving a transient
  // red warning in the inspector until the user reloads the whole project.
  const [meshRecoveryNonce, setMeshRecoveryNonce] = useState(0);
  const meshRecoveryRef = useRef({ shapeKey: "", attempts: 0 });
  /** Top-level node ids excluded from kernel calls after a watchdog timeout —
   *  see KernelTimeoutError. Without this, the same node would just hang the
   *  next rebuild too, forever: the retry sends the exact same input to a
   *  freshly-booted worker and gets the exact same (non-)result. Keeping the
   *  node out of what gets sent is what lets everything ELSE in the scene
   *  render again; the node itself stays visible in the tree with a warning
   *  so the user can delete or replace it. */
  const [skippedIds, setSkippedIds] = useState<Set<string>>(new Set());
  /** Skipping one wedged node lets the rest of the scene render. Skipping
   *  without limit empties it: every timeout sets one more object aside and
   *  starts over, so a scene simply too heavy for the budget was dismantled an
   *  object at a time — 45s each — until nothing was left and the viewport
   *  went blank with no explanation. Past this many, the build stops and says
   *  which node it is waiting on instead of quietly removing more. */
  const autoSkipRef = useRef({ shapeKey: "", count: 0 });
  const [cameraMode, setCameraMode] = useState<CameraMode>(() => loadCameraState()?.mode ?? "perspective");
  useEffect(() => {
    setCameraMode(loadCameraState(currentProjectId)?.mode ?? "perspective");
  }, [currentProjectId]);
  const [toolMode, setToolMode] = useState<ToolMode>("select");
  const [mirrorMenuOpen, setMirrorMenuOpen] = useState(false);
  const mirrorMenuRef = useRef<HTMLDivElement>(null);
  const mirrorFlyoutRef = useRef<HTMLDivElement>(null);
  const [mirrorFlyoutPos, setMirrorFlyoutPos] = useState<{ top: number; left: number } | null>(null);
  const [pendingPrimitive, setPendingPrimitive] = useState<PrimitiveKind | null>(null);
  /** The plane the next new sketch is drawn on; back to Auto whenever the tool is left. */
  const [sketchPlane, setSketchPlane] = useState<SketchPlaneChoice>("auto");
  useEffect(() => {
    if (pendingPrimitive !== "sketch") setSketchPlane("auto");
  }, [pendingPrimitive]);
  const [openCategories, setOpenCategories] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem("cad.primitiveCategoriesOpen");
      if (saved) return JSON.parse(saved);
    } catch {}
    return { basic: true, curved: false, profiles: false, hardware: false };
  });

  const toggleCategory = useCallback((catId: string) => {
    setOpenCategories((prev) => {
      const next = { ...prev, [catId]: !prev[catId] };
      try {
        localStorage.setItem("cad.primitiveCategoriesOpen", JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const allCategoriesOpen = PRIMITIVE_CATEGORIES.every((c) => openCategories[c.id]);

  const toggleAllCategories = useCallback(() => {
    setOpenCategories((prev) => {
      const allOpen = PRIMITIVE_CATEGORIES.every((c) => prev[c.id]);
      const nextVal = !allOpen;
      const next: Record<string, boolean> = {};
      for (const c of PRIMITIVE_CATEGORIES) {
        next[c.id] = nextVal;
      }
      try {
        localStorage.setItem("cad.primitiveCategoriesOpen", JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);
  const [edgeSelection, setEdgeSelection] = useState<{ id: string; points: Vec3[] } | null>(null);
  const [edgeKind, setEdgeKind] = useState<"fillet" | "chamfer">("fillet");
  const [edgeDistance, setEdgeDistance] = useState(2);
  /** The edge tool's live-preview status line, and whether it reports a
   *  refusal (shown in red). */
  const [edgePreviewStatus, setEdgePreviewStatus] = useState("");
  const [edgePreviewFailed, setEdgePreviewFailed] = useState(false);
  /** The face the Face tool has selected, for Hollow. Held here rather than
   *  read from the scene so the bar re-renders when the selection changes. */
  const [faceSelection, setFaceSelection] = useState<{ id: string; point: Vec3; normal: Vec3; size: number; edges: Vec3[] } | null>(null);
  /** The node a Hollow was just asked for. A refusal from the kernel only
   *  writes a small marker into the tree, which next to the canvas reads as
   *  the button having done nothing at all — so watch for one and say it out
   *  loud instead. */
  /** The node a face edit was just asked for. A kernel refusal only writes a
   *  small marker into the tree, which next to the canvas reads as the button
   *  having done nothing at all — so watch for one and say it out loud. Any
   *  face edit, not just Hollow: an inset too big for the face failed exactly
   *  as silently. */
  const [editPending, setEditPending] = useState<string | null>(null);
  /**
   * The last face that WAS selected, kept even after the scene lets go of it.
   *
   * Clicking a face opens the push/pull pill and focuses it. Pressing a button
   * then blurs that pill, which resolves the pending push/pull, which clears
   * scene.selectedFace — and the frame loop reports that as "no face" before
   * the button's own click handler runs. A synthetic click never shows this
   * (every event lands in one task, so no frame runs in between); a human
   * click spans frames and does. Acting on the remembered face makes the
   * ordering irrelevant.
   */
  const lastFace = useRef<{ id: string; point: Vec3; normal: Vec3; size: number; edges: Vec3[] } | null>(null);
  /** The face operation is selected directly from the tool rail. The bottom
   *  bar only configures and applies that one operation; it must never act as
   *  a second, conflicting tool picker. */
  const [faceOp, setFaceOp] = useState<"push" | "wall" | "resize" | "offset" | "fillet" | "chamfer">("push");
  /** Which finish the Round / Bevel Face Border tool last used. */
  const [borderKind, setBorderKind] = useState<"fillet" | "chamfer">("fillet");
  useEffect(() => {
    if (faceOp === "fillet" || faceOp === "chamfer") setBorderKind(faceOp);
  }, [faceOp]);
  /** Offset & extrude is the one face operation that needs two numbers: how
   *  far in from the edge, and how far out from there. */
  const [faceHeight, setFaceHeight] = useState(3);
  const [faceValue, setFaceValue] = useState(2);
  const [alignSubMode, setAlignSubMode] = useState<"box" | "points">("box");
  const [alignAnchorId, setAlignAnchorId] = useState<string | null>(null);
  // Remembered the same way Snap is — whether the padlock is on is a
  // working preference (how THIS person likes to resize things), not
  // something that should reset back to locked every time the page loads.
  const [resizeConstrained, setResizeConstrained] = useState(
    () => localStorage.getItem(RESIZE_CONSTRAINED_KEY) !== "off",
  );
  const [wireframe, setWireframe] = useState<WireframeMode>(() => {
    const saved = localStorage.getItem(VIEW_STYLE_KEY) as WireframeMode | null;
    if (saved === "off" || saved === "outlined" || saved === "edges" || saved === "mesh" || saved === "xray" || saved === "transparent") {
      return saved;
    }
    return "off";
  });
  const [wireframeMenuOpen, setWireframeMenuOpen] = useState(false);
  const wireframeMenuRef = useRef<HTMLDivElement>(null);
  // The flyout itself is portalled out to <body> (see the render below) so
  // the tool rail's own overflow-y:auto — needed to scroll a tall tool list
  // — cannot clip it: setting overflow on only one axis forces the other to
  // clip too, and this menu escapes the rail horizontally. Its screen
  // position is computed from the trigger button each time it opens.
  const wireframeFlyoutRef = useRef<HTMLDivElement>(null);
  const [wireframeFlyoutPos, setWireframeFlyoutPos] = useState<{ top: number; left: number } | null>(null);
  const [dropMenuOpen, setDropMenuOpen] = useState(false);
  const [dropDirection, setDropDirection] = useState<{ label: string; vector: Vec3 }>({
    label: "Down",
    vector: [0, 0, -1],
  });
  const dropMenuRef = useRef<HTMLDivElement>(null);
  const dropFlyoutRef = useRef<HTMLDivElement>(null);
  const [dropFlyoutPos, setDropFlyoutPos] = useState<{ top: number; left: number } | null>(null);
  // Illustrator-style tool flyout: holding the Drop button opens the
  // direction picker instead of dropping; a plain click still drops.
  const dropPressTimerRef = useRef<number | null>(null);
  const dropLongPressFiredRef = useRef(false);
  const cancelDropPressTimer = useCallback(() => {
    if (dropPressTimerRef.current !== null) {
      window.clearTimeout(dropPressTimerRef.current);
      dropPressTimerRef.current = null;
    }
  }, []);
  const startDropPressTimer = useCallback(() => {
    dropLongPressFiredRef.current = false;
    cancelDropPressTimer();
    dropPressTimerRef.current = window.setTimeout(() => {
      dropLongPressFiredRef.current = true;
      dropPressTimerRef.current = null;
      setDropMenuOpen(true);
    }, 400);
  }, [cancelDropPressTimer]);
  const [alignMenuOpen, setAlignMenuOpen] = useState(false);
  const alignMenuRef = useRef<HTMLDivElement>(null);
  const alignFlyoutRef = useRef<HTMLDivElement>(null);
  const [alignFlyoutPos, setAlignFlyoutPos] = useState<{ top: number; left: number } | null>(null);
  const alignPressTimerRef = useRef<number | null>(null);
  const alignLongPressFiredRef = useRef(false);
  const cancelAlignPressTimer = useCallback(() => {
    if (alignPressTimerRef.current !== null) {
      window.clearTimeout(alignPressTimerRef.current);
      alignPressTimerRef.current = null;
    }
  }, []);
  const startAlignPressTimer = useCallback(() => {
    alignLongPressFiredRef.current = false;
    cancelAlignPressTimer();
    alignPressTimerRef.current = window.setTimeout(() => {
      alignLongPressFiredRef.current = true;
      alignPressTimerRef.current = null;
      setAlignMenuOpen(true);
    }, 400);
  }, [cancelAlignPressTimer]);

  useEffect(() => {
    if (!mirrorMenuOpen) {
      setMirrorFlyoutPos(null);
      return;
    }
    const updatePosition = () => {
      const button = mirrorMenuRef.current?.querySelector("button");
      if (!button) return;
      const rect = button.getBoundingClientRect();
      setMirrorFlyoutPos({ top: rect.top + rect.height / 2, left: rect.right + 10 });
    };
    updatePosition();
    const onDocClick = (event: PointerEvent | MouseEvent) => {
      const target = event.target as Node;
      if (
        mirrorMenuRef.current && !mirrorMenuRef.current.contains(target) &&
        mirrorFlyoutRef.current && !mirrorFlyoutRef.current.contains(target)
      ) setMirrorMenuOpen(false);
    };
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    document.addEventListener("pointerdown", onDocClick);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("pointerdown", onDocClick);
    };
  }, [mirrorMenuOpen]);
  const cycleWireframe = useCallback(() => {
    setWireframe((curr) => NEXT_WIREFRAME[curr]);
  }, []);
  const zoomToSelected = useCallback(() => {
    sceneRef.current?.zoomToFit();
  }, []);

  /** The face outline a sketch is drawn against. Only a guide: if it cannot be
   *  read, the editor still opens, because a failure here used to stop the
   *  click on the plane from opening the editor at all. */
  const sketchGuides = useCallback((origin: Vec3, rotation: Vec3, excludeId?: string) => {
    const scene = sceneRef.current;
    try {
      return typeof scene?.sketchPlaneEdges === "function" ? scene.sketchPlaneEdges(origin, rotation, excludeId) : [];
    } catch {
      return [];
    }
  }, []);

  const sketchOutline = useMemo(() => {
    if (!sketchSession) return undefined;
    const { position, rotation, nodeId } = sketchSession;
    return () => sceneRef.current?.sketchPlaneOutline(position, rotation, nodeId ?? undefined) ?? [];
  }, [sketchSession]);
  const sketchTriangles = useMemo(() => {
    if (!sketchSession) return undefined;
    const { position, rotation, nodeId } = sketchSession;
    return () => sceneRef.current?.sketchPlaneTriangles(position, rotation, nodeId ?? undefined) ?? new Float32Array(0);
  }, [sketchSession]);

  const placePrimitive = useCallback((point: Vec3, normal: Vec3, targetId?: string, sizeOverride?: Record<string, number>) => {
    if (!pendingPrimitive) return;
    const n = new THREE.Vector3(...normal).normalize();
    // Every kernel primitive is normalised with its base on local Z=0.
    // Node.position stores that local origin, not the displayed bounds
    // centre (the viewport adds its pivot separately). Offsetting by half the
    // height therefore lifted a newly placed part by exactly half its size.
    const base = new THREE.Vector3(...point).addScaledVector(n, 0.001);
    const rotation = new THREE.Euler().setFromQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n),
      "XYZ",
    );
    if (pendingPrimitive === "sketch") {
      // The picked point and normal become the sketch plane; the solid is
      // only created once something closed has been drawn on it.
      const degrees: Vec3 = [rotation.x / Math.PI * 180, rotation.y / Math.PI * 180, rotation.z / Math.PI * 180];
      setSketchSession({
        nodeId: null,
        title: "New sketch",
        guides: sketchGuides(base.toArray() as Vec3, degrees),
        sketch: { paths: [] },
        depth: getEffectiveDefaults("sketch").depth ?? 10,
        curveSegments: getEffectiveDefaults("sketch").curveSegments ?? SKETCH_CURVE_SEGMENTS,
        // Started on the build plate, a revolve stands up by default; on a
        // face it stays where it was drawn.
        shape: {
          revolve: false,
          angle: 360,
          axis: 0,
          upright: !targetId,
        },
        position: base.toArray() as Vec3,
        rotation: degrees,
      });
      setPendingPrimitive(null);
      setToolMode("select");
      return;
    }
    addPrimitive(
      pendingPrimitive,
      base.toArray() as Vec3,
      [rotation.x / Math.PI * 180, rotation.y / Math.PI * 180, rotation.z / Math.PI * 180],
      sizeOverride,
    );
    const newId = useDoc.getState().selectedIds[0];
    if ((pendingPrimitive === "screwHole" || pendingPrimitive === "domino") && targetId && newId) {
      const targetNode = findNode(useDoc.getState().nodes, targetId);
      const newNode = findNode(useDoc.getState().nodes, newId);
      if (targetNode && !targetNode.isHole && newNode?.isHole) {
        selectMany([targetId, newId], false);
        combine("union");
        const combinedId = useDoc.getState().selectedIds[0];
        if (combinedId) {
          rename(combinedId, `${targetNode.name} with ${pendingPrimitive === "domino" ? "Mortise" : "Hole"}`);
        }
        select(newId);
      }
    }
    setPendingPrimitive(null);
    setToolMode("select");
  }, [addPrimitive, pendingPrimitive, selectMany, combine, rename, select, sketchGuides]);

  useEffect(() => {
    if (!wireframeMenuOpen) {
      setWireframeFlyoutPos(null);
      return;
    }
    const button = wireframeMenuRef.current;
    if (button) {
      const rect = button.getBoundingClientRect();
      setWireframeFlyoutPos({ top: rect.top + rect.height / 2, left: rect.right + 10 });
    }
    const onDocClick = (e: PointerEvent | MouseEvent) => {
      const target = e.target as Node;
      // Portalled to <body>, so a click inside the flyout is no longer a
      // descendant of wireframeMenuRef — it needs its own ref checked too,
      // or every click on a view-mode button would count as "outside".
      if (
        wireframeMenuRef.current && !wireframeMenuRef.current.contains(target) &&
        wireframeFlyoutRef.current && !wireframeFlyoutRef.current.contains(target)
      ) {
        setWireframeMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDocClick);
    return () => window.removeEventListener("pointerdown", onDocClick);
  }, [wireframeMenuOpen]);
  useEffect(() => {
    // The topbar doesn't clip its own children, so unlike the tool-rail
    // flyouts, this dropdown doesn't need a portal or computed position —
    // a plain ref covering both the button and the menu is enough.
    if (!fileMenuOpen) return;
    const onDocClick = (e: PointerEvent | MouseEvent) => {
      const target = e.target as Node;
      if (fileMenuRef.current && !fileMenuRef.current.contains(target)) setFileMenuOpen(false);
    };
    window.addEventListener("pointerdown", onDocClick);
    return () => window.removeEventListener("pointerdown", onDocClick);
  }, [fileMenuOpen]);
  useEffect(() => {
    if (!dropMenuOpen) {
      setDropFlyoutPos(null);
      return;
    }
    const trigger = dropMenuRef.current;
    if (trigger) {
      const rect = trigger.getBoundingClientRect();
      setDropFlyoutPos({ top: rect.top + rect.height / 2, left: rect.right + 10 });
    }
    const onDocClick = (e: PointerEvent | MouseEvent) => {
      const target = e.target as Node;
      if (
        dropMenuRef.current && !dropMenuRef.current.contains(target) &&
        dropFlyoutRef.current && !dropFlyoutRef.current.contains(target)
      ) setDropMenuOpen(false);
    };
    window.addEventListener("pointerdown", onDocClick);
    return () => window.removeEventListener("pointerdown", onDocClick);
  }, [dropMenuOpen]);
  useEffect(() => {
    if (!alignMenuOpen) {
      setAlignFlyoutPos(null);
      return;
    }
    const trigger = alignMenuRef.current;
    if (trigger) {
      const rect = trigger.getBoundingClientRect();
      setAlignFlyoutPos({ top: rect.top + rect.height / 2, left: rect.right + 10 });
    }
    const onDocClick = (e: PointerEvent | MouseEvent) => {
      const target = e.target as Node;
      if (
        alignMenuRef.current && !alignMenuRef.current.contains(target) &&
        alignFlyoutRef.current && !alignFlyoutRef.current.contains(target)
      ) setAlignMenuOpen(false);
    };
    window.addEventListener("pointerdown", onDocClick);
    return () => window.removeEventListener("pointerdown", onDocClick);
  }, [alignMenuOpen]);
  // Remembered like the export quality: whether you want things snapping is
  // a working preference, not a per-session one.
  const [snapEnabled, setSnapEnabled] = useState(
    () => localStorage.getItem(SNAP_KEY) !== "off",
  );
  const [gridSnapEnabled, setGridSnapEnabled] = useState(
    () => localStorage.getItem(GRID_SNAP_KEY) === "on",
  );
  const [showSelectedCollisionContacts, setShowSelectedCollisionContacts] = useState(
    () => localStorage.getItem(SELECTED_COLLISIONS_KEY) !== "off",
  );
  const [showCutterGhost, setShowCutterGhost] = useState(
    () => localStorage.getItem(CUTTER_GHOST_KEY) !== "off",
  );
  const [hideAllLines, setHideAllLines] = useState(
    () => localStorage.getItem(HIDE_ALL_LINES_KEY) === "on",
  );
  const [collisionHighlightStyle, setCollisionHighlightStyle] = useState<CollisionHighlightStyle>(() => {
    const saved = localStorage.getItem(COLLISION_HIGHLIGHT_STYLE_KEY);
    return saved === "outline" || saved === "face" ? saved : "both";
  });
  const [randomNewObjectColors, setRandomNewObjectColors] = useState(
    // v0.4.19 accidentally persisted the old disabled default. Migrate that
    // legacy value once so existing sessions get the restored random colours.
    () => {
      const migrated = localStorage.getItem(RANDOM_NEW_OBJECT_COLORS_MIGRATED_KEY) === "on";
      if (!migrated) {
        localStorage.setItem(RANDOM_NEW_OBJECT_COLORS_KEY, "on");
        localStorage.setItem(RANDOM_NEW_OBJECT_COLORS_MIGRATED_KEY, "on");
        return true;
      }
      return localStorage.getItem(RANDOM_NEW_OBJECT_COLORS_KEY) !== "off";
    },
  );
  const [plateVisible, setPlateVisible] = useState(
    () => localStorage.getItem(BUILD_PLATE_VISIBLE_KEY) !== "off",
  );
  useEffect(() => {
    localStorage.setItem(BUILD_PLATE_VISIBLE_KEY, plateVisible ? "on" : "off");
  }, [plateVisible]);
  const [plateInfinite, setPlateInfinite] = useState(
    () => localStorage.getItem(BUILD_PLATE_INFINITE_KEY) === "on",
  );
  useEffect(() => {
    localStorage.setItem(BUILD_PLATE_INFINITE_KEY, plateInfinite ? "on" : "off");
  }, [plateInfinite]);
  const [viewCubeVisible, setViewCubeVisible] = useState(
    () => localStorage.getItem(VIEW_CUBE_VISIBLE_KEY) !== "off",
  );
  useEffect(() => {
    localStorage.setItem(VIEW_CUBE_VISIBLE_KEY, viewCubeVisible ? "on" : "off");
  }, [viewCubeVisible]);

  const [plateSize, setPlateSize] = useState<BuildPlateSize>(() => {
    try {
      const saved = localStorage.getItem(BUILD_PLATE_SIZE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Number.isFinite(parsed.width) && Number.isFinite(parsed.depth) && parsed.width > 0 && parsed.depth > 0) {
          return { width: Math.round(parsed.width), depth: Math.round(parsed.depth) };
        }
      }
    } catch {}
    return { width: 256, depth: 256 };
  });
  useEffect(() => {
    localStorage.setItem(BUILD_PLATE_SIZE_KEY, JSON.stringify(plateSize));
  }, [plateSize]);
  // The Objects panel is not always wanted — a single object needs it least
  // of all — so it is a toggle, remembered the same way Snap is.
  const [objectsPanelOpen, setObjectsPanelOpen] = useState(
    () => localStorage.getItem(OBJECTS_PANEL_KEY) !== "off",
  );
  // Width of the left panel, set by dragging its right edge so long object
  // names are readable. null = the stylesheet's default.
  const [objectsWidth, setObjectsWidth] = useState<number | null>(() => {
    try {
      const v = Number(localStorage.getItem("shapeforge.objectsWidth"));
      return v >= 160 && v <= 640 ? v : null;
    } catch { return null; }
  });
  const [resizingObjects, setResizingObjects] = useState(false);
  const startObjectsResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const panel = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    const startW = panel.width;
    let latest = startW;
    setResizingObjects(true);
    const move = (ev: PointerEvent) => {
      latest = Math.round(Math.min(640, Math.max(160, startW + ev.clientX - startX)));
      setObjectsWidth(latest);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setResizingObjects(false);
      try { localStorage.setItem("shapeforge.objectsWidth", String(latest)); } catch { /* not saved */ }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  // History shares the left column with Objects, and starts closed: it is
  // there for the moment you want to walk a design back, not all the time.
  const [historyPanelOpen, setHistoryPanelOpen] = useState(
    () => localStorage.getItem(HISTORY_PANEL_KEY) === "on",
  );
  /** Shape Builder session: the ids that were decomposed, in the order the
   *  cell masks index them. Null whenever the tool is not running. */
  const [buildSources, setBuildSources] = useState<string[] | null>(null);
  const [buildBusy, setBuildBusy] = useState(false);
  const [treeChangeBusy, setTreeChangeBusy] = useState(false);
  const [buildCells, setBuildCells] = useState<{ mask: number; kept: boolean }[]>([]);
  // How Shape Builder draws its regions, remembered between sessions: it is a
  // preference about seeing the model, not part of any one build.
  const [cellDisplay, setCellDisplay] = useState<CellDisplay>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(CELL_DISPLAY_KEY) ?? "null") as Partial<CellDisplay> | null;
      return { ...DEFAULT_CELL_DISPLAY, ...(saved ?? {}) };
    } catch {
      return DEFAULT_CELL_DISPLAY;
    }
  });
  const updateCellDisplay = (change: Partial<CellDisplay>) => setCellDisplay((current) => ({ ...current, ...change }));
  useEffect(() => {
    try {
      localStorage.setItem(CELL_DISPLAY_KEY, JSON.stringify(cellDisplay));
    } catch {
      // Private mode / blocked storage: the view just won't be remembered.
    }
  }, [cellDisplay]);
  // Remembered across sessions: which quality you want is a property of how
  // you print, not of one export.
  /** STL states no units at all, so a slicer has to guess; 3MF says
   *  millimetres outright, keeps the objects apart and carries their colours.
   *  Remembered like the quality, since it is a per-user habit. */
  const [exportFormat, setExportFormat] = useState<"stl" | "3mf">(
    () => (localStorage.getItem(EXPORT_FORMAT_KEY) === "3mf" ? "3mf" : "stl"),
  );
  useEffect(() => { localStorage.setItem(EXPORT_FORMAT_KEY, exportFormat); }, [exportFormat]);
  const [exportQuality, setExportQuality] = useState<ExportQuality>(
    () => (localStorage.getItem(EXPORT_QUALITY_KEY) as ExportQuality | null) ?? "fine",
  );
  const [spacingSwapped, setSpacingSwapped] = useState(false);
  // Collapsed by default — six controls plus a hint line is a lot to force
  // open the instant two objects happen to be selected, when most of the
  // time that selection is for checking size/position, not for this one
  // specific tool. A person who wants it clicks the header open.
  const [spacingOpen, setSpacingOpen] = useState(false);
  const [connectorSwapped, setConnectorSwapped] = useState(false);
  const [autoJointShape, setAutoJointShape] = useState<number>(1);
  const [autoJointCount, setAutoJointCount] = useState<number>(2);
  const [autoJointClearance, setAutoJointClearance] = useState<number>(0.15);
  const [autoJointDovetailStopped, setAutoJointDovetailStopped] = useState<boolean>(true);
  const [autoJointDovetailStopEnd, setAutoJointDovetailStopEnd] = useState<number>(0);
  const [autoJointCustomLength, setAutoJointCustomLength] = useState<number | null>(null);
  const [autoJointCustomSize, setAutoJointCustomSize] = useState<number | null>(null);
  const [autoJointCustomThickness, setAutoJointCustomThickness] = useState<number | null>(null);
  const [autoJointCustomHeight, setAutoJointCustomHeight] = useState<number | null>(null);
  const [autoJointCustomTaper, setAutoJointCustomTaper] = useState<number | null>(null);
  const [autoJointCustomSpacing, setAutoJointCustomSpacing] = useState<number | null>(null);
  const [autoJointCustomVerticalSpacing, setAutoJointCustomVerticalSpacing] = useState<number | null>(null);
  const [autoJointVerticalOffset, setAutoJointVerticalOffset] = useState<number>(0);
  const [autoJointHorizontalOffset, setAutoJointHorizontalOffset] = useState<number>(0);
  const [autoJointOrientation, setAutoJointOrientation] = useState<"horizontal" | "vertical" | "grid">("horizontal");
  const [autoJointDominoRotation, setAutoJointDominoRotation] = useState<number>(0);
  const [autoJointHingeEdge, setAutoJointHingeEdge] = useState<"left" | "right" | "top" | "bottom">("left");
  const [autoJointHingeSides, setAutoJointHingeSides] = useState<number>(64);
  const [autoJointStyle, setAutoJointStyle] = useState<"both_holes" | "integrated">("both_holes");
  const [autoJointGenerateLooseInserts, setAutoJointGenerateLooseInserts] = useState<boolean>(false);
  const [blueprintOpen, setBlueprintOpen] = useState(false);
  const [explodeAmount, setExplodeAmount] = useState<number>(0);
  // The explode bar stays open until closed, whatever the amount: tying it to
  // "amount > 0" made it vanish the moment the slider reached 0%.
  const [explodeOpen, setExplodeOpen] = useState(false);
  const toggleExplode = useCallback(() => {
    setExplodeOpen((open) => {
      setExplodeAmount(open ? 0 : 0.5);
      return !open;
    });
  }, []);
  const closeExplode = useCallback(() => { setExplodeOpen(false); setExplodeAmount(0); }, []);
  const [cutPlaneAxis, setCutPlaneAxis] = useState<"xy" | "xz" | "yz" | "custom">("xy");
  const [cutPlanePercent, setCutPlanePercent] = useState<number>(50);
  const [cutPlaneAngle, setCutPlaneAngle] = useState<number>(0);
  const [cutMode, setCutMode] = useState<"split" | "keep_pos" | "keep_neg">("split");
  const [cutAutoSeparate, setCutAutoSeparate] = useState<boolean>(true);
  const [cutSeparateGap, setCutSeparateGap] = useState<number>(15);
  const [cutAutoLayFlat, setCutAutoLayFlat] = useState<boolean>(false);
  const [cutCustomNormal, setCutCustomNormal] = useState<Vec3 | null>(null);
  const [cutCustomPoint, setCutCustomPoint] = useState<Vec3 | null>(null);
  /** The object a picked face belongs to, and how thick it is across that face. */
  const [cutCustomId, setCutCustomId] = useState<string | null>(null);
  const [cutCustomSize, setCutCustomSize] = useState<number>(0);
  const [cutBusy, setCutBusy] = useState<boolean>(false);
  const [cutError, setCutError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /**
   * Why the edit just applied was refused. Kept apart from `error` because
   * every build result clears `error`, and a refused edit is followed at once
   * by a rebuild — the dead-op cleanup drops the failed op — so the reason was
   * on screen for about 140ms. This one stays until it times out.
   */
  const [editNotice, setEditNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!editNotice) return;
    const timer = window.setTimeout(() => setEditNotice(null), 8000);
    return () => window.clearTimeout(timer);
  }, [editNotice]);
  const [sceneBusy, setSceneBusy] = useState(false);
  const busy = sceneBusy;
  // Timestamp sceneBusy last turned true, so the "still working" hint (below)
  // only shows up once it's genuinely been a while — an ordinary rebuild
  // finishes in well under a second, and flashing a "this can take minutes"
  // note for every routine edit would just be noise. Scoped to sceneBusy
  // specifically (see above) rather than the combined busy flag, so it can't
  // be left showing a stale multi-minute stretch attributable to a
  // buildResult call the user no longer cares about.
  const [busySince, setBusySince] = useState<number | null>(null);
  const [busyNow, setBusyNow] = useState(Date.now());
  useEffect(() => {
    if (!sceneBusy) {
      setBusySince(null);
      return;
    }
    setBusySince((prev) => prev ?? Date.now());
  }, [sceneBusy]);

  // Has the kernel finished building this document even once? Only the FIRST
  // build is the scene opening; every one after it is a rebuild of an edit
  // the user just made. Without this, pulling a face put an "Opening scene"
  // dialog back up on a scene that was plainly already open.
  const hasBuilt = useRef(false);
  const [sceneOpened, setSceneOpened] = useState(false);
  useEffect(() => {
    if (sceneBusy) hasBuilt.current = true;
    else if (hasBuilt.current) setSceneOpened(true);
  }, [sceneBusy]);

  // Keep the elapsed-time readout moving for every long-running operation.
  useEffect(() => {
    if (!sceneBusy && !exporting && !fileOperation) return;
    setBusyNow(Date.now());
    const t = setInterval(() => setBusyNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [sceneBusy, exporting, fileOperation]);

  // Project/file opening begins before the document changes, then continues
  // through the asynchronous kernel rebuild. Keep its progress card visible
  // until that rebuild has genuinely finished (and briefly handle an empty
  // project, which has no build phase at all).
  useEffect(() => {
    if (!fileOperation) return;
    // File reads do not have kernel progress events. Do not let the empty-
    // project fallback below dismiss the card while a large file is still
    // being read or parsed.
    if (!fileOperation.waitingForScene) return;
    if (sceneBusy && !fileOperation.sawSceneBusy) {
      setFileOperation((current) => current ? { ...current, sawSceneBusy: true } : null);
      return;
    }
    if (!sceneBusy && fileOperation.sawSceneBusy) {
      const t = window.setTimeout(() => setFileOperation(null), 250);
      return () => window.clearTimeout(t);
    }
    if (!sceneBusy && busyNow - fileOperation.startedAt > 1200) {
      setFileOperation(null);
    }
  }, [sceneBusy, fileOperation, busyNow]);

  const saveLabel = storageBlocked
    ? "⚠ Autosave unavailable — this browser is blocking local storage."
    : savedAt
      ? `Saved ${timeAgo(savedAt, now)}`
      : nodes.length
        ? "Saving…"
        : "Autosaves to this browser";

  const selected = selectedIds.length ? findNode(nodes, selectedIds[selectedIds.length - 1]) : null;

  const [rightPanelTab, setRightPanelTab] = useState<"shapes" | "properties">("shapes");
  // A short glow on the shape library, so "Add a shape" visibly goes somewhere
  // even when the library was already open (it used to look like it did
  // nothing at all).
  const [libraryFlash, setLibraryFlash] = useState(0);
  const showShapeLibrary = useCallback(() => {
    setToolMode("select");
    setRightPanelTab("shapes");
    setLibraryFlash((n) => n + 1);
  }, []);
  const prevSelectionKeyRef = useRef<string>("");

  useEffect(() => {
    const currentKey = selectedIds.join(",");
    const wasEmpty = prevSelectionKeyRef.current === "";
    const isNowEmpty = currentKey === "";

    if (wasEmpty && !isNowEmpty) {
      setRightPanelTab("properties");
    } else if (!wasEmpty && isNowEmpty) {
      setRightPanelTab("shapes");
    } else if (!wasEmpty && !isNowEmpty && currentKey !== prevSelectionKeyRef.current) {
      setRightPanelTab("properties");
    }
    if (currentKey !== prevSelectionKeyRef.current && selectedIds.length !== 2) {
      setSpacingOpen(false);
    }
    prevSelectionKeyRef.current = currentKey;
  }, [selectedIds]);
  // A compound shape (group/edit/build/import) has no width/depth/height
  // parameter to read the way a primitive does — its real size only exists
  // in its evaluated mesh. Measured in the node's own LOCAL frame (before
  // scale/rotation/position), matching exactly what a primitive's raw
  // parameter already describes, so the Inspector can show it the same way:
  // an editable millimetre field, not a bare percentage.
  const selectedLocalSize = useMemo((): Vec3 | null => {
    if (!selected) return null;
    // A plain "Group" (assembly) builds no mesh of its own — its children
    // build independently — so its size is the union of those children in
    // the group's own frame (before the group's scale), found here.
    if (isGroup(selected) && selected.op === "assembly") {
      const min: Vec3 = [Infinity, Infinity, Infinity];
      const max: Vec3 = [-Infinity, -Infinity, -Infinity];
      const visit = (list: SceneNode[], scale: Vec3, offset: Vec3): boolean => {
        for (const child of list) {
          if (child.hidden) continue;
          if (isGroup(child) && child.op === "assembly") {
            // Nested group: scale/position only; a rotated one can't be
            // boxed this cheaply, so give up (falls back to the % view).
            if (child.rotation.some((r) => Math.abs(r) > 1e-6)) return false;
            const s = child.scale.map((v, i) => v * scale[i]) as Vec3;
            const o = child.position.map((v, i) => offset[i] + v * scale[i]) as Vec3;
            if (!visit(child.children, s, o)) return false;
            continue;
          }
          const part = parts.find((p) => p.id === child.id);
          if (!part) continue;
          const b = displayedMeshBounds(part.mesh, child);
          for (let a = 0; a < 3; a++) {
            min[a] = Math.min(min[a], offset[a] + b.min[a] * scale[a]);
            max[a] = Math.max(max[a], offset[a] + b.max[a] * scale[a]);
          }
        }
        return true;
      };
      if (!visit(selected.children, [1, 1, 1], [0, 0, 0]) || !min.every(Number.isFinite)) return null;
      const size = max.map((v, i) => v - min[i]) as Vec3;
      return size.every((v) => v > 1e-6) ? size : null;
    }
    const part = parts.find((p) => p.id === selected.id);
    if (!part) return null;
    const bounds = localMeshBounds(part.mesh);
    if (!bounds) return null;
    const size = bounds.max.map((v, i) => v - bounds.min[i]) as Vec3;
    return size.every((v) => v > 1e-6) ? size : null;
  }, [selected, parts]);
  // How tall the selected part's whole object is as currently drawn, for the
  // Hinge panel. The viewport applies a changed hinge angle just AFTER React
  // renders it, so this reads the scene on the next frame, not during render.
  const [hingePose, setHingePose] = useState<{ name: string; height: number; top: number } | null>(null);
  const [hingePicking, setHingePicking] = useState(false);
  // Whether a hinged part shows the draggable pivot gizmo (off = the part's
  // normal move gizmo, as before).
  const [hingeGizmo, setHingeGizmoOn] = useState(true);
  const hingeGizmoRef = useRef(true);
  hingeGizmoRef.current = hingeGizmo;
  useEffect(() => { sceneRef.current?.setHingeGizmo(hingeGizmo); }, [hingeGizmo]);
  // Picking a pivot is only meaningful on the CLOSED part, so a part that is
  // open is closed first and put back to the same angle afterwards.
  const pickHingePivot = useCallback(() => {
    const scene = sceneRef.current;
    const state = useDoc.getState();
    const id = state.selectedIds[state.selectedIds.length - 1];
    const node = id ? findNode(state.nodes, id) : null;
    if (!scene || !node) return;
    if (hingePicking) { scene.cancelHingePick(); return; }
    const previous = node.hinge;
    const angle = previous?.angle ?? 0;
    if (previous && angle > 0) state.setHinge(id, { ...previous, angle: 0 });
    setHingePicking(true);
    scene.beginHingePick(id, (point) => {
      setHingePicking(false);
      const base = previous ?? { point: [0, 0, 0] as Vec3, axis: [-1, 0, 0] as Vec3, angle: 0 };
      useDoc.getState().setHinge(id, { ...base, point: point ?? base.point, angle });
    });
  }, [hingePicking]);
  const hingeAngle = selected?.hinge?.angle;
  useEffect(() => {
    const id = selected?.id;
    if (!id) { setHingePose(null); return; }
    const frame = requestAnimationFrame(() => setHingePose(sceneRef.current?.poseHeight(id) ?? null));
    return () => cancelAnimationFrame(frame);
  }, [selected?.id, hingeAngle, parts, nodes]);

  /** Triangles in the selected object's built mesh, for the sketch quality readout. */
  const selectedTriangleCount = useMemo((): number | null => {
    if (!selected) return null;
    const part = parts.find((p) => p.id === selected.id);
    return part ? Math.floor(part.mesh.faces.triangles.length / 3) : null;
  }, [selected, parts]);
  // Multi-select has no single node to read a Size/Position from the way one
  // selected object (or a Group, which IS one node) does. Its own combined
  // WORLD bounding box is the only real answer — the same box the resize
  // cage already draws around a multi-selection (see Scene.
  // getSelectionBounds) — so this is that same computation done in plain
  // React state instead of read off the live viewport, to stay reactive the
  // same way selectedLocalSize above already is. Null with no selected mesh, or
  // once none of them have a built mesh yet.
  const selectionBounds = useMemo((): { min: Vec3; max: Vec3 } | null => {
    if (selectedIds.length < 1) return null;
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    let count = 0;
    for (const id of selectedIds) {
      const node = findNode(nodes, id);
      const part = parts.find((p) => p.id === id);
      if (!node || node.hidden || !part) continue;
      const bounds = displayedMeshBounds(part.mesh, node);
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis], bounds.min[axis]);
        max[axis] = Math.max(max[axis], bounds.max[axis]);
      }
      count++;
    }
    return count > 0 && min.every(Number.isFinite) ? { min, max } : null;
  }, [selectedIds, nodes, parts]);
  // Scales every selected object about the selection's own shared box
  // centre — see Scene.resizeSelectionAxis for the actual maths, the same
  // the multi-target resize DRAG already applies live. One undo step for
  // however many objects that touches, matching setPositions's own align-
  // click precedent.
  const resizeSelectionAxis = useCallback(
    (axis: 0 | 1 | 2, mm: number) => {
      const updates = sceneRef.current?.resizeSelectionAxis(axis, mm, resizeConstrained) ?? [];
      if (!updates.length) return;
      beginHistoryBatch();
      for (const { id, scale, position } of updates) setTransform(id, { scale, position });
      endHistoryBatch();
    },
    [resizeConstrained, setTransform],
  );
  // Translates the whole selection as one rigid body so its shared box
  // centre lands on the typed value — everything keeps its size and its
  // position relative to the rest of the selection.
  const moveSelectionAxis = useCallback(
    (axis: 0 | 1 | 2, mm: number) => {
      const updates = sceneRef.current?.moveSelectionAxis(axis, mm) ?? [];
      if (!updates.length) return;
      beginHistoryBatch();
      for (const { id, position } of updates) setTransform(id, { position });
      endHistoryBatch();
    },
    [setTransform],
  );
  const mirrorSelection = useCallback((axes: [boolean, boolean, boolean]) => {
    if (!selectionBounds || !selectedIds.length) return;
    const centre: Vec3 = [
      (selectionBounds.min[0] + selectionBounds.max[0]) / 2,
      (selectionBounds.min[1] + selectionBounds.max[1]) / 2,
      (selectionBounds.min[2] + selectionBounds.max[2]) / 2,
    ];
    beginHistoryBatch();
    for (const id of selectedIds) {
      const node = findNode(useDoc.getState().nodes, id);
      const part = parts.find((candidate) => candidate.id === id);
      if (!node || node.hidden || !part) continue;
      const bounds = displayedMeshBounds(part.mesh, node);
      const objectCentre: Vec3 = [
        (bounds.min[0] + bounds.max[0]) / 2,
        (bounds.min[1] + bounds.max[1]) / 2,
        (bounds.min[2] + bounds.max[2]) / 2,
      ];
      const position: Vec3 = [...node.position];
      const scale: Vec3 = [...node.scale];
      for (let axis = 0; axis < 3; axis++) {
        if (!axes[axis]) continue;
        position[axis] += 2 * (centre[axis] - objectCentre[axis]);
        scale[axis] = -scale[axis];
      }
      setTransform(id, { position, scale });
    }
    endHistoryBatch();
    setMirrorMenuOpen(false);
  }, [parts, selectionBounds, selectedIds, setTransform]);
  const hasAssemblyGroup = selectedIds.some((id) => {
    return !!findAssemblyOwner(nodes, id);
  });
  const canGroup = selectedIds.length >= 2;
  const canCombine = selectedIds.length >= 2 || (selectedIds.length === 1 && hasAssemblyGroup);
  const canUngroup = selectedIds.some((id) => {
    const n = findNode(nodes, id);
    if (n && isGroup(n)) return true;
    return !!findAssemblyOwner(nodes, id);
  });
  const spacingSelection = useMemo(() => {
    if (selectedIds.length !== 2) return null;
    const fixedId = selectedIds[spacingSwapped ? 1 : 0];
    const movingId = selectedIds[spacingSwapped ? 0 : 1];
    const fixedNode = findNode(nodes, fixedId);
    const movingNode = findNode(nodes, movingId);
    return fixedNode && movingNode
      ? { fixedNode, movingNode }
      : null;
  }, [nodes, selectedIds, spacingSwapped]);

  useEffect(() => setSpacingSwapped(false), [selectedIds[0], selectedIds[1]]);
  useEffect(() => {
    if (selectedIds.length === 2) {
      setAlignAnchorId(selectedIds[1]);
    } else {
      setAlignAnchorId(null);
    }
  }, [selectedIds[0], selectedIds[1], selectedIds.length]);

  useEffect(() => {
    if (toolMode === "align" && selectedIds.length < 2) {
      setToolMode("select");
    }
  }, [toolMode, selectedIds.length]);

  const effectiveAlignFixedId = alignAnchorId;
  const currentAnchorNode = effectiveAlignFixedId ? findNode(nodes, effectiveAlignFixedId) : null;
  const currentAnchorName = currentAnchorNode ? currentAnchorNode.name : "None (align to bounds)";

  const currentMovingId = selectedIds.length === 2 && effectiveAlignFixedId
    ? (selectedIds[0] === effectiveAlignFixedId ? selectedIds[1] : selectedIds[0])
    : null;
  const currentMovingNode = currentMovingId ? findNode(nodes, currentMovingId) : null;

  const handleSelectAnchor = useCallback((id: string | null) => {
    setAlignAnchorId(id);
    if (id && selectedIds.length === 2) {
      setSpacingSwapped(id === selectedIds[1]);
    }
  }, [selectedIds]);

  const handleSwapAlign = useCallback(() => {
    if (selectedIds.length === 2) {
      const current = effectiveAlignFixedId ?? selectedIds[1];
      const next = current === selectedIds[0] ? selectedIds[1] : selectedIds[0];
      setAlignAnchorId(next);
      setSpacingSwapped(next === selectedIds[1]);
      sceneRef.current?.setAlignFixedId(next);
    }
  }, [selectedIds, effectiveAlignFixedId]);

  // Only offers this between two TOP-LEVEL objects: meshBounds reads
  // position/rotation/scale as world-space, which is only true at the root —
  // a node nested in a group stores those relative to it (see liftToWorld's
  // own doc comment). `nodes.find` (not the recursive findNode) is what
  // enforces that restriction here.
  const connectorSeam = useMemo(() => {
    if (selectedIds.length !== 2) return null;
    const aId = selectedIds[connectorSwapped ? 1 : 0];
    const bId = selectedIds[connectorSwapped ? 0 : 1];
    const plugNode = nodes.find((n) => n.id === aId);
    const socketNode = nodes.find((n) => n.id === bId);
    const plugPart = parts.find((p) => p.id === aId);
    const socketPart = parts.find((p) => p.id === bId);
    if (!plugNode || !socketNode || !plugPart || !socketPart) return null;
    const seam = findTouchingSeam(plugNode, plugPart.mesh, socketNode, socketPart.mesh);
    return seam ? { plugNode, socketNode, seam } : null;
  }, [nodes, parts, selectedIds, connectorSwapped]);

  useEffect(() => setConnectorSwapped(false), [selectedIds[0], selectedIds[1]]);

  useEffect(() => {
    setAutoJointCustomLength(null);
    setAutoJointCustomSize(null);
    setAutoJointCustomThickness(null);
    setAutoJointCustomHeight(null);
    setAutoJointCustomTaper(null);
    setAutoJointCustomSpacing(null);
    setAutoJointCustomVerticalSpacing(null);
    setAutoJointVerticalOffset(0);
    setAutoJointHorizontalOffset(0);
    setAutoJointHingeEdge("left");
  }, [autoJointShape, selectedIds[0], selectedIds[1], connectorSwapped]);

  // Builds a Plug + Socket pair centred on the shared wall between two
  // touching objects and fuses each straight into its own part.
  const computeJoineryLayout = useCallback((
    seam: TouchingSeam,
    shape: number,
    count: number,
    clearance: number,
    dovetailStopped = true,
    dovetailStopEnd = 0,
    hingeEdge: "left" | "right" | "top" | "bottom" = "left",
    requestedOrientation: "horizontal" | "vertical" | "grid" = "horizontal",
    dominoRotation: number = 0,
    verticalOffset: number = 0,
    horizontalOffset: number = 0,
  ) => {
    const { axis, point, normal, footprint } = seam;

    const zAxis = new THREE.Vector3(...normal).normalize();
    let yAxis = Math.abs(normal[2]) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();
    yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();

    const hingeRunsAcrossWidth = shape === 5 && (hingeEdge === "top" || hingeEdge === "bottom");
    const localX = hingeRunsAcrossWidth ? yAxis.clone().negate() : xAxis;
    const localY = hingeRunsAcrossWidth ? xAxis : yAxis;
    const rotMatrix = new THREE.Matrix4().makeBasis(localX, localY, zAxis);
    const euler = new THREE.Euler().setFromRotationMatrix(rotMatrix, "XYZ");
    let rotZDeg = (euler.z / Math.PI) * 180;
    if ((shape === 3 || shape === 0) && dominoRotation === 90) {
      rotZDeg = (rotZDeg + 90) % 360;
    }
    const rotationDeg: Vec3 = [
      (euler.x / Math.PI) * 180,
      (euler.y / Math.PI) * 180,
      rotZDeg,
    ];

    // For Part A cutter (pointing into Part A along -zAxis):
    const plugLocalX = localX.clone().negate();
    const plugLocalY = localY.clone();
    const plugZAxis = zAxis.clone().negate();
    const plugRotMatrix = new THREE.Matrix4().makeBasis(plugLocalX, plugLocalY, plugZAxis);
    const plugEuler = new THREE.Euler().setFromRotationMatrix(plugRotMatrix, "XYZ");
    let plugRotZDeg = (plugEuler.z / Math.PI) * 180;
    if ((shape === 3 || shape === 0) && dominoRotation === 90) {
      plugRotZDeg = (plugRotZDeg + 90) % 360;
    }
    const plugRotationDeg: Vec3 = [
      (plugEuler.x / Math.PI) * 180,
      (plugEuler.y / Math.PI) * 180,
      plugRotZDeg,
    ];

    const j = (axis + 1) % 3;
    const wallHeight = axis === 2
      ? Math.max(footprint[0], footprint[1])
      : (j === 2 ? footprint[0] : footprint[1]);
    const wallWidth = axis === 2
      ? Math.min(footprint[0], footprint[1])
      : (j === 2 ? footprint[1] : footprint[0]);

    const minWallDim = Math.min(wallWidth, wallHeight);
    let warning: string | null = null;
    let isValid = true;

    if (minWallDim < 4) {
      warning = "Touching face is too small (< 4mm) to fit joinery.";
      isValid = false;
    }

    const wallMargin = Math.max(1.5, minWallDim * 0.15);

    const isWidthLonger = wallWidth >= wallHeight;
    const spacingVec = isWidthLonger ? xAxis : yAxis;

    const effectiveCount = shape === 5
      ? Math.max(3, Math.min(9, Math.round(count) % 2 === 0 ? Math.round(count) + 1 : Math.round(count)))
      : Math.max(1, Math.min(8, Math.round(count)));
    const clampSize = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

    // Safe depth calculation preventing punch-through on blind holes
    const rawMaterialDepth = seam.availableDepth ?? seam.depthB;
    const hasValidMaterialDepth = rawMaterialDepth !== undefined && Number.isFinite(rawMaterialDepth) && rawMaterialDepth >= 1.2;
    const materialDepth = hasValidMaterialDepth ? rawMaterialDepth : undefined;
    const safeBackWall = 1.0; // Maintain at least 1.0mm solid bottom wall
    const maxSafeDepth = hasValidMaterialDepth
      ? Math.max(1.0, Math.min(materialDepth! - safeBackWall - clearance, materialDepth! * 0.65))
      : 12;

    const effTaper = (autoJointCustomTaper !== undefined && autoJointCustomTaper !== null && autoJointCustomTaper >= 2)
      ? autoJointCustomTaper
      : 20;

    const autoHeight = Math.min(maxSafeDepth * 0.75, clampSize((minWallDim - 2 * wallMargin) * 0.40, 2.0, 12));
    const effHeight = (autoJointCustomHeight !== undefined && autoJointCustomHeight !== null && autoJointCustomHeight > 0)
      ? autoJointCustomHeight
      : (shape === 6 ? Math.min(0.55, Math.max(0.30, 2 * 0.12)) : autoHeight);

    // A dovetail lying horizontally runs along the face's width, so its rail
    // length comes from the width and its base width from the height.
    const railAcross = shape === 0 && dominoRotation === 90;
    const crossAvail = railAcross ? wallHeight : wallWidth;
    const railAvail = railAcross ? wallWidth : wallHeight;
    // A horizontal rail runs along the face, so several of them can only sit one
    // above the other: spreading them along the face would put them end to end.
    const orientation: "horizontal" | "vertical" | "grid" = railAcross ? "vertical" : requestedOrientation;
    const autoDovetailW = effectiveCount === 1 || railAcross
      ? clampSize((crossAvail - 2 * wallMargin) * 0.45, 4, 25)
      : clampSize(((crossAvail - 2 * wallMargin) / effectiveCount) * 0.55, 3, 25);

    let pinRadius = 0;
    let dovetailLen = Math.max(4, Math.round(railAvail));
    let dovetailShift = 0;
    let entryExtension = 0;

    // Feature sizes in local plane
    const isUpright = (shape === 3 && dominoRotation === 90);
    const effDominoW = (autoJointCustomSize !== undefined && autoJointCustomSize !== null && autoJointCustomSize > 0)
      ? autoJointCustomSize
      : 22;
    const effDominoT = (autoJointCustomThickness !== undefined && autoJointCustomThickness !== null && autoJointCustomThickness > 0)
      ? autoJointCustomThickness
      : 8;

    let itemWidth = 0;
    let itemHeight = 0;

    if (shape === 0) {
      const baseW = (autoJointCustomSize !== undefined && autoJointCustomSize !== null && autoJointCustomSize > 0)
        ? autoJointCustomSize
        : autoDovetailW;
      if (dovetailStopped) {
        const stopThickness = Math.max(3.0, Math.min(12.0, Math.round(railAvail * 0.25)));
        dovetailLen = Math.max(4.0, railAvail - stopThickness);
        dovetailShift = dovetailStopEnd === 0 ? stopThickness / 2 : -stopThickness / 2;
        entryExtension = dovetailStopEnd === 0
          ? (seam.socketTopExtension ?? 0)
          : (seam.socketBottomExtension ?? 0);
      } else {
        entryExtension = (seam.socketTopExtension ?? 0) + (seam.socketBottomExtension ?? 0);
      }
      const flankFlare = 2 * effHeight * Math.tan((effTaper * Math.PI) / 180);
      const crossSize = baseW + flankFlare + 2 * clearance;
      // The rail the user sized, not the automatic one, decides how much room
      // is left to move it up or down the face.
      const railSize = (autoJointCustomLength !== undefined && autoJointCustomLength !== null && autoJointCustomLength > 0)
        ? autoJointCustomLength
        : dovetailLen;
      itemWidth = railAcross ? railSize : crossSize;
      itemHeight = railAcross ? crossSize : railSize;
    } else if (shape === 3) {
      itemWidth = isUpright ? effDominoT : effDominoW;
      itemHeight = isUpright ? effDominoW : effDominoT;
    } else if (shape === 6 || shape === 5 || shape === 1 || shape === 2) {
      const maxR = Math.min(
        ((wallHeight - 2 * wallMargin) / 2) * 0.75,
        ((wallWidth - 2 * wallMargin) / 2) * 0.75
      );
      pinRadius = clampSize(maxR, 1.2, 12);
      itemWidth = 2 * pinRadius;
      itemHeight = 2 * pinRadius;
    }

    // Horizontal Spacing calculation (along xAxis)
    const maxCenterSpanX = Math.max(0, wallWidth - 2 * wallMargin - itemWidth);
    const autoPitchX = effectiveCount > 1 ? Math.round((maxCenterSpanX / (effectiveCount - 1)) * 10) / 10 : 0;
    const minPitchX = Math.max(2.0, Math.round((itemWidth + 2.0) * 10) / 10);
    const maxPitchX = Math.max(minPitchX, autoPitchX);
    const effPitchX = (autoJointCustomSpacing !== undefined && autoJointCustomSpacing !== null && autoJointCustomSpacing > 0)
      ? Math.max(minPitchX, Math.min(maxPitchX, autoJointCustomSpacing))
      : autoPitchX;
    const centerSpanX = effectiveCount > 1 ? effPitchX * (effectiveCount - 1) : 0;

    // Vertical Spacing calculation (along yAxis)
    const maxCenterSpanY = Math.max(0, wallHeight - 2 * wallMargin - itemHeight);
    const autoPitchY = effectiveCount > 1 ? Math.round((maxCenterSpanY / (effectiveCount - 1)) * 10) / 10 : 0;
    const minPitchY = Math.max(2.0, Math.round((itemHeight + 2.0) * 10) / 10);
    const maxPitchY = Math.max(minPitchY, autoPitchY);
    const effPitchY = (autoJointCustomVerticalSpacing !== undefined && autoJointCustomVerticalSpacing !== null && autoJointCustomVerticalSpacing > 0)
      ? Math.max(minPitchY, Math.min(maxPitchY, autoJointCustomVerticalSpacing))
      : autoPitchY;
    const centerSpanY = effectiveCount > 1 ? effPitchY * (effectiveCount - 1) : 0;

    // Grid 2x2 spacing (when orientation === "grid")
    const gridPitchX = (autoJointCustomSpacing !== undefined && autoJointCustomSpacing !== null && autoJointCustomSpacing > 0)
      ? Math.max(minPitchX, Math.min(maxPitchX, autoJointCustomSpacing))
      : Math.round(maxCenterSpanX * 10) / 10;
    const gridPitchY = (autoJointCustomVerticalSpacing !== undefined && autoJointCustomVerticalSpacing !== null && autoJointCustomVerticalSpacing > 0)
      ? Math.max(minPitchY, Math.min(maxPitchY, autoJointCustomVerticalSpacing))
      : Math.round(maxCenterSpanY * 10) / 10;

    // Vertical Position / Offset (Up/Down shift along yAxis) bounds:
    let occupiedHeight = itemHeight;
    if (effectiveCount > 1) {
      if (orientation === "vertical") occupiedHeight = centerSpanY + itemHeight;
      else if (orientation === "grid") occupiedHeight = gridPitchY + itemHeight;
    }
    const maxVerticalShift = Math.max(0, Math.round(((wallHeight - 2 * wallMargin - occupiedHeight) / 2) * 10) / 10);
    const effVOffset = Math.max(-maxVerticalShift, Math.min(maxVerticalShift, verticalOffset));

    // Horizontal Position: the same idea across the face's width.
    let occupiedWidth = itemWidth;
    if (effectiveCount > 1) {
      if (orientation === "horizontal") occupiedWidth = centerSpanX + itemWidth;
      else if (orientation === "grid") occupiedWidth = gridPitchX + itemWidth;
    }
    const maxHorizontalShift = Math.max(0, Math.round(((wallWidth - 2 * wallMargin - occupiedWidth) / 2) * 10) / 10);
    const effHOffset = Math.max(-maxHorizontalShift, Math.min(maxHorizontalShift, horizontalOffset));

    const targetPoints: Vec3[] = [];
    if (shape === 5) {
      const alongX = hingeEdge === "left" || hingeEdge === "right";
      const offsetAxis = alongX ? xAxis : yAxis;
      const offsetDistance = (alongX ? wallWidth : wallHeight) / 2;
      const sign = hingeEdge === "left" || hingeEdge === "top" ? 1 : -1;
      const hingeOffset = offsetDistance * sign;
      targetPoints.push([
        point[0] + offsetAxis.x * hingeOffset,
        point[1] + offsetAxis.y * hingeOffset,
        point[2] + offsetAxis.z * hingeOffset,
      ]);
    } else {
      // Where the whole group sits: centred on the face, moved by the Horizontal
      // and Vertical Position sliders. A dovetail with a stop shelf is also
      // shifted off-centre along the rail so the shelf has room.
      // The stop shelf sits at one end of the rail: up/down the face for a
      // vertical rail, and along the width (rail's local y turned 90 deg) for a horizontal one.
      const shelfShift = shape === 0 ? dovetailShift : 0;
      const shiftY = (railAcross ? 0 : shelfShift) + effVOffset;
      const baseX = effHOffset + (railAcross ? -shelfShift : 0);
      // A dovetail spreads along the face's width; the other shapes along its longer side.
      const rowAxis = shape === 0 ? xAxis : spacingVec;
      const put = (gx: number, gy: number, axisX: THREE.Vector3 = xAxis): Vec3 => [
        point[0] + axisX.x * gx + yAxis.x * gy,
        point[1] + axisX.y * gx + yAxis.y * gy,
        point[2] + axisX.z * gx + yAxis.z * gy,
      ];
      if (effectiveCount === 1) {
        targetPoints.push(put(baseX, shiftY));
      } else if (orientation === "grid" && effectiveCount >= 4) {
        const halfGX = gridPitchX / 2;
        const halfGY = gridPitchY / 2;
        for (const [gx, gy] of [[-halfGX, -halfGY], [halfGX, -halfGY], [-halfGX, halfGY], [halfGX, halfGY]]) {
          targetPoints.push(put(baseX + gx, shiftY + gy));
        }
      } else if (orientation === "vertical") {
        for (let i = 0; i < effectiveCount; i++) {
          targetPoints.push(put(baseX, shiftY + (-0.5 + i / (effectiveCount - 1)) * centerSpanY));
        }
      } else {
        for (let i = 0; i < effectiveCount; i++) {
          const along = (-0.5 + i / (effectiveCount - 1)) * centerSpanX;
          const row = put(0, shiftY, rowAxis);
          // rowAxis may differ from xAxis, so add the slider move along xAxis separately.
          targetPoints.push([
            row[0] + rowAxis.x * along + xAxis.x * baseX,
            row[1] + rowAxis.y * along + xAxis.y * baseX,
            row[2] + rowAxis.z * along + xAxis.z * baseX,
          ]);
        }
      }
    }

    const autoLength = shape === 0
      ? dovetailLen
      : (shape === 5
          ? Math.max(8, Math.round(hingeRunsAcrossWidth ? wallWidth : wallHeight))
          : (shape === 3
              ? 20
              : (hasValidMaterialDepth
                  ? Math.min(maxSafeDepth, clampSize(minWallDim * 0.45, 1.5, 25))
                  : clampSize(minWallDim * 0.45, 2.5, 15))));

    const effLength = (autoJointCustomLength !== undefined && autoJointCustomLength !== null && autoJointCustomLength > 0)
      ? autoJointCustomLength
      : autoLength;

    // Hinge length runs along the face boundary, so it cannot punch through
    // the receiving wall in the way a pin, key, or pocket can.
    // A dovetail's rail runs ALONG the face; how far it cuts in is its flare height.
    const cutDepth = shape === 0 ? effHeight : effLength;
    const isPunchThrough = shape !== 5 && hasValidMaterialDepth && (cutDepth + clearance >= materialDepth!);

    // Auto diameter/width/radius:
    const autoRadius = (shape === 5 || shape === 1 || shape === 2 || shape === 6)
      ? pinRadius
      : clampSize(minWallDim * 0.22, 1.0, 12);
    const effRadius = (autoJointCustomSize !== undefined && autoJointCustomSize !== null && autoJointCustomSize > 0)
      ? autoJointCustomSize / 2
      : autoRadius;

    const autoWidth = shape === 0
      ? autoDovetailW
      : (shape === 3 ? 22 : itemWidth);
    const effWidth = (autoJointCustomSize !== undefined && autoJointCustomSize !== null && autoJointCustomSize > 0 && shape !== 1 && shape !== 5 && shape !== 6)
      ? autoJointCustomSize
      : autoWidth;

    const autoThickness = shape === 3
      ? 8
      : (shape === 6 ? 2 * effRadius : clampSize(wallHeight * 0.28, 2.5, 12));
    const effThickness = (autoJointCustomThickness !== undefined && autoJointCustomThickness !== null && autoJointCustomThickness > 0)
      ? autoJointCustomThickness
      : autoThickness;

    const sizeParams: Record<string, number> = {
      shape,
      radius: (shape === 1 || shape === 5) ? effRadius : autoRadius,
      length: effLength,
      width: effWidth,
      height: effHeight,
      thickness: effThickness,
      hookDepth: effHeight,
      knuckleCount: shape === 5 ? effectiveCount : 3,
      taperAngle: effTaper,
      chamfer: 1,
      fillet: shape === 3 ? 99 : 1, // 99 triggers full rounded Domino bullnose for Tenon
      clearance,
      stopped: dovetailStopped ? 1 : 0,
      stopEnd: dovetailStopEnd,
      entryExtension,
      sides: (shape === 5 || shape === 1 || shape === 4) ? autoJointHingeSides : 64,
    };

    return {
      rotationDeg,
      plugRotationDeg,
      targetPoints,
      sizeParams,
      effectiveCount,
      wallWidth,
      wallHeight,
      minWallDim,
      materialDepth,
      maxSafeDepth,
      autoLength,
      autoRadius,
      autoWidth,
      autoThickness,
      autoHeight,
      autoPitch: orientation === "vertical" ? autoPitchY : autoPitchX,
      effLength,
      effRadius,
      effWidth,
      effThickness,
      effHeight,
      effTaper,
      effPitch: orientation === "vertical" ? effPitchY : effPitchX,
      minPitch: orientation === "vertical" ? minPitchY : minPitchX,
      maxPitch: orientation === "vertical" ? maxPitchY : maxPitchX,
      effPitchX,
      minPitchX,
      maxPitchX,
      effPitchY,
      minPitchY,
      maxPitchY,
      maxVerticalShift,
      effVOffset,
      maxHorizontalShift,
      effHOffset,
      isPunchThrough,
      warning,
      isValid,
    };
  }, [autoJointCustomLength, autoJointCustomSize, autoJointCustomThickness, autoJointCustomHeight, autoJointCustomTaper, autoJointCustomSpacing, autoJointCustomVerticalSpacing, autoJointVerticalOffset, autoJointHingeEdge, autoJointHingeSides]);

  const resetAllJointSettings = useCallback(() => {
    setAutoJointCount(autoJointShape === 0 ? 1 : (autoJointShape === 5 ? 3 : 2));
    setAutoJointClearance(0.15);
    setAutoJointDovetailStopped(true);
    setAutoJointDovetailStopEnd(0);
    setAutoJointCustomLength(null);
    setAutoJointCustomSize(null);
    setAutoJointCustomThickness(null);
    setAutoJointCustomHeight(null);
    setAutoJointCustomTaper(null);
    setAutoJointCustomSpacing(null);
    setAutoJointCustomVerticalSpacing(null);
    setAutoJointVerticalOffset(0);
    setAutoJointHorizontalOffset(0);
    setAutoJointOrientation("horizontal");
    setAutoJointDominoRotation(0);
    setAutoJointHingeEdge("left");
    setAutoJointHingeSides(64);
  }, [autoJointShape]);

  const addConnectorJoint = useCallback(() => {
    if (!connectorSeam) return;
    const { plugNode, socketNode, seam } = connectorSeam;
    const layout = computeJoineryLayout(
      seam,
      autoJointShape,
      autoJointCount,
      autoJointClearance,
      autoJointDovetailStopped,
      autoJointDovetailStopEnd,
      autoJointHingeEdge,
      autoJointOrientation,
      autoJointDominoRotation,
      autoJointVerticalOffset,
      autoJointHorizontalOffset,
    );
    if (!layout.isValid) return;

    beginHistoryBatch();

    if (autoJointShape === 5) {
      // Print-in-Place Hinge:
      // Separate the two bodies by an automatic physical print clearance along the seam normal
      // so facing walls never weld together during slicing or printing!
      const seamGap = Math.max(0.08, autoJointClearance);
      const halfGap = seamGap / 2;
      const zAxis = new THREE.Vector3(...seam.normal).normalize();

      setTransform(plugNode.id, {
        position: [
          plugNode.position[0] - zAxis.x * halfGap,
          plugNode.position[1] - zAxis.y * halfGap,
          plugNode.position[2] - zAxis.z * halfGap,
        ],
      });
      setTransform(socketNode.id, {
        position: [
          socketNode.position[0] + zAxis.x * halfGap,
          socketNode.position[1] + zAxis.y * halfGap,
          socketNode.position[2] + zAxis.z * halfGap,
        ],
      });

      // Part A (plugNode) gets Leaf 2 pocket cutter (fit 2) cut from box FIRST,
      // and THEN Leaf 1 solid knuckles (fit 0) unioned so the 45° cones are 100% preserved!
      const plugSolidIds: string[] = [];
      const plugCutterIds: string[] = [];
      for (const pt of layout.targetPoints) {
        addPrimitive("connector");
        const sId = useDoc.getState().selectedIds[0];
        if (sId) {
          setTransform(sId, { position: pt, rotation: layout.rotationDeg });
          for (const [k, v] of Object.entries(layout.sizeParams)) setParam(sId, k, v);
          setParam(sId, "fit", 0);
          plugSolidIds.push(sId);
        }
        addPrimitive("connector");
        const cId = useDoc.getState().selectedIds[0];
        if (cId) {
          setTransform(cId, { position: pt, rotation: layout.rotationDeg });
          for (const [k, v] of Object.entries(layout.sizeParams)) setParam(cId, k, v);
          setParam(cId, "fit", 2);
          setHole(cId, true);
          plugCutterIds.push(cId);
        }
      }
      selectMany([plugNode.id, ...plugCutterIds], false);
      combine("union");
      const plugCutId = useDoc.getState().selectedIds[0] ?? plugNode.id;
      selectMany([plugCutId, ...plugSolidIds], false);
      combine("union");
      const plugCombinedId = useDoc.getState().selectedIds[0];
      if (plugCombinedId) rename(plugCombinedId, `${plugNode.name} (Hinge Leaf 1)`);

      // Part B (socketNode) gets Leaf 1 pocket cutter (fit 3) cut from box FIRST,
      // and THEN Leaf 2 solid knuckle (fit 1) unioned so the 45° cone & cup are 100% preserved!
      const sockSolidIds: string[] = [];
      const sockCutterIds: string[] = [];
      for (const pt of layout.targetPoints) {
        addPrimitive("connector");
        const sId = useDoc.getState().selectedIds[0];
        if (sId) {
          setTransform(sId, { position: pt, rotation: layout.rotationDeg });
          for (const [k, v] of Object.entries(layout.sizeParams)) setParam(sId, k, v);
          setParam(sId, "fit", 1);
          sockSolidIds.push(sId);
        }
        addPrimitive("connector");
        const cId = useDoc.getState().selectedIds[0];
        if (cId) {
          setTransform(cId, { position: pt, rotation: layout.rotationDeg });
          for (const [k, v] of Object.entries(layout.sizeParams)) setParam(cId, k, v);
          setParam(cId, "fit", 3);
          setHole(cId, true);
          sockCutterIds.push(cId);
        }
      }
      selectMany([socketNode.id, ...sockCutterIds], false);
      combine("union");
      const sockCutId = useDoc.getState().selectedIds[0] ?? socketNode.id;
      selectMany([sockCutId, ...sockSolidIds], false);
      combine("union");
      const socketCombinedId = useDoc.getState().selectedIds[0];
      if (socketCombinedId) rename(socketCombinedId, `${socketNode.name} (Hinge Leaf 2)`);

      if (plugCombinedId && socketCombinedId) {
        selectMany([plugCombinedId, socketCombinedId], false);
      }
    } else if (autoJointStyle === "both_holes" && (autoJointShape === 3 || autoJointShape === 1 || autoJointShape === 2)) {
      // Both pieces get mortise pocket holes (for real Festool Dominoes or dowel pins - no protruding tenon)
      const plugConnIds: string[] = [];
      for (const pt of layout.targetPoints) {
        addPrimitive("connector");
        const id = useDoc.getState().selectedIds[0];
        if (id) {
          setTransform(id, { position: pt, rotation: layout.plugRotationDeg });
          for (const [k, v] of Object.entries(layout.sizeParams)) setParam(id, k, v);
          setParam(id, "fit", 1);
          setHole(id, true);
          plugConnIds.push(id);
        }
      }

      const socketConnIds: string[] = [];
      for (const pt of layout.targetPoints) {
        addPrimitive("connector");
        const id = useDoc.getState().selectedIds[0];
        if (id) {
          setTransform(id, { position: pt, rotation: layout.rotationDeg });
          for (const [k, v] of Object.entries(layout.sizeParams)) setParam(id, k, v);
          setParam(id, "fit", 1);
          setHole(id, true);
          socketConnIds.push(id);
        }
      }

      selectMany([plugNode.id, ...plugConnIds], false);
      combine("union");
      const plugCombinedId = useDoc.getState().selectedIds[0];
      const mortiseSuffix = autoJointShape === 3 ? "with Mortise" : (autoJointShape === 1 ? "with Dowel Hole" : "with Key Hole");
      if (plugCombinedId) rename(plugCombinedId, `${plugNode.name} (${mortiseSuffix})`);

      selectMany([socketNode.id, ...socketConnIds], false);
      combine("union");
      const socketCombinedId = useDoc.getState().selectedIds[0];
      if (socketCombinedId) rename(socketCombinedId, `${socketNode.name} (${mortiseSuffix})`);

      // Optionally generate separate standalone loose printable Domino / Dowel inserts on the bed
      const looseInsertIds: string[] = [];
      if (autoJointGenerateLooseInserts) {
        for (let idx = 0; idx < layout.targetPoints.length; idx++) {
          const pt = layout.targetPoints[idx];
          if (autoJointShape === 3) {
            addPrimitive("domino");
            const dId = useDoc.getState().selectedIds[0];
            if (dId) {
              const fullLen = Math.round(layout.effLength * 2);
              setParam(dId, "type", 1); // loose tenon insert
              setParam(dId, "thickness", layout.effThickness);
              setParam(dId, "width", layout.effWidth);
              setParam(dId, "length", fullLen);
              setParam(dId, "clearance", autoJointClearance);
              setTransform(dId, {
                position: [pt[0] + (idx + 1) * (layout.effWidth + 10), pt[1], 0],
                rotation: [0, 0, 0],
              });
              rename(dId, `Loose Domino ${layout.effThickness}x${layout.effWidth}x${fullLen}mm`);
              looseInsertIds.push(dId);
            }
          } else {
            addPrimitive("cylinder");
            const pId = useDoc.getState().selectedIds[0];
            if (pId) {
              const fullLen = Math.round(layout.effLength * 2);
              setParam(pId, "radius", layout.effRadius - autoJointClearance);
              setParam(pId, "height", fullLen);
              setTransform(pId, {
                position: [pt[0] + (idx + 1) * (layout.effRadius * 2 + 10), pt[1], 0],
                rotation: [0, 0, 0],
              });
              rename(pId, `Loose Dowel Pin D${Math.round(layout.effRadius * 2)}x${fullLen}mm`);
              looseInsertIds.push(pId);
            }
          }
        }
      }

      if (plugCombinedId && socketCombinedId) {
        selectMany([plugCombinedId, socketCombinedId, ...looseInsertIds], false);
      }
    } else {
      // Standard integrated joints (Male tenon on Part A, female socket on Part B)
      const plugConnIds: string[] = [];
      for (const pt of layout.targetPoints) {
        addPrimitive("connector");
        const id = useDoc.getState().selectedIds[0];
        if (id) {
          setTransform(id, { position: pt, rotation: layout.rotationDeg });
          for (const [k, v] of Object.entries(layout.sizeParams)) setParam(id, k, v);
          setParam(id, "fit", 0);
          plugConnIds.push(id);
        }
      }

      const socketConnIds: string[] = [];
      for (const pt of layout.targetPoints) {
        addPrimitive("connector");
        const id = useDoc.getState().selectedIds[0];
        if (id) {
          setTransform(id, { position: pt, rotation: layout.rotationDeg });
          for (const [k, v] of Object.entries(layout.sizeParams)) setParam(id, k, v);
          setParam(id, "fit", 1);
          setHole(id, true);
          socketConnIds.push(id);
        }
      }

      selectMany([plugNode.id, ...plugConnIds], false);
      combine("union");
      const plugCombinedId = useDoc.getState().selectedIds[0];
      const plugSuffix = autoJointShape === 6
        ? "Snap Tab"
        : (autoJointShape === 3
            ? "Tenon"
            : (autoJointShape === 0
                ? (layout.effectiveCount === 1 ? "Dovetail Rail" : "Dovetail Rails")
                : (layout.effectiveCount === 1 ? "Pin" : "Pins")));
      const socketSuffix = autoJointShape === 6
        ? "Snap Catch"
        : (autoJointShape === 3
            ? "Mortise"
            : (autoJointShape === 0
                ? (layout.effectiveCount === 1 ? "Dovetail Slot" : "Dovetail Slots")
                : (layout.effectiveCount === 1 ? "Socket" : "Sockets")));
      if (plugCombinedId) rename(plugCombinedId, `${plugNode.name} (${plugSuffix})`);

      selectMany([socketNode.id, ...socketConnIds], false);
      combine("union");
      const socketCombinedId = useDoc.getState().selectedIds[0];
      if (socketCombinedId) rename(socketCombinedId, `${socketNode.name} (${socketSuffix})`);

      if (plugCombinedId && socketCombinedId) {
        selectMany([plugCombinedId, socketCombinedId], false);
      }
    }

    endHistoryBatch();

    sceneRef.current?.setJoineryPreview(null);
    setToolMode("select");
  }, [connectorSeam, autoJointShape, autoJointStyle, autoJointGenerateLooseInserts, autoJointCount, autoJointClearance, autoJointDovetailStopped, autoJointDovetailStopEnd, autoJointHingeEdge, autoJointOrientation, autoJointDominoRotation, autoJointVerticalOffset, autoJointHorizontalOffset, computeJoineryLayout, addPrimitive, setTransform, setParam, setHole, selectMany, combine, rename]);

  // Live Ghost Preview in 3D viewport while in "join" toolMode
  useEffect(() => {
    if (toolMode !== "join" || !connectorSeam) {
      sceneRef.current?.setJoineryPreview(null);
      return;
    }
    const layout = computeJoineryLayout(
      connectorSeam.seam,
      autoJointShape,
      autoJointCount,
      autoJointClearance,
      autoJointDovetailStopped,
      autoJointDovetailStopEnd,
      autoJointHingeEdge,
      autoJointOrientation,
      autoJointDominoRotation,
      autoJointVerticalOffset,
      autoJointHorizontalOffset,
    );
    sceneRef.current?.setJoineryPreview({
      plugId: connectorSeam.plugNode.id,
      socketId: connectorSeam.socketNode.id,
      items: layout.targetPoints.map((pt) => ({
        position: pt,
        rotationDeg: layout.rotationDeg,
        plugRotationDeg: layout.plugRotationDeg,
        shape: autoJointShape,
        params: layout.sizeParams,
        style: (autoJointShape === 3 || autoJointShape === 1 || autoJointShape === 2) ? autoJointStyle : "integrated",
      })),
    });
    return () => {
      sceneRef.current?.setJoineryPreview(null);
    };
  }, [toolMode, connectorSeam, autoJointShape, autoJointStyle, autoJointCount, autoJointClearance, autoJointDovetailStopped, autoJointDovetailStopEnd, autoJointHingeEdge, autoJointOrientation, autoJointDominoRotation, autoJointVerticalOffset, autoJointHorizontalOffset, computeJoineryLayout]);

  // If selection changes away from 2 objects while in "join" toolMode, return to "select"
  useEffect(() => {
    if (toolMode === "join" && (selectedIds.length !== 2 || !connectorSeam)) {
      setToolMode("select");
    }
  }, [toolMode, selectedIds.length, connectorSeam]);

  // "Cut & Add Joints" asks for the Joinery tool before the halves exist as
  // meshes, so connectorSeam is null at that moment. Wait here for it instead.
  const pendingJoineryRef = useRef<string[] | null>(null);
  useEffect(() => {
    const pending = pendingJoineryRef.current;
    if (!pending) return;
    const stillSelected = selectedIds.length === 2 && pending.every((id) => selectedIds.includes(id));
    if (!stillSelected) {
      pendingJoineryRef.current = null;
    } else if (connectorSeam) {
      pendingJoineryRef.current = null;
      setToolMode("join");
    } else if (pending.every((id) => parts.some((p) => p.id === id))) {
      // Both halves are built and share no wall — nothing to join.
      pendingJoineryRef.current = null;
    }
  }, [connectorSeam, selectedIds, parts]);

  const joineryLayout = useMemo(() => {
    if (!connectorSeam) return null;
    return computeJoineryLayout(
      connectorSeam.seam,
      autoJointShape,
      autoJointCount,
      autoJointClearance,
      autoJointDovetailStopped,
      autoJointDovetailStopEnd,
      autoJointHingeEdge,
      autoJointOrientation,
      autoJointDominoRotation,
      autoJointVerticalOffset,
      autoJointHorizontalOffset,
    );
  }, [connectorSeam, autoJointShape, autoJointCount, autoJointClearance, autoJointDovetailStopped, autoJointDovetailStopEnd, autoJointHingeEdge, autoJointOrientation, autoJointDominoRotation, autoJointVerticalOffset, autoJointHorizontalOffset, computeJoineryLayout]);

  // A horizontal dovetail rail can only be stacked, so its spacing is the vertical one.
  const dovetailLiesAcross = autoJointShape === 0 && autoJointDominoRotation === 90;
  const arrangeOrientation = dovetailLiesAcross ? "vertical" : autoJointOrientation;

  const cutTargetNode = useMemo(() => {
    if (selectedIds.length !== 1) return null;
    return findNode(nodes, selectedIds[0]) ?? null;
  }, [nodes, selectedIds]);

  const cutTargetBounds = useMemo(() => {
    if (!cutTargetNode) return null;
    return sceneRef.current?.getObjectBounds(cutTargetNode.id) ?? null;
  }, [cutTargetNode, toolMode, nodes]);

  const cutPlaneGeometry = useMemo(() => {
    if (!cutTargetBounds) return null;
    const { min, max } = cutTargetBounds;
    const sizeX = Math.max(1, max[0] - min[0]);
    const sizeY = Math.max(1, max[1] - min[1]);
    const sizeZ = Math.max(1, max[2] - min[2]);
    const midX = (min[0] + max[0]) / 2;
    const midY = (min[1] + max[1]) / 2;
    const midZ = (min[2] + max[2]) / 2;

    let center: Vec3 = [midX, midY, midZ];
    let baseNormal: Vec3 = [0, 0, 1];
    let size: [number, number] = [Math.max(sizeX, sizeY) * 1.5 + 20, Math.max(sizeX, sizeY) * 1.5 + 20];
    let axisMin = min[2], axisMax = max[2], axisLength = sizeZ;

    if (cutPlaneAxis === "xy") {
      baseNormal = [0, 0, 1];
      axisMin = min[2];
      axisMax = max[2];
      axisLength = sizeZ;
      const z = min[2] + axisLength * (cutPlanePercent / 100);
      center = [midX, midY, z];
      size = [Math.max(sizeX, sizeY) * 1.5 + 20, Math.max(sizeX, sizeY) * 1.5 + 20];
    } else if (cutPlaneAxis === "xz") {
      baseNormal = [0, 1, 0];
      axisMin = min[1];
      axisMax = max[1];
      axisLength = sizeY;
      const y = min[1] + axisLength * (cutPlanePercent / 100);
      center = [midX, y, midZ];
      size = [Math.max(sizeX, sizeZ) * 1.5 + 20, Math.max(sizeX, sizeZ) * 1.5 + 20];
    } else if (cutPlaneAxis === "yz") {
      baseNormal = [1, 0, 0];
      axisMin = min[0];
      axisMax = max[0];
      axisLength = sizeX;
      const x = min[0] + axisLength * (cutPlanePercent / 100);
      center = [x, midY, midZ];
      size = [Math.max(sizeY, sizeZ) * 1.5 + 20, Math.max(sizeY, sizeZ) * 1.5 + 20];
    } else if (cutPlaneAxis === "custom" && cutCustomNormal && cutCustomPoint) {
      baseNormal = cutCustomNormal;
      // The picked point is on the face itself, so a plane there would cut
      // nothing. The slider measures how far in from that face the plane sits.
      axisMin = 0;
      axisLength = cutCustomSize > 0 ? cutCustomSize : Math.max(sizeX, sizeY, sizeZ);
      const inward = axisLength * (cutPlanePercent / 100);
      center = [
        cutCustomPoint[0] - cutCustomNormal[0] * inward,
        cutCustomPoint[1] - cutCustomNormal[1] * inward,
        cutCustomPoint[2] - cutCustomNormal[2] * inward,
      ];
      const maxDim = Math.max(sizeX, sizeY, sizeZ);
      size = [maxDim * 1.6 + 20, maxDim * 1.6 + 20];
    }

    let finalNormal = new THREE.Vector3(...baseNormal);
    if (cutPlaneAngle !== 0) {
      let rotAxis = new THREE.Vector3(1, 0, 0);
      if (Math.abs(baseNormal[0]) > 0.8) rotAxis = new THREE.Vector3(0, 1, 0);
      finalNormal.applyAxisAngle(rotAxis, (cutPlaneAngle * Math.PI) / 180);
    }
    const norm: Vec3 = [finalNormal.x, finalNormal.y, finalNormal.z];
    return {
      center,
      normal: norm,
      size,
      axisMin,
      axisMax,
      axisLength,
      currentOffsetMm: axisMin + axisLength * (cutPlanePercent / 100),
    };
  }, [cutTargetBounds, cutPlaneAxis, cutPlanePercent, cutPlaneAngle, cutCustomNormal, cutCustomPoint, cutCustomSize]);

  // Live preview for cutting plane in 3D viewport
  useEffect(() => {
    if (toolMode !== "cut" || !cutPlaneGeometry) {
      sceneRef.current?.setCutPlanePreview(null);
      return;
    }
    sceneRef.current?.setCutPlanePreview({
      center: cutPlaneGeometry.center,
      normal: cutPlaneGeometry.normal,
      size: cutPlaneGeometry.size,
      visible: true,
      // Keeping the + side throws away the - side, and the other way round.
      discard: cutTargetNode && cutMode !== "split"
        ? { id: cutTargetNode.id, side: cutMode === "keep_pos" ? -1 : 1 }
        : null,
    });
    return () => {
      sceneRef.current?.setCutPlanePreview(null);
    };
  }, [toolMode, cutPlaneGeometry, cutMode, cutTargetNode?.id]);

  // What each Keep button keeps, named the way the rest of the app names
  // directions (the nav cube: Front = -Y, Back = +Y, Left = -X, Right = +X,
  // Top = +Z) — a plane's + side is along its normal.
  const cutKeepButtons = useMemo(() => {
    const names = {
      xy: { pos: "Top", neg: "Bottom" },
      xz: { pos: "Back", neg: "Front" },
      yz: { pos: "Right", neg: "Left" },
      custom: { pos: "Outside", neg: "Inside" },
    }[cutPlaneAxis];
    const pos = { mode: "keep_pos" as const, label: names.pos };
    const neg = { mode: "keep_neg" as const, label: names.neg };
    // Read in the usual order: Top before Bottom, Front before Back, Left before Right.
    return {
      stacked: cutPlaneAxis === "xy",
      buttons: cutPlaneAxis === "xy" || cutPlaneAxis === "custom" ? [pos, neg] : [neg, pos],
    };
  }, [cutPlaneAxis]);

  // A plane lined up with a picked face belongs to the part it was picked on.
  // Selecting another part without clicking a face (the object list, say)
  // would otherwise leave it hanging where it was.
  useEffect(() => {
    if (cutPlaneAxis === "custom" && cutCustomId !== (cutTargetNode?.id ?? null)) {
      setCutPlaneAxis("xy");
      setCutCustomNormal(null);
      setCutCustomPoint(null);
      setCutCustomId(null);
    }
  }, [cutTargetNode?.id, cutPlaneAxis, cutCustomId]);

  // If selection changes away from 1 object while in "cut" toolMode, return to "select"
  useEffect(() => {
    if (toolMode === "cut" && selectedIds.length !== 1) {
      setToolMode("select");
    }
  }, [toolMode, selectedIds.length]);

  const executeCut = useCallback(async (andOpenJoinery = false) => {
    if (!cutTargetNode || !cutPlaneGeometry || cutBusy) return;
    setCutBusy(true);
    setCutError(null);
    try {
      const spec = toSpec(cutTargetNode);
      const res = await kernel.splitByPlane(spec, cutPlaneGeometry.center, cutPlaneGeometry.normal);
      if (!res || (!res.part1 && !res.part2)) {
        setCutError("Could not split model at this plane position. Ensure the plane cuts through the object.");
        setCutBusy(false);
        return;
      }

      const newNodes: ImportNode[] = [];
      const baseName = cutTargetNode.name || "Model";

      const pieces: { data: NonNullable<typeof res.part1>; suffix: string; side: 1 | -1 }[] = [];
      if ((cutMode === "split" || cutMode === "keep_pos") && res.part1) {
        pieces.push({ data: res.part1, suffix: "Part A", side: 1 });
      }
      if ((cutMode === "split" || cutMode === "keep_neg") && res.part2) {
        pieces.push({ data: res.part2, suffix: "Part B", side: -1 });
      }

      const placements = placeCutPieces(
        pieces.map(({ data, side }) => ({ data, side })),
        {
          // Joinery needs the two halves touching at the cut face, so that
          // path leaves them where they were instead of laying them out.
          layFlat: cutAutoLayFlat && cutAutoSeparate && !andOpenJoinery,
          separate: cutAutoSeparate && !andOpenJoinery,
          gap: cutSeparateGap,
          planeNormal: cutPlaneGeometry.normal,
        },
      );

      for (let i = 0; i < pieces.length; i++) {
        const { data, suffix } = pieces[i];
        const blobId = `cut-${crypto.randomUUID()}`;
        await putBlob(blobId, data.buffer);
        newNodes.push({
          type: "import",
          id: `n-${crypto.randomUUID()}`,
          blobId,
          fileName: `${baseName} - ${suffix}.stl`,
          byteSize: data.buffer.byteLength,
          name: `${baseName} - ${suffix}`,
          position: placements[i].position,
          rotation: placements[i].rotation,
          scale: [1, 1, 1],
          isHole: cutTargetNode.isHole,
          color: cutTargetNode.color,
        });
      }

      if (!newNodes.length) {
        setCutError("Slice produced no geometry. Please adjust plane offset.");
        setCutBusy(false);
        return;
      }

      useDoc.getState().replaceNodeWithSplitParts(cutTargetNode.id, newNodes);

      // The seam between the halves is only known once the kernel has built
      // them, which happens after this returns; opening the tool now would
      // be undone at once by the guard effect above. See pendingJoineryRef.
      pendingJoineryRef.current = andOpenJoinery && newNodes.length === 2
        ? newNodes.map((n) => n.id)
        : null;
      setToolMode("select");
    } catch (err) {
      console.error("Cut error:", err);
      setCutError(err instanceof Error ? err.message : "Failed to cut model");
    } finally {
      setCutBusy(false);
    }
  }, [cutTargetNode, cutPlaneGeometry, cutBusy, cutMode, cutAutoSeparate, cutSeparateGap, cutAutoLayFlat]);

  // Deleting a skipped node should let its id go, not leak it for the rest
  // of the session — otherwise re-importing the same file under a new node
  // would still work (blobId is what actually gets skipped nowhere; only the
  // node id is), but the stale entry would just sit here doing nothing.
  useEffect(() => {
    setSkippedIds((prev) => {
      const live = new Set(nodes.map((n) => n.id));
      const next = new Set([...prev].filter((id) => live.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [nodes]);

  const spacingPosition = useCallback((settings: SpacingSettings) => {
    if (!spacingSelection) return null;
    const fixedBounds = sceneRef.current?.getObjectBounds(spacingSelection.fixedNode.id);
    const movingBounds = sceneRef.current?.getObjectBounds(spacingSelection.movingNode.id);
    if (!fixedBounds || !movingBounds) return null;
    const position = [...spacingSelection.movingNode.position] as Vec3;
    for (const [i, axis] of settings.axes.entries()) {
      if (!axis.enabled) continue;
      const offset = Number.isFinite(axis.gap) ? Math.max(0, axis.gap) : 0;
      const fixedRef = coordinate(fixedBounds, i, axis.fixedAnchor);
      const movingRef = coordinate(movingBounds, i, axis.movingAnchor);
      let delta = 0;
      if (axis.fixedAnchor === "min" && axis.movingAnchor === "max") {
        delta = (fixedRef - offset) - movingRef;
      } else if (axis.fixedAnchor === "max" && axis.movingAnchor === "max") {
        delta = (fixedRef - offset) - movingRef;
      } else {
        delta = (fixedRef + offset) - movingRef;
      }
      position[i] += delta;
    }
    return position;
  }, [spacingSelection, parts]);
  const previewSpacing = useCallback((settings: SpacingSettings | null) => {
    const position = settings ? spacingPosition(settings) : null;
    sceneRef.current?.setSpacingGhostPreview(position && spacingSelection ? { movingId: spacingSelection.movingNode.id, targetPosition: position, color: resolveNodeColor(spacingSelection.movingNode) } : null);
  }, [spacingPosition, spacingSelection]);
  const applyGap = useCallback((settings: SpacingSettings) => {
    const position = spacingPosition(settings);
    if (!position || !spacingSelection) return;
    sceneRef.current?.setSpacingGhostPreview(null);
    setTransform(spacingSelection.movingNode.id, { position });
  }, [spacingPosition, spacingSelection, setTransform]);
  const [textRebuildNonce, setTextRebuildNonce] = useState(0);

  useEffect(() => {
    let unmounted = false;
    const promises: Promise<any>[] = [];
    for (const node of walk(nodes)) {
      if (node.type === "object" && node.kind === "text") {
        const text = node.text ?? "TEXT";
        const size = node.params.size ?? 20;
        const fontName = node.fontName;
        if (!getCachedTextPaths(fontName, text, size)) {
          promises.push(resolveTextPaths(fontName, text, size, textFonts ?? undefined));
        }
      }
    }
    if (promises.length > 0) {
      Promise.all(promises).then(() => {
        if (!unmounted) {
          setTextRebuildNonce((n) => n + 1);
        }
      });
    }
    return () => {
      unmounted = true;
    };
  }, [nodes, textFonts]);

  // Imported files a design points at but this computer does not have (the design arrived without
  // them, or site data was cleared). Building such a node can only fail, and a group holding one
  // fails as a whole after several retries, so a design with many of them spent minutes ending up
  // empty. They are set aside up front instead, so everything else builds at once.
  // null = not checked yet, so the first build waits for the answer.
  const [missingFileIds, setMissingFileIds] = useState<Set<string> | null>(null);
  // Bumped after a file is chosen in the Locate dialog, to look at storage again.
  const [filesNonce, setFilesNonce] = useState(0);
  const [locateOpen, setLocateOpen] = useState(false);
  const { ask: askConfirm, dialog: confirmDialog } = useConfirm();
  /** Writes the backup file, first warning if imported files it cannot include are missing. False when cancelled. */
  const exportBackup = async (): Promise<boolean> => {
    if (!(await confirmExportWithMissingFiles(askConfirm, useDoc.getState().nodes))) return false;
    await exportCurrentProject();
    return true;
  };
  const importFilesKey = useMemo(() => {
    const found: string[] = [];
    const walk = (list: SceneNode[]) => {
      for (const n of list) {
        if (n.type === "import") found.push(`${n.id}|${n.blobId}|${n.fileName}`);
        else if (n.type === "group") walk(n.children);
        else if (n.type === "build") walk(n.sources);
        else if (n.type === "edit") walk([n.base]);
      }
    };
    walk(nodes);
    return found.join("\n");
  }, [nodes]);
  useEffect(() => {
    let stale = false;
    const entries = importFilesKey ? importFilesKey.split("\n").map((l) => l.split("|")) : [];
    void missingBlobs([...new Set(entries.map((e) => e[1]))])
      .then((gone) => {
        if (stale) return;
        const lost = entries.filter((e) => gone.includes(e[1]));
        useDoc.getState().setMissingFiles(useDoc.getState().currentProjectId, gone.length);
        setMissingFileIds((prev) => {
          const next = new Set(lost.map((e) => e[0]));
          return prev && prev.size === next.size && [...next].every((x) => prev.has(x)) ? prev : next;
        });
        setInvalid((prev) => {
          const next = { ...prev };
          for (const k of Object.keys(next)) if (next[k].startsWith("The imported file \"") && !lost.some((e) => e[0] === k)) delete next[k];
          for (const e of lost) next[e[0]] = "The imported file \"" + e[2] + "\" is not on this computer. Re-import it, or open the design on the computer that has it.";
          return next;
        });
      })
      .catch(() => {
        if (!stale) setMissingFileIds((prev) => prev ?? new Set());
      });
    return () => {
      stale = true;
    };
  }, [importFilesKey, filesNonce]);
  const missingFileList = useMemo<MissingFile[]>(() => {
    if (!missingFileIds?.size) return [];
    const byBlob = new Map<string, MissingFile>();
    const walk = (list: SceneNode[]) => {
      for (const n of list) {
        if (n.type === "import") {
          if (!missingFileIds.has(n.id)) continue;
          const known = byBlob.get(n.blobId);
          if (known) known.uses++;
          else byBlob.set(n.blobId, { blobId: n.blobId, fileName: n.fileName, byteSize: n.byteSize, uses: 1 });
        } else if (n.type === "group") walk(n.children);
        else if (n.type === "build") walk(n.sources);
        else if (n.type === "edit") walk([n.base]);
      }
    };
    walk(nodes);
    return [...byBlob.values()];
  }, [nodes, missingFileIds]);
  const allSkipped = useMemo(() => {
    if (!missingFileIds?.size) return skippedIds;
    const all = new Set(skippedIds);
    for (const id of missingFileIds) all.add(id);
    return all;
  }, [skippedIds, missingFileIds]);

  // Nodes actually sent to the kernel — skippedIds excludes anything a
  // watchdog timeout already blamed, so it is not retried into another hang.
  const buildableNodes = useMemo(
    () => pruneSkipped(nodes, allSkipped),
    [nodes, allSkipped],
  );

  // Rebuild only when geometry-defining data changes. Dragging a top-level node
  // changes its position, which the viewport applies itself without the kernel.
  const shapeKey = useMemo(
    () => JSON.stringify([...buildableNodes.map(shapeOf), textRebuildNonce]),
    [buildableNodes, textRebuildNonce],
  );

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.setSurfaceObjectPlacement(toolMode === "place" ? surfaceSource : null, surfaceAngle, surfaceDepth, surfaceTiltX, surfaceTiltY);
    scene.onSurfaceTargetPicked = id => setSurfaceTarget(id);
    scene.onSurfaceSourceFacePicked = () => setSurfaceFacePicked(true);
    scene.onSurfaceObjectPlaced = (id, patch) => {
      scene.setSurfaceObjectPlacement(null);
      useDoc.getState().setTransform(id,patch);
      setSurfaceSource(null);setSurfaceTarget(null);setSurfaceFacePicked(false);setToolMode("select");
    };
    if (toolMode !== "place" && surfaceSource) {setSurfaceSource(null);setSurfaceTarget(null);setSurfaceFacePicked(false);}
  }, [surfaceSource, surfaceAngle, surfaceDepth, surfaceTiltX, surfaceTiltY, toolMode]);
  const previewPathPattern = useCallback((placements: PathPlacement[]) => {
    if (pathPatternSource) sceneRef.current?.setPathPatternPreview(pathPatternSource, placements);
  }, [pathPatternSource]);
  useEffect(() => {
    sceneRef.current?.setDisplayQuality(viewportQuality);
    try { localStorage.setItem(VIEWPORT_QUALITY_KEY, viewportQuality); } catch { /* Keep the preference for this session. */ }
  }, [viewportQuality]);
  const tapePanelRef = useRef<HTMLDivElement>(null);
  // A prepared STL is valid only for the exact document and quality used to
  // create it. The revision also catches a change made while export is still
  // running, before there is a URL for the invalidation effect to clear.
  const exportSceneRevisionRef = useRef(0);
  useEffect(() => {
    exportSceneRevisionRef.current += 1;
    setReadyExportUrl(null);
    setExportReadyNoticeOpen(false);
  }, [nodes, allSkipped, exportQuality]);
  useEffect(() => () => {
    if (readyExportUrl) URL.revokeObjectURL(readyExportUrl);
  }, [readyExportUrl]);
  useEffect(() => {
    if (!exportReadyNoticeOpen) return;
    const timer = window.setTimeout(() => setExportReadyNoticeOpen(false), 10_000);
    return () => window.clearTimeout(timer);
  }, [exportReadyNoticeOpen]);
  // Group/ungroup performs two asynchronous kernel measurements around the
  // document mutation. Never allow another tree change to interleave with
  // that sequence: an older check can otherwise restore a newer tree and
  // leave one child expressed in the wrong coordinate frame.
  const treeChangeBusyRef = useRef(false);
  const toolModeRef = useRef<ToolMode>("select");
  toolModeRef.current = toolMode;
  const buildId = useRef(0);
  const textFontInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const openInputRef = useRef<HTMLInputElement>(null);
  const [savedImportOpen, setSavedImportOpen] = useState(false);
  const [savedImportId, setSavedImportId] = useState<string | null>(null);
  const chooseSavedImport = (id: string | null = null) => { setSavedImportId(id); setSavedImportOpen(true); };
  useEffect(() => { setSavedImportOpen(false); }, [currentProjectId]);
  const faceApplyButtonRef = useRef<HTMLButtonElement>(null);
  const edgePreviewRequestRef = useRef(0);
  // Push/Pull's Distance field previews its result on the part while it is
  // typed — see Scene.previewTypedPushPull. "" = nothing to say.
  const [pushPreviewStatus, setPushPreviewStatus] = useState<"" | "building" | "shown" | string>("");
  const pushPreviewTimer = useRef<number | undefined>(undefined);
  const pushPreviewRequest = useRef(0);
  const previewTypedPush = useCallback((valueMm: number | null) => {
    window.clearTimeout(pushPreviewTimer.current);
    const request = ++pushPreviewRequest.current;
    if (valueMm === null || Math.abs(valueMm) < MIN_PUSH_PULL_MM) {
      // null just ends the preview; a typed 0 also clears the number the
      // scene carries on to the next face clicked.
      void sceneRef.current?.previewTypedPushPull(valueMm);
      setPushPreviewStatus("");
      return;
    }
    pushPreviewTimer.current = window.setTimeout(async () => {
      setPushPreviewStatus("building");
      const reason = await sceneRef.current?.previewTypedPushPull(valueMm) ?? null;
      if (request === pushPreviewRequest.current) setPushPreviewStatus(reason?.replace(/\s*The previous shape was kept\.$/, "") ?? "shown");
    }, 150);
  }, []);
  // Another face, another tool, or the edit applied: the typed preview is
  // over. (The scene holds the selection still while it shows one, so this
  // does not fire from the preview itself.)
  const pushPreviewFaceKey = faceSelection ? `${faceSelection.id}|${faceSelection.point.join(",")}` : "";
  useEffect(() => { previewTypedPush(null); }, [pushPreviewFaceKey, faceOp, toolMode, previewTypedPush]);

  // A slider fires far more onChange events than there are meaningful
  // rebuilds worth doing — a short debounce coalesces a drag's burst into one
  // request shortly after it settles. 32ms is under a frame at 30fps, so it
  // still reads as live. The kernel-side per-node cache (see worker.ts) is
  // the fix for cost scaling with total object count; this cuts how often we
  // even ask, on top of that.
  useEffect(() => {
    if (meshRecoveryRef.current.shapeKey !== shapeKey) {
      meshRecoveryRef.current = { shapeKey, attempts: 0 };
      autoSkipRef.current = { shapeKey, count: 0 };
    }
    // Wait until we know which imported files exist, so a missing one is never sent to the kernel.
    if (missingFileIds === null) return;
    const specs = flattenSpecs(pruneSkipped(useDoc.getState().nodes, allSkipped));
    if (!specs.length) {
      // Skipping is the only reason a non-empty design has nothing to build.
      // Blanking the viewport here and reporting "Ready" is how a scene that
      // merely failed to build reads as a scene that was lost: the objects are
      // all still in the document, and the tree still lists them.
      if (allSkipped.size) {
        setError(
          missingFileIds.size
            ? `Every object needs an imported file this computer does not have. Nothing has been deleted — ` +
              `re-import the files, or open the design on the computer that has them.`
            : `Every object was set aside after taking too long to build. Nothing has been deleted — ` +
              `all ${useDoc.getState().nodes.length} objects are still in your design. Reload to try again.`,
        );
        return;
      }
      setParts([]);
      setInvalid({});
      return;
    }
    const id = ++buildId.current;
    const t = setTimeout(() => {
      setSceneBusy(true);
      kernel
        // Each round hands back everything built so far, so a heavy scene
        // fills in as it goes instead of showing nothing until all of it is
        // ready — and if the ceiling is reached, what arrived stays on screen.
        .buildScene(specs, (round) => {
          if (id === buildId.current) setParts(round.parts);
        })
        .then((res) => {
          if (id !== buildId.current) return;
          setParts(res.parts);
          const hasRetryableMeshError = res.errors.some((issue) =>
            issue.message.startsWith(RETRYABLE_MESH_ERROR),
          );
          const retryMeshBuild = hasRetryableMeshError && meshRecoveryRef.current.attempts < 1;
          if (retryMeshBuild) meshRecoveryRef.current.attempts += 1;
          const visibleErrors = retryMeshBuild
            ? res.errors.filter((issue) => !issue.message.startsWith(RETRYABLE_MESH_ERROR))
            : res.errors;
          setInvalid((prev) => ({
            // Keep any skipped-node warnings already showing — this build
            // never even sent them, so it has no opinion on them.
            ...Object.fromEntries([...allSkipped].map((sid) => [sid, prev[sid]])),
            ...Object.fromEntries(visibleErrors.map((e) => [e.id, e.message])),
          }));
          // A scene that ran out of rounds has real geometry on screen but is
          // not all of itself. Saying nothing would let a partial scene pass
          // for the finished article.
          setError(
            res.pending.length
              ? `Showing ${res.parts.length} of ${res.parts.length + res.pending.length} objects — the rest ` +
                `were still building when time ran out. Nothing has been deleted. Imported meshes used as ` +
                `holes are the usual cause; hiding one and reloading will get the rest on screen.`
              : missingFileIds.size
                ? `${missingFileIds.size} imported ${missingFileIds.size === 1 ? "file is" : "files are"} not on this computer, so ` +
                  `${missingFileIds.size === 1 ? "it is" : "they are"} left out (marked in red in the list). Nothing has been deleted. ` +
                  `Re-import ${missingFileIds.size === 1 ? "it" : "them"}, or open the design on the computer that has ${missingFileIds.size === 1 ? "it" : "them"}.`
                : null,
          );

          if (retryMeshBuild) {
            window.setTimeout(() => {
              if (id === buildId.current) setMeshRecoveryNonce((value) => value + 1);
            }, 120);
          }

          // An edit whose old face/edge anchor no longer exists has already
          // been skipped by the kernel. Leaving it in the document cannot
          // affect the visible shape — it only repeats the warning forever.
          // Verify the edit history has not changed while the repair runs,
          // then permanently retain only the operations the kernel can still
          // resolve. This is the automatic equivalent of the Inspector's
          // existing "Remove broken edit" action.
          for (const issue of res.errors) {
            const failed = findNode(useDoc.getState().nodes, issue.id);
            if (!failed || failed.type !== "edit") continue;
            const failedSpec = toSpec(failed) as EditSpec;
            const expectedOps = JSON.stringify(failed.ops);
            void kernel.pruneDeadOps(failedSpec).then((kept) => {
              const current = findNode(useDoc.getState().nodes, issue.id);
              if (
                kept && current?.type === "edit" &&
                JSON.stringify(current.ops) === expectedOps &&
                kept.length < current.ops.length
              ) {
                setOps(current.id, kept);
              }
            }).catch(() => {
              // Keep the warning and manual repair button if validation itself
              // cannot complete; never remove an operation speculatively.
            });
          }
        })
        .catch((e: unknown) => {
          if (id !== buildId.current) return;
          if (e instanceof KernelTimeoutError) {
            if (e.nodeId && autoSkipRef.current.count < MAX_AUTO_SKIPS) {
              autoSkipRef.current.count += 1;
              setInvalid((prev) => ({ ...prev, [e.nodeId!]: e.message }));
              setSkippedIds((prev) => addSkip(prev, e.nodeId!));
            } else if (e.nodeId) {
              const stalled = findNode(useDoc.getState().nodes, e.nodeId);
              setError(
                `Still waiting on “${stalled?.name ?? "an object"}” after setting ${MAX_AUTO_SKIPS} slow ` +
                `objects aside. Nothing has been deleted. Hide or simplify the objects marked in the tree, ` +
                `then reload — imported meshes used as holes are usually the expensive ones.`,
              );
            } else {
              setError(e.message);
            }
          } else {
            setError(msg(e));
          }
        })
        .finally(() => {
          if (id === buildId.current) setSceneBusy(false);
        });
    }, 32);
    return () => clearTimeout(t);
  }, [shapeKey, allSkipped, missingFileIds, meshRecoveryNonce]);


  useEffect(() => {
    try {
      localStorage.setItem(SNAP_KEY, snapEnabled ? "on" : "off");
    } catch {
      // Private mode / blocked storage: the choice just won't be remembered.
    }
  }, [snapEnabled]);

  useEffect(() => {
    try {
      localStorage.setItem(GRID_SNAP_KEY, gridSnapEnabled ? "on" : "off");
    } catch {
      // Private mode / blocked storage: the choice just won't be remembered.
    }
  }, [gridSnapEnabled]);

  useEffect(() => {
    try {
      localStorage.setItem(SELECTED_COLLISIONS_KEY, showSelectedCollisionContacts ? "on" : "off");
    } catch {
      // Private mode / blocked storage: the choice just won't be remembered.
    }
  }, [showSelectedCollisionContacts]);

  useEffect(() => {
    try {
      localStorage.setItem(CUTTER_GHOST_KEY, showCutterGhost ? "on" : "off");
    } catch {
      // Private mode / blocked storage: the choice just won't be remembered.
    }
  }, [showCutterGhost]);

  useEffect(() => {
    sceneRef.current?.setHideAllLines(hideAllLines);
    try {
      localStorage.setItem(HIDE_ALL_LINES_KEY, hideAllLines ? "on" : "off");
    } catch {
      // Private mode / blocked storage: the choice just won't be remembered.
    }
  }, [hideAllLines]);

  useEffect(() => {
    sceneRef.current?.setCollisionHighlightStyle(collisionHighlightStyle);
    try {
      localStorage.setItem(COLLISION_HIGHLIGHT_STYLE_KEY, collisionHighlightStyle);
    } catch {
      // Private mode / blocked storage: the choice just won't be remembered.
    }
  }, [collisionHighlightStyle]);

  useEffect(() => {
    try {
      localStorage.setItem(RANDOM_NEW_OBJECT_COLORS_KEY, randomNewObjectColors ? "on" : "off");
    } catch {
      // Private mode / blocked storage: the choice just won't be remembered.
    }
  }, [randomNewObjectColors]);

  useEffect(() => {
    try {
      localStorage.setItem(RESIZE_CONSTRAINED_KEY, resizeConstrained ? "on" : "off");
    } catch {
      // Private mode / blocked storage: the choice just won't be remembered.
    }
  }, [resizeConstrained]);

  useEffect(() => {
    try {
      localStorage.setItem(OBJECTS_PANEL_KEY, objectsPanelOpen ? "on" : "off");
    } catch {
      // Private mode / blocked storage: the choice just won't be remembered.
    }
  }, [objectsPanelOpen]);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_PANEL_KEY, historyPanelOpen ? "on" : "off");
    } catch {
      // Private mode / blocked storage: the choice just won't be remembered.
    }
  }, [historyPanelOpen]);

  useEffect(() => {
    try {
      localStorage.setItem(EXPORT_QUALITY_KEY, exportQuality);
    } catch {
      // Private mode / blocked storage: the choice just won't be remembered.
    }
  }, [exportQuality]);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_STYLE_KEY, wireframe);
    } catch {
      // Private mode / blocked storage: the choice just won't be remembered.
    }
  }, [wireframe]);

  const onSelect = useCallback(
    (id: string | null, additive: boolean) => select(id, additive),
    [select],
  );
  const onSelectMany = useCallback(
    (ids: string[], additive: boolean) => selectMany(ids, additive),
    [selectMany],
  );
  const onTransform = useCallback(
    (id: string, patch: Parameters<typeof setTransform>[1]) => setTransform(id, patch),
    [setTransform],
  );
  // Alt-drag: the viewport clones the Three.js view itself (for an instant
  const onDuplicate = useCallback(
    (target: string | string[]): DuplicateResult | null => {
      const idList = Array.from(new Set(Array.isArray(target) ? target : [target]));
      if (!idList.length) return null;
      const currentNodes = useDoc.getState().nodes;
      const nodesToDup = idList
        .map((id) => findNode(currentNodes, id))
        .filter((n): n is SceneNode => n !== null);
      if (!nodesToDup.length) return null;

      const cloneIds = duplicateNodes(nodesToDup, [0, 0, 0]);
      if (!cloneIds.length) return null;

      const latestNodes = useDoc.getState().nodes;
      const copies = nodesToDup.map((origNode, idx) => {
        const copyId = cloneIds[idx];
        let childMap: Record<string, string> | undefined;
        if (isGroup(origNode)) {
          const cloned = findNode(latestNodes, copyId);
          if (cloned && isGroup(cloned)) {
            childMap = {};
            const mapChildren = (origList: SceneNode[], cloneList: SceneNode[]) => {
              for (let i = 0; i < origList.length; i++) {
                if (origList[i] && cloneList[i]) {
                  childMap![origList[i].id] = cloneList[i].id;
                  if (isGroup(origList[i]) && isGroup(cloneList[i])) {
                    mapChildren((origList[i] as GroupNode).children, (cloneList[i] as GroupNode).children);
                  }
                }
              }
            };
            mapChildren(origNode.children, cloned.children);
          }
        }
        return { origId: origNode.id, copyId, childMap };
      });

      return {
        copyId: copies[0]?.copyId ?? "",
        childMap: copies[0]?.childMap,
        copies,
        nodes: latestNodes,
      };
    },
    [duplicateNodes],
  );
  // Live push/pull preview — a real kernel rebuild of just this one node
  // with the dragged distance tentatively appended, never written to the
  // document (see Scene.onPreviewPushPull's own doc comment for why this
  // exists: a live-updating shape during the drag, not just the arrow).
  // Reads useDoc.getState() directly rather than depending on `nodes`, same
  // reasoning as the debounced kernel-call effects above — a fresh read on
  // every call, not a stale one from whenever this callback was last built.
  /** The edit a push/pull on node `id` would produce, for previewing or
   *  checking it without touching the document. */
  const pushPullSpec = useCallback((id: string, op: { point: Vec3; normal: Vec3; distance: number }): EditSpec | null => {
    const node = findNode(useDoc.getState().nodes, id);
    if (!node) return null;
    let base = toSpec(node);
    if (node.type !== "edit") base = { ...base, position: [0, 0, 0] as Vec3, rotation: [0, 0, 0] as Vec3, scale: [1, 1, 1] as Vec3 };
    return node.type === "edit"
      ? { ...(toSpec(node) as EditSpec), ops: [...node.ops, op] }
      : { type: "edit", id: node.id, base, ops: [op], position: node.position, rotation: node.rotation, scale: node.scale, isHole: node.isHole };
  }, []);
  // Curved faces have real limits (they cannot be pushed through their own
  // centre), so the scene checks a curved push/pull before writing it,
  // through the same path as the real rebuild; a refusal comes back with its
  // reason, which is shown instead of silently recording a dead edit.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.onCheckPushPull = async (id, op) => {
      const spec = pushPullSpec(id, op);
      if (!spec) return null;
      try {
        return await kernel.pushPullIssue(spec);
      } catch {
        // The check itself could not run (a timeout): let the edit through
        // to the normal rebuild, which reports its own errors.
        return null;
      }
    };
    scene.onPushPullRefused = (reason) => setError(reason);
    return () => { scene.onCheckPushPull = null; scene.onPushPullRefused = null; };
  });
  const onPreviewPushPull = useCallback(
    async (id: string, op: { point: Vec3; normal: Vec3; distance: number }): Promise<PreviewBuild | null> => {
      const node = findNode(useDoc.getState().nodes, id);
      if (!node) return null;
      let base = toSpec(node);
      if (node.type !== "edit") {
        base = {
          ...base,
          position: [0, 0, 0] as Vec3,
          rotation: [0, 0, 0] as Vec3,
          scale: [1, 1, 1] as Vec3,
        };
      }
      const spec: EditSpec =
        node.type === "edit"
          ? { ...(toSpec(node) as EditSpec), ops: [...node.ops, op] }
          : {
              type: "edit",
              id: node.id,
              base,
              ops: [op],
              position: node.position,
              rotation: node.rotation,
              scale: node.scale,
              isHole: node.isHole,
            };
      try {
        return await kernel.previewLocal(spec);
      } catch {
        // A watchdog timeout or other transient failure — this frame's
        // preview just doesn't update; the drag itself is unaffected, and
        // the eventual commit (see onPushPull) runs through the normal,
        // fully error-handled rebuild path regardless.
        return null;
      }
    },
    [],
  );
  // "Remove broken edit": permanently drops whichever op(s) in the SELECTED
  // node's own history can no longer find their target face, instead of
  // leaving them to keep re-failing (and re-showing the same error) on
  // every future rebuild — see kernel/shape.ts's survivingOps(). Reads the
  // current selection fresh at call time rather than closing over `selected`
  // from render, same reasoning as onPreviewPushPull above.
  const onPruneDeadOps = useCallback(async () => {
    const s = useDoc.getState();
    const id = s.selectedIds[s.selectedIds.length - 1];
    const node = id ? findNode(s.nodes, id) : null;
    if (!node || node.type !== "edit") return;
    try {
      const kept = await kernel.pruneDeadOps(toSpec(node) as EditSpec);
      if (kept) {
        if (kept.length < node.ops.length) setOps(node.id, kept);
        // If every op survived, the repair action has proved that this is not
        // a broken-edit warning. An identical setOps() does not change
        // shapeKey, so the old banner otherwise remains forever even though
        // there is nothing to remove.
        setInvalid((prev) => {
          if (!(node.id in prev)) return prev;
          const next = { ...prev };
          delete next[node.id];
          return next;
        });
      }
    } catch (e) {
      setError(msg(e));
    }
  }, [setOps]);

  // Changing a value on an edit that was already applied (a fillet's radius,
  // a wall's thickness) from the Properties "Edits" list. The whole list is
  // replayed first and only kept if EVERY edit still builds: a bigger radius
  // can swallow the face a later edit was anchored to, and keeping that would
  // quietly drop the later edit. Debounced so holding a stepper arrow checks
  // once, and only the newest request may write.
  const [opsPending, setOpsPending] = useState(false);
  const opsChangeTimer = useRef<number | undefined>(undefined);
  const opsChangeRequest = useRef(0);
  const changeNodeOps = useCallback((id: string, ops: EditOp[], label: string) => {
    const node = findNode(useDoc.getState().nodes, id);
    if (!node || node.type !== "edit") return;
    window.clearTimeout(opsChangeTimer.current);
    const request = ++opsChangeRequest.current;
    setOpsPending(true);
    opsChangeTimer.current = window.setTimeout(async () => {
      try {
        // No edits left: the shape goes back to its original primitive,
        // which always builds.
        const kept = ops.length
          ? await kernel.pruneDeadOps({ ...(toSpec(node) as EditSpec), ops })
          : [];
        if (request !== opsChangeRequest.current) return;
        if (!kept) throw new Error("This shape could not be rebuilt.");
        // An edit that was already broken before this change must not block
        // every change after it: refuse only if MORE edits fail than did.
        const brokenBefore = kept.length < ops.length
          ? node.ops.length - ((await kernel.pruneDeadOps(toSpec(node) as EditSpec))?.length ?? node.ops.length)
          : 0;
        if (request !== opsChangeRequest.current) return;
        if (ops.length - kept.length > brokenBefore) {
          const keptKeys = new Set(kept.map((op) => JSON.stringify(op)));
          const lost = ops.findIndex((op) => !keptKeys.has(JSON.stringify(op)));
          setError(`Not applied: edit ${lost + 1} in the Edits list sits on a face this change would move or remove. Try a smaller value, or remove edit ${lost + 1} first.`);
          return;
        }
        setError(null);
        setOps(node.id, ops, label);
      } catch (e) {
        if (request === opsChangeRequest.current) setError(msg(e));
      } finally {
        if (request === opsChangeRequest.current) setOpsPending(false);
      }
    }, 350);
  }, [setOps]);

  const handleSimplifyMesh = useCallback(async (nodeId: string, ratio: number) => {
    const s = useDoc.getState();
    const targetNode = findNode(s.nodes, nodeId);
    if (!targetNode || targetNode.type !== "import") return;

    const res = await kernel.simplifyMesh(targetNode.blobId, ratio);
    replaceImportBlob(nodeId, res.newBlobId, res.byteSize);

    // Un-skip and clear warning for this node and any parent group
    const parent = parentOf(s.nodes, nodeId);
    setSkippedIds((prev) => {
      const next = new Set(prev);
      next.delete(nodeId);
      if (parent) next.delete(parent.id);
      return next;
    });
    setInvalid((prev) => {
      const next = { ...prev };
      delete next[nodeId];
      if (parent) delete next[parent.id];
      return next;
    });
    return res;
  }, [replaceImportBlob]);

  const handleSmoothMesh = useCallback(async (nodeId: string, size: number) => {
    const targetNode = findNode(useDoc.getState().nodes, nodeId);
    if (!targetNode || targetNode.type !== "import") return;
    const res = await kernel.smoothMesh(targetNode.blobId, size);
    replaceImportBlob(nodeId, res.newBlobId, res.byteSize);
    return res;
  }, [replaceImportBlob]);

  const handleRetryNode = useCallback((id: string) => {
    const s = useDoc.getState();
    const parent = parentOf(s.nodes, id);
    setSkippedIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      if (parent) next.delete(parent.id);
      return next;
    });
    setInvalid((prev) => {
      const next = { ...prev };
      delete next[id];
      if (parent) delete next[parent.id];
      return next;
    });
  }, []);

  const handleReplaceFile = useCallback(async (nodeId: string, file: File) => {
    const buffer = await file.arrayBuffer();
    const newBlobId = crypto.randomUUID();
    await putBlob(newBlobId, buffer);
    replaceImportBlob(nodeId, newBlobId, buffer.byteLength);

    const parent = parentOf(useDoc.getState().nodes, nodeId);
    setSkippedIds((prev) => {
      const next = new Set(prev);
      next.delete(nodeId);
      if (parent) next.delete(parent.id);
      return next;
    });
    setInvalid((prev) => {
      const next = { ...prev };
      delete next[nodeId];
      if (parent) delete next[parent.id];
      return next;
    });
  }, [replaceImportBlob]);

  const handleRestoreBlob = useCallback((nodeId: string, blobId: string, byteSize: number) => {
    replaceImportBlob(nodeId, blobId, byteSize);

    const parent = parentOf(useDoc.getState().nodes, nodeId);
    setSkippedIds((prev) => {
      const next = new Set(prev);
      next.delete(nodeId);
      if (parent) next.delete(parent.id);
      return next;
    });
    setInvalid((prev) => {
      const next = { ...prev };
      delete next[nodeId];
      if (parent) delete next[parent.id];
      return next;
    });
  }, [replaceImportBlob]);
  // A gizmo drag emits a change every frame; collapse the whole drag into one
  // undo step so undo jumps back to where the drag started.
  const onDragChange = useCallback(
    (dragging: boolean) => {
      if (dragging) {
        beginHistoryBatch();
      } else {
        const state = useDoc.getState();
        for (const id of state.selectedIds) {
          const node = findNode(state.nodes, id);
          if (
            node?.type === "object" &&
            node.scale.some((s) => Math.abs(s - 1) > 1e-4)
          ) {
            const baked = bakeScale(node);
            if (baked) {
              useDoc.setState((s) => ({
                nodes: updateNode(s.nodes, id, () => baked),
              }));
            }
          }
        }
        endHistoryBatch();
      }
    },
    [],
  );

  /** Soft cap so a huge/wrong file gives a clear message instead of hanging
   *  the tab on an import a browser tab realistically cannot chew through. */
  const MAX_IMPORT_BYTES = 200 * 1024 * 1024;

  /**
   * A real-world scanned STL (a downloaded skull, say) can carry far more
   * triangles than a browser-side WASM mesh-repair pass can chew through in
   * any reasonable time — and unlike file size, triangle count is what
   * actually drives that cost. Binary STL (the common case for anything
   * exported by a scanner or downloaded from a model site) puts the count
   * right in the header, so this catches the worst offenders BEFORE they
   * ever reach the kernel, rather than relying solely on the watchdog in
   * kernel/client.ts to notice after the fact. ASCII STL has no such shortcut
   * (its triangle count is not known without scanning the whole file) and is
   * rare for large scans in practice, so it is left to the watchdog.
   */
  const MAX_IMPORT_TRIANGLES = 1_500_000;

  /** Binary STL: 80-byte header, then a uint32 triangle count, then 50 bytes
   *  per triangle. A file whose size doesn't match that formula for the
   *  count it claims is not a binary STL (most likely ASCII) — ignored, not
   *  rejected, since ASCII files can't be triangle-counted this cheaply. */
  function peekBinaryTriangleCount(bytes: ArrayBuffer): number | null {
    if (bytes.byteLength < 84) return null;
    const view = new DataView(bytes);
    const count = view.getUint32(80, true);
    return bytes.byteLength === 84 + count * 50 ? count : null;
  }

  const importSTLFile = async (file: File) => {
    if (file.size > MAX_IMPORT_BYTES) {
      setError(`${file.name} is ${(file.size / (1024 * 1024)).toFixed(0)} MB — too large to import.`);
      return;
    }
    setFileOperation({
      label: `Opening ${file.name}`,
      startedAt: Date.now(),
      waitingForScene: false,
      sawSceneBusy: false,
    });
    try {
      if (/.svg$/i.test(file.name)) {
        // Vector artwork is parsed here, on the main thread: reading it needs
        // DOMParser, which the kernel worker does not have.
        const { parseSvg } = await import("./svg/parse");
        const art = parseSvg(await file.text());
        setFileOperation(null);
        if (!art.paths.length) {
          setError(`${file.name} has no shapes to build from — outline any text before exporting.`);
          return;
        }
        setError(null);
        setPendingSvg({ file, art });
        return;
      }

      const bytes = await file.arrayBuffer();

      if (/.3mf$/i.test(file.name)) {
        // Like SVG, parsed here rather than in the kernel: reading the package
        // needs DOMParser. Each build item becomes its own object, which is
        // the point of the format — a 3MF that holds four parts should arrive
        // as four things you can move apart, not one welded lump.
        const { parseThreeMF } = await import("./import/threemf");
        const parts = parseThreeMF(bytes, MAX_IMPORT_TRIANGLES);
        if (!parts.length) {
          setFileOperation(null);
          setError(`${file.name} has no printable objects in it.`);
          return;
        }
        for (const part of parts) {
          const partId = crypto.randomUUID();
          await putBlob(partId, part.stl);
          // Origin, not the usual fan-out: each part's vertices already sit
          // in the model's own coordinates, so this is what keeps an
          // assembly assembled.
          addImport(partId, `${part.name}.stl`, part.stl.byteLength, undefined, part.anchor);
        }
        setFileOperation((current) => current ? { ...current, waitingForScene: true } : null);
        setError(null);
        return;
      }

      const triangles = peekBinaryTriangleCount(bytes);
      if (triangles !== null && triangles > MAX_IMPORT_TRIANGLES) {
        setFileOperation(null);
        setError(
          `${file.name} has ${triangles.toLocaleString()} triangles — too complex to import here. ` +
            `Try simplifying/decimating it in a mesh tool first (aim under ${MAX_IMPORT_TRIANGLES.toLocaleString()}).`,
        );
        return;
      }
      const blobId = crypto.randomUUID();
      await putBlob(blobId, bytes);
      addImport(blobId, file.name, file.size);
      setFileOperation((current) => current ? { ...current, waitingForScene: true } : null);
      setError(null);
    } catch (e) {
      setFileOperation(null);
      setError(`Could not read ${file.name}: ${msg(e)}`);
    }
  };

  const importSavedAttachment = async (attachment: Attachment) => {
    const destination = useDoc.getState().currentProjectId;
    const file = await savedFileForImport(attachment);
    if (useDoc.getState().currentProjectId !== destination) throw new Error('The open project changed. Choose Import again in the destination project.');
    setSavedImportOpen(false);
    setHomeOpen(false);
    await importSTLFile(file);
  };

  /** Adds another stored design to the open one, as one group named after it. */
  const importSavedDesign = async (id: string) => {
    const count = useDoc.getState().mergeDesign(id);
    if (count === null) throw new Error('This design is not on this computer yet. Open it once from Library, then try again.');
    if (count === 0) throw new Error('That design has no objects in it.');
    setSavedImportOpen(false);
  };

  const isProjectFile = (file: File) => /\.(shapeforge|json)$/i.test(file.name);

  /** Opens a .shapeforge file from disk as its own design (File → Open file…, or a drop on Home). */
  const openProjectFromDisk = async (file: File) => {
    setError(null);
    setFileOperation({ label: `Opening ${file.name}`, startedAt: Date.now(), waitingForScene: false, sawSceneBusy: false });
    if (await useDoc.getState().importProjectFile(file)) {
      setFileOperation((current) => current ? { ...current, waitingForScene: true } : null);
      setHomeOpen(false);
      return;
    }
    setFileOperation(null);
    setError(`${file.name} is not a ShapeForge (.shapeforge) or CAD JSON file.`);
  };

  /** Adds a .shapeforge file's contents to the open design as one group. */
  const mergeProjectIntoDesign = async (file: File) => {
    setError(null);
    const count = await useDoc.getState().mergeProjectFile(file);
    if (count === null) setError(`${file.name} is not a ShapeForge (.shapeforge) or CAD JSON file.`);
    else if (count === 0) setError(`${file.name} has no objects in it.`);
  };

  /** File → Import: a ShapeForge file joins the open design; STL, 3MF and SVG are added as models. */
  const importChosenFile = async (file: File) => {
    if (isProjectFile(file)) await mergeProjectIntoDesign(file);
    else await importSTLFile(file);
  };

  // A file dropped anywhere on the page: on Home it opens a design, in the
  // editor it is imported into the open one. The handler is kept in a ref so
  // the window listeners below always see the current state.
  const dropFileRef = useRef<(file: File) => void>(() => {});
  dropFileRef.current = (file) => {
    if (homeOpen) {
      if (isProjectFile(file)) void openProjectFromDisk(file);
    } else {
      void importChosenFile(file);
    }
  };
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
    const over = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file) dropFileRef.current(file);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);

  const confirmSvgImport = async (config: { width: number; height: number; thickness: number }) => {
    if (!pendingSvg) return;
    const { file, art } = pendingSvg;
    setPendingSvg(null);

    setFileOperation({
      label: `Importing ${file.name}`,
      startedAt: Date.now(),
      waitingForScene: false,
      sawSceneBusy: false,
    });

    try {
      const { scaleSvgCommands } = await import("./svg/parse");
      const scaleX = art.width > 0 ? config.width / art.width : 1;
      const scaleY = art.height > 0 ? config.height / art.height : 1;
      const scaledPaths = scaleSvgCommands(art.paths, scaleX, scaleY);

      const blobId = crypto.randomUUID();
      const json = new TextEncoder().encode(JSON.stringify(scaledPaths));
      await putBlob(blobId, json.buffer as ArrayBuffer);
      addImport(blobId, file.name, file.size, {
        thickness: config.thickness,
        width: config.width,
        height: config.height,
      });
      setFileOperation((current) => current ? { ...current, waitingForScene: true } : null);
      setError(null);
    } catch (e) {
      setFileOperation(null);
      setError(`Could not import ${file.name}: ${msg(e)}`);
    }
  };

  const openTextTool = async () => {
    try {
      const { systemFonts } = await import("./text/systemFonts");
      const fonts = textFonts ?? await systemFonts();
      if (!fonts.length) throw new Error("No system fonts were returned.");
      setTextFonts(fonts);
      setTextModalOpen(true);
      setError(null);
    } catch (e) {
      const reason = msg(e);
      // queryLocalFonts is Chromium-only. In Firefox and Safari there is no
      // permission to grant, so telling the user to allow font access sent
      // them hunting for a setting that does not exist. Offer the route that
      // works in every browser instead: point at a font file.
      if (reason.includes(NO_FONT_LISTING)) {
        // Open the dialog with an empty font list rather than firing an OS
        // file picker straight at the user — reported as "it shows open
        // dialog and wants me to open fonts". The dialog explains why there
        // is no list and offers the picker as a deliberate choice.
        setTextFonts([]);
        setTextModalOpen(true);
        setError(null);
        return;
      }
      setError(`Could not access system fonts: ${reason} Allow font access in the browser and try again.`);
    }
  };

  const requestSystemFonts = async () => {
    try {
      const { systemFonts } = await import("./text/systemFonts");
      const fonts = await systemFonts();
      if (fonts.length) {
        setTextFonts(fonts);
        setError(null);
      }
    } catch (e) {
      const reason = msg(e);
      if (!reason.includes(NO_FONT_LISTING)) {
        setError(`Could not access system fonts: ${reason}`);
      }
    }
  };

  /** The everywhere-fallback: fonts chosen from disk, kept for the session so
   *  a second piece of text does not mean finding the file again. */
  const useFontFile = async (file: File) => {
    try {
      const { fontFromFile } = await import("./text/systemFonts");
      const font = fontFromFile(file);
      setTextFonts((previous) => {
        const rest = (previous ?? []).filter((f) => f.postscriptName !== font.postscriptName);
        return [...rest, font];
      });
      if (selected && selected.type === "object" && selected.kind === "text") {
        setFontName(selected.id, font.fullName || font.family);
      }
      setError(null);
    } catch (e) {
      setError(`Could not read ${file.name}: ${msg(e)}`);
    }
  };

  const createText = async (config: TextConfig) => {
    setTextModalOpen(false);
    setFileOperation({ label: `Creating “${config.text}”`, startedAt: Date.now(), waitingForScene: false, sawSceneBusy: false });
    try {
      const { textOutlines } = await import("./text/systemFonts");
      const art = await textOutlines(config.font, config.text, config.size);
      const blobId = crypto.randomUUID();
      const json = new TextEncoder().encode(JSON.stringify(art.paths));
      await putBlob(blobId, json.buffer as ArrayBuffer);
      addImport(blobId, `${config.text}.text`, json.byteLength, {
        thickness: config.thickness,
        width: art.width,
        height: art.height,
      });
      setFileOperation((current) => current ? { ...current, waitingForScene: true } : null);
      setError(null);
    } catch (e) {
      setFileOperation(null);
      setError(`Could not create text: ${msg(e)}`);
    }
  };

  const downloadReadySTL = () => {
    if (!readyExportUrl) return;
    const a = document.createElement("a");
    a.href = readyExportUrl;
    a.download = exportFileName || "model.stl";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setExportReadyNoticeOpen(false);
    setReadyExportUrl(null);
  };

  const exportSTL = async () => {
    if (exporting) return;
    // The download click must happen inside a fresh user gesture. The first
    // click prepares the Blob; the ready dialog or header button supplies that
    // second click after even a long-running export.
    if (readyExportUrl) {
      downloadReadySTL();
      return;
    }
    setExporting(true);
    setExportStartedAt(Date.now());
    setError(null);
    setExportReadyNoticeOpen(false);
    setExportDowngraded(false);
    const finishExport = async (blob: Blob) => {
      setReadyExportUrl(URL.createObjectURL(blob));
      setExportReadyNoticeOpen(true);
    };

    try {
      let exportRevision = exportSceneRevisionRef.current;
      const docNodes = useDoc.getState().nodes;
      const activeSelection = useDoc.getState().selectedIds;

      let exportNodes: SceneNode[];
      if (activeSelection.length > 0) {
        const matched: SceneNode[] = [];
        for (const id of activeSelection) {
          const node = findNode(docNodes, id);
          if (node && !matched.some((n) => n.id === node.id)) {
            matched.push(node);
          }
        }
        exportNodes = matched.length > 0 ? matched : docNodes;
      } else {
        // Exporting the whole scene leaves out anything hidden — a hidden
        // object is being kept out of the way, not asked to be printed. An
        // EXPLICIT selection above is a different signal: picking a hidden
        // object by name in the tree and pressing Export means export it, so
        // that branch never filters on hidden.
        exportNodes = docNodes.filter((n) => !n.hidden);
      }

      let currentNodes = pruneSkipped(exportNodes, allSkipped);
      if (currentNodes.length === 0) {
        setExporting(false);
        setError("No shapes available to export.");
        return;
      }

      let baseName = projectName.trim() || "model";
      if (activeSelection.length === 1) {
        const single = findNode(docNodes, activeSelection[0]);
        if (single?.name) {
          baseName = single.name.trim();
        }
      } else if (activeSelection.length > 1) {
        baseName = `${baseName}-selected`;
      }
      const safeName = baseName.replace(/[^a-zA-Z0-9_-]/g, "_") || "model";
      setExportFileName(`${safeName}.${exportFormat}`);

      if (exportFormat === "3mf") {
        // One object per shape rather than the single fused body an STL gets,
        // each keeping the name and colour it has in the tree.
        let meshes: { id: string; vertices: number[]; triangles: number[] }[];
        try {
          meshes = await kernel.exportMeshes(currentNodes.map(toSpec), exportQuality);
        } catch (e) {
          if (!(e instanceof KernelTimeoutError)) throw e;

          // Surgical fallback: retry ONE top-level solid at a time, each
          // paired only with the Holes that actually overlap it (worker.ts's
          // exportMeshes already cuts every solid independently of the
          // others in the same call, so this reproduces exactly what the
          // full-scene call would have done for THIS solid — just without
          // every other object's work competing for the same time budget).
          // A slow object now degrades on its own instead of dragging the
          // whole scene down to viewport resolution with it, the same trade
          // STL's own exportRefinedSTL fallback already makes.
          const fallbackItems = currentNodes.map((node) => {
            const part = parts.find((candidate) => candidate.id === node.id);
            return part ? { node, mesh: part.mesh } : null;
          });
          const completeItems = fallbackItems.filter(
            (item): item is NonNullable<typeof item> => item !== null,
          );
          if (!completeItems.length) throw e;

          const solids = completeItems.filter(({ node }) => !node.isHole);
          const holes = completeItems.filter(({ node }) => node.isHole);
          const solidBounds = new Map(
            solids.map((item) => [item.node.id, displayedMeshBounds(item.mesh, item.node)]),
          );
          const holeBounds = new Map(
            holes.map((item) => [item.node.id, displayedMeshBounds(item.mesh, item.node)]),
          );

          const results: { id: string; vertices: number[]; triangles: number[] }[] = [];
          let anyDowngraded = false;
          for (const solid of solids) {
            const relevantHoles = holes.filter((hole) =>
              displayedBoundsOverlap(solidBounds.get(solid.node.id)!, holeBounds.get(hole.node.id)!),
            );
            let own: { id: string; vertices: number[]; triangles: number[] } | undefined;
            try {
              const refined = await kernel.exportMeshesRefine(
                [solid.node, ...relevantHoles.map((h) => h.node)].map(toSpec),
                exportQuality,
              );
              own = refined.find((m) => m.id === solid.node.id);
            } catch (err) {
              if (!(err instanceof KernelTimeoutError)) throw err;
            }
            if (own) {
              results.push(own);
              continue;
            }
            // The per-object retry itself timed out (or — every source in
            // it turned out to be a hole, which should not happen here —
            // came back without this solid). Its own overlapping Holes are
            // NOT cut into this fallback, same acceptable last-resort trade
            // STL's own double-failure case already makes: keeping the
            // object in the export, uncut, beats dropping it silently.
            anyDowngraded = true;
            results.push({
              id: solid.node.id,
              vertices: Array.from(solid.mesh.faces.vertices),
              triangles: Array.from(solid.mesh.faces.triangles),
            });
          }
          if (anyDowngraded) setExportDowngraded(true);
          meshes = results;
        }

        if (!meshes.length) {
          setExporting(false);
          setError("Nothing solid to export — every shape in the selection is a hole.");
          return;
        }
        const named = meshes.map((mesh) => {
          const node = findNode(docNodes, mesh.id);
          return {
            name: node?.name ?? "Shape",
            color: resolveNodeColor(node),
            vertices: mesh.vertices,
            triangles: mesh.triangles,
          };
        });
        await finishExport(buildThreeMF(named));
        setExporting(false);
        return;
      }

      // Always export from the kernel, even for a single object. Re-using the
      // mesh already on screen is faster, but the viewport mesh is built at
      // EDIT_QUALITY and inherits whatever tessellation cracks that pass left
      // — measured on a reported model, exporting the displayed mesh produced
      // an STL with 29 open edges. The saved file is the one artifact of this
      // app that has to be right, so it gets the export-quality, healed path
      // (see blobSTLOf in worker.ts); the worker's own result cache is what
      // keeps that fast.
      let blob: Blob | null;
      try {
        blob = await kernel.exportSTL(currentNodes.map(toSpec), exportQuality);
      } catch (e) {
        if (!(e instanceof KernelTimeoutError)) throw e;

        // The high-detail merged export can spend minutes rebuilding one
        // complicated history even though its verified editing mesh is
        // already on screen. Preserve every visible root as an STL shell
        // instead of excluding the blamed object. Internal group holes and
        // booleans are already baked into each displayed root mesh.
        const timedOutId = e.nodeId;
        const timedOutNode = timedOutId ? findNode(useDoc.getState().nodes, timedOutId) : null;
        const fallbackItems = currentNodes.map((node) => {
          const part = parts.find((candidate) => candidate.id === node.id);
          return part ? { node, mesh: part.mesh } : null;
        });
        const missing = fallbackItems.filter((item) => !item).length;
        if (missing) {
          throw new Error(
            `${timedOutNode?.name ?? "One object"} took too long and ${missing} visible ` +
              `shape${missing === 1 ? " was" : "s were"} not ready for the complete-scene fallback.`,
          );
        }
        const completeItems = fallbackItems.filter(
          (item): item is NonNullable<typeof item> => item !== null,
        );
        const solids = completeItems.filter(({ node }) => !node.isHole);
        const holes = completeItems.filter(({ node }) => node.isHole);
        const solidBounds = new Map(
          solids.map((item) => [item.node.id, displayedMeshBounds(item.mesh, item.node)]),
        );
        const holeBounds = new Map(
          holes.map((item) => [item.node.id, displayedMeshBounds(item.mesh, item.node)]),
        );
        const affectedSolids = solids.filter((solid) =>
          holes.some((hole) =>
            displayedBoundsOverlap(solidBounds.get(solid.node.id)!, holeBounds.get(hole.node.id)!),
          ),
        );
        const affectedIds = new Set(affectedSolids.map(({ node }) => node.id));
        const relevantHoles = holes.filter((hole) =>
          affectedSolids.some((solid) =>
            displayedBoundsOverlap(solidBounds.get(solid.node.id)!, holeBounds.get(hole.node.id)!),
          ),
        );
        const unaffectedSolids = solids.filter(({ node }) => !affectedIds.has(node.id));
        const holesFor = (solid: (typeof solids)[number]) => holes.filter((hole) =>
          displayedBoundsOverlap(solidBounds.get(solid.node.id)!, holeBounds.get(hole.node.id)!),
        );
        const refinedAffectedSolids = affectedSolids.filter(
          (solid) =>
            canRefineExportFallback(solid.node) &&
            holesFor(solid).every(({ node }) => canRefineExportFallback(node)),
        );
        const refinedAffectedIds = new Set(refinedAffectedSolids.map(({ node }) => node.id));
        const refinedHoles = holes.filter(
          (hole) =>
            canRefineExportFallback(hole.node) &&
            refinedAffectedSolids.some((solid) =>
              displayedBoundsOverlap(solidBounds.get(solid.node.id)!, holeBounds.get(hole.node.id)!),
            ),
        );
        const displayedAffectedSolids = affectedSolids.filter(
          ({ node }) => !refinedAffectedIds.has(node.id),
        );
        const displayedRelevantHoles = relevantHoles.filter((hole) =>
          displayedAffectedSolids.some((solid) =>
            displayedBoundsOverlap(solidBounds.get(solid.node.id)!, holeBounds.get(hole.node.id)!),
          ),
        );
        const refinedFallbackItems = [
          ...unaffectedSolids.filter(({ node }) => canRefineExportFallback(node)),
          ...refinedAffectedSolids,
          ...refinedHoles,
        ];
        const refinedIds = new Set(refinedFallbackItems.map(({ node }) => node.id));
        const displayedFallbackItems = unaffectedSolids.filter(
          ({ node }) => !refinedIds.has(node.id),
        );
        const fallbackBlobs: Blob[] = [];

        if (displayedFallbackItems.length) {
          // Genuinely lower quality than requested (viewport resolution,
          // not exportQuality) — unlike the refined branch below, there is
          // no recovery for these, so this is the one place that actually
          // needs the warning.
          setExportDowngraded(true);
          fallbackBlobs.push(displayedSceneSTL(displayedFallbackItems));
        }

        if (refinedFallbackItems.length) {
          try {
            const refined = await kernel.exportRefinedSTL(
              refinedFallbackItems.map(({ node }) => toSpec(node)),
              exportQuality,
            );
            if (refined) fallbackBlobs.push(refined);
          } catch {
            // Refining primitive-only roots is an improvement, not a reason
            // to lose an otherwise complete export. Retain their verified
            // displayed shells if this optional pass cannot finish.
            setExportDowngraded(true);
            fallbackBlobs.push(displayedSceneSTL(refinedFallbackItems));
          }
        }

        // Only meshes whose world-space boxes touch a Hole enter the boolean
        // fallback. A distant high-triangle scan is written directly from its
        // verified viewport mesh and cannot stall an unrelated subtraction.
        if (displayedAffectedSolids.length) {
          let drilled: Blob | null;
          try {
            drilled = await kernel.exportDisplayedSTL(
              [...displayedAffectedSolids, ...displayedRelevantHoles].map(({ node, mesh }) => ({
                spec: toSpec(node),
                mesh,
              })),
            );
          } catch (fallbackError) {
            if (fallbackError instanceof KernelTimeoutError) {
              throw new Error(
                "The visible Hole subtraction also exceeded 30 seconds. No incomplete STL was created; " +
                  "group each Hole with the solid it cuts, or simplify that affected object, then export again.",
              );
            }
            throw fallbackError;
          }
          if (!drilled) throw new Error("The visible Hole fallback did not produce an STL.");
          fallbackBlobs.push(drilled);
        }
        if (!fallbackBlobs.length) throw new Error("The complete-scene fallback produced no solids.");
        blob = fallbackBlobs.length === 1
          ? fallbackBlobs[0]
          : await mergeBinarySTLs(fallbackBlobs);
      }
      if (!blob) {
        setError("Nothing to export — add at least one solid.");
        return;
      }
      // Do not offer an already-stale download if the user edited the scene
      // while the worker was preparing it. The button naturally returns to
      // Export STL and the next click builds the current document.
      if (exportSceneRevisionRef.current !== exportRevision) return;
      await finishExport(blob);
    } catch (e) {
      if (e instanceof KernelTimeoutError && e.nodeId) {
        setInvalid((prev) => ({ ...prev, [e.nodeId!]: e.message }));
      }
      setError(msg(e));
    } finally {
      setExporting(false);
      setExportStartedAt(null);
    }
  };

  /**
   * Starts a new design and puts the title straight into rename mode.
   *
   * Deliberately no window.prompt() for the name: prompt() THROWS
   * ("prompt() is not supported") in the app's own webview, so every New
   * Design entry point used to die on that line with the menu already closed
   * — which looked exactly like the button doing nothing while the old design
   * stayed on screen. The inline title editor the topbar already has does the
   * same job without a native dialog.
   *
   * Nothing is destroyed either way: the previous design stays saved in the
   * Projects Library, which is why this needs no confirmation.
   */
  const createNewDesign = useCallback(() => {
    const name = "Untitled Project";
    newProject(name);
    setTitleDraft(name);
    setIsEditingTitle(true);
    setNewDesignPromptOpen(false);
  }, [newProject]);

  // What the thumbnail code has to know about the scene, kept current without re-creating the callbacks.
  const sceneStateRef = useRef({ busy: false, built: 0, setAside: 0 });
  sceneStateRef.current = { busy: sceneBusy, built: parts.length, setAside: allSkipped.size };

  /**
   * Only a finished, complete scene may become the card's picture. Leaving a heavy design while it is still
   * filling in, or while some of its objects are set aside (missing files, a timeout), used to save a blank or
   * half-built picture over the good one, and sync then spread it to every computer.
   */
  const sceneIsComplete = () => {
    const s = sceneStateRef.current;
    return !s.busy && s.built > 0 && s.setAside === 0;
  };

  /** Back to the Home page, leaving a small picture of the design for its card. */
  const openHome = useCallback(() => {
    sceneRef.current?.saveCameraNow();
    const state = useDoc.getState();
    if (state.nodes.length && sceneIsComplete()) {
      const shot = sceneRef.current?.captureThumbnail();
      if (shot) saveThumbnail(state.currentProjectId, shot);
    }
    setHomeOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The card's picture used to be retaken only on leaving to Home or on Save, so editing and then
  // reloading or closing the tab left the old picture. Retake it once an edit has finished building.
  const thumbDirtyRef = useRef(false);
  const thumbProjectRef = useRef<{ id: string; seen: boolean }>({ id: "", seen: false });
  useEffect(() => {
    const mark = thumbProjectRef.current;
    if (mark.id !== currentProjectId) {
      // Opening a design is not an edit: its first scene only sets the baseline.
      thumbProjectRef.current = { id: currentProjectId, seen: false };
      thumbDirtyRef.current = false;
      return;
    }
    if (!mark.seen) { mark.seen = true; return; }
    thumbDirtyRef.current = true;
  }, [nodes, currentProjectId]);
  useEffect(() => {
    if (!thumbDirtyRef.current || homeOpen || sceneBusy || !nodes.length || parts.length === 0 || !sceneIsComplete()) return;
    const id = currentProjectId;
    const t = window.setTimeout(() => {
      if (useDoc.getState().currentProjectId !== id || !sceneIsComplete()) return;
      const shot = sceneRef.current?.captureThumbnail();
      if (shot) {
        saveThumbnail(id, shot);
        thumbDirtyRef.current = false;
        setThumbVersion((n) => n + 1);
      }
    }, 2500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [homeOpen, sceneBusy, nodes, parts, currentProjectId]);

  // The design that is open when the app starts never gets "left", so its card would
  // have no picture. Once it has finished building behind the Home page, take one.
  useEffect(() => {
    if (!homeOpen || sceneBusy || !nodes.length || parts.length === 0 || loadThumbnail(currentProjectId)) return;
    const t = window.setTimeout(() => {
      const shot = sceneRef.current?.captureThumbnail();
      if (shot) {
        saveThumbnail(currentProjectId, shot);
        setThumbVersion((n) => n + 1);
      }
    }, 600);
    return () => window.clearTimeout(t);
  }, [homeOpen, sceneBusy, nodes.length, parts.length, currentProjectId]);

  /** Signed in to Drive, everything lives there and nothing is asked; otherwise ask where. */
  const chooseHome = useCallback(() => {
    if (useDrive.getState().status === "signedIn") useDoc.getState().saveCurrentTo("drive");
    else setSaveDialogOpen(true);
  }, []);

  /** Save: a design with no home yet asks where to keep it; any other just saves
   *  where it already is. */
  const saveNow = useCallback(() => {
    const state = useDoc.getState();
    const meta = state.projects.find((p) => p.id === state.currentProjectId);
    const where = locationOf(meta ?? {});
    if (where === "draft") chooseHome();
    else state.saveCurrentTo(where);
  }, [chooseHome]);

  /** New design from Home. An untouched draft is reused rather than leaving a trail of empty ones. */
  const newFromHome = useCallback((folderId: string | null) => {
    const state = useDoc.getState();
    const meta = state.projects.find((p) => p.id === state.currentProjectId);
    if (!state.nodes.length && locationOf(meta ?? {}) === "draft") {
      setIsEditingTitle(true);
    } else {
      createNewDesign();
    }
    // A new design goes into the folder that was being viewed.
    const after = useDoc.getState();
    if (folderId || after.projects.find((p) => p.id === after.currentProjectId)?.folderId) {
      after.moveProjectToFolder(after.currentProjectId, folderId);
    }
    setHomeOpen(false);
  }, [createNewDesign]);

  /** Asks first when there is something on screen to lose track of. An empty
   *  scene has nothing to confirm, so it just goes. */
  const startNewDesign = useCallback(() => {
    if (useDoc.getState().nodes.length) setNewDesignPromptOpen(true);
    else createNewDesign();
  }, [createNewDesign]);

  /** Transparency, TinkerCAD-style: every selected solid becomes see-through
   *  (or opaque again) together. Holes are skipped — they already render in
   *  their own material — and a child's group mirrors the change, so a shape
   *  inside a group looks the same as the identical one outside it. */
  const applyTransparent = useCallback(
    (value: boolean) => {
      const s = useDoc.getState();
      if (!s.selectedIds.length) return;
      beginHistoryBatch();
      // A plain Group has no surface of its own: each part inside it is drawn
      // from its own setting, so marking only the Group changed nothing on
      // screen. Set the whole subtree (holes keep their own look).
      const setTree = (n: SceneNode) => {
        setTransparent(n.id, value);
        if (isGroup(n) && n.op === "assembly") {
          for (const child of n.children) if (!child.isHole) setTree(child);
        }
      };
      for (const id of s.selectedIds) {
        const node = findNode(s.nodes, id);
        if (!node || node.isHole) continue;
        setTree(node);
        const parent = parentOf(s.nodes, id);
        if (parent && isGroup(parent)) setTransparent(parent.id, value);
      }
      endHistoryBatch();
    },
    [setTransparent],
  );

  /** T flips whatever the last-selected object is actually showing right now,
   *  so the whole selection lands on one state rather than each inverting. */
  const toggleTransparency = useCallback(() => {
    const s = useDoc.getState();
    if (!s.selectedIds.length) return;
    const primary = findNode(s.nodes, s.selectedIds[s.selectedIds.length - 1]);
    applyTransparent(!resolveNodeTransparent(primary));
  }, [applyTransparent]);

  const selectionTransparent = useMemo(
    () =>
      selectedIds.length
        ? resolveNodeTransparent(findNode(nodes, selectedIds[selectedIds.length - 1]))
        : false,
    [nodes, selectedIds],
  );

  // Entering Shape Builder decomposes the selection once; leaving it, by any
  // route, tears the session down. The ids are captured here because the
  // commit has to consume exactly what was decomposed, whatever the selection
  // has become by then.
  useEffect(() => {
    if (toolMode !== "build") {
      setBuildSources(null);
      sceneRef.current?.setCells(null);
      return;
    }
    const ids = useDoc.getState().selectedIds;
    const sources = ids
      .map((id) => findNode(useDoc.getState().nodes, id))
      .filter((n): n is SceneNode => !!n && !n.isHole);
    if (sources.length < 2) {
      setError("Shape Builder needs at least two overlapping shapes selected.");
      setToolMode("select");
      return;
    }
    if (sources.length > MAX_BUILD_SOURCES) {
      setError(`Shape Builder handles up to ${MAX_BUILD_SOURCES} shapes at once.`);
      setToolMode("select");
      return;
    }

    let stale = false;
    setBuildBusy(true);
    setError(null);
    kernel
      .buildCells(sources.map(toSpec))
      .then((cells) => {
        if (stale) return;
        if (!cells.length) {
          setError("Those shapes do not overlap, so there are no regions to build from.");
          setToolMode("select");
          return;
        }
        setBuildSources(sources.map((n) => n.id));
        sceneRef.current?.setCells(cells);
      })
      .catch((e: unknown) => {
        if (stale) return;
        setError(msg(e));
        setToolMode("select");
      })
      .finally(() => !stale && setBuildBusy(false));

    return () => {
      stale = true;
    };
  }, [toolMode]);

  // The viewport draws regions the way the panel's view options say. Also
  // re-sent when a session's regions arrive, so a scene that was not ready on
  // mount still picks up the remembered view.
  useEffect(() => {
    sceneRef.current?.setCellDisplay(cellDisplay);
  }, [cellDisplay, buildCells.length]);

  /** "Box 1", "Sphere 1", "Box 1 + Sphere 1" — a region named by which of the
   *  source shapes contain it, which is exactly what its mask records. */
  const cellLabel = useCallback(
    (mask: number) => {
      const names = (buildSources ?? [])
        .map((id, i) => ((mask >> i) & 1 ? findNode(nodes, id)?.name ?? `Shape ${i + 1}` : null))
        .filter((n): n is string => !!n);
      return names.join(" + ");
    },
    [buildSources, nodes],
  );

  const keptCount = buildCells.filter((c) => c.kept).length;
  /** Millimetres the regions taken out grow by, so what was kept pulls back from
   *  them and a printed part fits. Starts from the printer default each time a
   *  session opens; 0 cuts the exact region. */
  const [buildClearance, setBuildClearance] = useState<number>(() => getDefaultClearance());
  useEffect(() => {
    if (toolMode === "build") setBuildClearance(getDefaultClearance());
  }, [toolMode]);

  // The faint outline of the part that fits into a hole cut with a clearance:
  // when the selection is a single Subtract/Union group or built shape that has
  // one, the kernel returns the exact-size cutters and the viewport draws them
  // over the result, so the gap shows as the space around them.
  const clearanceOutlineSpec = useMemo(() => {
    if (!showCutterGhost || toolMode === "build" || selectedIds.length !== 1) return null;
    const node = findNode(nodes, selectedIds[0]);
    if (!node || !((isGroup(node) && (node.op === "subtract" || node.op === "union")) || node.type === "build")) return null;
    // Drawn at every clearance, nought included: the ghost is what is being
    // cut away, and it vanishing the moment the gap went to zero read as the
    // cutter itself disappearing. With no gap it simply sits flush in the
    // hole it made.
    return JSON.stringify(toSpec(node));
  }, [nodes, selectedIds, toolMode, showCutterGhost]);
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (!clearanceOutlineSpec) {
      scene.setClearanceOutline(null);
      return;
    }
    let stale = false;
    const timer = window.setTimeout(() => {
      kernel
        .cutterOutline(JSON.parse(clearanceOutlineSpec) as NodeSpec)
        .then((cells) => {
          if (!stale) sceneRef.current?.setClearanceOutline(cells);
        })
        .catch(() => {
          // The outline is a nicety: failing to draw it must never raise an error.
          if (!stale) sceneRef.current?.setClearanceOutline(null);
        });
    }, 350);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [clearanceOutlineSpec]);

  /** Commits the session. Kept regions that touch become one built shape;
   *  regions that end up apart from each other become separate objects. */
  const commitBuild = useCallback(async () => {
    const kept = sceneRef.current?.keptCells() ?? [];
    if (!kept.length) {
      setError("Click at least one region to put it in the shape, then press Enter.");
      return;
    }
    if (!buildSources || buildBusy) return;
    // How many separate solids the kept regions come to, and which shape each
    // is mostly made of, is only known once they have been fused — which is
    // the kernel's to say.
    let owners: number[] = [];
    setBuildBusy(true);
    try {
      const sources = buildSources
        .map((id) => findNode(useDoc.getState().nodes, id))
        .filter((n): n is SceneNode => !!n);
      ({ owners } = await kernel.analyseBuild({
        type: "build",
        id: "build-preview",
        sources: sources.map(toSpec),
        keep: kept,
        clearance: buildClearance,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        isHole: false,
      }));
    } catch {
      // Not being able to tell is no reason to lose the shape: fall back to
      // the single built shape this always made.
      owners = [];
    } finally {
      setBuildBusy(false);
    }
    shapeBuild(buildSources, kept, undefined, owners, buildClearance);
    setToolMode("select");
  }, [buildSources, buildBusy, shapeBuild, buildClearance]);

  /** Drop (D): let the selection fall onto whatever is underneath it. The
   *  geometry that answers "what is underneath" only exists in the viewport,
   *  so the scene works out the distances and the document records them. */
  /** Ungroup needs each group's world centre, which only the viewport can
   *  measure — see the store's ungroup(). */
  /**
   * Bounding-box centres for the groups a regroup will dissolve and for the
   * nodes moving between frames — from the KERNEL, not the viewport.
   *
   * The viewport can only measure a top-level part, and only once it has
   * finished rebuilding. Group and ungroup in quick succession and the part
   * being asked about may not exist yet, which used to leave the composition
   * guessing and fling a shape across the model. The kernel can always answer,
   * for a nested child as readily as a root.
   *
   * A group is asked about with its own transform stripped, because what the
   * scaling turns around is the centre of its contents in its own frame.
   */
  const regroupCentres = useCallback(async (): Promise<Record<string, Vec3>> => {
    const { nodes, selectedIds } = useDoc.getState();
    const wanted = new Map<string, NodeSpec>();
    const known: Record<string, Vec3> = {};
    const isScaled = (group: GroupNode) => group.scale.some((value) => Math.abs(value - 1) > 1e-9);
    const collect = (list: SceneNode[], ancestors: GroupNode[]) => {
      for (const n of list) {
        if (selectedIds.includes(n.id) && ancestors.length) {
          const scaledAncestors = ancestors.filter(isScaled);
          if (scaledAncestors.length) wanted.set(n.id, toSpec(n));
          for (const g of scaledAncestors) {
            wanted.set(g.id, { ...toSpec(g), position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
          }
        }
        if (isGroup(n)) {
          // A group that is itself selected is about to be dissolved, so its
          // children are moving frames too. Unit-scale groups need no kernel
          // centres at all: their child offsets are already exact.
          if (selectedIds.includes(n.id) && isScaled(n)) {
            if (n.op === "assembly") {
              // A plain Group scales about its own origin (that is how the
              // viewport draws it), so its centre in its own frame is the
              // origin — nothing to measure. Each child's centre is read off
              // the mesh already built for it. Asking the kernel instead
              // rebuilt every child from scratch: ~2 minutes for a dense
              // import, and when that timed out no centres came back and the
              // children were handed over still unscaled — the model shrank.
              known[n.id] = [0, 0, 0];
              for (const child of n.children) {
                // The viewport already places every child by exactly this
                // centre (its position plus where its own bounds centre
                // sits), so ask it rather than re-deriving it from a mesh
                // whose frame is not the same on every build.
                const c = isGroup(child) ? null : sceneRef.current?.partCentreInParent(child.id) ?? null;
                if (c && c.every(Number.isFinite)) { known[child.id] = c; continue; }
                wanted.set(child.id, toSpec(child));
              }
            } else {
              wanted.set(n.id, { ...toSpec(n), position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
              for (const child of n.children) wanted.set(child.id, toSpec(child));
            }
          }
          collect(n.children, [...ancestors, n]);
        }
      }
    };
    collect(nodes, []);
    if (!wanted.size) return known;
    try {
      return { ...(await kernel.centresOf([...wanted.values()])), ...known };
    } catch {
      // No centres means a scaled group keeps its frame rather than being
      // flattened wrongly — see liftToWorld.
      return known;
    }
  }, []);

  /** Serialises tree changes, but never runs a whole-scene STL export merely
   * to permit Group/Ungroup. That safety check hit the same complex-object
   * watchdog as export and made the Group button appear broken for 30 seconds.
   * Frame preservation lives in the store and the worker's verified caches;
   * this lock prevents two regroup operations from interleaving. */
  const applyTreeChange = useCallback(
    async (apply: (centres: Record<string, Vec3>) => void) => {
      if (treeChangeBusyRef.current) return;
      treeChangeBusyRef.current = true;
      setTreeChangeBusy(true);
      try {
        const centres = await regroupCentres();
        apply(centres);
      } finally {
        treeChangeBusyRef.current = false;
        setTreeChangeBusy(false);
      }
    },
    [regroupCentres],
  );

  const ungroupSelected = useCallback(
    () => {
      const state = useDoc.getState();
      if (state.selectedIds.length === 1) {
        const owner = findAssemblyOwner(state.nodes, state.selectedIds[0]);
        if (owner && owner.id !== state.selectedIds[0]) {
          state.select(owner.id);
        }
      }
      return applyTreeChange((centres) => ungroup(centres));
    },
    [ungroup, applyTreeChange],
  );

  const groupSelected = useCallback(
    () => applyTreeChange((centres) => group(centres)),
    [group, applyTreeChange],
  );

  const combineSelected = useCallback(
    (op: "union" | "subtract" | "intersect" = "union") => {
      const state = useDoc.getState();
      if (state.selectedIds.length === 1) {
        const owner = findAssemblyOwner(state.nodes, state.selectedIds[0]);
        if (owner && owner.id !== state.selectedIds[0]) {
          state.select(owner.id);
        }
      } else if (state.selectedIds.length > 1) {
        const owners = state.selectedIds.map((id) => findAssemblyOwner(state.nodes, id));
        if (owners[0] && owners.every((o) => o && o.id === owners[0]!.id)) {
          state.select(owners[0]!.id);
        }
      }
      return applyTreeChange((centres) => combine(op, centres));
    },
    [combine, applyTreeChange],
  );

  const dropSelected = useCallback(() => {
    const updates = sceneRef.current?.dropSelectedDirection(dropDirection.vector) ?? [];
    if (updates.length) {
      setPositions(updates);
      setError(null);
    } else {
      setError("Nothing to drop onto in that direction.");
    }
  }, [dropDirection, setPositions]);

  const selectDropDirection = useCallback((label: string, vector: Vec3) => {
    setDropDirection({ label, vector });
    setDropMenuOpen(false);
    setError(null);
  }, []);

  // Clicking the border edges of a round or bevel that is already on the
  // object means "change that one", not "finish these two new edges". A
  // finish of size d replaces its edge with border edges about d away on each
  // side, so a clicked edge whose midpoint sits roughly d from a stored edge
  // anchor belongs to that finish. Every clicked edge has to point at the
  // same finish, or it is treated as a new one as before.
  const edgeEditTarget = useMemo(() => {
    if (!edgeSelection) return null;
    const node = findNode(nodes, edgeSelection.id);
    if (!node || node.type !== "edit") return null;
    // How far an op's anchor (a point on the ORIGINAL sharp edge) is from a
    // clicked edge. With the clicked edge's ends known, that is the distance
    // to its line — a border edge of a finish runs parallel to the edge it
    // replaced, d away — and the anchor must also lie alongside the segment.
    // Without them, fall back to the distance to its midpoint.
    const segments = sceneRef.current?.selectedEdgeSegments?.() ?? [];
    const distanceFrom = (anchor: Vec3, i: number): number => {
      const segment = segments.length === edgeSelection.points.length ? segments[i] : null;
      const point = edgeSelection.points[i];
      if (!segment) return Math.hypot(point[0] - anchor[0], point[1] - anchor[1], point[2] - anchor[2]);
      const axis = segment.end.map((v, k) => v - segment.start[k]) as Vec3;
      const length = Math.hypot(...axis);
      if (length < 1e-6) return Infinity;
      const u = axis.map((v) => v / length) as Vec3;
      const rel = anchor.map((v, k) => v - segment.start[k]) as Vec3;
      const along = rel[0] * u[0] + rel[1] * u[1] + rel[2] * u[2];
      // Allow for the edge having been trimmed by finishes at its ends.
      const slack = 1 + 2 * Math.max(...node.ops.map((op) => ("distance" in op ? Math.abs(op.distance) : 0)));
      if (along < -slack || along > length + slack) return Infinity;
      return Math.hypot(rel[0] - along * u[0], rel[1] - along * u[1], rel[2] - along * u[2]);
    };
    const owner = (i: number): number => {
      let best = -1;
      let bestError = Infinity;
      node.ops.forEach((op, index) => {
        if ((op.kind !== "fillet" && op.kind !== "chamfer") || op.face) return;
        const tolerance = Math.max(0.5, op.distance * 0.35);
        for (const anchor of op.points?.length ? op.points : [op.point]) {
          const error = Math.abs(distanceFrom(anchor, i) - op.distance);
          if (error < tolerance && error < bestError) {
            bestError = error;
            best = index;
          }
        }
      });
      return best;
    };
    const owners = edgeSelection.points.map((_, i) => owner(i));
    const index = owners[0];
    if (index < 0 || owners.some((other) => other !== index)) return null;
    return { index, op: node.ops[index] as EdgeOp };
  }, [edgeSelection, nodes]);
  // Load the finish being edited into the tool's own controls once, when it
  // is picked — after that the controls are the user's to change.
  const edgeEditKey = edgeEditTarget ? `${edgeSelection?.id}|${edgeEditTarget.index}` : "";
  useEffect(() => {
    if (!edgeEditTarget) return;
    setEdgeKind(edgeEditTarget.op.kind);
    setEdgeDistance(edgeEditTarget.op.distance);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edgeEditKey]);

  const edgeCandidate = useCallback(() => {
    if (!edgeSelection) return null;
    if (edgeEditTarget) {
      const node = findNode(useDoc.getState().nodes, edgeSelection.id);
      if (!node || node.type !== "edit") return null;
      const op: EdgeOp = { ...edgeEditTarget.op, kind: edgeKind, distance: edgeDistance };
      const ops = node.ops.slice();
      ops[edgeEditTarget.index] = op;
      return { op, candidate: { ...(toSpec(node) as EditSpec), ops }, replaces: edgeEditTarget.index };
    }
    const op = {
      kind: edgeKind,
      point: edgeSelection.points[0],
      points: edgeSelection.points,
      distance: edgeDistance,
    } as const;
    const node = findNode(useDoc.getState().nodes, edgeSelection.id);
    if (!node || node.type === "import") return null;
    let base = toSpec(node);
    if (node.type !== "edit") {
      base = {
        ...base,
        position: [0, 0, 0] as Vec3,
        rotation: [0, 0, 0] as Vec3,
        scale: [1, 1, 1] as Vec3,
      };
    }
    const candidate: EditSpec = node.type === "edit"
      ? { ...(toSpec(node) as EditSpec), ops: [...node.ops, op] }
      : {
          type: "edit",
          id: node.id,
          base,
          ops: [op],
          position: node.position,
          rotation: node.rotation,
          scale: node.scale,
          isHole: node.isHole,
        };
    return { op, candidate, replaces: -1 };
  }, [edgeSelection, edgeEditTarget, edgeKind, edgeDistance]);

  const [resizeFrame, setResizeFrame] = useState<FaceResizeFrame | null>(null);
  const [resizeBounds, setResizeBounds] = useState<FaceBounds | null>(null);
  const [resizeStatus, setResizeStatus] = useState("");
  /** Mirrors borderPreviewFailed (Round/Bevel Face Border): true only while
   *  resizeStatus is reporting a refusal, so the message renders as the same
   *  red alert pill rather than blending into the ordinary helper text. */
  const [resizeFailed, setResizeFailed] = useState(false);
  const [resizeReadyKey, setResizeReadyKey] = useState("");
  const resizeFaceKey = toolMode === "face" && faceOp === "resize" && faceSelection
    ? JSON.stringify([faceSelection.id, faceSelection.point, faceSelection.normal]) : "";
  useEffect(() => {
    const scene=sceneRef.current;
    setResizeFrame(null); setResizeBounds(null); setResizeReadyKey(""); setResizeStatus(""); setResizeFailed(false);
    if (resizeFaceKey && scene) {
      const frame=scene.beginFaceResize(setResizeBounds);
      setResizeFrame(frame); setResizeBounds(frame?.bounds ?? null);
      if(!frame) setResizeStatus("Select a flat face to show resize handles.");
    }
    return () => { scene?.clearFaceResizeHandles(); scene?.setEdgePreview(null,null); };
  }, [resizeFaceKey]);
  const resizeOp: ResizeFaceOp | null = resizeFrame && resizeBounds && faceSelection ? {
    kind:"resizeFace", point:faceSelection.point, normal:faceSelection.normal, offset:0,
    stretch: {
      scale:[(resizeBounds[1]-resizeBounds[0])/(resizeFrame.bounds[1]-resizeFrame.bounds[0]),
        (resizeBounds[3]-resizeBounds[2])/(resizeFrame.bounds[3]-resizeFrame.bounds[2])],
      origin:[resizeFrame.bounds[0],resizeFrame.bounds[2]],
      translation:[resizeBounds[0]-resizeFrame.bounds[0],resizeBounds[2]-resizeFrame.bounds[2]],
    },
  } : null;
  const resizeValueKey=resizeOp ? JSON.stringify(resizeOp) : "";
  useEffect(()=>{
    if(!resizeFaceKey || !resizeOp || !resizeBounds || !resizeFrame) return;
    sceneRef.current?.setFaceResizeBounds(resizeBounds);
    setResizeReadyKey("");
    if(resizeBounds.every((v,i)=>Math.abs(v-resizeFrame.bounds[i])<1e-7)) {
      sceneRef.current?.setEdgePreview(null,null); setResizeStatus("Drag a handle or enter a size."); setResizeFailed(false); return;
    }
    let cancelled=false;
    setResizeStatus("BUILDING");
    setResizeFailed(false);
    const timer=window.setTimeout(async()=>{
      try {
        const node=findNode(nodes,faceSelection!.id);
        if(!node || node.type==="import" || node.type==="build") throw new Error("Face resizing is unavailable for this object.");
        let base=toSpec(node);
        if(node.type!=="edit") base={...base,position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]};
        const candidate:EditSpec=node.type==="edit" ? {...(toSpec(node) as EditSpec),ops:[...node.ops,resizeOp]}
          : {type:"edit",id:node.id,base,ops:[resizeOp],position:node.position,rotation:node.rotation,scale:node.scale,isHole:node.isHole};
        const preview=await kernel.previewLocal(candidate);
        if(cancelled) return;
        if(!preview) throw new Error("This face can't be resized by this amount. Try a smaller change or another handle.");
        sceneRef.current?.setEdgePreview(node.id,preview);
        setResizeReadyKey(resizeValueKey); setResizeStatus("Preview only — Apply to keep changes.");
      } catch(e) {
        if(cancelled) return;
        // Same refusal shown as the real object, not a broken or stale
        // preview — see Round/Bevel Face Border's identical clear().
        sceneRef.current?.setEdgePreview(null,null);
        setResizeFailed(true);
        setResizeStatus(msg(e));
      }
    },250);
    return ()=>{cancelled=true; window.clearTimeout(timer);};
  },[resizeFaceKey,resizeValueKey,nodes]);
  const [wallBottom, setWallBottom] = useState<number | null>(null);
  // The floor opposite a hollow's opening, set independently of the wall; 0
  // opens that end too. Until it is edited it starts out equal to the wall.
  const hollowBottom = wallBottom ?? faceValue;
  // Optional step around the opening: a ledge for a drop-in lid to sit on,
  // or a lip that overhangs to hold something in.
  const [rimKind, setRimKind] = useState<"none" | "ledge" | "lip">("none");
  const [rimWidth, setRimWidth] = useState(1);
  const [rimDepth, setRimDepth] = useState(2);
  const hollowRim: HollowRim | undefined = rimKind === "none" ? undefined : { kind: rimKind, width: rimWidth, depth: rimDepth };
  const [wallPreview, setWallPreview] = useState(true);
  const [wallTransparency, setWallTransparency] = useState(true);
  useEffect(() => {
    sceneRef.current?.setHollowTransparency(
      toolMode === "face" && faceOp === "wall" && wallTransparency ? faceSelection?.id ?? null : null,
    );
    return () => { sceneRef.current?.setHollowTransparency(null); };
  }, [toolMode, faceOp, faceSelection?.id, wallTransparency]);
  const [wallPreviewStatus, setWallPreviewStatus] = useState("");
  // Clear only when leaving this face/preview session, not when a numeric
  // input changes. Keep the last valid geometry during the next rebuild.
  const wallPreviewFaceKey = faceSelection
    ? JSON.stringify([faceSelection.id, faceSelection.point, faceSelection.normal]) : null;
  useEffect(() => {
    return () => { sceneRef.current?.setHollowPreview(null, null); };
  }, [toolMode, faceOp, wallPreviewFaceKey, wallPreview]);
  useEffect(() => {
    let cancelled = false;
    if (toolMode !== "face" || faceOp !== "wall" || !faceSelection || !wallPreview) {
      sceneRef.current?.setHollowPreview(null, null);
      setWallPreviewStatus("");
      return;
    }
    setWallPreviewStatus("BUILDING — showing the last available preview.");
    const timer = window.setTimeout(async () => {
      try {
        const node = findNode(nodes, faceSelection.id);
        if (!node || node.type === "import" || node.type === "build") throw new Error("Preview is unavailable for this object.");
        const op: ShellOp = { kind: "shell", thickness: Math.max(0.1, faceValue),
          bottomThickness: hollowBottom,
          rim: hollowRim,
          points: [faceSelection.point], normal: faceSelection.normal };
        let base = toSpec(node);
        if (node.type !== "edit") base = { ...base, position: [0,0,0], rotation: [0,0,0], scale: [1,1,1] };
        const candidate: EditSpec = node.type === "edit"
          ? { ...(toSpec(node) as EditSpec), ops: [...node.ops, op] }
          : { type: "edit", id: node.id, base, ops: [op], position: node.position, rotation: node.rotation, scale: node.scale, isHole: node.isHole };
        const preview = await kernel.previewLocal(candidate);
        if (!preview) throw new Error("Preview could not be built. Try smaller values.");
        if (cancelled) return;
        sceneRef.current?.setHollowPreview(faceSelection.id, preview);
        setWallPreviewStatus("Preview only — Apply to keep changes.");
      } catch (e) {
        if (!cancelled) setWallPreviewStatus(`${msg(e)} Last available preview retained.`);
      }
    }, 450);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [toolMode, faceOp, faceSelection, faceValue, wallBottom, rimKind, rimWidth, rimDepth, wallPreview, nodes]);
  // Live preview for Round (fillet) and Bevel (chamfer) Face Border, built the
  // same way the Wall preview is: the exact op Apply would add, run through
  // previewLocal once the size has paused, shown in place of the object and
  // never written to the document or history. It shares the scene's single
  // preview slot with Wall, so it only ever clears a preview it drew itself.
  const [borderPreview, setBorderPreview] = useState(true);
  const [borderPreviewStatus, setBorderPreviewStatus] = useState("");
  /** The status line is reporting a failure, so it is shown in red. */
  const [borderPreviewFailed, setBorderPreviewFailed] = useState(false);
  const borderPreviewShownRef = useRef(false);
  useEffect(() => {
    let cancelled = false;
    const border = faceOp === "fillet" || faceOp === "chamfer" || faceOp === "offset" ? faceOp : null;
    if (toolMode !== "face" || !border || !faceSelection || !borderPreview) {
      if (borderPreviewShownRef.current) {
        borderPreviewShownRef.current = false;
        sceneRef.current?.setEdgePreview(null, null);
      }
      setBorderPreviewStatus("");
      setBorderPreviewFailed(false);
      return;
    }
    setBorderPreviewStatus("BUILDING");
    setBorderPreviewFailed(false);
    const timer = window.setTimeout(async () => {
      const clear = () => {
        if (!borderPreviewShownRef.current) return;
        borderPreviewShownRef.current = false;
        sceneRef.current?.setEdgePreview(null, null);
      };
      try {
        const node = findNode(nodes, faceSelection.id);
        if (!node || node.type === "import" || node.type === "build") {
          throw new Error("Preview is unavailable for this object.");
        }
        if (border === "offset" && Math.abs(faceHeight) < 0.1) throw new Error("Type a height of at least 0.1 mm to preview the offset.");
        const op: EditOp = border === "offset"
          ? { kind: "offsetExtrude", inset: faceValue, height: faceHeight, point: faceSelection.point, normal: faceSelection.normal }
          : {
              kind: border,
              point: faceSelection.point,
              face: { point: faceSelection.point, normal: faceSelection.normal },
              distance: Math.max(0.1, Math.abs(faceValue)),
            };
        let base = toSpec(node);
        if (node.type !== "edit") {
          base = { ...base, position: [0, 0, 0] as Vec3, rotation: [0, 0, 0] as Vec3, scale: [1, 1, 1] as Vec3 };
        }
        const candidate: EditSpec = node.type === "edit"
          ? { ...(toSpec(node) as EditSpec), ops: [...node.ops, op] }
          : { type: "edit", id: node.id, base, ops: [op], position: node.position, rotation: node.rotation, scale: node.scale, isHole: node.isHole };
        const preview = await kernel.previewLocal(candidate);
        if (cancelled) return;
        if (!preview) {
          // Show the real object rather than a stale shape at a size that
          // does not work.
          clear();
          setBorderPreviewFailed(true);
          setBorderPreviewStatus(border === "offset"
            ? "That inset leaves nothing of the face to extrude. Try a smaller inset."
            : `This face's border can't be ${border === "fillet" ? "rounded" : "bevelled"} at this size. Try a smaller value or another face.`);
          return;
        }
        borderPreviewShownRef.current = true;
        sceneRef.current?.setEdgePreview(faceSelection.id, preview);
        setBorderPreviewFailed(false);
        setBorderPreviewStatus("Preview only — Apply to keep it.");
      } catch (e) {
        if (!cancelled) {
          clear();
          setBorderPreviewFailed(true);
          setBorderPreviewStatus(msg(e));
        }
      }
    }, 450);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [toolMode, faceOp, faceSelection, faceValue, faceHeight, borderPreview, nodes]);

  // Edge finishing can be expensive, so wait until the value has paused for
  // a moment and coalesce stale requests. The preview never touches history.
  useEffect(() => {
    const request = ++edgePreviewRequestRef.current;
    if (toolMode !== "edge" || !edgeSelection) {
      sceneRef.current?.setEdgePreview(null, null);
      setEdgePreviewStatus("");
      setEdgePreviewFailed(false);
      return;
    }
    setEdgePreviewStatus("BUILDING");
    setEdgePreviewFailed(false);
    const timer = window.setTimeout(() => {
      const pending = edgeCandidate();
      if (!pending) return;
      const refused = `${edgeKind === "fillet" ? "These edges can't be filleted" : "These edges can't be chamfered"} at this size. Try a smaller value or fewer edges.`;
      void kernel.previewLocal(pending.candidate).then((preview) => {
        if (request !== edgePreviewRequestRef.current) return;
        sceneRef.current?.setEdgePreview(edgeSelection.id, preview);
        setEdgePreviewFailed(!preview);
        setEdgePreviewStatus(preview ? "Preview only — Apply to keep it." : refused);
      }).catch(() => {
        if (request === edgePreviewRequestRef.current) {
          sceneRef.current?.setEdgePreview(null, null);
          setEdgePreviewFailed(true);
          setEdgePreviewStatus(refused);
        }
      });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [toolMode, edgeSelection, edgeCandidate, edgeKind]);

  const applyEdgeFinish = useCallback(async () => {
    if (!edgeSelection) return;
    const pending = edgeCandidate();
    if (!pending) return;
    if (pending.replaces >= 0) {
      // Changing a finish that was already applied: the whole list must
      // still build, exactly as when it is changed from the Edits list.
      try {
        const surviving = await kernel.pruneDeadOps(pending.candidate);
        if (!surviving || surviving.length < pending.candidate.ops.length) {
          setError("That size would break this object's edits, so it was not applied. Try a smaller value.");
          return;
        }
        sceneRef.current?.setEdgePreview(null, null);
        sceneRef.current?.clearSelectedEdges?.();
        setError(null);
        setOps(edgeSelection.id, pending.candidate.ops, pending.op.kind === "fillet" ? "Change round" : "Change bevel");
        setEdgeSelection(null);
      } catch (e) {
        setError(msg(e));
      }
      return;
    }
    try {
      const surviving = await kernel.pruneDeadOps(pending.candidate);
      const latestSurvived = !!surviving?.length &&
        JSON.stringify(surviving[surviving.length - 1]) === JSON.stringify(pending.op);
      if (!surviving || !latestSurvived) {
        setError("That edge finish cannot be applied at this size.");
        return;
      }
      sceneRef.current?.setEdgePreview(null, null);
      setError(null);
      if (surviving.length < pending.candidate.ops.length) {
        setOps(edgeSelection.id, surviving);
      } else {
        finishEdit(edgeSelection.id, pending.op);
      }
      setEdgeSelection(null);
    } catch (e) {
      setError(msg(e));
      return;
    }
  }, [edgeSelection, edgeCandidate, finishEdit, setOps]);

  const toggleHoleSelected = useCallback(() => {
    const state = useDoc.getState();
    if (!state.selectedIds.length) return;
    const makeHole = !state.selectedIds.every((id) => findNode(state.nodes, id)?.isHole);
    beginHistoryBatch();
    for (const id of state.selectedIds) setHole(id, makeHole);
    endHistoryBatch();
  }, [setHole]);

  // Shortcuts, ignored while typing in an input.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
      const mod = e.ctrlKey || e.metaKey;

      if ((e.key === "Delete" || e.key === "Backspace") && useDoc.getState().selectedIds.length) {
        e.preventDefault();
        removeSelected();
      } else if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        selectMany(useDoc.getState().nodes.map((node) => node.id));
      } else if (mod && e.key.toLowerCase() === "o") {
        e.preventDefault();
        openHome();
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveNow();
      } else if (mod && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setBlueprintOpen(true);
      } else if (mod && e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        startNewDesign();
      } else if (mod && e.key.toLowerCase() === "g") {
        e.preventDefault();
        if (e.shiftKey) ungroupSelected();
        else groupSelected();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        combineSelected("union");
      } else if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "x") {
        e.preventDefault();
        cutSelected();
      } else if (mod && e.key.toLowerCase() === "c") {
        e.preventDefault();
        copySelected();
      } else if (mod && e.key.toLowerCase() === "v") {
        e.preventDefault();
        pasteClipboard();
      } else if (!mod && e.key.toLowerCase() === "v") {
        setToolMode("select");
      } else if (!mod && e.key.toLowerCase() === "f") {
        setFaceOp("push");
        setToolMode("face");
      } else if (!mod && e.key.toLowerCase() === "e") {
        setToolMode("edge");
        setEdgeSelection(null);
      } else if (!mod && e.key.toLowerCase() === "m") {
        setToolMode("move");
      } else if (!mod && e.key.toLowerCase() === "r") {
        setToolMode("rotate");
      } else if (!mod && e.key.toLowerCase() === "a") {
        setToolMode("align");
      } else if (!mod && e.key.toLowerCase() === "t") {
        e.preventDefault();
        toggleTransparency();
      } else if (!mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setToolMode("build");
      } else if (!mod && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setToolMode((prev) => prev === "join" ? "select" : "join");
      } else if (!mod && e.key.toLowerCase() === "c") {
        e.preventDefault();
        setToolMode((prev) => prev === "cut" ? "select" : "cut");
      } else if (e.key === "Enter" && useDoc.getState().selectedIds.length >= 0 && toolModeRef.current === "build") {
        e.preventDefault();
        commitBuild();
      } else if (!mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        dropSelected();
      } else if (!mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        zoomToSelected();
      } else if (!mod && e.key === "Home") {
        e.preventDefault();
        sceneRef.current?.resetView();
      } else if (!mod && e.key.toLowerCase() === "h") {
        e.preventDefault();
        toggleHoleSelected();
      } else if (!mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        setSnapEnabled((v) => !v);
      } else if (!mod && e.key.toLowerCase() === "w") {
        e.preventDefault();
        cycleWireframe();
      } else if (e.key === "Escape") {
        setPendingPrimitive(null);
        setToolMode("select");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [removeSelected, selectMany, undo, redo, group, ungroup, toggleTransparency, dropSelected, ungroupSelected, groupSelected, commitBuild, openHome, saveNow, newProject, cycleWireframe, zoomToSelected, toggleHoleSelected]);

  // The big card is for work the user is WAITING on: opening a file,
  // exporting, the first build of a document. A rebuild triggered by an edit
  // is not that — the shape is already on screen and the user is still
  // working — so parking a dialog over the model every time a face is pulled
  // was pure obstruction. Those get the quiet corner chip below instead.
  const sceneOpening = sceneBusy && !sceneOpened && busySince && busyNow - busySince >= 500;
  // Nagging is for as long as the problem lasts, not forever: the moment a
  // face IS selected, the note asking for one has served its purpose.
  useEffect(() => {
    if (!faceSelection) return;
    setError((current) => (current === NEEDS_FACE ? null : current));
  }, [faceSelection]);

  useEffect(() => {
    if (faceOp === "resize") setFaceValue(2);
    if (faceOp === "wall") setFaceValue(2);
    if (faceOp === "push") setFaceValue(5);
    if (faceOp === "offset") setFaceValue(2);
  }, [faceOp]);

  // Leaving Face mode is the one unambiguous "done with that face".
  useEffect(() => {
    if (toolMode !== "face") lastFace.current = null;
  }, [toolMode]);

  // A new edit replaces the last refusal rather than showing under it.
  useEffect(() => {
    if (editPending) setEditNotice(null);
  }, [editPending]);

  useEffect(() => {
    if (!editPending) return;
    const complaint = invalid[editPending];
    if (!complaint) return;
    // A dead op re-reports on EVERY rebuild, so this can easily be an older
    // edit complaining while the one just applied worked perfectly — reported
    // as "I got error message but it performed the offset anyway". Say which
    // it is, and name the cure, instead of letting it read as "your edit
    // failed".
    // Stale topology anchors are pruned automatically by the build handler.
    // Do not flash an alarming failure for the new operation while that
    // repair completes; the Inspector retains the warning if pruning fails.
    if (!complaint.includes("could not be found after rebuilding")) setEditNotice(complaint);
    setEditPending(null);
  }, [editPending, invalid]);

  const progressLabel = exporting
    ? `Exporting ${exportFormat.toUpperCase()}`
    : fileOperation?.label ?? (sceneOpening ? "Opening scene" : null);
  /** An unobtrusive "still working" chip for edit rebuilds — corner of the
   *  canvas, nothing covered, no elapsed-time drama. */
  const workingLabel = !progressLabel && sceneBusy && busySince && busyNow - busySince >= 500
    ? `Updating shape · ${Math.max(0, Math.floor((busyNow - busySince) / 1000))}s`
    : null;
  const progressStartedAt = exporting
    ? exportStartedAt
    : fileOperation?.startedAt ?? busySince;
  const progressElapsed = progressStartedAt
    ? Math.max(0, Math.floor((busyNow - progressStartedAt) / 1000))
    : 0;

  // ---- Adaptive tools: every tool once, then picked per selection ----------
  // Each entry calls exactly what its toolbar button does; the suggestions
  // panel, the right-click menu and the full toolbar all stay in step.
  const one = selectedIds.length === 1;
  const many = selectedIds.length >= 2;
  const anySelected = selectedIds.length > 0;
  const needOne = "Select an object first";
  const needTwo = "Select 2 or more objects";
  const enterFace = (op: typeof faceOp) => { setFaceOp(op); setToolMode("face"); };
  const tools = {
    addShape: { id: "addShape", label: "Add a shape", aria: "Add a shape", icon: <PrimitiveShapeIcon kind="box" />, enabled: true,
      run: showShapeLibrary },
    importFile: { id: "importFile", label: "Import", tooltip: "Add parts from a ShapeForge, STL, 3MF or SVG file", aria: "Import", icon: <ImportIcon />, enabled: true,
      run: () => chooseSavedImport() },
    sketch: { id: "sketch", label: "Sketch", aria: "Sketch tool", icon: <SketchToolIcon />, enabled: true,
      active: toolMode === "place" && pendingPrimitive === "sketch",
      run: () => { setPendingPrimitive("sketch"); setToolMode("place"); select(null); } },
    text: { id: "text", label: "3D text", aria: "Add text tool", icon: <TextToolIcon />, enabled: true, run: () => void openTextTool() },
    measure: { id: "measure", label: "Measure", aria: "Measuring tape tool",
      icon: <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 6v6m5-6v4m5-4v6M7 18v-3m5 3v-3m5 3v-3" /></svg>, enabled: true,
      active: toolMode === "measure", run: () => setToolMode((mode) => mode === "measure" ? "select" : "measure") },
    move: { id: "move", label: "Move", aria: "Move tool", icon: <MoveToolIcon />, keys: "M", enabled: anySelected, reason: needOne,
      active: toolMode === "move", run: () => setToolMode("move") },
    rotate: { id: "rotate", label: "Rotate", aria: "Rotate tool", icon: <RotateToolIcon />, keys: "R", enabled: anySelected, reason: needOne,
      active: toolMode === "rotate", run: () => setToolMode("rotate") },
    mirror: { id: "mirror", label: "Mirror", tooltip: "Mirror across X", aria: "Mirror tool", icon: <MirrorToolIcon />, enabled: anySelected, reason: needOne,
      run: () => mirrorSelection([true, false, false]),
      choices: (["X", "Y", "Z"] as const).map((axis, i) => ({
        label: axis, title: `Mirror across ${axis}`, run: () => mirrorSelection([i === 0, i === 1, i === 2]),
      })) },
    drop: { id: "drop", label: `Drop ${dropDirection.label.toLowerCase()}`, aria: `Drop ${dropDirection.label.toLowerCase()}`,
      icon: <DropIcon direction={dropDirection.label.toLowerCase() as DropDirection} />, keys: "D", enabled: anySelected, reason: needOne,
      run: dropSelected,
      // Hold the icon for the picture menu; picking one only sets the
      // direction (the row then reads "Drop left"), the click or D drops.
      flyout: ([
        ["left", "Left", [-1, 0, 0]],
        ["right", "Right", [1, 0, 0]],
        ["back", "Back", [0, -1, 0]],
        ["front", "Front", [0, 1, 0]],
        ["down", "Down", [0, 0, -1]],
        ["up", "Up", [0, 0, 1]],
      ] as [Parameters<typeof DirectionArrowIcon>[0]["direction"], string, Vec3][]).map(([arrowDir, label, vector]) => ({
        label, title: `Use ${label.toLowerCase()} for D`, run: () => selectDropDirection(label, vector),
        icon: <DirectionArrowIcon direction={arrowDir} />,
        active: dropDirection.label === label,
      })) },
    place: { id: "place", label: "Place on object", aria: "Place on object",
      icon: <svg className="topbar-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M3 20q9-9 18 0M12 3v10m-4-4 4 4 4-4"/><path d="m8 3 4-2 4 2"/></svg>,
      enabled: one && !!selected && selected.type !== "group" && nodes.some((n) => n.id === selected.id) && !treeChangeBusy,
      reason: "Select 1 object (not a group)",
      active: toolMode === "place" && !!surfaceSource,
      run: () => { if (selected) { setPendingPrimitive(null); setSurfaceSource(selected.id); setSurfaceTarget(null); setSurfaceFacePicked(false); setSurfaceAngle(0); setSurfaceTiltX(0); setSurfaceTiltY(0); setSurfaceDepth(0); setToolMode("place"); } } },
    cut: { id: "cut", label: "Cut / split", aria: "Cut / Split tool", icon: <CutToolIcon />, keys: "C", enabled: one, reason: "Select 1 object",
      active: toolMode === "cut", run: () => setToolMode((m) => (m === "cut" ? "select" : "cut")) },
    push: { id: "push", label: "Push / pull", aria: "Push/Pull", icon: <FaceModifierIcon kind="push" />, keys: "F", enabled: true,
      active: toolMode === "face" && faceOp === "push", run: () => enterFace("push") },
    hollow: { id: "hollow", label: "Hollow", aria: "Hollow", icon: <FaceModifierIcon kind="wall" />, enabled: true,
      active: toolMode === "face" && faceOp === "wall", run: () => enterFace("wall") },
    resize: { id: "resize", label: "Resize face", aria: "Resize Face", icon: <FaceModifierIcon kind="resize" />, enabled: true,
      active: toolMode === "face" && faceOp === "resize", run: () => enterFace("resize") },
    offset: { id: "offset", label: "Offset and extrude", aria: "Offset & Extrude", icon: <FaceModifierIcon kind="offset" />, enabled: true,
      active: toolMode === "face" && faceOp === "offset", run: () => enterFace("offset") },
    border: { id: "border", label: "Round / bevel border", aria: "Round / Bevel Face Border", icon: <FaceModifierIcon kind={borderKind} />, enabled: true,
      active: toolMode === "face" && (faceOp === "fillet" || faceOp === "chamfer"), run: () => enterFace(borderKind) },
    edge: { id: "edge", label: "Round an edge", aria: "Edge finishing tool", icon: <EdgeToolIcon />, keys: "E", enabled: true,
      active: toolMode === "edge", run: () => { setToolMode("edge"); setEdgeSelection(null); } },
    align: { id: "align", label: "Align", aria: "Align tool", icon: <AlignToolIcon />, keys: "A", enabled: many, reason: needTwo,
      active: toolMode === "align", run: () => setToolMode("align") },
    spacing: { id: "spacing", label: "Exact spacing", aria: "Exact Spacing and Alignment tool", icon: <SpacingToolIcon />,
      enabled: selectedIds.length === 2, reason: "Select exactly 2 objects", active: spacingOpen && selectedIds.length === 2,
      run: () => setSpacingOpen((v) => !v) },
    combine: { id: "combine", label: "Combine into one", aria: "Combine Solid", icon: <CombineIcon />, keys: "Ctrl+Shift+B",
      enabled: canCombine && !treeChangeBusy, reason: needTwo, run: () => combineSelected("union") },
    group: { id: "group", label: "Group", aria: "Group", icon: <GroupIcon />, keys: "Ctrl+G", enabled: canGroup && !treeChangeBusy, reason: needTwo,
      run: groupSelected },
    ungroup: { id: "ungroup", label: "Ungroup", aria: "Ungroup", icon: <UngroupIcon />, keys: "Ctrl+Shift+G", enabled: canUngroup && !treeChangeBusy,
      reason: "Select a group or combined solid", run: ungroupSelected },
    build: { id: "build", label: "Shape builder", aria: "Shape Builder tool", icon: <ShapeBuilderIcon />, keys: "B", enabled: many, reason: needTwo,
      active: toolMode === "build", run: () => setToolMode("build") },
    join: { id: "join", label: "Joinery", aria: "Joinery tool", icon: <JoineryToolIcon />, keys: "J",
      enabled: selectedIds.length === 2 && !!connectorSeam, reason: "Select 2 parts that touch at a flat face",
      active: toolMode === "join", run: () => setToolMode((m) => m === "join" ? "select" : "join") },
    transparency: { id: "transparency", label: "See-through", aria: "Toggle transparency", icon: <TransparencyIcon />, keys: "T",
      enabled: anySelected, reason: needOne, active: selectionTransparent, run: toggleTransparency },
    zoom: { id: "zoom", label: anySelected ? "Zoom to selection" : "Zoom to fit", aria: "Zoom to selected", icon: <ZoomToFitIcon />, keys: "Z",
      enabled: true, run: zoomToSelected },
    explode: { id: "explode", label: "Exploded view", aria: "Exploded View", icon: <ExplodeIcon />, enabled: true,
      active: explodeOpen, run: toggleExplode },
  } satisfies Record<string, ToolItem>;
  const faceTools = [tools.push, tools.hollow, tools.resize, tools.offset, tools.border];
  // The list follows the SELECTION, never the tool just picked from it:
  // choosing Push/pull with an object selected keeps that object's list and
  // only highlights Push/pull. It used to switch to a face-tools list, so the
  // rows moved under the pointer. A face or edge actually being selected is
  // a new selection, so that does change it.
  const edgeCount = edgeSelection?.points.length ?? 0;
  const suggestions: ToolSuggestions =
    toolMode === "face" && faceSelection ? {
      heading: "1 face",
      sections: [
        { items: faceTools },
        { title: "Edges & measuring", items: [tools.edge, tools.measure] },
      ],
    } : toolMode === "edge" && edgeSelection ? {
      heading: `${edgeCount} edge${edgeCount === 1 ? "" : "s"}`,
      hint: "Set the radius or size in the panel on the right.",
      sections: [
        { items: [tools.edge] },
        { title: "Change a face", items: faceTools },
        { title: "Measure", items: [tools.measure] },
      ],
    } : many ? {
      heading: `${selectedIds.length} objects`,
      sections: [
        { items: [tools.align, tools.spacing, tools.combine, tools.group, tools.build, tools.join].filter((t) => t.enabled || t.id === "join") },
        { title: "Arrange", items: [tools.move, tools.rotate, tools.mirror, tools.drop, ...(canUngroup ? [tools.ungroup] : [])] },
        { title: "View", items: [tools.transparency, tools.zoom] },
      ],
    } : one ? {
      heading: selected?.type === "group" ? "1 group" : "1 object",
      hint: toolMode === "face" ? "Click a face on the object." : toolMode === "edge" ? "Click an edge to round or bevel it. Double-click selects a whole run of connected edges." : undefined,
      sections: [
        { items: [tools.move, tools.rotate, tools.mirror, tools.drop, tools.place, tools.cut, ...(canUngroup ? [tools.ungroup] : [])] },
        { title: "Change a face or edge", items: [...faceTools, tools.edge] },
        { title: "View", items: [tools.transparency, tools.zoom, ...(selected?.type === "group" ? [tools.explode] : [])] },
      ],
    } : toolMode === "face" ? {
      heading: "Face tools",
      hint: "Click a face on an object.",
      sections: [
        { items: faceTools },
        { title: "Edges & measuring", items: [tools.edge, tools.measure] },
      ],
    } : toolMode === "edge" ? {
      heading: "Edges",
      hint: "Click an edge to round or bevel it. Double-click selects a whole run of connected edges.",
      sections: [
        { items: [tools.edge] },
        { title: "Change a face", items: faceTools },
        { title: "Measure", items: [tools.measure] },
      ],
    } : {
      heading: "Nothing selected",
      hint: "Click an object to see what you can do with it.",
      sections: [
        { items: [tools.addShape, tools.sketch, tools.text, tools.importFile] },
        { title: "View & measure", items: [tools.measure, tools.zoom, tools.explode] },
      ],
    };
  const [contextMenuAt, setContextMenuAt] = useState<{ x: number; y: number } | null>(null);
  // The toolbar shows only the always-useful tools; "All tools" expands it to
  // the full set. Remembered per browser.
  const [allTools, setAllTools] = useState(() => { try { return localStorage.getItem("shapeforge.allTools") === "1"; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem("shapeforge.allTools", allTools ? "1" : "0"); } catch { /* per-viewer nicety only */ } }, [allTools]);
  // The slim rail can widen to name its tools and explain the suggestions.
  const [railExpanded, setRailExpanded] = useState(() => { try { return localStorage.getItem("shapeforge.railExpanded") === "1"; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem("shapeforge.railExpanded", railExpanded ? "1" : "0"); } catch { /* per-viewer nicety only */ } }, [railExpanded]);
  const showRailLabels = railExpanded && !allTools;
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.onContextClick = (x, y) => setContextMenuAt({ x, y });
    return () => { scene.onContextClick = null; };
  });

  return (
    <div
      className={`app-shell${objectsPanelOpen || historyPanelOpen ? "" : " objects-collapsed"}${allTools ? "" : " rail-compact"}${showRailLabels ? " rail-expanded" : ""}`}
      style={objectsWidth ? ({ "--objects-w": `${objectsWidth}px` } as React.CSSProperties) : undefined}
    >
      <header className="topbar">
        <div className="topbar-left">
          <button
            className="topbar-logo-btn"
            onClick={openHome}
            title="Library (Ctrl+O)"
            aria-label="Library"
          >
            <img className="brand-logo" src={`${import.meta.env.BASE_URL}logo.svg`} alt="" width={24} height={26} draggable={false} />
          </button>

          <div className="project-title-container">
            {isEditingTitle ? (
              <input
                type="text"
                className="project-title-input"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => {
                  setIsEditingTitle(false);
                  if (titleDraft.trim()) renameProject(titleDraft.trim());
                  else setTitleDraft(projectName);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    setIsEditingTitle(false);
                    if (titleDraft.trim()) renameProject(titleDraft.trim());
                  } else if (e.key === "Escape") {
                    setIsEditingTitle(false);
                    setTitleDraft(projectName);
                  }
                }}
                autoFocus
              />
            ) : (
              <button
                className="project-title-btn"
                onClick={() => setIsEditingTitle(true)}
                title="Click to rename design"
              >
                <span className="project-title-text">{projectName}</span>
                <PencilIcon className="project-title-edit-icon" />
              </button>
            )}
          </div>

          {currentLocation === "draft" ? (
            <button
              className="location-chip draft"
              onClick={chooseHome}
              title="This design has no home yet. It is kept in this browser until you save it."
            >
              Not saved yet · Save
            </button>
          ) : currentLocation === "drive" ? (
            <button
              className={`status-btn ${driveError ? "bad" : driveBusy ? "busy" : "ok"}`}
              onClick={() => void syncNow()}
              title={driveError ?? (driveBusy ? "Saving to your Google Drive…" : "Saved to your Google Drive. Click to sync now.")}
              aria-label={driveError ? "Not synced with Google Drive" : driveBusy ? "Saving to Google Drive" : "Saved to Google Drive"}
            >
              <CloudIcon size={17} />
              {driveError ? <span>Not synced</span> : <span className="status-dot" aria-hidden="true" />}
            </button>
          ) : (
            <span className="status-btn browser" title="Kept in this browser only. Use File → Download project to save an editable copy to your computer." aria-label="Kept in this browser">
              <MonitorIcon size={16} />
            </span>
          )}

          <div className="file-menu-container" ref={fileMenuRef}>
            <button
              className={`topbar-btn file-menu-btn ${fileMenuOpen ? "on" : ""}`}
              onClick={() => setFileMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={fileMenuOpen}
              aria-label="File menu"
            >
              <ProjectsIcon className="topbar-icon" />
              <span>File</span>
              <ChevronDownIcon className="file-menu-chevron" />
            </button>
            {fileMenuOpen && (
              <div className="file-menu-dropdown" role="menu" aria-label="File">
                <button
                  role="menuitem"
                  onClick={() => {
                    setFileMenuOpen(false);
                    startNewDesign();
                  }}
                >
                  <NewDesignIcon className="topbar-icon" />
                  <span className="item-label">New project</span>
                  <span className="item-key">Ctrl+Alt+N</span>
                </button>
                <button
                  role="menuitem"
                  title="Open an editable .shapeforge file"
                  onClick={() => { setFileMenuOpen(false); openInputRef.current?.click(); }}
                >
                  <ProjectsIcon className="topbar-icon" />
                  <span className="item-label">Open project file…</span>
                </button>
                <button
                  role="menuitem"
                  title="Your list of designs and folders"
                  onClick={() => { setFileMenuOpen(false); openHome(); }}
                >
                  <ProjectsIcon className="topbar-icon" />
                  <span className="item-label">Library</span>
                  <span className="item-key">Ctrl+O</span>
                </button>
                <hr />
                <button
                  role="menuitem"
                  title="Bring model parts into this project"
                  onClick={() => { setFileMenuOpen(false); chooseSavedImport(); }}
                >
                  <ImportIcon className="topbar-icon" />
                  <span className="item-label">Import…</span>
                </button>
                <hr />
                <button title="Keep it in ShapeForge or Google Drive"
                  role="menuitem"
                  onClick={() => { setFileMenuOpen(false); saveNow(); }}
                >
                  <SaveFileIcon className="topbar-icon" />
                  <span className="item-label">Save project</span>
                  <span className="item-key">Ctrl+S</span>
                </button>
                {currentLocation === "drive" && (
                  <button title="View and restore earlier saved versions"
                    role="menuitem"
                    onClick={() => { setFileMenuOpen(false); setHistoryOpen(true); }}
                  >
                    <SaveFileIcon className="topbar-icon" />
                    <span className="item-label">Version history…</span>
                  </button>
                )}
                <button title="Editable .shapeforge copy for your computer"
                  role="menuitem"
                  onClick={() => { setFileMenuOpen(false); void exportBackup(); }}
                >
                  <DownloadIcon className="topbar-icon" />
                  <span className="item-label">Download project</span>
                </button>
                <button title="STL or 3MF for printing and other 3D apps"
                  role="menuitem"
                  onClick={() => { setFileMenuOpen(false); setExportModalOpen(true); }}
                >
                  <ExportIcon className="topbar-icon" />
                  <span className="item-label">Export model…</span>
                </button>
                <button
                  role="menuitem"
                  onClick={() => { setFileMenuOpen(false); setBlueprintOpen(true); }}
                >
                  <BlueprintIcon className="topbar-icon" />
                  <span className="item-label">2D Blueprint & Cut List…</span>
                  <span className="item-key">Ctrl+P</span>
                </button>
                <hr />
                <div className="file-menu-about">{APP_NAME} v{APP_VERSION}</div>
              </div>
            )}
          </div>

          <div className="topbar-divider" aria-hidden="true" />

          <div className="topbar-group" role="group" aria-label="History">
            <button
              className="topbar-icon-btn"
              onClick={() => undo()}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
            >
              <UndoIcon className="topbar-icon" />
            </button>
            <button
              className="topbar-icon-btn"
              onClick={() => redo()}
              disabled={!canRedo}
              title="Redo (Ctrl+Shift+Z)"
              aria-label="Redo"
            >
              <RedoIcon className="topbar-icon" />
            </button>
            <button
              className={`topbar-icon-btn ${historyPanelOpen ? "on" : ""}`}
              onClick={() => setHistoryPanelOpen((v) => !v)}
              title={historyPanelOpen ? "Hide History panel" : "Show History panel"}
              aria-pressed={historyPanelOpen}
              aria-label="Toggle History panel"
            >
              <HistoryIcon className="topbar-icon" />
            </button>
          </div>

          <div className="topbar-divider" aria-hidden="true" />

          <div className="topbar-group" role="group" aria-label="Arrange">
            <button className="topbar-icon-btn" aria-label="Place on object" title="Place on object — attach the selected object's bottom to another surface"
              disabled={selectedIds.length !== 1 || !selected || selected.type === "group" || !nodes.some(n => n.id === selected.id) || treeChangeBusy}
              onClick={() => { if (selected) {setPendingPrimitive(null);setSurfaceSource(selected.id);setSurfaceTarget(null);setSurfaceFacePicked(false);setSurfaceAngle(0);setSurfaceTiltX(0);setSurfaceTiltY(0);setSurfaceDepth(0);setToolMode("place");} }}>
              <svg className="topbar-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M3 20q9-9 18 0M12 3v10m-4-4 4 4 4-4"/><path d="m8 3 4-2 4 2"/></svg>
            </button>
            <button className="topbar-icon-btn" aria-label="Along Path" title="Along Path is parked while its workflow is redesigned" disabled>
              <svg className="topbar-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M3 19C3 3 21 21 21 5"/><circle cx="3" cy="19" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="21" cy="5" r="2"/></svg>
            </button>
            <button
              className="topbar-icon-btn"
              onClick={groupSelected}
              disabled={!canGroup || treeChangeBusy}
              title={canGroup ? "Group / Assembly (Ctrl+G) — Link objects to move together" : "Group (Ctrl+G) — Select 2 or more objects"}
              aria-label="Group"
            >
              <GroupIcon className="topbar-icon" />
            </button>
            <button
              className="topbar-icon-btn"
              onClick={() => combineSelected("union")}
              disabled={!canCombine || treeChangeBusy}
              title={
                canCombine
                  ? hasAssemblyGroup && selectedIds.length === 1
                    ? "Combine Solid (Ctrl+Shift+B) — Fuse assembly group into one solid"
                    : "Combine Solid (Ctrl+Shift+B) — Fuse overlapping solids into one"
                  : "Combine — Select 2 or more objects, or an assembly group"
              }
              aria-label="Combine Solid"
            >
              <CombineIcon className="topbar-icon" />
            </button>
            <button
              className={`topbar-icon-btn ${canUngroup ? "on" : ""}`}
              onClick={ungroupSelected}
              disabled={!canUngroup || treeChangeBusy}
              title={canUngroup ? "Ungroup / Separate (Ctrl+Shift+G)" : "Ungroup — Select a group or combined solid"}
              aria-label="Ungroup"
            >
              <UngroupIcon className="topbar-icon" />
            </button>
          </div>

          <div className="topbar-divider" aria-hidden="true" />

          <div className="topbar-group" role="group" aria-label="View">
            <button
              className={`topbar-icon-btn ${objectsPanelOpen ? "on" : ""}`}
              onClick={() => setObjectsPanelOpen((v) => !v)}
              title={objectsPanelOpen ? "Hide Objects panel" : "Show Objects panel"}
              aria-pressed={objectsPanelOpen}
              aria-label="Toggle Objects panel"
            >
              <ObjectsIcon className="topbar-icon" />
            </button>
            <button
              className={`topbar-icon-btn ${plateVisible ? "on" : ""}`}
              onClick={() => setPlateVisible((v) => !v)}
              title={plateVisible ? "Hide build plate" : "Show build plate"}
              aria-pressed={plateVisible}
              aria-label="Toggle build plate"
            >
              <BuildPlateIcon className="topbar-icon" />
            </button>
            <button
              className={`topbar-icon-btn ${viewCubeVisible ? "on" : ""}`}
              onClick={() => setViewCubeVisible((v) => !v)}
              title={viewCubeVisible ? "Hide view cube" : "Show view cube"}
              aria-pressed={viewCubeVisible}
              aria-label="Toggle view cube"
            >
              <ViewCubeIcon className="topbar-icon" />
            </button>
            <button
              className={`topbar-icon-btn ${gridSnapEnabled ? "on" : ""}`}
              onClick={() => setGridSnapEnabled((v) => !v)}
              title={
                gridSnapEnabled
                  ? "Snap to grid on — moves objects in 1 mm steps while dragging"
                  : "Snap to grid off"
              }
              aria-pressed={gridSnapEnabled}
              aria-label="Toggle Snap to Grid"
            >
              <GridSnapIcon className="topbar-icon" />
            </button>
            <button
              className={`topbar-icon-btn snap-toggle ${snapEnabled ? "on" : ""}`}
              onClick={() => setSnapEnabled((v) => !v)}
              title={
                snapEnabled
                  ? "Snap to objects on — Smart Guides appear while dragging (S). Hold Alt to bypass for one drag."
                  : "Snap to objects off (S)"
              }
              aria-pressed={snapEnabled}
              aria-label="Toggle Snap to Objects"
            >
              <MagnetIcon className="topbar-icon snap-icon" />
            </button>
            <button
              className={`topbar-icon-btn ${hideAllLines ? "on" : ""}`}
              onClick={() => setHideAllLines((v) => !v)}
              title={
                hideAllLines
                  ? "Hide all lines is ON — object edge outlines are hidden for maximum FPS (Click to show lines)"
                  : "Hide all lines is OFF — edge lines are drawn on objects (Click to hide all lines and speed up scene)"
              }
              aria-pressed={hideAllLines}
              aria-label="Toggle Hide All Lines"
            >
              <HideLinesIcon className="topbar-icon" hidden={hideAllLines} />
            </button>
            <button
              className={`topbar-icon-btn ${showSelectedCollisionContacts ? "on" : ""}`}
              onClick={() => setShowSelectedCollisionContacts((v) => !v)}
              title={
                showSelectedCollisionContacts
                  ? "Show selected collisions on — keeps touching areas highlighted after selecting an object"
                  : "Show selected collisions off"
              }
              aria-pressed={showSelectedCollisionContacts}
              aria-label="Toggle Show Selected Collisions"
            >
              <CollisionHighlightIcon className="topbar-icon" />
            </button>
          </div>
        </div>

        <div className="toolbar-spacer" />

        <div className="topbar-right">
          <span className={["status-pill", error ? "error" : busy || exporting || buildBusy ? "busy" : ""].filter(Boolean).join(" ")}>
            {error
              ? "Needs attention"
              : exporting
                ? "Exporting…"
                : buildBusy
                  ? "Finding regions…"
                  : readyExportUrl
                    ? `${exportFileName.split(".").pop()?.toUpperCase() ?? "Export"} ready`
                    : busy
                      ? "Building…"
                      : "Ready"}
          </span>

          <button
            className="topbar-btn topbar-blueprint-btn"
            onClick={() => setBlueprintOpen(true)}
            title="2D Workshop Blueprint, Orthographic Drawings & Cut List (Ctrl+P)"
            aria-label="Blueprint"
          >
            <BlueprintIcon className="topbar-icon" />
            <span>Blueprint</span>
          </button>

          <button
            className="topbar-btn topbar-export-btn"
            onClick={() => {
              if (readyExportUrl) {
                const a = document.createElement("a");
                a.href = readyExportUrl;
                a.download = exportFileName;
                a.click();
              } else {
                setExportModalOpen(true);
              }
            }}
            disabled={exporting}
            title="Export model — create an STL or 3MF for printing"
            aria-label={readyExportUrl ? `Download ${exportFormat.toUpperCase()}` : "Export model"}
          >
            <ExportIcon className="topbar-icon" />
            <span>{exporting ? "Preparing model…" : readyExportUrl ? `Download ${exportFormat.toUpperCase()}` : "Export model"}</span>
          </button>

          <button
            className="topbar-icon-btn"
            onClick={() => setSettingsOpen(true)}
            title="Settings"
            aria-label="Settings"
          >
            <SettingsIcon className="topbar-icon" />
          </button>
        </div>
      </header>

      {readyExportUrl && exportReadyNoticeOpen && (
        <div
          className={`export-ready-notice${exportDowngraded ? " downgraded" : ""}`}
          role="status"
          aria-live="polite"
        >
          <div className="export-ready-icon" aria-hidden="true">{exportDowngraded ? "!" : "✓"}</div>
          <div className="export-ready-copy">
            <strong>Your {exportFormat.toUpperCase()} is ready ({exportFileName})</strong>
            {exportDowngraded ? (
              <span>
                Part of this scene took too long to finish at {exportQuality[0].toUpperCase()}
                {exportQuality.slice(1)} quality and fell back to preview resolution instead — try a lower
                quality, or export fewer objects at once for full detail.
              </span>
            ) : (
              <span>Download this model file for your slicer or another 3D app.</span>
            )}
          </div>
          <button className="export-ready-download" onClick={downloadReadySTL}>
            Download {exportFormat.toUpperCase()}
          </button>
          <button
            className="export-ready-dismiss"
            onClick={() => setExportReadyNoticeOpen(false)}
            aria-label="Dismiss export notification"
            title="Dismiss"
          >
            ×
          </button>
        </div>
      )}

      <ToolPreviewLayer />
      <div className={`tool-rail${allTools ? "" : " compact"}${showRailLabels ? " expanded" : ""}`} role="toolbar" aria-label="Design tools">
        {!allTools && (
          <button
            data-core
            className="tool-rail-expand"
            onClick={() => setRailExpanded((v) => !v)}
            title={railExpanded ? "Hide tool names" : "Show tool names and tips"}
            aria-label={railExpanded ? "Hide tool names" : "Show tool names and tips"}
            aria-expanded={railExpanded}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d={railExpanded ? "M10 4L6 8l4 4" : "M6 4l4 4-4 4"} /></svg>
          </button>
        )}
        {/* Category 1: Selection & Transform */}
        <button
          data-core
          data-label="Select"
          className={toolMode === "select" ? "active" : ""}
          onClick={() => setToolMode("select")}
          title="Select and resize (V)"
          aria-label="Select tool"
        ><SelectIcon /></button>
        {/* The tools that suit the selection, in the slim rail only; the full
            toolbar already has every one of them. */}
        {!allTools && toolMode !== "place" && (
          <div data-core className="tool-rail-suggest">
            <AdaptiveToolRail suggestions={suggestions} expanded={showRailLabels} skipAria={RAIL_CORE_ARIA} />
          </div>
        )}
        <button
          className={toolMode === "move" ? "active" : ""}
          onClick={() => setToolMode("move")}
          title="Move with axis controls (M)"
          aria-label="Move tool"
        ><MoveToolIcon /></button>
        <button
          className={toolMode === "rotate" ? "active" : ""}
          onClick={() => setToolMode("rotate")}
          title="Rotate (R)"
          aria-label="Rotate tool"
        ><RotateToolIcon /></button>
        <div className="tool-rail-item-container mirror-tool" ref={mirrorMenuRef}>
          <button
            className={mirrorMenuOpen ? "active" : ""}
            onClick={() => setMirrorMenuOpen((open) => !open)}
            title={selectedIds.length ? "Mirror selected objects" : "Mirror (select an object first)"}
            aria-label="Mirror tool"
            disabled={!selectedIds.length}
          ><MirrorToolIcon /></button>
          {mirrorMenuOpen && mirrorFlyoutPos && selectedIds.length > 0 && createPortal(
            <div
              ref={mirrorFlyoutRef}
              className="tool-rail-flyout mirror-flyout"
              role="menu"
              aria-label="Mirror axis"
              style={{ position: "fixed", top: mirrorFlyoutPos.top, left: mirrorFlyoutPos.left, transform: "translateY(-50%)" }}
            >
              <span className="flyout-label">Mirror across</span>
              {(["X", "Y", "Z"] as const).map((axis, index) => (
                <button
                  key={axis}
                  onClick={() => mirrorSelection([index === 0, index === 1, index === 2])}
                  title={"Mirror across " + axis + " axis"}
                >{axis}</button>
              ))}
              <button onClick={() => mirrorSelection([true, true, true])} title="Mirror across all axes">All</button>
            </div>,
            document.body,
          )}
        </div>
        <div className="tool-rail-item-container align-tool" ref={alignMenuRef}>
          <button
            className={toolMode === "align" ? "active" : ""}
            onPointerDown={(e) => { if (e.button === 0 && selectedIds.length >= 2) startAlignPressTimer(); }}
            onPointerUp={cancelAlignPressTimer}
            onPointerLeave={cancelAlignPressTimer}
            onContextMenu={(e) => {
              if (selectedIds.length >= 2) {
                e.preventDefault();
                setAlignMenuOpen((v) => !v);
              }
            }}
            onClick={() => {
              if (alignLongPressFiredRef.current) {
                alignLongPressFiredRef.current = false;
                return;
              }
              setToolMode("align");
            }}
            title={
              selectedIds.length < 2
                ? "Align (A) — select at least 2 objects"
                : alignSubMode === "box"
                  ? "Box Align (A) — hold for align options"
                  : "Node Align (A) — hold for align options"
            }
            aria-label="Align tool"
            disabled={selectedIds.length < 2}
          >
            {alignSubMode === "points" ? <AlignNodeIcon /> : <AlignToolIcon />}
          </button>
          <CornerFlyoutMark className="corner-flyout-mark align-corner-mark" />
          {alignMenuOpen && alignFlyoutPos && createPortal(
            <div
              ref={alignFlyoutRef}
              className="tool-rail-flyout align-submode-flyout"
              role="menu"
              aria-label="Align mode"
              style={{ position: "fixed", top: alignFlyoutPos.top, left: alignFlyoutPos.left, transform: "translateY(-50%)" }}
            >
              <button
                className={alignSubMode === "box" ? "active" : ""}
                onClick={() => {
                  setAlignSubMode("box");
                  setToolMode("align");
                  setAlignMenuOpen(false);
                }}
                title="Box Align — align edges, centres, or faces with anchor"
              >
                <span className="flyout-icon"><AlignToolIcon /></span>
                <span className="flyout-label">Box Align</span>
              </button>
              <button
                className={alignSubMode === "points" ? "active" : ""}
                onClick={() => {
                  setAlignSubMode("points");
                  setToolMode("align");
                  setAlignMenuOpen(false);
                }}
                title="Node Align — drag node to node"
              >
                <span className="flyout-icon"><AlignNodeIcon /></span>
                <span className="flyout-label">Node Align</span>
              </button>
            </div>,
            document.body,
          )}
        </div>
        <div className="tool-rail-item-container drop-tool" ref={dropMenuRef}>
          <button
            onPointerDown={(e) => { if (e.button === 0) startDropPressTimer(); }}
            onPointerUp={cancelDropPressTimer}
            onPointerLeave={cancelDropPressTimer}
            onClick={() => {
              // The timer already opened the menu on this same press — a
              // held-then-released click shouldn't also drop the selection.
              if (dropLongPressFiredRef.current) {
                dropLongPressFiredRef.current = false;
                return;
              }
              dropSelected();
            }}
            title={"Drop " + dropDirection.label.toLowerCase() + " (D) — hold for directions"}
            aria-label={"Drop " + dropDirection.label.toLowerCase()}
            disabled={!selectedIds.length}
          >
            <DropIcon direction={dropDirection.label.toLowerCase() as DropDirection} />
          </button>
          <CornerFlyoutMark className="corner-flyout-mark drop-corner-mark" />
          {dropMenuOpen && dropFlyoutPos && createPortal(
            <div
              ref={dropFlyoutRef}
              className="tool-rail-flyout drop-direction-flyout"
              role="menu"
              aria-label="Drop direction"
              style={{ position: "fixed", top: dropFlyoutPos.top, left: dropFlyoutPos.left, transform: "translateY(-50%)" }}
            >
              {([
                ["left", "Left", [-1, 0, 0]],
                ["right", "Right", [1, 0, 0]],
                ["back", "Back", [0, -1, 0]],
                ["front", "Front", [0, 1, 0]],
                ["down", "Down", [0, 0, -1]],
                ["up", "Up", [0, 0, 1]],
              ] as [Parameters<typeof DirectionArrowIcon>[0]["direction"], string, Vec3][]).map(([arrowDir, label, direction]) => (
                <button
                  key={label}
                  className={dropDirection.label === label ? "active" : ""}
                  onClick={() => selectDropDirection(label, direction)}
                  title={"Use " + label.toLowerCase() + " for D"}
                >
                  <span className="drop-direction-arrow"><DirectionArrowIcon direction={arrowDir} /></span>
                  <span className="flyout-label">{label}</span>
                </button>
              ))}
            </div>,
            document.body,
          )}
        </div>
        <button
          data-core
          data-label="Measure"
          className={toolMode === "measure" ? "active" : ""}
          aria-pressed={toolMode === "measure"}
          onClick={() => setToolMode((mode) => mode === "measure" ? "select" : "measure")}
          title="Measuring tape"
          aria-label="Measuring tape tool"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
            <rect x="3" y="6" width="18" height="12" rx="2" />
            <path d="M7 6v6m5-6v4m5-4v6M7 18v-3m5 3v-3m5 3v-3" />
          </svg>
        </button>

        <span className="tool-rail-sep" role="separator" />

        {/* Category 2: Direct Geometry Editing (Face & Edge) */}
        {([
          ["push", "Push/Pull", "Select a face to push or pull (F)"],
          ["wall", "Hollow", "Hollow a shape out through the selected face"],
          ["resize", "Resize Face", "Resize the selected face"],
          ["offset", "Offset & Extrude", "Offset and extrude the selected face"],
        ] as const).map(([operation, label, title]) => (
          <button
            key={operation}
            className={toolMode === "face" && faceOp === operation ? "active" : ""}
            onClick={() => { setFaceOp(operation); setToolMode("face"); }}
            title={title}
            aria-label={label}
          >
            <FaceModifierIcon kind={operation} />
          </button>
        ))}
        {/* Round and Bevel are one tool; which finish is chosen in its panel.
            The button shows, and reopens with, the one used last. */}
        <button
          className={toolMode === "face" && (faceOp === "fillet" || faceOp === "chamfer") ? "active" : ""}
          onClick={() => { setFaceOp(borderKind); setToolMode("face"); }}
          title="Round or bevel the selected face border"
          aria-label="Round / Bevel Face Border"
        >
          <FaceModifierIcon kind={borderKind} />
        </button>
        <button
          className={toolMode === "edge" ? "active" : ""}
          onClick={() => { setToolMode("edge"); setEdgeSelection(null); }}
          title="Select an edge to fillet or chamfer (E)"
          aria-label="Edge finishing tool"
        ><EdgeToolIcon /></button>

        <span className="tool-rail-sep" role="separator" />

        {/* Category 3: Creation & Booleans */}
        <button
          onClick={() => void openTextTool()}
          title="Add 3D text using an installed system font"
          aria-label="Add text tool"
        ><TextToolIcon /></button>
        <button
          className={toolMode === "place" && pendingPrimitive === "sketch" ? "active" : ""}
          onClick={() => {
            setPendingPrimitive("sketch");
            setToolMode("place");
            select(null);
          }}
          title="Sketch: pick a plane, draw Bézier shapes, extrude them"
          aria-label="Sketch tool"
        ><SketchToolIcon /></button>
        <button
          className={toolMode === "build" ? "active" : ""}
          onClick={() => setToolMode("build")}
          title="Shape Builder: combine overlapping shapes region by region (B)"
          aria-label="Shape Builder tool"
          disabled={selectedIds.length < 2}
        >
          <ShapeBuilderIcon />
        </button>
        <button
          className={toolMode === "join" ? "active" : ""}
          onClick={() => setToolMode((m) => m === "join" ? "select" : "join")}
          title={
            selectedIds.length !== 2
              ? "Joinery (J) — select 2 touching parts"
              : !connectorSeam
              ? "Joinery (J) — parts must touch at a flat face"
              : "Joinery: create interlocking joints between parts (J)"
          }
          aria-label="Joinery tool"
          disabled={selectedIds.length !== 2 || !connectorSeam}
        >
          <JoineryToolIcon />
        </button>
        <button
          className={spacingOpen && selectedIds.length === 2 ? "active" : ""}
          onClick={() => setSpacingOpen((v) => !v)}
          title={
            selectedIds.length !== 2
              ? "Exact Spacing & Align — select 2 objects"
              : "Exact Spacing & Align: set gaps, snap flush, or align faces"
          }
          aria-label="Exact Spacing and Alignment tool"
          disabled={selectedIds.length !== 2}
        >
          <SpacingToolIcon />
        </button>
        <button
          className={toolMode === "cut" ? "active" : ""}
          onClick={() => setToolMode((m) => (m === "cut" ? "select" : "cut"))}
          title={
            selectedIds.length !== 1
              ? "Cut / Split (C) — select 1 model to slice"
              : "Cut / Split: slice model with interactive plane for 3D printing (C)"
          }
          aria-label="Cut / Split tool"
          disabled={selectedIds.length !== 1}
        >
          <CutToolIcon />
        </button>

        <span className="tool-rail-sep" role="separator" />

        {/* Category 4: View & Navigation */}
        <div className="tool-rail-item-container" data-core ref={wireframeMenuRef}>
          <button
            data-label="View mode"
            className={wireframe !== "off" || wireframeMenuOpen ? "active" : ""}
            onClick={() => setWireframeMenuOpen((v) => !v)}
            title={
              wireframe === "outlined"
                ? "View: Outlined Solid (W) — click to toggle menu"
                : wireframe === "edges"
                ? "View: Clean Edges (W) — click to toggle menu"
                : wireframe === "mesh"
                ? "View: Full Mesh (W) — click to toggle menu"
                : wireframe === "xray"
                ? "View: X-Ray (W) — click to toggle menu"
                : wireframe === "transparent"
                ? "View: Transparent (W) — click to toggle menu"
                : "View Modes (W) — click to toggle menu"
            }
            aria-label={`View mode options, currently ${wireframe}`}
            aria-expanded={wireframeMenuOpen}
          >
            <WireframeIcon mode={wireframe} />
          </button>
          <CornerFlyoutMark className="corner-flyout-mark wireframe-corner-mark" />
          {wireframeMenuOpen && wireframeFlyoutPos && createPortal(
            <div
              ref={wireframeFlyoutRef}
              className="tool-rail-flyout"
              role="menu"
              aria-label="View modes"
              style={{ position: "fixed", top: wireframeFlyoutPos.top, left: wireframeFlyoutPos.left, transform: "translateY(-50%)" }}
            >
              <button
                className={wireframe === "off" ? "active" : ""}
                onClick={() => setWireframe("off")}
                title="Solid Shaded View"
              >
                <span className="flyout-icon"><SolidCubeIcon /></span>
                <span className="flyout-label">Solid</span>
              </button>
              <button
                className={wireframe === "outlined" ? "active" : ""}
                onClick={() => setWireframe("outlined")}
                title="Transparent-view lines with completely invisible faces"
              >
                <span className="flyout-icon"><WireframeIcon mode="outlined" /></span>
                <span className="flyout-label">Outlined</span>
              </button>
              <button
                className={wireframe === "edges" ? "active" : ""}
                onClick={() => setWireframe("edges")}
                title="Clean CAD Edges (No diagonal mesh lines)"
              >
                <span className="flyout-icon"><WireframeIcon mode="edges" /></span>
                <span className="flyout-label">Clean Edges</span>
              </button>
              <button
                className={wireframe === "mesh" ? "active" : ""}
                onClick={() => setWireframe("mesh")}
                title="Full Mesh (Original wireframe with all triangles)"
              >
                <span className="flyout-icon"><WireframeIcon mode="mesh" /></span>
                <span className="flyout-label">Full Mesh</span>
              </button>
              <button
                className={wireframe === "xray" ? "active" : ""}
                onClick={() => setWireframe("xray")}
                title="X-Ray See-Through Wireframe"
              >
                <span className="flyout-icon"><WireframeIcon mode="xray" /></span>
                <span className="flyout-label">X-Ray</span>
              </button>
              <button
                className={wireframe === "transparent" ? "active" : ""}
                onClick={() => setWireframe("transparent")}
                title="All Objects Transparent / Ghosted"
              >
                <span className="flyout-icon"><WireframeIcon mode="transparent" /></span>
                <span className="flyout-label">Transparent</span>
              </button>
            </div>,
            document.body,
          )}
        </div>
        <button
          data-core
          data-label="See-through"
          className={selectionTransparent ? "active" : ""}
          onClick={toggleTransparency}
          title="Make the selection see-through (T)"
          aria-label="Toggle transparency"
          aria-pressed={selectionTransparent}
          disabled={!selectedIds.length}
        >
          <TransparencyIcon />
        </button>
        <button
          data-core
          data-label={selectedIds.length ? "Zoom to selection" : "Zoom to fit"}
          onClick={zoomToSelected}
          title={selectedIds.length ? "Zoom to selected object (Z)" : "Fit all objects in view (Z)"}
          aria-label="Zoom to selected"
        >
          <ZoomToFitIcon />
        </button>
        <button
          className={explodeOpen ? "active" : ""}
          onClick={toggleExplode}
          title={explodeOpen ? `Exploded View: ${Math.round(explodeAmount * 100)}% (click to close)` : "3D Exploded Assembly View"}
          aria-label="Exploded View"
          aria-pressed={explodeOpen}
        >
          <ExplodeIcon />
        </button>
        <span className="tool-rail-spacer" data-core aria-hidden="true" />
        <button
          data-core
          data-label="All tools"
          className={`tool-rail-all${allTools ? " active" : ""}`}
          onClick={() => setAllTools((v) => !v)}
          title={allTools ? "Show only the main tools" : "Show all tools"}
          aria-label={allTools ? "Show fewer tools" : "Show all tools"}
          aria-pressed={allTools}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></svg>
        </button>
      </div>

      {(objectsPanelOpen || historyPanelOpen) && (
        <aside
          className={`panel object-panel${objectsPanelOpen && historyPanelOpen ? " with-history" : ""}`}
        >
          <div
            className={`objects-resizer${resizingObjects ? " dragging" : ""}`}
            onPointerDown={startObjectsResize}
            onDoubleClick={() => {
              setObjectsWidth(null);
              try { localStorage.removeItem("shapeforge.objectsWidth"); } catch { /* ignore */ }
            }}
            title="Drag to resize · double-click to reset"
            role="separator"
            aria-orientation="vertical"
          />
          {objectsPanelOpen && (
            <div className="object-panel-list">
              <div className="panel-heading">
                <div>
                  <h1>Objects</h1>
                  <p>{nodes.length} in design</p>
                </div>
                <button
                  className="icon-button"
                  onClick={() => {
                    startNewDesign();
                  }}
                  disabled={!nodes.length}
                  title="New design"
                >
                  ＋
                </button>
              </div>
              {nodes.length === 0 && <div className="empty-state">Add a shape from the library to begin.</div>}
              <Tree
                nodes={nodes}
                selectedIds={selectedIds}
                invalid={invalid}
                onSelect={onSelect}
                onToggleCollapsed={toggleCollapsed}
                onToggleHidden={toggleHidden}
                onToggleLocked={toggleLocked}
                onRename={rename}
              />
              <div className="panel-footer">
                <span>{saveLabel}</span>
                <span>{selectedIds.length} selected</span>
              </div>
            </div>
          )}
          {historyPanelOpen && <HistoryPanel />}
        </aside>
      )}

      <main className="workspace">
        {contextMenuAt && <ToolContextMenu at={contextMenuAt} suggestions={suggestions} onClose={() => setContextMenuAt(null)} />}
        <Viewport
          key={currentProjectId}
          parts={parts}
          nodes={nodes}
          selectedIds={selectedIds}
          cameraMode={cameraMode}
          toolMode={toolMode}
          alignSubMode={alignSubMode}
          facePushPullEnabled={faceOp === "push"}
          placementKind={pendingPrimitive}
          sketchPlane={sketchPlane}
          resizeConstrained={resizeConstrained}
          alignFixedId={effectiveAlignFixedId}
          onSelectAnchor={handleSelectAnchor}
          wireframe={wireframe}
          explodeAmount={explodeAmount}
          snapEnabled={snapEnabled}
          gridSnapEnabled={gridSnapEnabled}
          showSelectedCollisionContacts={showSelectedCollisionContacts}
          plateVisible={plateVisible}
          plateInfinite={plateInfinite}
          viewCubeVisible={viewCubeVisible}
          onHideViewCube={() => setViewCubeVisible(false)}
          onToggleCameraMode={() => setCameraMode((m) => (m === "perspective" ? "orthographic" : "perspective"))}
          plateSize={plateSize}
          displayUnit={displayUnit}
          decimalPlaces={decimalPlaces}
          onSceneReady={(scene) => {
            sceneRef.current = scene;
            if (scene && tapePanelRef.current) scene.setTapePanelHost(tapePanelRef.current);
            if (scene) {
              // Dragging the pivot gizmo edits the hinge live, as ONE undo step.
              scene.onHingePivotChange = (id, point, phase) => {
                if (phase === "start") { beginHistoryBatch(); return; }
                if (phase === "end") { endHistoryBatch(); return; }
                const state = useDoc.getState();
                const node = findNode(state.nodes, id);
                if (node?.hinge) state.setHinge(id, { ...node.hinge, point });
              };
              scene.setHingeGizmo(hingeGizmoRef.current);
            }
          }}
          onCellsChanged={setBuildCells}
          onSelect={onSelect}
          onSelectMany={onSelectMany}
          onTransform={onTransform}
          onAlign={setPositions}
          onDuplicate={onDuplicate}
          onPushPull={pushPullFace}
          onPreviewPushPull={onPreviewPushPull}
          onPushPullDistanceChange={setFaceValue}
          onSelectEdges={(id, points) => setEdgeSelection(id && points.length ? { id, points } : null)}
          onSelectFace={(id, point, normal, size, edges) => {
            const next = id && point && normal ? { id, point, normal, size, edges } : null;
            if (next) lastFace.current = next;
            setFaceSelection(next);
            if (toolModeRef.current === "cut" && id && point && normal) {
              // The face comes in the part's own frame; the plane needs world.
              const world = sceneRef.current?.faceToWorld(id, point, normal);              if (world) {
                setCutCustomPoint(world.point);
                setCutCustomNormal(world.normal);
                setCutCustomId(id);
                setCutCustomSize(size);
                // Lined up with the face and halfway through the part.
                setCutPlanePercent(50);
                setCutPlaneAngle(0);
                setCutPlaneAxis("custom");
              }
            }
          }}
          onPlaceSurface={placePrimitive}
          onPlaceSurfaceSized={placePrimitive}
          onDragChange={onDragChange}
        />
        {explodeOpen && (
          <div className="explode-floating-control" role="region" aria-label="Exploded Assembly View">
            <div className="explode-label">
              <ExplodeIcon className="tool-icon" />
              <span>Explode: <strong>{Math.round(explodeAmount * 100)}%</strong></span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={explodeAmount}
              onChange={(e) => setExplodeAmount(Number(e.target.value))}
              className="explode-slider"
              aria-label="Explode amount percentage"
            />
            <button
              className="explode-reset-btn"
              onClick={() => setExplodeAmount(0)}
              title="Collapse all parts back to assembly positions"
            >
              Collapse (0%)
            </button>
            <button
              className="explode-close-btn"
              onClick={closeExplode}
              title="Close exploded view"
              aria-label="Close exploded view"
            >
              ×
            </button>
          </div>
        )}
        {toolMode === "place" && pendingPrimitive && (
          <div className="edge-bar placement-bar">
            <strong>{pendingPrimitive === "sketch" ? "New sketch" : `Place ${PRIMITIVES[pendingPrimitive].label}`}</strong>
            <span>
              {pendingPrimitive === "sketch"
                ? "Pick a plane, then click to draw on it"
                : pendingPrimitive === "sphere"
                  ? "Click to place at default size, or drag to set size · hold Space to move it"
                  : pendingPrimitive === "box" || pendingPrimitive === "wedge" || pendingPrimitive === "triangle"
                    || pendingPrimitive === "cylinder" || pendingPrimitive === "cone" || pendingPrimitive === "pyramid"
                    ? "Click to place at default size, or drag to set size then height · hold Space to move it"
                    : "Choose a face or the workplane"}
            </span>
            {pendingPrimitive === "sketch" && (
              <div className="plane-switch" role="radiogroup" aria-label="Sketch plane">
                {([
                  ["auto", "Auto", "The face under the pointer, otherwise the build plate"],
                  ["top", "Top", "Draw flat on the build plate"],
                  ["front", "Front", "Draw upright, facing you along the Y axis"],
                  ["right", "Right", "Draw upright, facing you along the X axis"],
                ] as const).map(([value, label, hint]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={sketchPlane === value}
                    className={sketchPlane === value ? "active" : ""}
                    title={hint}
                    onClick={() => setSketchPlane(value)}
                  >
                    <PlaneGlyph plane={value} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            )}
            <button onClick={() => { setPendingPrimitive(null); setToolMode("select"); }}>Cancel</button>
          </div>
        )}
        {workingLabel && (
          <div className="canvas-working" role="status">
            <span className="canvas-working-dot" aria-hidden="true" />
            {workingLabel}
          </div>
        )}
        <div className="canvas-help">
          {toolMode === "measure"
            ? "Measuring tape · Click to measure · Right-drag orbit · Middle-drag pan · V Select"
            : toolMode === "build"
            ? buildBusy
              ? "Working out the regions…"
              : "Alt-click a shape to subtract it · Click to add it back · Use the region list on the right for one region at a time"
            : toolMode === "align"
            ? alignSubMode === "points"
              ? "Drag a coloured node onto a node on the other object · yellow marks the current target · release to align · Esc Select"
              : "Click a dot to align min, centre, or max · Click an object to set as anchor · Esc Select"
            : toolMode === "face"
            ? faceOp === "wall"
              ? "Select the face to leave open, set a thickness, then Hollow · Esc Select · Right-drag orbit"
              : faceOp === "resize"
              ? "Select a flat face, then use a positive value to grow its outline or a negative value to inset it · Esc Select · Right-drag orbit"
              : faceOp === "offset"
                ? "Select a flat face, set its inset and extrusion height, then Apply · Esc Select · Right-drag orbit"
              : faceOp === "fillet"
                ? "Select a face, set the border radius, then Apply · Esc Select · Right-drag orbit"
              : faceOp === "chamfer"
                ? "Select a face, set the border bevel size, then Apply · Esc Select · Right-drag orbit"
                : "Click a flat face, then drag its arrow or type a distance to push/pull · Esc Select · Right-drag orbit"
            : toolMode === "edge"
            ? "Click edges to add or remove them · adjust Size for a live preview · Enter or Apply to finish · Esc cancels · Right-drag orbit"
            : "V Select · F Face · M Move · R Rotate · A Align · Z Zoom · H Hole · T Transparent · W Wireframe · D Drop · S Snapping · Home Reset view · Drag an object to move it · Alt-drag duplicate · Shift-drag straight · Right-drag orbit"}
        </div>
        {/* One centred stack. The progress card and the slow-file warning
            were each pinned to top: 14px of their own, so whichever drew
            second simply covered the other — reported as "the opening dialog
            covers the other dialog". */}
        <div className="canvas-banners">
          {progressLabel && (
            <div
              className="operation-progress"
              role="progressbar"
              aria-label={progressLabel}
              aria-valuetext={`${progressElapsed} seconds elapsed`}
            >
              <div className="operation-progress-heading">
                <strong>{progressLabel}</strong>
                <span>{progressElapsed}s elapsed</span>
              </div>
              <div className="operation-progress-track" aria-hidden="true">
                <span />
              </div>
              <small>
                {(() => {
                  const exportWatchdogMs = exportFormat === "3mf" ? EXPORT_MESHES_WATCHDOG_MS : EXPORT_WATCHDOG_MS;
                  return exporting && progressElapsed >= Math.round(exportWatchdogMs / 1000)
                    ? "Switching to the complete visible-mesh fallback…"
                    : progressElapsed >= 8
                    ? exporting
                      ? `High-detail export gets ${Math.round(exportWatchdogMs / 1000)}s before the complete fallback.`
                      : `Complex models can take up to ${Math.round(SCENE_TOTAL_MS / 60_000)} min.`
                    : "Preparing geometry…";
                })()}
              </small>
            </div>
          )}
          {(error || editNotice) && (
            <div className="canvas-error" role="alert">
              {error ?? editNotice}
              {missingFileList.length > 0 && (
                <div className="canvas-error-actions">
                  <button className="canvas-error-btn" onClick={() => setLocateOpen(true)}>Locate files…</button>
                </div>
              )}
            </div>
          )}
          {/* Only while a FILE is opening. During an ordinary edit this read
              as a warning about a file the user was not opening. */}
          {!error && progressLabel && !exporting && busySince && busyNow - busySince > 8000 && (
            <div className="canvas-notice">
              Large or complex files can take a few minutes — objects appear as they finish.
              ShapeForge will stop after {Math.round(SCENE_TOTAL_MS / 60_000)} min and keep whatever is built.
            </div>
          )}
        </div>
      </main>

      <aside className="panel tools-panel">
        <div className="tape-panel-host" ref={tapePanelRef} hidden={toolMode !== "measure"} />
        {!(toolMode === "place" && surfaceSource) && toolMode !== "join" && <div className="tools-panel-tabs" role="tablist" style={{ order: -1 }}>
          <button
            type="button"
            role="tab"
            aria-selected={rightPanelTab === "shapes"}
            className={`tools-panel-tab ${rightPanelTab === "shapes" ? "active" : ""}`}
            onClick={() => { setToolMode("select"); setRightPanelTab("shapes"); }}
          >
            <span>Shapes</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightPanelTab === "properties"}
            className={`tools-panel-tab ${rightPanelTab === "properties" ? "active" : ""}`}
            onClick={() => { setToolMode("select"); setRightPanelTab("properties"); }}
          >
            <span>{selectedIds.length === 2 && spacingOpen ? "Exact Spacing" : "Properties"}</span>
            {selectedIds.length > 0 && (
              <span className="tools-panel-tab-badge">{selectedIds.length}</span>
            )}
          </button>
        </div>}

        {toolMode === "place" && surfaceSource && (
          <section className="surface-placement-panel" aria-label="Place on object">
            <div className="surface-placement-header">
              <div>
                <h1>Place on object</h1>
                <p>Attach one object to another surface</p>
              </div>
              <button
                type="button"
                className="surface-placement-close"
                aria-label="Cancel placement"
                title="Cancel"
                onClick={() => {
                  sceneRef.current?.setSurfaceObjectPlacement(null);
                  setSurfaceSource(null);
                  setSurfaceTarget(null);
                  setSurfaceFacePicked(false);
                  setToolMode("select");
                }}
              >×</button>
            </div>

            <ol className="surface-placement-steps" aria-label="Placement steps">
              <li className={surfaceFacePicked ? "complete" : "active"}>
                <span className="surface-step-number" aria-hidden="true">{surfaceFacePicked ? "✓" : "1"}</span>
                <span>
                  <strong>Source face</strong>
                  <small style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <NodeSwatch node={findNode(nodes, surfaceSource)} size={10} />
                    {findNode(nodes, surfaceSource)?.name ?? "Selected object"}
                  </small>
                </span>
              </li>
              <li className={surfaceTarget ? "complete" : surfaceFacePicked ? "active" : ""}>
                <span className="surface-step-number" aria-hidden="true">{surfaceTarget ? "✓" : "2"}</span>
                <span>
                  <strong>Target face</strong>
                  <small style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    {surfaceTarget && <NodeSwatch node={findNode(nodes, surfaceTarget)} size={10} />}
                    {surfaceTarget ? (findNode(nodes, surfaceTarget)?.name ?? "Target object") : "Choose where it should attach"}
                  </small>
                </span>
              </li>
            </ol>

            <div className="surface-placement-prompt" role="status">
              <span className="surface-placement-cursor" aria-hidden="true">
                {surfaceTarget ? "✓" : surfaceFacePicked ? "2" : "1"}
              </span>
              <div>
                <strong>{surfaceTarget ? "Placement pinned" : surfaceFacePicked ? "Select the target face" : "Select the source face"}</strong>
                <p>{surfaceTarget
                  ? "Click any object to release the preview and move it again; click once more to pin."
                  : surfaceFacePicked
                    ? "Move over another object, then click the face where this object should sit."
                    : "Click the face on the selected object that should touch the target. Right-drag to orbit."}</p>
              </div>
            </div>

            <fieldset className="surface-placement-controls" disabled={!surfaceFacePicked}>
              <legend>Orientation</legend>
              <div className="surface-preset-buttons" role="group" aria-label="Orientation presets">
                <button type="button" onClick={() => { setSurfaceTiltX(0); setSurfaceTiltY(0); }}>Upright</button>
                <button type="button" onClick={() => { setSurfaceTiltX(0); setSurfaceTiltY(90); }}>Sideways</button>
                <button type="button" onClick={() => { setSurfaceTiltX(180); setSurfaceTiltY(0); }}>Flip</button>
              </div>
              <div className="surface-placement-fields">
                <label>Tilt X (°)<input type="number" value={surfaceTiltX} onChange={e => setSurfaceTiltX(Number(e.target.value) || 0)} /></label>
                <label>Tilt Y (°)<input type="number" value={surfaceTiltY} onChange={e => setSurfaceTiltY(Number(e.target.value) || 0)} /></label>
                <label>Spin (°)<input type="number" value={surfaceAngle} onChange={e => setSurfaceAngle(Number(e.target.value) || 0)} /></label>
                <label>Depth (mm)<input type="number" step="0.1" value={surfaceDepth} onChange={e => setSurfaceDepth(Number(e.target.value) || 0)} /></label>
              </div>
              <p className="surface-depth-help">Positive depth sinks the source into the target. Negative depth leaves a gap.</p>
            </fieldset>

            <div className="surface-placement-actions">
              <button className="primary" disabled={!surfaceTarget} onClick={() => sceneRef.current?.applySurfaceObjectPlacement()}>Apply placement</button>
              <button onClick={() => {
                sceneRef.current?.setSurfaceObjectPlacement(null);
                setSurfaceSource(null);
                setSurfaceTarget(null);
                setSurfaceFacePicked(false);
                setToolMode("select");
              }}>Cancel</button>
            </div>
          </section>
        )}

        {toolMode === "align" && (
          <div className="face-settings-panel align-settings-panel">
            <strong>Align</strong>
            <p>
              {alignSubMode === "points"
                ? "Drag a coloured node to a target node to snap."
                : "Line objects up on any axis. Click a dot on an object in the viewport, or use the buttons below."}
            </p>

            <div className="binary-choice" role="group" aria-label="Align mode">
              <button
                type="button"
                className={alignSubMode === "box" ? "on" : ""}
                aria-pressed={alignSubMode === "box"}
                onClick={() => setAlignSubMode("box")}
                title="Box Align — align edges, centres, or faces with anchor"
              >
                Box
              </button>
              <button
                type="button"
                className={alignSubMode === "points" ? "on" : ""}
                aria-pressed={alignSubMode === "points"}
                onClick={() => setAlignSubMode("points")}
                title="Node Align — drag node to node"
              >
                Node
              </button>
            </div>

            {alignSubMode === "box" && (
              <>
                <div className="align-panel-section">
                  <span className="field-label">Objects</span>
                  {selectedIds.length === 2 && currentAnchorNode && currentMovingNode ? (
                    <>
                      <div className="align-panel-object anchor" title="Stationary anchor (does not move)">
                        <span className="align-badge-label">Anchor</span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 5, minWidth: 0, overflow: "hidden" }}>
                          <NodeSwatch node={currentAnchorNode} size={11} />
                          <strong>{currentAnchorNode.name}</strong>
                        </span>
                      </div>
                      <button
                        type="button"
                        className="align-panel-swap"
                        onClick={handleSwapAlign}
                        title="Swap anchor and moving object"
                        aria-label="Swap anchor and moving object"
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="m7 16-4-4 4-4M3 12h14M17 8l4 4-4 4M21 12H7" />
                        </svg>
                        Swap anchor and moving
                      </button>
                      <div className="align-panel-object moving" title="Moving object (aligns to anchor)">
                        <span className="align-badge-label">Moving</span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 5, minWidth: 0, overflow: "hidden" }}>
                          <NodeSwatch node={currentMovingNode} size={11} />
                          <strong>{currentMovingNode.name}</strong>
                        </span>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="align-panel-object anchor">
                        <span className="align-badge-label">Anchor</span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 5, minWidth: 0, overflow: "hidden" }}>
                          {effectiveAlignFixedId && <NodeSwatch node={findNode(nodes, effectiveAlignFixedId)} size={11} />}
                          <strong>{currentAnchorName}</strong>
                        </span>
                      </div>
                      {selectedIds.length === 2 && (
                        <button
                          type="button"
                          className="align-panel-swap"
                          onClick={handleSwapAlign}
                          title="Designate an anchor object"
                        >
                          Set anchor
                        </button>
                      )}
                      {selectedIds.length > 2 && (
                        <small>{selectedIds.length - (effectiveAlignFixedId ? 1 : 0)} moving</small>
                      )}
                    </>
                  )}
                </div>

                <div className="align-panel-section">
                  <span className="field-label">Align to the anchor</span>
                  {([["x", 0], ["y", 1], ["z", 2]] as const).map(([name, axis]) => (
                    <div className="align-panel-axis" key={name}>
                      <span className={`align-axis-badge ${name}`}>{name.toUpperCase()}</span>
                      {([["min", "Min", "Minimum"], ["center", "Mid", "Centre"], ["max", "Max", "Maximum"]] as const).map(([anchor, label, word]) => (
                        <button
                          key={anchor}
                          type="button"
                          className="align-panel-btn"
                          // Hovering or focusing a button ghosts where the objects would land.
                          onMouseEnter={() => sceneRef.current?.previewAlignSelection(axis, anchor)}
                          onMouseLeave={() => sceneRef.current?.previewAlignSelection(axis, null)}
                          onFocus={() => sceneRef.current?.previewAlignSelection(axis, anchor)}
                          onBlur={() => sceneRef.current?.previewAlignSelection(axis, null)}
                          onClick={() => {
                            sceneRef.current?.alignSelection(axis, anchor);
                            sceneRef.current?.previewAlignSelection(axis, null);
                          }}
                          title={`Align ${name.toUpperCase()} ${word}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </>
            )}

            <button type="button" onClick={() => setToolMode("select")} title="Finish aligning (Esc)">
              Done
            </button>
          </div>
        )}

        {toolMode === "build" && (
          <div className="face-settings-panel build-settings-panel">
            <strong>Shape Builder</strong>
            {buildBusy ? (
              <p>Working out the regions…</p>
            ) : !buildCells.length ? (
              <p>Select two or more overlapping shapes, then open Shape Builder.</p>
            ) : (
              <>
                <p>Click a region to put it in the shape, Alt-click to take it out — or use the list.</p>

                <div className="build-panel-section">
                  <div className="build-panel-heading">
                    <span className="field-label">Regions</span>
                    <span className="build-count"><strong>{keptCount}</strong> of {buildCells.length} kept</span>
                  </div>
                  {/* One row per region. A region enclosed inside another — the
                      half of a sphere buried in the box around it — has no
                      visible surface to click in the viewport, so this list is
                      the only way to reach it. Hovering lifts it into view. */}
                  <div className="build-region-list">
                    {buildCells.map((cell, index) => (
                      <button
                        key={cell.mask}
                        type="button"
                        className={`build-region ${cell.kept ? "on" : ""}`}
                        aria-pressed={cell.kept}
                        onClick={() => sceneRef.current?.setCellKept(cell.mask, !cell.kept)}
                        onMouseEnter={() => sceneRef.current?.previewCell(cell.mask)}
                        onMouseLeave={() => sceneRef.current?.previewCell(null)}
                        title={cell.kept ? "In the shape — click to take it out" : "Taken out — click to put it back"}
                      >
                        <span className="build-swatch" style={{ background: cellColour(index, cellDisplay.colours) }} aria-hidden="true" />
                        <span className="build-region-name">{cellLabel(cell.mask)}</span>
                        <span className="build-region-state">{cell.kept ? "In" : "Out"}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="build-panel-section">
                  <span className="field-label">View</span>
                  <div className="binary-choice" role="group" aria-label="Region display">
                    {(["transparent", "solid"] as const).map((style) => (
                      <button key={style} type="button" className={cellDisplay.style === style ? "on" : ""}
                        aria-pressed={cellDisplay.style === style} onClick={() => updateCellDisplay({ style })}>
                        {style === "transparent" ? "Transparent" : "Solid"}
                      </button>
                    ))}
                  </div>
                  <span className="field-label">Lines</span>
                  <div className="binary-choice three" role="group" aria-label="Region lines">
                    {(["outline", "all", "none"] as const).map((lines) => (
                      <button key={lines} type="button" className={cellDisplay.lines === lines ? "on" : ""}
                        aria-pressed={cellDisplay.lines === lines} onClick={() => updateCellDisplay({ lines })}
                        title={lines === "outline" ? "Only real edges, like corners and rims"
                          : lines === "all" ? "Every mesh line, including the facets of curved faces" : "No lines"}>
                        {lines === "outline" ? "Outline" : lines === "all" ? "All lines" : "None"}
                      </button>
                    ))}
                  </div>
                  <label className="build-toggle">
                    <input type="checkbox" checked={cellDisplay.colours} onChange={(e) => updateCellDisplay({ colours: e.target.checked })} />
                    Colour each region
                  </label>
                  <label className="build-toggle">
                    <input type="checkbox" checked={cellDisplay.showRemoved} onChange={(e) => updateCellDisplay({ showRemoved: e.target.checked })} />
                    Show removed regions
                  </label>
                </div>

                <div className="build-panel-section">
                  <label className="field-label" htmlFor="build-clearance">Clearance (mm)</label>
                  <ClearancePresets value={buildClearance} onPick={setBuildClearance} />
                  <span className="clearance-custom">
                    <span className="field-label clearance-custom-label">Custom</span>
                    <input
                      id="build-clearance"
                      className="num"
                      type="number"
                      min={0}
                      max={5}
                      step={0.05}
                      value={buildClearance}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        setBuildClearance(Number.isFinite(next) ? Math.max(0, Math.min(5, next)) : 0);
                      }}
                    />
                  </span>
                  <p className="hint">
                    Regions you take out grow by this much, so what you keep pulls back from them and a printed part fits. 0 cuts the exact region.
                  </p>
                </div>

                {/* Finishing has to be visible. Enter alone was not: Esc is the
                    key people reach for to get out of a mode, and Esc throws the
                    session away — so the work looked like it had not applied. */}
                <div className="face-settings-actions">
                  <button className="face-settings-cancel" type="button" onClick={() => setToolMode("select")}>Cancel</button>
                  <button type="button" onClick={commitBuild} disabled={!keptCount}>Build shape</button>
                </div>
              </>
            )}
          </div>
        )}
        {toolMode === "face" && (() => {
          const target = faceSelection ?? lastFace.current;
          const assemblyGroup = target ? findAssemblyOwner(nodes, target.id) : null;
          return (
            <div className="face-settings-panel">
            <strong>
              {faceOp === "push" ? "Push/Pull"
                : faceOp === "wall" ? "Hollow"
                : faceOp === "resize" ? "Resize Face"
                : faceOp === "offset" ? "Offset & Extrude"
                : "Round / Bevel Face Border"}
            </strong>

            <span className="face-selection-state">{faceSelection ? "Face selected" : "Select a face"}</span>
            {(faceOp === "fillet" || faceOp === "chamfer") && (
              // Laid out like the joinery panel: choice cards, then a value
              // with its slider, typed field and quick picks.
              <>
                <div className="border-panel-section">
                  <span className="border-panel-heading">Finish</span>
                  <div className="joint-type-grid" role="group" aria-label="Face border finish">
                    {([
                      ["fillet", "Round", "Curved Border"],
                      ["chamfer", "Bevel", "Angled Border"],
                    ] as const).map(([kind, label, desc]) => (
                      <button
                        key={kind}
                        type="button"
                        className={`joint-type-card border-finish-card ${faceOp === kind ? "active" : ""}`}
                        // Keep the face selected: see the Apply button below.
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setFaceOp(kind)}
                        aria-pressed={faceOp === kind}
                      >
                        <FaceModifierIcon kind={kind} />
                        <span className="border-finish-title">{label}</span>
                        <span className="border-finish-desc">{desc}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="border-panel-section">
                  <div className="border-panel-row">
                    <span className="border-panel-heading">{faceOp === "fillet" ? "Radius" : "Bevel Size"}</span>
                    <span className="border-panel-value">
                      {formatLength(Math.abs(faceValue), displayUnit, decimalPlaces)} {displayUnit}
                    </span>
                  </div>
                  <div className="pin-slider-row">
                    <input
                      type="range"
                      min={0.1}
                      max={BORDER_SLIDER_MAX_MM}
                      step={0.1}
                      value={Math.min(BORDER_SLIDER_MAX_MM, Math.max(0.1, Math.abs(faceValue)))}
                      onChange={(e) => setFaceValue(Number(e.target.value))}
                      aria-label={faceOp === "fillet" ? "Radius" : "Bevel size"}
                    />
                    <span className="border-size-field">
                      <SignedMeasurementInput
                        valueMm={Math.abs(faceValue)}
                        unit={displayUnit}
                        decimals={decimalPlaces}
                        min={0.1}
                        step={0.5}
                        onValue={(value) => setFaceValue(Math.max(0.1, Math.abs(value)))}
                        onEnter={() => faceApplyButtonRef.current?.click()}
                      />
                    </span>
                  </div>
                  <div className="pin-quick-chips">
                    {BORDER_QUICK_SIZES_MM.map((mm) => (
                      <button
                        key={mm}
                        type="button"
                        className={`pin-chip ${Math.abs(Math.abs(faceValue) - mm) < 1e-6 ? "active" : ""}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setFaceValue(mm)}
                      >
                        {formatLength(mm, displayUnit, decimalPlaces)} {displayUnit}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
            {faceOp === "offset" && (
              // Inset and Height describe one operation, so they sit on one row
              // like Resize Face's Width and Height, each labelled with its unit.
              <div className="face-resize-dimensions">
                <label>
                  Inset ({displayUnit})
                  <SignedMeasurementInput
                    valueMm={faceValue}
                    unit={displayUnit}
                    decimals={decimalPlaces}
                    min={0.1}
                    step={0.5}
                    onValue={setFaceValue}
                    onEnter={() => faceApplyButtonRef.current?.click()}
                  />
                </label>
                <label>
                  Height ({displayUnit})
                  <SignedMeasurementInput
                    valueMm={faceHeight}
                    unit={displayUnit}
                    decimals={decimalPlaces}
                    step={0.5}
                    onValue={setFaceHeight}
                    onEnter={() => faceApplyButtonRef.current?.click()}
                  />
                </label>
              </div>
            )}
            {faceOp === "push" && <label>
              Distance <span>({displayUnit})</span>
              <SignedMeasurementInput
                valueMm={faceValue}
                unit={displayUnit}
                decimals={decimalPlaces}
                step={0.5}
                onValue={(value) => {
                  setFaceValue(value);
                  previewTypedPush(value);
                }}
                onEnter={() => faceApplyButtonRef.current?.click()}
              />
            </label>}
            {faceOp === "push" && pushPreviewStatus && (
              <p className={`border-preview-status${pushPreviewStatus !== "building" && pushPreviewStatus !== "shown" ? " failed" : ""}`}>
                {pushPreviewStatus === "building"
                  ? <span className="status-pill busy hollow-building-status" title="Recalculating the preview">Building…</span>
                  : pushPreviewStatus === "shown" ? "Preview only — Apply to keep it."
                  : pushPreviewStatus}
              </p>
            )}
            {faceOp === "resize" && <>
              <p>Drag a side to resize one direction, or a corner to resize both. The opposite handle stays fixed.</p>
              {resizeFrame && resizeBounds && <>
                <div className="face-resize-dimensions">
                  {(["Width","Height"] as const).map((label,axis)=><label key={label}>{label} ({displayUnit})
                    <SignedMeasurementInput
                      valueMm={(resizeBounds[axis*2+1]-resizeBounds[axis*2])*resizeFrame.units[axis]}
                      unit={displayUnit} decimals={decimalPlaces} min={0.1} step={0.5}
                      onValue={value=>{
                        const next:FaceBounds=[...resizeBounds];
                        const center=(next[axis*2]+next[axis*2+1])/2;
                        const half=Math.max(0.1,value)/resizeFrame.units[axis]/2;
                        next[axis*2]=center-half; next[axis*2+1]=center+half;
                        setResizeBounds(next);
                      }}
                      onEnter={()=>faceApplyButtonRef.current?.click()}
                    />
                  </label>)}
                </div>
                <small>Typed sizes resize around the face centre.</small>
                <button className="face-resize-reset" onClick={()=>setResizeBounds([...resizeFrame.bounds])}>Reset size</button>
              </>}
              <p
                role={resizeFailed ? "alert" : "status"}
                aria-live={resizeFailed ? "assertive" : "polite"}
                className={`border-preview-status${resizeFailed ? " failed" : ""}`}
              >
                {resizeStatus==="BUILDING"
                  ? <span className="status-pill busy hollow-building-status">Building…</span>
                  : resizeStatus || "Select a flat face to show resize handles."}
              </p>
            </>}
            {faceOp === "wall" && <>
              <div className="hollow-dimensions">
                <label>Wall <span>({displayUnit})</span>
                  <SignedMeasurementInput valueMm={faceValue} unit={displayUnit} decimals={decimalPlaces} min={0.1} step={0.5}
                    onValue={(value) => {
                      // Bottom starts out matching the wall; once the wall
                      // changes it keeps its own value rather than following.
                      if (wallBottom === null) setWallBottom(faceValue);
                      setFaceValue(value);
                    }}
                    onEnter={() => faceApplyButtonRef.current?.click()} />
                </label>
                <label title="Thickness opposite the opening, or 0 to open that end too">Bottom <span>({displayUnit})</span>
                  <SignedMeasurementInput
                    valueMm={hollowBottom}
                    unit={displayUnit}
                    decimals={decimalPlaces}
                    min={0}
                    step={0.5}
                    onValue={(value) => setWallBottom(Math.max(0, value))}
                    onEnter={() => faceApplyButtonRef.current?.click()}
                  />
                </label>
              </div>
              <small>Bottom is the floor opposite the opening — set it to 0 to open that end too.</small>
              <div className="hollow-rim">
                <span className="hollow-rim-label">Rim</span>
                <div className="joint-type-grid hollow-rim-kinds" role="radiogroup" aria-label="Rim around the opening">
                  {([
                    ["none", "None", "A plain opening"],
                    ["ledge", "Ledge", "A step inside the opening for a drop-in lid to sit on"],
                    ["lip", "Lip", "An overhang around the opening that holds things in"],
                  ] as const).map(([kind, label, title]) => (
                    <button key={kind} type="button" role="radio" aria-checked={rimKind === kind}
                      className={`joint-type-card ${rimKind === kind ? "active" : ""}`} title={title} onClick={() => setRimKind(kind)}>{label}</button>
                  ))}
                </div>
                {rimKind !== "none" && <div className="hollow-dimensions">
                  <label title={rimKind === "ledge" ? "How far the ledge cuts into the wall — less than the wall" : "How far the lip overhangs the pocket"}>Width <span>({displayUnit})</span>
                    <SignedMeasurementInput valueMm={rimWidth} unit={displayUnit} decimals={decimalPlaces} min={0.1} step={0.5} onValue={(v) => setRimWidth(Math.max(0.1, v))} onEnter={() => faceApplyButtonRef.current?.click()} />
                  </label>
                  <label title="How far down from the opening the rim goes">Depth <span>({displayUnit})</span>
                    <SignedMeasurementInput valueMm={rimDepth} unit={displayUnit} decimals={decimalPlaces} min={0.1} step={0.5} onValue={(v) => setRimDepth(Math.max(0.1, v))} onEnter={() => faceApplyButtonRef.current?.click()} />
                  </label>
                </div>}
                {rimKind !== "none" && <small>{rimKind === "ledge"
                  ? "A shelf for a lid: the top of the opening is wider by Width, Depth deep."
                  : "An overhang: the top of the opening is narrower by Width, Depth deep."}</small>}
              </div>              <label><input type="checkbox" checked={wallPreview} onChange={e => setWallPreview(e.target.checked)} /> Live preview</label>
              <label><input type="checkbox" checked={wallTransparency} onChange={e => setWallTransparency(e.target.checked)} /> Transparency</label>
              <p role="status" aria-live="polite">
                {wallPreviewStatus.startsWith("BUILDING")
                  ? <span className="status-pill busy hollow-building-status" title="Showing the last available preview while recalculating">Building…</span>
                  : !wallPreview ? "Preview off — Apply to create the hollow."
                  : wallPreviewStatus || "Select a flat face to preview the opening."}
              </p>
            </>}
            {(faceOp === "fillet" || faceOp === "chamfer" || faceOp === "offset") && <>
              <label className="border-preview-toggle">
                <input type="checkbox" checked={borderPreview} onChange={e => setBorderPreview(e.target.checked)} />
                <span>Live preview</span>
              </label>
              <p
                role={borderPreviewFailed ? "alert" : "status"}
                aria-live={borderPreviewFailed ? "assertive" : "polite"}
                className={`border-preview-status${borderPreviewFailed && borderPreview ? " failed" : ""}`}
              >
                {borderPreviewStatus === "BUILDING"
                  ? <span className="status-pill busy hollow-building-status" title="Recalculating the preview">Building…</span>
                  : !borderPreview ? (faceOp === "offset" ? "Preview off — Apply to offset and extrude the face." : `Preview off — Apply to ${faceOp === "fillet" ? "round" : "bevel"} the border.`)
                  : borderPreviewStatus || (faceOp === "offset" ? "Select a flat face to preview the offset." : `Select a flat face to preview its ${faceOp === "fillet" ? "rounded" : "bevelled"} border.`)}
              </p>
            </>}
            <div className="face-settings-actions">
            <button
              className="face-settings-cancel"
              data-cancel-face-edit
              // Keep the distance pill focused until releaseFace discards its
              // preview. Otherwise its blur handler commits before this click.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => { sceneRef.current?.setHollowPreview(null, null); sceneRef.current?.releaseFace(); lastFace.current = null; setFaceSelection(null); setToolMode("select"); }}
            >Cancel</button>
            <button
              ref={faceApplyButtonRef}
              disabled={faceOp === "resize" && (!resizeReadyKey || resizeReadyKey !== resizeValueKey)}
              title={faceOp === "wall"
                ? "Hollow this object out, leaving a wall of this thickness and opening the selected face"
                : faceOp === "resize"
                ? "Resize the selected face in its own plane: positive grows it, negative insets it"
                : faceOp === "offset"
                ? "Inset the face's own outline, then extrude it: positive height raises a rim, negative sinks a pocket"
                : faceOp === "fillet"
                ? "Round every edge around the selected face"
                : faceOp === "chamfer"
                ? "Bevel every edge around the selected face"
                : "Move this face out (positive) or in (negative)"}
              // Keep focus where it is: without this the press blurs the
              // push/pull pill, which drops the face selection out from
              // under the very click trying to use it.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                // Deliberately NOT disabled without a face. A greyed-out
                // button that does nothing when clicked is indistinguishable
                // from a broken one; say what is missing instead.
                const target = faceSelection ?? lastFace.current;
                if (!target) {
                  setError(NEEDS_FACE);
                  return;
                }
                if (faceOp === "resize") {
                  if(!resizeOp || resizeReadyKey!==resizeValueKey) return;
                  sceneRef.current?.setEdgePreview(null,null);
                  sceneRef.current?.clearFaceResizeHandles();
                  sceneRef.current?.releaseFace();
                  lastFace.current=null; setFaceSelection(null);
                  setEditPending(target.id);
                  finishEdit(target.id,resizeOp);
                  return;
                }
                if (faceOp === "push") {
                  const travel = faceValue;
                  // Say so rather than letting a zero press look ignored.
                  if (Math.abs(travel) < MIN_PUSH_PULL_MM) {
                    setError(`Type a distance of at least ${MIN_PUSH_PULL_MM} mm.`);
                    return;
                  }
                  setError(null);
                  if (!sceneRef.current?.pushSelectedFace(travel)) {
                    pushPullFace(target.id, { point: target.point, normal: target.normal, distance: travel });
                  }
                  // Remember the selected face at its new location so a
                  // second typed Push/Pull does not require another click.
                  const grown = { ...target, size: target.size + travel };
                  lastFace.current = grown;
                  setFaceSelection(grown);
                  return;
                }
                const node = findNode(nodes, target.id);
                if (node && (node.type === "import" || node.type === "build")) {
                  // finishEdit returns these unchanged, which is the other
                  // way this button can look broken.
                  setError(faceOp === "wall"
                    ? node.type === "import"
                      ? "An imported shape cannot be hollowed — build the container from a box instead."
                      : "A Shape Builder result cannot be hollowed yet."
                    : "An imported or Shape Builder result cannot resize individual faces yet.");
                  return;
                }
                // Close the typed-distance pill FIRST. Left open it resolves
                // later and restores its pre-edit snapshot over the top of
                // the new shape, which looked like the wall disappearing
                // until the face was pushed or pulled.
                sceneRef.current?.setHollowPreview(null, null);
                sceneRef.current?.dismissFaceInput();
                setError(null);
                // These three change the face's identity rather than just
                // moving it, so nothing may keep pointing at the old one.
                const releaseSelection = () => {
                  sceneRef.current?.releaseFace();
                  lastFace.current = null;
                  setFaceSelection(null);
                };
                if (faceOp === "fillet" || faceOp === "chamfer") {
                  const distance = Math.max(0.1, Math.abs(faceValue));
                  const op: EditOp = {
                    kind: faceOp,
                    point: target.point,
                    face: { point: target.point, normal: target.normal },
                    distance,
                  };
                  let base = toSpec(node!);
                  if (node!.type !== "edit") {
                    base = {
                      ...base,
                      position: [0, 0, 0] as Vec3,
                      rotation: [0, 0, 0] as Vec3,
                      scale: [1, 1, 1] as Vec3,
                    };
                  }
                  const candidate: EditSpec = node?.type === "edit"
                    ? { ...(toSpec(node) as EditSpec), ops: [...node.ops, op] }
                    : {
                        type: "edit",
                        id: target.id,
                        base,
                        ops: [op],
                        position: node!.position,
                        rotation: node!.rotation,
                        scale: node!.scale,
                        isHole: node!.isHole,
                      };
                  void kernel.pruneDeadOps(candidate).then((surviving) => {
                    const latestSurvived = !!surviving?.length &&
                      JSON.stringify(surviving[surviving.length - 1]) === JSON.stringify(op);
                    if (!surviving || !latestSurvived) {
                      setError(`That ${faceOp} cannot be applied to this face border at ${distance} mm.`);
                      return;
                    }
                    setError(null);
                    if (node?.type === "edit" && surviving.length < candidate.ops.length) {
                      setOps(target.id, surviving);
                    } else {
                      finishEdit(target.id, op);
                    }
                    releaseSelection();
                  }).catch((e) => setError(msg(e)));
                } else if (faceOp === "wall") {
                  const op: ShellOp = {
                    kind: "shell",
                    thickness: Math.max(0.1, faceValue),
                    bottomThickness: hollowBottom,
                    rim: hollowRim,
                    points: [target.point],
                    normal: target.normal,
                  };
                  let base = toSpec(node!);
                  if (node!.type !== "edit") {
                    base = {
                      ...base,
                      position: [0, 0, 0] as Vec3,
                      rotation: [0, 0, 0] as Vec3,
                      scale: [1, 1, 1] as Vec3,
                    };
                  }
                  const candidate: EditSpec = node?.type === "edit"
                    ? { ...(toSpec(node) as EditSpec), ops: [...node.ops, op] }
                    : {
                        type: "edit",
                        id: target.id,
                        base,
                        ops: [op],
                        position: node!.position,
                        rotation: node!.rotation,
                        scale: node!.scale,
                        isHole: node!.isHole,
                      };
                  void kernel.pruneDeadOps(candidate).then((surviving) => {
                    const latestSurvived = !!surviving?.length &&
                      JSON.stringify(surviving[surviving.length - 1]) === JSON.stringify(op);
                    if (!surviving || !latestSurvived) {
                      setError("That wall cannot be created on this face at the selected thickness.");
                      return;
                    }
                    setError(null);
                    setEditPending(target.id);
                    if (node?.type === "edit" && surviving.length < candidate.ops.length) {
                      // A successful new wall should not keep replaying stale
                      // edge edits that the same validation proved dead.
                      setOps(target.id, surviving);
                    } else {
                      finishEdit(target.id, op);
                    }
                    releaseSelection();
                  }).catch((e) => setError(msg(e)));
                } else if (faceOp === "offset") {
                  if (Math.abs(faceHeight) < 0.1) {
                    setError("Type a height of at least 0.1 mm — that is how far the offset face is extruded.");
                    return;
                  }
                  setEditPending(target.id);
                  finishEdit(target.id, {
                    kind: "offsetExtrude",
                    inset: faceValue,
                    height: faceHeight,
                    point: target.point,
                    normal: target.normal,
                  });
                  releaseSelection();
                } else {
                  if (Math.abs(faceValue) < 0.1) {
                    setError("Type an inset or outset of at least 0.1 mm.");
                    return;
                  }
                  setEditPending(target.id);
                  finishEdit(target.id, {
                    kind: "resizeFace",
                    offset: faceValue,
                    point: target.point,
                    normal: target.normal,
                  });
                  releaseSelection();
                }
              }}>Apply</button>
            </div>
              {assemblyGroup && (
                <button
                  type="button"
                  className="edge-bar-fuse-btn"
                  onClick={() => {
                    select(assemblyGroup.id);
                    combineSelected("union");
                  }}
                  title="Fuse this assembly group into a single solid so push/pull and offsets apply across the whole solid (Ctrl+Shift+B)"
                >
                  Fuse into Solid
                </button>
              )}
            </div>
          );
        })()}
        {toolMode === "edge" && (() => {
          // The edge tool's settings, in the right column like the Round /
          // Bevel Face Border panel rather than a bar over the viewport.
          const assemblyGroup = edgeSelection ? findAssemblyOwner(nodes, edgeSelection.id) : null;
          const count = edgeSelection?.points.length ?? 0;
          // Rounds and bevels already on this object, so one applied earlier
          // can be resized or switched between round and bevel right here
          // instead of being permanent.
          const finishOwner = findNode(nodes, edgeSelection?.id ?? selected?.id ?? "");
          const finishOps = finishOwner?.type === "edit" ? finishOwner.ops : [];
          const finishes = finishOps
            .map((op, index) => ({ op, index }))
            .filter((entry): entry is { op: EdgeOp; index: number } => entry.op.kind === "fillet" || entry.op.kind === "chamfer");
          const finishName = (op: EdgeOp) => {
            const word = op.kind === "fillet" ? "Rounded" : "Bevelled";
            if (op.face) return `${word} face border`;
            const n = op.points?.length ?? 1;
            return `${word} ${n} edge${n === 1 ? "" : "s"}`;
          };
          const changeFinish = (index: number, next: EdgeOp, label: string) => {
            if (!finishOwner) return;
            const ops = finishOps.slice();
            ops[index] = next;
            changeNodeOps(finishOwner.id, ops, label);
          };
          return (
            <div className="face-settings-panel edge-settings-panel">
              <strong>Fillet / Chamfer Edges</strong>

              {finishes.length > 0 && (
                <div className="border-panel-section existing-finishes">
                  <span className="border-panel-heading">
                    Already on this object{opsPending && <span className="status-pill busy edit-ops-busy">Rebuilding…</span>}
                  </span>
                  {finishes.map(({ op, index }) => (
                    <div key={index} className="existing-finish">
                      <div className="existing-finish-head">
                        <span>{finishName(op)}</span>
                        <button
                          type="button"
                          className="edit-op-remove"
                          title="Remove this finish"
                          aria-label={`Remove: ${finishName(op)}`}
                          onClick={() => finishOwner && changeNodeOps(finishOwner.id, finishOps.filter((_, i) => i !== index), "Remove edge finish")}
                        >×</button>
                      </div>
                      <div className="existing-finish-controls">
                        <div className="existing-finish-kind" role="group" aria-label="Finish type">
                          {(["fillet", "chamfer"] as const).map((kind) => (
                            <button
                              key={kind}
                              type="button"
                              className={op.kind === kind ? "active" : ""}
                              aria-pressed={op.kind === kind}
                              onClick={() => op.kind !== kind && changeFinish(index, { ...op, kind }, kind === "fillet" ? "Change bevel to round" : "Change round to bevel")}
                            >{kind === "fillet" ? "Round" : "Bevel"}</button>
                          ))}
                        </div>
                        <span className="border-size-field">
                          <SignedMeasurementInput
                            valueMm={op.distance}
                            unit={displayUnit}
                            decimals={decimalPlaces}
                            min={0.1}
                            step={0.5}
                            onValue={(v) => {
                              const mm = Math.max(0.1, Math.abs(v));
                              if (Math.abs(mm - op.distance) > 1e-9) changeFinish(index, { ...op, distance: mm }, op.kind === "fillet" ? "Change round radius" : "Change bevel size");
                            }}
                            onEnter={() => (document.activeElement as HTMLElement | null)?.blur()}
                          />
                        </span>
                        <span className="existing-finish-unit">{displayUnit}</span>
                      </div>
                    </div>
                  ))}
                  <small>Change a size or switch Round/Bevel and it rebuilds. Below adds a new finish.</small>
                </div>
              )}

              <div className="edge-selection-row">
                <span className="face-selection-state">
                  {edgeEditTarget
                    ? `Editing the existing ${edgeEditTarget.op.kind === "fillet" ? "round" : "bevel"} — change it below, then Apply`
                    : count ? `${count} edge${count === 1 ? "" : "s"} selected` : "Click edges to add or remove them"}
                </span>
                {count > 0 && (
                  <button
                    type="button"
                    className="edge-selection-clear"
                    onClick={() => {
                      sceneRef.current?.clearSelectedEdges?.();
                      setEdgeSelection(null);
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="border-panel-section">
                <span className="border-panel-heading">Finish</span>
                <div className="joint-type-grid" role="group" aria-label="Edge finish type">
                  {([
                    ["fillet", "Fillet", "Rounded Edge"],
                    ["chamfer", "Chamfer", "Angled Edge"],
                  ] as const).map(([kind, label, desc]) => (
                    <button
                      key={kind}
                      type="button"
                      className={`joint-type-card border-finish-card ${edgeKind === kind ? "active" : ""}`}
                      onClick={() => setEdgeKind(kind)}
                      aria-pressed={edgeKind === kind}
                    >
                      <FaceModifierIcon kind={kind} />
                      <span className="border-finish-title">{label}</span>
                      <span className="border-finish-desc">{desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="border-panel-section">
                <div className="border-panel-row">
                  <span className="border-panel-heading">{edgeKind === "fillet" ? "Radius" : "Chamfer Size"}</span>
                  <span className="border-panel-value">
                    {formatLength(edgeDistance, displayUnit, decimalPlaces)} {displayUnit}
                  </span>
                </div>
                <div className="pin-slider-row">
                  <input
                    type="range"
                    min={0.1}
                    max={BORDER_SLIDER_MAX_MM}
                    step={0.1}
                    value={Math.min(BORDER_SLIDER_MAX_MM, Math.max(0.1, edgeDistance))}
                    onChange={(e) => setEdgeDistance(Number(e.target.value))}
                    aria-label={edgeKind === "fillet" ? "Radius" : "Chamfer size"}
                  />
                  <span className="border-size-field">
                    <SignedMeasurementInput
                      valueMm={edgeDistance}
                      unit={displayUnit}
                      decimals={decimalPlaces}
                      min={0.1}
                      step={0.5}
                      onValue={(v) => setEdgeDistance(Math.max(0.1, Math.abs(v)))}
                      onEnter={() => void applyEdgeFinish()}
                    />
                  </span>
                </div>
                <div className="pin-quick-chips">
                  {BORDER_QUICK_SIZES_MM.map((mm) => (
                    <button
                      key={mm}
                      type="button"
                      className={`pin-chip ${Math.abs(edgeDistance - mm) < 1e-6 ? "active" : ""}`}
                      onClick={() => setEdgeDistance(mm)}
                    >
                      {formatLength(mm, displayUnit, decimalPlaces)} {displayUnit}
                    </button>
                  ))}
                </div>
              </div>

              <p
                role={edgePreviewFailed ? "alert" : "status"}
                aria-live={edgePreviewFailed ? "assertive" : "polite"}
                className={`border-preview-status${edgePreviewFailed ? " failed" : ""}`}
              >
                {!count
                  ? "Select edges to preview the finish."
                  : edgePreviewStatus === "BUILDING"
                  ? <span className="status-pill busy hollow-building-status" title="Recalculating the preview">Building…</span>
                  : edgePreviewStatus || "Preview only — Apply to keep it."}
              </p>

              <div className="face-settings-actions">
              <button
                className="face-settings-cancel"
                onClick={() => {
                  sceneRef.current?.setEdgePreview(null, null);
                  sceneRef.current?.clearSelectedEdges?.();
                  setEdgeSelection(null);
                  setToolMode("select");
                }}
              >
                Cancel
              </button>
              <button disabled={!count} onClick={() => void applyEdgeFinish()}>Apply</button>
              </div>
              {assemblyGroup && (
                <button
                  type="button"
                  className="edge-bar-fuse-btn"
                  onClick={() => {
                    select(assemblyGroup.id);
                    combineSelected("union");
                  }}
                  title="Fuse this assembly group into a single solid so you can chamfer or fillet intersection edges (Ctrl+Shift+B)"
                >
                  Fuse into Solid
                </button>
              )}
            </div>
          );
        })()}
        {toolMode !== "measure" && toolMode !== "face" && toolMode !== "edge" && toolMode !== "build" && toolMode !== "align" && toolMode !== "cut" && toolMode !== "join" && !(toolMode === "place" && surfaceSource) && rightPanelTab === "shapes" && (
          <section key={libraryFlash} className={`tool-section shape-library${libraryFlash ? " flash" : ""}`}>
          <div className="panel-heading compact shape-library-header">
            <div><h1>Shape library</h1><p>Drag or click to add</p></div>
            <button
              type="button"
              className="shape-lib-toggle-all"
              onClick={toggleAllCategories}
              title={allCategoriesOpen ? "Collapse all categories" : "Expand all categories"}
            >
              {allCategoriesOpen ? "Collapse all" : "Expand all"}
            </button>
          </div>
          <div className="shape-categories-list">
            {PRIMITIVE_CATEGORIES.map((cat) => {
              const isOpen = !!openCategories[cat.id];
              return (
                <div key={cat.id} className={`shape-category ${isOpen ? "is-open" : "is-collapsed"}`}>
                  <button
                    type="button"
                    className="shape-category-header"
                    onClick={() => toggleCategory(cat.id)}
                    aria-expanded={isOpen}
                  >
                    <span className="shape-category-title-wrap">
                      <ChevronDownIcon className={`shape-category-chevron ${isOpen ? "open" : ""}`} />
                      <span className="shape-category-title">{cat.label}</span>
                    </span>
                    <span className="shape-category-count">{cat.kinds.length}</span>
                  </button>
                  <div className={`shape-category-body ${isOpen ? "is-open" : "is-closed"}`}>
                    <div className="shape-category-content">
                      <div className="shape-grid">
                        {cat.kinds.map((kind) => {
                          return (
                            <button
                              key={kind}
                              className={`shape-card ${pendingPrimitive === kind ? "active" : ""}`}
                              tabIndex={isOpen ? 0 : -1}
                              title={PRIMITIVES[kind].label}
                              onClick={() => {
                                setPendingPrimitive(kind);
                                setToolMode("place");
                                select(null);
                              }}
                            >
                              <PrimitiveShapeIcon kind={kind} className="shape-icon-svg" />
                              <span>{PRIMITIVES[kind].label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <button className="import-btn" onClick={() => chooseSavedImport()}>↑ Import…</button>
        </section>
        )}
        <input
          ref={textFontInputRef}
          type="file"
          accept=".ttf,.otf,.woff,font/ttf,font/otf,font/woff"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ""; // so picking the same file twice still fires onChange
            if (file) void useFontFile(file);
          }}
        />
        <input
          ref={importInputRef}
          type="file"
          accept=".shapeforge,.json,.stl,.3mf,.svg,image/svg+xml,model/3mf,model/stl,model/x.stl-binary,model/x.stl-ascii"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ""; // so picking the same file twice still fires onChange
            if (file) void importChosenFile(file);
          }}
        />
        <input
          ref={openInputRef}
          type="file"
          accept=".shapeforge,.json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void openProjectFromDisk(file);
          }}
        />
        {toolMode !== "measure" && toolMode !== "face" && toolMode !== "edge" && toolMode !== "build" && toolMode !== "align" && !(toolMode === "place" && surfaceSource) && (rightPanelTab === "properties" || toolMode === "cut" || toolMode === "join") && (
          <div className="tools-panel-inspector-wrap">
            {/* Cut, Join, and Exact Spacing modes show only their dedicated panels below, not the general properties inspector. */}
            {toolMode !== "cut" && toolMode !== "join" && !(spacingOpen && selectedIds.length === 2) && (
            <section className="tool-section inspector-section">
          <div className="panel-heading compact">
            <div>
              <h1>Properties</h1>
              <p>{selectedIds.length > 1 ? `Shapes (${selectedIds.length})` : selected ? selected.name : "Nothing selected"}</p>
            </div>
          </div>
          {selected ? (
            <>
            <Inspector
              node={selected}
              locked={selectedIds.some((id) => lockedIds(nodes).has(id))}
              localSize={selectedLocalSize}
              triangleCount={selectedTriangleCount}
              selectedCount={selectedIds.length}
              selectionBounds={selectionBounds}
              onResizeSelectionAxis={resizeSelectionAxis}
              onMoveSelectionAxis={moveSelectionAxis}
              error={invalid[selected.id] ?? null}
              onParam={(k, v) => {
                setSkippedIds((prev) => {
                  if (!prev.has(selected.id)) return prev;
                  const next = new Set(prev);
                  next.delete(selected.id);
                  return next;
                });
                setParam(selected.id, k, v);
              }}
              onResetParams={() => {
                setSkippedIds((prev) => {
                  if (!prev.has(selected.id)) return prev;
                  const next = new Set(prev);
                  next.delete(selected.id);
                  return next;
                });
                resetParams(selected.id);
              }}
              onCreateMatchingThreadPart={() => {
                const source = selected.type === "edit" && selected.base.type === "object" ? selected.base : selected;
                if (source.type !== "object" || (source.kind !== "threadedRod" && source.kind !== "threadedNut")) return;
                const target = source.kind === "threadedRod" ? "threadedNut" : "threadedRod";
                const spacing = Math.max(source.params.headSize ?? 0, source.params.outerWidth ?? 0, source.params.diameter ?? 8) + 10;
                beginHistoryBatch();
                addPrimitive(target, [selected.position[0] + spacing, selected.position[1], selected.position[2]], selected.rotation);
                const newId = useDoc.getState().selectedIds[0];
                const preset = source.params.preset ?? 0;
                setParam(newId, "preset", preset);
                if (preset === 0) {
                  setParam(newId, "diameter", source.params.diameter ?? 8);
                  setParam(newId, "pitch", source.params.pitch ?? 1.25);
                }
                endHistoryBatch();
              }}
              onTransform={(patch) => {
                setTransform(selected.id, patch);
                // A typed scale on a tube folds into its diameter at once, so
                // the wall stays what the panel says instead of being scaled.
                if (patch.scale) {
                  const now = findNode(useDoc.getState().nodes, selected.id);
                  const baked = now?.type === "object" && now.kind === "tube" ? bakeScale(now) : null;
                  if (baked && baked !== now) {
                    useDoc.setState((s) => ({ nodes: updateNode(s.nodes, selected.id, () => baked) }));
                  }
                }
              }}
              resizeConstrained={resizeConstrained}
              onResizeConstrained={setResizeConstrained}
              onHole={(h) => {
                beginHistoryBatch();
                const ids = selectedIds.length ? selectedIds : (selected ? [selected.id] : []);
                for (const id of ids) setHole(id, h);
                endHistoryBatch();
              }}
              onColor={(c) => {
                beginHistoryBatch();
                const ids = selectedIds.length ? selectedIds : (selected ? [selected.id] : []);
                // A plain Group has no surface of its own: each part inside it is
                // drawn in its own colour, so colouring only the Group changed
                // nothing on screen. Colour the whole subtree.
                const colourTree = (n: SceneNode) => {
                  setColor(n.id, c);
                  if (isGroup(n) && n.op === "assembly") {
                    for (const child of n.children) if (!child.isHole) colourTree(child);
                  }
                };
                for (const id of ids) {
                  const node = findNode(nodes, id);
                  if (node) colourTree(node);
                  else setColor(id, c);
                  const parent = parentOf(nodes, id);
                  if (parent && isGroup(parent)) {
                    setColor(parent.id, c);
                  }
                }
                endHistoryBatch();
              }}
              onTransparent={applyTransparent}
              onHideLines={(hideLines) => setHideLines(selected.id, hideLines)}
              globalHideAllLines={hideAllLines}
              onLowPoly={(lowPoly) => setLowPoly(selected.id, lowPoly)}
              onHinge={(hinge) => setHinge(selected.id, hinge)}
              onPickPivot={pickHingePivot}
              hingeGizmo={hingeGizmo}
              onHingeGizmo={setHingeGizmoOn}
              pickingPivot={hingePicking}
              onSuggestHinge={(side, level) => sceneRef.current?.suggestHinge(selected.id, side, level) ?? null}
              poseHeight={hingePose}
              onSvgThickness={(mm) => setSvgThickness(selected.id, mm)}
              onSimplifyMesh={handleSimplifyMesh}
              onSmoothMesh={handleSmoothMesh}
              onReplaceFile={handleReplaceFile}
              onRestoreBlob={handleRestoreBlob}
              onOp={(op) => setGroupOp(selected.id, op)}
              onClearance={(mm) => setGroupClearance(selected.id, mm)}
              showCutterGhost={showCutterGhost}
              onShowCutterGhost={setShowCutterGhost}
              onRename={(n) => rename(selected.id, n)}
              onDelete={removeSelected}
              onPruneDeadOps={onPruneDeadOps}
              onChangeOps={(ops, label) => changeNodeOps(selected.id, ops, label)}
              opsPending={opsPending}
              onRetryNode={handleRetryNode}
              onDuplicateWithParams={(params, overrides) => duplicateWithParams(selected.id, params, overrides)}
              onText={(t) => setText(selected.id, t)}
              onEditSketch={() => {
                if (selected.type !== "object" || selected.kind !== "sketch") return;
                setSketchSession({
                  nodeId: selected.id,
                  title: `Edit ${selected.name}`,
                  guides: sketchGuides(selected.position, selected.rotation, selected.id),
                  sketch: selected.sketch ?? { paths: [] },
                  depth: selected.params.depth ?? 10,
                  curveSegments: selected.params.curveSegments ?? SKETCH_CURVE_SEGMENTS,
                  shape: {
                    revolve: (selected.params.revolve ?? 0) >= 0.5,
                    angle: selected.params.revolveAngle ?? 360,
                    axis: (selected.params.revolveAxis ?? 0) >= 0.5 ? 1 : 0,
                    upright: (selected.params.standUpright ?? 1) >= 0.5,
                  },
                  position: selected.position,
                  rotation: selected.rotation,
                });
              }}
              onFontName={(fn) => setFontName(selected.id, fn)}
              fonts={textFonts}
              onPickFontFile={() => textFontInputRef.current?.click()}
              onRequestSystemFonts={requestSystemFonts}
              displayUnit={displayUnit}
              decimalPlaces={decimalPlaces}
            />
            </>
          ) : (
            <div className="inspector-empty-state">
              <div className="inspector-empty-icon">↖</div>
              <p className="inspector-empty-title">No shape selected</p>
              <p className="inspector-empty-desc">
                Click an object on the plate or in the Objects tree to view and edit its dimensions, hole toggle, and colors.
              </p>
              <button type="button" className="inspector-empty-action" onClick={() => { setToolMode("select"); setRightPanelTab("shapes"); }}>
                Browse Shapes
              </button>
            </div>
          )}
        </section>
            )}

        {/* Parked: selecting the wall this is meant to attach to did not work
         *  as expected and needs a rethink, not a quick patch. Left visible-
         *  but-disabled rather than removed so the feature is easy to pick
         *  back up. See connectorSeam/addConnectorJoint above, still intact
         *  and unused while this stays disabled. */}
        {/* Dedicated Cut / Slicing Panel when toolMode === 'cut' */}
        {toolMode === "cut" && cutTargetNode && (
          <section className="tool-section cut-section">
            <div className="panel-heading compact" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <h1>Cut / Split Model</h1>
                <p style={{ margin: 0, fontSize: 11, color: "#64748b" }}>Slice model into printable pieces</p>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button
                  type="button"
                  onClick={() => {
                    setCutPlaneAxis("xy");
                    setCutPlanePercent(50);
                    setCutPlaneAngle(0);
                    setCutCustomNormal(null);
                    setCutCustomPoint(null);
                  }}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 3,
                    fontSize: 10,
                    fontWeight: 600,
                    padding: "3px 8px",
                    background: "#f1f5f9",
                    border: "1px solid #cbd5e1",
                    borderRadius: 5,
                    cursor: "pointer",
                    color: "#334155",
                  }}
                  title="Reset cutting plane to horizontal 50%"
                >
                  ↺ Reset
                </button>
                <button
                  type="button"
                  onClick={() => setToolMode("select")}
                  style={{ background: "transparent", border: "none", fontSize: 18, color: "#94a3b8", cursor: "pointer", padding: "2px 6px" }}
                  title="Close cut tool (Esc)"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="cut-live-badge">
              <span style={{ fontSize: 13 }}>✂️</span>
              <span>Interactive Cutting Plane in 3D Viewport</span>
            </div>

            {/* Target Object Name Badge */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 12, padding: "5px 8px", background: "#f8fafc", borderRadius: 6, border: "1px solid #e2e8f0", fontSize: 11 }}>
              <span style={{ color: "#64748b" }}>Target:</span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <NodeSwatch node={cutTargetNode} size={11} />
                <strong style={{ color: "#0f172a" }}>{cutTargetNode.name}</strong>
              </span>
            </div>

            {/* 1. Cutting Plane Orientation */}
            <div style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
                <span className="field-label" style={{ fontSize: 11, fontWeight: 700, color: "#334155", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                  Plane Orientation
                </span>
                {cutPlaneAxis === "custom" && (
                  <span style={{ fontSize: 10, color: "#ea580c", fontWeight: 600 }}>Picked Face</span>
                )}
              </div>
              <div className="cut-plane-grid">
                <button
                  type="button"
                  className={`cut-plane-btn ${cutPlaneAxis === "xy" ? "active" : ""}`}
                  onClick={() => { setCutPlaneAxis("xy"); setCutPlaneAngle(0); }}
                  title="Horizontal cut (Top / Bottom)"
                >
                  <CutPlaneIcon plane="xy" />
                  <span>XY Plane</span>
                  <small style={{ fontSize: 9, opacity: 0.8 }}>Horizontal</small>
                </button>
                <button
                  type="button"
                  className={`cut-plane-btn ${cutPlaneAxis === "xz" ? "active" : ""}`}
                  onClick={() => { setCutPlaneAxis("xz"); setCutPlaneAngle(0); }}
                  title="Vertical cut (Front / Back)"
                >
                  <CutPlaneIcon plane="xz" />
                  <span>XZ Plane</span>
                  <small style={{ fontSize: 9, opacity: 0.8 }}>Front/Back</small>
                </button>
                <button
                  type="button"
                  className={`cut-plane-btn ${cutPlaneAxis === "yz" ? "active" : ""}`}
                  onClick={() => { setCutPlaneAxis("yz"); setCutPlaneAngle(0); }}
                  title="Vertical cut (Left / Right)"
                >
                  <CutPlaneIcon plane="yz" />
                  <span>YZ Plane</span>
                  <small style={{ fontSize: 9, opacity: 0.8 }}>Left/Right</small>
                </button>
              </div>
              <p style={{ margin: "2px 0 0", fontSize: 10, color: "#64748b" }}>
                💡 Tip: Click any flat face in the 3D viewport to align the cutting plane to it.
              </p>
            </div>

            {/* 2. Position & Angle Controls */}
            <div style={{ marginBottom: 12, padding: "10px", background: "#f8fafc", borderRadius: 8, border: "1px solid #e2e8f0" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <span className="field-label" style={{ fontSize: 11, fontWeight: 700, color: "#334155", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                  Plane Position & Angle
                </span>
                <button
                  type="button"
                  onClick={() => setCutPlanePercent(50)}
                  style={{ fontSize: 9, padding: "2px 6px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 4, cursor: "pointer", color: "#334155", fontWeight: 600 }}
                  title="Center cut plane at 50%"
                >
                  Snap 50% (Center)
                </button>
              </div>

              {/* Position Slider */}
              <div style={{ marginBottom: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                  <span className="field-label" style={{ fontSize: 11, color: "#475569" }}>
                    Cut Position ({cutPlanePercent}%)
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 600, color: "#ea580c" }}>
                    {cutPlaneGeometry ? `${cutPlaneGeometry.currentOffsetMm.toFixed(decimalPlaces)} mm` : ""}
                  </span>
                </div>
                <div className="pin-slider-row" style={{ marginBottom: 2 }}>
                  <input
                    type="range"
                    min={1}
                    max={99}
                    step={1}
                    value={cutPlanePercent}
                    onChange={(e) => setCutPlanePercent(Number(e.target.value))}
                  />
                  <input
                    type="number"
                    min={1}
                    max={99}
                    step={1}
                    value={cutPlanePercent}
                    onChange={(e) => setCutPlanePercent(Math.max(1, Math.min(99, Number(e.target.value) || 50)))}
                  />
                </div>
              </div>

              {/* Angle Slider */}
              <div style={{ marginBottom: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                  <span className="field-label" style={{ fontSize: 11, color: "#475569" }}>
                    Plane Tilt Angle
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    {cutPlaneAngle !== 0 && (
                      <button
                        type="button"
                        onClick={() => setCutPlaneAngle(0)}
                        style={{ fontSize: 9, padding: "1px 5px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 3, cursor: "pointer", color: "#64748b" }}
                      >
                        0°
                      </button>
                    )}
                    <span style={{ fontSize: 11, fontWeight: 600, color: "#ea580c" }}>
                      {cutPlaneAngle}°
                    </span>
                  </div>
                </div>
                <div className="pin-slider-row" style={{ marginBottom: 2 }}>
                  <input
                    type="range"
                    min={-60}
                    max={60}
                    step={1}
                    value={cutPlaneAngle}
                    onChange={(e) => setCutPlaneAngle(Number(e.target.value))}
                  />
                  <input
                    type="number"
                    min={-85}
                    max={85}
                    step={1}
                    value={cutPlaneAngle}
                    onChange={(e) => setCutPlaneAngle(Math.max(-85, Math.min(85, Number(e.target.value) || 0)))}
                  />
                </div>
              </div>
            </div>

            {/* 3. Cut Mode */}
            <div style={{ marginBottom: 12 }}>
              <span className="field-label" style={{ display: "block", fontSize: 11, fontWeight: 700, color: "#334155", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 5 }}>
                Cut Mode
              </span>
              <div className="cut-mode-grid">
                <button
                  type="button"
                  className={`cut-mode-card ${cutMode === "split" ? "active" : ""}`}
                  onClick={() => setCutMode("split")}
                >
                  <SplitToolIcon />
                  <span>Split 2 Parts</span>
                </button>
                {cutKeepButtons.buttons.map((b, i) => (
                  <button
                    key={b.mode}
                    type="button"
                    className={`cut-mode-card ${cutMode === b.mode ? "active" : ""}`}
                    onClick={() => setCutMode(b.mode)}
                    title={`Keep the ${b.label.toLowerCase()} half and discard the other`}
                  >
                    <KeepHalfIcon keep={i === 0 ? "first" : "second"} stacked={cutKeepButtons.stacked} />
                    <span>Keep {b.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* 4. 3D Printing Post-Cut Helpers */}
            <div style={{ marginBottom: 12, padding: "8px 10px", background: "#f0fdf4", borderRadius: 8, border: "1px solid #bbf7d0" }}>
              <span style={{ display: "block", fontSize: 10, fontWeight: 700, color: "#166534", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 6 }}>
                3D Print Helpers
              </span>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11, color: "#166534", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={cutAutoSeparate}
                    onChange={(e) => {
                      setCutAutoSeparate(e.target.checked);
                      // Lay Flat is a child option: it needs the pieces kept apart.
                      if (!e.target.checked) setCutAutoLayFlat(false);
                    }}
                  />
                  <span>Separate pieces on bed</span>
                </label>
                {cutAutoSeparate && (
                  <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      step={1}
                      value={cutSeparateGap}
                      onChange={(e) => setCutSeparateGap(Math.max(1, Number(e.target.value) || 10))}
                      style={{ width: 44, padding: "2px 4px", fontSize: 10, textAlign: "center", border: "1px solid #86efac", borderRadius: 4, background: "#ffffff" }}
                    />
                    <span style={{ fontSize: 10, color: "#166534" }}>mm</span>
                  </div>
                )}
              </div>
              <label
                title={cutAutoSeparate ? undefined : "Turn on “Separate pieces on bed” first"}
                style={{
                  display: "flex", alignItems: "center", gap: 8, fontSize: 11, color: "#166534",
                  marginLeft: 20, paddingLeft: 8, borderLeft: "2px solid #bbf7d0",
                  cursor: cutAutoSeparate ? "pointer" : "not-allowed",
                  opacity: cutAutoSeparate ? 1 : 0.5,
                }}
              >
                <input
                  type="checkbox"
                  checked={cutAutoLayFlat && cutAutoSeparate}
                  disabled={!cutAutoSeparate}
                  onChange={(e) => setCutAutoLayFlat(e.target.checked)}
                />
                <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <LayFlatIcon className="tool-icon" style={{ width: 14, height: 14, color: "#166534" }} />
                  <span>Lay cut faces flat on print bed (Z=0)</span>
                </span>
              </label>
            </div>

            {cutError && (
              <div style={{ padding: "6px 10px", marginBottom: 10, background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 6, color: "#dc2626", fontSize: 11, fontWeight: 600 }}>
                {cutError}
              </div>
            )}

            {/* Action Buttons */}
            <div className="cut-actions">
              <button
                type="button"
                className="cut-primary-btn"
                disabled={cutBusy || !cutPlaneGeometry}
                onClick={() => executeCut(false)}
                style={{ padding: "9px 12px", borderRadius: 6, cursor: "pointer", fontSize: 12 }}
              >
                {cutBusy ? "Slicing Model…" : "✂️ Split Model (Execute Cut)"}
              </button>
              {cutMode === "split" && (
                <button
                  type="button"
                  className="cut-join-btn"
                  disabled={cutBusy || !cutPlaneGeometry}
                  onClick={() => executeCut(true)}
                  style={{ padding: "8px 12px", borderRadius: 6, cursor: "pointer", fontSize: 11 }}
                  title="Split into two parts and immediately open Joinery tool to add alignment pins/dowels"
                >
                  ⚡ Cut & Add Joints (Joinery)...
                </button>
              )}
            </div>
          </section>
        )}

        {/* Dedicated Joinery Panel when toolMode === 'join' */}
        {toolMode === "join" && connectorSeam && joineryLayout && (
          <section className="tool-section joinery-section">
            <div className="panel-heading compact" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <h1>Join pieces</h1>
                <p style={{ margin: 0, fontSize: 11, color: "#64748b" }}>Interlocking joints between touching faces</p>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button
                  type="button"
                  onClick={resetAllJointSettings}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 3,
                    fontSize: 10,
                    fontWeight: 600,
                    padding: "3px 8px",
                    background: "#f1f5f9",
                    border: "1px solid #cbd5e1",
                    borderRadius: 5,
                    cursor: "pointer",
                    color: "#334155",
                  }}
                  title="Reset all joint settings and dimensions back to initial defaults"
                >
                  ↺ Reset All
                </button>
                <button
                  type="button"
                  onClick={() => setToolMode("select")}
                  style={{ background: "transparent", border: "none", fontSize: 18, color: "#94a3b8", cursor: "pointer", padding: "2px 6px" }}
                  title="Close joinery tool (Esc)"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="joinery-live-badge">
              <span style={{ fontSize: 13 }}>👁️</span>
              <span>Live Ghost Preview (Parts are transparent)</span>
            </div>

            {/* Joint Type (5 visual icon cards) */}
            <div style={{ marginBottom: 12 }}>
              <span className="field-label" style={{ display: "block", marginBottom: 5, fontSize: 11, fontWeight: 600, color: "#475569" }}>
                Joint Type
              </span>
              <div className="joint-type-grid">
                {[
                  { shape: 1, label: "Round Pin", desc: "Push-Fit Dowel", icon: <RoundPinIcon /> },
                  { shape: 2, label: "Square Key", desc: "Anti-Rotation", icon: <SquarePinIcon /> },
                  { shape: 3, label: "Domino", desc: "Festool Tenon", icon: <DominoJointIcon /> },
                  { shape: 0, label: "Dovetail", desc: "Alignment Rail", icon: <DovetailRailIcon /> },
                  { shape: 5, label: "Hinge", desc: "Print-in-Place", icon: <HingeJointIcon /> },
                  { shape: 6, label: "Snap Pin", desc: "Split-Prong Dowel", icon: <SnapJointIcon /> },
                ].map((item) => (
                  <button
                    key={item.shape}
                    type="button"
                    className={`joint-type-card ${autoJointShape === item.shape ? "active" : ""}`}
                    onClick={() => {
                      setAutoJointShape(item.shape);
                      if (item.shape === 5 && (autoJointCount < 3 || autoJointCount % 2 === 0)) {
                        setAutoJointCount(3);
                      }
                    }}
                  >
                    {item.icon}
                    <span style={{ fontWeight: 600 }}>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* For Dovetail, Hinge, and Snap Pin: Always integrated male/female - show target piece assignment & swap */}
            {(autoJointShape === 0 || autoJointShape === 5 || autoJointShape === 6) && (
              <div className="spacing-objects" style={{ margin: "4px 0 12px" }}>
                <div>
                  <span className="field-label">
                    {autoJointShape === 0 ? "Rail goes on" : (autoJointShape === 5 ? "Outer Knuckles on" : "Snap Tab on")}
                  </span>
                  <strong>{connectorSeam.plugNode.name}</strong>
                </div>
                <button type="button" onClick={() => setConnectorSwapped((v) => !v)} title="Swap target objects">
                  ⇄ Swap
                </button>
                <div>
                  <span className="field-label">
                    {autoJointShape === 0 ? "Slot goes in" : (autoJointShape === 5 ? "Center Knuckles on" : "Snap Catch in")}
                  </span>
                  <strong>{connectorSeam.socketNode.name}</strong>
                </div>
              </div>
            )}

            {/* Joint Construction / Style: Mortise Only (Both Sides) vs Integrated Male/Female */}
            {(autoJointShape === 3 || autoJointShape === 1 || autoJointShape === 2) && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
                  <span className="field-label" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>
                    {autoJointShape === 3 ? "Domino Style" : "Joint Construction"}
                  </span>
                  <span style={{ fontSize: 10, color: "#00a7a5", fontWeight: 600 }}>
                    {autoJointStyle === "both_holes" ? "Holes on Both Sides" : "Integrated Male/Female"}
                  </span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                  <button
                    type="button"
                    className={`tolerance-card ${autoJointStyle === "both_holes" ? "active" : ""}`}
                    onClick={() => setAutoJointStyle("both_holes")}
                    style={{ padding: "8px 6px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}
                    title={autoJointShape === 3 ? "Cut mortises into both parts for real wooden Festool Dominoes or loose tenons" : "Holes in both parts for separate dowel pins"}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <MortiseHoleIcon />
                      <span style={{ fontWeight: 600, fontSize: 11 }}>Mortise Only</span>
                    </div>
                    <span style={{ fontSize: 9, opacity: 0.8 }}>Holes on Both Sides (Real Domino)</span>
                  </button>
                  <button
                    type="button"
                    className={`tolerance-card ${autoJointStyle === "integrated" ? "active" : ""}`}
                    onClick={() => setAutoJointStyle("integrated")}
                    style={{ padding: "8px 6px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}
                    title="Print protruding tenon on Part A, mortise on Part B"
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <IntegratedTenonIcon />
                      <span style={{ fontWeight: 600, fontSize: 11 }}>Integrated</span>
                    </div>
                    <span style={{ fontSize: 9, opacity: 0.8 }}>Tenon on A, Mortise on B</span>
                  </button>
                </div>

                {/* When Integrated is chosen: Show where tenon is attached and where mortise is cut, with Swap button */}
                {autoJointStyle === "integrated" && (
                  <div className="spacing-objects" style={{ margin: "8px 0 0" }}>
                    <div>
                      <span className="field-label">
                        {autoJointShape === 3 ? "Tenon integrated on" : (autoJointShape === 1 ? "Pin attached to" : "Key attached to")}
                      </span>
                      <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 2 }}>
                        <NodeSwatch node={connectorSeam.plugNode} size={11} />
                        <strong style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{connectorSeam.plugNode.name}</strong>
                      </div>
                    </div>
                    <button type="button" onClick={() => setConnectorSwapped((v) => !v)} title="Swap which object gets the tenon and which gets the mortise">
                      ⇄ Swap
                    </button>
                    <div>
                      <span className="field-label">
                        {autoJointShape === 3 ? "Mortise cut into" : (autoJointShape === 1 ? "Hole cut into" : "Slot cut into")}
                      </span>
                      <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 2 }}>
                        <NodeSwatch node={connectorSeam.socketNode} size={11} />
                        <strong style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{connectorSeam.socketNode.name}</strong>
                      </div>
                    </div>
                  </div>
                )}

                {/* When Mortise Only is chosen: Inform user and offer optional loose Domino insert */}
                {autoJointStyle === "both_holes" && (
                  <div style={{ marginTop: 8, padding: "8px 10px", background: "#f8fafc", borderRadius: 6, border: "1px solid #e2e8f0" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "#334155", fontWeight: 500, marginBottom: 6 }}>
                      <MortiseHoleIcon style={{ width: 14, height: 14, flexShrink: 0 }} />
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                        Mortises cut into both
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                          <NodeSwatch node={connectorSeam.plugNode} size={10} />
                          <strong>{connectorSeam.plugNode.name}</strong>
                        </span>
                        &amp;
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                          <NodeSwatch node={connectorSeam.socketNode} size={10} />
                          <strong>{connectorSeam.socketNode.name}</strong>
                        </span>
                      </span>
                    </div>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11, color: "#334155", cursor: "pointer", paddingTop: 6, borderTop: "1px dashed #cbd5e1" }}>
                      <input
                        type="checkbox"
                        checked={autoJointGenerateLooseInserts}
                        onChange={(e) => setAutoJointGenerateLooseInserts(e.target.checked)}
                      />
                      <span>
                        Also generate separate printable {autoJointShape === 3 ? "Domino insert(s)" : "dowel pin(s)"} on bed
                      </span>
                    </label>
                  </div>
                )}
              </div>
            )}

            {/* Quantity Slider (for dovetails, pins, tenons, and hinges) */}
            <div style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                <span className="field-label" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>
                  {autoJointShape === 5
                    ? "Knuckle Segments"
                    : (autoJointShape === 0
                        ? "Dovetail Rails"
                        : (autoJointShape === 3 ? "Domino Quantity" : "Pin Quantity"))}
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: "#00a7a5" }}>
                    {autoJointShape === 5
                      ? `${autoJointCount} knuckles`
                      : (autoJointShape === 0
                          ? `${autoJointCount} ${autoJointCount === 1 ? "rail" : "rails"}`
                          : (autoJointShape === 3
                              ? `${autoJointCount} ${autoJointCount === 1 ? "domino" : "dominoes"}`
                              : `${autoJointCount} ${autoJointCount === 1 ? "pin" : "pins"}`))}
                  </span>
                  {autoJointCount !== (autoJointShape === 0 ? 1 : (autoJointShape === 5 ? 3 : 2)) && (
                    <button
                      type="button"
                      onClick={() => setAutoJointCount(autoJointShape === 0 ? 1 : (autoJointShape === 5 ? 3 : 2))}
                      style={{ fontSize: 9, padding: "1px 5px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 3, cursor: "pointer", color: "#64748b" }}
                      title={`Reset to default quantity (${autoJointShape === 0 ? 1 : (autoJointShape === 5 ? 3 : 2)})`}
                    >
                      ↺ Default ({autoJointShape === 0 ? 1 : (autoJointShape === 5 ? 3 : 2)})
                    </button>
                  )}
                </div>
              </div>
              <div className="pin-slider-row">
                <input
                  type="range"
                  min={autoJointShape === 5 ? 3 : 1}
                  max={autoJointShape === 5 ? 9 : 8}
                  step={autoJointShape === 5 ? 2 : 1}
                  value={autoJointCount}
                  onChange={(e) => setAutoJointCount(Number(e.target.value))}
                />
                <input
                  type="number"
                  min={autoJointShape === 5 ? 3 : 1}
                  max={autoJointShape === 5 ? 9 : 8}
                  step={autoJointShape === 5 ? 2 : 1}
                  value={autoJointCount}
                  onChange={(e) => {
                    const minV = autoJointShape === 5 ? 3 : 1;
                    const maxV = autoJointShape === 5 ? 9 : 8;
                    const raw = Number(e.target.value) || minV;
                    let val = Math.max(minV, Math.min(maxV, raw));
                    if (autoJointShape === 5 && val % 2 === 0) val = Math.min(maxV, val + 1);
                    setAutoJointCount(val);
                  }}
                />
              </div>
            </div>

            {/* Domino Mortise Slot Orientation (Flat vs Upright); a dovetail rail lies vertically or horizontally */}
            {(autoJointShape === 3 || autoJointShape === 0) && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
                  <span className="field-label" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>
                    {autoJointShape === 0 ? "Dovetail Direction" : "Domino Slot Orientation"}
                  </span>
                  <span style={{ fontSize: 10, color: "#64748b" }}>
                    {autoJointShape === 0
                      ? (autoJointDominoRotation === 0 ? "Vertical" : "Horizontal")
                      : (autoJointDominoRotation === 0 ? "0° Flat" : "90° Upright")}
                  </span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                  <button
                    type="button"
                    className={`tolerance-card ${autoJointDominoRotation === 0 ? "active" : ""}`}
                    onClick={() => setAutoJointDominoRotation(0)}
                    style={{ padding: "8px 6px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}
                    title="Flat horizontal mortise slot (0°)"
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ fontSize: 15, lineHeight: 1 }}>▬</span>
                      <span style={{ fontWeight: 600, fontSize: 11 }}>{autoJointShape === 0 ? "Vertical" : "Flat"}</span>
                    </div>
                    <span style={{ fontSize: 9, opacity: 0.8 }}>{autoJointShape === 0 ? "Rail runs up/down the face" : "Horizontal Slot (0°)"}</span>
                  </button>
                  <button
                    type="button"
                    className={`tolerance-card ${autoJointDominoRotation === 90 ? "active" : ""}`}
                    onClick={() => setAutoJointDominoRotation(90)}
                    style={{ padding: "8px 6px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}
                    title="Upright vertical mortise slot (90°)"
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ fontSize: 15, lineHeight: 1 }}>▮</span>
                      <span style={{ fontWeight: 600, fontSize: 11 }}>{autoJointShape === 0 ? "Horizontal" : "Upright"}</span>
                    </div>
                    <span style={{ fontSize: 9, opacity: 0.8 }}>{autoJointShape === 0 ? "Rail runs along the face" : "Vertical Slot (90°)"}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Spacing & Arrangement Controls (when quantity > 1, for Dovetails, Pins, and Tenons) */}
            {autoJointCount > 1 && autoJointShape !== 5 && joineryLayout && (
              <div style={{ marginBottom: 12 }}>
                {/* Arrangement Direction: Horizontal vs Vertical vs Grid */}
                {!dovetailLiesAcross && (<div style={{ marginBottom: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                    <span className="field-label" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>
                      Arrangement Direction
                    </span>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: autoJointCount >= 4 ? "1fr 1fr 1fr" : "1fr 1fr", gap: 6 }}>
                    <button
                      type="button"
                      className={`tolerance-card ${arrangeOrientation === "horizontal" ? "active" : ""}`}
                      onClick={() => setAutoJointOrientation("horizontal")}
                      style={{ padding: "5px 6px", textAlign: "center" }}
                      title="Distribute horizontally along seam width/length"
                    >
                      <span style={{ fontWeight: 600, fontSize: 11 }}>Horizontal ↔</span>
                    </button>
                    <button
                      type="button"
                      className={`tolerance-card ${arrangeOrientation === "vertical" ? "active" : ""}`}
                      onClick={() => setAutoJointOrientation("vertical")}
                      style={{ padding: "5px 6px", textAlign: "center" }}
                      title="Distribute vertically along seam height/thickness (stacked)"
                    >
                      <span style={{ fontWeight: 600, fontSize: 11 }}>Vertical ↕</span>
                    </button>
                    {autoJointCount >= 4 && (
                      <button
                        type="button"
                        className={`tolerance-card ${arrangeOrientation === "grid" ? "active" : ""}`}
                        onClick={() => setAutoJointOrientation("grid")}
                        style={{ padding: "5px 6px", textAlign: "center" }}
                        title="2×2 Grid distribution (both horizontal and vertical)"
                      >
                        <span style={{ fontWeight: 600, fontSize: 11 }}>2×2 Grid ⊞</span>
                      </button>
                    )}
                  </div>
                </div>)}

                {/* Horizontal Spacing Slider */}
                {(arrangeOrientation === "horizontal" || arrangeOrientation === "grid") && (
                  <div style={{ marginBottom: arrangeOrientation === "grid" ? 8 : 0 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                      <span className="field-label" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>
                        Horizontal Spacing
                      </span>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span style={{ fontSize: 11, fontWeight: 600, color: "#00a7a5" }}>
                          {joineryLayout.effPitchX.toFixed(decimalPlaces)} mm
                        </span>
                        {autoJointCustomSpacing !== null && (
                          <button
                            type="button"
                            onClick={() => setAutoJointCustomSpacing(null)}
                            style={{ fontSize: 9, padding: "1px 5px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 3, cursor: "pointer", color: "#64748b" }}
                            title="Reset to evenly distributed"
                          >
                            Auto
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="pin-slider-row">
                      <input
                        type="range"
                        min={Math.max(1, Number(joineryLayout.minPitchX.toFixed(decimalPlaces)))}
                        max={Math.max(Number(joineryLayout.minPitchX.toFixed(decimalPlaces)) + 1, Number(joineryLayout.maxPitchX.toFixed(decimalPlaces)))}
                        step={0.5}
                        value={joineryLayout.effPitchX}
                        onChange={(e) => setAutoJointCustomSpacing(Number(e.target.value))}
                      />
                      <input
                        type="number"
                        min={Math.max(1, Number(joineryLayout.minPitchX.toFixed(decimalPlaces)))}
                        max={Math.max(Number(joineryLayout.minPitchX.toFixed(decimalPlaces)) + 1, Number(joineryLayout.maxPitchX.toFixed(decimalPlaces)) + 10)}
                        step={0.5}
                        value={Number(joineryLayout.effPitchX.toFixed(decimalPlaces))}
                        onChange={(e) => setAutoJointCustomSpacing(Math.max(1, Number(e.target.value) || 1))}
                      />
                    </div>
                  </div>
                )}

                {/* Vertical Spacing Slider */}
                {(arrangeOrientation === "vertical" || arrangeOrientation === "grid") && (
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                      <span className="field-label" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>
                        Vertical Spacing
                      </span>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span style={{ fontSize: 11, fontWeight: 600, color: "#00a7a5" }}>
                          {joineryLayout.effPitchY.toFixed(decimalPlaces)} mm
                        </span>
                        {autoJointCustomVerticalSpacing !== null && (
                          <button
                            type="button"
                            onClick={() => setAutoJointCustomVerticalSpacing(null)}
                            style={{ fontSize: 9, padding: "1px 5px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 3, cursor: "pointer", color: "#64748b" }}
                            title="Reset to evenly distributed"
                          >
                            Auto
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="pin-slider-row">
                      <input
                        type="range"
                        min={Math.max(1, Number(joineryLayout.minPitchY.toFixed(decimalPlaces)))}
                        max={Math.max(Number(joineryLayout.minPitchY.toFixed(decimalPlaces)) + 1, Number(joineryLayout.maxPitchY.toFixed(decimalPlaces)))}
                        step={0.5}
                        value={joineryLayout.effPitchY}
                        onChange={(e) => setAutoJointCustomVerticalSpacing(Number(e.target.value))}
                      />
                      <input
                        type="number"
                        min={Math.max(1, Number(joineryLayout.minPitchY.toFixed(decimalPlaces)))}
                        max={Math.max(Number(joineryLayout.minPitchY.toFixed(decimalPlaces)) + 1, Number(joineryLayout.maxPitchY.toFixed(decimalPlaces)) + 10)}
                        step={0.5}
                        value={Number(joineryLayout.effPitchY.toFixed(decimalPlaces))}
                        onChange={(e) => setAutoJointCustomVerticalSpacing(Math.max(1, Number(e.target.value) || 1))}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Horizontal Position / Shift (Left / Right across the face) */}
            {autoJointShape !== 5 && joineryLayout && joineryLayout.maxHorizontalShift > 0.2 && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <span className="field-label" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>
                    Horizontal Position (Left ⇤ / Right ⇥)
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontSize: 11, fontWeight: 600, color: autoJointHorizontalOffset === 0 ? "#64748b" : "#00a7a5" }}>
                      {autoJointHorizontalOffset > 0 ? `+${autoJointHorizontalOffset.toFixed(decimalPlaces)} mm` : (autoJointHorizontalOffset < 0 ? `${autoJointHorizontalOffset.toFixed(decimalPlaces)} mm` : "Centered (0 mm)")}
                    </span>
                    {autoJointHorizontalOffset !== 0 && (
                      <button
                        type="button"
                        onClick={() => setAutoJointHorizontalOffset(0)}
                        style={{ fontSize: 9, padding: "1px 5px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 3, cursor: "pointer", color: "#64748b" }}
                        title="Reset to center of face"
                      >
                        Center
                      </button>
                    )}
                  </div>
                </div>
                <div className="pin-slider-row">
                  <input
                    type="range"
                    min={-Number(joineryLayout.maxHorizontalShift.toFixed(decimalPlaces))}
                    max={Number(joineryLayout.maxHorizontalShift.toFixed(decimalPlaces))}
                    step={0.5}
                    value={autoJointHorizontalOffset}
                    onChange={(e) => setAutoJointHorizontalOffset(Number(e.target.value))}
                  />
                  <input
                    type="number"
                    min={-Number(joineryLayout.maxHorizontalShift.toFixed(decimalPlaces))}
                    max={Number(joineryLayout.maxHorizontalShift.toFixed(decimalPlaces))}
                    step={0.5}
                    value={autoJointHorizontalOffset}
                    onChange={(e) => setAutoJointHorizontalOffset(Number(e.target.value) || 0)}
                  />
                </div>
              </div>
            )}

            {/* Vertical Position / Shift (Up ⤒ / Down ⤓) */}
            {autoJointShape !== 5 && joineryLayout && !(joineryLayout.maxVerticalShift > 0.2) && (
              <div style={{ marginBottom: 12, fontSize: 11, color: "#64748b" }}>
                Vertical Position: no room to move up or down on this {joineryLayout.wallHeight.toFixed(decimalPlaces)} mm face
                {autoJointShape === 0 ? " — shorten the Rail Length to free some." : " — use a smaller joint to free some."}
              </div>
            )}
            {autoJointShape !== 5 && joineryLayout && joineryLayout.maxVerticalShift > 0.2 && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <span className="field-label" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>
                    Vertical Position (Up ⤒ / Down ⤓)
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontSize: 11, fontWeight: 600, color: autoJointVerticalOffset === 0 ? "#64748b" : "#00a7a5" }}>
                      {autoJointVerticalOffset > 0 ? `+${autoJointVerticalOffset.toFixed(decimalPlaces)} mm (Up)` : (autoJointVerticalOffset < 0 ? `${autoJointVerticalOffset.toFixed(decimalPlaces)} mm (Down)` : "Centered (0 mm)")}
                    </span>
                    {autoJointVerticalOffset !== 0 && (
                      <button
                        type="button"
                        onClick={() => setAutoJointVerticalOffset(0)}
                        style={{ fontSize: 9, padding: "1px 5px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 3, cursor: "pointer", color: "#64748b" }}
                        title="Reset to center of face"
                      >
                        Center
                      </button>
                    )}
                  </div>
                </div>
                <div className="pin-slider-row">
                  <input
                    type="range"
                    min={-Number(joineryLayout.maxVerticalShift.toFixed(decimalPlaces))}
                    max={Number(joineryLayout.maxVerticalShift.toFixed(decimalPlaces))}
                    step={0.5}
                    value={autoJointVerticalOffset}
                    onChange={(e) => setAutoJointVerticalOffset(Number(e.target.value))}
                  />
                  <input
                    type="number"
                    min={-Number(joineryLayout.maxVerticalShift.toFixed(decimalPlaces))}
                    max={Number(joineryLayout.maxVerticalShift.toFixed(decimalPlaces))}
                    step={0.5}
                    value={autoJointVerticalOffset}
                    onChange={(e) => setAutoJointVerticalOffset(Number(e.target.value) || 0)}
                  />
                </div>
              </div>
            )}

            {/* A hinge belongs on a boundary edge of the touching face. */}
            {autoJointShape === 5 && (
              <div style={{ marginBottom: 12 }}>
                <span className="field-label" style={{ display: "block", marginBottom: 5, fontSize: 11, fontWeight: 600, color: "#475569" }}>
                  Hinge Edge
                </span>
                <div className="hinge-edge-grid">
                  {([
                    ["top", "↑", "Top edge"],
                    ["right", "→", "Right edge"],
                    ["bottom", "↓", "Bottom edge"],
                    ["left", "←", "Left edge"],
                  ] as const).map(([edge, arrow, label]) => (
                    <button
                      key={edge}
                      type="button"
                      className={`tolerance-card ${autoJointHingeEdge === edge ? "active" : ""}`}
                      onClick={() => setAutoJointHingeEdge(edge)}
                      title={`Place the hinge along the ${label.toLowerCase()} of the touching face`}
                    >
                      <span className="hinge-edge-arrow" aria-hidden="true">{arrow}</span>
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
                <p className="hint hinge-edge-hint">Choose any boundary of the touching face. The live preview shows which edge the label refers to in the current view.</p>
              </div>
            )}

            {/* Dovetail Alignment Style (Stopped vs Through) */}
            {autoJointShape === 0 && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
                  <span className="field-label" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>
                    Dovetail Alignment Style
                  </span>
                  {(!autoJointDovetailStopped || autoJointDovetailStopEnd !== 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setAutoJointDovetailStopped(true);
                        setAutoJointDovetailStopEnd(0);
                      }}
                      style={{ fontSize: 9, padding: "1px 5px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 3, cursor: "pointer", color: "#64748b" }}
                      title="Reset alignment style to default (Stopped at bottom)"
                    >
                      ↺ Default (Stopped)
                    </button>
                  )}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                  <button
                    type="button"
                    className={`tolerance-card ${autoJointDovetailStopped ? "active" : ""}`}
                    onClick={() => setAutoJointDovetailStopped(true)}
                    style={{ padding: "8px 6px", textAlign: "center" }}
                  >
                    <span style={{ fontWeight: 600, fontSize: 11 }}>Stopped (Align)</span>
                    <span style={{ fontSize: 9, opacity: 0.8 }}>Bottom stop shelf</span>
                  </button>
                  <button
                    type="button"
                    className={`tolerance-card ${!autoJointDovetailStopped ? "active" : ""}`}
                    onClick={() => setAutoJointDovetailStopped(false)}
                    style={{ padding: "8px 6px", textAlign: "center" }}
                  >
                    <span style={{ fontWeight: 600, fontSize: 11 }}>Through</span>
                    <span style={{ fontSize: 9, opacity: 0.8 }}>Continuous rail</span>
                  </button>
                </div>

                {autoJointDovetailStopped && (
                  <div style={{ marginTop: 8, display: "flex", gap: 6, alignItems: "center", justifyContent: "space-between" }}>
                    <span style={{ fontSize: 10, color: "#64748b" }}>Stop Shelf:</span>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button
                        type="button"
                        className={`pin-chip ${autoJointDovetailStopEnd === 0 ? "active" : ""}`}
                        onClick={() => setAutoJointDovetailStopEnd(0)}
                        style={{ fontSize: 10, padding: "3px 8px" }}
                        title="Dovetail enters from top and stops at bottom shelf"
                      >
                        Stop at Bottom ⤓
                      </button>
                      <button
                        type="button"
                        className={`pin-chip ${autoJointDovetailStopEnd === 1 ? "active" : ""}`}
                        onClick={() => setAutoJointDovetailStopEnd(1)}
                        style={{ fontSize: 10, padding: "3px 8px" }}
                        title="Dovetail enters from bottom and stops at top shelf"
                      >
                        Stop at Top ⤒
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Dimensions & Depth Settings */}
            <div style={{ marginBottom: 12, padding: "10px", background: "#f8fafc", borderRadius: "8px", border: "1px solid #e2e8f0" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: "#334155", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                  Joint Dimensions & Depth
                </span>
                {(autoJointCustomLength !== null || autoJointCustomSize !== null || autoJointCustomThickness !== null || autoJointCustomHeight !== null || autoJointCustomTaper !== null || autoJointCustomSpacing !== null) && (
                  <button
                    type="button"
                    onClick={() => {
                      setAutoJointCustomLength(null);
                      setAutoJointCustomSize(null);
                      setAutoJointCustomThickness(null);
                      setAutoJointCustomHeight(null);
                      setAutoJointCustomTaper(null);
                      setAutoJointCustomSpacing(null);
                    }}
                    style={{ fontSize: 9, padding: "2px 6px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 4, cursor: "pointer", color: "#334155", fontWeight: 600 }}
                    title="Reset all dimensions to auto-calculated defaults"
                  >
                    ↺ Reset Dimensions
                  </button>
                )}
              </div>
              {joineryLayout.materialDepth !== undefined && joineryLayout.materialDepth >= 1.0 && (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 10, color: "#64748b", marginBottom: 8, padding: "3px 6px", background: "#f1f5f9", borderRadius: 4, border: "1px solid #e2e8f0" }}>
                  <span>Material Wall:</span>
                  <span>
                    <strong>{joineryLayout.materialDepth.toFixed(decimalPlaces)} mm</strong>
                    {joineryLayout.maxSafeDepth < joineryLayout.materialDepth && (
                      <span style={{ color: "#00a7a5", marginLeft: 6, fontWeight: 600 }}>
                        (Safe: ≤ {joineryLayout.maxSafeDepth.toFixed(decimalPlaces)} mm)
                      </span>
                    )}
                  </span>
                </div>
              )}

              {/* Festool Domino Presets Dropdown */}
              {autoJointShape === 3 && (
                <div style={{ marginBottom: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                    <span className="field-label" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>
                      Domino Standard Size
                    </span>
                    <span style={{ fontSize: 11, fontWeight: 600, color: "#00a7a5" }}>
                      {joineryLayout.effThickness} × {joineryLayout.effWidth} mm
                    </span>
                  </div>
                  <select
                    className="unit-select"
                    style={{
                      width: "100%",
                      padding: "6px 8px",
                      fontSize: 12,
                      fontWeight: 600,
                      borderRadius: 6,
                      border: "1px solid #cbd5e1",
                      background: "#ffffff",
                      color: "#1e293b",
                      cursor: "pointer",
                    }}
                    value={(() => {
                      const allDominoSizes = [
                        { key: "4x20", t: 4, w: 17, l: 10 },
                        { key: "5x30", t: 5, w: 19, l: 15 },
                        { key: "6x40", t: 6, w: 20, l: 20 },
                        { key: "8x40", t: 8, w: 22, l: 20 },
                        { key: "8x50", t: 8, w: 22, l: 25 },
                        { key: "10x50", t: 10, w: 24, l: 25 },
                        { key: "8x80", t: 8, w: 22, l: 40 },
                        { key: "10x80", t: 10, w: 24, l: 40 },
                        { key: "8x100", t: 8, w: 22, l: 50 },
                        { key: "10x100", t: 10, w: 24, l: 50 },
                        { key: "12x100", t: 12, w: 26, l: 50 },
                        { key: "14x100", t: 14, w: 28, l: 50 },
                        { key: "12x140", t: 12, w: 26, l: 70 },
                        { key: "14x140", t: 14, w: 28, l: 70 },
                      ];
                      const matched = allDominoSizes.find(
                        (d) =>
                          Math.abs(joineryLayout.effThickness - d.t) < 0.1 &&
                          Math.abs(joineryLayout.effWidth - d.w) < 0.1 &&
                          Math.abs(joineryLayout.effLength - d.l) < 0.1
                      );
                      return matched ? matched.key : "custom";
                    })()}
                    onChange={(e) => {
                      const sizeMap: Record<string, { t: number; w: number; l: number }> = {
                        "4x20": { t: 4, w: 17, l: 10 },
                        "5x30": { t: 5, w: 19, l: 15 },
                        "6x40": { t: 6, w: 20, l: 20 },
                        "8x40": { t: 8, w: 22, l: 20 },
                        "8x50": { t: 8, w: 22, l: 25 },
                        "10x50": { t: 10, w: 24, l: 25 },
                        "8x80": { t: 8, w: 22, l: 40 },
                        "10x80": { t: 10, w: 24, l: 40 },
                        "8x100": { t: 8, w: 22, l: 50 },
                        "10x100": { t: 10, w: 24, l: 50 },
                        "12x100": { t: 12, w: 26, l: 50 },
                        "14x100": { t: 14, w: 28, l: 50 },
                        "12x140": { t: 12, w: 26, l: 70 },
                        "14x140": { t: 14, w: 28, l: 70 },
                      };
                      const found = sizeMap[e.target.value];
                      if (found) {
                        setAutoJointCustomThickness(found.t);
                        setAutoJointCustomSize(found.w);
                        setAutoJointCustomLength(found.l);
                      }
                    }}
                  >
                    <optgroup label="DOMINO DF 500">
                      <option value="4x20">D 4 × 20 mm (Plunge: 10mm)</option>
                      <option value="5x30">D 5 × 30 mm (Plunge: 15mm)</option>
                      <option value="6x40">D 6 × 40 mm (Plunge: 20mm)</option>
                      <option value="8x40">D 8 × 40 mm (Plunge: 20mm)</option>
                      <option value="8x50">D 8 × 50 mm (Plunge: 25mm)</option>
                      <option value="10x50">D 10 × 50 mm (Plunge: 25mm)</option>
                    </optgroup>
                    <optgroup label="DOMINO XL DF 700">
                      <option value="8x80">D 8 × 80 mm (Plunge: 40mm)</option>
                      <option value="10x80">D 10 × 80 mm (Plunge: 40mm)</option>
                      <option value="8x100">D 8 × 100 mm (Plunge: 50mm)</option>
                      <option value="10x100">D 10 × 100 mm (Plunge: 50mm)</option>
                      <option value="12x100">D 12 × 100 mm (Plunge: 50mm)</option>
                      <option value="14x100">D 14 × 100 mm (Plunge: 50mm)</option>
                      <option value="12x140">D 12 × 140 mm (Plunge: 70mm)</option>
                      <option value="14x140">D 14 × 140 mm (Plunge: 70mm)</option>
                    </optgroup>
                    <option value="custom">Custom Dimensions</option>
                  </select>
                </div>
              )}

              {/* 1. Depth / Length Slider & Input (for all shapes except Hinge which uses wallHeight) */}
              {autoJointShape !== 5 && (
                <div style={{ marginBottom: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                      <span className="field-label" style={{ fontSize: 11, color: "#475569" }}>
                        {autoJointShape === 0 ? "Rail Length" : (autoJointShape === 3 ? "Mortise Plunge Depth" : "Hole / Pin Depth")}
                      </span>
                      {autoJointCustomLength !== null && (
                        <button
                          type="button"
                          onClick={() => setAutoJointCustomLength(null)}
                          style={{ fontSize: 9, padding: "1px 5px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 3, cursor: "pointer", color: "#64748b" }}
                          title={`Reset to auto calculated ${joineryLayout.autoLength.toFixed(decimalPlaces)} mm`}
                        >
                          ↺ Auto ({joineryLayout.autoLength.toFixed(decimalPlaces)}mm)
                        </button>
                      )}
                    </div>
                    <span style={{ fontSize: 11, fontWeight: 600, color: joineryLayout.isPunchThrough ? "#dc2626" : "#00a7a5" }}>
                      {joineryLayout.effLength.toFixed(decimalPlaces)} mm
                    </span>
                  </div>
                  <div className="pin-slider-row" style={{ marginBottom: 2 }}>
                    <input
                      type="range"
                      min={0.8}
                      max={Math.max(20, Math.round((joineryLayout.materialDepth ?? 20) * 1.5))}
                      step={0.2}
                      value={joineryLayout.effLength}
                      onChange={(e) => setAutoJointCustomLength(Number(e.target.value))}
                    />
                    <input
                      type="number"
                      min={0.5}
                      max={60}
                      step={0.2}
                      value={Number(joineryLayout.effLength.toFixed(decimalPlaces))}
                      onChange={(e) => setAutoJointCustomLength(Math.max(0.5, Number(e.target.value) || 1.0))}
                    />
                  </div>
                  {joineryLayout.isPunchThrough && (
                    <div style={{ fontSize: 10, color: "#dc2626", fontWeight: 600, marginTop: 4, display: "flex", alignItems: "center", justifyContent: "space-between", background: "#fef2f2", padding: "4px 6px", borderRadius: 4, border: "1px solid #fecaca" }}>
                      <span>⚠️ Hole punches through back wall!</span>
                      {joineryLayout.materialDepth !== undefined && joineryLayout.maxSafeDepth < joineryLayout.materialDepth && (
                        <button
                          type="button"
                          onClick={() => setAutoJointCustomLength(Number(joineryLayout.maxSafeDepth.toFixed(decimalPlaces)))}
                          style={{ background: "#fee2e2", border: "1px solid #fca5a5", color: "#991b1b", padding: "2px 6px", borderRadius: 4, cursor: "pointer", fontSize: 10, fontWeight: 600 }}
                        >
                          Set Safe {joineryLayout.maxSafeDepth.toFixed(decimalPlaces)}mm
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 2. Diameter / Width */}
              <div style={{ marginBottom: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <span className="field-label" style={{ fontSize: 11, color: "#475569" }}>
                      {autoJointShape === 1 || autoJointShape === 6 ? "Pin Diameter" : (autoJointShape === 5 ? "Knuckle Diameter" : (autoJointShape === 0 ? "Dovetail Base Width" : (autoJointShape === 3 ? "Domino Pocket Width" : "Joint Width")))}
                    </span>
                    {autoJointCustomSize !== null && (
                      <button
                        type="button"
                        onClick={() => setAutoJointCustomSize(null)}
                        style={{ fontSize: 9, padding: "1px 5px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 3, cursor: "pointer", color: "#64748b" }}
                        title={`Reset to auto calculated ${(autoJointShape === 1 || autoJointShape === 5 || autoJointShape === 6 ? joineryLayout.autoRadius * 2 : joineryLayout.autoWidth).toFixed(decimalPlaces)} mm`}
                      >
                        ↺ Auto ({(autoJointShape === 1 || autoJointShape === 5 || autoJointShape === 6 ? joineryLayout.autoRadius * 2 : joineryLayout.autoWidth).toFixed(decimalPlaces)}mm)
                      </button>
                    )}
                  </div>
                  <span style={{ fontSize: 11, fontWeight: 600, color: "#00a7a5" }}>
                    {(autoJointShape === 1 || autoJointShape === 5 || autoJointShape === 6 ? joineryLayout.effRadius * 2 : joineryLayout.effWidth).toFixed(decimalPlaces)} mm
                  </span>
                </div>
                <div className="pin-slider-row" style={{ marginBottom: 2 }}>
                  <input
                    type="range"
                    min={1.5}
                    max={Math.max(20, Math.round(joineryLayout.minWallDim * 0.9))}
                    step={0.5}
                    value={autoJointShape === 1 || autoJointShape === 5 || autoJointShape === 6 ? joineryLayout.effRadius * 2 : joineryLayout.effWidth}
                    onChange={(e) => setAutoJointCustomSize(Number(e.target.value))}
                  />
                  <input
                    type="number"
                    min={1.0}
                    max={50}
                    step={0.5}
                    value={Number((autoJointShape === 1 || autoJointShape === 5 || autoJointShape === 6 ? joineryLayout.effRadius * 2 : joineryLayout.effWidth).toFixed(decimalPlaces))}
                    onChange={(e) => setAutoJointCustomSize(Math.max(1.0, Number(e.target.value) || 1.0))}
                  />
                </div>
              </div>

              {/* 3. Thickness (for Domino / Tenon) */}
              {autoJointShape === 3 && (
                <div style={{ marginBottom: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                      <span className="field-label" style={{ fontSize: 11, color: "#475569" }}>
                        Domino Thickness
                      </span>
                      {autoJointCustomThickness !== null && (
                        <button
                          type="button"
                          onClick={() => setAutoJointCustomThickness(null)}
                          style={{ fontSize: 9, padding: "1px 5px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 3, cursor: "pointer", color: "#64748b" }}
                          title={`Reset to auto calculated ${joineryLayout.autoThickness.toFixed(decimalPlaces)} mm`}
                        >
                          ↺ Auto ({joineryLayout.autoThickness.toFixed(decimalPlaces)}mm)
                        </button>
                      )}
                    </div>
                    <span style={{ fontSize: 11, fontWeight: 600, color: "#00a7a5" }}>
                      {joineryLayout.effThickness.toFixed(decimalPlaces)} mm
                    </span>
                  </div>
                  <div className="pin-slider-row" style={{ marginBottom: 2 }}>
                    <input
                      type="range"
                      min={1.0}
                      max={Math.max(12, Math.round(joineryLayout.minWallDim * 0.6))}
                      step={0.2}
                      value={joineryLayout.effThickness}
                      onChange={(e) => setAutoJointCustomThickness(Number(e.target.value))}
                    />
                    <input
                      type="number"
                      min={0.8}
                      max={30}
                      step={0.2}
                      value={Number(joineryLayout.effThickness.toFixed(decimalPlaces))}
                      onChange={(e) => setAutoJointCustomThickness(Math.max(0.8, Number(e.target.value) || 1.0))}
                    />
                  </div>
                </div>
              )}

              {/* 4. Dovetail Flare Depth / Snap Bead Height */}
              {(autoJointShape === 0 || autoJointShape === 6) && (
                <div style={{ marginBottom: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                      <span className="field-label" style={{ fontSize: 11, color: "#475569" }}>
                        {autoJointShape === 0 ? "Flare Depth (Height)" : "Snap Bead Height"}
                      </span>
                      {autoJointCustomHeight !== null && (
                        <button
                          type="button"
                          onClick={() => setAutoJointCustomHeight(null)}
                          style={{ fontSize: 9, padding: "1px 5px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 3, cursor: "pointer", color: "#64748b" }}
                          title={`Reset to auto calculated ${joineryLayout.autoHeight.toFixed(decimalPlaces)} mm`}
                        >
                          ↺ Auto ({joineryLayout.autoHeight.toFixed(decimalPlaces)}mm)
                        </button>
                      )}
                    </div>
                    <span style={{ fontSize: 11, fontWeight: 600, color: "#00a7a5" }}>
                      {joineryLayout.effHeight.toFixed(decimalPlaces)} mm
                    </span>
                  </div>
                  <div className="pin-slider-row" style={{ marginBottom: 2 }}>
                    <input
                      type="range"
                      min={0.5}
                      max={autoJointShape === 0 ? 12 : 4}
                      step={0.2}
                      value={joineryLayout.effHeight}
                      onChange={(e) => setAutoJointCustomHeight(Number(e.target.value))}
                    />
                    <input
                      type="number"
                      min={0.4}
                      max={20}
                      step={0.2}
                      value={Number(joineryLayout.effHeight.toFixed(decimalPlaces))}
                      onChange={(e) => setAutoJointCustomHeight(Math.max(0.4, Number(e.target.value) || 0.5))}
                    />
                  </div>
                </div>
              )}

              {/* 5. Dovetail Taper Angle */}
              {autoJointShape === 0 && (
                <div style={{ marginBottom: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                      <span className="field-label" style={{ fontSize: 11, color: "#475569" }}>
                        Dovetail Taper Angle
                      </span>
                      {autoJointCustomTaper !== null && (
                        <button
                          type="button"
                          onClick={() => setAutoJointCustomTaper(null)}
                          style={{ fontSize: 9, padding: "1px 5px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 3, cursor: "pointer", color: "#64748b" }}
                          title="Reset to default 20° taper angle"
                        >
                          ↺ Default (20°)
                        </button>
                      )}
                    </div>
                    <span style={{ fontSize: 11, fontWeight: 600, color: "#00a7a5" }}>
                      {joineryLayout.effTaper}°
                    </span>
                  </div>
                  <div className="pin-slider-row" style={{ marginBottom: 2 }}>
                    <input
                      type="range"
                      min={5}
                      max={40}
                      step={1}
                      value={joineryLayout.effTaper}
                      onChange={(e) => setAutoJointCustomTaper(Number(e.target.value))}
                    />
                    <input
                      type="number"
                      min={2}
                      max={45}
                      step={1}
                      value={joineryLayout.effTaper}
                      onChange={(e) => setAutoJointCustomTaper(Math.max(2, Math.min(45, Number(e.target.value) || 20)))}
                    />
                  </div>
                </div>
              )}

              {/* 6. Knuckle Smoothness (for Hinge) */}
              {autoJointShape === 5 && (
                <div style={{ marginBottom: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                      <span className="field-label" style={{ fontSize: 11, color: "#475569" }}>
                        Knuckle Smoothness (Roundness)
                      </span>
                      {autoJointHingeSides !== 64 && (
                        <button
                          type="button"
                          onClick={() => setAutoJointHingeSides(64)}
                          style={{ fontSize: 9, padding: "1px 5px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 3, cursor: "pointer", color: "#64748b" }}
                          title="Reset to default 64 facets"
                        >
                          ↺ Default (64)
                        </button>
                      )}
                    </div>
                    <span style={{ fontSize: 11, fontWeight: 600, color: "#00a7a5" }}>
                      {autoJointHingeSides} facets
                    </span>
                  </div>
                  <div className="pin-slider-row" style={{ marginBottom: 2 }}>
                    <input
                      type="range"
                      min={16}
                      max={96}
                      step={4}
                      value={autoJointHingeSides}
                      onChange={(e) => setAutoJointHingeSides(Number(e.target.value))}
                    />
                    <input
                      type="number"
                      min={16}
                      max={96}
                      step={4}
                      value={autoJointHingeSides}
                      onChange={(e) => setAutoJointHingeSides(Math.max(16, Math.min(96, Number(e.target.value) || 64)))}
                    />
                  </div>
                </div>
              )}

              {/* Auto Reset Button */}
              {(autoJointCustomLength !== null || autoJointCustomSize !== null || autoJointCustomThickness !== null || autoJointCustomHeight !== null || autoJointCustomTaper !== null || autoJointCustomSpacing !== null) && (
                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
                  <button
                    type="button"
                    onClick={() => {
                      setAutoJointCustomLength(null);
                      setAutoJointCustomSize(null);
                      setAutoJointCustomThickness(null);
                      setAutoJointCustomHeight(null);
                      setAutoJointCustomTaper(null);
                      setAutoJointCustomSpacing(null);
                    }}
                    style={{ fontSize: 10, padding: "3px 8px", background: "#e2e8f0", border: "none", borderRadius: 4, cursor: "pointer", color: "#475569" }}
                  >
                    ↺ Reset All Dimensions
                  </button>
                </div>
              )}
            </div>

            {/* Fit Tolerance (3 visual icon cards) */}
            <div style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
                <span className="field-label" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>
                  Fit Tolerance (Clearance)
                </span>
                {autoJointClearance !== 0.15 && (
                  <button
                    type="button"
                    onClick={() => setAutoJointClearance(0.15)}
                    style={{ fontSize: 9, padding: "1px 5px", background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: 3, cursor: "pointer", color: "#64748b" }}
                    title="Reset to default standard tolerance (0.15 mm)"
                  >
                    ↺ Default (0.15mm)
                  </button>
                )}
              </div>
              <div className="tolerance-grid">
                {[
                  { val: 0.08, label: "Tight", mm: "0.08 mm", icon: <ToleranceTightIcon /> },
                  { val: 0.15, label: "Standard", mm: "0.15 mm", icon: <ToleranceStandardIcon /> },
                  { val: 0.22, label: "Loose", mm: "0.22 mm", icon: <ToleranceLooseIcon /> },
                ].map((item) => (
                  <button
                    key={item.val}
                    type="button"
                    className={`tolerance-card ${autoJointClearance === item.val ? "active" : ""}`}
                    onClick={() => setAutoJointClearance(item.val)}
                  >
                    {item.icon}
                    <span style={{ fontWeight: 600 }}>{item.label}</span>
                    <span style={{ fontSize: 9, opacity: 0.8 }}>{item.mm}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Warning if surface is too small */}
            {joineryLayout.warning && (
              <div className="joinery-warning">
                <span>⚠️</span>
                <span>{joineryLayout.warning}</span>
              </div>
            )}

            {/* Action buttons */}
            <div className="joinery-actions">
              <button
                type="button"
                onClick={() => setToolMode("select")}
                style={{ background: "#f1f5f9", border: "1px solid #cbd5e1", color: "#475569" }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={!joineryLayout.isValid}
                onClick={addConnectorJoint}
                style={{
                  fontWeight: 700,
                  ...(joineryLayout.isPunchThrough ? { background: "#d97706", borderColor: "#b45309" } : {}),
                }}
                title={joineryLayout.isPunchThrough ? "Warning: Hole will punch through back wall" : undefined}
              >
                {joineryLayout.isPunchThrough
                  ? "⚠️ Apply (Through-Hole)"
                  : autoJointStyle === "both_holes" && (autoJointShape === 3 || autoJointShape === 1 || autoJointShape === 2)
                    ? "⚡ Apply Mortises (Both Sides)"
                    : "⚡ Apply Joint"}
              </button>
            </div>
          </section>
        )}

        {/* When 2 touching pieces are selected but joinery tool is not open yet: clean launch button */}
        {selectedIds.length === 2 && connectorSeam && toolMode !== "join" && !spacingOpen && (
          <section className="tool-section connector-section">
            <div className="joinery-launch-bar">
              <button
                type="button"
                className="primary joinery-launch-btn"
                onClick={() => setToolMode("join")}
              >
                <JoineryToolIcon /> Join Pieces... (J)
              </button>
              <p className="hint" style={{ marginTop: 6, fontSize: 10 }}>
                Faces touch. Click or press J to configure alignment pins, tenons, or dovetail with live 3D preview.
              </p>
            </div>
          </section>
        )}

        {/* When 2 pieces are selected but don't touch at a flat face */}
        {selectedIds.length === 2 && !connectorSeam && !spacingOpen && (
          <section className="tool-section connector-section paused" aria-disabled="true">
            <div className="panel-heading compact">
              <div>
                <h1>Join pieces</h1>
                <p>Pieces must touch at a flat face</p>
              </div>
            </div>
            <div style={{ padding: "4px 0", color: "#6e8290", fontSize: 11 }}>
              <p className="hint">Tip: Use the Exact Spacing tool in the toolbar with Gap = 0 to snap them flush.</p>
            </div>
          </section>
        )}

        {selectedIds.length === 2 && toolMode !== "join" && spacingOpen && spacingSelection && (
        <section className="tool-section spacing-section">
          <SpacingPanel
            fixedName={spacingSelection.fixedNode.name}
            movingName={spacingSelection.movingNode.name}
            onSwap={() => setSpacingSwapped(v => !v)}
            onApply={applyGap}
            onPreview={previewSpacing}
          />
        </section>
        )}
          </div>
        )}

      </aside>

      <HomePage
        onImportSavedFile={chooseSavedImport}
        open={homeOpen}
        onClose={() => setHomeOpen(false)}
        onNewDesign={newFromHome}
        thumbVersion={thumbVersion}
        onProjectLoadStart={(name) => {
          setError(null);
          setFileOperation({
            label: `Opening ${name}`,
            startedAt: Date.now(),
            waitingForScene: false,
            sawSceneBusy: false,
          });
        }}
        onProjectLoadApplied={() => {
          setFileOperation((current) => current ? { ...current, waitingForScene: true } : null);
        }}
        onProjectLoadFailed={() => setFileOperation(null)}
      />

      <SavedFileImportDialog open={savedImportOpen} initialId={savedImportId} projectName={projectName}
        currentProjectId={currentProjectId} projects={useDoc.getState().projects}
        folders={useDoc.getState().folders} onClose={() => setSavedImportOpen(false)} onImport={importSavedAttachment}
        onImportDesign={importSavedDesign}
        onBrowse={() => { setSavedImportOpen(false); importInputRef.current?.click(); }} />

      <VersionHistoryDialog open={historyOpen} projectId={currentProjectId} onClose={() => setHistoryOpen(false)} />
      {confirmDialog}
      {locateOpen && (
        <MissingFilesDialog
          files={missingFileList}
          objectCount={missingFileIds?.size ?? 0}
          onDeleteObjects={() => {
            useDoc.getState().removeNodesDeep([...(missingFileIds ?? [])]);
            setFilesNonce((n) => n + 1);
          }}
          onClose={() => setLocateOpen(false)}
          onRelinked={() => {
            setFilesNonce((n) => n + 1);
            // The design now has files Drive may not: queue it so they are uploaded too.
            driveHooks.onProjectChanged?.(useDoc.getState().currentProjectId);
          }}
        />
      )}
      <SaveDialog
        open={saveDialogOpen}
        name={projectName}
        onClose={() => setSaveDialogOpen(false)}
        onSave={(name, location) => {
          if (name !== projectName) renameProject(name);
          saveCurrentTo(location);
          const shot = useDoc.getState().nodes.length && sceneIsComplete() ? sceneRef.current?.captureThumbnail() : null;
          if (shot) saveThumbnail(useDoc.getState().currentProjectId, shot);
          setSaveDialogOpen(false);
        }}
      />

      <SettingsModal
        viewportQuality={viewportQuality}
        onViewportQuality={setViewportQuality}
        open={settingsOpen}
        unit={displayUnit}
        decimals={decimalPlaces}
        appearance={appearance}
        plateVisible={plateVisible}
        plateInfinite={plateInfinite}
        viewCubeVisible={viewCubeVisible}
        plateSize={plateSize}
        snapToGrid={gridSnapEnabled}
        snapToObjects={snapEnabled}
        showSelectedCollisionContacts={showSelectedCollisionContacts}
        showCutterGhost={showCutterGhost}
        collisionHighlightStyle={collisionHighlightStyle}
        randomNewObjectColors={randomNewObjectColors}
        hideAllLines={hideAllLines}
        onUnit={setDisplayUnit}
        onDecimals={setDecimalPlaces}
        onAppearance={setAppearance}
        onPlateVisible={setPlateVisible}
        onPlateInfinite={setPlateInfinite}
        onViewCubeVisible={setViewCubeVisible}
        onPlateSize={setPlateSize}
        onSnapToGrid={setGridSnapEnabled}
        onSnapToObjects={setSnapEnabled}
        onShowSelectedCollisionContacts={setShowSelectedCollisionContacts}
        onShowCutterGhost={setShowCutterGhost}
        onCollisionHighlightStyle={setCollisionHighlightStyle}
        onRandomNewObjectColors={setRandomNewObjectColors}
        onHideAllLines={setHideAllLines}
        onClose={() => setSettingsOpen(false)}
        getFps={() => sceneRef.current?.getFps() ?? null}
      />

      <NewDesignModal
        open={newDesignPromptOpen}
        projectName={projectName}
        objectCount={nodes.length}
        onSaveFirst={() => { void exportBackup().then((done) => { if (done) createNewDesign(); }); }}
        onContinue={createNewDesign}
        onClose={() => setNewDesignPromptOpen(false)}
      />
      <ExportModal
        open={exportModalOpen}
        quality={exportQuality}
        format={exportFormat}
        exporting={exporting}
        readyExportUrl={readyExportUrl}
        selectedCount={selectedIds.length}
        onQuality={setExportQuality}
        onFormat={setExportFormat}
        onExport={exportSTL}
        onClose={() => setExportModalOpen(false)}
      />

      <BlueprintModal
        open={blueprintOpen}
        captureGeometry={() => sceneRef.current?.captureBlueprintGeometry() ?? []}
        projectName={projectName}
        nodes={nodes}
        parts={parts}
        onClose={() => setBlueprintOpen(false)}
      />

      {pendingSvg && (
        <SvgImportModal
          isOpen={true}
          fileName={pendingSvg.file.name}
          initialWidth={pendingSvg.art.width}
          initialHeight={pendingSvg.art.height}
          rawWidth={pendingSvg.art.rawWidth}
          rawHeight={pendingSvg.art.rawHeight}
          detectedPreset={pendingSvg.art.unitPreset}
          onClose={() => setPendingSvg(null)}
          onImport={confirmSvgImport}
        />
      )}
      {pathPatternSource && <PathPatternPanel source={pathPatternSource} nodes={nodes} unit={displayUnit} decimals={decimalPlaces}
        onPreview={previewPathPattern} onClose={() => {previewPathPattern([]);setPathPatternSource(null);}}
        onApply={placements => {previewPathPattern([]);useDoc.getState().createPathPattern(pathPatternSource.id,placements);setPathPatternSource(null);}} />}
      {sketchSession && (
        <SketchEditor
          title={sketchSession.title}
          applyLabel={sketchSession.nodeId ? "Update" : undefined}
          initialShape={sketchSession.shape}
          initial={sketchSession.sketch}
          initialDepth={sketchSession.depth}
          guides={sketchSession.guides}
          objectOutline={sketchOutline}
          objectTriangles={sketchTriangles}
          displayUnit={displayUnit}
          decimals={decimalPlaces}
          onCancel={() => setSketchSession(null)}
          onApply={(sketch, depth, shape) => {
            const params = {
              depth,
              revolve: shape.revolve ? 1 : 0,
              revolveAngle: shape.angle,
              revolveAxis: shape.axis,
              standUpright: shape.upright ? 1 : 0,
            };
            // Stood up, a revolve is built with its axis along +Z resting on
            // z = 0, so it goes on the build plate unturned, at the spot the
            // sketch was started.
            const upright = shape.revolve && shape.upright;
            const plate = { position: [sketchSession.position[0], sketchSession.position[1], 0] as Vec3, rotation: [0, 0, 0] as Vec3 };
            if (sketchSession.nodeId) {
              setSketch(sketchSession.nodeId, sketch, params, upright ? plate : undefined);
            } else {
              addSketch(
                sketch,
                { ...params, curveSegments: sketchSession.curveSegments },
                upright ? plate.position : sketchSession.position,
                upright ? plate.rotation : sketchSession.rotation,
              );
            }
            setSketchSession(null);
          }}
        />
      )}
      {textModalOpen && textFonts && (
        <TextModal fonts={textFonts ?? []} onClose={() => setTextModalOpen(false)} onCreate={(config) => void createText(config)} onPickFile={() => textFontInputRef.current?.click()} />
      )}
      <FeedbackNotes />
    </div>
  );
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function timeAgo(then: number, now: number): string {
  const secs = Math.max(0, Math.round((now - then) / 1000));
  if (secs < 5) return "just now";
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.round(secs / 60);
  return mins < 60 ? `${mins}m ago` : `${Math.round(mins / 60)}h ago`;
}


import { binDefaults, hookDefaults, sideProfiles, wallStyles, containerShapes } from "../geometry/skadisBin";
export { TRI_BY_SIDES, TRI_BY_ANGLES, TRI_BY_SIDE_ANGLE } from "../geometry/triangle";
import { TRI_BY_SIDES, TRI_BY_ANGLES, TRI_BY_SIDE_ANGLE } from "../geometry/triangle";

export type PrimitiveKind =
  | "box"
  | "cylinder"
  | "sphere"
  | "cone"
  | "triangle"
  | "torus"
  | "pyramid"
  | "wedge"
  | "polygonPrism"
  | "hemisphere"
  | "capsule"
  | "tube"
  | "paraboloid"
  | "text"
  | "connector"
  | "threadedRod"
  | "threadedNut"
  | "star"
  | "gear"
  | "washer"
  | "bearing"
  | "tray"
  | "ellipsoid"
  | "spring"
  | "hinge"
  | "screwHole"
  | "domino"
  | "skadisPlug"
  | "skadisHook"
  | "skadisBin"
  | "sketch";

export interface ParamField {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  /** Present => render a dropdown instead of a slider. */
  options?: { value: number; label: string }[];
  /** Only show this field when another param holds one of these values. */
  showIf?: { key: string; oneOf: number[] };
  /** Appended to the numeric input label, e.g. "°". */
  suffix?: string;
  /** True hides the range slider, leaving just the number field. Set on
   *  precise structural dimensions (width, radius, thickness, …) — a
   *  drag-to-approximate slider actively fights typing an exact value a
   *  print needs to fit something, and a 1000mm-range track makes every
   *  pixel of drag worth several millimetres besides. Left on (the
   *  default) for a proportional/aesthetic parameter like corner radius or
   *  a triangle's angles, where dragging to see the shape update live is
   *  actually the point and being a fraction of a unit off rarely matters
   *  the way a structural dimension does. */
  noSlider?: boolean;
  /** Starts a new row of compact noSlider fields instead of joining the
   *  previous row (room for a lock button, or to pair up with the next field). */
  newRow?: boolean;
  /** Two such fields in a row share two equal columns, not three. */
  pairRow?: boolean;
  /** Multiplies the stored value for display and divides edited values before
   *  saving. Circular sizes use 2 so the UI speaks in measured diameters while
   *  existing documents and geometry continue storing radii. */
  displayScale?: number;
}

export interface PrimitiveDef {
  label: string;
  defaults: Record<string, number>;
  fields: ParamField[];
}

/** The smallest push/pull distance (mm) that counts as an edit. The kernel itself
 *  only ignores anything under a micron; this just keeps a stray click from
 *  building a no-op. */
export const MIN_PUSH_PULL_MM = 0.01;

const dim = (key: string, label: string, max = 1000): ParamField => ({
  key,
  label,
  min: 1,
  max,
  step: 0.5,
  noSlider: true,
});

const diam = (key: string, label: string, max = 1000): ParamField => ({
  key,
  label,
  min: 1,
  max,
  step: 0.5,
  noSlider: true,
  displayScale: 2,
});

/** Every non-empty combination of the Organizer Bin's finger cut-out flags. */
const ANY_FINGER_CUTOUT = Array.from({ length: 31 }, (_, i) => i + 1);
/** Every non-empty combination of the Organizer Bin's label tab sides. */
const ANY_LABEL_TAB = Array.from({ length: 15 }, (_, i) => i + 1);

const angle = (key: string, label: string, showIf?: ParamField["showIf"]): ParamField => ({
  key,
  label,
  min: 1,
  max: 178,
  step: 1,
  suffix: "°",
  showIf,
});

const onlyIn = (...modes: number[]) => ({ key: "mode", oneOf: modes });

export interface PrimitiveCategory {
  id: string;
  label: string;
  kinds: PrimitiveKind[];
}

export const PRIMITIVE_CATEGORIES: PrimitiveCategory[] = [
  {
    id: "basic",
    label: "Basic Shapes",
    kinds: ["box", "cylinder", "sphere", "cone", "triangle", "wedge", "pyramid"],
  },
  {
    id: "curved",
    label: "Curved & Revolved",
    kinds: ["hemisphere", "capsule", "ellipsoid", "paraboloid", "torus", "tube", "spring"],
  },
  {
    id: "profiles",
    label: "Profiles & Containers",
    kinds: ["polygonPrism", "star", "gear", "tray", "text"],
  },
  {
    id: "hardware",
    label: "Hardware & Fasteners",
    kinds: ["threadedRod", "threadedNut", "washer", "bearing", "hinge", "screwHole", "domino", "skadisPlug", "skadisHook", "skadisBin"],
  },
];

const hookFields: ParamField[] = [
  { ...dim("hookWidth", "Hook width", 4.8), min: 4, step: 0.05 },
  { ...dim("hookHeight", "Overall height", 14.5), min: 13, step: 0.1 },
  { ...dim("hookDrop", "Drop", 7), min: 5, step: 0.1 },
  { ...dim("lipThickness", "Lip thickness", 6), min: 3, step: 0.1 },
  { ...dim("roundedClearance", "Clearance", 1), min: 0, step: 0.01 },
];
const boardField = { ...dim("board", "Board thickness", 6), min: 4, step: 0.1 };
const patterned = { key: "pattern", oneOf: wallStyles.map((_, i) => i).slice(1) };
const repeating = { key: "pattern", oneOf: patterned.oneOf.slice(0, -1) };
const mounted = { key: "hookStyle", oneOf: [0, 1, 3] };
const divided = { key: "dividerLayout", oneOf: [1,2,3,4] };
const binChoice = (key: string, label: string, names: string[], showIf?: ParamField["showIf"]): ParamField =>
  ({ key, label, min: 0, max: names.length-1, step: 1, showIf,
    options: names.map((label, value) => ({ label, value })) });

export const PRIMITIVES: Record<PrimitiveKind, PrimitiveDef> = {
  box: {
    label: "Box",
    defaults: { width: 20, depth: 20, height: 20, fillet: 0, filletMode: 0 },
    fields: [
      dim("width", "Width"),
      dim("depth", "Depth"),
      dim("height", "Height"),
      { key: "fillet", label: "Corner radius", min: 0, max: 500, step: 0.5 },
      {
        key: "filletMode",
        label: "Round",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Side edges" },
          { value: 1, label: "Every edge" },
        ],
      },
    ],
  },
  cylinder: {
    label: "Cylinder",
    defaults: { radius: 10, height: 20, sides: 48, sideEdges: 0, topFillet: 0, bottomFillet: 0 },
    fields: [
      diam("radius", "Diameter"),
      dim("height", "Height"),
      { key: "sides", label: "Roundness", min: 8, max: 96, step: 1 },
      {
        key: "sideEdges",
        label: "Side lines",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Hidden" },
          { value: 1, label: "Shown" },
        ],
      },
      { key: "topFillet", label: "Top corner radius", min: 0, max: 500, step: 0.5 },
      { key: "bottomFillet", label: "Bottom corner radius", min: 0, max: 500, step: 0.5 },
    ],
  },
  sphere: {
    label: "Sphere",
    defaults: { radius: 10, surfaceSteps: 48, surfaceEdges: 0 },
    fields: [
      diam("radius", "Diameter"),
      { key: "surfaceSteps", label: "Surface steps", min: 8, max: 64, step: 1 },
      {
        key: "surfaceEdges", label: "Surface lines", min: 0, max: 1, step: 1,
        options: [{ value: 0, label: "Hidden" }, { value: 1, label: "Shown" }],
      },
    ],
  },
  cone: {
    label: "Cone",
    defaults: {
      bottomRadius: 10, topRadius: 0, height: 20, sides: 48, sideEdges: 0,
      topFillet: 0, bottomFillet: 0,
    },
    fields: [
      { key: "bottomRadius", label: "Bottom diameter", min: 0, max: 1000, step: 0.5, noSlider: true, displayScale: 2 },
      { key: "topRadius", label: "Top diameter", min: 0, max: 1000, step: 0.5, noSlider: true, displayScale: 2 },
      dim("height", "Height"),
      { key: "sides", label: "Roundness", min: 8, max: 96, step: 1 },
      {
        key: "sideEdges",
        label: "Side lines",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Hidden" },
          { value: 1, label: "Shown" },
        ],
      },
      { key: "topFillet", label: "Top corner radius", min: 0, max: 500, step: 0.5 },
      { key: "bottomFillet", label: "Bottom corner radius", min: 0, max: 500, step: 0.5 },
    ],
  },
  triangle: {
    label: "Triangle",
    // Defaults describe the same 30-40-50 right triangle in every mode, so
    // switching between them does not jump the shape around.
    defaults: {
      mode: TRI_BY_SIDES,
      base: 40,
      sideLeft: 30,
      sideRight: 50,
      // In TRI_BY_ANGLES these three always sum to 180; editing one rebalances
      // the others. In TRI_BY_SIDE_ANGLE only angleLeft is used, independently.
      angleLeft: 90,
      angleRight: 36.87,
      angleApex: 53.13,
      thickness: 5,
      leftFillet: 0,
      rightFillet: 0,
      apexFillet: 0,
      cornerSteps: 32,
      cornerEdges: 0,
    },
    fields: [
      {
        key: "mode",
        label: "Define by",
        min: 0,
        max: 2,
        step: 1,
        options: [
          { value: TRI_BY_SIDES, label: "Three sides" },
          { value: TRI_BY_SIDE_ANGLE, label: "Two sides + angle" },
          { value: TRI_BY_ANGLES, label: "Angles" },
        ],
      },
      dim("base", "Base"),
      { ...dim("sideLeft", "Left side"), showIf: onlyIn(TRI_BY_SIDES, TRI_BY_SIDE_ANGLE) },
      { ...dim("sideRight", "Right side"), showIf: onlyIn(TRI_BY_SIDES) },
      angle("angleLeft", "Angle between them", onlyIn(TRI_BY_SIDE_ANGLE)),
      angle("angleLeft", "Left corner", onlyIn(TRI_BY_ANGLES)),
      angle("angleRight", "Right corner", onlyIn(TRI_BY_ANGLES)),
      angle("angleApex", "Apex corner", onlyIn(TRI_BY_ANGLES)),
      dim("thickness", "Thickness"),
      { key: "leftFillet", label: "Left corner radius", min: 0, max: 500, step: 0.5 },
      { key: "rightFillet", label: "Right corner radius", min: 0, max: 500, step: 0.5 },
      { key: "apexFillet", label: "Apex corner radius", min: 0, max: 500, step: 0.5 },
      { key: "cornerSteps", label: "Corner steps", min: 1, max: 64, step: 1 },
      {
        key: "cornerEdges",
        label: "Corner lines",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Hidden" },
          { value: 1, label: "Shown" },
        ],
      },
    ],
  },
  torus: {
    label: "Torus",
    defaults: { radius: 15, tubeRadius: 5, ringSteps: 48, tubeSteps: 32, surfaceEdges: 0 },
    fields: [
      diam("radius", "Ring diameter"),
      diam("tubeRadius", "Tube diameter"),
      { key: "ringSteps", label: "Ring steps", min: 8, max: 128, step: 1 },
      { key: "tubeSteps", label: "Tube steps", min: 8, max: 128, step: 1 },
      {
        key: "surfaceEdges", label: "Surface lines", min: 0, max: 1, step: 1,
        options: [{ value: 0, label: "Hidden" }, { value: 1, label: "Shown" }],
      },
    ],
  },
  pyramid: {
    label: "Pyramid",
    defaults: {
      sides: 4, radius: 10, height: 20, sideEdges: 0,
      topFillet: 0, bottomFillet: 0, cornerSteps: 24,
    },
    fields: [
      { key: "sides", label: "Base sides", min: 3, max: 32, step: 1 },
      {
        key: "sideEdges",
        label: "Side lines",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Hidden" },
          { value: 1, label: "Shown" },
        ],
      },
      diam("radius", "Base diameter"),
      dim("height", "Height"),
      { key: "topFillet", label: "Top corner radius", min: 0, max: 500, step: 0.5 },
      { key: "bottomFillet", label: "Bottom corner radius", min: 0, max: 500, step: 0.5 },
      { key: "cornerSteps", label: "Corner steps", min: 1, max: 64, step: 1 },
    ],
  },
  wedge: {
    label: "Wedge",
    defaults: {
      width: 20, length: 20, height: 20,
      topFillet: 0, bottomFillet: 0, cornerSteps: 24, cornerEdges: 0,
    },
    fields: [
      dim("width", "Width"),
      dim("length", "Length"),
      dim("height", "Height"),
      { key: "topFillet", label: "Top corner radius", min: 0, max: 500, step: 0.5 },
      { key: "bottomFillet", label: "Bottom corner radius", min: 0, max: 500, step: 0.5 },
      { key: "cornerSteps", label: "Corner steps", min: 1, max: 64, step: 1 },
      {
        key: "cornerEdges", label: "Corner lines", min: 0, max: 1, step: 1,
        options: [{ value: 0, label: "Hidden" }, { value: 1, label: "Shown" }],
      },
    ],
  },
  polygonPrism: {
    label: "Polygon Prism",
    defaults: {
      sides: 6, radius: 10, height: 20, fillet: 0,
      topFillet: 0, bottomFillet: 0, cornerSteps: 24, cornerEdges: 0,
    },
    fields: [
      { key: "sides", label: "Base sides", min: 3, max: 32, step: 1 },
      diam("radius", "Base diameter"),
      dim("height", "Height"),
      { key: "fillet", label: "Side corner radius", min: 0, max: 500, step: 0.5 },
      { key: "topFillet", label: "Top corner radius", min: 0, max: 500, step: 0.5 },
      { key: "bottomFillet", label: "Bottom corner radius", min: 0, max: 500, step: 0.5 },
      { key: "cornerSteps", label: "Corner steps", min: 1, max: 64, step: 1 },
      {
        key: "cornerEdges", label: "Corner lines", min: 0, max: 1, step: 1,
        options: [{ value: 0, label: "Hidden" }, { value: 1, label: "Shown" }],
      },
    ],
  },
  hemisphere: {
    label: "Dome",
    defaults: { radius: 10, bottomFillet: 0, surfaceSteps: 24, surfaceEdges: 0 },
    fields: [
      diam("radius", "Diameter"),
      { key: "bottomFillet", label: "Bottom corner radius", min: 0, max: 500, step: 0.5 },
      { key: "surfaceSteps", label: "Surface steps", min: 4, max: 64, step: 1 },
      {
        key: "surfaceEdges", label: "Corner lines", min: 0, max: 1, step: 1,
        options: [{ value: 0, label: "Hidden" }, { value: 1, label: "Shown" }],
      },
    ],
  },
  capsule: {
    label: "Capsule",
    defaults: { radius: 5, height: 20, surfaceSteps: 48, surfaceEdges: 0 },
    fields: [
      diam("radius", "Diameter"),
      dim("height", "Height"),
      { key: "surfaceSteps", label: "Surface steps", min: 8, max: 64, step: 1 },
      {
        key: "surfaceEdges", label: "Surface lines", min: 0, max: 1, step: 1,
        options: [{ value: 0, label: "Hidden" }, { value: 1, label: "Shown" }],
      },
    ],
  },
  tube: {
    label: "Tube",
    defaults: {
      radius: 15, wallThickness: 3, height: 10, sides: 32, bevel: 0,
      outerTopFillet: 0, outerBottomFillet: 0, innerTopFillet: 0, innerBottomFillet: 0,
      cornerEdges: 0,
      // radiusY 0 = "same as radius" (a round tube); wallGrows is the padlock
      // beside Wall thickness (0 = locked, the wall stays when resized).
      radiusY: 0, wallGrows: 0,
      // 0 = the diameter fields measure the outside, 1 = the hole.
      diameterMode: 0,
    },
    fields: [
      { ...diam("radius", "Outer diameter X"), pairRow: true },
      { ...diam("radiusY", "Outer diameter Y"), pairRow: true },
      { key: "wallThickness", label: "Wall thickness", min: 0.1, max: 1000, step: 0.1, noSlider: true, newRow: true, pairRow: true },
      { ...dim("height", "Height"), pairRow: true },
      { key: "sides", label: "Sides", min: 3, max: 64, step: 1 },
      { key: "outerTopFillet", label: "Outer top corner radius", min: 0, max: 100, step: 0.25 },
      { key: "innerTopFillet", label: "Inner top corner radius", min: 0, max: 100, step: 0.25 },
      { key: "outerBottomFillet", label: "Outer bottom corner radius", min: 0, max: 100, step: 0.25 },
      { key: "innerBottomFillet", label: "Inner bottom corner radius", min: 0, max: 100, step: 0.25 },
      {
        key: "cornerEdges", label: "Corner lines", min: 0, max: 1, step: 1,
        options: [{ value: 0, label: "Hidden" }, { value: 1, label: "Shown" }],
      },
    ],
  },
  paraboloid: {
    label: "Paraboloid",
    defaults: { radius: 10, height: 20, bottomFillet: 0, surfaceSteps: 32, surfaceEdges: 0 },
    fields: [
      diam("radius", "Diameter"),
      dim("height", "Height"),
      { key: "bottomFillet", label: "Bottom corner radius", min: 0, max: 500, step: 0.5 },
      { key: "surfaceSteps", label: "Surface steps", min: 4, max: 64, step: 1 },
      {
        key: "surfaceEdges", label: "Corner lines", min: 0, max: 1, step: 1,
        options: [{ value: 0, label: "Hidden" }, { value: 1, label: "Shown" }],
      },
    ],
  },
  sketch: {
    label: "Sketch",
    // revolve: 0 extrude, 1 revolve. revolveAxis: 0 the sketch's vertical
    // (Y) axis, 1 its horizontal (X) axis. standUpright: 1 builds a revolve
    // with its axis up, resting on the build plate. revolveSegments: sides around circular sweep.
    defaults: { depth: 10, curveSegments: 16, revolve: 0, revolveAngle: 360, revolveAxis: 0, standUpright: 1, revolveSegments: 48 },
    fields: [
      { key: "depth", label: "Extrude height", min: 0.1, max: 2000, step: 0.5, noSlider: true, showIf: { key: "revolve", oneOf: [0] } },
      { key: "revolveAngle", label: "Revolve angle", min: 1, max: 360, step: 1, suffix: "°", showIf: { key: "revolve", oneOf: [1] } },
    ],
  },
  text: {
    label: "Text",
    defaults: { size: 20, thickness: 4 },
    fields: [
      dim("size", "Height"),
      { key: "thickness", label: "Thickness", min: 0.1, max: 500, step: 0.5, noSlider: true },
    ],
  },
  connector: {
    label: "Joinery Joint",
    defaults: {
      shape: 0, // 0 = Dovetail, 1 = Round Pin, 2 = Square Pin, 3 = Tenon & Mortise, 4 = Screw Boss
      fit: 0, // 0 = Plug (male), 1 = Socket (female)
      width: 14,
      taperAngle: 12,
      height: 6,
      radius: 5,
      chamfer: 1,
      length: 12,
      thickness: 6,
      fillet: 0,
      innerRadius: 1.5,
      outerRadius: 4,
      clearance: 0.2,
      stopped: 1,
      stopEnd: 0,
      sides: 64,
    },
    fields: [
      {
        key: "shape",
        label: "Joint Type",
        min: 0,
        max: 6,
        step: 1,
        options: [
          { value: 0, label: "Dovetail (Sliding Rail)" },
          { value: 1, label: "Round Pin / Dowel" },
          { value: 2, label: "Square Pin / Key" },
          { value: 3, label: "Tenon & Mortise" },
          { value: 4, label: "Screw Boss / Standoff" },
          { value: 5, label: "Print-in-Place Hinge" },
          { value: 6, label: "Cantilever Snap-Fit" },
        ],
      },
      {
        key: "fit",
        label: "Fit Mode",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Plug (Male)" },
          { value: 1, label: "Socket (Female / Cut)" },
        ],
      },
      // Dovetail params
      { ...dim("width", "Base Width"), showIf: { key: "shape", oneOf: [0] } },
      {
        key: "stopped",
        label: "Rail Style",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Through (Open)" },
          { value: 1, label: "Stopped (Aligned Stop)" },
        ],
        showIf: { key: "shape", oneOf: [0] },
      },
      {
        key: "stopEnd",
        label: "Stop Position",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Bottom" },
          { value: 1, label: "Top" },
        ],
        showIf: { key: "shape", oneOf: [0] },
      },
      {
        key: "taperAngle",
        label: "Taper angle",
        min: 2,
        max: 30,
        step: 1,
        suffix: "°",
        noSlider: true,
        showIf: { key: "shape", oneOf: [0] },
      },
      { ...dim("height", "Flare Height"), showIf: { key: "shape", oneOf: [0] } },
      { ...dim("length", "Rail Length"), showIf: { key: "shape", oneOf: [0] } },

      // Round Pin params
      { ...diam("radius", "Pin Diameter"), showIf: { key: "shape", oneOf: [1] } },
      { ...dim("length", "Pin Length"), showIf: { key: "shape", oneOf: [1] } },
      {
        key: "chamfer",
        label: "Lead-in Chamfer",
        min: 0,
        max: 20,
        step: 0.1,
        noSlider: true,
        showIf: { key: "shape", oneOf: [1] },
      },

      // Square Pin params
      { ...dim("width", "Key Width"), showIf: { key: "shape", oneOf: [2] } },
      { ...dim("length", "Key Length"), showIf: { key: "shape", oneOf: [2] } },
      {
        key: "chamfer",
        label: "Lead-in Chamfer",
        min: 0,
        max: 20,
        step: 0.1,
        noSlider: true,
        showIf: { key: "shape", oneOf: [2] },
      },

      // Tenon & Mortise params
      { ...dim("width", "Tenon Width"), showIf: { key: "shape", oneOf: [3] } },
      { ...dim("thickness", "Tenon Thickness"), showIf: { key: "shape", oneOf: [3] } },
      { ...dim("length", "Tenon Length"), showIf: { key: "shape", oneOf: [3] } },
      {
        key: "fillet",
        label: "Round Edges",
        min: 0,
        max: 50,
        step: 0.5,
        noSlider: true,
        showIf: { key: "shape", oneOf: [3] },
      },

      // Screw Boss / Standoff params
      { ...diam("outerRadius", "Boss Outer Diameter"), showIf: { key: "shape", oneOf: [4] } },
      { ...diam("innerRadius", "Pilot Hole Diameter"), showIf: { key: "shape", oneOf: [4] } },
      { ...dim("length", "Boss Height"), showIf: { key: "shape", oneOf: [4] } },

      // Cantilever Snap-Fit params (shape 6)
      { ...dim("width", "Snap Tab Width"), showIf: { key: "shape", oneOf: [6] } },
      { ...dim("thickness", "Beam Thickness"), showIf: { key: "shape", oneOf: [6] } },
      { ...dim("length", "Beam Length"), showIf: { key: "shape", oneOf: [6] } },
      {
        key: "hookDepth",
        label: "Snap Catch Depth",
        min: 0.5,
        max: 4.0,
        step: 0.1,
        noSlider: true,
        showIf: { key: "shape", oneOf: [6] },
      },

      // Clearance for all sockets
      {
        key: "clearance",
        label: "Print Clearance",
        min: 0.05,
        max: 1.0,
        step: 0.05,
        suffix: "mm",
        noSlider: true,
        showIf: { key: "fit", oneOf: [1] },
      },
      {
        key: "sides",
        label: "Roundness",
        min: 16,
        max: 96,
        step: 4,
        showIf: { key: "shape", oneOf: [1, 4, 5] },
      },
    ],
  },
  threadedRod: {
    label: "Threaded Bolt",
    defaults: {
      preset: 8,
      diameter: 8,
      pitch: 1.25,
      length: 30,
      headType: 0,
      headSize: 13,
      headHeight: 5.5,
      socketSize: 6,
      socketDepth: 4,
      topFillet: 0,
      bottomFillet: 0,
      cornerSteps: 16,
      cornerEdges: 0,
      chamfer: 1,
      density: 1,
    },
    fields: [
      {
        key: "preset",
        label: "Standard Preset",
        min: 0,
        max: 20,
        step: 1,
        options: [
          { value: 0, label: "Custom" },
          { value: 3, label: "M3 (3mm, 0.5p)" },
          { value: 4, label: "M4 (4mm, 0.7p)" },
          { value: 5, label: "M5 (5mm, 0.8p)" },
          { value: 6, label: "M6 (6mm, 1.0p)" },
          { value: 8, label: "M8 (8mm, 1.25p)" },
          { value: 10, label: "M10 (10mm, 1.5p)" },
          { value: 12, label: "M12 (12mm, 1.75p)" },
          { value: 16, label: "M16 (16mm, 2.0p)" },
          { value: 20, label: "M20 (20mm, 2.5p)" },
        ],
      },
      { ...dim("diameter", "Diameter"), min: 2, max: 100, step: 0.5, showIf: { key: "preset", oneOf: [0] } },
      { key: "pitch", label: "Pitch", min: 0.2, max: 10, step: 0.05, noSlider: true, suffix: "mm", showIf: { key: "preset", oneOf: [0] } },
      {
        key: "headType",
        label: "Head Style",
        min: 0,
        max: 3,
        step: 1,
        options: [
          { value: 0, label: "No Head (Rod / Stud)" },
          { value: 1, label: "Hex Head (Bolt)" },
          { value: 2, label: "Socket Cap (Allen)" },
          { value: 3, label: "Knurled Thumb Screw" },
        ],
      },
      { ...dim("headSize", "Head width"), min: 3, max: 200, step: 0.5, showIf: { key: "headType", oneOf: [1, 2, 3] } },
      { ...dim("headHeight", "Head Thickness"), min: 1, max: 100, step: 0.5, showIf: { key: "headType", oneOf: [1, 2, 3] } },
      { ...dim("length", "Thread Length"), min: 2, max: 500, step: 1 },
      { ...dim("socketSize", "Allen key size"), min: 0.5, max: 100, step: 0.5, showIf: { key: "headType", oneOf: [2] } },
      { ...dim("socketDepth", "Allen recess depth"), min: 0.2, max: 100, step: 0.5, showIf: { key: "headType", oneOf: [2] } },
      { key: "topFillet", label: "Head top corner radius", min: 0, max: 100, step: 0.1, showIf: { key: "headType", oneOf: [1, 2, 3] } },
      { key: "bottomFillet", label: "Head bottom corner radius", min: 0, max: 100, step: 0.1, showIf: { key: "headType", oneOf: [1, 2, 3] } },
      { key: "cornerSteps", label: "Corner steps", min: 1, max: 32, step: 1, showIf: { key: "headType", oneOf: [1, 2, 3] } },
      {
        key: "cornerEdges", label: "Corner lines", min: 0, max: 1, step: 1,
        options: [{ value: 0, label: "Hidden" }, { value: 1, label: "Shown" }],
        showIf: { key: "headType", oneOf: [1, 2, 3] },
      },
      {
        key: "chamfer",
        label: "Lead-in Chamfer",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Flat end" },
          { value: 1, label: "Chamfered 45°" },
        ],
      },
      {
        key: "density",
        label: "Thread Quality",
        min: 0,
        max: 2,
        step: 1,
        options: [
          { value: 0, label: "Draft (Fast / 32)" },
          { value: 1, label: "Standard (Smooth / 64)" },
          { value: 2, label: "Ultra (Fine / 96)" },
        ],
      },
    ],
  },
  threadedNut: {
    label: "Threaded Nut",
    defaults: {
      preset: 8,
      diameter: 8,
      pitch: 1.25,
      height: 6.5,
      outerWidth: 13,
      shape: 0,
      fit: 1,
      clearance: 0.3,
      density: 1,
      topFillet: 0,
      bottomFillet: 0,
      cornerSteps: 16,
      cornerEdges: 0,
    },
    fields: [
      {
        key: "preset",
        label: "Standard Preset",
        min: 0,
        max: 20,
        step: 1,
        options: [
          { value: 0, label: "Custom" },
          { value: 3, label: "M3 (3mm, 0.5p)" },
          { value: 4, label: "M4 (4mm, 0.7p)" },
          { value: 5, label: "M5 (5mm, 0.8p)" },
          { value: 6, label: "M6 (6mm, 1.0p)" },
          { value: 8, label: "M8 (8mm, 1.25p)" },
          { value: 10, label: "M10 (10mm, 1.5p)" },
          { value: 12, label: "M12 (12mm, 1.75p)" },
          { value: 16, label: "M16 (16mm, 2.0p)" },
          { value: 20, label: "M20 (20mm, 2.5p)" },
        ],
      },
      {
        key: "fit",
        label: "Print Fit",
        min: 0,
        max: 3,
        step: 1,
        options: [
          { value: 0, label: "Tight (0.20 mm)" },
          { value: 1, label: "Normal (0.30 mm)" },
          { value: 2, label: "Loose (0.40 mm)" },
          { value: 3, label: "Custom" },
        ],
      },
      { ...dim("diameter", "Thread Diameter"), min: 2, max: 100, step: 0.5, showIf: { key: "preset", oneOf: [0] } },
      { key: "pitch", label: "Pitch", min: 0.2, max: 10, step: 0.05, noSlider: true, suffix: "mm", showIf: { key: "preset", oneOf: [0] } },
      { ...dim("height", "Thickness"), min: 1, max: 100, step: 0.5 },
      { ...dim("outerWidth", "Outer width"), min: 3, max: 200, step: 0.5 },
      {
        key: "clearance",
        label: "Print clearance",
        min: 0,
        max: 1,
        step: 0.05,
        noSlider: true,
        suffix: "mm",
      },
      {
        key: "shape",
        label: "Nut Shape",
        min: 0,
        max: 2,
        step: 1,
        options: [
          { value: 0, label: "Hexagonal" },
          { value: 1, label: "Square" },
          { value: 2, label: "Knurled Thumb Nut" },
        ],
      },
      { key: "topFillet", label: "Top corner radius", min: 0, max: 100, step: 0.25, showIf: { key: "shape", oneOf: [0, 1] } },
      { key: "bottomFillet", label: "Bottom corner radius", min: 0, max: 100, step: 0.25, showIf: { key: "shape", oneOf: [0, 1] } },
      { key: "cornerSteps", label: "Corner steps", min: 1, max: 32, step: 1, showIf: { key: "shape", oneOf: [0, 1] } },
      {
        key: "cornerEdges", label: "Corner lines", min: 0, max: 1, step: 1,
        options: [{ value: 0, label: "Hidden" }, { value: 1, label: "Shown" }],
        showIf: { key: "shape", oneOf: [0, 1] },
      },
      {
        key: "density",
        label: "Thread Quality",
        min: 0,
        max: 2,
        step: 1,
        options: [
          { value: 0, label: "Draft (Fast / 32)" },
          { value: 1, label: "Standard (Smooth / 64)" },
          { value: 2, label: "Ultra (Fine / 96)" },
        ],
      },
    ],
  },
  star: {
    label: "Star",
    defaults: {
      points: 5,
      outerRadius: 15,
      innerRadius: 7.5,
      height: 10,
      style: 0,
      fillet: 0,
      outerFillet: 0,
      innerFillet: 0,
      topFillet: 0,
      bottomFillet: 0,
      cornerSteps: 24,
      cornerEdges: 0,
    },
    fields: [
      {
        key: "style",
        label: "Style",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Prism" },
          { value: 1, label: "Faceted 3D" },
        ],
      },
      { key: "points", label: "Points", min: 3, max: 32, step: 1 },
      diam("outerRadius", "Outer diameter"),
      diam("innerRadius", "Inner diameter"),
      dim("height", "Height"),
      { key: "outerFillet", label: "Outer point radius", min: 0, max: 500, step: 0.5, showIf: { key: "style", oneOf: [0] } },
      { key: "innerFillet", label: "Inner corner radius", min: 0, max: 500, step: 0.5, showIf: { key: "style", oneOf: [0] } },
      { key: "topFillet", label: "Top corner radius", min: 0, max: 500, step: 0.5, showIf: { key: "style", oneOf: [0] } },
      { key: "bottomFillet", label: "Bottom corner radius", min: 0, max: 500, step: 0.5, showIf: { key: "style", oneOf: [0] } },
      { key: "cornerSteps", label: "Corner steps", min: 1, max: 64, step: 1, showIf: { key: "style", oneOf: [0] } },
      {
        key: "cornerEdges", label: "Corner lines", min: 0, max: 1, step: 1,
        options: [{ value: 0, label: "Hidden" }, { value: 1, label: "Shown" }],
        showIf: { key: "style", oneOf: [0] },
      },
    ],
  },
  gear: {
    label: "Gear",
    defaults: {
      sizeBy: 0,
      radius: 15,
      height: 6,
      teeth: 16,
      module: 1.5,
      pressureAngle: 20,
      shaftType: 0,
      boreRadius: 2.5,
    },
    fields: [
      {
        key: "sizeBy",
        label: "Sizing Method",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "By Diameter (Wheel Size)" },
          { value: 1, label: "By Module (Engineering Pitch)" },
        ],
      },
      { ...diam("radius", "Diameter"), showIf: { key: "sizeBy", oneOf: [0] } },
      { ...dim("height", "Thickness"), showIf: { key: "sizeBy", oneOf: [0] } },
      { ...dim("height", "Thickness"), showIf: { key: "sizeBy", oneOf: [1] } },
      { key: "teeth", label: "Teeth", min: 5, max: 100, step: 1 },
      {
        key: "module",
        label: "Module (m)",
        min: 0.4,
        max: 8.0,
        step: 0.1,
        suffix: "mm",
        showIf: { key: "sizeBy", oneOf: [1] },
      },
      {
        key: "pressureAngle",
        label: "Pressure Angle",
        min: 14.5,
        max: 25,
        step: 0.5,
        options: [
          { value: 14.5, label: "14.5° (Vintage / Low Friction)" },
          { value: 20, label: "20° (Standard Industrial / 3D Print)" },
          { value: 25, label: "25° (High Torque / Heavy Duty)" },
        ],
      },
      {
        key: "shaftType",
        label: "Shaft Type",
        min: 0,
        max: 2,
        step: 1,
        options: [
          { value: 0, label: "Round Hole" },
          { value: 1, label: "D-Shaft (Motor Flat)" },
          { value: 2, label: "Square Shaft" },
        ],
      },
      { key: "boreRadius", label: "Bore diameter", min: 0, max: 200, step: 0.25, suffix: "mm", noSlider: true, displayScale: 2 },
    ],
  },
  washer: {
    label: "Washer",
    defaults: { outerRadius: 10, innerRadius: 4, height: 2 },
    fields: [
      diam("outerRadius", "Outer diameter"),
      diam("innerRadius", "Bore diameter"),
      dim("height", "Thickness"),
    ],
  },
  bearing: {
    label: "Ball Bearing",
    defaults: {
      style: 0,
      preset: 608,
      outerRadius: 11,
      innerRadius: 4,
      height: 7,
      ballCount: 8,
      cage: 1,
      clearance: 0.35,
      shieldRecess: 0.6,
      chamfer: 0.5,
    },
    fields: [
      {
        key: "style",
        label: "Bearing Style",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Sealed (Industrial / Press-Fit)" },
          { value: 1, label: "Open (Visible Balls / Print-in-Place)" },
        ],
      },
      {
        key: "preset",
        label: "Standard Size",
        min: 0,
        max: 6000,
        step: 1,
        options: [
          { value: 0, label: "Custom" },
          { value: 608, label: "608 (8x22x7mm - Skateboard / 3D Printer)" },
          { value: 688, label: "688 (8x16x5mm - Slim 8mm)" },
          { value: 624, label: "624 (4x13x5mm - V-Wheel / Motion)" },
          { value: 625, label: "625 (5x16x5mm - Pulley / Extruder)" },
          { value: 6000, label: "6000 (10x26x8mm - 10mm Shaft)" },
        ],
      },
      { ...diam("outerRadius", "Outer diameter"), showIf: { key: "preset", oneOf: [0] } },
      { ...diam("innerRadius", "Bore diameter"), showIf: { key: "preset", oneOf: [0] } },
      { ...dim("height", "Width"), showIf: { key: "preset", oneOf: [0] } },
      {
        key: "cage",
        label: "Ball Retainer Cage",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "None (Free Balls)" },
          { value: 1, label: "Crown Cage (Retainer)" },
        ],
        showIf: { key: "style", oneOf: [1] },
      },
      {
        key: "ballCount",
        label: "Ball Count",
        min: 5,
        max: 16,
        step: 1,
        showIf: { key: "style", oneOf: [1] },
      },
      {
        key: "clearance",
        label: "Print Clearance",
        min: 0.1,
        max: 1.0,
        step: 0.05,
        suffix: "mm",
        noSlider: true,
        showIf: { key: "style", oneOf: [1] },
      },
      {
        ...dim("shieldRecess", "Shield recess"),
        showIf: { key: "style", oneOf: [0] },
      },
      {
        key: "chamfer",
        label: "Edge chamfer",
        min: 0,
        max: 2,
        step: 0.1,
        suffix: "mm",
      },
    ],
  },
  tray: {
    label: "Organizer Bin",
    defaults: {
      width: 60,
      depth: 30,
      height: 20,
      cornerRadius: 4,
      wallThickness: 2,
      floorThickness: 2,
      internalFillet: 1.5,
      dividers: 0,
      dividersX: 1,
      dividersY: 0,
      dividerThickness: 1.6,
      dividerHeight: 100,
      wallPattern: 0,
      patternSize: 6,
      patternSpacing: 2,
      patternBorder: 3,
      patternOn: 3,
      fingerCutout: 0,
      fingerShape: 0,
      labelTab: 0,
      labelTabWidth: 12,
      labelTabThickness: 1.6,
      fingerWidth: 20,
      fingerDepth: 12,
    },
    fields: [
      dim("width", "Width"),
      dim("depth", "Depth"),
      dim("height", "Height"),
      { key: "cornerRadius", label: "Corner Radius", min: 0, max: 200, step: 0.5, noSlider: true, suffix: "mm" },
      { key: "wallThickness", label: "Wall Thickness", min: 0.4, max: 50, step: 0.2, noSlider: true, suffix: "mm" },
      { key: "floorThickness", label: "Bottom Thickness", min: 0.4, max: 50, step: 0.2, noSlider: true, suffix: "mm" },
      { key: "internalFillet", label: "Inside Bottom Curve", min: 0, max: 20, step: 0.5, noSlider: true, suffix: "mm" },
      {
        key: "dividers",
        label: "Dividers",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "None" },
          { value: 1, label: "Add dividers" },
        ],
      },
      { key: "dividersX", label: "Dividers across width", min: 0, max: 30, step: 1, showIf: { key: "dividers", oneOf: [1] } },
      { key: "dividersY", label: "Dividers across depth", min: 0, max: 30, step: 1, showIf: { key: "dividers", oneOf: [1] } },
      { key: "dividerThickness", label: "Divider Thickness", min: 0.4, max: 20, step: 0.2, noSlider: true, suffix: "mm", showIf: { key: "dividers", oneOf: [1] } },
      { key: "dividerHeight", label: "Divider Height", min: 10, max: 100, step: 5, suffix: "%", showIf: { key: "dividers", oneOf: [1] } },
      {
        // Bit flags, shown as on/off cards: any mix of walls and dividers.
        key: "fingerCutout",
        label: "Finger Cut-out",
        min: 0,
        max: 31,
        step: 1,
        options: [
          { value: 1, label: "Front" },
          { value: 2, label: "Back" },
          { value: 4, label: "Left" },
          { value: 8, label: "Right" },
          { value: 16, label: "Dividers" },
        ],
      },
      {
        key: "fingerShape",
        label: "Cut-out Shape",
        min: 0,
        max: 3,
        step: 1,
        options: [
          { value: 0, label: "Round" },
          { value: 1, label: "Trapezoid" },
          { value: 2, label: "Wave" },
          { value: 3, label: "Square" },
        ],
        showIf: { key: "fingerCutout", oneOf: ANY_FINGER_CUTOUT },
      },
      { key: "fingerWidth", label: "Cut-out Width", min: 4, max: 400, step: 0.5, noSlider: true, suffix: "mm", showIf: { key: "fingerCutout", oneOf: ANY_FINGER_CUTOUT } },
      { key: "fingerDepth", label: "Cut-out Depth", min: 1, max: 400, step: 0.5, noSlider: true, suffix: "mm", showIf: { key: "fingerCutout", oneOf: ANY_FINGER_CUTOUT } },
      {
        // Bit flags, shown as on/off cards: a tab on that side of every compartment.
        key: "labelTab",
        label: "Label Tab",
        min: 0,
        max: 15,
        step: 1,
        options: [
          { value: 1, label: "Front" },
          { value: 2, label: "Back" },
          { value: 4, label: "Left" },
          { value: 8, label: "Right" },
        ],
      },
      { key: "labelTabWidth", label: "Tab Width", min: 2, max: 100, step: 0.5, noSlider: true, suffix: "mm", showIf: { key: "labelTab", oneOf: ANY_LABEL_TAB } },
      { key: "labelTabThickness", label: "Tab Thickness", min: 0.6, max: 10, step: 0.2, noSlider: true, suffix: "mm", showIf: { key: "labelTab", oneOf: ANY_LABEL_TAB } },
      {
        key: "wallPattern",
        label: "Wall Pattern",
        min: 0,
        max: 4,
        step: 1,
        options: [
          { value: 0, label: "Solid" },
          { value: 1, label: "Hexagons (honeycomb)" },
          { value: 2, label: "Round holes" },
          { value: 3, label: "Diamonds" },
          { value: 4, label: "Vertical slots" },
        ],
      },
      { key: "patternSize", label: "Hole Size", min: 1.5, max: 100, step: 0.5, noSlider: true, suffix: "mm", showIf: { key: "wallPattern", oneOf: [1, 2, 3, 4] } },
      { key: "patternSpacing", label: "Bar Width", min: 0.6, max: 50, step: 0.2, noSlider: true, suffix: "mm", showIf: { key: "wallPattern", oneOf: [1, 2, 3, 4] } },
      { key: "patternBorder", label: "Solid Border", min: 0.5, max: 50, step: 0.5, noSlider: true, suffix: "mm", showIf: { key: "wallPattern", oneOf: [1, 2, 3, 4] } },
      {
        // Bit flags (1 = outer walls, 2 = dividers), shown as two toggles.
        key: "patternOn",
        label: "Pattern On",
        min: 1,
        max: 3,
        step: 1,
        options: [
          { value: 1, label: "Outer walls" },
          { value: 2, label: "Dividers" },
        ],
        showIf: { key: "wallPattern", oneOf: [1, 2, 3, 4] },
      },
    ],
  },
  ellipsoid: {
    label: "Ellipsoid",
    defaults: { radiusX: 15, radiusY: 10, radiusZ: 10, surfaceSteps: 48, surfaceEdges: 0 },
    fields: [
      diam("radiusX", "Diameter X"),
      diam("radiusY", "Diameter Y"),
      diam("radiusZ", "Diameter Z"),
      { key: "surfaceSteps", label: "Surface steps", min: 8, max: 64, step: 1 },
      {
        key: "surfaceEdges",
        label: "Surface lines",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Hidden" },
          { value: 1, label: "Shown" },
        ],
      },
    ],
  },
  spring: {
    label: "Spring / Coil",
    defaults: {
      radius: 12,
      topRadius: 12,
      wireRadius: 1.5,
      height: 40,
      turns: 6,
      endStyle: 0,
      wireShape: 0,
      sideEdges: 0,
      surfaceSteps: 16,
    },
    fields: [
      diam("radius", "Bottom diameter"),
      diam("topRadius", "Top diameter"),
      diam("wireRadius", "Wire diameter"),
      dim("height", "Height"),
      { key: "turns", label: "Active Coils", min: 1, max: 40, step: 0.5 },
      { key: "surfaceSteps", label: "Roundness", min: 4, max: 48, step: 1 },
      {
        key: "endStyle",
        label: "Ends",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Natural (Cut)" },
          { value: 1, label: "Ground Flat (Upright)" },
        ],
      },
      {
        key: "wireShape",
        label: "Wire Profile",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Round Wire" },
          { value: 1, label: "Square Wire" },
        ],
      },
      {
        key: "sideEdges",
        label: "Side lines",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Hidden" },
          { value: 1, label: "Shown" },
        ],
      },
    ],
  },
  hinge: {
    label: "Hinge",
    defaults: {
      hingeType: 0, // 0 = Knuckle (Print-in-Place), 1 = Living Hinge (Compliant), 2 = Butterfly Leaf
      length: 40,
      leafWidth: 15,
      leafThickness: 3.0,
      knuckleCount: 3,
      pinDiameter: 7.0,
      clearance: 0.20,
      sides: 64,
      angle: 0,
      pinStyle: 1, // 0 = Captive Pin, 1 = Conical Pivots (45° Support-Free)
      screwHoles: 0, // 0 = None, 1 = Straight, 2 = Countersunk (M3/M4)
      holeCount: 2,
      holeDiameter: 3.5,
      bridgeThickness: 0.6,
      bridgeWidth: 4.0,
    },
    fields: [
      {
        key: "hingeType",
        label: "Hinge Type",
        min: 0,
        max: 2,
        step: 1,
        options: [
          { value: 0, label: "Knuckle Hinge (Print-in-Place)" },
          { value: 1, label: "Living Hinge (Compliant)" },
          { value: 2, label: "Butterfly Leaf Hinge" },
        ],
      },
      dim("length", "Length"),
      dim("leafWidth", "Leaf Width"),
      {
        key: "leafThickness",
        label: "Leaf Thickness",
        min: 1,
        max: 20,
        step: 0.2,
        noSlider: true,
      },
      // Knuckle hinge specific:
      {
        key: "knuckleCount",
        label: "Knuckle Segments",
        min: 3,
        max: 15,
        step: 2,
        showIf: { key: "hingeType", oneOf: [0, 2] },
      },
      {
        key: "pinDiameter",
        label: "Knuckle Diameter",
        min: 3,
        max: 30,
        step: 0.5,
        noSlider: true,
        showIf: { key: "hingeType", oneOf: [0, 2] },
      },
      {
        key: "clearance",
        label: "Print Clearance",
        min: 0.01,
        max: 1.0,
        step: 0.01,
        suffix: "mm",
        showIf: { key: "hingeType", oneOf: [0, 2] },
      },
      {
        key: "sides",
        label: "Roundness",
        min: 16,
        max: 96,
        step: 4,
        showIf: { key: "hingeType", oneOf: [0, 2] },
      },
      {
        key: "pinStyle",
        label: "Pivot Mechanism",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Captive Cylindrical Pin" },
          { value: 1, label: "45° Conical Pivots (Support-Free)" },
        ],
        showIf: { key: "hingeType", oneOf: [0, 2] },
      },
      {
        key: "angle",
        label: "Presentation Angle",
        min: 0,
        max: 180,
        step: 5,
        suffix: "°",
        showIf: { key: "hingeType", oneOf: [0, 2] },
      },
      // Living Hinge specific:
      {
        key: "bridgeThickness",
        label: "Flex Membrane Thickness",
        min: 0.4,
        max: 2.0,
        step: 0.05,
        suffix: "mm",
        noSlider: true,
        showIf: { key: "hingeType", oneOf: [1] },
      },
      {
        key: "bridgeWidth",
        label: "Flex Bridge Span",
        min: 1.5,
        max: 20,
        step: 0.5,
        suffix: "mm",
        noSlider: true,
        showIf: { key: "hingeType", oneOf: [1] },
      },
      // Mounting holes:
      {
        key: "screwHoles",
        label: "Mounting Holes",
        min: 0,
        max: 2,
        step: 1,
        options: [
          { value: 0, label: "None (Smooth Surface)" },
          { value: 1, label: "Cylindrical Holes" },
          { value: 2, label: "Countersunk (Flush Flathead)" },
        ],
      },
      {
        key: "holeCount",
        label: "Holes per Leaf",
        min: 1,
        max: 4,
        step: 1,
        showIf: { key: "screwHoles", oneOf: [1, 2] },
      },
      {
        key: "holeDiameter",
        label: "Hole Diameter",
        min: 1.5,
        max: 10,
        step: 0.5,
        suffix: "mm",
        noSlider: true,
        showIf: { key: "screwHoles", oneOf: [1, 2] },
      },
    ],
  },
  screwHole: {
    label: "Screw Hole",
    defaults: {
      preset: 3,
      headStyle: 0,
      holeDia: 3.4,
      headDia: 6.5,
      headAngle: 90,
      pocketDepth: 0,
      recess: 0,
      headDepth: 3.4,
      depth: 15,
    },
    fields: [
      {
        key: "preset",
        label: "Standard Size",
        min: 0,
        max: 10,
        step: 0.5,
        options: [
          { value: 0, label: "Custom" },
          { value: 2, label: "M2 (Ø2.4mm / Head Ø4.4mm)" },
          { value: 2.5, label: "M2.5 (Ø2.9mm / Head Ø5.5mm)" },
          { value: 3, label: "M3 (Ø3.4mm / Head Ø6.5mm)" },
          { value: 4, label: "M4 (Ø4.5mm / Head Ø8.5mm)" },
          { value: 5, label: "M5 (Ø5.5mm / Head Ø10.5mm)" },
          { value: 6, label: "M6 (Ø6.6mm / Head Ø12.5mm)" },
          { value: 8, label: "M8 (Ø9.0mm / Head Ø16.5mm)" },
          { value: 10, label: "M10 (Ø11.0mm / Head Ø20.5mm)" },
        ],
      },
      {
        key: "headStyle",
        label: "Head Style",
        min: 0,
        max: 2,
        step: 1,
        options: [
          { value: 0, label: "Countersunk (90° Flat Head)" },
          { value: 1, label: "Counterbored (Socket Cap)" },
          { value: 2, label: "Simple Clearance Hole" },
        ],
      },
      { key: "holeDia", label: "Shaft Hole Diameter", min: 0.5, max: 100, step: 0.1, suffix: "mm", noSlider: true },
      { key: "depth", label: "Hole Depth", min: 1, max: 500, step: 0.5, suffix: "mm", noSlider: true },
      { key: "headDia", label: "Head Diameter", min: 1, max: 120, step: 0.1, suffix: "mm", noSlider: true, showIf: { key: "headStyle", oneOf: [0, 1] } },
      { key: "headAngle", label: "Countersink Angle", min: 60, max: 120, step: 1, suffix: "°", showIf: { key: "headStyle", oneOf: [0] } },
      { key: "pocketDepth", label: "Pocket Depth", min: 0, max: 500, step: 0.5, suffix: "mm", noSlider: true, showIf: { key: "headStyle", oneOf: [0, 1] } },
      { key: "headDepth", label: "Counterbore Depth", min: 0.5, max: 500, step: 0.5, suffix: "mm", noSlider: true, showIf: { key: "headStyle", oneOf: [1] } },
    ],
  },
  skadisHook: {
    label: "SKÅDIS Hook",
    defaults: hookDefaults,
    fields: [boardField, ...hookFields],
  },
  skadisBin: {
    label: "SKÅDIS Container",
    defaults: { ...binDefaults, hookStyle: 1, frontMode: 1, columns: 2, spread: 2 },
    fields: [
      { ...dim("width", "Width", 240), min: 50 },
      { ...dim("depth", "Depth", 200), min: 45 },
      { ...dim("height", "Height", 240), min: 45 },
      binChoice("containerShape", "Shape", containerShapes),
      { ...dim("cornerRadius", "Corner radius", 75), min: 0, showIf: {key:"containerShape", oneOf:[1]} },
      { ...dim("edgeSize", "Edge size", 75), showIf: {key:"containerShape", oneOf:[2,3,4,5,6,7,8,9,10,11]} },
      { key:"curveSegments", label:"Curve steps", min:4, max:32, step:1, showIf:{key:"containerShape", oneOf:[1,4,9]} },
      { key: "sideProfile", label: "Profile", min: 0, max: sideProfiles.length - 1, step: 1,
        options: sideProfiles.map((label, value) => ({ label, value })) },
      { key: "frontMode", label: "Height mode", min: 0, max: 1, step: 1,
        options: [{ value: 1, label: "Fixed" }, { value: 0, label: "Percentage" }] },
      { ...dim("frontHeight", "Front height", 240), min: 10, showIf: { key: "frontMode", oneOf: [1] } },
      { key: "frontPercent", label: "Front height", min: 30, max: 100, step: 1, suffix: "%",
        showIf: { key: "frontMode", oneOf: [0] } },
      { key: "profileSteps", label: "Curve steps", min: 12, max: 80, step: 1,
        showIf: { key: "sideProfile", oneOf: [2, 3, 4, 6, 7] } },
      { ...dim("wall", "Walls", 6), min: 2 },
      { ...dim("back", "Back", 8), min: 3 },
      { ...dim("base", "Base", 7), min: 2 },
      { key: "pattern", label: "Wall style", min: 0, max: wallStyles.length - 1, step: 1,
        options: wallStyles.map((label, value) => ({ label, value })) },
      { key: "density", label: "Density", min: 0, max: 2, step: 1, showIf: repeating,
        options: ["Sparse", "Medium", "Dense"].map((label, value) => ({ label, value })) },
      { key: "patternFaces", label: "Faces", min: 0, max: 2, step: 1, showIf: patterned,
        options: ["Front + Sides", "Front Only", "Sides Only"].map((label, value) => ({ label, value })) },
      { ...dim("cell", "Cell size", 25), min: 10, showIf: repeating },
      { ...dim("border", "All edges", 15), min: 2, showIf: patterned },
      { ...dim("topBrim", "Extra top", 100), min: 0, showIf: patterned },
      { ...dim("bottomBrim", "Extra bottom", 100), min: 0, showIf: patterned },
      binChoice("dividerLayout", "Layout", ["No Dividers", "Vertical", "Horizontal", "Grid", "Side Pocket"]),
      binChoice("pocketSide", "Pocket side", ["Right", "Left"], { key: "dividerLayout", oneOf: [4] }),
      { ...dim("pocketWidth", "Pocket width", 120), min: 10, showIf: { key: "dividerLayout", oneOf: [4] } },
      { key: "columns", label: "Columns", min: 2, max: 6, step: 1, showIf:{key:"dividerLayout",oneOf:[1,3]} },
      { key: "gridRows", label: "Rows", min: 2, max: 6, step: 1, showIf:{key:"dividerLayout",oneOf:[2,3]} },
      binChoice("dividerStyle", "Dividers", ["Solid", "Match Wall Pattern"], divided),
      binChoice("dividerMode", "Height mode", ["Full Height", "Custom Height"], divided),
      { ...dim("dividerHeight", "Above floor", 238), min:2, showIf:{key:"dividerMode",oneOf:[1]} },
      { ...dim("dividerGap", "Wall gap", 30), min:0, showIf:divided },
      binChoice("accessStyle", "Front style", ["Full Height", "Low Front", "Individual Cutouts"]),
      { ...dim("lowFront", "Low front height", 240), min:4, showIf:{key:"accessStyle",oneOf:[1]} },
      { ...dim("sideMargin", "Side margin", 120), min:2, showIf:{key:"accessStyle",oneOf:[1]} },
      { key: "notch", label: "Front cutout", min: 0, max: 80, step: 5, suffix: "%", showIf:{key:"accessStyle",oneOf:[2]} },
      { key: "hookStyle", label: "Mount", min: 0, max: 3, step: 1,
        options: [{ value: 1, label: "Rounded hooks" }, { value: 0, label: "Classic hooks" }, { value: 3, label: "T-Clip Kit (experimental)" }, { value: 2, label: "Flat back" }] },
      { key: "hooks", label: "Hooks per row", min: 0, max: 6, step: 1, showIf: mounted,
        options: Array.from({ length: 7 }, (_, value) => ({ value, label: value ? String(value) : "Auto" })) },
      { key: "rows", label: "Hook rows", min: 1, max: 6, step: 1, showIf: mounted },
      binChoice("spread", "Spread", ["Custom", "Compact", "Balanced", "Maximum"], mounted),
      { key: "spacing", label: "Spacing", min: 40, max: 200, step: 40, showIf: {key:"spread",oneOf:[0]},
        options: [40, 80, 120, 160, 200].map(value => ({ value, label: value + " mm" })) },
      { ...boardField, showIf: mounted },
      ...hookFields.map(field => ({ ...field, showIf: { key: "hookStyle", oneOf: [1] } })),
      { key: "clearance", label: "Hook clearance", showIf: { key: "hookStyle", oneOf: [0] }, min: 0.3, max: 1, step: 0.1, suffix: "mm" },
    ],
  },
  skadisPlug: {
    label: "SKÅDIS Plug",
    defaults: { boardThickness: 5, gripWidth: 5.3, capThickness: 1.2 },
    fields: [
      { key: "boardThickness", label: "Board thickness", min: 4, max: 6, step: 0.1, suffix: "mm" },
      { key: "gripWidth", label: "Grip width", min: 5, max: 5.6, step: 0.1, suffix: "mm" },
      { key: "capThickness", label: "Cap thickness", min: 0.8, max: 3, step: 0.1, suffix: "mm" },
    ],
  },
  domino: {
    label: "Festool Domino",
    defaults: {
      type: 0,
      preset: 5,
      thickness: 8,
      width: 28,
      length: 50,
      depth: 25,
      slotWidthMode: 0,
      clearance: 0.1,
    },
    fields: [
      {
        key: "type",
        label: "Usage",
        min: 0,
        max: 1,
        step: 1,
        options: [
          { value: 0, label: "Mortise Slot (Hole Cutter)" },
          { value: 1, label: "Loose Tenon (Solid Domino Insert)" },
        ],
      },
      {
        key: "preset",
        label: "Standard Domino Size",
        min: 0,
        max: 14,
        step: 1,
        options: [
          { value: 0, label: "Custom" },
          { value: 1, label: "DF 500: D 4 × 20 mm" },
          { value: 2, label: "DF 500: D 5 × 30 mm" },
          { value: 3, label: "DF 500: D 6 × 40 mm" },
          { value: 4, label: "DF 500: D 8 × 40 mm" },
          { value: 5, label: "DF 500: D 8 × 50 mm" },
          { value: 6, label: "DF 500: D 10 × 50 mm" },
          { value: 7, label: "DF 700: D 8 × 80 mm" },
          { value: 8, label: "DF 700: D 8 × 100 mm" },
          { value: 9, label: "DF 700: D 10 × 80 mm" },
          { value: 10, label: "DF 700: D 10 × 100 mm" },
          { value: 11, label: "DF 700: D 12 × 100 mm" },
          { value: 12, label: "DF 700: D 12 × 140 mm" },
          { value: 13, label: "DF 700: D 14 × 100 mm" },
          { value: 14, label: "DF 700: D 14 × 140 mm" },
        ],
      },
      {
        key: "slotWidthMode",
        label: "Mortise Width Setting",
        min: 0,
        max: 2,
        step: 1,
        options: [
          { value: 0, label: "Exact Fit (+0 mm)" },
          { value: 1, label: "Medium Slot (+6 mm)" },
          { value: 2, label: "Wide Slot (+10 mm)" },
        ],
        showIf: { key: "type", oneOf: [0] },
      },
      { key: "thickness", label: "Cutter / Tenon Thickness", min: 2, max: 30, step: 0.1, suffix: "mm", noSlider: true },
      { key: "width", label: "Tenon / Base Width", min: 5, max: 150, step: 0.5, suffix: "mm", noSlider: true },
      { key: "length", label: "Total Tenon Length", min: 10, max: 250, step: 1, suffix: "mm", noSlider: true, showIf: { key: "type", oneOf: [1] } },
      { key: "depth", label: "Mortise Plunge Depth", min: 5, max: 120, step: 0.5, suffix: "mm", noSlider: true, showIf: { key: "type", oneOf: [0] } },
      { key: "clearance", label: "Glue / Fit Clearance", min: 0, max: 2, step: 0.05, suffix: "mm", noSlider: true },
    ],
  },
};

/** Fields visible for the current parameter values. */
export function visibleFields(def: PrimitiveDef, params: Record<string, number>): ParamField[] {
  return def.fields.filter((f) => !f.showIf || f.showIf.oneOf.includes(params[f.showIf.key]));
}

export type Vec3 = [number, number, number];

export type CameraMode = "perspective" | "orthographic";

/** How a group organizes or combines its children. */
export type BooleanOp = "assembly" | "union" | "subtract" | "intersect";

export const COMBINE_OPS: { value: "union" | "subtract" | "intersect"; label: string; hint: string }[] = [
  { value: "union", label: "Union", hint: "Merge children into a single solid; holes cut the solids" },
  { value: "subtract", label: "Subtract", hint: "First child minus all the rest" },
  { value: "intersect", label: "Intersect", hint: "Keep only the overlapping volume" },
];

export const BOOLEAN_OPS: { value: BooleanOp; label: string; hint: string }[] = [
  { value: "assembly", label: "Group (Assembly)", hint: "Link parts without merging geometry or losing colors" },
  ...COMBINE_OPS,
];

export const DEFAULT_OBJECT_COLOR = "#43aede";

export interface ColorPreset {
  hex: string;
  name: string;
}

export const TINKERCAD_COLORS: ColorPreset[] = [
  // Warm Reds & Oranges
  { hex: "#e74c3c", name: "Red" },
  { hex: "#c0392b", name: "Dark Red" },
  { hex: "#e67e22", name: "Orange" },
  { hex: "#f39c12", name: "Amber" },
  { hex: "#f1c40f", name: "Yellow" },
  { hex: "#d4ac0d", name: "Gold" },

  // Greens
  { hex: "#a3e048", name: "Lime" },
  { hex: "#2ecc71", name: "Light Green" },
  { hex: "#27ae60", name: "Green" },
  { hex: "#16a085", name: "Teal" },
  { hex: "#1abc9c", name: "Mint" },
  { hex: "#00b894", name: "Emerald" },

  // Blues & Cyans
  { hex: "#43aede", name: "ShapeForge Cyan" },
  { hex: "#3498db", name: "Sky Blue" },
  { hex: "#2980b9", name: "Blue" },
  { hex: "#1f4ba6", name: "Dark Blue" },
  { hex: "#34495e", name: "Navy" },
  { hex: "#6c5ce7", name: "Indigo" },

  // Purples & Pinks
  { hex: "#9b59b6", name: "Purple" },
  { hex: "#8e44ad", name: "Dark Purple" },
  { hex: "#e056fd", name: "Magenta" },
  { hex: "#fd79a8", name: "Pink" },
  { hex: "#ff7675", name: "Coral" },
  { hex: "#fab1a0", name: "Peach" },

  // Earth & Neutrals
  { hex: "#e0cda9", name: "Sand" },
  { hex: "#a0522d", name: "Brown" },
  { hex: "#5c3a21", name: "Dark Brown" },
  { hex: "#ffffff", name: "White" },
  { hex: "#bdc3c7", name: "Light Grey" },
  { hex: "#7f8c8d", name: "Grey" },
  { hex: "#2c3e50", name: "Charcoal" },
  { hex: "#1e272e", name: "Black" },
];

/**
 * Low-poly faceting for one node. `facet` is how far a surface is allowed to
 * move (mm) — the chunkiness — and `even` is an optional uniform-remesh edge
 * length applied first so the facets come out regular rather than stringy.
 */
export interface LowPoly {
  facet: number;
  even: number;
}

/**
 * A swing-open pose for a part, for judging clearances (a lid, a door). Display
 * only: it rotates the part about a line in the viewport and nothing else — the
 * kernel, exports and booleans never see it, so the part prints in its normal
 * closed position.
 */
export interface Hinge {
  /** A point on the hinge line, as an offset from the node's position, in
   *  the node's parent frame — so moving the part carries its hinge with it. */
  point: Vec3;
  /** Unit direction of the hinge line, chosen so a positive angle swings the
   *  part UP. */
  axis: Vec3;
  /** Degrees open; 0 is closed. */
  angle: number;
}

interface NodeBase {
  id: string;
  name: string;
  /** Swing-open pose, see Hinge. */
  hinge?: Hinge;
  /** Position of the node's origin, in mm. */
  position: Vec3;
  /** Euler angles in degrees, applied X then Y then Z about the origin. */
  rotation: Vec3;
  /** Independent X/Y/Z size multipliers. */
  scale: Vec3;
  /** TinkerCAD-style hole: subtracts from its siblings instead of adding. */
  isHole: boolean;
  /** Hex color for solid rendering, defaults to DEFAULT_OBJECT_COLOR (#43aede). */
  color?: string;
  /** Whether the solid object is rendered with translucency. */
  transparent?: boolean;
  /** Display only: leave out this object's edge lines in the shaded view, for
   *  a combined or finely tessellated part whose lines make it look busy.
   *  Geometry, export and edge selection are unaffected. */
  hideLines?: boolean;
  /**
   * Faceted low-poly styling, applied as the very last step of this node's
   * own build. Real geometry, so it is what exports and prints — see
   * applyLowPoly in kernel/shape.ts. Absent means full detail.
   */
  lowPoly?: LowPoly;
  /**
   * Hidden from the viewport, from export, and — when this node sits inside
   * a group — from the boolean that produces the group's own shape.
   *
   * A top-level node's mesh is still built and cached exactly as normal;
   * only its Group.visible is toggled, so showing it again is instant and
   * costs no rebuild. A node nested inside a group has no mesh of its own to
   * hide — the group renders as one unioned solid — so hiding one there
   * means excluding it from that union, which does need a rebuild (see
   * toSpec's children filter in App.tsx).
   */
  hidden?: boolean;
  /**
   * Locked, like a Photoshop layer: it stays visible and exported but cannot
   * be picked in the viewport, moved, resized, edited or deleted until it is
   * unlocked (padlock in the Objects panel). Locking a Group locks everything
   * inside it — see lockedIds in tree.ts.
   */
  locked?: boolean;
}

/**
 * One anchor of a Bézier path, in sketch millimetres (X right, Y up). Handles
 * are offsets from the anchor, so moving an anchor carries its handles; a
 * zero offset is no handle, and a segment with none at either end is straight.
 */
export interface SketchAnchor {
  x: number;
  y: number;
  inX: number;
  inY: number;
  outX: number;
  outY: number;
  /** How the two handles move together. */
  mode: AnchorMode;
}

/**
 * corner: handles move independently, so the path can bend at the anchor.
 * smooth: handles stay in line, each keeping its own length.
 * symmetric: handles stay in line and equally long, mirroring each other.
 */
export type AnchorMode = "corner" | "smooth" | "symmetric";

/** Default curve quality of a sketch: straight segments per Bézier curve. */
export const SKETCH_CURVE_SEGMENTS = 24;

export interface SketchPath {
  id: string;
  anchors: SketchAnchor[];
  closed: boolean;
}

/** Drawn outlines. Closed paths are extruded; a path inside another is a hole. */
export interface SketchData {
  paths: SketchPath[];
}

export interface ObjectNode extends NodeBase {
  type: "object";
  kind: PrimitiveKind;
  params: Record<string, number>;
  /** Text content when kind === "text". */
  text?: string;
  /** Chosen font family / postscript name when kind === "text". */
  fontName?: string;
  /** The editable outlines when kind === "sketch". The sketch plane is the
   *  node's own local XY plane, extruded along local +Z. */
  sketch?: SketchData;
}

export interface GroupNode extends NodeBase {
  type: "group";
  op: BooleanOp;
  children: SceneNode[];
  collapsed?: boolean;
  /** Millimetres the shapes cut away by this group's boolean are grown by, so
   *  a printed part has a gap to fit into the hole. Absent or 0 = exact. */
  clearance?: number;
}

/** An imported STL. The file bytes live in IndexedDB (see blobStore.ts) keyed
 *  by blobId — never inline here, so the document itself (autosaved to
 *  localStorage) stays small no matter how many/how large the imports are. */
export interface ImportNode extends NodeBase {
  type: "import";
  blobId: string;
  fileName: string;
  byteSize: number;
  /**
   * Present when the import came from vector artwork rather than a mesh. The
   * blob then holds millimetre outlines (see svg/parse.ts), not STL bytes,
   * and the solid is those outlines extruded — so thickness stays editable
   * and the artwork keeps the size its artboard gave it.
   */
  svg?: { thickness: number; width: number; height: number };
}

/** One push/pull: a face on the (frozen) base shape, identified by a point
 *  and outward normal in the base's own local frame — not by index, since
 *  a later op's face only exists after earlier ops have already run — and
 *  a signed distance along that normal (positive adds material, negative
 *  removes it). Re-locating "the same" face after a rebuild is a nearest-
 *  match search (see findFace() in kernel/shape.ts), so it only works
 *  reliably on flat (planar) faces — the only kind push/pull targets. */
export interface PushPullOp {
  kind?: "pushPull";
  point: Vec3;
  normal: Vec3;
  distance: number;
}

/** A fillet or chamfer applied to the edge containing `point`. The point is
 * stored instead of a topology index so the edit can be found again when the
 * model is rebuilt. */
export interface EdgeOp {
  kind: "fillet" | "chamfer";
  /** Legacy single-edge anchor, retained for saved-project compatibility. */
  point: Vec3;
  /** One stable interior point per selected edge. */
  points?: Vec3[];
  /** When created from a face selection, resolve all of that face's true CAD
   * boundary edges again on every rebuild instead of storing mesh segments. */
  face?: { point: Vec3; normal: Vec3 };
  distance: number;
}

/**
 * Hollows the solid out into a container: everything more than `thickness`
 * from the surface is removed, and the faces anchored by `points` are taken
 * away entirely so there is an opening.
 *
 * The wall goes INWARDS, so the outside of the shape keeps the size it had.
 *
 * Faces are anchored by an interior point rather than a topology index, for
 * the same reason EdgeOp anchors edges that way: indices do not survive a
 * rebuild, a point does.
 */
/**
 * A step around a hollow's opening, `depth` deep from the opened face:
 * - "ledge": the opening is `width` wider on every side than the pocket, so
 *   a drop-in lid has a shelf to sit on (the top of the wall is thinned).
 * - "lip": the opening is `width` narrower, leaving an overhang that holds
 *   something in, like a press-fit magnet or a snap-in part.
 */
export interface HollowRim {
  kind: "ledge" | "lip";
  width: number;
  depth: number;
}

export interface ShellOp {
  kind: "shell";
  thickness: number;
  bottomThickness?: number;
  /** Legacy: distance from the face border to the opening over the top
   *  `thickness` of the wall. No longer offered in the UI (Rim replaced it),
   *  but still honoured so older documents rebuild unchanged. */
  openingInset?: number;
  /** Optional step around the opening, cut after the plain hollow. */
  rim?: HollowRim;
  /** One point on each face to open. Empty means a fully closed hollow. */
  points: Vec3[];
  /** Actual outward direction of the selected opening face. Older saved
   * designs omit this and fall back to locating the nearest bounding side. */
  normal?: Vec3;
}

/**
 * Resizes one planar face in its own plane. Positive values grow its outline
 * outwards, negative values inset it. The opposite extent of the solid stays
 * fixed, so the faces joining the two become sloped rather than the whole
 * object merely being scaled.
 */
export interface ResizeFaceOp {
  kind: "resizeFace";
  point: Vec3;
  normal: Vec3;
  /** Per-edge inset/outset in millimetres, not the total width change. */
  offset: number;
  /** Face-plane affine resize, used by independent side/corner handles. */
  stretch?: { scale: [number, number]; origin: [number, number]; translation: [number, number] };
}

/**
 * Insets (or outsets) a planar face's own outline, then extrudes that smaller
 * outline along the face normal — the standard way to raise a rim or sink a
 * pocket that follows the real edge of a face, rounded corners and all,
 * rather than a box laid over the top of it.
 *
 * Two numbers because it is two things: how far in from the edge, and how far
 * out (or in) to go from there.
 */
export interface OffsetExtrudeOp {
  kind: "offsetExtrude";
  point: Vec3;
  normal: Vec3;
  /** Distance in from the face's edge. Negative overhangs it instead. */
  inset: number;
  /** Along the face normal: positive adds material, negative cuts a pocket. */
  height: number;
}

export type EditOp = PushPullOp | EdgeOp | ShellOp | ResizeFaceOp | OffsetExtrudeOp;

/**
 * A shape produced by pushing/pulling a face of an ordinary object or group.
 * That is no longer expressible as primitive parameters, so — like an
 * imported STL — it stops being parametrically editable: `base` is a frozen
 * snapshot of whatever it was built from (at the local origin, unrotated,
 * unscaled — this node's own position/rotation/scale now own its placement,
 * same split as every other node type), and `ops` replay on top of it, in
 * order, on every rebuild.
 */
export interface EditNode extends NodeBase {
  type: "edit";
  // A Shape Builder result is already one frozen, resolved solid — pushing,
  // pulling, filleting or chamfering it further is exactly as meaningful as
  // doing the same to a Group's fused solid, which this already allowed.
  base: ObjectNode | GroupNode | BuildNode;
  ops: EditOp[];
}

/**
 * The result of the Shape Builder: overlapping solids cut into the pieces
 * their boundaries divide space into, with a chosen subset kept.
 *
 * A "cell" is one such piece, named by a bitmask over `sources` in order:
 * bit i set means source i contains it. So with two sources, 0b01 is
 * A-minus-B, 0b10 is B-minus-A, and 0b11 is their overlap — every boolean of
 * the two is some combination of the three, which is exactly what makes one
 * click-and-alt-click gesture able to express union, subtract and intersect.
 *
 * Like an EditNode this freezes what it was built from, so it stays
 * rebuildable (and the kept set stays revisitable) instead of collapsing to
 * an opaque mesh. Sources keep the placements they had relative to each
 * other — they have to, since the overlap is the whole point — and this
 * node's own transform applies on top, exactly as a group's does.
 */
export interface BuildNode extends NodeBase {
  type: "build";
  sources: SceneNode[];
  /** Cell masks to keep. Empty means nothing survived, which the UI prevents. */
  keep: number[];
  /**
   * When the kept regions fall apart into several separate solids, each one is
   * its own node holding the same sources and the same `keep`. This says which
   * of them the node is: an index into the connected pieces, ordered by where
   * they sit. Absent means the whole result, however many pieces it has.
   */
  piece?: number;
  /** Millimetres the removed regions are grown by, so what was kept pulls back
   *  from them and a printed part has a gap to fit. Absent or 0 = exact. */
  clearance?: number;
}

export type SceneNode = ObjectNode | GroupNode | ImportNode | EditNode | BuildNode;

/** Every cell mask over `count` sources: 1 .. 2^count - 1. */
export function cellMasks(count: number): number[] {
  return Array.from({ length: (1 << count) - 1 }, (_, i) => i + 1);
}

/** Cap on sources in one Shape Builder operation: cells grow as 2^n - 1, and
 *  every one of them costs booleans to find. Four gives 15, which is already
 *  more regions than anyone can keep track of on screen. */
export const MAX_BUILD_SOURCES = 4;

export const isGroup = (n: SceneNode): n is GroupNode => n.type === "group";

/** Where a design is kept. "draft" is a new design the person has not chosen a
 *  home for yet (it still autosaves in this browser so nothing is lost);
 *  "browser" is a design deliberately kept in this browser; "drive" is reserved
 *  for Google Drive. A saved index entry with no location is a design from before
 *  this existed, which was always kept in the browser. */
export type ProjectLocation = "draft" | "browser" | "drive";

/** A folder on the Home page. Folders nest through parentId (null = top level). */
export interface FolderMeta {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: number;
  /** The matching Google Drive folder, once one has been made. */
  driveId?: string;
}

export interface ProjectMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  objectCount: number;
  location?: ProjectLocation;
  /** The folder this design is in; missing or null means the top level. */
  folderId?: string | null;
  /** The matching Google Drive file, once it has been saved there. */
  driveId?: string;
  /** Drive's own "modified" stamp from the last time this design was sent or fetched. */
  driveModified?: string;
  /** True for a design known only from Drive's listing: its contents are not on this
   *  computer yet and are fetched the first time it is opened. */
  remote?: boolean;
  /** Short labels the person added, for finding designs across folders. */
  tags?: string[];
  starred?: boolean;
  /** How many imported files this design uses that are not on this computer (or never reached Drive).
   *  Set when that is discovered, so the Home page can warn before anyone opens it. */
  missingFiles?: number;
}

export interface ProjectData {
  version: number;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  nodes: SceneNode[];
  camera?: {
    mode: CameraMode;
    position: Vec3;
    target: Vec3;
    zoom?: number;
  } | null;
}

export interface ProjectFile {
  format: "shapeforge";
  version: number;
  id?: string;
  name: string;
  exportedAt: number;
  nodes: SceneNode[];
  camera?: {
    mode: CameraMode;
    position: Vec3;
    target: Vec3;
    zoom?: number;
  } | null;
  // Base64-encoded bytes for every "import" node's blobId, so an imported
  // STL/3MF/SVG survives being reopened on another machine or after browser
  // storage is cleared — without this, only the file's name and size are
  // saved and the geometry itself exists nowhere but the exporting browser's
  // IndexedDB.
  blobs?: Record<string, string>;
}

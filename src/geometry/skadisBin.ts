// Outside dimensions exclude the hooks. Keep mounting pitch independent of bin size.
export const hookDefaults = {
  board: 5, hookWidth: 4.6, hookHeight: 14, hookDrop: 6.5, lipThickness: 5.2, roundedClearance: 0.3,
};

export function hookLayout(params: Record<string, number>) {
  const p = { ...hookDefaults, ...params };
  const gap = p.board + p.roundedClearance;
  return { ...p, gap, reach: gap + p.lipThickness };
}

export const sideProfiles = [
  "Level", "Straight Slope", "Soft Slope", "Long Back Slope",
  "Quick Access Drop", "Dual Facet", "Scoop", "Cascade",
];

// Normalized rise from front to back. All profiles are monotone so the
// front edge of a pattern cell determines its minimum available height.
function rise(profile: number, t: number) {
  switch (profile) {
    case 2: return t * t * (3 - 2 * t);
    case 3: return 1 - (1 - t) ** 3;
    case 4: return t ** 3;
    case 5: return t < 0.5 ? t * 0.5 : 1.5 * t - 0.5;
    case 6: return t * t;
    case 7: return t - Math.sin(6 * Math.PI * t) / (6 * Math.PI);
    default: return t;
  }
}

// Keep numeric IDs stable for saved containers.
export const wallStyles = ["Solid", "Honeycomb", "Circles", "Vertical Slots", "Horizontal Slots",
  "Square Grid", "Diamond", "Triangles", "Arch", "X", "Crosshatch", "Wave Slots", "Open Frame"];

export const containerShapes = ["Square", "Rounded Rectangle", "Chamfered Rectangle",
  "Front Chamfer", "Soft Front", "Stepped Edge", "Double Chamfer", "Tapered Front",
  "Faceted Front", "Bow Front", "Shield Front", "Tech Front"];

type XY = [number, number];
// Front is at y=0. Mirror the right outline to keep the mounting face centered.
function footprint(kind: number, x: number, depth: number, edge: number, steps: number): XY[] {
  const e = Math.min(edge, x * 0.75, depth * 0.4);
  if (!kind || e < 0.01) return [[-x,0],[x,0],[x,depth],[-x,depth]];
  const arc = (rear: boolean) => Array.from({length: steps + 1}, (_, i): XY => {
    const t = Math.PI / 2 * i / steps;
    return rear ? [x-e+e*Math.cos(t),depth-e+e*Math.sin(t)] : [x-e+e*Math.sin(t),e-e*Math.cos(t)];
  });
  const bevel: XY[] = [[x-e,0],[x,e]];
  const facet: XY[] = [[x-e,0],[x-e*0.3,e*0.3],[x,e]];
  let right: XY[];
  switch (kind) {
    case 1: right = arc(false); break;
    case 4: right = arc(false); break;
    case 5: right = [[x-e,0],[x-e,e],[x,e]]; break;
    case 6: right = facet; break;
    case 7: right = [[x-e,0],[x,depth*0.65]]; break;
    case 8: right = [[x*0.42,0],[x*0.82,e*0.35],[x,e]]; break;
    case 9: right = Array.from({length: steps+1}, (_, i): XY => [x*i/steps,e*(i/steps)**2]); break;
    case 10: right = [[0,0],[x*0.75,e*0.5],[x,e]]; break;
    case 11: right = [[x-e,0],[x-e*0.5,e*0.5],[x-e*0.5,e],[x,e*1.5]]; break;
    default: right = bevel;
  }
  if (kind === 1) right.push(...arc(true));
  else if (kind === 2 || kind === 6) {
    right.push(...(kind === 2 ? bevel : facet).slice().reverse().map(([u,v]): XY => [u,depth-v]));
  } else right.push([x,depth]);
  return [...right,...right.slice().reverse().filter(([u]) => u > 0).map(([u,v]): XY => [-u,v])];
}

export const binDefaults = {
  containerShape: 0, cornerRadius: 8, edgeSize: 6, curveSegments: 12,
  pocketWidth: 35, pocketSide: 0,
  dividerLayout: 0, gridRows: 2, dividerStyle: 0, dividerMode: 0, dividerHeight: 40, dividerGap: 0,
  accessStyle: 0, lowFront: 30, sideMargin: 9, spread: 0,
  density: 1, patternFaces: 0, topBrim: 0, bottomBrim: 0,
  sideProfile: 1, profileSteps: 50, frontMode: 0, frontHeight: 50,
  ...hookDefaults, hookStyle: 0, spacing: 40, columns: 1, border: 4, notch: 0,
  width: 125, depth: 85, height: 120, frontPercent: 45,
  wall: 3, back: 5, base: 4, pattern: 1, cell: 12,
  hooks: 3, rows: 1, clearance: 0.5,
};

// The original box width stays editable. Add one shared wall and the clear pocket width.
export function pocketOffset(params: Record<string, number>) {
  if (params.dividerLayout !== 4) return 0;
  const pocket = Math.min(120, Math.max(10, params.pocketWidth ?? binDefaults.pocketWidth));
  return (params.pocketSide === 1 ? -1 : 1) * (pocket + (params.wall ?? binDefaults.wall)) / 2;
}

export function binLayout(params: Record<string, number>) {
  const p = { ...binDefaults };
  // Saved documents can supply values outside the inspector's limits.
  for (const key of Object.keys(p) as (keyof typeof p)[]) {
    if (Number.isFinite(params[key])) p[key] = params[key];
  }
  p.cell = Math.min(25, Math.max(10, p.cell));
  p.topBrim = Math.min(100, Math.max(0, p.topBrim));
  p.bottomBrim = Math.min(100, Math.max(0, p.bottomBrim));
  p.width = Math.min(240, Math.max(50, p.width));
  p.depth = Math.min(200, Math.max(45, p.depth));
  p.height = Math.min(240, Math.max(45, p.height));
  p.frontPercent = Math.min(100, Math.max(30, p.frontPercent));
  p.rows = Math.max(1, Math.min(6, Math.round(p.rows)));
  p.hooks = Math.max(0, Math.min(6, Math.round(p.hooks)));
  const offset = pocketOffset(p);
  const added = 2 * Math.abs(offset);
  p.width += added;
  const { width, depth, height, wall, back, base } = p;
  const requestedFront = p.frontMode ? p.frontHeight : height * p.frontPercent / 100;
  const front = p.sideProfile === 0 ? height : Math.min(height, Math.max(base + 3, requestedFront));
  const innerWidth = width - 2 * wall;
  const innerDepth = depth - wall - back;
  const shape = p.containerShape;
  const edge = shape ? Math.max(0, Math.min(shape === 1 ? p.cornerRadius : p.edgeSize,
    (innerWidth - added) * 0.32, innerDepth * 0.36, added ? added - wall - 2 : Infinity)) : 0;
  const rearEdge = [1,2,6].includes(shape) ? edge : 0;
  const segments = Math.min(32, Math.max(4, Math.round(p.curveSegments)));
  const outline = footprint(shape, width / 2, depth, edge, segments);
  const inside = footprint(shape, innerWidth / 2, innerDepth,
    Math.max(0, edge - ([1,4].includes(shape) ? wall : [2,3,6].includes(shape) ? wall*0.55 : 0)), segments)
    .map(([x,y]): XY => [x, y + wall]);
  const clip = p.hookStyle === 3;
  const available = width - 2 * rearEdge - (clip ? 2 * (wall + 10) : 16);
  const target = Math.min(p.hooks || 6, Math.max(1, 1 + Math.floor(available / 40)));
  const widest = target > 1 ? Math.floor(available / (target - 1) / 40) : 1;
  const pitch = p.spread === 1 ? 1 : p.spread === 2 ? Math.round(widest * 0.75)
    : p.spread === 3 ? widest : Math.round(p.spacing / 40);
  p.spacing = 40 * Math.max(1, Math.min(5, pitch));
  if (params.dividerLayout == null && p.columns > 1) p.dividerLayout = 1;
  if (params.accessStyle == null && p.notch) p.accessStyle = 2;
  if (p.accessStyle !== 2) p.notch = 0;
  if (p.dividerLayout !== 1 && p.dividerLayout !== 3) p.columns = 1;
  p.gridRows = [2,3].includes(p.dividerLayout)
    ? Math.max(1, Math.min(6, Math.round(p.gridRows), Math.floor((innerDepth + wall) / (10 + wall)))) : 1;
  p.dividerGap = Math.max(0, Math.min(p.dividerGap, innerDepth / 4, innerWidth / 4));
  p.columns = Math.max(1, Math.min(6, Math.round(p.columns), Math.floor((innerWidth + wall) / (10 + wall))));
  p.border = Math.max(2, Math.min(15, p.border));
  if (added) p.columns = 2;
  const compartment = added ? innerWidth - added : (innerWidth + wall) / p.columns - wall;
  const bays = added
    ? [{ x: -offset, width: compartment }, { x: Math.sign(offset) * (compartment + wall) / 2, width: added - wall }]
    : Array.from({ length: p.columns }, (_, i) =>
        ({ x: (i - (p.columns - 1) / 2) * (compartment + wall), width: compartment }));
  if (offset < 0) bays.reverse();
  const count = p.hookStyle === 2 ? 0 : Math.min(target, Math.max(1, 1 + Math.floor(available / p.spacing)));
  const maxRows = 1 + Math.floor((height - (clip ? 22 + base : 24)) / 40);
  const rows = count ? Math.min(p.rows, maxRows) : 0;
  const rounded = hookLayout(p);
  const gap = p.hookStyle === 1 ? rounded.gap : p.board + p.clearance;
  const reach = !count || clip ? 0 : p.hookStyle === 1 ? rounded.reach : gap + 3.5;
  // Side elevation from front to back. Full-height rear spine carries the hooks.
  const side: [number, number][] = [
    [0, 0], [depth, 0], [depth, height], [depth - back, height],
  ];
  const steps = front === height || p.sideProfile === 1 ? 1 : p.sideProfile === 5 ? 2
    : Math.max(12, Math.min(80, Math.round(p.profileSteps)));
  const rim = Array.from({ length: steps + 1 }, (_, i) =>
    front + (height - front) * rise(p.sideProfile, i / steps));
  for (let i = steps - 1; i >= 0; i--) {
    side.push([wall + innerDepth * i / steps, rim[i]]);
  }
  side.push([0, front]);
  // Use the actual segmented rim, including at low curve resolutions.
  function rimHeight(y: number) {
    const pos = Math.max(0, Math.min(steps, (y - wall) * steps / innerDepth));
    const i = Math.min(steps - 1, Math.floor(pos));
    return rim[i] + (rim[i + 1] - rim[i]) * (pos - i);
  }
  return { ...p, outline, inside, edge, rearEdge, clip, front, rimHeight, innerWidth, innerDepth, innerHeight: height - base,
    bays, compartment, count, rows, maxRows, rowsRequested: p.rows, gap, reach, side };
}

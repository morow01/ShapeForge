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

export const binDefaults = {
  density: 1, patternFaces: 0, topBrim: 0, bottomBrim: 0,
  sideProfile: 1, profileSteps: 50, frontMode: 0, frontHeight: 50,
  ...hookDefaults, hookStyle: 0, spacing: 40, columns: 1, border: 4, notch: 0,
  width: 125, depth: 85, height: 120, frontPercent: 45,
  wall: 3, back: 5, base: 4, pattern: 1, cell: 12,
  hooks: 3, rows: 1, clearance: 0.5,
};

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
  const { width, depth, height, wall, back, base } = p;
  const requestedFront = p.frontMode ? p.frontHeight : height * p.frontPercent / 100;
  const front = p.sideProfile === 0 ? height : Math.min(height, Math.max(base + 3, requestedFront));
  const innerWidth = width - 2 * wall;
  const innerDepth = depth - wall - back;
  p.spacing = 40 * Math.max(1, Math.min(3, Math.round(p.spacing / 40)));
  p.columns = Math.max(1, Math.min(6, Math.round(p.columns), Math.floor((innerWidth + wall) / (10 + wall))));
  p.border = Math.max(2, Math.min(15, p.border));
  const compartment = (innerWidth + wall) / p.columns - wall;
  const count = p.hookStyle === 2 ? 0 : Math.min(p.hooks || 6, 1 + Math.floor((width - 16) / p.spacing));
  const maxRows = 1 + Math.floor((height - 24) / 40);
  const rows = count ? Math.min(p.rows, maxRows) : 0;
  const rounded = hookLayout(p);
  const gap = p.hookStyle === 1 ? rounded.gap : p.board + p.clearance;
  const reach = !count ? 0 : p.hookStyle === 1 ? rounded.reach : gap + 3.5;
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
  return { ...p, front, rimHeight, innerWidth, innerDepth, innerHeight: height - base,
    compartment, count, rows, maxRows, rowsRequested: p.rows, gap, reach, side };
}

// Outside dimensions exclude the hooks. Keep mounting pitch independent of bin size.
export const hookDefaults = {
  board: 5, hookWidth: 4.6, hookHeight: 14, hookDrop: 6.5, lipThickness: 5.2, roundedClearance: 0.3,
};

export function hookLayout(params: Record<string, number>) {
  const p = { ...hookDefaults, ...params };
  const gap = p.board + p.roundedClearance;
  return { ...p, gap, reach: gap + p.lipThickness };
}

export const binDefaults = {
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
  p.cell = Math.max(10, p.cell);
  p.width = Math.min(240, Math.max(50, p.width));
  p.depth = Math.min(200, Math.max(45, p.depth));
  p.height = Math.min(240, Math.max(45, p.height));
  p.frontPercent = Math.min(100, Math.max(30, p.frontPercent));
  p.rows = Math.max(1, Math.min(6, Math.round(p.rows)));
  p.hooks = Math.max(0, Math.min(6, Math.round(p.hooks)));
  const { width, depth, height, wall, back, base } = p;
  const front = height * p.frontPercent / 100;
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
    [wall, front], [0, front],
  ];
  return { ...p, front, innerWidth, innerDepth, innerHeight: height - base,
    compartment, count, rows, maxRows, rowsRequested: p.rows, gap, reach, side };
}

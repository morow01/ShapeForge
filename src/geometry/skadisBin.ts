// Outside dimensions exclude the hooks. Keep mounting pitch independent of bin size.
export const binDefaults = {
  width: 125, depth: 85, height: 120, frontPercent: 45,
  wall: 3, back: 5, base: 4, pattern: 1, cell: 12,
  hooks: 3, rows: 1, board: 5, clearance: 0.5,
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
  p.rows = Math.max(1, Math.min(3, Math.round(p.rows)));
  p.hooks = Math.max(1, Math.min(6, Math.round(p.hooks)));
  const { width, depth, height, wall, back, base } = p;
  const front = height * p.frontPercent / 100;
  const innerWidth = width - 2 * wall;
  const innerDepth = depth - wall - back;
  const count = Math.min(p.hooks, 1 + Math.floor((width - 16) / 40));
  const rows = Math.min(p.rows, 1 + Math.floor((height - 24) / 40));
  const gap = p.board + p.clearance;
  const reach = gap + 3.5;
  // Side elevation from front to back. Full-height rear spine carries the hooks.
  const side: [number, number][] = [
    [0, 0], [depth, 0], [depth, height], [depth - back, height],
    [wall, front], [0, front],
  ];
  return { ...p, front, innerWidth, innerDepth, innerHeight: height - base,
    count, rows, rowsRequested: p.rows, gap, reach, side };
}

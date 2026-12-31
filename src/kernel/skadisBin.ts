import { draw, makeCylinder, makeBaseBox, makeCompound, type Shape3D } from "replicad";
import { binLayout, hookLayout } from "../geometry/skadisBin.ts";

type Point = [number, number];
function prism(points: Point[], plane: "YZ" | "XZ", length: number) {
  let path = draw(points[0]);
  for (const point of points.slice(1)) path = path.lineTo(point);
  return path.close().sketchOnPlane(plane).extrude(length) as Shape3D;
}

// Neck and retaining lip share a rounded crown. XZ extrudes toward -Y.
export function makeRoundedHook(params: Record<string, number>, embed = 0) {
  const p = hookLayout(params);
  const r = p.hookWidth / 2;
  const top = p.hookHeight - p.hookDrop - r;
  function capsule(bottom: number, end: number, length: number) {
    return draw([-r, bottom + r]).lineTo([-r, top])
      .threePointsArcTo([r, top], [0, top + r]).lineTo([r, bottom + r])
      .threePointsArcTo([-r, bottom + r], [0, bottom]).close()
      .sketchOnPlane("XZ").extrude(length).translate([0, end, 0]) as Shape3D;
  }
  return capsule(0, p.gap, p.gap + embed).fuse(capsule(-p.hookDrop, p.reach, p.lipThickness)) as Shape3D;
}

export function makeSkadisBin(params: Record<string, number>) {
  const p = binLayout(params);
  const { width, depth, height, wall, base, innerWidth, innerDepth, front } = p;
  // Build from y=0 at the front. YZ extrudes toward +X, XZ toward -Y.
  const outer = prism(p.side, "YZ", width).translate([-width / 2, 0, 0]);
  let body: Shape3D = outer;
  const notchWidth = p.compartment * 0.65;
  const notchZ = front - (front - base) * p.notch / 100;
  const centres = Array.from({ length: p.columns }, (_, i) =>
    (i - (p.columns - 1) / 2) * (p.compartment + wall));
  for (const x of centres) {
    const cavity = makeBaseBox(p.compartment, innerDepth, height)
      .translate([x, wall + innerDepth / 2, base]);
    body = body.cut(cavity) as Shape3D;
    if (p.notch) {
      body = body.cut(makeBaseBox(notchWidth, wall + 2, height)
        .translate([x, wall / 2, notchZ])) as Shape3D;
    }
  }

  if (p.pattern) {
    const cutters: Shape3D[] = [];
    const radius = p.cell / Math.sqrt(3);
    const pitch = p.cell + 3;
    // Both sides share a cutter across the empty cavity. Reject whole cells
    // near the sloping rim so no thin partial webs are left behind.
    for (const side of [true, false]) {
      const span = side ? innerDepth : innerWidth;
      const start = side ? wall : -innerWidth / 2;
      const slope = side ? (height - front) / innerDepth : 0;
      for (let row = 0; ; row++) {
        const z = base + p.border + radius + row * pitch * Math.sqrt(3) / 2;
        if (z + radius + p.border > (side ? height : front)) break;
        const n = Math.floor((span - 2 * p.border - p.cell) / pitch) + 1 - row % 2;
        for (let i = 0; i < n; i++) {
          const u = start + span / 2 + (i - (n - 1) / 2) * pitch;
          if (z + radius + p.border > front + slope * (u - start - p.cell / 2)) continue;
          if (!side && p.notch && z + radius + p.border > notchZ &&
              centres.some(x => Math.abs(x - u) < (notchWidth + p.cell) / 2 + p.border)) continue;
          const hex = Array.from({ length: 6 }, (_, j): Point => [
            u + radius * Math.sin(j * Math.PI / 3), z + radius * Math.cos(j * Math.PI / 3),
          ]);
          const starts = !side ? [wall + 1] : p.columns === 1
            ? [-width / 2 - 1] : [-width / 2 - 1, width / 2 - wall - 1];
          const length = (side && p.columns === 1 ? width : wall) + 2;
          for (const offset of starts) {
            cutters.push(p.pattern === 2
              ? makeCylinder(p.cell / 2, length, side ? [offset, u, z] : [u, offset, z],
                  side ? [1, 0, 0] : [0, -1, 0])
              : side ? prism(hex, "YZ", length).translate([offset, 0, 0])
                : prism(hex, "XZ", length).translate([0, offset, 0]));
          }
        }
      }
    }
    if (cutters.length) body = body.cut(makeCompound(cutters) as Shape3D) as Shape3D;
  }

  // A 4 mm wide tab has 13 mm of vertical space in a nominal 5 x 15 slot.
  // Taper from a 6.2 mm root to a 5 mm neck, with a 6 mm drop behind the board.
  const { gap, reach } = p;
  const hook: Point[] = [[-1, 0], [gap - 0.3, 0], [gap, -0.3], [gap, -5.3],
    [gap + 0.7, -6], [reach - 0.7, -6], [reach, -5.3], [reach, 4],
    [reach - 1, 5], [3, 5], [0, 6.2], [-1, 6.2]];
  for (let r = 0; r < p.rows; r++) {
    for (let i = 0; i < p.count; i++) {
      const x = (i - (p.count - 1) / 2) * p.spacing;
      const z = height - 12 - r * 40;
      const tab = p.hookStyle === 1 ? makeRoundedHook(params, 1).translate([x, depth, z])
        : prism(hook, "YZ", 4).translate([x - 2, depth, z]);
      body = body.fuse(tab) as Shape3D;
    }
  }
  return body.translate([0, -(depth + reach) / 2, 0]);
}

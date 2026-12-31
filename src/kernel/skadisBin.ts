import { draw, makeBaseBox, makeCompound, type Shape3D } from "replicad";
import { binLayout } from "../geometry/skadisBin.ts";

type Point = [number, number];
function prism(points: Point[], plane: "YZ" | "XZ", length: number) {
  let path = draw(points[0]);
  for (const point of points.slice(1)) path = path.lineTo(point);
  return path.close().sketchOnPlane(plane).extrude(length) as Shape3D;
}

export function makeSkadisBin(params: Record<string, number>) {
  const p = binLayout(params);
  const { width, depth, height, wall, base, innerWidth, innerDepth, front } = p;
  // Build from y=0 at the front. YZ extrudes toward +X, XZ toward -Y.
  const outer = prism(p.side, "YZ", width).translate([-width / 2, 0, 0]);
  const cavity = makeBaseBox(innerWidth, innerDepth, height)
    .translate([0, wall + innerDepth / 2, base]);
  let body = outer.cut(cavity) as Shape3D;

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
        const z = base + 4 + radius + row * pitch * Math.sqrt(3) / 2;
        if (z + radius + 4 > (side ? height : front)) break;
        const n = Math.floor((span - 8 - p.cell) / pitch) + 1 - row % 2;
        for (let i = 0; i < n; i++) {
          const u = start + span / 2 + (i - (n - 1) / 2) * pitch;
          if (z + radius + 4 > front + slope * (u - start - p.cell / 2)) continue;
          const hex = Array.from({ length: 6 }, (_, j): Point => [
            u + radius * Math.sin(j * Math.PI / 3), z + radius * Math.cos(j * Math.PI / 3),
          ]);
          cutters.push(side
            ? prism(hex, "YZ", width + 2).translate([-width / 2 - 1, 0, 0])
            : prism(hex, "XZ", wall + 2).translate([0, wall + 1, 0]));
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
      const x = (i - (p.count - 1) / 2) * 40;
      const tab = prism(hook, "YZ", 4).translate([x - 2, depth, height - 12 - r * 40]);
      body = body.fuse(tab) as Shape3D;
    }
  }
  return body.translate([0, -(depth + reach) / 2, 0]);
}

// Run with Node 24 from the repository root.
import assert from "node:assert/strict";
import init from "../node_modules/replicad-opencascadejs/dist/replicad_single.cjs";
import { measureVolume, setOC } from "replicad";
import { binLayout, containerShapes, pocketOffset } from "../src/geometry/skadisBin.ts";
import { makeSkadisBin } from "../src/kernel/skadisBin.ts";

setOC(await init());
const legacy = binLayout({ columns: 3, notch: 25 });
assert.equal(legacy.columns, 3);
assert.equal(legacy.notch, 25);
assert.equal(legacy.hookStyle, 0);
assert.equal(binLayout({ width: 220, hooks: 2, spread: 3 }).spacing, 200);
assert.equal(binLayout({ width: 220, hooks: 2, spread: 1 }).spacing, 40);
assert.equal(binLayout({ dividerLayout: 2, columns: 4, gridRows: 3 }).columns, 1);

async function checkMesh(params) {
  const shape = makeSkadisBin(params);
  assert.ok(measureVolume(shape) > 0);
  const mesh = Buffer.from(await shape.blobSTL({ binary: true, tolerance: 0.02 }).arrayBuffer());
  const edges = new Map();
  for (let i = 84; i < mesh.length; i += 50) {
    const points = [12, 24, 36].map(offset =>
      [0, 4, 8].map(axis => mesh.readFloatLE(i + offset + axis)).join(","));
    points.forEach((v, k) => {
      const edge = [v, points[(k + 1) % 3]].sort().join("|");
      edges.set(edge, (edges.get(edge) ?? 0) + 1);
    });
  }
  assert.ok(edges.size > 0 && [...edges.values()].every(n => n === 2), JSON.stringify(params));
}

for (const pocketSide of [0, 1]) {
  const params = { width: 192, depth: 84, height: 145, wall: 3, dividerLayout: 4,
    pocketSide, pocketWidth: 35, hookStyle: 1, rows: 2, hooks: 3 };
  const bin = binLayout(params);
  assert.equal(bin.width, 230);
  assert.deepEqual(bin.bays.map(b => b.width), pocketSide ? [35, 186] : [186, 35]);
  assert.equal(bin.bays[pocketSide].x + pocketOffset(params), 0);
  assert.equal(bin.bays[1].x - bin.bays[0].x - (186 + 35) / 2, 3);
  assert.equal(bin.innerDepth, 76);
  await checkMesh({ ...params, pattern: pocketSide ? 12 : 1, accessStyle: 2, notch: 25 });
}

for (const containerShape of containerShapes.keys()) {
  const grid = { containerShape, dividerLayout: 3, columns: 2, gridRows: 2,
    dividerStyle: 1, dividerMode: 1, dividerHeight: 40, dividerGap: 2,
    accessStyle: 1, lowFront: 24 };
  await checkMesh({ ...grid, pattern: 5, hookStyle: 1 });
  await checkMesh({ ...grid, pattern: 12, hookStyle: 3, width: 80,
    depth: 60, height: 80, edgeSize: 18, cornerRadius: 18 });
}
console.log("Passed both mesh configurations for all", containerShapes.length, "container shapes");

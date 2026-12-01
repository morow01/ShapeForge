import { DEFAULT_OBJECT_COLOR, isGroup } from "./types";
import type { GroupNode, SceneNode } from "./types";

/** Depth-first walk over the whole forest. */
export function* walk(nodes: SceneNode[]): Generator<SceneNode> {
  for (const n of nodes) {
    yield n;
    if (isGroup(n)) yield* walk(n.children);
  }
}

export function findNode(nodes: SceneNode[], id: string): SceneNode | null {
  for (const n of walk(nodes)) if (n.id === id) return n;
  return null;
}

/** Recursively resolves the display color for any node type (object, edit, group). */
export function resolveNodeColor(node: SceneNode | null | undefined): string {
  if (!node) return DEFAULT_OBJECT_COLOR;
  // A plain Group is drawn in the colours of its parts, so its swatch shows
  // theirs rather than a flag of its own that a later change to a part leaves
  // stale (the Group showed green while everything inside it was brown).
  if (isGroup(node) && node.op === "assembly") {
    for (const child of node.children) {
      const c = resolveNodeColor(child);
      if (c && c !== DEFAULT_OBJECT_COLOR) return c;
    }
  }
  if (node.color) return node.color;
  if (node.type === "edit") {
    return resolveNodeColor(node.base);
  }
  if (node.type === "build") {
    for (const source of node.sources) {
      const c = resolveNodeColor(source);
      if (c && c !== DEFAULT_OBJECT_COLOR) return c;
    }
  }
  if (isGroup(node)) {
    for (const child of node.children) {
      const c = resolveNodeColor(child);
      if (c && c !== DEFAULT_OBJECT_COLOR) return c;
    }
  }
  return DEFAULT_OBJECT_COLOR;
}

/** Recursively resolves whether a node is translucent. */
export function resolveNodeTransparent(node: SceneNode | null | undefined): boolean {
  if (!node) return false;
  // A plain Group is as see-through as what is drawn inside it, not as its own
  // flag says: its parts carry the real setting, and a part changed on its own
  // afterwards must show in the Group's toggle too.
  if (isGroup(node) && node.op === "assembly") return node.children.some(resolveNodeTransparent);
  if (node.transparent !== undefined) return node.transparent;
  if (node.type === "edit") {
    return resolveNodeTransparent(node.base);
  }
  if (node.type === "build") return node.sources.some(resolveNodeTransparent);
  if (isGroup(node)) {
    return node.children.some(resolveNodeTransparent);
  }
  return false;
}

/** Whether a part's edge lines are hidden. An edit made from an object that
 *  already had its lines hidden keeps them hidden. */
export function resolveNodeHideLines(node: SceneNode | null | undefined): boolean {
  if (!node) return false;
  if (node.hideLines !== undefined) return node.hideLines;
  if (node.type === "edit") return resolveNodeHideLines(node.base);
  return false;
}

/** Replaces one node in place, rebuilding only the branches that contain it. */
export function updateNode(
  nodes: SceneNode[],
  id: string,
  fn: (n: SceneNode) => SceneNode,
): SceneNode[] {
  return nodes.map((n) => {
    if (n.id === id) return fn(n);
    if (isGroup(n)) {
      const children = updateNode(n.children, id, fn);
      return children === n.children ? n : { ...n, children };
    }
    return n;
  });
}

/** Removes the given ids wherever they appear, returning what was removed. */
export function extractNodes(
  nodes: SceneNode[],
  ids: Set<string>,
): { remaining: SceneNode[]; removed: SceneNode[] } {
  const removed: SceneNode[] = [];

  const prune = (list: SceneNode[]): SceneNode[] => {
    const out: SceneNode[] = [];
    for (const n of list) {
      if (ids.has(n.id)) {
        removed.push(n);
        continue;
      }
      if (isGroup(n)) {
        const children = prune(n.children);
        out.push(children === n.children ? n : { ...n, children });
      } else {
        out.push(n);
      }
    }
    return out;
  };

  return { remaining: prune(nodes), removed };
}

/**
 * Removes the given ids from anywhere in the tree, including inside an edit's base shape, and takes out any
 * group or edit left with nothing in it. (extractNodes stops at edits and keeps emptied groups, which is right
 * for cut and paste but not for clearing out objects whose imported files are gone.) Shape Builder results
 * are left alone: removing one of their sources would change which regions they keep.
 */
export function removeNodesDeep(nodes: SceneNode[], ids: Set<string>): SceneNode[] {
  const prune = (list: SceneNode[]): SceneNode[] => {
    const out: SceneNode[] = [];
    for (const n of list) {
      if (ids.has(n.id)) continue;
      if (isGroup(n)) {
        const children = prune(n.children);
        if (n.children.length > 0 && children.length === 0) continue;
        const unchanged = children.length === n.children.length && children.every((c, i) => c === n.children[i]);
        out.push(unchanged ? n : { ...n, children });
      } else if (n.type === "edit") {
        const base = prune([n.base])[0] as typeof n.base | undefined;
        if (!base) continue;
        out.push(base === n.base ? n : { ...n, base });
      } else {
        out.push(n);
      }
    }
    return out;
  };
  return prune(nodes);
}

/** The parent list containing `id`, or the roots when it is top level. */
export function parentOf(nodes: SceneNode[], id: string): SceneNode | null {
  for (const n of walk(nodes)) {
    if (isGroup(n) && n.children.some((c) => c.id === id)) return n;
  }
  return null;
}

/** True when any of `ids` sits inside a group rather than at the top level. */
export function anyNested(nodes: SceneNode[], ids: Set<string>): boolean {
  for (const id of ids) if (parentOf(nodes, id)) return true;
  return false;
}

/** Index of the first of `ids` among the roots, for insertion ordering. */
export function firstRootIndex(nodes: SceneNode[], ids: Set<string>): number {
  const i = nodes.findIndex((n) => ids.has(n.id));
  return i === -1 ? nodes.length : i;
}

/** Ids of every locked node plus everything inside a locked group or edit. */
export function lockedIds(nodes: SceneNode[]): Set<string> {
  const out = new Set<string>();
  const visit = (n: SceneNode, inherited: boolean) => {
    const locked = inherited || !!n.locked;
    if (locked) out.add(n.id);
    if (isGroup(n)) for (const c of n.children) visit(c, locked);
    else if (n.type === "edit") visit(n.base, locked);
  };
  for (const n of nodes) visit(n, false);
  return out;
}

/** Returns the highest ancestor assembly group for `id`, or the node itself if it is an assembly group. */
export function findAssemblyOwner(nodes: SceneNode[], id: string): GroupNode | null {
  const n = findNode(nodes, id);
  if (!n) return null;
  let target: GroupNode | null = isGroup(n) && n.op === "assembly" ? n : null;
  let p = parentOf(nodes, n.id);
  while (p && isGroup(p)) {
    if (p.op === "assembly") target = p;
    p = parentOf(nodes, p.id);
  }
  return target;
}


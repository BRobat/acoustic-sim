import { mod } from './geometry';
import { RoomDoc, Vertex, Wall } from './types';

/**
 * Low-level helpers for editing the vertex/wall loop while keeping
 * `walls[i]` = `vertices[i]` → `vertices[i + 1]`.
 */

/** Inserts `vertex` right after vertex `i`, splitting wall `i`; the new wall (from `vertex`) is `newWall`. */
export function insertVertexAfter(doc: RoomDoc, i: number, vertex: Vertex, newWall: Wall): RoomDoc {
  const vertices = [...doc.vertices];
  const walls = [...doc.walls];
  vertices.splice(i + 1, 0, vertex);
  walls.splice(i + 1, 0, newWall);
  return { ...doc, vertices, walls };
}

/**
 * Removes vertex `j`, joining wall `j - 1` (incoming) and wall `j` (outgoing) into one wall.
 * `keep` chooses which of the two walls' id/material survives.
 */
export function removeVertex(doc: RoomDoc, j: number, keep: 'incoming' | 'outgoing'): RoomDoc {
  const n = doc.vertices.length;
  const prev = mod(j - 1, n);
  const walls = [...doc.walls];
  if (keep === 'outgoing') walls[prev] = doc.walls[j];
  walls.splice(j, 1);
  const vertices = [...doc.vertices];
  vertices.splice(j, 1);
  return { ...doc, vertices, walls };
}

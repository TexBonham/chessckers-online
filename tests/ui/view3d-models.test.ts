import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { PieceModels, buildChessPiece, buildDisc } from '../../src/ui/view3d/models';
import { DISC_HEIGHT } from '../../src/ui/view3d/geometry';

const size = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
const meshes = (o: THREE.Object3D) => {
  const out: THREE.Mesh[] = [];
  o.traverse((c) => {
    if (c instanceof THREE.Mesh) {
      out.push(c);
    }
  });
  return out;
};
const material = new THREE.MeshStandardMaterial();

describe('placeholder chess pieces', () => {
  it('builds every kind standing on y = 0, inside its square, taller in the usual order', () => {
    const heights: Record<string, number> = {};
    for (const kind of ['P', 'N', 'B', 'R', 'Q', 'K'] as const) {
      const piece = buildChessPiece(kind, material);
      const box = new THREE.Box3().setFromObject(piece);
      expect(box.min.y).toBeCloseTo(0, 5);
      expect(size(piece).x).toBeLessThanOrEqual(0.8);
      expect(size(piece).z).toBeLessThanOrEqual(0.8);
      heights[kind] = size(piece).y;
    }
    expect(heights.P).toBeLessThan(heights.R);
    expect(heights.R).toBeLessThan(heights.B);
    expect(heights.B).toBeLessThan(heights.Q);
    expect(heights.Q).toBeLessThan(heights.K);
    expect(heights.N).toBeGreaterThan(heights.P);
  });

  it('gives the knight a head and the king a cross on top of the turned body', () => {
    expect(meshes(buildChessPiece('N', material)).length).toBeGreaterThan(1);
    expect(meshes(buildChessPiece('K', material)).length).toBeGreaterThan(2);
    expect(meshes(buildChessPiece('P', material))).toHaveLength(1);
  });
});

describe('placeholder checkers', () => {
  it('is one disc height tall with a rim, and a king gets a gold band', () => {
    const pawn = buildDisc(material, material, false, material);
    expect(size(pawn).y).toBeCloseTo(DISC_HEIGHT, 2);
    expect(meshes(pawn)).toHaveLength(2);
    expect(meshes(buildDisc(material, material, true, material))).toHaveLength(3);
  });
});

describe('PieceModels', () => {
  it('hands out separate copies and lets a loaded model replace a placeholder', () => {
    const models = new PieceModels();
    const a = models.chess('Q', material);
    const b = models.chess('Q', material);
    expect(a).not.toBe(b);
    const custom = new THREE.Group();
    custom.add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.2, 0.4).translate(0, 0.6, 0)));
    models.set('Q', custom);
    const swapped = models.chess('Q', material);
    expect(size(swapped).y).toBeCloseTo(1.2, 5);
    expect(meshes(swapped).every((m) => m.material === material)).toBe(true);
  });
});

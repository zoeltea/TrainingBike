import * as THREE from 'three';
import type { Road3DVisual } from './routeTo3dSpline';

export function addTeaGarden(
  road: Pick<Road3DVisual, 'group' | 'totalDistanceM'>,
  banks: THREE.BufferGeometry,
  step: number,
  columns: number,
  split: number,
  isClearOfRoad?: (x: number, z: number, minClearanceM: number) => boolean,
) {
  const length = Math.min(1000, road.totalDistanceM);
  const leaves = new THREE.DodecahedronGeometry(1, 0);
  const blade = new THREE.ConeGeometry(0.035, 1, 3);
  const material = new THREE.MeshLambertMaterial({ flatShading: true });
  const bushes = new THREE.InstancedMesh(leaves, material, Math.ceil(length) * 6);
  const grass = new THREE.InstancedMesh(blade, material, Math.ceil(length) * 32);
  const pose = new THREE.Object3D();
  let seed = 87;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let shrubCount = 0;
  let bladeCount = 0;
  const tint = new THREE.Color();
  for (let meter = 0; meter < length; meter++) {
    // Use the same diagonal as the indexed terrain triangles.
    const place = (column: number, across: number, distance: number, height: number) => {
      const row = Math.floor(distance / step);
      const span = Math.min(step, road.totalDistanceM - row * step);
      const along = (distance - row * step) / span;
      const index = row * columns + column;
      const positions = banks.getAttribute('position');
      const start = new THREE.Vector3().fromBufferAttribute(positions, index);
      const next = new THREE.Vector3().fromBufferAttribute(positions, index + 1);
      const forward = new THREE.Vector3().fromBufferAttribute(positions, index + columns);
      const edge = next.clone().sub(start);
      if (across + along <= 1) {
        pose.position.copy(start).lerp(forward, along).addScaledVector(edge, across);
      } else {
        const end = start.fromBufferAttribute(positions, index + columns + 1);
        pose.position.copy(end).multiplyScalar(across + along - 1)
          .addScaledVector(next, 1 - along).addScaledVector(forward, 1 - across);
      }
      pose.position.y += height;
      return Math.atan2(-edge.z, edge.x);
    };
    for (const side of [-1, 1]) {
      for (let row = 0; row < 3; row++) {
        const column = side < 0 ? split - 3 : split + 2;
        const fraction = (0.16 + row * 0.24 + random() * 0.015) * (side < 0 ? 16.5 / 10.8 : 1);
        const yaw = place(column, side < 0 ? 1 - fraction : fraction, meter, 0.04);
        const sY = 0.68 + random() * 0.28;
        const tintL = 0.16 + random() * 0.085;
        if (isClearOfRoad && !isClearOfRoad(pose.position.x, pose.position.z, 4.9)) continue;
        pose.rotation.set(0, yaw, side * 0.29);
        pose.scale.set(1.14, sY, 1.15);
        pose.updateMatrix();
        bushes.setMatrixAt(shrubCount, pose.matrix);
        bushes.setColorAt(shrubCount++, tint.setHSL(0.205 + row * 0.009, 0.48, tintL));
      }
      for (let i = 0; i < 16; i++) {
        const fraction = 0.07 + random() * 0.52;
        const height = 0.1 + random() * 0.25;
        const distance = meter + random() * (Math.min(length, meter + 1) - meter);
        const yaw = place(side < 0 ? split - 2 : split, side < 0 ? 1 - fraction : fraction, distance, height * 0.36);
        const r1 = random() - 0.5;
        const r2 = random() - 0.5;
        const hCol = 0.18 + random() * 0.06;
        const lCol = 0.19 + random() * 0.14;
        if (isClearOfRoad && !isClearOfRoad(pose.position.x, pose.position.z, 4.6)) continue;
        pose.rotation.set(r1, yaw, r2);
        pose.scale.set(1, height, 1);
        pose.updateMatrix();
        grass.setMatrixAt(bladeCount, pose.matrix);
        grass.setColorAt(bladeCount++, tint.setHSL(hCol, 0.5, lCol));
      }
    }
  }
  bushes.castShadow = true;
  bushes.receiveShadow = true;
  bushes.count = shrubCount;
  grass.count = bladeCount;
  road.group.add(bushes, grass);
  return () => {
    bushes.dispose();
    grass.dispose();
    leaves.dispose();
    blade.dispose();
    material.dispose();
  };
}

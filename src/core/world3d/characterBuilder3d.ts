import * as T from 'three';
import type { RiderAvatarConfig } from '../garage/catalog';

/**
 * Builds sculpted anatomical character traits aligned accurately to headGroup local coordinates:
 *   neck center: (0, -0.032, -0.012)
 *   head center: (0, +0.062, +0.012), radius ~0.098 (chin y=-0.034, crown y=+0.160, nose z=+0.110)
 *   ears:        (+-0.088, +0.058, +0.005)
 *   helmetShell: (0, +0.086, -0.012), retentionDial: (0, +0.048, -0.105)
 */
export function characterDetails(
  a: RiderAvatarConfig,
  head: T.Group,
  hair: T.MeshStandardMaterial,
  shell: T.Material,
  torso: T.Group,
  pelvis: T.Group,
  ears?: { left: T.Mesh; right: T.Mesh },
) {
  const widthMap: Record<RiderAvatarConfig['body'], number> = {
    male_lean: 0.92,
    male_athletic: 1.02,
    male_power: 1.15,
    female_lean: 0.84,
    female_athletic: 0.93,
  };
  const width = widthMap[a.body];
  torso.scale.x = width;
  torso.scale.z = a.body.startsWith('female') ? width * 0.96 : width;
  pelvis.scale.x = a.body.startsWith('female') ? 1.06 : width;

  hair.color.set(a.hairColor);

  function oval(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    material: T.Material = hair,
    parent: T.Object3D = head,
  ) {
    const m = new T.Mesh(new T.SphereGeometry(1, 18, 14), material);
    m.position.set(x, y, z);
    m.scale.set(w, h, d);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  const tail = new T.Group();
  const tailTip = new T.Group();

  if (a.hair === 'sport_hijab') {
    // Hide ears so they never clip through the sport hijab wrap!
    if (ears) {
      ears.left.visible = false;
      ears.right.visible = false;
    }
    // Seamless aerodynamic inner sport hijab cap wrapping skull & nape under helmet
    oval(0, 0.058, -0.006, 0.102, 0.108, 0.105);
    // Side cheek/jaw framing panels
    for (const side of [-1, 1]) {
      oval(side * 0.076, 0.046, 0.022, 0.028, 0.078, 0.056);
    }
    // Contoured neck-drape collar tucking neatly into the long-sleeve jersey neckline
    const neckWrap = new T.Mesh(new T.CylinderGeometry(0.068, 0.088, 0.125, 18), hair);
    neckWrap.position.set(0, -0.026, -0.008);
    neckWrap.castShadow = true;
    head.add(neckWrap);
    // Lower chin wrap smoothing transition
    oval(0, 0.005, 0.036, 0.076, 0.042, 0.062);
  } else {
    if (ears) {
      ears.left.visible = true;
      ears.right.visible = true;
    }
    if (a.beard !== 'none') {
      // Positioned cleanly along the chin & jawline (head center y=0.062 -> chin y=0.010, z=0.058)
      oval(0, 0.014, 0.054, 0.068, a.beard === 'beard' ? 0.048 : 0.028, 0.054);
    }
    if (a.hair === 'bun') {
      oval(0, 0.046, -0.108, 0.046, 0.046, 0.044);
    }
    if (a.hair === 'medium_wave') {
      for (let i = -2; i <= 2; i++) {
        oval(i * 0.031, 0.038, -0.082 + Math.abs(i) * 0.008, 0.034, 0.054, 0.036);
      }
    }
    if (a.hair === 'ponytail') {
      // Exits cleanly beneath the helmet occipital retention dial (y=0.048, z=-0.105)
      tail.position.set(0, 0.038, -0.104);
      head.add(tail);
      const upperLock = oval(0, -0.048, -0.044, 0.031, 0.078, 0.03, hair, tail);
      upperLock.rotation.x = 0.62;
      tailTip.position.set(0, -0.095, -0.082);
      tail.add(tailTip);
      const lowerLock = oval(0, -0.042, -0.026, 0.021, 0.064, 0.021, hair, tailTip);
      lowerLock.rotation.x = 0.52;
    }
  }

  // Sculpted MTB trail peak visor attached cleanly at the helmet brow
  if (a.helmet === 'mtb_visor') {
    const visorPeak = oval(0, 0.114, 0.128, 0.114, 0.011, 0.082, shell);
    visorPeak.rotation.x = 0.16;
  }

  // Sleek tapered Time Trial teardrop tail flowing back over crouched shoulders
  if (a.helmet === 'tt_teardrop') {
    const tailShell = oval(0, 0.104, -0.132, 0.094, 0.062, 0.165, shell);
    tailShell.rotation.x = -0.08;
  }

  return (angle: number, speedKmh: number) => {
    const windLift = Math.min(0.68, speedKmh / 62);
    tail.rotation.x = 0.09 * Math.sin(angle * 2) + windLift;
    tail.rotation.z = 0.14 * Math.cos(angle);
    tailTip.rotation.x = 0.12 * Math.sin(angle * 2 - 0.7) + windLift * 0.35;
    tailTip.rotation.z = 0.12 * Math.cos(angle - 0.6);
  };
}

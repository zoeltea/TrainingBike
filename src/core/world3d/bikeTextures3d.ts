import * as T from 'three';
import type { RiderAvatarConfig } from '../garage/catalog';

const pool = new Map<string, { texture: T.CanvasTexture; users: number }>();

export function textureLease() {
  const keys: string[] = [];

  function acquire(
    key: string,
    w: number,
    h: number,
    paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
    options: { linear?: boolean; clamp?: boolean } = {},
  ) {
    let entry = pool.get(key);
    if (!entry) {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, w, h);
      paint(ctx, w, h);
      const texture = new T.CanvasTexture(canvas);
      texture.wrapS = options.clamp ? T.ClampToEdgeWrapping : T.RepeatWrapping;
      texture.wrapT = options.clamp ? T.ClampToEdgeWrapping : T.RepeatWrapping;
      texture.anisotropy = 8;
      if (!options.linear) texture.colorSpace = T.SRGBColorSpace;
      entry = { texture, users: 0 };
    }
    pool.delete(key);
    pool.set(key, entry);
    entry.users++;
    keys.push(key);
    return entry.texture;
  }

  function dispose() {
    for (const key of keys.splice(0)) {
      const e = pool.get(key);
      if (e) e.users--;
    }
    for (const [key, entry] of pool) {
      if (pool.size <= 32) break;
      if (entry.users <= 0) {
        entry.texture.dispose();
        pool.delete(key);
      }
    }
  }

  /**
   * Pro-peloton cycling jersey procedural textures (512x512) with all 6 studio patterns,
   * tailored 3 rear cycling pockets, collar trim, hem gripper, and breathable knit weave.
   */
  function jersey(pattern: RiderAvatarConfig['pattern'], color: string) {
    return acquire(`jersey:${pattern}:${color}`, 512, 512, (c) => {
      const accent = new T.Color(color || '#f05423');
      const deepNavy = new T.Color('#182534');
      const midTone = accent.clone().lerp(deepNavy, 0.44);
      const brightTop = accent.clone().lerp(new T.Color('#ffffff'), 0.22);

      if (pattern === 'pro_chevron') {
        c.fillStyle = `#${deepNavy.getHexString()}`;
        c.fillRect(0, 0, 512, 512);
        c.fillStyle = `#${brightTop.getHexString()}`;
        c.fillRect(0, 0, 512, 162);

        c.fillStyle = `#${accent.getHexString()}`;
        c.beginPath();
        c.moveTo(0, 128);
        c.lineTo(256, 206);
        c.lineTo(512, 128);
        c.lineTo(512, 232);
        c.lineTo(256, 306);
        c.lineTo(0, 232);
        c.closePath();
        c.fill();

        c.fillStyle = `#${midTone.getHexString()}`;
        c.beginPath();
        c.moveTo(0, 224);
        c.lineTo(256, 298);
        c.lineTo(512, 224);
        c.lineTo(512, 286);
        c.lineTo(256, 354);
        c.lineTo(0, 286);
        c.closePath();
        c.fill();

        c.fillStyle = 'rgba(244,244,242,0.18)';
        c.fillRect(0, 118, 512, 5);
      } else if (pattern === 'bandung_highland') {
        const g = c.createLinearGradient(0, 0, 0, 512);
        g.addColorStop(0, `#${brightTop.getHexString()}`);
        g.addColorStop(0.55, `#${accent.getHexString()}`);
        g.addColorStop(1, `#${deepNavy.getHexString()}`);
        c.fillStyle = g;
        c.fillRect(0, 0, 512, 512);

        // Crisp Lembang / Tangkuban Perahu topographic elevation contour rings
        c.strokeStyle = 'rgba(255,255,255,0.30)';
        c.lineWidth = 2.4;
        for (let y = -30; y < 520; y += 22) {
          c.beginPath();
          for (let x = 0; x <= 512; x += 4) {
            const dy =
              22 * Math.sin((x * Math.PI) / 96 + y * 0.018) +
              12 * Math.cos((x * Math.PI) / 48 - y * 0.012);
            if (x === 0) c.moveTo(x, y + dy);
            else c.lineTo(x, y + dy);
          }
          c.stroke();
        }
      } else if (pattern === 'polka_kom') {
        c.fillStyle = '#f5f5f2';
        c.fillRect(0, 0, 512, 512);
        c.fillStyle = `#${accent.getHexString()}`;
        for (let row = 0; row < 9; row++) {
          const y = 32 + row * 56;
          for (let col = 0; col < 9; col++) {
            const x = 24 + col * 60 + (row % 2 === 1 ? 30 : 0);
            c.beginPath();
            c.arc(x, y, 16, 0, Math.PI * 2);
            c.fill();
          }
        }
      } else if (pattern === 'aero_stripes') {
        c.fillStyle = `#${deepNavy.getHexString()}`;
        c.fillRect(0, 0, 512, 512);
        c.fillStyle = `#${accent.getHexString()}`;
        c.fillRect(0, 120, 512, 84);
        c.fillStyle = '#f4f4f2';
        c.fillRect(0, 110, 512, 8);
        c.fillRect(0, 206, 512, 8);
        c.fillStyle = `#${midTone.getHexString()}`;
        c.fillRect(0, 218, 512, 34);
      } else if (pattern === 'gradient_fade') {
        const g = c.createLinearGradient(0, 0, 0, 512);
        g.addColorStop(0, `#${brightTop.getHexString()}`);
        g.addColorStop(0.45, `#${accent.getHexString()}`);
        g.addColorStop(0.85, `#${midTone.getHexString()}`);
        g.addColorStop(1, '#101622');
        c.fillStyle = g;
        c.fillRect(0, 0, 512, 512);
      } else {
        // classic_solid
        c.fillStyle = `#${accent.getHexString()}`;
        c.fillRect(0, 0, 512, 512);
        c.fillStyle = 'rgba(255,255,255,0.14)';
        c.fillRect(0, 164, 512, 6);
      }

      // Fine breathable athletic knit micro-texture
      c.fillStyle = 'rgba(255,255,255,0.035)';
      for (let y = 0; y < 512; y += 5) {
        c.fillRect(0, y, 512, 1);
      }

      // Tailored 3 rear cycling pockets + reflective tab
      c.fillStyle = pattern === 'polka_kom' ? 'rgba(22,26,34,0.82)' : 'rgba(18,26,38,0.72)';
      c.fillRect(166, 356, 180, 112);
      c.strokeStyle = 'rgba(244,244,242,0.28)';
      c.lineWidth = 2.5;
      c.strokeRect(166, 356, 180, 112);
      c.beginPath();
      c.moveTo(226, 356);
      c.lineTo(226, 468);
      c.moveTo(286, 356);
      c.lineTo(286, 468);
      c.stroke();

      // Collar trim, hem gripper & bright rear safety accent
      c.fillStyle = '#111822';
      c.fillRect(0, 0, 512, 18);
      c.fillRect(0, 488, 512, 24);
      c.fillStyle = `#${brightTop.getHexString()}`;
      c.fillRect(246, 444, 20, 7);
    });
  }

  /** Carbon 3K weave + micro-fabric bump/roughness map (linear space) */
  const weave = acquire(
    'weave',
    256,
    256,
    (c) => {
      c.fillStyle = '#909090';
      c.fillRect(0, 0, 256, 256);
      for (let x = 0; x < 256; x += 8) {
        for (let y = 0; y < 256; y += 8) {
          const alt = ((x + y) >> 3) % 2 === 0;
          c.fillStyle = alt ? '#666666' : '#b2b2b2';
          c.fillRect(x, y, 8, 8);
          c.fillStyle = '#848484';
          c.fillRect(x, y, alt ? 8 : 2, alt ? 2 : 8);
        }
      }
    },
    { linear: true },
  );

  /**
   * Crisp wide motorsport brand decal texture (1024x256, unstretched typography!)
   * Used on downtube frame decals and rotating wheelset carbon rim sidewalls.
   */
  function decal(label: string, dark = false) {
    return acquire(
      `decal:${label}:${dark ? 'd' : 'l'}`,
      1024,
      256,
      (c, w, h) => {
        c.clearRect(0, 0, w, h);
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = 'italic 900 132px system-ui, "Segoe UI", Arial, sans-serif';
        // Subtle contrast edge so brand text pops crisply against carbon clearcoat
        c.lineWidth = 8;
        c.strokeStyle = dark ? 'rgba(255,255,255,0.22)' : 'rgba(10,14,22,0.55)';
        c.strokeText(label, w / 2, h / 2 + 4, w - 64);
        c.fillStyle = dark ? '#111620' : '#f8fafc';
        c.fillText(label, w / 2, h / 2 + 4, w - 64);
      },
      { clamp: true },
    );
  }

  /** Metallic bicycle roller chain link texture (512x128) */
  function chain() {
    return acquire('chain_links_v2', 512, 128, (c, w, h) => {
      c.fillStyle = '#1f242c';
      c.fillRect(0, 0, w, h);
      // Outer & inner plates
      const plate = c.createLinearGradient(0, 0, 0, h);
      plate.addColorStop(0, '#eef2f6');
      plate.addColorStop(0.5, '#b8c4d0');
      plate.addColorStop(1, '#7a8696');
      c.fillStyle = plate;
      c.beginPath();
      c.roundRect(14, 14, w - 28, h - 28, 42);
      c.fill();
      // Roller pins
      c.fillStyle = '#3c4654';
      c.beginPath();
      c.arc(104, h / 2, 26, 0, Math.PI * 2);
      c.arc(w - 104, h / 2, 26, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#d4dce6';
      c.beginPath();
      c.arc(104, h / 2, 11, 0, Math.PI * 2);
      c.arc(w - 104, h / 2, 11, 0, Math.PI * 2);
      c.fill();
    });
  }

  return { jersey, weave, decal, chain, dispose };
}

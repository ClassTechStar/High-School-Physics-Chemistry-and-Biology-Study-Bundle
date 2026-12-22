#!/usr/bin/env node
/**
 * build-molecules.mjs — 分子库生成（v1.13，方案 §11.2）
 *
 * 数据来源与边界（诚实声明）：
 *   · 键长/键角取高中教材常见值（Å / 度），几何是**理想化**的（VSEPR 摆放），
 *     不是量子化学优化结果；
 *   · 只收录 12 个拓扑简单、几何确定的分子；复杂有机分子不放进来，避免「坐标是编的」；
 *   · 生成 V2000 SDF 供 3Dmol.js 直接解析，同时保留 atoms/bonds 供 2D 回退渲染。
 *
 * 用法：node scripts/build-molecules.mjs   （写 1.12/data/chemistry/molecules.json）
 */
import { writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_DIR } from './lib/app-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, APP_DIR);

const TAU = Math.PI * 2;
const D = Math.PI / 180;
const ring = (n, r, z, phase) => Array.from({ length: n }, (_, i) => {
  const a = phase + (TAU * i) / n;
  return { x: +(r * Math.cos(a)).toFixed(4), y: +(r * Math.sin(a)).toFixed(4), z: z };
});

/* 坐标：x/y/z 单位 Å。键长取教材值，角度按 VSEPR 理想值。 */
const MOLECULES = [
  {
    id: 'h2', name: '氢气 H₂', formula: 'H2', note: '键长 0.74 Å',
    atoms: [{ el: 'H', x: 0, y: 0, z: 0 }, { el: 'H', x: 0.74, y: 0, z: 0 }],
    bonds: [[0, 1, 1]]
  },
  {
    id: 'o2', name: '氧气 O₂', formula: 'O2', note: '双键，键长 1.21 Å',
    atoms: [{ el: 'O', x: 0, y: 0, z: 0 }, { el: 'O', x: 1.21, y: 0, z: 0 }],
    bonds: [[0, 1, 2]]
  },
  {
    id: 'n2', name: '氮气 N₂', formula: 'N2', note: '三键，键长 1.10 Å',
    atoms: [{ el: 'N', x: 0, y: 0, z: 0 }, { el: 'N', x: 1.10, y: 0, z: 0 }],
    bonds: [[0, 1, 3]]
  },
  {
    id: 'hcl', name: '氯化氢 HCl', formula: 'HCl', note: '极性共价键，键长 1.27 Å',
    atoms: [{ el: 'H', x: 0, y: 0, z: 0 }, { el: 'Cl', x: 1.27, y: 0, z: 0 }],
    bonds: [[0, 1, 1]]
  },
  {
    id: 'co2', name: '二氧化碳 CO₂', formula: 'CO2', note: '直线形，C=O 1.16 Å',
    atoms: [{ el: 'O', x: -1.16, y: 0, z: 0 }, { el: 'C', x: 0, y: 0, z: 0 }, { el: 'O', x: 1.16, y: 0, z: 0 }],
    bonds: [[1, 0, 2], [1, 2, 2]]
  },
  {
    id: 'h2o', name: '水 H₂O', formula: 'H2O', note: 'V 形，键角 104.5°，O—H 0.96 Å',
    atoms: [
      { el: 'O', x: 0, y: 0, z: 0 },
      { el: 'H', x: 0.757, y: 0.586, z: 0 },
      { el: 'H', x: -0.757, y: 0.586, z: 0 }
    ],
    bonds: [[0, 1, 1], [0, 2, 1]]
  },
  {
    id: 'nh3', name: '氨 NH₃', formula: 'NH3', note: '三角锥，键角 107°，N—H 1.01 Å',
    atoms: [{ el: 'N', x: 0, y: 0, z: 0 }].concat(
      ring(3, 0.94, -0.34, Math.PI / 2).map((p) => ({ el: 'H', x: p.x, y: p.y, z: p.z }))
    ),
    bonds: [[0, 1, 1], [0, 2, 1], [0, 3, 1]]
  },
  {
    id: 'ch4', name: '甲烷 CH₄', formula: 'CH4', note: '正四面体，键角 109.5°，C—H 1.09 Å',
    atoms: [
      { el: 'C', x: 0, y: 0, z: 0 },
      { el: 'H', x: 0.629, y: 0.629, z: 0.629 },
      { el: 'H', x: 0.629, y: -0.629, z: -0.629 },
      { el: 'H', x: -0.629, y: 0.629, z: -0.629 },
      { el: 'H', x: -0.629, y: -0.629, z: 0.629 }
    ],
    bonds: [[0, 1, 1], [0, 2, 1], [0, 3, 1], [0, 4, 1]]
  },
  {
    id: 'c2h4', name: '乙烯 C₂H₄', formula: 'C2H4', note: '平面形，C=C 1.34 Å，C—H 1.08 Å',
    atoms: [
      { el: 'C', x: -0.67, y: 0, z: 0 },
      { el: 'C', x: 0.67, y: 0, z: 0 },
      { el: 'H', x: -1.23, y: 0.93, z: 0 },
      { el: 'H', x: -1.23, y: -0.93, z: 0 },
      { el: 'H', x: 1.23, y: 0.93, z: 0 },
      { el: 'H', x: 1.23, y: -0.93, z: 0 }
    ],
    bonds: [[0, 1, 2], [0, 2, 1], [0, 3, 1], [1, 4, 1], [1, 5, 1]]
  },
  {
    id: 'c2h2', name: '乙炔 C₂H₂', formula: 'C2H2', note: '直线形，C≡C 1.20 Å，C—H 1.06 Å',
    atoms: [
      { el: 'C', x: -0.60, y: 0, z: 0 },
      { el: 'C', x: 0.60, y: 0, z: 0 },
      { el: 'H', x: -1.66, y: 0, z: 0 },
      { el: 'H', x: 1.66, y: 0, z: 0 }
    ],
    bonds: [[0, 1, 3], [0, 2, 1], [1, 3, 1]]
  },
  {
    id: 'c6h6', name: '苯 C₆H₆', formula: 'C6H6', note: '平面正六边形，C—C 1.39 Å（示意交替单双键）',
    atoms: ring(6, 1.39, 0, Math.PI / 2).map((p) => ({ el: 'C', x: p.x, y: p.y, z: 0 }))
      .concat(ring(6, 2.48, 0, Math.PI / 2).map((p) => ({ el: 'H', x: p.x, y: p.y, z: 0 }))),
    bonds: [
      [0, 1, 1], [1, 2, 2], [2, 3, 1], [3, 4, 2], [4, 5, 1], [5, 0, 2],
      [0, 6, 1], [1, 7, 1], [2, 8, 1], [3, 9, 1], [4, 10, 1], [5, 11, 1]
    ]
  },
  {
    id: 'so2', name: '二氧化硫 SO₂', formula: 'SO2', note: 'V 形，键角 119°，S—O 1.43 Å',
    atoms: [
      { el: 'S', x: 0, y: 0, z: 0 },
      { el: 'O', x: 1.24, y: 0.71, z: 0 },
      { el: 'O', x: -1.24, y: 0.71, z: 0 }
    ],
    bonds: [[0, 1, 2], [0, 2, 2]]
  }
];

/** 生成 V2000 SDF（原子块 + 键块，2D/3D 坐标都用真实 Å 值）。 */
function toSdf(m) {
  const atoms = m.atoms.map((a) => {
    const z = a.el === 'H' ? 1 : a.el === 'C' ? 6 : a.el === 'N' ? 7 : a.el === 'O' ? 8 : a.el === 'S' ? 16 : 17;
    const x = a.x.toFixed(4).padStart(10);
    const y = a.y.toFixed(4).padStart(10);
    const zz = a.z.toFixed(4).padStart(10);
    return x + y + zz + ' ' + String(Number(a.el === 'Cl' ? 17 : 0)).padStart(3) + ' ' + String(z).padStart(3) + '  0  0  0  0  0  0  0  0  0  0  0  0';
  }).join('\n');
  const bonds = m.bonds.map(([a, b, order]) => {
    return String(a + 1).padStart(3) + String(b + 1).padStart(3) + String(order).padStart(3) + '  0  0  0  0';
  }).join('\n');
  return [
    m.name, '  build-molecules.mjs idealized geometry', '',
    String(m.atoms.length).padStart(3) + String(m.bonds.length).padStart(3) + '  0  0  0  0  0  0  0  0  0  0  0  0',
    atoms, bonds, 'M  END'
  ].join('\n');
}

const out = {
  generatedBy: 'scripts/build-molecules.mjs',
  geometryNote: '理想化几何（教材键长 + VSEPR 理想角），非量子化学优化结果；仅用于看形状与键连关系。',
  molecules: MOLECULES.map((m) => ({
    id: m.id,
    name: m.name,
    formula: m.formula,
    note: m.note,
    atoms: m.atoms,
    bonds: m.bonds,
    sdf: toSdf(m)
  }))
};

writeFileSync(join(APP, 'data', 'chemistry', 'molecules.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');
console.log('molecules:', out.molecules.length, 'written');

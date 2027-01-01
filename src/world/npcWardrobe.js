import * as THREE from 'three/webgpu';
import {
  Fn,
  positionGeometry,
  positionWorld,
  normalWorld,
  cameraPosition,
  uv,
  smoothstep,
  mix,
  uniform,
  texture,
  normalMap,
  normalize,
  dot,
  abs,
  pow,
  sin,
  vec2,
  vec3,
  float,
  clamp,
} from 'three/tsl';
import { getPbrTextureSet } from '../engine/pbrTextures.js';

/**
 * Curated 2026 Bremen NPC Wardrobe & Weather-Coupled Dressing System
 * for Galopprennbahn Bremen.
 *
 * Transforms every named Bremen local, ambient jogger/walker, and Ludwig-Roselius-Allee
 * everyday cyclist with distinct matte textile TSL WebGPU materials, positionGeometry-driven
 * tailoring details (collars, hems, zippers, chest stripes, gilet sleeves, corduroy wales,
 * reflective commuter piping/cuffs), and zero-allocation live weather coupling:
 *   - ZERO extra meshes and ZERO extra triangles
 *   - ZERO per-frame heap allocations in `updateNpcWardrobeWeather(agent, weatherState)`
 *   - NEVER modifies human skin, eye, eyebrow, eyelash, hair, or wristwatch materials
 *   - Preserves original sculpted GLB normal maps (`_charPbrSourceNormalMap`) and
 *     luminance-normalizes baked GLB clothing maps so clones of the same GLB never look like twins.
 */

// Measured foreground median linear luminance of baked WebP clothing textures inside
// `assets/models/npcs/npc_{maren,hannes,lina,tarek,svenja}.glb` so luminance extraction
// yields consistent garment fold shading across all 5 base models.
const SOURCE_JACKET_REF_LUMA = {
  npc_jacket_35_22: 0.0124, // maren
  npc_jacket_40_35: 0.0184, // hannes
  npc_jacket_219_25: 0.1854, // lina
  npc_jacket_25_45: 0.0141, // tarek
  npc_jacket_25_173: 0.0253, // svenja
};

const SOURCE_PANTS_REF_LUMA = {
  npc_pants_35_22: 0.0100, // maren
  npc_pants_40_35: 0.0241, // hannes
  npc_pants_219_25: 0.0139, // lina
  npc_pants_25_45: 0.0274, // tarek
  npc_pants_25_173: 0.3288, // svenja
};

const SOURCE_SHOE_REF_LUMA = 0.0284;

// Mean linear luminance & source roughness-map packing ranges matching `src/engine/pbrTextures.js`
const DETAIL_TEXTURE_CALIBRATION = {
  fabric_woven: { meanLuma: 0.665, roughLo: 0.82, roughHi: 0.98, normalGain: 0.46 },
  knit_wool: { meanLuma: 0.658, roughLo: 0.84, roughHi: 0.98, normalGain: 0.50 },
  leather_worn: { meanLuma: 0.565, roughLo: 0.68, roughHi: 0.96, normalGain: 0.54 },
};

const _scratchColor = new THREE.Color();

function colorVec3(hex) {
  _scratchColor.setHex(hex);
  return vec3(_scratchColor.r, _scratchColor.g, _scratchColor.b);
}

/**
 * 14 curated 2026 Bremen wardrobe profiles spanning all 5 named locals,
 * 4 ambient walkers/joggers, and 5 LRA everyday cyclists.
 */
export const WARDROBE_PROFILES = Object.freeze({
  // =========================================================================
  // 1. FIVE NAMED BREMEN LOCALS
  // =========================================================================
  maren: {
    id: 'maren',
    label: 'HfK Curator · Charcoal Wool Coat',
    jacket: {
      kind: 'fabric_woven',
      color: 0x33373d,
      collarColor: 0x24272c,
      hemColor: 0x282b30,
      innerShirtColor: 0xd8d0c2,
      placket: { color: 0x22252a, width: 0.018 },
      detailScale: 10.5,
      detailContrast: 0.44,
      roughness: 0.90,
      wetRoughness: 0.56,
      sheen: 0.24,
      sheenRoughness: 0.90,
      sheenColor: 0x7c828a,
      fuzzStrength: 0.08,
      rainDarken: 0.26,
      rainBead: 0.18,
    },
    pants: {
      kind: 'fabric_woven',
      color: 0x23262b,
      beltColor: 0x181a1d,
      detailScale: 13.0,
      detailContrast: 0.38,
      roughness: 0.91,
      wetRoughness: 0.60,
      sheen: 0.16,
      sheenRoughness: 0.92,
      sheenColor: 0x5c626a,
      rainDarken: 0.24,
    },
    shoes: {
      kind: 'leather_worn',
      color: 0x202226,
      soleColor: 0x141518,
      collarColor: 0x1a1c1f,
      roughness: 0.56,
      wetRoughness: 0.30,
      rainDarken: 0.18,
    },
    scarf: {
      preserveOriginal: false,
      color: 0xc8922e, // Warm mustard/ochre gallery scarf
      stripeColor: 0xe2ba64,
      roughness: 0.93,
      sheenColor: 0xd8b878,
    },
    accessories: {
      scarf: 'cold',
      beanie: 'hidden',
      cap: 'hidden',
      helmet: 'hidden',
      backpack: 'hidden',
    },
  },

  hannes: {
    id: 'hannes',
    label: 'Groundskeeper · Olive Canvas & Werder Scarf',
    jacket: {
      kind: 'fabric_woven',
      color: 0x4b5c42, // Weathered Bremen olive canvas field jacket
      yokeColor: 0x384632,
      collarColor: 0x35422f,
      hemColor: 0x3c4a35,
      innerShirtColor: 0x8d9189,
      zipper: { color: 0x3e392d, width: 0.013, metallic: false },
      detailScale: 9.5,
      detailContrast: 0.52,
      roughness: 0.89,
      wetRoughness: 0.52,
      sheen: 0.18,
      sheenRoughness: 0.90,
      sheenColor: 0x7c8676,
      fuzzStrength: 0.06,
      rainDarken: 0.26,
      rainBead: 0.24,
    },
    pants: {
      kind: 'fabric_woven',
      color: 0x3b526c, // Faded selvedge work denim
      beltColor: 0x4f3522,
      denimFade: 0.16,
      detailScale: 13.5,
      detailContrast: 0.48,
      roughness: 0.90,
      wetRoughness: 0.58,
      sheen: 0.18,
      sheenRoughness: 0.90,
      sheenColor: 0x76899c,
      rainDarken: 0.26,
    },
    shoes: {
      kind: 'leather_worn',
      color: 0x493324,
      soleColor: 0x1e1916,
      collarColor: 0x362419,
      roughness: 0.64,
      wetRoughness: 0.36,
      rainDarken: 0.20,
    },
    scarf: {
      preserveOriginal: true, // Authentic SV Werder Bremen green-white fan scarf!
      color: 0x1d8a4e,
      stripeColor: 0xebeef0,
      roughness: 0.92,
      sheenColor: 0xa4c2b0,
    },
    beanie: {
      preserveOriginal: true,
      color: 0x1b4d32,
      cuffColor: 0x163e28,
      roughness: 0.92,
      sheenColor: 0x789886,
    },
    accessories: {
      scarf: 'always', // Hannes ALWAYS keeps his signature Werder scarf!
      beanie: 'cold',
      cap: 'hidden',
      helmet: 'hidden',
      backpack: 'hidden',
    },
  },

  lina: {
    id: 'lina',
    label: 'Vahr Bike Commuter · Hi-Vis Saffron Shell',
    jacket: {
      kind: 'fabric_woven',
      color: 0xd99e1c, // Hi-vis saffron/ochre weather shell
      collarColor: 0x262b31,
      hemColor: 0x30353b,
      zipper: { color: 0x22262b, width: 0.012, metallic: false },
      reflectiveCuffs: true,
      reflectiveBackHem: true,
      detailScale: 14.5,
      detailContrast: 0.34,
      roughness: 0.72, // Matte technical DWR shell when dry; beads rain when wet
      wetRoughness: 0.34,
      sheen: 0.12,
      sheenRoughness: 0.78,
      sheenColor: 0xe6c878,
      fuzzStrength: 0.02,
      rainDarken: 0.15,
      rainBead: 0.54,
    },
    pants: {
      kind: 'fabric_woven',
      color: 0x232d3b, // Dark commuter jeans
      beltColor: 0x1a1e24,
      denimFade: 0.08,
      reflectiveAnkle: true,
      detailScale: 13.5,
      detailContrast: 0.42,
      roughness: 0.90,
      wetRoughness: 0.56,
      sheen: 0.16,
      sheenRoughness: 0.90,
      sheenColor: 0x5d6a7a,
      rainDarken: 0.24,
    },
    shoes: {
      kind: 'leather_worn',
      color: 0x292e35,
      soleColor: 0x5c6269,
      collarColor: 0x1e2228,
      roughness: 0.60,
      wetRoughness: 0.32,
      rainDarken: 0.16,
    },
    helmet: {
      color: 0x2f363f, // Matte slate helmet
      rimColor: 0x1d2126,
      accentColor: 0xd9a834,
      roughness: 0.44,
      clearcoat: 0.24,
    },
    backpack: {
      color: 0x2e3640, // Matte slate waterproof pack
      trimColor: 0x1e242b,
      reflectiveStrip: true,
      roughness: 0.84,
    },
    accessories: {
      scarf: 'hidden',
      beanie: 'hidden',
      cap: 'hidden',
      helmet: 'always',
      backpack: 'always',
    },
  },

  tarek: {
    id: 'tarek',
    label: 'Meadow Researcher · Maritime Navy Parka',
    jacket: {
      kind: 'fabric_woven',
      color: 0x20354d, // Deep maritime navy field parka
      yokeColor: 0x192a3d,
      collarColor: 0x162536,
      hemColor: 0x1a2b3e,
      innerShirtColor: 0x70776e,
      placket: { color: 0x172433, width: 0.019 },
      detailScale: 11.5,
      detailContrast: 0.44,
      roughness: 0.86,
      wetRoughness: 0.46,
      sheen: 0.16,
      sheenRoughness: 0.88,
      sheenColor: 0x5f748c,
      fuzzStrength: 0.05,
      rainDarken: 0.22,
      rainBead: 0.36,
    },
    pants: {
      kind: 'fabric_woven',
      color: 0x9e8c6a, // Warm khaki field chinos
      beltColor: 0x4c3624,
      detailScale: 12.5,
      detailContrast: 0.42,
      roughness: 0.89,
      wetRoughness: 0.56,
      sheen: 0.16,
      sheenRoughness: 0.90,
      sheenColor: 0xb8aa8e,
      rainDarken: 0.24,
    },
    shoes: {
      kind: 'leather_worn',
      color: 0x65432c, // Brown trail boots
      soleColor: 0x241d18,
      collarColor: 0x472f1e,
      roughness: 0.64,
      wetRoughness: 0.36,
      rainDarken: 0.20,
    },
    scarf: {
      preserveOriginal: false,
      color: 0x52616e,
      stripeColor: 0x8b9aa6,
      roughness: 0.92,
      sheenColor: 0x8896a2,
    },
    backpack: {
      color: 0x665e49, // Field acoustic canvas pack
      trimColor: 0x413b2d,
      reflectiveStrip: false,
      roughness: 0.86,
    },
    accessories: {
      scarf: 'cold',
      beanie: 'hidden',
      cap: 'hidden',
      helmet: 'hidden',
      backpack: 'always',
    },
  },

  svenja: {
    id: 'svenja',
    label: 'Golf Coach · Forest-Emerald Softshell',
    jacket: {
      kind: 'fabric_woven',
      color: 0x1d5b42, // Crisp forest-emerald athletic softshell
      collarColor: 0x164431,
      hemColor: 0x184a35,
      innerShirtColor: 0xe6e0d2,
      chestStripe: {
        color: 0xe6decb, // Crisp cream chest stripe
        borderColor: 0x133b2a,
        yLo: 0.56,
        yHi: 0.665,
        frontOnly: false,
        reflective: false,
      },
      zipper: { color: 0x15402e, width: 0.011, metallic: false },
      detailScale: 13.5,
      detailContrast: 0.36,
      roughness: 0.78,
      wetRoughness: 0.42,
      sheen: 0.16,
      sheenRoughness: 0.84,
      sheenColor: 0x6ca48b,
      fuzzStrength: 0.03,
      rainDarken: 0.18,
      rainBead: 0.38,
    },
    pants: {
      kind: 'fabric_woven',
      color: 0x1f2f46, // Navy performance trousers
      beltColor: 0xc8bca4,
      detailScale: 13.5,
      detailContrast: 0.36,
      roughness: 0.86,
      wetRoughness: 0.52,
      sheen: 0.14,
      sheenRoughness: 0.88,
      sheenColor: 0x5c6e85,
      rainDarken: 0.22,
    },
    shoes: {
      kind: 'leather_worn',
      color: 0xdad5c8, // Crisp cream-white golf shoes
      soleColor: 0x204a38,
      collarColor: 0x1d563e,
      roughness: 0.58,
      wetRoughness: 0.34,
      rainDarken: 0.14,
    },
    cap: {
      color: 0x1c573f, // Forest-emerald golf visor cap
      brimTrimColor: 0xe4dcc8,
      roughness: 0.84,
    },
    accessories: {
      scarf: 'hidden',
      beanie: 'hidden',
      cap: 'daylight', // Worn on sunny/daylight coaching, hidden at night or heavy storm
      helmet: 'hidden',
      backpack: 'hidden',
    },
  },

  // =========================================================================
  // 2. FOUR AMBIENT WALKERS & JOGGERS
  // =========================================================================
  jogger_interval: {
    id: 'jogger_interval',
    label: 'Interval Runner · Muted Terracotta Zip-Top',
    jacket: {
      kind: 'fabric_woven',
      color: 0x7c4a3c, // Muted autumn terracotta technical running zip-top
      collarColor: 0x26282c,
      hemColor: 0x5d362b,
      zipper: { color: 0x26292e, width: 0.011, metallic: false },
      reflectiveSidePiping: true, // Crisp reflective side piping along torso flanks
      reflectiveBackHem: true,
      detailScale: 15.0,
      detailContrast: 0.34,
      roughness: 0.76,
      wetRoughness: 0.42,
      sheen: 0.14,
      sheenRoughness: 0.82,
      sheenColor: 0xdc8d7a,
      fuzzStrength: 0.02,
      rainDarken: 0.18,
      rainBead: 0.38,
    },
    pants: {
      kind: 'fabric_woven',
      color: 0x272a30, // Charcoal running tights
      beltColor: 0x1c1e22,
      sideStripe: 0xc46752,
      detailScale: 16.0,
      detailContrast: 0.30,
      roughness: 0.84,
      wetRoughness: 0.50,
      sheen: 0.12,
      sheenRoughness: 0.86,
      sheenColor: 0x5c616a,
      rainDarken: 0.20,
    },
    shoes: {
      kind: 'fabric_woven',
      color: 0xdfdcd5, // Bright athletic sneakers
      soleColor: 0xebebea,
      accentColor: 0xc95a42,
      collarColor: 0x2e3136,
      roughness: 0.68,
      wetRoughness: 0.44,
      rainDarken: 0.14,
    },
    accessories: {
      scarf: 'hidden',
      beanie: 'hidden',
      cap: 'hidden',
      helmet: 'hidden',
      backpack: 'hidden',
    },
  },

  jogger_tempo: {
    id: 'jogger_tempo',
    label: 'Tempo Runner · Slate-Navy Windbreaker',
    jacket: {
      kind: 'fabric_woven',
      color: 0x2a3642, // Muted North-German slate-navy running windbreaker
      collarColor: 0x1c242c,
      hemColor: 0x202a34,
      chestStripe: {
        color: 0xd8e0e8, // Silver technical chest seam
        borderColor: 0x1a3b68,
        yLo: 0.612,
        yHi: 0.648,
        frontOnly: false,
        reflective: true,
      },
      zipper: { color: 0x1a283b, width: 0.011, metallic: false },
      reflectiveBackHem: true,
      detailScale: 15.0,
      detailContrast: 0.34,
      roughness: 0.74,
      wetRoughness: 0.38,
      sheen: 0.14,
      sheenRoughness: 0.80,
      sheenColor: 0x6b96cc,
      fuzzStrength: 0.02,
      rainDarken: 0.16,
      rainBead: 0.44,
    },
    pants: {
      kind: 'fabric_woven',
      color: 0x353a42, // Graphite running pants
      beltColor: 0x22262c,
      sideStripe: 0xb6c0cc,
      detailScale: 15.0,
      detailContrast: 0.32,
      roughness: 0.85,
      wetRoughness: 0.52,
      sheen: 0.12,
      sheenRoughness: 0.86,
      sheenColor: 0x676f7a,
      rainDarken: 0.20,
    },
    shoes: {
      kind: 'fabric_woven',
      color: 0x4b709c, // Athletic running shoes
      soleColor: 0xe4e7eb,
      accentColor: 0xd0d8e2,
      collarColor: 0x243852,
      roughness: 0.68,
      wetRoughness: 0.42,
      rainDarken: 0.15,
    },
    accessories: {
      scarf: 'hidden',
      beanie: 'hidden',
      cap: 'hidden',
      helmet: 'hidden',
      backpack: 'hidden',
    },
  },

  dog_walker: {
    id: 'dog_walker',
    label: 'Dog Walker · Camel Wool-Corduroy Coat',
    jacket: {
      kind: 'fabric_woven',
      color: 0xb28757, // Warm camel/tan wool-corduroy field coat
      collarColor: 0x4b3524,
      hemColor: 0x916c43,
      innerShirtColor: 0xd8cbb6,
      placket: { color: 0x463121, width: 0.018 },
      waleStrength: 0.14, // Tactile corduroy vertical wale texture
      detailScale: 10.0,
      detailContrast: 0.48,
      roughness: 0.91,
      wetRoughness: 0.58,
      sheen: 0.24,
      sheenRoughness: 0.90,
      sheenColor: 0xc8a77e,
      fuzzStrength: 0.09,
      rainDarken: 0.27,
      rainBead: 0.18,
    },
    pants: {
      kind: 'fabric_woven',
      color: 0x3b2c23, // Espresso trousers
      beltColor: 0x281c15,
      detailScale: 12.5,
      detailContrast: 0.42,
      roughness: 0.90,
      wetRoughness: 0.58,
      sheen: 0.16,
      sheenRoughness: 0.90,
      sheenColor: 0x69564a,
      rainDarken: 0.25,
    },
    shoes: {
      kind: 'leather_worn',
      color: 0x5c3b25, // Weathered field boots
      soleColor: 0x221b17,
      collarColor: 0x3e2718,
      roughness: 0.62,
      wetRoughness: 0.34,
      rainDarken: 0.20,
    },
    scarf: {
      preserveOriginal: false,
      color: 0xd4c4ac, // Warm oatmeal wool scarf with rust end-stripe
      stripeColor: 0x8c4a32,
      roughness: 0.93,
      sheenColor: 0xded2be,
    },
    beanie: {
      preserveOriginal: false,
      color: 0x3b2f28, // Deep espresso knit beanie
      cuffColor: 0x58463b,
      roughness: 0.93,
      sheenColor: 0x736054,
    },
    accessories: {
      scarf: 'cold',
      beanie: 'cold',
      cap: 'hidden',
      helmet: 'hidden',
      backpack: 'hidden',
    },
  },

  park_stroller: {
    id: 'park_stroller',
    label: 'Park Stroller · Sage-Green Bremen Trench',
    jacket: {
      kind: 'fabric_woven',
      color: 0x70836e, // Sage-green Bremen trench/mac coat
      yokeColor: 0x5c6e5a,
      collarColor: 0x546452,
      hemColor: 0x5e705c,
      innerShirtColor: 0xe4dfd3,
      placket: { color: 0x443b31, width: 0.019 },
      detailScale: 11.5,
      detailContrast: 0.42,
      roughness: 0.84,
      wetRoughness: 0.46,
      sheen: 0.16,
      sheenRoughness: 0.86,
      sheenColor: 0x98aa96,
      fuzzStrength: 0.04,
      rainDarken: 0.22,
      rainBead: 0.34,
    },
    pants: {
      kind: 'fabric_woven',
      color: 0xc9c0ae, // Stone-cream relaxed trousers
      beltColor: 0x6b5a49,
      detailScale: 12.5,
      detailContrast: 0.38,
      roughness: 0.89,
      wetRoughness: 0.56,
      sheen: 0.16,
      sheenRoughness: 0.90,
      sheenColor: 0xd8d2c6,
      rainDarken: 0.22,
    },
    shoes: {
      kind: 'leather_worn',
      color: 0x754b30, // Warm cognac leather ankle boots
      soleColor: 0x2b211b,
      collarColor: 0x543622,
      roughness: 0.58,
      wetRoughness: 0.32,
      rainDarken: 0.18,
    },
    scarf: {
      preserveOriginal: false,
      color: 0xb67552, // Warm terracotta-oatmeal knit scarf
      stripeColor: 0xdfd3c0,
      roughness: 0.93,
      sheenColor: 0xcfa086,
    },
    accessories: {
      scarf: 'cold',
      beanie: 'hidden',
      cap: 'hidden',
      helmet: 'hidden',
      backpack: 'hidden',
    },
  },

  // =========================================================================
  // 3. FIVE LRA EVERYDAY CYCLISTS
  // =========================================================================
  commuter_sporty: {
    id: 'commuter_sporty',
    label: 'Sporty E-Bike · Burgundy Wind-Gilet',
    jacket: {
      kind: 'fabric_woven',
      color: 0x7d2334, // Burgundy/crimson slim wind-gilet torso
      sleeveColor: 0x22252a, // Sleek charcoal-black thermal sleeves
      collarColor: 0x1e2025,
      hemColor: 0x591825,
      zipper: { color: 0x1b1e23, width: 0.012, metallic: false },
      reflectiveBackHem: true,
      detailScale: 14.0,
      detailContrast: 0.38,
      roughness: 0.76,
      wetRoughness: 0.40,
      sheen: 0.15,
      sheenRoughness: 0.82,
      sheenColor: 0xa65c6b,
      fuzzStrength: 0.03,
      rainDarken: 0.18,
      rainBead: 0.42,
    },
    pants: {
      kind: 'fabric_woven',
      color: 0x1c1f24, // Matte black commuter pants
      beltColor: 0x14161a,
      reflectiveAnkle: true,
      detailScale: 14.0,
      detailContrast: 0.34,
      roughness: 0.88,
      wetRoughness: 0.54,
      sheen: 0.14,
      sheenRoughness: 0.88,
      sheenColor: 0x4e545e,
      rainDarken: 0.20,
    },
    shoes: {
      kind: 'leather_worn',
      color: 0x22252a,
      soleColor: 0x4c5158,
      collarColor: 0x1a1c20,
      roughness: 0.60,
      wetRoughness: 0.34,
      rainDarken: 0.16,
    },
    cap: {
      color: 0x24272d, // Charcoal cycling casquette with burgundy visor edge
      brimTrimColor: 0x87283b,
      roughness: 0.84,
    },
    accessories: {
      scarf: 'hidden',
      beanie: 'hidden',
      cap: 'daylight',
      helmet: 'hidden',
      backpack: 'hidden',
    },
  },

  commuter_city: {
    id: 'commuter_city',
    label: 'City Commuter · Teal-Slate Waterproof Shell',
    jacket: {
      kind: 'fabric_woven',
      color: 0x2d5e66, // Teal-slate waterproof commuter shell
      collarColor: 0x1f3c42,
      hemColor: 0x244a50,
      zipper: { color: 0x1d262b, width: 0.012, metallic: false },
      reflectiveCuffs: true, // Subtle reflective cuffs
      reflectiveBackHem: true,
      detailScale: 14.5,
      detailContrast: 0.36,
      roughness: 0.74,
      wetRoughness: 0.34,
      sheen: 0.12,
      sheenRoughness: 0.80,
      sheenColor: 0x6c9ca4,
      fuzzStrength: 0.02,
      rainDarken: 0.16,
      rainBead: 0.52,
    },
    pants: {
      kind: 'fabric_woven',
      color: 0x24344d, // Dark indigo denim
      beltColor: 0x2a241e,
      denimFade: 0.11,
      reflectiveAnkle: true,
      detailScale: 13.5,
      detailContrast: 0.44,
      roughness: 0.90,
      wetRoughness: 0.58,
      sheen: 0.16,
      sheenRoughness: 0.90,
      sheenColor: 0x5c718c,
      rainDarken: 0.24,
    },
    shoes: {
      kind: 'leather_worn',
      color: 0x5d5750, // Taupe urban commuter trainers
      soleColor: 0xd2cec4,
      collarColor: 0x3b3732,
      roughness: 0.64,
      wetRoughness: 0.38,
      rainDarken: 0.18,
    },
    helmet: {
      color: 0xc6c1b6, // Warm stone matte commuter helmet
      rimColor: 0x2a3036,
      accentColor: 0x2d5e66,
      roughness: 0.46,
      clearcoat: 0.22,
    },
    backpack: {
      color: 0x7c4934, // Rust-clay canvas commuter roll-top pack
      trimColor: 0x3f261c,
      reflectiveStrip: true,
      roughness: 0.85,
    },
    accessories: {
      scarf: 'hidden',
      beanie: 'hidden',
      cap: 'hidden',
      helmet: 'always',
      backpack: 'always',
    },
  },

  commuter_cargo: {
    id: 'commuter_cargo',
    label: 'Lastenrad Hauler · Ochre Waxed Chore Jacket',
    jacket: {
      kind: 'fabric_woven',
      color: 0x8d5c2c, // Ochre-brown waxed cotton canvas chore jacket
      yokeColor: 0x744a22,
      collarColor: 0x5c3b1c,
      hemColor: 0x704821,
      innerShirtColor: 0x516578,
      placket: { color: 0x664928, width: 0.017 },
      detailScale: 10.0,
      detailContrast: 0.50,
      roughness: 0.80, // Waxed cotton canvas: matte-satin depth, zero plastic glare
      wetRoughness: 0.42,
      sheen: 0.14,
      sheenRoughness: 0.86,
      sheenColor: 0xb08658,
      fuzzStrength: 0.04,
      rainDarken: 0.18,
      rainBead: 0.42,
    },
    pants: {
      kind: 'fabric_woven',
      color: 0x555c42, // Olive utility pants
      beltColor: 0x303227,
      detailScale: 12.5,
      detailContrast: 0.44,
      roughness: 0.90,
      wetRoughness: 0.58,
      sheen: 0.16,
      sheenRoughness: 0.90,
      sheenColor: 0x7f876b,
      rainDarken: 0.25,
    },
    shoes: {
      kind: 'leather_worn',
      color: 0x3f261b, // Mahogany leather work boots
      soleColor: 0x1b1715,
      collarColor: 0x2c1b13,
      roughness: 0.62,
      wetRoughness: 0.34,
      rainDarken: 0.18,
    },
    scarf: {
      preserveOriginal: false,
      color: 0x293b4f, // Navy & ochre knit scarf
      stripeColor: 0xab7838,
      roughness: 0.93,
      sheenColor: 0x62778c,
    },
    beanie: {
      preserveOriginal: false,
      color: 0x373d44, // Slate ribbed knit beanie
      cuffColor: 0x505860,
      roughness: 0.93,
      sheenColor: 0x6e7680,
    },
    accessories: {
      scarf: 'cold',
      beanie: 'cold',
      cap: 'hidden',
      helmet: 'hidden',
      backpack: 'hidden',
    },
  },

  commuter_grinder: {
    id: 'commuter_grinder',
    label: 'Trekking Grinder · Steel-Blue Softshell',
    jacket: {
      kind: 'fabric_woven',
      color: 0x4b6b84, // Steel-blue athletic softshell
      yokeColor: 0x2d3842,
      collarColor: 0x252e37,
      hemColor: 0x344a5c,
      zipper: { color: 0x21272e, width: 0.011, metallic: false },
      reflectiveCuffs: true,
      reflectiveBackHem: true,
      detailScale: 14.0,
      detailContrast: 0.38,
      roughness: 0.76,
      wetRoughness: 0.40,
      sheen: 0.14,
      sheenRoughness: 0.82,
      sheenColor: 0x7c9bb2,
      fuzzStrength: 0.03,
      rainDarken: 0.18,
      rainBead: 0.42,
    },
    pants: {
      kind: 'fabric_woven',
      color: 0x1e2126, // Matte black pants
      beltColor: 0x15171b,
      reflectiveAnkle: true,
      detailScale: 14.0,
      detailContrast: 0.34,
      roughness: 0.87,
      wetRoughness: 0.54,
      sheen: 0.14,
      sheenRoughness: 0.88,
      sheenColor: 0x4f5560,
      rainDarken: 0.20,
    },
    shoes: {
      kind: 'leather_worn',
      color: 0x2a2e34,
      soleColor: 0x6a7179,
      collarColor: 0x1e2126,
      roughness: 0.60,
      wetRoughness: 0.34,
      rainDarken: 0.16,
    },
    scarf: {
      preserveOriginal: false,
      color: 0x3d4955,
      stripeColor: 0x6d7d8c,
      roughness: 0.92,
      sheenColor: 0x738290,
    },
    accessories: {
      scarf: 'cold',
      beanie: 'hidden',
      cap: 'hidden',
      helmet: 'hidden',
      backpack: 'hidden', // Explicitly hides backpack
    },
  },

  commuter_cruiser: {
    id: 'commuter_cruiser',
    label: 'Relaxed Cruiser · Plum Knit Cardigan-Coat',
    jacket: {
      kind: 'knit_wool',
      color: 0x5f3147, // Warm plum/aubergine knit cardigan-coat
      collarColor: 0x452233,
      hemColor: 0x492436,
      innerShirtColor: 0xe3d9c6, // Cream knit layer peeking down cardigan front
      openFrontWidth: 0.048,
      waleStrength: 0.16,
      detailScale: 8.5,
      detailContrast: 0.50,
      roughness: 0.92,
      wetRoughness: 0.62,
      sheen: 0.26,
      sheenRoughness: 0.90,
      sheenColor: 0x996d82,
      fuzzStrength: 0.10,
      rainDarken: 0.28,
      rainBead: 0.16,
    },
    pants: {
      kind: 'fabric_woven',
      color: 0x202c3d, // Dark navy trousers
      beltColor: 0x2a211c,
      detailScale: 13.0,
      detailContrast: 0.40,
      roughness: 0.90,
      wetRoughness: 0.58,
      sheen: 0.16,
      sheenRoughness: 0.90,
      sheenColor: 0x54647a,
      rainDarken: 0.24,
    },
    shoes: {
      kind: 'leather_worn',
      color: 0x3e291f, // Espresso leather ankle boots
      soleColor: 0x1c1512,
      collarColor: 0x2d1d16,
      roughness: 0.56,
      wetRoughness: 0.30,
      rainDarken: 0.18,
    },
    scarf: {
      preserveOriginal: false,
      color: 0xe2d8c4, // Cream knit scarf
      stripeColor: 0xc5b79d,
      roughness: 0.93,
      sheenColor: 0xebe4d6,
    },
    accessories: {
      scarf: 'cold',
      beanie: 'hidden',
      cap: 'hidden',
      helmet: 'hidden',
      backpack: 'hidden',
    },
  },
});

// =========================================================================
// GEOMETRY & MESH CLASSIFICATION HELPERS (ZERO EXTRA MESHES / TRIANGLES)
// =========================================================================

function ensureGeometryUv(geometry, uvScale = 2.4) {
  if (!geometry || geometry.getAttribute('uv')) return;
  const pos = geometry.getAttribute('position');
  if (!pos) return;
  const norm = geometry.getAttribute('normal');
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ax = norm ? Math.abs(norm.getX(i)) : 0;
    const ay = norm ? Math.abs(norm.getY(i)) : 0;
    const az = norm ? Math.abs(norm.getZ(i)) : 1;
    if (ax >= ay && ax >= az) {
      uvs[i * 2] = z * uvScale;
      uvs[i * 2 + 1] = y * uvScale;
    } else if (ay > ax && ay > az) {
      uvs[i * 2] = x * uvScale;
      uvs[i * 2 + 1] = z * uvScale;
    } else {
      uvs[i * 2] = x * uvScale;
      uvs[i * 2 + 1] = y * uvScale;
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

function getGeometryBounds(geometry) {
  if (!geometry) {
    return { minX: -0.5, maxX: 0.5, minY: 0.0, maxY: 1.5, minZ: -0.15, maxZ: 0.25 };
  }
  if (!geometry.boundingBox) {
    geometry.computeBoundingBox();
  }
  const b = geometry.boundingBox;
  if (!b) {
    return { minX: -0.5, maxX: 0.5, minY: 0.0, maxY: 1.5, minZ: -0.15, maxZ: 0.25 };
  }
  return {
    minX: b.min.x,
    maxX: b.max.x,
    minY: b.min.y,
    maxY: b.max.y,
    minZ: b.min.z,
    maxZ: b.max.z,
  };
}

/**
 * Hard safety guard: NEVER touch human skin, eyes, eyebrows, eyelashes, hair, or wristwatch!
 */
function isProtectedHumanPart(objName, parentName, matName) {
  const combined = `${objName} ${parentName} ${matName}`.toLowerCase();
  if (
    combined.includes('base.002') ||
    combined.includes('body.body') ||
    combined.includes('skin') ||
    combined.includes('high-poly') ||
    combined.includes('eyebrow') ||
    combined.includes('eyelash') ||
    combined.includes('eye') ||
    combined.includes('bobhair') ||
    combined.includes('short02') ||
    combined.includes('hair') ||
    combined.includes('watch') ||
    combined.includes('glass') ||
    combined.includes('lens')
  ) {
    return true;
  }
  // Exact Visitor_Body body mesh (distinguished from Visitor_Body.male_casualsuit05 / shoes04)
  const oLow = objName.toLowerCase();
  if (oLow === 'visitor_body' || oLow === 'base' || oLow.startsWith('base.')) {
    return true;
  }
  return false;
}

function classifyWardrobeSlot(obj, mat) {
  const objName = obj?.name || '';
  const parentName = obj?.parent?.name || '';
  const matName = mat?.name || '';

  if (isProtectedHumanPart(objName, parentName, matName)) {
    return null;
  }

  const oLow = objName.toLowerCase();
  const pLow = parentName.toLowerCase();
  const mLow = matName.toLowerCase();

  if (oLow.includes('scarf') || mLow.includes('scarf')) return 'scarf';
  if (oLow.includes('beanie') || mLow.includes('beanie')) return 'beanie';
  if (oLow.includes('helmet') || mLow.includes('helmet')) return 'helmet';
  if (oLow.includes('backpack') || mLow.includes('backpack')) return 'backpack';
  if (oLow.includes('cap') || mLow.includes('cap')) return 'cap';
  if (oLow.includes('shoe') || mLow.includes('shoe') || mLow.includes('boot')) return 'shoes';
  if (mLow.includes('npc_jacket') || mLow.includes('jacket')) return 'jacket';
  if (mLow.includes('npc_pants') || mLow.includes('pants') || mLow.includes('trouser') || mLow.includes('jean')) {
    return 'pants';
  }

  // Fallback for multi-primitive `male_casualsuit05` if material name was already replaced
  if (oLow.includes('casualsuit') || pLow.includes('casualsuit')) {
    const b = getGeometryBounds(obj.geometry);
    return b.maxY > 1.15 ? 'jacket' : 'pants';
  }

  return null;
}

function extractSourceMaps(srcMat) {
  const sourceColorMap = srcMat?.userData?._wardrobeSourceMap ?? srcMat?.map ?? null;
  const sourceNormalMap = srcMat?.userData?._charPbrSourceNormalMap ?? srcMat?.normalMap ?? null;
  const sourceMatName = srcMat?.userData?._wardrobeSourceMatName ?? srcMat?.name ?? '';
  return { sourceColorMap, sourceNormalMap, sourceMatName };
}

function lookupRefLuma(table, matName, fallback) {
  const key = (matName || '').toLowerCase();
  if (table[key] !== undefined) return table[key];
  for (const k in table) {
    if (key.includes(k)) return table[k];
  }
  return fallback;
}

// =========================================================================
// TSL WEBGPU MATERIAL BUILDERS (MATTE TEXTILES, TAILORING & RAIN BEADING)
// =========================================================================

function buildCombinedNormalNode(sourceNormalMap, detTexSet, detUv, detStrength, baseStrength = 1.05) {
  return Fn(() => {
    const detN = texture(detTexSet.normalMap, detUv).rgb.mul(2.0).sub(1.0);
    if (sourceNormalMap) {
      const baseN = texture(sourceNormalMap, uv()).rgb.mul(2.0).sub(1.0);
      const bx = baseN.x.mul(baseStrength).add(detN.x.mul(detStrength));
      const by = baseN.y.mul(baseStrength).add(detN.y.mul(detStrength));
      const bz = baseN.z.max(0.16);
      const merged = normalize(vec3(bx, by, bz)).mul(0.5).add(0.5);
      return normalMap(merged, vec2(1.0, 1.0));
    }
    return normalMap(texture(detTexSet.normalMap, detUv).rgb, vec2(detStrength, detStrength));
  })();
}

function buildJacketMaterial(srcMat, cfg, bounds, uWetness, wardrobeId, maxAniso) {
  const { sourceColorMap, sourceNormalMap, sourceMatName } = extractSourceMaps(srcMat);
  const kind = cfg.kind || 'fabric_woven';
  const cal = DETAIL_TEXTURE_CALIBRATION[kind] || DETAIL_TEXTURE_CALIBRATION.fabric_woven;
  const texSet = getPbrTextureSet(kind, 1, 1, maxAniso);
  if (sourceColorMap) sourceColorMap.anisotropy = maxAniso;
  if (sourceNormalMap) sourceNormalMap.anisotropy = maxAniso;

  const yMin = bounds.minY;
  const invYSpan = 1.0 / Math.max(0.05, bounds.maxY - bounds.minY);
  const xHalf = Math.max(0.15, Math.max(Math.abs(bounds.minX), Math.abs(bounds.maxX)));
  const invXHalf = 1.0 / xHalf;
  const refLuma = lookupRefLuma(SOURCE_JACKET_REF_LUMA, sourceMatName, 0.022);
  const invDetMean = 1.0 / cal.meanLuma;
  const invRoughSpan = 1.0 / Math.max(0.06, cal.roughHi - cal.roughLo);

  const mat = new THREE.MeshPhysicalNodeMaterial({
    name: `Wardrobe_${wardrobeId}_Jacket`,
    color: 0xffffff,
    side: srcMat?.side ?? THREE.FrontSide,
    roughness: cfg.roughness ?? 0.86,
    metalness: 0.0,
    sheen: cfg.sheen ?? 0.18,
    sheenRoughness: cfg.sheenRoughness ?? 0.88,
    sheenColor: new THREE.Color(cfg.sheenColor ?? 0x808884),
    envMapIntensity: 0.42,
  });

  const detUv = uv().mul(cfg.detailScale ?? 11.0);
  const mainCol = colorVec3(cfg.color);
  const sleeveCol = cfg.sleeveColor != null ? colorVec3(cfg.sleeveColor) : null;
  const yokeCol = cfg.yokeColor != null ? colorVec3(cfg.yokeColor) : null;
  const collarCol = cfg.collarColor != null ? colorVec3(cfg.collarColor) : null;
  const hemCol = cfg.hemColor != null ? colorVec3(cfg.hemColor) : null;
  const innerShirtCol = cfg.innerShirtColor != null ? colorVec3(cfg.innerShirtColor) : null;
  const stripeCfg = cfg.chestStripe || null;
  const stripeCol = stripeCfg ? colorVec3(stripeCfg.color) : null;
  const stripeBorderCol = stripeCfg?.borderColor != null ? colorVec3(stripeCfg.borderColor) : null;
  const zipCfg = cfg.zipper || cfg.placket || null;
  const zipCol = zipCfg ? colorVec3(zipCfg.color) : null;
  const silverReflectCol = vec3(0.74, 0.78, 0.82);

  // Reusable reflective mask evaluator for albedo + roughness consistency
  const evalReflectiveMask = () => {
    const gy = clamp(positionGeometry.y.sub(yMin).mul(invYSpan), 0.0, 1.0);
    const absX = abs(positionGeometry.x);
    const gx = clamp(absX.mul(invXHalf), 0.0, 1.0);
    const isBack = float(1.0).sub(smoothstep(-0.075, -0.015, positionGeometry.z));
    let mask = float(0.0);

    if (cfg.reflectiveSidePiping) {
      // Exact 3D torso flank seam: centered at torso mid-Z (+0.017 m) between waist and armpit
      const sideX = smoothstep(0.18, 0.24, gx).mul(float(1.0).sub(smoothstep(0.38, 0.44, gx)));
      const sideY = smoothstep(0.07, 0.12, gy).mul(float(1.0).sub(smoothstep(0.56, 0.62, gy)));
      const sideZ = float(1.0).sub(smoothstep(0.012, 0.028, abs(positionGeometry.z.sub(0.017))));
      mask = mask.max(sideX.mul(sideY).mul(sideZ));
    }
    if (cfg.reflectiveCuffs) {
      const cuffBand = smoothstep(0.75, 0.79, gx).mul(float(1.0).sub(smoothstep(0.84, 0.88, gx)));
      mask = mask.max(cuffBand);
    }
    if (cfg.reflectiveBackHem) {
      const backBarY = smoothstep(0.055, 0.075, gy).mul(float(1.0).sub(smoothstep(0.095, 0.115, gy)));
      const backBarX = float(1.0).sub(smoothstep(0.085, 0.115, absX));
      mask = mask.max(isBack.mul(backBarY).mul(backBarX));
    }
    if (stripeCfg?.reflective) {
      const bandY = smoothstep(stripeCfg.yLo - 0.012, stripeCfg.yLo, gy)
        .mul(float(1.0).sub(smoothstep(stripeCfg.yHi, stripeCfg.yHi + 0.012, gy)));
      const torsoOnly = float(1.0).sub(smoothstep(0.36, 0.46, gx));
      mask = mask.max(bandY.mul(torsoOnly));
    }
    return clamp(mask, 0.0, 1.0);
  };

  mat.colorNode = Fn(() => {
    const gy = clamp(positionGeometry.y.sub(yMin).mul(invYSpan), 0.0, 1.0);
    const absX = abs(positionGeometry.x);
    const gx = clamp(absX.mul(invXHalf), 0.0, 1.0);
    const isFront = smoothstep(0.015, 0.075, positionGeometry.z);

    // 1. Garment base color + gilet contrast sleeves + shoulder yoke + chest stripe
    let garmentCol = mainCol;

    if (sleeveCol) {
      const sleeveMask = smoothstep(0.36, 0.45, gx);
      const armholeSeam = sleeveMask.mul(float(1.0).sub(sleeveMask)).mul(4.0);
      garmentCol = mix(garmentCol, sleeveCol, sleeveMask);
      garmentCol = garmentCol.mul(float(1.0).sub(armholeSeam.mul(0.24)));
    }

    if (yokeCol) {
      const yokeMask = smoothstep(0.75, 0.80, gy).mul(float(1.0).sub(smoothstep(0.36, 0.48, gx)));
      const yokeSeam = smoothstep(0.735, 0.755, gy)
        .mul(float(1.0).sub(smoothstep(0.765, 0.785, gy)))
        .mul(float(1.0).sub(smoothstep(0.36, 0.46, gx)));
      garmentCol = mix(garmentCol, yokeCol, yokeMask);
      garmentCol = garmentCol.mul(float(1.0).sub(yokeSeam.mul(0.22)));
    }

    if (stripeCfg && stripeCol) {
      const torsoMask = float(1.0).sub(smoothstep(0.36, 0.46, gx));
      const sideGate = stripeCfg.frontOnly ? isFront : float(1.0);
      const band = smoothstep(stripeCfg.yLo - 0.012, stripeCfg.yLo, gy)
        .mul(float(1.0).sub(smoothstep(stripeCfg.yHi, stripeCfg.yHi + 0.012, gy)))
        .mul(torsoMask)
        .mul(sideGate);
      if (stripeBorderCol) {
        const borderBand = smoothstep(stripeCfg.yLo - 0.028, stripeCfg.yLo - 0.014, gy)
          .mul(float(1.0).sub(smoothstep(stripeCfg.yHi + 0.014, stripeCfg.yHi + 0.028, gy)))
          .mul(torsoMask)
          .mul(sideGate);
        garmentCol = mix(garmentCol, stripeBorderCol, borderBand.mul(float(1.0).sub(band)));
      }
      garmentCol = mix(garmentCol, stripeCol, band);
    }

    // 2. Collar, bottom hem, front zipper/placket, and open inner shirt/cardigan layering
    if (hemCol) {
      const hemMask = float(1.0).sub(smoothstep(0.025, 0.075, gy));
      const hemStitch = smoothstep(0.055, 0.072, gy).mul(float(1.0).sub(smoothstep(0.078, 0.095, gy)));
      garmentCol = mix(garmentCol, hemCol, hemMask.mul(0.85));
      garmentCol = garmentCol.mul(float(1.0).sub(hemStitch.mul(0.16)));
    }

    if (collarCol) {
      const collarMask = smoothstep(0.86, 0.92, gy).mul(float(1.0).sub(smoothstep(0.20, 0.34, gx)));
      garmentCol = mix(garmentCol, collarCol, collarMask.mul(0.88));
    }

    if (innerShirtCol) {
      if (cfg.openFrontWidth) {
        // Open knit cardigan-coat showing layered cream knit top down narrow front center
        const cardX = float(1.0).sub(smoothstep(cfg.openFrontWidth * 0.72, cfg.openFrontWidth, absX));
        const cardY = smoothstep(0.08, 0.14, gy).mul(float(1.0).sub(smoothstep(0.95, 0.99, gy)));
        const openMask = cardX.mul(cardY).mul(isFront);
        const edgeShadow = smoothstep(cfg.openFrontWidth * 0.72, cfg.openFrontWidth * 0.95, absX)
          .mul(float(1.0).sub(smoothstep(cfg.openFrontWidth, cfg.openFrontWidth * 1.28, absX)))
          .mul(cardY)
          .mul(isFront);
        garmentCol = mix(garmentCol, innerShirtCol, openMask);
        garmentCol = garmentCol.mul(float(1.0).sub(edgeShadow.mul(0.26)));
      } else {
        // Clean throat/V-neck peek of inner turtleneck or tee
        const vWidth = mix(float(0.016), float(0.072), smoothstep(0.79, 0.93, gy));
        const vMask = float(1.0)
          .sub(smoothstep(vWidth.mul(0.65), vWidth, absX))
          .mul(smoothstep(0.79, 0.84, gy))
          .mul(isFront);
        garmentCol = mix(garmentCol, innerShirtCol, vMask.mul(0.92));
      }
    }

    if (zipCfg && zipCol) {
      const zipMask = float(1.0)
        .sub(smoothstep(zipCfg.width * 0.55, zipCfg.width, absX))
        .mul(isFront)
        .mul(smoothstep(0.03, 0.08, gy))
        .mul(float(1.0).sub(smoothstep(0.86, 0.92, gy)));
      garmentCol = mix(garmentCol, zipCol, zipMask.mul(0.90));
    }

    // 3. Luminance-preserved sculpted GLB fold shading + 512px woven/knit micro-texture
    let foldShade = float(1.0);
    if (sourceColorMap) {
      const srcRgb = texture(sourceColorMap, uv()).rgb;
      const srcLuma = dot(srcRgb, vec3(0.2126, 0.7152, 0.0722));
      const ratio = clamp(srcLuma.div(float(refLuma)), 0.04, 3.2);
      foldShade = clamp(pow(ratio, 0.42), 0.62, 1.22);
    }

    const detRgb = texture(texSet.map, detUv).rgb;
    const detLuma = clamp(dot(detRgb, vec3(0.2126, 0.7152, 0.0722)).mul(invDetMean), 0.56, 1.42);
    const detNeutral = clamp(detRgb.mul(invDetMean), vec3(0.55), vec3(1.45));
    const detMod = mix(vec3(1.0), mix(vec3(detLuma), detNeutral, 0.22), cfg.detailContrast ?? 0.42);

    let col = garmentCol.mul(foldShade).mul(detMod);

    // Optional corduroy / chunky cardigan vertical wale relief
    if (cfg.waleStrength) {
      const wale = sin(positionGeometry.x.mul(220.0).add(positionGeometry.z.mul(140.0))).mul(0.5).add(0.5);
      col = col.mul(mix(float(1.0 - cfg.waleStrength), float(1.0 + cfg.waleStrength * 0.65), wale));
    }

    // Subtle matte microfiber rim scatter on wool/cotton (never glossy plastic!)
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const nDotV = abs(dot(normalize(normalWorld), viewDir));
    if (cfg.fuzzStrength > 0) {
      const grazing = pow(clamp(float(1.0).sub(nDotV), 0.0001, 1.0), 3.4);
      col = col.add(mix(col, vec3(0.64, 0.66, 0.68), 0.52).mul(grazing).mul(cfg.fuzzStrength));
    }

    // 4. Reflective commuter cuffs / running piping (crisp silver retro-reflective lift, bloom-safe)
    const reflMask = evalReflectiveMask();
    const retroLift = pow(clamp(nDotV, 0.0001, 1.0), 1.6).mul(0.22).add(0.84);
    col = mix(col, silverReflectCol.mul(retroLift), reflMask);

    // 5. Weather-coupled capillary rain darkening strictly when uWetness > 0.28
    const rainGate = smoothstep(0.28, 0.88, uWetness);
    const rainExposure = smoothstep(0.22, 0.82, gy)
      .mul(0.45)
      .add(0.55)
      .mul(smoothstep(-0.20, 0.65, normalWorld.y).mul(0.45).add(0.55));
    const wetDark = mix(float(1.0), float(1.0 - (cfg.rainDarken ?? 0.22)), rainGate.mul(rainExposure));
    col = col.mul(wetDark);

    return clamp(col, vec3(0.0), vec3(0.94));
  })();

  mat.normalNode = buildCombinedNormalNode(
    sourceNormalMap,
    texSet,
    detUv,
    cal.normalGain * (cfg.normalScale ?? 1.0),
    1.10
  );

  // Strictly matte on dry days; realistic damp & rain-beading sheen on upper exposed cloth during rain!
  mat.roughnessNode = Fn(() => {
    const gy = clamp(positionGeometry.y.sub(yMin).mul(invYSpan), 0.0, 1.0);
    const rRaw = texture(texSet.roughnessMap, detUv).r;
    const rNorm = clamp(rRaw.sub(cal.roughLo).mul(invRoughSpan), 0.0, 1.0);
    const baseR = float(cfg.roughness ?? 0.86);
    const dryRough = clamp(mix(baseR.mul(0.90), baseR.mul(1.08).min(0.98), rNorm), 0.62, 0.98);

    const rainGate = smoothstep(0.28, 0.88, uWetness);
    const rainExposure = smoothstep(0.32, 0.86, gy)
      .mul(0.52)
      .add(0.48)
      .mul(smoothstep(-0.12, 0.68, normalWorld.y).mul(0.58).add(0.42));
    const wetTarget = float(cfg.wetRoughness ?? 0.46);
    let r = mix(dryRough, wetTarget, rainGate.mul(rainExposure));

    const reflMask = evalReflectiveMask();
    r = mix(r, float(0.36), reflMask);
    return clamp(r, 0.28, 0.98);
  })();

  // Rain-beading clearcoat film: strictly 0.0 when dry (`uWetness <= 0.28`), active only during rain!
  mat.clearcoatNode = Fn(() => {
    const gy = clamp(positionGeometry.y.sub(yMin).mul(invYSpan), 0.0, 1.0);
    const rainGate = smoothstep(0.28, 0.88, uWetness);
    const skyFacing = smoothstep(-0.08, 0.68, normalWorld.y).mul(0.68).add(0.32);
    const upperExposure = smoothstep(0.30, 0.84, gy).mul(0.60).add(0.40);
    const beadMicro = texture(texSet.roughnessMap, detUv.mul(1.75)).r;
    const beadMod = smoothstep(0.78, 0.96, beadMicro).mul(0.32).add(0.68);
    return clamp(rainGate.mul(skyFacing).mul(upperExposure).mul(beadMod).mul(cfg.rainBead ?? 0.28), 0.0, 0.62);
  })();

  mat.clearcoatRoughnessNode = Fn(() => {
    const rRaw = texture(texSet.roughnessMap, detUv.mul(1.75)).r;
    return clamp(mix(float(0.24), float(0.42), rRaw), 0.20, 0.46);
  })();

  mat.userData = {
    ...(srcMat?.userData || {}),
    _baseRoughness: cfg.roughness ?? 0.86,
    _charPbrSourceNormalMap: sourceNormalMap,
    _wardrobeSourceMap: sourceColorMap,
    _wardrobeSourceMatName: sourceMatName,
    _charPbrPolished: true,
    _wardrobeId: wardrobeId,
  };
  return mat;
}

function buildPantsMaterial(srcMat, cfg, bounds, uWetness, wardrobeId, maxAniso) {
  const { sourceColorMap, sourceNormalMap, sourceMatName } = extractSourceMaps(srcMat);
  const kind = cfg.kind || 'fabric_woven';
  const cal = DETAIL_TEXTURE_CALIBRATION[kind] || DETAIL_TEXTURE_CALIBRATION.fabric_woven;
  const texSet = getPbrTextureSet(kind, 1, 1, maxAniso);
  if (sourceColorMap) sourceColorMap.anisotropy = maxAniso;
  if (sourceNormalMap) sourceNormalMap.anisotropy = maxAniso;

  const yMin = bounds.minY;
  const invYSpan = 1.0 / Math.max(0.05, bounds.maxY - bounds.minY);
  const refLuma = lookupRefLuma(SOURCE_PANTS_REF_LUMA, sourceMatName, 0.022);
  const invDetMean = 1.0 / cal.meanLuma;
  const invRoughSpan = 1.0 / Math.max(0.06, cal.roughHi - cal.roughLo);

  const mat = new THREE.MeshPhysicalNodeMaterial({
    name: `Wardrobe_${wardrobeId}_Pants`,
    color: 0xffffff,
    side: srcMat?.side ?? THREE.FrontSide,
    roughness: cfg.roughness ?? 0.90,
    metalness: 0.0,
    sheen: cfg.sheen ?? 0.16,
    sheenRoughness: cfg.sheenRoughness ?? 0.90,
    sheenColor: new THREE.Color(cfg.sheenColor ?? 0x68707a),
    envMapIntensity: 0.40,
  });

  const detUv = uv().mul(cfg.detailScale ?? 13.5);
  const mainCol = colorVec3(cfg.color);
  const beltCol = cfg.beltColor != null ? colorVec3(cfg.beltColor) : null;
  const sideStripeCol = cfg.sideStripe != null ? colorVec3(cfg.sideStripe) : null;
  const silverCol = vec3(0.72, 0.76, 0.80);

  mat.colorNode = Fn(() => {
    const py = clamp(positionGeometry.y.sub(yMin).mul(invYSpan), 0.0, 1.0);
    const absX = abs(positionGeometry.x);
    let baseCol = mainCol;

    // Optional natural thigh/knee denim fade on selvedge work jeans & commuter denim
    if (cfg.denimFade) {
      const kneeZone = smoothstep(0.32, 0.56, py).mul(float(1.0).sub(smoothstep(0.62, 0.86, py)));
      const frontLeg = smoothstep(0.0, 0.08, positionGeometry.z);
      baseCol = baseCol.mul(float(1.0).add(kneeZone.mul(frontLeg).mul(cfg.denimFade)));
    }

    // Subtle athletic side stripe on running tights/pants
    if (sideStripeCol) {
      const outSeam = smoothstep(0.140, 0.170, absX)
        .mul(float(1.0).sub(smoothstep(0.014, 0.032, abs(positionGeometry.z.sub(0.017)))))
        .mul(smoothstep(0.08, 0.14, py))
        .mul(float(1.0).sub(smoothstep(0.86, 0.92, py)));
      baseCol = mix(baseCol, sideStripeCol, outSeam.mul(0.82));
    }

    // Belt / waistband trim at top of trousers
    if (beltCol) {
      const beltMask = smoothstep(0.91, 0.955, py);
      baseCol = mix(baseCol, beltCol, beltMask.mul(0.88));
    }

    // Subtle ankle cuff hem crease
    const cuffShadow = smoothstep(0.035, 0.055, py).mul(float(1.0).sub(smoothstep(0.062, 0.082, py)));
    baseCol = baseCol.mul(float(1.0).sub(cuffShadow.mul(0.14)));

    // Luminance-preserved GLB fold shading + woven twill detail
    let foldShade = float(1.0);
    if (sourceColorMap) {
      const srcRgb = texture(sourceColorMap, uv()).rgb;
      const srcLuma = dot(srcRgb, vec3(0.2126, 0.7152, 0.0722));
      const ratio = clamp(srcLuma.div(float(refLuma)), 0.04, 3.2);
      foldShade = clamp(pow(ratio, 0.42), 0.62, 1.22);
    }

    const detRgb = texture(texSet.map, detUv).rgb;
    const detLuma = clamp(dot(detRgb, vec3(0.2126, 0.7152, 0.0722)).mul(invDetMean), 0.56, 1.42);
    const detMod = mix(vec3(1.0), vec3(detLuma), cfg.detailContrast ?? 0.40);
    let col = baseCol.mul(foldShade).mul(detMod);

    // Optional subtle reflective ankle commuter tab
    if (cfg.reflectiveAnkle) {
      const ankleBand = smoothstep(0.055, 0.075, py)
        .mul(float(1.0).sub(smoothstep(0.095, 0.115, py)))
        .mul(smoothstep(0.10, 0.15, absX));
      col = mix(col, silverCol, ankleBand.mul(0.75));
    }

    // Rain darkening on damp trousers (heavier near splashed cuffs + thighs)
    const rainGate = smoothstep(0.28, 0.88, uWetness);
    const cuffSplash = float(1.0).sub(smoothstep(0.0, 0.30, py)).mul(0.28).add(0.72);
    col = col.mul(mix(float(1.0), float(1.0 - (cfg.rainDarken ?? 0.22)), rainGate.mul(cuffSplash)));

    return clamp(col, vec3(0.0), vec3(0.92));
  })();

  mat.normalNode = buildCombinedNormalNode(sourceNormalMap, texSet, detUv, cal.normalGain * 0.92, 1.05);

  mat.roughnessNode = Fn(() => {
    const rRaw = texture(texSet.roughnessMap, detUv).r;
    const rNorm = clamp(rRaw.sub(cal.roughLo).mul(invRoughSpan), 0.0, 1.0);
    const baseR = float(cfg.roughness ?? 0.90);
    const dryRough = clamp(mix(baseR.mul(0.90), baseR.mul(1.08).min(0.98), rNorm), 0.74, 0.98);
    const rainGate = smoothstep(0.28, 0.88, uWetness);
    return clamp(mix(dryRough, float(cfg.wetRoughness ?? 0.56), rainGate.mul(0.80)), 0.46, 0.98);
  })();

  mat.userData = {
    ...(srcMat?.userData || {}),
    _baseRoughness: cfg.roughness ?? 0.90,
    _charPbrSourceNormalMap: sourceNormalMap,
    _wardrobeSourceMap: sourceColorMap,
    _wardrobeSourceMatName: sourceMatName,
    _charPbrPolished: true,
    _wardrobeId: wardrobeId,
  };
  return mat;
}

function buildShoeMaterial(srcMat, cfg, bounds, uWetness, wardrobeId, maxAniso) {
  const { sourceColorMap, sourceNormalMap, sourceMatName } = extractSourceMaps(srcMat);
  const kind = cfg.kind || 'leather_worn';
  const cal = DETAIL_TEXTURE_CALIBRATION[kind] || DETAIL_TEXTURE_CALIBRATION.leather_worn;
  const texSet = getPbrTextureSet(kind, 1, 1, maxAniso);
  if (sourceColorMap) sourceColorMap.anisotropy = maxAniso;
  if (sourceNormalMap) sourceNormalMap.anisotropy = maxAniso;

  const yMin = bounds.minY;
  const invYSpan = 1.0 / Math.max(0.05, bounds.maxY - bounds.minY);
  const invDetMean = 1.0 / cal.meanLuma;
  const invRoughSpan = 1.0 / Math.max(0.06, cal.roughHi - cal.roughLo);

  const mat = new THREE.MeshStandardNodeMaterial({
    name: `Wardrobe_${wardrobeId}_Shoes`,
    color: 0xffffff,
    side: srcMat?.side ?? THREE.FrontSide,
    roughness: cfg.roughness ?? 0.60,
    metalness: 0.03,
    envMapIntensity: 0.48,
  });

  const detUv = uv().mul(kind === 'leather_worn' ? 6.5 : 10.0);
  const upperCol = colorVec3(cfg.color);
  const soleCol = colorVec3(cfg.soleColor ?? 0x1b1918);
  const collarCol = cfg.collarColor != null ? colorVec3(cfg.collarColor) : null;
  const accentCol = cfg.accentColor != null ? colorVec3(cfg.accentColor) : null;

  mat.colorNode = Fn(() => {
    const sy = clamp(positionGeometry.y.sub(yMin).mul(invYSpan), 0.0, 1.0);
    const soleMask = float(1.0).sub(smoothstep(0.11, 0.19, sy));
    const weltLine = smoothstep(0.16, 0.19, sy).mul(float(1.0).sub(smoothstep(0.20, 0.23, sy)));

    let shoeCol = upperCol;
    if (accentCol) {
      const heelMask = float(1.0)
        .sub(smoothstep(-0.015, 0.025, positionGeometry.z))
        .mul(smoothstep(0.18, 0.28, sy))
        .mul(float(1.0).sub(smoothstep(0.56, 0.68, sy)));
      shoeCol = mix(shoeCol, accentCol, heelMask.mul(0.85));
    }
    if (collarCol) {
      const collarMask = smoothstep(0.82, 0.94, sy);
      shoeCol = mix(shoeCol, collarCol, collarMask.mul(0.85));
    }

    let foldShade = float(1.0);
    if (sourceColorMap) {
      const srcRgb = texture(sourceColorMap, uv()).rgb;
      const srcLuma = dot(srcRgb, vec3(0.2126, 0.7152, 0.0722));
      const ratio = clamp(srcLuma.div(float(SOURCE_SHOE_REF_LUMA)), 0.06, 3.5);
      foldShade = clamp(pow(ratio, 0.36), 0.68, 1.20);
    }

    const detRgb = texture(texSet.map, detUv).rgb;
    const detLuma = clamp(dot(detRgb, vec3(0.2126, 0.7152, 0.0722)).mul(invDetMean), 0.62, 1.35);
    const detMod = mix(vec3(1.0), vec3(detLuma), 0.38);

    let col = mix(shoeCol.mul(foldShade).mul(detMod), soleCol.mul(mix(float(0.88), float(1.06), detLuma)), soleMask);
    col = col.mul(float(1.0).sub(weltLine.mul(0.22)));

    const rainGate = smoothstep(0.24, 0.84, uWetness);
    col = col.mul(mix(float(1.0), float(1.0 - (cfg.rainDarken ?? 0.18)), rainGate));
    return clamp(col, vec3(0.0), vec3(0.94));
  })();

  mat.normalNode = buildCombinedNormalNode(sourceNormalMap, texSet, detUv, cal.normalGain * 0.88, 1.05);

  mat.roughnessNode = Fn(() => {
    const sy = clamp(positionGeometry.y.sub(yMin).mul(invYSpan), 0.0, 1.0);
    const soleMask = float(1.0).sub(smoothstep(0.11, 0.19, sy));
    const rRaw = texture(texSet.roughnessMap, detUv).r;
    const rNorm = clamp(rRaw.sub(cal.roughLo).mul(invRoughSpan), 0.0, 1.0);
    const baseR = float(cfg.roughness ?? 0.60);
    const dryUpper = clamp(mix(baseR.mul(0.86), baseR.mul(1.16).min(0.96), rNorm), 0.44, 0.96);
    const dryR = mix(dryUpper, float(0.82), soleMask);
    const rainGate = smoothstep(0.24, 0.84, uWetness);
    return clamp(mix(dryR, float(cfg.wetRoughness ?? 0.34), rainGate.mul(0.82)), 0.24, 0.96);
  })();

  mat.userData = {
    ...(srcMat?.userData || {}),
    _baseRoughness: cfg.roughness ?? 0.60,
    _charPbrSourceNormalMap: sourceNormalMap,
    _wardrobeSourceMap: sourceColorMap,
    _wardrobeSourceMatName: sourceMatName,
    _charPbrPolished: true,
    _wardrobeId: wardrobeId,
  };
  return mat;
}

function buildScarfMaterial(srcMat, cfg, bounds, uWetness, wardrobeId, maxAniso) {
  const { sourceColorMap, sourceNormalMap, sourceMatName } = extractSourceMaps(srcMat);
  const cal = DETAIL_TEXTURE_CALIBRATION.knit_wool;
  const texSet = getPbrTextureSet('knit_wool', 1, 1, maxAniso);
  if (sourceColorMap) sourceColorMap.anisotropy = maxAniso;
  if (sourceNormalMap) sourceNormalMap.anisotropy = maxAniso;

  const yMin = bounds.minY;
  const invYSpan = 1.0 / Math.max(0.05, bounds.maxY - bounds.minY);
  const invDetMean = 1.0 / cal.meanLuma;
  const invRoughSpan = 1.0 / Math.max(0.06, cal.roughHi - cal.roughLo);

  const mat = new THREE.MeshPhysicalNodeMaterial({
    name: `Wardrobe_${wardrobeId}_Scarf`,
    color: 0xffffff,
    side: srcMat?.side ?? THREE.FrontSide,
    roughness: cfg.roughness ?? 0.92,
    metalness: 0.0,
    sheen: 0.26,
    sheenRoughness: 0.90,
    sheenColor: new THREE.Color(cfg.sheenColor ?? 0xaab4ae),
    envMapIntensity: 0.38,
  });

  const detUv = uv().mul(6.5);
  const mainCol = colorVec3(cfg.color ?? 0xc8922e);
  const stripeCol = colorVec3(cfg.stripeColor ?? 0xe2ba64);

  mat.colorNode = Fn(() => {
    const detRgb = texture(texSet.map, detUv).rgb;
    const detLuma = clamp(dot(detRgb, vec3(0.2126, 0.7152, 0.0722)).mul(invDetMean), 0.56, 1.42);
    const knitMod = mix(vec3(1.0), vec3(detLuma), 0.44);

    let col;
    if (cfg.preserveOriginal && sourceColorMap) {
      // Preserve Hannes's authentic SV Werder Bremen green-white woven scarf texture cleanly
      col = texture(sourceColorMap, uv()).rgb.mul(knitMod);
    } else {
      // Clean ribbed North-German gallery/commuter wool scarf with woven end-stripes (zero Werder bleed!)
      const sy = clamp(positionGeometry.y.sub(yMin).mul(invYSpan), 0.0, 1.0);
      const stripeA = smoothstep(0.11, 0.14, sy).mul(float(1.0).sub(smoothstep(0.19, 0.22, sy)));
      const stripeB = smoothstep(0.26, 0.28, sy).mul(float(1.0).sub(smoothstep(0.31, 0.33, sy)));
      const stripeMask = stripeA.max(stripeB);
      const neckAo = mix(float(0.86), float(1.04), smoothstep(0.0, 0.85, sy));
      col = mix(mainCol, stripeCol, stripeMask).mul(neckAo).mul(knitMod);
    }

    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const nDotV = abs(dot(normalize(normalWorld), viewDir));
    const fuzz = pow(clamp(float(1.0).sub(nDotV), 0.0001, 1.0), 3.0);
    col = col.add(mix(col, vec3(0.70, 0.70, 0.68), 0.50).mul(fuzz).mul(0.09));

    const rainGate = smoothstep(0.28, 0.88, uWetness);
    col = col.mul(mix(float(1.0), float(0.74), rainGate));
    return clamp(col, vec3(0.0), vec3(0.94));
  })();

  mat.normalNode = buildCombinedNormalNode(sourceNormalMap, texSet, detUv, cal.normalGain * 1.12, 1.05);

  mat.roughnessNode = Fn(() => {
    const rRaw = texture(texSet.roughnessMap, detUv).r;
    const rNorm = clamp(rRaw.sub(cal.roughLo).mul(invRoughSpan), 0.0, 1.0);
    const dryRough = clamp(mix(float(0.86), float(0.98), rNorm), 0.84, 0.98);
    const rainGate = smoothstep(0.28, 0.88, uWetness);
    return clamp(mix(dryRough, float(0.64), rainGate.mul(0.75)), 0.58, 0.98);
  })();

  mat.userData = {
    ...(srcMat?.userData || {}),
    _baseRoughness: cfg.roughness ?? 0.92,
    _charPbrSourceNormalMap: sourceNormalMap,
    _wardrobeSourceMap: sourceColorMap,
    _wardrobeSourceMatName: sourceMatName,
    _charPbrPolished: true,
    _wardrobeId: wardrobeId,
  };
  return mat;
}

function buildBeanieMaterial(srcMat, cfg, bounds, uWetness, wardrobeId, maxAniso) {
  const { sourceColorMap, sourceNormalMap, sourceMatName } = extractSourceMaps(srcMat);
  const cal = DETAIL_TEXTURE_CALIBRATION.knit_wool;
  const texSet = getPbrTextureSet('knit_wool', 1, 1, maxAniso);
  if (sourceColorMap) sourceColorMap.anisotropy = maxAniso;
  if (sourceNormalMap) sourceNormalMap.anisotropy = maxAniso;

  const yMin = bounds.minY;
  const invYSpan = 1.0 / Math.max(0.05, bounds.maxY - bounds.minY);
  const invDetMean = 1.0 / cal.meanLuma;
  const invRoughSpan = 1.0 / Math.max(0.06, cal.roughHi - cal.roughLo);

  const mat = new THREE.MeshPhysicalNodeMaterial({
    name: `Wardrobe_${wardrobeId}_Beanie`,
    color: 0xffffff,
    side: srcMat?.side ?? THREE.FrontSide,
    roughness: cfg.roughness ?? 0.92,
    metalness: 0.0,
    sheen: 0.24,
    sheenRoughness: 0.90,
    sheenColor: new THREE.Color(cfg.sheenColor ?? 0x808884),
    envMapIntensity: 0.38,
  });

  const detUv = uv().mul(5.8);
  const mainCol = colorVec3(cfg.color ?? 0x373d44);
  const cuffCol = colorVec3(cfg.cuffColor ?? cfg.color ?? 0x4c545e);

  mat.colorNode = Fn(() => {
    const detRgb = texture(texSet.map, detUv).rgb;
    const detLuma = clamp(dot(detRgb, vec3(0.2126, 0.7152, 0.0722)).mul(invDetMean), 0.56, 1.42);
    const knitMod = mix(vec3(1.0), vec3(detLuma), 0.46);

    let col;
    if (cfg.preserveOriginal && sourceColorMap) {
      col = texture(sourceColorMap, uv()).rgb.mul(knitMod);
    } else {
      const by = clamp(positionGeometry.y.sub(yMin).mul(invYSpan), 0.0, 1.0);
      const cuffMask = float(1.0).sub(smoothstep(0.24, 0.32, by));
      const rib = sin(positionGeometry.x.mul(170.0).add(positionGeometry.z.mul(170.0))).mul(0.06).add(0.98);
      col = mix(mainCol, cuffCol, cuffMask).mul(rib).mul(knitMod);
    }

    const rainGate = smoothstep(0.28, 0.88, uWetness);
    col = col.mul(mix(float(1.0), float(0.74), rainGate));
    return clamp(col, vec3(0.0), vec3(0.92));
  })();

  mat.normalNode = buildCombinedNormalNode(sourceNormalMap, texSet, detUv, cal.normalGain * 1.15, 1.05);

  mat.roughnessNode = Fn(() => {
    const rRaw = texture(texSet.roughnessMap, detUv).r;
    const rNorm = clamp(rRaw.sub(cal.roughLo).mul(invRoughSpan), 0.0, 1.0);
    const dryRough = clamp(mix(float(0.86), float(0.98), rNorm), 0.84, 0.98);
    const rainGate = smoothstep(0.28, 0.88, uWetness);
    return clamp(mix(dryRough, float(0.64), rainGate.mul(0.75)), 0.58, 0.98);
  })();

  mat.userData = {
    ...(srcMat?.userData || {}),
    _baseRoughness: cfg.roughness ?? 0.92,
    _charPbrSourceNormalMap: sourceNormalMap,
    _wardrobeSourceMap: sourceColorMap,
    _wardrobeSourceMatName: sourceMatName,
    _charPbrPolished: true,
    _wardrobeId: wardrobeId,
  };
  return mat;
}

function buildCapMaterial(srcMat, cfg, bounds, uWetness, wardrobeId, maxAniso) {
  const { sourceColorMap, sourceNormalMap, sourceMatName } = extractSourceMaps(srcMat);
  const cal = DETAIL_TEXTURE_CALIBRATION.fabric_woven;
  const texSet = getPbrTextureSet('fabric_woven', 1, 1, maxAniso);

  const zMin = bounds.minZ;
  const invZSpan = 1.0 / Math.max(0.05, bounds.maxZ - bounds.minZ);
  const invDetMean = 1.0 / cal.meanLuma;
  const invRoughSpan = 1.0 / Math.max(0.06, cal.roughHi - cal.roughLo);

  const mat = new THREE.MeshPhysicalNodeMaterial({
    name: `Wardrobe_${wardrobeId}_Cap`,
    color: 0xffffff,
    side: srcMat?.side ?? THREE.FrontSide,
    roughness: cfg.roughness ?? 0.84,
    metalness: 0.0,
    sheen: 0.16,
    sheenRoughness: 0.86,
    sheenColor: new THREE.Color(0x88948e),
    envMapIntensity: 0.42,
  });

  const detUv = uv().mul(5.5);
  const mainCol = colorVec3(cfg.color ?? 0x1c573f);
  const brimCol = cfg.brimTrimColor != null ? colorVec3(cfg.brimTrimColor) : null;

  mat.colorNode = Fn(() => {
    const cz = clamp(positionGeometry.z.sub(zMin).mul(invZSpan), 0.0, 1.0);
    let capCol = mainCol;
    if (brimCol) {
      const brimTip = smoothstep(0.84, 0.94, cz);
      capCol = mix(capCol, brimCol, brimTip.mul(0.88));
    }
    const detRgb = texture(texSet.map, detUv).rgb;
    const detLuma = clamp(dot(detRgb, vec3(0.2126, 0.7152, 0.0722)).mul(invDetMean), 0.62, 1.36);
    let col = capCol.mul(mix(vec3(1.0), vec3(detLuma), 0.40));
    const rainGate = smoothstep(0.28, 0.88, uWetness);
    col = col.mul(mix(float(1.0), float(0.78), rainGate));
    return clamp(col, vec3(0.0), vec3(0.92));
  })();

  mat.normalNode = buildCombinedNormalNode(sourceNormalMap, texSet, detUv, cal.normalGain * 0.90, 1.0);

  mat.roughnessNode = Fn(() => {
    const rRaw = texture(texSet.roughnessMap, detUv).r;
    const rNorm = clamp(rRaw.sub(cal.roughLo).mul(invRoughSpan), 0.0, 1.0);
    const dryRough = clamp(mix(float(0.78), float(0.94), rNorm), 0.76, 0.96);
    const rainGate = smoothstep(0.28, 0.88, uWetness);
    return clamp(mix(dryRough, float(0.50), rainGate.mul(0.78)), 0.44, 0.96);
  })();

  mat.userData = {
    ...(srcMat?.userData || {}),
    _baseRoughness: cfg.roughness ?? 0.84,
    _charPbrSourceNormalMap: sourceNormalMap,
    _wardrobeSourceMap: sourceColorMap,
    _wardrobeSourceMatName: sourceMatName,
    _charPbrPolished: true,
    _wardrobeId: wardrobeId,
  };
  return mat;
}

function buildHelmetMaterial(srcMat, cfg, bounds, uWetness, wardrobeId) {
  const { sourceColorMap, sourceNormalMap, sourceMatName } = extractSourceMaps(srcMat);
  const yMin = bounds.minY;
  const invYSpan = 1.0 / Math.max(0.05, bounds.maxY - bounds.minY);
  const zMin = bounds.minZ;

  const mat = new THREE.MeshPhysicalNodeMaterial({
    name: `Wardrobe_${wardrobeId}_Helmet`,
    color: 0xffffff,
    side: srcMat?.side ?? THREE.FrontSide,
    roughness: cfg.roughness ?? 0.44,
    metalness: 0.04,
    clearcoat: cfg.clearcoat ?? 0.24,
    clearcoatRoughness: 0.30,
    envMapIntensity: 0.62,
  });

  const mainCol = colorVec3(cfg.color ?? 0x2f363f);
  const rimCol = colorVec3(cfg.rimColor ?? 0x1d2126);
  const accentCol = cfg.accentColor != null ? colorVec3(cfg.accentColor) : null;

  mat.colorNode = Fn(() => {
    const hy = clamp(positionGeometry.y.sub(yMin).mul(invYSpan), 0.0, 1.0);
    const rimMask = float(1.0).sub(smoothstep(0.10, 0.20, hy));
    let col = mix(mainCol, rimCol, rimMask.mul(0.88));
    if (accentCol) {
      const rearTab = float(1.0)
        .sub(smoothstep(zMin + 0.02, zMin + 0.055, positionGeometry.z))
        .mul(float(1.0).sub(smoothstep(0.022, 0.036, abs(positionGeometry.x))))
        .mul(smoothstep(0.22, 0.30, hy))
        .mul(float(1.0).sub(smoothstep(0.46, 0.56, hy)));
      col = mix(col, accentCol, rearTab.mul(0.90));
    }
    return clamp(col, vec3(0.0), vec3(0.92));
  })();

  mat.roughnessNode = Fn(() => {
    const baseR = float(cfg.roughness ?? 0.44);
    const rainGate = smoothstep(0.28, 0.88, uWetness);
    return clamp(mix(baseR, float(0.22), rainGate.mul(0.75)), 0.18, 0.65);
  })();

  mat.clearcoatNode = Fn(() => {
    const baseCc = float(cfg.clearcoat ?? 0.24);
    const rainGate = smoothstep(0.28, 0.88, uWetness);
    return clamp(mix(baseCc, float(0.72), rainGate), 0.15, 0.80);
  })();

  mat.userData = {
    ...(srcMat?.userData || {}),
    _baseRoughness: cfg.roughness ?? 0.44,
    _charPbrSourceNormalMap: sourceNormalMap,
    _wardrobeSourceMap: sourceColorMap,
    _wardrobeSourceMatName: sourceMatName,
    _charPbrPolished: true,
    _wardrobeId: wardrobeId,
  };
  return mat;
}

function buildBackpackMaterial(srcMat, cfg, bounds, uWetness, wardrobeId, maxAniso) {
  const { sourceColorMap, sourceNormalMap, sourceMatName } = extractSourceMaps(srcMat);
  const cal = DETAIL_TEXTURE_CALIBRATION.fabric_woven;
  const texSet = getPbrTextureSet('fabric_woven', 1, 1, maxAniso);

  const yMin = bounds.minY;
  const invYSpan = 1.0 / Math.max(0.05, bounds.maxY - bounds.minY);
  const zMid = (bounds.minZ + bounds.maxZ) * 0.5;
  const invDetMean = 1.0 / cal.meanLuma;
  const invRoughSpan = 1.0 / Math.max(0.06, cal.roughHi - cal.roughLo);

  const mat = new THREE.MeshPhysicalNodeMaterial({
    name: `Wardrobe_${wardrobeId}_Backpack`,
    color: 0xffffff,
    side: srcMat?.side ?? THREE.FrontSide,
    roughness: cfg.roughness ?? 0.84,
    metalness: 0.0,
    sheen: 0.14,
    sheenRoughness: 0.86,
    sheenColor: new THREE.Color(0x788088),
    envMapIntensity: 0.42,
  });

  const detUv = uv().mul(5.5);
  const mainCol = colorVec3(cfg.color ?? 0x2e3640);
  const trimCol = colorVec3(cfg.trimColor ?? 0x1e242b);
  const silverCol = vec3(0.74, 0.78, 0.82);

  mat.colorNode = Fn(() => {
    const py = clamp(positionGeometry.y.sub(yMin).mul(invYSpan), 0.0, 1.0);
    const absX = abs(positionGeometry.x);
    const isOuterBack = float(1.0).sub(smoothstep(zMid - 0.025, zMid + 0.01, positionGeometry.z));

    const rollTop = smoothstep(0.76, 0.84, py);
    const baseReinforce = float(1.0).sub(smoothstep(0.10, 0.17, py));
    const centerStrap = float(1.0)
      .sub(smoothstep(0.012, 0.022, absX))
      .mul(smoothstep(0.52, 0.58, py))
      .mul(isOuterBack);

    let packCol = mix(mainCol, trimCol, rollTop.max(baseReinforce).max(centerStrap).mul(0.84));
    const detRgb = texture(texSet.map, detUv).rgb;
    const detLuma = clamp(dot(detRgb, vec3(0.2126, 0.7152, 0.0722)).mul(invDetMean), 0.60, 1.38);
    let col = packCol.mul(mix(vec3(1.0), vec3(detLuma), 0.42));

    if (cfg.reflectiveStrip) {
      const stripY = smoothstep(0.16, 0.185, py).mul(float(1.0).sub(smoothstep(0.205, 0.23, py)));
      const stripX = float(1.0).sub(smoothstep(0.075, 0.095, absX));
      col = mix(col, silverCol, stripY.mul(stripX).mul(isOuterBack));
    }

    const rainGate = smoothstep(0.28, 0.88, uWetness);
    col = col.mul(mix(float(1.0), float(0.78), rainGate));
    return clamp(col, vec3(0.0), vec3(0.92));
  })();

  mat.normalNode = buildCombinedNormalNode(sourceNormalMap, texSet, detUv, cal.normalGain * 0.92, 1.0);

  mat.roughnessNode = Fn(() => {
    const rRaw = texture(texSet.roughnessMap, detUv).r;
    const rNorm = clamp(rRaw.sub(cal.roughLo).mul(invRoughSpan), 0.0, 1.0);
    const baseR = float(cfg.roughness ?? 0.84);
    const dryRough = clamp(mix(baseR.mul(0.90), baseR.mul(1.08).min(0.98), rNorm), 0.70, 0.98);
    const rainGate = smoothstep(0.28, 0.88, uWetness);
    return clamp(mix(dryRough, float(0.42), rainGate.mul(0.80)), 0.34, 0.98);
  })();

  mat.clearcoatNode = Fn(() => {
    const rainGate = smoothstep(0.28, 0.88, uWetness);
    return clamp(rainGate.mul(0.36), 0.0, 0.42);
  })();

  mat.userData = {
    ...(srcMat?.userData || {}),
    _baseRoughness: cfg.roughness ?? 0.84,
    _charPbrSourceNormalMap: sourceNormalMap,
    _wardrobeSourceMap: sourceColorMap,
    _wardrobeSourceMatName: sourceMatName,
    _charPbrPolished: true,
    _wardrobeId: wardrobeId,
  };
  return mat;
}

// =========================================================================
// PUBLIC API: applyNpcWardrobe & updateNpcWardrobeWeather
// =========================================================================

/**
 * Dress a cloned rigged NPC (`cloneSkinnedGltf` output) using one of the curated
 * 2026 Bremen `WARDROBE_PROFILES` without adding meshes, triangles, or altering
 * human skin/eye/hair materials.
 *
 * Returns a lightweight `wardrobeState` handle (and stores it on `options.agent.wardrobe`
 * if `options.agent` is supplied, plus `clone.userData.wardrobe`) for strictly
 * zero-allocation per-frame weather updates via `updateNpcWardrobeWeather(agent, weatherState)`.
 *
 * @param {THREE.Object3D} clone - Cloned rigged NPC scene root
 * @param {string} wardrobeId - Key from `WARDROBE_PROFILES`
 * @param {object} [options]
 * @param {object} [options.agent] - Optional NPC agent handle on which to store `.wardrobe`
 * @param {object} [options.weatherState] - Optional initial weather state to sync immediately
 * @param {number} [options.maxAniso=8] - Anisotropic filtering cap for garment PBR maps
 * @param {string} [options.fallbackId='maren'] - Fallback profile key if `wardrobeId` is unknown
 */
export function applyNpcWardrobe(clone, wardrobeId, options = {}) {
  const fallbackId = options?.fallbackId || 'maren';
  const profile = WARDROBE_PROFILES[wardrobeId] || WARDROBE_PROFILES[fallbackId] || WARDROBE_PROFILES.maren;
  const maxAniso = options?.maxAniso ?? 8;
  const uWetness = uniform(0.0);

  const wardrobeState = {
    id: profile.id,
    profile,
    uWetness,
    accessories: {
      scarf: null,
      beanie: null,
      cap: null,
      helmet: null,
      backpack: null,
    },
    materials: [],
  };

  if (!clone) {
    if (options?.agent) options.agent.wardrobe = wardrobeState;
    return wardrobeState;
  }

  clone.traverse((obj) => {
    if (!obj.isMesh) return;

    const isArray = Array.isArray(obj.material);
    const srcMats = isArray ? obj.material : [obj.material];
    let touchedMesh = false;
    let meshSlot = null;

    const nextMats = srcMats.map((srcMat) => {
      if (!srcMat) return srcMat;
      const slot = classifyWardrobeSlot(obj, srcMat);
      if (!slot) return srcMat;

      ensureGeometryUv(obj.geometry, 2.4);
      const bounds = getGeometryBounds(obj.geometry);
      meshSlot = slot;
      touchedMesh = true;

      let nextMat = srcMat;
      if (slot === 'jacket' && profile.jacket) {
        nextMat = buildJacketMaterial(srcMat, profile.jacket, bounds, uWetness, profile.id, maxAniso);
      } else if (slot === 'pants' && profile.pants) {
        nextMat = buildPantsMaterial(srcMat, profile.pants, bounds, uWetness, profile.id, maxAniso);
      } else if (slot === 'shoes' && profile.shoes) {
        nextMat = buildShoeMaterial(srcMat, profile.shoes, bounds, uWetness, profile.id, maxAniso);
      } else if (slot === 'scarf') {
        wardrobeState.accessories.scarf = obj;
        if (profile.scarf) {
          nextMat = buildScarfMaterial(srcMat, profile.scarf, bounds, uWetness, profile.id, maxAniso);
        }
      } else if (slot === 'beanie') {
        wardrobeState.accessories.beanie = obj;
        if (profile.beanie) {
          nextMat = buildBeanieMaterial(srcMat, profile.beanie, bounds, uWetness, profile.id, maxAniso);
        }
      } else if (slot === 'cap') {
        wardrobeState.accessories.cap = obj;
        if (profile.cap) {
          nextMat = buildCapMaterial(srcMat, profile.cap, bounds, uWetness, profile.id, maxAniso);
        }
      } else if (slot === 'helmet') {
        wardrobeState.accessories.helmet = obj;
        if (profile.helmet) {
          nextMat = buildHelmetMaterial(srcMat, profile.helmet, bounds, uWetness, profile.id);
        }
      } else if (slot === 'backpack') {
        wardrobeState.accessories.backpack = obj;
        if (profile.backpack) {
          nextMat = buildBackpackMaterial(srcMat, profile.backpack, bounds, uWetness, profile.id, maxAniso);
        }
      }

      if (nextMat !== srcMat) {
        wardrobeState.materials.push(nextMat);
      }
      return nextMat;
    });

    if (touchedMesh) {
      obj.material = isArray ? nextMats : nextMats[0];
    }

    // Apply initial accessory visibility rules immediately so hidden props never flash for 1 frame
    if (meshSlot === 'scarf') {
      obj.visible = profile.accessories.scarf === 'always' || profile.accessories.scarf === 'cold';
    } else if (meshSlot === 'beanie') {
      obj.visible = profile.accessories.beanie === 'always' || profile.accessories.beanie === 'cold';
    } else if (meshSlot === 'cap') {
      obj.visible = profile.accessories.cap === 'always' || profile.accessories.cap === 'daylight';
    } else if (meshSlot === 'helmet') {
      obj.visible = profile.accessories.helmet !== 'hidden';
    } else if (meshSlot === 'backpack') {
      obj.visible = profile.accessories.backpack !== 'hidden';
    }
  });

  clone.userData = { ...(clone.userData || {}), wardrobe: wardrobeState };
  if (options?.agent) {
    options.agent.wardrobe = wardrobeState;
  }
  if (options?.weatherState) {
    updateNpcWardrobeWeather(wardrobeState, options.weatherState);
  }

  return wardrobeState;
}

/**
 * Strictly zero-allocation per-frame weather & seasonal wardrobe updater:
 *  - Toggles cold-weather scarves & beanies by temperature/rain/wind/season
 *    (except Hannes, who always keeps his signature SV Werder Bremen scarf!)
 *  - Toggles daylight caps (golf visor / cycling cap) cleanly by daylight & storm state
 *  - Drives TSL `uWetness` uniform so outerwear darkens & catches rain-beading sheen
 *    strictly during rain (`wetness > 0.28`) while staying matte on dry days.
 *
 * Accepts either an NPC `agent` (reading `agent.wardrobe`) or a `wardrobeState` handle directly.
 */
export function updateNpcWardrobeWeather(agent, weatherState) {
  const ws = agent?.wardrobe || agent?.model?.userData?.wardrobe || (agent && agent.uWetness ? agent : null);
  if (!ws || !weatherState) return;

  const rain = weatherState.rainStrength ?? 0.0;
  const rawWet = weatherState.wetness ?? 0.0;
  const snow = weatherState.snowStrength ?? 0.0;
  const snowCover = weatherState.snowCover ?? 0.0;
  const wind = weatherState.windStrength ?? 0.35;
  const daylight = weatherState.daylight ?? 0.85;
  const storm = weatherState.stormStrength ?? 0.0;

  // 1. Update TSL outerwear wetness uniform (dry freezing snow does not produce rain sheen)
  const drySnowDamp = snow > 0.15 && rain < 0.08 ? 0.22 : 1.0;
  const rawTargetWet = (rawWet > rain * 0.95 ? rawWet : rain * 0.95) * drySnowDamp;
  ws.uWetness.value = rawTargetWet < 0.0 ? 0.0 : rawTargetWet > 1.0 ? 1.0 : rawTargetWet;

  // 2. Evaluate seasonal / temperature / wind / precipitation cold-weather dressing gate
  const tempC = weatherState.weather?.temperature_2m ?? weatherState.temperature_2m ?? 16.0;
  const season = weatherState.effectiveSeason || weatherState.season || 'auto';
  const sb = weatherState.seasonBlend;
  const isAutumnOrWinter =
    season === 'autumn' ||
    season === 'winter' ||
    (sb ? sb.autumn > 0.5 || sb.winter > 0.5 : false);
  const wearColdGear =
    tempC < 16.0 ||
    rain > 0.25 ||
    wind > 0.65 ||
    snow > 0.10 ||
    snowCover > 0.25 ||
    isAutumnOrWinter;

  const acc = ws.accessories;
  const rules = ws.profile.accessories;

  if (acc.scarf) {
    const showScarf = rules.scarf === 'always' ? true : rules.scarf === 'cold' ? wearColdGear : false;
    if (acc.scarf.visible !== showScarf) acc.scarf.visible = showScarf;
  }

  if (acc.beanie) {
    const showBeanie = rules.beanie === 'always' ? true : rules.beanie === 'cold' ? wearColdGear : false;
    if (acc.beanie.visible !== showBeanie) acc.beanie.visible = showBeanie;
  }

  if (acc.cap) {
    const isDaylightClear = daylight > 0.22 && storm < 0.55 && rain < 0.65 && snow < 0.55;
    const showCap = rules.cap === 'always' ? true : rules.cap === 'daylight' ? isDaylightClear : false;
    if (acc.cap.visible !== showCap) acc.cap.visible = showCap;
  }

  if (acc.helmet) {
    const showHelmet = rules.helmet !== 'hidden';
    if (acc.helmet.visible !== showHelmet) acc.helmet.visible = showHelmet;
  }

  if (acc.backpack) {
    const showBackpack = rules.backpack !== 'hidden';
    if (acc.backpack.visible !== showBackpack) acc.backpack.visible = showBackpack;
  }
}

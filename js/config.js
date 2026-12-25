/**
 * Configurazione centralizzata dell'applicazione Anatomia 3D & WebXR (Z-Anatomy).
 * Comprende 6 Apparati + 7 Sistemi, strati di profondità anatomica e parametri 3D/VR.
 */

export const RENDERER_CONFIG = {
  clearColor: 0x060b14,
  fogColor: 0x060b14,
  fogDensity: 0.07,
  maxPixelRatio: 2,
  toneMappingExposure: 1.0
};

export const CAMERA_CONFIG = {
  fov: 48,
  near: 0.1,
  far: 50,
  initialPosition: [0, 1.15, 2.15],
  orbitTarget: [0, 0.90, 0],
  minDistance: 0.35,
  maxDistance: 5.5,
  maxPolarAngle: Math.PI / 2 + 0.08,
  dampingFactor: 0.05
};

export const LAB_SCENE_CONFIG = {
  pedestalOrigin: [0, 0, 0],
  shadowMapSize: 2048,
  particleCount: 180,
  particleRotationSpeed: 0.015
};

export const INTERACTION_CONFIG = {
  tapMaxMovePx: 10,
  desktopRotSpeed: 0.008,
  wheelDollyStep: 0.04,
  touchDollyStep: 0.07,
  dollyMinDistance: 0.25,
  dollyMaxDistance: 6.0,
  vrGrabMinDist: 0.15,
  vrGrabMaxDist: 4.5,
  vrThumbstickDeadzone: 0.15,
  vrThumbstickSpeed: 0.02,
  highlightSelectedHex: 0x38bdf8,
  highlightSelectedIntensity: 0.12,
  highlightHoverHex: 0x00e5ff,
  highlightHoverIntensity: 0.05,
  ghostOpacityExternal: 0.20,
  ghostOpacityPeel: 0.25,
  ghostOpacityIsolation: 0.05
};

export const VR_PANEL_CONFIG = {
  layersPanel: {
    position: [-0.95, 1.25, 0.25],
    rotation: [0, Math.PI / 4.8, 0],
    canvasSize: 1024,
    planeSize: [0.78, 0.78],
    frameSize: [0.80, 0.80]
  },
  medicalPanel: {
    position: [0.95, 1.25, 0.25],
    rotation: [0, -Math.PI / 4.8, 0],
    canvasWidth: 1024,
    canvasHeight: 800,
    planeSize: [0.78, 0.61],
    frameSize: [0.80, 0.63]
  }
};

export const ASSET_PATHS = {
  primaryBasePath: './glb/',
  legacyAliasPath: './gib/',
  organWikiPath: './js/data/organ-wiki.json',
  /**
   * false: carica all'avvio i modelli base configurati (scheletrico, muscolare, visceri)
   *        e carica gli altri 6 .glb on-demand alla selezione da UI o ricerca.
   * true:  forza il precaricamento di tutti i file .glb all'avvio.
   */
  preloadAllSystems: false
};

// Step discreti di opacità: 0=Off, 1=25%, 2=50%, 3=75%, 4=100%
export const OPACITY_STEPS = [0, 0.25, 0.5, 0.75, 1.0];
export const STEP_LABELS = ['Off', '25%', '50%', '75%', '100%'];

export const PEELING_LEVELS = [
  { value: 1.0, label: '1.0 — Pelle (100%)' },
  { value: 1.5, label: '1.5 — Pelle Ghost (25%)' },
  { value: 2.0, label: '2.0 — Muscoli Superficiali' },
  { value: 2.5, label: '2.5 — Superficiali Ghost (25%)' },
  { value: 3.0, label: '3.0 — Muscoli Intermedi' },
  { value: 3.5, label: '3.5 — Intermedi Ghost (25%)' },
  { value: 4.0, label: '4.0 — Muscoli Profondi' },
  { value: 4.5, label: '4.5 — Profondi Ghost (25%)' },
  { value: 5.0, label: '5.0 — Visceri, Vasi & Scheletro' }
];

/**
 * 13 Livelli Anatomici Ufficiali:
 * - 6 Apparati (category: 'apparato')
 * - 7 Sistemi  (category: 'sistema')
 *
 * All'avvio solo `scheletrico` parte visibile al 100%; tutti gli altri partono spenti (`defaultVisible: false`).
 */
export const SYSTEM_CONFIGS = [
  // ==================== 6 APPARATI ====================
  {
    id: 'apparato_cardiovascolare',
    name: 'Apparato Cardiovascolare',
    category: 'apparato',
    fileName: 'sistema_circolatorio.glb',
    preserveColors: true,
    roughness: 0.35,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: false,
    defaultOpacity: 1.0,
    depthLayer: 5,
    isInternal: true,
    castShadow: false,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Cuore, cavità e valvole cardiache, arterie sistemiche, polmonari e rete venosa.'
  },
  {
    id: 'apparato_digerente',
    name: 'Apparato Digerente',
    category: 'apparato',
    fileName: 'visceri.glb',
    virtualGroup: true,
    preserveColors: true,
    pbrColor: 0xc96a5b,
    roughness: 0.45,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: true,
    defaultOpacity: 1.0,
    depthLayer: 5,
    isInternal: true,
    castShadow: true,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Cavo orale, ghiandole salivari, faringe, stomaco, intestino tenue e crasso, fegato, vie biliari e pancreas.'
  },
  {
    id: 'apparato_respiratorio',
    name: 'Apparato Respiratorio',
    category: 'apparato',
    fileName: 'visceri.glb',
    virtualGroup: true,
    preserveColors: true,
    pbrColor: 0xd98880,
    roughness: 0.48,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: true,
    defaultOpacity: 1.0,
    depthLayer: 5,
    isInternal: true,
    castShadow: true,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Cavità nasali, rinofaringe, epiglottide, trachea, albero bronchiale, polmoni e pleure.'
  },
  {
    id: 'apparato_urinario',
    name: 'Apparato Urinario',
    category: 'apparato',
    fileName: 'visceri.glb',
    virtualGroup: true,
    preserveColors: true,
    pbrColor: 0xb85d50,
    roughness: 0.44,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: true,
    defaultOpacity: 1.0,
    depthLayer: 5,
    isInternal: true,
    castShadow: true,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Reni, pelvi renali, ureteri, vescica urinaria e uretra.'
  },
  {
    id: 'apparato_riproduttore',
    name: 'Apparato Riproduttore',
    category: 'apparato',
    fileName: 'visceri.glb',
    virtualGroup: true,
    preserveColors: true,
    pbrColor: 0xc97b70,
    roughness: 0.45,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: true,
    defaultOpacity: 1.0,
    depthLayer: 5,
    isInternal: true,
    excludeFromDefaultPeel: true,
    castShadow: true,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Gonadi, epididimi, dotti deferenti, vescicole seminali, prostata e organi genitali.'
  },
  {
    id: 'apparato_tegumentario',
    name: 'Apparato Tegumentario (Pelle)',
    category: 'apparato',
    fileName: 'pelle_e_corpo_esterno.glb',
    pbrColor: 0xd29b7a,
    hasVertexColors: true,
    roughness: 0.50,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: false,
    defaultOpacity: 0.25,
    depthLayer: 1,
    isInternal: false,
    castShadow: true,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Rivestimento cutaneo esterno e annessi tegumentari del corpo umano.'
  },

  // ==================== 7 SISTEMI ====================
  {
    id: 'scheletrico',
    name: 'Sistema Scheletrico',
    category: 'sistema',
    fileName: 'scheletrico.glb',
    pbrColor: 0xd8ccb4,
    roughness: 0.58,
    metalness: 0.0,
    defaultVisible: true,
    initialLoad: true,
    defaultOpacity: 1.0,
    skeletonOnly: true,
    depthLayer: 5,
    isInternal: false,
    castShadow: true,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Struttura ossea di sostegno del corpo umano, protezione degli organi vitali e riserva minerale.'
  },
  {
    id: 'sistema_articolare',
    name: 'Sistema Articolare',
    category: 'sistema',
    fileName: 'giunture.glb',
    pbrColor: 0xb5c9d6,
    roughness: 0.40,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: false,
    defaultOpacity: 1.0,
    depthLayer: 5,
    isInternal: false,
    castShadow: false,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Articolazioni, cartilagini articolari, capsule sinoviali e legamenti.'
  },
  {
    id: 'inserzioni_muscolari',
    name: 'Inserzioni Muscolari',
    category: 'sistema',
    fileName: 'inserzioni_muscolari.glb',
    pbrColor: 0xd5c4b1,
    roughness: 0.50,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: false,
    defaultOpacity: 1.0,
    depthLayer: 4,
    isInternal: false,
    castShadow: false,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Punti di origine e inserzione tendinea ed aponeurotica sui segmenti ossei.'
  },
  {
    id: 'muscolare',
    name: 'Sistema Muscolare',
    category: 'sistema',
    fileName: 'muscolare.glb',
    preserveColors: true,
    roughness: 0.50,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: true,
    defaultOpacity: 1.0,
    hasMuscleSubLayers: true,
    depthLayer: 2,
    isInternal: false,
    castShadow: true,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Muscolatura striata scheletrica suddivisa in 3 strati anatomici reali: Superficiali, Intermedi e Profondi.'
  },
  {
    id: 'sistema_endocrino',
    name: 'Sistema Endocrino',
    category: 'sistema',
    fileName: 'visceri.glb',
    virtualGroup: true,
    preserveColors: true,
    pbrColor: 0xeab308,
    roughness: 0.42,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: true,
    defaultOpacity: 1.0,
    depthLayer: 5,
    isInternal: true,
    castShadow: true,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Ghiandole a secrezione interna: ipofisi, epifisi, tiroide, paratiroidi e ghiandole surrenali.'
  },
  {
    id: 'sistema_linfatico',
    name: 'Sistema Linfatico',
    category: 'sistema',
    fileName: 'sistema_linfatico.glb',
    pbrColor: 0x22c55e,
    roughness: 0.40,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: false,
    defaultOpacity: 1.0,
    depthLayer: 4,
    isInternal: true,
    castShadow: false,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Vasi linfatici, linfonodi, milza, timo e dotto toracico.'
  },
  {
    id: 'sistema_nervoso',
    name: 'Sistema Nervoso',
    category: 'sistema',
    fileName: 'sistema_nervoso.glb',
    pbrColor: 0xfacc15,
    roughness: 0.40,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: false,
    defaultOpacity: 1.0,
    depthLayer: 5,
    isInternal: true,
    castShadow: false,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Encefalo, midollo spinale, nervi cranici e spinali, organi di senso.'
  }
];

export const CREDITS_CONFIG = {
  zAnatomy: {
    text: 'Z-Anatomy - The libre 3D atlas of anatomy - CC-BY-SA 4.0',
    url: 'https://www.z-anatomy.com/',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/'
  },
  bodyParts3D: {
    text: 'BodyParts3D - The Database Center for Life Science - CC-BY-SA 2.1 Japan',
    url: 'https://lifesciencedb.jp/bp3d/',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.1/jp/deed.en'
  },
  compactFooter: 'Z-Anatomy (CC-BY-SA 4.0) • BodyParts3D / DBCLS (CC-BY-SA 2.1 JP)'
};

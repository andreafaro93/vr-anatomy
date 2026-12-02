/**
 * Configurazione centralizzata dell'applicazione Anatomia 3D & WebXR (Z-Anatomy).
 * Tutte le costanti di scena, camera, interazione, pannelli VR e apparati risiedono qui.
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
  highlightHoverIntensity: 0.05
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
  /**
   * false: carica all'avvio solo i 3 apparati principali (scheletrico, muscolare, visceri)
   *        e gli altri 6 on-demand alla selezione da UI.
   * true:  forza il precaricamento di tutti i 9 apparati all'avvio.
   */
  preloadAllSystems: false
};

// Step discreti di opacità: 0=Off, 1=25%, 2=50%, 3=75%, 4=100%
export const OPACITY_STEPS = [0, 0.25, 0.5, 0.75, 1.0];
export const STEP_LABELS = ['Off', '25%', '50%', '75%', '100%'];

export const SYSTEM_CONFIGS = [
  {
    id: 'scheletrico',
    name: 'Sistema Scheletrico',
    fileName: 'scheletrico.glb',
    pbrColor: 0xd8ccb4,
    roughness: 0.58,
    metalness: 0.0,
    defaultVisible: true,
    initialLoad: true,
    defaultOpacity: 1.0,
    skeletonOnly: true,
    castShadow: true,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Struttura ossea di sostegno del corpo umano, protezione degli organi vitali e riserva di minerali.'
  },
  {
    id: 'giunture',
    name: 'Giunture e Legamenti',
    fileName: 'giunture.glb',
    pbrColor: 0xb5c9d6,
    roughness: 0.40,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: false,
    defaultOpacity: 1.0,
    castShadow: false,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Articolazioni, cartilagini articolari e complessi legamentosi di stabilizzazione scheletrica.'
  },
  {
    id: 'inserzioni_muscolari',
    name: 'Inserzioni Muscolari',
    fileName: 'inserzioni_muscolari.glb',
    pbrColor: 0xd5c4b1,
    roughness: 0.50,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: false,
    defaultOpacity: 1.0,
    castShadow: false,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Punti di ancoraggio scheletrico dei tendini e delle aponeurosi muscolari.'
  },
  {
    id: 'muscolare',
    name: 'Sistema Muscolare',
    fileName: 'muscolare.glb',
    preserveColors: true,
    roughness: 0.50,
    metalness: 0.0,
    defaultVisible: true,
    initialLoad: true,
    defaultOpacity: 1.0,
    castShadow: true,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Massa muscolare striata scheletrica per la locomozione, la postura e la termogenesi.'
  },
  {
    id: 'visceri',
    name: 'Organi e Visceri',
    fileName: 'visceri.glb',
    preserveColors: true,
    pbrColor: 0xc96a5b,
    roughness: 0.45,
    metalness: 0.0,
    defaultVisible: true,
    initialLoad: true,
    defaultOpacity: 1.0,
    castShadow: true,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Organi interni toraco-addominali, apparato digerente, respiratorio e urogenitale.'
  },
  {
    id: 'sistema_circolatorio',
    name: 'Sistema Circolatorio',
    fileName: 'sistema_circolatorio.glb',
    preserveColors: true,
    roughness: 0.35,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: false,
    defaultOpacity: 1.0,
    castShadow: false,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Rete vascolare cardiovascolare sistemica: cuore, arterie ematiche e vene.'
  },
  {
    id: 'sistema_linfatico',
    name: 'Sistema Linfatico',
    fileName: 'sistema_linfatico.glb',
    pbrColor: 0x22c55e,
    roughness: 0.40,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: false,
    defaultOpacity: 1.0,
    castShadow: false,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Vasi linfatici, dotti e linfonodi per il drenaggio interstiziale e le difese immunitarie.'
  },
  {
    id: 'sistema_nervoso',
    name: 'Sistema Nervoso',
    fileName: 'sistema_nervoso.glb',
    pbrColor: 0xfacc15,
    roughness: 0.40,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: false,
    defaultOpacity: 1.0,
    castShadow: false,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Sistema nervoso centrale e periferico: encefalo, midollo spinale e tronchi nervosi.'
  },
  {
    id: 'pelle_corpo_esterno',
    name: 'Pelle e Corpo Esterno',
    fileName: 'pelle_e_corpo_esterno.glb',
    pbrColor: 0xd29b7a,
    hasVertexColors: true,
    roughness: 0.50,
    metalness: 0.0,
    defaultVisible: false,
    initialLoad: false,
    defaultOpacity: 0.25,
    castShadow: true,
    credit: 'Z-Anatomy (CC BY 4.0)',
    description: 'Superficie cutanea somatica esterna dell\'organismo (opacità predefinita al 25%).'
  }
];

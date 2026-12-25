import * as THREE from 'three';

/**
 * Registro metadati anatomici estensibile (metadata-driven):
 * - Separazione tra Apparati e Sistemi (`category: 'apparato' | 'sistema'`)
 * - Partizione deterministica delle 117 mesh di visceri.glb (0 orfane)
 * - Classificatore a 3 strati muscolari reali (1=Superficiali, 2=Intermedi, 3=Profondi)
 * - Sinonimi multilingua per OrganIndex e mapping animazioni future (`animations: []`)
 */

export const VISCERAL_SYSTEM_MATCHERS = [
  {
    systemId: 'sistema_endocrino',
    category: 'sistema',
    pattern: /adenohypophysis|neurohypophysis|pineal gland|thyroid gland|parathyroid|suprarenal/i
  },
  {
    systemId: 'apparato_riproduttore',
    category: 'apparato',
    pattern: /testis|epididymis|ductus deferens|seminal gland|ejaculatory duct|prostate|penis/i
  },
  {
    systemId: 'apparato_urinario',
    category: 'apparato',
    pattern: /kidney|renal pelvis|ureter|urinary bladder|urethra/i
  },
  {
    systemId: 'apparato_respiratorio',
    category: 'apparato',
    pattern: /bronch|lung|trachea|pleura|epiglottis|nasopharynx|nasal cavity/i
  },
  {
    systemId: 'apparato_digerente',
    category: 'apparato',
    pattern: /parotid|sublingual|submandibular|gingiva|palate|tongue|oropharynx|laryngopharynx|stomach|duodenum|jejunum|appendix|colon|taenia|omentum|mesocolon|liver|gallbladder|bile duct|pancreas|pancreatic/i
  }
];

/**
 * Classifica ogni mesh di visceri.glb nell'apparato o sistema reale (fallback su digerente se non nota).
 */
export function classifyVisceralMesh(meshName) {
  const name = meshName || '';
  for (const rule of VISCERAL_SYSTEM_MATCHERS) {
    if (rule.pattern.test(name)) {
      return rule.systemId;
    }
  }
  return 'apparato_digerente';
}

// Regole anatomiche esplicite per i 3 strati del Sistema Muscolare (1=Superficiali, 2=Intermedi, 3=Profondi)
const MUSCLE_LAYER_1_REGEX = /platysma|frontalis|occipitofrontalis|epicranial|orbicularis|zygomaticus|risorius|nasalis|procerus|depressor anguli|depressor labii|levator labii|mentalis|corrugator|sternocleidomastoid|pectoralis major|deltoid|trapezius|latissimus dorsi|external abdominal oblique|rectus abdominis|serratus anterior|gluteus maximus|tensor fasciae latae|iliotibial|biceps brachii|triceps brachii|brachioradialis|palmaris longus|flexor carpi|extensor carpi|extensor digitorum(?!.*profund)|sartorius|rectus femoris|gracilis|biceps femoris|semitendinosus|gastrocnemius|tibialis anterior|fibularis longus|calcaneal tendon|subcutaneous|superficial.*fascia|fascia lata/i;

const MUSCLE_LAYER_3_REGEX = /diaphragm|transversus abdominis|transversus thoracis|internal intercostal|innermost intercostal|subcostalis|transversospinal|multifidus|rotatores|semispinalis|interspinales|intertransversarii|obliquus.*capitis|rectus capitis|longus capitis|longus colli|scalene|levatores.*costarum|quadratus lumborum|psoas|iliacus|iliopsoas|piriformis|obturator|gemellus|quadratus femoris|coccygeus|levator ani|iliococcygeus|pubococcygeus|puborectalis|sphincter|cremaster|pterygoid|genioglossus|hyoglossus|styloglossus|mylohyoid|geniohyoid|stylohyoid|stylopharyngeus|constrictor|arytenoid|crico-arytenoid|thyro-arytenoid|cricothyroid|rectus muscle|oblique muscle|levator palpebrae|tarsus|subclavius|profundus|\bdeep\b|\bminimus\b|interosse|lumbrical|supinator|pronator quadratus|brachialis|coracobrachialis|anconeus|popliteus|tibialis posterior|flexor digitorum longus|flexor hallucis longus|adductor brevis|adductor magnus|pectineus|subscapularis|supraspinatus|infraspinatus|teres minor|articular capsule|intermuscular septum|retinaculum|ligament|tendon sheath/i;

const MUSCLE_LAYER_2_REGEX = /pectoralis minor|internal abdominal oblique|external intercostal|serratus posterior|rhomboid|levator scapulae|splenius|erector spinae|iliocostalis|longissimus|spinalis|teres major|gluteus medius|vastus lateralis|vastus medialis|vastus intermedius|semimembranosus|adductor longus|soleus|plantaris|fibularis brevis|fibularis tertius|flexor digitorum superficialis|flexor digitorum brevis|flexor pollicis|extensor pollicis|abductor pollicis|extensor indicis|extensor digiti|flexor hallucis brevis|abductor hallucis|adductor hallucis|masseter|temporalis|bucinator|digastric|omohyoid|sternohyoid|sternothyroid|thyrohyoid|pronator teres|flexor retinaculum/i;

const _tempBox = new THREE.Box3();
const _tempCenter = new THREE.Vector3();

/**
 * Classifica una mesh di muscolare.glb in uno dei 3 strati anatomici reali:
 *   1 = Superficiali, 2 = Intermedi, 3 = Profondi
 * Usa regole nominali anatomiche + fallback geometrico di profondità dal piano mediano.
 */
export function classifyMuscleLayer(mesh) {
  const name = mesh?.name || '';
  const matName = Array.isArray(mesh?.material)
    ? (mesh.material[0]?.name || '')
    : (mesh?.material?.name || '');

  if (MUSCLE_LAYER_1_REGEX.test(name)) return 1;
  if (MUSCLE_LAYER_3_REGEX.test(name)) return 3;
  if (MUSCLE_LAYER_2_REGEX.test(name)) return 2;

  // Fallback geometrico di profondità basato sul Box3 e materiale Z-Anatomy
  if (mesh && mesh.geometry) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    _tempBox.copy(mesh.geometry.boundingBox);
    _tempBox.getCenter(_tempCenter);

    // Distanza radiale dal centro assiale del tronco o dell'arto
    const radialDist = Math.hypot(_tempCenter.x, _tempCenter.z * 1.15);
    const mLow = matName.toLowerCase();

    if (mLow.includes('superficial') || mLow.includes('fascia')) {
      return radialDist < 0.09 ? 2 : 1;
    }
    if (mLow.includes('bursa') || mLow.includes('articular')) {
      return 3;
    }

    // Sul tronco centrale: strati più vicini alla linea mediana/colonna sono più profondi
    if (Math.abs(_tempCenter.x) < 0.18 && _tempCenter.y > 0.72 && _tempCenter.y < 1.55) {
      if (radialDist < 0.085) return 3;
      if (radialDist > 0.145) return 1;
      return 2;
    }
  }

  return 2; // Intermedi come fallback equilibrato per ventri periferici
}

/**
 * Registro metadati e macro-organi (con categoria, sinonimi per ricerca e animazioni future).
 */
export const ANATOMY_METADATA = {
  cuore: {
    id: 'cuore',
    category: 'apparato',
    systemId: 'apparato_cardiovascolare',
    titleIT: 'Cuore',
    synonyms: ['cuore', 'heart', 'cor', 'miocardio', 'ventricolo', 'atrio', 'valvola', 'aorta'],
    match: /atrium|(?:right|left)\s+ventricle|papillary|leaflet|atrioventricular|pulmonary valve|coronary|heart/i,
    animations: []
  },
  polmoni: {
    id: 'polmoni',
    category: 'apparato',
    systemId: 'apparato_respiratorio',
    titleIT: 'Polmoni',
    synonyms: ['polmoni', 'polmone', 'lung', 'lungs', 'pulmo', 'lobo polmonare', 'pleura'],
    match: /lobe of (left|right) lung|pleura/i,
    animations: []
  },
  trachea: {
    id: 'trachea',
    category: 'apparato',
    systemId: 'apparato_respiratorio',
    titleIT: 'Trachea e Bronchi',
    synonyms: ['trachea', 'bronchi', 'bronco', 'windpipe'],
    match: /trachea|bronchus/i,
    animations: []
  },
  fegato: {
    id: 'fegato',
    category: 'apparato',
    systemId: 'apparato_digerente',
    titleIT: 'Fegato',
    synonyms: ['fegato', 'liver', 'hepar', 'segmento epatico', 'epatico'],
    match: /\bliver\b/i,
    animations: []
  },
  stomaco: {
    id: 'stomaco',
    category: 'apparato',
    systemId: 'apparato_digerente',
    titleIT: 'Stomaco',
    synonyms: ['stomaco', 'stomach', 'gaster', 'gastrico'],
    match: /\bstomach\b/i,
    animations: []
  },
  reni: {
    id: 'reni',
    category: 'apparato',
    systemId: 'apparato_urinario',
    titleIT: 'Reni',
    synonyms: ['reni', 'rene', 'kidney', 'ren', 'renale'],
    match: /kidney|renal pelvis/i,
    animations: []
  },
  tiroide: {
    id: 'tiroide',
    category: 'sistema',
    systemId: 'sistema_endocrino',
    titleIT: 'Ghiandola Tiroide',
    synonyms: ['tiroide', 'thyroid', 'ghiandola tiroidea'],
    match: /thyroid gland/i,
    animations: []
  },
  encefalo: {
    id: 'encefalo',
    category: 'sistema',
    systemId: 'sistema_nervoso',
    titleIT: 'Encefalo e Cervelletto',
    synonyms: ['encefalo', 'cervello', 'brain', 'cerebellum', 'cervelletto', 'corteccia'],
    match: /gyrus|sulcus|cerebell|cortex|thalamus|hippocamp|(?:frontal|parietal|temporal|occipital|limbic)\s+lobe|corpus callosum|pons|medulla oblongata|grey matter|lat_fis/i,
    animations: []
  },
  orecchio: {
    id: 'orecchio',
    category: 'sistema',
    systemId: 'sistema_nervoso',
    titleIT: 'Orecchio Interno e Medio',
    synonyms: ['orecchio', 'coclea', 'cochlea', 'vestibolo', 'timpano', 'tuba uditiva', 'ear'],
    match: /cochlea|vestibule|tympanic membrane|auditory tube/i,
    animations: []
  },
  occhio: {
    id: 'occhio',
    category: 'sistema',
    systemId: 'sistema_nervoso',
    titleIT: 'Occhio e Apparato Lacrimale',
    synonyms: ['occhio', 'eye', 'cornea', 'iride', 'lacrimale', 'lacrimal', 'zonula'],
    match: /eye|iris|cornea|lacrimal|nasolacrimal|zonular|suspensory ligament of eyeball/i,
    animations: []
  },
  meningi: {
    id: 'meningi',
    category: 'sistema',
    systemId: 'sistema_nervoso',
    titleIT: 'Meningi e Plessi Corioidei',
    synonyms: ['meningi', 'dura madre', 'falce cerebrale', 'tentorio', 'plesso corioideo', 'falx', 'tentorium'],
    match: /falx cerebri|tentorium cerebelli|spinal dura|choroid plexus/i,
    animations: []
  },
  scheletro: {
    id: 'scheletrico',
    category: 'sistema',
    systemId: 'scheletrico',
    titleIT: 'Sistema Scheletrico',
    synonyms: ['scheletro', 'ossa', 'bone', 'cranio', 'femore', 'colonna'],
    match: /.*/,
    animations: []
  }
};

/**
 * Normalizza un nome di mesh Z-Anatomy in chiave JSON stabile e leggibile a mano.
 * Rimuove suffissi bilaterali (.l, .r, .el, .er, .ol, .or) e parentesi superflue.
 */
export function normalizeOrganKey(rawName) {
  if (!rawName) return 'struttura_anatomica';
  let key = String(rawName)
    .replace(/\.(l|r|el|er|ol|or|[eo]\d+[lr])$/i, '')
    .replace(/[()']/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_\d+$/, '')
    .toLowerCase();
  return key || 'struttura_anatomica';
}

/**
 * Restituisce i metadati anatomici (incluso category e macro-chiave wiki) per una mesh.
 */
export function getAnatomyMetadataForMesh(meshName, systemId = null) {
  const name = meshName || '';
  for (const entry of Object.values(ANATOMY_METADATA)) {
    const systemMatches = !entry.systemId || !systemId || entry.systemId === systemId;
    if (systemMatches && entry.match && entry.match.test(name)) {
      return entry;
    }
  }
  return { id: null, category: 'sistema', systemId, synonyms: [], animations: [] };
}

export function getDeclaredAnimationsForSystem(systemId) {
  const result = [];
  for (const entry of Object.values(ANATOMY_METADATA)) {
    if (entry.systemId === systemId && Array.isArray(entry.animations)) {
      result.push(...entry.animations);
    }
  }
  return result;
}

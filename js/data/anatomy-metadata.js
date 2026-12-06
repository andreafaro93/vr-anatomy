/**
 * Registro metadati anatomici estensibile (metadata-driven).
 * Ogni voce può dichiarare opzionalmente un array `animations: []` per agganciare
 * animazioni procedurali (es. battito cardiaco, respirazione, vista esplosa) o clip GLTF.
 */

export const ANATOMY_METADATA = {
  cuore: {
    id: 'cuore',
    match: /heart|ventricle|atrium|aorta|myocard/i,
    systemId: 'sistema_circolatorio',
    animations: []
  },
  polmoni: {
    id: 'polmoni',
    match: /lung|bronch|pulmo/i,
    systemId: 'visceri',
    animations: []
  },
  scheletro: {
    id: 'scheletro',
    match: /.*/,
    systemId: 'scheletrico',
    animations: []
  }
};

/**
 * Restituisce i metadati e le eventuali animazioni supportate per una mesh anatomica.
 */
export function getAnatomyMetadataForMesh(meshName, systemId = null) {
  const name = meshName || '';
  for (const entry of Object.values(ANATOMY_METADATA)) {
    const systemMatches = !entry.systemId || !systemId || entry.systemId === systemId;
    if (systemMatches && entry.match && entry.match.test(name)) {
      return entry;
    }
  }
  return { id: null, systemId, animations: [] };
}

/**
 * Restituisce tutte le animazioni dichiarate nei metadati per uno specifico apparato.
 */
export function getDeclaredAnimationsForSystem(systemId) {
  const result = [];
  for (const entry of Object.values(ANATOMY_METADATA)) {
    if (entry.systemId === systemId && Array.isArray(entry.animations)) {
      result.push(...entry.animations);
    }
  }
  return result;
}

import * as THREE from 'three';

/**
 * Controller unificato per future animazioni anatomiche:
 * - Clip native GLTF (via THREE.AnimationMixer)
 * - Animazioni procedurali / tween (es. battito cardiaco, respirazione, vista esplosa)
 *
 * Interfaccia pubblica uniforme:
 *   play(id), pause(id), setSpeed(id, factor), seek(id, progress), reset(id?)
 */
export class AnimationManager {
  constructor(eventBus = null) {
    this.eventBus = eventBus;
    this.tracks = new Map();     // id -> track descriptor
    this.mixers = new Map();     // systemId -> THREE.AnimationMixer
    this._hasActivePlaying = false;

    this.subscribeEvents();
  }

  subscribeEvents() {
    if (!this.eventBus) return;

    this.eventBus.on('systems:gltfLoaded', ({ systemId, model, animations }) => {
      if (animations && animations.length > 0) {
        this.registerGltfClips(systemId, model, animations);
      }
    });

    this.eventBus.on('animation:play', (id) => this.play(id));
    this.eventBus.on('animation:pause', (id) => this.pause(id));
    this.eventBus.on('animation:toggle', (id) => {
      const track = this.tracks.get(id);
      if (!track) return;
      if (track.playing) this.pause(id);
      else this.play(id);
    });
    this.eventBus.on('animation:speed', ({ id, factor }) => this.setSpeed(id, factor));
    this.eventBus.on('animation:seek', ({ id, progress }) => this.seek(id, progress));
    this.eventBus.on('animation:reset', (id) => this.reset(id));
  }

  /**
   * Registra automaticamente le clip native presenti in un file GLTF/GLB.
   */
  registerGltfClips(systemId, rootGroup, clips) {
    if (!rootGroup || !Array.isArray(clips) || clips.length === 0) return [];

    let mixer = this.mixers.get(systemId);
    if (!mixer) {
      mixer = new THREE.AnimationMixer(rootGroup);
      this.mixers.set(systemId, mixer);
    }

    const registeredIds = [];
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const id = `${systemId}:${clip.name || `clip_${i}`}`;
      const action = mixer.clipAction(clip);

      this.tracks.set(id, {
        id,
        type: 'gltf',
        systemId,
        label: clip.name || `Clip ${i + 1}`,
        mixer,
        action,
        clip,
        duration: clip.duration || 1.0,
        playing: false,
        speed: 1.0,
        progress: 0
      });
      registeredIds.push(id);
    }

    this.emitStateChange();
    return registeredIds;
  }

  /**
   * Registra un'animazione procedurale o tween personalizzata.
   */
  registerProcedural(id, {
    label = id,
    systemId = null,
    targetResolver = null,
    onUpdate = null,
    onReset = null,
    duration = 1.0,
    loop = true,
    defaultSpeed = 1.0
  } = {}) {
    if (!id || typeof onUpdate !== 'function') return false;

    this.tracks.set(id, {
      id,
      type: 'procedural',
      systemId,
      label,
      targetResolver,
      cachedTargets: null,
      onUpdate,
      onReset,
      duration: Math.max(0.001, duration),
      loop,
      playing: false,
      speed: defaultSpeed,
      elapsed: 0,
      progress: 0
    });

    this.emitStateChange();
    return true;
  }

  play(id) {
    const track = this.tracks.get(id);
    if (!track) return false;

    if (track.type === 'gltf') {
      track.action.paused = false;
      track.action.setEffectiveTimeScale(track.speed);
      track.action.play();
    }

    track.playing = true;
    this.syncShadowState();
    this.emitStateChange(id);
    return true;
  }

  pause(id) {
    const track = this.tracks.get(id);
    if (!track) return false;

    if (track.type === 'gltf') {
      track.action.paused = true;
    }

    track.playing = false;
    this.syncShadowState();
    this.emitStateChange(id);
    return true;
  }

  setSpeed(id, factor) {
    const track = this.tracks.get(id);
    if (!track) return false;

    const safeFactor = Number.isFinite(factor) ? Math.max(0.05, factor) : 1.0;
    track.speed = safeFactor;

    if (track.type === 'gltf') {
      track.action.setEffectiveTimeScale(safeFactor);
    }

    this.emitStateChange(id);
    return true;
  }

  seek(id, progress) {
    const track = this.tracks.get(id);
    if (!track) return false;

    const p = THREE.MathUtils.clamp(progress, 0, 1);
    track.progress = p;

    if (track.type === 'gltf') {
      const targetTime = p * track.duration;
      track.action.time = targetTime;
      if (!track.playing) {
        track.action.paused = false;
        track.action.play();
        track.mixer.update(0);
        track.action.paused = true;
      } else {
        track.mixer.update(0);
      }
    } else {
      track.elapsed = p * track.duration;
      const targets = this.resolveTargets(track);
      track.onUpdate(0, track.elapsed, p, targets);
    }

    this.emitStateChange(id);
    return true;
  }

  reset(id = null) {
    if (id !== null) {
      const track = this.tracks.get(id);
      if (!track) return false;
      this._resetTrack(track);
    } else {
      for (const track of this.tracks.values()) {
        this._resetTrack(track);
      }
    }

    this.syncShadowState();
    this.emitStateChange(id);
    return true;
  }

  _resetTrack(track) {
    track.playing = false;
    track.progress = 0;

    if (track.type === 'gltf') {
      track.action.stop();
      track.action.time = 0;
    } else {
      track.elapsed = 0;
      const targets = this.resolveTargets(track);
      if (typeof track.onReset === 'function') {
        track.onReset(targets);
      }
    }
  }

  resolveTargets(track) {
    if (!track.targetResolver) return null;
    if (!track.cachedTargets) {
      track.cachedTargets = track.targetResolver();
    }
    return track.cachedTargets;
  }

  getState(id = null) {
    if (id !== null) {
      const t = this.tracks.get(id);
      if (!t) return null;
      return {
        id: t.id,
        type: t.type,
        systemId: t.systemId,
        label: t.label,
        playing: t.playing,
        speed: t.speed,
        progress: t.progress,
        duration: t.duration
      };
    }

    const all = {};
    for (const [k, t] of this.tracks.entries()) {
      all[k] = {
        id: t.id,
        type: t.type,
        systemId: t.systemId,
        label: t.label,
        playing: t.playing,
        speed: t.speed,
        progress: t.progress,
        duration: t.duration
      };
    }
    return all;
  }

  syncShadowState() {
    let anyPlaying = false;
    for (const track of this.tracks.values()) {
      if (track.playing) {
        anyPlaying = true;
        break;
      }
    }
    if (anyPlaying !== this._hasActivePlaying) {
      this._hasActivePlaying = anyPlaying;
      if (this.eventBus) {
        this.eventBus.emit('shadow:continuous', { reason: 'animation', active: anyPlaying });
      }
    }
  }

  emitStateChange(id = null) {
    if (this.eventBus) {
      this.eventBus.emit('animation:stateChanged', {
        id,
        tracks: this.getState()
      });
    }
  }

  /**
   * Tick per-frame registrato in UpdateManager.
   */
  update(delta, elapsedTime) {
    if (this.tracks.size === 0) return;

    // Aggiorna AnimationMixer GLTF attivi
    for (const mixer of this.mixers.values()) {
      mixer.update(delta);
    }

    // Aggiorna tracce procedurali attive
    for (const track of this.tracks.values()) {
      if (!track.playing) continue;

      if (track.type === 'gltf') {
        track.progress = track.duration > 0 ? (track.action.time % track.duration) / track.duration : 0;
        continue;
      }

      const scaledDelta = delta * track.speed;
      track.elapsed += scaledDelta;

      if (track.loop) {
        track.elapsed = track.elapsed % track.duration;
        track.progress = track.elapsed / track.duration;
      } else if (track.elapsed >= track.duration) {
        track.elapsed = track.duration;
        track.progress = 1;
        track.playing = false;
        this.syncShadowState();
        this.emitStateChange(track.id);
      } else {
        track.progress = track.elapsed / track.duration;
      }

      const targets = this.resolveTargets(track);
      track.onUpdate(scaledDelta, track.elapsed, track.progress, targets);
    }
  }

  dispose() {
    this.reset();
    this.mixers.clear();
    this.tracks.clear();
  }
}

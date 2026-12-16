import { create } from 'zustand';
import { db } from '@/lib/db/db';
import { haversineDistanceMeters } from '@/lib/geo/haversine';
import { useMapStore } from '@/stores/mapStore';
import type { Trip, TrackPoint } from '@/types/trip';
import { ACTIVITY_LABELS, DEFAULT_ACTIVITY, type ActivityType } from '@/types/activity';
import { isNativePlatform } from '@/lib/platform';
import type { RawFix } from '@/lib/geo/rawFix';
import { startNativeBackgroundWatch, stopNativeBackgroundWatch } from '@/lib/geo/nativeBackgroundWatch';
import { updateLiveStatsNotification, clearLiveStatsNotification } from '@/lib/geo/liveStatsNotification';
import { formatDistanceKm, formatDuration, formatSpeedKmh } from '@/lib/format';
import { recoverTripStats } from '@/lib/db/trips.repo';

export type TrackingStatus = 'idle' | 'recording' | 'paused';

/** Un point GPS plus imprécis que ce seuil (mètres) n'est pas ajouté à la trace. */
const MAX_ACCEPTABLE_ACCURACY_M = 100;
/** Vitesse jugée impossible pour canot/kayak/paddle : le point est rejeté (saut GPS). */
const MAX_PLAUSIBLE_SPEED_MS = 12.5; // ~45 km/h
/** Délai entre deux sauvegardes automatiques (points + statistiques), pour limiter la perte si l'app est fermée. */
const SAVE_INTERVAL_MS = 10_000;
/**
 * Variation d'altitude (m) en dessous de laquelle on considère que c'est du
 * bruit GPS plutôt qu'un vrai changement d'élévation. Le GPS d'un téléphone
 * est nettement moins précis en altitude qu'en position horizontale ; sans
 * ce filtre, le dénivelé cumulé gonfle artificiellement même à plat.
 */
const ELEVATION_NOISE_THRESHOLD_M = 2;

interface TrackingState {
  status: TrackingStatus;
  activeTripId: string | null;
  tripName: string;
  activityType: ActivityType;
  points: TrackPoint[];
  lastPoint: TrackPoint | null;
  distanceMeters: number;
  currentSpeedMs: number | null;
  avgSpeedMs: number;
  elapsedMs: number;
  currentAccuracyM: number | null;
  /** Dernière altitude GPS reçue (m), sans lissage — pour affichage seulement. */
  currentElevationM: number | null;
  /** Cumul des montées significatives (m) depuis le début de l'enregistrement. */
  elevationGainM: number;
  /** Cumul des descentes significatives (m, valeur positive) depuis le début. */
  elevationLossM: number;
  gpsError: string | null;
  /**
   * true si l'écran est activement maintenu allumé (Wake Lock) pendant
   * l'enregistrement — sur mobile, l'écran qui se verrouille suspend le
   * suivi GPS, ce n'est pas une limite de BoLac mais du navigateur.
   */
  wakeLockActive: boolean;
  /** Horloge murale (epoch ms) du début de l'enregistrement — sert au calcul du temps écoulé réel. */
  recordingStartedAt: number | null;
  /** Cumul du temps passé en pause, à soustraire du temps écoulé. */
  pausedAccumMs: number;
  /** epoch ms du début de la pause en cours, s'il y en a une. */
  pausedAt: number | null;

  startRecording: (name: string, activityType: ActivityType) => Promise<void>;
  pauseRecording: () => void;
  resumeRecording: () => void;
  stopRecording: (finalName?: string) => Promise<void>;
  /** Recharge un trajet interrompu (app fermée avant « Arrêter ») comme session en pause. */
  restoreTrip: (tripId: string) => Promise<void>;
}

const initialState = {
  status: 'idle' as TrackingStatus,
  activeTripId: null,
  tripName: '',
  activityType: DEFAULT_ACTIVITY,
  points: [] as TrackPoint[],
  lastPoint: null as TrackPoint | null,
  distanceMeters: 0,
  currentSpeedMs: null as number | null,
  avgSpeedMs: 0,
  elapsedMs: 0,
  currentAccuracyM: null as number | null,
  currentElevationM: null as number | null,
  elevationGainM: 0,
  elevationLossM: 0,
  gpsError: null as string | null,
  wakeLockActive: false,
  recordingStartedAt: null as number | null,
  pausedAccumMs: 0,
  pausedAt: null as number | null,
};

/**
 * Temps réellement passé en enregistrement (hors pauses) jusqu'à `now`, en
 * ms. Dérivé des horodatages réels plutôt que d'un compteur incrémenté
 * toutes les secondes : évite qu'un calcul de vitesse moyenne tombe à 0
 * juste parce que le tic d'affichage n'est pas encore passé.
 */
function activeElapsedMs(
  state: Pick<TrackingState, 'recordingStartedAt' | 'pausedAccumMs' | 'pausedAt' | 'status'>,
  now: number,
): number {
  if (state.recordingStartedAt === null) return 0;
  const ongoingPauseMs =
    state.status === 'paused' && state.pausedAt !== null ? now - state.pausedAt : 0;
  return Math.max(0, now - state.recordingStartedAt - state.pausedAccumMs - ongoingPauseMs);
}

// Handles impératifs de la session en cours (watchPosition, interval, buffer
// d'écriture) : volontairement hors du state Zustand, ce ne sont pas des
// données affichables mais des ressources à nettoyer nous-mêmes.
let watchId: number | null = null;
/** Id du watcher natif (plugin de géolocalisation en arrière-plan) — équivalent de `watchId` côté Capacitor. */
let nativeWatcherId: string | null = null;
let tickIntervalId: ReturnType<typeof setInterval> | null = null;
let unflushedPoints: TrackPoint[] = [];
let wakeLockSentinel: WakeLockSentinel | null = null;
/**
 * Dernière altitude retenue comme référence pour le calcul du dénivelé
 * (distincte de `currentElevationM`, qui suit chaque lecture brute pour
 * l'affichage). Ne bouge que quand une variation dépasse le seuil de bruit
 * — persiste à travers une pause/reprise, remise à zéro seulement au
 * démarrage d'un nouvel enregistrement.
 */
let elevationBaselineM: number | null = null;
let lastSaveAt = 0;
/** Bloque les sauvegardes automatiques pendant l'arrêt, pour qu'elles n'écrasent pas le statut « completed ». */
let isStopping = false;

/** Évite d'afficher un trajet historique, un repère de recherche ou une zone hors ligne par-dessus la trace en cours. */
function clearMapSelections(): void {
  useMapStore.getState().setViewedTrip(null);
  useMapStore.getState().setSearchResult(null);
  useMapStore.getState().setViewedZone(null);
}

function stopWatch(): void {
  if (isNativePlatform()) {
    if (nativeWatcherId !== null) {
      void stopNativeBackgroundWatch(nativeWatcherId);
      nativeWatcherId = null;
    }
  } else if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
  if (tickIntervalId !== null) {
    clearInterval(tickIntervalId);
    tickIntervalId = null;
  }
}

function describeGeoError(error: GeolocationPositionError): string {
  switch (error.code) {
    case error.PERMISSION_DENIED:
      return 'Localisation refusée — autorise la géolocalisation pour enregistrer un trajet.';
    case error.POSITION_UNAVAILABLE:
      return 'Position indisponible — vérifie le signal GPS.';
    case error.TIMEOUT:
      return 'Signal GPS trop lent à répondre, nouvelle tentative en cours.';
    default:
      return 'Erreur de géolocalisation.';
  }
}

/**
 * Texte de la notification "stats en direct" (voir liveStatsNotification.ts)
 * — se répercute automatiquement sur une montre connectée (Wear OS), sans
 * code spécifique à la montre.
 */
function buildLiveStatsText(
  state: Pick<TrackingState, 'activityType' | 'distanceMeters' | 'currentSpeedMs' | 'elapsedMs' | 'status'>,
): { title: string; body: string } {
  const title = `BoLac — ${ACTIVITY_LABELS[state.activityType]}`;
  const body =
    state.status === 'paused'
      ? `En pause · ${formatDistanceKm(state.distanceMeters)} parcourus`
      : `${formatDistanceKm(state.distanceMeters)} · ${formatSpeedKmh(state.currentSpeedMs)} · ${formatDuration(state.elapsedMs)}`;
  return { title, body };
}

/** Adapte une position de l'API web `navigator.geolocation` vers la forme neutre `RawFix`. */
function fromGeolocationPosition(position: GeolocationPosition): RawFix {
  const { latitude, longitude, altitude, accuracy, speed } = position.coords;
  return {
    lat: latitude,
    lon: longitude,
    elevation: altitude,
    accuracyM: accuracy,
    speedMs: typeof speed === 'number' ? speed : null,
    timestamp: position.timestamp,
  };
}

export const useTrackingStore = create<TrackingState>((set, get) => {
  /**
   * Écrit en base les points en attente et les statistiques courantes, dans
   * une même transaction : la fiche du trajet reste cohérente avec sa trace
   * même si l'app est fermée avant « Arrêter ».
   */
  async function saveProgress(): Promise<void> {
    const state = get();
    const { status, activeTripId, distanceMeters } = state;
    if (status === 'idle' || !activeTripId) return;

    const now = Date.now();
    const durationMs = activeElapsedMs(state, now);
    const toFlush = unflushedPoints;
    unflushedPoints = [];
    lastSaveAt = now;

    try {
      await db.transaction('rw', db.trips, db.trackPoints, async () => {
        if (toFlush.length > 0) await db.trackPoints.bulkAdd(toFlush);
        await db.trips.update(activeTripId, {
          status,
          distanceMeters,
          durationMs,
          avgSpeedKmh: durationMs > 0 ? (distanceMeters / (durationMs / 1000)) * 3.6 : 0,
          elevationGainM: state.elevationGainM,
          elevationLossM: state.elevationLossM,
        });
      });
    } catch (err) {
      unflushedPoints = [...toFlush, ...unflushedPoints]; // réessayés à la prochaine sauvegarde
      throw err;
    }
  }

  function autoSave(): void {
    if (isStopping) return;
    saveProgress().catch((err: unknown) => console.error('Sauvegarde du trajet impossible', err));
  }

  function autoSaveIfDue(): void {
    if (Date.now() - lastSaveAt >= SAVE_INTERVAL_MS) autoSave();
  }

  function handleFix(fix: RawFix): void {
    const state = get();
    if (state.status !== 'recording' || !state.activeTripId) return;

    const { lat, lon, elevation, accuracyM, speedMs, timestamp } = fix;
    set({ currentAccuracyM: accuracyM, gpsError: null });

    // Signal trop imprécis : on garde l'indicateur de précision à jour mais
    // on n'ajoute pas ce point à la trace pour ne pas fausser la distance.
    if (accuracyM > MAX_ACCEPTABLE_ACCURACY_M) return;

    const last = state.lastPoint;
    let incrementalDistance = 0;
    let deltaSeconds = 0;
    if (last) {
      incrementalDistance = haversineDistanceMeters(last, { lat, lon });
      deltaSeconds = (timestamp - last.timestamp) / 1000;
      if (deltaSeconds > 0 && incrementalDistance / deltaSeconds > MAX_PLAUSIBLE_SPEED_MS) {
        return; // saut GPS improbable, on ignore ce point
      }
    }

    const point: TrackPoint = {
      id: crypto.randomUUID(),
      tripId: state.activeTripId,
      lat,
      lon,
      elevation,
      accuracyM,
      speedMs,
      timestamp,
    };

    const distanceMeters = state.distanceMeters + incrementalDistance;
    const currentSpeedMs =
      point.speedMs ??
      (deltaSeconds > 0 ? incrementalDistance / deltaSeconds : state.currentSpeedMs);
    const elapsedNowMs = activeElapsedMs(state, Date.now());
    const avgSpeedMs = elapsedNowMs > 0 ? distanceMeters / (elapsedNowMs / 1000) : 0;

    // Dénivelé : on compare chaque nouvelle altitude à la dernière référence
    // "significative", pas au point précédent — sinon des micro-oscillations
    // de bruit GPS s'additionnent indéfiniment même à plat. Le seuil ignore
    // les variations sous ELEVATION_NOISE_THRESHOLD_M, et la référence
    // n'avance que quand un vrai changement est détecté.
    let { elevationGainM, elevationLossM } = state;
    if (elevation !== null) {
      if (elevationBaselineM === null) {
        elevationBaselineM = elevation;
      } else {
        const deltaElevation = elevation - elevationBaselineM;
        if (Math.abs(deltaElevation) >= ELEVATION_NOISE_THRESHOLD_M) {
          if (deltaElevation > 0) elevationGainM += deltaElevation;
          else elevationLossM += -deltaElevation;
          elevationBaselineM = elevation;
        }
      }
    }

    set({
      points: [...state.points, point],
      lastPoint: point,
      distanceMeters,
      currentSpeedMs,
      avgSpeedMs,
      elapsedMs: elapsedNowMs,
      currentElevationM: elevation,
      elevationGainM,
      elevationLossM,
    });

    unflushedPoints.push(point);
    // Déclenché aussi par les positions GPS : écran éteint, le minuteur peut être ralenti.
    autoSaveIfDue();
  }

  function handlePositionError(error: GeolocationPositionError): void {
    set({ gpsError: describeGeoError(error) });
  }

  function startWatch(): void {
    if (isNativePlatform()) {
      if (nativeWatcherId === null) {
        startNativeBackgroundWatch(handleFix, (message) => set({ gpsError: message }))
          .then((id) => {
            nativeWatcherId = id;
          })
          .catch((err: unknown) => {
            set({ gpsError: `Suivi GPS natif indisponible : ${String(err)}` });
          });
      }
    } else if (watchId === null) {
      watchId = navigator.geolocation.watchPosition(
        (position) => handleFix(fromGeolocationPosition(position)),
        handlePositionError,
        { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
      );
    }
    if (tickIntervalId === null) {
      let tickCount = 0;
      tickIntervalId = setInterval(() => {
        tickCount += 1;
        set((s) => ({ elapsedMs: activeElapsedMs(s, Date.now()) }));
        autoSaveIfDue();
        // Une mise à jour toutes les 5 s suffit largement pour un affichage
        // au poignet, et évite de solliciter le système de notifications
        // à chaque tic d'une seconde.
        if (isNativePlatform() && tickCount % 5 === 0) {
          const s = get();
          if (s.status === 'recording') {
            const { title, body } = buildLiveStatsText(s);
            void updateLiveStatsNotification(title, body);
          }
        }
      }, 1000);
    }
    // Sur natif, le service de premier plan garde l'app active écran
    // éteint — le Wake Lock web (qui force l'écran à rester allumé) n'y
    // apporte rien et coûterait de la batterie pour rien.
    if (!isNativePlatform()) void requestWakeLock();

    // Affiche tout de suite une première version (avant même la première
    // position GPS), pour que la montre montre quelque chose sans attendre.
    if (isNativePlatform()) {
      const { title, body } = buildLiveStatsText(get());
      void updateLiveStatsNotification(title, body);
    }
  }

  /**
   * Empêche l'écran de s'éteindre/se verrouiller automatiquement tant que
   * l'enregistrement est actif : sur mobile, un écran verrouillé suspend
   * l'exécution JS (donc watchPosition) — limite du navigateur, pas de
   * BoLac. Sans effet si l'API n'est pas supportée (échoue silencieusement).
   */
  async function requestWakeLock(): Promise<void> {
    if (!('wakeLock' in navigator)) return;
    try {
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      set({ wakeLockActive: true });
      wakeLockSentinel.addEventListener('release', () => {
        wakeLockSentinel = null;
        set({ wakeLockActive: false });
      });
    } catch {
      // Refusé par le navigateur/OS (ex: mode économie de batterie) : on
      // continue sans, le suivi GPS reste actif tant que l'écran ne
      // s'éteint pas de lui-même.
      wakeLockSentinel = null;
      set({ wakeLockActive: false });
    }
  }

  async function releaseWakeLock(): Promise<void> {
    if (wakeLockSentinel) {
      await wakeLockSentinel.release().catch(() => undefined);
      wakeLockSentinel = null;
    }
    set({ wakeLockActive: false });
  }

  // Le navigateur relâche automatiquement le wake lock quand l'onglet perd
  // la visibilité (changement d'app, écran éteint manuellement) ; on le
  // redemande dès qu'on redevient visible, tant que l'enregistrement est
  // toujours en cours. Sans objet sur natif (pas de wake lock demandé).
  document.addEventListener('visibilitychange', () => {
    // Passage en arrière-plan : souvent le dernier moment avant que l'app soit fermée.
    if (document.visibilityState === 'hidden') autoSave();
    if (!isNativePlatform() && document.visibilityState === 'visible' && get().status === 'recording') {
      void requestWakeLock();
    }
  });

  return {
    ...initialState,

    startRecording: async (name, activityType) => {
      const tripId = crypto.randomUUID();
      const now = Date.now();
      const trip: Trip = {
        id: tripId,
        name,
        createdAt: now,
        startedAt: now,
        endedAt: null,
        distanceMeters: 0,
        durationMs: 0,
        avgSpeedKmh: 0,
        status: 'recording',
        activityType,
        elevationGainM: 0,
        elevationLossM: 0,
      };
      await db.trips.add(trip);

      clearMapSelections();

      elevationBaselineM = null;
      unflushedPoints = [];
      lastSaveAt = 0;
      set({
        ...initialState,
        status: 'recording',
        activeTripId: tripId,
        tripName: name,
        activityType,
        recordingStartedAt: now,
      });
      startWatch();
    },

    pauseRecording: () => {
      const now = Date.now();
      stopWatch();
      void releaseWakeLock();
      set((s) => ({ status: 'paused', pausedAt: now, elapsedMs: activeElapsedMs(s, now) }));
      autoSave();
      if (isNativePlatform()) {
        const { title, body } = buildLiveStatsText(get());
        void updateLiveStatsNotification(title, body);
      }
    },

    resumeRecording: () => {
      set((s) => {
        const now = Date.now();
        const pausedAccumMs = s.pausedAccumMs + (s.pausedAt !== null ? now - s.pausedAt : 0);
        return { status: 'recording', pausedAt: null, pausedAccumMs };
      });
      autoSave();
      startWatch();
    },

    stopRecording: async (finalName) => {
      stopWatch();
      void releaseWakeLock();
      if (isNativePlatform()) void clearLiveStatsNotification();

      isStopping = true;
      try {
        await saveProgress();
        const { activeTripId, tripName } = get();
        if (activeTripId) {
          await db.trips.update(activeTripId, {
            name: finalName ?? tripName,
            endedAt: Date.now(),
            status: 'completed',
          });
        }
        set({ ...initialState });
      } finally {
        isStopping = false;
      }
    },

    restoreTrip: async (tripId) => {
      if (get().status !== 'idle') return;
      await recoverTripStats(tripId);
      const trip = await db.trips.get(tripId);
      const points = await db.trackPoints.where('tripId').equals(tripId).sortBy('timestamp');
      // Revérifié après les lectures : un enregistrement a pu démarrer entre-temps.
      if (!trip || trip.status === 'completed' || get().status !== 'idle') return;

      clearMapSelections();
      // Pas de référence d'altitude ni de dernier point : l'écart entre
      // l'interruption et la reprise n'est compté ni en distance ni en dénivelé.
      elevationBaselineM = null;
      unflushedPoints = [];

      const now = Date.now();
      set({
        ...initialState,
        status: 'paused',
        activeTripId: tripId,
        tripName: trip.name,
        activityType: trip.activityType,
        points,
        distanceMeters: trip.distanceMeters,
        avgSpeedMs: trip.avgSpeedKmh / 3.6,
        elapsedMs: trip.durationMs,
        elevationGainM: trip.elevationGainM,
        elevationLossM: trip.elevationLossM,
        // Horloge reconstituée pour que le temps écoulé reparte de la durée sauvegardée.
        recordingStartedAt: now - trip.durationMs,
        pausedAt: now,
      });
      autoSave();
    },
  };
});

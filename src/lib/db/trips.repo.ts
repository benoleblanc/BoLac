import { db } from '@/lib/db/db';
import { computeTripSummary } from '@/lib/geo/tripSummary';

/**
 * Recalcule à partir de la trace GPS la fiche d'un trajet interrompu restée
 * à zéro. Une fiche déjà remplie par la sauvegarde automatique n'est pas
 * touchée : elle exclut les pauses, ce qu'un recalcul ne sait pas faire.
 */
export async function recoverTripStats(tripId: string): Promise<void> {
  await db.transaction('rw', db.trips, db.trackPoints, async () => {
    const trip = await db.trips.get(tripId);
    if (!trip || trip.status === 'completed' || trip.durationMs > 0) return;
    const points = await db.trackPoints.where('tripId').equals(tripId).sortBy('timestamp');
    if (points.length > 0) await db.trips.update(tripId, computeTripSummary(points));
  });
}

/** À appeler au démarrage de l'app, quand aucun enregistrement n'est encore en cours. */
export async function recoverInterruptedTrips(): Promise<void> {
  const ids = await db.trips.where('status').notEqual('completed').primaryKeys();
  for (const id of ids) await recoverTripStats(id);
}

/** Marque un trajet interrompu comme terminé, sans le reprendre. */
export async function completeInterruptedTrip(tripId: string): Promise<void> {
  await recoverTripStats(tripId);
  const trip = await db.trips.get(tripId);
  const points = await db.trackPoints.where('tripId').equals(tripId).sortBy('timestamp');
  await db.trips.update(tripId, {
    status: 'completed',
    endedAt: points.at(-1)?.timestamp ?? trip?.startedAt ?? null,
  });
}

/** Renomme un trajet déjà enregistré. */
export async function renameTrip(tripId: string, name: string): Promise<void> {
  await db.trips.update(tripId, { name });
}

/**
 * Supprime un trajet et les données qu'il possède en propre (sa trace GPS,
 * ses photos). Les waypoints rattachés ne sont pas supprimés — ce sont des
 * points d'intérêt réutilisables indépendamment du trajet — seulement
 * détachés (tripId remis à null).
 */
export async function deleteTrip(tripId: string): Promise<void> {
  await db.transaction('rw', db.trips, db.trackPoints, db.waypoints, db.photos, async () => {
    await db.trackPoints.where('tripId').equals(tripId).delete();
    await db.photos.where('tripId').equals(tripId).delete();
    await db.waypoints.where('tripId').equals(tripId).modify({ tripId: null });
    await db.trips.delete(tripId);
  });
}

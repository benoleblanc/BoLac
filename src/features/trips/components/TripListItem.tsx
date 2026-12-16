import { useState } from 'react';
import type { Trip } from '@/types/trip';
import { ACTIVITY_LABELS } from '@/types/activity';
import { formatDistanceKm, formatDuration, formatElevation, formatKmh } from '@/lib/format';
import { useMapStore } from '@/stores/mapStore';
import { useUiStore } from '@/stores/uiStore';
import { completeInterruptedTrip, deleteTrip, renameTrip } from '@/lib/db/trips.repo';
import { useTrackingStore } from '@/stores/trackingStore';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PhotoGallery } from '@/features/photos/components/PhotoGallery';

const dateFormatter = new Intl.DateTimeFormat('fr-CA', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function MapPinIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-4 w-4">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11Z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-4 w-4">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m2 0-.7 12.1A2 2 0 0 1 15.3 21H8.7a2 2 0 0 1-2-1.9L6 7h12Z" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-4 w-4">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5Z" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-4 w-4">
      <path strokeLinecap="round" strokeLinejoin="round" d="m5 13 4 4L19 7" />
    </svg>
  );
}

export function TripListItem({ trip }: { trip: Trip }) {
  const setViewedTrip = useMapStore((s) => s.setViewedTrip);
  const setActiveScreen = useUiStore((s) => s.setActiveScreen);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [draftName, setDraftName] = useState(trip.name);
  const restoreTrip = useTrackingStore((s) => s.restoreTrip);
  const isTracking = useTrackingStore((s) => s.status !== 'idle');
  const [confirmingComplete, setConfirmingComplete] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);

  const startedLabel = dateFormatter.format(new Date(trip.startedAt ?? trip.createdAt));

  function handleViewOnMap() {
    setViewedTrip(trip.id);
    setActiveScreen('map');
  }

  async function handleConfirmDelete() {
    setIsDeleting(true);
    try {
      await deleteTrip(trip.id);
    } finally {
      setIsDeleting(false);
      setConfirmingDelete(false);
    }
  }

  async function handleResume() {
    setIsUpdating(true);
    try {
      await restoreTrip(trip.id);
      const lastPoint = useTrackingStore.getState().points.at(-1);
      if (lastPoint) useMapStore.getState().setView([lastPoint.lat, lastPoint.lon], 15);
      setActiveScreen('map');
    } finally {
      setIsUpdating(false);
    }
  }

  async function handleConfirmComplete() {
    setIsUpdating(true);
    try {
      await completeInterruptedTrip(trip.id);
    } finally {
      setIsUpdating(false);
      setConfirmingComplete(false);
    }
  }

  function startRenaming() {
    setDraftName(trip.name);
    setIsRenaming(true);
  }

  async function handleConfirmRename() {
    const trimmed = draftName.trim();
    if (trimmed.length > 0 && trimmed !== trip.name) {
      await renameTrip(trip.id, trimmed);
    }
    setIsRenaming(false);
  }

  return (
    <li className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-start justify-between gap-2">
        {isRenaming ? (
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <input
              autoFocus
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleConfirmRename();
                if (e.key === 'Escape') setIsRenaming(false);
              }}
              className="w-full min-w-0 rounded-lg border border-cyan-500 bg-transparent px-2 py-1 text-sm outline-none"
            />
            <button
              type="button"
              onClick={() => void handleConfirmRename()}
              aria-label="Enregistrer le nom"
              className="shrink-0 rounded-full p-1.5 text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
            >
              <CheckIcon />
            </button>
          </div>
        ) : (
          <div className="min-w-0">
            <p className="truncate font-medium">{trip.name}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {startedLabel} · {ACTIVITY_LABELS[trip.activityType]}
            </p>
          </div>
        )}
        {!isRenaming && (
          <div className="flex shrink-0 items-center gap-1">
            {trip.status !== 'completed' && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                Interrompu
              </span>
            )}
            <button
              type="button"
              onClick={handleViewOnMap}
              aria-label="Voir ce trajet sur la carte"
              className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <MapPinIcon />
            </button>
            <button
              type="button"
              onClick={startRenaming}
              aria-label="Renommer ce trajet"
              className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <PencilIcon />
            </button>
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              aria-label="Supprimer ce trajet"
              className="rounded-full p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
            >
              <TrashIcon />
            </button>
          </div>
        )}
      </div>
      <dl className="mt-2 grid grid-cols-3 gap-2 text-center text-sm">
        <div>
          <dt className="text-[10px] uppercase text-slate-500 dark:text-slate-400">Distance</dt>
          <dd className="font-semibold tabular-nums">{formatDistanceKm(trip.distanceMeters)}</dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase text-slate-500 dark:text-slate-400">Durée</dt>
          <dd className="font-semibold tabular-nums">{formatDuration(trip.durationMs)}</dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase text-slate-500 dark:text-slate-400">Moyenne</dt>
          <dd className="font-semibold tabular-nums">{formatKmh(trip.avgSpeedKmh)}</dd>
        </div>
      </dl>
      <dl className="mt-2 grid grid-cols-2 gap-2 text-center text-sm">
        <div>
          <dt className="text-[10px] uppercase text-slate-500 dark:text-slate-400">Dénivelé +</dt>
          <dd className="font-semibold tabular-nums">{formatElevation(trip.elevationGainM)}</dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase text-slate-500 dark:text-slate-400">Dénivelé -</dt>
          <dd className="font-semibold tabular-nums">{formatElevation(trip.elevationLossM)}</dd>
        </div>
      </dl>

      {trip.status !== 'completed' && (
        <div className="mt-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void handleResume()}
              disabled={isTracking || isUpdating}
              className="flex-1 rounded-full bg-cyan-600 px-4 py-2 text-sm font-medium text-white hover:bg-cyan-700 disabled:opacity-50"
            >
              Reprendre
            </button>
            <button
              type="button"
              onClick={() => setConfirmingComplete(true)}
              disabled={isUpdating}
              className="flex-1 rounded-full border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              Terminer
            </button>
          </div>
          {isTracking && (
            <p className="mt-1 text-center text-xs text-slate-500 dark:text-slate-400">
              Termine d’abord l’enregistrement en cours pour reprendre ce trajet.
            </p>
          )}
        </div>
      )}

      <PhotoGallery tripId={trip.id} />

      <ConfirmDialog
        open={confirmingComplete}
        title="Terminer ce trajet ?"
        message={`« ${trip.name} » sera marqué comme complété et ne pourra plus être repris.`}
        confirmLabel="Terminer"
        busy={isUpdating}
        onConfirm={handleConfirmComplete}
        onCancel={() => setConfirmingComplete(false)}
      />

      <ConfirmDialog
        open={confirmingDelete}
        title="Supprimer ce trajet ?"
        message={`« ${trip.name} » et sa trace GPS seront supprimés définitivement.`}
        confirmLabel="Supprimer"
        busy={isDeleting}
        danger
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmingDelete(false)}
      />
    </li>
  );
}

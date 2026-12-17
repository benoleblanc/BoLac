export type BaseLayerId = 'topo' | 'voyager' | 'satellite';

export interface BaseLayerConfig {
  id: BaseLayerId;
  label: string;
  /** Seul un fond "offlineCapable" passe par OfflineTileLayer et peut être téléchargé pour un usage hors ligne. */
  offlineCapable: boolean;
  urlTemplate: string;
  attribution: string;
  maxZoom: number;
  subdomains?: string;
}

/** Ordre d'affichage dans le sélecteur. */
export const BASE_LAYER_ORDER: BaseLayerId[] = ['topo', 'voyager', 'satellite'];

export const BASE_LAYERS: Record<BaseLayerId, BaseLayerConfig> = {
  topo: {
    id: 'topo',
    label: 'Plein air (relief)',
    offlineCapable: true,
    urlTemplate: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution:
      'Fonds de carte : &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA), données &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 17,
    subdomains: 'abc',
  },
  voyager: {
    id: 'voyager',
    label: 'Standard (parcs, routes)',
    offlineCapable: false,
    // L'id 'voyager' est conservé (le choix de l'utilisateur est mémorisé sous
    // ce nom). Ce fond était CARTO Voyager, qui exige désormais une clé d'API
    // (tuiles filigranées « API KEY REQUIRED », constaté en décembre 2026).
    // Le serveur de tuiles OSM officiel bloque les usages tiers (voir
    // operations.osmfoundation.org/policies/tiles) : on utilise donc celui
    // d'OpenStreetMap France, gratuit et sans clé, même rendu et mêmes données.
    urlTemplate: 'https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png',
    attribution:
      '&copy; <a href="https://www.openstreetmap.fr">OpenStreetMap France</a>, données &copy; <a href="https://www.openstreetmap.org/copyright">les contributeurs d’OpenStreetMap</a>',
    maxZoom: 20,
    subdomains: 'abc',
  },
  satellite: {
    id: 'satellite',
    label: 'Satellite',
    offlineCapable: false,
    urlTemplate: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; <a href="https://www.esri.com">Esri</a>',
    maxZoom: 19,
  },
};

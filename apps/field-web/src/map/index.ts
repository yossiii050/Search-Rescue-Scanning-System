/**
 * The field map module: the only place in the app that imports `maplibre-gl` (ADR-0026 rule 9, enforced by
 * the architecture tests). The UI lane (S8-22) adds the map component; it renders view models from
 * `core` and exposes no map-library type.
 */
export {};

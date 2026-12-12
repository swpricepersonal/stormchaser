/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional Cesium ion token (free community tier) for Cesium World Terrain. */
  readonly VITE_CESIUM_ION_TOKEN?: string;
  /** Base URL of the Stormchaser API Worker. */
  readonly VITE_API_BASE?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}

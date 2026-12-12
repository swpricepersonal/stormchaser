import {
  Credit,
  Rectangle,
  WebMapTileServiceImageryProvider,
  WebMercatorTilingScheme,
  type ImageryProvider,
} from 'cesium';

/**
 * NASA GIBS (Global Imagery Browse Services) WMTS layers, EPSG:3857.
 * Catalog: https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml
 * Geostationary layers update every 10 minutes; `default` time = latest available.
 */
const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';
const gibsCredit = new Credit('Imagery: NASA GIBS / NOAA GOES');

interface GibsLayer {
  layer: string;
  tileMatrixSet: string; // GoogleMapsCompatible_LevelN
  ext: 'jpg' | 'png';
}

function gibsProvider({ layer, tileMatrixSet, ext }: GibsLayer, time = 'default'): ImageryProvider {
  const maximumLevel = Number(tileMatrixSet.replace(/\D+/g, ''));
  return new WebMapTileServiceImageryProvider({
    url: `${GIBS}/${layer}/default/${time}/{TileMatrixSet}/{TileMatrix}/{TileRow}/{TileCol}.${ext}`,
    layer,
    style: 'default',
    tileMatrixSetID: tileMatrixSet,
    format: ext === 'jpg' ? 'image/jpeg' : 'image/png',
    tilingScheme: new WebMercatorTilingScheme(),
    maximumLevel,
    credit: gibsCredit,
  });
}

export const baseImagery = () =>
  gibsProvider({
    layer: 'BlueMarble_ShadedRelief_Bathymetry',
    tileMatrixSet: 'GoogleMapsCompatible_Level8',
    ext: 'jpg',
  });

export const nightLights = () =>
  gibsProvider(
    { layer: 'VIIRS_Black_Marble', tileMatrixSet: 'GoogleMapsCompatible_Level8', ext: 'png' },
    '2016-01-01',
  );

export type OverlayId = 'goesEastGeoColor' | 'goesWestGeoColor' | 'goesEastIR' | 'goesWestIR';

/**
 * GOES-East and GOES-West disks overlap over the western US. GOES-West is drawn above
 * GOES-East with everything east of ~106°W cut out, so each area is seen by the satellite with
 * the better viewing angle. (Using ImageryLayer `rectangle` for this produced white tiles at
 * the clip edge in Cesium 1.148; `cutoutRectangle` is a shader discard and renders cleanly.)
 */
const GOES_SPLIT_LON = -106;
const WEST_CUTOUT = Rectangle.fromDegrees(GOES_SPLIT_LON, -90, 20, 90);

export interface OverlayDef {
  label: string;
  layer: GibsLayer;
  alpha: number;
  cutoutRectangle?: Rectangle;
}

export const OVERLAYS: Record<OverlayId, OverlayDef> = {
  goesEastGeoColor: {
    label: 'GOES-East GeoColor',
    layer: {
      layer: 'GOES-East_ABI_GeoColor',
      tileMatrixSet: 'GoogleMapsCompatible_Level7',
      ext: 'png',
    },
    alpha: 0.9,
  },
  goesWestGeoColor: {
    label: 'GOES-West GeoColor',
    layer: {
      layer: 'GOES-West_ABI_GeoColor',
      tileMatrixSet: 'GoogleMapsCompatible_Level7',
      ext: 'png',
    },
    alpha: 0.9,
    cutoutRectangle: WEST_CUTOUT,
  },
  goesEastIR: {
    label: 'GOES-East Clean IR (B13)',
    layer: {
      layer: 'GOES-East_ABI_Band13_Clean_Infrared',
      tileMatrixSet: 'GoogleMapsCompatible_Level6',
      ext: 'png',
    },
    alpha: 0.75,
  },
  goesWestIR: {
    label: 'GOES-West Clean IR (B13)',
    layer: {
      layer: 'GOES-West_ABI_Band13_Clean_Infrared',
      tileMatrixSet: 'GoogleMapsCompatible_Level6',
      ext: 'png',
    },
    alpha: 0.75,
    cutoutRectangle: WEST_CUTOUT,
  },
};

export const DEFAULT_OVERLAYS: Record<OverlayId, boolean> = {
  goesEastGeoColor: true,
  goesWestGeoColor: true,
  goesEastIR: false,
  goesWestIR: false,
};

export const overlayProvider = (id: OverlayId) => gibsProvider(OVERLAYS[id].layer);

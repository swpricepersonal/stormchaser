import {
  Credit,
  GeographicTilingScheme,
  Rectangle,
  WebMapTileServiceImageryProvider,
  type ImageryProvider,
} from 'cesium';

/**
 * Static base imagery from NASA GIBS in EPSG:4326, which (unlike Web Mercator) covers the
 * poles, so the globe has no black caps when tilted. Time-aware overlays live in src/layers.
 *
 * GIBS's EPSG:4326 level-0 tiles are 512 px at 0.5625°/px = 288°, so the tiling scheme's
 * rectangle is 2 × 288° wide and 288° tall, anchored at the top-left (-180°, 90°).
 */
const GIBS_4326 = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';
const credit = new Credit('Base imagery: NASA GIBS');

export const GIBS_4326_TILING = new GeographicTilingScheme({
  rectangle: Rectangle.fromDegrees(-180, 90 - 288, -180 + 2 * 288, 90),
  numberOfLevelZeroTilesX: 2,
  numberOfLevelZeroTilesY: 1,
});

function gibs4326(
  layer: string,
  time: string,
  ext: 'jpeg' | 'png',
  maximumLevel: number,
): ImageryProvider {
  return new WebMapTileServiceImageryProvider({
    url: `${GIBS_4326}/${layer}/default/${time}/{TileMatrixSet}/{TileMatrix}/{TileRow}/{TileCol}.${ext}`,
    layer,
    style: 'default',
    format: ext === 'jpeg' ? 'image/jpeg' : 'image/png',
    tileMatrixSetID: '500m',
    tilingScheme: GIBS_4326_TILING,
    maximumLevel,
    credit,
  });
}

export const baseImagery = () =>
  gibs4326('BlueMarble_ShadedRelief_Bathymetry', '2004-08-01', 'jpeg', 8);
export const nightLights = () => gibs4326('VIIRS_Black_Marble', '2016-01-01', 'png', 8);

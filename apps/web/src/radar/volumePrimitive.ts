/**
 * A Level II reflectivity volume drawn as point sprites (docs/DEVELOPMENT_PLAN.md §5.4, v1).
 *
 * Points are radar-relative east/north/up metres; one ENU model matrix places the volume on the
 * globe, so positions stay small floats. Thresholds and altitude slicing are shader uniforms, so
 * dragging a slider costs nothing. Each sprite is sized to the beam footprint (about 1° wide),
 * which grows with range, and faint echoes are drawn more transparent so the core stands out.
 *
 * Uses Cesium's renderer classes (DrawCommand, VertexArray, ShaderProgram…), which are exported
 * at runtime but missing from the type definitions.
 */
import * as Cesium from 'cesium';
import {
  BlendingState,
  BoundingSphere,
  Cartesian3,
  ComponentDatatype,
  Matrix4,
  PrimitiveType,
  Transforms,
} from 'cesium';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- renderer internals are untyped
const R = Cesium as any;

/** NWS reflectivity colours from 5 dBZ in 5 dB steps. */
const RAMP = [
  '#04e9e7',
  '#019ff4',
  '#0300f4',
  '#02fd02',
  '#01c501',
  '#008e00',
  '#fdf802',
  '#e5bc00',
  '#fd9500',
  '#fd0000',
  '#d40000',
  '#bc0000',
  '#f800fd',
  '#9854c6',
  '#fdfdfd',
];
const glslRamp = RAMP.map((h) => {
  const n = parseInt(h.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => (x / 255).toFixed(3));
  return `vec3(${c.join(', ')})`;
}).join(',\n    ');

const VS = `
in vec3 position;
in float dbz;
uniform float u_minDbz;
uniform vec2 u_alt;
uniform float u_scale;
out float v_dbz;
void main() {
  float d = dbz * 0.5 - 32.0;
  v_dbz = d;
  // Height above ground: undo the earth-curvature drop applied in the worker.
  float h = position.z + dot(position.xy, position.xy) / (2.0 * 6371000.0);
  if (d < u_minDbz || h < u_alt.x || h > u_alt.y) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  vec4 eye = czm_modelView * vec4(position, 1.0);
  gl_Position = czm_projection * eye;
  // Beam footprint: ~1 degree wide (range * 0.0175), at least one 250 m gate.
  float worldM = max(250.0, length(position) * 0.0175) * u_scale;
  float px = worldM * czm_projection[1][1] * czm_viewport.w * 0.5 / max(1.0, -eye.z);
  gl_PointSize = clamp(px, 1.5, 16.0);
}
`;

const FS = `
in float v_dbz;
uniform float u_opacity;
const vec3 RAMP[${RAMP.length}] = vec3[](
    ${glslRamp}
);
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c);
  if (r2 > 0.25) discard;
  int i = clamp(int(floor((v_dbz - 5.0) / 5.0)), 0, ${RAMP.length - 1});
  // Faint echoes are mostly transparent; cores are nearly opaque.
  float a = mix(0.06, 0.85, clamp((v_dbz - 15.0) / 45.0, 0.0, 1.0));
  a *= 1.0 - smoothstep(0.12, 0.25, r2);
  out_FragColor = vec4(RAMP[i], a * u_opacity);
}
`;

export interface VolumeData {
  positions: Float32Array;
  dbz: Uint8Array;
  count: number;
  /** Radar site. */
  lat: number;
  lon: number;
  elevationM: number;
}

export class RadarVolumePrimitive {
  show = true;
  minDbz = 20;
  /** Altitude slice, metres above the radar. */
  minAltM = 0;
  maxAltM = 25_000;
  opacity = 1;
  scale = 1;

  readonly modelMatrix: Matrix4;
  private readonly data: VolumeData;
  private readonly sphere: BoundingSphere;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private command: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private va: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private sp: any = null;
  private destroyed = false;

  constructor(data: VolumeData) {
    this.data = data;
    this.modelMatrix = Transforms.eastNorthUpToFixedFrame(
      Cartesian3.fromDegrees(data.lon, data.lat, data.elevationM),
    );
    const local = data.count
      ? BoundingSphere.fromVertices(data.positions as unknown as number[])
      : new BoundingSphere(Cartesian3.ZERO, 1);
    this.sphere = BoundingSphere.transform(local, this.modelMatrix, new BoundingSphere());
  }

  get count(): number {
    return this.data.count;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  update(frameState: any): void {
    if (!this.show || this.destroyed || !this.data.count) return;
    const context = frameState.context;
    if (!this.va) {
      const pos = R.Buffer.createVertexBuffer({
        context,
        typedArray: this.data.positions,
        usage: R.BufferUsage.STATIC_DRAW,
      });
      const val = R.Buffer.createVertexBuffer({
        context,
        typedArray: this.data.dbz,
        usage: R.BufferUsage.STATIC_DRAW,
      });
      this.va = new R.VertexArray({
        context,
        attributes: [
          {
            index: 0,
            vertexBuffer: pos,
            componentsPerAttribute: 3,
            componentDatatype: ComponentDatatype.FLOAT,
          },
          {
            index: 1,
            vertexBuffer: val,
            componentsPerAttribute: 1,
            componentDatatype: ComponentDatatype.UNSIGNED_BYTE,
            normalize: false,
          },
        ],
      });
      this.sp = R.ShaderProgram.fromCache({
        context,
        vertexShaderSource: VS,
        fragmentShaderSource: FS,
        attributeLocations: { position: 0, dbz: 1 },
      });
      const renderState = R.RenderState.fromCache({
        depthTest: { enabled: true },
        depthMask: false,
        blending: BlendingState.ALPHA_BLEND,
      });
      this.command = new R.DrawCommand({
        vertexArray: this.va,
        shaderProgram: this.sp,
        renderState,
        primitiveType: PrimitiveType.POINTS,
        modelMatrix: this.modelMatrix,
        boundingVolume: this.sphere,
        pass: R.Pass.TRANSLUCENT,
        owner: this,
        uniformMap: {
          u_minDbz: () => this.minDbz,
          u_alt: () => new Cesium.Cartesian2(this.minAltM, this.maxAltM),
          u_opacity: () => this.opacity,
          u_scale: () => this.scale,
        },
      });
    }
    frameState.commandList.push(this.command);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    this.va?.destroy();
    this.sp?.destroy();
    this.destroyed = true;
  }
}

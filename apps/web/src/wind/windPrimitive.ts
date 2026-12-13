/**
 * GPU wind particles (docs/DEVELOPMENT_PLAN.md 4.3).
 *
 * Particle state (lon, lat in degrees, speed, age) lives in a side x side float texture. Each
 * frame a compute pass (Cesium ComputeCommand: a full-screen quad into the other texture) moves
 * every particle along the wind texture and respawns old or off-screen ones inside the current
 * view. A draw pass then fetches each particle's position in the vertex shader and draws a short
 * streak back along the flow, coloured by speed. Nothing goes through the CPU per frame.
 *
 * Wind texture: GFS u/v as RG bytes on a 0.5° global grid (row 0 = 90°N, column 0 = 0°E),
 * decoded as (byte / 127.5 - 1) * scale m/s (ingest sources/wind.py).
 *
 * Uses Cesium's renderer classes, which are exported at runtime but missing from the typings.
 */
import * as Cesium from 'cesium';
import { BlendingState, ComponentDatatype, PixelFormat, PrimitiveType } from 'cesium';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- renderer internals are untyped
const R = Cesium as any;

const WIND_GLSL = `
uniform sampler2D u_wind;
uniform float u_scale;
vec2 windAt(vec2 ll) {
  vec2 uv = vec2(fract(ll.x / 360.0), clamp((90.0 - ll.y) / 180.0, 0.0, 1.0));
  return (texture(u_wind, uv).rg * 2.0 - 1.0) * u_scale;
}
// Degrees moved by wind w (m/s) in dt seconds at latitude lat, at most maxDeg of arc.
vec2 stepDeg(vec2 w, float lat, float dt, float maxDeg) {
  float coslat = max(cos(radians(lat)), 0.05);
  vec2 arc = w * (dt / 6371000.0) * 57.29578; // degrees of great-circle arc
  float len = length(arc);
  if (len > maxDeg) arc *= maxDeg / len;
  return vec2(arc.x / coslat, arc.y);
}
`;

const UPDATE_FS = `
in vec2 v_textureCoordinates;
uniform sampler2D u_state;
uniform float u_dt;
uniform float u_frame;
uniform float u_drop;
uniform vec4 u_rect; // west, south, east (> west, may pass 180), north
uniform vec4 u_cap;  // visible cap when the whole disc shows: centre (unit vector), cos(radius)
uniform float u_useCap;
${WIND_GLSL}
// Integer hash (PCG): sin-based hashes lose precision on large inputs and repeat.
float rand(uint k) {
  uint st = k * 747796405u + 2891336453u;
  uint w = ((st >> ((st >> 28u) + 4u)) ^ st) * 277803737u;
  return float((w >> 22u) ^ w) / 4294967295.0;
}
vec2 toLonLat(vec3 d) {
  return vec2(degrees(atan(d.y, d.x)), degrees(asin(clamp(d.z, -1.0, 1.0))));
}
void main() {
  vec4 s = texture(u_state, v_textureCoordinates);
  vec2 ll = s.xy;
  vec2 w = windAt(ll);
  ll += stepDeg(w, ll.y, u_dt, 2.0);
  uvec2 px = uvec2(gl_FragCoord.xy);
  uint k = (px.y * 4096u + px.x) * 8u + uint(u_frame) * 2654435761u;
  bool outside;
  if (u_useCap > 0.5) {
    float la = radians(ll.y), lo = radians(ll.x);
    vec3 d = vec3(cos(la) * cos(lo), cos(la) * sin(lo), sin(la));
    outside = dot(d, u_cap.xyz) < u_cap.w;
  } else {
    float lonRel = mod(ll.x - u_rect.x, 360.0);
    outside = lonRel > u_rect.z - u_rect.x || ll.y < u_rect.y || ll.y > u_rect.w;
  }
  if (outside || rand(k) < u_drop || s.w < 0.0) {
    vec2 r = vec2(rand(k + 1u), rand(k + 2u));
    if (u_useCap > 0.5) {
      // Uniform by area over the spherical cap.
      vec3 c = u_cap.xyz;
      vec3 t = normalize(abs(c.z) < 0.9 ? cross(c, vec3(0.0, 0.0, 1.0)) : cross(c, vec3(1.0, 0.0, 0.0)));
      vec3 b = cross(c, t);
      float z = mix(1.0, u_cap.w, r.x);
      float phi = 6.2831853 * r.y;
      float q = sqrt(max(0.0, 1.0 - z * z));
      out_FragColor = vec4(toLonLat(c * z + (t * cos(phi) + b * sin(phi)) * q), 0.0, 0.0);
    } else {
      float lon = u_rect.x + r.x * (u_rect.z - u_rect.x);
      float lat = degrees(asin(mix(sin(radians(u_rect.y)), sin(radians(u_rect.w)), r.y)));
      out_FragColor = vec4(lon, lat, 0.0, 0.0);
    }
    return;
  }
  out_FragColor = vec4(ll.x, ll.y, length(w), s.w + 1.0);
}
`;

const DRAW_VS = `
in float a_index;
in float a_end;
uniform sampler2D u_state;
uniform float u_side;
uniform float u_trail;
uniform float u_maxTrailDeg;
uniform float u_fadeFrames;
uniform float u_height;
${WIND_GLSL}
out float v_speed;
out float v_alpha;
vec3 toCartesian(vec2 ll, float h) {
  float lat = radians(ll.y);
  float lon = radians(ll.x);
  float e2 = 0.00669437999014;
  float n = 6378137.0 / sqrt(1.0 - e2 * sin(lat) * sin(lat));
  return vec3((n + h) * cos(lat) * cos(lon), (n + h) * cos(lat) * sin(lon), (n * (1.0 - e2) + h) * sin(lat));
}
void main() {
  ivec2 ij = ivec2(int(mod(a_index, u_side)), int(floor(a_index / u_side)));
  vec4 s = texelFetch(u_state, ij, 0);
  vec2 head = s.xy;
  vec2 w = windAt(head);
  vec2 tail = head - stepDeg(w, head.y, u_trail, u_maxTrailDeg);
  vec3 ph = toCartesian(head, u_height);
  vec3 pt = toCartesian(tail, u_height);
  vec3 p = a_end > 0.5 ? pt : ph;
  v_speed = length(w);
  // Tail transparent, head bright; new particles fade in.
  v_alpha = mix(1.0, 0.1, a_end) * clamp(s.w / u_fadeFrames, 0.0, 1.0);
  // Both ends must face the viewer (depth testing against the globe is off); otherwise both
  // vertices go to the same off-screen point, so no stray line is drawn.
  vec3 eye = czm_viewerPositionWC;
  if (dot(ph, eye - ph) < 0.0 || dot(pt, eye - pt) < 0.0 || s.w <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  gl_Position = czm_viewProjection * vec4(p, 1.0);
}
`;

const DRAW_FS = `
in float v_speed;
in float v_alpha;
uniform float u_opacity;
uniform float u_maxSpeed;
void main() {
  float k = clamp(v_speed / u_maxSpeed, 0.0, 1.0);
  // Calm: soft blue; moderate: cyan-white; strong: yellow-orange; jet core: magenta.
  vec3 c = k < 0.33 ? mix(vec3(0.55, 0.72, 1.0), vec3(0.6, 0.95, 1.0), k / 0.33)
         : k < 0.66 ? mix(vec3(0.6, 0.95, 1.0), vec3(1.0, 0.85, 0.3), (k - 0.33) / 0.33)
                    : mix(vec3(1.0, 0.85, 0.3), vec3(1.0, 0.3, 0.7), (k - 0.66) / 0.34);
  out_FragColor = vec4(c, v_alpha * u_opacity * mix(0.6, 0.85, k));
}
`;

export interface WindField {
  image: ImageBitmap | HTMLImageElement;
  /** m/s that byte 255 stands for (and -scale for 0). */
  scale: number;
  maxSpeed: number;
}

export class WindParticles {
  show = true;
  opacity = 0.9;
  /** Height the particles are drawn at, metres. */
  height = 2000;
  /** Seconds of wind each frame advances (scaled with zoom by the layer). */
  dt = 300;
  /** Streak length in seconds of wind. */
  trail = 1500;
  /** Longest streak, degrees of arc (keeps fast or polar particles from drawing long lines). */
  maxTrailDeg = 3;
  /** View rectangle (degrees) particles respawn in: west, south, east (> west), north. */
  rect = new Cesium.Cartesian4(-180, -80, 180, 80);
  /** Visible spherical cap (centre unit vector, cos radius), used instead of rect when set. */
  cap = new Cesium.Cartesian4(1, 0, 0, 0);
  useCap = false;
  private frame = 0;
  /** Freeze motion (reduced motion). */
  frozen = false;

  private field: WindField | null = null;
  private fieldDirty = false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private windTex: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private state: any[] = [];
  private cur = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private compute: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private draw: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private va: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private sp: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private updateSp: any = null;
  private destroyed = false;
  private last = 0;
  unsupported = false;

  constructor(readonly side: number) {}

  get count() {
    return this.side * this.side;
  }

  setField(f: WindField) {
    this.field = f;
    this.fieldDirty = true;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private init(context: any) {
    if (!context.webgl2 || !context.colorBufferFloat) {
      this.unsupported = true;
      return;
    }
    const n = this.count;
    // Start every particle "dead" (age -1): the first update respawns them inside the view.
    const data = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) data[i * 4 + 3] = -1;
    const sampler = new R.Sampler({
      minificationFilter: R.TextureMinificationFilter.NEAREST,
      magnificationFilter: R.TextureMagnificationFilter.NEAREST,
    });
    for (let k = 0; k < 2; k++) {
      this.state.push(
        new R.Texture({
          context,
          width: this.side,
          height: this.side,
          pixelFormat: PixelFormat.RGBA,
          pixelDatatype: R.PixelDatatype.FLOAT,
          source: { width: this.side, height: this.side, arrayBufferView: data },
          sampler,
          flipY: false,
        }),
      );
    }
    // Two vertices per particle: head (a_end 0) and tail (a_end 1).
    const index = new Float32Array(n * 2);
    const end = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      index[2 * i] = index[2 * i + 1] = i;
      end[2 * i + 1] = 1;
    }
    const buf = (a: Float32Array) =>
      R.Buffer.createVertexBuffer({ context, typedArray: a, usage: R.BufferUsage.STATIC_DRAW });
    this.va = new R.VertexArray({
      context,
      attributes: [
        {
          index: 0,
          vertexBuffer: buf(index),
          componentsPerAttribute: 1,
          componentDatatype: ComponentDatatype.FLOAT,
        },
        {
          index: 1,
          vertexBuffer: buf(end),
          componentsPerAttribute: 1,
          componentDatatype: ComponentDatatype.FLOAT,
        },
      ],
    });
    this.sp = R.ShaderProgram.fromCache({
      context,
      vertexShaderSource: DRAW_VS,
      fragmentShaderSource: DRAW_FS,
      attributeLocations: { a_index: 0, a_end: 1 },
    });
    this.updateSp = R.ShaderProgram.fromCache({
      context,
      vertexShaderSource: R._shadersViewportQuadVS,
      fragmentShaderSource: UPDATE_FS,
      attributeLocations: { position: 0, textureCoordinates: 1 },
    });
    const windUniforms = {
      u_wind: () => this.windTex,
      u_scale: () => this.field?.scale ?? 1,
    };
    this.compute = new R.ComputeCommand({
      shaderProgram: this.updateSp,
      persists: true,
      owner: this,
      uniformMap: {
        ...windUniforms,
        u_state: () => this.state[this.cur],
        u_dt: () => this.stepDt,
        u_frame: () => this.frame,
        u_drop: () => (this.frozen ? 0 : 0.006),
        u_rect: () => this.rect,
        u_cap: () => this.cap,
        u_useCap: () => (this.useCap ? 1 : 0),
      },
      preExecute: (cmd: { outputTexture: unknown }) => {
        cmd.outputTexture = this.state[1 - this.cur];
      },
      postExecute: () => {
        this.cur = 1 - this.cur;
      },
    });
    this.draw = new R.DrawCommand({
      vertexArray: this.va,
      shaderProgram: this.sp,
      primitiveType: PrimitiveType.LINES,
      pass: R.Pass.TRANSLUCENT,
      cull: false,
      owner: this,
      renderState: R.RenderState.fromCache({
        depthTest: { enabled: false },
        depthMask: false,
        blending: BlendingState.ALPHA_BLEND,
      }),
      uniformMap: {
        ...windUniforms,
        u_state: () => this.state[this.cur],
        u_side: () => this.side,
        u_trail: () => this.trail,
        u_maxTrailDeg: () => this.maxTrailDeg,
        u_fadeFrames: () => (this.frozen ? 1 : 20),
        u_height: () => this.height,
        u_opacity: () => this.opacity,
        u_maxSpeed: () => Math.max(10, (this.field?.maxSpeed ?? 40) * 0.8),
      },
    });
  }

  private stepDt = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  update(frameState: any): void {
    if (!this.show || this.destroyed || this.unsupported || !this.field) return;
    const context = frameState.context;
    if (!this.va) {
      this.init(context);
      if (this.unsupported) return;
    }
    if (this.fieldDirty) {
      this.windTex?.destroy();
      this.windTex = new R.Texture({
        context,
        source: this.field.image,
        flipY: false,
        sampler: new R.Sampler({
          wrapS: R.TextureWrap.REPEAT,
          wrapT: R.TextureWrap.CLAMP_TO_EDGE,
          minificationFilter: R.TextureMinificationFilter.LINEAR,
          magnificationFilter: R.TextureMagnificationFilter.LINEAR,
        }),
      });
      this.fieldDirty = false;
    }
    // Advance by wall time (capped), so speed doesn't depend on frame rate.
    const now = performance.now();
    const frames = this.last ? Math.min(3, (now - this.last) / 16.7) : 1;
    this.last = now;
    this.stepDt = this.frozen ? 0 : this.dt * frames;
    this.frame = (this.frame + 1) % 1_000_000;
    frameState.commandList.push(this.compute);
    frameState.commandList.push(this.draw);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    this.va?.destroy();
    this.sp?.destroy();
    this.updateSp?.destroy();
    this.windTex?.destroy();
    for (const t of this.state) t.destroy();
    this.destroyed = true;
  }
}

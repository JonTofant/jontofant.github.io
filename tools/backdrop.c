/* Renders the panorama behind the robot: eroded alpine terrain, conifers,
   valley mist and volumetric clouds, lit by the same sun as js/scene.js.

     gcc -O3 -march=native -ffast-math -fopenmp tools/backdrop.c -o /tmp/backdrop -lm
     /tmp/backdrop dawn 8192 dawn.ppm   (or dusk; width can be smaller for a preview)

   Output: W x W*5/32. u = azimuth (0.5 looks down -z, increasing towards +x),
   elevation = -1 + 91 * v^1.7 degrees, v = 0 at the bottom row. */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct { float x, y, z; } V;
static inline V v3(float x, float y, float z) { return (V){x, y, z}; }
static inline V add(V a, V b) { return v3(a.x+b.x, a.y+b.y, a.z+b.z); }
static inline V mul(V a, float k) { return v3(a.x*k, a.y*k, a.z*k); }
static inline V had(V a, V b) { return v3(a.x*b.x, a.y*b.y, a.z*b.z); }
static inline float dot(V a, V b) { return a.x*b.x + a.y*b.y + a.z*b.z; }
static inline V norm(V a) { return mul(a, 1.f/sqrtf(dot(a, a) + 1e-12f)); }
static inline V mix3(V a, V b, float t) { return add(mul(a, 1-t), mul(b, t)); }
static inline float mixf(float a, float b, float t) { return a + (b-a)*t; }
static inline float cl(float x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
static inline float ss(float a, float b, float x) { x = cl((x-a)/(b-a)); return x*x*(3-2*x); }

/* ---------------- noise ---------------- */
static inline unsigned hash(int x, int y, int z) {
  unsigned h = x*374761393u + y*668265263u + z*2147483647u; h = (h ^ (h >> 13))*1274126177u;
  h ^= h >> 16; h *= 2246822519u; return h ^ (h >> 13);
}
static inline float rnd(int x, int y, int z) { return (hash(x, y, z) & 0xffffff)/16777216.f; }
static float vn(float x, float y) {
  int i = (int)floorf(x), j = (int)floorf(y); float u = x-i, v = y-j;
  u = u*u*u*(u*(u*6-15)+10); v = v*v*v*(v*(v*6-15)+10);
  return mixf(mixf(rnd(i,j,0), rnd(i+1,j,0), u), mixf(rnd(i,j+1,0), rnd(i+1,j+1,0), u), v);
}
static float fbm(float x, float y, int n) {
  float a = .5f, s = 0, t = 0;
  for (int i = 0; i < n; i++) { s += a*vn(x, y); t += a; a *= .5f; float X = 1.6f*x + 1.2f*y + 17.3f; y = -1.2f*x + 1.6f*y + 9.1f; x = X; }
  return s/t;
}
static float ridged(float x, float y, int n) {
  float a = .5f, s = 0, w = 1, t = 0;
  for (int i = 0; i < n; i++) {
    float r = 1 - fabsf(2*vn(x, y) - 1); r *= r; s += a*r*w; t += a; w = cl(r*1.6f); a *= .5f;
    float X = 1.6f*x + 1.2f*y + 31.7f; y = -1.2f*x + 1.6f*y + 5.3f; x = X;
  }
  return s/t;
}
/* tiling 3D volume for the clouds: value noise carved by cells */
#define N3 128
static float *vol;
static float worley(float x, float y, float z, int f) {
  x *= f; y *= f; z *= f; int i = (int)floorf(x), j = (int)floorf(y), k = (int)floorf(z); float best = 9;
  for (int c = -1; c < 2; c++) for (int b = -1; b < 2; b++) for (int a = -1; a < 2; a++) {
    int X = ((i+a)%f+f)%f, Y = ((j+b)%f+f)%f, Z = ((k+c)%f+f)%f;
    float dx = i+a+rnd(X,Y,Z+f*97)-x, dy = j+b+rnd(X+51,Y,Z+f*97)-y, dz = k+c+rnd(X,Y+77,Z+f*97)-z, d = dx*dx+dy*dy+dz*dz;
    if (d < best) best = d;
  }
  return 1 - fminf(1, sqrtf(best));
}
static float vn3(float x, float y, float z, int f) {
  x *= f; y *= f; z *= f; int i = (int)x, j = (int)y, k = (int)z; float u = x-i, v = y-j, w = z-k, r[2];
  u = u*u*(3-2*u); v = v*v*(3-2*v); w = w*w*(3-2*w);
  for (int q = 0; q < 2; q++) { int K = (k+q)%f + f*131;
    r[q] = mixf(mixf(rnd(i%f,j%f,K), rnd((i+1)%f,j%f,K), u), mixf(rnd(i%f,(j+1)%f,K), rnd((i+1)%f,(j+1)%f,K), u), v); }
  return mixf(r[0], r[1], w);
}
static void make_volume(void) {
  vol = malloc(sizeof(float)*N3*N3*N3);
  #pragma omp parallel for
  for (int k = 0; k < N3; k++) for (int j = 0; j < N3; j++) for (int i = 0; i < N3; i++) {
    float x = (i+.5f)/N3, y = (j+.5f)/N3, z = (k+.5f)/N3;
    float p = .5f*vn3(x,y,z,4) + .28f*vn3(x,y,z,8) + .14f*vn3(x,y,z,16) + .08f*vn3(x,y,z,32);
    float w = .6f*worley(x,y,z,5) + .27f*worley(x,y,z,11) + .13f*worley(x,y,z,23);
    vol[(k*N3+j)*N3+i] = .45f*p + .62f*w;
  }
}
static float tex3(float x, float y, float z) {
  x = (x-floorf(x))*N3; y = (y-floorf(y))*N3; z = (z-floorf(z))*N3;
  int i = (int)x, j = (int)y, k = (int)z; float u = x-i, v = y-j, w = z-k; i &= 127; j &= 127; k &= 127;
  int I = (i+1)&127, J = (j+1)&127, K = (k+1)&127;
  #define T(a,b,c) vol[((c)*N3+(b))*N3+(a)]
  return mixf(mixf(mixf(T(i,j,k),T(I,j,k),u), mixf(T(i,J,k),T(I,J,k),u), v), mixf(mixf(T(i,j,K),T(I,j,K),u), mixf(T(i,J,K),T(I,J,K),u), v), w);
}

/* ---------------- mood ---------------- */
typedef struct {
  V sun, sunC, top, mid, low, glow, amb, haze; float hazeK, mist, cover, snow, expo, disk, stars; V cloudAmb;
} Mood;
static Mood M;
static V hex(unsigned c, float k) {
  float r[3]; for (int i = 0; i < 3; i++) r[i] = k*powf(((c >> (16-8*i)) & 255)/255.f, 2.2f);
  return v3(r[0], r[1], r[2]);
}
static void set_mood(int dusk) {
  if (!dusk) M = (Mood){ .sun = {-.44f,.185f,-.9f}, .sunC = hex(0xffc78a, 7), .top = hex(0x4a7c98, 1), .mid = hex(0x9dbfca, 1.05f), .low = hex(0xffdcae, 1.15f), .glow = hex(0xffd9a0, 1.6f),
    .amb = hex(0x9db8c8, .62f), .haze = hex(0xa9bfc4, .95f), .hazeK = 1.f, .mist = 1.f, .cover = .46f, .snow = 1250, .expo = 1.f, .disk = 1, .cloudAmb = hex(0xaebfc9, .85f) };
  else M = (Mood){ .sun = {.62f,.115f,-.8f}, .sunC = hex(0xff8650, 4.4f), .top = hex(0x111d2c, 1), .mid = hex(0x27405a, 1), .low = hex(0xa8685a, .9f), .glow = hex(0xff9058, 1.2f),
    .amb = hex(0x3a5068, .5f), .haze = hex(0x4e5264, .75f), .hazeK = .8f, .mist = .7f, .cover = .54f, .snow = 1250, .expo = 1.f, .disk = 1, .stars = 1, .cloudAmb = hex(0x33425a, .75f) };
  M.sun = norm(M.sun);
}
static V sky(V d) {
  float y = fmaxf(d.y, 0), s = fmaxf(dot(d, M.sun), 0);
  float flatness = dot(norm(v3(d.x, 0, d.z)), norm(v3(M.sun.x, 0, M.sun.z)))*.5f + .5f;
  V warm = mix3(mix3(M.mid, M.haze, .5f), M.low, .25f + .75f*flatness*flatness);
  V c = mix3(warm, M.mid, ss(0, .26f, y)); c = mix3(c, M.top, ss(.12f, .8f, y));
  c = add(c, mul(M.glow, .16f*powf(s, 6) + .30f*powf(s, 40) + .55f*powf(s, 400)));
  return c;
}

/* ---------------- terrain ---------------- */
#define G 2048
#define SPAN 30000.f
static float *hm, *shade, *occl;
static inline float bil(const float *a, float x, float z) {
  float u = (x/SPAN+.5f)*G-.5f, v = (z/SPAN+.5f)*G-.5f;
  if (u < 1) u = 1; if (v < 1) v = 1; if (u > G-3) u = G-3; if (v > G-3) v = G-3;
  int i = (int)u, j = (int)v; u -= i; v -= j; const float *p = a + j*G + i;
  return mixf(mixf(p[0], p[1], u), mixf(p[G], p[G+1], u), v);
}
static inline float cub(float a, float b, float c, float d, float t) { return b + .5f*t*(c-a + t*(2*a-5*b+4*c-d + t*(3*(b-c)+d-a))); }
static float bic(const float *a, float x, float z) {
  float u = (x/SPAN+.5f)*G-.5f, v = (z/SPAN+.5f)*G-.5f;
  if (u < 1) u = 1; if (v < 1) v = 1; if (u > G-3) u = G-3; if (v > G-3) v = G-3;
  int i = (int)u, j = (int)v; u -= i; v -= j; float r[4];
  for (int q = 0; q < 4; q++) { const float *p = a + (j+q-1)*G + i - 1; r[q] = cub(p[0], p[1], p[2], p[3], u); }
  return cub(r[0], r[1], r[2], r[3], v);
}
static float gap(float az, float at, float w) { float d = fabsf(remainderf(az-at, 6.28318f)); return expf(-d*d/(w*w)); }
static void make_terrain(void) {
  hm = malloc(sizeof(float)*G*G); shade = malloc(sizeof(float)*G*G); occl = malloc(sizeof(float)*G*G);
  #pragma omp parallel for schedule(dynamic, 16)
  for (int j = 0; j < G; j++) for (int i = 0; i < G; i++) {
    float x = ((i+.5f)/G-.5f)*SPAN, z = ((j+.5f)/G-.5f)*SPAN, r = hypotf(x, z), az = atan2f(x, -z);
    float wx = x + 900*(fbm(x/2600+3, z/2600, 4)-.5f), wz = z + 900*(fbm(x/2600, z/2600+8, 4)-.5f);
    float shore = 900 + 700*(fbm(x/900+40, z/900, 4)-.5f)*2;
    float hills = ss(shore, shore+2600, r), peaks = ss(3600, 8800, r)*(1-.35f*ss(11000, 15000, r));
    /* the valleys the two suns shine through */
    float open = fmaxf(.62f*gap(az, -.455f, .20f), .66f*gap(az, .66f, .19f)); peaks *= 1-open;
    float big = ridged(wx/5200+1.7f, wz/5200+4.2f, 9), mid = fbm(wx/1500, wz/1500, 7);
    float h = hills*(40 + 420*mid*mid*(1-.4f*open)) + peaks*(300 + 2500*powf(big, 1.25f)*(.55f+.9f*fbm(x/7000+9, z/7000, 2)));
    hm[j*G+i] = h - 14*(1-hills);
  }
  /* rain: droplets that carry rock downhill (Beyer's scheme) */
  float brush[7][7], sum = 0;
  for (int b = 0; b < 7; b++) for (int a = 0; a < 7; a++) sum += brush[b][a] = fmaxf(0, 3.2f - hypotf(a-3, b-3));
  for (int n = 0; n < 1500000; n++) {
    float x = 8 + rnd(n, 1, 5)*(G-16), y = 8 + rnd(n, 2, 5)*(G-16), dx = 0, dy = 0, sp = 1, water = 1, sed = 0;
    for (int s = 0; s < 70; s++) {
      int i = (int)x, j = (int)y; float u = x-i, v = y-j, *p = hm + j*G + i;
      float gx = (p[1]-p[0])*(1-v) + (p[G+1]-p[G])*v, gy = (p[G]-p[0])*(1-u) + (p[G+1]-p[1])*u, h = mixf(mixf(p[0],p[1],u), mixf(p[G],p[G+1],u), v);
      dx = dx*.08f - gx*.92f; dy = dy*.08f - gy*.92f; float l = hypotf(dx, dy); if (l < 1e-5f) break; dx /= l; dy /= l;
      float X = x+dx, Y = y+dy; if (X < 5 || Y < 5 || X > G-6 || Y > G-6) break;
      int I = (int)X, J = (int)Y; float U = X-I, W = Y-J, *q = hm + J*G + I, dh = mixf(mixf(q[0],q[1],U), mixf(q[G],q[G+1],U), W) - h;
      float cap = fmaxf(-dh/14.6f, .01f)*sp*water*9;
      if (sed > cap || dh > 0) {
        float d = dh > 0 ? fminf(dh, sed) : (sed-cap)*.25f; sed -= d;
        p[0] += d*(1-u)*(1-v); p[1] += d*u*(1-v); p[G] += d*(1-u)*v; p[G+1] += d*u*v;
      } else {
        float d = fminf((cap-sed)*.28f, -dh); sed += d;
        for (int b = 0; b < 7; b++) for (int a = 0; a < 7; a++) hm[(j+b-3)*G+i+a-3] -= d*brush[b][a]/sum;
      }
      sp = sqrtf(fmaxf(0, sp*sp - dh*.05f)); if (sp > 6) sp = 6; water *= .985f; x = X; y = Y;
    }
  }
  /* sun shadow (soft) and openness */
  #pragma omp parallel for schedule(dynamic, 16)
  for (int j = 0; j < G; j++) for (int i = 0; i < G; i++) {
    float x = ((i+.5f)/G-.5f)*SPAN, z = ((j+.5f)/G-.5f)*SPAN, h = hm[j*G+i], k = 1, o = 0;
    float sh = hypotf(M.sun.x, M.sun.z), sl = M.sun.y/sh;
    for (float t = 20; t < 9000; t *= 1.035f) { float c = h + 4 + t*sl - bil(hm, x + M.sun.x/sh*t, z + M.sun.z/sh*t); k = fminf(k, .5f + c/(t*.035f)); if (k < 0) break; }
    for (int a = 0; a < 12; a++) { float m = 0; for (float t = 25; t < 1600; t *= 1.6f) m = fmaxf(m, (bil(hm, x+cosf(a*.5236f)*t, z+sinf(a*.5236f)*t)-h)/t); o += 1/sqrtf(1+m*m); }
    shade[j*G+i] = ss(0, 1, k); occl[j*G+i] = o/12;
  }
}
static float ground(float x, float z) {
  float h = bic(hm, x, z), k = cl((h-150)/700);
  return h + k*46*(ridged(x/170, z/170, 5)-.45f) + (4+6*k)*(fbm(x/23, z/23, 3)-.5f);
}
/* conifers: one jittered per cell */
#define CELL 7.5f
static float forest(float x, float z, float h) {
  float m = fbm(x/520+7, z/520+2, 4) + .25f*(fbm(x/60, z/60, 2)-.5f);
  return ss(.40f, .47f, m)*ss(2, 9, h)*(1-ss(820, 1080, h + 340*(fbm(x/260, z/260, 3)-.5f)));
}
static float trees(float x, float z, float dens, float *rel, float *id) {
  int i = (int)floorf(x/CELL), j = (int)floorf(z/CELL); float best = 0;
  for (int b = -1; b < 2; b++) for (int a = -1; a < 2; a++) {
    float q = rnd(i+a, j+b, 11); if (q > dens*.95f) continue;
    float cx = (i+a+.15f+.7f*rnd(i+a, j+b, 12))*CELL, cz = (j+b+.15f+.7f*rnd(i+a, j+b, 13))*CELL, s = rnd(i+a, j+b, 14);
    float H = 11 + 17*s*(.5f+.5f*dens), R = H*(.17f + .07f*rnd(i+a, j+b, 15)), dx = x-cx, dz = z-cz, d = sqrtf(dx*dx+dz*dz)/R;
    if (d > 1.15f) continue;
    d += .16f*(vn(x*2.3f+cx, z*2.3f)-.5f);
    float h = H*(1-d); h += .5f*sinf(h*3.1f)*d*1.4f;              /* tiers of branches */
    if (h > best) { best = h; *rel = h/H; *id = s; }
  }
  return best;
}
static V surface(float x, float z, float t, float h, float tree, float rel, float id, float dens) {
  float e = fmaxf(1.5f, t*.0011f), hx = ground(x+e, z)-ground(x-e, z), hz = ground(x, z+e)-ground(x, z-e);
  V n = norm(v3(-hx, 2*e, -hz));
  float sl = 1-n.y, sh = bil(shade, x, z), ao = bil(occl, x, z); ao *= ao;
  float n1 = fbm(x/38, z/38, 4), n2 = fbm(x/300, z/300, 4);
  V rock = mix3(v3(.17f,.165f,.16f), v3(.34f,.32f,.29f), cl(n1*.7f + .5f*vn((h+20*n2)/9, 3) - .1f));
  V grass = mix3(v3(.10f,.115f,.045f), v3(.20f,.17f,.08f), n1);
  V c = mix3(grass, rock, cl(ss(.22f, .36f, sl + .15f*(n1-.5f)) + ss(1000, 1500, h+300*(n2-.5f))));
  float sn = ss(M.snow-150, M.snow+250, h + 520*(n2-.5f) + 160*(n1-.5f))*(1-ss(.30f, .52f, sl + .12f*(n1-.5f)));
  c = mix3(c, v3(.82f,.86f,.92f), sn);
  if (tree > 0) {
    c = mix3(v3(.020f,.036f,.018f), v3(.055f,.072f,.026f), id); sh *= .25f + .75f*rel; ao *= .22f + .78f*rel*rel;
    float a = rnd((int)(x*1.7f), (int)(z*1.7f), 21)*6.283f; n = norm(add(mul(n, .8f), v3(.9f*cosf(a), .5f, .9f*sinf(a))));
  } else { ao *= 1-.55f*dens; sh *= 1-.6f*dens; }
  float l = fmaxf(dot(n, M.sun), 0), back = fmaxf(-(x*M.sun.x+z*M.sun.z)/hypotf(x, z), 0);
  V light = add(mul(M.sunC, .42f*sh*(l + (tree > 0 ? .10f : .02f))), mul(M.amb, ao*(.55f+.45f*n.y)));
  (void)back; return had(c, light);
}

/* ---------------- air ---------------- */
static float mist_at(V p) {
  float r = hypotf(p.x, p.z), n = tex3(p.x/2600, p.y/900+.3f, p.z/2600), m = tex3(p.x/900+.5f, p.y/420, p.z/900);
  float top = 30 + 190*ss(900, 5200, r)*(.35f+1.1f*n);
  return ss(.40f, .72f, .7f*n+.3f*m + .10f)*ss(1.f, .15f, p.y/top)*ss(300, 1300, r);
}
static V air(V c, V d, float t, float jit) {
  float s = fmaxf(dot(d, M.sun), 0);
  V hz = mix3(M.haze, sky(norm(v3(d.x, .035f, d.z))), .55f); hz = add(hz, mul(M.glow, .22f*powf(s, 12)));
  float H = 900, b = 1.05e-4f*M.hazeK, od = d.y > 1e-3f ? b*H*(1-expf(-d.y*t/H))/d.y : b*t;
  float tr = 1, lum = 0; int N = 44; float end = fminf(t, 9000);
  if (d.y < .16f) for (int i = 0; i < N; i++) {
    float a = end*powf((i+jit)/N, 1.6f), w = end*1.6f*powf((i+jit)/N, .6f)/N; V p = mul(d, a); if (p.y > 340) break;
    float q = 1-expf(-mist_at(p)*w*1.5e-3f*M.mist); lum += tr*q; tr *= 1-q;
  }
  V mc = add(mul(hz, 1.03f), mul(M.glow, .10f*powf(s, 4)));
  c = add(mul(c, tr), mul(mc, lum));
  V e = v3(expf(-od*.85f), expf(-od*.98f), expf(-od*1.18f));
  return add(had(c, e), had(hz, v3(1-e.x, 1-e.y, 1-e.z)));
}

/* ---------------- clouds ---------------- */
#define CB 1900.f
#define CT 3700.f
static float dens(V p) {
  float h = (p.y-CB)/(CT-CB); if (h < 0 || h > 1) return 0;
  float cov = fbm(p.x/7200+3.1f, p.z/7200+1.4f, 3);
  float base = tex3(p.x/5200, p.y/4200, p.z/5200), shape = ss(0, .08f, h)*ss(1, .25f, h);
  float d = base*.9f + (cov-.5f)*1.1f - (1-M.cover) - .30f*(1-shape) - .10f*h;
  if (d <= 0) return 0;
  d -= .20f*(1-tex3(p.x/1100, p.y/1000, p.z/1100))*(1-cl(d*2.2f));
  d -= .15f*(1-tex3(p.x/330, p.y/310, p.z/330))*(1-cl(d*3));
  return fmaxf(d, 0)*4.2f;
}
static float hg(float c, float g) { return (1-g*g)/powf(1+g*g-2*g*c, 1.5f)*.0796f; }
static V clouds(V d, V bg, float jit) {
  float s = dot(d, M.sun);
  /* high thin streaks */
  float a = 7500/fmaxf(d.y, .03f), cx = d.x*a, cz = d.z*a, wx = fbm(cx/9000, cz/9000, 4);
  float ci = fbm(cx/16000+wx*1.2f, cz/3600+wx*2.2f+4, 7); ci = ss(.50f, .80f, ci)*ss(.05f, .2f, d.y)*.6f;
  bg = mix3(bg, add(mul(sky(d), .75f), add(mul(M.cloudAmb, .30f), mul(M.sunC, .035f+.05f*powf(fmaxf(s, 0), 8)))), ci);
  if (d.y < .028f) return bg;
  float t0 = CB/d.y, t1 = fminf(CT/d.y, 60000), T = 1; V c = {0, 0, 0}; if (t0 > 60000) return bg;
  int N = 90; float dt = (t1-t0)/N, ph = .75f*hg(s, .55f) + .35f*hg(s, -.15f) + .10f*hg(s, .9f), dist = 0, wsum = 0;
  for (int i = 0; i < N && T > .01f; i++) {
    float t = t0 + (i+jit)*dt; V p = mul(d, t); float q = dens(p); if (q <= 0) continue;
    float od = 0, st = 60, u = 0; for (int k = 0; k < 7; k++) { u += st; od += dens(add(p, mul(M.sun, u)))*st; st *= 1.55f; }
    od *= .0042f; float li = .75f*expf(-od) + .25f*expf(-od*.22f), powder = 1-.55f*expf(-q*2.4f), h = (p.y-CB)/(CT-CB);
    V L = add(mul(M.sunC, 1.9f*li*powder*ph), mul(M.cloudAmb, .38f+.55f*h));
    float w = 1-expf(-q*.0042f*dt); c = add(c, mul(L, T*w)); dist += t*T*w; wsum += T*w; T *= 1-w;
  }
  if (wsum > 1e-4f) { float k = 1-expf(-dist/wsum*2.6e-5f); c = mix3(c, mul(bg, 1-T), k); }
  return add(c, mul(bg, T));
}

/* ---------------- film ---------------- */
static float curve(float x) { x *= .72f; return cl((x*(2.51f*x+.03f))/(x*(2.43f*x+.59f)+.14f)); }

int main(int argc, char **argv) {
  int dusk = argc > 1 && !strcmp(argv[1], "dusk"), W = argc > 2 ? atoi(argv[2]) : 2048, H = W*5/32, SS = 3;
  set_mood(dusk); make_volume(); make_terrain();
  /* sky and clouds are soft: half the size is enough */
  int w = W/2, h = H/2; V *S = malloc(sizeof(V)*w*h);
  #define EL(v) ((-1 + 91*powf(v, 1.7f))*.0174533f)
  #pragma omp parallel for schedule(dynamic, 4)
  for (int j = 0; j < h; j++) for (int i = 0; i < w; i++) {
    V acc = {0, 0, 0};
    for (int q = 0; q < 2; q++) {
      float az = ((i+.25f+.5f*q)/w-.5f)*6.2831853f, el = EL((j+.25f+.5f*q)/h);
      V d = v3(sinf(az)*cosf(el), sinf(el), -cosf(az)*cosf(el));
      acc = add(acc, mul(clouds(d, sky(d), rnd(i, j, 60+q)), .5f));
    }
    S[j*w+i] = acc;
  }
  float *out = calloc((size_t)W*H*3, sizeof(float));
  #pragma omp parallel for schedule(dynamic, 8)
  for (int i = 0; i < W; i++) {
    int R = H*SS; V *col = malloc(sizeof(V)*R); float *dep = malloc(sizeof(float)*R);
    for (int si = 0; si < SS; si++) {
      float az = ((i+(si+.5f)/SS)/W-.5f)*6.2831853f, sa = sinf(az), ca = -cosf(az); int top = 0;
      for (int r = 0; r < R; r++) dep[r] = 0;
      for (float t = 420; t < 14500 && top < R; t *= 1 + fmaxf(.00075f, 3.2f/W)) {
        float x = sa*t, z = ca*t, g = ground(x, z), rel = 0, id = 0, f = 0, tr = 0;
        float el = (g+32-1.2f)/t; int hi = (int)(powf(fmaxf(0, (atanf(el)*57.29578f+1)/91), 1/1.7f)*R);
        if (hi <= top) continue;                                     /* hidden, trees and all */
        f = forest(x, z, g); if (f > .02f) tr = trees(x, z, f, &rel, &id);
        el = (g+tr-1.2f)/t; hi = (int)(powf(fmaxf(0, (atanf(el)*57.29578f+1)/91), 1/1.7f)*R); if (hi > R) hi = R;
        if (hi <= top) continue;
        V c = surface(x, z, t, g, tr, rel, id, f);
        for (; top < hi; top++) { col[top] = c; dep[top] = t; }
      }
      for (int r = 0; r < R; r++) {
        float v = (r+.5f)/R, el = EL(v); V d = v3(sa*cosf(el), sinf(el), ca*cosf(el)), c;
        if (dep[r] > 0) c = air(col[r], d, dep[r]/cosf(el), rnd(i*3+si, r, 70));
        else {
          float u = (i+(si+.5f)/SS)/W*w-.5f, y = v*h-.5f; int a = (int)floorf(u), b = (int)y; if (y < 0) { b = 0; y = 0; } if (b > h-2) { b = h-2; y = h-1; }
          float fu = u-a, fv = y-b; int A = (a+w)%w, B = (a+1)%w;
          c = mix3(mix3(S[b*w+A], S[b*w+B], fu), mix3(S[(b+1)*w+A], S[(b+1)*w+B], fu), fv);
          float s = dot(d, M.sun); c = add(c, mul(M.glow, 5*M.disk*ss(.99991f, .99996f, s)));
          c = air(c, d, 30000*ss(.10f, 0, d.y), rnd(i*3+si, r, 70));
        }
        float *o = out + ((size_t)(H-1-r/SS)*W+i)*3; o[0] += c.x; o[1] += c.y; o[2] += c.z;
      }
    }
    free(col); free(dep);
  }
  FILE *fp = fopen(argc > 3 ? argv[3] : "backdrop.ppm", "wb"); fprintf(fp, "P6\n%d %d\n255\n", W, H);
  unsigned char *b = malloc((size_t)W*H*3);
  for (size_t k = 0; k < (size_t)W*H*3; k++) {
    float x = powf(curve(out[k]/(SS*SS)*M.expo), 1/2.2f)*255 + rnd((int)k, 3, 9);
    b[k] = x > 255 ? 255 : (unsigned char)x;
  }
  fwrite(b, 3, (size_t)W*H, fp); fclose(fp); return 0;
}

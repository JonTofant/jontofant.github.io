/* Renders the panorama around the robot's rooftop: a ray-traced procedural city
   with haze and volumetric clouds, lit by the same sun as js/scene.js.

     gcc -O3 -march=native -ffast-math -fopenmp tools/city.c -o /tmp/city -lm
     /tmp/city dawn 8192 dawn.ppm   (or dusk; use a smaller width for a preview)

   Output: u = azimuth (0.5 looks down -z, increasing towards +x), v = elevation,
   evenly from -10 degrees at the bottom to +42 at the top. */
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
    .amb = hex(0x9db8c8, .62f), .haze = hex(0xa9bfc4, .95f), .hazeK = 2.5e-4f, .mist = 4e-3f, .cover = .46f, .snow = 1250, .expo = 1.f, .disk = 1, .cloudAmb = hex(0xaebfc9, .85f) };
  else M = (Mood){ .sun = {.62f,.115f,-.8f}, .sunC = hex(0xff8650, 4.4f), .top = hex(0x111d2c, 1), .mid = hex(0x27405a, 1), .low = hex(0xa8685a, .9f), .glow = hex(0xff9058, 1.2f),
    .amb = hex(0x3a5068, .5f), .haze = hex(0x4e5264, .75f), .hazeK = 2.0e-4f, .mist = 1.5e-3f, .cover = .54f, .snow = 1250, .expo = 1.f, .disk = 1, .stars = 1, .cloudAmb = hex(0x33425a, .75f) };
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

/* ---------------- the city: blocks of buildings, each a few boxes ---------------- */
#define STREET 52.f                    /* our deck is this far above the street */
#define PX 112.f                       /* block pitch and street widths */
#define PZ 84.f
#define NB 72                          /* blocks each way */
#define ROT .33f                       /* street grid against the robot's axis */
typedef struct { V a, b; int mat; } Box;             /* mat: 0 facade, 1 plant, 2 mast, 3 lamp, 4 sign */
typedef struct { V a, b; int first, n, style, seed; float fh, bay, wf, hf, lit; V wall; } Bld;
typedef struct { int first, n; float top; } Block;
static Box *box; static Bld *bld; static Block blk[2*NB][2*NB]; static int nbox, nbld;
static float cR, sR;
static V rot(V p) { return v3(p.x*cR - p.z*sR, p.y, p.x*sR + p.z*cR); }
static float bump(float az, float at, float w) { float d = remainderf(az-at, 6.28318f)/w; return expf(-d*d); }
static void put(V a, V b, int mat) { box[nbox++] = (Box){a, b, mat}; }
static float height_at(float x, float z, float q) {
  /* x, z in the world: clusters of towers, gaps where the two suns stand */
  static const float C[][4] = {{-1.22f,1050,330,120},{-.02f,1500,380,250},{1.12f,1250,330,200},{1.62f,720,300,170},{2.5f,1300,420,210},{-2.3f,1000,380,190}};
  float r = hypotf(x, z), az = atan2f(x, -z), h = 14 + 30*q*q + 16*fbm(x/420, z/420, 2);
  for (int i = 0; i < 6; i++) { float dx = x - sinf(C[i][0])*C[i][1], dz = z + cosf(C[i][0])*C[i][1];
    h += C[i][3]*expf(-(dx*dx+dz*dz)/(C[i][2]*C[i][2]))*(.15f + 1.05f*q*q); }
  float room = 52 + r*.33f, sunny = fmaxf(bump(az, -.455f, .15f), bump(az, .66f, .15f));
  room = mixf(room, STREET + r*.045f, sunny*.97f); if (r < 170) room = fminf(room, STREET - 9 + 10*q);
  return h < room ? h : room*(.8f+.2f*q);
}
static void make_city(void) {
  box = malloc(sizeof(Box)*3000000); bld = malloc(sizeof(Bld)*300000); cR = cosf(ROT); sR = sinf(ROT);
  static const unsigned WALL[] = {0xb9b0a2, 0x8c6a58, 0xcfc8bb, 0x9a9c9c, 0x7a5548, 0xd8d2c6, 0x6d7478, 0xa58d74, 0x5a5f66, 0xc2a88a};
  for (int J = 0; J < 2*NB; J++) for (int I = 0; I < 2*NB; I++) {
    Block *k = &blk[J][I]; k->first = nbld; k->top = -STREET;
    float wide = (I%5 == 0) ? 30 : 17, deep = (J%4 == 0) ? 26 : 15, x0 = (I-NB)*PX + wide/2, z0 = (J-NB)*PZ + deep/2, X = PX - wide, Z = PZ - deep;
    int nx = 2 + (rnd(I,J,1) > .45f), nz = 1 + (rnd(I,J,2) > .25f);
    if (rnd(I,J,3) > .93f) { nx = nz = 1; }
    for (int b = 0; b < nz; b++) for (int a = 0; a < nx; a++) {
      int s = I*7919 + J*104729 + a*31 + b*17; float q = rnd(s,1,1), w = X/nx, d = Z/nz;
      float x = x0 + (a+.5f)*w, z = z0 + (b+.5f)*d; V W = rot(v3(x, 0, z)); float r = hypotf(W.x, W.z);
      if (r < 88 || r > 5600 || rnd(s,1,2) > .965f) continue;
      float h = height_at(W.x, W.z, q), tall = h > 75; if (nx*nz == 1) h = fminf(h, 40);
      float fx = w*.5f*(tall ? .62f+.25f*rnd(s,1,3) : .90f+.1f*rnd(s,1,3)), fz = d*.5f*(tall ? .66f+.25f*rnd(s,1,4) : .90f+.1f*rnd(s,1,4));
      Bld *B = &bld[nbld++]; B->first = nbox; B->seed = s;
      float t = rnd(s,1,5); B->style = tall ? (t < .55f ? 0 : t < .78f ? 1 : 2) : (t < .12f ? 0 : t < .36f ? 1 : t < .84f ? 2 : 3);
      B->fh = B->style == 0 ? 3.9f : 3.1f + .5f*rnd(s,1,6); B->bay = (float[]){1.5f, 6.f, 2.9f, 4.2f}[B->style]*(.85f+.4f*rnd(s,1,7));
      B->wf = (float[]){.94f, .97f, .42f+.2f*rnd(s,1,8), .62f}[B->style]; B->hf = (float[]){.86f, .52f, .50f+.14f*rnd(s,1,9), .66f}[B->style];
      B->lit = rnd(s,1,10); B->wall = hex(WALL[(int)(rnd(s,1,11)*10)], B->style == 0 ? .35f : .62f+.2f*rnd(s,1,12));
      float y = -STREET, left = h; int tiers = tall ? 1 + (int)(rnd(s,1,13)*2.7f) : 1 + (rnd(s,1,13) > .75f);
      float cx = x, cz = z;
      if (tall && rnd(s,1,14) > .4f) { float p = 9+10*rnd(s,1,15); put(v3(x-w*.47f, y, z-d*.47f), v3(x+w*.47f, y+p, z+d*.47f), 0); }
      for (int c = 0; c < tiers; c++) {
        float th = c == tiers-1 ? left : left*(.45f+.3f*rnd(s,c,16)); left -= th;
        put(v3(cx-fx, y, cz-fz), v3(cx+fx, y+th, cz+fz), 0); y += th;
        put(v3(cx-fx-.25f, y, cz-fz-.25f), v3(cx+fx+.25f, y+.9f, cz+fz+.25f), 1);
        if (c < tiers-1) { fx *= .68f+.2f*rnd(s,c,17); fz *= .68f+.2f*rnd(s,c,18); }
      }
      /* roof clutter */
      float cw = fx*(.3f+.35f*rnd(s,1,19)), cd = fz*(.3f+.35f*rnd(s,1,20)), ch = tall ? 4+5*rnd(s,1,21) : 2.6f+1.4f*rnd(s,1,21), ox = (fx-cw)*(rnd(s,1,22)*1.4f-.7f), oz = (fz-cd)*(rnd(s,1,23)*1.4f-.7f);
      put(v3(cx+ox-cw, y, cz+oz-cd), v3(cx+ox+cw, y+ch, cz+oz+cd), 1);
      if (r < 1500) for (int c = 0; c < 7; c++) { float ux = cx+(rnd(s,c,24)*1.7f-.85f)*fx, uz = cz+(rnd(s,c,25)*1.7f-.85f)*fz, uw = .7f+1.3f*rnd(s,c,26); put(v3(ux-uw, y, uz-uw*.7f), v3(ux+uw, y+1.7f+1.6f*rnd(s,c,27), uz+uw*.7f), 1); }
      if (tall && rnd(s,1,28) > .45f) { float mh = 12+34*rnd(s,1,29), mw = .35f; put(v3(cx+ox-mw, y, cz+oz-mw), v3(cx+ox+mw, y+ch+mh, cz+oz+mw), 2); put(v3(cx+ox-.7f, y+ch+mh, cz+oz-.7f), v3(cx+ox+.7f, y+ch+mh+1.3f, cz+oz+.7f), 3); }
      else if (!tall && r < 1100) for (int c = 0; c < 2; c++) { float ux = cx+(rnd(s,c,30)*1.5f-.75f)*fx, uz = cz+(rnd(s,c,31)*1.5f-.75f)*fz; put(v3(ux-.05f, y, uz-.05f), v3(ux+.05f, y+4+4*rnd(s,c,32), uz+.05f), 2); }
      if (!tall && r > 180 && r < 1500 && rnd(s,1,33) > .955f) { float sw = fx*.7f; put(v3(cx-sw, y+2, cz+fz-.6f), v3(cx+sw, y+6, cz+fz-.1f), 4); }
      /* tower cranes */
      if (r > 260 && r < 900 && rnd(s,1,34) > .975f) { float m = y+26+14*rnd(s,1,35), al = rnd(s,1,36) > .5f;
        put(v3(cx-.9f, y, cz-.9f), v3(cx+.9f, m+7, cz+.9f), 2);
        if (al) put(v3(cx-15, m, cz-.6f), v3(cx+44, m+1.5f, cz+.6f), 2); else put(v3(cx-.6f, m, cz-15), v3(cx+.6f, m+1.5f, cz+44), 2);
        put(v3(cx-.6f, m+7, cz-.6f), v3(cx+.6f, m+8, cz+.6f), 3); }
      B->n = nbox - B->first; V lo = box[B->first].a, hi = box[B->first].b;
      for (int c = 1; c < B->n; c++) { Box *e = box + B->first + c; lo = v3(fminf(lo.x,e->a.x), fminf(lo.y,e->a.y), fminf(lo.z,e->a.z)); hi = v3(fmaxf(hi.x,e->b.x), fmaxf(hi.y,e->b.y), fmaxf(hi.z,e->b.z)); }
      B->a = lo; B->b = hi; if (hi.y > k->top) k->top = hi.y;
    }
    k->n = nbld - k->first;
  }
}
static inline float slab(V o, V i, V a, V b, float far, int *ax) {
  float x0 = (a.x-o.x)*i.x, x1 = (b.x-o.x)*i.x, y0 = (a.y-o.y)*i.y, y1 = (b.y-o.y)*i.y, z0 = (a.z-o.z)*i.z, z1 = (b.z-o.z)*i.z;
  float nx = fminf(x0,x1), ny = fminf(y0,y1), nz = fminf(z0,z1), n = fmaxf(nx, fmaxf(ny, nz)), f = fminf(fmaxf(x0,x1), fminf(fmaxf(y0,y1), fmaxf(z0,z1)));
  if (n > f || n < 1e-3f || n > far) { if (n <= f && f > 0 && n < 1e-3f) *ax = -1; return -1; }
  *ax = n == nx ? 0 : n == ny ? 1 : 2; return n;
}
typedef struct { float t; int ax; Bld *b; Box *x; } Hit;
/* o, d in city coordinates (street grid along x and z) */
static int trace(V o, V d, float far, int any, Hit *h) {
  if (fabsf(d.x) < 1e-6f) d.x = 1e-6f; if (fabsf(d.y) < 1e-6f) d.y = 1e-6f; if (fabsf(d.z) < 1e-6f) d.z = 1e-6f;
  V i = v3(1/d.x, 1/d.y, 1/d.z); int I = (int)floorf(o.x/PX)+NB, J = (int)floorf(o.z/PZ)+NB, si = d.x > 0 ? 1 : -1, sj = d.z > 0 ? 1 : -1;
  float tx = ((I-NB+(si > 0))*PX-o.x)*i.x, tz = ((J-NB+(sj > 0))*PZ-o.z)*i.z, t = 0; h->t = far; h->b = 0;
  while (I >= 0 && J >= 0 && I < 2*NB && J < 2*NB && t < h->t) {
    float te = fminf(tx, tz); Block *k = &blk[J][I]; float ylow = fminf(o.y+d.y*t, o.y+d.y*te);
    if (k->n && ylow < k->top + 1) for (int n = 0; n < k->n; n++) { Bld *B = bld + k->first + n; int ax = 0;
      if (slab(o, i, B->a, B->b, h->t, &ax) < 0 && ax != -1) continue;
      for (int c = 0; c < B->n; c++) { Box *x = box + B->first + c; int a; float q = slab(o, i, x->a, x->b, h->t, &a); if (q > 0) { h->t = q; h->ax = a; h->b = B; h->x = x; if (any) return 1; } }
    }
    if (d.y > 0 && o.y + d.y*t > 340) break;
    if (tx < tz) { t = tx; tx += PX*fabsf(i.x); I += si; } else { t = tz; tz += PZ*fabsf(i.z); J += sj; }
  }
  return h->b != 0;
}
static V unrot(V p) { return v3(p.x*cR + p.z*sR, p.y, -p.x*sR + p.z*cR); }

/* ---------------- air ---------------- */
static V air(V c, V d, float t, float y0) {
  float s = fmaxf(dot(d, M.sun), 0), H = 420, H2 = 20;
  V hz = mix3(M.haze, sky(norm(v3(d.x, .05f, d.z))), .6f); hz = add(hz, mul(M.glow, .20f*powf(s, 10)));
  float dy = fabsf(d.y) < 1e-3f ? 1e-3f : d.y, a = y0+STREET, b = a + dy*t; if (b < 0) b = 0;
  float od = M.hazeK*H*(expf(-a/H)-expf(-b/H))/dy + M.mist*H2*(expf(-a/H2)-expf(-b/H2))/dy;
  V e = v3(expf(-od*.86f), expf(-od*.98f), expf(-od*1.14f));
  return add(had(c, e), had(hz, v3(1-e.x, 1-e.y, 1-e.z)));
}

/* ---------------- surfaces ---------------- */
static int DUSK;
static V lamp_color(float q) { return q < .62f ? v3(1.f, .56f, .24f) : q < .9f ? v3(1.f, .78f, .52f) : v3(.62f, .82f, 1.f); }
static V sky_far(V d) { V c = sky(d); return d.y < .02f ? air(c, d, 6000, 0) : c; }
static V shade(V o, V d, Hit h, int depth, float t0) {
  V p = add(o, mul(d, h.t)), n = {0, 0, 0}; if (h.ax == 0) n.x = d.x > 0 ? -1 : 1; else if (h.ax == 1) n.y = d.y > 0 ? -1 : 1; else n.z = d.z > 0 ? -1 : 1;
  Bld *B = h.b; Box *X = h.x; V wn = rot(n), L = unrot(M.sun), q = add(p, mul(n, .03f)); float g = p.y + STREET, foot = (t0+h.t)*7.7e-4f;
  if (X->mat == 3) return mul(v3(1.f, .06f, .03f), DUSK ? 26 : .6f);
  if (X->mat == 4 && h.ax != 1) { float u = h.ax ? p.x : p.z; int c = (int)(rnd(B->seed,1,40)*5); V S = hex((unsigned[]){0xff3d5a, 0x35c8ff, 0xffb02e, 0x7dffb0, 0xe85bff}[c], 1);
    float bars = ss(.3f, .36f, fabsf(fmodf(fabsf(u), 3.4f)-1.7f)/1.7f)*ss(.12f, .2f, (p.y-X->a.y)/4)*ss(.88f, .8f, (p.y-X->a.y)/4); return mul(S, (DUSK ? 3.2f : .10f)*(.12f+bars)); }
  Hit s; float ndl = dot(n, L), sun = 0; if (ndl > 0 && !trace(q, L, 2500, 1, &s)) sun = ndl;
  float ao = .30f + .70f*ss(-5, 55, g), grime = fbm(p.x/3+p.z/5+B->seed, p.y/9, 3);
  V amb = mul(mix3(sky(norm(v3(wn.x, .35f, wn.z))), M.amb, .5f), ao*(n.y > .5f ? 1.f : .62f)), light = add(mul(M.sunC, .40f*sun), amb), c;
  V glow = mul(v3(1.f, .50f, .20f), DUSK ? .55f*expf(-g/9)+.06f*expf(-g/40) : 0);
  if (X->mat || n.y > .5f) {
    float k = X->mat == 2 ? .10f : X->mat == 1 ? .30f : .26f; c = mul(v3(1, .98f, .95f), k*(.7f+.6f*grime));
    if (X->mat == 1 && h.ax != 1) c = mul(c, fmodf(p.y+STREET, .5f) < .14f && foot < .3f ? .6f : 1);
    if (n.y > .5f && X->mat == 0) c = mul(c, .55f+.75f*fbm(p.x/6, p.z/6, 4));
    return add(had(c, light), had(c, glow));
  }
  float u = h.ax ? p.x-X->a.x : p.z-X->a.z, wid = h.ax ? X->b.x-X->a.x : X->b.z-X->a.z, v = p.y-X->a.y, tall = X->b.y-X->a.y;
  float nb = fmaxf(1, floorf(wid/B->bay)), bay = wid/nb, nf = fmaxf(1, floorf(tall/B->fh)), fh = tall/nf; int iu = (int)(u/bay), iv = (int)(v/fh);
  float fu = u/bay-iu, fv = v/fh-iv, du = fabsf(fu-.5f)*2, dv = fabsf(fv-.54f)*2;
  float mask = (du < B->wf && dv < B->hf), blur = ss(.35f, 1.1f, foot/fminf(bay*.6f, fh)); mask = mixf(mask, B->wf*B->hf, blur);
  if (B->style == 3) { if (fv < .13f) mask = 0; }                              /* balcony slabs */
  if (h.t*1.f + t0 < 900 && g < 4.5f) mask *= .8f;
  c = mul(B->wall, .72f+.5f*grime); float inset = 1;
  if (B->style != 0 && mask > .5f && foot < .25f) inset = fv > .54f+B->hf*.5f-.09f ? .35f : 1;    /* shadow under the lintel */
  if (B->style == 2 && fv < .06f && foot < .4f) c = mul(c, 1.25f);
  if (B->style == 0 && !(iv%14)) mask *= .25f;                                  /* plant floors */
  V wall = add(had(c, light), had(c, glow)), glass = {0, 0, 0};
  if (mask > 0) {
    int id = B->seed*3 + h.ax*7 + iu*131 + (X-box)*17; float r1 = rnd(id, iv, 50), r2 = rnd(id, iv, 51), floorlit = rnd(B->seed, iv, 52);
    V m = n; m.x += (r1-.5f)*.012f; m.y += (r2-.5f)*.012f; m.z += (rnd(id,iv,53)-.5f)*.012f; m = norm(m); if (h.ax == 0) m.z += .004f*sinf(u*2+v); 
    float cs = fmaxf(-dot(d, m), 0), fr = .10f + .90f*powf(1-cs, 5); if (B->style == 0) fr = .28f+.72f*powf(1-cs, 4);
    V rd = norm(add(d, mul(m, 2*cs))), rc; Hit z;
    if (!depth && trace(q, rd, 2200, 0, &z)) rc = air(shade(q, rd, z, 1, t0+h.t), rot(rd), z.t, q.y); else if (rd.y < 0) rc = mul(M.haze, .35f); else rc = sky_far(rot(rd));
    float sp = powf(fmaxf(dot(rd, L), 0), 900); if (sun > 0 || sp > 0) rc = add(rc, mul(M.sunC, 5*sp*(sun > 0)));
    float p_on = DUSK ? (B->style <= 1 ? (floorlit < .16f+.28f*B->lit ? .75f : .07f) : .12f+.26f*B->lit) : (B->style <= 1 ? (floorlit < .12f ? .5f : .02f) : .07f);
    float on = r1 < p_on; on = mixf(on, p_on, blur); float k = .35f + 1.5f*r2*r2, blind = r2 > .6f && fv > .5f ? .45f : 1;
    V in = add(mul(v3(.018f, .022f, .026f), 1), mul(lamp_color(B->style <= 1 ? .55f+.45f*rnd(B->seed,iv/3,54) : rnd(id,iv,55)), on*k*blind*(DUSK ? 1.15f : .45f)*(.75f+.5f*fv)));
    glass = add(mul(in, 1-fr), mul(rc, fr*inset));
  }
  if (DUSK && B->style == 0 && B->lit > .62f && X->b.y - p.y < 2.2f) wall = glass = mul(lamp_color(B->lit*1.6f-.6f), 1.4f);        /* lit crowns */
  return mix3(wall, glass, mask);
}
static V street(V o, V d, float t) {
  V p = add(o, mul(d, t)); float x = fmodf(p.x+PX*NB*2, PX), z = fmodf(p.z+PZ*NB*2, PZ), ex = fminf(x, PX-x), ez = fminf(z, PZ-z);
  V c = ex < 6 || ez < 6 ? v3(.055f, .056f, .06f) : v3(.16f, .155f, .15f); Hit s;
  V l = mul(M.amb, .5f); if (!trace(add(p, v3(0, .1f, 0)), unrot(M.sun), 2500, 1, &s)) l = add(l, mul(M.sunC, .4f*M.sun.y));
  c = had(c, l); if (!DUSK) return c;
  c = add(c, mul(v3(1.f, .48f, .17f), .10f + .5f*expf(-powf(fmodf(p.x+p.z+1e4f, 28)-14, 2)/14)*(ex < 9 || ez < 9)));
  int a = (int)floorf(p.x/7), b = (int)floorf(p.z/7); float k = rnd(a, b, 80);
  if ((ex < 5 || ez < 5) && k > .55f && fabsf(fmodf(p.x+7e4f, 7)-3.5f) < .9f && fabsf(fmodf(p.z+7e4f, 7)-3.5f) < .9f) c = add(c, k > .78f ? v3(5, 4.4f, 3.4f) : v3(4, .25f, .12f));
  return c;
}

/* ---------------- film ---------------- */
static float curve(float x) { x *= .72f; return cl((x*(2.51f*x+.03f))/(x*(2.43f*x+.59f)+.14f)); }
#define LOW -10.f
#define FIELD 52.f

int main(int argc, char **argv) {
  int W = argc > 2 ? atoi(argv[2]) : 2048, H = (int)(W*FIELD/360/8+.5f)*8, SS = argc > 4 ? atoi(argv[4]) : 3; DUSK = argc > 1 && !strcmp(argv[1], "dusk");
  set_mood(DUSK); make_volume(); make_city();
  int w = W/2, h = H/2; V *S = malloc(sizeof(V)*w*h), *out = malloc(sizeof(V)*W*H);
  #pragma omp parallel for schedule(dynamic, 4)
  for (int j = 0; j < h; j++) for (int i = 0; i < w; i++) {
    V acc = {0, 0, 0};
    for (int q = 0; q < 2; q++) { float az = ((i+.25f+.5f*q)/w-.5f)*6.2831853f, e = LOW+FIELD*(j+.25f+.5f*q)/h, el = e*.0174533f; V d = v3(sinf(az)*cosf(el), sinf(el), -cosf(az)*cosf(el));
      V a = sky(d); if (e > -.5f) a = mix3(clouds(d, a, rnd(i, j, 60+q)), a, ss(30, 41, e)); acc = add(acc, mul(a, .5f)); }
    S[j*w+i] = acc;
  }
  V eye = v3(0, 1.2f, 0);
  #pragma omp parallel for schedule(dynamic, 2)
  for (int j = 0; j < H; j++) for (int i = 0; i < W; i++) {
    V acc = {0, 0, 0};
    for (int k = 0; k < SS*SS; k++) {
      float X = i+(k%SS+.5f)/SS, Y = j+(k/SS+.5f)/SS, az = (X/W-.5f)*6.2831853f, e = LOW+FIELD*Y/H, el = e*.0174533f;
      V d = v3(sinf(az)*cosf(el), sinf(el), -cosf(az)*cosf(el)), o = unrot(eye), r = unrot(d), c; Hit q; float ground = d.y < 0 ? -(STREET+eye.y)/d.y : 1e9f;
      /* wooded hills behind the last houses */
      float hill = 1.1f + 2.6f*fbm(sinf(az)*3+5, cosf(az)*3+5, 6);
      if (trace(o, r, fminf(ground, 7000), 0, &q)) c = air(shade(o, r, q, 0, 0), d, q.t, eye.y);
      else if (ground < 7000) c = air(street(o, r, ground), d, ground, eye.y);
      else if (e < hill) c = air(mul(M.amb, .06f), d, 7600, eye.y);
      else {
        float u = X/W*w-.5f, y = fmaxf(0, fminf(Y/H*h-.5f, h-1.001f)); int a = (int)floorf(u), b = (int)y; float fu = u-a, fv = y-b; int A = (a+w)%w, B = (a+1)%w, D = b+1 < h ? b+1 : b;
        c = mix3(mix3(S[b*w+A], S[b*w+B], fu), mix3(S[D*w+A], S[D*w+B], fu), fv); c = add(c, mul(M.glow, 5*M.disk*ss(.99991f, .99996f, dot(d, M.sun)))); c = air(c, d, 9000, eye.y);
      }
      float m = fmaxf(c.x, fmaxf(c.y, c.z)); if (m > 9) c = mul(c, 9/m);
      acc = add(acc, c);
    }
    out[j*W+i] = mul(acc, 1.f/(SS*SS));
  }
  /* bloom: bright parts, blurred twice as wide each time */
  for (int pass = 0; pass < 3; pass++) {
    float sg = W/8192.f*(float[]){3, 11, 40}[pass]; int R = (int)(sg*2.5f)+1; V *t1 = calloc((size_t)W*H, sizeof(V)), *t2 = calloc((size_t)W*H, sizeof(V)); float *kw = malloc(sizeof(float)*(2*R+1)), sum = 0;
    for (int k = -R; k <= R; k++) sum += kw[k+R] = expf(-k*k/(2*sg*sg));
    #pragma omp parallel for
    for (int j = 0; j < H; j++) for (int i = 0; i < W; i++) { V a = {0,0,0}; for (int k = -R; k <= R; k++) { V c = out[j*W+(i+k+W)%W]; float m = fmaxf(c.x, fmaxf(c.y, c.z)), b = fmaxf(0, m-1.3f)/fmaxf(m, 1e-3f); a = add(a, mul(c, b*kw[k+R]/sum)); } t1[j*W+i] = a; }
    #pragma omp parallel for
    for (int j = 0; j < H; j++) for (int i = 0; i < W; i++) { V a = {0,0,0}; for (int k = -R; k <= R; k++) { int y = j+k; y = y < 0 ? 0 : y >= H ? H-1 : y; a = add(a, mul(t1[y*W+i], kw[k+R]/sum)); } t2[j*W+i] = a; }
    #pragma omp parallel for
    for (int k = 0; k < W*H; k++) out[k] = add(out[k], mul(t2[k], (float[]){.35f, .30f, .25f}[pass]));
    free(t1); free(t2); free(kw);
  }
  FILE *fp = fopen(argc > 3 ? argv[3] : "backdrop.ppm", "wb"); fprintf(fp, "P6\n%d %d\n255\n", W, H);
  unsigned char *b = malloc((size_t)W*H*3);
  for (int j = 0; j < H; j++) for (int i = 0; i < W; i++) { V c = out[(H-1-j)*W+i]; float v[3] = {c.x, c.y, c.z};
    for (int k = 0; k < 3; k++) { float x = powf(curve(v[k]*M.expo), 1/2.2f)*255 + rnd(j*W+i, k, 9); b[((size_t)j*W+i)*3+k] = x > 255 ? 255 : (unsigned char)x; } }
  fwrite(b, 3, (size_t)W*H, fp); fclose(fp); return 0;
}

import { LAMPS, LX, LZ, RIM } from './place';
import { NODES, WORMS } from './worms';

export const noiseGLSL = /* glsl */ `
float hash1(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec2 hash2(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash1(i),hash1(i+vec2(1,0)),f.x),mix(hash1(i+vec2(0,1)),hash1(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=mat2(1.6,1.2,-1.2,1.6)*p+3.1; a*=.5; } return s; }
`;

/** Light, shared by everything: the lamps the worms wear one by one, a lamp in a window far on the left, and a blue winter sky. */
export const lightGLSL = /* glsl */ `
#define NB ${LAMPS}
uniform vec3 uBP[NB];
uniform vec3 uBC[NB];
uniform sampler2D uPack, uTop, uVis;
uniform vec3 uKeyDir, uKeyCol, uSky, uGlowSum;
uniform float uTime;
const vec2 BOX = vec2(${LX.toFixed(1)}, ${LZ.toFixed(1)});
const float RIM = ${RIM.toFixed(3)};

vec2 boxUV(vec2 xz){ return xz/BOX+.5; }
float inside(vec2 uv){ vec2 a=abs(uv-.5); return step(max(a.x,a.y),.5); }
float blockers(vec2 xz){ vec2 uv=boxUV(xz); if(inside(uv)<.5) return -9.;
  return max(textureLod(uPack,uv,0.).r, textureLod(uTop,uv,0.).r); }

// The window is low, so a dune throws a long shadow; its edge gets softer the farther it falls.
float keyShadow(vec3 p, float dither){
  float s=1., t=.035+.012*dither;
  for(int i=0;i<33;i++){
    vec3 q=p+uKeyDir*t;
    if(q.y>4.) break;
    s=min(s,.5+(q.y-blockers(q.xz))/(t*.13+.012));
    if(s<0.) break;
    t*=1.16;
  }
  // The boards.
  vec2 e=(sign(uKeyDir.xz)*BOX*.5-p.xz)/uKeyDir.xz;
  float w=min(e.x,e.y);
  if(w>0.) s=min(s,.5+(p.y+uKeyDir.y*w-RIM-.05)/(w*.1+.02));
  s=clamp(s,0.,1.);
  return s*s*(3.-2.*s);
}

float ggx(vec3 n, vec3 v, vec3 l, float rough){
  vec3 h=normalize(v+l); float a=rough*rough, a2=a*a;
  float nh=max(dot(n,h),0.), d=nh*nh*(a2-1.)+1.;
  float k=a*.5, nv=max(dot(n,v),.02), nl=max(dot(n,l),0.);
  float f=.04+.96*pow(1.-max(dot(v,h),0.),5.);
  return a2/(3.1416*d*d)*f*nl/(4.*(nv*(1.-k)+k)*(nl*(1.-k)+k));
}

// wrap: how far light creeps around, for sand and snow, which let some through.
vec3 bulbLight(vec3 p, vec3 n, vec3 v, vec3 albedo, float rough, float wrap, bool seen){
  vec3 dif=vec3(0.), spe=vec3(0.);
  vec2 uv=clamp(boxUV(p.xz),vec2(.004),vec2(.996));
  vec4 vis=vec4(1.);
  for(int i=0;i<NB;i++){
    int k=i&3;
    if(seen && k==0){ int t=i>>2; vis=textureLod(uVis,(uv+vec2(t&3,t>>2))/vec2(4.,3.),0.); }
    vec3 d=uBP[i]-p; float r2=dot(d,d);
    if(max(uBC[i].r,max(uBC[i].g,uBC[i].b))<.0015*r2+1e-5) continue; // buried, or too far to matter
    vec3 l=d*inversesqrt(r2);
    float nl=max((dot(n,l)+wrap)/(1.+wrap),0.);
    float a=vis[k]/(r2+.03);
    dif+=uBC[i]*(a*nl);
    spe+=uBC[i]*(a*ggx(n,v,l,rough));
  }
  return dif*albedo+spe*3.;
}

vec3 dither3(vec2 f){ return fract(52.9829189*fract(dot(f,vec2(.06711056,.00583715))))*vec3(1.); }
`;

export const quadVert = /* glsl */ `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`;

// ---------------------------------------------------------------- the sand itself

export const stampVert = /* glsl */ `
attribute vec4 aAt;   // x z radius, height of the worm's axis above the ground
attribute vec4 aWhat; // lift, dig, churn, spice
varying vec2 vP; varying vec4 vWhat; varying float vY;
void main(){ vP=position.xy*3.; vWhat=aWhat; vY=aAt.w/aAt.z;
  vec2 xz=aAt.xy+position.xy*3.*aAt.z;
  gl_Position=vec4(xz/vec2(${LX / 2}.,${LZ / 2}.),0.,1.); }`;
export const stampFrag = /* glsl */ `
varying vec2 vP; varying vec4 vWhat; varying float vY;
void main(){ float d=length(vP);
  float mound=exp(-d*d*.75), collar=exp(-(d-1.3)*(d-1.3)*5.);
  float out01=smoothstep(-.9,.3,vY);
  float lift=vWhat.x*mix(mound,collar*.55,out01);
  gl_FragColor=vec4(lift, vWhat.y*exp(-d*d*1.6), vWhat.z*exp(-d*d*.5), vWhat.w*exp(-d*d*.8)); }`;

export const sandFrag = /* glsl */ `
precision highp float;
uniform sampler2D uState, uBase, uForce;
uniform float uDt, uFirst, uTone, uHeat, uShake, uTime;
uniform vec2 uMode, uSize;
varying vec2 vUv;
${noiseGLSL}
const float CELL=${(LX / 768).toFixed(8)};
float H(ivec2 c){ c=clamp(c,ivec2(0),ivec2(uSize)-1); return texelFetch(uState,c,0).r+texelFetch(uBase,c,0).r; }
float slide(float d,float t){ return sign(d)*max(abs(d)-t,0.); }
void main(){
  ivec2 c=ivec2(gl_FragCoord.xy);
  vec4 s=texelFetch(uState,c,0);
  float h=H(c);
  // Sand slides where it is steeper than it can bear, about 33 degrees, and less when it is shaken.
  float T=CELL*.64*(1.-.35*uShake), D=T*1.4142, flow=0.;
  flow+=.10*(slide(H(c+ivec2(1,0))-h,T)+slide(H(c-ivec2(1,0))-h,T)+slide(H(c+ivec2(0,1))-h,T)+slide(H(c-ivec2(0,1))-h,T));
  flow+=.06*(slide(H(c+ivec2(1,1))-h,D)+slide(H(c-ivec2(1,1))-h,D)+slide(H(c+ivec2(1,-1))-h,D)+slide(H(c+ivec2(-1,1))-h,D));
  s.r+=flow;
  // Where it moves, it also evens out.
  float even=H(c+ivec2(1,0))+H(c-ivec2(1,0))+H(c+ivec2(0,1))+H(c-ivec2(0,1))-4.*h;
  s.r+=even*(.01+.09*smoothstep(0.,2e-4,abs(flow)+abs(even)*.02));
  if(uFirst>.5){
    vec4 f=textureLod(uForce,vUv,0.);
    s.r=max(s.r,mix(s.r,f.r,1.-exp(-uDt*14.)));
    s.r-=f.g*uDt*max(0.,s.r+.3);
    // A held note stands in the box as a wave, and sand walks to where the wave is still: Chladni's figures.
    vec2 q=vUv*3.14159265;
    float w=cos(uMode.x*q.x)*cos(uMode.y*q.y)-cos(uMode.y*q.x)*cos(uMode.x*q.y);
    float goal=.085*(exp(-w*w*14.)-.32)*smoothstep(0.,.25,uTone);
    s.r+=(goal-s.r)*(1.-exp(-uDt*(.025+uTone*1.1)));
    // Spice comes up where a worm has been.
    vec4 e=texelFetch(uState,clamp(c+ivec2(1,0),ivec2(0),ivec2(uSize)-1),0)+texelFetch(uState,max(c-ivec2(1,0),ivec2(0)),0)
          +texelFetch(uState,clamp(c+ivec2(0,1),ivec2(0),ivec2(uSize)-1),0)+texelFetch(uState,max(c-ivec2(0,1),ivec2(0)),0);
    s.g=mix(s.g,e.g*.25,.02);
    s.g=clamp(s.g*exp(-uDt*.035)+f.a*uDt,0.,1.);
    s.b=max(mix(s.b,e.b*.25,.03)*exp(-uDt*.09),clamp(f.b,0.,1.));
    // Snow settles while it is quiet, and goes when there is singing.
    float patchy=smoothstep(.50,.80,fbm(vUv*vec2(9.,6.)+2.));
    s.a+=uDt*(.006*patchy*(1.-s.b)-.05*uHeat*(.4+s.a));
    s.a=clamp(s.a-s.b*uDt*2.-abs(flow)*60.,0.,patchy*.75);
  }
  gl_FragColor=s;
}`;

export const packFrag = /* glsl */ `
precision highp float;
uniform sampler2D uState, uBase; varying vec2 vUv;
void main(){ vec4 s=texture(uState,vUv); gl_FragColor=vec4(s.r+texture(uBase,vUv).r,s.gba); }`;

/** For every place on the sand and every bulb: does one see the other? Four bulbs per tile, twelve tiles. */
export const visFrag = /* glsl */ `
precision highp float;
uniform sampler2D uPack; uniform vec3 uBP[${LAMPS}]; varying vec2 vUv;
const vec2 BOX=vec2(${LX}.,${LZ}.);
float see(vec3 p, vec3 b, float j){
  vec3 d=b-p; float s=1.;
  for(int i=0;i<13;i++){
    float t=(float(i)+.35+.5*j)/13.; t=t*t*.35+t*.62;
    vec3 q=p+d*t; vec2 uv=q.xz/BOX+.5;
    float h=textureLod(uPack,uv,0.).r;
    if(abs(uv.x-.5)>.5||abs(uv.y-.5)>.5) h=${RIM.toFixed(3)};
    s=min(s,.6+(q.y-h)/(.012+.10*t*(1.-t)*length(d)));
  }
  return smoothstep(0.,1.,s);
}
void main(){
  vec2 g=vUv*vec2(4.,3.); ivec2 t=ivec2(g); vec2 uv=fract(g);
  vec3 p=vec3((uv.x-.5)*BOX.x,textureLod(uPack,uv,0.).r+.025,(uv.y-.5)*BOX.y);
  float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  int o=(t.y*4+t.x)*4;
  gl_FragColor=vec4(see(p,uBP[o],j),see(p,uBP[o+1],j),see(p,uBP[o+2],j),see(p,uBP[o+3],j));
}`;

export const groundVert = /* glsl */ `
uniform sampler2D uPack; varying vec3 vP;
void main(){ vec2 uv=position.xy+.5; float h=textureLod(uPack,clamp(uv,vec2(.002),vec2(.998)),0.).r;
  vP=vec3(position.x*${LX}.,h,position.y*${LZ}.); gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.); }`;

export const groundFrag = /* glsl */ `
precision highp float;
${noiseGLSL}${lightGLSL}
uniform sampler2D uRipple; uniform vec3 uSpice; uniform float uSpark, uShake; uniform vec4 uUnder[NB];
varying vec3 vP;
void main(){
  vec3 p=vP; vec2 uv=boxUV(p.xz); vec3 v=normalize(cameraPosition-p); float far=length(cameraPosition-p);
  vec2 e=vec2(${(1 / 768).toFixed(8)},${(1 / 512).toFixed(8)});
  vec4 c=texture(uPack,uv);
  float hx=texture(uPack,uv+vec2(e.x,0)).r-texture(uPack,uv-vec2(e.x,0)).r;
  float hz=texture(uPack,uv+vec2(0,e.y)).r-texture(uPack,uv-vec2(0,e.y)).r;
  vec3 n=normalize(vec3(-hx,${((2 * LX) / 768).toFixed(6)},-hz));
  float spice=c.g, churn=c.b, snow=c.a;
  float px=length(fwidth(p.xz));

  // Wind ripples, wiped away where the sand has been turned over; there it is lumpy instead.
  vec2 w=p.xz+.12*vec2(vnoise(p.xz*1.3),vnoise(p.xz*1.3+9.));
  vec2 r1=texture(uRipple,mat2(.36,.93,-.93,.36)*w*.42).xy*2.-1.;
  vec2 r2=texture(uRipple,mat2(.36,.93,-.93,.36)*w*1.13+.37).xy*2.-1.;
  vec2 rip=(r1*.75+r2*.45)*(1.-.85*churn)*smoothstep(.35,.95,n.y)*(1.-.6*uShake);
  n=normalize(n+vec3(rip.x*.36+rip.y*.93,0.,-rip.x*.93+rip.y*.36)*.55);
  float q=36.; vec2 lp=p.xz*q; float l0=vnoise(lp)+.5*vnoise(lp*2.3);
  vec2 lump=vec2(vnoise(lp+vec2(.4,0))+.5*vnoise((lp+vec2(.4,0))*2.3)-l0,vnoise(lp+vec2(0,.4))+.5*vnoise((lp+vec2(0,.4))*2.3)-l0);
  n=normalize(n-vec3(lump.x,0.,lump.y)*(.16+.75*churn)*smoothstep(.06,.01,px));

  // Grains.
  vec2 gp=p.xz*150.; vec2 cell=floor(gp); vec2 h=hash2(cell); float fine=smoothstep(.016,.003,px);
  vec3 gn=normalize(n+vec3(h.x-.5,0.,h.y-.5)*.75*fine);
  float tone=mix(1.,.72+.56*h.x,fine*.8)*(.86+.28*fbm(p.xz*2.2));
  vec3 alb=mix(vec3(.50,.300,.150),vec3(.60,.395,.225),fbm(p.xz*.9+4.))*tone;
  alb*=mix(1.,.80,churn);
  float veins=pow(smoothstep(.45,.95,fbm(p.xz*vec2(1.1,1.7)+vec2(uTime*.01,0.))),1.5)*.35;
  float sp=clamp(spice+veins,0.,1.);
  alb=mix(alb,vec3(.55,.18,.05)*tone,sp*.65);
  float cover=smoothstep(.12,.4,snow*(.75+.5*vnoise(p.xz*24.)))*smoothstep(.7,.93,n.y);
  alb=mix(alb,vec3(.80,.86,.95),cover);
  float rough=mix(.82,.6,cover);

  float hollow=textureLod(uPack,uv,4.5).r*.6+textureLod(uPack,uv,6.).r*.4-c.r;
  float ao=clamp(1.-hollow*1.5,.35,1.15);
  float body=textureLod(uTop,uv,3.).r; ao*=1.-.45*smoothstep(-.1,.25,body-c.r);
  float j=dither3(gl_FragCoord.xy).x;
  float key=keyShadow(p+vec3(0,.012,0),j)*max((dot(gn,uKeyDir)+.08)/1.08,0.);
  vec3 col=alb*(uSky*(.55+.45*n.y)*ao+uKeyCol*key+uGlowSum*.035*ao);
  col+=bulbLight(p,gn,v,alb,rough,.12,true)*mix(1.,ao,.6);

  // Quartz: one grain in many happens to face just the right way.
  vec2 h3=hash2(cell+floor(cameraPosition.xz*22.+cameraPosition.y*13.)*.37);
  col+=step(.9972,h3.x)*fine*(uGlowSum*.9+uKeyCol*key*5.)*(1.-cover);

  // Spice glows: each grain when the sound happens to call it.
  float tw=.5+.5*sin(uTime*(3.+9.*h.y)+h.x*44.);
  float big=.12+.45*vnoise(p.xz*1.7+uTime*vec2(.35,.2))*(.5+.5*vnoise(p.xz*4.-uTime*.3));
  float grain=mix(.22,step(.80-.25*uSpark,h.y)*(.35+2.8*tw),fine);
  col+=uSpice*sp*sp*(grain*(.25+2.6*big)+.10*big)*(1.-cover);
  // Lights under the sand: thin sand lets them through, grain by grain.
  vec3 under=vec3(0.);
  for(int i=0;i<NB;i++){ vec2 d=p.xz-uBP[i].xz; float e2=dot(d,d)*uUnder[i].w; if(e2<7.) under+=uUnder[i].rgb*exp(-e2); }
  col+=under*vec3(1.,.72,.5)*(.55+.9*tone*h.x*fine+.45*(1.-fine))*(.7+.6*vnoise(p.xz*9.))*(1.-.4*cover);
  gl_FragColor=vec4(col,1.);
}`;

// ---------------------------------------------------------------- worms

/** Where the skin is: shared by the skin itself and by the string of lights wound around it. */
const bodyGLSL = /* glsl */ `
uniform sampler2D uSpine, uFrame, uHist; uniform vec4 uWorm[${WORMS}]; // length radius open level
uniform float uTime, uSince;
const float SPAN=${(NODES - 1).toFixed(1)};
vec3 at(int n,int w){ return texelFetch(uSpine,ivec2(clamp(n,0,${NODES - 1}),w),0).xyz; }
void spine(float a, float L, int w, out vec3 c, out vec3 T, out vec3 N, out vec3 B){
  float f=max(a/L*SPAN,-6.); int i=int(floor(clamp(f,0.,SPAN-1.))); float u=f-float(i), s=clamp(u,0.,1.);
  vec3 p0=at(i-1,w),p1=at(i,w),p2=at(i+1,w),p3=at(i+2,w);
  c=.5*(2.*p1+(p2-p0)*s+(2.*p0-5.*p1+4.*p2-p3)*s*s+(3.*p1-p0-3.*p2+p3)*s*s*s);
  vec3 d=.5*((p2-p0)+2.*(2.*p0-5.*p1+4.*p2-p3)*s+3.*(3.*p1-p0-3.*p2+p3)*s*s);
  T=-normalize(d+vec3(0.,-1e-6,0.)); if(u<0.) c+=T*(-f/SPAN*L);
  N=mix(texelFetch(uFrame,ivec2(i,w),0).xyz,texelFetch(uFrame,ivec2(i+1,w),0).xyz,s);
  N=normalize(N-T*dot(N,T)); B=cross(T,N);
}
float girth(float a, float R, float L, float open){
  float q=a/L, tail=sqrt(clamp((1.-q)*1.9,0.,1.)); tail=min(mix(tail,1.,smoothstep(.45,.1,q)),1.);
  return R*tail*(1.+.05*open*smoothstep(3.,0.,a/R));
}
// What the worm heard a moment ago is now that much farther down its back. In the first rows: its own light, and how much
// the body swells; in the others: the flash of the beat, and whose turn it is, the odd bulbs or the even ones.
// The beat runs down three times as fast as the notes, and the rest of the light makes way for it.
vec4 past(float a, float L, float row){ return texture(uHist,vec2((a/L*(row>${WORMS - 1}.5?14.:44.)+uSince+.5)/64.,(row+.5)/${WORMS * 2}.)); }
float swell(float a, float L, int w){ return 1.+.17*past(a,L,float(w)).g*smoothstep(0.,.12,a/L)*smoothstep(1.,.7,a/L); }
`;
/** The string: one bulb every so often, on a spiral. Lengths in radii. */
const stringGLSL = /* glsl */ `
const float STEP=.62, FIRST=1.25, TURN=1.05;
vec3 tint(vec3 c, float k){ float h=fract(k*.618); return h<.25?mix(c,vec3(1.,.60,.28),.7):c; }
vec3 lit(float a, float L, int w, vec3 dye, float k){
  vec4 flash=past(a,L,float(w+${WORMS})); float turn=.5+.5*flash.a*(mod(k,2.)*2.-1.);
  return tint(dye,k)*past(a,L,float(w)).r*(1.-.8*min(1.,dot(flash.rgb,vec3(.6))))+flash.rgb*mix(.12,1.6,turn);
}
`;


export const wormVert = (top: boolean): string => /* glsl */ `
precision highp float; precision highp int;
attribute vec4 aSkin; // along, angle, kind (0 skin, 1 tooth), extra
attribute float aWorm;
varying vec3 vP, vN, vT; varying vec4 vS; varying vec4 vW;
${noiseGLSL}${bodyGLSL}
void main(){
  int w=int(aWorm+.5); vec4 W=uWorm[w]; float L=W.x,R=W.y,open=W.z,lev=W.w;
  float a, r, dr=0., kind=aSkin.z, th=aSkin.y, m=R*mix(.16,.97,open), inn=0.;
  if(kind<.5){
    float t=aSkin.x;
    if(t<.8){
      float q=1.-t/.8; a=L*pow(q,1.45);
      float nose=clamp(a/(R*1.9),0.,1.); float lip=sqrt(1.-(1.-nose)*(1.-nose));
      r=mix(m,girth(a,R,L,open),lip);
      dr=nose<1.?(R-m)*(1.-nose)/max(lip,.12)/(R*1.9):-.02;
      // Rings, and a swallow that runs down the body with the sound.
      float x=a/(R*.52); float f=fract(x);
      r*=1.+.045*(smoothstep(0.,.2,f)*smoothstep(1.,.75,f)-.6)*lip; r*=swell(a,L,w);
    } else {
      float k=(t-.8)/.2; a=k*k*R*3.2; r=m*sqrt(max(0.,1.-pow(k,3.)))*(1.-.12*k); dr=-.9; inn=.08+k;
    }
    // Three lips.
    float edge=exp(-a/(R*.55)); a-=edge*R*((.10+.22*open)*cos(3.*th)); r*=1.+edge*(.10+.12*open)*cos(3.*th);
  } else {
    float row=aSkin.x, tau=aSkin.w;
    float a0=(.06+row*1.5)*R; float len=(.34+.2*hash1(vec2(th*7.,row)))*mix(.5,1.,open);
    a=a0-tau*len*R*.75*(1.-row*.5); r=m*(.97-.10*row)-tau*tau*len*m*.82;
    inn=2.+tau;
  }
  vec3 c,T,N,B; spine(a,L,w,c,T,N,B);
  vec3 rad=cos(th)*N+sin(th)*B;
  vP=c+rad*r;
  vN=inn>0.?normalize(-rad+T*.35):normalize(rad+T*dr);
  if(kind>.5){ vec3 sd=cross(T,rad); float wd=R*.030*(1.-aSkin.w*.92); vP+=sd*wd*sign(position.x); vN=normalize(-rad*.6+T*.5+sd*position.x*.6); }
  vT=T; vS=vec4(a/R,th,inn,R); vW=vec4(lev,open,aWorm,a);
  ${top ? `gl_Position=vec4(vP.x/${LX / 2}.,vP.z/${LZ / 2}.,-vP.y*.1,1.);` : 'gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.);'}
}`;
export const wormTopFrag = /* glsl */ `varying vec3 vP; void main(){ gl_FragColor=vec4(vP.y,0.,0.,1.); }`;

export const wormFrag = /* glsl */ `
precision highp float;
${noiseGLSL}${lightGLSL}
uniform vec3 uSpice, uDye[${WORMS}]; ${bodyGLSL.replace('uniform float uTime, uSince;', 'uniform float uSince;')}${stringGLSL}
varying vec3 vP, vN, vT; varying vec4 vS; varying vec4 vW;
// Noise that closes around the body: n cells to a turn.
float pn(float x, float turn, float n){ float y=turn*n; vec2 i=vec2(floor(x),floor(y)), f=vec2(x,y)-i; f=f*f*(3.-2.*f);
  float a=mod(i.y,n)+n*3., b=mod(i.y+1.,n)+n*3.;
  return mix(mix(hash1(vec2(i.x,a)),hash1(vec2(i.x+1.,a)),f.x),mix(hash1(vec2(i.x,b)),hash1(vec2(i.x+1.,b)),f.x),f.y); }
// Height of the hide, in radii: rings, plates between them that do not line up, wrinkles across, pits. s = along, turn.
float hide(vec2 s){
  float x=s.x/.52+.18*(pn(s.x*2.,s.y,16.)-.5); float ring=floor(x), f=fract(x);
  float h=.055*smoothstep(0.,.16,f)*smoothstep(1.,.86,f);
  float y=s.y*11.+hash1(vec2(ring,3.))*7.+.22*(pn(s.x*3.,s.y,22.)-.5);
  float g=abs(fract(y)-.5)*2.;
  h-=.035*smoothstep(.80,1.,g)*smoothstep(.0,.2,f);
  h+=.016*pn(s.x*5.,s.y,88.)+.010*pn(s.x*11.,s.y,170.)+.014*pn(s.x*26.,s.y,56.);
  h-=.018*smoothstep(.62,.9,pn(s.x*17.,s.y,107.));
  return h;
}
void main(){
  vec3 v=normalize(cameraPosition-vP); vec3 n=normalize(vN); vec3 T=normalize(vT); float R=vS.w;
  vec2 ground=boxUV(vP.xz); float g=textureLod(uPack,ground,0.).r, up=(vP.y-g)/R;
  float j=dither3(gl_FragCoord.xy).x;
  vec3 col;
  if(vS.z<.5 && vS.z<.079){
    vec2 s=vec2(vS.x,vS.y/6.2831853);
    float e=max(.012,fwidth(s.x)*.7);
    float h=hide(s), hx=hide(s+vec2(e,0.)), hy=hide(s+vec2(0.,e/6.2831853));
    vec3 S=normalize(cross(T,n));
    float detail=smoothstep(.30,.03,fwidth(s.x));
    n=normalize(n+(T*(hx-h)-S*(hy-h))/e*1.25*detail);
    if(dot(n,v)<0.) n=normalize(n-v*dot(n,v)*1.05);
    float low=smoothstep(.045,.0,h);
    vec3 alb=mix(vec3(.255,.185,.135),vec3(.14,.10,.078),pn(s.x*2.+vW.z*7.,s.y,9.));
    alb*=.65+.6*pn(s.x*30.,s.y,190.);
    // Sand stays in the folds and on the back, and near the ground there is more of it.
    float dust=clamp(low*.28+smoothstep(.35,1.,n.y)*.55*pn(s.x*6.,s.y,48.)+smoothstep(.7,0.,up)*.6,0.,1.);
    alb=mix(alb,vec3(.47,.31,.18),dust*.8);
    float ao=mix(1.,.30,low)*mix(.35,1.,smoothstep(-.1,1.1,up));
    float key=keyShadow(vP+n*.05*R+vec3(0.,.02,0.),j)*max(dot(n,uKeyDir),0.);
    col=alb*(uSky*(.55+.45*n.y)*ao+uKeyCol*key*mix(1.,ao,.5)+uGlowSum*(.045+.05*max(-n.y,0.))*ao*vec3(1.,.72,.5));
    col+=bulbLight(vP,n,v,alb,mix(.52,.85,dust),.05,false)*ao;
    // Its own lights on its own hide.
    float k0=floor((vS.x-FIRST)/STEP+.5); int me=int(vW.z+.5); float L=uWorm[me].x; vec3 own=vec3(0.);
    for(int i=-3;i<=3;i++){ float k=k0+float(i), at_=FIRST+k*STEP; if(k<0.||at_*R>L*.8) continue;
      float dt=mod(vS.y-k*TURN+3.14159,6.28318)-3.14159; vec2 d=vec2(vS.x-at_,dt); float d2=dot(d,d)+.045;
      own+=lit(at_*R,L,me,uDye[me],k)*(.045/d2)*exp(-d2*.55); }
    col+=alb*own*7.*(.35+.65*clamp(1.-low*.7,0.,1.));
    float rim=pow(1.-max(dot(n,v),0.),4.); col+=rim*uSky*.5*ao;
  } else {
    // Inside: baleen, and the light of the spice it has been eating.
    bool tooth=vS.z>1.5; float deep=tooth?clamp(vS.x*.62,0.,1.):clamp(vS.x/2.4,0.,1.);
    if(dot(n,v)<0.) n=-n;
    vec3 alb=tooth?mix(vec3(.30,.20,.13),vec3(.66,.55,.40),clamp(vS.z-2.,0.,1.)):vec3(.16,.075,.055)*(.6+.8*fbm(vec2(vS.y*9.,vS.x*4.)));
    float ao=mix(1.,.04,smoothstep(.02,.62,deep));
    col=alb*(uSky*.5*ao+uGlowSum*.05*ao)+bulbLight(vP,n,v,alb,.45,.25,false)*ao;
    float gl=vW.x*vW.y; col+=alb*uSpice*gl*(tooth?1.2:1.6)*deep*deep*1.6;
    if(!tooth) col+=uSpice*gl*.30*smoothstep(.45,1.,deep);
  }
  gl_FragColor=vec4(col,1.);
}`;

// ---------------------------------------------------------------- everything that is not sand

export const plainVert = /* glsl */ `
varying vec3 vP, vN, vL; attribute float aKind; varying float vKind;
void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vL=position; vN=normalize(mat3(modelMatrix)*normal); vKind=aKind;
  gl_Position=projectionMatrix*viewMatrix*w; }`;

const skyGLSL = /* glsl */ `
uniform sampler2D uPhoto; uniform float uTurn;
vec3 night(vec3 d, float lod){
  vec2 uv=vec2(atan(d.z,d.x)/6.2831853+.5+uTurn,acos(clamp(-d.y,-1.,1.))/3.14159265);
  vec3 c=textureLod(uPhoto,uv,lod).rgb; float l=dot(c,vec3(.25,.5,.25));
  c=mix(vec3(l),c,.5); return pow(c,vec3(1.7))*vec3(.065,.105,.20);
}`;

export const skyVert = /* glsl */ `varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.); gl_Position=p.xyww; }`;
export const skyFrag = /* glsl */ `varying vec3 vD; ${skyGLSL} void main(){ gl_FragColor=vec4(night(normalize(vD),0.),1.); }`;

export const woodFrag = /* glsl */ `
precision highp float; ${noiseGLSL}${lightGLSL}
uniform sampler2D uWood, uWoodN; varying vec3 vP, vN, vL;
void main(){
  vec3 n=normalize(vN), v=normalize(cameraPosition-vP); vec3 a=abs(n);
  // Boards run along the longer way; the photograph is laid on from the side each face looks to.
  bool side=abs(vP.x)>${(LX / 2 - 0.02).toFixed(2)}&&abs(n.x)>abs(n.z)-.5&&abs(vP.z)<${(LZ / 2 + 0.01).toFixed(2)}; float along=side?vP.z:vP.x; float across=a.y>.6?(side?vP.x:vP.z):vP.y;
  float board=floor((vP.y+.5)/.63); vec2 uv=vec2(across*.42+board*.37+(side?.2:0.),along*.21+board*.31);
  vec3 alb=pow(texture(uWood,uv).rgb,vec3(2.2))*vec3(2.1,1.7,1.35); vec3 t=texture(uWoodN,uv).xyz*2.-1.;
  vec3 A=side?vec3(0,0,1):vec3(1,0,0); vec3 C=cross(A,n); C/=max(length(C),.001); n=normalize(n+C*t.x*.8+A*t.y*.8);
  float ao=smoothstep(${(-0.62).toFixed(2)},.3,vP.y)*.7+.3;
  bool in_=abs(vP.x)<${(LX / 2 + 0.02).toFixed(2)}&&abs(vP.z)<${(LZ / 2 + 0.02).toFixed(2)};
  if(in_){ float g=textureLod(uPack,clamp(boxUV(vP.xz),.004,.996),0.).r; float near=vP.y-g; ao*=smoothstep(-.05,.35,near)*.7+.3; alb=mix(alb,vec3(.45,.29,.16),smoothstep(.14,.0,near+.06*vnoise(vP.xz*20.))*.8); }
  float key=max(dot(n,uKeyDir),0.)*keyShadow(vP+n*.03,.5);
  vec3 col=alb*(uSky*(.55+.45*n.y)+uKeyCol*key+uGlowSum*.03)*ao+bulbLight(vP,n,v,alb,.6,.0,false)*ao;
  gl_FragColor=vec4(col,1.);
}`;

export const snowFrag = /* glsl */ `
precision highp float; ${noiseGLSL}${lightGLSL}${skyGLSL}
uniform sampler2D uSnowN; varying vec3 vP, vN;
void main(){
  vec3 n=normalize(vN), v=normalize(cameraPosition-vP); float px=length(fwidth(vP.xz));
  vec3 t=texture(uSnowN,vP.xz*.23+vP.y*.2).xyz*2.-1., t2=texture(uSnowN,vP.xz*.9).xyz*2.-1.;
  n=normalize(n+vec3(t.x,0.,-t.y)*.55+vec3(t2.x,0.,-t2.y)*.35);
  vec3 alb=vec3(.80,.86,.94);
  vec2 cell=floor(vP.xz*90.); vec2 h=hash2(cell+floor(cameraPosition.xz*15.)*.31); float fine=smoothstep(.03,.006,px);
  float box=max(abs(vP.x)-${LX / 2}.,abs(vP.z)-${LZ / 2}.); float ao=vP.y<.3?mix(.5,1.,smoothstep(.2,1.6,box)):1.;
  vec2 lee=vP.xz+uKeyDir.xz*(max(.8-vP.y,0.)/uKeyDir.y); // the shadow of the box on the snow
  float shade=vP.y<.3?smoothstep(-.1,.5,max(abs(lee.x)-${LX / 2}.2,abs(lee.y)-${LZ / 2}.2)):1.;
  float key=max((dot(n,uKeyDir)+.15)/1.15,0.)*mix(.15,1.,shade);
  vec3 col=alb*(uSky*(.6+.4*n.y)*ao*1.15+uKeyCol*key*.55*exp(-max(length(vP.xz)-9.,0.)*.09));
  col+=bulbLight(vP,n,v,alb,.55,.35,false);
  col+=step(.9965,h.x)*fine*(uGlowSum*.6+uKeyCol*key*1.5);
  float d=length(vP.xz); vec3 dir=normalize(vP-cameraPosition);
  col=mix(col,night(normalize(vec3(dir.x,-.05,dir.z)),4.)*1.1,smoothstep(13.,34.,d));
  gl_FragColor=vec4(col,1.);
}`;

export const bulbVert = /* glsl */ `
precision highp float; precision highp int; attribute vec2 aWho; uniform vec3 uDye[${WORMS}];
${bodyGLSL}${stringGLSL} varying vec3 vP, vN, vLive, vPaint; varying float vY;
void main(){ int w=int(aWho.x+.5); vec4 W=uWorm[w]; float R=W.y, a=(FIRST+aWho.y*STEP)*R, th=aWho.y*TURN;
  vec3 c,T,N,B; spine(a,W.x,w,c,T,N,B); vec3 rad=cos(th)*N+sin(th)*B, sd=cross(T,rad);
  float size=.030+.055*R; vec3 y=normalize(rad+T*.55*(fract(aWho.y*.37)-.5)), x=normalize(cross(y,sd)); mat3 m=mat3(x,y,cross(x,y));
  vY=position.y; vP=c+rad*(girth(a,R,W.x,W.z)*swell(a,W.x,w)*1.01)+m*position*size; vN=m*normal;
  vPaint=tint(uDye[w],aWho.y); vLive=lit(a,W.x,w,uDye[w],aWho.y);
  gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.); }`;
export const bulbFrag = /* glsl */ `
precision highp float; ${skyGLSL}
varying vec3 vP, vN, vLive, vPaint; varying float vY; uniform vec3 uKeyDir, uKeyCol, uSky;
void main(){ vec3 n=normalize(vN), v=normalize(cameraPosition-vP); float nv=max(dot(n,v),0.);
  float f=.04+.96*pow(1.-nv,5.); vec3 r=reflect(-v,n), col;
  if(vY<.35) col=vec3(.012,.03,.018)*(uSky*2.+uKeyCol*max(dot(n,uKeyDir),0.))+vLive*.15;
  else { float core=pow(nv,1.6); col=vPaint*(uSky*.5+uKeyCol*.12*max(dot(n,uKeyDir)+.3,0.)); col+=vLive*(.8+1.5*core)+vec3(dot(vLive,vec3(.33)))*core*core*.8; }
  col+=night(r,2.)*f*4.+uKeyCol*pow(max(dot(r,uKeyDir),0.),120.)*3.;
  gl_FragColor=vec4(col,1.); }`;

export const wireVert = /* glsl */ `
precision highp float; precision highp int; attribute float aWorm; ${bodyGLSL}${stringGLSL} varying vec3 vP, vN;
void main(){ int w=int(aWorm+.5); vec4 W=uWorm[w]; float R=W.y, last=W.x*.8/R; float x=min(FIRST+position.x*STEP,last), k=(x-FIRST)/STEP;
  float th=k*TURN, a=x*R; vec3 c,T,N,B; spine(a,W.x,w,c,T,N,B); vec3 rad=cos(th)*N+sin(th)*B, sd=cross(T,rad);
  vec3 go=normalize(T*-STEP+sd*TURN), side=cross(go,rad); vN=cos(position.y)*rad+sin(position.y)*side;
  vP=c+rad*(girth(a,R,W.x,W.z)*swell(a,W.x,w)*1.005+.004)+vN*(.0035+.012*R); gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.); }`;
export const wireFrag = /* glsl */ `
precision highp float; ${lightGLSL}
varying vec3 vP, vN; void main(){ vec3 n=normalize(vN), v=normalize(cameraPosition-vP); vec3 a=vec3(.018,.035,.022);
  gl_FragColor=vec4(a*(uSky+uKeyCol*max(dot(n,uKeyDir),0.))+bulbLight(vP,n,v,a,.4,0.,false)*.6,1.); }`;

export const farVert = /* glsl */ `attribute vec4 aFar; uniform float uTime, uPx, uLoud; varying vec3 vC;
void main(){ vec4 p=projectionMatrix*viewMatrix*vec4(position,1.); gl_Position=p; gl_PointSize=uPx*(26.+aFar.w*22.)*.5;
  vC=aFar.xyz*(.45+.35*sin(uTime*(.4+aFar.w)+aFar.w*40.)+.5*uLoud); }`;
export const farFrag = /* glsl */ `varying vec3 vC; void main(){ float d=length(gl_PointCoord-.5)*2.;
  float a=smoothstep(1.,.9,d)*(.75+.5*smoothstep(.6,.95,d)); gl_FragColor=vec4(vC*a*.16,1.); }`;

export const dustVert = /* glsl */ `
precision highp float; ${lightGLSL}
attribute vec4 aDust; // size, age 0..1, kind, seed
uniform float uPx; varying vec4 vC; varying vec3 vK;
void main(){
  vec4 p=viewMatrix*vec4(position,1.); gl_Position=projectionMatrix*p;
  bool puff=aDust.z>.5; float age=aDust.y;
  float size=aDust.x*(puff?.5+1.6*sqrt(age):1.);
  gl_PointSize=age>=1.?0.:max(puff?0.:1.3,uPx*size*projectionMatrix[1][1]/-p.z*540.);
  vec3 l=uSky*.8+uKeyCol*.45*keyShadow(position,.5);
  for(int i=0;i<NB;i++){ vec3 d=uBP[i]-position; l+=uBC[i]*.30/(dot(d,d)+.06); }
  vC=vec4(l*vec3(.55,.37,.22),puff?.20*(1.-age)*(1.-age)*smoothstep(0.,.08,age):1.); vK=vec3(aDust.z,aDust.w,age);
  if(age>=1.) gl_Position=vec4(2.,2.,2.,1.);
}`;
export const dustFrag = /* glsl */ `
precision highp float; ${noiseGLSL} varying vec4 vC; varying vec3 vK;
void main(){ vec2 q=gl_PointCoord-.5; float d=length(q)*2.; if(d>1.) discard;
  float a=vC.a; if(vK.x>.5) a*=smoothstep(1.,.1,d)*(.25+1.3*fbm(q*3.2+vK.y*30.+vK.z*.8));
  gl_FragColor=vec4(vC.rgb*a,a); }`;

export const flakeVert = /* glsl */ `
precision highp float; ${lightGLSL}
attribute vec4 aFlake; uniform float uPx, uFocus, uBlur, uWind; varying vec4 vC;
void main(){ float t=uTime*(.35+.3*aFlake.w); vec3 S=vec3(22.,8.,22.);
  vec3 p=aFlake.xyz*S; p.y-=t; p.x+=uWind+.35*sin(uTime*.6+aFlake.w*50.); p.z+=.3*cos(uTime*.5+aFlake.w*80.);
  p=mod(p+S*.5,S)-S*.5; p.y+=3.4;
  vec4 c=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*c; float z=max(-c.z,.1);
  float sharp=.022*(.6+.8*aFlake.w)*projectionMatrix[1][1]/z*540.; float blur=uBlur*abs(1./z-1./uFocus)*2.;
  float s=max(sharp,1.2)+min(blur,70.); gl_PointSize=uPx*s; float k=max(sharp,1.2)/s;
  vec3 l=uSky*1.6+uKeyCol*.35; for(int i=0;i<NB;i++){ vec3 d=uBP[i]-p; l+=uBC[i]*.35/(dot(d,d)+.1); }
  // Over the warm sand it does not last.
  float warm=(abs(p.x)<6.&&abs(p.z)<4.)?smoothstep(.7,1.7,p.y):1.;
  vC=vec4(l,k*k*1.6*warm*smoothstep(1.2,3.,z)); if(p.y<-.45) gl_Position=vec4(2.,2.,2.,1.); }`;
export const flakeFrag = /* glsl */ `varying vec4 vC; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=smoothstep(1.,.6,d)*min(vC.a,1.); gl_FragColor=vec4(vC.rgb*a,a); }`;

export const caneFrag = /* glsl */ `
precision highp float; ${noiseGLSL}${lightGLSL} varying vec3 vP, vN, vL; varying float vKind;
void main(){ vec3 n=normalize(vN), v=normalize(cameraPosition-vP); vec3 a=vec3(.055,.05,.045); float ro=.35;
  if(vKind>.5){ float s=fract((vL.y*4.6+atan(vL.z,vL.x)/6.2832)); float w=fwidth(vL.y*4.6)+.02; float r=smoothstep(.0,w,s)*smoothstep(.5+w,.5,s); a=mix(vec3(.82,.78,.72),vec3(.55,.02,.02),r); ro=.18; }
  float key=max(dot(n,uKeyDir),0.)*keyShadow(vP,.5);
  gl_FragColor=vec4(a*(uSky+uKeyCol*key+uGlowSum*.04)+bulbLight(vP,n,v,a,ro,.1,false),1.); }`;

// ---------------------------------------------------------------- the lens

export const dofFrag = /* glsl */ `
precision highp float; varying vec2 vUv; uniform sampler2D uCol, uDepth; uniform vec2 uTexel; uniform float uNear, uFar, uFocus, uBlur, uMax;
float z(vec2 uv){ float d=texture(uDepth,uv).r; return uNear*uFar/(uFar-d*(uFar-uNear)); }
float coc(float z){ return clamp((1./uFocus-1./z)*uBlur,-uMax,uMax); }
void main(){
  float z0=z(vUv), c0=coc(z0); vec3 sum=texture(uCol,vUv).rgb; float tot=1.;
  float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))*6.2832;
  const int N=46;
  for(int i=0;i<N;i++){
    float r=sqrt((float(i)+.6)/float(N))*uMax, a=float(i)*2.39996+j;
    vec2 uv=vUv+vec2(cos(a),sin(a))*r*uTexel; float zs=z(uv), cs=coc(zs);
    // What is behind the point may not spill over it more than the point itself is blurred.
    float size=zs>z0?min(abs(cs),abs(c0)*1.6):abs(cs);
    float w=smoothstep(r-1.,r+1.,size)/(1.+size*size*.02);
    vec3 s=min(texture(uCol,uv).rgb,vec3(24.)); sum+=s*w; tot+=w;
  }
  gl_FragColor=vec4(sum/tot,1.);
}`;
export const downFrag = /* glsl */ `
precision highp float; varying vec2 vUv; uniform sampler2D uCol; uniform vec2 uTexel; uniform float uFirst;
vec3 s(vec2 o){ vec3 c=texture(uCol,vUv+o*uTexel).rgb; if(uFirst>.5){ c=min(c,vec3(40.)); c/=1.+max(c.r,max(c.g,c.b))*.12; } return c; }
void main(){ vec3 c=s(vec2(0.))*4.+s(vec2(-1,-1))+s(vec2(1,-1))+s(vec2(-1,1))+s(vec2(1,1)); c+=(s(vec2(2,0))+s(vec2(-2,0))+s(vec2(0,2))+s(vec2(0,-2)))*.5; gl_FragColor=vec4(c/10.,1.); }`;
export const upFrag = /* glsl */ `
precision highp float; varying vec2 vUv; uniform sampler2D uCol, uAdd; uniform vec2 uTexel;
void main(){ vec3 c=vec3(0.); for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) c+=texture(uCol,vUv+vec2(x,y)*uTexel).rgb*float((2-abs(x))*(2-abs(y)));
  gl_FragColor=vec4(c/16.*.82+texture(uAdd,vUv).rgb,1.); }`;
export const finalFrag = /* glsl */ `
precision highp float; varying vec2 vUv; uniform sampler2D uCol, uBloom; uniform float uTime, uExposure, uAspect;
vec3 film(vec3 x){ // ACES, fitted by Stephen Hill
  x=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777)*x;
  x=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.4329510)+.238081);
  return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*x,0.,1.); }
float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
void main(){
  vec2 d=vUv-.5; float r=dot(d*vec2(uAspect,1.)*.75,d*vec2(uAspect,1.)*.75);
  vec2 ab=d*r*.0045; vec3 c=vec3(texture(uCol,vUv+ab).r,texture(uCol,vUv).g,texture(uCol,vUv-ab).b);
  c+=texture(uBloom,vUv).rgb*.055;
  c*=uExposure*(1.-.75*r);
  c=film(c*1.5); c=pow(c,vec3(1./2.2));
  float g=hash(gl_FragCoord.xy+fract(uTime)*413.)+hash(gl_FragCoord.yx+fract(uTime)*191.)-1.;
  c+=g*.018; gl_FragColor=vec4(c,1.);
}`;

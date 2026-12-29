import{A,B as se,C as et,D,F as i,H as a,M as o,N as s,O as c,R as l,S as u,U as d,V as f,a as p,b as m,c as h,d as g,g as _,h as b,i as j,k,l as x,m as S,n as C,p as W,r as T,s as E,t as e,u as O,v,w,y,z}from"./layout-CJ2RYsQp.js";import{_ as N,r as P,t as ee,v as F}from"./index-BfQt2j9n.js";var te=30,I=.2,L=1.4,ne=.0052,R=(e,t,n)=>Math.min(n,Math.max(t,e)),re=class{canvas;calm;onTap;onHover;camera=new i(te,1,1,400);width=1;height=1;focal=1;azimuth=Math.PI/2;elevation=.5;baseElevation=.5;userElevation=!1;vAz=0;vEl=0;zoom=1;zoomTarget=1;distance=60;insets={top:0,right:0,bottom:0,left:0};shown={top:0,right:0,bottom:0,left:0};fresh=!0;idle=99;drift=0;stress=0;look=new a(0,0,0);pointers=new Map;downX=0;downY=0;downAt=0;moved=!1;movedAt=0;pinch=0;flightAt=0;flightFor=0;flight=[0,0,1];off;constructor(e,t,n,r){this.canvas=e,this.calm=t,this.onTap=n,this.onHover=r,e.style.touchAction=`none`;let i=e=>this.down(e),a=e=>this.move(e),o=e=>this.up(e,!0),s=e=>this.up(e,!1),c=e=>{e.preventDefault();let t=e.deltaMode===1?e.deltaY*32:e.deltaY;this.land(),this.zoomBy(Math.exp(-R(t,-240,240)*.0012*P.wheel)),this.idle=0};e.addEventListener(`pointerdown`,i),e.addEventListener(`pointermove`,a),e.addEventListener(`pointerup`,o),e.addEventListener(`pointercancel`,s),e.addEventListener(`wheel`,c,{passive:!1}),this.off=()=>{e.removeEventListener(`pointerdown`,i),e.removeEventListener(`pointermove`,a),e.removeEventListener(`pointerup`,o),e.removeEventListener(`pointercancel`,s),e.removeEventListener(`wheel`,c)}}dispose(){this.off()}setInsets(e){Object.assign(this.insets,e)}resize(e,t){this.width=e,this.height=t,this.focal=t/2/Math.tan(te*Math.PI/360),this.camera.aspect=e/t,this.fresh=!0}fly(e,t){this.calm||this.flightFor>0||this.idle<2.5||this.pointers.size>0||(this.flight=e,this.flightAt=0,this.flightFor=t)}get flying(){return this.flightFor>0}get away(){return this.flightFor>0?.5-.5*Math.cos(this.flightAt/this.flightFor*Math.PI*2):0}land(){if(this.flightFor===0)return;let e=this.away;this.azimuth+=this.flight[0]*e,this.elevation=R(this.elevation+this.flight[1]*e,I,L),this.userElevation=!0,this.zoom=this.zoomTarget=R(this.zoom*(1+(this.flight[2]-1)*e),.6,3.2),this.flightFor=0}zoomBy(e){this.zoomTarget=R(this.zoomTarget*e,.6,3.2)}spanOfPointers(){let e=null;for(let t of this.pointers.values()){if(e)return Math.hypot(t.x-e.x,t.y-e.y);e=t}return 0}down(e){(e.pointerType!==`mouse`||e.button===0)&&(this.land(),this.canvas.setPointerCapture(e.pointerId),this.pointers.set(e.pointerId,{x:e.clientX,y:e.clientY}),this.pointers.size===1?(this.downX=e.clientX,this.downY=e.clientY,this.downAt=performance.now(),this.moved=!1):(this.moved=!0,this.pinch=this.spanOfPointers()),this.vAz=this.vEl=0,this.idle=0)}move(e){let t=this.pointers.get(e.pointerId);if(!t){e.pointerType===`mouse`&&this.onHover(e.clientX,e.clientY);return}let n=e.clientX-t.x,r=e.clientY-t.y;if(t.x=e.clientX,t.y=e.clientY,this.idle=0,this.pointers.size>1){let e=this.spanOfPointers();this.pinch>0&&e>0&&this.zoomBy(e/this.pinch),this.pinch=e;return}if(!this.moved&&Math.hypot(t.x-this.downX,t.y-this.downY)<6)return;this.moved=!0;let i=ne*P.turn;this.azimuth+=n*i,this.elevation=R(this.elevation+r*i,I,L),this.userElevation=!0;let a=R((e.timeStamp-this.movedAt)/1e3,1/120,.1);this.movedAt=e.timeStamp,this.vAz=R(this.vAz*.6+n*i/a*.4,-3.5,3.5),this.vEl=R(this.vEl*.6+r*i/a*.4,-1.2,1.2)}up(e,t){this.pointers.delete(e.pointerId)&&(this.canvas.hasPointerCapture(e.pointerId)&&this.canvas.releasePointerCapture(e.pointerId),t&&!this.moved&&this.pointers.size===0&&performance.now()-this.downAt<600&&this.onTap(e.clientX,e.clientY,e.pointerType!==`mouse`),this.pointers.size===1&&(this.pinch=0),e.timeStamp-this.movedAt>90&&(this.vAz=this.vEl=0),this.calm&&(this.vAz=this.vEl=0))}get freeLeft(){return this.shown.left}get freeRight(){return this.width-this.shown.right}get range(){return this.distance}get pxPerUnit(){return this.focal/this.distance}update(e,t,n,r){let i=this.insets,a=this.shown,o=this.fresh||this.calm?1:1-Math.exp(-e*7);a.top+=(i.top-a.top)*o,a.right+=(i.right-a.right)*o,a.bottom+=(i.bottom-a.bottom)*o,a.left+=(i.left-a.left)*o;let s=Math.max(120,this.width-a.left-a.right),c=Math.max(120,this.height-a.top-a.bottom);if(this.baseElevation=R(1.24-s/c*.5,.44,.86),this.idle+=e,this.pointers.size===0){let t=Math.exp(-e*3.4);this.azimuth+=this.vAz*e,this.elevation=R(this.elevation+this.vEl*e,I,L),this.vAz*=t,this.vEl*=t}this.userElevation||(this.elevation=this.baseElevation),this.stress+=(n-this.stress)*(1-Math.exp(-e*1.6));let l=this.calm?0:this.stress,u=this.calm||!r||this.idle<5?0:.014+l*.075;this.drift+=((this.flightFor>0?0:u)-this.drift)*(1-Math.exp(-e*.9)),this.azimuth+=this.drift*e,this.zoom+=(this.zoomTarget-this.zoom)*(1-Math.exp(-e*9)),this.flightFor>0&&(this.flightAt+=e,this.flightAt>=this.flightFor&&(this.flightFor=0));let d=this.away,f=this.azimuth+this.flight[0]*d,p=this.zoom*(1+(this.flight[2]-1)*d),m=R(this.elevation+l*.07+this.flight[1]*d,I,L),h=s>600?96:30,g=Math.max(60,s/2-h),_=Math.max(60,c/2-22),b=this.focal,j=Math.hypot(b*T/g,T),k=b*T*Math.sin(this.elevation)/_+T*Math.cos(this.elevation),x=Math.max(j,k)/p*(1-l*.07);this.distance=this.fresh?x:this.distance+(x-this.distance)*(1-Math.exp(-e*5)),this.fresh=!1;let S=this.camera,C=this.distance;S.position.set(Math.cos(f)*Math.cos(m)*C,Math.sin(m)*C,Math.sin(f)*Math.cos(m)*C),this.look.set(0,0,0),S.up.set(0,1,0),S.lookAt(this.look),l>.001&&S.rotateZ(l*(.045+.02*Math.sin(t*.7))),S.near=Math.max(.5,C-40),S.far=C+60;let W=b*T*Math.sin(m)/(C-T*Math.cos(m)),E=b*T*Math.sin(m)/(C+T*Math.cos(m)),A=a.left+s/2-this.width/2,O=a.top+c/2-this.height/2-(W-E)/2*R((1.5-p)/.35,0,1);S.setViewOffset(this.width,this.height,-A,-O,this.width,this.height),S.updateMatrixWorld()}},M=new Map(N.map((e,t)=>[e.id,t])),ie=[`calm`,`tense`,`storm`,`euphoria`],B=e=>e<0?0:e>1?1:e,V=.72,ae=.52,oe=class{calm;level=new Float32Array(N.length);goal=new Float32Array(N.length);progress=new Float32Array(N.length);sky=new Float32Array([1,0,0,0]);skyTo=new Float32Array([1,0,0,0]);power=0;powerTo=0;waves=new Float32Array(16);waveV=new Float32Array(4);waveA=new Float32Array(4);waveOn=new Uint8Array(4);nextRate=0;nextWhale=0;nextAid=0;popped=!0;swirl=0;rise=0;radial=0;moteV=new Float32Array(3);moteAlpha=0;moteStreak=0;dome=0;needle=0;tide=0;drift=0;sweepAt=0;spin=0;constructor(e){this.calm=e}on(e){return this.level[M.get(e)]}weather(e){return this.sky[e]}reset(){this.goal.fill(0),this.level.fill(0),this.waveOn.fill(0),this.waves.fill(0),this.popped=!0}frame(e){this.goal.fill(0);let t=e.events??[];for(let n of t){let t=M.get(n.id);t!==void 0&&(this.goal[t]=Math.max(this.goal[t],.35+.65*B(n.power)),this.progress[t]=B((e.now-n.startedAt)/Math.max(1,n.until-n.startedAt)))}e.halted&&(this.goal[M.get(`halt`)]=1);let n=e.weather??{kind:`calm`,level:0};ie.forEach((e,t)=>this.skyTo[t]=+(e===n.kind)),this.powerTo=B(n.level)}wave(e,t,n,r,i=0){if(this.calm)return;let a=0;for(let e=0;e<4;e++){if(!this.waveOn[e]){a=e;break}Math.abs(this.waves[e*4+3])<Math.abs(this.waves[a*4+3])&&(a=e)}this.waveOn[a]=1,this.waveV[a]=r,this.waveA[a]=n,this.waves[a*4]=e,this.waves[a*4+1]=t,this.waves[a*4+2]=i,this.waves[a*4+3]=0}step(e,t,n){for(let t=0;t<this.level.length;t++){let n=this.goal[t],r=this.level[t];this.level[t]=n===0&&r<.004?0:r+(n-r)*(1-Math.exp(-e*(n>r?2.2:1.5)))}let r=1-Math.exp(-e*1.1);for(let e=0;e<4;e++)this.sky[e]=this.sky[e]+(this.skyTo[e]-this.sky[e])*r;this.power+=(this.powerTo-this.power)*r;let i=this.calm?0:1-.97*this.on(`halt`),a=e*i;this.waveStep(a,t,n);let o=M.get(`bubble`),s=this.progress[o]<V?this.level[o]*(.35+.65*Math.min(1,this.progress[o]/V)):0;s>.1?this.popped=!1:!this.popped&&this.progress[o]>=V&&(this.popped=!0,this.wave(0,0,1.1,7,1)),this.dome+=(s*2.1-this.dome)*(1-Math.exp(-e*(s*2.1>this.dome?1.4:5))),this.needle+=(this.on(`flash-crash`)*2.8-this.needle)*(1-Math.exp(-e*4)),this.tide+=a*.7,this.drift+=a*.55*this.on(`inflation`),this.sweepAt+=a*1.5*(this.on(`good-news`)>=this.on(`bad-news`)?1:-1),this.spin+=a*.5*(this.progress[M.get(`pump-dump`)]<ae?1:-1.8);let[,c,l,u]=this.sky,d=this.sky[0],f=this.power,p=this.moteV;p[0]=d*.012+c*(.06+.05*f)+l*(.3+.35*f)+u*.03+.25*this.on(`pump-dump`)+.12*this.on(`full-moon`),p[1]=d*.005-l*.035+u*(.05+.05*f)-.07*this.on(`recession`)-.12*this.on(`stimulus`)+.16*this.on(`aliens`),p[2]=l*.02-.1*this.on(`newbies`)-.07*this.on(`greed`)+.12*this.on(`panic`),this.swirl+=p[0]*a,this.rise+=p[1]*a,this.radial+=p[2]*a,p[0]*=i,p[1]*=i,p[2]*=i;let m=Math.max(this.on(`newbies`),this.on(`greed`),this.on(`stimulus`),this.on(`recession`),this.on(`pump-dump`),this.on(`aliens`)*.8);this.moteAlpha=Math.min(.95,d*.24+c*.5+l*(.45+.25*f)+u*(.65+.3*f)+m*.25),this.moteStreak=l*.16+c*.1+.12*m}waveStep(e,t,n){this.nextRate-=e,this.nextWhale-=e,this.nextAid-=e;let r=this.on(`rate-up`),i=this.on(`rate-down`);this.nextRate<=0&&Math.max(r,i)>.1&&(this.nextRate=3,r>=i?this.wave(0,0,-.55*r,3.2,1.5):this.wave(0,0,.55*i,-3.2,T+1));let a=Math.max(this.on(`whale-buy`),this.on(`whale-sell`));this.nextWhale<=0&&a>.1&&(this.nextWhale=2.6,this.wave(t,n,(this.on(`whale-buy`)>=this.on(`whale-sell`)?1:-1)*.95*a,4.4)),this.nextAid<=0&&this.on(`stimulus`)>.1&&(this.nextAid=1.5,this.wave(0,0,.32*this.on(`stimulus`),-5.5,T+.5));for(let t=0;t<4;t++){if(!this.waveOn[t])continue;let n=t*4,r=this.waveV[t],i=this.waves[n+2]+r*e;this.waves[n+2]=i;let a=r>0?1-i/17:B(i/3)*B((T+1.2-i)/1.5);this.waves[n+3]=this.waveA[t]*B(a)*(r>0?B(i/1.2):1),(r>0&&i>17||r<0&&i<.2)&&(this.waveOn[t]=0,this.waves[n+3]=0)}}lift(e,t,n,r){let i=0;for(let n=0;n<4;n++){let r=n*4,a=this.waves[r+3];if(a===0)continue;let o=e-this.waves[r],s=t-this.waves[r+1],c=(Math.sqrt(o*o+s*s)-this.waves[r+2])/.85;c<3&&c>-3&&(i+=a*Math.exp(-c*c))}let a=Math.min(1,n/T);this.dome>.002&&(i+=this.dome*(1-a*a)),this.needle>.002&&(i-=this.needle*Math.exp(-(n-C)*1.5));let o=this.on(`full-moon`);return o>.002&&(i+=(this.calm?.3:.6)*o*a*a*Math.cos(r-this.tide)),i}inkOf(e){let t=e.ink;return t=O(t,e.light?[.32,.45,.58]:[.52,.68,.82],this.on(`halt`)*.85),t=O(t,e.dim,this.on(`recession`)*.6),t=O(t,e.up,Math.max(this.on(`stimulus`),this.on(`rate-down`))*.4),t=O(t,e.down,Math.max(this.on(`rate-up`)*.4,this.on(`panic`)*.7,this.on(`hackers`)*.4))}},t=`
  uniform vec4 uWave[4];
  uniform vec4 uBulge;    // купол, игла, прилив, фаза прилива
  float fxLift(vec2 p, float r, float a) {
    float h = 0.0;
    for (int i = 0; i < 4; i++) {
      float d = (distance(p, uWave[i].xy) - uWave[i].z) / 0.85;
      h += uWave[i].w * exp(-d * d);
    }
    float q = min(1.0, r / ${T.toFixed(3)});
    h += uBulge.x * (1.0 - q * q) - uBulge.y * exp(-(r - ${C.toFixed(3)}) * 1.5);
    return h + uBulge.z * q * q * cos(a - uBulge.w);
  }
`,ce={crash:[.95,-.2,1.18],"flash-crash":[-.8,-.24,1.2],bubble:[.8,.3,1.12],recession:[.6,.32,.94],"pump-dump":[1.15,.12,1.12],bankruptcy:[-.95,-.12,1.22],hackers:[-.6,.22,1.14],halt:[.5,.42,1.08],aliens:[.95,-.28,1]},le=e=>{try{return F(e).major===!0}catch{return!1}},H=48,U=18,ue=12.5,de=class{mesh;canvas=document.createElement(`canvas`);texture=new m(this.canvas);anchor=new D(new Float32Array(144),3);rect=new D(new Float32Array(192),4);box=new D(new Float32Array(192),4);alpha=new D(new Float32Array(H),1);want=new Float32Array(H);sx=new Float32Array(H);sy=new Float32Array(H);order=[];items=[];nextCull=0;selectedSector=-1;base=.82;constructor(e,t){let n=new c;n.setAttribute(`position`,e),n.setIndex([0,1,2,2,1,3]),this.box.setUsage(w),this.alpha.setUsage(w),n.setAttribute(`aAnchor`,this.anchor),n.setAttribute(`aRect`,this.rect),n.setAttribute(`aBox`,this.box),n.setAttribute(`aAlpha`,this.alpha),n.instanceCount=0,this.texture.minFilter=this.texture.magFilter=A,this.texture.generateMipmaps=!1,this.texture.premultiplyAlpha=!0,t.uniforms.uAtlas={value:this.texture},this.mesh=new s(n,t),this.mesh.frustumCulled=!1}build(e,t,n,r,i){let a=this.canvas,o=a.getContext(`2d`);if(!o)return;this.base=r.light?1:.86;let s=`500 ${ue}px ${getComputedStyle(document.body).fontFamily||`sans-serif`}`,c=Math.max(1,Math.min(3,n)),l=[];o.font=s;let u=(e,t,n,r,i,a,s)=>{if(l.length>=H)return;let c=Math.ceil(o.measureText(e).width)+4;l.push({text:e,color:s,x:Math.cos(t)*n,y:r,z:Math.sin(t)*n,w:c,rank:i,sector:a})};t&&u(`Ты`,e.playerAngle,T+.55,0,1e3,-2,x(r.you)),e.sectors.forEach((e,t)=>{let n=r.light?O(W(e.rgb),[.1,.09,.08],.25):O(W(e.rgb),[.86,.85,.82],.42),a=e.strategyId.startsWith(`boss-`);u(a?`Босс: ${e.name}`:e.name,e.mid,T+(i[t]?1.45:.55),0,a?900:e.count,t,x(n))}),a.width=Math.ceil(Math.max(64,...l.map(e=>e.w))*c),a.height=Math.ceil(Math.max(1,l.length)*U*c),o.scale(c,c),o.font=s,o.textBaseline=`middle`,l.forEach((e,t)=>{o.fillStyle=e.color,o.fillText(e.text,2,t*U+U/2+.5),this.anchor.setXYZ(t,e.x,e.y,e.z),this.rect.setXYZW(t,0,1-t*U*c/a.height,e.w*c/a.width,1-(t+1)*U*c/a.height),this.box.setXYZW(t,e.w,U,0,0),this.alpha.setX(t,0),this.want[t]=0}),this.items=l,this.order.length=0,l.forEach((e,t)=>this.order.push(t)),this.mesh.geometry.instanceCount=l.length,this.texture.dispose(),this.texture.needsUpdate=!0,this.anchor.needsUpdate=this.rect.needsUpdate=!0,this.nextCull=0}byRank=(e,t)=>this.score(t)-this.score(e);score(e){let t=this.items[e];return t.sector===this.selectedSector?2e3:t.rank+(this.want[e]>0?6:0)}update(e,t,n,r,i,a,o,s){let c=this.items.length;if(c===0)return;let l=(e[12]/e[15]+1)*.5*t;for(let r=0;r<c;r++){let i=this.items[r],c=e[3]*i.x+e[7]*i.y+e[11]*i.z+e[15],u=(e[0]*i.x+e[4]*i.y+e[8]*i.z+e[12])/c,d=(e[1]*i.x+e[5]*i.y+e[9]*i.z+e[13])/c,f=(u+1)*.5*t,p=Math.max(-1,Math.min(1,(f-l)/(t*.09+40)))*i.w*.5,m=c<a?-7:5,h=o+4+i.w/2-(f+p),g=s-4-i.w/2-(f+p),_=i.sector===this.selectedSector||i.sector===-2||i.rank===900?400:16;p+=h>0?Math.min(_,h):g<0?Math.max(-_,g):0,this.box.setZ(r,p),this.box.setW(r,m),this.sx[r]=f+p,this.sy[r]=(d+1)*.5*n+m}if(this.nextCull-=r,this.nextCull<=0){this.nextCull=.15,this.order.sort(this.byRank);for(let e=0;e<c;e++){let t=this.order[e],n=this.items[t],r=this.sx[t],i=r-n.w/2>o+3&&r+n.w/2<s-3;for(let a=0;a<e&&i;a++){let e=this.order[a];if(this.want[e]===0)continue;let o=this.items[e];Math.abs(r-this.sx[e])<(n.w+o.w)/2+9&&Math.abs(this.sy[t]-this.sy[e])<17&&(i=!1)}this.want[t]=+!!i}}let u=1-Math.exp(-r*6);for(let e=0;e<c;e++){let t=this.items[e],n=t.sector===this.selectedSector||t.sector===-2||t.rank===900,r=this.want[e]*(n?1:this.base*i),a=this.alpha.getX(e);this.alpha.setX(e,a+(r-a)*u)}this.box.needsUpdate=this.alpha.needsUpdate=!0}dispose(){this.mesh.geometry.dispose(),this.texture.dispose()}},n=e=>e.toFixed(3),r=`
  uniform mat4 uVP;
  uniform vec2 uView;     // размер экрана, CSS px
  uniform float uStress;
  uniform float uTime;
  uniform float uRange;   // расстояние камеры до центра
  uniform vec3 uInk;
  uniform vec3 uEmber;
  uniform float uLit;     // 1 на светлой теме: свечения нет, цвет кроет
  uniform float uBreak;   // сбой биржи: пропадают куски
  uniform float uCold;    // торги остановлены
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
`,tt=`
  varying vec2 vUv;
  void main() { vUv = position.xy; gl_Position = vec4(position.xy, 0.9999, 1.0); }
`,nt=`
  varying vec2 vUv;
  uniform vec2 uCenter;   // центр сцены, NDC
  uniform vec2 uPool;     // полуоси пятна, NDC
  uniform vec2 uView;
  uniform float uTime;
  uniform vec3 uBg;
  uniform vec3 uGlow;     // добавка света под циферблатом, может быть отрицательной
  uniform vec4 uAir;      // затемнение краёв, буря, луна, светлая тема
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float soft(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    vec2 p = (vUv - uCenter) / uPool;
    float d = dot(p, p);
    float pool = exp(-d * 1.5);
    vec3 c = uBg * (1.0 - uAir.x * smoothstep(0.2, 2.4, d));
    // Буря: по свету под циферблатом медленно ползут тени облаков.
    float cloud = 1.0;
    if (uAir.y > 0.01) cloud = 1.0 + uAir.y * (soft(p * 2.3 + vec2(uTime * 0.16, uTime * 0.05)) + 0.5 * soft(p * 5.1 - vec2(uTime * 0.22, 0.0)) - 0.75);
    c += uGlow * pool * cloud;
    if (uAir.z > 0.004) {
      // Луна висит за циферблатом и тянет за собой прилив.
      vec2 m = (vUv - uCenter - vec2(uPool.x * 0.42, uPool.y * 0.70)) * uView * 0.5;
      float R = min(uView.x, uView.y) * 0.085;
      float r = length(m) / R;
      float disc = 1.0 - smoothstep(1.0 - 1.5 / R, 1.0 + 1.5 / R, r);
      vec2 k = mat2(0.80, 0.60, -0.60, 0.80) * m / R;
      float seas = soft(k * 1.6 + 4.3 + 0.7 * soft(k * 2.9)) * 0.62 + soft(k.yx * 4.3 + 9.0) * 0.24 + soft(k * 9.0) * 0.14;
      vec3 face = mix(vec3(0.80, 0.79, 0.73), vec3(0.50, 0.50, 0.49), smoothstep(0.35, 0.75, seas));
      c = mix(c, uAir.w > 0.5 ? face * 0.92 : face * 0.74, disc * uAir.z);
      c += (1.0 - uAir.w) * vec3(0.10, 0.10, 0.09) * exp(-max(r - 1.0, 0.0) * 2.4) * (1.0 - disc) * uAir.z;
    }
    c += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
    gl_FragColor = vec4(c, 1.0);
  }
`,rt=`
  ${r}
  ${e}
  ${t}
  uniform float uPriceRet;
  uniform float uRipple;
  varying vec2 vPolar;    // радиус, не нормированный угол
  varying vec2 vXZ;
  varying float vH;
  varying float vLift;
  varying float vDepth;
  void main() {
    float r = position.x;
    float a = position.z;
    float share = clamp((${n(9)} - r) / ${n(9-C)}, 0.0, 1.0);
    float h = returnToHeight(share * uPriceRet);
    h += uRipple * sin(r * 1.9 - uTime * 5.2) * smoothstep(${n(T)}, ${n(C)}, r);
    vec3 p = vec3(cos(a) * r, h, sin(a) * r);
    vLift = fxLift(p.xz, r, a);
    p.y += vLift;
    vPolar = vec2(r, a);
    vXZ = p.xz;
    vH = h;
    gl_Position = uVP * vec4(p, 1.0);
    vDepth = gl_Position.w;
  }
`,it=`
  ${r}
  uniform sampler2D uSectors;
  uniform vec4 uSweep;    // угол луча новостей, сила, направление, сдвиг тонких колец
  uniform vec3 uSweepCol;
  uniform vec2 uSpiral;   // сила, фаза
  uniform float uMinor;   // яркость тонких колец
  varying vec2 vPolar;
  varying vec2 vXZ;
  varying float vH;
  varying float vLift;
  varying float vDepth;
  // Линия шириной w px. Сумма покрытия по строкам постоянна, поэтому пологие дуги не распадаются на штрихи.
  // d — изменение v на пиксель; считается от непрерывной величины, иначе рвётся на перескоке floor.
  float line(float v, float d, float w) {
    float k = max(w, 1.0);
    return clamp((k + 1.0) * 0.5 - abs(v) / d, 0.0, 1.0) * min(w, 1.0);
  }
  void main() {
    float r = vPolar.x;
    float share = (${n(9)} - r) / ${n(9-C)};
    float a = atan(vXZ.y, vXZ.x) / 6.2831853;
    vec4 sec = texture2D(uSectors, vec2(a < 0.0 ? a + 1.0 : a, 0.5));
    float px = length(vec2(dFdx(share), dFdy(share)));
    // Кольца долей акций: 0, 25, 50, 75, 100 %; между ними — тонкие через 5 %.
    float q = share * 4.0;
    float major = line(q - floor(q + 0.5), px * 4.0, 1.0);
    // Инфляция: тонкие кольца уползают наружу, основные деления стоят.
    float m = share * 20.0 + uSweep.w;
    float minor = line(m - floor(m + 0.5), px * 20.0, 1.0) * smoothstep(0.5, 0.2, px * 20.0);
    float inside = step(-0.02, share) * step(share, 1.02);
    float edge = line(share, px, 1.6);
    float near = clamp(1.35 - 0.75 * (vDepth / uRange - 0.8) / 0.4, 0.35, 1.0);
    vec3 ink = mix(uInk, uEmber, uStress * (0.35 + 0.65 * smoothstep(${n(9)}, ${n(C)}, r)));
    float crest = min(1.0, abs(vLift) * 1.1);
    float lines = inside * (major * (0.21 + 0.30 * crest) + minor * (uMinor + 0.16 * crest)) + edge * 0.16;
    float turn = a < 0.0 ? a + 1.0 : a;
    if (uSpiral.x > 0.004) {
      float s = share * 2.5 + turn * 3.0 - uSpiral.y;
      float ds = length(vec2(dFdx(share), dFdy(share))) * 2.5 + 0.02;
      lines += inside * uSpiral.x * mix(0.42, 0.20, uLit) * (1.0 - smoothstep(0.0, ds * 2.0, abs(s - floor(s + 0.5))));
    }
    // Сектор стратегии подкрашен едва заметно, чтобы группа читалась как область.
    float body = inside * sec.a;
    float slope = smoothstep(0.0, 3.0, abs(vH + vLift));
    float sweep = 0.0;
    if (uSweep.y > 0.004) {
      float da = mod((uSweep.x - turn * 6.2831853) * uSweep.z, 6.2831853);
      sweep = inside * uSweep.y * exp(-da * 1.9);
    }
    if (uBreak > 0.004) {
      // Сбой: клетки циферблата гаснут и возвращаются, плавно и не чаще раза в секунду.
      vec2 cell = vec2(floor(turn * 40.0), floor(share * 7.0));
      float t = uTime * 0.7;
      float n = mix(hash(cell + floor(t)), hash(cell + floor(t) + 1.0), smoothstep(0.3, 0.7, fract(t)));
      float off = smoothstep(0.0, 0.12, n - (1.0 - 0.5 * uBreak));
      lines *= 1.0 - 0.95 * off;
      body *= 1.0 - off;
      near *= 1.0 - 0.5 * off;
    }
    vec3 hue = mix(sec.rgb, uInk, uCold * 0.8);
    if (uLit > 0.5) {
      float la = min(1.0, lines * 1.9) * near;
      float ta = body * (0.12 + 0.07 * slope);
      float sa = sweep * 0.34;
      vec4 o = vec4(hue * ta, ta);
      o = vec4(uSweepCol * sa, sa) + o * (1.0 - sa);
      gl_FragColor = vec4(ink * la, la) + o * (1.0 - la);
      return;
    }
    vec3 tint = hue * body * (0.042 + 0.030 * slope);
    vec3 lit = ink * inside * slope * mix(0.03, 0.10, uStress);
    vec3 c = (ink * lines + tint + lit + uSweepCol * sweep * 0.26) * near;
    gl_FragColor = vec4(c, inside * 0.10);
  }
`,at=`
  ${r}
  attribute vec4 aLevel;  // высота, радиус, сторона (−1 bid, +1 ask), вспышка
  varying vec3 vN;
  varying vec3 vP;
  varying float vSide;
  varying float vFlash;
  varying float vR;
  void main() {
    vec3 p = vec3(position.x * aLevel.y, aLevel.x + position.y * 0.055, position.z * aLevel.y);
    vN = normal;
    vP = p;
    vSide = aLevel.z;
    vFlash = aLevel.w;
    vR = length(position.xz);
    gl_Position = uVP * vec4(p, 1.0);
  }
`,ot=`
  ${r}
  uniform vec3 uEye;
  uniform vec3 uBid;
  uniform vec3 uAsk;
  uniform float uDry;     // засуха ликвидности
  uniform vec3 uBg;
  varying vec3 vN;
  varying vec3 vP;
  varying float vSide;
  varying float vFlash;
  varying float vR;
  void main() {
    vec3 n = normalize(vN);
    vec3 v = normalize(uEye - vP);
    vec3 base = mix(vSide < 0.0 ? uBid : uAsk, uInk, uCold * 0.7);
    // Спокойно свет падает сверху; в обвал — снизу, из воронки.
    vec3 l = normalize(mix(vec3(0.35, 0.9, 0.25), vec3(0.1, -0.9, 0.3), uStress));
    float diff = max(dot(n, l), 0.0);
    float spec = pow(max(dot(reflect(-l, n), v), 0.0), 18.0);
    float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    if (uLit > 0.5) {
      vec3 p = base * (0.82 + 0.30 * diff) * mix(1.0, 0.74, smoothstep(0.9, 1.0, vR)) + base * vFlash * 0.25;
      gl_FragColor = vec4(mix(p, uBg * 0.9, uDry * 0.65), 1.0);
      return;
    }
    vec3 c = base * (0.06 + 0.24 * diff) + uInk * spec * 0.16 + base * fres * 0.22;
    // Кромка диска чуть светлее: видно каждый уровень.
    c += base * 0.38 * smoothstep(0.93, 1.0, vR) + base * 0.06 * smoothstep(0.0, 0.9, vR);
    c = mix(c, c * vec3(1.15, 0.62, 0.5), uStress * 0.6);
    c += base * vFlash * 0.38 * smoothstep(0.2, 1.0, vR);
    c = mix(c, uBg * 1.15, uDry * 0.62);
    gl_FragColor = vec4(c, 1.0);
  }
`,st=`
  ${r}
  attribute vec4 aColor;
  varying vec4 vColor;
  void main() {
    vColor = aColor;
    gl_Position = uVP * vec4(position, 1.0);
  }
`,ct=`
  uniform float uLit;
  varying vec4 vColor;
  void main() { gl_FragColor = vec4(vColor.rgb * vColor.a, vColor.a * mix(0.6, 1.0, uLit)); }
`,lt=`
  ${r}
  attribute vec3 aFrom;
  attribute vec3 aCtrl;
  attribute vec3 aTo;
  attribute vec3 aColFrom;
  attribute vec3 aColTo;
  attribute vec4 aFx;     // ход 0…1, толщина px, яркость, след
  varying float vT;
  varying float vS;
  varying vec3 vCol;
  varying vec4 vFx;
  varying float vSeed;
  vec3 at(float t) { float u = 1.0 - t; return aFrom * u * u + aCtrl * 2.0 * u * t + aTo * t * t; }
  void main() {
    float t = position.x;
    vec4 c0 = uVP * vec4(at(t), 1.0);
    vec4 c1 = uVP * vec4(at(t + 0.02), 1.0);
    vec2 d = (c1.xy / c1.w - c0.xy / c0.w) * uView;
    vec2 n = normalize(vec2(-d.y, d.x) + 1e-5);
    float w = aFx.y + 1.5;
    c0.xy += n * position.y * w * 2.0 / uView * c0.w;
    vT = t;
    vS = position.y * w;
    vCol = mix(aColFrom, aColTo, smoothstep(0.15, 0.85, t));
    vFx = aFx;
    vSeed = fract(aFrom.x * 7.31 + aTo.z * 3.17);
    gl_Position = c0;
  }
`,ut=`
  ${r}
  varying float vT;
  varying float vS;
  varying vec3 vCol;
  varying vec4 vFx;
  varying float vSeed;
  void main() {
    float edge = 1.0 - smoothstep(max(vFx.y - 0.75, 0.0), vFx.y + 0.75, abs(vS));
    float head = vFx.x * 1.35;
    float back = head - vT;
    float tail = step(0.0, back) * exp(-back * 4.2);
    float tip = exp(-back * back * 900.0);
    float fade = 1.0 - smoothstep(0.72, 1.0, vFx.x);
    float a = (tail * 0.85 + step(0.0, back) * 0.20) * fade * vFx.z;
    a = mix(a, vFx.z * fade * 0.32, vFx.w);
    vec3 c = mix(vCol, uInk, 0.18 + 0.5 * tip * (1.0 - vFx.w));
    a *= edge;
    // Сбой: нить рвётся на куски, часть сделок не долетает.
    if (uBreak > 0.004) {
      a *= step(uBreak * 0.55, hash(vec2(floor(vT * 13.0), vSeed)));
      a *= 1.0 - step(1.0 - uBreak * 0.6, vSeed) * smoothstep(0.42, 0.55, vT);
    }
    a = mix(a, min(1.0, a * 1.35), uLit);
    gl_FragColor = vec4(c * a, a * mix(0.35, 1.0, uLit));
  }
`,dt=`
  ${r}
  attribute vec4 aPos;    // xyz, радиус в мире
  attribute vec4 aTint;   // rgb, непрозрачность
  attribute vec4 aState;  // вспышка, тревога, кольцо (1 — выбран, 2 — игрок, 3 — оба), свет 0…1
  uniform float uFocal;
  varying vec2 vPx;
  varying float vR;
  varying vec4 vTint;
  varying vec4 vState;
  varying float vFar;
  void main() {
    vec4 c = uVP * vec4(aPos.xyz, 1.0);
    vR = max(aPos.w * uFocal / c.w, 1.6);
    float ext = max(vR * 3.4 + 2.0, aState.z > 0.5 ? vR + 16.0 : 0.0);
    vPx = position.xy * ext;
    c.xy += vPx / uView * 2.0 * c.w;
    vTint = aTint;
    vState = aState;
    vFar = clamp((c.w / uRange - 0.82) / 0.36, 0.0, 1.0);
    gl_Position = c;
  }
`,en=`
  ${r}
  varying vec2 vPx;
  varying float vR;
  varying vec4 vTint;
  varying vec4 vState;
  varying float vFar;
  uniform float uHack;    // взломанные частицы становятся квадратными пикселями
  void main() {
    float square = step(0.3, vState.y) * uHack;
    float d = mix(length(vPx), max(abs(vPx.x), abs(vPx.y)) * 1.12, square);
    float core = 1.0 - smoothstep(vR - 0.7, vR + 0.7, d);
    vec2 q = vPx / vR;
    float z = mix(sqrt(max(1.0 - dot(q, q), 0.0)), 0.85, square);
    vec3 n = vec3(q, z);
    vec3 l = normalize(mix(vec3(-0.35, 0.75, 0.55), vec3(0.0, -0.85, 0.45), uStress));
    float diff = 0.5 + 0.5 * dot(n, l);
    vec3 col = mix(vTint.rgb, uInk * dot(vTint.rgb, vec3(0.34, 0.5, 0.16)) * 1.2, uCold * 0.7);
    vec3 aura = mix(col, uEmber, vState.y * 0.85);
    col = mix(col, uEmber, vState.y * 0.18);
    // Светится само тело: горячая середина, к краю темнее — соседние частицы не сливаются в пятно.
    float kernel = pow(z, 5.0);
    vec3 body = col * (0.14 + 0.36 * diff + 0.50 * z);
    body += mix(col, vec3(1.0, 0.97, 0.90), 0.55) * kernel * (0.30 + 0.50 * vState.x);
    float far = mix(1.0, 0.60, vFar) * vState.w;
    // Ореол: слабый всегда, яркий в момент сделки или тревоги.
    float h = max(d / vR - 0.85, 0.0);
    float halo = exp(-h * 2.4) * smoothstep(3.3, 1.6, d / vR);
    float power = 0.20 + 0.50 * vState.x + 0.34 * vState.y;
    // Кольца: у игрока постоянное, у выбранного — внешнее.
    float ring = 0.0;
    if (vState.z > 1.5 && vState.z < 3.5) ring += (1.0 - smoothstep(0.4, 1.3, abs(d - vR - 4.0))) * 0.95;
    // Босс: двойной обод своего цвета, его видно с любого расстояния.
    float crown = step(3.5, vState.z);
    float mark = vState.z - 4.0 * crown;
    vec3 rim = mix(uInk, mix(vTint.rgb, uInk, 0.35), crown);
    if (crown > 0.5) ring += (1.0 - smoothstep(0.7, 1.7, abs(d - vR - 4.5))) + 0.55 * (1.0 - smoothstep(0.4, 1.3, abs(d - vR - 8.5)));
    if (mark > 0.5 && (mark < 1.5 || mark > 2.5)) {
      ring += 1.0 - smoothstep(0.4, 1.3, abs(d - vR - (mark > 2.5 ? 9.0 : crown > 0.5 ? 12.0 : 6.0)));
    }
    if (uLit > 0.5) {
      // На бумаге частица это плотная капля чернил, а сделка — тень вокруг неё.
      vec3 ball = mix(vec3(dot(col, vec3(0.34, 0.5, 0.16))), col, 0.86) * (0.70 + 0.38 * diff) + 0.13 * pow(z, 6.0);
      ball *= mix(1.0, 0.62, smoothstep(0.72, 1.0, d / vR));
      float ha = halo * (0.55 * vState.x + 0.5 * vState.y) * far * (1.0 - core) * vTint.a;
      float ba = core * vTint.a * mix(0.35, 1.0, far);
      vec4 o = vec4(ball * ba, ba) + vec4(aura * ha, ha);
      gl_FragColor = vec4(rim * ring, ring) + o * (1.0 - ring);
      return;
    }
    vec3 glow = aura * halo * power;
    float a = core * vTint.a;
    vec3 c = body * far * a + glow * far * (1.0 - core) * vTint.a;
    // Ореол немного перекрывает то, что под ним: толпа ярких частиц не выгорает в белое.
    a = max(a, halo * power * 0.75 * vTint.a);
    c += rim * ring;
    a = max(a, ring);
    gl_FragColor = vec4(c, a);
  }
`,tn=`
  ${r}
  attribute vec3 aAnchor;
  attribute vec4 aRect;   // u0, v0, u1, v1
  attribute vec4 aBox;    // ширина, высота, сдвиг x, сдвиг y (px)
  attribute float aAlpha;
  varying vec2 vUv;
  varying float vA;
  void main() {
    vec4 c = uVP * vec4(aAnchor, 1.0);
    vec2 px = (c.xy / c.w * 0.5 + 0.5) * uView + aBox.zw;
    px = floor(px - aBox.xy * 0.5 + 0.5) + (position.xy * 0.5 + 0.5) * aBox.xy;
    vUv = mix(aRect.xw, aRect.zy, position.xy * 0.5 + 0.5);
    vA = aAlpha;
    gl_Position = vec4((px / uView * 2.0 - 1.0), aAlpha > 0.004 ? 0.0 : 2.0, 1.0);
  }
`,nn=`
  uniform sampler2D uAtlas;
  varying vec2 vUv;
  varying float vA;
  void main() {
    vec4 t = texture2D(uAtlas, vUv);
    gl_FragColor = vec4(t.rgb, t.a) * vA;
  }
`,rn=`
  ${r}
  attribute vec4 aSeed;
  uniform vec3 uPhase;
  uniform vec3 uFlowV;    // скорости тех же фаз
  uniform vec2 uMote;     // непрозрачность, длина штриха (с)
  varying vec2 vQ;
  varying float vA;
  varying float vLen;
  varying float vHot;
  vec3 at(vec3 ph, out float edge) {
    float u = fract(aSeed.x + ph.z * (0.6 + 0.8 * aSeed.y));
    float w = fract(aSeed.w + ph.y * (0.6 + 0.8 * aSeed.x));
    float r = mix(2.6, 17.0, sqrt(u));
    float a = aSeed.y * 6.2831853 + ph.x * (0.6 + 0.8 * aSeed.z) * 11.0 / (r + 2.0);
    edge = smoothstep(0.0, 0.12, u) * smoothstep(1.0, 0.86, u) * smoothstep(0.0, 0.15, w) * smoothstep(1.0, 0.8, w);
    return vec3(cos(a) * r, mix(-3.6, 6.8, w) + 0.25 * sin(aSeed.z * 40.0 + ph.x * 3.0), sin(a) * r);
  }
  void main() {
    float e0; float e1;
    vec4 c = uVP * vec4(at(uPhase, e0), 1.0);
    vec4 b = uVP * vec4(at(uPhase - uFlowV * uMote.y, e1), 1.0);
    vec2 s = c.xy / c.w * uView * 0.5;
    vec2 d = s - b.xy / b.w * uView * 0.5;
    float len = min(length(d), 46.0);
    vec2 dir = len > 0.5 ? d / max(length(d), 1e-3) : vec2(1.0, 0.0);
    float rad = (0.8 + 1.9 * aSeed.z * aSeed.z) * clamp(uRange / c.w, 0.6, 1.8);
    vec2 px = dir * (position.x * (rad + 1.0) - (position.x < 0.0 ? len : 0.0)) + vec2(-dir.y, dir.x) * position.y * (rad + 1.0);
    vQ = vec2(position.x < 0.0 ? -len - rad - 1.0 : rad + 1.0, position.y * (rad + 1.0));
    vLen = len;
    vA = uMote.x * min(e0, e1) * (0.35 + 0.65 * aSeed.x) * smoothstep(0.3, 0.6, c.w / uRange) / (1.0 + len * 0.02);
    vHot = rad;
    gl_Position = vec4((s + px) / uView * 2.0, c.z / c.w, 1.0);
  }
`,an=`
  uniform vec3 uDust;
  uniform float uLit;
  varying vec2 vQ;
  varying float vA;
  varying float vLen;
  varying float vHot;
  void main() {
    float x = clamp(vQ.x, -vLen, 0.0);
    float d = length(vQ - vec2(x, 0.0));
    float a = (1.0 - smoothstep(vHot - 0.6, vHot + 0.7, d)) * vA * (vLen > 0.5 ? 1.0 + x / vLen * 0.85 : 1.0);
    gl_FragColor = vec4(uDust * a, a * mix(0.3, 0.8, uLit));
  }
`,on=`
  ${r}
  uniform vec4 uBeam;     // x, z, сила, высота диска
  varying vec3 vP;
  varying vec3 vN;
  varying float vPart;
  void main() {
    vec3 p = position;
    vPart = uv.x;
    if (vPart < 0.5) p.y = mix(-4.2, uBeam.w, position.y);
    else p.y = uBeam.w + position.y;
    p.xz = p.xz * (vPart < 0.5 ? 0.4 + 0.6 * uBeam.z : 1.0) + uBeam.xy;
    vP = vec3(position.x, position.y, position.z);
    vN = normal;
    gl_Position = uVP * vec4(p, 1.0);
  }
`,sn=`
  ${r}
  uniform vec4 uBeam;
  uniform vec3 uEye;
  varying vec3 vP;
  varying vec3 vN;
  varying float vPart;
  void main() {
    vec3 cold = mix(vec3(0.72, 0.88, 0.84), vec3(0.20, 0.42, 0.44), uLit);
    if (vPart < 0.5) {
      vec3 v = normalize(vec3(uEye.x, 0.0, uEye.z));
      float face = abs(dot(normalize(vec3(vN.x, 0.0, vN.z)), v));
      float up = vP.y;
      float rung = 0.75 + 0.25 * sin(up * 38.0 - uTime * 3.0);
      float a = uBeam.z * (0.06 + 0.17 * face * face) * smoothstep(0.0, 0.25, up) * (0.5 + 0.5 * up) * rung;
      gl_FragColor = vec4(cold * a, a * mix(0.4, 1.0, uLit));
      return;
    }
    float a = smoothstep(0.05, 0.5, uBeam.z);
    float lamp = smoothstep(0.80, 0.97, cos(atan(vP.z, vP.x) * 10.0 + uTime * 1.4)) * smoothstep(1.35, 1.7, length(vP.xz));
    vec3 hull = mix(vec3(0.16, 0.19, 0.20), vec3(0.42, 0.46, 0.46), uLit) * (0.6 + 0.8 * max(vN.y, 0.0)) + cold * max(-vN.y, 0.0) * 0.5;
    gl_FragColor = vec4((hull + cold * lamp * 0.7) * a, a);
  }
`,G=600,K=G,q=601,cn=-1,J=14,Y=26,X=2048,ln=[-.25,-.1,-.05,-.01,.01,.05,.1,.25],un=12,dn=[T+.52,T+.86],Z=e=>e<0?0:e>1?1:e,Q=e=>new Float32Array(e),$=(e,t)=>{let n=new D(Q(e*t),t);return n.setUsage(w),n},er=class{angle=Q(q);angleTo=Q(q);pushA=Q(q);pushR=Q(q);r=Q(q);rV=Q(q);rTo=Q(q);h=Q(q);hV=Q(q);hTo=Q(q);size=Q(q);sizeTo=Q(q);rgb=Q(q*3);rgbTo=Q(q*3);glow=Q(q);alarm=Q(q);alarmTo=Q(q);alpha=Q(q);light=Q(q).fill(1);x=Q(q);y=Q(q);z=Q(q);depth=Q(q);lift=Q(q);out=new Uint8Array(q);grey=Q(q);was=new Uint8Array(q);boss=new Uint8Array(q)},tr=class{from=new Int16Array(72);to=new Int16Array(72);start=Q(72);duration=Q(72);weight=Q(72);side=Q(72);own=new Uint8Array(72);arrived=new Uint8Array(72)},nr=class{canvas;renderer;scene=new z;rig;governor;calm;resizer;labels;b=new er;arcs=new tr;order=new Int16Array(q);orderTotal=-1;vp=new o;u={uVP:{value:new o},uView:{value:new f(1,1)},uStress:{value:0},uTime:{value:0},uRange:{value:50},uFocal:{value:1},uPriceRet:{value:0},uRipple:{value:0},uEye:{value:new a},uBg:{value:new a},uCenter:{value:new f},uPool:{value:new f(1,1)},uSectors:{value:null},uInk:{value:new a},uEmber:{value:new a},uBid:{value:new a},uAsk:{value:new a},uLit:{value:0},uBreak:{value:0},uCold:{value:0},uDry:{value:0},uHack:{value:0},uGlow:{value:new a},uAir:{value:new d},uWave:{value:Array.from({length:4},()=>new d)},uBulge:{value:new d},uSweep:{value:new d(0,0,1,0)},uSweepCol:{value:new a},uSpiral:{value:new f},uMinor:{value:.05},uPhase:{value:new a},uFlowV:{value:new a},uMote:{value:new f},uDust:{value:new a},uBeam:{value:new d}};pal=g();fx;moteGeo=new c;beam=null;clock=0;lastFlight=-99;lastNow=0;star={whale:-1,cat:-1,prophet:-1,fund:-1};stands=new Uint8Array;beadPos=$(q,4);beadTint=$(q,4);beadState=$(q,4);beadGeo=new c;linePos=new v(Q(10104),3).setUsage(w);lineCol=new v(Q(13472),4).setUsage(w);lineGeo=new y;lineCount=0;arcFrom=$(72,3);arcCtrl=$(72,3);arcTo=$(72,3);arcColFrom=$(72,3);arcColTo=$(72,3);arcFx=$(72,4);arcGeo=new c;bookLevel=$(28,4);bookTo=Q(28);bookNow=Q(28);bookMax=1;gap=.2;gapTo=.2;bookFlash=Q(2);sectorData=new Uint8Array(X*4);sectorTex=new et(this.sectorData,X,1);disposables=[];roster=[];indexOf=new Map;layout=p([],!1);count=0;hasPlayer=!1;born=!1;scale={price:100,qty:1};refPrice=0;refCapital=0;priceRet=0;priceRetV=0;priceRetTo=0;stress=0;stressTo=0;running=!0;speed=1;avgQty=0;arcTokens=6;lastUpdate=0;picked=new Uint8Array(256);selected=null;selectedSlot=-2;dim=1;pickers=[];time=0;raf=0;lastFrame=0;lost=!1;dpr=0;constructor(e,t={}){this.canvas=e,this.calm=t.reducedMotion??matchMedia(`(prefers-reduced-motion: reduce)`).matches,this.fx=new oe(this.calm);let n=matchMedia(`(pointer: coarse)`).matches||(navigator.hardwareConcurrency||8)<=4;this.governor=new S(t.quality??`auto`,n?2:1),this.renderer=new _({canvas:e,antialias:t.quality!==`low`,alpha:!1,stencil:!1,powerPreference:`high-performance`}),this.renderer.autoClear=!0,this.paint(),this.rig=new re(e,this.calm,(e,t,n)=>this.tap(e,t,n),(t,n)=>{e.style.cursor=this.pick(t,n,10)===null?`grab`:`pointer`}),e.style.cursor=`grab`;let r=new v(new Float32Array([-1,-1,0,1,-1,0,-1,1,0,1,1,0]),3);this.buildBackdrop(r),this.buildBook(),this.buildDial(),this.buildLines(),this.buildArcs(),this.buildBeads(r),this.buildMotes(r),this.buildBeam(),this.labels=new de(r,this.material(tn,nn,{depthTest:!1})),this.add(this.labels.mesh,7),this.resizer=new ResizeObserver(()=>this.resize()),this.resizer.observe(e),e.addEventListener(`webglcontextlost`,this.onLost),e.addEventListener(`webglcontextrestored`,this.onRestored),document.fonts?.ready.then(()=>this.refreshLabels(),()=>void 0),this.resize()}material(e,t,n={}){let r=new se({uniforms:{...this.u},vertexShader:e,fragmentShader:t,transparent:!0,premultipliedAlpha:!0,depthWrite:!1,...n});return this.disposables.push(r),r}add(e,t){e.frustumCulled=!1,e.matrixAutoUpdate=!1,e.renderOrder=t,this.scene.add(e),this.disposables.push(e.geometry)}buildBackdrop(e){let t=new y;t.setAttribute(`position`,e),t.setIndex([0,1,2,2,1,3]),this.add(new s(t,this.material(tt,nt,{transparent:!1,depthTest:!1})),-1)}buildBook(){let e=new u(1,1,1,48,1),t=new c;t.setAttribute(`position`,e.getAttribute(`position`)),t.setAttribute(`normal`,e.getAttribute(`normal`)),t.setIndex(e.getIndex()),t.setAttribute(`aLevel`,this.bookLevel),t.instanceCount=28,this.add(new s(t,this.material(at,ot,{transparent:!1,depthWrite:!0})),0)}buildDial(){let e=Q(19575),t=[],n=0;for(let r=0;r<=44;r++){let i=C+(T-C)*r/44;for(let a=0;a<=144;a++)if(e[n++]=i,e[n++]=0,e[n++]=a/144*j,r<44&&a<144){let e=r*145+a,n=e+144+1;t.push(e,n,e+1,e+1,n,n+1)}}let r=new y;r.setAttribute(`position`,new v(e,3)),r.setIndex(t),this.sectorTex.wrapS=l,this.sectorTex.magFilter=this.sectorTex.minFilter=A,this.u.uSectors.value=this.sectorTex,this.disposables.push(this.sectorTex);let i=this.material(rt,it);i.side=2,i.forceSinglePass=!0,this.add(new s(r,i),1)}buildLines(){this.lineGeo.setAttribute(`position`,this.linePos),this.lineGeo.setAttribute(`aColor`,this.lineCol),this.add(new k(this.lineGeo,this.material(st,ct)),2)}buildArcs(){let e=Q(162),t=[];for(let n=0;n<=Y;n++)e.set([n/Y,-1,0,n/Y,1,0],n*6),n<Y&&t.push(n*2,n*2+1,n*2+2,n*2+2,n*2+1,n*2+3);let n=this.arcGeo;n.setAttribute(`position`,new v(e,3)),n.setIndex(t),n.setAttribute(`aFrom`,this.arcFrom),n.setAttribute(`aCtrl`,this.arcCtrl),n.setAttribute(`aTo`,this.arcTo),n.setAttribute(`aColFrom`,this.arcColFrom),n.setAttribute(`aColTo`,this.arcColTo),n.setAttribute(`aFx`,this.arcFx),n.instanceCount=0;let r=this.material(lt,ut);r.side=2,r.forceSinglePass=!0,this.add(new s(n,r),3)}buildBeads(e){let t=this.beadGeo;t.setAttribute(`position`,e),t.setIndex([0,1,2,2,1,3]),t.setAttribute(`aPos`,this.beadPos),t.setAttribute(`aTint`,this.beadTint),t.setAttribute(`aState`,this.beadState),t.instanceCount=0,this.add(new s(t,this.material(dt,en)),4)}buildMotes(e){let t=this.moteGeo;t.setAttribute(`position`,e),t.setIndex([0,1,2,2,1,3]);let n=Q(2080);for(let e=0;e<520;e++)n.set([e*.754878%1,e*.569841%1,e*.438579%1,(e*.324718+.5)%1],e*4);t.setAttribute(`aSeed`,new D(n,4)),t.instanceCount=0,this.add(new s(t,this.material(rn,an)),5)}buildBeam(){let e=[[new u(.9,2.7,1,40,1,!0),0],[new u(.75,1.75,.22,40,1),1],[new u(.35,.75,.24,28,1),1]],t=[],n=[],r=[],i=[];e.forEach(([e,a],o)=>{let s=t.length/3,c=e.getAttribute(`position`),l=e.getAttribute(`normal`);for(let e=0;e<c.count;e++)t.push(c.getX(e),c.getY(e)+(a===0?.5:o===2?.23:0),c.getZ(e)),n.push(l.getX(e),l.getY(e),l.getZ(e)),r.push(a,0);let u=e.getIndex();if(u)for(let e=0;e<u.count;e++)i.push(u.getX(e)+s);e.dispose()});let a=new y;a.setAttribute(`position`,new v(new Float32Array(t),3)),a.setAttribute(`normal`,new v(new Float32Array(n),3)),a.setAttribute(`uv`,new v(new Float32Array(r),2)),a.setIndex(i);let o=this.material(on,sn);this.beam=new s(a,o),this.beam.visible=!1,this.add(this.beam,6)}set3(e,t){this.u[e].value.set(t[0],t[1],t[2])}paint(){let e=this.pal=g();this.set3(`uBg`,e.bg),this.set3(`uInk`,e.ink),this.set3(`uEmber`,e.ember),this.set3(`uBid`,e.bid),this.set3(`uAsk`,e.ask),this.u.uLit.value=+!!e.light}setTheme(){this.paint(),this.relayout(),this.b.rgb.set(this.b.rgbTo),this.raf===0&&this.born&&!this.lost&&this.renderFrame(0)}setScale(e){this.scale=e}setRoster(e){let t=e.length===this.roster.length&&e.every((e,t)=>e.id===this.roster[t]?.id)&&e.some((e,t)=>e.strategyId!==this.roster[t]?.strategyId);this.roster=e.length>G?e.slice(0,G):e,this.count=this.roster.length,this.indexOf.clear(),this.roster.forEach((e,t)=>{this.indexOf.set(e.id,t),this.b.boss[t]=+!!e.strategyId.startsWith(`boss-`)}),t||(this.hasPlayer=!1,this.forget()),this.relayout(),this.setSelected(this.selected)}forget(){this.lastNow=0,this.stands=new Uint8Array(this.layout.sectors.length),this.fx.reset(),this.b.out.fill(0),this.b.was.fill(0),this.star.whale=this.star.cat=this.star.prophet=this.star.fund=-1,this.refPrice=this.refCapital=0,this.priceRetTo=0,this.stressTo=0,this.avgQty=0,this.lastUpdate=0,this.arcs.duration.fill(0),this.b.alarmTo.fill(0),this.b.hTo.fill(0),this.b.pushA.fill(0),this.b.pushR.fill(0),this.bookMax=1}relayout(){let e=this.b;this.layout=p(this.roster,this.hasPlayer);let t=this.layout;this.stands.length!==t.sectors.length&&(this.stands=new Uint8Array(t.sectors.length)),this.stands.fill(0);for(let e=0;e<this.count;e++)this.b.out[e]===1&&(this.stands[t.sectorOf[e]]=1);for(let n=0;n<this.count;n++){let r=t.sectors[t.sectorOf[n]];if(!r)continue;let i=t.angle[n],a=e.angle[n];e.angleTo[n]=a+((i-a+Math.PI)%j+j)%j-Math.PI;let o=W(r.rgb);e.rgbTo.set(o,n*3),this.born||(e.angle[n]=this.calm?i:i-.5,e.angleTo[n]=i,e.r[n]=this.calm?9:11.5,e.rTo[n]=9,e.rgb.set(o,n*3),e.size[n]=e.sizeTo[n]=.15,e.alpha[n]=this.calm?1:-(n%17)*.03)}this.count>0&&(this.born=!0),e.angle[K]=e.angleTo[K]=t.playerAngle,e.rgb.set(this.pal.you,K*3),e.rgbTo.set(this.pal.you,K*3);let n=this.sectorData;n.fill(0);for(let e of t.sectors){let t=W(e.rgb),r=Math.ceil(e.from/j*X),i=Math.floor(e.to/j*X);for(let e=r;e<=i;e++){let r=(e%X+X)%X*4;n[r]=t[0]*255,n[r+1]=t[1]*255,n[r+2]=t[2]*255,n[r+3]=255}}this.sectorTex.needsUpdate=!0,this.refreshLabels()}refreshLabels(){this.labels.build(this.layout,this.hasPlayer,Math.min(3,window.devicePixelRatio||1),this.pal,this.stands)}slotOf(e){return e===1e3?this.hasPlayer?K:cn:this.indexOf.get(e)??cn}update(e){let t=this.b,n=Math.min(this.count,Math.floor(e.bots.length/3));e.now<this.lastNow&&this.forget(),this.lastNow=e.now,this.readOut(e);let r=e.player!==void 0;if(r!==this.hasPlayer&&(this.hasPlayer=r,r&&(t.r[K]=11,t.alpha[K]=0,t.h[K]=0),this.relayout(),this.setSelected(this.selected)),this.refPrice===0&&e.last>0&&(this.refPrice=e.last),this.refCapital===0&&n>0){let t=Array.from({length:n},(t,n)=>e.bots[n*3]).sort((e,t)=>e-t);this.refCapital=Math.max(1e-6,t[n>>1])}this.priceRetTo=this.refPrice>0?e.last/this.refPrice-1:0,this.stressTo=Z(e.stress),this.running=e.speed>0,this.speed=e.speed;for(let t=0;t<n;t++)this.aim(t,e.bots[t*3],e.bots[t*3+1],e.bots[t*3+2]);let i=e.player;if(i){let n=i.equity;this.aim(K,n/(this.scale.price*this.scale.qty),i.startEquity>0?n/i.startEquity-1:0,n>0?i.shares*e.last/n:0),t.sizeTo[K]=Math.max(.26,t.sizeTo[K])}this.separate(),t.alarmTo.fill(0);for(let n of e.alarmed){let e=this.slotOf(n);e>=0&&(t.alarmTo[e]=1)}this.fx.frame(e),this.readStarted(e.started??[]);for(let e=0;e<q;e++)t.was[e]=t.alarmTo[e];this.readBook(e),this.readTrades(e.trades)}readOut(e){let{out:t}=this.b;this.nextOut.fill(0);for(let t of e.bankrupt??[]){let e=this.slotOf(t);e>=0&&(this.nextOut[e]=2)}for(let t of e.dormant??[]){let e=this.slotOf(t);e>=0&&(this.nextOut[e]=1)}let n=!1;for(let e=0;e<this.count;e++)t[e]!==this.nextOut[e]&&(t[e]=this.nextOut[e],t[e]===1&&this.stands[this.layout.sectorOf[e]]===0&&(this.stands[this.layout.sectorOf[e]]=1,n=!0));n&&this.refreshLabels()}nextOut=new Uint8Array(q);readStarted(e){let t=this.b;for(let n of e){let e=.4+.6*Z(n.power);if(n.id===`whale-buy`||n.id===`whale-sell`)this.star.whale=this.newcomer(`whale`);else if(n.id===`cat`)this.star.cat=this.newcomer(``);else if(n.id===`bankruptcy`){let n=this.star.fund=this.newcomer(``);n>=0&&this.fx.wave(t.x[n],t.z[n],-.9*e,5)}else if(n.id===`prophet`){this.star.prophet=-1;for(let e=0;e<this.count&&this.star.prophet<0;e++)this.roster[e]?.strategyId===`noise`&&t.out[e]===0&&t.was[e]===0&&(this.star.prophet=e)}else n.id===`crash`||n.id===`flash-crash`?this.fx.wave(0,0,-1.25*e,n.id===`crash`?5.5:9,1):n.id===`panic`&&this.fx.wave(0,0,.5*e,8,1);let r=le(n.id)?ce[n.id]:void 0;r&&this.clock-this.lastFlight>un&&this.raf!==0&&(this.lastFlight=this.clock,this.rig.fly(r,this.speed>=20?2.8:this.speed>=5?4.2:5.6))}}newcomer(e){let t=this.b,n=-1,r=0;for(let i=0;i<this.count;i++){if(t.alarmTo[i]===0||t.was[i]===1)continue;let a=t.sizeTo[i]+(this.roster[i]?.strategyId===e?10:0);a>r&&(r=a,n=i)}return n}aim(e,t=0,n=0,r=0){let i=this.b;i.hTo[e]=E(Number.isFinite(n)?n:0);let a=h(Z(r)),o=Math.min(8.6,Math.max(C+.4,a));i.rTo[e]=o+(e<G?this.layout.spread[e]*.5:0);let s=t/(this.refCapital||1);i.sizeTo[e]=Math.min(.46,Math.max(.065,.135*Math.sqrt(Math.max(0,s)))),i.out[e]===1?(i.rTo[e]=dn[e&1],i.hTo[e]=0,i.sizeTo[e]=.075,i.pushA[e]=i.pushR[e]=0):i.out[e]===2?(i.hTo[e]=-2.7,i.sizeTo[e]=Math.max(.12,i.sizeTo[e]*.6)):i.boss[e]===1&&this.lone(e)&&(i.sizeTo[e]=Math.max(.5,i.sizeTo[e]))}lone(e){return this.layout.sectors[this.layout.sectorOf[e]]?.count===1}separate(){let e=this.b,{members:t,angle:n,sectors:r}=this.layout;for(let i=0;i<t.length;i++){let a=t[i],o=r[i];if(o){for(let t=0;t<a.length;t++){let r=a[t];if(e.out[r]===0)for(let i=t+1;i<a.length;i++){let t=a[i];if(e.out[t]!==0)continue;let o=e.rTo[r]+e.pushR[r],s=e.rTo[t]+e.pushR[t],c=s-o,l=(e.sizeTo[r]+e.sizeTo[t])*1.12;if(c>l||c<-l)continue;let u=e.hTo[t]-e.hTo[r],d=(o+s)*.5,f=(n[t]+e.pushA[t]-n[r]-e.pushA[r])*d,p=Math.sqrt(c*c+u*u+f*f);if(p>=l)continue;let m=(l-p)/(p+.02)*.22,h=e.sizeTo[t]/(e.sizeTo[r]+e.sizeTo[t]);e.pushR[r]=e.pushR[r]-c*m*h,e.pushR[t]=e.pushR[t]+c*m*(1-h),e.pushA[r]=e.pushA[r]-f*m/d*h,e.pushA[t]=e.pushA[t]+f*m/d*(1-h)}}for(let t=0;t<a.length;t++){let r=a[t];if(e.out[r]!==0)continue;let i=Math.min(.9,8.9-e.rTo[r]);e.pushR[r]=Math.max(-.9,Math.min(i,e.pushR[r]*.985));let s=n[r];e.pushA[r]=Math.max(o.from-s,Math.min(o.to-s,e.pushA[r]*.985))}}}}readBook(e){let t=0;for(let n=0;n<J;n++)t=Math.max(t,e.bids[n]?.qty??0,e.asks[n]?.qty??0);t>0&&(this.bookMax=this.bookMax<=1?t:this.bookMax+(t-this.bookMax)*.06);for(let t=0;t<J;t++)for(let n=0;n<2;n++){let r=(n===0?e.bids[t]:e.asks[t])?.qty??0;this.bookTo[n*J+t]=r>0?.2+1.1*Math.min(1.1,Math.sqrt(r/this.bookMax)):0}if(e.bid!==null&&e.ask!==null&&e.last>0){let t=(e.ask-e.bid)/e.last;this.gapTo=.12+Math.min(1.5,t*160)}else this.gapTo=1.6}readTrades(e){let t=this.time,n=b[this.governor.tier]??b[0],r=this.lastUpdate===0?.08:Math.min(.5,t-this.lastUpdate);this.lastUpdate=t,this.arcTokens=Math.min(9,this.arcTokens+n.arcRate*r);let i=Math.min(e.length,this.picked.length);if(i===0)return;let a=0;for(let t=0;t<i;t++)a+=e[t].qty;let o=a/i;this.avgQty=this.avgQty===0?o:this.avgQty+(o-this.avgQty)*.05;let s=.5/(1+i/14);for(let t=0;t<i;t++){let n=e[t];this.picked[t]=0,this.spark(this.slotOf(n.buyer),s),this.spark(this.slotOf(n.seller),s);let r=+(n.taker===`buy`);this.bookFlash[r]=Math.min(1,this.bookFlash[r]+.35)}let c=7;for(;;){let t=-1,a=-1;for(let n=0;n<i;n++){if(this.picked[n]===1)continue;let r=e[n],i=r.qty+(this.isOwn(r)?1e12:0);i>a&&(a=i,t=n)}if(t<0)break;let o=a>=1e12;if(o?c--<=0:this.arcTokens<1)break;this.picked[t]=1,this.arcTokens=Math.max(o?-6:0,this.arcTokens-1),this.launch(e[t],o,n.arcs,r)}}isOwn(e){return e.buyer===1e3||e.seller===1e3||this.selected!==null&&(e.buyer===this.selected||e.seller===this.selected)}spark(e,t){e>=0&&(this.b.glow[e]=Math.min(1,this.b.glow[e]+t))}launch(e,t,n,r){let i=this.arcs,a=-1,o=1/0;for(let e=0;e<n;e++){if(i.duration[e]===0){a=e;break}let t=1-(this.time-i.start[e])/i.duration[e],n=i.weight[e]*t+i.own[e]*2;n<o&&(o=n,a=e)}if(a<0)return;let s=Z(Math.sqrt(e.qty/(this.avgQty||1))/2.4);i.from[a]=this.slotOf(e.seller),i.to[a]=this.slotOf(e.buyer),i.start[a]=this.time+Math.random()*r,i.duration[a]=(this.speed>=20?.75:this.speed>=5?1:1.35)*(t?1.25:1)*(1+2.6*this.fx.on(`latency`)),i.weight[a]=t?Math.max(.7,s):s,i.side[a]=e.taker===`buy`?1:-1,i.own[a]=+!!t,i.arrived[a]=0}setSelected(e){this.selected=e,this.selectedSlot=e===null?-2:this.slotOf(e);let t=this.selectedSlot;this.labels.selectedSector=t>=0&&t<G?this.layout.sectorOf[t]:-1}onPick(e){this.pickers.push(e)}tap(e,t,n){let r=this.pick(e,t,n?20:14);for(let e of this.pickers)e(r)}pick(e,t,n){let r=this.canvas.getBoundingClientRect(),i=e-r.left,a=t-r.top,o=-1,s=n,c=this.scratch;for(let e=0;e<this.count+ +!!this.hasPlayer;e++){let t=e<this.count?e:K;if(!this.toScreen(t,c))continue;let n=Math.hypot(c.x-i,c.y-a),r=Math.max(0,n-c.z)+n*.05;r<s&&(s=r,o=t)}return o<0?null:o===K?ee:this.roster[o].id}scratch=new a;toScreen(e,t){let n=this.b,r=this.vp.elements,i=n.x[e],a=n.y[e],o=n.z[e],s=r[3]*i+r[7]*a+r[11]*o+r[15];return s<=.01?!1:(t.set(((r[0]*i+r[4]*a+r[8]*o+r[12])/s*.5+.5)*this.rig.width,(.5-(r[1]*i+r[5]*a+r[9]*o+r[13])/s*.5)*this.rig.height,n.size[e]*this.rig.focal/s),!0)}project(e){let t=this.slotOf(e);if(t<0||!this.toScreen(t,this.scratch))return null;let n=this.canvas.getBoundingClientRect();return{x:this.scratch.x+n.left,y:this.scratch.y+n.top}}setInsets(e){this.rig.setInsets(e)}setQuality(e){this.governor.set(e),this.resize()}stats(){return{fps:Math.round(this.governor.fps*10)/10,quality:(b[this.governor.tier]??b[0]).quality,drawCalls:this.renderer.info.render.calls}}resize(){let e=Math.max(1,this.canvas.clientWidth),t=Math.max(1,this.canvas.clientHeight),n=Math.min(window.devicePixelRatio||1,(b[this.governor.tier]??b[0]).maxDpr);(e!==this.rig.width||t!==this.rig.height)&&this.rig.resize(e,t),this.dpr=n,this.renderer.setPixelRatio(n),this.renderer.setSize(e,t,!1),this.moteGeo.instanceCount=this.calm?0:(b[this.governor.tier]??b[0]).motes,this.u.uView.value.set(e,t),this.u.uFocal.value=this.rig.focal,this.raf===0&&this.born&&!this.lost&&this.renderFrame(0)}onLost=e=>{e.preventDefault(),this.lost=!0};onRestored=()=>{this.lost=!1,this.resize()};start(){if(this.raf!==0)return;this.lastFrame=0;let e=t=>{this.raf=requestAnimationFrame(e);let n=this.lastFrame===0?1/60:(t-this.lastFrame)/1e3;this.lastFrame=t,this.lost||((this.governor.sample(n)||Math.min(window.devicePixelRatio||1,b[this.governor.tier].maxDpr)!==this.dpr)&&this.resize(),this.renderFrame(Math.min(.1,n)))};this.raf=requestAnimationFrame(e)}stop(){cancelAnimationFrame(this.raf),this.raf=0}dispose(){this.stop(),this.resizer.disconnect(),this.rig.dispose(),this.canvas.removeEventListener(`webglcontextlost`,this.onLost),this.canvas.removeEventListener(`webglcontextrestored`,this.onRestored),this.labels.dispose();for(let e of this.disposables)e.dispose();this.pickers.length=0,this.renderer.dispose(),this.renderer.forceContextLoss()}renderFrame(e){this.clock+=e,this.time+=e*(1-.97*this.fx.on(`halt`)),this.move(e);let t=this.star.whale;this.fx.step(e,t<0?0:this.b.x[t],t<0?0:this.b.z[t]);let{rig:n,u:r}=this;n.update(e,this.time,this.stress,this.running);let i=n.camera;this.vp.multiplyMatrices(i.projectionMatrix,i.matrixWorldInverse),r.uVP.value.copy(this.vp),r.uEye.value.copy(i.position),r.uRange.value=n.range,r.uTime.value=this.time%600,r.uStress.value=this.stress,r.uPriceRet.value=this.priceRet,r.uRipple.value=this.ripple,this.air();let a=this.vp.elements;r.uCenter.value.set(a[12]/a[15],a[13]/a[15]);let o=n.pxPerUnit*9;r.uPool.value.set(o*2.3/n.width,o*1.5/n.height),this.placeBeads(e),this.drawBeads(),this.drawLines(),this.drawArcs(e),this.drawBook(e),this.labels.update(a,n.width,n.height,e,this.dim,n.range,n.freeLeft,n.freeRight),this.renderer.render(this.scene,i)}air(){let{fx:e,u:t,pal:n}=this,r=e=>t[e].value,i=e.weather(1),a=e.weather(2),o=e.weather(3),s=.55+.45*e.power,c=e.on(`halt`),l=this.stress,u,d,f;n.light?(u=.03-.035*i-.05*a*s+.02*o*s-.05*c,d=.03-.03*i-.095*a*s+.012*o*s-.02*c,f=.03-.02*i-.11*a*s-.05*o*s):(u=.05-.016*i+.034*a*s+.062*o*s-.03*c+.06*l,d=.053-.002*i-.012*a*s+.046*o*s-.006*c-.012*l,f=.051+.012*i-.022*a*s+.012*o*s+.03*c-.03*l);let p=e.on(`greed`);if(p>0){let e=p*(this.calm?.5:.5+.5*Math.sin(this.time*1.8))*.03;u+=e,d+=e*.75}t.uGlow.value.set(u,d,f),r(`uAir`).set((n.light?.05:.12)+.05*i+(n.light?.1:.3)*a*s,this.calm?0:a*s*.8,e.on(`full-moon`),+!!n.light);let m=t.uWave.value;for(let t=0;t<4;t++)m[t].fromArray(e.waves,t*4);r(`uBulge`).set(e.dome,e.needle,(this.calm?.3:.6)*e.on(`full-moon`),e.tide);let h=e.on(`good-news`),g=e.on(`bad-news`);r(`uSweep`).set(e.sweepAt%j,Math.max(h,g),h>=g?1:-1,-(e.drift%1)),this.set3(`uSweepCol`,h>=g?n.up:n.down),t.uSpiral.value.set(e.on(`pump-dump`),e.spin),t.uMinor.value=.05+.14*e.on(`inflation`),t.uBreak.value=e.on(`outage`),t.uCold.value=c,t.uDry.value=e.on(`drought`),t.uHack.value=e.on(`hackers`),this.ink=e.inkOf(n),this.set3(`uInk`,this.ink),this.set3(`uDust`,O(O(this.ink,n.ember,.6*a),n.light?[.5,.36,.12]:[1,.88,.66],.7*o)),t.uPhase.value.set(e.swirl,e.rise,e.radial),t.uFlowV.value.fromArray(e.moteV),t.uMote.value.set(e.moteAlpha,e.moteStreak);let _=e.on(`aliens`);if(this.beam&&(this.beam.visible=_>.01),_>.01){let e=this.calm?.6:this.time*.28;r(`uBeam`).set(Math.cos(e)*4.6,Math.sin(e*1.31)*4.4,_,4.3+(1-_)*6)}}ink=[.86,.83,.76];get ripple(){return this.calm?0:this.stress*.15}move(e){let t=this.priceRet-this.priceRetTo,n=(this.priceRetV+4.2*t)*e,r=Math.exp(-4.2*e);this.priceRet=this.priceRetTo+(t+n)*r,this.priceRetV=(this.priceRetV-4.2*n)*r,this.stress+=(this.stressTo-this.stress)*(1-Math.exp(-e*(this.stressTo>this.stress?2.4:.8))),this.dim+=((this.selectedSlot>=-1?.45:1)-this.dim)*(1-Math.exp(-e*6))}surface(e){let t=Z((9-e)/(9-C)),n=E(t*this.priceRet);if(this.stress>.002&&!this.calm){let t=Z((T-e)/(T-C));n+=this.ripple*Math.sin(e*1.9-this.time%600*5.2)*t*t*(3-2*t)}return n}placeBeads(e){let t=this.b,n=Math.exp(-4.2*e),r=1-Math.exp(-e*2.6),i=1-Math.exp(-e*3),a=1-Math.exp(-e*2.2),o=Math.exp(-e*3.2),s=this.vp.elements,c=this.count+ +!!this.hasPlayer,l=this.selectedSlot,u=this.labels.selectedSector,{fx:d}=this,f=d.on(`panic`),p=d.on(`meme`),m=d.on(`hackers`),h=d.on(`cat`),g=d.on(`aliens`),_=d.on(`bankruptcy`);for(let b=0;b<c;b++){let c=b<this.count?b:K,j=t.size[c]+(t.sizeTo[c]-t.size[c])*i;t.size[c]=j;let k=1.5+.42/(j+.12),x=Math.exp(-k*e),S=t.out[c],C=t.rTo[c]+t.pushR[c],W=t.r[c]-C,T=(t.rV[c]+k*W)*e;t.r[c]=C+(W+T)*x,t.rV[c]=(t.rV[c]-k*T)*x;let E=t.h[c]-t.hTo[c],A=(t.hV[c]+4.2*E)*e;t.h[c]=t.hTo[c]+(E+A)*n,t.hV[c]=(t.hV[c]-4.2*A)*n,t.angle[c]=t.angle[c]+(t.angleTo[c]+t.pushA[c]-t.angle[c])*r;for(let e=c*3;e<c*3+3;e++)t.rgb[e]=t.rgb[e]+(t.rgbTo[e]-t.rgb[e])*a;t.glow[c]=t.glow[c]*o,t.alarm[c]=t.alarm[c]+(t.alarmTo[c]-t.alarm[c])*i,t.grey[c]=t.grey[c]+((S===0?0:1)-t.grey[c])*i;let O=l<-1||c===l||c===K?1:c<G&&this.layout.sectorOf[c]===u?.85:.34;t.alpha[c]=t.alpha[c]+(t.alpha[c]<0?e:(1-t.alpha[c])*i),t.light[c]=t.light[c]+(O-t.light[c])*i;let v=t.r[c],w=0,y=t.angle[c],z=S===0?d.lift(Math.cos(y)*v,Math.sin(y)*v,v,y):0;t.lift[c]=z;let N=t.h[c]+z+(this.stress>.002&&S===0?this.surface(v)-this.flat(v):0);if(!this.calm){let e=this.time*(.5+c%7*.07)+c*2.4,n=this.running?1:.25;if(N+=Math.sin(e)*.035*n,y+=Math.cos(e*.8)*.004*n,t.alarm[c]>.02&&this.running&&(N+=Math.sin(this.time*17+c*1.7)*(.05+.11*f)*t.alarm[c]),p>.01&&S===0){let e=Math.max(0,Math.cos(y-this.time*1.9));N+=p*1.15*e*e*e*e*e*e*e*e}if(m>.01&&t.alarm[c]>.1){let e=Math.floor(this.time*3+c*.37)*12.9898+c*78.233;N+=Math.sin(e)*43758.5%1*.5*m*t.alarm[c],y+=Math.sin(e+1)*43758.5%1*.05*m*t.alarm[c]}if(h>.01&&c===this.star.cat){let e=this.time*2.6;y+=h*(Math.sin(e)*.9+Math.sin(e*2.7)*.4),N+=h*(1.6+Math.sin(e*1.9)*1.3),w=h*Math.sin(e*1.4)*2.2}}_>.01&&c===this.star.fund&&S===0&&(N-=3*_,t.grey[c]=Math.max(t.grey[c],.8*_)),g>.01&&t.alarm[c]>.02&&(N+=g*t.alarm[c]*(2.1+c%9*.22));let P=Math.max(1.4,v+w),ee=Math.cos(y)*P,F=Math.sin(y)*P;t.x[c]=ee,t.y[c]=N,t.z[c]=F,t.depth[c]=s[3]*ee+s[7]*N+s[11]*F+s[15]}}flat(e){return E(Z((9-e)/(9-C))*this.priceRet)}drawBeads(){let{b:e,order:t}=this,n=this.count+ +!!this.hasPlayer;if(this.orderTotal!==n){this.orderTotal=n;for(let e=0;e<n;e++)t[e]=e<this.count?e:K}for(let r=1;r<n;r++){let n=t[r],i=e.depth[n],a=r-1;for(;a>=0&&e.depth[t[a]]<i;)t[a+1]=t[a],a--;t[a+1]=n}let r=this.beadPos.array,i=this.beadTint.array,a=this.beadState.array,{fx:o,ink:s}=this,c=o.on(`recession`)*.65,l=this.calm?.2*o.on(`greed`):o.on(`greed`)*(.22+.22*Math.sin(this.time*1.8)),u=this.star.cat,d=o.on(`cat`),f=Math.min(1.45,Math.max(1,25/this.rig.pxPerUnit));for(let o=0;o<n;o++){let n=t[o],p=o*4;r[p]=e.x[n],r[p+1]=e.y[n],r[p+2]=e.z[n],r[p+3]=Math.max(e.size[n],Math.min(.32,e.size[n]*f))*(1+.16*e.glow[n]+(n===u?.5*d:0));let m=e.rgb[n*3],h=e.rgb[n*3+1],g=e.rgb[n*3+2],_=n===K?0:Math.max(e.grey[n]*(e.out[n]===1?.55:.85),c),b=(m*.3+h*.59+g*.11)*(1-_*.2);i[p]=m+(b*s[0]*1.15-m)*_,i[p+1]=h+(b*s[1]*1.15-h)*_,i[p+2]=g+(b*s[2]*1.15-g)*_,i[p+3]=Z(e.alpha[n]),a[p]=Math.min(1,e.glow[n]+(e.out[n]===0?l:0)),a[p+1]=e.alarm[n]*(this.calm?.7:.7+.3*Math.sin(this.time*6+n)),a[p+3]=e.light[n]*(1-e.grey[n]*.5),a[p+2]=+(n===this.selectedSlot)+(n===K?2:0)+(n<G&&e.boss[n]===1&&this.lone(n)?4:0)}this.beadGeo.instanceCount=n,this.flush(this.beadPos,n),this.flush(this.beadTint,n),this.flush(this.beadState,n)}flush(e,t){e.clearUpdateRanges(),e.addUpdateRange(0,t*e.itemSize),e.needsUpdate=!0}vertex(e,t,n,r,i,a,o){let s=this.linePos.array,c=this.lineCol.array,l=this.lineCount++;s[l*3]=e,s[l*3+1]=t,s[l*3+2]=n,c[l*4]=r,c[l*4+1]=i,c[l*4+2]=a,c[l*4+3]=o}drawLines(){let e=this.b;this.lineCount=0;let[t,n,r]=this.ink,i=E(.25);this.vertex(0,-i,0,t,n,r,.3),this.vertex(0,i,0,t,n,r,.3);let a=-Math.sin(this.rig.azimuth),o=Math.cos(this.rig.azimuth);for(let e of ln){let i=E(e),s=Math.abs(e)===.1||Math.abs(e)===.25?.34:.17;this.vertex(-a*s,i,-o*s,t,n,r,.4),this.vertex(a*s,i,o*s,t,n,r,.4)}let s=this.count+ +!!this.hasPlayer;for(let t=0;t<s;t++){let n=t<this.count?t:K,r=e.rgb[n*3],i=e.rgb[n*3+1],a=e.rgb[n*3+2],o=Z(e.alpha[n])*e.light[n];if(e.out[n]===1)continue;let s=n===this.selectedSlot||n===K,c=e.y[n],l=this.surface(e.r[n])+e.lift[n],u=(s?.95:.5)*o*(1-e.grey[n]);this.vertex(e.x[n],c,e.z[n],r,i,a,u),this.vertex(e.x[n],l,e.z[n],r,i,a,u*.35);let d=n===K?this.layout.playerAngle:this.layout.angle[n],f=Math.cos(d),p=Math.sin(d),m=T-.22,h=.1+.8*e.size[n],g=Math.min(1,(s?.95:.42)+e.glow[n]*.6)*(.35+.65*o);this.vertex(f*m,0,p*m,r,i,a,g),this.vertex(f*(m+h),0,p*(m+h),r,i,a,g)}this.drawSigns(),this.lineGeo.setDrawRange(0,this.lineCount),this.flush(this.linePos,this.lineCount),this.flush(this.lineCol,this.lineCount)}segment(e,t,n,r,i,a,o,s,c=s){this.vertex(e,t,n,o[0],o[1],o[2],s),this.vertex(r,i,a,o[0],o[1],o[2],c)}circle(e,t,n,r){for(let i=0;i<48;i++){let a=i/48*j,o=(i+1)/48*j;this.segment(Math.cos(a)*e,t,Math.sin(a)*e,Math.cos(o)*e,t,Math.sin(o)*e,n,r)}}drawSigns(){let{fx:e,b:t,pal:n}=this,r=E(this.priceRet),i=e.on(`tax`);if(i>.01){let e=.95*i;this.circle(2.15,r+e,n.ember,.75*i),this.circle(2.15,r-e,n.ember,.4*i);for(let t=0;t<40;t++){let a=t/40*j,o=Math.cos(a)*2.15,s=Math.sin(a)*2.15;this.segment(o,r-e,s,o,r+e,s,n.ember,.3*i,.6*i)}}let a=e.on(`narrow-band`);if(a>.01)for(let e of[-1,1]){let t=r+e*(.42+(1-a)*2.6);this.circle(1.9,t,this.ink,.85*a),this.circle(1.2,t,this.ink,.4*a);for(let e=0;e<16;e++){let n=e/16*j;this.segment(Math.cos(n)*1.9,t,Math.sin(n)*1.9,Math.cos(n)*.2,t,Math.sin(n)*.2,this.ink,.4*a,.1*a)}}let o=e.on(`collusion`);if(o>.01){let e=O(n.ink,n.down,.45),i=-1,a=-1,s=0;for(let n=0;n<this.count&&s<34;n++){if(this.roster[n]?.strategyId!==`maker`)continue;let c=this.calm?.5:.35+.35*Math.sin(this.time*2.4-s*.7);a>=0?this.segment(t.x[a],t.y[a],t.z[a],t.x[n],t.y[n],t.z[n],e,o*(.35+c)):i=n,this.segment(t.x[n],t.y[n],t.z[n],0,r,0,e,o*.4*(.4+c),o*.05),a=n,s++}s>2&&this.segment(t.x[a],t.y[a],t.z[a],t.x[i],t.y[i],t.z[i],e,o*.5)}let s=this.star.prophet,c=e.on(`prophet`);if(c>.01&&s>=0){let e=t.x[s],r=t.y[s],i=t.z[s],a=r+3.2*c;this.segment(e,r,i,e,a,i,n.ink,.95*c,.15);for(let t=0;t<3;t++){let r=.3+.22*t+(this.calm?0:.05*Math.sin(this.time*1.6+t));for(let o=0;o<20;o++){let s=o/20*j,l=(o+1)/20*j;this.segment(e+Math.cos(s)*r,a-t*.5,i+Math.sin(s)*r,e+Math.cos(l)*r,a-t*.5,i+Math.sin(l)*r,n.ink,(.8-.2*t)*c)}}let o=0;for(let r=0;r<this.count&&o<60;r++)t.alarm[r]<.05||r===s||(this.segment(e,a,i,t.x[r],t.y[r],t.z[r],n.ink,.3*c*t.alarm[r],.05),o++)}let l=e.on(`bankruptcy`);if(l>.01&&this.star.fund>=0){let e=this.star.fund;this.segment(t.x[e],5.2,t.z[e],t.x[e],-3.4,t.z[e],n.ember,.75*l,.1)}}endpoint(e,t,n,r,i){let a=this.b,o=n*3;r<0?(e[o]=0,e[o+1]=i,e[o+2]=0,t[o]=this.ink[0],t[o+1]=this.ink[1],t[o+2]=this.ink[2]):(e[o]=a.x[r],e[o+1]=a.y[r],e[o+2]=a.z[r],t[o]=a.rgb[r*3],t[o+1]=a.rgb[r*3+1],t[o+2]=a.rgb[r*3+2])}drawArcs(e){let t=this.arcs,n=this.arcFrom.array,r=this.arcTo.array,i=this.arcCtrl.array,a=this.arcColFrom.array,o=this.arcColTo.array,s=this.arcFx.array,c=E(this.priceRet),l=0;for(let u=0;u<72;u++){let d=t.duration[u];if(d===0)continue;let f=(this.time-t.start[u])/d;if(f>=1){t.duration[u]=0;continue}if(f<0)continue;let p=t.weight[u],m=t.own[u]===1;f<=e/d&&this.spark(t.from[u],.35+.5*p),f>.72&&t.arrived[u]===0&&(t.arrived[u]=1,this.spark(t.to[u],.35+.5*p)),this.endpoint(n,a,l,t.from[u],c),this.endpoint(r,o,l,t.to[u],c);let h=l*3,g=t.side[u]*(1.5+.9*p);i[h]=(n[h]+r[h])*.5*.3,i[h+1]=c*.6+(n[h+1]+r[h+1])*.2+g,i[h+2]=(n[h+2]+r[h+2])*.5*.3;let _=l*4;s[_]=f,s[_+1]=m?1.6:.55+1.15*p,s[_+2]=m?1:(.34+.6*p)*(.4+.6*this.dim),s[_+3]=+!!this.calm,l++}this.arcGeo.instanceCount=l,l!==0&&(this.flush(this.arcFrom,l),this.flush(this.arcTo,l),this.flush(this.arcCtrl,l),this.flush(this.arcColFrom,l),this.flush(this.arcColTo,l),this.flush(this.arcFx,l))}drawBook(e){let t=1-Math.exp(-e*7);this.gap+=(this.gapTo-this.gap)*t;let n=E(this.priceRet),r=this.bookLevel.array,i=1-.55*this.fx.on(`drought`);for(let a=0;a<2;a++){this.bookFlash[a]=this.bookFlash[a]*Math.exp(-e*5);for(let e=0;e<J;e++){let o=a*J+e;this.bookNow[o]=this.bookNow[o]+(this.bookTo[o]-this.bookNow[o])*t;let s=o*4,c=a===0?-1:1;r[s]=n+c*(this.gap/2+.05+e*.115),r[s+1]=this.bookNow[o]>.03?this.bookNow[o]*i:0,r[s+2]=c,r[s+3]=e===0?this.bookFlash[a]:0}}this.bookLevel.needsUpdate=!0}};export{nr as ArenaScene};
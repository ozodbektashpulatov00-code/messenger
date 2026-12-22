// Fondagi stikerni tiniqroq ko'rsatish: 512 pikselli rasm/video butun ekranga cho'zilganda xira bo'lmasin.
// Telefonning grafik chipida (WebGL2) ishlaydi: 1) chetlar yo'nalishini hisobga olib 2 barobar kattalashtiradi,
// 2) chetlarni ingichkalashtirib, mayda tafsilotni kuchaytiradi, 3) ekranning haqiqiy pikselida chizadi.
// Faylda yo'q tafsilotni qo'shmaydi. WebGL2 bo'lmasa yoki telefon ulgurmasa, oddiy ko'rinish qoladi.
const SharpBg = (() => {
  const VS = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;
  const HEAD = `#version 300 es
precision highp float;precision highp sampler2D;
uniform sampler2D t,t2;uniform vec2 size,outSize;uniform vec4 view;uniform vec4 k;out vec4 o;
float L(vec3 c){return dot(c,vec3(.299,.587,.114));}
vec4 T(ivec2 p){return texelFetch(t,clamp(p,ivec2(0),ivec2(size)-1),0);}
`;
  // 1-bosqich: har nuqtada chet yo'nalishini topib, shu bo'ylab cho'zilgan yadro bilan 2 barobar kattalashtirish
  const FS_UP = HEAD + `
void main(){
  vec2 p=gl_FragCoord.xy*size/outSize-.5,b=floor(p),f=p-b;ivec2 i=ivec2(b);
  vec4 c[16];float l[16];
  for(int y=0;y<4;y++)for(int x=0;x<4;x++){int n=y*4+x;c[n]=T(i+ivec2(x-1,y-1));l[n]=L(c[n].rgb)+c[n].a*.5;}
  vec3 g=vec3(0);
  for(int y=1;y<3;y++)for(int x=1;x<3;x++){
    int n=y*4+x;float w=(x==1?1.-f.x:f.x)*(y==1?1.-f.y:f.y);
    float dx=l[n+1]-l[n-1],dy=l[n+4]-l[n-4];
    g+=w*vec3(dx*dx,dy*dy,dx*dy);
  }
  float tr=g.x+g.y,d=sqrt(max((g.x-g.y)*(g.x-g.y)+4.*g.z*g.z,0.));
  float coh=d/(tr+1e-4)*smoothstep(.0004,.01,tr);
  float a=.5*atan(2.*g.z,g.x-g.y);vec2 n=vec2(cos(a),sin(a));
  vec2 s=vec2(1.+.25*coh,1.-.45*coh);
  vec4 sum=vec4(0);float ws=0.;
  for(int y=0;y<4;y++)for(int x=0;x<4;x++){
    vec2 q=vec2(float(x)-1.,float(y)-1.)-f;
    q=vec2(dot(q,n),dot(q,vec2(-n.y,n.x)))*s;
    float r=min(dot(q,q),4.);
    float w=(25./16.*(.4*r-1.)*(.4*r-1.)-9./16.)*(.25*r-1.)*(.25*r-1.);
    sum+=c[y*4+x]*w;ws+=w;
  }
  vec4 lo=min(min(c[5],c[6]),min(c[9],c[10])),hi=max(max(c[5],c[6]),max(c[9],c[10]));
  o=clamp(sum/ws,lo,hi);
}`;
  // 2-bosqich: chet kuchi xaritasi
  const FS_EDGE = HEAD + `
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  float l[9];for(int y=0;y<3;y++)for(int x=0;x<3;x++){vec4 c=T(p+ivec2(x-1,y-1));l[y*3+x]=L(c.rgb)+c.a*.5;}
  float gx=l[2]+2.*l[5]+l[8]-l[0]-2.*l[3]-l[6],gy=l[6]+2.*l[7]+l[8]-l[0]-2.*l[1]-l[2];
  o=vec4(min(sqrt(length(vec2(gx,gy))*.25),1.));
}`;
  // 3-bosqich: chetlarni ingichkalashtirish (piksellar chetdan uzoqlashtiriladi) va tafsilotni kuchaytirish
  const FS_SHARP = HEAD + `
float E(vec2 u){return texture(t2,u/size).r;}
void main(){
  vec2 p=gl_FragCoord.xy;
  vec2 g=vec2(E(p+vec2(1.5,0))-E(p-vec2(1.5,0)),E(p+vec2(0,1.5))-E(p-vec2(0,1.5)));
  vec2 q=p-clamp(g*k.x,-1.5,1.5);
  vec4 c=texture(t,q/size),lo=c,hi=c,b1=vec4(0),b2=vec4(0);
  for(int i=0;i<4;i++){
    vec2 d=i==0?vec2(1,0):i==1?vec2(0,1):i==2?vec2(-1,0):vec2(0,-1);
    vec4 s=texture(t,(q+d*1.3)/size),r=texture(t,(q+(d+vec2(-d.y,d.x))*2.2)/size);
    b1+=s*.25;b2+=r*.25;lo=min(lo,min(s,r));hi=max(hi,max(s,r));
  }
  float gate=smoothstep(.012,.07,L(hi.rgb-lo.rgb));
  vec4 x=c+gate*(k.y*(c-b1)+k.z*(c-b2));
  vec4 m=(hi-lo)*k.w;
  o=clamp(x,max(lo-m,0.),min(hi+m,1.));o.rgb=min(o.rgb,vec3(o.a));
}`;
  // 4-bosqich: ekran pikseliga silliq (bikubik) chizish
  const FS_OUT = HEAD + `
void main(){
  vec2 u=view.xy+vec2(gl_FragCoord.x,outSize.y-gl_FragCoord.y)/outSize*view.zw;
  vec2 p=u*size-.5,b=floor(p),f=p-b,f2=f*f,f3=f2*f;
  vec2 w0=-.6*(f3-2.*f2+f),w3=.6*(f3-f2),w1=1.4*f3-2.4*f2+1.,w2=1.-w0-w1-w3;
  vec2 w12=w1+w2,p0=(b-.5)/size,p12=(b+.5+w2/w12)/size,p3=(b+2.5)/size;
  vec4 s=texture(t,p12)*w12.x*w12.y+texture(t,vec2(p12.x,p0.y))*w12.x*w0.y+texture(t,vec2(p0.x,p12.y))*w0.x*w12.y
    +texture(t,vec2(p3.x,p12.y))*w3.x*w12.y+texture(t,vec2(p12.x,p3.y))*w12.x*w3.y;
  s/=w12.x*w12.y+w12.x*w0.y+w0.x*w12.y+w3.x*w12.y+w12.x*w3.y;
  o=clamp(s,0.,1.);o.rgb=min(o.rgb,vec3(o.a));
}`;
  const PARAMS = [2, 0.4, 0.6, 0.06]; // chetni ingichkalash, mayda tafsilot, yirik tafsilot, chegaradan oshish

  function renderer(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, powerPreference: 'low-power' });
    if (!gl) return null;
    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const vs = shader(gl.VERTEX_SHADER, VS);
    const program = (src) => {
      const p = gl.createProgram();
      gl.attachShader(p, vs); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, src)); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('shader');
      const u = {};
      for (const n of ['t', 't2', 'size', 'outSize', 'view', 'k']) u[n] = gl.getUniformLocation(p, n);
      return { p, u };
    };
    const progs = [FS_UP, FS_EDGE, FS_SHARP, FS_OUT].map(program);
    const texture = () => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b);
      return t;
    };
    const src = texture();
    const bufs = [0, 1, 2].map(() => ({ t: texture(), f: gl.createFramebuffer(), w: 0, h: 0 }));
    gl.bindVertexArray(gl.createVertexArray());
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    const pass = (i, input, input2, iw, ih, target, w, h, view) => {
      if (target && (target.w !== w || target.h !== h)) {
        gl.bindTexture(gl.TEXTURE_2D, target.t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.f);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.t, 0);
        target.w = w; target.h = h;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.f : null);
      gl.viewport(0, 0, w, h);
      const { p, u } = progs[i];
      gl.useProgram(p);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, input2);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, input);
      gl.uniform1i(u.t, 0); gl.uniform1i(u.t2, 1);
      gl.uniform2f(u.size, iw, ih); gl.uniform2f(u.outSize, w, h);
      if (view) gl.uniform4f(u.view, ...view);
      gl.uniform4f(u.k, ...PARAMS);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    return {
      gl,
      // media (rasm yoki video) ni canvasga "cover" ko'rinishida chizadi
      draw(media, w, h, outW, outH, up2 = 2) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, src);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, media);
        if (canvas.width !== outW || canvas.height !== outH) { canvas.width = outW; canvas.height = outH; }
        const W = w * up2, H = h * up2, [up, edge, sharp] = bufs;
        pass(0, src, null, w, h, up, W, H);
        pass(1, up.t, null, W, H, edge, W, H);
        pass(2, up.t, edge.t, W, H, sharp, W, H);
        const s = Math.max(outW / w, outH / h), vw = outW / s / w, vh = outH / s / h;
        pass(3, sharp.t, null, W, H, null, outW, outH, [(1 - vw) / 2, (1 - vh) / 2, vw, vh]);
      },
    };
  }

  // ---------- Fon qatlamiga ulash ----------
  // Video uchun ish hajmi: chiziladigan piksellar va ichki kattalashtirish. Telefon ulgurmasa keyingisiga tushadi
  const LEVELS = [{ px: 1.6e6, up: 2 }, { px: 0.9e6, up: 2 }, { px: 0.9e6, up: 1 }];
  const api = { attach, renderer, PARAMS, level: 0, lock: false }; // lock — sinov uchun: sifat pasaymaydi
  let canvas = null, r = null, dead = false, cur = null;

  function setup() {
    if (dead) return false;
    if (r && !r.gl.isContextLost()) return true;
    canvas = document.createElement('canvas');
    canvas.className = 'fx-stk';
    try { r = renderer(canvas); } catch { r = null; }
    if (!r) { dead = true; return false; }
    canvas.addEventListener('webglcontextlost', () => { r = null; stop(); });
    return true;
  }
  // Asl element ko'rinishiga qaytaradi
  function stop() {
    if (!cur) return;
    cur.media.style.opacity = '';
    cur.ro.disconnect();
    cur = null;
    canvas.remove();
  }
  // Ba'zi telefonlarda grafik chip xato bermasdan bo'sh yoki qora chizadi, asl stiker esa yashiringan bo'ladi:
  // fon umuman ko'rinmay qoladi. Shuning uchun natija asl kadr bilan solishtiriladi.
  let probe = null;
  function looksRight(media, w, h, outW, outH) {
    const n = 24;
    if (!probe) { const c = document.createElement('canvas'); c.width = c.height = n; probe = c.getContext('2d', { willReadFrequently: true }); probe.imageSmoothingQuality = 'medium'; }
    const read = (img, ...box) => { probe.clearRect(0, 0, n, n); probe.drawImage(img, ...box, 0, 0, n, n); return probe.getImageData(0, 0, n, n).data; };
    const s = Math.max(outW / w, outH / h), vw = outW / s, vh = outH / s;
    const a = read(media, (w - vw) / 2, (h - vh) / 2, vw, vh), b = read(canvas, 0, 0, outW, outH);
    let al = 0, dal = 0, co = 0, dco = 0;
    for (let i = 0; i < a.length; i += 4) {
      const p = a[i + 3] / 255, q = b[i + 3] / 255;
      al += a[i + 3]; dal += Math.abs(a[i + 3] - b[i + 3]);
      for (let k = 0; k < 3; k++) { co += a[i + k] * p; dco += Math.abs(a[i + k] * p - b[i + k] * q); }
    }
    return !((al > n * n * 8 && dal > al * .5) || (co > n * n * 18 && dco > co * .6));
  }
  // Harakatlanuvchi rasm (webp, png, gif) canvasda qotib qolmasin
  async function isAnimated(src) {
    const b = new Uint8Array(await (await fetch(src)).arrayBuffer());
    const has = (s, end) => { const t = String.fromCharCode(...b.subarray(0, end)); return t.includes(s); };
    return has('GIF8', 4) || (has('WEBP', 12) && has('VP8X', 16) && (b[20] & 2) > 0) || (b[1] === 0x50 && has('acTL', 4096));
  }
  async function attach(media) {
    stop();
    const video = media.tagName === 'VIDEO';
    if (!video && media.tagName !== 'IMG') return; // .tgs vektor: o'zi tiniq
    if (video && (api.level >= LEVELS.length || !media.requestVideoFrameCallback)) return;
    if (!video) {
      try {
        if (await isAnimated(media.src)) return;
        await media.decode();
      } catch { return; }
    }
    const layer = media.parentElement;
    if (!layer || !setup()) return;
    stop();
    const me = cur = { media, ro: new ResizeObserver(() => { if (cur === me && canvas.isConnected) try { paint(); } catch { dead = true; stop(); } }) };
    let frames = 0, inFlight = 0, since = performance.now(), waits = [], cpus = [];

    function paint() {
      const w = video ? media.videoWidth : media.naturalWidth, h = video ? media.videoHeight : media.naturalHeight;
      const cw = layer.clientWidth, ch = layer.clientHeight, dpr = window.devicePixelRatio || 1;
      if (!w || !h || !cw || !ch) return;
      if (Math.max(cw / w, ch / h) * dpr < 1.2) { canvas.remove(); media.style.opacity = ''; return; } // fayl ekranga yetadi
      const k = Math.min(1, Math.sqrt((video ? LEVELS[api.level].px : 4e6) / (cw * ch * dpr * dpr)));
      const big = w * h > (video ? 4e5 : 2e6);
      r.draw(media, w, h, Math.round(cw * dpr * k), Math.round(ch * dpr * k), big ? 1 : video ? LEVELS[api.level].up : 2);
      // birinchi kadrda va yana ikki marta tekshiriladi
      if ((frames < 1 || frames === 10 || frames === 60) && !looksRight(media, w, h, canvas.width, canvas.height)) throw new Error('blank');
      frames++;
      if (!canvas.isConnected) {
        media.after(canvas);
        media.style.opacity = '.01'; // 0 bo'lsa brauzer video kadrlarini to'xtatib qo'yadi
      }
    }
    // Telefon ulgurayaptimi: grafik chip javobi telefonda odatda 30-60 ms kechikadi, bu sekinlik emas.
    // Shuning uchun oxirgi 40 kadrning o'rtachasi (mediana) haqiqatan katta bo'lsagina ish hajmi kamayadi.
    const median = (a) => a.sort((x, y) => x - y)[a.length >> 1];
    function measure(start) {
      const cpu = performance.now() - start, gl = r.gl, sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      inFlight++;
      const check = () => {
        if (cur !== me || !r) return gl.deleteSync(sync);
        const ms = performance.now() - start;
        if (gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED && ms < 1000) return requestAnimationFrame(check);
        gl.deleteSync(sync);
        inFlight--;
        if (start - since < 1500) return; // shader tayyorlanayotgan va sahifa yuklanayotgan payt hisobga olinmaydi
        waits.push(ms); cpus.push(cpu);
        if (waits.length < 40 && performance.now() - since < 5000) return;
        const wait = median(waits), work = median(cpus), last = api.level === LEVELS.length - 1;
        waits = []; cpus = []; since = performance.now() - 1500;
        // eng yengil darajada faqat chindan ham ulgurmasa (sekundiga 6-7 kadrdan kam) oddiy videoga qaytadi
        if ((wait > (last ? 300 : 130) || work > (last ? 60 : 25)) && !api.lock) {
          api.level = last ? LEVELS.length : wait > 300 ? LEVELS.length - 1 : api.level + 1; // juda sekin telefon uzoq qiynalmasin
          since = performance.now();
          if (last) stop();
        }
      };
      requestAnimationFrame(check);
    }
    function onFrame() {
      if (cur !== me || !r) return;
      if (!media.isConnected) return stop();
      if (inFlight < 2) {
        const start = performance.now();
        try { paint(); } catch { dead = true; return stop(); }
        measure(start);
      }
      media.requestVideoFrameCallback(onFrame);
    }
    if (video) media.requestVideoFrameCallback(onFrame);
    else try { paint(); } catch { dead = true; return stop(); }
    me.ro.observe(layer);
  }
  return api;
})();

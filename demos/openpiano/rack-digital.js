import {bands,shapes,spaces} from "./music/rack.js";
import {equalizer,flights} from "./music/effects.js";
import {limit} from "./motion/action.js";
import {norm,value,display,white,gray,mono,db} from "./rack-widgets.js";

const lavender="#ccafff",ice="#78e6f5",pink="#fd9fd7",mint="#76eadb";
const pi=Math.PI;
function trace(c,points,color,weight=1,base){
    c.beginPath();
    points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));
    if(base!==undefined){
        c.lineTo(points.at(-1)[0],base);c.lineTo(points[0][0],base);
        c.closePath();c.fillStyle=color;c.fill();
    }else{c.lineWidth=weight;c.strokeStyle=color;c.stroke();}
}

// A landscape for the timing pad. The contours are a visualization of the
// selected delay distribution and HF loss, separate from the live wet meter.
function field(u,x,y,w,h){
    const {p,c}=u;
    const hot=u.pad("field",x+16,y+26,w-32,h-48,["decay","damping"],(a,b)=>({decay:value("decay",a),damping:100*b}));
    u.clip(x,y,w,h,8);
    u.box(x,y,w,h,0,u.gradient(x,y,w,h,"#0b0f26","#1e1638","#100e22"));
    u.halo(x+w*.7,y+70,136,"rgba(148,80,240,.39)");
    u.halo(x+80,y+h-16,148,"rgba(51,188,246,.35)");
    for(let k=0;k<100;k++){
        const a=(k*73.41%w),b=(k*k*7.1%h);
        u.dot(x+a,y+b,k%4?.55:1,"rgba(204,213,250,.38)");
    }
    for(let i=0;i<9;i++){
        const px=x+16+i*(w-32)/8;
        u.line(px,y+26,px,y+h-20,"rgba(200,208,251,.09)");
    }
    const len=norm("decay",p.decay),dark=p.damping/100;
    const widths=flights(p);
    const light=u.gradient(x,y,w,0,"#57c2eb","#86f5ef","#a196ff","#f2a6ff","#ff88bc");
    const shadow=u.gradient(x,y,w,0,"#0e253a","#102337","#18162e","#261737");
    const ridges=19+Math.round(p.diffuse*.17);
    for(let k=0;k<ridges;k++){
        const depth=k/(ridges-1),points=[];
        const focus=.35+len*.25+.16*Math.sin(depth*5.4+p.algorithm);
        for(let i=0;i<=88;i++){
            const t=i/88;
            const pos=(t-focus)*(.97+(.7-p.spread/230));
            const shape=Math.exp(-10*pos*pos);
            const ripple=Math.cos(t*24-depth*5.5)+.48*Math.sin(t*40+depth*8.6)+.37*Math.sin(t*71-depth*13);
            const roll=.35+.6*Math.sin(t*8+depth*4.3+widths[3]/1157)**2;
            const amp=(.16+.84*shape)*(.8+roll*.44+ripple*.21)*(1-.6*dark*t);
            const px=x+w*t,py=y+96+depth*61-(56+25*len)*amp*(1-.55*depth)*Math.sin(pi*t);
            points.push([px,py]);
        }
        c.globalAlpha=.66;
        trace(c,points,shadow,0,y+h);
        c.globalAlpha=.34+.59*Math.cos((depth-.48)*2.6);
        trace(c,points,light,k%5===0?1.15:.7);
    }
    c.globalAlpha=1;
    u.box(x,y,w,28,0,u.gradient(x,y,0,28,"rgba(6,7,24,.74)","rgba(6,7,24,0)"));
    u.box(x,y+h-34,w,34,0,u.gradient(x,y+h-34,0,34,"rgba(9,11,28,0)","#090b1c"));
    const tx=x+16+(w-32)*len,ty=y+26+(h-48)*dark;
    u.line(tx,y+25,tx,y+h-20,"rgba(255,255,255,.54)");
    u.line(x+15,ty,x+w-15,ty,"rgba(255,255,255,.33)");
    u.halo(tx,ty,28,"rgba(255,211,255,.53)");
    u.arc(tx,ty,11,0,pi*2,"rgba(255,255,255,.74)",1);
    u.handle(tx,ty,white,hot);
    u.text("DECAY   "+display("decay",p.decay),x+13,y+15,12,ice,"left",mono);
    u.text("DAMPING   "+p.damping+"%",x+w-13,y+15,12,pink,"right",mono);
    for(const v of [.3,1,3,9,18]){
        const px=x+16+(w-32)*norm("decay",v);
        u.text(v+"s",px,y+h-11,11,"#c0bfd7","center",mono);
    }
    c.restore();
}
function toneAndMotion(u){
    const {p,c}=u;
    u.box(13,331,508,112,7,"rgba(9,9,21,.63)");
    for(const [i,title] of ["Tail EQ","Modulation"].entries()){
        const on=!!i===!!u.motion,xx=21+i*81;
        const over=u.hit("motion"+i,xx,337,81,25,()=>{u.motion=!!i;});
        u.box(xx,337,81,25,5,on?"#3b3359":over?"#27233f":"#151426");
        u.text(title,xx+40,349,12,on?white:"#b0adc9","center");
    }
    const x=24,y=370,w=153,h=60;
    u.box(x-4,y-2,w+10,h+6,4,"#0c0e1e");
    for(let i=1;i<=5;i++)u.line(x+i*w/6,y,x+i*w/6,y+h,"#25263c");
    for(let i=1;i<=2;i++)u.line(x,y+i*h/3,x+w,y+i*h/3,"#25263c");
    if(u.motion){
        u.fader("rate",204,357,137,ice);
        u.fader("wander",366,357,137,lavender);
        u.fader("duck",204,406,299,pink);
        u.pad("lfo",x,y,w,h,["rate","wander"],(a,b)=>({rate:value("rate",a),wander:100*(1-b)}));
        for(let i=0;i<2;i++){
            const points=[];
            for(let j=0;j<=w;j++)points.push([x+j,y+h/2+p.wander*.26*Math.sin(j/w*pi*2*(.6+3*p.rate)*(1+.21*i)+i*2)]);
            trace(c,points,i?lavender:ice,1.6);
        }
        u.handle(x+norm("rate",p.rate)*w,y+(1-p.wander*.01)*h,white);
    }else{
        u.fader("lowCut",204,357,137,ice);
        u.fader("highCut",366,357,137,pink);
        u.fader("bassTime",204,406,137,lavender);
        u.fader("damping",366,406,137,pink);
        const hz=u=>20*1000**u;
        const coord=f=>x+w*Math.log(f/20)/Math.log(1000);
        const points=[];
        for(let i=0;i<=w;i++){
            const f=hz(i/w);
            const drop=10*Math.log10((1+(p.lowCut/f)**2)*(1+(f/p.highCut)**2));
            points.push([x+i,y+10+Math.min(h-10,drop*1.75)]);
        }
        trace(c,points,u.gradient(x,y,0,h,"rgba(146,157,255,.5)","rgba(119,77,217,.06)"),0,y+h);
        trace(c,points,u.gradient(x,y,w,0,ice,lavender,pink),1.7);
        for(const [id,shade] of [["lowCut",ice],["highCut",pink]])u.handle(coord(p[id]),y+15,shade);
        u.hit("tail-filters",x-4,y-4,w+8,h+8,(px,_,button)=>{
            const id=px<(coord(p.lowCut)+coord(p.highCut))/2?"lowCut":"highCut";
            if(button===3)return u.reset(id);
            const drag=mx=>u.set({[id]:hz(limit((mx-x)/w))});
            drag(px);
            return drag;
        });
    }
}
export function spatial(u,m,folded){
    const p=u.p;
    u.chassis(m,"#28223f","#19192c","#584770");
    for(let j=0;j<4;j++)u.arc(64,22,4+3*j,-2.75+.3*j,1.45+.3*j,j<2?ice:lavender,1.5);
    u.text("A U R A",88,21,20,white,"left","Segoe UI Semibold");
    u.text("SPATIAL REVERB",184,23,12,lavender,"left",mono);
    const hot=u.hit("freeze",369,8,88,28,()=>u.set({freeze:1-p.freeze}));
    u.box(369,8,88,28,6,p.freeze?ice:hot?"#534776":"#373150");
    for(let i=0;i<3;i++){
        const dx=7*Math.sin(i*pi/3),dy=7*Math.cos(i*pi/3);
        u.line(386-dx,22-dy,386+dx,22+dy,p.freeze?"#1a233d":ice,1.55);
    }
    u.text(p.freeze?"Frozen":"Freeze",422,22,13,p.freeze?"#101321":white,"center");
    if(folded)return;
    u.switchRow("algorithm",spaces,14,46,506,31,lavender);
    field(u,14,85,368,148);
    const color=p.freeze?ice:lavender;
    const mix=u.rotary("wet",391,90,126,120);
    u.dial(455,150,42,p.wet*.01,color,false,"glass",mix);
    u.text(p.wet+"%",455,148,23,white,"center","Segoe UI Semibold");
    u.text("MIX",455,201,12,color,"center",mono);
    u.text("WET",396,221,10,gray,"left",mono);
    u.watch(216,10,()=>u.meter(420,218,93,6,u.peaks.tail||0));
    const ids=["delay","decay","scale","diffuse","spread","earlyMix"];
    ids.forEach((id,i)=>u.knob(id,50+i*87,272,20,[ice,ice,lavender,lavender,pink,pink][i]));
    toneAndMotion(u);
}

// Compute the actual magnitude of the cascaded biquads, including the
// independent brightness shelf. The same log axis drives the mouse.
export function responseAt(filters,hz){
    const w=2*pi*hz/48000,c=Math.cos(w),s=Math.sin(w),cc=2*c*c-1,ss=2*s*c;
    let power=1;
    for(const [b0,b1,b2,a1,a2] of filters){
        const num=(b0+b1*c+b2*cc)**2+(b1*s+b2*ss)**2;
        const den=(1+a1*c+a2*cc)**2+(a1*s+a2*ss)**2;
        power*=num/den;
    }
    return 10*Math.log10(Math.max(1e-12,power));
}
const x=43,y=53,w=457,h=163;
const gy=g=>y+h*(.5-g/36);
function graph(u){
    const {p,c}=u,filters=equalizer(p);
    // The top octave only occupies a few pixels on a full log scale.
    // A linear zoom spreads the treble across the entire instrument.
    const zoom=u.trebleZoom;
    const fx=f=>x+w*(zoom?(f-4000)/18000:Math.log(f/20)/Math.log(1100));
    const freq=t=>zoom?4000+18000*t:20*1100**t;
    const ticks=zoom?Array.from({length:19},(_,i)=>4000+i*1000):
        [20,30,40,50,60,70,80,90,100,150,200,300,400,500,600,700,800,900,1000,1500,2000,3000,4000,5000,6000,7000,8000,9000,10000,15000,20000];
    const selected=bands[u.band];
    const curve=[],single=[],shine=[];
    for(let i=0;i<=240;i++){
        const f=freq(i/240),px=x+w*i/240;
        curve.push([px,gy(limit(responseAt(filters,f)+p.eqOut,-21,20))]);
        single.push([px,gy(limit(responseAt([filters[u.band]],f),-19,19))]);
        if(zoom)shine.push([px,gy(responseAt([filters[8]],f))]);
    }
    const nodes=bands.map(b=>[fx(p[b.freq]),gy(p[b.type]<3?p[b.id]:0)]);
    u.hit("eq-graph",x-12,y-10,w+24,h+20,(mx,my,button)=>{
        let nearest=Infinity,index=u.band;
        for(const [i,[px,py]] of nodes.entries()){
            if(px<x)continue;
            const d=Math.hypot(px-mx,py-my)-(i===u.band?1:0);
            if(d<nearest){nearest=d;index=i;}
        }
        const b=bands[index];
        u.band=index;
        if(button===3)return u.reset(b.freq,b.id,b.q,b.type,b.on);
        const [sx,sy]=nodes[index],speed=u.ui.shift?.16:1;
        const drag=(px,py)=>{
            const f=freq(limit(((nearest<14?sx:mx)-x+(px-mx)*speed)/w));
            const gain=36*(.5-limit(((nearest<14?sy:my)-y+(py-my)*speed)/h));
            const edit={[b.freq]:f,[b.on]:1};
            if(p[b.type]<3)edit[b.id]=Math.abs(gain)<.25?0:gain;
            u.set(edit);
        };
        if(nearest>=14)drag(mx,my);
        return drag;
    });
    const shineX=fx(p.shineHz),shineY=gy(p.brightness/2);
    if(zoom)u.hit("shine-point",shineX-8,shineY-8,16,16,(mx,my,button)=>{
        if(button===3)return u.reset("brightness","shineHz");
        return (px,py)=>u.set({brightness:72*(.5-(shineY+py-my-y)/h),shineHz:freq((shineX+px-mx-x)/w)});
    });
    u.watch(42,201,()=>{
        u.box(12,42,510,201,7,u.gradient(x,y,0,h,"#0c1420","#0b111a"));
        if(u.spectrum&&u.ui.app.sampler.meter){
            const bins=u.bins,levels=[];
            u.ui.app.sampler.meter.getSpectrum(bins,-1,.64);
            const bin=t=>Math.floor(freq(t)/24000*bins.length);
            for(let i=0;i<=166;i++){
                const lo=bin(i/166),hi=bin((i+1)/166);
                let power=-150;
                for(let j=lo;j<=Math.max(lo,hi);j++)power=Math.max(power,bins[j]);
                levels.push([x+i*w/166,y+h*(1-limit((power+95)/95))]);
            }
            trace(c,levels,u.gradient(x,y,0,h,"rgba(104,226,249,.59)","rgba(72,125,194,.14)"),0,y+h);
            trace(c,levels,"#4d819d",1);
        }
        for(let g=-18;g<=18;g+=6){
            u.line(x,gy(g),x+w,gy(g),g?"#253140":"#495a69");
            u.text((g>0?"+":"")+g,x-7,gy(g),10,gray,"right",mono);
        }
        for(const f of ticks){
            const xx=fx(f),major=zoom?f%2000===0:[20,50,100,200,500,1000,2000,5000,10000,20000].includes(f);
            u.line(xx,y,xx,y+h,major?"#273342":"rgba(105,136,166,.12)");
            if(major)u.text(f<1000?f:f/1000+"k",xx,231,11,gray,"center",mono);
        }
        c.globalAlpha=.18;
        trace(c,single,selected.color,0,gy(0));
        c.globalAlpha=1;
        trace(c,single,selected.color,1);
        trace(c,curve,"rgba(97,223,222,.13)",6);
        trace(c,curve,"#dffef8",1.8);
        if(zoom){
            trace(c,shine,"#ffcca0",1.3);
            u.box(shineX-5,shineY-5,10,10,2,"#ffcca0");
            u.text("BRIGHTNESS  "+display("brightness",p.brightness),x+6,y+12,11,"#ffcca0","left",mono);
        }
        for(const [index,b] of bands.entries()){
            const [px,py]=nodes[index],on=!!p[b.on],active=index===u.band;
            if(px<x)continue;
            if(active){
                u.halo(px,py,23,"rgba(197,233,255,.45)");
                u.arc(px,py,13,0,2*pi,b.color,1.4);
            }
            u.dot(px,py,9.4,"#0e1420");
            u.dot(px,py,8,on?b.color:"#38414e");
            u.text(index+1,px,py,11,on?"#09131e":white,"center",mono);
        }
    });
}
export function equalizerPanel(u,m,folded){
    const {p,c}=u,b=bands[u.band];
    u.chassis(m,"#1e2d39","#151c28","#384e60");
    for(let i=0;i<6;i++)u.line(50+i*4,25-i*2,50+i*4,30-i*1.2,bands[i].color,2);
    u.text("PRISM",84,21,19,white,"left","Segoe UI Semibold");
    u.text("PARAMETRIC EQ",157,23,12,mint,"left",mono);
    u.button("zoom",266,9,88,26,"4–22 kHz",()=>{
        u.trebleZoom=!u.trebleZoom;
        if(u.trebleZoom&&p[b.freq]<4000)u.band=7;
    },u.trebleZoom?"#ffcca0":null);
    u.button("spectrum",360,9,87,26,"Spectrum",()=>{u.spectrum=!u.spectrum;},u.spectrum?mint:null);
    if(folded)return;
    graph(u);
    for(const [i,item] of bands.entries()){
        const xx=14+i*40;
        const hot=u.hit("band"+i,xx,249,37,26,(_,__,button)=>{
            u.band=i;
            if(p[item.freq]<4000)u.trebleZoom=false;
            if(button===3)u.set({[item.on]:1-p[item.on]});
        });
        u.box(xx,249,36,26,4,i===u.band?item.color:hot?"#3b4352":"#101620");
        u.text(i+1,xx+18,262,13,i===u.band?"#0c131b":p[item.on]?item.color:gray,"center",mono);
        if(!p[item.on])u.line(xx+9,269,xx+27,255,gray);
    }
    u.button("bandPower",14,282,50,26,p[b.on]?"On":"Off",()=>u.set({[b.on]:1-p[b.on]}),p[b.on]?b.color:null);
    // Six filter glyphs. A bell or shelf has a draggable gain, a cut or
    // notch is described by its corner and resonance alone.
    for(let i=0;i<shapes.length;i++){
        const xx=71+i*43.5;
        const over=u.hit("type"+i,xx,282,42,26,()=>u.set({[b.type]:i,[b.on]:1}));
        const selected=p[b.type]===i;
        u.box(xx,282,41,26,4,selected?b.color:over?"#404752":"#101620");
        const points=[];
        for(let j=0;j<=24;j++){
            const t=j/12-1;
            const shape=[Math.exp(-5*t*t),(1-Math.tanh(t*4))*.5,(1+Math.tanh(t*4))*.5,
                1-Math.exp(-15*t*t),1-Math.max(0,-t)**2,1-Math.max(0,t)**2][i];
            points.push([xx+8+j,300-10*shape]);
        }
        trace(c,points,selected?"#10131c":gray,1.6);
    }
    u.knob(b.freq,67,342,17,b.color);
    if(p[b.type]<3)u.knob(b.id,173,342,17,b.color);
    else u.text(shapes[p[b.type]],173,348,14,b.color,"center");
    u.knob(b.q,279,342,17,b.color);
    u.box(343,249,178,143,7,"#101923");
    u.fader("brightness",357,267,149,"#ffcca0");
    u.fader("shineHz",357,313,149,"#ffcca0");
    u.fader("eqOut",357,359,149,mint);
    if(u.hover.startsWith("type")){
        u.box(132,314,83,19,4,"#263644");
        u.text(shapes[Number(u.hover.slice(4))],173,323,11,white,"center");
    }
}

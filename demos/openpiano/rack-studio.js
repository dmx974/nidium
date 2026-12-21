import {voicings} from "./music/rack.js";
import {circuit} from "./music/effects.js";
import {limit} from "./motion/action.js";
import {db,display,norm,ivory,mono,gold,white} from "./rack-widgets.js";

const pi=Math.PI,amber="#ffa051",ink="#283034",petrol="#19504e";
function tube(u,x,y,on){
    const shade=on?amber:"#736762";
    u.halo(x,y+52,72,on?"rgba(255,90,20,.38)":"rgba(110,98,72,.21)");
    u.box(x-24,y,48,98,19,u.gradient(x-24,y,48,0,"#5e5448","#171315","#342522","#100e0f","#726960"));
    u.box(x-22,y+2,44,94,18,u.gradient(x,y,0,94,"#8f8275","#241d1f","#120c0e","#231411","#a69277"));
    u.box(x-8,y+6,16,3,1.5,"#e9ddc8");
    for(const dir of [-1,1]){
        u.line(x+dir*4,y+11,x+dir*4,y+86,"#b9a996",1);
        u.box(x+dir*10-6,y+20,12,55,3,"#181519");
        for(let i=0;i<15;i++)u.line(x+dir*4,y+24+i*3.3,x+dir*14,y+24+i*3.3,"#624030",1.5);
        u.line(x+dir*16,y+16,x+dir*16,y+80,"#a79384",1.3);
    }
    u.box(x-18,y+17,36,4,1,"#9d8a71");
    u.box(x-18,y+74,36,4,1,"#94846c");
    if(on){
        u.halo(x,y+39,33,"rgba(255,117,18,.8)");
        u.halo(x,y+72,36,"rgba(255,80,0,.87)");
    }
    for(let i=0;i<13;i++){
        u.line(x-5,y+24+i*3.7,x+5,y+26+i*3.7,shade,1.5);
        u.line(x+5,y+26+i*3.7,x-5,y+27.7+i*3.7,on?"#ffe794":"#50443f");
    }
    u.box(x-20,y+15,3,53,1,"rgba(253,252,246,.34)");
    u.box(x+18,y+24,2,43,1,"rgba(255,255,255,.19)");
    u.box(x-23,y+84,46,16,4,u.gradient(x-23,y,46,0,"#515051","#242321","#111113","#494648"));
    u.box(x-25,y+97,50,5,2,"#080809");
}
function valveCurve(u){
    const {p,c}=u,x=362,y=59,w=154,h=93;
    u.box(x-4,y-4,w+8,h+8,6,"#15100e");
    for(let i=1;i<6;i++){
        u.line(x+w*i/6,y,x+w*i/6,y+h,"#442d21");
        u.line(x,y+h*i/6,x+w,y+h*i/6,"#442d21");
    }
    const {output}=circuit(p);
    c.beginPath();
    for(let i=0;i<=w;i++){
        const input=i/w*2-1,out=output(input);
        const yy=y+h/2-out*h*.27;
        if(i)c.lineTo(x+i,yy);else c.moveTo(x+i,yy);
    }
    c.strokeStyle=amber;c.lineWidth=1.8;c.stroke();
    const hot=u.pad("transfer",x,y,w,h,["drive","bias"],(a,b)=>({drive:24*(1-b),bias:a*100-50}));
    u.handle(x+w*(p.bias+50)/100,y+h*(1-p.drive/24),amber,hot);
    u.text("BIAS  /  DRIVE",x+6,y+10,10,"#ebbc8e","left",mono);
}
export function preamp(u,m,folded){
    const {p}=u;
    u.chassis(m,"#3e322d","#1b1919","#71584a");
    u.text("EMBER",51,21,21,ivory,"left","Georgia");
    u.text("TUBE PREAMP",146,23,12,amber,"left",mono);
    if(folded)return;
    for(let i=0;i<3;i++)u.line(345,16+5*i,447,16+5*i,"#171210",2.5);
    u.box(12,49,144,193,9,"#695043");
    u.box(13,50,142,191,8,"#100e0e");
    for(let k=0;k<20;k++)u.line(18+k*7,58,18+k*7,231,"#282021");
    for(const x of [53,116])tube(u,x,74,p.valve);
    u.text(["12AX7","EL84","TAPE"][p.voice],84,194,14,p.valve?amber:"#ac9890","center",mono);
    u.watch(207,21,()=>{
        u.meter(27,208,116,5,u.peaks.preL||0);
        u.meter(27,217,116,5,u.peaks.preR||0);
    });
    u.knob("drive",212,94,32,amber,"silver");
    u.knob("tubeOut",308,94,28,gold,"silver");
    valveCurve(u);
    u.switchRow("voice",voicings,171,170,348,28,amber);
    for(const [i,id] of ["bias","tone","tubeMix"].entries())u.fader(id,175+i*119,220,102,amber);
    for(const x of [30,504])u.dot(x,255,3,"#141212");
}

function vu(u){
    const x=16,y=51,w=233,h=117,cx=x+w/2,cy=y+138;
    u.box(x,y,w,h,7,"#2b2927");
    u.clip(x+5,y+5,w-10,h-10,3);
    u.box(x,y,w,h,0,u.radial(cx,cy,145,"#fffdea","#ffdfa6","#c7a877"));
    const angle=n=>-pi/2+.92-limit(n/24)*1.84;
    const tick=(v,a,b,color,weight=1)=>{
        const dx=Math.cos(angle(v)),dy=Math.sin(angle(v));
        u.line(cx+a*dx,cy+a*dy,cx+b*dx,cy+b*dy,color,weight);
    };
    u.arc(cx,cy,100,angle(24),angle(0),"#514136",1);
    u.arc(cx,cy,96,angle(24),angle(16),"#c34d33",4);
    for(let i=0;i<=24;i++){
        const shade=i<16?"#443d34":"#af3821";
        tick(i,100,i%4?106:110,shade,i%4?.9:1.6);
        if(!(i%4))u.text(i,cx+118*Math.cos(angle(i)),cy+118*Math.sin(angle(i)),12,shade,"center",mono);
    }
    u.text("GR",cx,y+68,24,"#524338","center","Georgia");
    u.text("dB",cx,y+89,12,ink,"center",mono);
    tick(-db(u.peaks.compression),1,104,"#6d2f1d",1.8);
    u.c.restore();
}
function dynamicsCurve(u){
    const {p,c}=u,x=276,y=60,w=232,h=96;
    u.box(x-10,y-9,w+20,h+20,7,"#1d2e30");
    for(let i=1;i<6;i++){
        u.line(x+i*w/6,y,x+i*w/6,y+h,"#364b4c");
        u.line(x,y+i*h/6,x+w,y+i*h/6,"#364b4c");
    }
    u.line(x,y+h,x+w,y,"#617774");
    c.beginPath();
    for(let i=0;i<=w;i++){
        const input=48*(i/w-1),over=input-p.threshold,k=p.knee;
        const curve=over>=k/2?over:over<=-k/2?0:(over+k/2)**2/(2*k);
        const out=input+curve*(1/p.ratio-1);
        if(i)c.lineTo(x+i,y-h*out/48);else c.moveTo(x,y+h);
    }
    c.strokeStyle="#8ae6c4";c.lineWidth=2;c.stroke();
    const qx=x+w*(1+p.threshold/48),qy=y-h*p.threshold/48;
    const hot=u.pad("knee-curve",x,y,w,h,["threshold"],a=>({threshold:48*(a-1)}));
    u.line(qx,qy,qx,y+h,"#749992");
    u.handle(qx,qy,"#9fefd5",hot);
    const ry=y-h*p.threshold*(1-1/p.ratio)/48;
    const ratio=u.hit("ratio-point",x+w-10,ry-10,20,20,(_,my,button)=>{
        if(button===3)return u.reset("ratio");
        const start=p.ratio;
        return (_,py)=>u.set({ratio:start*2**((py-my)/26)});
    });
    u.handle(x+w,ry,"#ffd59b",ratio);
    u.text("THRESHOLD",x+3,y+10,11,"#92d6c1","left",mono);
    u.text("RATIO",x+79,y+10,11,"#ffd59b","left",mono);
}
export function compressor(u,m,folded){
    u.chassis(m,"#e6decf","#b6b3a9","#f6ede0",ink);
    u.text("LEVELER",52,22,20,ink,"left","Segoe UI Semibold");
    u.text("STEREO COMPRESSOR",162,23,12,petrol,"left",mono);
    if(folded)return;
    u.watch(51,117,()=>vu(u));
    dynamicsCurve(u);
    for(const [i,id] of ["threshold","ratio","attack","release","knee","makeup","parallel"].entries()){
        const x=45+74*i;
        const hot=u.rotary(id,x-34,177,68,108);
        u.dial(x,217,20,norm(id,u.p[id]),
            "#87f7cf",false,"graphite",hot);
        u.text(m.knobs[i].label,x,251,12,ink,"center");
        u.text(display(id,u.p[id]),x,270,12,petrol,"center",mono);
    }
}
function keys(u){
    const action=u.ui.app.action?.data;
    const w=492/52;
    let whiteIndex=0;
    for(const dark of [false,true]){
        whiteIndex=0;
        for(let i=0;i<88;i++){
            const black=[1,3,6,8,10].includes((21+i)%12);
            const down=action&&action[2*i]>.08;
            const x=21+w*whiteIndex;
            if(!black)whiteIndex++;
            if(black!==dark)continue;
            if(black)u.box(x-w*.3,211,w*.61,24,1,down?"#d99048":"#171514");
            else u.box(x,211,w-.8,41,1,down?gold:"#eee7da");
        }
    }
}
export function grand(u,m,folded){
    u.chassis(m,"#513326","#221916","#75543d");
    u.text("Atelier",52,21,23,ivory,"left","Georgia");
    u.text("GRAND PIANO",143,23,12,gold,"left",mono);
    if(folded)return;
    const {p}=u;
    u.box(14,49,210,144,7,"#1c1411");
    u.clip(16,51,206,140,6);
    for(let j=0;j<39;j++){
        const xx=25+5*j;
        u.line(xx,184,xx+14,52+j*1.2,j%3?"#8c6138":"#cca46a",j%3?.6:1.6);
    }
    const end=166-p.lid*.99;
    u.line(21,175,213,end,"#190e0b",10);
    u.line(21,172,213,end-4,gold,2.5);
    u.line(169,171,185,end+16,"#cb995a",3);
    u.box(16,51,206,29,0,"rgba(21,14,13,.77)");
    u.text("FELT  /  LID",27,65,12,gold,"left",mono);
    const hot=u.pad("lid-pad",24,67,187,106,["felt","lid"],(a,b)=>({felt:100*a,lid:100*(1-b)}));
    u.handle(24+p.felt*1.87,173-p.lid*1.06,ivory,hot);
    u.c.restore();
    for(const [i,id] of ["lid","felt","hammer","body","balance","width"].entries())
        u.fader(id,243+i%2*145,65+49*Math.floor(i/2),124,gold);
    u.box(15,204,504,54,5,"#0c0b0b");
    u.box(21,208,492,3,0,"#952c2d");
    u.watch(211,42,()=>keys(u),true);
}

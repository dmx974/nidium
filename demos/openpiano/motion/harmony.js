import {after,limit,mix,pulse,ease} from "./action.js";

// These colours are performance choices. A pitch collection alone cannot
// distinguish relative modes. Prefer a sustained or recurring bass and
// blend neighbouring interpretations when the tonal centre is ambiguous.
// name, steps, brightness, tension, suspension
const palettes=[
    ["Major",[0,2,4,5,7,9,11],.92,.06,.12],
    ["Minor",[0,2,3,5,7,8,10],-.83,.48,.32],
    ["Dorian",[0,2,3,5,7,9,10],.01,.34,.57],
    ["Phrygian",[0,1,3,5,7,8,10],-.94,.91,.26],
    ["Lydian",[0,2,4,6,7,9,11],.85,.14,1],
    ["Mixolydian",[0,2,4,5,7,9,10],.58,.25,.21],
    ["Locrian",[0,1,3,5,6,8,10],-.94,1,.61],
    ["Harmonic minor",[0,2,3,5,7,8,11],-.7,.82,.38],
    ["Melodic minor",[0,2,3,5,7,9,11],-.22,.46,.52],
    ["Whole tone",[0,2,4,6,8,10],.18,.29,1],
    ["Diminished",[0,1,3,4,6,7,9,10],-.38,.95,.67]
];
const scales=[];
for(const [mode,steps,light,edge,air] of palettes)for(let root=0;root<12;root++){
    // Symmetrical scales have fewer distinct transpositions.
    if(steps.length===6&&root>=2||steps.length===8&&root>=3)continue;
    scales.push({mode,root,light,edge,air,degrees:steps.map(n=>(root+n)%12)});
}

export function analyse(notes,tempos,t){
    const bpm=tempos?.[after(tempos,t)-1]?.bpm||120;
    const span=limit(360/bpm,1.8,4.2);
    const chroma=new Float64Array(12),bass=new Float64Array(12);
    const chord=new Float64Array(12);
    let now=0,earlier=0,pitch=0,prior=0,minimum=128,lowest=128;
    const start=after(notes,t-span*1.3-2);
    for(let j=start;j<notes.length&&notes[j].time<t+span*.74;j++){
        const n=notes[j],dt=n.time-t,length=Math.min(2,n.duration||.12);
        const gap=Math.min(0,dt+length)+Math.max(0,dt);
        const key=n.pitch%12;
        const w=pulse(gap,-.12*span,.51*span)*(.4+.6*n.velocity)*(.55+Math.sqrt(length));
        chroma[key]+=w;
        bass[key]+=w*limit((74-n.pitch)/34);
        if(w>.13)minimum=Math.min(minimum,n.pitch);
        const near=pulse(gap,.034,.187)*(.25+n.velocity);
        if(near>.16)lowest=Math.min(lowest,n.pitch);
        chord[key]+=near;
        now+=near;pitch+=near*n.pitch;
        const past=pulse(dt,-.74,.32);
        earlier+=past;prior+=past*n.pitch;
    }
    const peak=Math.max(.001,...chroma),base=Math.max(.001,...bass);
    let mass=0;
    for(let i=0;i<12;i++){chroma[i]=Math.sqrt(chroma[i]/peak);mass+=chroma[i];}
    let best=-Infinity,winner,light=0,edge=0,air=0,total=0;
    for(const scale of scales){
        const {root,degrees}=scale;
        let fit=0,coverage=0,anchor=0;
        for(const n of degrees){
            fit+=chroma[n];coverage+=Math.min(1,chroma[n]*2.25);
            if(degrees.length!==7||root===n){
                const tonic=.52*chroma[n]+.34*bass[n]/base+.14*(minimum%12===n);
                anchor=Math.max(anchor,tonic);
            }
        }
        const triad=degrees.length===7?.12*(chroma[degrees[2]]+chroma[degrees[4]]):.12;
        const score=6*(fit/Math.max(.001,mass)-1)+.8*coverage/degrees.length+
            1.38*anchor+triad-(degrees.length===8?.34:degrees.length===6?.09:0);
        if(score>best){best=score;winner=scale;}
        const w=Math.exp(5*score);
        total+=w;light+=w*scale.light;edge+=w*scale.edge;air+=w*scale.air;
    }
    let friction=0,pairs=0;
    for(let i=0;i<12;i++)for(let j=i+1;j<12;j++){
        const v=chord[i]*chord[j];
        friction+=v*[0,1,.43,.05,.03,0,.93][Math.min(j-i,12-j+i)];
        pairs+=v;
    }
    const degree=n=>chord[(lowest+n)%12];
    const third=(degree(4)-degree(3))/(.25+degree(4)+degree(3));
    const contour=now>.05&&earlier>.05?Math.tanh((pitch/now-prior/earlier)/9):0;
    const confidence=ease((mass-1.4)/3.2);
    return {mode:winner.mode,root:winner.root,bpm,
        light:mix(third,light/total,.77*confidence),edge:edge/total*confidence,
        air:air/total*confidence,friction:limit(friction*2.1/(pairs+.08)),contour};
}

// Cache the expensive harmony pass on a fixed score grid. The continuous
// attack and timing signals still come from the actual take every frame.
const cache=new WeakMap();
export function harmony(player,t,take){
    const notes=take.notes||player.notes;
    let map=cache.get(notes);
    if(!map||map.tempos!==take.tempos){
        map=new Map();map.tempos=take.tempos;cache.set(notes,map);
    }
    const read=i=>{
        if(!map.has(i)){
            if(map.size>=128)map.delete(map.keys().next().value);
            map.set(i,analyse(notes,take.tempos,i/5));
        }
        return map.get(i);
    };
    const k=Math.floor(5*t),u=5*t-k,a=read(k),b=read(k+1);
    const result={mode:u<.5?a.mode:b.mode,bpm:mix(a.bpm,b.bpm,ease(u))};
    // Carry the colour of a chord across short ornaments. A cubic spline
    // keeps its slope continuous as the score crosses a grid point.
    const blend=(i,key)=>{
        const s=1-u;
        return (s**3*read(i-1)[key]+(4-6*u*u+3*u**3)*read(i)[key]+
            (4-6*s*s+3*s**3)*read(i+1)[key]+u**3*read(i+2)[key])/6;
    };
    const past={};
    for(const key of ["light","edge","air","friction","contour"]){
        result[key]=blend(k,key);
        past[key]=blend(k-4,key);
    }
    const release=c=>c.friction+.45*c.edge-.26*c.light;
    result.resolve=limit(1.65*(release(past)-release(result)));
    result.bpm*=take.speed||1;
    return result;
}

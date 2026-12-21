import {after,ease,keys,limit,mix,pulse} from "./action.js";

// Score-time noise. Seeking and changing playback speed must visit the
// same pose, including the fingers that are not currently playing.
function noise(seed,k){
    let x=Math.imul(seed^k,0x85ebca6b);
    x=Math.imul(x^(x>>>16),0xc2b2ae35);
    return ((x^(x>>>13))>>>0)/2147483648-1;
}
function drift(seed,t){
    const i=Math.floor(t);
    return mix(noise(seed,i),noise(seed,i+1),ease(t-i));
}

// Choose the contact once per strike. Avoid the gap between key caps,
// particularly on the narrow part of a white key between two sharps.
export function placeStroke(n,seed,position,t){
    if(n.placementSeed===seed&&n.placement===position)return;
    if(n.placement!==undefined&&t>=n.down&&t<=n.leave)return;
    n.placementSeed=seed;n.placement=position;
    const key=keys[n.pitch-21],thumb=n.finger===1;
    const range=(.14+.86*position)*(n.inset?.42:1);
    const variation=noise(seed+433,n.id)*range;
    const front=n.dark?64:thumb?4.6:17;
    const back=n.dark?106:thumb?11:n.depth>46?109:46;
    const z=limit(n.depth+variation*(thumb?3:7.5),front,back);
    const narrow=n.dark||z>46;
    const [left,right]=narrow?key.stem:key.limits;
    const margin=Math.min((right-left)*.41,narrow?4.45:7.8);
    n.x=limit(n.centerX+noise(seed+197,n.id)*range*(narrow?1.4:3.4),left+margin,right-margin);
    n.touchZ=-z;
}

// Vary the approach, not just the contact. The forearm changes over a
// phrase, while a small independent impulse belongs to each attack.
export function posture(part,t,seed,position){
    const id=seed^(part.side>0?0x417b:0x72fb),cs=part.clusters;
    let taps=0,weight=0,tension=0,sustain=0,activity=0;
    for(let j=after(cs,t-.9);j<cs.length&&cs[j].time<t+.52;j++){
        const c=cs[j],n=cs[j+1],dt=t-c.time;
        const support=pulse(dt,0,.24);
        const strike=pulse(dt,-.022,.093);
        taps+=strike*noise(id+55,c.notes[0].id);
        weight+=strike;activity+=support;
        const width=c.notes.at(-1).pitch-c.notes[0].pitch;
        const speed=n?ease((.13-(n.time-c.time))/.105):0;
        tension=Math.max(tension,support*Math.max(speed,ease((width-6)/7)));
        if(c.leave-c.time>.22)sustain=Math.max(sustain,ease(dt/.18)*ease((c.leave-t)/.16));
    }
    const amount=(.16+.84*position)*(.17+.83*ease(activity))*(1-.62*tension)*(1-.74*sustain);
    const stroke=taps/(.38+weight);
    const wave=drift(id+39,t*1.68);
    const low=ease((drift(id+253,t*.73)-.21)/.54)*ease(activity)*(1-.85*tension)*(1-.75*sustain);
    const drop=low*(.33+.67*position);
    return {
        lateral:amount*(15*wave+7*stroke),
        depth:amount*(14*drift(id+47,t*1.83)+9*stroke),
        rise:amount*(12*drift(id+29,t*2.41)+14*stroke)-34*drop,
        pitch:.26*drop+amount*.11*drift(id+27,t*2.2),
        roll:amount*(.20*drift(id+32,t*1.7)+.10*stroke),
        yaw:amount*(.18*wave+.075*stroke),
        elbow:amount*(.58*drift(id+76,t*.92)+.26*wave),
        lift:amount*.33*drift(id+127,t*1.12)-.32*drop,
        fingers:[0,1,2,3,4].map(i=>amount*(drift(id+208+i,t*3.4)+.65*stroke))
    };
}

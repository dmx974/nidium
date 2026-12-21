import {after,limit,pulse,ease} from "./action.js";
import {harmony} from "./harmony.js";
import {express} from "./expression.js";
import {phrasing} from "./phrasing.js";
import {response} from "../velocity.js";

// A performance has several clocks. Look ahead to the destination of a
// phrase, let the trunk carry its weight, then settle the elbow and wrist.
// All envelopes are evaluated at score time, including after a seek.
function arm(part,h,t) {
    const clusters=part.clusters;
    let load=0,arrival=0,outward=0,aim=0,total=0,held=0,pace=0;
    for(let i=after(clusters,t-1.8);i<clusters.length&&clusters[i].time<t+1.63;i++){
        const c=clusters[i],dt=t-c.time;
        const weight=.26+c.weight;
        const n=clusters[i+1];
        const lead=weight*pulse(dt,-.22,.38);
        total+=lead;
        aim+=lead*c.x;
        load+=weight*pulse(dt,.065,.18);
        arrival+=weight*pulse(dt,-.14,.22);
        held+=weight*ease((c.leave-c.time-.16)/.55)*pulse(dt,.42,.38);
        if(n){
            const dx=n.x-c.x;
            const span=n.time-c.time;
            // Repeated chords need more preparation than single notes at
            // the same tempo. Start opening the fingers before the attack.
            const count=Math.min(c.notes.length,n.notes.length);
            const chord=c.notes.length>1?c:n;
            const wide=chord.notes.at(-1).pitch-chord.notes[0].pitch>=7;
            const opening=wide&&count===1?.044:0;
            const fast=ease((.12+opening+.125*(count-1)-span)/.046);
            // At less than 50 ms between grips the entire transfer can
            // occupy just two frames. Reserve extra reach only in this run.
            const burst=.32*ease((.054-span)/.024);
            pace=Math.max(pace,(fast+burst)*pulse(dt,span*.6,.25));
            outward+=Math.tanh(dx/125)*pulse(dt,.34*span-.09,limit(span*.58,.17,.39));
        }
    }
    // A held voice and the next finger can span an octave without much
    // palm travel. Include only the supported part of that stretch.
    for(let i=1;i<5;i++)for(let j=0;j<i;j++){
        const a=h.tips[i],b=h.tips[j];
        if(!a.touch&&!b.touch)continue;
        const reach=Math.abs(a.pos.x-b.pos.x)*a.pin*b.pin;
        pace=Math.max(pace,ease((reach-85)/75));
    }
    const advance=Math.tanh((aim-total*h.origin.x)/(95*(total+.6)));
    const extension=Math.tanh((h.origin.x-142)/262);
    const elevation=limit((h.origin.y-49)/62,-.32,1.3);
    const open=Math.tanh(outward)*.52+advance*.44+extension*.45;
    const lift=.36*Math.tanh(arrival)-.29*Math.tanh(load)+.51*Math.tanh(held)+.56*elevation;
    return {open:open+h.posture.elbow,lift:lift+h.posture.lift,advance,extension,pace};
}

// Measure effort in playback seconds. Quiet, fast leaps can be difficult
// even when the sampler's actual attacks are soft.
export function passage(parts,t,{velocities,offsets,groove=0,speed=1}={}){
    let density=0,reach=0,jumps=0,power=0,mass=0,peak=0,attack=0;
    const radius=2.4*speed+.08;
    for(const {clusters} of parts){
        for(let j=after(clusters,t-radius);j<clusters.length&&clusters[j].time<t+radius;j++){
            const c=clusters[j],previous=clusters[j-1];
            const anticipation=pulse((c.time-t)/speed,.16,.59);
            let low=Infinity,high=-Infinity;
            for(const n of c.notes){
                const dt=(n.time+groove*(offsets?.[n.id]||0)-t)/speed;
                const v=velocities?.[n.id]??n.velocity;
                const weight=pulse(dt,.04,.47);
                mass+=weight;
                power+=weight*v*v;
                peak=Math.max(peak,v*pulse(dt,.035,.19));
                attack=Math.max(attack,v*pulse(dt,-.044,.073));
                low=Math.min(low,n.pitch);
                high=Math.max(high,n.pitch);
            }
            density+=anticipation*c.notes.length;
            reach+=anticipation*(.16*(c.notes.length-1)+.58*ease((high-low-5)/8));
            if(previous){
                const distance=Math.abs(previous.x-c.x);
                const seconds=(c.time-previous.time)/speed;
                jumps+=anticipation*ease((distance-38)/140)*ease((.72-seconds)/.61);
            }
        }
    }
    const difficulty=Math.tanh(.075*density+.21*reach+.46*jumps);
    const strength=.65*Math.sqrt(power/(mass+.12))+.35*peak;
    return {difficulty,strength,rate:density/(.59*Math.sqrt(Math.PI)),attack};
}

export function gesture(player,t,elapsed,activity,pedal,take={}){
    const breath=Math.sin(1.43*elapsed+.19*Math.sin(.53*elapsed));
    let stress=0,near=0,history=0,future=0,total=0,look=0,side=0,linger=0;
    let sustain=0,discord=0,leap=0;
    for(const part of player.parts){
        const cs=part.clusters;
        for(let j=after(cs,t-5.2);j<cs.length&&cs[j].time<t+5.2;j++){
            const c=cs[j], dt=c.time-t;
            const mass=.16+c.weight;
            const anticipate=pulse(dt,.27,.36)*mass;
            total+=anticipate;
            look+=anticipate*c.x*part.side;
            side+=mass*part.side*pulse(dt,.14,.54);
            stress+=c.weight*c.weight*pulse(dt,-.096,.25);
            near+=mass*pulse(dt,.15,.81);
            history+=mass*pulse(dt,-1.61,1.28);
            future+=mass*pulse(dt,1.7,1.34);
            linger+=mass*ease((c.leave-c.time-.31)/.68)*pulse(dt,-.57,.61);
            const duration=c.leave-c.time;
            if(duration>.44){
                const length=Math.min(2.2,duration);
                sustain+=mass*ease((duration-.44)/.6)*pulse(dt,-length*.56,.18+length*.27);
            }
            // Seconds, tritones and sevenths under tension, including
            // chords played as a spread. Relax over a longer release.
            const next=cs[j+1];
            if(next)leap+=ease((Math.abs(next.x-c.x)-58)/120)*pulse(t-next.time,-.18,.31);
            if(Math.abs(dt)<1.65){
                for(let i=0;i<c.notes.length;i++)for(let k=0;k<i;k++){
                    const interval=Math.abs(c.notes[i].pitch-c.notes[k].pitch)%12;
                    if(interval===1||interval===2||interval===6||interval===10||interval===11)
                        discord+=mass*pulse(dt,-.22,.48);
                }
            }
        }
    }
    const dynamics=Math.tanh(near*.27)*activity;
    const accent=activity*Math.tanh(.65*stress);
    const crest=activity*Math.tanh((future-history)/3.9);
    const swell=activity*Math.tanh((near-.31*(history+future))/2);
    const release=activity*Math.tanh(linger*.89+Math.max(0,history-future)*.13);
    const gaze=limit((look/(total+.46)-player.lean)*.066,-24,24);
    const drift=Math.sin(elapsed*.81+.41*Math.sin(elapsed*.91));
    const reach=Math.max(player.left.origin.x,player.right.origin.x);
    const lean=player.lean+.28*gaze;
    // On a sustained release the chest opens and the head can come up.
    // Reserve extension for the arms in the outer registers.
    const room=1-ease((reach-240)/238);
    const arc=5.8*crest+6.4*swell-8.6*release*room;
    const bend=limit(5.8+2.4*activity+3.6*dynamics+1.25*accent+.86*breath+arc+
        limit((reach-306)/21,0,11),-5,26);
    const roll=limit(lean*.108,-16,16)+.74*drift+1.8*activity*Math.tanh(side);
    const turn=limit(-lean*.048-2.6*activity*Math.tanh(side),-13,13);
    const effort=passage(player.parts,t,take);
    const {difficulty,strength,rate,attack}=effort;
    const colour=player.colour=harmony(player,t,take);
    const phrase=phrasing(take.notes||player.notes,t,colour.bpm,effort);
    const intensity=player.intensity=limit(phrase.intensity*(.74+.26*response(player.velocity)));
    const drive=response(player.velocity)*activity;
    const focus=drive*difficulty,force=drive*strength;
    const intent=limit(.24*dynamics+.35*accent+.46*Math.max(0,swell)-.28*release+.32*focus+.32*force);
    const ache=activity*limit(.73*Math.tanh(discord)+.54*intent+.4*Math.max(0,crest)-.1);
    const hold=activity*ease((sustain-.08)/.86)*(1-ease(leap));
    const exhale=ease((release-.37)/.46);
    const lift=limit(.67*hold+.66*exhale+.21*Math.max(0,-crest))*(1-ease(leap)*.9);
    // Counter the forward bend of the chest at the neck. The gaze takes
    // over part of the downward motion on the most demanding passages.
    const counter=activity*(6+.68*bend);
    const pitch=6+6*activity+1.2*breath-counter+
        (.38+.72*intensity)*(1.8*accent+2*crest+2.3*swell-4*release-10*lift);
    const torso={};
    const balance=[.38,.28,.21,.13];
    for(let i=0;i<4;i++){
        // The pelvis stays planted. Rotation is stronger high in the back.
        torso["spine."+(i+1)]=[bend*balance[i],turn*balance[3-i],roll*balance[i]];
    }
    torso["neck.1"]=[.26*pitch,-.19*gaze,-.15*roll];
    torso["neck.2"]=[.21*pitch,-.16*gaze,-.13*roll];
    torso.head=[.53*pitch,-.42*gaze+1.2*drift+1.7*lift*drift,-.32*roll+1.3*crest+.8*drift-2.2*ache];
    const arms=[];
    for(const dir of [-1,1]){
        const tag=dir<0?"l":"r",i=dir<0?0:1;
        const h=i?player.right:player.left;
        const a=arm(player.parts[i],h,t);
        const forward=limit(7*a.extension+2.4*dynamics+4*a.advance+3*a.lift,-5,14);
        torso["clavicle."+tag]=[dir*a.open,dir*forward,-dir*(1+.68*breath+3.6*a.lift+Math.max(0,forward*.38))];
        torso["eye."+tag]=[-3.2-3.7*activity-.38*counter+6*release+4.2*lift,-.24*gaze+dir*2.7,0];
        arms.push([a.open,a.lift,a.pace]);
    }
    // A phrase about to resolve softens the eyes and lips. The eyebrows
    // lead changes in intensity, well before the hammer reaches the string.
    const inhale=.5+.5*breath;
    const smile=limit(.11+.19*(1-activity)+.73*exhale+.21*lift-.35*intent+.1*drift)*(1-.85*ache);
    const press=ease((intent+.38*ache+.12*force-.18)/.61);
    const closed=ease((hold+.44*lift-.29)/.58)*(1-.85*ease((difficulty-.52)/.43))*(.21+.57*intensity);
    const {face,blink,emotion}=express(torso,t,elapsed,{ache,smile,intent,press,lift,closed,crest,inhale,accent,
        activity,focus,force,difficulty,strength,rate,attack,colour,intensity,breathing:phrase.breathing,seed:take.seed??0});
    player.emotion=emotion;
    const pack=p=>[p.x,p.y,p.z];
    const hands=[player.left,player.right].map(h=>[pack(h.origin),...h.handJoints.map(f=>f.map(pack))]);
    const pins=[player.left,player.right].map(h=>h.tips.map(f=>f.pin));
    const approach=[player.left,player.right].map(h=>h.tips.map(f=>{
        const n=f.event;
        return n&&t<n.onset?ease(1-(n.down-t)/.036):0;
    }));
    const contacts=[player.left,player.right].map(h=>h.tips.map(f=>f.seat||null));
    const transfers=[player.transfer(0,t),player.transfer(1,t)];
    return {hands,pins,approach,contacts,arms,torso,pedal,face,blink,t,elapsed,transfers,velocity:player.velocity};
}

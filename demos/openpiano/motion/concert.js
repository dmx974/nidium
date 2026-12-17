import {after,limit,pulse,ease} from "./action.js";
import {express} from "./expression.js";

// A performance has several clocks. Look ahead to the destination of a
// phrase, let the trunk carry its weight, then settle the elbow and wrist.
// All envelopes are evaluated at score time, including after a seek.
function arm(part,h,t) {
    const clusters=part.clusters;
    let load=0,arrival=0,outward=0,aim=0,total=0,held=0;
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
            outward+=Math.tanh(dx/125)*pulse(dt,.34*span-.09,limit(span*.58,.17,.39));
        }
    }
    const advance=Math.tanh((aim-total*h.origin.x)/(95*(total+.6)));
    const extension=Math.tanh((h.origin.x-142)/262);
    const elevation=limit((h.origin.y-49)/62,-.32,1.3);
    const open=Math.tanh(outward)*.52+advance*.44+extension*.45;
    const lift=.36*Math.tanh(arrival)-.29*Math.tanh(load)+.51*Math.tanh(held)+.56*elevation;
    return {open,lift,advance,extension};
}

export function gesture(player,t,elapsed,activity,pedal){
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
    const intent=limit(.33*dynamics+.56*accent+.55*Math.max(0,swell)-.28*release);
    const ache=activity*limit(.73*Math.tanh(discord)+.54*intent+.4*Math.max(0,crest)-.1);
    const hold=activity*ease((sustain-.08)/.86)*(1-ease(leap));
    const exhale=ease((release-.37)/.46);
    const lift=limit(.67*hold+.66*exhale+.21*Math.max(0,-crest))*(1-ease(leap)*.9);
    const pitch=6+7*activity+2.8*accent+1.7*breath+4*crest+3.8*swell-9*release-24*lift;
    const torso={};
    const balance=[.38,.28,.21,.13];
    for(let i=0;i<4;i++){
        // The pelvis stays planted. Rotation is stronger high in the back.
        torso["spine."+(i+1)]=[bend*balance[i],turn*balance[3-i],roll*balance[i]];
    }
    torso["neck.1"]=[.26*pitch,-.19*gaze,-.15*roll];
    torso["neck.2"]=[.21*pitch,-.16*gaze,-.13*roll];
    torso.head=[.53*pitch,-.42*gaze+1.72*drift+3.5*lift*drift,-.32*roll+2.6*crest+1.2*drift-4.8*ache];
    const arms=[];
    for(const dir of [-1,1]){
        const tag=dir<0?"l":"r",i=dir<0?0:1;
        const h=i?player.right:player.left;
        const a=arm(player.parts[i],h,t);
        const forward=limit(7*a.extension+2.4*dynamics+4*a.advance+3*a.lift,-5,14);
        torso["clavicle."+tag]=[dir*a.open,dir*forward,-dir*(1+.68*breath+3.6*a.lift+Math.max(0,forward*.38))];
        torso["eye."+tag]=[5.8+3.2*activity-5*release-4.2*lift,-.24*gaze+dir*2.7,0];
        arms.push([a.open,a.lift]);
    }
    // A phrase about to resolve softens the eyes and lips. The eyebrows
    // lead changes in intensity, well before the hammer reaches the string.
    const inhale=.5+.5*breath;
    const smile=limit(.11+.19*(1-activity)+.73*exhale+.21*lift-.35*intent+.1*drift)*(1-.85*ache);
    const press=ease((intent+.38*ache-.18)/.61);
    const face={JawOpen:(.038+.054*inhale+.13*lift+.082*ache)*(1-press),JawChinCompression:.18*press};
    for(const side of ["Left","Right"]){
        const asym=side==="Left"?1:-1,sideWeight=1+asym*(.092+.11*drift);
        const wince=ache*(.6+asym*.34*Math.tanh(drift+.61));
        face["BrowInnerUp"+side]=limit((.06+.28*lift+.68*ache)*sideWeight);
        face["BrowOuterUp"+side]=(.044+.32*lift)*sideWeight;
        face["BrowSqueeze"+side]=.41*ache;
        face["BrowDown"+side]=(.55*intent+.11*wince)*sideWeight;
        face["EyeSquint"+side]=.33*intent+.28*wince;
        face["CheekSquint"+side]=.5*smile*sideWeight+.31*wince;
        face["MouthSmile"+side]=.73*smile*sideWeight;
        face["MouthDimple"+side]=.35*smile*sideWeight+.18*wince;
        face["MouthFrown"+side]=.42*wince;
        face["MouthUpperUp"+side]=.27*wince;
        face["MouthPressUpper"+side]=.56*press;
        face["MouthPressLower"+side]=.46*press;
        face["MouthPurseUpper"+side]=.23*press;
        face["MouthPurseLower"+side]=.28*press;
    }
    const closed=ease((hold+.44*lift-.29)/.58);
    const blink=express(face,torso,t,elapsed,{ache,smile,intent,press,lift,closed,crest,inhale,accent,activity});
    const pack=p=>[p.x,p.y,p.z];
    const hands=[player.left,player.right].map(h=>[pack(h.origin),...h.handJoints.map(f=>f.map(pack))]);
    const pins=[player.left,player.right].map(h=>h.tips.map(f=>f.pin));
    const contacts=[player.left,player.right].map(h=>h.tips.map(f=>f.seat||null));
    return {hands,pins,contacts,arms,torso,pedal,face,blink,t,elapsed,velocity:player.velocity};
}

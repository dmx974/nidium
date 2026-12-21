import {ease, limit, mix, pulse, smoother} from "./action.js";
import {emphasis,muscles,studies} from "./face.js";
import {asymmetry,noise} from "./variation.js";

// Four shades each of brow, gaze, breath and lip tension. A different
// combination flows through each part of the face at a slightly different
// time. Hashing the index keeps takes repeatable across seeks and frame rates.
export const nuances=Array.from({length:256},(_,i)=>{
    const shade=n=>((i>>n)&3)/3;
    return {brow:shade(0),gaze:shade(2),breath:shade(4),lips:shade(6),
        bias:2*noise(i+393)-1,tilt:2*noise(i+605)-1,soft:noise(i+981)};
});
function shade(time,key){
    const beat=Math.floor(time),fraction=smoother(time-beat);
    const a=nuances[(beat*157+33)&255],b=nuances[((beat+1)*157+33)&255];
    return mix(a[key],b[key],fraction);
}

// A blink has a quick downstroke, a slower reopening and sometimes
// a smaller second stroke. Lids continue to rest closed over a long note.
function lids(time,closed,delay,seed){
    const beat=Math.floor(time/3.73);
    const at=time-beat*3.73-1.05-noise(seed+beat+44)*1.36+delay;
    const duration=.078+.059*noise(seed+beat-76);
    const blink=pulse(at,0,at<0?.047:duration);
    const second=noise(seed+beat+229)>.79?.73*pulse(at,.29,at<.29?.041:.092):0;
    return 1-(1-closed)*(1-blink)*(1-second);
}

// These are the same signed touch-point controls used in the expression
// studio. Blend them before mapping to muscles so a smile can let go
// before a frown, and closed lips can part on an intake of breath.
const colours={
    focus:{...studies.Focus,brow:-.48,smile:-.18,inner:.08,press:.91},
    anguish:{...studies.Wince,blink:.16,inner:.85,brow:-.56,smile:-.76,nose:.46},
    fear:{...studies.Surprise,brow:.54,inner:.38,blink:-.53,smile:-.42,stretch:.35},
    relief:{...studies.Breath,blink:.39,smile:.62,purse:.08},
    joy:{...studies.Laugh,smile:.93,squint:.54},
    happiness:{...studies.Smile,smile:.99,brow:.08,inner:.06},
    hope:{brow:.34,inner:.42,smile:.51,nose:-.19,blink:-.22},
    awe:{...studies.Breath,blink:.27,brow:.62,inner:.35,smile:.21,purse:.37}
};
const names=Object.keys(colours);
function phrasing(x,seed){
    const k=Math.floor(x);
    return mix(noise(seed+k),noise(seed+k+1),ease(x-k));
}

function emotionMix(t,music){
    const {colour:c,strength,difficulty,rate,attack,press,ache,lift,smile,crest,seed}=music;
    const rush=ease((rate-3)/19),tempo=ease((c.bpm-65)/118);
    const drive=.34*rush+.21*tempo+.25*difficulty+.2*strength;
    const warmth=limit(.47+.62*c.light);
    const tension=limit(.44*c.edge+.4*c.friction+.25*ache+.12*difficulty);
    const soaring=limit(.65*c.air+.46*Math.max(0,c.contour)+.22*Math.max(0,crest));
    const calm=limit(.76*lift+1.12*c.resolve+.32*smile);
    const scores=[
        .18+.53*press+.18*difficulty+.1*rush-.4*calm,
        1.08*tension+.34*(1-warmth)+.25*ache-.51*calm,
        .66*c.friction+.38*c.edge+.41*attack+.22*drive-.46*calm,
        1.17*calm+.25*lift+.13*(1-drive),
        .74*warmth+.54*drive+.18*attack+.17*c.contour,
        .81*warmth+.38*(1-drive)+.43*smile,
        .46*warmth+.73*soaring+.20*c.resolve+.12*(1-drive),
        1.12*c.air+.36*soaring+.26*lift+.15*(1-rush)
    ];
    let winner=0,total=0;
    for(let i=0;i<scores.length;i++){
        // A slowly shifting preference, shared for the whole phrase.
        const bias=.31*(phrasing(t*.57,seed^(7447*i+197))-.5);
        const w=Math.exp(5.2*(scores[i]+bias));
        total+=w;scores[i]=w;
        if(w>scores[winner])winner=i;
    }
    const pose={};
    for(let i=0;i<scores.length;i++){
        for(const [key,value] of Object.entries(colours[names[i]]))
            pose[key]=(pose[key]||0)+value*scores[i]/total;
    }
    return {pose,emotion:names[winner],calm,tension};
}
export function express(torso,t,elapsed,music){
    const {ache,smile,intent,press,lift,closed,crest,inhale,activity,focus,force,seed,attack,colour,breathing}=music;
    const {pose,emotion,calm,tension}=emotionMix(t,music);
    const flow=.58*t+.18*Math.sin(t*1.16)+.16*Math.sin(t*.41);
    const v=asymmetry(t,seed),bias=shade(flow,"bias"),tilt=shade(flow-.1,"tilt");
    const brow=shade(flow+.13,"brow"),gaze=shade(flow+.24,"gaze");
    const breath=shade(flow-.06,"breath"),lips=shade(flow-.14,"lips");
    const [top,bottom]=emphasis(flow+.28*crest);
    const eyes=.73+.5*top,mouth=.48+.35*bottom;
    const pulseAir=phrasing(2.28*t,seed^4367),part=phrasing(1.17*t,seed^3113);
    const open=limit(.42*pulseAir+.29*attack+.19*inhale+.22*breath);
    const strength=.055+.54*activity*music.intensity;
    const exhale=limit(.68*lift+.65*calm);
    const blink=lids(elapsed,closed,0,seed);
    const look=phrasing(elapsed*1.93,seed+51)-.5;
    torso.head[0]+=strength*(2.6*tilt-3*exhale-3*colour.air+2*focus+1.3*attack);
    torso.head[1]+=strength*(bias*(3+3.3*calm)+3.8*look+1.7*v.cheek);
    torso.head[2]+=strength*(tilt*(3+2.6*tension)+2.7*bias*smile+3.9*v.mouth);
    const release=ease((exhale-.34)/.56);
    const seal=limit((pose.press||0)*(.7+.45*lips)+press*(.25+.51*(1-part))-.36*calm);
    // The corners, pressure and cheek muscles carry the expression
    // between breaths. Do not pull the lips apart on individual attacks.
    const parting=activity*breathing;
    const d={
        jaw:parting*(.125+.055*music.difficulty+.045*music.strength),
        press:(.09+.64*strength*seal)*(1-parting),
        purse:strength*(.32*(pose.purse||0)+.10*(1-lips)*open+.04*press),
        shift:strength*mouth*(.23*v.mouth+.13*tilt+.07*bias),
        pupil:.05+.17*intent+.095*gaze
    };
    for(const s of [1,-1]){
        const side=s===1?"Left":"Right",eye=torso[s===1?"eye.l":"eye.r"];
        const lead=s*(.33*v.mouth+.14*tilt+.09*bias);
        const high=s*(2.3*v.brow+.14*tilt);
        const cheek=s*(.31*v.cheek+.14*bias);
        const lid=lids(elapsed,closed,s*.017*v.lid,seed);
        const blinkShape=(pose.blink||0)+s*.09*v.lid;
        const set=(key,value)=>d[key+side]=value*strength;
        eye[0]+=s*v.gazeSkew+(.48+strength)*(1-closed)*(2*(gaze-.5)+1.6*look-2*crest+1.5*open-focus+4*colour.air);
        eye[1]+=(.48+strength)*(1-closed)*(4*look+bias+eyes*2.6*tilt);
        d["blink"+side]=lid+strength*blinkShape*(1-lid);
        set("brow",eyes*((pose.brow||0)*(1+high)+high*.55+.23*(brow-.5)+.08*attack));
        set("inner",eyes*((pose.inner||0)*(1+.59*high)+.16*ache+.14*high+.095*open));
        set("squint",eyes*((pose.squint||0)*(1+cheek)+.19*focus+.07*attack));
        set("puff",.21*(part-.55)+.085*cheek+.062*seal);
        set("nose",(pose.nose||0)*(1+cheek)+.13*tension-.16*open+.06*high);
        const corner=mix(pose.smile||0,.68,release);
        set("smile",mouth*(corner*(1+lead)+lead*.46+.12*(lips-.5)+.085*smile));
        set("stretch",mouth*((pose.stretch||0)*.5+.19*(part-.42)+.12*lead+.06*attack));
        set("upper",parting*(.11+.07*lead)-.07*seal);
        set("lower",parting*(.14+.06*lead)-.06*seal);
    }
    const face=muscles(d);
    face.Wrinkles=.23+.38*strength;
    for(const side of ["Left","Right"]){
        const s=side==="Left"?1:-1;
        const weight=1+s*(.21*v.mouth+.08*bias);
        face["JawClench"+side]=strength*(.07*seal+.37*force)*weight*(1-parting);
        face["NasalFlare"+side]=strength*(.08*open+.34*force+.12*focus+.06*exhale)*(1+s*.23*v.cheek);
        face["MouthUpperUp"+side]*=parting;
        for(const lip of ["Upper","Lower"]){
            face["MouthPress"+lip+side]*=weight;
            face["MouthPurse"+lip+side]*=weight;
        }
    }
    for(const key in face)face[key]=limit(face[key]);
    return {face,blink,emotion};
}

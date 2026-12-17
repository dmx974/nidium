import {ease, limit, mix, pulse, smoother} from "./action.js";

// Four shades each of brow, gaze, breath and lip tension. A different
// combination flows through each part of the face at a slightly different
// time. Hashing the index keeps takes repeatable across seeks and frame rates.
function noise(index){
    let x=Math.imul(index^0x2513839b,0x45d9f3b);
    x=Math.imul(x^(x>>>16),0x45d9f3b);
    return ((x^(x>>>16))>>>0)/4294967296;
}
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
function lids(time,closed,side){
    const beat=Math.floor(time/3.73);
    const at=time-beat*3.73-1.05-noise(beat+44)*1.36+side*.005;
    const duration=.078+.059*noise(beat-76);
    const blink=pulse(at,0,at<0?.047:duration);
    const second=noise(beat+229)>.79?.73*pulse(at,.29,at<.29?.041:.092):0;
    return 1-(1-closed)*(1-blink)*(1-second);
}

export function express(face,torso,t,elapsed,music){
    const {ache,smile,intent,press,lift,closed,crest,inhale,accent,activity}=music;
    const flow=.58*t+.18*Math.sin(t*1.16)+.16*Math.sin(t*.41);
    const brow=shade(flow+.13,"brow"),gaze=shade(flow+.24,"gaze");
    const breath=shade(flow-.06,"breath"),lips=shade(flow-.14,"lips");
    const bias=shade(flow,"bias"),tilt=shade(flow-.1,"tilt"),soft=shade(flow,"soft");
    const catchBreath=ease((inhale-.53)/.47)*(.32+.68*breath);
    const tension=limit(.63*ache+.22*intent+.15*accent);
    const relief=lift*(1-.68*tension);
    const resolve=relief*(1-inhale);
    const wrinkle=tension*(.26+.74*brow);
    const pout=limit(.62*press+.42*ache)*(.2+.8*lips);
    // A small eye movement leads the turn of the head. Spend most of each
    // fixation still. No independent random noise in the individual muscles.
    const tick=elapsed*1.42+.27*Math.sin(.94*elapsed),k=Math.floor(tick);
    const look=mix(noise(k-1),noise(k),ease((tick-k)/.114))-.5;
    const follow=(1-closed)*(.65+.35*activity);
    const blink=lids(elapsed,closed,0);
    torso.head[0]+=1.75*tilt-3.5*resolve+.85*catchBreath;
    torso.head[1]+=bias*(1.7+1.8*relief)+.82*look;
    torso.head[2]+=tilt*(1.6+1.82*tension)+1.2*bias*smile;
    face.JawOpen=limit(face.JawOpen*(.69+.39*breath)+.055*resolve+.047*catchBreath*(1-press));
    face.JawForward=.057*pout;
    face.EyePupilsDilate=.061+.134*intent+.042*gaze;
    for(const s of [1,-1]){
        const side=s===1?"Left":"Right",eye=torso[s===1?"eye.l":"eye.r"];
        const set=(channel,value)=>face[channel+side]=limit(value);
        const scale=(channel,value)=>set(channel,face[channel+side]*value);
        const sideWeight=.83+s*bias*.17;
        const squint=wrinkle*(.86+s*tilt*.14);
        const close=lids(elapsed,closed,s);
        const soften=soft*resolve*(.9+.1*s*bias);
        eye[0]+=follow*(1.45*(gaze-.5)+1.15*look-1.9*crest);
        eye[1]+=follow*(4.8*look+.9*bias);
        set("EyeBlink",close);
        set("EyeCornerTightnessInner",.13*squint+.04*accent);
        set("EyeCornerTightnessOuter",.16*smile*sideWeight+.19*squint);
        set("EyelidOpenUpper",(.097*catchBreath+.082*Math.max(0,crest)+.035*gaze)*(1-close)*(1-tension));
        set("EyelidCloseLower",(.095*smile+.073*squint)*(1-close));
        scale("BrowInnerUp",(.68+.58*brow)*(.99+.15*s*bias));
        scale("BrowOuterUp",(.73+.57*gaze)*(.95+.23*s*tilt));
        scale("BrowDown",.76+.37*(1-brow)+.16*s*bias);
        scale("BrowSqueeze",.73+.53*brow);
        set("CheekHollow",.076*catchBreath*sideWeight);
        set("CheekPuff",.049*resolve);
        set("NasalFlare",.13*catchBreath+.13*squint);
        set("NasalCreaseFlex",.18*squint+.069*smile);
        set("NoseSneer",.105*squint*(1+s*bias*.63));
        set("JawClench",.14*press*sideWeight);
        set("MouthSmileWiden",.155*smile*soft);
        scale("MouthSmile",(.79+.21*soft+s*.19*bias));
        scale("MouthDimple",.9+.34*s*bias);
        scale("MouthFrown",.67+.36*lips+.26*s*bias);
        scale("MouthPressUpper",1-.33*lips);
        scale("MouthPressLower",1-.29*lips);
        set("MouthLowerDown",.134*soften+.069*catchBreath*(1-press));
        set("MouthCornerTightnessUpper",.12*squint+.071*press);
        set("MouthCornerTightnessLower",.14*pout*sideWeight);
        set("MouthCompressLower",.145*press*(1-lips));
        set("MouthStretch",.139*ache*(1-lips)*sideWeight);
        set("MouthRollLower",.125*pout*sideWeight);
        set("MouthShrugLower",.169*pout*sideWeight);
        set("MouthFunnelUpper",.124*resolve*lips);
        set("MouthFunnelLower",.10*resolve*lips);
    }
    return blink;
}

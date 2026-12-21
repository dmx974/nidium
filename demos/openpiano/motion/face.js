import {asymmetry} from "./variation.js";
import {response} from "../velocity.js";

// Signed controls in the performer's own left/right convention. A drag
// can combine two axes and both sides can have different starting values.
const sat=x=>Math.max(0,Math.min(1,x));
const positive=Math.max.bind(Math,0);
export const reach=1.55;
const amount=x=>Math.max(0,Math.min(reach,x));
export const studies={
    Neutral:{},
    Smile:{smile:.94,squint:.35,brow:.18,inner:.09,blink:.06,gazeY:.05,
        nose:.12,upper:.15,lower:.07,jaw:.08},
    Frown:{smile:-1,brow:-.66,press:.34,inner:.34,blink:.11,squint:.2,gazeY:-.19,
        nose:.18,upper:-.12,lower:-.15,shift:-.07},
    Laugh:{smile:1,squint:.68,jaw:.86,upper:.49,lower:.32,brow:.2,inner:.22,
        nose:.31,blink:.18,gazeY:.17},
    Surprise:{brow:.98,blink:-.78,inner:.52,jaw:.48,purse:.25,gazeY:.11,
        nose:-.31,puff:-.11,smile:-.08,upper:.16,lower:.21},
    Wince:{brow:-.85,inner:.6,nose:.79,squint:.82,blink:.54,smile:-.55,upper:.49,
        gazeX:-.19,gazeY:-.12,lower:.17,shift:.11,press:.27},
    Focus:{brow:-.72,inner:-.16,squint:.36,blink:.04,press:.89,smile:-.12,gazeY:-.33,
        nose:.14,upper:-.07,lower:-.13,shift:.04},
    Pucker:{purse:1,press:.27,jaw:.04,brow:.13,inner:.28,blink:.18,squint:.19,gazeX:.14,
        nose:-.08,smile:.09,upper:.08,lower:-.11},
    Breath:{blink:1,inner:.52,brow:.34,jaw:.34,purse:.18,lower:.17,upper:.11,
        gazeY:-.24,squint:.08,nose:-.32,smile:.13},
    Smirk:{smileLeft:.94,smileRight:-.16,browLeft:.61,browRight:-.42,squintLeft:.55,
        squintRight:.12,inner:.1,noseLeft:.42,blink:.09,gazeX:.32,shift:.13,upper:.09,lower:-.08}
};
export function muscles(d){
    const jaw=sat(d.jaw||0),purse=sat(d.purse||0),press=sat(d.press||0)*(1-jaw);
    const face={JawOpen:.97*jaw,JawOpenWide:.21*positive((d.jaw||0)-1),JawForward:.19*purse,
        JawChinCompression:.54*press,JawLeft:.66*amount(d.shift||0),JawRight:.66*amount(-d.shift||0),
        EyePupilsDilate:d.pupil||0,Wrinkles:1};
    for(const side of ["Left","Right"]){
        const value=k=>d[k+side]??d[k]??0;
        const set=(k,x)=>face[k+side]=amount(x);
        const blink=sat(value("blink")),wide=amount(-value("blink")),squint=amount(value("squint"));
        const brow=value("brow"),inner=value("inner"),nose=value("nose");
        const smile=amount(value("smile")),frown=amount(-value("smile")),stretch=value("stretch");
        const upper=value("upper"),lower=value("lower");
        // A smile raises the cheek and compresses the lower lid before
        // the upper lid closes. Never stack a second closure on a blink.
        const cheek=amount(.61*squint+.37*smile+.14*positive(nose));
        const free=(1-blink)*(1-sat(wide));
        set("EyeBlink",blink);
        set("EyelidOpenUpper",(wide+.26*positive(inner)+.15*positive(brow))*(1-blink));
        set("EyelidOpenLower",.36*wide);
        set("EyeSquint",(.69*squint+.16*positive(-inner))*free);
        set("EyelidCloseLower",.13*cheek*free);
        set("EyeCornerTightnessOuter",.36*cheek);
        set("EyeCornerTightnessInner",.33*squint);
        set("CheekSquint",cheek*(1-.6*blink));
        set("CheekPuff",value("puff"));
        set("CheekHollow",-value("puff"));
        set("BrowInnerUp",.92*positive(brow)+1.16*inner);
        set("BrowOuterUp",1.15*brow+.28*positive(inner));
        set("BrowDown",1.07*positive(-brow)+.61*positive(-inner));
        set("BrowSqueeze",.85*positive(-brow)+.91*positive(-inner));
        set("NoseSneer",nose);
        set("NoseSneerUpper",.51*nose);
        set("NasalCreaseFlex",.66*positive(nose)+.33*smile);
        set("NasalFlare",1.12*positive(-nose)+.13*jaw);
        set("NasalStretch",.9*positive(-nose));
        set("NasalCompress",.54*positive(nose));
        set("MouthSmile",smile);
        set("MouthSmileWiden",.35*smile);
        set("MouthDimple",.53*smile+.21*press);
        set("MouthFrown",1.21*frown);
        set("MouthStretch",.92*positive(stretch)+.19*smile);
        set("MouthUpperUp",1.04*positive(upper)+.38*smile*jaw+.15*positive(nose));
        set("MouthLowerDown",1.04*positive(lower)+.21*jaw);
        set("MouthShrugLower",.58*frown+.62*positive(-lower));
        set("MouthShrugUpper",.18*frown);
        set("MouthRollUpper",.71*positive(-upper));
        set("MouthRollLower",.28*positive(-lower));
        for(const lip of ["Upper","Lower"]){
            const round=amount((d.purse||0)+.82*positive(-stretch));
            set("MouthPurse"+lip,.97*round);
            set("MouthFunnel"+lip,.43*round);
            set("MouthPress"+lip,1.12*amount(d.press||0)*(1-jaw));
            set("MouthCompress"+lip,.28*press);
            set("MouthCornerTightness"+lip,.23*frown+.31*press);
        }
        set("JawClench",.23*press);
    }
    return face;
}

// Keep the reference's accents and camera timing. Short releases let
// the next expression take over instead of holding a grimace for 16 s.
const tracks={
    yaw:[[0,0],[4.62,0],[5.59,.55],[17.23,.55],[18.85,0]],
    pitch:[[0,0],[4.71,0],[5.7,-.09],[17.2,-.09],[18.8,0]],
    squint:[[0,0],[1.37,0],[2.02,1],[2.49,0],[2.85,.52],[3.14,0],[25.41,0],[25.88,1],[26.3,0]],
    nose:[[0,0],[3.65,0],[3.95,1],[4.31,0]],
    blink:[[0,0],[7.19,0],[7.62,1],[7.89,1],[8.13,0],[25.29,0],[25.58,.48],[25.85,0]],
    brow:[[0,0],[8.78,0],[9.06,1],[9.37,1],[9.82,-1],[10.41,.21],[10.75,1],[11.13,-1],
        [11.43,1],[11.76,-.3],[12.23,-1],[13.32,-.48],[15.34,.31],[17.2,0],[28.6,-.72],[29,0],[29.66,.97],[30.25,0]],
    smile:[[0,0],[13,0],[13.34,-.91],[13.64,1],[14.23,-1],[14.75,-1],[15.17,1],[16.6,.78],[18.9,.1],[24.7,.24],[27,.83],[27.74,0]],
    jaw:[[0,0],[15.7,0],[16.04,1],[16.6,1],[17.09,0]],
    gazeX:[[0,0],[19.81,0],[20.31,-.78],[20.86,-.69],[21.4,.79],[21.93,.85],[22.32,-.8],[22.79,.9],[23.56,0],[24.01,.37],[24.61,0]],
    gazeY:[[0,0],[19.75,0],[20.03,.74],[20.97,-.38],[21.75,.54],[22.48,.03],[23.47,-.72],[24.61,0]]
};
// Relative emphasis of brow/eyes and mouth/jaw, shared by both performances.
// Neither region goes to sleep when the other leads.
const weights=[.8,.9,.4,.23,.62,.34,.78,.56,.14,.48];
export function emphasis(phase){
    const beat=Math.floor(phase),t=phase-beat,n=weights.length;
    const i=((beat%n)+n)%n;
    const upper=weights[i]+(weights[(i+1)%n]-weights[i])*t*t*(3-2*t);
    return [upper,1-upper];
}

export const duration=31.3;
function sample(keys,time){
    let i=1;
    while(i<keys.length&&time>=keys[i][0])i++;
    const [at,a]=keys[i-1];
    if(i===keys.length)return a;
    const [to,b]=keys[i],u=sat((time-at)/(to-at));
    return a+(b-a)*u*u*(3-2*u);
}
export function reference(time,seed=0,velocity=0){
    const pose={};
    for(const [key,keys] of Object.entries(tracks))pose[key]=sample(keys,time);
    const [top,bottom]=emphasis(time*.72);
    const ease=x=>{const u=sat(x);return u*u*(3-2*u);};
    const active=ease(time/.84)*ease((duration-time)/.9);
    const breath=.5+.5*Math.sin(1.67*time-.4);
    const turn=Math.sin(2.13*time+.42*Math.sin(.8*time));
    const tension=sat(.32+.19*turn+.44*pose.squint+.42*pose.nose-.32*pose.smile-.26*pose.brow);
    const warmth=.32+.22*Math.sin(time*1.21)-.59*tension;
    const eyes=active*top,lips=active*bottom;
    const closed=pose.blink;
    pose.inner=eyes*(.53*breath-.37*tension)+.18*pose.brow;
    pose.brow+=eyes*(.32*turn-.43*tension)+.13*pose.smile;
    pose.gazeX+=eyes*.24*turn;
    pose.gazeY+=eyes*(.38*breath-.19);
    pose.pupil=eyes*(.09+.18*tension);
    pose.blink+=eyes*(.23*tension-.16*breath)*(1-closed);
    pose.squint+=eyes*(.12+.28*tension)+.21*positive(pose.smile);
    pose.puff=active*(.19*bottom*(1-breath)-.12*top*tension);
    pose.nose+=eyes*(.31*tension-.18*breath)+.08*pose.smile;
    pose.smile+=lips*warmth+.13*(pose.brow-pose.nose);
    pose.stretch=lips*(.37*turn-.14*tension);
    pose.upper=lips*(.31*warmth+.24*breath)+.22*pose.nose;
    pose.lower=lips*(.39*breath-.23*tension)+.14*pose.jaw;
    pose.shift=lips*.14*turn;
    pose.jaw+=lips*(.08+.26*breath)*(1-tension)+.05*positive(pose.brow);
    pose.purse=lips*(.09+.32*(1-breath)*tension);
    pose.press=lips*(.14+.45*tension)*(1-.85*breath);
    // Offset the two sides on the actual curves. Leave a full lid closure
    // intact and keep the camera and the length of the take independent.
    const v=asymmetry(time,seed),strength=response(velocity);
    pose.gazeSkew=active*v.gazeSkew;
    const split=(key,bias,lead=0,rest=0)=>{
        const base=pose[key],gain=key==="blink"?1:strength;
        const target=lead?sample(tracks[key],time):0;
        pose[key]=base*gain;
        for(const sign of [1,-1]){
            const shift=lead?sample(tracks[key],time+sign*lead)-target:0;
            const value=(base+shift)*gain;
            const offset=sign*(bias*value+rest*active);
            pose[key+(sign>0?"Left":"Right")]=key==="blink"?value+offset*(1-sat(value)):value+offset;
        }
    };
    split("brow",v.brow,.16*v.brow,.32*v.brow);
    split("inner",.62*v.brow,0,.16*v.brow);
    split("blink",.063*v.lid,.009*v.lid,.013*v.lid);
    split("squint",.092*v.lid,.013*v.lid,.024*v.lid);
    split("nose",.09*v.cheek,.014*v.cheek);
    split("puff",.13*v.cheek);
    split("smile",.083*v.mouth,.021*v.mouth,.027*v.mouth);
    split("stretch",.12*v.mouth);
    split("upper",.09*v.mouth);
    split("lower",.065*v.mouth);
    for(const key of ["jaw","shift","purse","press"])pose[key]*=strength;
    return pose;
}

// Signed controls in the performer's own left/right convention. A drag
// can combine two axes and both sides can have different starting values.
const sat=x=>Math.max(0,Math.min(1,x));
const positive=Math.max.bind(Math,0);
export const studies={
    Neutral:{},
    Smile:{smile:.94,squint:.35,brow:.18},
    Frown:{smile:-1,brow:-.66,press:.34,inner:.34},
    Laugh:{smile:1,squint:.68,jaw:.86,upper:.49,lower:.32,brow:.2},
    Surprise:{brow:.98,blink:-.78,inner:.52,jaw:.48,purse:.25},
    Wince:{brow:-.85,inner:.6,nose:.79,squint:.82,blink:.54,smile:-.55,upper:.49},
    Focus:{brow:-.72,squint:.36,press:.89,smile:-.12,gazeY:-.33},
    Pucker:{purse:1,press:.27,jaw:.04,brow:.13},
    Breath:{blink:1,inner:.52,brow:.34,jaw:.34,purse:.18,lower:.17},
    Smirk:{smileLeft:.94,smileRight:-.16,browLeft:.61,browRight:-.42,squintLeft:.55,noseLeft:.42}
};
export function muscles(d){
    const jaw=sat(d.jaw||0),purse=sat(d.purse||0),press=sat(d.press||0)*(1-jaw);
    const face={JawOpen:.73*jaw,JawForward:.12*purse,JawChinCompression:.37*press,
        JawLeft:.49*sat(d.shift||0),JawRight:.49*sat(-d.shift||0),
        EyePupilsDilate:d.pupil||0};
    for(const side of ["Left","Right"]){
        const value=k=>d[k+side]??d[k]??0;
        const set=(k,x)=>face[k+side]=sat(x);
        const blink=sat(value("blink")),wide=sat(-value("blink")),squint=sat(value("squint"));
        const brow=value("brow"),inner=value("inner"),nose=value("nose");
        const smile=sat(value("smile")),frown=sat(-value("smile")),stretch=value("stretch");
        const upper=value("upper"),lower=value("lower");
        // A smile raises the cheek and compresses the lower lid before
        // the upper lid closes. Never stack a second closure on a blink.
        const cheek=sat(.77*squint+.56*smile+.14*positive(nose));
        set("EyeBlink",blink);
        set("EyelidOpenUpper",.94*wide);
        set("EyelidOpenLower",.26*wide);
        set("EyeSquint",(.82*squint+.13*smile)*(1-blink)*(1-wide));
        set("EyelidCloseLower",.21*cheek*(1-blink)*(1-wide));
        set("EyeCornerTightnessOuter",.36*cheek);
        set("EyeCornerTightnessInner",.33*squint);
        set("CheekSquint",cheek*(1-.6*blink));
        set("CheekPuff",value("puff"));
        set("CheekHollow",-value("puff"));
        set("BrowInnerUp",.79*positive(brow)+.85*inner);
        set("BrowOuterUp",brow+.23*positive(inner));
        set("BrowDown",.94*positive(-brow)+.28*positive(-inner));
        set("BrowSqueeze",.85*positive(-brow)+.65*positive(-inner));
        set("NoseSneer",nose);
        set("NoseSneerUpper",.51*nose);
        set("NasalCreaseFlex",.66*positive(nose)+.33*smile);
        set("NasalFlare",.8*positive(-nose)+.13*jaw);
        set("MouthSmile",smile);
        set("MouthSmileWiden",.35*smile);
        set("MouthDimple",.53*smile+.21*press);
        set("MouthFrown",frown);
        set("MouthStretch",.58*positive(stretch)+.19*smile);
        set("MouthUpperUp",.8*positive(upper)+.38*smile*jaw+.15*positive(nose));
        set("MouthLowerDown",.8*positive(lower)+.21*jaw);
        set("MouthShrugLower",.58*frown+.62*positive(-lower));
        set("MouthShrugUpper",.18*frown);
        set("MouthRollUpper",.71*positive(-upper));
        set("MouthRollLower",.28*positive(-lower));
        for(const lip of ["Upper","Lower"]){
            const round=sat(purse+.63*positive(-stretch));
            set("MouthPurse"+lip,.87*round);
            set("MouthFunnel"+lip,.39*round);
            set("MouthPress"+lip,.84*press);
            set("MouthCompress"+lip,.28*press);
            set("MouthCornerTightness"+lip,.23*frown+.31*press);
        }
        set("JawClench",.23*press);
    }
    return face;
}

// Timings observed in emotion.mp4. Each track holds between gestures.
// The orbit, gaze, chin, lips and lids can be inspected independently.
const tracks={
    yaw:[[0,0],[4.62,0],[5.59,-.55],[17.23,-.55],[18.85,0]],
    pitch:[[0,0],[4.71,0],[5.7,-.09],[17.2,-.09],[18.8,0]],
    squint:[[0,0],[1.37,0],[2.02,1],[2.49,0],[2.85,.52],[3.14,0],[25.41,0],[25.88,1],[26.3,0]],
    nose:[[0,0],[3.65,0],[3.95,1],[4.31,0]],
    blink:[[0,0],[7.19,0],[7.62,1],[7.89,1],[8.13,0],[25.29,0],[25.58,.48],[25.85,0]],
    brow:[[0,0],[8.78,0],[9.06,1],[9.37,1],[9.82,-1],[10.41,.21],[10.75,1],[11.13,-1],
        [11.43,1],[11.76,-.3],[12.23,-1],[28.6,-1],[29,0],[29.66,.97],[30.25,0]],
    smile:[[0,0],[13,0],[13.34,-.91],[13.64,1],[14.23,-1],[14.75,-1],[15.17,1],[27,1],[27.74,0]],
    jaw:[[0,0],[15.7,0],[16.04,1],[16.6,1],[17.09,0]],
    gazeX:[[0,0],[19.81,0],[20.31,-.78],[20.86,-.69],[21.4,.79],[21.93,.85],[22.32,-.8],[22.79,.9],[23.56,0],[24.01,.37],[24.61,0]],
    gazeY:[[0,0],[19.75,0],[20.03,.74],[20.97,-.38],[21.75,.54],[22.48,.03],[23.47,-.72],[24.61,0]]
};
export const duration=31.3;
export function reference(time){
    const pose={};
    for(const [key,keys] of Object.entries(tracks)){
        let i=1;
        while(i<keys.length&&time>=keys[i][0])i++;
        const [at,a]=keys[i-1];
        if(i===keys.length){pose[key]=a;continue;}
        const [to,b]=keys[i],u=sat((time-at)/(to-at));
        pose[key]=a+(b-a)*u*u*(3-2*u);
    }
    return pose;
}

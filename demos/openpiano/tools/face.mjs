// The renderer may have installed a matching HD pack after reading META.
// Resolve names on the live figure, including those appended channels.
const details=[
    "CTRLForeheadWrinkleHD","CTRLCrowsFeetHD","PHMMarionetteLinesHD",
    "ADF Forehead 02","ADF Forehead Center 2","AFD Eye Wrinkles Lower",
    "AFD Eye Wrinkles Side","AFD Eye Wrinkles Upper","AFD Mouth Folds"
];
const stickyPower="facs_ctrl_MouthStickyPower";
export function bindFace(k,id,meta){
    const actions=meta.channels.filter(c=>c.category==="Pose"&&c.id.startsWith("facs_bs_")&&!c.id.endsWith("_div2"));
    const names=[...actions.map(c=>c.id),stickyPower,...details];
    const indices=k.poseChannelIndices(id,names,true);
    const channels=new Map(),dials=[];
    for(const [i,name] of names.entries()){
        if(indices[i]<0)continue;
        const c=actions[i],key=c?name.slice(8):name;
        // Look channels are already driven by the eye rotations. The
        // JawForward blend shape has no deltas on these rigs.
        if(!key.startsWith("EyeLook")&&key!=="JawForward")channels.set(key,indices[i]);
        if(c&&!/Tongue|Chest|Neck|Ear/.test(key)){
            const limit=/^EyeLook|^EyeBlink|^EyelidClose|^JawOpen|LipsVolume|Pupils/i.test(key)?1:
                key.startsWith("MouthSticky")?2:1.55;
            dials.push([key,c.label,c.min,Math.max(c.max,limit)]);
        }
    }
    const hasDetail=channels.has("ADF Forehead 02");
    if(hasDetail||channels.has("CTRLForeheadWrinkleHD"))dials.unshift(["Wrinkles","Expression wrinkles",0,1.6]);
    return {channels,dials};
}

const sat=x=>Math.min(1,Math.max(0,x));
// Creases follow compression, even for manually overridden muscles.
export function expressionDetails(face){
    const peak=key=>sat(Math.max(face[key+"Left"]||0,face[key+"Right"]||0));
    const lift=sat(peak("BrowInnerUp")+.55*peak("BrowOuterUp"));
    const knit=sat(peak("BrowSqueeze")+.55*peak("BrowDown"));
    const squint=sat(peak("EyeSquint")+.74*peak("CheekSquint")+.3*peak("EyeBlink"));
    const fold=sat(.84*peak("MouthSmile")+.67*peak("NoseSneer")+.42*peak("MouthFrown"));
    const gain=face.Wrinkles??1;
    return {
        CTRLForeheadWrinkleHD:gain*(.38+.62*lift),
        CTRLCrowsFeetHD:gain*(.38+.62*squint),
        PHMMarionetteLinesHD:gain*(.32+.58*fold),
        "ADF Forehead 02":gain*(.54+1.32*lift),
        "ADF Forehead Center 2":gain*(.17+1.51*knit),
        "AFD Eye Wrinkles Lower":gain*(.35+1.06*squint),
        "AFD Eye Wrinkles Side":gain*(.42+1.48*squint),
        "AFD Eye Wrinkles Upper":gain*(.19+.47*lift),
        "AFD Mouth Folds":gain*(.34+1.05*fold)
    };
}

export function portraitRotations(face,x,y,skew=0){
    const eye=(side,sign)=>{
        const look=axis=>face["EyeLook"+axis+side]||0;
        return [
            23*y+sign*skew+20*look("Up")-30*look("Down"),
            -28*x+sign*(1.6+20*look("In")-30*look("Out")),0
        ];
    };
    return [...eye("Left",1),...eye("Right",-1),0,0,-.64*(face.JawForward||0)];
}

export function portraitChannels(face,channels,previous,threshold=0){
    const values={...face,...expressionDetails(face)};
    // All ten sticky lip actions multiply by this master (default zero).
    values[stickyPower]=Object.keys(face).some(key=>key.startsWith("MouthSticky")&&face[key])?1:0;
    // The two outer lip seams barely move when the mouth is closed.
    // Tighten the corresponding lip corner as the seam sticks, keeping
    // independent left/right and upper/lower edits.
    for(const side of ["Left","Right"]){
        for(const lip of ["Upper","Lower"]){
            const stick=face["MouthSticky"+lip+"Outer"+side];
            if(!stick)continue;
            const corner="MouthCornerTightness"+lip+side;
            const inner="MouthSticky"+lip+"Inner"+side;
            values[corner]=Math.min(1.55,(face[corner]||0)+.55*stick);
            values[inner]=Math.min(2,(face[inner]||0)+.21*stick);
        }
        const stretch="NasalStretch"+side;
        values[stretch]=Math.max(face[stretch]||0,.71*(face["NasalFlare"+side]||0));
    }
    const changes=[];
    for(const [name,index] of channels){
        const value=values[name]||0;
        const before=previous[name]||0;
        const epsilon=name.startsWith("EyeBlink")?Math.min(.008,threshold):threshold;
        if(value===before||value!==0&&Math.abs(value-before)<epsilon)continue;
        previous[name]=value;
        changes.push(index,value);
    }
    return changes;
}

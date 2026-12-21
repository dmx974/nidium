// A take has one seed. Sample smooth, overlapping movements in score time
// so that a seek or a different display refresh rate preserves the pose.
export function noise(index){
    let x=Math.imul(index^0x2513839b,0x45d9f3b);
    x=Math.imul(x^(x>>>16),0x45d9f3b);
    return ((x^(x>>>16))>>>0)/4294967296;
}
function drift(seed,phase){
    const i=Math.floor(phase),u=phase-i;
    const a=noise(seed+i),b=noise(seed+i+1);
    return 2*(a+(b-a)*u*u*(3-2*u))-1;
}
export function asymmetry(t,seed){
    const lead=drift(seed^317,t*.56);
    const lid=.36*lead+.64*drift(seed^8191,t*1.56);
    return {
        brow:.052*lead+.066*drift(seed^73,t*.95),
        lid,
        cheek:.38*lead+.62*drift(seed^1583,t*.86),
        mouth:.41*lead+.59*drift(seed^3289,t*1.09),
        // Degrees per eye. Keep fixation coupled even during a saccade.
        gazeSkew:.068*lid+.039*drift(seed^1697,t*2.11)
    };
}

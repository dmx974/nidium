import {after,ease,limit,pulse,smoother} from "./action.js";

// Analyse the complete MIDI track once, even while the opening hand
// plan is still in use. Keep the same breaths through a seek, a change
// of tempo, or an edit to the played velocities.
const plans=new WeakMap();
export function phrasingPlan(notes){
    if(plans.has(notes))return plans.get(notes);
    const start=notes[0]?.time||0;
    const length=(notes.at(-1)?.time||0)-start;
    const cues=[],energy=new Float32Array(notes.length),chord=new Uint8Array(notes.length);
    // Count simultaneous onsets across both hands separately from the
    // note rate. Small offsets within a voiced chord are intentional.
    for(let i=0;i<notes.length;){
        let end=i+1;
        while(end<notes.length&&notes[end].time-notes[i].time<.029)end++;
        chord.fill(Math.min(10,end-i),i,end);
        i=end;
    }
    // A rolling second of attacks. Accents, spread chords and quick
    // changes of register carry more weight than soft repeated notes.
    const cost=new Float32Array(notes.length);
    let peak=0,total=0,left=0;
    for(let i=0;i<notes.length;i++){
        const n=notes[i],prev=notes[i-1];
        const reach=prev?ease((Math.abs(n.pitch-prev.pitch)-4)/10)*ease((.3-n.time+prev.time)/.23):0;
        cost[i]=.27+1.06*n.velocity*n.velocity+.5*reach+.07*(chord[i]-1);
        total+=cost[i];
        while(notes[left].time<n.time-1)total-=cost[left++];
        energy[i]=total;
        peak=Math.max(peak,total);
    }
    const count=length<12?0:length<50?1:length<180?2:3;
    const gap=Math.min(75,length*.22);
    const intro=Math.max(1,Math.min(18,length*.11));
    for(let k=0;k<count;k++){
        let best=Math.max(3.8,peak*.38),at;
        for(let i=0;i<notes.length;i++){
            if(energy[i]<=best)continue;
            const cue=notes[i].time-.58;
            if(cue<start+intro||cues.some(other=>Math.abs(cue-other)<gap))continue;
            best=energy[i];at=cue;
        }
        if(at===undefined)break;
        cues.push(at);
    }
    const plan={start,length,intro,cues:cues.sort((a,b)=>a-b),energy,chord,peak};
    plans.set(notes,plan);
    return plan;
}

// Shape the performance in score time. The local effort, note rate
// and tempo are measured at the actual playback speed.
export function phrasing(notes,t,bpm,{strength,rate,difficulty}){
    const {start,length,intro,cues,energy,chord,peak}=phrasingPlan(notes);
    let breathing=0,voices=0,climax=0;
    for(const at of cues){
        const u=t-at;
        if(u>-.26&&u<.54)breathing=smoother(1-Math.abs(u)/(u<0?.26:.54));
    }
    for(let i=after(notes,t-1.6);i<notes.length&&notes[i].time<t+2.6;i++){
        const dt=notes[i].time-t;
        voices=Math.max(voices,(chord[i]-1)*pulse(dt,.07,.36));
        climax=Math.max(climax,energy[i]*pulse(dt,.54,.76));
    }
    climax/=Math.max(6,peak);
    const tempo=limit((bpm-48)/154),rush=ease((rate-2)/24);
    const accent=ease((strength-.24)/.64),chords=ease(voices/6);
    const effort=.26*accent+.13*tempo+.18*rush+.15*chords+.16*difficulty+.12*climax;
    const opening=.38+.62*ease((t-start)/intro);
    const ending=ease(((t-start)/Math.max(1,length)-.68)/.29);
    // A late climax has more room to grow. A quiet coda can still
    // settle back down, even on the last bar.
    // Leave headroom for the hand and face response slider. Otherwise
    // large chords flatten the dynamics well before the coda.
    const intensity=opening*(.10+.70*effort+.09*effort*ending+.08*accent*climax);
    return {breathing,intensity};
}

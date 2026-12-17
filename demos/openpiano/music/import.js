import {scoreWorker} from "../vendor/score.js";
import {prepareSteps,Action} from "../motion/action.js";
import {Performer} from "../motion/performer.js";

// Nidium clones a Thread's return value on the UI loop. Exchange packed
// buffers, then build the objects shared by the keys and fingers in slices.
export function* unpack(data){
    const notes=[];
    for(let i=0;i<data.length;i+=6){
        if((notes.length&511)===511)yield;
        notes.push({id:notes.length,time:data[i],pitch:data[i+1],duration:data[i+2],
            velocity:data[i+3],channel:data[i+4],track:data[i+5]});
    }
    return notes;
}
export function* pose(notes,data){
    const plan=[];
    for(let i=0;i<data.length;i+=7){
        if((plan.length&255)===255)yield;
        const finger=data[i+4],n=notes[data[i]];
        const event={id:n.id,time:data[i+1],pitch:n.pitch,duration:data[i+2],velocity:n.velocity,
            track:n.track,channel:n.channel,release:data[i+3],hand:finger<0?"left":"right",finger:Math.abs(finger)};
        if(data[i+5])event.delay=data[i+5];
        if(data[i+6])event.forced=true;
        plan.push(event);
    }
    const {events,keysDown}=yield* prepareSteps(plan);
    const player=new Performer();
    yield* player.plan(events,true);
    return {player,action:new Action(keysDown)};
}
async function slices(steps,active){
    while(active()){
        const deadline=performance.now()+2;
        do{
            const step=steps.next();
            if(step.done)return step.value;
        }while(performance.now()<deadline);
        await new Promise(resolve=>setTimeout(resolve,0));
    }
}

export async function importScore(path,piece,sampler,active,progress,begin){
    const start=performance.now();
    progress("Reading MIDI");
    const bytes=await new Promise((resolve,reject)=>File.read(path,(err,value)=>
        err?reject(Error("Cannot read "+piece.title)):resolve(value)));
    if(!active())return;
    const readMs=performance.now()-start;
    let score,notes,audio,opening,started=false;
    const open=async data=>{
        const decoded=await notes;
        if(!active())return;
        const motion=await slices(pose(decoded,data.opening),active);
        const sounds=await audio;
        if(!started&&active()&&motion&&data.until>=18){
            started=true;
            begin({...motion,sounds,score:{...score,notes:decoded},until:data.until,
                timing:{playableMs:performance.now()-start}});
        }
    };
    const result=await new Promise((resolve,reject)=>{
        const worker=new Thread(scoreWorker);
        worker.onmessage=({data})=>{
            if(!active())return;
            if(data.phase){progress(data.phase);return;}
            if(data.opening){
                opening=open(data);
                opening.catch(reject);
                return;
            }
            score=data;
            progress("Matching hands");
            // Prepare sound while the independent solver chooses fingerings.
            audio=sampler.prepare(data,active);
            notes=slices(unpack(data.notes),active);
            audio.catch(reject);
            notes.catch(reject);
        };
        worker.oncomplete=({data})=>{
            if(!data?.played)reject(Error(data?.error||"Cannot prepare MIDI"));
            else resolve(data);
        };
        worker.start({bytes,title:piece.title,reduction:!!piece.reduction,opening:!!begin});
    });
    if(!active())return;
    if(!score)throw Error("Missing MIDI data");
    score.notes=await notes;
    progress("Setting wrist paths");
    const began=performance.now();
    const motion=await slices(pose(score.notes,result.played),active);
    if(!active())return;
    const motionMs=performance.now()-began;
    progress("Preparing recordings");
    const sounds=await audio;
    started=true;
    if(opening)await opening;
    if(!active())return;
    const timing={readMs,parseMs:score.parseMs,planMs:result.planMs,motionMs,totalMs:performance.now()-start};
    return {...motion,score,sounds,timing};
}

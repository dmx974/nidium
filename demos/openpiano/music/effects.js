// OpenPiano renders stereo at 48 kHz. Prepare topology-independent gains,
// filter poles and delay times off the audio thread.
import {bands} from "./rack.js";
export const lookahead=96;

// Normalized biquads shared by the rack processor and its response plot.
// Keep the pole pair when a bell is at unity for smooth gain automation.
export function filter(type,hz,q,db){
    const w=2*Math.PI*hz/48000,c=Math.cos(w),alpha=Math.sin(w)/(2*q),A=10**(db/40);
    const norm=(b0,b1,b2,a0,a1,a2)=>[b0/a0,b1/a0,b2/a0,a1/a0,a2/a0];
    if(type===0)return norm(1+alpha*A,-2*c,1-alpha*A,1+alpha/A,-2*c,1-alpha/A);
    if(type===1||type===2){
        const sign=type===1?1:-1,u=A+1,v=A-1,b=2*Math.sqrt(A)*alpha;
        const m=u-sign*v*c,n=u+sign*v*c;
        return norm(A*(m+b),2*A*(sign*v-u*c),A*(m-b),n+b,-2*(sign*v+u*c),n-b);
    }
    if(type===3)return norm(1,-2*c,1,1+alpha,-2*c,1-alpha);
    const h=type===4?(1+c)/2:(1-c)/2;
    return norm(h,type===4?-2*h:2*h,h,1+alpha,-2*c,1-alpha);
}
export function equalizer(p){
    const filters=bands.map(b=>p[b.on]?filter(p[b.type],p[b.freq],p[b.q],p[b.id]):[1,0,0,0,0]);
    filters.push(filter(2,p.shineHz,Math.SQRT1_2,p.brightness));
    return filters;
}
// Eight unequal paths per room. The late field uses the actual flight
// times both for its decay constants and for the display.
const paths=[
    [1217,1489,1733,2017,2341,2693,2953,3301],
    [487,619,769,887,1061,1301,1451,1637],
    [313,523,743,991,1361,1693,1979,2311],
    [1693,2011,2423,2843,3307,3761,4127,4523]
];
export function flights(p){
    return paths[p.algorithm].map(t=>Math.round(t*p.scale*.01));
}
// Steady-state transfer at the valve, before makeup and tone. The
// processor evaluates both the midpoint and the endpoint of each sample.
export function circuit(p){
    const drive=10**(p.drive/20)*[1,1.58,.76][p.voice];
    const bias=p.bias*[.012,.018,.006][p.voice];
    const shape=x=>p.voice===0?Math.tanh(x):p.voice===1?
        x/Math.sqrt(Math.sqrt(1+x**4)):x/Math.sqrt(1+x*x);
    const zero=shape(bias);
    return {bias,drive,zero,output:x=>shape(x*drive+bias)-zero};
}
export function coefficients(p,bypass=false){
    const gain=db=>10**(db/20);
    const pole=hz=>1-Math.exp(-2*Math.PI*hz/48000);
    const {drive,bias,zero}=circuit(p);
    const tail={};
    flights(p).forEach((n,i)=>{
        tail["time"+i]=n;
        tail["feedback"+i]=.001**(n/(48000*p.decay));
        tail["bassFeedback"+i]=.001**(n/(480*p.decay*p.bassTime));
    });
    const filters=equalizer(p).flat();
    for(let i=0;i<filters.length;i++)tail["eq"+i]=filters[i];
    const diff=[.79,.68,.86,.91][p.algorithm];
    const hold=!!(p.space&&p.freeze);
    return {...tail,
        active:bypass?0:1,trim:gain(p.trim),
        lid:p.piano?1-p.lid*.01:0,body:p.piano?gain(p.body)-1:0,
        felt:p.piano?p.felt*.01:0,width:p.piano?p.width*.01:1,
        hammer:p.piano?p.hammer*.005:0,balance:p.piano?p.balance*.01:0,
        tube:p.valve?p.tubeMix*.01:0,drive,bias,zero,pentode:+(p.voice===1),tape:+(p.voice===2),
        tubeGain:gain(p.tubeOut)/drive**.63,tone:(p.tone-50)*.014,
        threshold:p.threshold,slope:1/p.ratio-1,knee:p.knee,
        makeup:gain(p.makeup),parallel:p.comp?p.parallel*.01:0,
        attack:1-Math.exp(-1/(48*p.attack)),release:1-Math.exp(-1/(48*p.release)),
        eqMix:p.eq?1:0,eqGain:gain(p.eqOut),
        wet:p.space?p.wet*.01:0,predelay:p.delay*48,spread:p.spread*.01,
        scatter:.19+diff*.006*p.diffuse,early:p.earlyMix*.01,
        input:p.space&&!hold?1:0,hold:hold?1:0,duck:p.duck*.08,
        lowCut:pole(p.lowCut),highCut:pole(p.highCut),
        damp:pole(19000*(.063**(p.damping*.01))),depth:p.wander*[.15,.065,.095,.29][p.algorithm],
        speed:2*Math.PI*p.rate/48000,split:pole(320)
    };
}

// Nidium serializes the setter and processor independently. The custom
// source and processor share one global scope, including during seeks.
export function rackCommand(key,value,scope){
    const s=scope.pianoFX??={};
    if(key==="level"){
        s.target=value;
        return;
    }
    if(key!=="chain")return;
    // Separate the biquads and delay heads from the scalar control ramp.
    const eq=new Float64Array(45);
    for(let i=0;i<eq.length;i++){
        eq[i]=value["eq"+i];
    }
    s.nextEQ=eq;
    s.requested=Float64Array.from({length:9},(_,i)=>i===8?value.predelay:value["time"+i]);
    s.to=value;
    if(s.p){
        s.keys=Object.keys(value).filter(k=>!/^eq\d|^time\d|^predelay$/.test(k)&&s.p[k]!==value[k]);
        s.morphEQ=eq.some((v,i)=>v!==s.eq[i]);
        s.slew=1536;
        return;
    }
    s.slew=0;
    s.p={...value};
    s.eq=eq.slice();
    s.filterL=new Float64Array(18);
    s.filterR=new Float64Array(18);
    s.times=s.next=s.requested;
    s.fade=0;
    s.ch=[new Float64Array(7),new Float64Array(7)];
    s.sendL=new Float32Array(16384);
    s.sendR=new Float32Array(16384);
    s.earlyL=new Float32Array(16384);
    s.earlyR=new Float32Array(16384);
    s.lines=Array.from({length:8},()=>new Float32Array(16384));
    s.diffusion=Array.from({length:8},()=>new Float32Array(512));
    s.damp=new Float64Array(8);
    s.lows=new Float64Array(8);
    s.v=new Float64Array(8);
    s.phase=Float64Array.from({length:8},(_,i)=>i*2.4);
    s.mod=new Float64Array(8);
    s.delta=new Float64Array(8);
    s.rates=[.71,1.27,.97,1.11,.83,1.53,.61,1.39];
    s.feedback=new Float64Array(8);
    s.bassFeedback=new Float64Array(8);
    s.lpL=s.lpR=s.hpL=s.hpR=s.duck=s.tail=s.preL=s.preR=0;
    s.dryL=new Float32Array(96);
    s.dryR=new Float32Array(96);
    s.history=new Float64Array(96).fill(1);
    s.total=96;
    s.cursor=s.pos=s.env=s.peakL=s.peakR=s.report=0;
    s.lastWindow=s.window=1;
    s.guard=s.comp=s.minGain=s.minComp=1;
}

export function rackBlock(frames,scope){
    const s=scope.pianoFX;
    if(!s)return;
    const [left,right]=frames.data,n=frames.size,p=s.p;
    if(!p)return;
    const [l,r]=s.ch,z=s.damp,v=s.v,eq=s.eq;
    let level=s.level??s.target??0;
    const target=s.target??0;
    function saturate(v){
        if(!p.pentode&&!p.tape)return Math.tanh(v);
        const v2=v*v;
        return (1-p.pentode-p.tape)*Math.tanh(v)+p.pentode*v/Math.sqrt(Math.sqrt(1+v2*v2))+p.tape*v/Math.sqrt(1+v2);
    }
    // All filters run continuously, including during a bypass crossfade.
    function piano(x,v){
        v[0]+=.0246*(x-v[0]);
        v[1]+=.0065*(x-v[1]);
        v[2]+=.23*(x-v[2]);
        const peak=Math.abs(x);
        v[3]+=(peak>v[3]?.014:.00055)*(peak-v[3]);
        v[4]+=.0006*(peak-v[4]);
        const hit=Math.max(0,v[3]-v[4])/(v[3]+.0001);
        x+=p.body*(v[0]-v[1])-(x-v[2])*(.75*p.lid+.45*p.felt*hit);
        x*=1+(p.hammer-.38*p.felt)*hit;
        // Offset the valve transfer for even harmonics and remove the
        // zero-input voltage. Average the midpoint and endpoint samples.
        const input=x*p.drive;
        const tube=(.5*(saturate((input+v[5])*.5+p.bias)+saturate(input+p.bias))-p.zero)*p.tubeGain;
        v[5]=input;
        v[6]+=.16*(tube-v[6]);
        return x+p.tube*(tube+p.tone*(tube-v[6])-x);
    }
    function tone(x,f){
        const dry=x;
        for(let k=0,h=0;k<eq.length;k+=5,h+=2){
            const y=eq[k]*x+f[h];
            f[h]=eq[k+1]*x-eq[k+3]*y+f[h+1];
            f[h+1]=eq[k+2]*x-eq[k+4]*y;
            x=y;
        }
        return dry+p.eqMix*(p.eqGain*x-dry);
    }
    function tap(line,pos,delay){
        const i=delay|0;
        const u=line[(pos-i)&16383];
        return u+(delay-i)*(line[(pos-i-1)&16383]-u);
    }
    // Decorrelate the attacks before the long feedback paths. Each
    // all-pass stage scatters a reflection without changing its energy.
    function scatter(input,line,index,delay){
        const y=line[(index-delay)&511]-p.scatter*input;
        line[index&511]=input+p.scatter*y;
        return y;
    }
    function early(l,r,j,t,side){
        // Offset opposite walls and alternate polarity to decorrelate
        // the first arrivals without leaning a mono piano to one side.
        return .39*l[(j-(t[side]*.27|0))&16383]+.32*r[(j-(t[side+2]*.36|0))&16383]
            -.27*l[(j-(t[side+4]*.48|0))&16383]+.21*r[(j-(t[side+6]*.62|0))&16383];
    }
    for(let i=0;i<n;i++){
        if(s.slew&&!(s.pos&7)){
            const kStep=8/s.slew;
            for(let j=0;j<s.keys.length;j++){
                const k=s.keys[j];
                p[k]+=(s.to[k]-p[k])*kStep;
            }
            // Recompute the operating point for the interpolated circuit
            // so that sweeping bias on silent input cannot create a thump.
            p.zero=saturate(p.bias);
            if(s.morphEQ)for(let j=0;j<eq.length;j++)eq[j]+=(s.nextEQ[j]-eq[j])*kStep;
            s.slew-=8;
        }
        const dryL=left[i],dryR=right[i],side=(dryL-dryR)*.5*(p.width-1);
        let x=piano(dryL+side,l)*(1-Math.max(0,p.balance)),y=piano(dryR-side,r)*(1+Math.min(0,p.balance));
        const peak=Math.max(Math.abs(x),Math.abs(y));
        s.preL=Math.max(s.preL,Math.abs(x));s.preR=Math.max(s.preR,Math.abs(y));
        s.env+=(peak-s.env)*(peak>s.env?p.attack:p.release);
        const over=20*Math.log10(s.env+1e-10)-p.threshold;
        const reduction=over>=.5*p.knee?over:over<=-.5*p.knee?0:(over+.5*p.knee)**2/(2*p.knee);
        const gain=10**(p.slope*reduction/20);
        s.comp+=.016*(gain-s.comp);
        s.minComp=Math.min(s.minComp,1+p.parallel*(s.comp-1));
        const compressed=1+p.parallel*(s.comp*p.makeup-1);
        x=tone(x*compressed,s.filterL);
        y=tone(y*compressed,s.filterR);
        const j=s.pos;
        // Two read heads crossfade at fixed times. Dragging Size or
        // pre-delay cannot turn the reverb into a tape pitch sweep.
        if(s.times!==s.requested&&s.times===s.next){
            if(s.times.some((t,k)=>t!==s.requested[k]))s.next=s.requested;
            else s.next=s.times=s.requested;
        }
        const blend=s.fade/2400,old=s.times,next=s.next;
        s.sendL[j]=x*p.input;s.sendR[j]=y*p.input;
        let sl=s.sendL[(j-old[8])&16383],sr=s.sendR[(j-old[8])&16383];
        if(old!==next){
            sl+=blend*(s.sendL[(j-next[8])&16383]-sl);
            sr+=blend*(s.sendR[(j-next[8])&16383]-sr);
            if(++s.fade>=2400){s.times=next;s.fade=0;}
        }
        s.hpL+=p.lowCut*(sl-s.hpL);s.hpR+=p.lowCut*(sr-s.hpR);
        s.lpL+=p.highCut*(sl-s.hpL-s.lpL);s.lpR+=p.highCut*(sr-s.hpR-s.lpR);
        const diff=s.diffusion;
        let inL=scatter(scatter(s.lpL,diff[0],j,113),diff[1],j,173);
        let inR=scatter(scatter(s.lpR,diff[4],j,127),diff[5],j,199);
        s.earlyL[j]=inL;s.earlyR[j]=inR;
        let firstL=.38*inL+early(s.earlyL,s.earlyR,j,old,0);
        let firstR=.38*inR+early(s.earlyR,s.earlyL,j,old,1);
        if(old!==next){
            firstL+=blend*(.38*inL+early(s.earlyL,s.earlyR,j,next,0)-firstL);
            firstR+=blend*(.38*inR+early(s.earlyR,s.earlyL,j,next,1)-firstR);
        }
        inL=scatter(scatter(inL,diff[2],j,241),diff[3],j,353);
        inR=scatter(scatter(inR,diff[6],j,269),diff[7],j,379);

        // Interpolate the eight independent LFOs. A frozen field has
        // integer reads, unity feedback, no damping and no new excitation.
        if(!(j&31))for(let k=0;k<8;k++){
            s.phase[k]+=32*p.speed*s.rates[k];
            s.delta[k]=(Math.sin(s.phase[k])*p.depth*(1-p.hold)-s.mod[k])/32;
            s.feedback[k]=p["feedback"+k];
            s.bassFeedback[k]=p["bassFeedback"+k];
        }
        let lateL=0,lateR=0;
        for(let k=0;k<8;k++){
            const line=s.lines[k],mod=s.mod[k]+=s.delta[k];
            let sample=tap(line,j,old[k]+mod);
            if(old!==next)sample+=blend*(tap(line,j,next[k]+mod)-sample);
            if(k&1)lateR+=k&4?-sample:sample;
            else lateL+=k&2?-sample:sample;
            z[k]+=p.damp*(sample-z[k]);
            s.lows[k]+=p.split*(z[k]-s.lows[k]);
            const energy=s.feedback[k]*(z[k]-s.lows[k])+s.bassFeedback[k]*s.lows[k];
            v[k]=energy+p.hold*(sample-energy);
        }
        // Orthonormal eight-point Hadamard butterfly, with distinct
        // stereo injection and pickup vectors to break up repeated echoes.
        const a=v[0]+v[1],b=v[0]-v[1],c=v[2]+v[3],d=v[2]-v[3];
        const e=v[4]+v[5],f=v[4]-v[5],g=v[6]+v[7],h0=v[6]-v[7];
        const norm=.3535533905932738,lines=s.lines;
        const feedL=.46*inL*(1-p.hold),feedR=.46*inR*(1-p.hold);
        lines[0][j]=norm*(a+c+e+g)+feedL;
        lines[1][j]=norm*(b+d+f+h0)+feedR;
        lines[2][j]=norm*(a-c+e-g)-feedR;
        lines[3][j]=norm*(b-d+f-h0)+feedL;
        lines[4][j]=norm*(a+c-e-g)-feedL;
        lines[5][j]=norm*(b+d-f-h0)+feedR;
        lines[6][j]=norm*(a-c-e+g)-feedR;
        lines[7][j]=norm*(b-d-f+h0)-feedL;
        const late=(1-p.early)*.45;
        const wetL=late*lateL+p.early*firstL,wetR=late*lateR+p.early*firstR;
        s.duck+=(peak-s.duck)*(peak>s.duck?.006:.00014);
        const mid=.5*(wetL+wetR),width=.5*p.spread*(wetL-wetR);
        const amount=p.wet/(1+p.duck*s.duck);
        s.tail=Math.max(s.tail,amount*(Math.abs(mid)+Math.abs(width)));
        const dry=1-p.wet*p.wet;
        x=dry*x+amount*(mid+width);
        y=dry*y+amount*(mid-width);
        s.pos=(j+1)&16383;

        level+=(target-level)*.002312;
        x=1.5*level*(dryL+p.active*(p.trim*x-dryL));
        y=1.5*level*(dryR+p.active*(p.trim*y-dryR));
        // A stereo-linked peak guard remains active even in bypass. The
        // gain ramp finishes before the delayed peak reaches the output.
        const h=s.cursor,required=.89/Math.max(.89,Math.abs(x),Math.abs(y));
        // Keep each peak for a whole ramp even if another slightly lower
        // peak arrives just before the preceding gain reduction expires.
        if(!h){s.lastWindow=s.window;s.window=1;}
        s.window=Math.min(s.window,required);
        s.guard=Math.min(s.window,s.lastWindow,s.guard+.00022*(1-s.guard));
        s.total+=s.guard-s.history[h];
        s.history[h]=s.guard;
        const safe=s.total/96;
        left[i]=s.dryL[h]*safe;right[i]=s.dryR[h]*safe;
        s.dryL[h]=x;s.dryR[h]=y;
        s.cursor=(h+1)%96;
        s.peakL=Math.max(s.peakL,Math.abs(left[i]));
        s.peakR=Math.max(s.peakR,Math.abs(right[i]));
        s.minGain=Math.min(s.minGain,safe);
    }
    s.level=level;
    s.report+=n;
    if(s.report>=1536){
        this.send({left:s.peakL,right:s.peakR,guard:s.minGain,compression:s.minComp,
            preL:s.preL,preR:s.preR,tail:s.tail*p.active});
        s.peakL=s.peakR=s.report=s.tail=s.preL=s.preR=0;
        s.minGain=s.minComp=1;
    }
}

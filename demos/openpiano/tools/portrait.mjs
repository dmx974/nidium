// A second host-driven Kaldron view. Only the live face and the selected
// wardrobe are loaded. The controls bind to the deformed cage, not a photo.
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const lens=.404;
const lights=[
    [[-.68,.43,-.78],[1,.88,.78],3.7,.58],
    [[.67,.52,.32],[.64,.8,1],3.6,.48],
    [[.58,.08,-.86],[.82,.9,1],1.28,.78],
    [[-.14,-.39,-.84],[1,.75,.58],.42,.55]
];
export class Portrait{
    constructor(k,f,meta,scene){
        this.k=k;
        this.id=f.id;
        this.scene=scene;
        const actions=meta.channels.filter(c=>c.id.startsWith("facs_bs_")&&c.category==="Pose"&&!c.id.endsWith("_div2"));
        const indices=k.poseChannelIndices(f.id,actions.map(c=>c.id));
        this.channels=new Map();
        this.dials=[];
        for(const [i,c] of actions.entries())if(indices[i]>=0){
            const key=c.id.slice(8);
            this.channels.set(key,indices[i]);
            if(!/Tongue|Chest|Neck|Ear/.test(key))this.dials.push([key,c.label,c.min,c.max]);
        }
        this.previous={};
        const eye=s=>k.getBoneWorldPosition(f.id,"eye."+s);
        const left=eye("l"),right=eye("r");
        const center=this.center=left.map((x,i)=>(x+right[i])*.5);
        const span=this.span=Math.abs(left[0]-right[0]);
        this.target=center.map((x,i)=>x-[0,.19,.13][i]*span);
        this.bones=meta.bones.map(b=>b.id).filter(n=>/^(?:head|jaw|chin|brow|eyelid|lip|cheek)(\.|$)/.test(n));
        this.bindSurface();
        k.setRenderSettings({exposure:.13,wind:0,windGusts:0,filmGrain:0,volumetricLight:false,
            backgroundIntensity:.075,environmentIntensity:.36,vignette:.24,contactShadows:true});
        scene.lamps.forEach((id,i)=>{
            const [offset,color,power,size]=lights[i];
            k.setLightPosition(id,...offset.map((v,j)=>v+center[j]));
            k.aimLightAt(id,...this.target);
            k.setLightColor(id,...color);
            k.setLightSize(id,size,size);
            k.setLightIntensity(id,power);
        });
    }
    bindSurface(){
        // Select one stable surface vertex per feature on the neutral face.
        // Discard back-of-head and inner-mouth points in the depth score.
        const {k,id,span,center}=this,skin=k.boneContactSurface(id,this.bones);
        this.anchors=[];
        const bind=(key,x,y,z)=>{
            let slot=-1,best=Infinity;
            for(let i=0;i<skin.length;i+=4){
                const dx=(skin[i+1]-center[0])/span-x;
                const dy=(skin[i+2]-center[1])/span-y;
                const dz=(skin[i+3]-center[2])/span+z;
                const score=dx*dx+dy*dy+.11*dz*dz;
                if(score<best){slot=i;best=score;}
            }
            if(slot>=0)this.anchors.push([key,slot]);
        };
        for(const s of [-1,1]){
            const side=s>0?"Left":"Right";
            bind("brow"+side,.53*s,.34,.28);
            bind("blink"+side,.50*s,.073,.205);
            bind("squint"+side,.704*s,-.268,.21);
            const corner=k.getBoneWorldPosition(id,s>0?"lip.corner.l":"lip.corner.r");
            bind("smile"+side,(corner[0]-center[0])/span*.88,(corner[1]-center[1])/span-.045,.32);
        }
        const lip=k.getBoneWorldPosition(id,"lip.upper.middle");
        const mouth=(lip[1]-center[1])/span;
        bind("inner",0,.32,.42);
        bind("gaze",0,.015,.49);
        bind("nose",0,-.438,.69);
        bind("upper",0,mouth+.03,.49);
        bind("lower",0,mouth-.28,.48);
        bind("jaw",0,mouth-.58,.29);
    }
    render(state,slot){
        const {face,gazeX,gazeY,zoom,yaw,pitch,ratio,panX=0,panY=0}=state;
        const {k,id,scene,span,center}=this;
        const channels=[];
        for(const [name,index] of this.channels){
            const value=face[name]||0;
            if(value===(this.previous[name]||0))continue;
            this.previous[name]=value;
            channels.push(index,value);
        }
        if(channels.length||this.x!==gazeX||this.y!==gazeY){
            this.x=gazeX;this.y=gazeY;
            const u=-gazeX*25,v=-gazeY*17;
            k.performPose(id,["eye.l","eye.r"],[v,u+1.6,0,v,u-1.6,0],channels);
            this.skin=k.boneContactSurface(id,this.bones);
        }
        const a=Math.PI+yaw,b=pitch,ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
        const width=scene.width,height=scene.height;
        const fov=2*Math.atan(Math.tan(lens/2)*Math.max(1,ratio));
        const d=span*10.9/clamp(zoom,.84,2.6);
        const target=this.target.map((v,j)=>v+span*(panX*[-ca,0,sa][j]+panY*[-sa*sb,cb,-ca*sb][j]));
        const camera=[...target,d,a,b,fov,0,...center];
        k.trackFrameSubject(camera);
        // Send points with their own frame fence, including on CPU readback.
        // A rapid turn cannot leave a label following the next frame's cheek.
        const focal=height/(2*Math.tan(fov/2));
        this.points=this.anchors.map(([key,i])=>{
            const x=this.skin[i+1]-target[0],y=this.skin[i+2]-target[1],z=this.skin[i+3]-target[2];
            const along=sa*x+ca*z;
            const factor=focal/(d-along*cb-y*sb);
            return [key,.5+(-ca*x+sa*z)*factor/width,.5-(y*cb-along*sb)*factor/height];
        });
        if(!this.primed){
            for(let i=0;i<4;i++)k.renderPerformance();
            this.primed=true;
        }
        const submission=k.renderPerformance(slot);
        return slot===undefined?k.readPresentedFrame():submission;
    }
}

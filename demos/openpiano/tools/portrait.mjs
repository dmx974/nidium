import {bindFace,portraitChannels,portraitRotations} from "./face.mjs";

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
        this.material=meta.materials.findIndex(m=>m.name==="Head");
        if(typeof k.setPerformancePortrait!=="function")throw Error("Rebuild Kaldron and run node tools/build-kaldron.mjs for portrait support");
        Object.assign(this,bindFace(k,f.id,meta));
        this.previous={};
        const eye=s=>k.getBoneWorldPosition(f.id,"eye."+s);
        const left=eye("l"),right=eye("r");
        const center=this.center=left.map((x,i)=>(x+right[i])*.5);
        const span=this.span=Math.abs(left[0]-right[0]);
        this.target=center.map((x,i)=>x-[0,.19,.13][i]*span);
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
    prepare(){
        // Settle the wardrobe before pinning it for this face-only session.
        const {k,id,span,center}=this;
        // The dense scalp groom can have over 80,000 strands. Use the
        // renderer's coverage-preserving strand selection throughout the
        // shot, including while still. Keep sparse grooms at full detail.
        const dense=k.hairLevels().some(g=>g.strands>40000);
        k.setRenderSettings({hairEveryStrand:!dense,hairDetail:dense?.85:48});
        this.camera({zoom:1,yaw:0,pitch:0,ratio:1});
        for(let i=0;i<4;i++)k.renderPerformance();
        const xy=[];
        this.anchors=[];
        const bind=(key,x,y)=>{
            this.anchors.push(key);
            xy.push(center[0]+x*span,center[1]+y*span);
        };
        for(const s of [-1,1]){
            const side=s>0?"Left":"Right";
            bind("brow"+side,.53*s,.34);
            bind("blink"+side,.50*s,.108);
            bind("squint"+side,.704*s,-.268);
            const corner=k.getBoneWorldPosition(id,s>0?"lip.corner.l":"lip.corner.r");
            bind("smile"+side,(corner[0]-center[0])/span*.97,(corner[1]-center[1])/span-.035);
        }
        const lip=k.getBoneWorldPosition(id,"lip.upper.middle");
        const mouth=(lip[1]-center[1])/span;
        bind("inner",0,.32);
        bind("gaze",0,.015);
        bind("nose",0,-.438);
        bind("upper",0,mouth+.03);
        bind("lower",0,mouth-.28);
        bind("jaw",0,mouth-.58);
        k.setPerformancePortrait(id,this.material,xy);
    }
    pointsFor(slot){
        const visible=this.k.portraitPoints(slot),points=[];
        for(let i=0;i<visible.length;i+=3)points.push([this.anchors[visible[i]],visible[i+1],visible[i+2]]);
        return points;
    }
    camera({zoom,yaw,pitch,ratio,panX=0,panY=0}){
        const {span,center}=this;
        const a=Math.PI+yaw,b=pitch,ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
        const fov=2*Math.atan(Math.tan(lens/2)*Math.max(1,ratio));
        const d=span*10.9/clamp(zoom,.84,2.6);
        const target=this.target.map((v,j)=>v+span*(panX*[-ca,0,sa][j]+panY*[-sa*sb,cb,-ca*sb][j]));
        this.k.trackFrameSubject([...target,d,a,b,fov,0,...center]);
    }
    render(state,slot){
        const {face,gazeX,gazeY}=state;
        const channels=portraitChannels(face,this.channels,this.previous);
        const rotations=portraitRotations(face,gazeX,gazeY,state.gazeSkew);
        if(channels.length||rotations.some((v,i)=>v!==this.rotations?.[i])){
            this.rotations=rotations;
            this.k.performPose(this.id,["eye.l","eye.r","+jaw"],rotations,channels,true);
        }
        this.camera(state);
        const submission=this.k.renderPerformance(slot);
        if(slot!==undefined)return submission;
        const image=this.k.readPresentedFrame();
        this.points=this.pointsFor();
        return image;
    }
}

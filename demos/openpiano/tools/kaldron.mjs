// This module runs in a local Node process. Kaldron owns all 3D drawing,
// shadows, skin, groom, garment simulation and lens effects for a frame.
import {createRequire} from "node:module";
import path from "node:path";
import fs from "node:fs";
import {home,data,metadata} from "./player.mjs";
import {makeStage} from "./stage.mjs";
import {Musician} from "./rig.mjs";
import {Portrait} from "./portrait.mjs";

const require=createRequire(import.meta.url);
const build=path.join(home,"build/kaldron");
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const rad=Math.PI/180;
const read=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const presets=[
    // Coordinates in metres, linear light RGB, power and softbox diameter.
    [[-.97,2.01,-1.21],[1,.79,.63],8,.77],
    [[.9,1.8,1.63],[.59,.76,1],10,.62],
    [[.4,2.65,-1.18],[1,.67,.37],4.8,.76],
    [[-.65,2.3,.44],[1,.94,.84],3,.55]
];
function light(k,[position,rgb,intensity,size],i){
    const id=k.createLight("spot",["Key","Rim","Fill","Keyboard"][i]);
    k.setLightPosition(id,...position);
    k.setLightColor(id,...rgb);
    k.setLightSize(id,size,size*1.18);
    k.setLightRange(id,5);
    k.setLightCone(id,43,.79);
    k.aimLightAt(id,0,i===3?.73:1,.17);
    k.setLightMark(id,false);
    k.setLightVolumetric(id,.003);
    k.setLightShadows(id,true);
    k.setLightIntensity(id,intensity);
    return id;
}
export class Kaldron {
    constructor(width,height,photo=true,portrait=false){
        this.photo=photo;
        this.portrait=portrait;
        const portraits=path.join(data,"portraits.json");
        this.profiles=read(portrait&&fs.existsSync(portraits)?portraits:path.join(data,"players.json"));
        const {moduleName}=read(path.join(build,"native.json"));
        if(!/^concert-[0-9a-f]{16}\.node$/.test(moduleName))throw Error("Invalid Kaldron module");
        this.k=require(path.join(build,moduleName));
        const k=this.k;
        process.chdir(build);
        k.setDataRoot(data);
        k.prepareGpu();
        this.stage=portrait?{}:makeStage();
        k.createViewport(0,0,0,width,height,true);
        k.setRenderPipeline("scene");
        k.setSubdivisionLimit(0);
        k.setGizmoVisible(false);
        k.setGridVisible(false);
        k.setRenderSettings({viewMode:"photo",windowGuides:false,skinDualLobe:true,skinScattering:true,
            hairEveryStrand:photo,hairDetail:photo?48:8,ambientOcclusion:true,contactShadows:true,lightShadows:true,cascadedShadows:photo,
            globalIllumination:photo,rayTracedShadows:photo,rayTracedLighting:photo,
            rayTracedReflections:photo,tracedOcclusion:photo,screenReflections:true,
            textureDetail:1,wind:.018,windGusts:.04,sunStrength:.04,headLamp:0,volumetricDensity:.012,volumetricLight:photo,
            environmentIntensity:.34,backgroundIntensity:.28,volumeHalf:true,
            bloom:true,temporalAntialiasing:true,motionVectors:true,motionBlur:0,
            toneMapper:"aces",vignette:.22,filmGrain:.025});
        this.lamps=presets.map((p,i)=>light(k,p,i));
        // The key casts the directional shadow. The other three spots are
        // broad fill sources. Keep screen-space contact shadows for the keys.
        if(!photo)for(const id of this.lamps.slice(1))k.setLightShadows(id,false);
        this.width=width;this.height=height;
        console.log(new Date().toISOString(),k.getEngineVersion(),width,height);
    }
    async add(file){
        const x=await this.k.importNxfFigure(file);
        this.k.setObjectPosition(x.rootObjectId,0,0,0);
        this.k.setObjectRotation(x.rootObjectId,0,0,0);
        return x;
    }
    async load(index,notify=()=>{}){
        const k=this.k;
        const profile=this.profiles[index];
        if(!profile?.wear.length)throw Error("Select a dressed Kaldron musician");
        if(this.root!==undefined){
            if(this.portrait)k.setPerformancePortrait();
            k.setPerformanceCloth(false);
            for(const root of this.wornRoots)k.deleteObject(root);
            k.deleteObject(this.root);
        }
        this.primed=false;
        this.lock=null;
        notify("Loading "+profile.label,.16);
        const file=path.join(data,profile.file);
        const stage=this.props?[]:Object.entries(this.stage);
        // NXF decoding runs on workers. Only attachment needs the wearer.
        const imports=Promise.all([file,...profile.wear.map(name=>path.join(data,name)),
            ...stage.map(([,group])=>group.target)].map(name=>this.add(name)));
        const {meta}=metadata(file);
        const [f,...items]=await imports;
        this.root=f.rootObjectId;
        // Live's broad fill lights can reach the tongue and gum line
        // through the cheeks. Shade the inner mouth on this instance only.
        if(!this.photo&&!this.portrait){
            const teeth=meta.materials.find(m=>m.name==="Teeth");
            if(teeth)for(const [index,m] of meta.materials.entries()){
                if(m.part!==teeth.part||!["Teeth","Mouth"].includes(m.name))continue;
                const enamel=m===teeth;
                k.setFigureMaterials(f.id,[index],JSON.stringify({
                    base_color:enamel?[.49,.46,.42]:[.13,.067,.062],translucency:enamel?.24:.09
                }));
            }
        }
        this.actor=this.portrait?new Portrait(k,f,meta,this):new Musician(k,f,meta);
        this.poseTime=undefined;
        // Use the editor's Physics controls. Keep shape and volume dials
        // intact, and apply these overrides to this seated player only.
        const physics=!this.portrait&&k.getFigureSoftTissue(f.id);
        this.physics=physics&&k.setFigureSoftTissue(f.id,{
            breastWeight:Math.min(.8,physics.defaultBreastWeight*1.28),
            breastSoftness:Math.min(.82,physics.defaultBreastSoftness*1.61),
            tuningStiffness:.96,tuningDamping:1.24,tuningImpulse:1.28,tuningSway:1.25,
            tuningMaxBounce:1
        });
        const clothes=items.splice(0,profile.wear.length);
        this.wornRoots=clothes.map(g=>g.rootObjectId);
        this.garments=clothes.map(g=>g.id);
        let fitted=0;
        const fit=async (garment,i)=>{
            const outfit=profile.wear[i];
            if(!await k.fitFigure(garment.id,f.id))throw Error("Cannot fit "+outfit);
            notify("Fitting wardrobe",.36+.28*++fitted/clothes.length);
            if(outfit.startsWith("BD ThatGirl ")){
                const top=outfit.endsWith("Top.nxi");
                // These are thin, folded cloth panels. Preserve the reverse
                // of a fold as it turns through grazing incidence.
                const panels=k.getFigureMaterials(garment.id).map(m=>m.index);
                k.setFigureMaterials(garment.id,panels,JSON.stringify({two_sided:true,roughness:.64}));
                const fabric=top?[.035,.59,.55]:[.024,.405,.48];
                for(const cloth of k.getClothSettings(garment.id)||[]){
                    const trim=/Cuffs|Collar|Waistband/.test(cloth.part);
                    const lining=/underskirt|lining/i.test(cloth.part);
                    k.setClothSettings(garment.id,{...cloth,tint:trim?[.96,.75,.41]:fabric,
                        fit:trim?.88:top?.54:lining?.81:.34,
                        rigidity:trim?.63:top?.31:lining?.6:.4,wind:lining?.04:.12});
                }
            }
        };
        notify("Fitting wardrobe",.36);
        // Independent pieces can bind in parallel. Preserve layering order
        // for custom outfits where a later garment must wrap another one.
        if(profile.separates)await Promise.all(clothes.map(fit));
        else for(const [i,garment] of clothes.entries())await fit(garment,i);
        this.props??={};
        for(const [name,group] of stage){
            const g=items.shift();
            k.setObjectWind(g.rootObjectId,0);
            this.props[name]={...g,keys:group.members,
                names:group.members.map(n=>(n>100&&n!==201?"+":"")+"part"+n)};
        }
        k.selectObject(null);
        this.index=index;
        k.frameCameraBox([0,.95,.18],1.26,-2.05,.23);
        const start=Date.now();
        let remaining=Infinity,last=-1,frames=0,initial=0;
        const expected=(meta.grooms||[]).length;
        do{
            remaining=k.renderPerformance().previews;
            initial=Math.max(initial,remaining,1);
            if(remaining!==last){
                notify(remaining?"Preparing materials":"Lighting the stage",.68+.24*(1-remaining/initial));
                last=remaining;
            }
            await wait(2);
            if(Date.now()-start>240000)throw Error("Material loading timed out");
            frames++;
        }while(remaining||frames<5||JSON.parse(k.hairWorn(f.id)).length<expected||
            (this.portrait&&k.hairLevels().filter(g=>g.strandsDrawn>0).length<expected));
        if(this.portrait)this.actor.prepare();
        else k.setPerformanceCloth(true);
        notify((this.portrait?"Framing ":"Seating ")+profile.label,.96);
        console.log(f.name,f.boneCount,"bones",JSON.parse(k.hairWorn(f.id)).map(h=>[h.name,h.strands]),
            this.garments.map(id=>k.getClothSettings(id)?.length),"cloth sections",Date.now()-start,"ms");
    }
    animate(state){
        const {k}=this;
        // Skip expensive face shape changes only when the entire head is
        // outside the lens. Re-evaluate from score time on re-entry.
        let visible=true,expressionThreshold=0;
        if(!this.photo&&this.actor.eyes){
            const [a,b,d,x,y,z,fov]=state.camera;
            const eye=this.actor.eyes;
            const dx=eye.x+x,dy=eye.y-y-733,dz=eye.z-z;
            const along=-Math.sin(a)*dx+Math.cos(a)*dz;
            const forward=d-along*Math.cos(b)-dy*Math.sin(b);
            const extent=Math.max(0,forward)*Math.tan(fov*rad*.5);
            // Skip less than a tenth of a pixel on a 10 mm facial motion.
            // Always preserve the fast motion of the eyelids.
            expressionThreshold=extent<400?0:Math.min(.026,.02*extent/this.height);
            visible=forward> -230&&Math.abs(Math.cos(a)*dx+Math.sin(a)*dz)<extent*this.width/this.height+230
                &&Math.abs(dy*Math.cos(b)-along*Math.sin(b))<extent+260;
        }
        this.actor.update(state,visible,expressionThreshold);
        for(const g of Object.values(this.props)){
            if(!g.keys.length)continue;
            const values=g.values??=new Array(3*g.keys.length).fill(0);
            let i=0,changed=false;
            for(const n of g.keys){
                const damper=n>100&&n!==201;
                const j=damper?i+1:i;
                const value=n===201?-5.3*state.pedal:damper?1.2*Math.max(state.pedal,state.keys[(n-101)*2])
                    :n<0?-9*state.keys[-2*n-1]:-2.6*state.keys[2*n-2];
                if(values[j]!==value){values[j]=value;changed=true;}
                i+=3;
            }
            if(changed)k.performPose(g.id,g.names,values);
        }
    }
    // This message bypasses frame submission. A pointer press can be
    // answered even when all shared textures are still in use.
    probe({id,lens:[a,b,r,x,y,z,f],u,v}){
        const center=[-x*.001,y*.001+.733,z*.001];
        this.k.trackFrameSubject([...center,r*.001,-a,b,f*rad,0,...center]);
        const point=this.k.pickFramePoint(u,v);
        this.pressed={id,point};
        // Ignore the studio walls and floor behind the subject. In empty
        // space keep the current focus depth on the mouse ray.
        const onStage=point&&Math.max(Math.abs(point[0]),Math.abs(point[2]))<3.5&&point[1]>.001;
        const axis=[-Math.sin(a)*Math.cos(b),Math.sin(b),Math.cos(a)*Math.cos(b)];
        const depth=onStage?r-1000*axis.reduce((n,value,i)=>n+value*(point[i]-center[i]),0):0;
        this.onFocus?.({pivot:id,depth});
    }
    render(state,slot){
        const k=this.k;
        if(this.portrait)return this.actor.render(state,slot);
        this.animate(state);
        const [yaw,pitch,d,x,y,z,fov]=state.camera;
        // In wide shots the key shadow and AO already cover the
        // subpixel gaps under the fingers. Use the extra contact pass up
        // close, with hysteresis to keep the lens transition stable.
        const detail=this.photo||d<(this.contactDetail===false?1250:1450);
        if(detail!==this.contactDetail){
            k.setRenderSettings({contactShadows:detail});
            this.contactDetail=detail;
        }
        const height=2*d*.001*Math.tan(fov*rad*.5);
        const target=[-x*.001,y*.001+.733,z*.001];
        const focus=state.portrait?this.actor.eyes.toArray().map(v=>v*.001):target;
        // Full studio portrait aperture on close-ups. Open the lens on
        // wider shots too, preserving the zero setting and manual control.
        const blur=Math.min(1,state.aperture*(.34+.26*Math.min(1,.43/height)));
        const lens=[...target,d*.001,-yaw,pitch,fov*rad,blur];
        if(!state.pick)this.lock=null;
        else if(this.lock?.seq!==state.pick[0]){
            const [seq,u,v,id]=state.pick;
            let point;
            if(this.pressed&&id===this.pressed.id)point=this.pressed.point;
            else{
                k.trackFrameSubject([...lens,...focus]);
                point=k.pickFramePoint(u,v);
            }
            this.lock={seq,point:point||this.lock?.point,from:this.plane||focus,start:performance.now()};
            this.onFocus?.({focus:seq,hit:!!point});
        }
        if(this.lock?.point){
            const {start,from,point}=this.lock;
            const u=Math.min(1,(performance.now()-start)/185);
            this.plane=point.map((v,i)=>from[i]+(v-from[i])*u*u*(3-2*u));
        }else this.plane=focus;
        k.trackFrameSubject([...lens,...this.plane]);
        if(state.light!==this.light){
            this.light=state.light;
            const levels=[[1,1,1,1],[.56,1.22,.52,.81],[1.13,.69,1,1.31]][this.light]||[1,1,1,1];
            this.lamps.forEach((id,i)=>k.setLightIntensity(id,presets[i][2]*levels[i]));
        }
        if(this.exposure!==state.exposure){
            this.exposure=state.exposure;
            k.setRenderSettings({exposure:state.exposure+.65});
        }
        if(this.cut!==state.cut){
            this.cut=state.cut;
            for(const n of ["fallboard","shell"])k.setObjectVisible(this.props[n].rootObjectId,!this.cut,false);
        }
        if(!this.primed){
            // Discard the standing pose's temporal history before publishing.
            for(let i=0;i<3;i++)k.renderPerformance();
            this.primed=true;
        }
        const interval=state.elapsed-this.poseTime;
        this.poseTime=state.elapsed;
        const submission=k.renderPerformance(slot,interval>0&&interval<.1?interval:undefined);
        return slot===undefined?k.readPresentedFrame():submission;
    }
    close(){this.k.destroyViewport();}
}

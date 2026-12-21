// Retarget the solved pad paths to the selected player's skeleton. All
// points here are millimetres in Kaldron's left-handed coordinate system.
import {Vector3,Matrix4,Quaternion,Euler} from "../vendor/geometry.js";
import {digit,settleHand} from "./fingers.mjs";
import {bindFace,portraitChannels} from "./face.mjs";
const V=(...a)=>new Vector3(...a),Q=()=>new Quaternion();
const degrees=180/Math.PI;
const names=["thumb","index","middle","ring","pinky"];
const forward=(a,b)=>b.clone().sub(a);
const unit=(a,b)=>forward(a,b).normalize();
const basis=(x,guide)=>{
    const z=V().crossVectors(x,guide).normalize();
    return Q().setFromRotationMatrix(new Matrix4().makeBasis(x,V().crossVectors(z,x),z));
};
const align=(a,b,x,y)=>basis(x,y).multiply(basis(a,b).invert()).normalize();
const mirror=q=>q.set(-q.x,-q.y,q.z,q.w);
const local=(b,xyz)=>{
    const q=mirror(Q().setFromEuler(new Euler(...xyz.map(v=>v/degrees),b.order)));
    return b.o.clone().multiply(q).multiply(b.o.clone().invert());
};
function channel(b,parent,world){
    const q=b.o.clone().invert().multiply(parent.clone().invert()).multiply(world).multiply(b.o);
    const e=new Euler().setFromQuaternion(mirror(q),b.order);
    return [e.x*degrees,e.y*degrees,e.z*degrees];
}
const transform=(p,base,at,q)=>forward(base,p).applyQuaternion(q).add(at);
// The transferable pose lives in the installed figure's joint space. Fit
// two grips once, ahead of their attacks, rather than discovering the
// necessary finger spread for the first time on the landing frame.
function plannedGrip(cache,shape,rig,c,first,s){
    const key=JSON.stringify(shape);
    const hit=cache.get(key);
    if(hit)return hit;
    const pt=([x,y,z])=>V(x*s,y+733,z);
    const C=pt(shape.origin);
    const [index,middle,pinky]=shape.roots.map(pt);
    const q=align(unit(c,first[2]),unit(first[1],first[4]),unit(C,middle),unit(index,pinky));
    C.addScaledVector(forward(transform(first[2],c,C,q),middle),.89);
    C.x+=s*shape.lead;
    const points=shape.pads.map((p,d)=>{
        const chain=[null,null,null,pt(p)],seat=shape.seats[d];
        if(seat)chain.contact={y:733+seat[0],slope:seat[1],weight:seat[2],original:chain[3].y};
        return chain;
    });
    const fan=settleHand(rig,shape.pins,points,C,q);
    const pose={},inv=q.clone().invert();
    for(let d=0;d<5;d++)rig[d].project(forward(C,points[d][3]).applyQuaternion(inv),pose,shape.pins[d],{C,palm:q});
    const grip={C,q,pose,fan,pins:shape.pins};
    if(cache.size>=24)cache.delete(cache.keys().next().value);
    cache.set(key,grip);
    return grip;
}
function anticipate(transfer,cache,rig,c,first,s){
    if(!transfer?.weight)return;
    const {from,to,u,duration}=transfer;
    const grip=x=>plannedGrip(cache,x,rig,c,first,s);
    const a=grip(from||to),b=from&&to?grip(to):a;
    const C=a.C.clone().lerp(b.C,u),q=a.q.clone().slerp(b.q,u);
    const reach=a.C.distanceTo(b.C);
    const lift=16*u*u*(1-u)*(1-u)*Math.min(19,Math.max(0,duration*340),reach*.085);
    C.y+=lift;
    const burst=duration>0?Math.min(1,Math.max(0,(.052-duration)/.022)):0;
    const run=transfer.span>0?Math.min(1,Math.max(0,(.066-transfer.span)/.029)):0;
    return {C,q,a:a.pose,b:b.pose,landing:b.pins,u,weight:transfer.weight,fan:a.fan+u*(b.fan-a.fan),burst,run};
}
// Pass the planned lateral travel through immediately. Filter the remaining
// IK correction, including the vertical impulse of a change in fingering.
function guidePalm(rig,pins,points,C,q,previous,dt,lastPose,velocity,fingerDt,pace,plan){
    const weight=plan?.weight||0;
    if(plan){
        C.lerp(plan.C,weight);q.slerp(plan.q,weight);
        pins=pins.map(x=>x===1?x:x*(1-weight*Math.max(plan.burst,Math.min(1,6*(1-x)))));
    }
    // A paused transfer can still be rendered while the torso breathes.
    // Keep the last solved wrist, including the speed-limited correction.
    if(previous&&dt===0&&C.equals(previous.origin)){
        C.copy(previous.C);q.copy(previous.q);
        return previous;
    }
    const origin=C.clone(),rotation=q.clone();
    if(previous){
        const keep=Math.exp(-dt*(24+10*velocity+60*pace+45*weight+weight*200*(plan?.run||0)));
        C.addScaledVector(previous.shift,keep);
        q.multiply(Q().slerp(previous.turn,keep));
    }
    if(!previous||dt>0)settleHand(rig,pins,points,C,q,lastPose,fingerDt,plan);
    // Store only the IK correction. Feeding the speed limiter's lag into
    // the next solve made the hand chase the last chord on a fast leap.
    const shift=C.clone().sub(origin),turn=rotation.invert().multiply(q);
    if(previous&&dt>0){
        const carry=origin.x-previous.origin.x;
        const leap=Math.min(1,Math.abs(carry)/(dt*2100));
        const move=C.clone().sub(previous.C);
        const rate=152+45*velocity+36*leap+pace*270;
        const speed=2700+800*velocity+leap*(2700+920*velocity)+pace*3800+2000*Math.max(0,pace-1);
        move.x-=carry;
        move.multiplyScalar(1-(1-weight)*Math.exp(-dt*rate));
        move.x+=carry;
        C.copy(previous.C).add(move.clampLength(0,speed*dt));
        const turnRate=14+1.6*velocity+4*leap+pace*37;
        q.slerp(previous.q,1-Math.min(1-(1-weight)*Math.exp(-dt*(165+23*velocity+pace*240)),turnRate*dt/Math.max(.001,q.angleTo(previous.q))));
    }
    return {C:C.clone(),q:q.clone(),origin,shift,turn};
}
// Swing the elbow around the shoulder-to-wrist line. This keeps the keys,
// arm lengths and elbow hinge fixed. The actual compression and the cloth
// response stay with Kaldron's skin and garment solvers.
function clearArm(surface,A,B,C,axis,s,previous,dt){
    function clearance(a,b,lo,r0,r1){
        const x=b.x-a.x,y=b.y-a.y,z=b.z-a.z;
        const norm=1/(x*x+y*y+z*z);
        let closest=Infinity;
        for(let i=0;i<surface.length;i+=3){
            const dx=surface[i]-a.x,dy=surface[i+1]-a.y,dz=surface[i+2]-a.z;
            const t=Math.max(lo,Math.min(1,(dx*x+dy*y+dz*z)*norm));
            const u=dx-t*x,v=dy-t*y,w=dz-t*z;
            const gap=Math.sqrt(u*u+v*v+w*w)-r0-(r1-r0)*t;
            if(gap<closest)closest=gap;
        }
        return closest;
    }
    const gap=p=>Math.min(clearance(A,p,.22,49,36),clearance(p,C,0,37,19));
    const initial=gap(B);
    let best=initial;
    if(initial<3){
        const ray=forward(A,B),candidate=V();
        const point=angle=>candidate.copy(ray).applyAxisAngle(axis,-s*angle).add(A);
        let lo=0;
        for(let hi=.09;hi<1.26;hi+=.09){
            const value=gap(point(hi));
            if(value>best){best=value;B.copy(candidate);}
            if(value>=3){
                for(let n=0;n<7;n++){
                    const mid=(hi+lo)*.5;
                    if(gap(point(mid))<3)lo=mid;
                    else hi=mid;
                }
                B.copy(point(hi));
                best=gap(B);
                break;
            }
            lo=hi;
        }
    }
    if(previous){
        // Near tangency a few mm of compression can otherwise change the
        // selected clearance root by tens of degrees. Stay on the elbow
        // circle while the skin solver takes up a shallow contact.
        const center=A.clone().addScaledVector(axis,forward(A,B).dot(axis));
        const before=forward(center,previous.B);
        before.addScaledVector(axis,-before.dot(axis));
        const radial=forward(center,B);
        if(before.lengthSq()>1){
            const angle=radial.angleTo(before);
            const step=dt*6.4;
            if(angle>step){
                const sign=Math.sign(V().crossVectors(before,radial).dot(axis))||s;
                const smooth=before.setLength(radial.length()).applyAxisAngle(axis,sign*step).add(center);
                const value=gap(smooth);
                if(value>=Math.min(-6,best)){
                    B.copy(smooth);
                    best=value;
                }
            }
        }
    }
    return {initial,clearance:best};
}
export class Musician {
    previews=[new Map(),new Map()];
    constructor(k,f,meta){
        this.k=k;
        this.id=f.id;
        const relevant=meta.bones.filter(b=>/^(hips|pelvis|spine|neck|head|eye|clavicle|upperarm|forearm|hand|thumb|index|middle|ring|pinky|thigh|shin|foot|toes)\b/.test(b.id)&&!b.id.includes("twist"));
        const ids=relevant.map(b=>b.id);
        k.setObjectPosition(f.rootObjectId,0,0,0);
        k.setObjectRotation(f.rootObjectId,0,0,0);
        k.performPose(f.id,ids,ids.flatMap(()=>[0,0,0]));
        const world=k.boneScreenPoints(f.id,ids);
        const joints=this.joints={};
        for(const b of relevant){
            const p=world.find(item=>item.bone===b.id)?.world;
            if(!p)throw Error("Missing joint "+b.id);
            const at=V(...p).multiplyScalar(1000);
            const end=V(...b.end).sub(V(...b.center)).multiplyScalar(1000).add(at);
            joints[b.id]={at,end,limits:b.rotation,parent:meta.bones[b.parent]?.id,o:Q().fromArray(b.orientation),order:[...b.rotation_order].reverse().join("")};
            // The analytic solver controls the off-axis rotation of the elbow
            // as well. Keep the editor limits on spine, legs, eyes and neck.
            if(/^(upperarm|forearm|hand|thumb|index|middle|ring|pinky)\./.test(b.id))k.setBoneLimitsRespected(f.id,b.id,false);
        }
        this.base=V(0,562-(joints["thigh.l"].at.y+joints["thigh.r"].at.y)*.5,409);
        // Cache the player's own distal skin once, in the neutral pose.
        const ends=[".l",".r"].flatMap(tag=>names.map(name=>name+".3"+tag));
        const skin=k.boneContactSurface(this.id,ends);
        const pads=ends.map(()=>[]);
        for(let i=0;i<skin.length;i+=4)pads[skin[i]].push(V().fromArray(skin,i+1).multiplyScalar(1000));
        this.digits=[".l",".r"].map((tag,h)=>names.map((name,d)=>digit(joints,tag,name,d,pads[5*h+d])));
        k.setObjectPosition(f.rootObjectId,...this.base.toArray().map(x=>x*.001));
        this.channels=bindFace(k,this.id,meta).channels;
        this.hasJaw=meta.bones.some(b=>b.id==="jaw");
        this.expression={};
    }
    update({torso,hands,pins,approach,contacts,arms,pedal,face={},t,elapsed,velocity=0,transfers},faceVisible=true,expressionThreshold=.008){
        const k=this.k,j=this.joints;
        const dt=t-this.t;
        const continuous=dt>=0&&dt<.18;
        const wall=elapsed-this.elapsed;
        const bodyDt=dt>0?dt:Math.max(0,Math.min(.06,wall||0));
        this.elapsed=elapsed;
        this.t=t;
        if(!continuous)this.grip=[];
        const lastPose=continuous&&this.angles;
        const lastArm=continuous&&this.expected;
        const pose={...torso,"thigh.l":[-86,5,5],"thigh.r":[-88,-5,-4],
            "shin.l":[90,0,0],"shin.r":[81,0,0],"foot.l":[-4,0,0],"foot.r":[6+6*pedal,0,0]};
        // The weight of the torso should never follow a fingertip correction
        // in a single frame. Smooth the guide before solving arm reach.
        if(lastPose){
            for(const [id,xyz] of Object.entries(torso)){
                if(id.startsWith("eye."))continue;
                const spine=id.startsWith("spine.");
                const speed=spine?24:id.startsWith("clavicle.")?60:85;
                const alpha=1-Math.exp(-bodyDt*(spine?14:19));
                pose[id]=xyz.map((x,i)=>{
                    const old=lastPose[id][i];
                    return old+Math.max(-speed*bodyDt,Math.min(speed*bodyDt,(x-old)*alpha));
                });
            }
        }
        const origin=this.base;
        let fk={};
        function frame(name){
            if(fk[name])return fk[name];
            const bone=j[name], parent=bone.parent&&frame(bone.parent);
            const at=parent?transform(bone.at,j[bone.parent].at,parent.at,parent.q):bone.at.clone().add(origin);
            const q=parent?parent.q.clone():Q();
            if(pose[name])q.multiply(local(bone,pose[name]));
            return fk[name]={at,q};
        }
        this.expected=[];
        this.padErrors=[];
        this.byFinger={};
        this.angles=pose;
        const targets=hands.map((h,i)=>{
            const s=i?-1:1, tag=i?".r":".l";
            const upper="upperarm"+tag, fore="forearm"+tag, hand="hand"+tag;
            const a=j[upper].at,b=j[fore].at,c=j[hand].at;
            const first=names.map(n=>j[n+".1"+tag].at);
            const pt=([x,y,z])=>V(x*s,y+733,z);
            const points=h.slice(1).map(chain=>chain.map(pt));
            for(const [d,seat] of contacts[i].entries()){
                if(!seat)continue;
                const [height,slope,weight]=seat;
                points[d].contact={y:733+height,slope,weight,original:points[d][3].y};
            }
            const C=pt(h[0]);
            // Match both the palm axis and the knuckle line. A twist about
            // the arm can be shared with the forearm without moving a pad.
            const palm=align(unit(c,first[2]),unit(first[1],first[4]),
                unit(C,points[2][0]),unit(points[1][0],points[4][0]));
            const offset=forward(transform(first[2],c,C,palm),points[2][0]);
            C.addScaledVector(offset,.89);
            const handRig=this.digits[i];
            // Give the palm fit and the final finger projection the same
            // angular budget. Keep the actual frame time for all damping.
            const pace=arms[i][2]??0;
            const fingerDt=dt*(1+6*pace*Math.min(1,Math.max(0,(pace-.12)/.25)));
            const plan=anticipate(transfers?.[i],this.previews[i],handRig,c,first,s);
            this.grip[i]=guidePalm(handRig,pins[i],points,C,palm,this.grip[i],dt,lastPose,velocity,fingerDt,pace,plan);
            const l1=a.distanceTo(b),l2=b.distanceTo(c);
            return {i,s,tag,upper,fore,hand,a,b,c,C,palm,points,handRig,l1,l2,fingerDt,plan};
        });
        // A backward sway can put a wrist out of reach. Return weight to
        // the keyboard before extending either elbow, keeping the two arms
        // attached to the same torso. Round the transition to full reach.
        for(let pass=0;pass<3;pass++){
            const margins=targets.map(({upper,C,l1,l2})=>frame(upper).at.distanceTo(C)-l1-l2+9);
            const extra=Math.log1p(Math.exp(margins[0]/4)+Math.exp(margins[1]/4))*4;
            if(extra<.15)break;
            for(const [name,share] of [["spine.1",.57],["spine.2",.31],["spine.3",.12]]){
                const [x,y,z]=pose[name];
                pose[name]=[Math.min(19,x+share*Math.min(9,extra/6.8)),y,z];
            }
            fk={};
        }
        // Transport the last simulated skin to the new chest frame. This
        // retains inertial displacement and avoids evaluating the body twice.
        const chest=frame("spine.4");
        if(!this.chest||!continuous)k.performPose(this.id,Object.keys(pose),Object.values(pose).flat());
        const surface=k.armContactSurface(this.id);
        const point=V();
        const turn=continuous&&this.chest&&chest.q.clone().multiply(this.chest.q.clone().invert());
        for(let i=0;i<surface.length;i+=3){
            point.fromArray(surface,i).multiplyScalar(1000);
            if(turn)point.sub(this.chest.at).applyQuaternion(turn).add(chest.at);
            point.toArray(surface,i);
        }
        this.chest=chest;
        for(const {i,s,tag,upper,fore,hand,a,b,c,C,palm,points,handRig,l1,l2,fingerDt,plan} of targets){
            const A=frame(upper).at;
            const axis=unit(A,C);
            const dist=Math.min(l1+l2-2.3,A.distanceTo(C));
            const along=(l1*l1-l2*l2+dist*dist)/(2*dist);
            const [open,lift]=arms[i];
            const pole=V((.38+.26*open+.26*lift)*s,-1,.4+.14*lift);
            // Transport the last elbow plane onto the new reach circle.
            // A change in the contact patch must not flip the pole.
            pole.addScaledVector(axis,-pole.dot(axis)).normalize();
            if(lastArm){
                const prior=forward(A,lastArm[i].B);
                prior.addScaledVector(axis,-prior.dot(axis));
                if(prior.lengthSq()>1)pole.lerp(prior.normalize(),Math.exp(-dt*24)).normalize();
            }
            const B=A.clone().addScaledVector(axis,along).addScaledVector(pole,Math.sqrt(Math.max(0,l1*l1-along*along)));
            C.copy(A).addScaledVector(axis,dist);
            const contact=clearArm(surface,A,B,C,axis,s,lastArm?.[i],dt);
            const out=V().crossVectors(unit(A,B),unit(B,C)).normalize().multiplyScalar(s);
            const elbowAxis=V(0,1,0).applyQuaternion(j[fore].o);
            const armQ=align(unit(a,b),elbowAxis,unit(A,B),out);
            let lowerQ=Q().setFromUnitVectors(unit(b,c).applyQuaternion(palm),unit(B,C)).multiply(palm);
            // Kaldron locks the elbow's Z channel. Discarding it after a
            // quaternion fit can miss the key by centimetres. Roll the
            // humerus until the target lies on the actual hinge circle.
            let twist=channel(j[fore],armQ,lowerQ)[0];
            if(lastPose){
                const old=lastPose[fore][0];
                const change=((twist-old+540)%360)-180;
                twist=old+Math.max(-400*dt,Math.min(400*dt,change*(1-Math.exp(-dt*56))));
            }
            const src=unit(b,c).applyQuaternion(j[fore].o.clone().invert())
                .applyAxisAngle(V(1,0,0),-twist/degrees);
            const axisA=unit(A,B), axisB=unit(B,C);
            const target=()=>axisB.clone().applyQuaternion(armQ.clone().multiply(j[fore].o).invert());
            for(let pass=0;pass<4;pass++){
                const y=target().y;
                const slope=V().crossVectors(axisB,axisA).applyQuaternion(armQ.clone().multiply(j[fore].o).invert()).y;
                if(Math.abs(slope)<.002||Math.abs(y-src.y)<1e-6)break;
                armQ.premultiply(Q().setFromAxisAngle(axisA,Math.max(-.24,Math.min(.24,(src.y-y)/slope))));
            }
            const dst=target();
            const bend=Math.atan2(dst.z*src.x-dst.x*src.z,dst.x*src.x+dst.z*src.z)*degrees;
            pose[fore]=[twist,bend,0];
            lowerQ=armQ.clone().multiply(local(j[fore],pose[fore]));
            pose[upper]=channel(j[upper],frame("clavicle"+tag).q,armQ);
            pose[hand]=channel(j[hand],lowerQ,palm);
            this.expected.push({hand,at:C,A,B,...contact});
            for(let d=0;d<5;d++){
                const pin=pins[i][d];
                const offset=forward(C,points[d][3]).applyQuaternion(palm.clone().invert());
                const arrival=approach?.[i][d]||0;
                const error=handRig[d].project(offset,pose,pin,{lastPose,dt,C,palm,fingerDt,plan,arrival}).length();
                if(pin===1){
                    this.padErrors.push(error);
                    this.byFinger[names[d]+tag]=error;
                }
            }
        }
        const eyes=["eye.l","eye.r"].map(n=>frame(n).at);
        this.eyes=eyes[0].clone().lerp(eyes[1],.5);
        const channels=faceVisible?portraitChannels(face,this.channels,this.expression,expressionThreshold):[];
        if(this.hasJaw)pose["+jaw"]=[0,0,-.64*(face.JawForward||0)];
        k.performPose(this.id,Object.keys(pose),Object.values(pose).flat(),channels,true);
    }
    errors(){
        return this.expected.map(({hand,at})=>at.distanceTo(V(...this.k.getBoneWorldPosition(this.id,hand)).multiplyScalar(1000)));
    }
}

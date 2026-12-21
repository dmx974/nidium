// Project a pad onto the range of the morphed finger, then solve the
// remaining error with a rigid palm. Units are mm and radians.
import {Vector3,Quaternion,Euler} from "../vendor/geometry.js";
const V=()=>new Vector3();
const rad=Math.PI/180;
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(x,hi));
const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
const entries=64;

export function digit(j,tag,name,d,skin){
    const ids=[1,2,3].map(n=>name+"."+n+tag);
    const [a,b,c]=ids.map(id=>j[id]);
    const u=V().subVectors(b.at,a.at),v=V().subVectors(c.at,b.at),w=V().subVectors(c.end,c.at);
    w.setLength(w.length()+(d===0?2.1:2.8));
    const pad=new Float32Array(skin.flatMap(p=>p.sub(c.at).sub(w).toArray()));
    const axis=joint=>(d===0?V().set(0,1,0):V().set(0,0,1)).applyQuaternion(joint.o);
    const ab=axis(b),bc=axis(c),inv=a.o.clone().invert();
    const sign=tag===".l"?-1:1;
    const limit=d===0?1.13:1.83;
    const flex=r=>d===0?[0,-r/rad,0]:[0,0,r/rad];
    const coupling=d===0?.65:.333+.039*(d-1);
    const chain=(r,k)=>w.clone().applyAxisAngle(bc,r*k).add(v).applyAxisAngle(ab,r).add(u).applyQuaternion(inv);
    // Invert the PIP/DIP length curve by bracketing on the authored axes.
    const curve=Array.from({length:entries+1},(_,i)=>chain(sign*limit*i/entries,coupling));
    const lengths=curve.map(v=>v.length());
    const bounds=a.limits.map(({min,max})=>[min*rad,max*rad]);
    if(d)bounds[2]=sign===-1?[-80*rad,40*rad]:[-40*rad,80*rad];
    const base=V().subVectors(a.at,j["hand"+tag].at);
    const metaId=name+".0"+tag,meta=j[metaId];
    const pivot=meta&&V().subVectors(meta.at,j["hand"+tag].at);
    const arch=new Quaternion(),unroll=new Quaternion();
    let spread=0,prior,travel;
    function open(amount,lastPose,dt){
        prior=lastPose&&lastPose[ids[0]];
        if(prior){
            const ref=lastPose[ids[1]];
            travel={flex:(d?ref[2]:-ref[1])*rad,base:680*dt*rad,tip:980*dt*rad};
        }
        if(!meta)return;
        const {min,max}=meta.limits[1];
        spread=clamp(-sign*[-0,-3,-.65,1.2,3.9][d]*amount,min,max);
        arch.setFromAxisAngle(V().set(0,1,0).applyQuaternion(meta.o),-spread*rad);
        unroll.copy(arch).invert();
    }
    function project(target,pose,pin=1,motion){
        const aim=target.clone();
        if(meta)aim.sub(pivot).applyQuaternion(unroll).add(pivot);
        aim.sub(base).applyQuaternion(inv);
        const distance=aim.length();
        let lo=0,hi=entries;
        while(hi-lo>1){
            const mid=(hi+lo)>>1;
            if(lengths[mid]>distance)lo=mid;
            else hi=mid;
        }
        const t=clamp((lengths[lo]-distance)/Math.max(.00001,lengths[lo]-lengths[hi]),0,1);
        const free=1-pin*pin*(3-2*pin);
        let r=sign*limit*(lo+t)/entries;
        // While fitting the palm, project onto the arc the finger can
        // actually reach in this frame. Any remainder drives the wrist.
        const constrained=!pose&&prior&&!motion;
        if(constrained)r=clamp(r,travel.flex-travel.tip,travel.flex+travel.tip);
        const k=coupling+(d?.097*free:0);
        if(d&&free>0)r+=(sign*(.85+.045*d)-r)*free*.89;
        const p=pose||constrained?chain(r,k):curve[lo].clone().lerp(curve[hi],t);
        // Authored ZYX, or YZX for the thumb. Keep axial twist neutral,
        // solve the other two channels independently in the knuckle frame.
        const side=Math.sign(p.x)||1;
        const angle=(x,y,f)=>Math.asin(clamp(side*f/Math.max(.001,Math.hypot(x,y)),-1,1))-Math.atan2(side*y,side*x);
        const scale=p.length()/Math.max(.001,distance);
        const projectAxis=(x,i)=>constrained?clamp(x,prior[i]*rad-travel.base,prior[i]*rad+travel.base):x;
        let y,z;
        if(d){
            y=projectAxis(clamp(angle(p.x,p.z,aim.z*scale),...bounds[1]),1);
            const x=p.x*Math.cos(y)-p.z*Math.sin(y);
            z=projectAxis(clamp(wrap(Math.atan2(aim.y,aim.x)-Math.atan2(p.y,x)),...bounds[2]),2);
            if(free>0){
                // Released fingers stay curved. Lift them above the keytops
                // without stretching sideways towards the note they just left.
                y+=(-sign*[0,-4,-1,2,6][d]*rad-y)*free*.87;
                const across=p.x*Math.cos(y)-p.z*Math.sin(y);
                const depth=p.x*Math.sin(y)+p.z*Math.cos(y);
                const height=angle=>{
                    const local=V().set(across*Math.cos(angle)-p.y*Math.sin(angle),
                        across*Math.sin(angle)+p.y*Math.cos(angle),depth).applyQuaternion(a.o).add(base);
                    if(meta)local.sub(pivot).applyQuaternion(arch).add(pivot);
                    return local.applyQuaternion(motion.palm).y+motion.C.y-733;
                };
                const desired=clamp(target.clone().applyQuaternion(motion.palm).y+motion.C.y-733,23,45);
                let low=-.54,high=.54;
                for(let i=0;i<8;i++){
                    const mid=(low+high)*.5;
                    if(height(sign*mid)>desired)low=mid;
                    else high=mid;
                }
                z+=(sign*(low+high)*.5-z)*free;
            }
            p.set(x*Math.cos(z)-p.y*Math.sin(z),x*Math.sin(z)+p.y*Math.cos(z),p.x*Math.sin(y)+p.z*Math.cos(y));
        }else{
            z=projectAxis(clamp(angle(p.x,p.y,aim.y*scale),...bounds[2]),2);
            const x=p.x*Math.cos(z)-p.y*Math.sin(z);
            y=projectAxis(clamp(wrap(Math.atan2(aim.z,aim.x)-Math.atan2(p.z,x)),...bounds[1]),1);
            p.set(x*Math.cos(y)-p.z*Math.sin(y),p.x*Math.sin(z)+p.y*Math.cos(z),x*Math.sin(y)+p.z*Math.cos(y));
        }
        if(motion?.normal){
            // Project the deformed skin onto the normal of the tilted key.
            // Only transform the normal. The pad's samples stay in bone space.
            const q=arch.clone().multiply(a.o).multiply(new Quaternion().setFromEuler(new Euler(0,-y,z,a.order)))
                .multiply(inv).multiply(new Quaternion().setFromAxisAngle(ab,r))
                .multiply(new Quaternion().setFromAxisAngle(bc,r*k));
            const n=motion.normal.applyQuaternion(q.invert());
            let low=Infinity;
            for(let i=0;i<pad.length;i+=3)low=Math.min(low,n.x*pad[i]+n.y*pad[i+1]+n.z*pad[i+2]);
            return Number.isFinite(low)?-low:0;
        }
        if(pose){
            if(meta)pose[metaId]=[0,spread,0];
            pose[ids[0]]=[0,y/rad,z/rad];
            pose[ids[1]]=flex(r);
            pose[ids[2]]=flex(r*k);
            const plan=motion.plan;
            const arriving=(motion.arrival||0)*(plan?.run||0);
            if(plan&&pin!==1){
                const {a,b,u,weight}=plan;
                for(const id of ids)pose[id]=pose[id].map((x,i)=>{
                    const prepare=plan.landing[d]?arriving*.76:0;
                    const amount=u+.52*(1-u)*prepare;
                    const angle=a[id][i]+amount*(b[id][i]-a[id][i]);
                    return x+weight*Math.max(prepare,Math.min(1,5*(1-pin)))*(angle-x);
                });
            }
            if(motion.lastPose){
                // A fast thumb should not fling four free fingers into
                // the next grip. Reserve the full joint speed for contact,
                // then ease each released finger at its own approach rate.
                const relaxed=free*(1-(plan?.weight||0));
                const keep=pin===1?1:1-(1-.58*arriving)*Math.exp(-motion.dt*(100-36*relaxed));
                const travel=pin===1?motion.fingerDt:Math.min(motion.fingerDt,(1.6+2.8*arriving)*motion.dt);
                let limited=false;
                for(const id of ids){
                    const old=motion.lastPose[id];
                    const step=travel*(id===ids[0]?680-295*relaxed:980-400*relaxed);
                    pose[id]=pose[id].map((x,i)=>{
                        const delta=x-old[i];
                        if(Math.abs(delta)>step)limited=true;
                        return old[i]+clamp(delta*keep,-step,step);
                    });
                }
                // Report where the limited chain actually lands, even when
                // the ideal solution could have reached the key exactly.
                if(limited&&pin===1){
                    const bend=id=>(d?pose[id][2]:-pose[id][1])*rad;
                    const [,side,bendAtBase]=pose[ids[0]];
                    p.copy(w).applyAxisAngle(bc,bend(ids[2])).add(v)
                        .applyAxisAngle(ab,bend(ids[1])).add(u).applyQuaternion(inv)
                        .applyQuaternion(new Quaternion().setFromEuler(new Euler(0,-side*rad,bendAtBase*rad,a.order)));
                }
            }
        }
        return p.sub(aim).applyQuaternion(a.o).applyQuaternion(arch);
    }
    return {project,base,open};
}

// Six unknowns: translation and rotation about the metacarpals. A damped
// normal matrix stays positive definite even with a single finger down.
function solve(matrix){
    for(let i=0;i<6;i++){
        const a=matrix[i];
        for(let j=i+1;j<6;j++){
            const b=matrix[j],m=b[i]/a[i];
            for(let k=i+1;k<=6;k++)b[k]-=m*a[k];
        }
    }
    const x=new Float64Array(6);
    for(let i=5;i>=0;i--){
        const a=matrix[i];
        let v=a[6];
        for(let j=i+1;j<6;j++)v-=a[j]*x[j];
        x[i]=v/a[i];
    }
    return x;
}
export function settleHand(rig,pins,points,C,palm,lastPose,dt,plan){
    let width=0;
    for(let i=1;i<5;i++)for(let j=0;j<i;j++)
        width=Math.max(width,Math.abs(points[i][3].x-points[j][3].x)*pins[i]*pins[j]);
    let fan=clamp((width-40)/93,0,1);
    if(plan)fan+=(plan.fan-fan)*plan.weight;
    const solo=pins.filter(x=>x>.55).length===1;
    for(const finger of rig)finger.open(fan,solo?lastPose:null,dt);
    const pivot=rig[2].base.clone().multiplyScalar(.82);
    const original=C.clone(),initial=palm.clone();
    let best=Infinity;
    const pos=C.clone(),q=palm.clone();
    const inv=q.clone();
    for(let pass=0;pass<36;pass++){
        inv.copy(q).invert();
        // Re-evaluate support as the palm settles. A sloped finger lands
        // on its soft pad, a vertical one much closer to the nail.
        if(pass===0||pass===3||pass===7){
            for(let d=0;d<5;d++){
                const c=points[d].contact;
                if(!c)continue;
                const tip=points[d][3];
                const normal=V().set(0,1,c.slope).applyQuaternion(inv);
                const local=V().subVectors(tip,pos).applyQuaternion(inv);
                const height=rig[d].project(local,null,1,{normal});
                tip.y=c.original+c.weight*(c.y+height-c.original);
            }
            best=Infinity;
        }
        const rows=Array.from({length:6},()=>new Float64Array(7));
        const regularize=pass<3?.07:pass<8?.015:pass<22?.002:.0006;
        for(let i=0;i<6;i++)rows[i][i]=regularize*(i<3?1:1.45);
        let cost=0;
        for(let d=0;d<5;d++){
            if(pins[d]<.045)continue;
            const weight=pins[d]**8/(1+(1-pins[d])*Math.min(1e6,12*4**pass));
            const local=V().subVectors(points[d][3],pos).applyQuaternion(inv);
            const err=rig[d].project(local);
            cost+=weight*err.lengthSq();
            if(err.lengthSq()<.0025)continue;
            // Differentiate the constrained pad in palm space. The angular
            // derivatives follow from the lever arm to the proposed contact.
            const dp=[];
            const step=pass<22?.12:.03;
            for(const key of ["x","y","z"]){
                local[key]+=step;
                dp.push(rig[d].project(local).sub(err).multiplyScalar(1/step));
                local[key]-=step;
            }
            const lever=local.sub(pivot).multiplyScalar(1/62);
            for(const key of ["x","y","z"]){
                const grad=V().set(dp[0][key],dp[1][key],dp[2][key]);
                const row=[...grad.toArray(),...V().crossVectors(lever,grad).toArray(),err[key]];
                for(let i=0;i<6;i++)for(let j=0;j<7;j++)rows[i][j]+=weight*row[i]*row[j];
            }
        }
        if(cost<best){best=cost;C.copy(pos);palm.copy(q);}
        if(cost<.002){
            if(pass>=7||!points.some(p=>p.contact))break;
            pass=pass<3?2:6;
            continue;
        }
        const x=solve(rows);
        const shift=V().fromArray(x);
        const turn=V().fromArray(x,3);
        const fraction=Math.min(pass<22?.91:.49,13/Math.max(.001,shift.length()),8/Math.max(.001,turn.length()));
        pos.addScaledVector(shift.multiplyScalar(fraction).add(pivot).applyQuaternion(q),1);
        const angle=turn.length()*fraction/62;
        if(angle>.00001)q.multiply(new Quaternion().setFromAxisAngle(turn.normalize(),angle)).normalize();
        const swing=q.angleTo(initial);
        if(swing>.56)q.slerp(initial,1-.56/swing);
        pos.sub(pivot.clone().applyQuaternion(q));
        const travel=pos.distanceTo(original);
        if(travel>63)pos.lerp(original,1-63/travel);
    }
    return fan;
}



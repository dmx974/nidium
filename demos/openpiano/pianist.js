import { Quaternion } from "./vendor/geometry.js";
import { V, translate, tilt, turn, swivel, colors } from "./model.js";
import { arm } from "./motion/arm.js";
import { limit, ease, pulse, after } from "./motion/action.js";

function hand() {
    const b=File.readSync("motion/hand.bin");
    const [n,len]=new Uint32Array(b,0,2);
    return {p:new Float32Array(b,8,n*3), n:new Float32Array(b,8+12*n,n*3),
        joints:new Uint8Array(b,8+24*n,n*4), weights:new Float32Array(b,8+28*n,n*4),
        bio:new Uint8Array(b,8+44*n,n*4), indices:new Uint16Array(b,8+48*n,len)};
}

export class Pianist {
    constructor(renderer) {
        this.r=renderer;
        this.pads=new Float32Array(30);
        this.knuckles=new Float32Array(30);
        this.wrists=new Float32Array(6);
        const data=hand();
        this.arms=[-1,1].map(side=>{
            const mesh=renderer.add(data,"hands");
            mesh.side=side;
            const update=arm(side,(geometry,m,dynamic)=>{
                const attr=geometry.attributes;
                const info=new Float32Array(attr.position.count*4);
                for(let i=0;i<attr.position.count;i++) info[i*4+2]=colors.indexOf(m);
                return renderer.add({p:attr.position.array,n:attr.normal?.array || new Float32Array(attr.position.count*3),
                    info, indices:geometry.index.array,geometry},"sleeve",dynamic);
            });
            return {mesh,update};
        });
        this.profile={tint:1};
    }

    pose(player,t,elapsed,activity,pedal) {
        const beat=elapsed*1.62, breath=Math.sin(beat), lean=player.lean;
        const events=player.parts[1].all;
        const next=after(events,t+0.1);
        let drive=0, weight=0, attention=0;
        for(let i=Math.max(0,next-8);i<Math.min(events.length,next+7);i++){
            const n=events[i], w=pulse(t,n.time-0.14,0.42);
            drive+=n.velocity*pulse(t,n.time+0.05,0.21);
            attention+=w*n.x;
            weight+=w;
        }
        const sway=Math.tanh(drive)*activity;
        const pitch=0.042+0.093*activity+0.024*sway+0.009*breath;
        const spine=translate(0,-166,520).multiply(turn(-lean*0.00184+0.009*Math.sin(beat*0.73)))
            .multiply(tilt(-pitch)).multiply(swivel(-lean*0.00075));
        for(let i=0;i<2;i++){
            const side=2*i-1, pose=i?player.right:player.left;
            const shoulder=V(side*157,406+breath*2+3.6*sway,-5).applyMatrix4(spine);
            // The two reach spheres intersect in a circle. Choose a low,
            // outward pole point, retaining the original forearm length.
            const wrist=pose.origin.clone(); wrist.x*=side;
            const axis=shoulder.clone().sub(wrist), dist=axis.length();
            axis.normalize();
            const forearm=this.profile.arm || 266, upper=308;
            const along=limit((forearm*forearm-upper*upper+dist*dist)/(2*dist),0,forearm);
            const pole=V(0.45*side,-1,0.43);
            pole.addScaledVector(axis,-pole.dot(axis)).normalize();
            pose.elbow.copy(wrist).addScaledVector(axis,along).addScaledVector(pole,Math.sqrt(Math.max(0,forearm*forearm-along*along)));
            pose.elbow.x*=side;
            pose.armRotation.setFromUnitVectors(V(0,0,1),pose.elbow.clone().sub(pose.origin).normalize());
            pose.bones[16].makeRotationFromQuaternion(pose.armRotation).setPosition(pose.origin);
            const a=this.arms[i];
            a.mesh.bones=a.update(pose,shoulder);
            wrist.toArray(this.wrists,i*3);
            for(let k=0;k<5;k++){
                const offset=(i*5+k)*3;
                for(const [p,buf] of [[pose.pads[k],this.pads],[pose.handJoints[k][1],this.knuckles]]){
                    p.toArray(buf,offset);
                    buf[offset]*=side;
                }
            }
        }
    }
}


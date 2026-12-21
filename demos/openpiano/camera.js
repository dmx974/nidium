import {Matrix4} from "./vendor/geometry.js";
import {V} from "./model.js";
import {after, ease, limit, mix} from "./motion/action.js";

// yaw, elevation, distance, target X Y Z, vertical field of view
export const shots = [
    ["Keyboard", 1.19,.78,746, 0,16,-48,35],
    ["Pianist", 1.80,.34,1770, 38,160,150,38],
    ["Concert", 1.14,.38,4110, 0,-40,-467,37],
    ["Overhead", 0,1.558,945,0,16,-12,30],
    ["Key level",-1.08,.245,679, -42,24,-38,31],
    ["Action",.82,.16,624,0,64,-338,30],
    ["Director",.76,.66,735,0,27,-46,34],
    ["Left hand",-.77,.57,344,0,23,-34,35],
    ["Right hand",.79,.55,344,0,23,-34,35],
    ["Portrait",2.84,-.115,683,0,437,208,35],
];
export const view = (eye,target) => new Matrix4().lookAt(eye,target,V(0,1,0)).setPosition(eye).invert();

// World-space displacement of a screen point from the optical axis at
// unit depth. x and y are in fractions of the view height, y points down.
function offset(yaw,pitch,x,y,fov){
    const s=Math.sin(yaw),c=Math.cos(yaw),p=Math.sin(pitch);
    return V(c*x+s*p*y,-Math.cos(pitch)*y,-s*x+c*p*y).multiplyScalar(2*Math.tan(fov*Math.PI/360));
}
const back=(yaw,pitch)=>V(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
const handShot=i=>i===7||i===8;
const defaultAperture=1.65;

// Frame the phrase instead of chasing every finger. A leap opens the
// shot in advance. Keep the keys level while the hands exchange registers.
function overhead(player,aspect,a){
    const t=player.time||0;
    let sum=0,total=0;
    for(const part of player.parts){
        const cs=part.clusters;
        for(let i=after(cs,t-.85);i<cs.length&&cs[i].time<t+1.22;i++){
            const c=cs[i],w=ease(1-Math.abs(c.time-t-.18)/1.03);
            sum+=part.side*c.x*w;total+=w;
        }
    }
    const middle=limit(sum/(total+.01),-295,295);
    let lo=middle-265,hi=middle+265;
    for(const part of player.parts){
        const cs=part.clusters;
        for(let i=after(cs,t-.74);i<cs.length&&cs[i].time<t+1.06;i++){
            const c=cs[i],w=ease((.9-Math.abs(c.time-t-.16))/.54);
            for(const n of c.notes){
                const x=mix(middle,n.x,w);
                lo=Math.min(lo,x);hi=Math.max(hi,x);
            }
        }
    }
    for(const h of [player.left,player.right])for(const p of h.pads){
        const x=h===player.left?-p.x:p.x;
        lo=Math.min(lo,x+38);hi=Math.max(hi,x-38);
    }
    const width=Math.max(775,hi-lo+232);
    a[3]=limit((lo+hi)/2,-311,311);
    a[2]=Math.max(790,width/(2*Math.tan(a[6]*Math.PI/360)*aspect));
}

export class Camera {
    index=0;
    aperture=defaultAperture;
    aspect=1.6;
    exposure=-0.44;
    focusOffset=0;
    serial=0;
    input=0;
    age=0;
    constructor() {
        this.choose(0);
        this.current=this.goal.slice();
    }
    choose(index) {
        this.from=this.current?.slice();
        this.index=index;
        this.age=0;
        this.manual=false;
        this.pan=false;
        this.anchor=this.probe=null;
        this.follow=null;
        this.followOffset=V();
        this.lastZoom=-Infinity;
        this.goal=shots[index].slice(1);
        this.focusOffset=0;
        this.pick=null;
    }
    toggleDepth(){
        if(this.aperture){
            this.previousAperture=this.aperture;
            this.aperture=0;
        }else this.aperture=this.previousAperture||defaultAperture;
    }
    focusAt(u,v,probeId){
        this.pick=[++this.serial,limit(u),limit(v)];
        this.focusProbe=probeId;
        if(!this.aperture)this.toggleDepth();
        this.input=performance.now();
    }
    // Probe on press, before the drag threshold. A click can reuse this ray
    // for focus without interrupting the director or detaching a tracked hand.
    press(u,v,visible){
        const from=(this.manual&&this.pan?this.goal:visible||this.current).slice();
        const g=this.anchor=this.probe={id:++this.serial,u:limit(u),v:limit(v),from,
            aspect:this.aspect,depth:from[2],turn:0,tilt:0,panX:0,panY:0,zoom:0,toZoom:0};
        if(this.follow)g.follow=this.follow.clone();
        return g.id;
    }
    beginDrag(u=.5,v=.5){
        this.press(u,v);
        this.manual=this.pan=this.anchor.active=true;
        this.lastZoom=-Infinity;
    }
    setDepth(id,depth){
        const g=this.probe;
        if(!g||g.id!==id)return;
        this.probe=null;
        if(!Number.isFinite(depth)||depth<12)return;
        g.depth=depth;
        if(g.active)this.solve();
    }
    solve(){
        const g=this.anchor;
        const [yaw,pitch,d,x,y,z,fov]=g.from;
        const sx=(g.u-.5)*g.aspect,sy=g.v-.5;
        // Reconstruct the surface point on the original ray. Re-solving
        // from the press also accounts for motion before a late depth reply.
        const point=V(x,y,z).addScaledVector(back(yaw,pitch),d-g.depth)
            .addScaledVector(offset(yaw,pitch,sx,sy,fov),g.depth);
        const gain=limit(1.35+2.6*Math.sqrt(g.depth/1100),1.8,4.6);
        const a=yaw-g.turn*gain,b=limit(pitch+g.tilt*gain,-1.56,1.56);
        g.tilt=(b-pitch)/gain;
        const distance=g.depth*Math.exp(g.zoom);
        // Subtract the rotated screen offset, keeping the grabbed point
        // under the initial pixel for orbit and under the moving one for pan.
        const target=point.addScaledVector(offset(a,b,sx+g.panX,sy+g.panY,fov),-distance);
        this.goal=[a,b,distance,target.x,target.y,target.z,fov];
        if(!this.pan&&g.follow)this.followOffset.copy(target).sub(g.follow);
    }
    drag(dx,dy,pan,height=900) {
        if(!this.anchor)this.beginDrag();
        const g=this.anchor;
        this.manual=this.pan=g.active=true;
        this.input=performance.now();
        const scale=1/Math.max(1,height);
        if(pan){
            g.panX+=dx*scale;
            g.panY+=dy*scale;
        }else{
            g.turn+=dx*scale;
            g.tilt+=dy*scale;
        }
        this.solve();
    }
    zoom(amount,u=.5,v=.5,dragging=false,visible) {
        const now=performance.now();
        if(!this.anchor||(!dragging&&(!this.anchor.wheel||now-this.lastZoom>200||
            Math.hypot((this.anchor.u-u)*this.aspect,this.anchor.v-v)>.012))){
            this.press(u,v,visible);
            this.anchor.wheel=true;
        }
        const g=this.anchor;
        this.lastZoom=this.input=now;
        this.manual=g.active=true;
        if(!handShot(this.index))this.pan=true;
        g.toZoom+=limit(amount,-256,256)*.0027;
    }
    update(dt,aspect,player) {
        this.aspect=aspect;
        const g=this.anchor;
        if(g&&g.zoom!==g.toZoom){
            g.toZoom=limit(g.toZoom,Math.log(Math.min(1,45/g.depth)),Math.log(Math.max(1,8000/g.depth)));
            g.zoom=mix(g.zoom,g.toZoom,1-Math.exp(-dt*38));
            if(Math.abs(g.zoom-g.toZoom)<.0001)g.zoom=g.toZoom;
            this.solve();
        }
        const [l,r]=[player.left.origin,player.right.origin];
        const center=(r.x-l.x)*.5, span=Math.abs(r.x+l.x);
        this.age+=dt;
        const auto=this.index===6&&!this.manual;
        const i=auto?[0,4,1,2,3][Math.floor(this.age/11)%5]:this.index;
        if(auto) this.goal=shots[i].slice(1);
        const a=this.goal.slice(), cur=this.current;
        if(i===1&&!this.manual)a[2]*=Math.max(1,.96/aspect);
        if(i===2&&!this.manual)a[2]*=Math.max(1,1.47/aspect);
        if(handShot(i)&&!this.pan){
            const h=i===7?player.left:player.right;
            const m=h.handJoints[2];
            const anchor=V();
            let count=0;
            for(let f=0;f<5;f++){
                const weight=.18+h.tips[f].pin**2;
                anchor.addScaledVector(h.pads[f],weight);
                count+=weight;
            }
            anchor.multiplyScalar(1/count).lerp(m[0],.3);
            if(i===7)anchor.x*=-1;
            if(!this.follow)this.follow=anchor;
            else this.follow.lerp(anchor,1-Math.exp(-dt*10));
            a[3]=this.follow.x+this.followOffset.x;
            a[4]=this.follow.y+this.followOffset.y;
            a[5]=this.follow.z+this.followOffset.z;
        }
        if(i===3&&!this.manual)overhead(player,aspect,a);
        const keyShot=i===0||i===4;
        if(!this.manual && (keyShot||i===5)) {
            a[3]+=limit(center,-428,428);
            if(keyShot) a[2]=Math.max(a[2],(span+268)/Math.min(1.12,aspect*.59));
        }
        if(auto) {
            a[0]+=.145*Math.sin(this.age*.194);
            a[2]*=.968+.053*Math.cos(this.age*.3);
        }
        const smooth=this.manual?1:1-Math.exp(-dt*(auto?1.76:5.3));
        const glide=this.from&&this.age<.45&&!this.manual&&!auto;
        const u=this.age/.45, blend=u*u*(3-2*u);
        const src=glide?this.from:cur;
        const delta=Math.atan2(Math.sin(a[0]-src[0]),Math.cos(a[0]-src[0]));
        cur[0]=src[0]+delta*(glide?blend:smooth);
        for(let j=1;j<7;j++) cur[j]=mix(src[j],a[j],glide?blend:
            !this.manual&&keyShot&&j===3?1-Math.exp(-dt*2.4):j>=3&&j<=5&&!this.pan&&handShot(i)?1:smooth);
        const [yaw,pitch,d,x,y,z,fov]=cur;
        const distance=d;
        this.target=V(x,y,z);
        this.eye=back(yaw,pitch).multiplyScalar(distance).add(this.target);
        this.focus=distance+this.focusOffset;
        const h=12*Math.tan(fov*Math.PI/360), w=h*aspect;
        this.vp=new Matrix4().makePerspective(-w,w,h,-h,12,12000).multiply(view(this.eye,this.target));
        this.cutaway=this.index===5;
    }
}

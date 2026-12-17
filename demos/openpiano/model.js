// Concert grand in millimetres. Y is up. The front lip of middle C is at Z=0.
import { Vector3, Matrix4, Quaternion, BoxGeometry, RoundedBoxGeometry, CylinderGeometry,
    TorusGeometry, Shape, ExtrudeGeometry, LatheGeometry, Vector2 } from "./vendor/geometry.js";
import { keys } from "./motion/action.js";

export const V = (...p) => new Vector3(...p);
export const colors = ["lacquer", "ivory", "ebony", "brass", "felt", "walnut", "maple", "steel",
    "copper", "leather", "velvet", "linen", "skin", "face", "hair", "floor", "wall", "lamp",
    "cast", "damper", "hammer", "logo", "iris", "silk"];
const up = V(0,1,0);
const circle = 2*Math.PI;
export const translate = (...p) => new Matrix4().makeTranslation(...p);
export const turn = a => new Matrix4().makeRotationZ(a);
export const tilt = a => new Matrix4().makeRotationX(a);
export const swivel = a => new Matrix4().makeRotationY(a);

// Static assemblies share a draw. The last component of "info" encodes the
// moving member, leaving the individual action to the vertex shader.
export class Builder {
    xyz = [];
    normals = [];
    info = [];
    indices = [];
    add(geo, material, matrix = null, member = 0, u = 0, v = 0) {
        if (matrix) geo.applyMatrix4(matrix);
        const p = geo.attributes.position.array, n = geo.attributes.normal.array;
        const offset = this.xyz.length/3, id = colors.indexOf(material);
        if (id < 0) throw Error(material);
        for (let i=0; i<p.length; i+=3) {
            this.xyz.push(p[i],p[i+1],p[i+2]);
            this.normals.push(n[i],n[i+1],n[i+2]);
            this.info.push(u,v,id,member);
        }
        const index = geo.index?.array;
        for (let j=0; j<(index ? index.length : p.length/3); j++) this.indices.push(offset + (index ? index[j] : j));
    }
    box(m, x,y,z, w,h,d, radius=0, member=0, pose=null) {
        const geo = radius ? new RoundedBoxGeometry(w,h,d,1,radius) : new BoxGeometry(w,h,d);
        this.add(geo,m,pose ? pose.clone().multiply(translate(x,y,z)) : translate(x,y,z),member);
    }
    rod(m,a,b,r,sides=12,r2=r,member=0) {
        const axis = V(...b).sub(V(...a));
        const g = new CylinderGeometry(r2,r,axis.length(),sides);
        g.applyQuaternion(new Quaternion().setFromUnitVectors(up,axis.normalize()));
        this.add(g,m,translate(...V(...a).lerp(V(...b),0.5).toArray()),member);
    }
    ring(m,x,y,z,r,t) {
        this.add(new TorusGeometry(r,t,7,24).rotateX(Math.PI/2),m,translate(x,y,z));
    }
    lathe(m,profile,x,y,z,sx=1,sz=1) {
        const g = new LatheGeometry(profile.map(p=>new Vector2(...p)),36);
        this.add(g.scale(sx,1,sz),m,translate(x,y,z));
    }
    finish() {
        return {p:new Float32Array(this.xyz),n:new Float32Array(this.normals),
            info:new Float32Array(this.info),indices:new Uint32Array(this.indices)};
    }
}

// A solid extruded in the vertical direction, with a round-over on both faces.
function slab(shape,bottom,height,bevel=0.8) {
    return new ExtrudeGeometry(shape, {depth:height-2*bevel,bevelSize:bevel,bevelThickness:bevel,
        bevelEnabled:!!bevel,bevelSegments:3,curveSegments:26,steps:1}).rotateX(-Math.PI/2).translate(0,bottom+bevel,0);
}

function keyboard(g) {
    g.box("velvet",0,-34,-118,1240,15,240);
    g.box("felt",0,1,-154,1230,11,8,2);
    g.box("felt",0,0,-158,1230,2,18);
    for (let i=0; i<88; i++) {
        const {x,limits:[l,r],stem:[a,b],black} = keys[i];
        const key=i+1;
        if (black) {
            // The top is narrower and set back from the finger-facing nose.
            const cap=new RoundedBoxGeometry(12.25,21,111,3,1.12);
            const pos=cap.attributes.position;
            for(let j=0;j<pos.count;j++){
                const t=pos.getY(j)/21+0.5;
                pos.setX(j,pos.getX(j)*(1-0.132*t));
                pos.setZ(j,pos.getZ(j)-4.1*t*Math.max(0,pos.getZ(j)/55.5));
            }
            g.add(cap,"ebony",translate(x,2,-113.4),key);
            g.box("walnut",x,-17.5,-125,12,18,131,0,key);
        } else {
            const face = new Shape();
            const k=0.49;
            face.moveTo(l+k,k);
            face.lineTo(r-k,k); face.lineTo(r-k,55.3);
            if (b<r-0.05) face.lineTo(b-k,55.3);
            face.lineTo(b-k,167); face.lineTo(a+k,167);
            if (a>l+0.05) face.lineTo(a+k,55.3);
            face.lineTo(l+k,55.3);
            face.closePath();
            g.add(slab(face,-5.6,5.6,k),"ivory",null,key);
            g.box("ivory",x,-14,-3.6,22.3,19.5,3.7,0.45,key);
            g.box("maple",x,-16,-29.2,22,21,48.7,0,key);
            g.box("maple",(a+b)/2,-16,-140,b-a-0.15,21,175,0,key);
        }
    }
}

// The long straight bass side, curved tail and treble waist share the
// same outline for the bent rim, inset soundboard, and hinged lid.
function outline(inset,front) {
    const w=725-inset, end=1840-inset;
    const shape=new Shape();
    shape.moveTo(-w,front); shape.lineTo(-w,1440);
    shape.bezierCurveTo(-w,end-60,-568,end,-337,end);
    shape.bezierCurveTo(217,end,114,1350-inset,433-inset,1120-inset);
    shape.bezierCurveTo(641-inset,980-inset,w,904,w,612);
    shape.lineTo(w,front);
    shape.closePath();
    return shape;
}

function shell(g) {
    g.add(slab(outline(0,205),-117,196,4),"lacquer");
    g.add(slab(outline(43,225),79,12,2),"maple");
    const outer=outline(0,230),inner=outline(46,251);
    outer.holes.push(inner);
    g.add(slab(outer,65,132,3.5),"lacquer");
    const line=outline(36,241);
    line.holes.push(outline(40,246));
    g.add(slab(line,196,1.5,0.3),"brass");
    // The underside of the lid and its folded front section.
    const hinge=translate(-727,207,0).multiply(turn(0.535)).multiply(translate(727,0,0));
    g.add(slab(outline(-7,428),0,23,3),"lacquer",hinge);
    g.box("lacquer",0,36,-523,1465,21,188,4,0,hinge);
    for(let i=0;i<3;i++) {
        const z=-556-382*i;
        g.rod("brass",[-725,200,z],[-725,200,z-87],6);
        g.box("brass",-721,190,z-44,11,28,58,2);
    }
    g.rod("lacquer",[656,166,-651],[355,847,-810],13,18,10);
    g.rod("brass",[656,166,-651],[643,197,-658],15,16,14);
    g.box("lacquer",0,-82,-94,1445,77,276,5);
    g.box("lacquer",0,-43,-6,1448,27,92,5);
    g.box("brass",0,-53,40.1,1435,1.5,1,0.42);
    for(const side of [-1,1]){
        g.box("lacquer",666*side,-8,-91,107,84,250,9);
        g.box("lacquer",701*side,50,-208,49,183,305,15);
        g.box("lacquer",667*side,94,-265,101,194,181,10);
        g.rod("brass",[side*615,36,-152],[side*638,36,-152],11);
        g.box("brass",side*614,0,-80,1,60,133);
    }
    // Three fluted feet, ferrules and twin castors.
    for (const [x,z] of [[-652,-105],[652,-105],[-255,-1690]]) {
        g.box("lacquer",x,-128,z,136,43,160,8);
        g.box("lacquer",x,-158,z,119,32,124,4);
        g.box("brass",x,-173,z,110,4,111,1);
        g.lathe("lacquer",[[46,-642],[47,-612],[40,-587],[33,-540],[44,-247],[58,-213],[60,-189],[52,-170]],x,0,z);
        g.rod("brass",[x,-665,z],[x,-615,z],43,32,47);
        g.ring("brass",x,-618,z,47,2.8);
        g.rod("brass",[x,-697,z],[x,-663,z],12,16);
        for(const side of [-1,1]){
            g.rod("brass",[x+9*side,-698,z],[x+32*side,-698,z],33,24);
            g.rod("leather",[x+13*side,-698,z],[x+28*side,-698,z],35,28);
        }
    }
    for(const s of [-1,1]){
        g.rod("lacquer",[102*s,-110,-274],[79*s,-605,-258],23,16,19);
        g.rod("brass",[72*s,-596,-278],[156*s,-108,-641],8);
    }
    g.box("lacquer",0,-617,-246,225,95,136,9);
    g.box("brass",0,-632,-176,204,42,5,3);
    for(let i=-1;i<=1;i++) {
        const x=i*61;
        g.rod("brass",[x,-596,-240],[x,-109,-240],5);
        g.box("ebony",x,-635,-172,36,27,5,2);
        g.box("brass",x,-637,-106,23,12,150,5,i===1?201:0);
        g.box("brass",x,-633,-40,36,17,60,8,i===1?201:0);
    }
}

function action(g) {
    // Iron frame with the long diagonal belly bars. Pins and strings follow
    // two different fans so the wound bass strings cross above the treble.
    g.box("cast",0,107,-360,1339,28,132,8);
    g.box("felt",0,122,-452,1312,3.2,28);
    g.box("brass",0,121,-471,1316,12,7,2);
    g.box("walnut",0,89,-555,1315,13,95);
    g.box("walnut",0,33,-287,1314,18,24,2);
    g.box("felt",0,42,-286,1303,5,17);
    g.box("walnut",0,7,-354,1318,18,15,2);
    g.box("lacquer",0,-29,-354,1318,9,301);
    for(let i=0; i<88; i++){
        const x=keys[i].action, bass=i<24, count=i<9?1:bass?2:3;
        const y=bass?150:128;
        const endX=bass? x+245+(i/24)*88 : x-104+(i/64)*44;
        const endZ=bass? -1683+i*6 : -1515+(i-24)*13.8;
        for(let j=0;j<count;j++){
            const dx=(j-0.5*(count-1))*3.65, z=-358-j*22-((i%2)*9);
            g.rod("steel",[x+dx,116,z],[x+dx+1,y+6,z],3.4,8);
            g.rod(bass?"copper":"steel",[x+dx,y,z],[endX+dx,y,endZ],bass?1.36:0.54,5);
            g.rod("brass",[endX+dx,93,endZ],[endX+dx,y+1,endZ],2,6);
        }
        g.box("walnut",endX,103,endZ,19,21,31);
        if(i<68){
            const k=x+(endX-x)*0.143;
            g.box("felt",k,y+4,-537,11,7,51,0,101+i);
            g.box("damper",k,y+11,-537,12.4,14,56,2,101+i);
        }
        const j=-i-1;
        const start=keys[i].stem;
        const handle=(start[0]+start[1])*.5;
        g.rod("maple",[handle,-13,-166],[x,-13,-329],5.6,6,5.6,i+1);
        g.box("maple",x,24,-305,8,37,12,0,j);
        g.box("felt",x,41,-305,9,7,12,0,j);
        g.rod("brass",[x,-8,-325],[x,17,-315],1.6,6,1.6,i+1);
        g.rod("maple",[x,16,-315],[x,44,-405],3.1,6,3.1,j);
        g.rod("maple",[x,47,-286],[x,58,-491],3,7,3,j);
        g.box("maple",x,73,-490,9,31,18,0,j);
        g.box("hammer",x,85,-490,10,22,22,4,j);
    }
    for (const [x,z,dx] of [[-643,-1490,26],[-284,-1597,14],[44,-1260,-63],[395,-961,-66],[646,-670,-68]]){
        g.rod("cast",[x,159,-401],[x+dx,144,z],22,14,16);
        g.box("cast",x,143,-387,69,51,119,12);
        g.rod("steel",[x,167,-384],[x,177,-384],11,8);
        g.ring("brass",x,169,-384,15,3);
    }
    for(let i=0;i<9;i++){
        const x=-579+143*i;
        g.ring("brass",x,122,-316,23,3);
        g.rod("velvet",[x,120,-316],[x,122,-316],20,24);
    }
}

function fallboard(g) {
    g.box("lacquer",0,92,-189,1300,166,54,7);
    g.box("lacquer",0,182,-223,1372,21,150,5);
    g.box("brass",0,20,-161,1247,2.4,2.1,0.8);
    g.box("brass",0,166,-161,1280,1.8,2,0.6);
    for(const x of [-512,-240,240,512]){
        g.rod("brass",[x-40,176,-150],[x+40,176,-150],2.8);
        for(const dx of [-28,28]) g.rod("steel",[x+dx,176,-147],[x+dx,176,-146],1.4);
    }
    g.box("lacquer",0,163,-310,1347,53,53,5);
    // Gold inlay built from strokes. It stays sharp at macro distances.
    const glyphs = [
        [[0,0,0,1],[0,1,0.75,0],[0.75,0,0.75,1]], [[0.35,0,0.35,1]],
        [[0,0,0,1],[0,1,0.45,1],[0.45,1,0.76,0.77],[0.76,0.77,0.76,0.23],[0.76,0.23,0.45,0],[0.45,0,0,0]],
        [[0.35,0,0.35,1]], [[0,1,0,0.2],[0,0.2,0.21,0],[0.21,0,0.53,0],[0.53,0,0.75,0.2],[0.75,0.2,0.75,1]],
        [[0,0,0,1],[0,1,0.4,0.32],[0.4,0.32,0.8,1],[0.8,1,0.8,0]]
    ];
    glyphs.forEach((segments,i)=> {
        const x=(i-2.5)*23-5.6;
        for(const [a,b,c,d] of segments) g.rod("logo",[x+14*a,67+14*b,-161.48],[x+14*c,67+14*d,-161.48],0.67,8);
    });
    for(const s of [-1,1]) {
        g.rod("logo",[s*2,94,-161.5],[s*11,111,-161.5],0.86);
        g.rod("logo",[s*11,111,-161.5],[s*4,107,-161.5],0.86);
        g.rod("logo",[s*4,107,-161.5],[s*2,94,-161.5],0.6);
    }
    g.rod("logo",[0,96,-161.5],[0,116,-161.5],0.82);
}

function studio(g){
    g.box("floor",0,-746,0,16000,26,16000);
    for(let i=0;i<4;i++){
        const pose=swivel(Math.PI*0.5*i);
        g.box("wall",0,1100,-3730,7520,3800,60,0,0,pose);
        for(let j=-9;j<=9;j++){
            g.box("walnut",j*400,1100,-3670,37,3750,91,3,0,pose);
            if(j%3===1 || j%3===-2){
                g.box("brass",j*400,478,-3600,72,588,47,3,0,pose);
                g.box("lamp",j*400,500,-3568,33,508,40,12,0,pose);
            }
        }
        g.box("walnut",0,-604,-3650,7500,260,46,4,0,pose);
    }
    // Tufted leather duet bench and height adjusters.
    g.box("lacquer",0,-371,516,687,96,383,12);
    g.box("leather",0,-298,516,702,92,389,39);
    for(let i=-2;i<=2;i++) for(let j=-1;j<=1;j++)
        g.rod("ebony",[i*126,-259,516+j*110],[i*126,-250,516+j*110],8);
    for(const side of [-1,1]){
        g.rod("ebony",[335*side,-376,516],[390*side,-376,516],37,24);
        g.rod("brass",[368*side,-376,516],[375*side,-376,516],39,24);
        for(const z of [366,664]){
            g.rod("lacquer",[292*side,-417,z],[292*side,-725,z],39,8,22);
            g.rod("brass",[292*side,-705,z],[292*side,-732,z],24);
        }
    }
}

export function instrument(add) {
    for(const [name, make] of Object.entries({studio, shell, keyboard, action, fallboard})){
        const g=new Builder();
        make(g);
        add(g.finish(),name);
    }
}

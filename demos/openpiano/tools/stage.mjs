// Turn the very same instrument rendered by the portable view into native
// articulated Kaldron props. No tessellation, rigging or asset tool is needed.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";

const home=path.resolve(import.meta.dirname,"..");
globalThis.File={readSync:(name,options)=>fs.readFileSync(path.join(home,name),options)};
const {instrument,colors}=await import("../model.js");
const palette={
    lacquer:[0x121116,.125,0,.93],ivory:[0xfaf4de,.23,0,.42],ebony:[0x19171b,.21,0,.68],
    brass:[0xeac279,.21,.96],felt:[0x910522,.91],walnut:[0x42231a,.32],maple:[0xd49a56,.4],
    steel:[0xc7cfda,.24,.92],copper:[0xb97349,.26,.92],leather:[0x201923,.43],velvet:[0x290c11,.95],
    floor:[0x251b1a,.32],wall:[0x281d1c,.96],lamp:[0xffcc8c,.3],cast:[0xc08942,.33,.78],
    damper:[0x170f0f,.78],hammer:[0xfff4d7,.65],logo:[0xffcc7d,.16,.87]
};
const metaBase=(name)=>({name,label:name,bones:[],parts:[],materials:[],textures:[],channels:[],
    morphs:[],formulas:[],submeshes:[],channel_presets:[],bone_presets:[],twist_links:[],kind:"Prop",item:"Prop"});
function material(name) {
    const [rgb,roughness,metallic=0,clearcoat=0]=palette[name];
    const color=[16,8,0].map(n=>((rgb>>n)&255)/255);
    return {name,part:0,base_color:color,base_color_texture:-1,opacity:1,opacity_texture:-1,alpha_mode:"Opaque",
        metallic,metallic_texture:-1,roughness,roughness_texture:-1,roughness_from_glossiness:false,
        specular:.05,normal_texture:-1,normal_strength:1,translucency:0,translucency_color:[1,1,1],
        emissive:name==="lamp"?[3,1.41,.51]:[0,0,0],uv_scale:[1,1],uv_offset:[0,0],two_sided:false,
        hair:false,strand_cards:false,clearcoat,clearcoat_roughness:.09,sheen:0,sheen_color:[1,1,1],
        emission_strength:1,hue_shift:0,saturation:1,brightness:1,detail_normal_texture:-1,detail_normal_strength:1};
}
function bone(k) {
    const id=k?"part"+k:"root";
    const center=k<0?[0,.78,-.286]:k===201?[0,.069,-.162]:k>100?[0,.89,-.68]:k?[0,.718,-.222]:[0,0,0];
    const def=(label,value=0)=>({label,min:-360,max:360,default:value,clamped:false});
    const xyz=value=>["X","Y","Z"].map(l=>def(l,value));
    return {id,label:id,parent:k?0:-1,center,end:[center[0],center[1]+.01,center[2]],orientation:[0,0,0,1],
        rotation_order:"XYZ",inherits_scale:true,rotation:xyz(0),translation:xyz(0),scale:xyz(1),general_scale:def("Scale",1)};
}
function encode({p,n,info,indices},name) {
    const meta=metaBase(name), byMember=new Map([[0,0]]);
    const vertex=new Map(), groups=new Map();
    const min=[Infinity,Infinity,Infinity],max=min.map(x=>-x);
    const cage=Buffer.alloc(p.length*4),skin=Buffer.alloc(p.length/3*68),vert=Buffer.alloc(p.length/3*16);
    const remap=new Uint32Array(p.length/3);
    for(let i=0;i<p.length/3;i++) {
        const k=info[4*i+3];
        if(!byMember.has(k))byMember.set(k,byMember.size);
        const j=byMember.get(k), a=3*i;
        // Weld position and normal pairs, preserving bevels and hard edges.
        const key=[k,p[a],p[a+1],p[a+2],n[a],n[a+1],n[a+2]].map((x,i)=>Math.round(x*(i>3?512:100))).join(",");
        if(vertex.has(key)){remap[i]=vertex.get(key);continue;}
        const v=vertex.size;
        remap[i]=v;
        vertex.set(key,v);
        // Left-handed metres, floor at zero. The player's left is +X.
        const vec=[-p[a]*.001,.733+p[a+1]*.001,p[a+2]*.001];
        for(let axis=0;axis<3;axis++){
            const x=vec[axis];
            min[axis]=Math.min(min[axis],x);
            max[axis]=Math.max(max[axis],x);
            cage.writeFloatLE(x,12*v+4*axis);
        }
        skin.writeUInt32LE(j,68*v);
        skin.writeFloatLE(1,68*v+32);
        vert.writeUInt32LE(v,16*v);
        vert.writeUInt32LE(j,16*v+4);
        vert.writeFloatLE(vec[0],16*v+8);
        vert.writeFloatLE(vec[1]+vec[2],16*v+12);
    }
    const count=vertex.size;
    for(let i=0;i<indices.length;i+=3){
        const id=colors[info[4*indices[i]+2]];
        if(!groups.has(id))groups.set(id,[]);
        groups.get(id).push(remap[indices[i]],remap[indices[i+2]],remap[indices[i+1]]);
    }
    const triangles=new Uint32Array(indices.length);
    let start=0;
    for(const [key,faces] of groups){
        meta.submeshes.push({material:meta.materials.length,start,count:faces.length});
        meta.materials.push(material(key));
        triangles.set(faces,start);start+=faces.length;
    }
    meta.parts.push({name,label:name,cage_start:0,cage_count:count,material_start:0,material_count:groups.size});
    meta.bones=[...byMember.keys()].map(bone);
    const chunks={META:Buffer.from(JSON.stringify(meta)),CAGE:cage.subarray(0,count*12),
        SKIN:skin.subarray(0,count*68),VERT:vert.subarray(0,count*16),INDX:Buffer.from(triangles.buffer),MRPH:Buffer.alloc(0)};
    const header=Buffer.alloc(72+24*6);
    header.write("NXI1");
    [4,6,0,count,triangles.length,byMember.size].forEach((v,i)=>header.writeUInt32LE(v,i*4+4));
    [...min,...max].forEach((v,i)=>header.writeFloatLE(v,32+i*4));
    let offset=header.length;
    const parts=[header];
    Object.entries(chunks).forEach(([key,buf],i)=>{
        const at=72+24*i;
        header.write(key,at);
        header.writeBigUInt64LE(BigInt(offset),at+8);
        header.writeBigUInt64LE(BigInt(buf.length),at+16);
        parts.push(buf);
        offset+=buf.length;
    });
    return {file:Buffer.concat(parts),members:[...byMember.keys()].slice(1)};
}
export function makeStage(){
    const stage=path.join(home,"build/stage");
    fs.mkdirSync(stage,{recursive:true});
    // A new model, key layout or exporter invalidates all articulated parts.
    const hash=createHash("sha256");
    for(const file of ["tools/stage.mjs","model.js","motion/action.js","motion/keys.json","vendor/geometry.js"]){
        hash.update(fs.readFileSync(path.join(home,file)));
    }
    const version=hash.digest("hex");
    const manifest=path.join(stage,"index.json");
    try{
        const cached=JSON.parse(fs.readFileSync(manifest,"utf8"));
        if(cached.version===version&&Object.values(cached.out).every(g=>
            path.dirname(g.target)===stage&&fs.statSync(g.target).size===g.size))return cached.out;
    }catch(e){if(e.code!=="ENOENT"&&!(e instanceof SyntaxError))throw e;}
    const out={};
    instrument((g,name)=>{
        const {file,members}=encode(g,name);
        const target=path.join(stage,name+".nxi");
        fs.writeFileSync(target,file);
        out[name]={target,members,size:file.length};
    });
    fs.writeFileSync(manifest,JSON.stringify({version,out}));
    return out;
}

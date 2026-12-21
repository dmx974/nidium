// Private local export. Keep the NXN/NXI files byte-identical. Kaldron's
// data-relative textures and hair maps retain their paths beside the NXN.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

export const home=path.resolve(import.meta.dirname,"..");
export const data=path.join(home,"assets/kaldron");
export function metadata(file){
    const fd=fs.openSync(file,"r"),embedded=new Set();
    try{
        const length=fs.fstatSync(fd).size;
        function read(offset,size){
            if(offset+size>length)throw Error("Invalid figure chunk");
            const buf=Buffer.allocUnsafe(size);
            if(fs.readSync(fd,buf,0,size,offset)!==size)throw Error("Incomplete figure chunk");
            return buf;
        }
        const header=read(0,72);
        if(!/^NX[NFI]1$/.test(header.toString("ascii",0,4))||header.readUInt32LE(4)!==4)throw Error("Expected NXN/NXI v4");
        const b=read(72,24*header.readUInt32LE(8));
        let meta;
        for(let at=0;at<b.length;at+=24){
            const kind=b.toString("ascii",at,at+4);
            if(kind==="TEXT")embedded.add(b.readUInt32LE(at+4));
            if(kind==="META")meta=JSON.parse(read(Number(b.readBigUInt64LE(at+8)),Number(b.readBigUInt64LE(at+16))));
        }
        if(!meta)throw Error("Missing figure metadata");
        return {meta,embedded};
    }finally{fs.closeSync(fd);}
}
const thatGirl="clothes/Imported/That Girl Outfit/Content/People/Genesis 9/Clothing/Belladzines/BD ThatGirl Outfit/BD ThatGirl ";
const sylara="clothes/Imported/Sylara Outfit/Content/People/Genesis 9/Clothing/Arryn_Onnel/Sylara Outfit G9/Sylara ";
const outfit=[
    thatGirl+"Top.nxi",thatGirl+"Skirt.nxi",sylara+"Heels.nxi",sylara+"Necklace.nxi"
];
export function installPlayer(root,file,wear=outfit,portrait=false){
    const copied=new Set();
    function copy(name,target=name){
        if(copied.has(name))return;
        const src=path.resolve(root,name),to=path.resolve(data,target);
        if(!src.startsWith(root+path.sep)||!to.startsWith(data+path.sep))throw Error("Unexpected path in player");
        const stat=fs.statSync(src);
        fs.mkdirSync(path.dirname(to),{recursive:true});
        const old=fs.statSync(to,{throwIfNoEntry:false});
        if(!old||old.size!==stat.size||old.mtimeMs<stat.mtimeMs){
            fs.copyFileSync(src,to);
        }
        copied.add(name);
        if(/\.nxh$/i.test(name)){
            const recipe=JSON.parse(fs.readFileSync(src,"utf8"));
            // Generated presets can use implicit data-root maps even when
            // the recipe contains no explicit texture filename.
            if(recipe.source==="generator"){
                for(const relative of ["reference.skin",recipe.kind+".png",recipe.kind+".scales.png"]){
                    const map="hair/Maps/"+relative;
                    if(fs.existsSync(path.join(root,map)))copy(map);
                }
            }
            JSON.stringify(recipe,(_,value)=>{
                if(typeof value==="string"&&/^(hair|textures)[/\\].+\.(nxg|nxh|png|jpg|exr)$/i.test(value)){
                    // shape_for also tries the same cut on a matching topology.
                    if(value.endsWith(".nxg")&&!fs.existsSync(path.join(root,value))){
                        const dir=path.dirname(value),cut=path.basename(value,".nxg")+" - ";
                        const versions=fs.readdirSync(path.join(root,dir)).filter(n=>n.startsWith(cut)&&n.endsWith(".nxg"));
                        if(!versions.length)throw Error("Missing groom "+value);
                        for(const version of versions)copy(path.join(dir,version));
                    }else copy(value);
                }
                return value;
            });
        }
    }
    const profile={file:path.basename(file),wear:wear.map(f=>path.basename(f))};
    if(wear===outfit)profile.separates=true;
    for(const source of [file,...wear]){
        copy(source,path.basename(source));
        const {meta,embedded}=metadata(path.join(data,path.basename(source)));
        if(source===file){
            if(!meta.bones.some(b=>b.id==="upperarm.l"))throw Error("Select a Nebula rig");
            profile.label=profile.file==="Kren V2.03 manual.nxn"?"Kren Manual":meta.label||meta.name;
            // Older portraits lack these channels. Kaldron appends the
            // compatible local pack at import without changing the NXN.
            const detail="figure-morphs/"+meta.parts[0].cage_count+"/Aging Face Details HD.nxm";
            if(fs.existsSync(path.join(root,detail)))copy(detail);
        }
        meta.textures.forEach((texture,i)=>{
            if(embedded.has(i))return;
            if(!texture.source.Data)throw Error("Missing embedded map "+texture.key);
            copy(texture.source.Data);
        });
        for(const g of meta.grooms||[])copy(g);
    }
    const list=path.join(data,portrait?"portraits.json":"players.json");
    const profiles=fs.existsSync(list)?JSON.parse(fs.readFileSync(list)):[];
    fs.writeFileSync(list,JSON.stringify([profile,...profiles.filter(p=>p.file!==profile.file)],null,2));
    console.log(profile.label+": "+copied.size+" local files incl. "+[...copied].filter(x=>x.startsWith("textures/")).length+" external textures");
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
    const [dir,file,...clothes]=process.argv.slice(2);
    const root=path.resolve(dir||process.env.KALDRON_HOME||path.join(home,"../../../Kaldron"),"data");
    if(file)installPlayer(root,file,clothes.length?clothes:outfit);
    else{
        const other="figures/Nebula/Nebula Black v1.14.nxn";
        if(fs.existsSync(path.join(root,other)))installPlayer(root,other);
        installPlayer(root,"figures/User/Michone Sheet v0.24.nxn");
        installPortraits(root);
    }
}
// The reference heads have their own list. Adding a portrait must not
// change the concert's default musician or use an uncalibrated arm rig.
export function installPortraits(root){
    const second="figures/User/Kren V2.03 manual.nxn";
    if(fs.existsSync(path.join(root,second)))installPlayer(root,second,outfit,true);
    installPlayer(root,"figures/User/Michone Sheet v0.24.nxn",outfit,true);
}

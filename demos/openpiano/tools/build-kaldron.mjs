// Install the same engine as the editor, isolated from its process and clock.
// The native module, shaders, wardrobe and players stay in ignored directories.
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {home} from "./player.mjs";

const root=path.resolve(process.argv[2]||process.env.KALDRON_HOME||path.join(home,"../../../Kaldron"));
const source=path.join(root,"src-rust"), dest=path.join(home,"build/kaldron");
if(process.platform!=="win32"||process.arch!=="x64")throw Error("Kaldron requires Windows x64");
const binary=path.join(source,"crates/nexus-node/nexus-engine.win32-x64-msvc.node");
const k=createRequire(import.meta.url)(binary);
for(const fn of ["performPose","renderPerformance","trackFrameSubject","createFrameTargets","getCompletedFrameFence",
    "pickFramePoint","setPerformanceCloth","armContactSurface","boneContactSurface","poseChannelIndices",
    "setPerformancePortrait","portraitPoints"]){
    if(typeof k[fn]!=="function")throw Error("Rebuild Kaldron's nexus-node module with "+fn+" first");
}
fs.mkdirSync(dest,{recursive:true});
fs.cpSync(path.join(source,"shaders"),path.join(dest,"shaders"),{recursive:true});
const result=spawnSync(process.execPath,[path.join(home,"tools/player.mjs"),root],{cwd:home,stdio:"inherit"});
if(result.status!==0)throw result.error||Error("Cannot install local players");
// Windows keeps the running host's module mapped until its last frame.
// An installation must not overwrite that binary while a concert is open.
const hash=createHash("sha256").update(fs.readFileSync(binary)).digest("hex").slice(0,16);
const moduleName="concert-"+hash+".node";
if(!fs.existsSync(path.join(dest,moduleName)))fs.copyFileSync(binary,path.join(dest,moduleName));
fs.writeFileSync(path.join(dest,"native.json"),JSON.stringify({moduleName}));
const {makeStage}=await import("./stage.mjs");
makeStage();
console.log("Installed Kaldron "+k.getEngineVersion()+" for OpenPiano");

// The portable checks use the same drag callbacks as the Nidium window.
// --native also exercises the live face, including both presentation paths.
import assert from "node:assert/strict";
import fs from "node:fs";
import {randomBytes} from "node:crypto";
import {setImmediate as next} from "node:timers/promises";
import {duration,emphasis,muscles,reach,reference,studies} from "../motion/face.js";
import {expressionDetails,portraitChannels,portraitRotations} from "./face.mjs";
import {response,velocityValue} from "../velocity.js";
import {data,home,metadata} from "./player.mjs";

process.chdir(home);
globalThis.File={statSync:()=>false,readSync:(name,options)=>fs.readFileSync(name,options)};
globalThis.window={addEventListener(){}};
const {Expressions}=await import("../emotion.js");
const editor=Object.assign(Object.create(Expressions.prototype),{
    pose:{},dials:{},ui:{},height:800,zoom:1,elapsed:0,mirror:true
});
const drag=(key,x,y)=>editor.point(key,0,0,false)(x,y);
drag("inner",0,-140);
const raised=muscles(editor.pose);
assert.ok(raised.BrowInnerUpLeft>1&&raised.EyelidOpenUpperRight>0);
assert.ok(expressionDetails(raised)["ADF Forehead 02"]>1.5);
assert.ok(Object.values(expressionDetails({...raised,Wrinkles:0})).every(v=>v===0));
for(const [label,d] of Object.entries(studies)){
    if(label==="Neutral")continue;
    const face=muscles(d);
    for(const region of [/^Brow/,/^Eye/,/^Cheek/,/^Nas|^Nose/,/^Mouth/,/^Jaw/]){
        assert.ok(Object.keys(face).some(key=>region.test(key)&&face[key]>0),
            label+" misses "+region);
    }
    assert.ok(d.gazeX||d.gazeY);
}
drag("smileLeft",120,-120);
assert.equal(editor.pose.smileRight,reach);
assert.ok(muscles(editor.pose).MouthSmileLeft>1);
editor.mirror=false;
drag("smileLeft",0,220);
assert.equal(editor.pose.smileRight,reach);
assert.ok(muscles(editor.pose).MouthFrownLeft>1);
editor.point("smileLeft",0,0,true);
assert.equal(editor.pose.smileLeft,0);
drag("gaze",50,-45);
const {gazeX,gazeY}=editor.pose;
const up=portraitRotations({},gazeX,gazeY),down=portraitRotations({},0,-gazeY);
assert.ok(up[0]>0&&up[3]>0&&down[0]<0&&down[3]<0&&up[1]<0&&up[4]<0);
const channels=new Map([["MouthStickyUpperCenter",42],["facs_ctrl_MouthStickyPower",23]]);
const last={};
assert.deepEqual(portraitChannels({MouthStickyUpperCenter:.8},channels,last),[42,.8,23,1]);
assert.deepEqual(portraitChannels({},channels,last),[42,0,23,0]);
assert.deepEqual(portraitChannels({},channels,last),[]);
assert.deepEqual([0,.49,.5,.51,1].map(velocityValue),[-1,0,0,0,1]);
assert.equal(response(0),1);
editor.seed=42;
editor.scrub(14.7);
editor.setVelocity(-1);
const subtle=editor.pose.smileLeft;
editor.setVelocity(1);
assert.ok(Math.abs(editor.pose.smileLeft)>2*Math.abs(subtle));
assert.equal(editor.time,14.7);
assert.equal(editor.playing,false);
editor.setVelocity(0);
for(let t=.1;t<duration-.1;t+=.11){
    const a=reference(t,7),b=reference(t+1/165,7);
    assert.deepEqual(a,reference(t,7));
    assert.notEqual(a.browLeft,a.browRight);
    assert.notEqual(a.smileLeft,a.smileRight);
    assert.notEqual(a.gazeSkew,reference(t,8).gazeSkew);
    assert.ok(Math.abs(a.gazeSkew)<.11&&Math.abs(a.gazeSkew-b.gazeSkew)<.01);
    assert.ok(Math.abs(a.smileLeft-b.smileLeft)<.09);
}
const lid=reference(7.47,73);
assert.notEqual(lid.blinkLeft,lid.blinkRight);
const eyes=portraitRotations({},0,0,lid.gazeSkew);
assert.notEqual(eyes[0],eyes[3]);
for(const t of [0,.5,1,2,5.55,10]){
    const [hi,lo]=emphasis(t);
    assert.ok(hi>0&&lo>0&&hi+lo===1);
}
for(let i=1;i<duration-1;i++){
    const a=reference(i),b=reference(i+.35);
    for(const key of ["brow","inner","gazeX","gazeY","nose","smile","upper","lower","jaw","squint","blink"]){
        assert.ok(Math.abs(b[key]-a[key])>1e-6,key+" still at "+i);
    }
    assert.ok(Object.values(muscles(a)).every(Number.isFinite));
}
console.log("Drag limits, gaze, mirror, sticky gate and full reference motion OK");

if(process.argv.includes("--native")){
    const {Kaldron}=await import("./kaldron.mjs");
    const scene=new Kaldron(960,720,true,true),k=scene.k;
    try{
        k.createFrameTargets(randomBytes(16).toString("hex"),3);
        for(const [i,profile] of scene.profiles.entries()){
            await scene.load(i);
            const actor=scene.actor;
            const settings=k.getRenderSettings();
            for(const key of ["globalIllumination","rayTracedLighting","rayTracedShadows",
                "rayTracedReflections","tracedOcclusion","motionVectors"]){
                assert.equal(settings[key],true,key);
            }
            assert.equal(settings.motionBlur,0);
            const meta=metadata(data+"/"+profile.file).meta;
            const bones=meta.bones.map(b=>b.id).filter(n=>/^(?:head|jaw|chin|brow|eyelid|lip|cheek|eye)(\.|$)/.test(n));
            const skin=()=>k.boneContactSurface(actor.id,bones);
            const pose=(d={},yaw=0)=>({face:{...muscles({}),...d},ratio:1,gazeX:0,gazeY:0,zoom:1,yaw,pitch:0});
            const neutral=pose();
            for(let j=0;j<6;j++)scene.render(neutral);
            assert.equal(actor.points.length,14);
            const corners=points=>points.filter(([id])=>id.startsWith("smile"));
            const center=corners(actor.points);
            assert.equal(center.length,2);
            scene.render(pose(muscles({smile:1})));
            for(const [key,,y] of center){
                assert.ok(actor.points.find(([id])=>id===key)[2]<y-.005,key+" must follow the lip");
            }
            // Read three different views only after the last submission.
            // At a shallow angle both must move. In profile even the near
            // corner can be covered by a lock of hair on Michone's left.
            const slots=[-.5,-1.14,1.14].map((yaw,slot)=>scene.render(pose({},yaw),slot));
            const start=performance.now();
            while(k.getCompletedFrameFence()<slots.at(-1).fence){
                if(performance.now()-start>5000)throw Error("Portrait frame timeout");
                await next();
            }
            const [angled,left,right]=slots.map((_,slot)=>corners(actor.pointsFor(slot)));
            assert.equal(angled.length,2);
            const width=pair=>Math.abs(pair[0][1]-pair[1][1]);
            assert.ok(Math.abs(width(angled)/width(center)-Math.cos(.5))<.035);
            assert.ok(left.every(([key])=>key==="smileLeft"));
            assert.deepEqual(right.map(([key])=>key),["smileRight"]);
            for(const [key,x] of [...left,...right])assert.ok(Math.abs(center.find(([id])=>id===key)[1]-x)>.03);
            const wrong=[],changes=[];
            for(const [key,,,hi] of actor.dials){
                scene.render(neutral);
                const rest=skin();
                scene.render(pose({[key]:hi}));
                const moved=skin();
                let mm=0;
                for(let j=0;j<moved.length;j++)mm=Math.max(mm,1000*Math.abs(rest[j]-moved[j]));
                changes.push([key,mm]);
                if(!(mm>.1))wrong.push([key,mm]);
            }
            console.log(profile.label,changes.length,"dials, least displacement (mm)",changes.sort((a,b)=>a[1]-b[1]).slice(0,5));
            assert.deepEqual(wrong,[]);
        }
    }finally{scene.close();}
}

import { Matrix4, Quaternion } from "./vendor/geometry.js";
import { instrument, V, translate } from "./model.js";
import { view } from "./camera.js";
import { Pianist } from "./pianist.js";
import * as shader from "./shaders.js";

function program(gl,vs,fs) {
    const p=gl.createProgram();
    for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
        const s=gl.createShader(type);
        gl.shaderSource(s,src);
        gl.compileShader(s);
        if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
        gl.attachShader(p,s);
        gl.deleteShader(s);
    }
    gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    const loc={};
    for(let i=0;i<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i++){
        const name=gl.getActiveUniform(p,i).name;
        loc[name.split("[")[0]]=gl.getUniformLocation(p,name);
    }
    return {p,...loc};
}
const mat=new Float32Array(16);
function matrix(gl,uniform,m){ gl.uniformMatrix4fv(uniform,false,m.toArray(mat)); }

function target(gl,w,h,depthOnly,hdr){
    const fb=gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    function attachment(isDepth){
        const t=gl.createTexture(), tex=gl.TEXTURE_2D;
        gl.bindTexture(tex,t);
        gl.texImage2D(tex,0,isDepth?gl.DEPTH_COMPONENT24:hdr?gl.RGBA16F:gl.RGBA8,w,h,0,
            isDepth?gl.DEPTH_COMPONENT:gl.RGBA,isDepth?gl.UNSIGNED_INT:hdr?gl.HALF_FLOAT:gl.UNSIGNED_BYTE,null);
        gl.texParameteri(tex,gl.TEXTURE_MIN_FILTER,isDepth?gl.NEAREST:gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(tex,gl.TEXTURE_MAG_FILTER,isDepth?gl.NEAREST:gl.LINEAR);
        gl.texParameteri(tex,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
        gl.texParameteri(tex,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,isDepth?gl.DEPTH_ATTACHMENT:gl.COLOR_ATTACHMENT0,tex,t,0);
        return t;
    }
    const depth=attachment(true), color=depthOnly?null:attachment(false);
    if(depthOnly){gl.drawBuffers([gl.NONE]);gl.readBuffer(gl.NONE);}
    const status=gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if(status!==gl.FRAMEBUFFER_COMPLETE) throw Error("Invalid framebuffer "+status);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    return {fb,w,h,color,depth};
}

// (a point with several pixels needs fewer samples in each)
function multisample(gl,t,hdr,ratio){
    const samples=Math.min(ratio<2?4:2,gl.getParameter(gl.MAX_SAMPLES));
    if(samples<2)return;
    const fb=gl.createFramebuffer(), buffers=[];
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    for(const [attachment,format] of [[gl.COLOR_ATTACHMENT0,hdr?gl.RGBA16F:gl.RGBA8],[gl.DEPTH_ATTACHMENT,gl.DEPTH_COMPONENT24]]){
        const rb=gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER,rb);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER,samples,format,t.w,t.h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER,attachment,gl.RENDERBUFFER,rb);
        buffers.push(rb);
    }
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE)t.ms={fb,buffers};
    else{
        buffers.forEach(b=>gl.deleteRenderbuffer(b));
        gl.deleteFramebuffer(fb);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
}

export class Renderer {
    objects=[];
    sunlight=V(.49,1,.27).normalize();
    particles=true;
    visible=true;
    constructor(canvas) {
        const gl=this.gl=canvas.getContext("webgl2",{antialias:false,alpha:false,pixelRatio:window.devicePixelRatio||1});
        if(!gl?.createVertexArray) throw Error("OpenPiano needs WebGL 2");
        this.canvas=canvas;
        this.hdr=!!gl.getExtension("EXT_color_buffer_float");
        gl.getExtension("OES_texture_float_linear");
        this.dust=program(gl,shader.dustVS,shader.dustFS);
        this.screen=program(gl,shader.quadVS,`#version 300 es
            precision highp float;
            uniform sampler2D pixels;
            uniform vec2 crop;
            in vec2 uv;
            out vec4 color;
            void main(){
                vec2 sampleUV=.5+crop*(vec2(uv.x,1.-uv.y)-.5);
                color=vec4(texture(pixels,sampleUV).rgb,1.);
            }`);
        this.pixels=gl.createTexture();
        this.empty=gl.createVertexArray();
    }
    preparePortable(){
        if(this.actor)return;
        const gl=this.gl;
        this.scene=program(gl,shader.sceneVS,shader.sceneFS);
        this.depth=program(gl,shader.sceneVS,shader.depthFS);
        this.post=program(gl,shader.quadVS,shader.postFS);
        this.shadow=target(gl,2048,2048,true,false);
        this.neutral=gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D,this.neutral);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([121,74,52,255]));
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
        const aim=V(0,15,-382), source=this.sunlight.clone().multiplyScalar(2380).add(aim);
        this.lightVP=new Matrix4().makeOrthographic(-1270,1270,1330,-1330,50,4950).multiply(view(source,aim));
        instrument((geo,name)=>this.add(geo,name));
        this.actor=new Pianist(this);
        this.buffers();
        console.log("[openpiano] "+this.objects.reduce((sum,obj)=>sum+obj.count/3,0)+" triangles, HDR "+this.hdr);
    }
    resize(w,h) {
        if(w<=0 || h<=0) return;
        const gl=this.gl;
        this.canvas.width=w;
        this.canvas.height=h;
        // The pixels of the display; the lens, the dust and the grain are measured in points
        this.w=gl.drawingBufferWidth||w;
        this.h=gl.drawingBufferHeight||h;
        this.ratio=this.w/w;
        gl.viewport(0,0,this.w,this.h);
        if(this.actor)this.buffers();
    }
    buffers(){
        const gl=this.gl;
        for(const t of [this.frame,this.mirror]) if(t){
            if(t.ms){t.ms.buffers.forEach(b=>gl.deleteRenderbuffer(b)); gl.deleteFramebuffer(t.ms.fb);}
            gl.deleteTexture(t.depth); gl.deleteTexture(t.color); gl.deleteFramebuffer(t.fb);
        }
        this.frame=target(gl,this.w,this.h,false,this.hdr);
        multisample(gl,this.frame,this.hdr,this.ratio);
        this.mirror=target(gl,Math.ceil(this.w/this.ratio/2),Math.ceil(this.h/this.ratio/2),false,this.hdr);
    }
    add(geo,group,dynamic=false) {
        const gl=this.gl, vao=gl.createVertexArray();
        gl.bindVertexArray(vao);
        const buffers=[];
        function attr(i,values,num){
            if(!values)return;
            const b=gl.createBuffer();
            buffers[i]=b;
            gl.bindBuffer(gl.ARRAY_BUFFER,b);
            gl.bufferData(gl.ARRAY_BUFFER,values,dynamic && i<2?gl.DYNAMIC_DRAW:gl.STATIC_DRAW);
            gl.enableVertexAttribArray(i);
            gl.vertexAttribPointer(i,num,values instanceof Uint8Array?gl.UNSIGNED_BYTE:gl.FLOAT,i===5,0,0);
        }
        attr(0,geo.p,3); attr(1,geo.n,3); attr(2,geo.info,4);
        attr(3,geo.joints,4); attr(4,geo.weights,4); attr(5,geo.bio,4);
        const index=gl.createBuffer();
        buffers.push(index);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,geo.indices,gl.STATIC_DRAW);
        gl.bindVertexArray(null);
        const obj={vao,buffers,group,count:geo.indices.length,
            type:geo.indices instanceof Uint16Array?gl.UNSIGNED_SHORT:gl.UNSIGNED_INT,
            matrix:new Matrix4(),position:V(),quaternion:new Quaternion(),side:0,dynamic:dynamic?geo.geometry:null};
        this.objects.push(obj);
        return obj;
    }
    removeGroup(name){
        this.objects=this.objects.filter(o=>{
            if(o.group!==name)return true;
            o.buffers.forEach(b=>this.gl.deleteBuffer(b));
            this.gl.deleteVertexArray(o.vao);
            return false;
        });
    }
    texture(uniform,index,tex) {
        const gl=this.gl;
        gl.activeTexture(gl.TEXTURE0+index);
        gl.bindTexture(gl.TEXTURE_2D,tex);
        gl.uniform1i(uniform,index);
    }
    bind(fbo,p) {
        const gl=this.gl;
        gl.useProgram(p.p);
        gl.bindFramebuffer(gl.FRAMEBUFFER,fbo?(fbo.ms?.fb||fbo.fb):null);
        gl.viewport(0,0,fbo?fbo.w:this.w,fbo?fbo.h:this.h);
        gl.clearColor(.006,.007,.009,1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }
    present(native,cam,elapsed) {
        const gl=this.gl;
        gl.disable(gl.DEPTH_TEST);
        gl.bindVertexArray(this.empty);
        this.bind(null,this.screen);
        const ratio=this.w*native.h/(this.h*native.w);
        gl.uniform2f(this.screen.crop,Math.min(1,ratio),Math.min(1,1/ratio));
        this.texture(this.screen.pixels,0,native.ring?native.ring.present():this.pixels);
        if(native.frame){
            const target=gl.TEXTURE_2D, data=new Uint8Array(native.frame);
            const {w,h}=native;
            if(w!==this.tw||h!==this.th){
                gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
                gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
                gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
                gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
                gl.texImage2D(target,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,data);
                this.tw=w;this.th=h;
            }else gl.texSubImage2D(target,0,0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
            native.frame=null;
        }
        gl.drawArrays(gl.TRIANGLES,0,3);
        native.ring?.sampled();
        if(this.particles){
            gl.useProgram(this.dust.p);
            matrix(gl,this.dust.vp,cam.vp);
            gl.uniform1f(this.dust.time,elapsed);
            gl.uniform1f(this.dust.focus,cam.focus);
            gl.uniform1f(this.dust.aperture,cam.aperture);
            gl.uniform1f(this.dust.ratio,this.ratio);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE,gl.ONE);
            gl.drawArrays(gl.POINTS,0,410);
            gl.disable(gl.BLEND);
        }
        gl.bindVertexArray(null);
    }
    render(cam,travel,pedal,elapsed) {
        const gl=this.gl,actor=this.actor;
        const mirrored=cam.vp.clone().multiply(translate(0,0,-324)).multiply(new Matrix4().makeScale(1,1,-1));
        for(const o of this.objects) {
            if(o.dynamic && this.visible){
                const attr=o.dynamic.attributes;
                for(const [i,a] of [[0,attr.position],[1,attr.normal]]){
                    gl.bindBuffer(gl.ARRAY_BUFFER,o.buffers[i]);
                    gl.bufferSubData(gl.ARRAY_BUFFER,0,a.array);
                }
            }
            if(o.group==="sleeve"&&!o.dynamic)o.matrix.makeRotationFromQuaternion(o.quaternion).setPosition(o.position);
        }
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        for(const pass of [-1,1,0]) {
            if(pass===1 && cam.cutaway)continue;
            const p=pass<0?this.depth:this.scene;
            const fbo=pass<0?this.shadow:pass?this.mirror:this.frame;
            this.bind(fbo,p);
            matrix(gl,p.vp,pass<0?this.lightVP:pass?mirrored:cam.vp);
            gl.uniform2fv(p.travel,travel);
            gl.uniform1f(p.pedal,pedal);
            if(pass>=0){
                const e=cam.eye;
                gl.uniform3f(p.eye,e.x,e.y,pass?-324-e.z:e.z);
                gl.uniform3f(p.sunlight,...this.sunlight.toArray());
                gl.uniform3fv(p.pads,actor.pads);
                gl.uniform3fv(p.knuckles,actor.knuckles);
                gl.uniform3fv(p.wrists,actor.wrists);
                gl.uniform1i(p.pass,pass);
                gl.uniform1f(p.tint,actor.profile.tint);
                gl.uniform1f(p.showHands,this.visible?1:0);
                matrix(gl,p.lightVP,this.lightVP);
                matrix(gl,p.mirrorVP,mirrored);
                this.texture(p.shadowMap,0,this.shadow.depth);
                this.texture(p.reflection,1,pass||cam.cutaway?this.neutral:this.mirror.color);
            }
            for(const o of this.objects) {
                if(!this.visible && ["body","hands","sleeve"].includes(o.group))continue;
                if(pass===1 && !["hands","sleeve","keyboard"].includes(o.group))continue;
                if(pass<0 && o.group==="studio")continue;
                if(cam.cutaway && (o.group==="fallboard" || (pass<0 && o.group==="shell")))continue;
                if(pass>=0)gl.uniform1f(p.section,cam.cutaway&&o.group==="shell"?1:0);
                matrix(gl,p.model,o.matrix);
                gl.uniform1f(p.side,o.side);
                if(o.side)gl.uniform4fv(p.bones,o.bones);
                gl.bindVertexArray(o.vao);
                gl.drawElements(gl.TRIANGLES,o.count,o.type,0);
            }
            gl.bindVertexArray(this.empty);
            if(pass===0 && this.particles){
                gl.useProgram(this.dust.p);
                matrix(gl,this.dust.vp,cam.vp);
                gl.uniform1f(this.dust.time,elapsed);
                gl.uniform1f(this.dust.focus,cam.focus);
                gl.uniform1f(this.dust.aperture,cam.aperture);
                gl.uniform1f(this.dust.ratio,this.ratio);
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.ONE,gl.ONE);
                gl.depthMask(false);
                gl.drawArrays(gl.POINTS,0,2200);
                gl.depthMask(true);
                gl.disable(gl.BLEND);
            }
            if(fbo.color){
                if(fbo.ms){
                    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,fbo.ms.fb);
                    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,fbo.fb);
                    gl.blitFramebuffer(0,0,fbo.w,fbo.h,0,0,fbo.w,fbo.h,gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT,gl.NEAREST);
                }
                gl.bindFramebuffer(gl.FRAMEBUFFER,null);
                gl.bindTexture(gl.TEXTURE_2D,fbo.color);
                gl.generateMipmap(gl.TEXTURE_2D);
            }
        }
        gl.disable(gl.DEPTH_TEST);
        const post=this.post;
        this.bind(null,post);
        this.texture(post.frame,0,this.frame.color);
        this.texture(post.depth,1,this.frame.depth);
        gl.uniform2f(post.resolution,this.w/this.ratio,this.h/this.ratio);
        gl.uniform1f(post.ratio,this.ratio);
        gl.uniform1f(post.focus,cam.focus);
        const p=cam.pick;
        gl.uniform2f(post.focusUV,p?p[1]:-1,p?1-p[2]:-1);
        gl.uniform1f(post.aperture,cam.aperture);
        gl.uniform1f(post.exposure,cam.exposure);
        gl.drawArrays(gl.TRIANGLES,0,3);
        gl.bindVertexArray(null);
    }
}

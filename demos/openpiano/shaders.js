// All lighting and reflections are evaluated in linear colour.
export const sceneVS=`#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 info;
layout(location=3) in vec4 joints;
layout(location=4) in vec4 weights;
layout(location=5) in vec4 bio;
uniform mat4 vp, model;
uniform vec2 travel[88];
uniform float pedal, side;
uniform vec4 bones[34];
out vec3 P,N,S;
out vec4 data;
flat out int mat;
vec3 rotateQ(vec4 q,vec3 p){return p+2.*cross(q.xyz,cross(q.xyz,p)+q.w*p);}
void main(){
    vec3 p=position,n=normal;
    mat=int(info.z);
    data=info;
    S=p;
    if(side!=0.){
        // Dual quaternion blending (OpenPiano). Antipodal correction is
        // essential around the thumb saddle and at the wrist.
        vec4 first=bones[2*int(joints.x)],q=vec4(0),d=vec4(0);
        for(int i=0;i<4;i++){
            int j=2*int(joints[i]);
            float w=dot(first,bones[j])<0.?-weights[i]:weights[i];
            q+=w*bones[j]; d+=w*bones[j+1];
        }
        float inv=inversesqrt(dot(q,q));
        q*=inv; d*=inv;
        p=rotateQ(q,p)+2.*(q.w*d.xyz-d.w*q.xyz+cross(q.xyz,d.xyz));
        n=rotateQ(q,n);
        p.x*=side; n.x*=side; mat=12; data=bio;
    }else if(info.w!=0.){
        int k=int(info.w);
        if(k==201) p.y-=pedal*12.*smoothstep(-162.,-10.,p.z);
        else if(k>100) p.y+=max(pedal,travel[k-101].x)*12.;
        else{
            vec2 movement=travel[abs(k)-1];
            float a=k>0?.0454*movement.x:.157*movement.y;
            mat2 R=mat2(cos(a),sin(a),-sin(a),cos(a));
            vec2 pivot=k>0?vec2(-15.,-222.):vec2(47.,-286.);
            p.yz=R*(p.yz-pivot)+pivot;
            n.yz=R*n.yz;
            data.x=movement.x;
        }
    }
    P=(model*vec4(p,1)).xyz;
    N=mat3(model)*n;
    gl_Position=vp*vec4(P,1);
}`;

export const depthFS=`#version 300 es
precision highp float;
void main(){}`;

export const sceneFS=`#version 300 es
precision highp float;
precision highp int;
in vec3 P,N,S;
in vec4 data;
flat in int mat;
out vec4 pixel;
uniform vec3 eye, sunlight;
uniform vec3 pads[10], knuckles[10], wrists[2];
uniform mat4 lightVP, mirrorVP;
uniform sampler2D shadowMap, reflection;
uniform int pass;
uniform float tint, showHands, section;
const float pi=3.14159265;
float sat(float x){return clamp(x,0.,1.);}
float hash(vec3 p){
    p=fract(p*.1031); p+=dot(p,p.yzx+33.33); return fract((p.x+p.y)*p.z);
}
float noise(vec3 p){
    vec3 a=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(mix(hash(a),hash(a+vec3(1,0,0)),f.x),mix(hash(a+vec3(0,1,0)),hash(a+vec3(1,1,0)),f.x),f.y),
               mix(mix(hash(a+vec3(0,0,1)),hash(a+vec3(1,0,1)),f.x),mix(hash(a+vec3(0,1,1)),hash(a+1.),f.x),f.y),f.z);
}
float sq(float x){return x*x;}
float light(vec3 p,vec3 n){
    vec3 q=(lightVP*vec4(p+n*1.05,1)).xyz*.5+.5;
    if(min(q.x,q.y)<.004||max(q.x,q.y)>.996) return 1.;
    float bias=.00018+.00036*(1.-sat(dot(n,sunlight)));
    float gap=q.z-texture(shadowMap,q.xy).r;
    float spread=mix(1.25,6.,smoothstep(.001,.028,gap));
    float vis=0.;
    vec2 dir=vec2(.82,.57);
    for(int i=0;i<16;i++){
        float r=sqrt((float(i)+.5)/16.);
        float d=texture(shadowMap,q.xy+dir*r*(spread/2048.)).r;
        vis+=smoothstep(-.00015,.00015,d+bias-q.z);
        dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
    }
    return vis/16.;
}
// Studio softboxes, long strip lights, and the bright side of the stage.
vec3 room(vec3 d,float rough){
    vec3 e=mix(vec3(.022,.016,.014),vec3(.14,.165,.21),sat(d.y+.2));
    float spread=rough*.26;
    vec2 f=d.zy/max(.001,abs(d.x));
    float strip=(1.-smoothstep(.075,.087+spread,abs(f.y-.57)))*(1.-smoothstep(.97,1.+spread,abs(f.x)));
    float side=(1.-smoothstep(.09,.12+spread,abs(f.x+.53)))*(1.-smoothstep(1.,1.1,abs(f.y-.3)));
    e+=(strip*vec3(3.2,3.,2.8)+side*vec3(2.6,1.68,1.04))/(1.+rough*4.);
    e+=vec3(3.2,2.2,1.24)*pow(sat(dot(d,sunlight)),mix(155.,6.,rough));
    float high=smoothstep(.88-spread,.89,d.y)*(1.-smoothstep(.19,.2+spread,abs(d.z-.25)));
    return e+high*vec3(.69,.78,1.);
}
float contact(vec3 p,vec3 n){
    if(showHands<.5) return 1.;
    float energy=1.;
    for(int i=0;i<10;i++){
        vec3 a=knuckles[i],d=pads[i]-a;
        vec3 gap=a+d*sat(dot(p-a,d)/max(.01,dot(d,d)))-p;
        float r=1./max(62.,dot(gap,gap));
        energy*=1.-sat(dot(gap,n)*sqrt(r))*min(.89,82.*r);
    }
    for(int i=0;i<2;i++){
        vec3 d=wrists[i]+vec3(0,1,-35)-p;
        float r=1./max(940.,dot(d,d));
        energy*=1.-sat(dot(d,n)*sqrt(r))*min(.76,1010.*r);
    }
    return max(.09,energy);
}
vec3 wood(vec3 p){
    float wave=sin(.013*p.x+.011*p.z)*8.+noise(p*.009)*9.;
    float v=noise(p*vec3(.002,.22,.009)+wave*.14)+.23*noise(p*vec3(.028,1.,.09));
    return vec3(.12,.042,.019)*(.57+.74*v);
}
vec3 skin(vec3 n, vec3 v, float vis){
    float nail=smoothstep(.29,.66,data.x), joint=data.z;
    float vein=data.y, line=noise(S*vec3(.15,.2,.6));
    float pores=noise(S*1.46), cell=noise(S*.118);
    float crease=pow(1.-abs(line-.5)*2.,6.)*(.2+.8*joint);
    vec3 base=mix(vec3(.346,.163,.108),vec3(.46,.252,.193),cell);
    base*=vec3(tint,pow(tint,.99),pow(tint,.98))*(1.-vec3(.06,.22,.24)*joint-vec3(.18,.08,.06)*vein);
    base*=1.+.14*(pores-.5)-.25*crease;
    base=mix(base,vec3(.53,.28,.20)*(.63+.37*tint),nail);
    float ao=contact(P,n);
    vec3 l=sunlight;
    float nl=dot(n,l);
    vec3 scatter=mix(vec3(.38,.23,.18),vec3(.11),nail);
    vec3 diffuse=.5*(nl+sqrt(nl*nl+scatter*scatter));
    vec3 h=normalize(v+l);
    float spec=.049*pow(sat(dot(n,h)),26.)+(.071+.38*nail)*pow(sat(dot(n,h)),104.);
    float fres=pow(1.-sat(dot(n,v)),4.);
    float bounce=1.-smoothstep(0.,120.,P.y);
    vec3 fill=vec3(.24,.26,.32)*(.35+.65*sat(dot(n,normalize(vec3(-1.,.6,.1)))))+
              vec3(.52,.33,.23)*bounce*sat(.38-.62*n.y);
    vec3 rgb=base*(fill+diffuse*vec3(2.05,1.57,1.21)*(.08+.92*vis))*ao;
    rgb+=vec3(1.,.83,.66)*vis*spec*(.72+.5*pores);
    rgb+=fres*(.032+vec3(.21,.12,.06)*sat(-n.z))*ao;
    rgb+=vec3(.085,.018,.009)*sat(-nl)*sat(dot(v,-l)+.23)*smoothstep(85.,152.,-S.z);
    return rgb;
}
void main(){
    if(pass==1 && P.z< -161.) discard;
    if(section>.5 && abs(P.x)<630. && P.z> -497. && P.y>0.) discard;
    vec3 n=normalize(N),v=normalize(eye-P);
    vec3 r=reflect(-v,n);
    float fres=pow(1.-sat(dot(n,v)),5.);
    float vis=pass==0?light(P,n):.84;
    float ndl=sat(dot(n,sunlight));
    float highlight=sat(dot(n,normalize(v+sunlight)));
    vec3 key=vec3(1.87,1.51,1.16)*vis*ndl;
    vec3 ambient=mix(vec3(.067,.045,.04),vec3(.28,.32,.405),sat(.42+.58*n.y));
    vec3 fill=vec3(.58,.32,.146)*pow(sat(dot(n,normalize(vec3(-.46,.55,-.76)))),2.);
    vec3 lighting=key+ambient+fill;
    float ao=1.,rough=.28,reflectance=.04;
    vec3 base=vec3(.012,.012,.014),metal=vec3(1);
    if(mat==12){pixel=vec4(skin(n,v,vis),1.);return;}
    if(mat==0 || mat==2 || mat==19){
        base=mat==2?vec3(.007,.0065,.006):vec3(.0055,.006,.0078);
        rough=mat==2?.17:.058;
        reflectance=mat==2?.038:.062;
        if(mat==2) ao=contact(P,n)*(.53+.47*smoothstep(-147.,-92.,P.z));
    }else if(mat==1){
        base=vec3(.685,.673,.657)*(.97+.04*noise(S*vec3(.5,.005,.01)));
        float back=smoothstep(-157.,-98.,P.z);
        ao=contact(P,n)*(.30+.70*back);
        ao*=.74+.26*smoothstep(-8.,0.,P.y+data.x*9.);
        rough=.205;
        reflectance=.033;
    }else if(mat==3 || mat==7 || mat==8 || mat==18 || mat==21){
        metal=mat==7?vec3(.7,.73,.76):mat==8?vec3(.89,.39,.16):vec3(.98,.634,.224);
        rough=mat==18?.39:mat==21?.12:.185;
        base=metal*(mat==18?.34:mat==21?.49:.13);
        reflectance=mat==18?.36:.8;
    }else if(mat==4 || mat==20){
        base=(mat==4?vec3(.41,.008,.017):vec3(.76,.61,.4))*(.72+.38*noise(P*1.9));
        rough=.94;reflectance=.008;
    }else if(mat==5 || mat==6){
        base=wood(P)*(mat==6?vec3(4.8,6.9,7.1):vec3(1.));
        rough=.52;
    }else if(mat==9 || mat==10 || mat==11 || mat==23){
        float fabric=.88+.21*noise(P*1.83);
        base=(mat==11?vec3(.64,.61,.552):mat==10?vec3(.012,.016,.028):mat==23?vec3(.024,.029,.04):vec3(.021,.014,.012))*fabric;
        rough=mat==23?.29:mat==9?.43:.83;
        reflectance=mat==9?.036:mat==23?.046:.008;
        if(mat==10) base+=.035*pow(1.-sat(dot(n,v)),3.);
    }else if(mat==15){
        vec2 board=vec2(P.x+238.,P.z)/vec2(145.,1300.);
        board.y+=hash(vec3(floor(board.x),.12,0.));
        float seam=1.-.6*max(1.-smoothstep(0.,.012,fract(board.x)),1.-smoothstep(0.,.002,fract(board.y)));
        base=vec3(.079,.048,.037)*seam*(.62+.44*noise(vec3(board*vec2(35.,3.),0.))+.18*hash(vec3(floor(board),.1)));
        ao=.56+.44*smoothstep(220.,1000.,length(P.xz+vec2(0,450)));
        ao*=.26+.74*smoothstep(80.,489.,length(P.xz-vec2(0.,477.)));
        for(int i=0;i<2;i++){
            float side=i==0?-1.:1.;
            ao*=.18+.82*smoothstep(15.,137.,length(P.xz-vec2(652.*side,-105.)));
        }
        rough=.43;reflectance=.049;
    }else if(mat==16){
        base=vec3(.019,.021,.027);
        reflectance=.004;
    }else if(mat==17){pixel=vec4(5.,2.52,.84,1.);return;}
    vec3 env=room(r,rough);
    if(pass==0 && mat==0 && abs(P.z+162.)<1. && n.z>.94){
        vec4 proj=mirrorVP*vec4(P,1.);
        vec2 uv=proj.xy/proj.w*.5+.5;
        vec3 reflected=textureLod(reflection,uv,1.25+P.y*.009).rgb;
        env=env*.42+reflected*1.65;
    }
    if(pass==0 && (mat==1||mat==2) && showHands>.5 && n.y>.72){
        // Analytic reflection of the phalanges in each inclined key plane.
        float cover=0.;
        for(int i=0;i<10;i++){
            vec3 ray=pads[i]-P;
            float near=max(0.,dot(ray,r));
            vec3 diff=ray-r*near;
            cover=max(cover,1.-smoothstep(36.,275.+near*2.,dot(diff,diff)));
        }
        env=mix(env,vec3(.39,.185,.09)*tint,cover*.88);
    }
    float factor=mix(reflectance,1.,fres*(1.-rough));
    float power=mix(410.,16.,rough);
    vec3 col=base*lighting+env*factor*metal;
    col+=key*pow(highlight,power)*reflectance*metal*6.;
    if(mat==21) col+=vec3(.35,.16,.04);
    float radial=1.-smoothstep(530.,3000.,length(P-vec3(0.,120.,-152.)));
    float falloff=.18+.82*radial;
    if(mat==15) falloff*=.68;
    if(mat==16) falloff+=.38*pow(sat(cos((abs(n.x)>.8?P.z:P.x)*.005236-2.094)),6.);
    pixel=vec4(max(vec3(0),col*ao*falloff),1.);
}`;

export const quadVS=`#version 300 es
out vec2 uv;
void main(){
    uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
    gl_Position=vec4(uv*2.-1.,0.,1.);
}`;

export const postFS=`#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D frame,depth;
uniform vec2 resolution;
uniform float focus,aperture,exposure;
uniform float ratio; // pixels per point: resolution and the blur are in points
uniform vec2 focusUV;
out vec4 color;
float depthAt(vec2 q){
    float d=texture(depth,q).r;
    return 12./(1.-d*(1.-12./12000.));
}
float coc(float z){
    float plane=focusUV.x<0.?focus:depthAt(focusUV);
    float lens=clamp(835./max(200.,plane),.18,1.5);
    return clamp(aperture*(1.-plane/max(z,.1))*resolution.y*.013*lens,-18.,18.);
}
vec3 tonemap(vec3 x){
    return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);
}
void main(){
    float z=depthAt(uv);
    float c=coc(z);
    vec3 col=textureLod(frame,uv,0.).rgb;
    float size=abs(c);
    if(size>.48){
        vec2 dir=vec2(.8,.6);
        float total=1.;
        for(int i=0;i<26;i++){
            float rad=size*sqrt((float(i)+.5)/26.);
            vec2 q=uv+dir*rad/resolution;
            float z2=depthAt(q);
            float w=c>0.?smoothstep(-.03,.04,(z2-z)/z+.08):1.;
            float level=max(0.,log2(size*.29*ratio));
            vec3 sampleColor=textureLod(frame,q,level).rgb;
            w*=1.+.2*min(4.,dot(sampleColor,vec3(.24,.64,.12)));
            col+=w*sampleColor;total+=w;
            dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
        }
        col/=total;
    }
    float fine=log2(ratio);
    vec3 halo=textureLod(frame,uv,4.+fine).rgb+textureLod(frame,uv,6.+fine).rgb;
    col+=.072*max(halo-.32,vec3(0.));
    vec2 lens=(uv-.5)*1.48;
    col*=exp2(exposure)*max(.35,1.-.56*dot(lens,lens));
    col=pow(tonemap(col),vec3(.45455));
    float grain=fract(52.982*fract(dot(floor(gl_FragCoord.xy/ratio)+.5,vec2(.06711,.005837))));
    color=vec4(col+(grain-.5)*.009,1.);
}`;

export const dustVS=`#version 300 es
uniform mat4 vp;
uniform float time,focus,aperture,ratio;
out float energy;
float rand(float n){return fract(sin(n)*43758.5453);}
void main(){
    float i=float(gl_VertexID)+.314;
    vec3 p=vec3(rand(i)*2100.-1050.,mod(rand(i*3.1)*1150.+time*(3.+5.*rand(i*2.)),1150.)-180.,rand(i*4.5)*1800.-1210.);
    p.x+=20.*sin(.33*time+i);
    p.z+=9.*sin(.7*time+i);
    gl_Position=vp*vec4(p,1.);
    float blur=abs(1.-focus/max(gl_Position.w,1.))*aperture;
    gl_PointSize=clamp((1.+rand(17.*i))*650./max(100.,gl_Position.w)+blur*11.,1.,20.)*ratio;
    energy=(.09+.36*pow(rand(i*6.),4.))*(.59+.41*sin(.83*time+5.*i))/(1.+blur*3.);
}`;
export const dustFS=`#version 300 es
precision highp float;
in float energy;
out vec4 color;
void main(){
    float r=length(gl_PointCoord-.5);
    color=vec4(vec3(1.,.77,.41)*energy*(1.-smoothstep(.12,.5,r)),1.);
}`;

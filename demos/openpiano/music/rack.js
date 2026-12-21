// The panel, factory patches and audio thread share real units. The UI
// interpolates knob positions, the audio thread smooths the coefficients.
const percent=(key,label,max=100)=>[key,label,0,max,1,"%"];
const db=(key,label,min=-12,max=12)=>[key,label,min,max,.1,"dB"];
export const spaces=["Hall","Chamber","Plate","Bloom"];
export const voicings=["Triode","Pentode","Tape"];
export const shapes=["Bell","Low shelf","High shelf","Notch","Low cut","High cut"];
export const bands=[
    ["sub",40,0],["bass",100,1],["lowMid",400,0],["mid",900,0],
    ["highMid",2000,0],["presence",4300,0],["air",8000,2],["silk",16000,0]
].map(([id,hz,shape],i)=>({id,hz,shape,freq:id+"Hz",q:id+"Q",type:id+"Type",on:id+"On",
    color:["#aa90ff","#768bff","#4cbfff","#3fdfcb","#aee775","#ffd778","#ff9977","#ff77b1"][i]}));
const hz=(key,label,min,max)=>[key,label,min,max,1,"Hz"];
export const units=[
    ["piano","Grand piano","#e9bd85",[
        percent("lid","Lid"),percent("felt","Felt"),db("body","Body",-6,6),percent("width","Width",180),
        ["hammer","Hammer",-100,100,1,"%"],["balance","Balance",-100,100,1,"%"]]],
    ["valve","Tube preamp","#ff9658",[
        db("drive","Drive",0,24),["bias","Bias",-50,50,1,"%"],percent("tone","Tone"),percent("tubeMix","Blend"),
        ["voice","Circuit",0,2,1,"enum"],db("tubeOut","Output")]],
    ["comp","Compressor","#88d9c1",[
        db("threshold","Threshold",-48,0),["ratio","Ratio",1,10,.1,":1"],["attack","Attack",1,80,1,"ms"],["release","Release",35,650,5,"ms"],
        db("knee","Knee",0,18),db("makeup","Make-up",0,18),percent("parallel","Blend")]],
    ["eq","Parametric EQ","#61dfde",[
        ...["bass","lowMid","highMid","air","sub","mid","presence","silk"].map(id=>db(id,"Gain",-18,18)),
        ...bands.flatMap(b=>[hz(b.freq,"Frequency",20,22000),[b.q,"Q",.2,16,.05,""],
            [b.type,"Filter",0,5,1,"enum"],[b.on,"Enabled",0,1,1,"enum"]]),
        db("brightness","Brightness",-15,15),hz("shineHz","Corner",5500,21000),db("eqOut","Output")]],
    ["space","Stereo reverb","#bfa6ff",[
        ["delay","Pre-delay",0,250,1,"ms"],["decay","Decay",.3,18,.1,"s"],percent("spread","Width",180),percent("wet","Mix"),
        ["algorithm","Type",0,3,1,"enum"],["scale","Size",30,180,1,"%"],percent("diffuse","Diffusion"),
        percent("earlyMix","Early"),hz("lowCut","Low cut",20,700),hz("highCut","High cut",1500,19500),
        ["bassTime","Bass time",50,175,1,"%"],percent("damping","Damping"),["rate","Rate",.05,2,.05,"Hz"],
        percent("wander","Depth"),percent("duck","Ducking"),["freeze","Freeze",0,1,1,"enum"]]]
].map(([key,name,color,knobs])=>({key,name,color,knobs:knobs.map(([id,label,min,max,step,unit])=>({id,label,min,max,step,unit}))}));

export const banks=["Grand","Felt","Studio","Electric","Spaces"];
// Each row is one signal chain in processing order. A null module starts
// bypassed and retains a useful setting for the first power-on.
const clean=[90,4,0,100],warm=[6,12,46,24],glue=[-19,2,24,180],flat=[0,0,0,0];
const hall=[23,1.9,112,19];
const initial=[clean,warm,glue,flat,hall];
// Circuit, density, filtering and modulation are voiced for each family.
// Switching the algorithm alone leaves the user's time and tone intact.
const textures=[
    [0,104,84,21,105,13400,110,42,.35,21,12,0],
    [1,86,69,39,145,10200,93,61,.55,12,18,0],
    [2,94,93,9,190,16900,79,24,.75,32,11,0],
    [3,136,98,7,132,12100,119,36,.25,68,26,0]
];
function defaults(style){
    return [[0,0],[0,0],[6,0,100],[0,0,0,0,...bands.flatMap(b=>[b.hz,b.shape?.7:1,b.shape,1]),0,12000,0],
        textures[style]];
}
function patch(name,piano,valve,comp,eq,space,trim=0,character=0){
    const settings={trim};
    const chain=[piano,valve,comp,eq,space];
    const style=!space?0:space[1]>=4?3:character||space[0]>40?2:space[1]<=1.6?1:0;
    const extra=defaults(style);
    units.forEach(({key,knobs},i)=>{
        settings[key]=!!chain[i];
        const values=[...(chain[i]||initial[i]),...extra[i]];
        knobs.forEach(({id},j)=>settings[id]=values[j]);
    });
    if(character){
        settings.voice=character>65?1:2;
        settings.eq=true;
        settings.presence=Math.round(character*.04);
        settings.silk=-Math.round(character*.08);
        settings.brightness=-Math.round(character*.06);
        settings.hammer=-Math.round(character*.15);
    }
    return {name,settings};
}
export const patches=[
    patch("Concert Grand",clean,null,null,flat,hall),
    patch("Vienna Gold",[84,9,1.5,116],warm,null,[1,1,-1,2],[32,2.4,118,22]),
    patch("Clear Recital",[100,0,-1,105],null,[-14,1.5,35,220],[-1,-2,1,2],[16,1.4,95,14]),
    patch("Front Row",[98,2,2,130],null,null,[1,-1,2,0],[31,2.2,110,12]),
    patch("Balcony Seat",[68,14,0,82],null,glue,[1,0,-1,-2],[8,2.8,154,31]),
    patch("Royal Walnut",[64,15,3,105],[8,22,31,29],null,[2,0,-2,1],[19,1.8,108,23]),
    patch("Ivory Light",[100,0,-2,122],[3,-9,74,16],glue,[-2,-1,2,4],[25,2,129,18]),
    patch("Chamber Music",[77,9,1,96],null,null,[1,-1,0,1],[12,1.2,96,13]),
    patch("Wide Black Tie",[94,4,2,156],[4,10,48,20],[-17,1.8,41,235],[1,-2,0,2],[29,2.7,140,25],-1),
    patch("Solo Competition",[100,0,0,104],null,null,null,[32,1.6,95,10]),

    patch("Midnight Felt",[26,78,2,88],[7,18,32,38],glue,[1,2,-3,-3],[9,1.1,92,13]),
    patch("Close to You",[46,45,3,116],warm,[-26,2.6,14,190],[0,1,-1,-2],null),
    patch("Dust in Sunlight",[55,63,-1,122],[9,-21,58,44],null,[-2,3,0,-2],[24,2.3,120,28]),
    patch("Velvet Hammers",[31,96,3,96],warm,[-25,2,5,270],[2,1,-4,-4],[20,1.7,113,20]),
    patch("Paper Lanterns",[73,68,-2,134],null,glue,[-4,-1,2,3],[38,3.1,154,26]),
    patch("Late Train Home",[38,71,1,65],[11,29,37,54],[-22,3,12,255],[0,2,-1,-3],[16,1.5,102,17],0,21),
    patch("Window Rain",[42,57,0,144],warm,null,[-1,1,-2,1],[52,3.7,152,38]),
    patch("Blanket Fort",[12,87,5,71],[9,-12,22,36],[-24,3.5,7,360],[2,-1,-4,-5],null),
    patch("Warm Tape Diary",[58,46,2,80],[14,31,38,58],[-28,3,21,195],[1,0,-1,-2],[18,1.3,84,16],0,18),
    patch("Felt and Glass",[68,83,-1,118],null,[-21,1.8,11,265],[-2,0,-1,5],[42,2.6,126,32]),

    patch("Dry Reference",[100,0,0,100],null,null,null,null),
    patch("Jazz Trio",[75,10,2,87],[7,22,46,32],[-24,2.5,22,145],[-2,1,2,0],[16,1.3,90,13]),
    patch("Bright Pop",[100,0,-2,134],[8,-8,76,30],[-27,3.4,14,120],[-2,-3,3,4],[52,1.8,125,18]),
    patch("Rhythm Section",[86,8,-1,74],warm,[-30,4,9,85],[-5,0,4,1],null),
    patch("Sunday Gospel",[96,3,3,132],[10,16,59,42],[-23,2.6,29,205],[2,-2,1,3],[34,2.6,131,26]),
    patch("Broadcast Mono",[86,3,0,0],null,[-31,4.5,6,160],[-3,-1,3,1],null),
    patch("Blue Note Room",[67,25,3,104],[9,-16,43,33],glue,[2,0,-2,1],[13,1.1,100,12]),
    patch("Four on the Floor",[100,0,-2,118],[11,20,72,43],[-34,5,31,80],[-6,-2,5,3],[73,1.1,151,15]),
    patch("Scoring Stage",[91,5,1,157],null,[-15,1.6,55,425],[2,-1,0,1],[46,2.9,145,25]),
    patch("Studio Ribbon",[61,13,2,94],[6,26,25,40],[-18,2,34,215],[1,1,0,-3],[22,.9,93,9]),

    patch("Amber Valves",[80,8,2,91],[16,26,45,74],glue,[1,0,1,-1],[12,1.4,102,12],0,38),
    patch("Suitcase Soul",[53,51,2,115],[13,-28,47,65],[-27,3.5,17,210],[2,-1,3,-2],[28,1.5,120,13],0,68),
    patch("Pocket Radio",[65,10,-3,18],[18,36,75,82],[-30,5,6,135],[-8,5,4,-4],null,1,97),
    patch("Amp in the Hall",[95,0,0,96],[14,16,61,79],glue,[1,-1,3,1],[34,2.8,139,31],0,83),
    patch("Small Combo",[74,25,-1,68],[11,-12,65,52],[-25,2.6,17,155],[0,3,1,-1],null,0,92),
    patch("Fuzz Serenade",[98,0,2,117],[24,32,56,100],[-32,6,5,85],[-2,2,3,-2],[16,1.2,129,11],-2,89),
    patch("Lo-Fi Booth",[37,48,1,47],[19,-36,31,76],[-27,3,11,225],[-3,3,-1,-5],[7,.7,80,9],0,71),
    patch("Neon Keys",[89,8,-2,155],[15,22,78,61],[-26,4,15,105],[-3,0,4,4],[66,2.5,160,29],0,47),
    patch("Barroom Upright",[70,23,1,59],[12,40,50,54],[-25,2.2,34,170],[-2,4,1,-2],[19,1.1,91,14],0,42),
    patch("Twin Cones",[96,0,3,123],[17,-24,50,65],[-24,3.2,23,155],[2,-3,1,0],[22,1.7,130,16],0,92),

    patch("Stone Cathedral",[86,15,2,124],warm,null,[1,-1,0,2],[65,6.7,162,43],-2),
    patch("Orbit",[97,4,-1,172],null,glue,[-4,-1,3,4],[116,8.5,180,51],-2),
    patch("Empty Ballroom",[83,5,1,115],null,null,[1,0,1,2],[32,3.5,126,28]),
    patch("Underwater",[8,82,4,136],[8,11,10,72],[-26,2,18,540],[4,1,-6,-9],[45,5.8,170,60]),
    patch("Ice Palace",[100,0,-3,149],null,glue,[-3,-1,2,6],[57,4.6,153,45]),
    patch("Vaulted Cinema",[80,16,3,143],warm,[-18,1.7,42,415],[2,-2,0,2],[55,4.3,155,35],-1),
    patch("Concrete Stairwell",[72,12,-2,86],null,glue,[-4,3,2,1],[11,2.8,117,36]),
    patch("After the Storm",[55,55,2,105],[10,14,47,27],null,[3,0,-2,2],[78,5.5,153,41]),
    patch("Distant Choir",[48,66,-2,83],null,[-29,2,35,455],[-3,2,0,-1],[33,7.4,163,69],-2),
    patch("Last Light",[79,39,1,155],[8,-19,60,30],glue,[-2,-1,1,3],[95,9,178,54],-2)
];

export class Rack {
    revision=0;
    index=0;
    bypass=false;
    edited=false;
    settings={...patches[0].settings};
    slots=Array(5).fill(null);
    constructor(send,db){
        this.send=send;
        this.db=db;
        if(!db)return;
        for(let i=0;i<this.slots.length;i++){
            try{
                const p=JSON.parse(db.get("rack-"+i)||"null");
                if(!p||typeof p.name!=="string")continue;
                if(!Number.isFinite(p.settings.trim)||Math.abs(p.settings.trim)>12)continue;
                // Personal slots written by the first rack lacked the extended controls.
                for(const u of units)for(const k of u.knobs.slice(4)){
                    if(!(k.id in p.settings))p.settings[k.id]=this.settings[k.id];
                }
                if(units.every(u=>typeof p.settings[u.key]==="boolean"&&u.knobs.every(k=>{
                    const v=p.settings[k.id];
                    return Number.isFinite(v)&&v>=k.min&&v<=k.max&&(k.unit!=="enum"||Number.isInteger(v));
                }))){
                    const settings=Object.fromEntries(Object.keys(this.settings).map(id=>[id,p.settings[id]]));
                    this.slots[i]={name:p.name,settings};
                }
            }catch{ /* Ignore a missing or older preset. */ }
        }
    }
    get current(){return this.index<patches.length?patches[this.index]:this.slots[this.index-patches.length];}
    select(index){
        const p=index<patches.length?patches[index]:this.slots[index-patches.length];
        if(!p)return;
        this.index=index;
        this.edited=false;
        this.settings={...p.settings};
        this.flush();
    }
    change(id,value){
        this.update({[id]:value});
    }
    update(values){
        if(!Object.keys(values).some(id=>this.settings[id]!==values[id]))return;
        Object.assign(this.settings,values);
        this.edited=true;
        this.flush();
    }
    store(i){
        const p={name:this.current.name,settings:{...this.settings}};
        this.slots[i]=p;
        this.index=patches.length+i;
        this.edited=false;
        this.revision++;
        try{this.db?.set("rack-"+i,JSON.stringify(p));}catch{this.db=null;}
    }
    flush(){this.revision++;this.send?.(this.settings,this.bypass);}
}

// Original files supplied locally. Keep both solo arrangements distinct.
export const concerto=[
    ["rachmaninoff-piano-concerto-no-3-1st-movement-arr-for-2-pianos.mid",
        "I. Allegro ma non tanto","Two pianos",857],
    ["rachmaninoff-piano-concerto-no-3-2nd-mvmt-arr-for-2-pianos.mid",
        "II. Intermezzo","Two pianos",533],
    ["rachmaninoff-piano-concerto-no-3-3rd-mvmt-arr-for-2-pianos.mid",
        "III. Finale","Two pianos",861],
    ["ossia-cadenza-from-rachmaninoffs-concerto-no3-in-d-minor-op30.mid",
        "I. Ossia cadenza","Piano solo",139],
    ["sergei-rachmaninoff-concerto-no3-3rd-mov-piano-solo.mid",
        "III. Finale","Solo A",758],
    ["rachmaninoff-piano-concerto-no3-3rd-movement-solo-version.mid",
        "III. Finale","Solo B",793]
].map(([file,movement,arrangement,seconds])=>({
    path:"concerto/"+file,title:"Piano Concerto No. 3 · "+movement,
    composer:"Sergei Rachmaninoff",arrangement,seconds,reduction:true
}));

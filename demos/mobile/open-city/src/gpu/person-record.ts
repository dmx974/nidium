/*
 * What the renderer is told of a person: the numbers of one record of Scene.people, and what they mean. The game fills
 * them (src/game/actor.ts), the people pass draws them; it keeps for itself what it wants of the frame before.
 */

/* How somebody holds the body, until told otherwise */
export enum Stance {
    /* On its feet: Gait says how fast */
    Stand,
    Crouch,
    /* At the wheel or next to it; x, y, z are then the middle of the seat */
    SeatCar,
    /* Hands on the bars, leaning forward */
    SeatBike,
    /* On water: it floats, and does the crawl with the gait */
    Swim,
    /* On the ground, on the back; it was hit, or knocked out */
    Down,
    /* Its back against a low wall, or a car */
    Cover,
    /* On a bench, or on the sand */
    Sit
}

/* What it's doing, over its stance: Act.time goes from 0 to 1 during it, and Act.weight says how much of it shows */
export enum Act {
    None,
    /* The values of 1 to 3 are the ones of the first version of the shader */
    Fall, SitDown, HandsUp,
    /* Off the ground: P.air is how high */
    Jump, Land,
    /* Over something 1 m high, at 0.5 its hips are over the top */
    Climb,
    /* Opens the door on its left hand side and sits (0.45: sits), or gets up and out; the same for a saddle */
    GetIn, GetOut, Mount, Dismount,
    /* Pulls somebody out of a car, and is pulled out of it */
    PullOut, PulledOut,
    PunchLeft, PunchRight, Kick, Block,
    /* Hit from the front (P.actSide turns it), and staggers */
    Flinch,
    GetUp,
    /* Aims what it holds along P.aimYaw and P.aimPitch; Fire is one shot of it (the recoil), Reload one magazine */
    Aim, Fire, Reload,
    /* Loops: the time is the one of the loop */
    Phone, Talk, Film, Cower, Wave, Point, Smoke, Lean, Dance, PickUp, Type, CrossArms
}

/* What is in the right hand */
export enum Held { Nothing, Phone, Pistol, Smg, Shotgun, Bat, Coffee, Bag, Umbrella, Torch, Package }

/* Who dressed it: the look of the clothes is made from it and from the seed */
export enum Outfit { Casual, Beach, Business, Sport, Worker, Night, Officer, Tactical, Medic, Rider, Lead, Named }

/* Where each number is in a record */
export enum P {
    X, Y, Z, Yaw,
    /* What a hand is on (the handle of a door), in the world; how much it's there, 0 to 1, negative for the right hand */
    GripX, GripY, GripZ, Grip,
    /* Of the steps, in radians; 0 still, 1 walks, 2 runs, 3 sprints */
    Phase, Gait,
    Act, Seed, Weight,
    /* Nothing yet */
    Free2, Free3,
    Time,
    Stance,
    /* 0 to 1: how much of the stance is there, over Stand */
    StanceWeight,
    /* 0 a man, 1 a woman */
    Body,
    Outfit,
    /* The number of one of the people who have a name (Outfit.Named), or of the clothes of the player */
    Costume,
    Held,
    /* In radians, from where the body looks; up is positive */
    AimYaw, AimPitch,
    HeadYaw, HeadPitch,
    /* -1 to 1: it leans into its turn, or with the bike */
    Lean,
    /* Meters over the ground; its speed up */
    Air, Rise,
    /* The side of what is done, -1 left to 1 right: a hit, a door; how high what is climbed is, in meters */
    ActSide,
    /* 0 to 1: it speaks */
    Talk,
    /* 0 to 1: wet clothes */
    Wet,
    /* What is asked, for the feet to get ready: a velocity in the world (m/s) and where to look (radians) */
    WantX, WantZ, WantYaw,
    /* The velocity it has, and how fast it turns (radians a second) */
    VelX, VelZ, Turn,
    Free0, Free1
}

export const PERSON_FLOATS = 40;

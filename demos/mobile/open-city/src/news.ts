/*
 * What happens in the game, as it's heard, felt and read.
 */
import { Fare } from "./game/cab.ts";
import type { GameListener, Task } from "./game/listener.ts";
import { Outcome } from "./game/missions.ts";
import type { Session } from "./session.ts";
import { money } from "./store.ts";

export type Haptic = "light" | "medium" | "heavy" | "soft" | "success" | "error";

export function tellNews(session: Session): GameListener {
    const { store, sound } = session, buzz = (kind: Haptic): void => session.buzz(kind);
    const chime = (good: boolean): void => { sound.chime(good); buzz(good ? "success" : "error"); };
    const task = (outcome: Outcome, { id, title, from, brief, done, story }: Task, paid: number, reason: string): void => {
        if (outcome == Outcome.Step) chime(true);
        else if (outcome == Outcome.Started) { store.say(title, brief); buzz("medium"); }
        else if (outcome == Outcome.Won) {
            if (!story && !store.done.includes(id)) store.done = [...store.done, id];
            store.say(story ? title : from, `${done}  +${money(paid)}`, "good");
            chime(true);
            session.save();
        } else if (outcome == Outcome.Lost) { store.say(story ? title : from, reason, "bad"); chime(false); }
        session.tell();
    };
    return {
        impact: (strength) => { sound.impact(strength); buzz(strength > 0.6 ? "heavy" : strength > 0.25 ? "medium" : "light"); },
        punch: (strength) => { sound.punch(strength); buzz("medium"); },
        door: () => { sound.door(); buzz("soft"); },
        thunder: () => sound.thunder(),
        shot: (weapon, distance) => { sound.shot(weapon, distance); if (distance < 1) buzz("light"); },
        empty: () => sound.click(),
        reload: () => sound.click(),
        blast: (distance) => { sound.blast(distance); buzz("heavy"); },
        hurt: (amount) => buzz(amount > 15 ? "heavy" : "medium"),
        task,
        fare: (fare, paid) => {
            if (fare == Fare.Paid) { store.fares++; store.say("Coral Cabs", `Kept the change: ${money(paid)}. Somebody else waves already.`, "good"); chime(true); }
            else if (fare == Fare.Missed) { store.say("Coral Cabs", "The guest walked. Faster, too.", "bad"); chime(false); }
            else chime(true);
        },
        found: (count, all) => { store.say("A letter in a bottle", count == all ? `All ${all}. Somebody loved this island: ${money(2000)}.` : `${count} of ${all}. Whoever wrote it left a bill inside.`, "good"); chime(true); },
        detained: (fine) => { store.say("Coast Watch", `Detained. The paperwork costs ${money(fine)}.`, "bad"); buzz("error"); },
        patchedUp: (bill) => store.say("Coral Clinic", `Four stitches and a coffee. That's ${money(bill)}.`, "bad"),
        slept: () => { store.say("Casa Flora", "Good morning. Everything is saved."); session.save(); }
    };
}

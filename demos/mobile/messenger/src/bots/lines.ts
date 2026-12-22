/* What the bots say. Nothing is understood: they pick from these lists, no model nor service is asked */

export type BotName = "marlow" | "iris" | "pico" | "echo";

export const HELP = "I am a **bot**: I pick my lines from a list, I don't understand you. Try these:\n\n"
    + "**picture**  I ask Iris for one\n**long**  something to scroll\n**count 20**  twenty messages in a row\n"
    + "**react**  I react to what you say";

export const SMALL_TALK = [
    "Tell me more.", "I like how you put that.", "Hmm, let me think about it… no, still a bot.", "That made my day 😄",
    "Noted!", "And then?", "I was about to say the same.", "Sounds like a plan.",
    "Try to hold a message: there is a menu, and reactions.", "Did you know you can swipe a message to answer it?",
    "Pull this chat from the left edge of the screen to go back.",
    "You can stop the server while you write. Nothing is lost: it leaves when the server is back."
];

export const ABOUT_PICTURES = ["What a view.", "I would hang that on a wall."];
export const ABOUT_VOICES = "Nice voice. I'm all text, myself.";
export const CAPTIONS = ["Painted just now", "For you", "The sea, again"];

export const STORY = "A tern weighs about as much as a letter. Every year it flies from one end of the world to the "
    + "other, and back, following the summer: some seventy thousand kilometres, more than any other animal.\n\n"
    + "It doesn't fly straight. It follows the winds in a long S over the ocean, because the shortest way isn't the "
    + "fastest one. It sleeps a little on the wing, eats what it finds on the surface, and lands on the same beach, a "
    + "few metres from where it was born.\n\nThis application is named after it: a message should find its way too, even "
    + "when the way was closed for a while.";

/* What the group had said before anybody came, and what it says when somebody is there */
export const HARBOUR: [BotName, string][] = [
    ["iris", "The light this morning, wow"], ["marlow", "Did anyone sleep?"], ["pico", "I hummed all night, sorry"],
    ["iris", "So that was you 😂"], ["echo", "that was you"], ["marlow", "Boat leaves at nine, bring a jacket"],
    ["pico", "And sandwiches"], ["echo", "sandwiches"], ["iris", "I'll take pictures of the terns"],
    ["marlow", "They are back already?"], ["iris", "Since Tuesday. They came a long way"],
    ["pico", "**Seventy thousand** km a year, imagine"], ["marlow", "I get tired walking to the pier"], ["echo", "the pier"],
    ["iris", "Meet there?"], ["marlow", "Meet there."]
];
export const CHATTER: [BotName, string][] = [
    ["iris", "Look at that cloud"], ["marlow", "Which one?"], ["iris", "The one that looks like a teapot"], ["pico", "🎵"],
    ["echo", "a teapot"], ["marlow", "Tide is turning"], ["pico", "I can hear the bell of the buoy"],
    ["iris", "Somebody left a red umbrella on the pier"], ["marlow", "It has been there since spring"],
    ["echo", "since spring"], ["pico", "It's part of the family now ☂️"]
];
export const NOTES = [
    "High water in a while, low water a while after. That's how it goes.", "Seven boats out, seven boats back.",
    "The red buoy has a new coat of paint.", "A seal was seen near the pier. It didn't want to comment.",
    "Fresh fish at the end of the quay until there is none.", "The lighthouse keeper asks for a book, any book."
];

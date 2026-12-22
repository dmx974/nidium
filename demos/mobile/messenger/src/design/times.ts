/* Times, as they are written */

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November",
                "December"];
const DAY_MS = 86400000;
const zone = new Date().getTimezoneOffset() * 60000;
const two = (n: number): string => String(n).padStart(2, "0");

/* A number per day, without a Date per message */
export const dayOf = (at: number): number => Math.floor((at - zone) / DAY_MS);

export function clock(at: number): string {
    const date = new Date(at);
    return two(date.getHours()) + ":" + two(date.getMinutes());
}

export function dayName(at: number): string {
    const ago = dayOf(Date.now()) - dayOf(at), date = new Date(at);
    if (ago == 0) {
        return "Today";
    }
    if (ago == 1) {
        return "Yesterday";
    }
    if (ago > 0 && ago < 7) {
        return DAYS[date.getDay()];
    }
    const year = date.getFullYear();
    return `${MONTHS[date.getMonth()]} ${date.getDate()}${year == new Date().getFullYear() ? "" : ", " + year}`;
}

/* In the list of the chats */
export function shortTime(at: number): string {
    const ago = dayOf(Date.now()) - dayOf(at), date = new Date(at);
    return ago <= 0 ? clock(at)
        : ago < 7 ? DAYS[date.getDay()].slice(0, 3)
        : `${date.getDate()} ${MONTHS[date.getMonth()].slice(0, 3)}`;
}

export const duration = (seconds: number): string => Math.floor(seconds / 60) + ":" + two(Math.floor(seconds % 60));

export function lastSeen(at: number, now: number): string {
    const minutes = Math.floor((now - at) / 60000);
    if (!at) {
        return "last seen a while ago";
    }
    return minutes < 1 ? "last seen just now"
        : minutes < 60 ? `last seen ${minutes} min ago`
        : dayOf(at) == dayOf(now) ? "last seen at " + clock(at)
        : "last seen " + dayName(at).toLowerCase();
}

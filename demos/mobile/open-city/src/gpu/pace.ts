/*
 * Which refreshes of the display are drawn. A display of 120 Hz shows a frame that takes 9 to 16 ms after one refresh, then
 * after three: fewer pictures a second at even times look smoother. So a period is chosen, 120 a second when they can be
 * had, else 60, else 40, and what comes earlier is left out.
 */

/* Milliseconds from a picture to the next: 120, 60 and 40 a second */
const PERIODS = [1000 / 120, 1000 / 60, 1000 / 40] as const;
export const SIXTY = PERIODS[1], FASTEST = PERIODS[0];
/* The share of the pictures of a stretch that are late when a longer period is taken, from each one: 90 uneven pictures a
 * second look worse than 60 even ones, 50 look better than 40. And when a shorter one can be tried */
const MISSED = [0.2, 0.5, 1] as const, KEPT = 0.04;
/* Milliseconds before a shorter period is tried, twice as long each time it didn't hold; how soon after a try it's one that failed */
const FIRST_WAIT = 2500, LONGEST_WAIT = 160000, HELD = 10000;
/* A refresh comes a little early or late */
const HALF_REFRESH = 4.2;
const FAST_DISPLAY = 10;

export class Pace {
    private index = 0;
    private seen = 0;
    private shown = 0;
    /* The display was seen to refresh more than 60 times a second */
    private fast = false;
    private most = 0;
    private tried = -HELD;
    private retry = 0;
    private hold = FIRST_WAIT;

    /* 60 pictures a second at most, for who wants the battery to last */
    set calm(calm: boolean) {
        this.most = calm ? 1 : 0;
        this.index = Math.max(this.index, this.most);
        this.retry = 0;
    }

    get period(): number { return PERIODS[this.fast ? this.index : Math.max(1, this.index)]; }

    /* Whether the refresh at this time (milliseconds) shows a new picture */
    due(now: number): boolean {
        const since = now - this.seen;
        if (since > 4 && since < FAST_DISPLAY) this.fast = true;
        this.seen = now;
        if (now >= this.shown && now - this.shown < this.period - HALF_REFRESH) return false;
        this.shown = now;
        return true;
    }

    /* late: the share of the pictures of the last stretch that came after their time; clock: now. True when the period changed */
    judge(late: number, clock: number): boolean {
        const { index } = this;
        if (late > MISSED[index] && index < (this.fast ? 2 : 1)) {
            this.hold = clock - this.tried < HELD ? Math.min(LONGEST_WAIT, this.hold * 2) : FIRST_WAIT;
            this.retry = clock + this.hold;
            this.index++;
        } else if (index > (this.fast ? this.most : 1) && clock > this.retry && late < KEPT) {
            this.tried = clock;
            this.index--;
        }
        return this.index != index;
    }
}

/* The requests that have an answer: each one has a number, and its answer has the same */

import type { Answer, Question, Request } from "../protocol/types.ts";

export type AnswerTo<T extends Question["t"]> =
    Extract<Answer, { t: T extends "search" ? "found" : T extends "who" | "pair" | "devices" ? T : "created" }>;

interface Waiting {
    resolve(answer: Answer): void;
    reject(error: Error): void;
}

const ANSWER_MS = 10000;

export class Questions {
    private readonly waiting = new Map<number, Waiting>();
    private next = 1;

    constructor(private readonly request: (request: Request) => void) {}

    ask<T extends Question["t"]>(question: Extract<Question, { t: T }>): Promise<AnswerTo<T>> {
        return new Promise((resolve, reject) => {
            const q = this.next++;
            this.waiting.set(q, { resolve: resolve as Waiting["resolve"], reject });
            this.request({ ...question, q } as Request);
            setTimeout(() => this.reject(q, "no answer"), ANSWER_MS);
        });
    }

    resolve(answer: Answer): void {
        this.waiting.get(answer.q)?.resolve(answer);
        this.waiting.delete(answer.q);
    }

    /* False when |q| isn't a question that waits */
    reject(q: number | undefined, why: string): boolean {
        const waiting = this.waiting.get(q || 0);
        waiting?.reject(new Error(why));
        return this.waiting.delete(q || 0);
    }

    rejectAll(why: string): void {
        for (const q of [...this.waiting.keys()]) {
            this.reject(q, why);
        }
    }
}

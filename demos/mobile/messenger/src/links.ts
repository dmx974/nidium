/*
    The links the system gives to the application: the QR code of another device, read by the camera of the phone. A link can
    come from anywhere, so nothing is done before the person said yes.
*/

import { readLink, type Invitation } from "./net/linking.ts";
import type { Session } from "./session.ts";
import type { AppStore } from "./store.ts";

export function followLinks(session: Session, store: AppStore): void {
    const take = (): void => {
        const invitation = readLink(window.openedURL);
        if (invitation) {
            window.openedURL = "";
            void answer(invitation, session, store);
        }
    };
    window.on("openurl", take);
    take();
}

async function answer(invitation: Invitation, session: Session, store: AppStore): Promise<void> {
    const instead = store.mode == "server" ? ` It takes the place of ${store.nick} here.` : "";
    const yes = await UI.dialog({
        title: "Link this device?",
        description: `It will show the account and the chats of whoever shows this code, on ${invitation.servers[0]}.${instead}`,
        actions: [{ label: "Cancel", variant: "outline" }, { label: "Link", value: true }]
    }).result;
    if (yes) {
        await tryToLink(invitation, session);
    }
}

/* The first time, a phone asks whether the application can use the network: the link has to be tried again then */
async function tryToLink(invitation: Invitation, session: Session): Promise<void> {
    try {
        await session.link(invitation);
    } catch (e) {
        const again = await UI.dialog({
            title: "Not linked", description: (e as Error).message,
            actions: [{ label: "Cancel", variant: "outline" }, { label: "Try again", value: true }]
        }).result;
        if (again) {
            await tryToLink(invitation, session);
        }
    }
}

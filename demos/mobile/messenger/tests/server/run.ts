/*
    The protocol, end to end: a real server, clients that are the one of the application, a server that is killed
    (kill -9) in the middle and started again, and clients that send rubbish.

        sh tests/run.sh          (macOS, Linux; from the folder of the demo)

    run.sh starts and stops the server; this script asks it to with a line on stdout: @kill, @start.
*/

import { failed, ok, open, until, type Crew } from "./harness.ts";
import { testHostile } from "./hostile.ts";
import { testLinking } from "./linking.ts";
import { testRestart } from "./restart.ts";
import { testFiles } from "./sending-files.ts";
import { testDirect, testGroups } from "./talking.ts";

async function run(): Promise<void> {
    const crew: Crew = { ada: open("Ada"), ben: open("Ben"), cleo: open("Cleo") };
    ok("three clients connect", await until(() => crew.ada.online && crew.ben.online && crew.cleo.online));

    const { a, b } = await testDirect(crew);
    const photo = await testFiles(crew, a, b);
    const group = await testGroups(crew, a);
    await testLinking(crew);
    await testRestart(crew, group);

    crew.ben.files.forget(photo.id);
    ok("the picture survived the restart",
        await until(() => crew.ben.files.get(photo.id)) && crew.ben.files.get(photo.id)?.byteLength == photo.size);

    await testHostile(a.id, photo.id);
    ok("the server is still there for the others", (await crew.ada.ask({ t: "who", text: "be" })).people.length == 1);

    const haul = [...crew.ada.chats.values()].find((chat) => chat.title == "The long haul");
    if (haul) {
        crew.ada.readPage(haul, 50000);
        ok("a page in the middle of 100 000 messages", await until(() => haul.messages.has(50000)));
    }
}

run().catch((e: Error) => ok(e.message + "\n" + e.stack, false)).then(() => {
    console.log(failed() ? "TEST FAIL " + failed() : "TEST PASS");
    process.exit(failed() ? 1 : 0);
});

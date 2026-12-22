/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

import OS, { platform } from "OS";

Tests.register("OS.platform", function() {
    Assert.equal(typeof OS.platform, "string", "OS.platform should be a string");
    Assert.notEqual(OS.platform, "unknown", "OS.platform should not be \"unknown\"");

    Assert.equal(platform, OS.platform, "The properties of a native module are exports too");

    console.log(OS.platform);
});

Tests.register("OS.stats returns counters for the current process", function() {
    const os = require("OS");
    const a = os.stats(), b = os.stats();
    Assert(a.pid > 0 && a.pid === b.pid, "process identifier");
    Assert(a.cores >= 0, "logical cores");
    Assert(a.processMs >= 0 && b.processMs >= a.processMs, "CPU time is cumulative");
    if (a.totalBytes) Assert(a.totalBytes > 0, "host memory in bytes");
});

Tests.register("OS.addresses gives what another device connects to", function() {
    const list = OS.addresses();
    Assert(Array.isArray(list), "an array, empty without a network");
    for (const address of list) {
        Assert(/^\d{1,3}(\.\d{1,3}){3}$/.test(address), "an IPv4 address");
        Assert(!address.startsWith("127.") && !address.startsWith("169.254."), "one the others can reach");
    }
    Assert.equal(new Set(list).size, list.length, "each one once");
});

Tests.register("OS.language", function() {
    Assert.equal(typeof OS.language, "string", "OS.language should be a string");

    console.log(OS.language);
});

/*
    A file the user chooses in window.openFileDialog() can be read by the application, that file only : not its
    directory, nor the other files of it. simulateFileDialog() gives the choice without showing the dialog.
    README.md and CLAUDE.md of the root of the sources are out of the directory of the tests.
*/
function OSReadable(path) {
    try {
        var data = File.readSync(path, { encoding: "utf8" });
        return data !== null && data !== undefined && String(data).length > 0;
    } catch (e) {
        return false;
    }
}

Tests.registerAsync("OS a file chosen in openFileDialog() can be read, only that one", function(next) {
    Assert.strictEqual(OSReadable("../../README.md"), false, "out of the application before it's chosen");

    var called = false;
    window.simulateFileDialog(["../../README.md"]);
    window.openFileDialog(null, function(files) {
        called = true;
        Assert.equal(files.length, 1, "one file chosen");
        var name = files[0].filename;
        Assert(/README\.md$/.test(name), "the File of the choice : " + name);
        Assert.strictEqual(OSReadable(name), true, "the chosen file can be read : " + name);
        Assert.strictEqual(OSReadable("../../README.md"), true, "by any path that leads to it");
        Assert.strictEqual(OSReadable("../../CLAUDE.md"), false, "not the other files of its directory");

        // Cancelled : nothing chosen
        window.simulateFileDialog(null);
        window.openFileDialog(["txt"], function(none) {
            Assert.equal(none.length, 0, "a cancelled dialog gives no file");
            next();
        });
    });
    Assert(called, "the simulated choice is given at once, as the dialog gives it");
}, 3000);

/*
    The notice of the assets an application downloads apart (require("AssetNotice")) gives the
    command of the platform it runs on. OS.platform is "windows" there : the module compared it
    with another name, and showed and copied "sh install.sh" for a Command Prompt.
*/
Tests.register("OS the notice of missing assets gives the command of the platform", function() {
    const AssetNotice = require("AssetNotice");

    const missing = AssetNotice.missing(["no/such/file.bin", ["no/such/file.bin", "unittests.nml"]]);
    Assert.equal(missing.length, 1, "a file that is at one of its places isn't missing");
    Assert.equal(missing[0], "no/such/file.bin", "what is missing is named by its first place");

    const line = AssetNotice.command({ folder: "/apps/demo/" });

    if (OS.platform == "windows") {
        Assert.equal(line, 'cd /d "\\apps\\demo" && install.bat', "the command of a Command Prompt");
    } else {
        Assert.equal(line, 'cd "/apps/demo" && sh install.sh', "the command of a shell");
    }

    Assert.strictEqual(AssetNotice.check({ name: "The tests", files: ["unittests.nml"] }), true,
                       "nothing is missing");
    Assert.strictEqual(AssetNotice.shown, false, "and nothing is shown");

    try {
        Assert.strictEqual(AssetNotice.check({ name: "The tests", files: ["no/such/file.bin"], timeout: 0 }),
                           false, "a file is missing");
        Assert.strictEqual(AssetNotice.shown, true, "the notice is over the application");
    } finally {
        AssetNotice.close();
    }

    Assert.strictEqual(AssetNotice.shown, false, "close() takes the notice out");
});

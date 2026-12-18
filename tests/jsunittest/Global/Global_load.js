/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// load() runs a classic script in the global scope
Tests.register("Global.load",  function() {
	load('Global/dummy.js');
	Assert.equal(dummyFilename(), __dirname + 'dummy.js');
});

// Global/dummy_symlink.js is a symbolic link to dummy.js. Git writes it as a file that has
// the name of its target when it isn't allowed to make links (Windows, core.symlinks) :
// said here, load() would only say that "dummy" isn't defined
function assertSymlink() {
    var file = new File(__dirname + "dummy_symlink.js", { encoding: "utf8" });
    file.openSync("r");
    var content = file.readSync();
    file.closeSync();

    Assert(("" + content).trim() != "dummy.js",
        "Global/dummy_symlink.js isn't a symbolic link in this checkout : "
        + "git config core.symlinks true, delete the file and check it out again "
        + "(on Windows, links need the developer mode)");
}

Tests.register("Global.load symlink",  function() {
	assertSymlink();
	load('Global/dummy_symlink.js');
	Assert.equal(dummyFilename(), __dirname + 'dummy_symlink.js');
});

Tests.registerAsync("Global.import (utf8)", function(next) {
    import("./utf8-module.js").then(function(m) {
        Assert.strictEqual(m.default, "héllo → \u{1F419}");
        next();
    });
});

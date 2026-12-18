/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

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

Tests.register("Global.require",  function() {
	assertSymlink();
	var module = require('./dummy_symlink.js');
    // Require performs a "realpath()" operation on the symlink
    // So the expected filename returned is the symlinked file 
	Assert.equal(module.dummyFilename(), __dirname + 'dummy.js');

});

Tests.register("Global.require (utf8)", function() {
    Assert.strictEqual(require('./utf8.js'), "h\u00e9llo \u2192 \u{1F419}");
});

Tests.register("Global.require (module overwritten)", function() {
    Assert.strictEqual(require('./overwritten_module.js'), undefined);
});

Tests.register("Global.require (a name from two directories)", function() {
    load('Global/sub/caller.js');

    // Twice : the second time, both are known
    for (var i = 0; i < 2; i++) {
        Assert.strictEqual(require('./which.js'), "Global");
        Assert.strictEqual(subRequire(), "Global/sub");
    }
});

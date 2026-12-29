/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

import OS from "OS";

Tests.register("process.setOwner (invalid calls)", function() {
    try {
        process.setOwner();
    } catch (e) {
        Assert(("" + e).indexOf("TypeError") == 0);
    }

    try {
        process.setOwner("foobar1337");
    } catch(e) {
        Assert(("" + e).indexOf("Error") == 0);
    }

    // Somebody else, who always exists : root, or on Windows the administrator of the
    // machine, which is the id 500 whatever its name is
    var other = OS.platform == "windows" ? 500 : "root";
    var owner = process.getOwner();
    if (owner.uid != 0 && owner.uid !== other) {
        var error = null;
        try {
            process.setOwner(other);
        } catch(e) {
            error = e;
        }
        Assert(error !== null, "Becoming another user must throw");
        Assert(("" + error).indexOf("Operation not permitted") != -1, "" + error);
        Assert.equal(process.getOwner().uid, owner.uid);
    }

    // A group that isn't a text (it was read as one, whatever it was)
    if (owner.user !== null) {
        Assert.throws(function() {
            process.setOwner(owner.uid, { toString: function() { throw new TypeError("no text"); } });
        }, TypeError);
    }
});

Tests.register("process.setOwner(uid, gid)/getOwner", function() {
    var owner = process.getOwner();

    if (owner.uid == 0) {
        console.log("Setting owner with uid & gid = 1000");
        process.setOwner(1000, 1000);

        Assert.equal(process.getOwner().uid, 1000);
        Assert.equal(process.getOwner().gid, 1000);
    } else if (owner.user === null || owner.group === null) {
        // Ids the system doesn't know (the simulator of iOS runs as the user of the Mac) : nobody to become
        Assert.throws(function() { process.setOwner(owner.uid, owner.gid); });
    } else {
        console.log("Setting same user (non root caller)");

        process.setOwner(owner.uid, owner.gid);

        Assert.equal(process.getOwner().uid, owner.uid);
        Assert.equal(process.getOwner().gid, owner.gid);
    }
});

Tests.register("process.setOwner(user, group)/getOwner", function() {
    var owner = process.getOwner();

    if (owner.user === null || owner.group === null) {
        // Ids the system has no name for (the simulator of iOS runs as the user of the Mac)
        Assert(owner.uid >= 0 && owner.gid >= 0);
        return;
    }

    process.setOwner(owner.user, owner.group);

    Assert.equal(process.getOwner().user, owner.user);
    Assert.equal(process.getOwner().group, owner.group);
});

Tests.register("process.cwd", function() {
    Assert.equal(global.__dirname.substr(0, global.__dirname.length -8), process.cwd());
});

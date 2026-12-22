/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

import DB from "DB";

Tests.register("DB", function() {
    var db = new DB("private://tests");
    db.close();
});

Tests.register("DB.close", function() {
    var db = new DB("private://tests");

    db.close();

    // Once the DB is closed, operations on the db should throw an error
    Assert.throws(function() {
        db.set("foo", "bar");
    });

    Assert.throws(function() {
        db.get("foo");
    });

    Assert.throws(function() {
        db.delete("foo");
    });
});

Tests.register("DB.set/get(string)", function() {
    var db = new DB("private://tests");

    db.set("foo", "bar");

    Assert(db.get("foo") == "bar");

    db.close();
});

Tests.register("DB.set/get(object)", function() {
    var db = new DB("private://tests");

    db.set("foo", {"foo":"bar"});

    Assert(db.get("foo").foo == "bar");

    db.close();
});

Tests.register("DB.delete", function() {
    var db = new DB("private://tests");

    db.set("fooDel", "bar");
    Assert(db.get("fooDel") == "bar");

    db.delete("fooDel");
    Assert(db.get("fooDel") == undefined);

    db.close();
});

Tests.register("DB opened twice is the same database", function() {
    var first = new DB("private://tests"), second = new DB("private://tests");

    first.set("shared", "one");
    Assert.strictEqual(second.get("shared"), "one", "what one writes the other reads");
    first.close();
    second.set("shared", "two");
    Assert.strictEqual(second.get("shared"), "two", "still open for the second");
    second.close();

    var again = new DB("private://tests");
    Assert.strictEqual(again.get("shared"), "two");
    again.close();
});

Tests.register("DB.drop", function() {
    var db = new DB("private://tests");

    db.drop();

    Assert.throws(function() {
        db.get("foo");
    });

    db.close(); // noop
});

/* private:// is a scheme of the frontend, as this suite */
Tests.register("File, a new directory of private://", function() {
    const path = "private://made/by/a-test.txt", file = new File(path, { encoding: "utf-8" });

    file.openSync("w+");
    file.writeSync("here");
    file.closeSync();
    Assert.strictEqual(File.readSync(path, { encoding: "utf-8" }), "here");
    new File("private://made").rmrf();
    Assert.strictEqual(File.statSync(path), null);
});

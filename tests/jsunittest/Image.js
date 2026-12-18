/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

Tests.registerAsync("Image.src", function(next) {
    var img = new Image();
    Assert(img.width == 0);
    Assert(img.height == 0);
    Assert(img.src == "");

    img.addEventListener("load", function() {
        // XXX : Should be tested in another test ?
        Assert(this.width == 32);
        Assert(this.height == 32);
        //Assert(this.src != "");

        next();
    });

    img.addEventListener("error", function(ev) {
        throw new Error("Error happened during image loading : " + ev.error);
    });

    img.src = HTTP_TEST_URL + "/image";
}, 2000);

Tests.registerAsync("Image.src (onload property)", function(next) {
    var img = new Image();

    img.onload = function() {
        next();
    };

    img.onerror = function(ev) {
        throw new Error("Error happened during image loading : " + ev.error);
    };

    img.src = HTTP_TEST_URL + "/image";
}, 2000);

Tests.registerAsync("Image.src (non existent file)", function(next) {
    var img = new Image();

    img.addEventListener("load", function() {
        throw new Error("Got load event but image loaded is invalid");
    });

    img.addEventListener("error", function(ev) {
        next();
    });

    img.src = HTTP_TEST_URL + "/this_file_does_not_exists.png";
}, 2000);

Tests.registerAsync("Image.src (invalid file)", function(next) {
    var img = new Image();

    img.addEventListener("load", function() {
        throw new Error("Got load event but image loaded is invalid");
    });

    img.addEventListener("error", function(ev) {
        next();
    });

    img.src = HTTP_TEST_URL + "/hello";
}, 2000);

// A BMP of |width| x |height| pixels of one color [r, g, b], |offset| bytes into its ArrayBuffer
function solidBMP(width, height, rgb, offset) {
    var stride = (width * 3 + 3) & ~3, size = 54 + stride * height;
    var bmp = new DataView(new ArrayBuffer(offset + size), offset, size);
    bmp.setUint16(0, 0x424D);
    bmp.setUint32(2, size, true);
    bmp.setUint32(10, 54, true);
    bmp.setUint32(14, 40, true);
    bmp.setInt32(18, width, true);
    bmp.setInt32(22, height, true);
    bmp.setUint16(26, 1, true);
    bmp.setUint16(28, 24, true);
    for (var y = 0; y < height; y++) {
        for (var x = 0; x < width; x++) {
            for (var c = 0; c < 3; c++) {
                bmp.setUint8(54 + y * stride + x * 3 + c, rgb[2 - c]);
            }
        }
    }
    return bmp;
}

Tests.registerAsync("Image.src (ArrayBuffer)", function(next) {
    var img = new Image();
    var sync = true;

    img.onload = function() {
        Assert(!sync, "load is fired after src is set, not during");
        Assert.equal(img.width, 5);
        Assert.equal(img.height, 3);

        var canvas = new Canvas(5, 3);
        var ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        // In device pixels: (2, 1) is in the image whatever the ratio
        var px = Array.from(ctx.getImageData(2, 1, 1, 1).data);
        [20, 140, 250, 255].forEach(function(v, i) {
            Assert(Math.abs(px[i] - v) <= 3, "the color of the bytes, got " + px);
        });
        next();
    };
    img.onerror = function(ev) {
        throw new Error("Failed to decode the bytes : " + ev.error);
    };

    img.src = solidBMP(5, 3, [20, 140, 250], 0).buffer;
    sync = false;
}, 2000);

Tests.registerAsync("Image.src (typed array with an offset)", function(next) {
    var img = new Image();
    var bmp = solidBMP(4, 2, [200, 10, 10], 7);

    img.onload = function() {
        Assert.equal(img.width, 4);
        Assert.equal(img.height, 2);
        next();
    };
    img.onerror = function(ev) {
        throw new Error("Failed to decode the bytes : " + ev.error);
    };

    img.src = new Uint8Array(bmp.buffer, bmp.byteOffset, bmp.byteLength);
}, 2000);

Tests.registerAsync("Image.src (invalid bytes)", function(next) {
    var img = new Image();

    img.onload = function() {
        throw new Error("Got load event but the bytes aren't an image");
    };
    img.onerror = function(ev) {
        Assert.equal(img.width, 0);
        next();
    };

    img.src = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
}, 2000);

Tests.registerAsync("Image.src (bytes replace a pending load)", function(next) {
    var img = new Image();
    var loads = 0;

    img.onload = function() {
        loads++;
        Assert.equal(img.width, 2, "only the last src is loaded");
        setTimeout(function() {
            Assert.equal(loads, 1);
            next();
        }, 100);
    };
    img.onerror = function(ev) {
        throw new Error("Error happened during image loading : " + ev.error);
    };

    img.src = solidBMP(9, 9, [0, 0, 0], 0).buffer;
    img.src = solidBMP(2, 2, [0, 0, 0], 0);
}, 2000);

/*
    The pixels of the images that load are decoded and kept (a budget of 256 MB for the process):
    the ones that don't fit stay lazy, decoded by their first draw. 20 images of 2000 x 2000 are
    more than the budget : all of them load and draw the same.
*/
Tests.registerAsync("Image.src (more pictures than the budget of decoded pixels)", function(next) {
    var side = 2000, count = 20;
    var bmp = solidBMP(1, 1, [30, 90, 200], 0);
    var big = new Uint8Array(54 + side * side * 3);
    var stride = side * 3;

    big.set(new Uint8Array(bmp.buffer, bmp.byteOffset, 54));
    new DataView(big.buffer).setUint32(2, big.length, true);
    new DataView(big.buffer).setInt32(18, side, true);
    new DataView(big.buffer).setInt32(22, side, true);
    for (var c = 0; c < 3; c++) {
        // Every third byte, from the one of the channel : B, G, R in the file
        var v = [200, 90, 30][c];
        for (var i = 54 + c; i < big.length; i += 3) big[i] = v;
    }

    var imgs = [], loaded = 0;
    var canvas = new Canvas(8, 8);
    var ctx = canvas.getContext("2d");

    function check() {
        imgs.forEach(function(img, n) {
            ctx.clearRect(0, 0, 8, 8);
            ctx.drawImage(img, 0, 0, 8, 8);
            var px = Array.from(ctx.getImageData(4, 4, 1, 1).data);
            [30, 90, 200, 255].forEach(function(want, i) {
                Assert(Math.abs(px[i] - want) <= 3, "image " + n + " drawn, got " + px);
            });
        });
        next();
    }

    for (var n = 0; n < count; n++) {
        var img = new Image();

        img.onload = function() {
            Assert.equal(this.width, side);
            if (++loaded == count) check();
        };
        img.onerror = function(ev) {
            throw new Error("Failed to decode the bytes : " + ev.error);
        };
        imgs.push(img);
        img.src = big;
    }
}, 20000);

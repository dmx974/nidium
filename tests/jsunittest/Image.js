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

/*
    The <img> element shares one Image per URL: what is shared must follow
    the file (rewritten, appearing later) and a src set again reloads.
*/
(function() {
    var Elements = require("Elements");
    var PATH = "Image_cache_test.png";

    function png(width, height) {
        var url = new Canvas(width, height);
        // A file of this size in pixels, whatever the display has per point
        url.setSurfaceSize(width, height);
        var ctx = url.getContext("2d");
        ctx.fillStyle = "red";
        ctx.fillRect(0, 0, width, height);
        var data = url.toDataURL();
        var binary = atob(data.slice(22)), bytes = new Uint8Array(binary.length);

        for (var i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }

        return bytes;
    }

    function write(width, height) {
        var f = new File(PATH);

        f.openSync("w+");
        f.writeSync(png(width, height).buffer);
        f.closeSync();
    }

    function remove() {
        try { new File(PATH).rm(); } catch (e) {}
    }

    function shown(src, fn) {
        var el = new Elements.img({ src: src });
        var tries = 0;

        (function wait() {
            if (el._loaded || tries++ > 100) return fn(el);
            setTimeout(wait, 10);
        })();

        return el;
    }

    Tests.registerAsync("Elements.img (a file rewritten is shown again)", function(next) {
        remove();
        write(12, 8);

        shown(PATH, function(first) {
            Assert.equal(first._img.width + "x" + first._img.height, "12x8");

            setTimeout(function() {
                write(20, 10);

                shown(PATH, function(second) {
                    remove();
                    Assert.equal(second._img.width + "x" + second._img.height, "20x10",
                        "A new element reads the file as it is now");
                    next();
                });
            }, 20);
        });
    }, 5000);

    Tests.registerAsync("Elements.img (the same src set again reloads)", function(next) {
        remove();
        write(12, 8);

        var el = shown(PATH, function(el) {
            var before = el._img;

            el.src = PATH;
            Assert(el._img !== before, "Another Image");

            var tries = 0;
            (function wait() {
                if (el._loaded || tries++ > 100) {
                    remove();
                    Assert(el._loaded, "Loaded again");
                    next();
                    return;
                }
                setTimeout(wait, 10);
            })();
        });
    }, 5000);

    Tests.registerAsync("Elements.img (a src given later takes the Image that is shared)", function(next) {
        remove();
        write(12, 8);

        shown(PATH, function(first) {
            var later = new Elements.img({});

            later.src = PATH;
            remove();
            Assert(later._img === first._img, "The Image of the element that shows the same file");
            next();
        });
    }, 5000);

    Tests.registerAsync("Elements.img (a file that failed loads once it exists)", function(next) {
        remove();

        var first = new Elements.img({ src: PATH });

        setTimeout(function() {
            Assert(!first._loaded, "Nothing to show yet");
            write(12, 8);

            shown(PATH, function(second) {
                remove();
                Assert(second._loaded, "Shown once the file is there");
                Assert.equal(second._img.width, 12);
                next();
            });
        }, 300);
    }, 5000);
})();

Tests.registerAsync("Image.src = null gives the pixels back", function(next) {
    const bytes = File.readSync("images/colors.png"), img = new Image();
    let loads = 0;
    img.onload = function() {
        if (++loads > 1) {
            Assert(img.width > 0, "the image is loaded again");
            next();
            return;
        }
        const width = img.width;
        Assert(width > 0, "the image is loaded");
        img.src = null;
        Assert(!img.width, "nothing is left of it");
        /* One that is being decoded is dropped: only the next one fires */
        img.src = bytes;
        img.src = null;
        setTimeout(function() {
            Assert.equal(loads, 1, "what was dropped fired nothing");
            img.src = bytes;
        }, 200);
    };
    img.src = bytes;
}, 5000);

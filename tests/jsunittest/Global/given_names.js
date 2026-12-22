/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// What a CommonJS file is given, and what it finds after that
module.exports = {
    same: this.exports === exports && this.module === module && this.require === require,
    id: typeof module.id,
    replaced: (function() { exports = null; return module.exports !== null; })(),
    globals(count) {
        let sum = 0;

        for (let i = 0; i < count; i++) {
            sum += Math.max(i, Math.PI) + Number.MAX_SAFE_INTEGER % 2;
        }

        return sum;
    }
};

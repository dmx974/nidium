/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// A file that declares one of the names it's given : they aren't arguments for this one
const require = 1;
let exports = 2;

this.module.exports = { require, exports, id: typeof module.id };

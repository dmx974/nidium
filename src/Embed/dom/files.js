/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The files of the application, between the paths nidium opens them by and
    the file: URLs the document names them with. A path of Windows starts
    with its drive ("C:/dir/file") : taken for a URL its drive is a scheme,
    which is written back in lower case, and in a file: URL it comes after a
    slash ("file:///C:/dir/file", whose path is "/C:/dir/file").
*/

const DRIVE = /^[A-Za-z]:[\\/]/;

/* The file: URL of an absolute path, null for anything else */
function fileURL(path) {
    if (DRIVE.test(path)) {
        return URL.parse("file:///" + path.replace(/\\/g, "/"));
    }

    return path.startsWith("/") ? URL.parse("file://" + path) : null;
}

/* The path of the file a file: URL (a URL object) names */
function filePath(url) {
    const path = decodeURIComponent(url.pathname);

    return DRIVE.test(path.slice(1)) ? path.slice(1) : path;
}

export { fileURL, filePath };

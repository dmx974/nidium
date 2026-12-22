/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The pictures of a list: from the servers the measure gives (--servers=<ports>), else from the files */

import { textOption } from "../../../shared/options.js";
import { COUNT, productFrom } from "../../shared/catalog.js";
import { PictureLoader, type Opened } from "../../shared/picture-loader.js";
import { LISTS, ROW } from "../../shared/theme.js";
import { Watch } from "../../shared/watch.js";

const servers = textOption("servers", "").split(",").filter(Boolean);

/* Its pixels are ready when it says so: they were decoded by another thread */
function open(url: string): Opened<Image> {
    const image = new Image();
    const ready = new Promise<Image>((resolve, reject) => {
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error(url));
    });
    image.src = url;
    return { ready, close: () => { image.src = null; } };
}

export function usePictures(lane: number, shown: (index: number, picture: Image) => void) {
    const pictures = new PictureLoader<Image>({
        open, shown,
        urlOf: (index) => {
            const { picture } = productFrom(LISTS[lane]!.from, index);
            return servers[lane] ? `http://127.0.0.1:${servers[lane]}/picture/${lane}-${index}-${picture}.jpg` : `../pictures/jpg/${picture}.jpg`;
        }
    });
    return { pictures, watch: new Watch(pictures, ROW, COUNT) };
}

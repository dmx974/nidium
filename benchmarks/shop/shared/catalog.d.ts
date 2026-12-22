/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

export interface Product {
    readonly index: number;
    readonly title: string;
    readonly maker: string;
    readonly description: string;
    readonly price: string;
    /** Empty without a discount */
    readonly before: string;
    readonly off: string;
    /** Out of 10 */
    readonly stars: number;
    readonly reviews: string;
    readonly likes: number;
    readonly delivery: string;
    readonly stock: string;
    readonly low: boolean;
    readonly reference: string;
    /** Indices in COLORS */
    readonly swatches: readonly number[];
    readonly color: number;
    /** The number of its picture, under PICTURES */
    readonly picture: number;
}

export type Rgb = readonly [number, number, number];

export const COUNT: number;
export const COLORS: readonly { readonly name: string; readonly rgb: Rgb }[];
export const PICTURES: number;

export function product(index: number): Product;
/** The product of a row of a list that starts at the product |from| */
export function productFrom(from: number, row: number): Product;
/** 1,234,567 */
export function grouped(value: number): string;

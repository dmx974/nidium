# A shop of two million products

One reusable list, three times on the screen, each one over the whole shop: a picture, a name, a description, a price, the stars, the stock, like, share and cart. A lamp moves over it: a slider, or the clock while it's measured. The relief of the cards, the chips and the buttons is made of shadows that follow it.

`nidium/` is written with the reactive platform (TypeScript, a store, a `.nts` page, the virtual list of the UI kit). `html/` is the same page for Chrome, without a framework.

## Installation

[Set up Nidium](../../docs/en/guide/getting-started/installing.md) once, then run the installer [of the benchmarks](../README.md) from the folder above: `install.bat` in Windows Command Prompt, `sh install.sh` on macOS and Linux. It draws the pictures of the products (`pictures/make.js`), which aren't in the repository. Without them the application says so.

## Run

From the folder above, on Windows, macOS or Linux:

```sh
node run.js --bench=shop
```

This starts the servers of the pictures too. A picture takes 25 ms to come, as from a server that is close; `--latency=80` makes it 80.

## How a list of two million rows works

- **Rows are used again.** Only the rows that are seen exist, plus a few around them. A row that leaves on one side comes back on the other with another product.
- **The products aren't in memory.** `shared/catalog.js` works out the product of a row from its number: what a server would answer, without its delay.
- **The place stays exact.** 240 million points are more than a layout counts exactly in 32 bits. Both versions place the rows around where the list is, not from its start.
- **The pictures are asked in the order they are needed** (`shared/picture-loader.js`, the same file in both versions). What the list shows now comes first, then what it's going to show, from its speed. What it left before the answer is cancelled, and nothing is asked for the rows it only flies over. Six requests at a time for each list, as a browser does for each server.
- **A row is never empty**: it has the color of its picture until the picture is there.

## What is measured

A journey of 5.5 seconds, by the clock so that the pictures have the same time to come whatever the frames are: reading, flinging, racing, going back, then a jump somewhere else. The table has the usual columns, and how many of the rows that were seen had their picture.

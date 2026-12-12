# Ledger, a spreadsheet starter

A spreadsheet of 100 000 rows by 26 columns (A to Z), built on the nidium UI kit. The whole grid is ONE canvas (`ui-ledger-grid`) that paints only the visible cells, so scrolling costs the same at row 1 and at row 90 000.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- Fixed row and column headers, wheel scrolling (shift or horizontal wheel for sideways), draggable scroll bars. The selected rows and columns light up in the headers.
- Click selects a cell, Shift+click or a drag selects a range, a click on a header selects the column or row (Shift extends), the corner selects all. Arrows (Shift extends), Tab, Shift+Tab, Enter, Page Up and Down, Home and End move. Typing edits in place (the formula bar mirrors it), F2 or a double click edits the existing content, Enter or Tab commits, Escape cancels, Delete clears.
- Formulas: `+ - * / ^ & %`, comparisons, `=SUM(A1:A10)`, `AVG`/`AVERAGE`, `MIN`, `MAX`, `COUNT`, `ABS`, `SQRT`, `ROUND`, `IF`, cell references (`$` makes one absolute when pasting). Errors show as `#CYCLE`, `#ERROR`, `#DIV/0!`, `#VALUE!` and `#NAME?` and propagate.
- Recalculation: a dependency graph (`rdeps`: cell to the cells that read it, plus the cells that hold a range). Editing a cell forgets the value of everything that depends on it, and values are computed again lazily, only for the cells that are drawn or read. A cycle is detected while evaluating (`busy` flag). Try B14 and B15 of the sample sheet.
- Toolbar: number formats (General, number, `$` currency, `%`), bold, fill colors, undo (also Ctrl+Z), and Chart. The status bar shows Sum, Average and Count of the selection.
- Column resize by dragging the edge of a header.
- Ctrl+C, Ctrl+X, Ctrl+V use the system clipboard (`document.setPasteBuffer()` / `getPasteBuffer()`) as tab separated text, one line per row, so cells can go to and come from other applications. A paste of what this app just copied keeps formats, fills and formulas (relative references shift like a real sheet); text from elsewhere is split on tabs and newlines.
- Chart: a `<ui-chart>` of the selected range in a `UI.sheet` panel (one series per column, up to 6 columns and 40 rows).
- State: the cells are in a sparse `Map` (key `row * 32 + column`) behind a `reactive()` store (`Ledger.store`: active cell, its content, the statistics, a revision counter), saved in the `DB` of nidium 500 ms after each change (name `ledger`; set `window.LEDGER_DB` before the assets to use another). Delete the `ledger/` folder to get the sample back; it is in `.gitignore`.

## Files

- `index.nml`: toolbar, formula bar, wiring, chart.
- `ledger.js`: formula compiler (tokenizer, recursive descent to closures), model, store, grid and fill swatches.

## Notes

- The grid has `get wantsTab()`, so Tab reaches it instead of moving the focus ring.
- The sample has 3 000 formula rows (`K = I * J`) and four `SUM`/`AVG`/`MAX`/`COUNT` over them, to show that ranges stay cheap.

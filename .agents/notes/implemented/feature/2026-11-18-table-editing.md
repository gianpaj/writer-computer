# Agent Note: Markdown table editing

Status: implemented — the source editor aligns columns and moves between cells

## Problem

An edit to one table cell can misalign the pipes in every row. Moving to
the next cell means navigating through padding and pipe characters.

## Decision

Use the Markdown parser's table and cell boundaries for the preview and
keyboard editing. Keep the source edit and its padding changes in one
CodeMirror transaction. Tab moves the selection between existing cells.

## Alternatives considered

- Add visual padding with decorations. The Markdown file would still have
  uneven columns when opened in another editor.
- Add an editable grid or a second editor. CodeMirror already handles text
  selection, editing and history for the source.

## Consequences

Editing one cell can update padding and separator dashes across its table.
A structural edit, file load or caret movement does not format the source.
Undo restores the source edit and its padding together.

# Markdown table editing

Writer reveals a table's Markdown when the selection enters it. Adjust the
source padding during a single-cell edit so its pipes line up as text grows
or shrinks. Compute column widths across the header, separator and body.
Preserve alignment colons, cell content, and the presence of outer pipes.
Show inline markup literally in source rows so its display width matches
the padding. The Insert Table command starts with aligned columns.

Keep the caret in the edited cell. Include padding changes in the same undo
step as the edit. Opening a table, moving the caret and loading a file do not
format its source.

Tab and Shift+Tab move through existing source cells in reading order and
skip the separator. Each key stops at its end of the table. Arrow keys and
ordinary Markdown editing are available for moving out or editing the table
structure.

Verify live growth, caret position and navigation with the full editor
playground. Test undo, escaped pipes, optional outer pipes and short rows
with the editor's CodeMirror extensions.

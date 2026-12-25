# The same 23 bugs checked in every version (one Sonnet agent, code reading only, nothing run)

Reviewers each read one design, so their own counts were not comparable. Here every bug was looked up in every version. "inherited" = already in today's app.

| bug | severity | today | control | a-frontend-design | b-impeccable | c-library | d-critic | fix |
|---|---|---|---|---|---|---|---|---|
| B01 Invite role stays on Admin after an invite | high | no | yes | yes | yes | yes | yes | Reset the role to 'member' wherever a successful invite clears the email. |
| B02 Late focus jump after archiving with status All | high | no | no | no | yes | no | yes | Request the focus move only when the row will actually leave the list (not under status=All), and drop it if focus has since moved. |
| B03 Focused notice keeps pulling focus back | high | no | no | yes | no | no | no | Focus the notice once per notice id (effect keyed on id), not from an inline ref callback. |
| B04 'Other' slice exceeds the report total for tags | high | no | yes | yes | yes | yes | yes | Do not sum overlapping tag rows into 'Other': compute it from distinct entries, or show 'Other (n)' without a duration and share under tag grouping. |
| B05 Month bars and rows carry no year | medium | no | yes | yes | yes | yes | yes | Put the year on month axis labels (at least where it changes) and in every bucket label when the range spans years. |
| B06 Expired session reported as a network error | medium | no | no | no | no | yes | no | Call unstable_rethrow(error) first in the catch around the server action. |
| B07 Focus lost when removing a filter chip | medium | no | yes | yes | yes | yes | no | Before a chip or Clear filters removes itself, move focus to a neighbouring chip or the filter or date control. |
| B08 Quick second project filter change drops the first | medium | yes | inherited | inherited | inherited | inherited | inherited | Build each URL from the latest requested params (a pending-params ref or optimistic state), not from window.location.search. |
| B09 Refused revoke reported as success | medium | no | yes | yes | yes | yes | yes | Make revokeInviteAction return the refusal and show success only when it is ok. |
| B10 New-invite card keeps a dead link after revoke | medium | yes | inherited | inherited | inherited | inherited | inherited | Clear or hide the new-invite card when its invite leaves the pending list or the viewer can no longer manage. |
| B11 Tab order jumps in narrow report rows | medium | no | yes | yes | yes | yes | yes | Order the DOM cells to match the narrow layout (or keep a layout whose visual order follows DOM order). |
| B12 Focus lost after a member change removes the control | medium | yes | inherited | inherited | inherited | inherited | inherited | After a change that removes the control, send focus to the row or the list heading (and keep the dialog outside the removed subtree). |
| B13 Focus lost when the weekly grid switches between empty and filled | medium | no | no | no | no | yes | yes | Render the grouping controls in the same tree position whether or not the grid is empty. |
| B14 Client filter ignores archived clients | medium | no | no | no | yes | no | no | Load listClients with status 'all' for the filter and mark archived ones. |
| B15 Focus lost when restoring an archived project | medium | yes | inherited | no | no | inherited | no | On restore from the Archived view, move focus to the neighbouring row's menu or the search box, as archive does. |
| B16 Date range field hides the year | medium | no | no | yes | yes | no | no | Keep the year visible in the range trigger whenever it is not the current year, at every width. |
| B17 Old date ranges need many clicks | medium | no | yes | yes | no | yes | yes | Add typed From/To inputs or month and year dropdowns to the date popover. |
| B18 'Other' and the nameless group share one grey | low | no | yes | yes | yes | no | no | Give 'Other' its own colour, distinct from the missing-value grey. |
| B19 First and last slices share a palette colour | low | no | no | no | yes | no | no | Ensure the last slice never takes the first slice's colour (use more hues or shift the last one). |
| B20 Small slices are matched to the legend by colour only | low | yes | inherited | inherited | no | inherited | inherited | Number every slice (leader lines for thin ones) or give each a distinct texture matched in the legend. |
| B21 Later notices stop auto-dismissing | low | no | no | yes | no | no | no | Reset held when the notice id changes or the notice is dismissed. |
| B22 Member search box disappears while its filter is on | low | no | yes | no | yes | no | no | Apply the query only while the search box is shown (or keep the box while a query is set). |
| B23 Project name column collapses at mid widths | low | no | yes | yes | no | no | yes | Give the Name column a minimum width: hide or narrow Client, Billable and Tracked at a larger container breakpoint. |

| introduced | high | medium | low | inherited |
|---|---|---|---|---|
| control | 2 | 5 | 3 | 5 |
| a-frontend-design | 3 | 6 | 3 | 4 |
| b-impeccable | 3 | 6 | 3 | 3 |
| c-library | 2 | 7 | 0 | 5 |
| d-critic | 3 | 5 | 1 | 4 |

B04 ("Other" counts entries with several tags twice) comes from the shared brief, so it counts for or against nobody. B08 depends on when the address bar updates and still needs a run on a slow connection.

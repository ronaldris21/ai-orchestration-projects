// What `$` becomes when an entry or draft gets a project (CLK-159): one function for the server's write and for the screen.

/**
 * `first` is the project picked on an entry or draft that had none, else null. Billable by default, it turns `$` on.
 * Nothing here turns `$` off: that takes the person's own click.
 */
export const billableWithProject = (current: boolean, first: { billableByDefault: boolean } | null): boolean => current || !!first?.billableByDefault;

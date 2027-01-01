/** What a time entry shows about its project: enough to draw the dot, the name and "· Client". */
export type ProjectRef = { id: string; name: string; color: string; clientName: string | null };

/** What a time entry shows about a tag. */
export type TagRef = { id: string; name: string };

/** What an edit does to an entry's tags, by id (CLK-433): the ones it does not name stay. */
export type TagChange = { add: string[]; remove: string[] };

/** A project the picker offers. Archived projects are never offered. */
export type ProjectOption = ProjectRef & { clientId: string | null; billableByDefault: boolean };

export type TagOption = TagRef;

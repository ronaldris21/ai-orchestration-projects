/** What a time entry shows about its project: enough to draw the dot, the name and "· Client". */
export type ProjectRef = { id: string; name: string; color: string; clientName: string | null };

/** What a time entry shows about a tag. */
export type TagRef = { id: string; name: string };

/** A project the picker offers. Archived projects are never offered. */
export type ProjectOption = ProjectRef & { clientId: string | null; billableByDefault: boolean };

export type TagOption = TagRef;

const UNRELEASED = "## [Unreleased]";

/** Returns the text below the heading of a version, without the heading. */
export function readNotes(changelog: string, version: string): string {
  const lines = changelog.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start === -1) throw new Error(`The changelog has no section for ${version}.`);
  const length = lines.slice(start + 1).findIndex((line) => line.startsWith("## ["));
  const end = length === -1 ? lines.length : start + 1 + length;
  const notes = lines.slice(start + 1, end).join("\n").trim();
  if (!notes) throw new Error(`The section for ${version} is empty.`);
  return notes;
}

/** Moves the unreleased changes to a section for the new version. */
export function release(changelog: string, version: string, day: string): string {
  if (changelog.includes(`## [${version}]`)) throw new Error(`${version} is already released.`);
  readNotes(changelog, "Unreleased");
  return changelog.replace(UNRELEASED, `${UNRELEASED}\n\n## [${version}] - ${day}`);
}

/** Refuses a tag that does not name the version of package.json. */
export function checkTag(tag: string | undefined, version: string): void {
  if (tag !== `v${version}`) throw new Error(`The tag ${String(tag)} is not the version ${version}.`);
}

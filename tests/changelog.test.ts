import { describe, expect, it } from "vitest";
import { checkTag, readNotes, release } from "../scripts/changelog";

const CHANGELOG = `# Changelog

## [Unreleased]

### Fixed

- A bug

## [0.1.0] - 2026-12-28

### Added

- The first version
`;

describe("readNotes", () => {
  it("returns only the section of the version", () => {
    expect(readNotes(CHANGELOG, "Unreleased")).toBe("### Fixed\n\n- A bug");
    expect(readNotes(CHANGELOG, "0.1.0")).toBe("### Added\n\n- The first version");
  });

  it("refuses an unknown version", () => {
    expect(() => readNotes(CHANGELOG, "0.1")).toThrow("no section");
  });
});

describe("release", () => {
  it("moves the unreleased changes to the new version", () => {
    const released = release(CHANGELOG, "0.1.1", "2026-12-30");
    expect(released).toContain("## [Unreleased]\n\n## [0.1.1] - 2026-12-30\n\n### Fixed\n\n- A bug\n");
    expect(readNotes(released, "0.1.0")).toBe(readNotes(CHANGELOG, "0.1.0"));
  });

  it("refuses a release without changes", () => {
    const released = release(CHANGELOG, "0.1.1", "2026-12-30");
    expect(() => release(released, "0.1.2", "2026-12-31")).toThrow("empty");
  });

  it("refuses a version that exists", () => {
    expect(() => release(CHANGELOG, "0.1.0", "2026-12-30")).toThrow("already released");
  });
});

describe("checkTag", () => {
  it("accepts only the tag of the version", () => {
    expect(() => checkTag("v0.2.0", "0.2.0")).not.toThrow();
    expect(() => checkTag("v999.0.0", "0.2.0")).toThrow("The tag v999.0.0 is not the version 0.2.0");
    expect(() => checkTag(undefined, "0.2.0")).toThrow("not the version");
  });
});

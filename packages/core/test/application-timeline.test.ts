import { describe, expect, it } from "vitest";
import {
  ADDABLE_EVENT_KINDS,
  applicationFor,
  applicationsNewestFirst,
  applicationStatus,
  JobRadarError,
  lastEventOn,
  withEventAdded,
  withEventChanged,
  withEventRemoved,
  withNotes,
  type Application,
  type PostingSnapshot,
} from "@job-radar/core";

const posting = (id: string): Omit<PostingSnapshot, "text"> => ({ id, sourceId: "fakeboard", source: "Fake Board", company: "Acme Widgets", title: "Platform Engineer", locations: ["Berlin"], workModel: "hybrid", remote: false });
const application = (appliedOn = "2026-12-01", id = "fakeboard:p1"): Application => applicationFor({ snapshot: posting(id), text: "Build the platform.", appliedOn });

const code = (action: () => unknown) => {
  try {
    action();
  } catch (error) {
    return error instanceof JobRadarError ? error.code : error;
  }
  return undefined;
};

describe("the status of an application", () => {
  it("is applied while nothing else happened", () => {
    expect(applicationStatus(application())).toBe("applied");
    expect(lastEventOn(application())).toBe("2026-12-01");
  });

  it("is the latest event, whatever order the events were added in", () => {
    const added = withEventAdded(withEventAdded(application(), { kind: "invitation", on: "2026-12-10" }), { kind: "acknowledged", on: "2026-12-03" });
    expect(added.events.map(({ kind }) => kind)).toEqual(["applied", "acknowledged", "invitation"]);
    expect(applicationStatus(added)).toBe("invitation");
    expect(lastEventOn(added)).toBe("2026-12-10");
  });

  it("is the event added last when two events fall on one day", () => {
    const added = withEventAdded(withEventAdded(application(), { kind: "interview", on: "2026-12-10" }), { kind: "rejection", on: "2026-12-10" });
    expect(applicationStatus(added)).toBe("rejection");
  });

  it("stays the latest event after one is removed", () => {
    const full = withEventAdded(withEventAdded(application(), { kind: "acknowledged", on: "2026-12-03" }), { kind: "rejection", on: "2026-12-09" });
    expect(applicationStatus(withEventRemoved(full, 2))).toBe("acknowledged");
  });
});

describe("the kinds a user can add", () => {
  it("leave out applied and no answer, which are the application itself and derived", () => {
    expect(ADDABLE_EVENT_KINDS).toEqual(["acknowledged", "invitation", "interview", "offer", "rejection"]);
    expect(code(() => withEventAdded(application(), { kind: "no-answer", on: "2026-12-05" }))).toBe("INVALID_APPLICATION");
  });
});

describe("editing the timeline", () => {
  it("accepts several interviews and orders them by day", () => {
    let current = application();
    current = withEventAdded(current, { kind: "interview", on: "2026-12-12" });
    current = withEventAdded(current, { kind: "interview", on: "2026-12-08" });
    current = withEventAdded(current, { kind: "interview", on: "2026-12-20" });
    expect(current.events.map(({ on }) => on)).toEqual(["2026-12-01", "2026-12-08", "2026-12-12", "2026-12-20"]);
  });

  it("refuses a day that does not exist, a malformed one and one before the application", () => {
    expect(code(() => withEventAdded(application(), { kind: "interview", on: "2026-02-30" }))).toBe("INVALID_APPLICATION");
    expect(code(() => withEventAdded(application(), { kind: "interview", on: "10.12.2026" }))).toBe("INVALID_APPLICATION");
    expect(code(() => withEventAdded(application(), { kind: "interview", on: "" }))).toBe("INVALID_APPLICATION");
    expect(code(() => withEventAdded(application("2026-12-05"), { kind: "interview", on: "2026-12-04" }))).toBe("INVALID_APPLICATION");
  });

  it("allows an event on the day of the application", () => {
    expect(withEventAdded(application(), { kind: "acknowledged", on: "2026-12-01" }).events).toHaveLength(2);
  });

  it("refuses a second applied event and does not offer the kind", () => {
    expect(code(() => withEventAdded(application(), { kind: "applied", on: "2026-12-02" }))).toBe("INVALID_APPLICATION");
    expect(ADDABLE_EVENT_KINDS).not.toContain("applied");
    expect(ADDABLE_EVENT_KINDS).toContain("interview");
  });

  it("changes an event and keeps the order", () => {
    const two = withEventAdded(withEventAdded(application(), { kind: "interview", on: "2026-12-08" }), { kind: "offer", on: "2026-12-15" });
    const changed = withEventChanged(two, 1, { kind: "interview", on: "2026-12-20" });
    expect(changed.events.slice(1)).toEqual([
      { kind: "offer", on: "2026-12-15" },
      { kind: "interview", on: "2026-12-20" },
    ]);
  });

  it("refuses to change or remove the applied event or an event that is not there", () => {
    const one = withEventAdded(application(), { kind: "acknowledged", on: "2026-12-03" });
    expect(code(() => withEventChanged(one, 0, { kind: "interview", on: "2026-12-04" }))).toBe("INVALID_APPLICATION");
    expect(code(() => withEventRemoved(one, 0))).toBe("INVALID_APPLICATION");
    expect(code(() => withEventRemoved(one, 5))).toBe("INVALID_APPLICATION");
    expect(code(() => withEventChanged(one, 1, { kind: "interview", on: "nonsense" }))).toBe("INVALID_APPLICATION");
  });

  it("removes an event", () => {
    const one = withEventAdded(application(), { kind: "acknowledged", on: "2026-12-03" });
    expect(withEventRemoved(one, 1).events).toEqual(application().events);
  });

  it("does not change the application it was given", () => {
    const before = application();
    withEventAdded(before, { kind: "interview", on: "2026-12-08" });
    expect(before.events).toHaveLength(1);
  });
});

describe("notes", () => {
  it("replace the notes, and an empty text clears them", () => {
    const noted = withNotes(application(), "Friendly call, asked about Kubernetes.");
    expect(noted.notes).toBe("Friendly call, asked about Kubernetes.");
    expect(withNotes(noted, "").notes).toBe("");
  });
});

describe("applicationsNewestFirst", () => {
  it("orders by the day of application, then the latest event, then the id", () => {
    const old = application("2026-11-20", "fakeboard:old");
    const sameDayLater = withEventAdded(application("2026-12-01", "fakeboard:b"), { kind: "acknowledged", on: "2026-12-04" });
    const sameDayEarly = application("2026-12-01", "fakeboard:a");
    const newest = application("2026-12-05", "fakeboard:new");
    expect(applicationsNewestFirst([old, sameDayEarly, newest, sameDayLater]).map(({ id }) => id)).toEqual(["fakeboard:new", "fakeboard:b", "fakeboard:a", "fakeboard:old"]);
  });

  it("does not change the list it was given", () => {
    const list = [application("2026-11-20", "fakeboard:old"), application("2026-12-05", "fakeboard:new")];
    applicationsNewestFirst(list);
    expect(list.map(({ id }) => id)).toEqual(["fakeboard:old", "fakeboard:new"]);
  });
});

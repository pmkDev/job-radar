// @vitest-environment happy-dom
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JobDetail } from "../src/components/JobDetail.js";
import { JobTable } from "../src/components/JobTable.js";
import { en } from "../src/i18n/en.js";
import type { Posting } from "../src/mark-views.js";
import { jobRow } from "./support/job-rows.js";

/** An invented posting. */
const posting: Posting = { row: jobRow({ id: "fakeboard:p1", title: "Platform Engineer" }), status: "advertised" };

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

function mount(node: preact.VNode): HTMLElement {
  container = document.createElement("div");
  document.body.append(container);
  render(node, container);
  return container;
}

describe("the per-posting actions slot", () => {
  it("renders a control in a list row and hands it the posting", () => {
    const actions = vi.fn((given: Posting) => <button type="button" class="probe">{given.row.title}</button>);
    const root = mount(<JobTable postings={[posting]} sort={{ key: "company", direction: "asc" }} messages={en} onSort={() => {}} actions={actions} onOpen={() => {}} />);
    expect(root.querySelector("tr[data-posting] .probe")?.textContent).toBe("Platform Engineer");
    expect(actions).toHaveBeenCalledWith(posting);
  });

  it("renders a control in the detail view and hands it the posting", () => {
    const actions = vi.fn((given: Posting) => <button type="button" class="probe">{given.row.id}</button>);
    const root = mount(
      <JobDetail
        posting={posting}
        messages={en}
        text={{ name: "loading" }}
        actions={actions}
        listName="Open"
        stepper={{ position: 1, total: 1, onStep: () => {} }}
        onBack={() => {}}
        onCompany={() => {}}
      />,
    );
    expect(root.querySelector(".detail-card .probe")?.textContent).toBe("fakeboard:p1");
    expect(actions).toHaveBeenCalledWith(posting);
  });

  it("shows no controls column without a slot", () => {
    const root = mount(<JobTable postings={[posting]} sort={{ key: "company", direction: "asc" }} messages={en} onSort={() => {}} onOpen={() => {}} />);
    expect(root.querySelector("td.marks")).toBeNull();
  });
});

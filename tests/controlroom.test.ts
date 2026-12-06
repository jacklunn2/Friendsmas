// Control room conveniences: hiding old activities, the readiness checklist,
// undo, and guarding against double taps from two hosts.

import { describe, expect, it } from "vitest";
import { runAction, type Actor } from "../worker/logic";
import { freshState, migrate } from "../worker/state";
import { hostView } from "../worker/views";

const HOST: Actor = { role: "host", playerId: null };
const T0 = 1_700_000_000_000;

describe("old activities", () => {
  it("can be hidden and shown again, but running order slots can't", () => {
    const s = freshState(T0);
    migrate(s);
    const old = (runAction(s, HOST, "activity.create", { name: "Charades", format: "live", kind: "team", scoring: "placement", placements: [3, 2, 1] }, T0).data as { id: string }).id;
    runAction(s, HOST, "activity.hide", { ids: [old] }, T0);
    expect(hostView(s, [], T0).activities.find((a) => a.id === old)!.hidden).toBe(true);
    expect(runAction(s, HOST, "activity.hide", { ids: [old] }, T0).noChange).toBe(true);
    runAction(s, HOST, "activity.hide", { ids: [old], hidden: false }, T0);
    expect(hostView(s, [], T0).activities.find((a) => a.id === old)!.hidden).toBe(false);
    expect(() => runAction(s, HOST, "activity.hide", { ids: [s.runSheet![0]] }, T0)).toThrow(/running order/);
  });
});

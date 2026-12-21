import { describe, expect, test } from "bun:test";

import {
  isSessionTourRoute,
  tourEntryRoute,
} from "../src/react-app/domains/help/tour-navigation";

describe("tour entry navigation", () => {
  test("keeps the current route when already in the session shell", () => {
    expect(tourEntryRoute({
      pathname: "/workspace/ws_1/session/ses_2",
      workspaceId: "ws_1",
    })).toBeNull();
    expect(tourEntryRoute({
      pathname: "/session/ses_2",
      workspaceId: "ws_1",
    })).toBeNull();
    expect(isSessionTourRoute("/SESSION")).toBe(true);
  });

  test("returns to the session shell from library and settings", () => {
    expect(tourEntryRoute({
      pathname: "/workspace/ws_1/extensions/pleiades",
      workspaceId: "ws_1",
      rememberedSessionId: "ses_2",
    })).toBe("/workspace/ws_1/session/ses_2");

    expect(tourEntryRoute({
      pathname: "/workspace/ws_1/settings/permissions",
      workspaceId: "ws_1",
      stateSessionId: "ses_state",
      rememberedSessionId: "ses_old",
    })).toBe("/workspace/ws_1/session/ses_state");

    expect(tourEntryRoute({
      pathname: "/extensions",
      workspaceId: "ws_1",
    })).toBe("/workspace/ws_1/session");
  });

  test("falls back to the legacy session route without a workspace", () => {
    expect(tourEntryRoute({
      pathname: "/help",
      workspaceId: "",
      rememberedSessionId: "ses_legacy",
    })).toBe("/session/ses_legacy");
    expect(tourEntryRoute({
      pathname: "/help",
      workspaceId: "",
    })).toBe("/session");
  });
});

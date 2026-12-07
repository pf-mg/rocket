import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "bun:test";

const composerPath = fileURLToPath(
  new URL("../src/react-app/domains/session/surface/composer/composer.tsx", import.meta.url),
);
const sessionSurfacePath = fileURLToPath(
  new URL("../src/react-app/domains/session/surface/session-surface.tsx", import.meta.url),
);
const sessionRoutePath = fileURLToPath(
  new URL("../src/react-app/shell/session-route.tsx", import.meta.url),
);
const sessionProviderAuthPath = fileURLToPath(
  new URL("../src/react-app/domains/connections/provider-auth/use-session-provider-auth.ts", import.meta.url),
);
const providerAuthModalPath = fileURLToPath(
  new URL("../src/react-app/domains/connections/provider-auth/provider-auth-modal.tsx", import.meta.url),
);

describe("composer model controls", () => {
  test("stay enabled during ordinary generation and disable during steering", () => {
    const composerSource = readFileSync(composerPath, "utf8");
    const modelSelectPath = fileURLToPath(
      new URL("../src/components/model-select.tsx", import.meta.url),
    );
    const modelSelectSource = readFileSync(modelSelectPath, "utf8");
    const modelSelectStart = composerSource.indexOf("<ModelSelect");
    const modelSelect = composerSource.slice(modelSelectStart, composerSource.indexOf("/>", modelSelectStart) + 2);

    expect(composerSource).not.toContain("ModelBehaviorSelect");
    expect(modelSelect).toContain("disabled={props.steering}");
    expect(modelSelect).not.toContain("disabled={props.busy}");
    expect(modelSelect).toContain("behaviorOptions={props.modelBehaviorOptions}");
    expect(modelSelectSource).toContain("setThinkingFor(option)");
    expect(modelSelectSource).not.toContain("setThinkingOpen(true)");
    expect(modelSelectSource).toContain('data-slot="model-thinking-submenu"');
    expect(modelSelectSource).not.toContain("onMouseEnter");
  });

  test("tracks steering until the active run stops streaming", () => {
    const sessionSurfaceSource = readFileSync(sessionSurfacePath, "utf8");

    expect(sessionSurfaceSource).toContain("setSteering(true);\n    await handleSend();");
    expect(sessionSurfaceSource).toContain("if (!chatStreaming) setSteering(false);");
    expect(sessionSurfaceSource).toContain("steering={steering}");
    expect(sessionSurfaceSource).toContain("props.onModelChange(nextModel, variant)");
  });

  test("makes the unavailable-model hint a compact refresh control", () => {
    const composerSource = readFileSync(composerPath, "utf8");

    expect(composerSource).toContain("await props.onRefreshOrganizationModels();");
    expect(composerSource).toContain("disabled={refreshingOrganizationModels}");
    expect(composerSource).toContain("max-w-full");
    expect(composerSource).toContain("sm:max-w-80");
    expect(composerSource).toContain("min-w-0 truncate");
    expect(composerSource).toContain('t("models.retry_organization_models")');
  });

  test("marks an external cloud model in the composer", () => {
    const composerSource = readFileSync(composerPath, "utf8");

    expect(composerSource).toContain("resolveProviderOrigin");
    expect(composerSource).toContain("ProviderOriginBadge");
    expect(composerSource).toContain("ProviderOriginNote");
    expect(composerSource).toContain('data-provider-origin={providerOrigin ?? undefined}');
    expect(composerSource).toContain('data-provider-origin-filament');
  });

  test("blocks sending when the admin policy disables external providers", () => {
    const composerSource = readFileSync(composerPath, "utf8");

    expect(composerSource).toContain('restriction: "allowExternalProviders"');
    expect(composerSource).toContain("externalProvidersBlocked");
    expect(composerSource).toContain('t("composer.external_blocked_body")');
    expect(composerSource).toContain("submitDisabled={props.disabled || externalProvidersBlocked}");
    // checkDesktopRestriction returns true when the policy blocks, so the
    // composer must not invert it.
    expect(composerSource).toMatch(
      /const externalProvidersBlocked = providerOrigin === "external"\s*&& checkDesktopRestriction\(\{ restriction: "allowExternalProviders" \}\);/,
    );
    expect(composerSource).not.toContain(
      '!checkDesktopRestriction({ restriction: "allowExternalProviders" })',
    );
  });

  test("updates the session cloud-provider snapshot after a manual retry", () => {
    const sessionRouteSource = readFileSync(sessionRoutePath, "utf8");
    const sessionProviderAuthSource = readFileSync(sessionProviderAuthPath, "utf8");

    expect(sessionRouteSource).toContain('await refreshCloudProviderSync("manual");');
    expect(sessionRouteSource).toContain("applyLastUsedModelToSession(session.id)");
    expect(sessionProviderAuthSource).toContain(
      "setCompletedCloudProviderSync({ context: cloudProviderSyncContext, providerList });",
    );
  });

  test("does not offer organization-provider connect actions in the model picker", () => {
    const sessionRouteSource = readFileSync(sessionRoutePath, "utf8");
    const providerAuthModalSource = readFileSync(providerAuthModalPath, "utf8");

    expect(sessionRouteSource).not.toContain("onConnectCloud" + "Provider");
    expect(providerAuthModalSource).not.toContain("onConnectCloud" + "Provider");
    expect(providerAuthModalSource).not.toContain("Connect organization provider");
  });
});

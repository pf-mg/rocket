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
    const modelSelectPath = fileURLToPath(
      new URL("../src/components/model-select.tsx", import.meta.url),
    );
    const modelSelectSource = readFileSync(modelSelectPath, "utf8");

    expect(composerSource).toContain("resolveProviderOrigin");
    expect(composerSource).toContain("origin={providerOrigin}");
    expect(composerSource).toContain("originBlocked={externalProvidersBlocked}");
    expect(composerSource).toContain('data-provider-origin={providerOrigin ?? undefined}');
    expect(composerSource).toContain('data-provider-origin-filament');
    expect(modelSelectSource).toContain("origin_external_tooltip");
    expect(modelSelectSource).toContain('data-slot="model-origin-detail"');
  });

  test("warns once before the first prompt sent with an external cloud model", () => {
    const composerSource = readFileSync(composerPath, "utf8");
    const dialogPath = fileURLToPath(
      new URL(
        "../src/react-app/domains/session/surface/cloud-llm-notice-dialog.tsx",
        import.meta.url,
      ),
    );
    const dialogSource = readFileSync(dialogPath, "utf8");

    expect(composerSource).toContain("hasAcknowledgedCloudLlmNotice");
    expect(composerSource).toContain("markCloudLlmNoticeAcknowledged");
    expect(composerSource).toContain("runAfterCloudNotice");
    expect(composerSource).toContain("providerOrigin !== \"external\"");
    expect(composerSource).toContain("runAfterCloudNotice(props.onSend)");
    expect(composerSource).toContain("runAfterCloudNotice(options.queue ? props.onSteer : props.onQueue)");
    expect(composerSource).toContain("<CloudLlmNoticeDialog");
    expect(composerSource).toContain('props.onOpenSettingsSection?.("providers")');
    expect(composerSource).toContain('requestProductTour("external_providers"');
    expect(composerSource).toContain('requestProductTour("ollama"');
    expect(dialogSource).toContain("border-amber-6");
    expect(dialogSource).toContain("bg-gradient-to-br from-amber-3 via-amber-2");
    expect(dialogSource).toContain("cloud_llm_notice.body");
    expect(dialogSource).toContain("cloud_llm_notice.providers_title");
    expect(dialogSource).toContain("cloud_llm_notice.ollama_title");
  });

  test("blocks sending when the local inference policy disables external providers", () => {
    const composerSource = readFileSync(composerPath, "utf8");
    const modelSelectPath = fileURLToPath(
      new URL("../src/components/model-select.tsx", import.meta.url),
    );
    const modelSelectSource = readFileSync(modelSelectPath, "utf8");

    expect(composerSource).toContain("useExternalProvidersAllowed");
    expect(composerSource).toContain("externalProvidersBlocked");
    expect(modelSelectSource).toContain('t("composer.external_blocked_body")');
    expect(composerSource).toContain("submitDisabled={props.disabled || externalProvidersBlocked}");
    expect(composerSource).toContain(
      'const externalProvidersBlocked = providerOrigin === "external" && !allowExternalProviders;',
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

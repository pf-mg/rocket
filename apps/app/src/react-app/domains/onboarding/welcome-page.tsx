/** @jsxImportSource react */
import { useEffect } from "react";
import { BookOpen, Check, FolderOpen } from "lucide-react";
import { Dithering } from "@paper-design/shaders-react";

import { t } from "../../../i18n";
import { useBootState } from "../../shell/boot-state";
import { resolveExtensionIconSrc } from "@/react-app/design-system/extension-icon-src";
import {
  Page,
  PageTitlebarRegion,
} from "@/components/page";
import { Button } from "@/components/ui/button";
import { ScrollArea, ScrollAreaViewport } from "@/components/ui/scroll-area";
import { useShellConfig } from "../../shell/shell-config";

type WelcomePageProps = {
  onGetStarted: () => void;
  onOpenHelp?: () => void;
  getStartedLabel?: string;
  busy?: boolean;
  error?: string | null;
  onTeamSignIn?: () => void;
  onJoinOrganization: () => void;
  showJoinOrganization?: boolean;
};

export function WelcomePage({
  onGetStarted,
  onOpenHelp,
  getStartedLabel,
  busy,
  error,
  onTeamSignIn,
  onJoinOrganization,
  showJoinOrganization = true,
}: WelcomePageProps) {
  const { config: shellConfig } = useShellConfig();
  const appName = shellConfig.appName;
  const { markRouteReady } = useBootState();

  // The boot splash overlay stays mounted (and swallows clicks) until the
  // first route marks itself ready. Welcome is a terminal route, so mark it
  // immediately.
  useEffect(() => {
    markRouteReady();
  }, [markRouteReady]);

  return (
    <Page className="min-h-dvh">
      <PageTitlebarRegion />

      <ScrollArea className="relative z-10">
        <ScrollAreaViewport>
          <div className="relative flex min-h-dvh items-center justify-center px-6 py-16">
            {/* Paper first-load spec: subtle black pixel-dither mosaic over a
                near-white ground. `dark:invert` flips the pixels to white so
                the texture survives dark mode. */}
            <div className="pointer-events-none absolute inset-0 overflow-hidden opacity-[0.1] dark:invert">
              <Dithering
                className="size-full"
                speed={0.01}
                shape="warp"
                type="2x2"
                size={20.3}
                scale={1.19}
                frame={264559.21}
                colorBack="#00000000"
                colorFront="#000000"
              />
            </div>

            <div className="relative z-10 w-full max-w-[720px] rounded-3xl border border-border bg-background px-8 pb-12 pt-10 sm:px-16 sm:pb-16 sm:pt-14">
              <div className="flex items-center gap-2.5">
                <img
                  src={resolveExtensionIconSrc("/rocket-mark.svg")}
                  alt=""
                  width={26}
                  height={26}
                  className="shrink-0 dark:hidden"
                  aria-hidden="true"
                />
                <img
                  src={resolveExtensionIconSrc("/rocket-mark-dark.svg")}
                  alt=""
                  width={26}
                  height={26}
                  className="hidden shrink-0 dark:block"
                  aria-hidden="true"
                />
                <span className="text-[15px] font-semibold tracking-tight text-foreground">
                  {appName}
                </span>
              </div>

              <div className="mt-10 flex flex-col gap-2.5 sm:mt-14">
                <h1 className="text-[30px] font-semibold leading-[38px] tracking-[-0.03em] text-foreground sm:text-[38px] sm:leading-[46px]">
                  {t("welcome.title")}
                </h1>
                <p className="text-[15px] leading-[23px] text-muted-foreground">
                  {t("welcome.subtitle")}
                </p>
              </div>

              <div className="mt-9 rounded-2xl border border-border bg-muted/25 p-5 sm:mt-10 sm:p-6">
                <div data-testid="welcome-workspace-intro" className="flex items-start gap-3">
                  <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-background text-foreground">
                    <FolderOpen className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-foreground">
                      {t("welcome.workspace_intro_title")}
                    </h2>
                    <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                      {t("welcome.workspace_intro_body")}
                    </p>
                  </div>
                </div>
                <ul className="mt-4 space-y-1.5 pl-0 sm:pl-12">
                  {[
                    "welcome.folder_read",
                    "welcome.folder_write",
                    "welcome.folder_anything",
                  ].map((key) => (
                    <li key={key} className="flex items-start gap-2 text-[13px] leading-relaxed text-muted-foreground">
                      <Check className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
                      {t(key)}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-7 flex flex-col gap-3 sm:mt-8">
                {onTeamSignIn ? (
                  <Button
                    type="button"
                    size="lg"
                    className="h-12 w-full text-[15px] font-semibold"
                    onClick={onTeamSignIn}
                    disabled={busy}
                    data-testid="welcome-team-signin"
                  >
                    {t("welcome.sign_in_cloud")}
                  </Button>
                ) : null}

                <Button
                  type="button"
                  size="lg"
                  variant={onTeamSignIn ? "outline" : "default"}
                  className="h-12 w-full text-[15px] font-medium"
                  onClick={onGetStarted}
                  disabled={busy}
                  data-testid="welcome-use-without-cloud"
                >
                  {busy
                    ? t("welcome.creating_workspace")
                    : (getStartedLabel || t("welcome.use_without_cloud"))}
                </Button>

                {onOpenHelp ? (
                  <Button
                    type="button"
                    size="lg"
                    variant="ghost"
                    className="h-10 w-full text-[13px] text-muted-foreground hover:text-foreground"
                    onClick={onOpenHelp}
                    disabled={busy}
                    data-testid="welcome-browse-tutorials"
                  >
                    <BookOpen className="size-4" />
                    {t("welcome.browse_tutorials")}
                  </Button>
                ) : null}

                {showJoinOrganization ? (
                <div className="pt-2">
                  <button
                    type="button"
                    className="w-full rounded-lg px-3 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
                    onClick={onJoinOrganization}
                    data-testid="welcome-join-org"
                  >
                    <span className="font-medium text-foreground/90">
                      {t("welcome.join_org")}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {t("welcome.join_org_subtitle")}
                    </span>
                  </button>
                </div>
                ) : null}

                {error ? (
                  <p className="text-center text-xs text-destructive">{error}</p>
                ) : null}

              </div>
            </div>
          </div>
        </ScrollAreaViewport>
      </ScrollArea>
    </Page>
  );
}

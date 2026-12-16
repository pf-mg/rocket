import { memo, useCallback } from "react";

import { t } from "@/i18n";
import {
  selectSessionHasContentAbove,
  selectSessionIsStickyBottom,
  useSessionScrollStore,
} from "./scroll-store";

function useSessionScrollOverlayState(sessionId: string) {
  const isAtBottom = useSessionScrollStore((state) => selectSessionIsStickyBottom(state.sessions, sessionId));
  const hasContentAbove = useSessionScrollStore((state) => selectSessionHasContentAbove(state.hasContentAbove, sessionId));

  return { isAtBottom, hasContentAbove };
}

type JumpToStartButtonProps = {
  onJumpToStart: (behavior?: ScrollBehavior) => void;
  loading?: boolean;
};

const JumpToStartButton = memo(function JumpToStartButton({
  onJumpToStart,
  loading = false,
}: JumpToStartButtonProps) {
  const handleClick = useCallback(() => {
    if (loading) return;
    onJumpToStart("smooth");
  }, [loading, onJumpToStart]);

  return (
    <button
      type="button"
      disabled={loading}
      aria-busy={loading || undefined}
      className="rounded-full px-2.5 py-0.5 text-[11px] leading-4 text-dls-text transition-colors hover:bg-dls-hover disabled:cursor-default disabled:opacity-70 disabled:hover:bg-transparent"
      onClick={handleClick}
    >
      {loading ? t("session.loading_history") : t("session.jump_to_start")}
    </button>
  );
});

type JumpToLatestButtonProps = {
  onJumpToLatest: (behavior?: ScrollBehavior) => void;
};

const JumpToLatestButton = memo(function JumpToLatestButton({
  onJumpToLatest,
}: JumpToLatestButtonProps) {
  const handleClick = useCallback(() => {
    onJumpToLatest("smooth");
  }, [onJumpToLatest]);

  return (
    <button
      type="button"
      className="rounded-full px-2.5 py-0.5 text-[11px] leading-4 text-dls-text transition-colors hover:bg-dls-hover"
      onClick={handleClick}
    >
      {t("session.jump_to_latest")}
    </button>
  );
});

type SessionScrollOverlayProps = {
  sessionId: string;
  isStreaming: boolean;
  isLoadingHistory?: boolean;
  onJumpToLatest: (behavior?: ScrollBehavior) => void;
  onJumpToStart: (behavior?: ScrollBehavior) => void;
};

export const SessionScrollOverlay = memo(function SessionScrollOverlay({
  sessionId,
  isStreaming,
  isLoadingHistory = false,
  onJumpToLatest,
  onJumpToStart,
}: SessionScrollOverlayProps) {
  const { isAtBottom, hasContentAbove } = useSessionScrollOverlayState(sessionId);
  const showJumpToStart = !isStreaming && hasContentAbove;
  const showJumpToLatest = !isAtBottom;

  if (!showJumpToStart && !showJumpToLatest) {
    return null;
  }

  return (
    <div className="pointer-events-none absolute bottom-12 left-1/2 z-30 flex -translate-x-1/2 justify-center">
      <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-dls-border bg-dls-surface/95 p-0.5 shadow-(--dls-card-shadow) backdrop-blur-md">
        {showJumpToStart ? (
          <JumpToStartButton onJumpToStart={onJumpToStart} loading={isLoadingHistory} />
        ) : null}
        {showJumpToLatest ? (
          <JumpToLatestButton onJumpToLatest={onJumpToLatest} />
        ) : null}
      </div>
    </div>
  );
});

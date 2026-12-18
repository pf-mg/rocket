/** @jsxImportSource react */
import { useEffect, useState } from "react";

import { HelpFeedbackDialog } from "./help-feedback-dialog";

export const OPEN_FEEDBACK_DIALOG_EVENT = "rocket:open-feedback";

export function openFeedbackDialog(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(OPEN_FEEDBACK_DIALOG_EVENT));
}

export function HelpFeedbackHost() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const handleOpen = () => setOpen(true);
    window.addEventListener(OPEN_FEEDBACK_DIALOG_EVENT, handleOpen);
    return () => window.removeEventListener(OPEN_FEEDBACK_DIALOG_EVENT, handleOpen);
  }, []);

  return <HelpFeedbackDialog open={open} onClose={() => setOpen(false)} />;
}

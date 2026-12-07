import { Button, Modal } from "@heroui/react";
import type { useUpdater } from "../lib/updater";

interface Props {
  updater: ReturnType<typeof useUpdater>;
  hasUnsavedChanges: boolean;
}

export function UpdateDialog({ updater, hasUnsavedChanges }: Props) {
  const { status, dismiss, install } = updater;
  if (!status) return null;
  const available = status.phase === "available";
  const title = available
    ? `WorkNeat ${status.version} is available`
    : {
        checking: "Checking for updates…",
        current: "WorkNeat is up to date",
        installing: "Updating WorkNeat",
        restart: "Update installed",
        error: "Couldn’t complete the update",
      }[status.phase];

  return (
    <Modal.Backdrop
      isOpen
      isDismissable={false}
      isKeyboardDismissDisabled={status.phase === "installing"}
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <Modal.Container>
        <Modal.Dialog className="sm:max-w-[440px]">
          <Modal.Header>
            <Modal.Heading aria-live="polite">{title}</Modal.Heading>
          </Modal.Header>
          <Modal.Body className="flex flex-col gap-3 text-sm text-muted">
            {available && (
              <>
                {status.notes && (
                  <p className="max-h-48 overflow-auto whitespace-pre-wrap wrap-anywhere">
                    {status.notes}
                  </p>
                )}
                <p>
                  {hasUnsavedChanges
                    ? "Save your layout changes, then check again in Settings → General."
                    : "WorkNeat will verify the download, install the update and restart."}
                </p>
              </>
            )}
            {status.phase === "restart" && <p>Quit and reopen WorkNeat to finish updating.</p>}
            {"message" in status && (
              <p role="status" className="wrap-anywhere">
                {status.message}
              </p>
            )}
          </Modal.Body>
          {status.phase !== "installing" && (
            <Modal.Footer>
              <Button variant="secondary" onPress={dismiss}>
                {available ? "Later" : "Close"}
              </Button>
              {available && !hasUnsavedChanges && (
                <Button onPress={install}>Install & Restart</Button>
              )}
              {status.phase === "error" && <Button onPress={updater.checkNow}>Try again</Button>}
            </Modal.Footer>
          )}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

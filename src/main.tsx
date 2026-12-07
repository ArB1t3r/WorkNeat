import React from "react";
import ReactDOM from "react-dom/client";
import { Toast } from "@heroui/react";
import App from "./App";
import { PermissionOverlay } from "./components/PermissionOverlay";
import "./styles.css";

// The same bundle serves both the main window and the always-on-top permission
// overlay; a query flag on the overlay window's URL picks which tree to mount so
// the overlay never boots the full app (shortcuts, config load, etc.).
const isPermissionOverlay =
  new URLSearchParams(window.location.search).get("window") ===
  "permission-overlay";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isPermissionOverlay ? (
      <PermissionOverlay />
    ) : (
      <>
        <App />
        <Toast.Provider placement="bottom end" />
      </>
    )}
  </React.StrictMode>,
);

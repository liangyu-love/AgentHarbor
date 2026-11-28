import React from "react";
import ReactDOM from "react-dom/client";
import { ErrorBoundary } from "./components/error-boundary";
import App from "./App";
import { installFileDropGuard } from "./lib/file-drop-guard";
import { installSpotlight } from "./lib/spotlight";
import { i18nReady } from "./lib/i18n";
import "./index.css";
// Shared sheets only; page-specific sheets load with their lazy page.
import "./styles/navigation.css";
import "./styles/routing.css";
import "./styles/poster.css";

installSpotlight();
installFileDropGuard();

// Render once the active locale is in, so the first paint never shows raw keys.
void i18nReady.then(() => {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>
  );
});

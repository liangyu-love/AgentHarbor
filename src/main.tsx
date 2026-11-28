import React from "react";
import ReactDOM from "react-dom/client";
import { ErrorBoundary } from "./components/error-boundary";
import App from "./App";
import { installFileDropGuard } from "./lib/file-drop-guard";
import { installSpotlight } from "./lib/spotlight";
import "./index.css";
import "./styles/ink-studio.css";
import "./styles/overview.css";
import "./styles/navigation.css";
import "./styles/usage.css";
import "./styles/threads.css";
import "./styles/routing.css";
import "./styles/poster.css";

installSpotlight();
installFileDropGuard();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);

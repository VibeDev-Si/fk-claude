// FK Claude's own Claude Code on this box: whether it is still missing and how far its installation
// is, and starting one. The client reads the first when someone picks an FK Claude model.
import { UNHANDLED } from "./context.js";
import type { RouteHandler } from "./context.js";
import type { RouteCtx, SessionRouteOptions } from "../sessions.js";

/** `GET /claude-install` and `POST /claude-install`, which answer the same: the POST starts the
 *  installation (or joins the one running) and does not wait for it. */
export function claudeInstallRoutes({
  ROUTE_PREFIX,
  json,
  claudeInstall,
}: Pick<RouteCtx, "ROUTE_PREFIX" | "json"> &
  Pick<SessionRouteOptions, "claudeInstall">): RouteHandler {
  return async (req, res, url) => {
    if (url.pathname !== `${ROUTE_PREFIX}/claude-install`) {
      return UNHANDLED;
    }

    if (req.method !== "GET" && req.method !== "POST") {
      return json(res, 405, { error: "GET or POST only" });
    }

    if (req.method === "POST") {
      claudeInstall?.start();
    }

    return json(res, 200, claudeInstall?.status() ?? { needed: false });
  };
}

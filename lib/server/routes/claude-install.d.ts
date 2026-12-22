import type { RouteHandler } from "./context.js";
import type { RouteCtx, SessionRouteOptions } from "../sessions.js";
/** `GET /claude-install` and `POST /claude-install`, which answer the same: the POST starts the
 *  installation (or joins the one running) and does not wait for it. */
export declare function claudeInstallRoutes({ ROUTE_PREFIX, json, claudeInstall, }: Pick<RouteCtx, "ROUTE_PREFIX" | "json"> & Pick<SessionRouteOptions, "claudeInstall">): RouteHandler;

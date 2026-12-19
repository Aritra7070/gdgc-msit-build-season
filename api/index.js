import { handleApi, HttpError, fail, SECURITY_HEADERS } from "../lib/app.js";

/**
 * Vercel Serverless Function entrypoint for all /api/* routes.
 * Rewritten from vercel.json: /api/(.*) -> /api/index.js?__path=$1
 */
export default async function handler(req, res) {
  let url;
  try {
    url = new URL(req.url || "/", `https://${req.headers.host || "localhost"}`);
    const routed = url.searchParams.get("__path");
    if (routed !== null) {
      url.searchParams.delete("__path");
      url.pathname = `/api/${routed.replace(/^\/+/, "")}`;
    }
  } catch {
    res.writeHead(400, SECURITY_HEADERS);
    return res.end("Bad Request");
  }

  try {
    await handleApi(req, res, url);
  } catch (error) {
    if (res.headersSent) {
      res.end();
    } else if (error instanceof HttpError) {
      fail(res, error);
    } else {
      console.error("[error]", req.method, url.pathname, error);
      fail(res, new HttpError(500, "server_error", "Something went wrong on our side. Please try again."));
    }
  }
}

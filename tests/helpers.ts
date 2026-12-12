import type { ApiRequest, ApiResponse } from "../lib/http.js";

export interface FakeResponse extends ApiResponse {
  statusCode: number;
  body: any;
  headers: Record<string, string | string[]>;
}

export function fakeRes(): FakeResponse {
  const res: FakeResponse = {
    statusCode: 200,
    body: undefined,
    headers: {},
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
      return res;
    },
    setHeader(name: string, value: string | string[]) {
      res.headers[name.toLowerCase()] = value;
      return res;
    },
  };
  return res;
}

export function fakeReq(init: Partial<ApiRequest> & { cookie?: string; ip?: string } = {}): ApiRequest {
  const headers: ApiRequest["headers"] = { host: "scroll.example", "x-forwarded-proto": "https", ...(init.headers || {}) };
  if (init.cookie) headers.cookie = init.cookie;
  headers["x-forwarded-for"] = init.ip || "203.0.113.7";
  return { method: init.method || "GET", headers, query: init.query || {}, body: init.body };
}

export const jsonHeaders = { "content-type": "application/json" };

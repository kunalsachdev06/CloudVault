export function requestHeaders(options: RequestInit, token: string) {
  const headers = new Headers(options.headers);
  if (options.body != null && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return headers;
}

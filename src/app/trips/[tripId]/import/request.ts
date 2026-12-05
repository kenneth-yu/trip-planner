export async function readCapped(request: Request, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function readForm(request: Request, maxBytes: number): Promise<FormData | "too_big" | "unreadable"> {
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > maxBytes) return "too_big";
  const bytes = await readCapped(request, maxBytes);
  if (bytes === null) return "too_big";
  try {
    return await new Response(bytes, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
  } catch (e) {
    if (e instanceof TypeError) return "unreadable";
    throw e;
  }
}

export function redirectTo(path: string): Response {
  return new Response(null, { status: 303, headers: { Location: path } });
}

export function sameSite(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return request.headers.get("sec-fetch-site") !== "cross-site";
  const hosts = [request.headers.get("host"), request.headers.get("x-forwarded-host")].filter((h): h is string => h !== null);
  return URL.canParse(origin) && hosts.includes(new URL(origin).host);
}

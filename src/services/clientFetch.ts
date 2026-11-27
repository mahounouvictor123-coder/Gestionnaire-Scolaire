// Client Fetch vers le serveur Express backend (routes /api/* alimentées par Gemini)
export async function clientFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return window.fetch(input, init);
}

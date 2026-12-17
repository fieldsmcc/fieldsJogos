
const CACHE_NAME = "fields-games-v4";

const ASSETS = [
  "/",
  "/index.html",
  "/css/principal.css",
  "/css/escopa.css",
  "/escopa/index.html",
  "/escopa/escopa.js",
  "/sueca/index.html",
  "/sueca/sueca.css",
  "/sueca/sueca.js",
  "/copas/index.html",
  "/domino/index.html",
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    // Um arquivo ausente não impede a instalação inteira.
    await Promise.all(
      ASSETS.map(async (path) => {
        try {
          const response = await fetch(path, { cache: "reload" });
          if (response.ok) {
            await cache.put(path, response);
          }
        } catch (error) {
          console.warn("Não foi possível armazenar:", path);
        }
      })
    );

    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();

    await Promise.all(
      keys
        .filter((key) => key.startsWith("fields-games-") && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    );

    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;

  // Somente requisições GET do próprio site.
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Não interferir em Firebase, Google Fonts ou outros serviços externos.
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);

    try {
      // Primeiro tenta buscar a versão atualizada.
      const response = await fetch(request);

      if (response && response.ok) {
        await cache.put(request, response.clone());
      }

      return response;

    } catch (error) {
      // Sem internet, tenta usar a cópia armazenada.
      const cached = await cache.match(request);

      if (cached) return cached;

      // Se for navegação, tenta abrir a central.
      if (request.mode === "navigate") {
        return await cache.match("/index.html") ||
          new Response("Você está sem conexão.", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" }
          });
      }

      return new Response("Arquivo indisponível.", { status: 503 });
    }
  })());
});

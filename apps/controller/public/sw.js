// Network only: never retain a controller or session response.
self.addEventListener("fetch",event=>event.respondWith(fetch(event.request)))

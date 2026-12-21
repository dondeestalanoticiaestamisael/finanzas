/*
 * sw.js - Permite instalar la pagina como app.
 * Guarda una copia de los archivos propios de la pagina para abrir rapido.
 * Siempre intenta primero la red (asi cada cambio publicado llega de inmediato);
 * los datos de Supabase NUNCA se guardan aqui.
 */
const CACHE = 'finanzas-v2';
const PROPIOS = ['./', 'index.html', 'app/estilos.css', 'app/asistente.js', 'app/datos.js', 'app/app.js', 'vendor/vue.global.prod.js', 'vendor/supabase.js', 'manifest.webmanifest'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PROPIOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Solo archivos de esta misma pagina; Supabase, fuentes y librerias van directo a la red.
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then(r => { const copia = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copia)); return r; })
      .catch(() => caches.match(e.request))
  );
});

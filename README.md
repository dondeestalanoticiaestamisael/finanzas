# Finanzas de Misael

Pagina web personal para llevar ingresos, gastos, cobros y pagos, con calendario,
informes (PDF mensual y trimestral) y un asistente que entiende frases en espanol
("hoy recibi el pago de una presentacion en Puerto Gaitan").

- **Pagina**: Quarto (`index.qmd`) + Vue 3 (Options API) en `app/`.
- **Datos e inicio de sesion**: Supabase (correo y contrasena). Cada usuario solo ve lo suyo (RLS).
- **Publicacion**: GitHub Actions convierte con Quarto y publica en GitHub Pages en cada cambio a `main`.
- **App en el celular**: se instala desde el navegador (Safari: Compartir > Agregar a pantalla de inicio).

## Archivos

| Archivo | Para que sirve |
|---|---|
| `index.qmd` | La pagina (estructura de todas las secciones). |
| `app/app.js` | Logica de la app: calendario, movimientos, cobros, informes, ajustes. |
| `app/asistente.js` | Asistente local: entiende frases y preguntas, sin servicios externos. |
| `app/datos.js` | Conexion con Supabase: sesion, carga y guardado. |
| `app/estilos.css` | Diseno (colores, vidrio, tipografia Caveat + Quicksand). |
| `supabase/*.sql` | Tablas y reglas de seguridad de la base. |
| `manifest.webmanifest`, `sw.js`, `iconos/` | Para instalarla como app. |

## Probar en el computador

```bash
quarto preview
```

## Datos

La clave en `app/datos.js` es la publica de Supabase: puede ir en el navegador.
La clave secreta nunca va en este repositorio.

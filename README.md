# Auto SCSS Injector Adios a todos sd

Herramienta local de *live preview* para maquetar sobre un CMS basado en componentes
(drag & drop) donde el **SCSS y el JS se escriben directamente en la plataforma**.

En lugar de pegar el SCSS en el CMS, compilar y refrescar a mano cada vez, esta
herramienta abre el sitio del dealer en un navegador controlado, **compila tu SCSS
local**, **lo inyecta en la página en vivo** y **vuelve a inyectar automáticamente cada
vez que guardas un archivo**. Además mantiene una **carpeta de trabajo por dealer**, de
modo que cada sitio tiene su propio backup de archivos.

---

## ¿Cómo funciona?

```
  SITE_URL (en main.js)
        │
        ▼
  cheerio lee el HTML ──► detecta el nombre del dealer ──► sites/<dealer>/
        │                                                        │
        │                            ¿existe la carpeta?         │
        │                          ┌──── sí ──► usa sus archivos │
        │                          └──── no ──► la crea y copia default-source/
        ▼                                                        │
  Puppeteer abre el navegador ──► navega a SITE_URL              │
        ▲                                                        ▼
        │                                         compila SCSS  ─► <style id="injected-scss">
   chokidar observa sites/<dealer>/ ─ al guardar ─► recompila / reinyecta
                                                  reúne JS      ─► <script id="injected-js">
```

1. Lee `SITE_URL` (constante en `main.js`).
2. Descarga el HTML del sitio y con **cheerio** detecta el **nombre del dealer**.
3. Resuelve la carpeta `sites/<dealer>/`:
   - Si **ya existe** → usa esos archivos (no toca nada).
   - Si **no existe** → la crea y copia dentro todo `default-source/`.
4. Abre un navegador (Puppeteer, **no** headless, maximizado) y navega a `SITE_URL`.
5. Compila cada `.scss` de la carpeta del dealer (anteponiendo el core/variables/mixins),
   concatena el CSS y lo inyecta en un `<style id="injected-scss">`.
6. Lee cada `.js`, lo envuelve en un IIFE (con guard de jQuery y `DOMContentLoaded`) y lo
   inyecta en un `<script id="injected-js">`.
7. Con **chokidar** observa `sites/<dealer>/`. Al guardar un `.scss` recompila el CSS; al
   guardar un `.js` reinyecta el JS. Cada recarga de página vuelve a inyectar todo.

---

## Requisitos

- **Node.js 18+** (usa `fetch`, `fs.cp` y *top-level await* nativos).
- **Google Chrome instalado.** La herramienta usa el Chrome del sistema
  (`channel: 'chrome'` en `main.js`), no descarga uno propio. Si un equipo no tiene
  Chrome, puede instalarlo o bajar el de Puppeteer con:

  ```bash
  npx puppeteer browsers install chrome
  ```

## Instalación

```bash
npm install
```

## Configuración

No hay `.env`. Toda la configuración vive arriba de [`main.js`](main.js):

| Constante              | Descripción                                                                 |
|------------------------|-----------------------------------------------------------------------------|
| `SITE_URL`             | URL del sitio del dealer a previsualizar. **Lo único que cambias a diario.** |
| `DEFAULT_SOURCE`       | Carpeta plantilla con los archivos por defecto (`./default-source`).        |
| `SITES_DIR`            | Carpeta raíz de los sitios (`./sites`).                                      |
| `DEALER_NAME_OVERRIDE` | Fuerza el nombre de la carpeta del dealer. Vacío = autodetección con cheerio.|

## Uso

1. Cambia `SITE_URL` en `main.js`.
2. Corre:

   ```bash
   npm run dev
   ```

3. Se abre el navegador con el sitio. Edita los archivos en `sites/<dealer>/`, guarda, y
   los cambios aparecen al instante.

> Si la autodetección del nombre del dealer no acierta, fija `DEALER_NAME_OVERRIDE` en
> `main.js`. El nombre detectado se imprime en consola al arrancar.

---

## Estructura del proyecto

```
autoScssInjector-master/
├── main.js                 # Lógica completa (config + cheerio + compilación + inyección)
├── package.json
├── default-source/         # PLANTILLA: archivos por defecto del CMS
│   ├── _core.scss          #   símbolos de plataforma (STUB — reemplazar, ver abajo)
│   ├── _variables.scss     #   variables del tema
│   ├── _mixins.scss        #   mixins propios
│   ├── _settings.scss      #   estilos globales
│   └── _ContactUs.scss     #   estilos de la página de contacto
├── sites/                  # CARPETAS DE TRABAJO por dealer (se crean solas)
│   ├── red-bam/
│   │   └── …copia de default-source, editable…
│   └── clarin-motors/
│       └── …
└── cms-files/              # Material de referencia exportado del CMS
    ├── included-paths.txt  #   rutas de include del compilador del CMS
    ├── site.compiled.scss  #   CSS final ya compilado (referencia)
    └── site.compiled.css.map
```

### Entradas vs. parciales

Cada `.scss` de la carpeta del dealer se compila como **entrada**, *excepto* los
parciales declarados en `PARTIALS` dentro de `main.js`
(`_variables.scss`, `_mixins.scss`, `_core.scss`), que solo se importan.

Antes de compilar, a cada entrada se le antepone automáticamente:

```scss
@import 'core';
@import 'variables';
@import 'mixins';
```

Así **el SCSS que escribes aquí es idéntico al que pegas en el CMS**: no necesitas
escribir imports, igual que en la plataforma.

---

## ⚠️ Los símbolos internos del CMS (`_core.scss`)

El CMS inyecta globalmente variables y mixins de plataforma (estilo Bootstrap) desde el
tema. Localmente no existen, así que sin ellos la compilación falla con
"undefined variable / mixin". Los que usa el código actual:

| Símbolo                                  | Tipo     |
|------------------------------------------|----------|
| `$primary-dark`                          | variable |
| `$screen-sm-min` / `-md-min` / `-lg-min` | variable |
| `responsive-pixels(...)`                 | mixin    |

`default-source/_core.scss` contiene **valores reconstruidos** (un *stub*) para que la
compilación no truene. **Hay que reemplazarlos con los reales del CMS.**

### Conseguir los archivos core del CMS

Según `cms-files/included-paths.txt`, los símbolos viven en el servidor del tema:

```
/Content/Theme/54/.published/helpers/_bootstrap-variables.scss   → $screen-*-min, $primary-dark
/Content/Theme/54/.published/helpers/_variables.scss
/Content/Theme/54/.published/cMixins/_custom-mixins.scss         → responsive-pixels
/Content/Theme/54/.published/cMixins/_theme-mixins.scss
```

⚠️ Esos `.scss` **no son accesibles por URL** (dan 404; el CMS solo sirve el CSS
compilado). Para obtener los valores reales:

1. **Editor del CMS** (Settings → Files → Editor), si la plataforma expone esos archivos
   del tema.
2. **Pedirlos al equipo de plataforma/tema** de LeadVenture/Dealer Spike (es la fuente
   más fiable).
3. **Deducirlos del CSS compilado** (`cms-files/site.compiled.scss`): los breakpoints
   salen de los `@media`, y son los estándar de Bootstrap 3 (768 / 992 / 1200 px).

Cuando los tengas, pégalos en `default-source/_core.scss` (y borra el aviso de *stub*).
Los sitios ya creados en `sites/` no se actualizan solos: cópialos a mano o borra la
carpeta del dealer para que se regenere desde `default-source`.

---

## Mejoras pendientes / ideas

- **Reemplazar el stub de `_core.scss`** con los valores reales del CMS.
- **Quitar mixins duplicados:** en `_mixins.scss` el bloque de *arrows*
  (`slick-arrow-styler`, `diagonal-gradient`, `two-tone-background`, …) está dos veces.
- **Sincronizar cambios del default a sitios existentes:** hoy `sites/<dealer>/` solo se
  llena al crearse; un comando para "actualizar desde default-source" sería útil.
- **Mostrar errores de compilación en pantalla** (overlay), no solo en consola.
- **Afinar la detección del dealer:** `detectDealerName()` prueba `og:site_name`, el
  `alt` del logo y el `<title>`; ajustar el selector según cómo aparezca el nombre en
  estos sitios.
- **Soporte de navegación SPA:** `page.on('load')` no dispara en cambios de ruta sin
  recarga completa.

---

## Scripts disponibles

| Comando        | Acción                                  |
|----------------|-----------------------------------------|
| `npm run dev`  | Inicia el navegador y el *live reload*. |

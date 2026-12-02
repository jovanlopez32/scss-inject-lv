import puppeteer from 'puppeteer';
import { readFile, readdir, mkdir, cp, access } from 'fs/promises';
import { resolve, join, extname } from 'path';
import { pathToFileURL } from 'url';
import * as sass from 'sass';
import chokidar from 'chokidar';
import * as cheerio from 'cheerio';
process.loadEnvFile();

// =============================== CONFIG ===============================
// Sitio del dealer a previsualizar. Cambia esta URL y corre `npm run dev`.
const SITE_URL = process.env.SITE_URL;

// Navegador a usar: 'chrome' o 'edge'. Debe estar instalado en el sistema.
const BROWSER = 'chrome';

// Carpeta plantilla con los archivos por defecto del CMS.
const DEFAULT_SOURCE = './default-source';
// Carpeta raíz: contiene una subcarpeta por dealer (reemplaza a ./source).
const SITES_DIR = './sites';
// Opcional: fuerza el nombre de la carpeta del dealer. Si se deja vacío,
// se detecta automáticamente desde el sitio con cheerio.
const DEALER_NAME_OVERRIDE = '';

// ======================================================================

// Traduce BROWSER al `channel` que entiende Puppeteer.
const BROWSER_CHANNELS = {
    chrome: 'chrome',
    edge: 'msedge',
};

// Parciales que NO se compilan como entrada (solo se importan).
const PARTIALS = new Set(['_variables.scss', '_mixins.scss', '_core.scss']);

// Se antepone a cada archivo .scss antes de compilar, para que el core,
// las variables y los mixins estén disponibles sin escribir @import en
// cada archivo (igual que en el CMS).
const SCSS_PREAMBLE = "@import 'core';\n@import 'variables';\n@import 'mixins';\n";

// El CMS usa una versión de Sass donde @import y la división `/` siguen
// siendo válidos. Silenciamos esas deprecaciones para que el SCSS local
// sea idéntico al de la plataforma sin warnings.
const SILENCE_DEPRECATIONS = ['import', 'slash-div', 'global-builtin', 'color-functions'];

function slugify(text) {
    return text
        .toLowerCase()
        .normalize('NFD').replace(/[̀-ͯ]/g, '') // quita acentos
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || 'site';
}

async function exists(path) {
    try {
        await access(path);
        return true;
    } catch {
        return false;
    }
}

// Lee el HTML del sitio y extrae el nombre del dealer con cheerio.
async function detectDealerName(url) {
    if (DEALER_NAME_OVERRIDE) return slugify(DEALER_NAME_OVERRIDE);

    try {
        const res = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (autoScssInjector)' },
        });
        const html = await res.text();
        const $ = cheerio.load(html);

        const candidates = [
            $('meta[property="og:site_name"]').attr('content'),
            $('header img[alt]').first().attr('alt'),
            $('.logo img[alt], .site-logo img[alt]').first().attr('alt'),
            $('title').first().text().split(/[|\-–—]/)[0],
        ];

        const name = candidates.map((c) => (c || '').trim()).find(Boolean);
        if (name) {
            console.log(`Dealer detectado: "${name}"`);
            return slugify(name);
        }
    } catch (error) {
        console.warn(`No se pudo detectar el nombre del dealer: ${error.message}`);
    }

    const fallback = slugify(new URL(url).hostname.replace(/^www\./, ''));
    console.log(`Usando nombre por defecto: "${fallback}"`);
    return fallback;
}

// Devuelve la carpeta de trabajo del dealer. La primera vez la crea y
// copia los archivos de default-source dentro.
async function resolveSiteFolder(url) {
    const dealer = await detectDealerName(url);
    const siteDir = join(SITES_DIR, dealer);

    if (await exists(siteDir)) {
        console.log(`Carpeta existente: ${siteDir} (usando sus archivos)`);
        // Copia los archivos de default-source que falten (p. ej. _variables.scss)
        // sin sobrescribir los que ya existen en la carpeta del dealer.
        const defaults = await readdir(DEFAULT_SOURCE, { withFileTypes: true });
        for (const file of defaults) {
            const target = join(siteDir, file.name);
            if (!(await exists(target))) {
                await cp(join(DEFAULT_SOURCE, file.name), target, { recursive: true });
                console.log(`  + Copiado archivo faltante: ${file.name}`);
            }
        }
    } else {
        console.log(`Nueva carpeta: ${siteDir} (copiando ${DEFAULT_SOURCE})`);
        await mkdir(siteDir, { recursive: true });
        await cp(DEFAULT_SOURCE, siteDir, { recursive: true });
    }
    return siteDir;
}

function wrapCustomScript(js) {
    return `
(function () {
    function run() {
        const $ = window.jQuery;

        if (!$) {
            console.warn('jQuery is not available on this page.');
            return;
        }

        ${js}
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', run, { once: true });
    } else {
        run();
    }
})();
`;
}

function isScssEntry(file) {
    return file.isFile()
        && extname(file.name) === '.scss'
        && !PARTIALS.has(file.name);
}

function isJsEntry(file) {
    return file.isFile() && extname(file.name) === '.js';
}

async function getScssPaths(directory) {
    try {
        const files = await readdir(directory, { withFileTypes: true });
        return files
            .filter(isScssEntry)
            .map((file) => resolve(directory, file.name));
    } catch (error) {
        console.error(`Error reading SCSS directory: ${error.message}`);
        return [];
    }
}

async function getJsPaths(directory) {
    try {
        const files = await readdir(directory, { withFileTypes: true });
        return files
            .filter(isJsEntry)
            .map((file) => resolve(directory, file.name));
    } catch (error) {
        console.error(`Error reading JS directory: ${error.message}`);
        return [];
    }
}

async function compileAndInject(page, siteDir) {
    try {
        const scssPaths = await getScssPaths(siteDir);
        // Cada archivo se compila por separado: si uno falla, los demás se
        // siguen inyectando. Si falta un parcial en la carpeta del dealer,
        // se busca en default-source.
        const compiledCSSArray = await Promise.all(
            scssPaths.map(async (path) => {
                try {
                    const scssCode = await readFile(path, 'utf-8');
                    const { css } = sass.compileString(SCSS_PREAMBLE + scssCode, {
                        url: pathToFileURL(path),
                        loadPaths: [resolve(siteDir), resolve(DEFAULT_SOURCE)],
                        silenceDeprecations: SILENCE_DEPRECATIONS,
                    });
                    return css;
                } catch (error) {
                    console.error(`Error compiling ${path}:\n${error.message}`);
                    return '';
                }
            })
        );

        const combinedCSS = compiledCSSArray.join('\n');

        await page.evaluate((css) => {
            if (!document.head) return;

            const existing = document.getElementById('injected-scss');
            if (existing) existing.remove();

            const style = document.createElement('style');
            style.id = 'injected-scss';
            style.textContent = css;
            document.head.appendChild(style);
        }, combinedCSS);

        console.log('SCSS recompiled and injected');
    } catch (error) {
        console.error('Error compiling SCSS:', error.message);
    }
}

async function injectScripts(page, siteDir) {
    try {
        const jsPaths = await getJsPaths(siteDir);
        const scripts = await Promise.all(
            jsPaths.map(async (path) => readFile(path, 'utf-8'))
        );

        const combinedJS = wrapCustomScript(scripts.join('\n'));

        await page.evaluate((js) => {
            if (!document.body) return;

            if (typeof window.__autoInjectorCleanup === 'function') {
                window.__autoInjectorCleanup();
                window.__autoInjectorCleanup = undefined;
            }

            const existing = document.getElementById('injected-js');
            if (existing) existing.remove();

            const script = document.createElement('script');
            script.id = 'injected-js';
            script.textContent = js;
            document.body.appendChild(script);
        }, combinedJS);

        console.log('JS injected');
    } catch (error) {
        console.error('Error injecting JS:', error.message);
    }
}

// 1. Resuelve la carpeta de trabajo del dealer (crea/copia si hace falta).
const siteDir = await resolveSiteFolder(SITE_URL);

// 2. Lanza el navegador y navega al sitio.
const channel = BROWSER_CHANNELS[BROWSER];
if (!channel) {
    throw new Error(`BROWSER inválido: "${BROWSER}". Usa 'chrome' o 'edge'.`);
}
console.log(`Lanzando navegador: ${BROWSER} (channel: ${channel})`);

const browser = await puppeteer.launch({
    headless: false,
    defaultViewport: null,
    // Usa el navegador instalado en el sistema (evita descargar el Chromium de
    // Puppeteer). Si algún equipo no lo tiene, instálalo o corre:
    //   npx puppeteer browsers install chrome
    channel,
    args: ['--start-maximized']
});

const [page] = await browser.pages();
page.on('load', async () => {
    await compileAndInject(page, siteDir);
    await injectScripts(page, siteDir);
});

await page.goto(SITE_URL);

await compileAndInject(page, siteDir);
await injectScripts(page, siteDir);

// 3. Observa la carpeta del dealer y reinyecta al guardar.
const watcher = chokidar.watch(siteDir, {
    ignoreInitial: true,
});

watcher.on('all', async (event, path) => {
    const extension = extname(path);

    if (extension === '.scss') {
        console.log(`Change detected in: ${path}`);
        await compileAndInject(page, siteDir);
        return;
    }

    if (extension === '.js') {
        console.log(`Change detected in: ${path}`);
        await injectScripts(page, siteDir);
    }
});

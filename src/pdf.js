import Debug from 'debug';
import { resolve, dirname, extname } from 'path';
import { fileURLToPath } from 'url';
import { copyFile, readFile as fsReadFile, writeFile as fsWriteFile } from 'fs/promises';
import { renderTemplate, readJson, mkdirp, formatDate } from './utils.js';
import config from './config.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

const debug = Debug('cv:pdf');
debug.enabled = true;

const { GOTENBERG_URL } = process.env;
const publicDir = resolve(root, config.outputDir);
const pagesDir = resolve(root, 'pages');

const MIME_TYPES = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

function getMimeType(filePath) {
  return MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

async function toDataUri(absPath) {
  const buf = await fsReadFile(absPath);
  return `data:${getMimeType(absPath)};base64,${buf.toString('base64')}`;
}

async function inlineCssUrls(css, cssAbsPath) {
  const cssDir = dirname(cssAbsPath);
  const urlRegex = /url\((['"]?)([^)'"]+)\1\)/g;
  const matches = [...css.matchAll(urlRegex)];
  let result = css;
  for (const match of matches) {
    const urlStr = match[2];
    if (urlStr.startsWith('http') || urlStr.startsWith('data:') || urlStr.startsWith('//')) continue;
    const absPath = resolve(cssDir, urlStr);
    try {
      const dataUri = await toDataUri(absPath);
      result = result.replace(match[0], `url('${dataUri}')`);
    } catch {
      debug(`Warning: could not inline asset ${absPath}`);
    }
  }
  return result;
}

async function inlineAssets(html) {
  let result = html;

  const linkRegex = /<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"[^>]*\/?>/g;
  for (const match of [...html.matchAll(linkRegex)]) {
    const href = match[1];
    if (href.startsWith('http') || href.startsWith('//')) continue;
    const absPath = resolve(publicDir, href);
    try {
      let css = await fsReadFile(absPath, 'utf-8');
      css = await inlineCssUrls(css, absPath);
      result = result.replace(match[0], `<style>${css}</style>`);
    } catch {
      debug(`Warning: could not inline stylesheet ${href}`);
    }
  }

  const scriptRegex = /<script[^>]+src="([^"]+)"[^>]*><\/script>/g;
  for (const match of [...html.matchAll(scriptRegex)]) {
    const src = match[1];
    if (src.startsWith('http') || src.startsWith('//')) continue;
    // Local scripts only drive the theme toggle and scroll animations. Left in, theme.js reads
    // prefers-color-scheme in Gotenberg's Chromium and strips the dark class, so drop them.
    result = result.replace(match[0], '');
  }

  const imgRegex = /<img([^>]*)src="([^"]+)"([^>]*)>/g;
  for (const match of [...html.matchAll(imgRegex)]) {
    const src = match[2];
    if (src.startsWith('http') || src.startsWith('//') || src.startsWith('data:')) continue;
    const absPath = resolve(publicDir, src);
    try {
      const dataUri = await toDataUri(absPath);
      result = result.replace(match[0], `<img${match[1]}src="${dataUri}"${match[3]}>`);
    } catch {
      debug(`Warning: could not inline image ${src}`);
    }
  }

  return result;
}

function applyDarkClass(html, dark) {
  if (dark) {
    if (/<html[^>]*class="/.test(html)) {
      return html.replace(/(<html[^>]*class=")/, '$1dark ');
    }
    return html.replace(/<html\b/, '<html class="dark"');
  }
  return html.replace(/(<html[^>]*class="[^"]*)\bdark\b\s*/, '$1');
}

// "James Macmillan.pdf", "James Macmillan-dark.pdf", "James Macmillan-dark-plain.pdf" and so on.
function pdfFileName(name, dark, suffix) {
  return `${[name, dark && 'dark', suffix].filter(Boolean).join('-')}.pdf`;
}

function applyVariant(baseData, variant) {
  return {
    ...baseData,
    coverLetter: variant.coverLetter ? { ...baseData.coverLetter, ...variant.coverLetter } : baseData.coverLetter,
    showProjects: variant.showProjects ?? false,
    showCoverLetter: variant.showCoverLetter ?? false,
    hideContact: variant.hideContact ?? false,
  };
}

async function gotenbergConvert(html, outputPath) {
  const formData = new FormData();
  formData.append('marginTop', '0');
  formData.append('marginBottom', '0');
  formData.append('marginLeft', '0');
  formData.append('marginRight', '0');
  // A4, since the CV is aimed at UK employers; Gotenberg defaults to US Letter.
  formData.append('paperWidth', '8.27');
  formData.append('paperHeight', '11.7');
  formData.append('printBackground', 'true');
  // Tags carry the headings, lists and links through to screen readers.
  formData.append('generateTaggedPdf', 'true');
  // The devicon font comes from a CDN; without this the first PDF can print before it loads.
  formData.append('waitForExpression', "document.fonts.status === 'loaded' && document.fonts.check('16px devicon')");
  formData.append('files', new Blob([html], { type: 'text/html' }), 'index.html');

  const response = await fetch(`${GOTENBERG_URL}/forms/chromium/convert/html`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`PDF conversion failed: ${response.statusText}: ${body}`);
  }

  const pdfBuffer = Buffer.from(await response.arrayBuffer());
  await fsWriteFile(outputPath, pdfBuffer);
  const pages = countPages(pdfBuffer);
  debug(`PDF written to ${outputPath} (${pages} pages)`);
  return pages;
}

// Chromium writes each page as an uncompressed `/Type /Page` dictionary, so counting those is
// enough to tell how many pages a PDF has without a PDF library.
function countPages(pdfBuffer) {
  return pdfBuffer.toString('latin1').match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
}

function checkPageCount(variant, file, pages) {
  if (variant.maxPages && pages > variant.maxPages) {
    throw new Error(`${file} has ${pages} pages, over the ${variant.maxPages}-page limit for variant ${variant.id}`);
  }
}

async function loadData() {
  const dataDir = resolve(root, config.dataDir);
  const [profile, experience, skills, education, projects, sidebar, coverLetter, variants] = await Promise.all([
    readJson(`${dataDir}/profile.json`),
    readJson(`${dataDir}/experience.json`),
    readJson(`${dataDir}/skills.json`),
    readJson(`${dataDir}/education.json`),
    readJson(`${dataDir}/projects.json`),
    readJson(`${dataDir}/sidebar.json`),
    readJson(`${dataDir}/cover-letter.json`),
    readJson(`${dataDir}/variants.json`),
  ]);
  return { profile, experience, skills, education, projects, sidebar, coverLetter, variants };
}

debug(`Gotenberg URL: ${GOTENBERG_URL}`);

const healthRes = await fetch(`${GOTENBERG_URL}/health`);
if (!healthRes.ok) throw new Error(`Gotenberg unavailable at ${GOTENBERG_URL}`);
debug('Gotenberg healthy');

const { variants, ...baseData } = await loadData();
const indexTemplatePath = resolve(root, config.templateDir, 'index.ejs');

await mkdirp(resolve(publicDir, 'assets'));
await mkdirp(resolve(pagesDir, 'assets'));

for (const variant of variants) {
  debug(`Processing variant: ${variant.id}`);

  const data = applyVariant(baseData, variant);
  let html = await renderTemplate(indexTemplatePath, { ...data, formatDate });
  html = await inlineAssets(html);

  for (const dark of [false, true]) {
    const fileName = pdfFileName(baseData.sidebar.name, dark, variant.suffix);
    const outputPath = resolve(publicDir, 'assets', fileName);
    checkPageCount(variant, fileName, await gotenbergConvert(applyDarkClass(html, dark), outputPath));
    await copyFile(outputPath, resolve(pagesDir, 'assets', fileName));
    // Links already shared before the PDFs were renamed point at the old file name.
    if (!dark && variant.legacyFileName) {
      await copyFile(outputPath, resolve(pagesDir, 'assets', variant.legacyFileName));
    }
  }

  debug(`Variant ${variant.id}: done`);
}

debug('All PDFs generated.');

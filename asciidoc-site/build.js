/**
 * Render an Antora-style AsciiDoc module into a static documentation site.
 *
 * Input: a directory with antora.yml and modules/ROOT/{nav.adoc,pages,images}.
 * Antora itself is not run; the layout is kept so a real Antora site can
 * aggregate the same pages later. Output: one HTML file per page, the images,
 * and docs.css, under --output. All pages share one shell: site header with
 * the color-scheme toggle, a left navigation generated from nav.adoc,
 * breadcrumbs, an "on this page" outline, an "edit this page" link.
 *
 * The build fails on any relative link or fragment that does not resolve, so
 * a broken xref is a red run rather than a 404.
 *
 *   node build.js --source docs --output _out/docs --site-name SunsetERP \
 *     --site-url https://sunseterp.org --base-path /docs/ \
 *     --edit-url-base https://github.com/SunsetERP/SunsetERP/edit/master/docs/modules/ROOT/pages/
 *
 * See README.md for every option.
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, copyFileSync, existsSync, statSync } from 'node:fs';
import { dirname, resolve, basename, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import Asciidoctor from 'asciidoctor';
import hljs from 'highlight.js/lib/core';
import java from 'highlight.js/lib/languages/java';
import xml from 'highlight.js/lib/languages/xml';
import bash from 'highlight.js/lib/languages/bash';
import properties from 'highlight.js/lib/languages/properties';
import kotlin from 'highlight.js/lib/languages/kotlin';
import groovy from 'highlight.js/lib/languages/groovy';
import json from 'highlight.js/lib/languages/json';
import yaml from 'highlight.js/lib/languages/yaml';
import javascript from 'highlight.js/lib/languages/javascript';
import sql from 'highlight.js/lib/languages/sql';
import http from 'highlight.js/lib/languages/http';
import gradle from 'highlight.js/lib/languages/gradle';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import plaintext from 'highlight.js/lib/languages/plaintext';

for (const [names, lang] of [
  [['java'], java], [['xml', 'html'], xml], [['bash', 'shell', 'sh', 'console'], bash],
  [['properties'], properties], [['kotlin'], kotlin], [['groovy'], groovy],
  [['json'], json], [['yaml', 'yml'], yaml], [['javascript', 'js'], javascript],
  [['sql'], sql], [['http'], http], [['gradle'], gradle], [['dockerfile', 'containerfile'], dockerfile],
  [['plaintext', 'text'], plaintext],
]) {
  for (const n of names) hljs.registerLanguage(n, lang);
}

const HERE = dirname(fileURLToPath(import.meta.url));
const asciidoctor = Asciidoctor();

/* ---------- options ---------- */

const DEFAULTS = {
  source: 'docs',
  output: '_out/docs',
  'site-name': 'Documentation',
  'site-url': '',
  'base-path': '/',
  'edit-url-base': '',
  'home-url': '/',
  stylesheet: '/assets/css/main.css',
  'theme-script': '/assets/js/theme.js',
  logo: '',
  'nav-links': '',
  'footer-html': '',
  'og-image': '',
};

export function parseArgs(argv) {
  const opts = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`);
    const key = arg.slice(2);
    if (!(key in DEFAULTS)) throw new Error(`unknown option: ${arg}`);
    const value = argv[++i];
    if (value === undefined) throw new Error(`missing value for ${arg}`);
    opts[key] = value;
  }
  if (!opts['base-path'].startsWith('/')) opts['base-path'] = `/${opts['base-path']}`;
  if (!opts['base-path'].endsWith('/')) opts['base-path'] += '/';
  if (opts['edit-url-base'] && !opts['edit-url-base'].endsWith('/')) opts['edit-url-base'] += '/';
  opts['site-url'] = opts['site-url'].replace(/\/$/, '');
  return opts;
}

/** "Label=URL,Label=URL" -> [{label, href}]. */
export function parseNavLinks(spec) {
  return spec.split(',').map(s => s.trim()).filter(Boolean).map((pair) => {
    const eq = pair.indexOf('=');
    if (eq < 0) throw new Error(`nav-links entry needs Label=URL: ${pair}`);
    return { label: pair.slice(0, eq).trim(), href: pair.slice(eq + 1).trim() };
  });
}

/* ---------- text helpers ---------- */

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function decodeEntities(text) {
  return text
    .replace(/&#(\d+);/g, (all, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (all, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Reduce an HTML fragment to escaped plain text. */
function plainText(html) {
  return escapeHtml(decodeEntities(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim());
}

function outputName(file) {
  return file.replace(/\.adoc$/, '.html');
}

/* ---------- navigation ---------- */

/**
 * nav.adoc is the same list Antora uses, so page order, nesting and titles
 * cannot disagree with it. Returns a tree: [{file, title, children}].
 * Entries without an xref (plain headings) become unlinked groups.
 */
export function parseNav(navSource) {
  const root = { children: [] };
  const stack = [root];
  for (const raw of navSource.split('\n')) {
    const line = raw.trim();
    const m = /^(\*+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const depth = m[1].length;
    const rest = m[2];
    const xref = /^xref:([^[#]+?)(?:#[^[]*)?\[([^\]]*)\]/.exec(rest);
    const entry = xref
      ? { file: xref[1], title: xref[2] || xref[1].replace(/\.adoc$/, ''), children: [] }
      : { file: null, title: rest.replace(/^[._]+/, ''), children: [] };
    while (stack.length > depth) stack.pop();
    while (stack.length < depth) stack.push(stack[stack.length - 1].children.at(-1) || stack[stack.length - 1]);
    stack[stack.length - 1].children.push(entry);
    stack.push(entry);
  }
  return root.children;
}

/** Depth-first list of the linked entries, with their ancestor chain. */
export function flattenNav(tree, ancestors = []) {
  const out = [];
  for (const entry of tree) {
    if (entry.file) out.push({ ...entry, ancestors });
    out.push(...flattenNav(entry.children, entry.file ? [...ancestors, entry] : ancestors));
  }
  return out;
}

function renderNavTree(tree, current) {
  const item = (entry) => {
    const kids = entry.children.length ? renderNavTree(entry.children, current) : '';
    if (!entry.file) return `<li><span class="docs-nav-group">${escapeHtml(entry.title)}</span>${kids}</li>`;
    const href = outputName(entry.file);
    const mark = href === current ? ' class="is-active" aria-current="page"' : '';
    return `<li><a href="${href}"${mark}>${escapeHtml(entry.title)}</a>${kids}</li>`;
  };
  return `<ul class="docs-nav-list">${tree.map(item).join('')}</ul>`;
}

function renderBreadcrumb({ title, ancestors, isIndex, opts }) {
  const items = [`<li><a href="${escapeHtml(opts['home-url'])}">Home</a></li>`];
  if (isIndex) {
    items.push('<li><span aria-current="page">Documentation</span></li>');
  } else {
    items.push(`<li><a href="${escapeHtml(opts['base-path'])}">Documentation</a></li>`);
    for (const a of ancestors) items.push(`<li><a href="${outputName(a.file)}">${escapeHtml(a.title)}</a></li>`);
    items.push(`<li><span aria-current="page">${title}</span></li>`);
  }
  return `<nav class="docs-breadcrumb" aria-label="Breadcrumb"><ol>${items.join('')}</ol></nav>`;
}

/* ---------- content transforms ---------- */

/** Highlight at build time, so the page ships no runtime highlighter. */
export function highlightCode(html) {
  return html.replace(
    /<pre class="highlight"><code(?: class="language-([^"]+)" data-lang="[^"]+")?>([\s\S]*?)<\/code><\/pre>/g,
    (all, lang, body) => {
      if (body.includes('<i class="conum"')) return all;
      const language = lang && hljs.getLanguage(lang) ? lang : 'plaintext';
      const value = hljs.highlight(decodeEntities(body), { language }).value;
      const langClass = lang ? ` language-${lang}" data-lang="${lang}` : '';
      return `<pre class="highlight"><code class="hljs${langClass}">${value}</code></pre>`;
    },
  );
}

/** Block images open full size in a dialog; inline images stay as they are. */
export function wrapDiagrams(html) {
  return html.replace(
    /(<div class="imageblock[^"]*">\s*<div class="content">\s*)<img src="([^"]+)"([^>]*)>/g,
    (all, open, src, rest) => {
      const alt = /alt="([^"]*)"/.exec(rest);
      const label = alt ? alt[1] : 'diagram';
      return `${open}<button class="diagram-zoom" type="button" aria-label="Open ${label} full size">`
        + `<img src="${src}"${rest}></button>`;
    },
  );
}

/**
 * xref:page.adoc[] without link text renders as the file name outside Antora.
 * Replace those with the target page's title, so authors can leave the text
 * empty and the link still reads well.
 */
export function fillXrefText(html, titles) {
  return html.replace(/<a href="([^"#]+\.html)(#[^"]*)?">\1(?:#[^<]*)?<\/a>/g, (all, file, frag) => {
    const title = titles.get(file);
    return title ? `<a href="${file}${frag || ''}">${title}</a>` : all;
  });
}

/** Wide tables scroll instead of breaking the layout. Admonitions are tables too, but layout, so left alone. */
export function wrapTables(html) {
  return html.replace(/<table class="tableblock[^"]*">[\s\S]*?<\/table>/g, m => `<div class="docs-table-wrap">${m}</div>`);
}

/** h2 headings with their h3 children, for the "on this page" outline. */
export function buildToc(doc) {
  const entry = (section) => ({
    id: section.getId(),
    text: plainText(section.getTitle()),
    children: section.getSections().map(entry),
  });
  return doc.getSections().map(entry);
}

function renderToc(toc) {
  if (!toc.length) return '';
  const item = (h) => {
    const kids = h.children.length ? `<ul class="docs-toc-sub">${h.children.map(item).join('')}</ul>` : '';
    return `<li><a href="#${h.id}">${h.text}</a>${kids}</li>`;
  };
  return `<p class="docs-side-label" id="docs-toc-label">On this page</p>
				<nav aria-labelledby="docs-toc-label"><ul class="docs-toc-list">${toc.map(item).join('')}</ul></nav>`;
}

/* ---------- page shell ---------- */

const TOGGLE = `<button class="theme-toggle" id="theme-toggle" type="button" hidden>
						<svg class="icon-system" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M 12 3 a 9 9 0 0 1 0 18 Z" fill="currentColor" stroke="none"/></svg>
						<svg class="icon-light" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>
						<svg class="icon-dark" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
					</button>`;

function renderPage({ title, description, pageType, content, toc, nav, breadcrumb, name, isIndex, editUrl, opts }) {
  const site = escapeHtml(opts['site-name']);
  const pageTitle = isIndex ? `Documentation — ${site}` : `${title} — ${site} documentation`;
  const canonical = opts['site-url'] ? `${opts['site-url']}${opts['base-path']}${isIndex ? '' : name}` : '';
  const logo = opts.logo
    ? `<img src="${escapeHtml(opts.logo)}" alt="" width="28" height="28">\n\t\t\t`
    : '';
  const navLinks = parseNavLinks(opts['nav-links'])
    .map(l => `<li><a href="${escapeHtml(l.href)}">${escapeHtml(l.label)}</a></li>`)
    .join('\n\t\t\t\t');
  const meta = [
    `<meta name="description" content="${description}">`,
    canonical ? `<link rel="canonical" href="${canonical}">` : '',
    `<meta property="og:type" content="article">`,
    `<meta property="og:site_name" content="${site}">`,
    `<meta property="og:title" content="${isIndex ? `${site} documentation` : title}">`,
    `<meta property="og:description" content="${description}">`,
    canonical ? `<meta property="og:url" content="${canonical}">` : '',
    opts['og-image'] ? `<meta property="og:image" content="${escapeHtml(opts['og-image'])}">` : '',
    pageType ? `<meta name="page-type" content="${escapeHtml(pageType)}">` : '',
  ].filter(Boolean).join('\n\t');
  const edit = editUrl
    ? `\n\t\t\t\t<footer class="docs-page-footer"><a href="${escapeHtml(editUrl)}" rel="nofollow">Edit this page</a></footer>`
    : '';
  const footer = opts['footer-html'] || `Part of <a href="${escapeHtml(opts['home-url'])}">${site}</a>.`;
  // The dialog only exists on pages with block images; its <img> is created
  // by the script, since an <img> without a source is not valid HTML.
  const lightbox = content.includes('class="diagram-zoom"') ? `	<dialog class="lightbox" id="lightbox">
		<button class="lightbox-close" id="lightbox-close" type="button" aria-label="Close">&times;</button>
		<div class="lightbox-scroll" id="lightbox-scroll"></div>
		<p class="lightbox-hint">Click the diagram to toggle actual size. Esc closes.</p>
	</dialog>
` : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<title>${pageTitle}</title>
	${meta}
	<link rel="stylesheet" href="${escapeHtml(opts.stylesheet)}">
	<link rel="stylesheet" href="${escapeHtml(opts['base-path'])}docs.css">
	<script>
		(function () {
			try {
				var s = localStorage.getItem("pha-color-scheme");
				if (s === "light" || s === "dark") document.documentElement.dataset.theme = s;
			} catch (e) {}
		})();
	</script>
	<script src="${escapeHtml(opts['theme-script'])}" defer></script>
</head>
<body class="docs">
	<a class="skip-link" href="#main">Skip to content</a>
	<header class="site-header">
		<a class="brand" href="${escapeHtml(opts['home-url'])}">
			${logo}${site}
		</a>
		<nav class="site-nav" aria-label="Main">
			<ul>
				<li><a href="${escapeHtml(opts['base-path'])}"${isIndex ? ' aria-current="page"' : ''}>Documentation</a></li>
				${navLinks}
				<li>
					${TOGGLE}
				</li>
			</ul>
		</nav>
	</header>
	<div class="docs-layout">
		<aside class="docs-side">
			<details class="docs-side-details" id="docs-side" open>
				<summary class="docs-side-summary">Documentation</summary>
				<p class="docs-side-label" id="docs-nav-label">${site} documentation</p>
				<nav aria-labelledby="docs-nav-label">${nav}</nav>
				${toc}
			</details>
		</aside>
		<main id="main" class="docs-content">
			${breadcrumb}
			<article>
				<header class="docs-page-header">
					<h1>${title}</h1>${description ? `\n\t\t\t\t\t<p class="docs-lead">${description}</p>` : ''}
				</header>
${content}${edit}
			</article>
		</main>
	</div>
${lightbox}	<footer class="site-footer">
		<div class="site-footer-inner">
			<p>${footer}</p>
		</div>
	</footer>
	<script>
		// Diagram lightbox on <dialog>: Esc and focus handling come from the
		// platform. Without JS the diagrams are shown inline at column width.
		(function () {
			var dialog = document.getElementById("lightbox");
			if (!dialog || !dialog.showModal) return;
			var scroll = document.getElementById("lightbox-scroll");
			var img = document.createElement("img");
			img.className = "lightbox-img";
			scroll.appendChild(img);
			document.querySelectorAll(".diagram-zoom").forEach(function (button) {
				button.addEventListener("click", function () {
					var source = button.querySelector("img");
					img.src = source.getAttribute("src");
					img.alt = source.getAttribute("alt") || "";
					dialog.classList.remove("is-zoomed");
					dialog.showModal();
				});
			});
			img.addEventListener("click", function (event) {
				event.stopPropagation();
				if (dialog.classList.toggle("is-zoomed")) img.scrollIntoView({ block: "center", inline: "center" });
				else scroll.scrollTo(0, 0);
			});
			scroll.addEventListener("click", function () { dialog.close(); });
			document.getElementById("lightbox-close").addEventListener("click", function () { dialog.close(); });
			dialog.addEventListener("close", function () { img.removeAttribute("src"); });
		})();

		// Mark the section being read in the outline as the reader scrolls.
		(function () {
			var side = document.querySelector(".docs-side");
			if (!side) return;
			var links = Object.create(null);
			side.querySelectorAll("a[href^='#']").forEach(function (a) {
				links[decodeURIComponent(a.getAttribute("href").slice(1))] = a;
			});
			var headings = Array.prototype.filter.call(
				document.querySelectorAll(".docs-content h2[id], .docs-content h3[id]"),
				function (h) { return links[h.id]; }
			);
			if (!headings.length) return;
			var current = null;
			function update() {
				var active = headings[0];
				for (var i = 0; i < headings.length; i++) {
					if (headings[i].getBoundingClientRect().top <= 120) active = headings[i];
					else break;
				}
				if (active === current) return;
				current = active;
				Object.keys(links).forEach(function (id) {
					links[id].classList.remove("is-current");
					links[id].removeAttribute("aria-current");
				});
				var link = links[active.id];
				if (!link) return;
				link.classList.add("is-current");
				link.setAttribute("aria-current", "true");
			}
			window.addEventListener("scroll", update, { passive: true });
			window.addEventListener("resize", update, { passive: true });
			update();
		})();

		// The sidebar collapses on narrow screens and stays open on wide ones.
		(function () {
			var side = document.getElementById("docs-side");
			if (!side) return;
			var wide = window.matchMedia("(min-width: 60rem)");
			var sync = function () { side.open = wide.matches; };
			sync();
			wide.addEventListener("change", sync);
		})();
	</script>
</body>
</html>
`;
}

/* ---------- pages ---------- */

export function loadDoc(pagesDir, file) {
  return asciidoctor.loadFile(resolve(pagesDir, file), {
    safe: 'safe',
    base_dir: pagesDir,
    standalone: false,
    attributes: {
      outfilesuffix: '.html',
      imagesdir: 'images',
      sectanchors: '',
      idprefix: '_',
      idseparator: '_',
      icons: null,
      'source-highlighter': null,
    },
  });
}

/**
 * When the module has no index.adoc, the landing page lists the navigation
 * with each page's :description:, so /docs/ always has an index.
 */
function generatedIndex(navFlat, pagesDir, siteName) {
  const items = navFlat.map((p) => {
    const doc = loadDoc(pagesDir, p.file);
    const desc = doc.getAttribute('description');
    return `<li><a href="${outputName(p.file)}">${escapeHtml(p.title)}</a>${desc ? `<p>${escapeHtml(desc)}</p>` : ''}</li>`;
  }).join('\n');
  return {
    title: `${escapeHtml(siteName)} documentation`,
    description: `All ${escapeHtml(siteName)} documentation pages.`,
    pageType: '',
    toc: [],
    html: `<ul class="docs-index-list">\n${items}\n</ul>`,
  };
}

export function buildPage(file, { navTree, navFlat, pagesDir, opts, generated, titles = new Map() }) {
  const name = outputName(file);
  const isIndex = name === 'index.html';
  let title; let description; let pageType; let toc; let html;
  if (generated) {
    ({ title, description, pageType, toc, html } = generated);
  } else {
    const doc = loadDoc(pagesDir, file);
    title = plainText(doc.getDoctitle() || basename(file, '.adoc'));
    description = doc.getAttribute('description') ? escapeHtml(doc.getAttribute('description')) : '';
    pageType = doc.getAttribute('page-type') || '';
    toc = buildToc(doc);
    html = doc.convert();
  }
  const entry = navFlat.find(p => p.file === file);
  const page = renderPage({
    title,
    description,
    pageType,
    name,
    isIndex,
    opts,
    nav: renderNavTree(navTree, name),
    toc: renderToc(toc),
    breadcrumb: renderBreadcrumb({ title, ancestors: entry ? entry.ancestors : [], isIndex, opts }),
    content: wrapDiagrams(wrapTables(highlightCode(fillXrefText(html, titles)))),
    editUrl: opts['edit-url-base'] && !generated ? `${opts['edit-url-base']}${file}` : '',
  });
  return { name, page };
}

/* ---------- link check ---------- */

export function checkLinks(out) {
  const files = readdirSync(out).filter(f => f.endsWith('.html'));
  const pages = new Map(files.map(f => [f, readFileSync(resolve(out, f), 'utf8')]));
  const idsOf = new Map();
  const ids = (file) => {
    if (!idsOf.has(file)) {
      const set = new Set();
      for (const m of pages.get(file).matchAll(/\sid="([^"]+)"/g)) set.add(m[1]);
      idsOf.set(file, set);
    }
    return idsOf.get(file);
  };
  const problems = [];
  for (const [file, html] of pages) {
    for (const m of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      const target = decodeEntities(m[1]);
      // Absolute URLs and root-relative paths (the shared stylesheet, the
      // home page) point outside the module and are not checked here.
      if (/^([a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(target) || target === '') continue;
      const [pathPart, fragment] = target.split('#');
      const targetFile = pathPart ? posix.normalize(posix.join(dirname(file), pathPart)) : file;
      if (!existsSync(resolve(out, targetFile))) {
        problems.push(`${file}: ${target} -> missing file ${targetFile}`);
        continue;
      }
      if (fragment !== undefined && fragment !== '') {
        if (!pages.has(targetFile)) problems.push(`${file}: ${target} -> fragment on a non-HTML target`);
        else if (!ids(targetFile).has(fragment)) problems.push(`${file}: ${target} -> no id "${fragment}" in ${targetFile}`);
      }
    }
  }
  return problems;
}

/* ---------- main ---------- */

export function build(opts) {
  const source = resolve(opts.source);
  const moduleDir = resolve(source, 'modules/ROOT');
  const pagesDir = resolve(moduleDir, 'pages');
  const imagesDir = resolve(moduleDir, 'images');
  const out = resolve(opts.output);
  if (!existsSync(resolve(source, 'antora.yml'))) throw new Error(`no antora.yml in ${source}`);
  if (!existsSync(pagesDir)) throw new Error(`no pages directory at ${pagesDir}`);
  const navFile = resolve(moduleDir, 'nav.adoc');
  if (!existsSync(navFile)) throw new Error(`no nav.adoc at ${navFile}`);

  const navTree = parseNav(readFileSync(navFile, 'utf8'));
  const navFlat = flattenNav(navTree);
  const inNav = new Set(navFlat.map(p => p.file));
  for (const p of navFlat) {
    if (!existsSync(resolve(pagesDir, p.file))) throw new Error(`nav.adoc links to a page that does not exist: ${p.file}`);
  }
  // Pages not in the nav are published too, after the ones that are.
  const extra = readdirSync(pagesDir).filter(f => f.endsWith('.adoc') && !inNav.has(f)).sort();
  const files = [...navFlat.map(p => p.file), ...extra];
  const hasIndex = files.includes('index.adoc');

  rmSync(out, { recursive: true, force: true });
  mkdirSync(resolve(out, 'images'), { recursive: true });

  // Titles of every page, for xrefs written without link text.
  const titles = new Map(files.map(f => [outputName(f), plainText(loadDoc(pagesDir, f).getDoctitle() || basename(f, '.adoc'))]));
  const ctx = { navTree, navFlat, pagesDir, opts, titles };
  let bytes = 0;
  for (const file of files) {
    const { name, page } = buildPage(file, ctx);
    writeFileSync(resolve(out, name), page);
    bytes += page.length;
  }
  if (!hasIndex) {
    const { page } = buildPage('index.adoc', { ...ctx, generated: generatedIndex(navFlat, pagesDir, opts['site-name']) });
    writeFileSync(resolve(out, 'index.html'), page);
    bytes += page.length;
  }

  let images = 0;
  if (existsSync(imagesDir)) {
    for (const file of readdirSync(imagesDir)) {
      if (!statSync(resolve(imagesDir, file)).isFile()) continue;
      copyFileSync(resolve(imagesDir, file), resolve(out, 'images', file));
      images++;
    }
  }
  copyFileSync(resolve(HERE, 'docs.css'), resolve(out, 'docs.css'));

  const problems = checkLinks(out);
  if (problems.length) {
    const error = new Error(`Link check failed with ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
    error.problems = problems;
    throw error;
  }
  return { pages: files.length + (hasIndex ? 0 : 1), bytes, images, extra: extra.length, out };
}

if (process.argv[1] && process.argv[1].endsWith('build.js')) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const r = build(opts);
    console.log(`Built ${r.pages} pages (${(r.bytes / 1024).toFixed(1)} kB) with ${r.images} image(s) into ${r.out}; `
      + `${r.extra} page(s) outside nav.adoc; link check passed.`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

# asciidoc-site

Composite action that renders an Antora-style AsciiDoc module into a static
documentation site with [Asciidoctor.js](https://asciidoctor.org/) (Node, no
Ruby). Antora itself is not run: the layout is kept so a real Antora site can
aggregate the same pages later.

Input layout:

```
docs/
  antora.yml
  modules/ROOT/
    nav.adoc            ordered navigation; nesting with ** makes sub-pages
    pages/*.adoc        one HTML page each; index.adoc is the landing page
    images/*.svg        copied as is (rendered diagrams are committed here)
```

Output: one `.html` per page, `images/`, and `docs.css`, under `output-dir`.
Pages not listed in `nav.adoc` are published too. When there is no
`index.adoc`, a landing page listing the navigation with each page's
`:description:` is generated.

## What every page gets

- Site header with the project name, a "Documentation" link, optional extra
  links (`nav-links`) and the `#theme-toggle` button that
  `assets/js/theme.js` on sitenetsoft.org and sunseterp.org wires up. The
  inline early script applies the stored `pha-color-scheme` before first
  paint, so the dark/light/system choice of the site carries to the docs.
- Left navigation from `nav.adoc` with `aria-current="page"`, and an "On this
  page" outline of the `h2`/`h3` headings that follows the reader.
- Breadcrumb (Home / Documentation / parents / page) and an "Edit this page"
  link built from `edit-url-base` plus the page file name.
- Accessibility: skip link, one `h1` (the document title), landmarks
  (`header`, `nav` with labels, `main`, `footer`), `alt` kept from the source,
  block images open full size in a `<dialog>`.
- Syntax highlighting applied at build time with highlight.js (java, xml,
  html, bash, properties, kotlin, groovy, json, yaml, javascript, sql, http,
  gradle, dockerfile), so the page ships no highlighter. Admonition labels
  are text; no icon font.
- `xref:page.adoc[]` without link text gets the target page's title.
- Metadata: `<title>`, `description`, canonical URL, Open Graph, and the
  page's `:page-type:` as `<meta name="page-type">`.
- Zero requests to third parties: the page links only the site's own
  stylesheet and script, both given as inputs.

The build fails when `nav.adoc` names a page that does not exist, or when a
relative link or `#fragment` in the output does not resolve.

## Styling

`docs.css` lays the pages out and reads the colours, spacing and fonts from the
site stylesheet's tokens (`--color-bg`, `--color-text`, `--color-muted`,
`--color-accent`, `--color-surface`, `--color-line`, `--space-2..6`,
`--radius`, `--measure`, `--page-max`, `--font-mono`). The header, brand,
nav and footer use the same class names as the hand-written pages
(`site-header`, `brand`, `site-nav`, `theme-toggle`, `site-footer`), so one
stylesheet styles both. Sites built on the sitenetsoft.org pattern need no
extra CSS; others can add the tokens to their stylesheet.

## Usage

```yaml
- uses: SiteNetSoft/GitHub-Actions/asciidoc-site@master
  with:
    source-dir: _src/sunseterp/docs
    output-dir: _out/docs
    site-name: SunsetERP
    site-url: https://sunseterp.org
    base-path: /docs/
    edit-url-base: https://github.com/SunsetERP/SunsetERP/edit/master/docs/modules/ROOT/pages/
    logo: /assets/sunseterp-logo.svg
    nav-links: GitHub=https://github.com/SunsetERP
```

| Input | Default | Purpose |
|---|---|---|
| `source-dir` | `docs` | Directory with `antora.yml` and `modules/ROOT` |
| `output-dir` | `_out/docs` | Output directory, emptied first |
| `site-name` | required | Project name in the header, titles and breadcrumbs |
| `site-url` | empty | Origin for canonical and Open Graph URLs |
| `base-path` | `/docs/` | Path of the docs below the origin |
| `edit-url-base` | empty | Prefix of the "Edit this page" link; empty hides it |
| `home-url` | `/` | Target of the brand link and the first breadcrumb |
| `stylesheet` | `/assets/css/main.css` | The site stylesheet with the theme tokens |
| `theme-script` | `/assets/js/theme.js` | The site's colour-scheme toggle script |
| `logo` | empty | Header logo |
| `nav-links` | empty | Extra header links, `Label=URL,Label=URL` |
| `footer-html` | names the site | Footer line |
| `og-image` | empty | Open Graph image URL |
| `node-version` | `22` | Node.js for the converter |

## Running it locally

```sh
cd asciidoc-site
npm ci
node build.js --source ../path/to/docs --output /tmp/docs-out --site-name Example
```

The dependencies are pinned by `package-lock.json`; `npm ci` is what the
action runs. `npm test` builds `test-fixture/` into `../_test-out`.

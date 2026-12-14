# GitHub-Actions

Shared GitHub Actions workflows and composite actions for SiteNetSoft projects.

| Path | Kind | Purpose |
|---|---|---|
| `.github/workflows/deploy-pages.yml` | reusable workflow | Deploy a prepared GitHub Pages artifact |
| `asciidoc-site/` | composite action | Render an Antora-style AsciiDoc module into a static docs site ([README](asciidoc-site/README.md)) |
| `render-diagrams/` | composite action | Render PlantUML to SVG, or fail on stale committed SVGs ([README](render-diagrams/README.md)) |

## Versioning

Callers reference `@master` today. Changes to master are kept backwards
compatible: inputs are only added, never renamed or removed, and defaults do
not change in a way that alters existing output. When a breaking change is
needed it goes to a `v2` tag and master keeps the old behaviour until every
caller has moved. Each action has a self-test workflow in
`.github/workflows/test-*.yml` that runs on every change to it.

## Composite actions

### `asciidoc-site`

Renders `docs/antora.yml` + `docs/modules/ROOT/{nav.adoc,pages,images}` into
HTML with Asciidoctor.js: shared header with the colour-scheme toggle, left
navigation from `nav.adoc`, breadcrumbs, "on this page" outline, "edit this
page" link, build-time syntax highlighting, link check. Details and every
input: [asciidoc-site/README.md](asciidoc-site/README.md).

### `render-diagrams`

Renders `*.puml` to SVG with a pinned PlantUML release inside the official
container image. In `check` mode (the default) it fails when a committed SVG
differs from its source. Details: [render-diagrams/README.md](render-diagrams/README.md).

### Putting them together

A documentation site job that uses both, then deploys:

```yaml
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: SiteNetSoft/GitHub-Actions/render-diagrams@master
        with:
          source-dir: docs/diagrams
          output-dir: docs/modules/ROOT/images
      - uses: SiteNetSoft/GitHub-Actions/asciidoc-site@master
        with:
          source-dir: docs
          output-dir: _out
          site-name: My project
          site-url: https://sitenetsoft.org
          base-path: /my-project/
          edit-url-base: https://github.com/SiteNetSoft/my-project/edit/master/docs/modules/ROOT/pages/
          stylesheet: https://sitenetsoft.org/assets/css/main.css
          theme-script: https://sitenetsoft.org/assets/js/theme.js
      - uses: actions/configure-pages@v6
      - uses: actions/upload-pages-artifact@v5
        with:
          path: _out
  deploy:
    needs: build
    uses: SiteNetSoft/GitHub-Actions/.github/workflows/deploy-pages.yml@master
```

## Reusable workflows

### `deploy-pages.yml`

Publishes a prepared GitHub Pages artifact. Language-agnostic: the caller builds
its site however it likes and uploads it with `actions/upload-pages-artifact`,
and this workflow owns only the deployment — so environment wiring, permissions
and action versions are maintained in one place.

```yaml
permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - run: make site
      - uses: actions/configure-pages@v6
      - uses: actions/upload-pages-artifact@v5
        with:
          path: build/site

  deploy:
    needs: build
    uses: SiteNetSoft/GitHub-Actions/.github/workflows/deploy-pages.yml@master
```

| Input | Default | Purpose |
|---|---|---|
| `artifact-name` | `github-pages` | Name of the uploaded Pages artifact |
| `environment-name` | `github-pages` | Deployment environment to publish into |
| `runs-on` | `ubuntu-latest` | Runner label |
| `timeout-minutes` | `10` | Deployment timeout |

Output: `page-url` — the URL of the deployed site.

The caller must grant `pages: write` and `id-token: write` at workflow level; a
called workflow cannot widen the permissions it is given. Pages must also be
enabled once per repository under **Settings → Pages → Source = GitHub Actions**,
which the workflow token cannot do itself.

Used by [htmx-ext-tus](https://github.com/SiteNetSoft/htmx-ext-tus),
[quarkus-tus](https://github.com/SiteNetSoft/quarkus-tus) and
[SunsetERP.github.io](https://github.com/SunsetERP/SunsetERP.github.io).

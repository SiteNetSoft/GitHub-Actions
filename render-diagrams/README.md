# render-diagrams

Composite action that renders PlantUML sources (`.puml`) to SVG with a pinned
PlantUML release, or checks that the committed SVGs are up to date.

The SVGs are committed next to the pages, so GitHub, Antora and the docs build
show them without PlantUML. CI runs this action in `check` mode: it renders
the sources into a scratch directory and compares the result byte for byte
with the committed files. A missing or stale SVG fails the run and names the
file. Contributors re-render in `write` mode and commit both files.

## Why the container is the default

PlantUML takes the text metrics from the fonts of the machine that renders,
so the same source gives different SVGs on two machines with different fonts.
The official `plantuml/plantuml` image fixes the fonts along with the PlantUML
version, so the check compares like with like. The `jar` engine downloads the
release jar (checksum verified) and runs it with the runner's Java; use it
only where no container runtime exists, and know that check mode then only
holds when the SVGs were committed from the same operating system.

The image bundles the C4 standard library: `!include <C4/C4_Context>` works
without a vendored copy.

## Usage

```yaml
- uses: SiteNetSoft/GitHub-Actions/render-diagrams@master
  with:
    source-dir: docs/diagrams
    output-dir: docs/modules/ROOT/images
    mode: check
```

| Input | Default | Purpose |
|---|---|---|
| `source-dir` | required | Directory with the `.puml` files |
| `output-dir` | required | Directory with the committed `.svg` files |
| `mode` | `check` | `check` fails on drift; `write` replaces the SVGs |
| `plantuml-version` | `1.2026.10` | PlantUML release (image tag or jar) |
| `engine` | `container` | `container` (reproducible) or `jar` |
| `jar-sha256` | known for the default version | Checksum of the jar for other versions |

## Rendering locally

The action's script runs unchanged on a contributor's machine, with docker or
rootless podman:

```sh
curl -fsSLO https://raw.githubusercontent.com/SiteNetSoft/GitHub-Actions/master/render-diagrams/render.sh
sh render.sh --source docs/diagrams --output docs/modules/ROOT/images --mode write
```

Commit the `.puml` and the `.svg` together. The version the script renders
with must match `plantuml-version` in the workflow, otherwise the check fails
on the `<?plantuml ...?>` stamp inside the SVG. When the version is bumped,
re-render every diagram in one commit.

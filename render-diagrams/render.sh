#!/usr/bin/env sh
# Render PlantUML sources to SVG, or check that the committed SVGs are current.
#
# Usage:
#   render.sh --source docs/diagrams --output docs/modules/ROOT/images [--mode check|write]
#             [--version 1.2026.10] [--engine container|jar] [--jar /path/plantuml.jar]
#
# The same script runs in CI (through action.yml) and on a contributor's
# machine, so both render with the same PlantUML release inside the same
# container image. That matters: the SVG text metrics come from the fonts of
# the machine that renders, so two machines with different fonts produce
# different files from the same source. The container pins the fonts as well
# as the PlantUML version, which is what makes the drift check meaningful.
#
# Exit codes: 0 ok, 1 drift found (check mode) or render error, 2 usage error.
set -eu

SOURCE=""
OUTPUT=""
MODE="check"
VERSION="1.2026.10"
ENGINE="container"
JAR=""
IMAGE=""

usage() { sed -n '2,8p' "$0" >&2; exit 2; }

while [ $# -gt 0 ]; do
  case "$1" in
    --source) SOURCE="$2"; shift 2 ;;
    --output) OUTPUT="$2"; shift 2 ;;
    --mode) MODE="$2"; shift 2 ;;
    --version) VERSION="$2"; shift 2 ;;
    --engine) ENGINE="$2"; shift 2 ;;
    --jar) JAR="$2"; shift 2 ;;
    --image) IMAGE="$2"; shift 2 ;;
    -h|--help) usage ;;
    *) echo "unknown argument: $1" >&2; usage ;;
  esac
done

[ -n "$SOURCE" ] && [ -n "$OUTPUT" ] || usage
[ -d "$SOURCE" ] || { echo "source directory not found: $SOURCE" >&2; exit 2; }
case "$MODE" in check|write) ;; *) echo "mode must be check or write" >&2; exit 2 ;; esac
case "$ENGINE" in container|jar) ;; *) echo "engine must be container or jar" >&2; exit 2 ;; esac
[ -n "$IMAGE" ] || IMAGE="docker.io/plantuml/plantuml:$VERSION"

SOURCE="$(cd "$SOURCE" && pwd)"
mkdir -p "$OUTPUT"
OUTPUT="$(cd "$OUTPUT" && pwd)"

set -- "$SOURCE"/*.puml
if [ ! -f "$1" ]; then
  echo "no .puml files in $SOURCE" >&2
  exit 2
fi
COUNT=$#

# Render into a scratch directory first. In write mode the result is copied
# over; in check mode it is compared with what is committed.
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

render_container() {
  tool=""
  for candidate in docker podman; do
    if command -v "$candidate" >/dev/null 2>&1; then tool="$candidate"; break; fi
  done
  [ -n "$tool" ] || { echo "neither docker nor podman found; use --engine jar" >&2; exit 1; }
  # The image runs as uid 1000. Run as the caller instead so the output
  # directory is writable and the files are owned by the caller. Rootless
  # podman needs keep-id for the same effect.
  if [ "$tool" = podman ]; then
    set -- --userns=keep-id
    ro="ro,z"; rw="z"
  else
    set --
    ro="ro"; rw="rw"
  fi
  "$tool" run --rm "$@" --user "$(id -u):$(id -g)" \
    -v "$SOURCE:/data:$ro" -v "$TMP:/out:$rw" \
    "$IMAGE" -tsvg -o /out '/data/*.puml'
}

render_jar() {
  [ -n "$JAR" ] || JAR="${PLANTUML_JAR:-}"
  [ -n "$JAR" ] && [ -f "$JAR" ] || { echo "PlantUML jar not found (use --jar or PLANTUML_JAR)" >&2; exit 1; }
  java -Djava.awt.headless=true -jar "$JAR" -tsvg -o "$TMP" "$SOURCE"/*.puml
}

if [ "$ENGINE" = container ]; then render_container; else render_jar; fi

# PlantUML names the output after the @startuml name, or the file name
# otherwise, so count what came out rather than assuming one SVG per source.
RENDERED=$(find "$TMP" -maxdepth 1 -name '*.svg' | wc -l | tr -d ' ')
[ "$RENDERED" -gt 0 ] || { echo "PlantUML produced no SVG from $COUNT source file(s)" >&2; exit 1; }

if [ "$MODE" = write ]; then
  cp "$TMP"/*.svg "$OUTPUT"/
  echo "rendered $RENDERED diagram(s) from $COUNT source(s) into $OUTPUT"
  exit 0
fi

DRIFT=0
for svg in "$TMP"/*.svg; do
  name="$(basename "$svg")"
  if [ ! -f "$OUTPUT/$name" ]; then
    echo "::error file=$OUTPUT/$name::missing: $name is not committed; run render-diagrams in write mode"
    DRIFT=1
  elif ! cmp -s "$svg" "$OUTPUT/$name"; then
    echo "::error file=$OUTPUT/$name::stale: $name differs from its .puml source; run render-diagrams in write mode"
    DRIFT=1
  fi
done

if [ "$DRIFT" -ne 0 ]; then
  echo "diagram drift found. Re-render with PlantUML $VERSION and commit the SVGs:" >&2
  echo "  $0 --source $SOURCE --output $OUTPUT --mode write" >&2
  exit 1
fi
echo "checked $RENDERED diagram(s) against $OUTPUT: no drift"

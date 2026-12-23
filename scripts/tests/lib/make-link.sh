# make-link.sh — un enlace para una prueba, armado como los arma el arnés. Se carga con `source`.
#
# En Windows, el `ln -s` del bash de Git COPIA el destino (o falla, si el destino no está): la prueba sigue con una
# carpeta común donde creía tener un enlace. El arnés no usa `ln`: enlaza con Node, una unión (`junction`) para una
# carpeta, porque el enlace simbólico de carpeta pide un permiso que una persona común no tiene, y un enlace de archivo
# para un archivo (scripts/setup/harness/tycon-home.js#makeLink, move-home.js#linkEntry). Acá se hace lo mismo.
#
#   make_link <destino> <enlace>   en Mac y Linux es `ln -s`, tal cual. En Windows, una unión si el destino es una carpeta
#                                  o no está (los enlaces colgados que arman las pruebas son los de una carpeta que se
#                                  fue), y un enlace de archivo si es un archivo. Un destino relativo se lee desde la
#                                  carpeta del enlace, como en `ln -s`; la unión lo guarda absoluto. Sale distinto de 0 si
#                                  el enlace no se pudo crear: nunca deja una copia en su lugar.
#
# `[ -L ]`, `readlink` y `rm -f` del bash de Git tratan a la unión como a un enlace; `readlink` la contesta en la forma
# del bash (`/tmp/…`, `/c/…`): para comparar rutas, scripts/tests/lib/native-path.sh, que se carga desde acá.

. "$(dirname "${BASH_SOURCE[0]}")/native-path.sh"

# un destino relativo va tal cual: `cygpath` lo completaría desde la carpeta de trabajo, no desde la del enlace
_link_target() { case "$1" in /*|[A-Za-z]:*) native_path "$1" ;; *) printf '%s\n' "$1" ;; esac; }

make_link() {
  case "$(uname -s 2>/dev/null)" in
    MINGW*|MSYS*|CYGWIN*)
      node -e '
        const fs = require("fs"), path = require("path");
        const [target, at] = process.argv.slice(1);
        const whole = path.resolve(path.dirname(at), target);
        let file = false;
        try { file = !fs.statSync(whole).isDirectory(); } catch (e) { if (e.code !== "ENOENT") throw e; }
        fs.symlinkSync(file ? target : whole, at, file ? "file" : "junction");
      ' "$(_link_target "$1")" "$(native_path "$2")" ;;
    *) ln -s "$1" "$2" ;;
  esac
}

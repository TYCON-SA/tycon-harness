# native-path.sh — una ruta de bash en la forma que lee node o pwsh. Se carga con `source`.
#
# En el bash de Git para Windows, `pwd` da `/c/…` y `mktemp -d` da `/tmp/…`. MSYS las convierte cuando van solas como
# argumento de un programa, pero no dentro de un texto: el código de `node -e`, un JSON, un archivo o una variable de
# ambiente que lee node. Node lee `/tmp/x` como `D:\tmp\x` (la unidad del repo), y `/c/x` como `D:\c\x`.
#
#   native_path <ruta>   en Windows, `C:/…` (con barras, la forma que bash, node y pwsh leen igual); en Mac y Linux, la
#                        ruta tal cual
#   bash_path <ruta>     al revés: en Windows, `/c/…`. Para el PATH, que bash parte en cada `:` (`C:/x/bin` quedaría
#                        `C` y `/x/bin`); en Mac y Linux, la ruta tal cual
#
# Sin `cygpath` (un bash que no es el de Git) la ruta queda como está.

native_path() {
  case "$(uname -s 2>/dev/null)" in
    MINGW*|MSYS*|CYGWIN*) cygpath -m "$1" 2>/dev/null || printf '%s\n' "$1" ;;
    *) printf '%s\n' "$1" ;;
  esac
}

bash_path() {
  case "$(uname -s 2>/dev/null)" in
    MINGW*|MSYS*|CYGWIN*) cygpath -u "$1" 2>/dev/null || printf '%s\n' "$1" ;;
    *) printf '%s\n' "$1" ;;
  esac
}

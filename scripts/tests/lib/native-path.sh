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

# Los pares de bash de tests/lib/path-forms.js, para comparar rutas y no textos:
#
#   slash_text           lee un texto por la entrada y lo escribe con cada ruta absoluta de Windows en la forma `C:/…`:
#                        `C:\x`, `C:\\x` (la de un JSON) y `/c/x` detrás de un espacio, una comilla o un `=`. En Mac y
#                        Linux, igual. Un nombre con espacios queda partido en el espacio, como en slashText. La unidad
#                        queda como venía (sed sin extensiones de GNU): para comparar, has_path.
#   has_path <texto> <ruta>
#                        sale 0 si el texto nombra la ruta escrita de cualquier forma: tal cual, la de node (`C:\…`), la
#                        de cygpath -m (`C:/…`) o la del bash de Git (`/c/…`, `/tmp/…`). En Windows, sin distinguir
#                        mayúsculas ni barras (también en un nombre con espacios). La ruta termina ahí o sigue con otra
#                        carpeta: `…/t1` no está en `…/t10` ni en `…/t1.bak`, y un punto suelto (el de una oración) la
#                        termina.

slash_text() {
  case "$(uname -s 2>/dev/null)" in
    MINGW*|MSYS*|CYGWIN*)
      sed -E \
        -e 's#(^|[^A-Za-z0-9])([A-Za-z]):[\\/]+#\1\2:/#g' \
        -e ':a' -e 's#(^|[^A-Za-z0-9])([A-Za-z]):(/[^[:space:]"'"'"'`<>|*?;,]*)(\\+|//+)#\1\2:\3/#' -e 'ta' \
        -e 's#(^|[[:space:]"'"'"'`=(])/([A-Za-z])/#\1\2:/#g'
      ;;
    *) cat ;;
  esac
}

# ¿El texto ($1) trae la ruta ($2) entera? Termina ahí, sigue con algo que no es parte de un nombre, o con un punto suelto.
_path_whole() {
  case "$1" in
    *"$2"|*"$2"[!A-Za-z0-9_.-]*|*"$2".|*"$2".[!A-Za-z0-9_-]*) return 0 ;;
  esac
  return 1
}

has_path() {
  [ -n "$2" ] || return 1
  local ruta="${2%/}"
  [ -n "$ruta" ] || ruta=/
  _path_whole "$1" "$ruta" && return 0
  case "$(uname -s 2>/dev/null)" in MINGW*|MSYS*|CYGWIN*) ;; *) return 1 ;; esac
  # para buscar, toda `\` es una barra: así también se encuentra lo que sigue al espacio de un nombre
  local texto buscada
  texto=$(printf '%s\n' "$1" | slash_text | sed -E 's#[\\/]+#/#g' | tr '[:upper:]' '[:lower:]')
  buscada=$(native_path "$2" | slash_text | sed -E 's#[\\/]+#/#g' | tr '[:upper:]' '[:lower:]')
  buscada=${buscada%/}
  [ -n "$buscada" ] || return 1
  _path_whole "$texto" "$buscada"
}

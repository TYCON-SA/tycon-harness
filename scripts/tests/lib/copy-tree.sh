# shellcheck shell=bash
# copy-tree.sh — la copia de un árbol al laboratorio de una suite, con `cp` y sin una tubería a `tar`.
#
# Lo que llega a `tar` por la entrada no se ve antes de abrirlo. El freno de las constancias lee los renglones de una
# suite que no es igual a main, encuentra ese `tar` y la frena: quien cambia una suite del instalador no la puede correr
# en su máquina. Lo mide scripts/tests/control-changes-false-readings.test.js.
#
# Un archivo que no se puede copiar no corta la copia: sigue con los demás, lo dice por la salida de error y la función
# devuelve 1.

# copy_tree <origen> <destino> [<nombre>…]  — copia lo que hay en <origen> adentro de <destino>, sin los <nombre> de su
# primer nivel. Conserva los permisos, las fechas y los enlaces.
copy_tree() {
  local src="$1" dst="$2" p name skip rc=0; shift 2
  mkdir -p "$dst" || return 1
  for p in "$src"/* "$src"/.[!.]* "$src"/..?*; do
    [ -e "$p" ] || [ -L "$p" ] || continue
    name="${p##*/}"
    for skip in "$@"; do [ "$name" = "$skip" ] && continue 2; done
    cp -Rp "$p" "$dst/" || rc=1
  done
  [ "$rc" = 0 ] || echo "copy-tree: la copia de ${src} quedó incompleta" >&2
  return "$rc"
}

# copy_scripts <raíz> <destino>  — el scripts/ de <raíz> en <destino>/scripts, sin sus pruebas, sin node_modules y sin lo
# que deja el banco (.bench).
copy_scripts() {
  local rc=0
  copy_tree "$1/scripts" "$2/scripts" tests || rc=1
  find "$2/scripts" -type d \( -name node_modules -o -name .bench \) -prune -exec rm -rf {} +
  return "$rc"
}

# copy_listed <raíz> <destino>  — los archivos de un clon como están en el árbol: los que git sigue y los nuevos que no
# están ignorados. Uno borrado del árbol no se copia. Un repo sin seguir adentro del clon (git lo lista como una carpeta)
# va entero.
copy_listed() {
  git -C "$1" ls-files -co --exclude-standard -z | python3 -c '
import os, shutil, sys
src, dst = sys.argv[1:3]
failed = 0
for rel in sys.stdin.buffer.read().decode("utf-8", "surrogateescape").split("\0"):
    a, b = os.path.join(src, rel), os.path.join(dst, rel)
    if not rel or not os.path.lexists(a):
        continue
    try:
        if rel.endswith("/"):
            shutil.copytree(a, b, symlinks=True)
            continue
        os.makedirs(os.path.dirname(b), exist_ok=True)
        if os.path.islink(a):
            os.symlink(os.readlink(a), b)
        else:
            shutil.copy2(a, b)
    except OSError as e:
        failed = 1
        print("copy-tree: no pude copiar %r: %s" % (rel, e), file=sys.stderr)
sys.exit(failed)
' "$1" "$2"
}
